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
  const data = (await run({ query: "chip export rules", news: true, freshness: "day" })).data as { results: Array<{ source?: string; major?: boolean; outlets?: string[] }> };
  // Techmeme's is the same story as Reuters': one row, cited from Reuters, with Techmeme among its outlets.
  assert.deepEqual(data.results.map((hit) => [hit.source, hit.major ?? false]), [["Reuters", true], ["CNN Underscored", false]]);
  assert.deepEqual(data.results[0]!.outlets, ["Reuters", "Techmeme"]);
});

test("top stories are ranked by how many outlets carry each, a major one counting twice: Google's coverage of it and the word search's same story, folded in; shopping roundups last", async () => {
  // Google's topic feed lists each story's coverage in its description: the outlets that carry it.
  const covered = (outlets: string[]) =>
    `<description>${outlets.map((outlet, index) => `&lt;li&gt;&lt;a href="https://news.google.com/rss/articles/c${index}"&gt;A headline&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;${outlet}&lt;/font&gt;&lt;/li&gt;`).join("")}</description>`;
  const feed = (items: Array<{ title: string; source: string; site: string; date: string; outlets?: string[] }>) =>
    text(
      `<?xml version="1.0"?><rss version="2.0"><channel><title>Technology - Latest - Google News</title>${items
        .map((item, index) => `<item><title>${item.title} - ${item.source}</title><link>https://news.google.com/rss/articles/top${index}?oc=5</link><pubDate>${item.date}</pubDate>${item.outlets ? covered(item.outlets) : ""}<source url="${item.site}">${item.source}</source></item>`)
        .join("")}</channel></rss>`,
      200,
      "application/rss+xml",
    );
  network = fakeNetwork([
    {
      at: "news.google.com/rss/headlines/section/topic/TECHNOLOGY",
      replies: [
        feed([
          { title: "Best Cyber Monday laptop deals", source: "CNET", site: "https://www.cnet.com", date: ago(1), outlets: ["CNET", "WIRED", "The New York Times"] },
          { title: "Startup ships a niche dev tool", source: "Dev Blog", site: "https://devblog.example", date: ago(2), outlets: ["Dev Blog"] },
          { title: "Chipmaker unveils next-generation AI accelerator", source: "Reuters", site: "https://www.reuters.com", date: ago(3) },
          { title: "Phone maker recalls a million batteries", source: "The Verge", site: "https://www.theverge.com", date: ago(4), outlets: ["The Verge", "Reuters", "CNBC", "Android Central", "The Verge"] },
        ]),
      ],
    },
    {
      at: "www.bing.com/news/search",
      replies: [
        BING_NEWS([
          { title: "Chipmaker unveils next-generation AI accelerator chip", url: "https://www.bloomberg.com/news/chip", source: "Bloomberg", date: ago(2) },
          { title: "GM opens a technical office", url: "https://daxstreet.example/gm", source: "DAX Street", date: ago(2) },
        ]),
      ],
    },
  ]);
  const result = await run({ query: "biggest tech news today", news: true, freshness: "day" });
  const data = result.data as { results: Array<{ title: string; source?: string; outlets?: string[] }>; note?: string };
  assert.deepEqual(
    data.results.map((hit) => hit.source),
    ["The Verge", "Reuters", "Dev Blog", "CNET", "DAX Street"],
    "four outlets (three major), then two major (Bloomberg's same story folded into Reuters'), then one; the deals roundup after the news",
  );
  assert.deepEqual(data.results[0]!.outlets, ["The Verge", "Reuters", "CNBC", "Android Central"]);
  assert.deepEqual(data.results[1]!.outlets, ["Reuters", "Bloomberg"]);
  assert.equal(data.results[2]!.outlets, undefined, "one outlet is not listed");
  assert.deepEqual(data.results.map((hit) => Boolean((hit as { big?: boolean }).big)), [true, true, false, false, false], "two or more major outlets make a story one of the day's main ones; a deals roundup never");
  assert.match(data.note ?? "", /The first 2 \(big: true\) are the day's main stories: on Techmeme \(featured\) or carried by two or more major outlets/);
  assert.match(data.note ?? "", /there are only 2, so say the rest are smaller/);
});

test("the biggest tech news: Techmeme's front page comes first with each story's original link and publisher; a top story only small outlets carry comes after (finding 5)", async () => {
  const techmeme = text(
    `<?xml version="1.0"?><rss version="2.0"><channel><title>Techmeme</title>${[
      { title: "A potential SpaceX-Tesla merger will likely face scrutiny in the EU and China", publisher: "Bloomberg", link: "https://www.bloomberg.com/news/spacex-tesla", n: 1, at: ago(2) },
      { title: "Japan overtakes the US in cyberattacks per capita", publisher: "Financial Times", link: "https://www.ft.com/content/japan-cyber", n: 2, at: ago(3) },
      { title: "UAE fintech Ziina raised $52M at a $500M+ valuation", publisher: "Bloomberg", link: "https://www.bloomberg.com/news/ziina", n: 3, at: ago(4) },
    ]
      .map((item) => `<item><title>${item.title} (${item.publisher})</title><link>https://www.techmeme.com/261130/p${item.n}#a261130p${item.n}</link><description><![CDATA[<A HREF="${item.link}"><IMG SRC="http://www.techmeme.com/i.jpg"></A><P><A HREF="https://www.techmeme.com/261130/p${item.n}#a261130p${item.n}" TITLE="Techmeme permalink">#</A> <A HREF="https://publisher.example/">${item.publisher}</A>:<BR><A HREF="${item.link}">${item.title}</A></P>]]></description><pubDate>${item.at}</pubDate></item>`)
      .join("")}</channel></rss>`,
    200,
    "application/rss+xml",
  );
  const google = text(
    `<?xml version="1.0"?><rss version="2.0"><channel>${[
      { title: "Qualcomm's next flagship Snapdragon takes a disappointing step backward", source: "Notebookcheck", site: "https://www.notebookcheck.net", outlets: ["Notebookcheck", "Wccftech", "Gizmochina", "Android Headlines", "PhoneArena"] },
      { title: "iPod Nano Can Finally Run iOS", source: "MacRumors", site: "https://www.macrumors.com", outlets: ["MacRumors", "9to5Mac", "AppleInsider", "iDownloadBlog", "Cult of Mac"] },
      { title: "RuneScape breached, dev says change your password ASAP", source: "The Verge", site: "https://www.theverge.com", outlets: ["The Verge", "PC Gamer", "Engadget", "Eurogamer", "TechRadar"] },
    ]
      .map((item, index) => `<item><title>${item.title} - ${item.source}</title><link>https://news.google.com/rss/articles/top${index}?oc=5</link><pubDate>${ago(index + 1)}</pubDate><description>${item.outlets.map((outlet) => `&lt;font color="#6f6f6f"&gt;${outlet}&lt;/font&gt;`).join("")}</description><source url="${item.site}">${item.source}</source></item>`)
      .join("")}</channel></rss>`,
    200,
    "application/rss+xml",
  );
  network = fakeNetwork([
    { at: "www.techmeme.com/feed.xml", replies: [techmeme] },
    { at: "news.google.com/rss/headlines/section/topic/TECHNOLOGY", replies: [google] },
    { at: "www.bing.com/news/search", replies: [BING_NEWS([])] },
  ]);
  const result = await run({ query: "What are the 3 biggest tech news stories today", news: true, freshness: "day" });
  const data = result.data as { results: Array<{ title: string; url: string; source?: string; big?: boolean; featured?: string }>; note?: string };
  const rows = data.results.map((hit) => [hit.source, Boolean(hit.big), hit.featured ?? null]);
  // Techmeme's three, and RuneScape (The Verge and Engadget: two major outlets), are the day's main stories; the leak and the port are not.
  assert.deepEqual(rows.slice(0, 4).map((row) => row[1]), [true, true, true, true]);
  assert.deepEqual(rows.slice(4).map((row) => row[0]), ["Notebookcheck", "MacRumors"]);
  assert.ok(rows.slice(4).every((row) => row[1] === false));
  const spacex = data.results.find((hit) => /SpaceX/.test(hit.title))!;
  assert.deepEqual([spacex.url, spacex.source, spacex.featured], ["https://www.bloomberg.com/news/spacex-tesla", "Bloomberg", "Techmeme"], "the original article, not Techmeme's page");
  assert.match(data.note ?? "", /Techmeme's front page and Google News's top stories for technology now\. The first 4 \(big: true\) are the day's main stories/);
  assert.match(result.summary, /the day's 4 main ones first \(big\)/);
});

test("a word search's results are one row per story: the same story from several outlets is folded in, and the stories more outlets carry come first; one outlet's piece does not lead a story five carry", async () => {
  network = fakeNetwork([
    {
      at: "www.bing.com/news/search",
      replies: [
        BING_NEWS([
          { title: "Nvidia CEO talks robots at a conference", url: "https://site.example/robots", source: "Some Site", date: ago(1) },
          { title: "Nvidia earnings beat estimates, data center sales soar", url: "https://techblog.example/nvidia", source: "Tech Blog", date: ago(1) },
          { title: "Nvidia beats estimates on data center sales", url: "https://www.cnbc.com/nvidia", source: "CNBC", date: ago(2) },
          { title: "AMD shares fall after Nvidia report", url: "https://www.bloomberg.com/amd", source: "Bloomberg", date: ago(2) },
          { title: "Nvidia beats estimates as data center sales soar", url: "https://www.reuters.com/nvidia", source: "Reuters", date: ago(3) },
        ]),
      ],
    },
  ]);
  const data = (await run({ query: "Nvidia earnings news", news: true, freshness: "day" })).data as { results: Array<{ source?: string; outlets?: string[] }> };
  assert.deepEqual(data.results.map((hit) => hit.source), ["CNBC", "Bloomberg", "Some Site"]);
  assert.deepEqual(data.results[0]!.outlets, ["CNBC", "Reuters", "Tech Blog"]);
  network.restore();

  // One major outlet's piece (2) after a story three smaller outlets carry (3).
  network = fakeNetwork([
    {
      at: "www.bing.com/news/search",
      replies: [
        BING_NEWS([
          { title: "Opinion: do not record your dates with AI glasses", url: "https://techcrunch.com/opinion", source: "TechCrunch", date: ago(1) },
          { title: "Game studio confirms player data breach", url: "https://a.example/breach", source: "Polygon", date: ago(2) },
          { title: "Player data breach confirmed by game studio", url: "https://b.example/breach", source: "TechPowerUp", date: ago(2) },
          { title: "Game studio player data breach: change your password", url: "https://c.example/breach", source: "Neowin", date: ago(3) },
        ]),
      ],
    },
  ]);
  const wide = (await run({ query: "game data breach news", news: true, freshness: "day" })).data as { results: Array<{ source?: string; outlets?: string[] }> };
  assert.deepEqual(wide.results.map((hit) => hit.source), ["Polygon", "TechCrunch"]);
  assert.deepEqual(wide.results[0]!.outlets, ["Polygon", "TechPowerUp", "Neowin"]);
});

test("the day's top stories still come first when the ask gives a day range that ends today; a range in the past is a word search only", async () => {
  const feed = (items: Array<{ title: string; source: string; site: string; date: string }>) =>
    text(
      `<?xml version="1.0"?><rss version="2.0"><channel><title>Technology - Latest - Google News</title>${items
        .map((item, index) => `<item><title>${item.title} - ${item.source}</title><link>https://news.google.com/rss/articles/top${index}?oc=5</link><pubDate>${item.date}</pubDate><source url="${item.site}">${item.source}</source></item>`)
        .join("")}</channel></rss>`,
      200,
      "application/rss+xml",
    );
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  network = fakeNetwork([
    {
      at: "news.google.com/rss/headlines/section/topic/TECHNOLOGY",
      replies: [
        feed([
          { title: "Chipmaker unveils next-generation AI accelerator", source: "Reuters", site: "https://www.reuters.com", date: ago(3) },
          { title: "Phone maker recalls a million batteries", source: "The Verge", site: "https://www.theverge.com", date: ago(5) },
          { title: "Cloud outage hits banks and airlines", source: "Associated Press", site: "https://apnews.com", date: ago(8) },
          { title: "A story from last week", source: "Example", site: "https://example.com", date: ago(24 * 8) },
        ]),
      ],
    },
    { at: "www.bing.com/news/search", replies: [BING_NEWS([{ title: "GM opens a technical office", url: "https://daxstreet.example/gm", source: "DAX Street", date: ago(2) }])] },
  ]);
  const result = await run({ query: "biggest technology news today", news: true, freshness: "day", date_after: day(-1), date_before: day(0) });
  const data = result.data as { results: Array<{ source?: string; top?: boolean }> };
  assert.deepEqual(
    data.results.map((hit) => [hit.source, hit.top ?? false]),
    [["Reuters", true], ["The Verge", true], ["Associated Press", true], ["DAX Street", false]],
    "Google's top stories within the range, then the word search",
  );
  network.restore();

  network = fakeNetwork([{ at: "www.bing.com/news/search", replies: [BING_NEWS([{ title: "Old launch", url: "https://www.reuters.com/old", source: "Reuters", date: ago(24 * 9) }])] }]);
  await run({ query: "biggest technology news", news: true, date_after: day(-10), date_before: day(-8) });
  assert.equal(network.hits("news.google.com/rss/headlines").length, 0, "a past range does not read today's top stories");
});
