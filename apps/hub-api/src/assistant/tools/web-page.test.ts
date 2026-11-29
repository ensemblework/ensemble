/**
 * hub_read_web_page: a public page read as the model reads it, through save-file.ts's guards. Pages are
 * accepted only in page mode; private addresses stay refused there, whether given or reached by a redirect.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import "../../runtime/test-env.js";

const { fetchPublicFile, privateAddress, setSaveFileNetworkForTests } = await import("./save-file.js");
const { probePublicLink } = await import("./save-file.js");
const { LINK_READ_BYTES, linkDoubts, oneTimeLink, readFetched, PAGE_TEXT_CHARS, setLinkCheckTimesForTests, setWebArchiveForTests, webPageTools } = await import("./web-page.js");
const { makePdf } = await import("../../files/testing.js");

const SITE = "pages.example.test";
const ARCHIVE = "archive.example.test";
let flaky = 0;
const archiveAsked: string[] = [];
const INTRANET = "intranet.example.test";
const ELSEWHERE = "elsewhere.example.test";
/** Every request the test site answered, as "METHOD /path". */
const requests: string[] = [];
let port = 0;
const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
const PRODUCT = `<!doctype html><html><head><title>Kettle K2 | Shop</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Kettle K2","offers":{"@type":"Offer","price":"2499","priceCurrency":"INR","availability":"https://schema.org/InStock"}}</script>
</head><body><nav>Home · Kitchen · Sale</nav><main><h1>Kettle K2</h1><p>${"A steel kettle that boils a litre in three minutes. ".repeat(12)}</p>
<h2>Specifications</h2><table><tr><th>Capacity</th><td>1.7 litres</td></tr><tr><th>Power</th><td>1500 W</td></tr></table></main></body></html>`;
const LONG = `<!doctype html><html><head><title>Release schedule</title></head><body><main><h1>Releases</h1><p>${"Background text about the project and its history. ".repeat(200)}</p><h2>Release schedule</h2><p>Version 4.0 final ships on 2025-10-07.</p></main></body></html>`;

const site = createServer((request, response) => {
  requests.push(`${request.method} ${request.url}`);
  const send = (status: number, type: string, body: string | Buffer) => {
    response.writeHead(status, { "content-type": type });
    response.end(body);
  };
  const redirect = (status: number, location: string) => {
    response.writeHead(status, { location });
    response.end();
  };
  // hub_check_links: pages that answer, but maybe not with the page meant.
  const filler = "Text about the subject, long enough to be a real page. ".repeat(20);
  if (request.url === "/") return send(200, "text/html", page("Pages home", filler));
  if (request.url === "/moved") return redirect(301, "/");
  if (request.url === "/guide") return redirect(301, "/guide/");
  if (request.url === "/guide/") return send(200, "text/html", page("Guide", filler));
  if (request.url === "/old-docs") return redirect(302, `http://${ELSEWHERE}:${port}/docs`);
  if (request.url === "/docs") return send(200, "text/html", page("Docs", filler));
  if (request.url === "/members") return redirect(302, "/login?next=%2Fmembers");
  if (request.url === "/go") return redirect(302, "/unsubscribe?u=1");
  if (request.url?.startsWith("/login")) return send(200, "text/html", page("Sign in", `<form><input name="email"><input type="password" name="password"></form>${filler}`));
  if (request.url === "/tiny") {
    response.writeHead(200, { "content-type": "text/html", "content-length": "26" });
    return void response.end("<html><body>x</body></html>".slice(0, 26));
  }
  // Servers that refuse HEAD: read with a GET of at most 256 KB.
  if (request.method === "HEAD" && ["/no-head", "/for-sale"].includes(request.url ?? "")) return send(405, "text/plain", "");
  if (request.method === "HEAD" && request.url === "/soft-404") return send(501, "text/plain", "");
  if (request.url === "/no-head") return send(200, "text/html", page("Annual report", "x".repeat(1024 * 1024)));
  if (request.url === "/soft-404") return send(200, "text/html", page("Page Not Found | Shop", filler));
  if (request.url === "/for-sale") return send(200, "text/html", page("pages.example.test", `This domain is for sale! Buy this domain today. ${filler}`));
  // Never answers.
  if (request.url?.startsWith("/slow")) return;
  if (request.url === "/kettle") return send(200, "text/html; charset=utf-8", PRODUCT);
  if (request.url === "/long") return send(200, "text/html", LONG);
  if (request.url === "/app") return send(200, "text/html", `<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>`);
  if (request.url === "/notes.txt") return send(200, "text/plain", "Plain notes: the meeting is on Tuesday.");
  if (request.url === "/paper.pdf") return send(200, "application/pdf", makePdf(["Attention is all you need"]));
  if (request.url === "/blocked") return send(403, "text/html", "<html><body>Access denied</body></html>");
  if (request.url === "/shop-blocked") return send(403, "text/html", "<html><body>Access denied</body></html>");
  if (request.url === "/flaky") return (flaky += 1) === 1 ? send(503, "text/html", "<html><body>Busy</body></html>") : send(200, "text/html", PRODUCT);
  // The Internet Archive's two doors, as archive.org answers them.
  if (request.url?.startsWith("/shop-blocked?")) return send(403, "text/html", "<html><body>Access denied</body></html>");
  if (request.url?.startsWith("/wayback/available?url=")) {
    archiveAsked.push(request.url);
    const asked = decodeURIComponent(request.url.slice("/wayback/available?url=".length));
    const closest = asked.includes("/shop-blocked") ? { available: true, status: "200", timestamp: "20261002093000", url: `http://web.archive.org/web/20261002093000/${asked}` } : undefined;
    return send(200, "application/json", JSON.stringify({ url: asked, archived_snapshots: closest ? { closest } : {} }));
  }
  if (request.url?.startsWith("/web/20261002093000id_/")) return send(200, "text/html", PRODUCT);
  if (request.url === "/to-intranet") {
    response.writeHead(302, { location: `http://${INTRANET}/admin` });
    return void response.end();
  }
  send(404, "text/plain", "not here");
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
port = (site.address() as { port: number }).port;
const WEB = `http://${SITE}:${port}`;

// Only the test site's name reaches this computer; every other private address is refused as in production.
setSaveFileNetworkForTests({
  lookup: async (hostname) => ([SITE, ARCHIVE, ELSEWHERE].includes(hostname) ? ["127.0.0.1"] : hostname === INTRANET ? ["10.0.0.7"] : []),
  allowAddress: (address, hostname) => ([SITE, ARCHIVE, ELSEWHERE].includes(hostname) && address === "127.0.0.1") || !privateAddress(address),
});
const ARCHIVE_URL = `http://${ARCHIVE}:${(site.address() as { port: number }).port}`;
setWebArchiveForTests({ api: `${ARCHIVE_URL}/wayback/available`, web: `${ARCHIVE_URL}/web` });
after(() => {
  setSaveFileNetworkForTests(null);
  setWebArchiveForTests(null);
  site.closeAllConnections();
  site.close();
});

const tool = webPageTools.find((entry) => entry.name === "hub_read_web_page")!;
const read = (input: Record<string, unknown>) => tool.run({} as never, tool.input.parse(input));

test("a page comes back as its main text and the products it publishes, without the menu", async () => {
  const result = await read({ url: `${WEB}/kettle` });
  const page = result.data as { title: string; text: string; products: Array<{ name: string; price: number; currency: string }> };
  assert.equal(result.summary, "Read “Kettle K2 | Shop”.");
  assert.match(page.text, /# Kettle K2/);
  assert.match(page.text, /\| Capacity \| 1\.7 litres \|/);
  assert.doesNotMatch(page.text, /Home · Kitchen/);
  assert.deepEqual(page.products.map((product) => [product.name, product.price, product.currency]), [["Kettle K2", 2499, "INR"]]);
});

test("a long page is cut with a note, and focus reads the part named", async () => {
  const whole = (await read({ url: `${WEB}/long` })).data as { text: string; truncated: boolean; note: string };
  assert.equal(whole.truncated, true);
  assert.ok(whole.text.length <= PAGE_TEXT_CHARS + 50);
  assert.match(whole.note, /call again with focus/);
  const part = (await read({ url: `${WEB}/long`, focus: "release schedule" })).data as { text: string };
  assert.match(part.text, /2025-10-07/);
});

test("a page built by scripts says it could not be read; plain text and PDFs are read as they are", async () => {
  const app = (await read({ url: `${WEB}/app` })).data as { note: string };
  assert.match(app.note, /built by scripts or behind a sign-in/);
  assert.equal(((await read({ url: `${WEB}/notes.txt` })).data as { text: string }).text, "Plain notes: the meeting is on Tuesday.");
  const pdf = (await read({ url: `${WEB}/paper.pdf` })).data as { text: string; part: string };
  assert.match(pdf.text, /Attention is all you need/);
  assert.match(pdf.part, /^PDF/);
});

test("page mode keeps every guard: private addresses, redirects into them, and refusals the model can act on", async () => {
  await assert.rejects(read({ url: "http://127.0.0.1:9/" }), /private address/);
  await assert.rejects(read({ url: `${WEB}/to-intranet` }), /private address/);
  await assert.rejects(read({ url: "file:///etc/passwd" }), /Only http and https/);
  await assert.rejects(read({ url: `${WEB}/blocked` }), (error: Error & { remedy?: string }) => /That page answered 403/.test(error.message) && /another source/.test(error.remedy ?? ""));
  // Without page mode a web page is still refused, as hub_save_file needs.
  await assert.rejects(fetchPublicFile(`${WEB}/kettle`), /opened a web page, not a file/);
});

test("readFetched reads a page whose server names no type", async () => {
  const page = await readFetched({ bytes: Buffer.from("<html><head><title>T</title></head><body><main><p>Hello there, this is the page.</p></main></body></html>"), url: "https://example.org/", contentType: "" });
  assert.match(page.text, /Hello there/);
});

test("a Hub chat turn has three web searches; the next one says to read a page or answer, without searching", async () => {
  const { graphTools, WEB_SEARCHES_PER_TURN } = await import("./graph.js");
  const search = graphTools.find((entry) => entry.name === "hub_web_search")!;
  const turn = { webSearches: WEB_SEARCHES_PER_TURN };
  const result = await search.run({ turn } as never, search.input.parse({ query: "node lts" }));
  assert.equal(result.summary, "No more searches in this turn.");
  assert.match(String((result.data as { note: string }).note), /hub_read_web_page/);
  assert.equal(turn.webSearches, WEB_SEARCHES_PER_TURN + 1);
});

test("a busy server is asked again once; a site that refuses automated reads is read from the Internet Archive's copy, said as such", async () => {
  const again = await read({ url: `${WEB}/flaky` });
  assert.equal(again.summary, "Read “Kettle K2 | Shop”.");
  assert.equal(flaky, 2);
  const archived = await read({ url: `${WEB}/shop-blocked` });
  const page = archived.data as { source: string; archivedAt: string; note: string; text: string; url: string };
  assert.equal(page.source, "web-archive");
  assert.equal(page.archivedAt, "2026-10-02");
  assert.match(page.text, /# Kettle K2/);
  assert.match(page.note, /refused automated reads \(403\).*Internet Archive's copy of 2026-10-02, \d+ days old, not the live page: today's hours, prices, stock or anything current may have changed/);
  assert.match(archived.summary, /Internet Archive's copy/);
  // No copy: the refusal says what to do next.
  await assert.rejects(read({ url: `${WEB}/blocked` }), (error: Error & { remedy?: string }) => /That page answered 403/.test(error.message) && /browser_extract/.test(error.remedy ?? ""));
  await assert.rejects(read({ url: `${WEB}/gone` }), (error: Error & { remedy?: string }) => /That page answered 404/.test(error.message) && /hub_web_search/.test(error.remedy ?? ""));
});

type Link = { url: string; ok: boolean; status: number | null; verdict: string; title?: string; finalUrl?: string; note?: string };
const check = webPageTools.find((entry) => entry.name === "hub_check_links")!;
const checkLinks = async (urls: string[]) => {
  const result = await check.run({} as never, check.input.parse({ urls }));
  const links = (result.data as { links: Link[] }).links;
  return { summary: result.summary, links, byPath: (path: string) => links.find((link) => link.url === `${WEB}${path}`)! };
};

test("hub_check_links says for each link whether it works: its status and where it ends up; a page that refuses robots is not called broken", async () => {
  requests.length = 0;
  const result = await check.run({} as never, check.input.parse({ urls: [`${WEB}/kettle`, `${WEB}/gone`, `${WEB}/blocked`, `${WEB}/to-intranet`, `${WEB}/kettle`] }));
  const links = (result.data as { links: Link[] }).links;
  assert.deepEqual(
    links.map((link) => [link.url.replace(WEB, ""), link.verdict, link.status]),
    [
      ["/kettle", "works", 200],
      ["/gone", "broken", 404],
      ["/blocked", "refuses automated reads", 403],
      ["/to-intranet", "not checked", null],
    ],
    "each link once, in order",
  );
  assert.equal(result.summary, "1 of 4 links work; 1 broken; 1 refuses automated reads (open it in a browser to be sure); 1 not checked.");
  assert.deepEqual(requests.filter((line) => !line.startsWith("HEAD ")), [], "only HEAD: nothing was read");
});

test("hub_check_links opens a link as lightly as it can: HEAD, a GET of at most 256 KB only when the server refuses HEAD, and never a link that looks one-time", async () => {
  requests.length = 0;
  const oneTime = [
    "/unsubscribe?list=news&u=8812",
    "/account/verify-email?token=abc123",
    "/auth/magic-link/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.c2lnbmF0dXJl",
    "/invite/accept?code=Q7",
    "/newsletter/confirm/9f8e",
    "/t/aZ3kQ9mT2xL7pR4vB8nC1dF6gH0jK5wE",
  ];
  const { links, summary, byPath } = await checkLinks([`${WEB}/kettle`, `${WEB}/no-head`, `${WEB}/go`, ...oneTime.map((path) => `${WEB}${path}`)]);
  assert.equal(byPath("/kettle").verdict, "works");
  assert.equal(byPath("/no-head").verdict, "works");
  assert.equal(byPath("/no-head").title, "Annual report", "read from the small GET");
  assert.deepEqual(requests.filter((line) => / \/(?:kettle|no-head)$/.test(line)).sort(), ["GET /no-head", "HEAD /kettle", "HEAD /no-head"]);
  for (const path of oneTime) {
    assert.equal(byPath(path).verdict, "not opened", path);
    assert.match(byPath(path).note ?? "", /^Not opened: looks like a one-time link/, path);
  }
  assert.deepEqual(requests.filter((line) => oneTime.some((path) => line.endsWith(` ${path}`))), [], "a one-time link is never requested");
  // Nor followed to: a redirect into one stops there.
  assert.equal(byPath("/go").verdict, "not opened");
  assert.match(byPath("/go").note ?? "", /redirects to one/);
  assert.deepEqual(requests.filter((line) => line.includes("/unsubscribe?u=1")), []);
  assert.equal(links.length, 9);
  assert.match(summary, /7 not opened \(they look like one-time links: open them yourself if you mean to\)/);

  // The small GET stops at 256 KB; HEAD keeps every guard, a redirect into a private address included.
  assert.equal(LINK_READ_BYTES, 256 * 1024);
  const probed = await probePublicLink(`${WEB}/no-head`, "GET", { maxBytes: LINK_READ_BYTES });
  assert.ok(probed.bytes!.length <= LINK_READ_BYTES);
  assert.equal(probed.cut, true);
  await assert.rejects(probePublicLink("http://127.0.0.1:9/", "HEAD"), /private address/);
  await assert.rejects(probePublicLink(`${WEB}/to-intranet`, "HEAD"), /private address/);
  await assert.rejects(probePublicLink("file:///etc/passwd", "HEAD"), /Only http and https/);

  assert.equal(oneTimeLink("https://github.com/ensemblework/ensemble/commit/02e96052a1b2c3d4e5f60718293a4b5c6d7e8f90"), false, "a commit is not a token");
  assert.equal(oneTimeLink("https://en.wikipedia.org/wiki/Confirmation_bias"), false);
  assert.equal(oneTimeLink("https://example.com/search?q=verify+email+best+practice"), false);
  assert.equal(oneTimeLink("https://forum.example.com/t/how-to-verify-a-backup/4412"), false);
});

test("works is not the right page: a redirect to another site, its home page or a sign-in, a near-empty page, a not-found title and a parked domain are 'maybe' with a note", async () => {
  const { links, summary, byPath } = await checkLinks(["/moved", "/old-docs", "/members", "/tiny", "/soft-404", "/for-sale", "/guide"].map((path) => `${WEB}${path}`));
  assert.equal(links.length, 7);
  assert.equal(byPath("/moved").verdict, "maybe");
  assert.equal(byPath("/moved").finalUrl, `${WEB}/`);
  assert.match(byPath("/moved").note ?? "", /home page/);
  assert.equal(byPath("/old-docs").verdict, "maybe");
  assert.match(byPath("/old-docs").note ?? "", /another site \(elsewhere\.example\.test\)/);
  assert.equal(byPath("/members").verdict, "maybe");
  assert.match(byPath("/members").note ?? "", /sign-in page/);
  assert.equal(byPath("/tiny").verdict, "maybe");
  assert.match(byPath("/tiny").note ?? "", /nearly empty/);
  assert.equal(byPath("/soft-404").verdict, "maybe");
  assert.equal(byPath("/soft-404").title, "Page Not Found | Shop");
  assert.match(byPath("/soft-404").note ?? "", /says the page was not found/);
  assert.equal(byPath("/for-sale").verdict, "maybe");
  assert.match(byPath("/for-sale").note ?? "", /parked domain/);
  for (const link of links) if (link.verdict === "maybe") assert.equal(link.ok, false, link.url);
  // A redirect that only adds a trailing slash is the same page.
  assert.equal(byPath("/guide").verdict, "works");
  assert.equal(byPath("/guide").finalUrl, undefined);
  assert.equal(summary, "1 of 7 links work; 6 maybe not the page meant (see each note).");

  assert.deepEqual(linkDoubts("https://example.com/a/b", { url: "https://www.example.com/a/b" }), [], "www. is the same site");
  assert.deepEqual(linkDoubts("http://example.com/a/b", { url: "https://example.com/a/b/" }), []);
  assert.match(linkDoubts("https://shop.example/kettle", { url: "https://www.sedoparking.com/shop.example" }).join(" "), /parked domain/);
});

test("a batch of links stops at its time limit, five at a time, and says which it did not reach", async () => {
  setLinkCheckTimesForTests({ batchMs: 300, linkMs: 250 });
  try {
    const started = Date.now();
    const { links, summary } = await checkLinks(Array.from({ length: 7 }, (_, index) => `${WEB}/slow-${index}`));
    assert.ok(Date.now() - started < 3_000, `${Date.now() - started} ms`);
    assert.deepEqual(links.slice(0, 5).map((link) => link.verdict), Array(5).fill("did not answer"), "five at a time");
    assert.deepEqual(links.slice(5).map((link) => link.verdict), ["not checked", "not checked"]);
    assert.match(links[6]!.note ?? "", /time limit/);
    assert.match(summary, /5 did not answer; 2 not checked/);
  } finally {
    setLinkCheckTimesForTests(null);
  }
});

test("a link with a query, a fragment or a user name is never sent to the Internet Archive: it may be signed or private", async () => {
  archiveAsked.length = 0;
  await assert.rejects(read({ url: `${WEB}/shop-blocked?token=s3cr3t&expires=1764500000` }), (error: Error & { remedy?: string }) => /That page answered 403/.test(error.message) && /Internet Archive is not asked/.test(error.remedy ?? ""));
  await assert.rejects(read({ url: `${WEB}/shop-blocked#account` }), /That page answered 403/);
  assert.deepEqual(archiveAsked, [], "nothing went to the archive");
  await read({ url: `${WEB}/shop-blocked` });
  assert.equal(archiveAsked.length, 1, "a plain link is still read from the archive");
});

test("with a browser on the turn, a refused or silent site is read live with browser_extract first; the archive only when asked, dated and called stale", async () => {
  const withBrowser = (input: Record<string, unknown>) => tool.run({ liveBrowser: true } as never, tool.input.parse(input));
  archiveAsked.length = 0;
  await assert.rejects(
    withBrowser({ url: `${WEB}/shop-blocked`, focus: "opening hours" }),
    (error: Error & { remedy?: string }) =>
      /That page answered 403/.test(error.message) && /browser_extract \{url: "http:\/\/[^"]+\/shop-blocked", focus: "opening hours"\}/.test(error.remedy ?? "") && /official page/.test(error.remedy ?? "") && /archive: true/.test(error.remedy ?? ""),
  );
  assert.deepEqual(archiveAsked, [], "the archive is not read before the live page is tried");

  // The live page could not be read either: the archive copy, asked for, with its date and age, called not the live page.
  const copy = await withBrowser({ url: `${WEB}/shop-blocked`, archive: true });
  const page = copy.data as { source: string; archivedAt: string; note: string };
  assert.equal(page.source, "web-archive");
  assert.equal(page.archivedAt, "2026-10-02");
  assert.match(page.note, /\d+ days old, not the live page/);
  assert.match(page.note, /today's hours, prices, stock or anything current/);
  assert.match(copy.summary, /Internet Archive's copy of 2026-10-02 \(\d+ days old\)/);

  // Without a browser, the copy is read at once, said the same way.
  const plain = await read({ url: `${WEB}/shop-blocked` });
  assert.match((plain.data as { note: string }).note, /days old, not the live page/);
});

test("one-time links in their other common shapes are never opened; pages that only mention the words are", () => {
  for (const link of [
    "https://sns.us-east-1.amazonaws.com/ConfirmSubscription?TopicArn=arn:aws:sns:x&Token=2336412f37fb687f",
    "https://app.example.com/emailVerification/8f3a2b",
    "https://app.example.com/email-verification/8f3a2b?u=12",
    "https://app.example.com/verify-email?id=12&expires=1790000000",
    "https://app.example.com/auth/magic?t=abc123",
    "https://app.example.com/invitations/5521/accept",
    "https://github.com/orgs/acme/invitation?via_email=1",
    "https://news.example.com/unsubscribe/user-1",
    "https://app.example.com/account/confirmEmail?code=7731",
    "https://app.example.com/login?token=short1",
  ]) {
    assert.equal(oneTimeLink(link), true, link);
  }
  for (const link of [
    "https://en.wikipedia.org/wiki/Confirmation_bias",
    "https://forum.example.com/t/how-to-verify-a-backup/4412",
    "https://example.com/search?q=verify+email+best+practice",
    "https://docs.example.com/http/headers/accept",
    "https://magic.wizards.com/en/news",
    "https://example.com/blog/the-magic-of-invites",
    "https://github.com/ensemblework/ensemble/commit/02e96052a1b2c3d4e5f60718293a4b5c6d7e8f90",
    "https://developer.mozilla.org/en-US/docs/Web/API/Credential_Management_API/Verifying",
  ]) {
    assert.equal(oneTimeLink(link), false, link);
  }
});
