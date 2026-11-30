/**
 * `web_search` on this computer (browser/search): each engine's page read into results, and the search across
 * engines in turn, with its pauses, pace, hourly budget and cache. Pages are small stand-ins with each
 * engine's own markup; nothing is opened.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { leadingDate, SEARCH_ENGINES, unwrapLink, type SearchEngine } from "./engines.js";
import { ENGINE_PER_HOUR, SearchState, searchEngines, webSearchSummary, type LoadPage } from "./index.js";

const engine = (id: string) => SEARCH_ENGINES.find((row) => row.id === id)!;
const read = (id: string, html: string, url: string, status: number | null = 200) => engine(id).read({ html, url, status });
const uddg = (target: string) => `//duckduckgo.com/l/?uddg=${encodeURIComponent(target)}&amp;rut=abc`;

test("each engine's results: title, the link out of its redirect, snippet and date; its ads and own links left out", () => {
  const ddg = read(
    "duckduckgo",
    `<html><body><div id="links" class="results">
      <div class="result results_links result--ad"><h2 class="result__title"><a class="result__a" href="${uddg("https://ads.example/buy")}">Buy small models</a></h2></div>
      <div class="result results_links results_links_deep web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="${uddg("https://docs.example.org/slm/phones?utm_source=ddg")}">Small models on phones</a></h2>
        <a class="result__snippet" href="#">How small language models run on phones.</a></div>
      <div class="result results_links web-result"><h2 class="result__title"><a class="result__a" href="https://duckduckgo.com/settings">Settings</a></h2></div>
    </div></body></html>`,
    "https://html.duckduckgo.com/html/?q=x",
  );
  assert.equal(ddg.status, "ok");
  assert.deepEqual(ddg.hits, [{ title: "Small models on phones", url: "https://docs.example.org/slm/phones?utm_source=ddg", snippet: "How small language models run on phones." }]);

  const lite = read(
    "duckduckgo_lite",
    `<html><body><table>
      <tr class="result-sponsored"><td><a class="result-link" href="${uddg("https://ads.example/x")}">An ad</a></td></tr><tr class="result-sponsored"><td class="result-snippet">Sponsored.</td></tr>
      <tr><td>1.</td><td><a rel="nofollow" href="${uddg("https://a.example/one")}" class="result-link">First result</a></td></tr>
      <tr><td></td><td class="result-snippet">Oct 2, 2026 · The first snippet.</td></tr>
      <tr><td>2.</td><td><a href="${uddg("https://b.example/two")}" class="result-link">Second result</a></td></tr>
      <tr><td></td><td class="result-snippet">The second snippet.</td></tr>
    </table></body></html>`,
    "https://lite.duckduckgo.com/lite/?q=x",
  );
  assert.deepEqual(lite.hits, [
    { title: "First result", url: "https://a.example/one", snippet: "The first snippet.", published: "2026-10-02" },
    { title: "Second result", url: "https://b.example/two", snippet: "The second snippet." },
  ]);

  const yahoo = read(
    "yahoo",
    `<html><body><div id="web"><div class="dd algo algo-sr"><div class="compTitle"><a href="https://r.search.yahoo.com/_ylt=x/RV=2/RE=1/RO=10/RU=${encodeURIComponent("https://c.example/page")}/RK=2/RS=y-"><h3 class="title"><span>A Yahoo result</span></h3></a></div>
      <div class="compText"><p><span>Nov 9, 2026 · </span>Its snippet.</p></div></div></div></body></html>`,
    "https://search.yahoo.com/search?p=x",
  );
  assert.deepEqual(yahoo.hits, [{ title: "A Yahoo result", url: "https://c.example/page", snippet: "Its snippet.", published: "2026-11-09" }]);

  const encoded = Buffer.from("https://d.example/bing").toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const bing = read("bing", `<html><body><ol id="b_results"><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=1&amp;u=a1${encoded}&amp;ntb=1">A Bing result</a></h2><div class="b_caption"><p>Bing's snippet.</p></div></li></ol></body></html>`, "https://www.bing.com/search?q=x");
  assert.deepEqual(bing.hits, [{ title: "A Bing result", url: "https://d.example/bing", snippet: "Bing's snippet." }]);

  const mojeek = read("mojeek", `<html><body><ul class="results-standard"><li><h2><a class="title" href="https://e.example/m">A Mojeek result</a></h2><p class="s">Mojeek's snippet.</p></li></ul></body></html>`, "https://www.mojeek.com/search?q=x");
  assert.deepEqual(mojeek.hits, [{ title: "A Mojeek result", url: "https://e.example/m", snippet: "Mojeek's snippet." }]);

  const google = read(
    "google",
    `<html><body><div id="search"><div class="g" data-hveid="1"><a href="/url?q=${encodeURIComponent("https://f.example/g")}&amp;sa=U"><h3>A Google result</h3></a><div class="VwiC3b">Google's snippet.</div></div></div></body></html>`,
    "https://www.google.com/search?q=x",
  );
  assert.deepEqual(google.hits, [{ title: "A Google result", url: "https://f.example/g", snippet: "Google's snippet." }]);
});

test("a check, a refusal, a consent page, the engine's own 'no results' and a page its parser does not know are told apart", () => {
  assert.equal(read("duckduckgo", "<html><body><div class='anomaly-modal'>Unfortunately, bots use DuckDuckGo too.</div></body></html>", "https://html.duckduckgo.com/html/?q=x", 202).status, "challenge");
  assert.equal(read("google", "<html><body>Our systems have detected unusual traffic</body></html>", "https://www.google.com/sorry/index?continue=x").status, "challenge");
  assert.equal(read("google", "<html><body>Before you continue</body></html>", "https://consent.google.com/ml?continue=x").status, "consent");
  assert.equal(read("mojeek", "<html><body>Forbidden</body></html>", "https://www.mojeek.com/search?q=x", 403).status, "challenge");
  assert.equal(read("duckduckgo", "<html><body><div class='no-results'>No results.</div></body></html>", "https://html.duckduckgo.com/html/?q=x").status, "empty");
  assert.equal(read("duckduckgo", `<html><body>${"<div class='something-new'>a result in markup nobody knows</div>".repeat(400)}</body></html>`, "https://html.duckduckgo.com/html/?q=x").status, "parser_stale");
  assert.equal(unwrapLink("javascript:alert(1)", "https://x.example/"), null);
  assert.deepEqual(leadingDate("2 Oct 2026 — Text."), { published: "2026-10-02", snippet: "Text." });
});

/** A stand-in engine whose page is whatever the test gives for it. */
function fake(id: string, family = id): SearchEngine {
  return { id, name: id, family, url: (query) => `https://${id}.test/?q=${encodeURIComponent(query)}`, read: (page) => JSON.parse(page.html) };
}
const hit = (n: number, title = `small models on phones ${n}`) => ({ title, url: `https://site${n}.example/page`, snippet: "" });

test("the first engine with enough results about the query answers; a check pauses its engine and the next answers; results not about the query do not count", async () => {
  const asked: string[] = [];
  const pages: Record<string, unknown> = {
    a: { status: "challenge", hits: [], note: "an anomaly page" },
    b: { status: "ok", hits: [hit(1), hit(2, "Cooking pasta at home"), hit(3)] },
    c: { status: "ok", hits: [hit(3), hit(4), hit(5)] },
    d: { status: "ok", hits: [hit(6), hit(7), hit(8)] },
  };
  const load: LoadPage = async (engine, url) => {
    asked.push(engine.id);
    return { html: JSON.stringify(pages[engine.id]), url, status: 200, check: null };
  };
  const state = new SearchState(null);
  const result = await searchEngines({ query: "small models phones" }, load, { state, engines: [fake("a"), fake("b"), fake("c"), fake("d")], sleep: async () => undefined });
  assert.deepEqual(asked, ["a", "b", "c"], "three engines at most; c because b had only two results about the query");
  assert.deepEqual(result.hits.map((row) => row.url), ["https://site1.example/page", "https://site3.example/page", "https://site4.example/page", "https://site5.example/page"].slice(0, 4));
  assert.deepEqual(result.tried.map((row) => [row.engine, row.status]), [["a", "challenge"], ["b", "ok"], ["c", "ok"]]);
  assert.match(result.tried[0]!.note!, /an anomaly page: paused 30 min/);
  assert.equal(result.tried[1]!.note, "1 not about the query");

  // The same search again comes from the cache; a new one finds a paused.
  asked.length = 0;
  assert.equal((await searchEngines({ query: "small models phones" }, load, { state, engines: [fake("a"), fake("b")], sleep: async () => undefined })).cached, true);
  assert.deepEqual(asked, []);
  const again = await searchEngines({ query: "small models phones today" }, load, { state, engines: [fake("a"), fake("d")], sleep: async () => undefined });
  assert.equal(again.tried[0]!.status, "paused");
  assert.deepEqual(asked, ["d"]);
});

test("a second check in a row doubles the pause, at most 6 hours, kept across restarts; an answer ends it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "web-search-"));
  try {
    const file = join(folder, "engines.json");
    let now = Date.parse("2026-11-30T10:00:00Z");
    const state = new SearchState(file, () => now);
    assert.equal(await state.pause("duckduckgo", "a check"), 30 * 60_000);
    assert.equal(await state.pause("duckduckgo", "a check"), 60 * 60_000);
    for (let index = 0; index < 6; index += 1) await state.pause("duckduckgo", "a check");
    assert.equal(await state.pause("duckduckgo", "a check"), 6 * 60 * 60_000);
    const restarted = new SearchState(file, () => now);
    assert.ok(await restarted.paused("duckduckgo"), "kept across a restart");
    assert.match(await readFile(file, "utf8"), /"strikes":9/);
    now += 7 * 60 * 60_000;
    assert.equal(await restarted.paused("duckduckgo"), null);
    await restarted.answered("duckduckgo");
    assert.equal(await restarted.pause("duckduckgo", "a check"), 30 * 60_000, "an answer ends the run of checks");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("one engine is asked at most every 4 seconds and 30 times an hour; DuckDuckGo's second door only when its first could not be read", async () => {
  let now = 0;
  const state = new SearchState(null, () => now);
  assert.deepEqual(await state.gate("x"), { waitMs: 0 });
  await state.asked("x");
  now += 1_000;
  assert.deepEqual(await state.gate("x"), { waitMs: 3_000 });
  for (let index = 1; index < ENGINE_PER_HOUR; index += 1) {
    now += 5_000;
    await state.asked("x");
  }
  now += 5_000;
  assert.deepEqual(await state.gate("x"), { refused: "30 searches in the last hour" });

  const asked: string[] = [];
  const load: LoadPage = async (engine, url) => {
    asked.push(engine.id);
    return { html: JSON.stringify({ status: "ok", hits: [hit(1)] }), url, status: 200, check: null };
  };
  await searchEngines({ query: "small models phones" }, load, { state: new SearchState(null), engines: [fake("ddg", "duckduckgo"), fake("ddg_lite", "duckduckgo"), fake("y")], sleep: async () => undefined });
  assert.deepEqual(asked, ["ddg", "y"]);
});

test("sites keep the results to them, and the summary names each engine's outcome; nothing about the query says so", async () => {
  const load: LoadPage = async (_engine, url) => ({ html: JSON.stringify({ status: "ok", hits: [{ title: "Gemini Nano", url: "https://developer.android.com/ai/gemini-nano", snippet: "" }, { title: "Gemini Nano news", url: "https://news.example/gemini", snippet: "" }] }), url, status: 200, check: null });
  const result = await searchEngines({ query: "gemini nano", sites: ["developer.android.com"] }, load, { state: new SearchState(null), engines: [fake("a")], sleep: async () => undefined });
  assert.deepEqual(result.hits.map((row) => [row.source, row.engine]), [["developer.android.com", "a"]]);
  assert.match(webSearchSummary(result), /^1 results for “gemini nano”, from this computer's browser \(a: ok \(1 of 2 about it\)\)/);
  const none = await searchEngines({ query: "quantum chromodynamics lattice" }, load, { state: new SearchState(null), engines: [fake("a")], sleep: async () => undefined });
  assert.match(webSearchSummary(none), /^No results about “quantum chromodynamics lattice”/);
});
