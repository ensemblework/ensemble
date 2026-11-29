/**
 * Static pages from a folder the work may read, without a browser (browser/local-pages.ts): which
 * paths name a page, which folder serves it, what is refused (outside the folders, `..`, a link out,
 * hidden and key files, folders without a page, /proc), and what the one-off server answers (only its
 * folder's files, only for its own host, never a listing, never a link out), and that it stops.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { LocalPageError, LocalPageServer, localPagePath, pageInFolders, resolveLocalPage } from "./local-pages.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "ensemble-local-pages-")));
const site = join(base, "site");
const outside = join(base, "outside");
mkdirSync(join(site, "css"), { recursive: true });
mkdirSync(join(site, "docs"), { recursive: true });
mkdirSync(join(site, "empty"), { recursive: true });
mkdirSync(join(site, ".git"), { recursive: true });
mkdirSync(join(site, ".hidden"), { recursive: true });
mkdirSync(outside, { recursive: true });
writeFileSync(join(site, "index.html"), "<!doctype html><title>Counter</title><link rel=stylesheet href=css/app.css><p>Count: 0</p>");
writeFileSync(join(site, "css", "app.css"), "p { color: blue }");
writeFileSync(join(site, "docs", "index.html"), "<!doctype html><title>Docs</title>");
writeFileSync(join(site, ".env"), "API_KEY=not-for-the-page");
writeFileSync(join(site, ".git", "config"), "[core]");
writeFileSync(join(site, ".hidden", "page.html"), "<p>hidden</p>");
writeFileSync(join(site, "server.pem"), "-----BEGIN PRIVATE KEY-----");
writeFileSync(join(outside, "secret.html"), "<p>outside the folder</p>");
symlinkSync(join(outside, "secret.html"), join(site, "linked.html"));
symlinkSync(outside, join(site, "out"));
after(() => rmSync(base, { recursive: true, force: true }));

async function refusal(work: Promise<unknown>, code: LocalPageError["code"], message: RegExp): Promise<void> {
  await assert.rejects(work, (error: unknown) => {
    assert.ok(error instanceof LocalPageError, String(error));
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
}

/** One request to the server, with the Host header given (Chromium sends its own). */
function fetchFrom(server: LocalPageServer, path: string, options: { host?: string; method?: string } = {}): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  const origin = new URL(server.origin);
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(origin.port), path, method: options.method ?? "GET", headers: { host: options.host ?? origin.host } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8"), headers: response.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("a page is named by its full path, a file: URL or a path in the home folder; web addresses and relative paths are not pages", () => {
  assert.deepEqual(localPagePath("/srv/site/index.html"), { path: "/srv/site/index.html", suffix: "" });
  assert.deepEqual(localPagePath("file:///srv/site/index.html?tab=2#count"), { path: "/srv/site/index.html", suffix: "?tab=2#count" });
  assert.deepEqual(localPagePath("file://localhost/srv/my%20site/index.html"), { path: "/srv/my site/index.html", suffix: "" });
  assert.deepEqual(localPagePath("~/site/index.html"), { path: join(homedir(), "site", "index.html"), suffix: "" });
  for (const other of ["https://example.com/", "http://localhost:3000/", "about:blank", "index.html", "site/index.html", "file://fileserver/share/index.html", "chrome://settings"]) {
    assert.equal(localPagePath(other), null, other);
  }
});

test("a helper opens page files only in the folders its node gave it, named as for its other tools", () => {
  assert.equal(pageInFolders("/home/mira/projects/counter/index.html", ["counter"]), true, "by the folder's label or last part");
  assert.equal(pageInFolders("file:///home/mira/projects/counter/site/index.html", ["/home/mira/projects/counter"]), true, "by its full path");
  assert.equal(pageInFolders("/home/mira/projects/other/index.html", ["counter", "/home/mira/projects/counter"]), false);
  assert.equal(pageInFolders("/home/mira/projects/counter-old/index.html", ["/home/mira/projects/counter"]), false, "a name that starts the same is another folder");
  assert.equal(pageInFolders("https://example.com/counter/index.html", ["counter"]), null, "a web address is not a page file");
});

test("a page inside a folder the work may read is served from that folder; the innermost folder that holds it", async () => {
  const page = await resolveLocalPage(join(site, "index.html"), [site]);
  assert.deepEqual(page, { root: site, real: join(site, "index.html"), rel: "index.html", suffix: "" });
  const byUrl = await resolveLocalPage(`${pathToFileURL(join(site, "index.html")).href}#count`, [base, site]);
  assert.equal(byUrl.root, site, "the folder nearest the page");
  assert.equal(byUrl.suffix, "#count");
  const folder = await resolveLocalPage(join(site, "docs"), [site]);
  assert.equal(folder.rel, "docs/index.html", "a folder opens its index.html");
});

test("outside the folders, `..`, a link out, hidden or key files, a folder without a page and /proc are refused with what to do", async () => {
  await refusal(resolveLocalPage(join(outside, "secret.html"), [site]), "refused", /outside the folders this work may read/);
  await refusal(resolveLocalPage(join(outside, "secret.html"), []), "refused", /outside the folders this work may read/);
  await refusal(resolveLocalPage(join(site, "linked.html"), [site]), "refused", /link/);
  await refusal(resolveLocalPage(join(site, "out", "secret.html"), [site]), "refused", /link/);
  await refusal(resolveLocalPage(`${site}/css/../index.html`, [site]), "refused", /\.\./);
  await refusal(resolveLocalPage(`file://${site}/css/%2e%2e/index.html`, [site]), "refused", /\.\./);
  await refusal(resolveLocalPage(join(site, ".env"), [site]), "refused", /hidden|key/i);
  await refusal(resolveLocalPage(join(site, ".hidden", "page.html"), [site]), "refused", /hidden/i);
  await refusal(resolveLocalPage(join(site, ".git", "config"), [site]), "refused", /hidden|git/i);
  await refusal(resolveLocalPage(join(site, "server.pem"), [site]), "refused", /key/i);
  await refusal(resolveLocalPage(join(site, "empty"), [site]), "refused", /index\.html/);
  await refusal(resolveLocalPage(join(site, "missing.html"), [site]), "not_found", /no file/i);
  await refusal(resolveLocalPage("/proc/self/environ", [site]), "refused", /outside the folders/);
  await refusal(resolveLocalPage("https://example.com/", [site]), "bad_input", /full path/);
});

test("the server answers only for its folder: its files, for its own host; never a listing, a link out, a hidden or key file", async () => {
  const server = await LocalPageServer.start(site);
  try {
    assert.match(server.origin, /^http:\/\/[0-9a-f]{32}\.localhost:\d+$/, "a random host on this computer");
    const page = await fetchFrom(server, "/index.html");
    assert.equal(page.status, 200);
    assert.match(page.body, /Count: 0/);
    assert.match(String(page.headers["content-type"]), /^text\/html/);
    assert.equal(page.headers["referrer-policy"], "no-referrer", "the page's address is never sent to other sites");
    assert.equal(page.headers["cache-control"], "no-store");
    assert.match((await fetchFrom(server, "/css/app.css")).body, /color: blue/);
    assert.match((await fetchFrom(server, "/")).body, /Count: 0/, "the folder's index.html");
    assert.equal((await fetchFrom(server, "/docs")).status, 301, "a folder without its slash goes to it, so relative links work");
    assert.equal((await fetchFrom(server, "/docs/")).status, 200);
    for (const path of ["/empty/", "/../outside/secret.html", "/%2e%2e/outside/secret.html", "/css/%2e%2e%2f%2e%2e%2foutside/secret.html", "/linked.html", "/out/secret.html", "/.env", "/.git/config", "/.hidden/page.html", "/server.pem", "/missing.html", "/proc/self/environ"]) {
      const answer = await fetchFrom(server, path);
      assert.equal(answer.status, 404, path);
      assert.doesNotMatch(answer.body, /outside the folder|API_KEY|core|PRIVATE KEY|hidden/, path);
    }
    assert.equal((await fetchFrom(server, "/index.html", { host: "127.0.0.1" })).status, 404, "another host name (DNS rebinding, a guess at the port) gets nothing");
    assert.equal((await fetchFrom(server, "/index.html", { method: "POST" })).status, 405);
    assert.equal(server.fileUrl(`${server.origin}/css/app.css?x=1`), `${pathToFileURL(join(site, "css", "app.css")).href}?x=1`, "the work reads the page's own address");
    assert.equal(server.fileUrl("https://example.com/css/app.css"), null);
    assert.equal(server.url({ root: site, real: join(site, "index.html"), rel: "index.html", suffix: "#count" }), `${server.origin}/index.html#count`);
  } finally {
    await server.stop();
  }
  await assert.rejects(fetchFrom(server, "/index.html"), "stopped: nothing listens there any more");
});
