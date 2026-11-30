/**
 * The browser broker against a real headless Chromium and a local HTTP server: reading and driving
 * pages, masked screenshots, console and network errors, uploads and downloads in the evidence
 * folder, recordings, tab ownership, the janitor, sensitive mode and the live view. Skipped when
 * this computer has no Chromium (`ensemble capture setup` installs one).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { BrowserBroker, isPublicUrl, BrowserError, checkUrl, type LiveFrame } from "./broker.js";
import { SEARCH_ENGINES } from "./search/engines.js";
import { SearchState, webSearch } from "./search/index.js";
import { findChromium } from "./chromium.js";
import { runBrowserTool } from "./tools.js";
import type { PrivacyRules } from "./privacy.js";
import { decodePng, isJpeg, probeVideo } from "../capture/probe.js";
import { chooseVideoEncoder, findFfmpegs } from "../capture/ffmpeg.js";

const chromium = findChromium({ headless: true });
const skip = chromium ? false : "no Chromium on this computer (run `ensemble capture setup`)";
const SECRET = "correct-horse-battery-staple";
const QUOTED_SECRET = 'S3cr"et\\w0rd!';

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Home</title>
    <h1 id="greeting">Hello</h1>
    <label>Name <input id="name"></label>
    <label>Password <input id="pw" type="password" value="hunter2-hunter2" style="width:200px;height:30px"></label>
    <label>Code <input id="otp" autocomplete="one-time-code" value="424242"></label>
    <button onclick="document.getElementById('greeting').textContent = 'Hi ' + document.getElementById('name').value; console.error('clicked the button'); setTimeout(() => { throw new Error('late failure'); });">Greet</button>
    <a href="/download">Get the report</a>
    <label>Attachment <input id="file" type="file" onchange="document.title = this.files[0].name + ':' + this.files[0].size"></label>
    <script>fetch('/missing').catch(() => {}); console.warn('starting up');</script>`,
  "/secret": `<!doctype html><title>Settings</title><p>Your key: ${SECRET}</p>`,
  "/plain": `<!doctype html><title>Plain</title><p style="font-size:40px">Nothing secret here</p>`,
  "/moving": `<!doctype html><title>Moving</title><style>#b{width:80px;height:80px;background:#06c;animation:m 1s linear infinite alternate}@keyframes m{to{transform:translateX(400px)}}</style><div id="b"></div>`,
  "/next": `<!doctype html><title>Next</title><p>Signed in</p>`,
  "/fields": `<!doctype html><title>Fields</title>
    <label>Password <input id="hint" type="password" placeholder="Enter your password" value="pl4ceholder-pass"></label>
    <label>Code <input autocomplete="one-time-code" placeholder="6 digits" value="913377"></label>
    <p>Shown: ${QUOTED_SECRET.replace(/</g, "&lt;")}</p>
    <iframe srcdoc="<input autocomplete='cc-number' value='4242 4242 4242 4242' style='width:300px;height:40px;font-size:24px'>" style="position:absolute;left:0;top:200px;width:400px;height:100px;border:0"></iframe>`,
  "/opener": `<!doctype html><title>Opener</title><button onclick="window.open('/next')">Sign in with a popup</button>`,
  "/cart": `<!doctype html><title>Your cart</title><button onclick="window.open('/pay', 'pay', 'width=520,height=640')">Continue</button>`,
  "/pay": `<!doctype html><title>Komoju: Payment</title><h1>Pay with UPI</h1><p>Total 4,999 INR</p>`,
  "/whoami": `<!doctype html><title>Who</title><p id="who"></p><script>document.title = [navigator.webdriver, navigator.userAgent, navigator.language].join("|");</script>`,
  "/robot": `<!doctype html><title>Robot or human?</title><p>Activate and hold the button to confirm that you're human.</p>`,
};
/** The headers the browser sent, by path. */
const seenHeaders = new Map<string, Record<string, string | string[] | undefined>>();

let server: Server;
let base = "";
let root = "";
const rules: PrivacyRules = { secretValues: [SECRET, QUOTED_SECRET] };

test.before(async () => {
  root = mkdtempSync(join(tmpdir(), "ensemble-broker-"));
  server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://x").pathname;
    seenHeaders.set(path, request.headers);
    if (path === "/session-start") {
      // A sign-in for the session only: no Max-Age, no Expires.
      response.writeHead(200, { "content-type": "text/html", "set-cookie": "portal=signed-in-7; Path=/; HttpOnly" });
      response.end("<!doctype html><title>Portal</title><p>Signed in for this session</p>");
      return;
    }
    if (path === "/session-who") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><title>${/portal=signed-in-7/.test(String(request.headers.cookie ?? "")) ? "Still signed in" : "Signed out"}</title>`);
      return;
    }
    if (path === "/download") {
      response.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="report.txt"' });
      response.end("quarterly numbers\n");
      return;
    }
    const page = PAGES[path];
    if (!page) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(page);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.after(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
  if (root) rmSync(root, { recursive: true, force: true });
});

function newBroker(over: ConstructorParameters<typeof BrowserBroker>[0] = {}): BrowserBroker {
  return new BrowserBroker({ dataHome: join(root, `data-${Math.random().toString(36).slice(2)}`), privacy: () => rules, ...over });
}

function evidence(name: string): string {
  const dir = join(root, "evidence", name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const refOf = (snapshot: string, pattern: RegExp) => {
  const match = pattern.exec(snapshot);
  assert.ok(match, `no ${pattern} in:\n${snapshot}`);
  return match[1]!;
};

async function rejects(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof BrowserError && error.code === code);
}

test("only web pages open: file, javascript and other schemes are refused", () => {
  assert.throws(() => checkUrl("file:///etc/passwd"), (error: unknown) => error instanceof BrowserError && error.code === "refused");
  assert.throws(() => checkUrl("javascript:alert(1)"), (error: unknown) => error instanceof BrowserError && error.code === "refused");
  assert.throws(() => checkUrl("chrome://settings"), (error: unknown) => error instanceof BrowserError && error.code === "refused");
  assert.throws(() => checkUrl("not a url"), (error: unknown) => error instanceof BrowserError && error.code === "bad_input");
  assert.equal(checkUrl("http://localhost:3000/a"), "http://localhost:3000/a");
});

test("a page file inside a folder the work may read opens without a server of its own: nothing outside the folder reaches it, and its address ends with the work's last tab", { skip, timeout: 90_000 }, async () => {
  const site = join(root, "local-site");
  const outside = join(root, "local-outside");
  mkdirSync(site, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const secret = pathToFileURL(join(outside, "secret.txt")).href;
  writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET-TEXT");
  writeFileSync(join(outside, "x.js"), "document.title = 'leaked';");
  symlinkSync(outside, join(site, "out"));
  writeFileSync(join(site, "app.js"), "document.getElementById('app').textContent = 'root-relative ok';");
  writeFileSync(
    join(site, "index.html"),
    `<!doctype html><title>Counter</title><p id="app"></p><p id="count">Count: 0</p>
    <button onclick="const p = document.getElementById('count'); p.textContent = 'Count: ' + (Number(p.textContent.split(': ')[1]) + 1)">Add one</button>
    <img src="${secret}">
    <script src="out/x.js"></script>
    <script src="/app.js"></script>
    <script>fetch(${JSON.stringify(secret)}).then((r) => r.text()).then((t) => { document.title = t; }, () => undefined);</script>`,
  );
  // What a hostile page in the folder would try: frames of a file outside it, through a link out, and above the folder's top.
  writeFileSync(join(site, "probe.html"), `<!doctype html><title>Probe</title><iframe src="${secret}"></iframe><iframe id="linked" src="out/secret.txt"></iframe><iframe id="above" src="/../local-outside/secret.txt"></iframe>`);
  const broker = newBroker();
  try {
    const operation = "job-local";
    const opened = await runBrowserTool(broker, "browser_open", { url: join(site, "index.html") }, { operation, evidenceDir: evidence("local"), localRoots: [site] });
    assert.ok(opened.ok, JSON.stringify(opened));
    const tab = (opened.result as { tab: string }).tab;
    const page = broker.pageFor(operation, tab);
    const served = new URL(page.url());
    assert.match(served.hostname, /^[0-9a-f]{32}\.localhost$/, "a one-off address of this computer, never file:");
    assert.equal((opened.result as { url: string }).url, pathToFileURL(join(site, "index.html")).href, "the work reads the page's own path");
    await page.waitForLoadState("load");
    const op = broker.operation(operation);
    for (let click = 0; click < 3; click += 1) await op.click(tab, refOf((await op.snapshot(tab)).snapshot, /button "Add one"[^\n]*\[ref=(\w+)\]/));
    const snap = await op.snapshot(tab);
    assert.match(snap.snapshot, /Count: 3/);
    assert.match(snap.snapshot, /root-relative ok/, "an address from the folder's top works");
    assert.equal(snap.title, "Counter", "no script from outside the folder ran, and no file: was read");
    const shot = await op.screenshot(tab, { name: "counter" });
    assert.ok(existsSync(shot.path));
    assert.equal(shot.held, false);
    assert.equal(shot.url, pathToFileURL(join(site, "index.html")).href);

    const probe = await op.open(join(site, "probe.html"));
    const frames = broker.pageFor(operation, probe.tab).frames().slice(1);
    assert.equal(frames.length, 3);
    assert.ok(frames.every((frame) => !frame.url().startsWith("file:")), "an http page loads no file:");
    for (const frame of frames.filter((frame) => frame.url())) assert.doesNotMatch(await frame.content(), /OUTSIDE-SECRET-TEXT/, frame.url());

    await rejects(op.open(join(outside, "secret.txt")), "refused");
    await rejects(op.open(join(site, "out", "secret.txt")), "refused");
    await rejects(broker.operation("job-no-folder").open(pathToFileURL(join(site, "index.html")).href), "refused");
    const offline = await broker.operation("job-offline", { localRoots: [site], loopbackOnly: true }).open(join(site, "index.html"));
    assert.equal(offline.status, 200, "this computer's own address, so work with the internet off opens it too");

    await op.close(probe.tab);
    assert.equal((await fetch(`${served.origin.replace(served.hostname, "127.0.0.1")}/index.html`)).status, 404, "still up while a tab of the work is open, and only for its own host name");
    await op.close(tab);
    await assert.rejects(fetch(`${served.origin.replace(served.hostname, "127.0.0.1")}/index.html`), "nothing listens there once the work's last tab closed");
  } finally {
    await broker.shutdown();
  }
});

test("sites see a person's Chrome (no webdriver, no HeadlessChrome, the computer's language), and a human check is named", { skip, timeout: 90_000 }, async () => {
  const broker = newBroker();
  try {
    broker.operation("job-look");
    for (const tab of [await broker.open("job-look", `${base}/whoami`), await broker.open("job-look", `${base}/whoami`, { private: true })]) {
      const [webdriver, agent, language] = (await broker.list("job-look")).find((row) => row.tab === tab.tab)!.title.split("|");
      assert.equal(webdriver, "false", tab.tab);
      assert.doesNotMatch(agent!, /Headless/);
      assert.match(agent!, /Chrome\/\d+\.0\.0\.0/);
      assert.ok(language, "a language");
      const headers = seenHeaders.get("/whoami")!;
      assert.doesNotMatch(String(headers["user-agent"]), /Headless/);
      assert.match(String(headers["accept-language"]), /^[a-z]{2}/);
    }
    const robot = await runBrowserTool(broker, "browser_open", { url: `${base}/robot` }, { operation: "job-look" });
    assert.ok(robot.ok);
    assert.match(robot.summary, /human check.*browser_login_needed \(purpose: "human_check"\)/s);
    assert.equal((robot.result as { humanCheck?: string }).humanCheck, "\u201cRobot or human?\u201d");
    const plain = await runBrowserTool(broker, "browser_open", { url: `${base}/plain` }, { operation: "job-look" });
    assert.ok(plain.ok && !/human check/.test(plain.summary));
  } finally {
    await broker.shutdown();
  }
});

test("opens, reads, types and clicks; snapshots hide password and code values; errors are collected", { skip, timeout: 90_000 }, async () => {
  const broker = newBroker();
  try {
    const op = broker.operation("job-read", { evidenceDir: evidence("read") });
    const opened = await op.open(`${base}/`);
    assert.equal(opened.status, 200);
    assert.equal(opened.title, "Home");
    assert.equal(opened.profile, "default");
    const snap = await op.snapshot(opened.tab);
    assert.match(snap.snapshot, /heading "Hello"/);
    assert.ok(!snap.snapshot.includes("hunter2-hunter2"), "the password value is not in the snapshot");
    assert.ok(!snap.snapshot.includes("424242"), "the one-time code is not in the snapshot");
    assert.match(snap.snapshot, /textbox "Password" \[ref=\w+\]: \[hidden\]/);
    await op.type(opened.tab, refOf(snap.snapshot, /textbox "Name" \[ref=(\w+)\]/), "Ada");
    await op.click(opened.tab, refOf(snap.snapshot, /button "Greet" \[ref=(\w+)\]/));
    await op.wait(opened.tab, { text: "Hi Ada", timeoutMs: 5_000 });
    const after = await op.snapshot(opened.tab);
    assert.match(after.snapshot, /heading "Hi Ada"/);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const errors = await op.console(opened.tab, { level: "error" });
    assert.ok(errors.messages.some((entry) => entry.text.includes("clicked the button")));
    assert.ok(errors.messages.some((entry) => entry.type === "pageerror" && entry.text.includes("late failure")));
    assert.ok(!errors.messages.some((entry) => entry.text.includes("starting up")), "warnings are not errors");
    const all = await op.console(opened.tab);
    assert.ok(all.messages.some((entry) => entry.type === "warning" && entry.text.includes("starting up")));
    const network = op.networkErrors(opened.tab);
    assert.ok(network.errors.some((entry) => entry.url.endsWith("/missing") && entry.status === 404));
    await rejects(op.type(opened.tab, refOf(after.snapshot, /textbox "Name" \[ref=(\w+)\]/), `my ${SECRET}`), "refused");
    await rejects(op.click(opened.tab, "e1 >> css=body"), "bad_input");
    const tabs = await op.tabs();
    assert.deepEqual(tabs.map((tab) => tab.tab), [opened.tab]);
  } finally {
    await broker.shutdown();
  }
});

test("a screenshot masks password and code fields and is held when the page shows a saved secret", { skip, timeout: 90_000 }, async () => {
  const broker = newBroker();
  try {
    const dir = evidence("shots");
    const op = broker.operation("job-shots", { evidenceDir: dir });
    const opened = await op.open(`${base}/`);
    const shot = await op.screenshot(opened.tab, { name: "home" });
    assert.equal(shot.path, join(dir, "home.png"));
    assert.equal(shot.held, false);
    assert.ok((shot.masked ?? 0) >= 2);
    const image = await decodePng(readFileSync(shot.path));
    const box = await broker.pageFor("job-shots", opened.tab).locator("#pw").boundingBox();
    assert.ok(box);
    const at = (Math.round(box.y + box.height / 2) * image.width + Math.round(box.x + box.width / 2)) * 4;
    assert.deepEqual([...image.data.subarray(at, at + 3)], [255, 0, 255], "the password field is covered by the mask colour");
    const small = await op.screenshot(opened.tab, { viewport: { width: 400, height: 300 }, name: "small" });
    assert.equal(small.width, 400);
    assert.equal(small.height, 300);
    assert.deepEqual(broker.pageFor("job-shots", opened.tab).viewportSize(), { width: 1280, height: 800 }, "the viewport is restored");
    await op.open(`${base}/secret`, { tab: opened.tab });
    const secret = await op.screenshot(opened.tab, { name: "secret" });
    assert.equal(secret.held, true);
    assert.match(secret.reason ?? "", /saved secret/);
    const snap = await op.snapshot(opened.tab);
    assert.ok(!snap.snapshot.includes(SECRET));
    assert.match(snap.snapshot, /\[hidden\]/);
    const withToken = await op.open(`${base}/plain?access_token=abc123secret&page=2`, { tab: opened.tab });
    assert.equal(withToken.url, `${base}/plain?access_token=[redacted]&page=2`, "secret query values never reach the agent");
  } finally {
    await broker.shutdown();
  }
});

test("values split by a placeholder, secrets with quotes, and code fields inside frames stay hidden", { skip, timeout: 60_000 }, async () => {
  const broker = newBroker();
  try {
    const op = broker.operation("job-fields", { evidenceDir: evidence("fields") });
    const opened = await op.open(`${base}/fields`);
    const snap = await op.snapshot(opened.tab);
    for (const value of ["pl4ceholder-pass", "913377", 'S3cr\\"et', "w0rd!"]) assert.ok(!snap.snapshot.includes(value), `${value} is not in:\n${snap.snapshot}`);
    assert.match(snap.snapshot, /placeholder: Enter your password/, "the placeholder stays");
    const shot = await op.screenshot(opened.tab, { name: "fields" });
    assert.ok((shot.masked ?? 0) >= 3, "fields in frames are counted");
    const image = await decodePng(readFileSync(shot.path));
    const at = (220 * image.width + 150) * 4;
    assert.deepEqual([...image.data.subarray(at, at + 3)], [255, 0, 255], "the card field inside the frame is masked");
    assert.equal(shot.held, true, "the quoted secret on the page holds the screenshot");
  } finally {
    await broker.shutdown();
  }
});

test("a trace covers its whole context: it is refused next to a sensitive page and dropped when a popup signs in", { skip, timeout: 60_000 }, async () => {
  const broker = newBroker();
  try {
    const op = broker.operation("job-trace", { evidenceDir: evidence("trace") });
    const opener = await op.open(`${base}/opener`, { private: true });
    await op.record(opener.tab, { kind: "trace", action: "start" });
    const snap = await op.snapshot(opener.tab);
    await op.click(opener.tab, refOf(snap.snapshot, /button "Sign in with a popup" \[ref=(\w+)\]/));
    await waitFor(() => broker.status().tabs === 2, 5_000);
    const popup = (await op.tabs()).find((tab) => tab.tab !== opener.tab)!;
    await broker.markSensitive(popup.tab, true);
    await rejects(op.record(opener.tab, { kind: "trace", action: "stop" }), "not_found");
    await rejects(op.record(opener.tab, { kind: "trace", action: "start" }), "busy");
    await broker.markSensitive(popup.tab, false);
    await op.record(opener.tab, { kind: "trace", action: "start" });
    const stopped = await op.record(opener.tab, { kind: "trace", action: "stop" });
    assert.ok(stopped.file && existsSync(stopped.file.path));
  } finally {
    await broker.shutdown();
  }
});

test("sites the owner marked are never captured, or held for a preview", { skip, timeout: 60_000 }, async () => {
  const marked: PrivacyRules = { neverCapture: [] };
  const broker = newBroker({ privacy: () => marked });
  try {
    const op = broker.operation("job-sites", { evidenceDir: evidence("sites") });
    const opened = await op.open(`${base}/plain`);
    marked.previewFirst = ["127.0.0.1"];
    const held = await op.screenshot(opened.tab);
    assert.equal(held.held, true);
    assert.match(held.reason ?? "", /see captures of this site/);
    marked.neverCapture = [base];
    await rejects(op.screenshot(opened.tab), "refused");
    await rejects(op.snapshot(opened.tab), "refused");
    await rejects(op.record(opened.tab, { kind: "video", action: "start" }), "refused");
  } finally {
    await broker.shutdown();
  }
});

test("uploads only regular files from the evidence folder; downloads land in it", { skip, timeout: 90_000 }, async () => {
  const broker = newBroker();
  try {
    const dir = evidence("files");
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "not for upload");
    writeFileSync(join(dir, "photo.txt"), "twelve bytes");
    writeFileSync(join(dir, ".env"), "TOKEN=1");
    symlinkSync(outside, join(dir, "link.txt"));
    const op = broker.operation("job-files", { evidenceDir: dir });
    const opened = await op.open(`${base}/`);
    const snap = await op.snapshot(opened.tab);
    const fileRef = refOf(snap.snapshot, /button "Attachment" \[ref=(\w+)\]/);
    const sent = await op.upload(opened.tab, fileRef, join(dir, "photo.txt"));
    assert.equal(sent.size, 12);
    await op.wait(opened.tab, { url: "**/", timeoutMs: 1_000 });
    assert.equal(await broker.pageFor("job-files", opened.tab).title(), "photo.txt:12");
    await rejects(op.upload(opened.tab, fileRef, outside), "refused");
    await rejects(op.upload(opened.tab, fileRef, join(dir, "link.txt")), "refused");
    await rejects(op.upload(opened.tab, fileRef, join(dir, ".env")), "refused");
    const saved = await op.download(opened.tab, { ref: refOf(snap.snapshot, /link "Get the report" \[ref=(\w+)\]/) });
    assert.equal(saved.name, "report.txt");
    assert.equal(saved.path, join(dir, "report.txt"));
    assert.equal(readFileSync(saved.path, "utf8"), "quarterly numbers\n");
  } finally {
    await broker.shutdown();
  }
});

test("Ensemble's own reading profile: a tool call cannot open it; nothing in it reaches this computer's network, by any redirect, popup, socket or worker; web_search reads an engine there", { skip, timeout: 120_000 }, async () => {
  // A "public" site on 127.0.0.1 (public for this test only) and a private one on 127.0.0.2 that must never be reached.
  const reached: string[] = [];
  const lan = createServer((request, response) => {
    reached.push(String(request.url));
    response.end("private");
  });
  lan.on("upgrade", (request, socket) => {
    reached.push(`ws ${String(request.url)}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => lan.listen(0, "127.0.0.2", resolve));
  const privateUrl = `http://127.0.0.2:${(lan.address() as AddressInfo).port}`;
  const site = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://x").pathname;
    const send = (body: string) => (response.writeHead(200, { "content-type": "text/html" }), response.end(body));
    if (path === "/to-lan") return void (response.writeHead(302, { location: `${privateUrl}/redirected` }), response.end());
    if (path === "/hop1") return void (response.writeHead(302, { location: "/hop2" }), response.end());
    if (path === "/hop2") return void (response.writeHead(302, { location: `${privateUrl}/second-hop` }), response.end());
    if (path === "/hop-public") return void (response.writeHead(302, { location: "/landed" }), response.end());
    if (path === "/pixel") return void (response.writeHead(302, { location: `${privateUrl}/pixel` }), response.end());
    if (path === "/landed") return send("<title>Landed</title><p>a public page after a public hop</p>");
    if (path === "/sw.js") return void (response.writeHead(200, { "content-type": "text/javascript" }), response.end("self.addEventListener('fetch', () => {});"));
    if (path === "/engine") return send(`<div class="result results_links"><h2><a class="result__a" href="https://docs.example.org/slm">Small models on phones</a></h2><a class="result__snippet">How small models run on phones.</a></div>`);
    send(`<title>Busy page</title><img src="/pixel"><script>
      window.open(${JSON.stringify(`${privateUrl}/popup`)});
      try { new WebSocket(${JSON.stringify(`${privateUrl.replace("http", "ws")}/socket`)}); } catch {}
      fetch(${JSON.stringify(`${privateUrl}/fetch`)}).catch(() => {});
      navigator.serviceWorker && navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    </script>`);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const publicUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  const broker = newBroker({ publicHostsForTests: ["127.0.0.1"] });
  try {
    broker.operation("job-web");
    await assert.rejects(broker.open("job-web", `${base}/plain`, { profile: "search" }), /Ensemble's own browser profile/);
    const open = await runBrowserTool(broker, "browser_open", { url: `${base}/plain`, profile: "search" }, { operation: "job-web" });
    assert.equal(open.ok, false, "browser_open cannot use it either");
    const guarded = (url: string) => broker.open("job-web", url, { profile: "search", ensembleProfile: true });

    for (const path of ["/to-lan", "/hop1", "/"]) {
      const tab = await guarded(`${publicUrl}${path}`);
      await broker.pageFor("job-web", tab.tab).waitForTimeout(1_500);
      await broker.close("job-web", tab.tab);
    }
    assert.deepEqual(reached, [], `no redirect, second hop, subresource, popup, socket or fetch reached the private server: ${reached.join(", ")}`);

    const hop = await guarded(`${publicUrl}/hop-public`);
    const page = broker.pageFor("job-web", hop.tab);
    await page.waitForURL("**/landed", { timeout: 5_000 });
    assert.match(await page.title(), /Landed/, "a public hop is followed");
    assert.equal(broker.keptPublic("job-web", hop.tab), true);
    await broker.close("job-web", hop.tab);

    const busy = await guarded(`${publicUrl}/`);
    await broker.pageFor("job-web", busy.tab).waitForTimeout(1_500);
    assert.equal(await broker.pageFor("job-web", busy.tab).evaluate("navigator.serviceWorker.getRegistrations().then((rows) => rows.length)"), 0, "no service worker in Ensemble's own profile");
    assert.equal((await broker.list("job-web")).length, 1, "its popup closed at once");
    assert.equal(broker.pageFor("job-web", busy.tab).context().pages().length, 1);
    await broker.close("job-web", busy.tab);

    assert.equal(await isPublicUrl(`${base}/plain`), false);
    assert.equal(await isPublicUrl("http://192.168.1.1/"), false);
    assert.equal(await isPublicUrl("http://[::ffff:7f00:1]/"), false);
    assert.equal(await isPublicUrl("http://router.local/"), false);

    // web_search's own path through this profile: a (fake) engine page is opened and read.
    const engine = { id: "fake", name: "Fake", family: "fake", url: (query: string) => `${publicUrl}/engine?q=${encodeURIComponent(query)}`, read: SEARCH_ENGINES[0]!.read };
    const found = await webSearch(broker, "job-web", { query: "small models phones" }, { engines: [engine], sources: [], state: new SearchState(null) });
    assert.deepEqual(found.hits.map((hit) => hit.url), ["https://docs.example.org/slm"], JSON.stringify(found.tried));
  } finally {
    await broker.shutdown();
    lan.closeAllConnections();
    lan.close();
    site.closeAllConnections();
    site.close();
  }
});

test("a tab belongs to one operation: others can neither see nor drive it", { skip, timeout: 60_000 }, async () => {
  const broker = newBroker();
  try {
    const mine = broker.operation("job-a", { evidenceDir: evidence("a") });
    const theirs = broker.operation("job-b", { evidenceDir: evidence("b") });
    const opened = await mine.open(`${base}/plain`);
    assert.deepEqual(await theirs.tabs(), []);
    await rejects(theirs.snapshot(opened.tab), "not_yours");
    await rejects(theirs.click(opened.tab, "e1"), "not_yours");
    await rejects(theirs.screenshot(opened.tab), "not_yours");
    await rejects(theirs.close(opened.tab), "not_yours");
    await rejects(theirs.open(`${base}/next`, { tab: opened.tab }), "not_yours");
    const second = await theirs.open(`${base}/next`);
    assert.notEqual(second.tab, opened.tab);
    assert.equal((await mine.tabs()).length, 1);
    await theirs.release();
    assert.equal((await mine.tabs()).length, 1, "releasing one operation leaves the other's tabs");
  } finally {
    await broker.shutdown();
  }
});

test("a window a click opens is a tab of the same work: the click says so, browser_tabs lists it, it is captured and closed like any tab, and it shares its opener's lease", { skip, timeout: 60_000 }, async () => {
  let clock = Date.now();
  const broker = newBroker({ now: () => clock, leaseMs: 60_000 });
  const closed: unknown[] = [];
  broker.events.on("tabClosed", (event) => closed.push(event));
  const context = { operation: "node-popup", evidenceDir: evidence("popup") };
  const run = async (name: string, input: Record<string, unknown>) => {
    const done = await runBrowserTool(broker, name, input, context);
    assert.ok(done.ok, JSON.stringify(done));
    return done as { ok: true; summary: string; result: any };
  };
  try {
    const cart = (await run("browser_open", { url: `${base}/cart`, private: true })).result.tab as string;
    const ref = refOf((await run("browser_snapshot", { tab: cart })).summary, /button "Continue" \[ref=(\w+)\]/);
    const clicked = await run("browser_click", { tab: cart, ref });
    const site = new URL(base).host;
    const popup = /It opened a new window (t\d+) \(Komoju: Payment, ([^)]+)\): use tab \1\./.exec(clicked.summary);
    assert.ok(popup, clicked.summary);
    assert.equal(popup[2], site);
    const pay = popup[1]!;
    assert.deepEqual(clicked.result.opened, [{ tab: pay, title: "Komoju: Payment", url: `${base}/pay`, site, openedBy: cart }]);
    assert.equal(clicked.result.tab, cart, "the click's own tab is still the one it acted on");

    const tabs = await run("browser_tabs", {});
    assert.match(tabs.summary, new RegExp(`^${pay}: Komoju: Payment \\(${site.replace(/\./g, "\\.")}\\), a window ${cart} opened$`, "m"));
    const listed = (tabs.result.tabs as Array<Record<string, unknown>>).find((tab) => tab.tab === pay)!;
    assert.deepEqual([listed.popup, listed.openedBy], [true, cart]);
    assert.equal((tabs.result.tabs as Array<Record<string, unknown>>).find((tab) => tab.tab === cart)!.popup, undefined);

    const shot = await run("browser_screenshot", { tab: pay });
    assert.ok(existsSync(shot.result.path), "a popup is captured like any tab");
    assert.match((await run("browser_snapshot", { tab: pay })).summary, /Pay with UPI/);

    // A second window, closed by the agent: the broker says who closed it.
    const again = await run("browser_click", { tab: cart, ref });
    assert.equal(again.result.opened, undefined, "the same named window is not a new tab");
    await run("browser_close", { tab: pay });
    assert.deepEqual(closed, [{ tab: pay, operation: "node-popup", by: "agent" }]);
    const reopened = await run("browser_click", { tab: cart, ref });
    const next = reopened.result.opened[0].tab as string;

    // One lease: using the popup keeps its opener, and the other way round.
    clock += 50_000;
    await run("browser_snapshot", { tab: next });
    clock += 50_000;
    assert.deepEqual((await broker.sweep()).closedTabs, [], "the opener was kept by its popup's use");
    // Never closed while its opener is held for the owner.
    broker.holdTab(cart, true);
    clock += 61_000;
    assert.deepEqual((await broker.sweep()).closedTabs, []);
    broker.holdTab(cart, false);
    assert.deepEqual((await broker.sweep()).closedTabs.sort(), [cart, next].sort());
    assert.deepEqual(closed.slice(1).map((event) => (event as { by: string }).by), ["lease", "lease"]);
  } finally {
    await broker.shutdown();
  }
});

test("the janitor closes tabs whose lease ran out, then the idle browser", { skip, timeout: 60_000 }, async () => {
  let clock = Date.now();
  const broker = newBroker({ now: () => clock, leaseMs: 60_000, idleBrowserMs: 120_000 });
  try {
    const op = broker.operation("job-lease");
    const first = await op.open(`${base}/plain`);
    clock += 50_000;
    await op.snapshot(first.tab);
    clock += 50_000;
    assert.deepEqual((await broker.sweep()).closedTabs, [], "using a tab renews its lease");
    clock += 61_000;
    const swept = await broker.sweep();
    assert.deepEqual(swept.closedTabs, [first.tab]);
    assert.deepEqual(await op.tabs(), []);
    await rejects(op.snapshot(first.tab), "not_found");
    assert.equal(broker.status().contexts.length, 1, "the browser stays for a while after its last tab");
    clock += 121_000;
    assert.deepEqual((await broker.sweep()).closedContexts, ["profile:default"]);
    assert.equal(broker.status().contexts.length, 0);
    const again = await broker.operation("job-lease").open(`${base}/plain`);
    assert.equal(again.title, "Plain", "a new browser starts on the next open");
  } finally {
    await broker.shutdown();
  }
});

test("a sensitive tab refuses capture and actions, pauses the live view, and comes back", { skip, timeout: 90_000 }, async () => {
  const frames: LiveFrame[] = [];
  const broker = newBroker({ liveViewMs: 250 });
  try {
    const op = broker.operation("job-live", { evidenceDir: evidence("live"), onLiveFrame: (frame) => frames.push(frame) });
    const opened = await op.open(`${base}/moving`);
    await waitFor(() => frames.filter((frame) => frame.jpeg).length >= 2, 5_000);
    const live = frames.filter((frame) => frame.jpeg);
    for (const frame of live) {
      assert.ok(isJpeg(frame.jpeg!), "frames are JPEG");
      assert.ok(frame.jpeg!.length < 150_000, "frames are small");
      assert.equal(frame.tab, opened.tab);
    }
    await broker.markSensitive(opened.tab, true);
    await waitFor(() => frames.some((frame) => frame.paused === "sensitive"), 5_000);
    const pausedAt = frames.length;
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.ok(frames.slice(pausedAt).every((frame) => !frame.jpeg), "no picture while sensitive");
    await rejects(op.snapshot(opened.tab), "sensitive");
    await rejects(op.screenshot(opened.tab), "sensitive");
    await rejects(op.record(opened.tab, { kind: "video", action: "start" }), "sensitive");
    await rejects(op.click(opened.tab, "e1"), "sensitive");
    await rejects(op.console(opened.tab), "sensitive");
    assert.equal((await op.tabs())[0]!.sensitive, true);
    await op.wait(opened.tab, { url: "**/moving", timeoutMs: 2_000 });
    // Taken over from the web, its live view says so instead of "signing in".
    broker.markControlled(opened.tab, true);
    await waitFor(() => frames.some((frame) => frame.paused === "controlled"), 5_000);
    broker.markControlled(opened.tab, false);
    await broker.markSensitive(opened.tab, false);
    const resumedAt = frames.length;
    await waitFor(() => frames.slice(resumedAt).some((frame) => frame.jpeg), 5_000);
    assert.equal((await op.snapshot(opened.tab)).tab, opened.tab, "it can be read again");
    await op.close(opened.tab);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const closedAt = frames.length;
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(frames.length, closedAt, "the live view stops with the last tab");
  } finally {
    await broker.shutdown();
  }
});

test("Ensemble's own sign-in code reads a sensitive tab, keeps it open, shows it only on a screen, and keeps it through a browser restart", { skip, timeout: 90_000 }, async () => {
  // No display here, whatever this machine has: the tab cannot be shown in a window. (macOS and Windows always have one.)
  const broker = newBroker({ env: { PATH: process.env.PATH }, platform: "linux" });
  try {
    const op = broker.operation("job-signin");
    const opened = await op.open(`${base}/next`);
    await broker.markSensitive(opened.tab, true);
    const owner = broker.ownerTab(opened.tab);
    assert.deepEqual([owner.operation, owner.profile, owner.sensitive], ["job-signin", "default", true]);
    assert.equal(await owner.page.title(), "Next", "the broker's own code reads the page no agent can");
    await rejects(op.snapshot(opened.tab), "sensitive");
    const before = Date.parse((await op.tabs())[0]!.expiresAt);
    broker.keepTab(opened.tab, 3_600_000);
    assert.ok(Date.parse((await op.tabs())[0]!.expiresAt) > before + 60_000, "a waiting sign-in keeps its tab");
    assert.equal(broker.hasWindow(), false);
    const shown = await broker.showTab(opened.tab);
    assert.equal(shown.shown, false);
    assert.equal(!shown.shown && shown.reason, "no_display");
    const restarted = await broker.restartProfile("default", { headless: true });
    assert.equal(restarted.tabs, 1);
    const again = broker.ownerTab(opened.tab);
    assert.notEqual(again.page, owner.page, "a new page under the same tab id");
    assert.equal(again.sensitive, true, "still sensitive");
    assert.match(again.page.url(), /\/next$/, "at the address it showed");
    assert.equal((await op.tabs()).length, 1, "the old page closing did not close the tab");
    await broker.markSensitive(opened.tab, false);
    assert.match((await op.snapshot(opened.tab)).snapshot, /Signed in/);
  } finally {
    await broker.shutdown();
  }
});

test("session cookies survive the browser's restarts and its last tab closing: kept every 30 s and before it closes, in a 0600 file in the profile, and put back when it starts", { skip, timeout: 90_000 }, async () => {
  const dataHome = join(root, `data-session-${Math.random().toString(36).slice(2)}`);
  const first = newBroker({ dataHome });
  try {
    const op = first.operation("job-session");
    const opened = await op.open(`${base}/session-start`);
    const context = first.ownerTab(opened.tab).context;
    assert.ok((await context.cookies()).some((cookie) => cookie.name === "portal" && cookie.expires === -1), "a session cookie");
    // A restart for a window, and back: it is still signed in.
    await first.restartProfile("default", { headless: true });
    assert.equal((await op.tabs()).length, 1);
    assert.ok((await first.ownerTab(opened.tab).context.cookies()).some((cookie) => cookie.name === "portal" && cookie.value === "signed-in-7" && cookie.expires === -1), "back after the restart");
    const file = join(dataHome, "browser", "default", "ensemble-session-cookies.json");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    // Its last tab closing ends Chromium's session (the janitor, browser_close): the next tab is still signed in.
    await op.close(opened.tab);
    const next = await op.open(`${base}/session-who`);
    assert.equal((await op.tabs()).find((tab) => tab.tab === next.tab)?.title, "Still signed in");
  } finally {
    await first.shutdown();
  }
  // Ensemble restarted: a new broker on the same profile is still signed in.
  const second = newBroker({ dataHome });
  try {
    const op = second.operation("job-session-2");
    const opened = await op.open(`${base}/session-who`);
    assert.equal((await op.tabs()).find((tab) => tab.tab === opened.tab)?.title, "Still signed in");
    // Signed out in the meantime: it is not brought back.
    await second.ownerTab(opened.tab).context.clearCookies();
  } finally {
    await second.shutdown();
  }
  const third = newBroker({ dataHome });
  try {
    const op = third.operation("job-session-3");
    const opened = await op.open(`${base}/session-who`);
    assert.equal((await op.tabs()).find((tab) => tab.tab === opened.tab)?.title, "Signed out");
  } finally {
    await third.shutdown();
  }
});

test("records a tab's video and a private tab's trace into the evidence folder", { skip, timeout: 120_000 }, async (t) => {
  const broker = newBroker();
  try {
    const dir = evidence("record");
    const op = broker.operation("job-record", { evidenceDir: dir });
    const priv = await op.open(`${base}/moving`, { private: true });
    assert.equal(priv.profile, null);
    await op.record(priv.tab, { kind: "trace", action: "start" });
    await op.open(`${base}/next`, { tab: priv.tab });
    const trace = await op.record(priv.tab, { kind: "trace", action: "stop", name: "flow" });
    assert.equal(trace.file?.path, join(dir, "flow.zip"));
    assert.equal(readFileSync(trace.file!.path).subarray(0, 2).toString("latin1"), "PK");
    if (!chooseVideoEncoder(await findFfmpegs())) return t.skip("no video encoder on this computer");
    const tab = await op.open(`${base}/moving`);
    await op.record(tab.tab, { kind: "video", action: "start", fps: 10 });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const video = await op.record(tab.tab, { kind: "video", action: "stop" });
    const file = video.file!;
    assert.ok(existsSync(file.path));
    const probe = await probeVideo(file.path);
    assert.ok(probe.frames >= 12 && probe.frames <= 20, `about 15 frames at 10 fps, got ${probe.frames}`);
    assert.equal(probe.width, 1280);
    assert.ok(file.poster && existsSync(file.poster.path));
  } finally {
    await broker.shutdown();
  }
});

async function waitFor(condition: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
