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
import { leadingDate, SEARCH_ENGINES, unwrapLink, type EngineHit, type SearchEngine } from "./engines.js";
import { KEYLESS_SOURCES, type KeylessSource } from "./sources.js";
import { ENGINE_PER_HOUR, queryWords, sameMarks, SearchState, searchEngines, STRIKES_DECAY_MS, webSearchSummary, type LoadPage } from "./index.js";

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
  assert.deepEqual(asked, ["a", "b"], "two engines at most, though b had only two results about the query");
  assert.deepEqual(result.hits.map((row) => row.url), ["https://site1.example/page", "https://site3.example/page"]);
  assert.deepEqual(result.tried.map((row) => [row.engine, row.status]), [["a", "challenge"], ["b", "ok"]]);
  assert.match(result.tried[0]!.note!, /^a showed an anomaly page; it is not asked again until \d\d:\d\d \(this computer's time\)$/, "plain words the model can quote");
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

test("strikes decay: a check 6 hours or more after the last pause ended starts again at 30 minutes; a check sooner keeps doubling", async () => {
  const folder = await mkdtemp(join(tmpdir(), "web-search-"));
  try {
    const file = join(folder, "engines.json");
    let now = Date.parse("2026-11-30T10:00:00Z");
    const state = new SearchState(file, () => now);
    for (let index = 0; index < 5; index += 1) await state.pause("mojeek", "a check");
    assert.equal(await state.pause("mojeek", "a check"), 6 * 60 * 60_000, "a run of checks reaches 6 hours");
    // Still flagged: the first search after the pause meets a check again, and the run goes on at 6 hours.
    now += 6 * 60 * 60_000 + 60_000;
    assert.equal(await state.pause("mojeek", "a check"), 6 * 60 * 60_000);
    // Quiet for a while after that pause, but not long enough: the run goes on.
    now += 6 * 60 * 60_000 + STRIKES_DECAY_MS - 60_000;
    assert.equal(await state.pause("mojeek", "a check"), 6 * 60 * 60_000);
    // Quiet for the whole stretch after the pause ended, kept across a restart: a new run, 30 minutes.
    now += 6 * 60 * 60_000 + STRIKES_DECAY_MS;
    const restarted = new SearchState(file, () => now);
    assert.equal(await restarted.pause("mojeek", "a check"), 30 * 60_000);
    assert.match(await readFile(file, "utf8"), /"strikes":1[,}]/);
    // The new run doubles again.
    now += 30 * 60_000 + 60_000;
    assert.equal(await restarted.pause("mojeek", "a check"), 60 * 60_000);
    // Each engine decays on its own.
    assert.equal(await restarted.pause("duckduckgo", "a check"), 30 * 60_000);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("one engine is asked at most every 10 seconds and 20 times an hour; DuckDuckGo's second door only when its first could not be read", async () => {
  let now = 0;
  const state = new SearchState(null, () => now);
  assert.deepEqual(await state.gate("x"), { waitMs: 0 });
  await state.asked("x");
  now += 1_000;
  assert.deepEqual(await state.gate("x"), { waitMs: 9_000 });
  for (let index = 1; index < ENGINE_PER_HOUR; index += 1) {
    now += 11_000;
    await state.asked("x");
  }
  now += 11_000;
  assert.deepEqual(await state.gate("x"), { refused: "it has had its 20 searches this hour" });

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
  assert.match(webSearchSummary(result), /^1 results for “gemini nano”, from this computer's search \(a: 1 of 2 results about it\)/);
  const none = await searchEngines({ query: "quantum chromodynamics lattice" }, load, { state: new SearchState(null), engines: [fake("a")], sleep: async () => undefined });
  assert.match(webSearchSummary(none), /^No results about “quantum chromodynamics lattice”/);
});

test("when no engine can answer (each checking, paused or failing), the summary says search is not to be had here and where else to look", async () => {
  const state = new SearchState(null);
  const checking: LoadPage = async (_engine, url) => ({ html: JSON.stringify({ status: "challenge", hits: [], note: "an anomaly page" }), url, status: 202, check: null });
  const first = await searchEngines({ query: "ps5 price" }, checking, { state, engines: [fake("a"), fake("b")], sleep: async () => undefined });
  assert.match(webSearchSummary(first), /^No search engine is available on this computer right now: a showed an anomaly page; it is not asked again until \d\d:\d\d \(this computer's time\); b showed an anomaly page/);
  assert.match(webSearchSummary(first), /If you tell your owner why, say what this says, nothing more\./);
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
  await Promise.all(["small models phones", "british museum hours", "node lts release", "ps5 console price"].map((query) => searchEngines({ query }, load, { state, engines: [fake("y")], sleep, waitMs: 60_000 })));
  assert.equal(at.length, 4);
  for (let index = 1; index < at.length; index += 1) assert.ok(at[index]! - at[index - 1]! >= 10_000, `asked at ${at.join(", ")}`);

  // Searches of one family at once (a model's rewordings): the first asks; the others, waiting their turn, take its results.
  at.length = 0;
  const shared = new SearchState(null, () => clock);
  const words = await Promise.all(["small models phones", "phones small models", "small models for phones"].map((query) => searchEngines({ query }, load, { state: shared, engines: [fake("y")], sleep, waitMs: 60_000 })));
  assert.equal(at.length, 1, "one engine query for the family");
  assert.deepEqual(words.map((row) => row.cached), [false, true, true]);
  assert.match(words[1]!.tried[0]!.note!, /from the search for “small models phones”/);
});

test("a search in the family of a recent one is answered from it when its results are about it; one whose results are not, asks", async () => {
  const asked: string[] = [];
  const load: LoadPage = async (engine, url) => {
    asked.push(url);
    return { html: JSON.stringify({ status: "ok", hits: [{ ...hit(1, "British Museum opening hours"), snippet: "Open daily, Monday to Sunday." }, hit(2, "Visit the British Museum: opening times"), hit(3, "British Museum hours and tickets")] }), url, status: 200, check: null };
  };
  const state = new SearchState(null);
  await searchEngines({ query: "British Museum opening hours" }, load, { state, engines: [fake("a")], sleep: async () => undefined });
  const reworded = await searchEngines({ query: "British Museum opening times Monday" }, load, { state, engines: [fake("a")], sleep: async () => undefined });
  assert.equal(asked.length, 1, "the rewording asked no engine");
  assert.equal(reworded.cached, true);
  assert.match(webSearchSummary(reworded), /Earlier search: 3 of 3 results about it, from the search for “British Museum opening hours” a few minutes ago/);
  // Another question that shares two words but whose results say nothing about it: asked afresh.
  await searchEngines({ query: "British Museum Elgin marbles return" }, load, { state, engines: [fake("a")], sleep: async () => undefined });
  assert.equal(asked.length, 2);
});

test("a search is never answered by another question's results: numbers, versions, symbols, negations, opposites and tiers keep them apart", async () => {
  const pairs = [
    ["python list sort ascending", "python list sort descending"],
    ["price of iPhone 15", "price of iPhone 15 Pro"],
    ["iPhone 15 Pro price", "iPhone 15 price"],
    ["iPhone 15 price", "iPhone 16 price"],
    ["node.js 22 lts release date", "node.js 24 lts release date"],
    ["python 2 string formatting", "python 3 string formatting"],
    ["sort a list in c++", "sort a list in c#"],
    ["is ibuprofen safe in pregnancy", "is ibuprofen not safe in pregnancy"],
  ];
  for (const [first, second] of pairs) {
    const asked: string[] = [];
    // Results that carry both searches' words: only the marks keep them apart.
    const both = `${first} ${second}`;
    const load: LoadPage = async (_engine, url) => (asked.push(url), { html: JSON.stringify({ status: "ok", hits: [1, 2, 3].map((n) => ({ title: `${both} ${n}`, url: `https://site${n}.example/${asked.length}`, snippet: both })) }), url, status: 200, check: null });
    const state = new SearchState(null);
    await searchEngines({ query: first! }, load, { state, engines: [fake("a")], sleep: async () => undefined });
    const again = await searchEngines({ query: second! }, load, { state, engines: [fake("a")], sleep: async () => undefined });
    assert.equal(asked.length, 2, `“${second}” is asked afresh after “${first}”`);
    assert.equal(again.cached, false);
  }
  assert.deepEqual(queryWords("Sort a list in C++ and C# with node.js 22, Python 2"), ["sort", "list", "c++", "c#", "node.js", "22", "python", "2"]);
  assert.ok(sameMarks(queryWords("British Museum opening hours"), queryWords("British Museum opening times Monday")));
  assert.ok(!sameMarks(queryWords("is ibuprofen safe"), queryWords("is ibuprofen unsafe")));
});

test("keyless sources: a search on their site asks them first and no engine when they cover it; Wikipedia answers when no engine can; their failures are said plainly", async () => {
  const asked: string[] = [];
  const source = (id: string, sites: string[], hits: EngineHit[] | Error, fallback = false): KeylessSource => ({
    id,
    name: id.toUpperCase(),
    sites,
    fallback,
    dates: true,
    hosts: () => sites,
    search: async (query) => {
      asked.push(`${id} ${query}`);
      if (hits instanceof Error) throw hits;
      return hits;
    },
  });
  const sources = [
    source("hn", ["news.ycombinator.com"], [{ title: "Gemini Nano on phones", url: "https://news.ycombinator.com/item?id=1", snippet: "120 points, 80 comments." }]),
    source("wiki", ["wikipedia.org"], [{ title: "Gemini Nano", url: "https://en.wikipedia.org/wiki/Gemini_Nano", snippet: "Gemini Nano is a small model." }], true),
  ];
  const engine: string[] = [];
  const load: LoadPage = async (row, url) => (engine.push(row.id), { html: JSON.stringify({ status: "challenge", hits: [], note: "an anomaly page" }), url, status: 202, check: null });
  const onHn = await searchEngines({ query: "gemini nano", sites: ["news.ycombinator.com"] }, load, { state: new SearchState(null), engines: [fake("a")], sources, sleep: async () => undefined });
  assert.deepEqual(onHn.hits.map((row) => [row.url, row.engine]), [["https://news.ycombinator.com/item?id=1", "hn"]]);
  assert.deepEqual(engine, [], "no engine asked for a site the source covers");
  // On no site: the engines first; when they cannot answer, Wikipedia.
  const general = await searchEngines({ query: "gemini nano limits" }, load, { state: new SearchState(null), engines: [fake("a")], sources, sleep: async () => undefined });
  assert.deepEqual(engine, ["a"]);
  assert.deepEqual(general.hits.map((row) => row.engine), ["wiki"]);
  assert.match(webSearchSummary(general), /^1 results for “gemini nano limits”, from this computer's search \(a showed an anomaly page; it is not asked again until \d\d:\d\d \(this computer's time\); WIKI: 1 of 1 results about it\)/);
  // A source that fails says why, in its own words.
  const failing = [source("wiki", ["wikipedia.org"], new Error("Wikipedia's search answered 503."), true)];
  const none = await searchEngines({ query: "gemini nano phones" }, async (_row, url) => ({ html: JSON.stringify({ status: "challenge", hits: [], note: "a check" }), url, status: 202, check: null }), { state: new SearchState(null), engines: [fake("a")], sources: failing, sleep: async () => undefined });
  assert.match(webSearchSummary(none), /^No search engine is available on this computer right now: a showed a check; .*; WIKI: Wikipedia's search answered 503\./);
  assert.ok(asked.length >= 3);
});

test("the owner's never-captured sites: no result from one, and no source that reads one (Algolia's copy of Hacker News counts); site: in the words routes like sites", async () => {
  const asked: string[] = [];
  const source = (id: string, sites: string[], hosts: string[], hits: EngineHit[], extra: Partial<KeylessSource> = {}): KeylessSource => ({
    id, name: id, sites, dates: true, hosts: () => hosts,
    search: async (query, filters) => (asked.push(`${id} ${query} ${(filters.sites ?? []).join(",")}`), hits),
    ...extra,
  });
  const hn = source("Hacker News", ["news.ycombinator.com"], ["news.ycombinator.com", "hn.algolia.com"], [{ title: "Gemini Nano on phones", url: "https://news.ycombinator.com/item?id=1", snippet: "" }]);
  const wiki = source("Wikipedia", ["wikipedia.org"], ["en.wikipedia.org", "wikipedia.org"], [{ title: "Gemini Nano", url: "https://en.wikipedia.org/wiki/Gemini_Nano", snippet: "Gemini Nano phones" }], { fallback: true, dates: false });
  const load: LoadPage = async (_row, url) => ({ html: JSON.stringify({ status: "ok", hits: [{ title: "Gemini Nano phones", url: "https://private-notes.example/gemini", snippet: "" }, { title: "Gemini Nano phones guide", url: "https://developer.android.com/ai/gemini-nano", snippet: "" }] }), url, status: 200, check: null });
  const neverSite = (url: string) => /news\.ycombinator\.com|private-notes\.example|wikipedia\.org/.test(url);
  // site: in the words is a site to search: Hacker News's source, which the owner's rule keeps from being asked.
  const onHn = await searchEngines({ query: "gemini nano site:news.ycombinator.com" }, load, { state: new SearchState(null), engines: [fake("a")], sources: [hn, wiki], neverSite, sleep: async () => undefined });
  assert.equal(onHn.query, "gemini nano");
  assert.deepEqual(asked, [], "not asked: its site is never captured");
  assert.match(webSearchSummary(onHn), /Hacker News was not asked: your owner never wants its site captured/);
  // On no site: the never-captured result is left out, and Wikipedia (never captured too) is not the fallback.
  const general = await searchEngines({ query: "gemini nano phones", freshness: "week" }, load, { state: new SearchState(null), engines: [fake("a")], sources: [hn, wiki], neverSite, sleep: async () => undefined });
  assert.deepEqual(general.hits.map((row) => row.url), ["https://developer.android.com/ai/gemini-nano"]);
  assert.deepEqual(asked, []);
  // Asked, a source without a date filter says so.
  const dated = await searchEngines({ query: "gemini nano phones", freshness: "week" }, async (_row, url) => ({ html: JSON.stringify({ status: "challenge", hits: [], note: "a check" }), url, status: 202, check: null }), { state: new SearchState(null), engines: [fake("a")], sources: [wiki], sleep: async () => undefined });
  assert.match(webSearchSummary(dated), /Wikipedia has no date filter, so its results are not kept to the time asked/);
});

test("Wikipedia is searched in the language of the site asked (de.wikipedia.org), else the market's; a search's engine wait never runs past its time, and a turn too late spends nothing", async () => {
  const { setResearchFetchForTests } = await import("../../research/http.js");
  const hosts: string[] = [];
  setResearchFetchForTests(async (input) => {
    hosts.push(new URL(String(input)).hostname);
    return new Response(JSON.stringify({ query: { search: [{ title: "Berlin", snippet: "Berlin ist die Hauptstadt" }] } }), { status: 200, headers: { "content-type": "application/json" } });
  });
  try {
    const wikipedia = KEYLESS_SOURCES.find((row) => row.id === "wikipedia")!;
    await wikipedia.search("Berlin", { sites: ["de.wikipedia.org"] }, "en-US", AbortSignal.timeout(5_000));
    await wikipedia.search("Lisboa", {}, "pt-BR", AbortSignal.timeout(5_000));
    assert.deepEqual(hosts, ["de.wikipedia.org", "pt.wikipedia.org"]);
  } finally {
    setResearchFetchForTests(null);
  }

  let now = 0;
  const state = new SearchState(null, () => now);
  await state.asked("a");
  const slept: number[] = [];
  const result = await searchEngines({ query: "small models phones" }, async () => {
    throw new Error("not asked");
  }, { state, engines: [fake("a")], sleep: async (ms) => void slept.push(ms), deadlineMs: 300 });
  assert.deepEqual(slept, [], "no wait past the search's time");
  assert.match(result.tried[0]!.note!, /^a was not asked: it was asked a moment ago/);
  assert.equal(((await state.gate("a")) as { waitMs: number }).waitMs, 10_000, "nothing counted for the search that did not ask");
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
