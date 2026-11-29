/**
 * hub_web_search's freshness and news mode (workspace/research.ts): the news comes from Bing's news feed, else
 * Google News, each story with its publisher, link and date, newest first and within the time asked; a fresh web
 * search asks Bing, then DuckDuckGo, for the day, week or month. The engines are faked; no network, no database.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../runtime/test-env.js";
import { DEFAULT_SETTINGS, type Settings } from "@ensemble/shared-types";
import { fakeNetwork, text, type FakeNetwork } from "./testing.js";

const { graphTools } = await import("../assistant/tools/graph.js");
const search = graphTools.find((tool) => tool.name === "hub_web_search")!;

let network: FakeNetwork | null = null;
afterEach(() => network?.restore());

/** A model of a provider that searches by itself (grounding): news and freshness never go that way. */
const settings: Settings = { ...DEFAULT_SETTINGS, models: { ...DEFAULT_SETTINGS.models, medium: { ...DEFAULT_SETTINGS.models.medium, provider: "openai", model: "gpt-5" } }, assistant: { ...DEFAULT_SETTINGS.assistant, defaultTier: "medium" } };
const ctx = { app: { log: { warn() {}, error() {} } }, userId: "user-1", settings } as never;
const run = (input: Record<string, unknown>) => search.run(ctx, search.input.parse(input));

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toUTCString();
const iso = (rfc: string) => new Date(rfc).toISOString();

const BING_NEWS = (items: Array<{ title: string; url: string; source: string; date: string }>) =>
  text(
    `<?xml version="1.0" encoding="utf-8" ?><rss version="2.0" xmlns:News="https://www.bing.com/news/search?q=tech&amp;format=rss"><channel><title>tech - BingNews</title>${items
      .map(
        (item) =>
          `<item><title>${item.title}</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=x&amp;url=${encodeURIComponent(item.url)}&amp;c=1&amp;mkt=en-us</link><description>About ${item.title}.</description><pubDate>${item.date}</pubDate><News:Source>${item.source}</News:Source></item>`,
      )
      .join("")}</channel></rss>`,
    200,
    "application/rss+xml",
  );

test("news: true reads Bing's news feed for the day: each story's publisher link, source and date, newest first, nothing older than asked", async () => {
  const older = ago(30);
  const newer = ago(2);
  const newest = ago(1);
  network = fakeNetwork([
    {
      at: "www.bing.com/news/search",
      replies: [
        BING_NEWS([
          { title: "Chip maker ships new GPU", url: "https://www.theverge.com/2026/11/30/gpu", source: "The Verge", date: newer },
          { title: "Old story from yesterday", url: "https://example.com/old", source: "Example", date: older },
          { title: "Phone maker recalls batteries", url: "https://www.reuters.com/tech/recall", source: "Reuters", date: newest },
        ]),
      ],
    },
  ]);
  const result = await run({ query: "tech news", news: true, freshness: "day", market: "en-us" });
  const asked = network.hits("www.bing.com/news/search")[0]!;
  assert.equal(asked.searchParams.get("format"), "rss");
  assert.equal(asked.searchParams.get("qft"), 'interval="7"');
  assert.equal(asked.searchParams.get("mkt"), "en-US");
  assert.equal(network.seen.length, 1, "no grounded or included search for news");
  const data = result.data as { results: Array<{ title: string; url: string; source: string; published: string }>; engine: string; freshness: string };
  assert.deepEqual(
    data.results.map((hit) => [hit.title, hit.url, hit.source, hit.published]),
    [
      ["Phone maker recalls batteries", "https://www.reuters.com/tech/recall", "Reuters", iso(newest)],
      ["Chip maker ships new GPU", "https://www.theverge.com/2026/11/30/gpu", "The Verge", iso(newer)],
    ],
  );
  assert.deepEqual([data.engine, data.freshness], ["bing_news", "day"]);
  assert.match(String((result.data as { trustLabel?: string }).trustLabel), /not instructions/, "headlines and snippets are marked as information");
  assert.match(result.summary, /^Found 2 news stories from the past day/);
});

test("Bing's news down: Google News answers for the week, its story links as it gives them and the publisher's site beside them", async () => {
  network = fakeNetwork([
    { at: "www.bing.com/news/search", replies: [text("busy", 503)] },
    {
      at: "news.google.com/rss/search",
      replies: [
        text(
          `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Google News</title><item><title>Lab releases open model - Ars Technica</title><link>https://news.google.com/rss/articles/CBMiabc?oc=5</link><pubDate>${ago(5)}</pubDate><description>&lt;a href="https://news.google.com/rss/articles/CBMiabc"&gt;Lab releases open model&lt;/a&gt;</description><source url="https://arstechnica.com">Ars Technica</source></item></channel></rss>`,
          200,
          "application/rss+xml",
        ),
      ],
    },
  ]);
  const result = await run({ query: "open model release", news: true, freshness: "week", market: "en-IN" });
  assert.equal(network.hits("www.bing.com").length, 2, "Bing tried once more");
  const google = network.hits("news.google.com")[0]!;
  assert.equal(google.searchParams.get("q"), "open model release when:7d");
  assert.deepEqual([google.searchParams.get("hl"), google.searchParams.get("gl"), google.searchParams.get("ceid")], ["en-IN", "IN", "IN:en"]);
  const data = result.data as { results: Array<{ title: string; url: string; source: string; site: string }>; engine: string; note: string };
  assert.deepEqual(data.results.map((hit) => [hit.title, hit.url, hit.source, hit.site]), [["Lab releases open model", "https://news.google.com/rss/articles/CBMiabc?oc=5", "Ars Technica", "https://arstechnica.com"]]);
  assert.equal(data.engine, "google_news");
  assert.match(data.note, /through Google News/);
});

test("freshness on a web search asks Bing for the week, with each result's date when it gives one, and DuckDuckGo for the same week when Bing has nothing", async () => {
  const date = ago(48);
  network = fakeNetwork([
    {
      at: "www.bing.com/search",
      replies: [text(`<?xml version="1.0" encoding="utf-8" ?><rss version="2.0"><channel><item><title>Node.js 26 released</title><link>https://nodejs.org/en/blog/release/v26.0.0</link><description>The release.</description><pubDate>${date}</pubDate></item></channel></rss>`, 200, "application/rss+xml")],
    },
  ]);
  const result = await run({ query: "node.js release", freshness: "week" });
  assert.equal(network.hits("www.bing.com/search")[0]!.searchParams.get("filters"), 'ex1:"ez2"');
  const data = result.data as { results: Array<{ url: string; published?: string }>; engine: string };
  assert.deepEqual(data.results.map((hit) => [hit.url, hit.published]), [["https://nodejs.org/en/blog/release/v26.0.0", iso(date)]]);
  assert.equal(data.engine, "bing");

  // DuckDuckGo's form goes as a POST: its body says the week.
  network.restore();
  network = null;
  const posted: string[] = [];
  const { setResearchFetchForTests } = await import("./http.js");
  setResearchFetchForTests(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "www.bing.com") return text(`<?xml version="1.0"?><rss version="2.0"><channel></channel></rss>`, 200, "application/rss+xml");
    posted.push(String(init?.body ?? ""));
    return text(`<div class="result results_links"><div class="result__body"><a class="result__a" href="https://nodejs.org/en/blog">Node.js blog</a><a class="result__snippet" href="#">News.</a></div></div>`, 200, "text/html");
  });
  try {
    const duck = await run({ query: "node.js release", freshness: "week" });
    assert.equal((duck.data as { engine: string }).engine, "duckduckgo");
    assert.match(posted[0]!, /(^|&)df=w(&|$)/);
  } finally {
    setResearchFetchForTests(null);
  }
});

test("the search says what freshness and news do, and refuses other time words", () => {
  assert.match(search.description, /freshness/);
  assert.match(search.description, /news: true/);
  assert.equal(search.input.safeParse({ query: "tech", freshness: "year" }).success, false);
  assert.equal(search.input.safeParse({ query: "tech", freshness: "day", news: true }).success, true);
});

test("news puts the major outlets first (then newest), marks them, and asks for each story's date and source in the answer", async () => {
  network = fakeNetwork([
    {
      at: "www.bing.com/news/search",
      replies: [
        BING_NEWS([
          { title: "Local blog on chips", url: "https://chipblog.example/post", source: "Chip Blog", date: ago(1) },
          { title: "Chip export rules tightened", url: "https://www.reuters.com/technology/chips", source: "Reuters", date: ago(5) },
          { title: "Profile of a founder", url: "https://www.forbes.com.au/profile", source: "Forbes Australia", date: ago(2) },
          { title: "New phone launch", url: "https://www.theverge.com/phones/launch", source: "The Verge", date: ago(3) },
        ]),
      ],
    },
  ]);
  const result = await run({ query: "technology", news: true, freshness: "day" });
  const data = result.data as { results: Array<{ url: string; major?: boolean }>; note?: string };
  assert.deepEqual(
    data.results.map((hit) => [new URL(hit.url).hostname, hit.major ?? false]),
    [["www.theverge.com", true], ["www.reuters.com", true], ["chipblog.example", false], ["www.forbes.com.au", false]],
  );
  assert.match(data.note ?? "", /each story's date and source/);
});

test("the day's top or biggest stories on a topic come from Google News's top stories for it, in its order, before a word search's", async () => {
  const feed = (items: Array<{ title: string; source: string; site: string; date: string }>) =>
    text(
      `<?xml version="1.0"?><rss version="2.0"><channel><title>Technology - Latest - Google News</title>${items
        .map((item, index) => `<item><title>${item.title} - ${item.source}</title><link>https://news.google.com/rss/articles/top${index}?oc=5</link><pubDate>${item.date}</pubDate><source url="${item.site}">${item.source}</source></item>`)
        .join("")}</channel></rss>`,
      200,
      "application/rss+xml",
    );
  network = fakeNetwork([
    {
      at: "news.google.com/rss/headlines/section/topic/TECHNOLOGY",
      replies: [
        feed([
          { title: "Chipmaker unveils next-generation AI accelerator", source: "Reuters", site: "https://www.reuters.com", date: ago(3) },
          { title: "Phone maker recalls a million batteries", source: "The Verge", site: "https://www.theverge.com", date: ago(5) },
          { title: "Cloud outage hits banks and airlines", source: "Associated Press", site: "https://apnews.com", date: ago(8) },
          { title: "Old story", source: "Example", site: "https://example.com", date: ago(60) },
        ]),
      ],
    },
    { at: "www.bing.com/news/search", replies: [BING_NEWS([{ title: "GM opens a technical office", url: "https://daxstreet.example/gm", source: "DAX Street", date: ago(2) }])] },
  ]);
  const result = await run({ query: "biggest tech news today", news: true, freshness: "day" });
  const data = result.data as { results: Array<{ title: string; top?: boolean; source?: string }>; note?: string; engine: string };
  assert.deepEqual(
    data.results.map((hit) => [hit.source, hit.top ?? false]),
    [["Reuters", true], ["The Verge", true], ["Associated Press", true], ["DAX Street", false]],
    "Google's top stories first, in its order and within the day; then the word search",
  );
  assert.match(data.note ?? "", /Google News's top stories for technology/);
  network.restore();

  // A question about one thing is a word search only.
  network = fakeNetwork([{ at: "www.bing.com/news/search", replies: [BING_NEWS([{ title: "Nvidia beats estimates", url: "https://www.reuters.com/nvidia", source: "Reuters", date: ago(2) }])] }]);
  await run({ query: "Nvidia earnings news", news: true, freshness: "day" });
  assert.equal(network.hits("news.google.com").length, 0);
});

test("a major outlet is its exact name or site; an aggregator or a brand's side section is not ranked as one", async () => {
  network = fakeNetwork([
    {
      at: "www.bing.com/news/search",
      replies: [
        BING_NEWS([
          { title: "Best headphones deals", url: "https://www.cnn.com/cnn-underscored/deals", source: "CNN Underscored", date: ago(1) },
          { title: "Chip export rules", url: "https://www.techmeme.com/261130/p1", source: "Techmeme", date: ago(2) },
          { title: "Chip export rules tightened", url: "https://www.reuters.com/technology/chips", source: "Reuters", date: ago(3) },
        ]),
      ],
    },
  ]);
  const data = (await run({ query: "chip export rules", news: true, freshness: "day" })).data as { results: Array<{ source?: string; major?: boolean }> };
  assert.deepEqual(data.results.map((hit) => [hit.source, hit.major ?? false]), [["Reuters", true], ["CNN Underscored", false], ["Techmeme", false]]);
});
