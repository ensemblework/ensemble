/**
 * hub_web_search's filters and engines (workspace/research.ts, research/keyed-search.ts): sites and a day range
 * reach every engine and are checked again on what comes back; a server's own Brave, Tavily or SearXNG answers
 * first, its key sent only to that service and never written to a log or an agent's environment; the free
 * search asks DuckDuckGo too when Bing finds little; an answer is kept a few minutes; and a research request
 * in the Hub chat may search more than a quick one. Every engine is faked. No network, no database.
 */
import "../runtime/test-env.js";
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, type Settings } from "@ensemble/shared-types";
import { newsSearch, setWebSearchFetchForTests, webSearchFrom } from "../workspace/research.js";
import { resetKeyedSearchForTests, setKeyedBudgetForTests } from "./keyed-search.js";
import { graphTools, WEB_SEARCHES_PER_TURN, webSearchLimit } from "../assistant/tools/graph.js";
import { agentEnv } from "../subscriptions/detect.js";

const ENV = ["BRAVE_SEARCH_API_KEY", "TAVILY_API_KEY", "SEARXNG_URL"] as const;
const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));

type Seen = { url: URL; method: string; headers: Record<string, string>; body: string; redirect?: RequestInit["redirect"]; signal?: AbortSignal };

const rss = (items: Array<{ title: string; link: string; date?: string }>) =>
  `<?xml version="1.0"?><rss><channel>${items.map((item) => `<item><title>${item.title}</title><link>${item.link}</link><description>About ${item.title}.</description>${item.date ? `<pubDate>${item.date}</pubDate>` : ""}</item>`).join("")}</channel></rss>`;
const duck = (items: Array<{ title: string; link: string }>) =>
  items.map((item) => `<div class="result results_links"><div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(item.link)}&amp;rut=x">${item.title}</a><a class="result__snippet" href="#">${item.title} snippet.</a></div></div>`).join("");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function engines(answer: (seen: Seen) => Response | Promise<Response>): Seen[] {
  const seen: Seen[] = [];
  setWebSearchFetchForTests((async (input: string | URL | Request, init?: RequestInit) => {
    const row = {
      url: new URL(String(input instanceof Request ? input.url : input)),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? init.body : init?.body ? String(init.body) : "",
      redirect: init?.redirect,
      signal: init?.signal ?? undefined,
    };
    seen.push(row);
    return answer(row);
  }) as typeof fetch);
  return seen;
}

const params = (row: Seen) => (row.method === "POST" && !row.headers["content-type"]?.includes("json") ? new URLSearchParams(row.body) : row.url.searchParams);
const daysSinceEpoch = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

test.beforeEach(() => {
  for (const name of ENV) delete process.env[name];
  resetKeyedSearchForTests();
});

test.afterEach(() => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  setWebSearchFetchForTests(null);
});

test("sites and a day range reach Bing and DuckDuckGo, and results outside them are dropped", async () => {
  const seen = engines((row) => {
    if (row.url.hostname.endsWith("bing.com"))
      return new Response(
        rss([
          { title: "Node 24.12 released", link: "https://nodejs.org/en/blog/release/v24.12.0", date: "Tue, 18 Nov 2026 10:00:00 GMT" },
          { title: "Node 22 old", link: "https://nodejs.org/en/blog/release/v22.0.0", date: "Tue, 01 Apr 2025 10:00:00 GMT" },
          { title: "A copy elsewhere", link: "https://mirror.example.com/node-24", date: "Wed, 19 Nov 2026 10:00:00 GMT" },
          { title: "Node 24 docs", link: "https://docs.nodejs.org/24" },
        ]),
      );
    return new Response(duck([]));
  });
  const found = await webSearchFrom("node lts release", { sites: ["nodejs.org"], after: "2026-11-01", before: "2026-11-30" });
  const bing = seen.find((row) => row.url.hostname.endsWith("bing.com"))!;
  assert.match(bing.url.searchParams.get("q")!, /^node lts release site:nodejs\.org$/);
  // The engines get a day either side (they count UTC days); the owner's days are checked on what comes back.
  assert.equal(bing.url.searchParams.get("filters"), `ex1:"ez5_${daysSinceEpoch("2026-10-31")}_${daysSinceEpoch("2026-12-01")}"`);
  // Only the site asked (its subdomains too), and nothing dated outside the range; an undated page on the site stays.
  assert.deepEqual(
    found.hits.map((hit) => hit.url),
    ["https://nodejs.org/en/blog/release/v24.12.0", "https://docs.nodejs.org/24"],
  );

  // DuckDuckGo gets the same: several sites as one OR, and the range as its df.
  const seenDuck = engines((row) => (row.url.hostname.endsWith("bing.com") ? new Response("busy", { status: 503 }) : new Response(duck([{ title: "Rust 1.92", link: "https://blog.rust-lang.org/2026/11/20/Rust-1.92.0.html" }]))));
  const fromDuck = await webSearchFrom("rust release", { sites: ["blog.rust-lang.org", "github.com"], after: "2026-11-01" });
  const ddg = seenDuck.find((row) => row.url.hostname.endsWith("duckduckgo.com"))!;
  assert.equal(params(ddg).get("q"), "rust release (site:blog.rust-lang.org OR site:github.com)");
  assert.match(params(ddg).get("df") ?? "", /^2026-10-31\.\.\d{4}-\d{2}-\d{2}$/);
  assert.equal(fromDuck.engine, "duckduckgo");
});

test("when Bing finds little, DuckDuckGo is asked too and its other results are added", async () => {
  engines((row) =>
    row.url.hostname.endsWith("bing.com")
      ? new Response(rss([{ title: "British Museum visit", link: "https://www.britishmuseum.org/visit" }]))
      : new Response(duck([{ title: "British Museum visit", link: "https://www.britishmuseum.org/visit" }, { title: "Opening hours", link: "https://www.visitlondon.com/british-museum" }])),
  );
  const found = await webSearchFrom("british museum opening hours today");
  assert.deepEqual(found.hits.map((hit) => hit.url), ["https://www.britishmuseum.org/visit", "https://www.visitlondon.com/british-museum"]);
  assert.equal(found.engine, "bing");
});

test("the same search again within minutes is answered from what was kept", async () => {
  const seen = engines(() => new Response(rss([1, 2, 3].map((n) => ({ title: `Result ${n}`, link: `https://example.org/${n}` })))));
  await webSearchFrom("ensemble node", { market: "en-US" });
  await webSearchFrom("ensemble node", { market: "en-US" });
  assert.equal(seen.length, 1);
  await webSearchFrom("ensemble node", { market: "en-IN" });
  assert.equal(seen.length, 2, "another market is another search");
});

test("a server's Brave key answers first, only to Brave, with the filters in Brave's own terms", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-secret-123";
  const seen = engines((row) =>
    row.url.hostname === "api.search.brave.com"
      ? json({ web: { results: [{ title: "Node.js <strong>24</strong>", url: "https://nodejs.org/en/blog/release/v24.12.0", description: "The <strong>LTS</strong> line.", page_age: "2026-11-18T10:00:00" }] } })
      : new Response("unexpected", { status: 500 }),
  );
  const found = await webSearchFrom("node lts", { market: "en-US", sites: ["nodejs.org"], freshness: "month" });
  assert.equal(found.engine, "brave");
  assert.deepEqual(found.hits, [{ title: "Node.js 24", url: "https://nodejs.org/en/blog/release/v24.12.0", snippet: "The LTS line.", published: "2026-11-18T10:00:00.000Z" }]);
  assert.equal(seen.length, 1);
  const brave = seen[0]!;
  assert.equal(brave.url.pathname, "/res/v1/web/search");
  assert.equal(brave.url.searchParams.get("q"), "node lts site:nodejs.org");
  assert.equal(brave.url.searchParams.get("freshness"), "pm");
  assert.equal(brave.url.searchParams.get("country"), "US");
  assert.equal(brave.headers["x-subscription-token"], "brave-secret-123");
  assert.ok(!brave.url.href.includes("brave-secret-123"), "never in the address");

  // A day range is Brave's from-to form; news goes to its news search.
  const news = engines(() => json({ results: [{ title: "Chip news", url: "https://www.reuters.com/tech/chips", description: "Today.", page_age: "2026-11-30T08:00:00", meta_url: { hostname: "www.reuters.com" } }] }));
  const stories = await newsSearch("chips", { after: "2026-11-29", before: "2026-11-30" });
  assert.equal(news[0]!.url.pathname, "/res/v1/news/search");
  assert.equal(news[0]!.url.searchParams.get("freshness"), "2026-11-28to2026-12-01");
  assert.equal(stories.engine, "brave");
  assert.equal(stories.hits[0]!.source, "www.reuters.com");
});

test("a key Brave refuses falls back to the free search, and the key is in no warning, error or agent's environment", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-secret-123";
  process.env.TAVILY_API_KEY = "tvly-secret-456";
  engines((row) => {
    if (row.url.hostname === "api.search.brave.com") return json({ error: "bad key" }, 401);
    if (row.url.hostname === "api.tavily.com") return json({ detail: "over quota" }, 429);
    return new Response(rss([1, 2, 3].map((n) => ({ title: `Free ${n}`, link: `https://example.org/${n}` }))));
  });
  const found = await webSearchFrom("anything at all");
  assert.equal(found.engine, "bing");
  assert.equal(found.hits.length, 3);
  assert.ok(found.failed?.length === 2, "both keyed engines said why they did not answer");
  for (const line of found.failed!) assert.doesNotMatch(line, /secret/);
  assert.match(found.failed!.join(" "), /Brave Search refused its key \(401\)/);
  assert.match(found.failed!.join(" "), /Tavily is over its limit \(429\)/);

  // The tool's warning carries the same words, not the key.
  const warnings: unknown[] = [];
  const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
  const ctx = { app: { log: { warn: (...args: unknown[]) => void warnings.push(args) } }, userId: "u", settings: { ...DEFAULT_SETTINGS } as Settings, ownPlan: true } as never;
  await search.run(ctx, { query: "anything else" } as never);
  assert.ok(warnings.length >= 1);
  assert.doesNotMatch(JSON.stringify(warnings), /secret/);

  const env = agentEnv();
  assert.equal(env.BRAVE_SEARCH_API_KEY, undefined);
  assert.equal(env.TAVILY_API_KEY, undefined);
});

test("Tavily takes the sites, the day range and news as its own fields; SearXNG its time range", async () => {
  process.env.TAVILY_API_KEY = "tvly-secret-456";
  const seen = engines(() => json({ results: [{ title: "FlashAttention-3", url: "https://arxiv.org/abs/2407.08608", content: "Fast attention.", published_date: "2026-11-10" }] }));
  const found = await webSearchFrom("flashattention 3", { sites: ["arxiv.org"], after: "2026-11-01", before: "2026-11-30" });
  assert.equal(found.engine, "tavily");
  const tavily = seen[0]!;
  assert.equal(tavily.url.href, "https://api.tavily.com/search");
  assert.equal(tavily.headers.authorization, "Bearer tvly-secret-456");
  const body = JSON.parse(tavily.body) as Record<string, unknown>;
  assert.equal(body.query, "flashattention 3");
  assert.deepEqual(body.include_domains, ["arxiv.org"]);
  assert.equal(body.start_date, "2026-10-31");
  assert.equal(body.end_date, "2026-12-01");
  assert.equal(body.topic, "general");
  assert.ok(!("api_key" in body), "the key goes in the header only");

  delete process.env.TAVILY_API_KEY;
  process.env.SEARXNG_URL = "http://127.0.0.1:8888/";
  const searx = engines(() => json({ results: [{ title: "Story", url: "https://www.theverge.com/tech/1", content: "x", publishedDate: "2026-11-30T07:00:00" }] }));
  const stories = await newsSearch("tech", { freshness: "day" });
  assert.equal(stories.engine, "searxng");
  assert.equal(searx[0]!.url.origin + searx[0]!.url.pathname, "http://127.0.0.1:8888/search");
  assert.equal(searx[0]!.url.searchParams.get("format"), "json");
  assert.equal(searx[0]!.url.searchParams.get("categories"), "news");
  assert.equal(searx[0]!.url.searchParams.get("time_range"), "day");
});

test("hub_web_search takes site, date_after and date_before; a range that ends before it starts is refused with what to do", async () => {
  const seen = engines((row) => (row.url.hostname.endsWith("bing.com") ? new Response(rss([1, 2, 3].map((n) => ({ title: `Paper ${n}`, link: `https://arxiv.org/abs/2611.0000${n}`, date: "Mon, 10 Nov 2026 10:00:00 GMT" })))) : new Response(duck([]))));
  const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
  const ctx = { app: { log: { warn: () => undefined } }, userId: "u", settings: { ...DEFAULT_SETTINGS } as Settings, ownPlan: true } as never;
  const input = search.input.parse({ query: "speculative decoding", site: "https://www.arxiv.org/list", date_after: "2026-11-01" });
  const result = (await search.run(ctx, input as never)) as { summary: string; data: { results: unknown[]; filters?: unknown } };
  assert.equal(result.data.results.length, 3);
  assert.match(seen[0]!.url.searchParams.get("q")!, /site:arxiv\.org$/, "the site as a bare domain");
  assert.match(result.summary, /from arxiv\.org/);
  assert.match(result.summary, /on or after 2026-11-01/);

  const backwards = (await search.run(ctx, search.input.parse({ query: "x y", date_after: "2026-11-30", date_before: "2026-11-01" }) as never)) as { summary: string; data: { results: unknown[] } };
  assert.equal(backwards.data.results.length, 0);
  assert.match(backwards.summary, /date_before .* is before date_after/);
  assert.equal(seen.length, 1, "nothing searched for it");
});

test("a research request in the Hub chat may search more than a quick question; past its limit the tool says to read or answer", async () => {
  assert.equal(webSearchLimit("What is the capital of Australia?"), WEB_SEARCHES_PER_TURN);
  for (const asked of [
    "Research the best open-source vector databases and compare them, with sources",
    "Find 3 papers on speculative decoding from 2025 and their GitHub repos",
    "What are the 5 biggest tech news stories today?",
    "Give me a briefing on the latest EU AI Act changes",
  ]) {
    assert.ok(webSearchLimit(asked) > WEB_SEARCHES_PER_TURN, asked);
  }
  engines(() => new Response(rss([1, 2, 3].map((n) => ({ title: `R ${n}`, link: `https://example.org/${n}` })))));
  const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
  const turn = { webSearches: 0, webSearchLimit: 5 };
  const ctx = { app: { log: { warn: () => undefined } }, userId: "u", settings: { ...DEFAULT_SETTINGS } as Settings, ownPlan: true, turn } as never;
  const summaries: string[] = [];
  for (let index = 0; index < 6; index += 1) summaries.push(((await search.run(ctx, { query: `topic ${index}` } as never)) as { summary: string }).summary);
  assert.equal(summaries.filter((line) => /^Found/.test(line)).length, 5);
  assert.equal(summaries[5], "No more searches in this turn.");
});

test("a site search that finds nothing says to read the site's own page by its address", async () => {
  engines((row) => (row.url.hostname.endsWith("bing.com") ? new Response(rss([{ title: "A guide", link: "https://travel.example/british-museum" }])) : new Response(duck([]))));
  const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
  const ctx = { app: { log: { warn: () => undefined } }, userId: "u", settings: { ...DEFAULT_SETTINGS } as Settings, ownPlan: true } as never;
  const result = (await search.run(ctx, search.input.parse({ query: "british museum opening hours", site: "britishmuseum.org" }) as never)) as { summary: string; data: { results: unknown[] } };
  assert.equal(result.data.results.length, 0, "a third-party guide is not a result from the site");
  assert.match(result.summary, /nothing from britishmuseum\.org/);
  assert.match(result.summary, /read the site's own page by its address/i);
});

test("days are the owner's: at 01:00 in India a story of 00:30 counts as today; the engines get a day either side and the days are checked in the owner's zone", async () => {
  const seen = engines((row) =>
    row.url.hostname.endsWith("bing.com")
      ? new Response(
          rss([
            { title: "Early today in India", link: "https://example.org/a", date: "Sun, 30 Nov 2026 19:30:00 GMT" },
            { title: "Yesterday afternoon in India", link: "https://example.org/b", date: "Sun, 30 Nov 2026 10:00:00 GMT" },
            { title: "Tomorrow in India", link: "https://example.org/c", date: "Tue, 01 Dec 2026 19:30:00 GMT" },
          ]),
        )
      : new Response(duck([])),
  );
  const found = await webSearchFrom("launch", { after: "2026-12-01", before: "2026-12-01", timeZone: "Asia/Kolkata" });
  assert.deepEqual(found.hits.map((hit) => hit.url), ["https://example.org/a"]);
  assert.equal(seen[0]!.url.searchParams.get("filters"), `ex1:"ez5_${daysSinceEpoch("2026-11-30")}_${daysSinceEpoch("2026-12-02")}"`);
  // No end given: the engines are asked through tomorrow in UTC, so the owner's today is never cut off.
  const open = engines(() => new Response(rss([1, 2, 3].map((n) => ({ title: `R ${n}`, link: `https://example.org/${n}` })))));
  await webSearchFrom("launch", { after: "2026-11-01", timeZone: "Pacific/Kiritimati" });
  const end = Number(/_(\d+)"$/.exec(open[0]!.url.searchParams.get("filters") ?? "")?.[1]);
  assert.ok(end >= Math.floor(Date.now() / 86_400_000) + 1, "the range ends no earlier than tomorrow in UTC");
});

test("keyed services share 20 seconds, go quiet after a refusal or a limit, never follow a redirect with a key, and their answers are cut to size", async () => {
  process.env.BRAVE_SEARCH_API_KEY = "brave-secret-123";
  process.env.TAVILY_API_KEY = "tvly-secret-456";
  setKeyedBudgetForTests(80);
  const asked: string[] = [];
  engines(async (row) => {
    asked.push(row.url.hostname);
    if (row.url.hostname === "api.search.brave.com") {
      assert.equal(row.redirect, "error", "a key never follows a redirect");
      assert.match(row.headers["user-agent"] ?? "", /Ensemble-Research/);
      // A service that never answers: only the abort (the shared deadline) ends the wait, as with a real fetch.
      return new Promise<Response>((_resolve, reject) => row.signal?.addEventListener("abort", () => reject(row.signal!.reason ?? new DOMException("aborted", "AbortError"))));
    }
    if (row.url.hostname === "api.tavily.com") return json({ results: [] });
    return new Response(rss([1, 2, 3].map((n) => ({ title: `Free ${n}`, link: `https://example.org/${n}` }))));
  });
  const started = Date.now();
  const found = await webSearchFrom("slow keyed");
  assert.ok(Date.now() - started < 2_000, "one shared deadline, not 15 s each");
  assert.equal(found.engine, "bing");
  assert.ok(!asked.includes("api.tavily.com"), "no time left for the next keyed service");

  // A limit (429) quiets that service for a while; a refused key (401) too.
  resetKeyedSearchForTests();
  setKeyedBudgetForTests(5_000);
  const calls: string[] = [];
  engines((row) => {
    calls.push(row.url.hostname);
    if (row.url.hostname === "api.search.brave.com") return json({}, 429);
    if (row.url.hostname === "api.tavily.com") return json({}, 401);
    return new Response(rss([1, 2, 3].map((n) => ({ title: `Free ${n}`, link: `https://example.org/${n}` }))));
  });
  await webSearchFrom("first");
  await webSearchFrom("second");
  assert.equal(calls.filter((host) => host === "api.search.brave.com").length, 1);
  assert.equal(calls.filter((host) => host === "api.tavily.com").length, 1);

  // An answer past its size, or with a huge title, is cut.
  resetKeyedSearchForTests();
  delete process.env.TAVILY_API_KEY;
  engines(() => json({ web: { results: [{ title: "T".repeat(5_000), url: "https://example.org/x", description: "D".repeat(9_000) }] } }));
  const cut = await webSearchFrom("long");
  assert.ok(cut.hits[0]!.title.length <= 300 && cut.hits[0]!.snippet.length <= 500);
  engines(() => new Response("{" + " ".repeat(3_000_000) + "}", { headers: { "content-type": "application/json" } }));
  resetKeyedSearchForTests();
  const huge = await webSearchFrom("huge");
  assert.match(huge.failed?.join(" ") ?? "", /more than/);
});

test("a SearXNG address with a user name and password sends them as a header, never in the address, and no agent gets it", async () => {
  process.env.SEARXNG_URL = "https://searx-user:searx-pass@search.example.org/";
  const seen = engines(() => json({ results: [{ title: "x", url: "https://example.org/x", content: "y" }] }));
  const found = await webSearchFrom("anything");
  assert.equal(found.engine, "searxng");
  assert.equal(seen[0]!.url.username, "");
  assert.equal(seen[0]!.url.password, "");
  assert.equal(seen[0]!.headers.authorization, `Basic ${Buffer.from("searx-user:searx-pass").toString("base64")}`);
  assert.equal(agentEnv().SEARXNG_URL, undefined);
});

test("a day that does not exist is refused before any search; every result says it is web text", async () => {
  const seen = engines(() => new Response(rss([1, 2, 3].map((n) => ({ title: `R ${n}`, link: `https://example.org/${n}` })))));
  const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
  const ctx = { app: { log: { warn: () => undefined } }, userId: "u", settings: { ...DEFAULT_SETTINGS } as Settings, ownPlan: true } as never;
  const bad = (await search.run(ctx, search.input.parse({ query: "x y", date_after: "2026-13-45" }) as never)) as { summary: string };
  assert.match(bad.summary, /2026-13-45 is not a day/);
  assert.equal(seen.length, 0);
  const plain = (await search.run(ctx, search.input.parse({ query: "plain words" }) as never)) as { data: { trust?: string } };
  assert.equal(plain.data.trust, "untrusted");
});
