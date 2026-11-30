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
const read = (id: string, html: string, url: string, status: number | null = 200, query = "") => engine(id).read({ html, url, status, query });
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

  const mojeek = read("mojeek", `<html><body><ul class="results-standard"><li><h2><a class="title" href="https://e.example/m">A Mojeek result</a></h2><p class="s">Mojeek's snippet.</p></li></ul></body></html>`, "https://www.mojeek.com/search?q=x");
  assert.deepEqual(mojeek.hits, [{ title: "A Mojeek result", url: "https://e.example/m", snippet: "Mojeek's snippet." }]);

});

test("a check, a refusal, a consent page, the engine's own 'no results' and a page its parser does not know are told apart", () => {
  assert.equal(read("duckduckgo", "<html><body><div class='anomaly-modal'>Unfortunately, bots use DuckDuckGo too.</div></body></html>", "https://html.duckduckgo.com/html/?q=x", 202).status, "challenge");
  assert.equal(read("mojeek", "<html><body>Forbidden</body></html>", "https://www.mojeek.com/search?q=x", 403).status, "challenge");
  // Mojeek's ALTCHA page, a large one (its styles inline), is a check, not a page the parser does not know.
  const altcha = `<html><head><title>Captcha</title><style>${":root{--altcha-border-width:1px}".repeat(800)}</style></head><body><h1>Verification required</h1><p>Please complete the challenge to continue.</p><label>I'm not a robot</label><p>Protected by ALTCHA</p></body></html>`;
  assert.equal(read("mojeek", altcha, "https://www.mojeek.com/search?q=x", 200, "x").status, "challenge");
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

test("when no engine can answer (each checking, paused or failing), the summary says search is not to be had here and where else to look", async () => {
  const state = new SearchState(null);
  const checking: LoadPage = async (_engine, url) => ({ html: JSON.stringify({ status: "challenge", hits: [], note: "an anomaly page" }), url, status: 202, check: null });
  const first = await searchEngines({ query: "ps5 price" }, checking, { state, engines: [fake("a"), fake("b")], sleep: async () => undefined });
  assert.match(webSearchSummary(first), /^No search engine is available on this computer right now \(a: challenge .*b: challenge/);
  assert.match(webSearchSummary(first), /read them with web_read .*your own web search .*a search service with a key/);
  // Both now paused: the next search asks none, and says the same.
  const paused = await searchEngines({ query: "ps5 price today" }, checking, { state, engines: [fake("a"), fake("b")], sleep: async () => undefined });
  assert.deepEqual(paused.tried.map((row) => row.status), ["paused", "paused"]);
  assert.match(webSearchSummary(paused), /^No search engine is available on this computer right now/);
});

// Review of #434.

test("a page that only repeats the query is not a check: a search for 'recaptcha' that finds nothing does not pause the engine", () => {
  const ddgEmpty = read("duckduckgo", `<html><body><form><input name="q" value="recaptcha v3 site:obscure.example"></form><div class="no-results">No results found for recaptcha v3 site:obscure.example</div></body></html>`, "https://html.duckduckgo.com/html/?q=recaptcha", 200, "recaptcha v3 site:obscure.example");
  assert.equal(ddgEmpty.status, "empty");
  const mojeekEmpty = read("mojeek", `<html><body><input value="unusual fungi"><p>No results found for unusual fungi</p></body></html>`, "https://www.mojeek.com/search?q=unusual", 200, "unusual fungi");
  assert.equal(mojeekEmpty.status, "empty");
  assert.equal(read("mojeek", `<html><body>Are you a robot? Please solve the captcha.</body></html>`, "https://www.mojeek.com/search?q=x", 200, "x").status, "challenge", "a real check still counts");
});

test("Google, Yahoo and Bing are not asked: their terms forbid automated queries or scraping", () => {
  assert.deepEqual(SEARCH_ENGINES.map((row) => row.id), ["duckduckgo", "duckduckgo_lite", "mojeek"]);
});

test("parallel searches keep one engine's pace and budget: each asks only after the one before has", async () => {
  let clock = 0;
  const state = new SearchState(null, () => clock);
  const at: number[] = [];
  const load: LoadPage = async (_engine, url) => {
    at.push(clock);
    return { html: JSON.stringify({ status: "ok", hits: [hit(1), hit(2), hit(3)] }), url, status: 200, check: null };
  };
  const sleep = async (ms: number) => {
    clock += ms;
  };
  await Promise.all(["one", "two", "three", "four"].map((word) => searchEngines({ query: `small models phones ${word}` }, load, { state, engines: [fake("y")], sleep, waitMs: 60_000 })));
  assert.equal(at.length, 4);
  for (let index = 1; index < at.length; index += 1) assert.ok(at[index]! - at[index - 1]! >= 4_000, `asked at ${at.join(", ")}`);
});

test("the cache keeps every result: a search for one result, then for eight, gives eight", async () => {
  const load: LoadPage = async (_engine, url) => ({ html: JSON.stringify({ status: "ok", hits: [hit(1), hit(2), hit(3), hit(4)] }), url, status: 200, check: null });
  const state = new SearchState(null);
  assert.equal((await searchEngines({ query: "small models phones", max: 1 }, load, { state, engines: [fake("a")], sleep: async () => undefined })).hits.length, 1);
  const again = await searchEngines({ query: "small models phones", max: 8 }, load, { state, engines: [fake("a")], sleep: async () => undefined });
  assert.equal(again.cached, true);
  assert.equal(again.hits.length, 4);
});

test("a whole search ends within its time: an engine that hangs is named, the next is not waited for past it", async () => {
  const load: LoadPage = async () => new Promise(() => undefined);
  const started = Date.now();
  const result = await searchEngines({ query: "small models phones" }, load, { state: new SearchState(null), engines: [fake("a"), fake("b")], sleep: async () => undefined, deadlineMs: 300 });
  assert.ok(Date.now() - started < 1_500);
  assert.deepEqual(result.tried.map((row) => [row.engine, row.status]), [["a", "timeout"]]);
});
