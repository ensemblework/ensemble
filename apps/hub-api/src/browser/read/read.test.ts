/**
 * `web_read` and `web_map` on this computer (browser/read): pages fetched first and read into Markdown with a
 * page's furniture left out, its metadata and links; the browser only for a page that needs it; PDFs as text;
 * a batch paced per site within its time; a site's pages from its sitemaps or links, robots.txt respected.
 * The network is faked.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { mapSite, readPages, readSummary, rewriteUrl, robotsAllow, robotsRules, type MapDeps, type ReadDeps } from "./index.js";

const html = (body: string, head = "") => Buffer.from(`<!doctype html><html lang="en"><head><title>A page</title>${head}</head><body>${body}</body></html>`);
const long = (words: string) => `<p>${`${words} `.repeat(40)}</p>`;

function deps(pages: Record<string, { bytes?: Buffer; contentType?: string; status?: number; url?: string }>, extra: Partial<ReadDeps> = {}): ReadDeps & { fetched: string[]; browsed: string[] } {
  const fetched: string[] = [];
  const browsed: string[] = [];
  return {
    fetched,
    browsed,
    fetch: async (url) => {
      fetched.push(url);
      const page = pages[url];
      if (!page) throw new Error("That link answered 404.");
      if (page.status && page.status !== 200) throw new Error(`That link answered ${page.status}.`);
      return { bytes: page.bytes ?? Buffer.from(""), url: page.url ?? url, contentType: page.contentType ?? "text/html" };
    },
    browser: async (url) => {
      browsed.push(url);
      return { url, title: "Built by its scripts", markdown: "The text the page's scripts show.", chars: 32, truncated: false };
    },
    pdf: async () => ({ text: "Page one of the PDF.\n\nPage two.", pages: 2 }),
    refuse: (url) => (url.includes("private.example") ? "A site your owner never wants captured: not read." : null),
    ...extra,
  };
}

test("links that do not read as pages are rewritten: Docs and Slides to their HTML export, a Sheet to its table with its tab, a Drive file to its download", () => {
  assert.equal(rewriteUrl("https://docs.google.com/document/d/abc_123/edit"), "https://docs.google.com/document/d/abc_123/export?format=html");
  assert.equal(rewriteUrl("https://docs.google.com/presentation/d/xyz/edit#slide=id.p"), "https://docs.google.com/presentation/d/xyz/export?format=html");
  assert.equal(rewriteUrl("https://docs.google.com/spreadsheets/d/s1/edit#gid=42"), "https://docs.google.com/spreadsheets/d/s1/gviz/tq?tqx=out:html&gid=42");
  assert.equal(rewriteUrl("https://drive.google.com/file/d/f9/view"), "https://drive.google.com/uc?export=download&id=f9");
  assert.equal(rewriteUrl("https://docs.google.com/document/d/e/pub/pub"), "https://docs.google.com/document/d/e/pub/pub", "a published document is a page already");
  assert.equal(rewriteUrl("https://example.org/page"), "https://example.org/page");
});

test("a page is fetched and read: its main text without the furniture a page names (sidebar, share bar, breadcrumbs), its metadata and links", async () => {
  const fake = deps({
    "https://docs.example.org/guide": {
      bytes: html(
        `<div class="breadcrumbs">Home › Docs › Guide</div><div class="share">Share on X</div><div class="sidebar"><a href="/other">Other guides</a></div>
         <main><h1>The guide</h1>${long("Small models run on phones with quantized weights.")}<a href="/next?utm_source=x#top">Next part</a></main>`,
        `<meta name="description" content="How small models run on phones&#39; chips."><meta property="og:site_name" content="Docs"><meta property="article:published_time" content="2026-11-02"><link rel="canonical" href="https://docs.example.org/guide">`,
      ),
    },
  });
  const result = await readPages({ urls: ["https://docs.example.org/guide"], links: true }, fake);
  const [page] = result.pages;
  assert.equal(page!.via, "fetch");
  assert.match(page!.markdown, /^# The guide/);
  assert.doesNotMatch(page!.markdown, /Share on X|Home › Docs|Other guides/);
  assert.deepEqual(page!.metadata, { title: "A page", description: "How small models run on phones' chips.", language: "en", canonical: "https://docs.example.org/guide", siteName: "Docs", published: "2026-11-02" });
  assert.ok(page!.links!.includes("https://docs.example.org/next"), "links absolute, without tracking or fragment");
  assert.deepEqual(fake.browsed, []);
  assert.match(readSummary(result), /^Read 1 page: A page \(docs\.example\.org, [\d,]+ characters, by fetch\)\./);
});

test("the browser reads a page its scripts build, or one that refused the fetch; a PDF is read as text; a site the owner never wants captured is not read", async () => {
  const fake = deps({
    "https://app.example.com/": { bytes: html(`<div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript>`) },
    "https://shop.example.com/item": { status: 403 },
    "https://papers.example.org/p.pdf": { bytes: Buffer.from("%PDF-1.7 ..."), contentType: "application/pdf" },
    "https://private.example/notes": { bytes: html(long("secret")) },
  });
  const result = await readPages({ urls: ["https://app.example.com/", "https://shop.example.com/item", "https://papers.example.org/p.pdf", "https://private.example/notes"] }, fake);
  assert.deepEqual(result.pages.map((page) => [page.url, page.via]), [["https://app.example.com/", "browser"], ["https://shop.example.com/item", "browser"], ["https://papers.example.org/p.pdf", "pdf"]]);
  assert.equal(result.pages[2]!.markdown, "Page one of the PDF.\n\nPage two.");
  assert.deepEqual(result.failed, [{ url: "https://private.example/notes", why: "A site your owner never wants captured: not read.", refused: true }], "marked as the owner's refusal: final wherever it is asked");
  assert.ok(!fake.fetched.includes("https://private.example/notes"), "never fetched");
});

test("a batch reads three at once, one site's pages a second apart, and names what it did not read in the time allowed", async () => {
  const started: Array<[string, number]> = [];
  const fake = deps({}, {
    fetch: async (url) => {
      started.push([url, Date.now()]);
      if (url.includes("slow")) await new Promise((resolve) => setTimeout(resolve, 5_000));
      return { bytes: html(long("words about the page")), url, contentType: "text/html" };
    },
  });
  const result = await readPages({ urls: ["https://one.example/a", "https://one.example/b", "https://slow.example/c"] }, fake, { timeMs: 1_800 });
  const one = started.filter(([url]) => url.includes("one.example")).map(([, at]) => at);
  assert.ok(one[1]! - one[0]! >= 950, "a second apart on one site");
  assert.deepEqual(result.pages.map((page) => page.url), ["https://one.example/a", "https://one.example/b"]);
  assert.deepEqual(result.failed, [{ url: "https://slow.example/c", why: "Not read in the time allowed." }]);
});

test("robots.txt: only the rules for every crawler, the longest rule wins and Allow wins a tie; its sitemaps", () => {
  const rules = robotsRules("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.json$\nSitemap: https://site.example/sm.xml\n");
  assert.deepEqual(rules.sitemaps, ["https://site.example/sm.xml"]);
  assert.equal(robotsAllow("/docs/guide", rules), true);
  assert.equal(robotsAllow("/private/x", rules), false);
  assert.equal(robotsAllow("/private/open/y", rules), true);
  assert.equal(robotsAllow("/data/a.json", rules), false);
  // Percent-encoding compares as RFC 9309 says, on both sides: an encoded unreserved character is the character, hex case does not matter.
  const encoded = robotsRules("User-agent: *\nDisallow: /%7Ejoe/\nDisallow: /a%2fb\nDisallow: /%E3%83%84\nAllow: /%62%61%7A$\nDisallow: /baz\n");
  assert.equal(robotsAllow("/~joe/notes", encoded), false);
  assert.equal(robotsAllow("/%7ejoe/notes", encoded), false);
  assert.equal(robotsAllow("/a%2Fb", encoded), false, "an encoded slash stays encoded, in either case");
  assert.equal(robotsAllow("/a/b", encoded), true, "and is not a real slash");
  assert.equal(robotsAllow("/ツ", encoded), false);
  assert.equal(robotsAllow("/%e3%83%84", encoded), false);
  assert.equal(robotsAllow("/baz", encoded), true);
  assert.equal(robotsAllow("/%62az", encoded), true);
  assert.equal(robotsAllow("/baz/x", encoded), false);
});

test("a site's pages: from its sitemap index's sitemaps, robots.txt respected; else its links two levels down", async () => {
  const texts: Record<string, string> = {
    "https://site.example/robots.txt": "User-agent: *\nDisallow: /drafts\nSitemap: https://site.example/index.xml\n",
    "https://site.example/index.xml": `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://site.example/pages.xml</loc></sitemap></sitemapindex>`,
    "https://site.example/pages.xml": `<urlset><url><loc>https://site.example/docs/a</loc><lastmod>2026-11-01</lastmod></url><url><loc>https://site.example/drafts/b</loc></url><url><loc>https://elsewhere.example/c</loc></url></urlset>`,
  };
  const fake: MapDeps = { fetchText: async (url) => (url in texts ? { text: texts[url]!, url, contentType: url.endsWith(".txt") ? "text/plain" : "application/xml" } : null), refuse: () => null };
  assert.deepEqual(await mapSite({ url: "https://site.example/" }, fake), { site: "site.example", from: "sitemap", urls: [{ url: "https://site.example/docs/a", lastmod: "2026-11-01" }] });

  const pages: Record<string, string> = {
    "https://links.example/": `<a href="/one">One</a><a href="/two">Two</a><a href="https://other.example/x">Away</a>`,
    "https://links.example/one": `<a href="/one/deeper">Deeper</a>`,
  };
  const linked: MapDeps = { fetchText: async (url) => (url in pages ? { text: `<html><body>${pages[url]}</body></html>`, url, contentType: "text/html" } : null), refuse: () => null };
  const map = await mapSite({ url: "https://links.example/" }, linked, { timeMs: 10_000 });
  assert.equal(map.from, "links");
  assert.deepEqual(map.urls.map((row) => row.url), ["https://links.example/one", "https://links.example/two", "https://links.example/one/deeper"]);
});

test("a crafted robots.txt rule cannot stall the matcher: wildcards are matched in linear time, and rules and their length are capped", () => {
  const rules = robotsRules(`User-agent: *\nDisallow: /${"*a".repeat(12)}*b\n`);
  const started = Date.now();
  assert.equal(robotsAllow(`/${"a".repeat(200)}`, rules), true);
  assert.equal(robotsAllow(`/${"a".repeat(30)}b`, rules), false);
  assert.ok(Date.now() - started < 50, `took ${Date.now() - started} ms`);
  const many = robotsRules(`User-agent: *\n${Array.from({ length: 2_000 }, (_, index) => `Disallow: /p${index}`).join("\n")}\nDisallow: /${"x".repeat(5_000)}\n`);
  assert.ok(many.disallow.length <= 500, `${many.disallow.length} rules kept`);
  assert.ok(many.disallow.every((rule) => rule.length <= 512));
});

test("a site map leaves out pages of sites the owner never wants captured, and reads a gzipped sitemap", async () => {
  const { gzipSync } = await import("node:zlib");
  const xml = `<urlset><url><loc>https://site.example/docs/a</loc></url><url><loc>https://private.site.example/b</loc></url></urlset>`;
  const fake: MapDeps = {
    fetchText: async (url) =>
      url === "https://site.example/robots.txt"
        ? { text: "Sitemap: https://site.example/sm.xml.gz\n", url, contentType: "text/plain" }
        : url === "https://site.example/sm.xml.gz"
          ? { text: "", bytes: gzipSync(Buffer.from(xml)), url, contentType: "application/gzip" }
          : null,
    refuse: (url) => (url.includes("private.site.example") ? "A site your owner never wants captured: not read." : null),
  };
  assert.deepEqual((await mapSite({ url: "https://site.example/" }, fake)).urls, [{ url: "https://site.example/docs/a" }]);
});
