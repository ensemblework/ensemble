/**
 * hub_deep_research's work (research/deep.ts): several searches at once, the best pages of each read, and from each
 * page the passages about the question, each source numbered with its link. Search and reading are faked here; no
 * network, no database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import "../runtime/test-env.js";
import { deepResearch, formatDeepResearch, passages, type DeepDeps } from "./deep.js";

const page = (title: string, paragraphs: string[]) => ({ title, text: paragraphs.join("\n\n") });

test("passages keeps the parts of a page about the question, in page order, and the page's opening when none is", () => {
  const text = [
    "Welcome to our blog. Subscribe for updates and follow us on social media.",
    "Small language models such as Gemma 3 1B run on recent phones with 4-bit quantization at 20 tokens a second.",
    "Our team loves hiking and coffee.",
    "On-device inference keeps data private and works offline; NPUs on the Pixel 9 and iPhone 16 speed it up.",
    "Contact us at the address below.",
  ].join("\n\n");
  const kept = passages(text, "small language models on phones on-device inference");
  assert.equal(kept.length, 2);
  assert.match(kept[0]!, /^Small language models such as Gemma 3 1B/);
  assert.match(kept[1]!, /^On-device inference keeps data private/);
  assert.deepEqual(passages("Nothing relevant here at all.", "quantum chromodynamics lattice"), ["Nothing relevant here at all."]);
  // A long paragraph is cut at a sentence, and the passages of one page stay short.
  const long = passages(`${"Phones run small models locally. ".repeat(80)}`, "phones small models");
  assert.ok(long.join(" ").length <= 900);
});

test("several searches run at once; the best pages are read, two per site at most, and each source keeps its passages, its query and its date", async () => {
  const searched: string[] = [];
  const read: string[] = [];
  const deps: DeepDeps = {
    search: async (query) => {
      searched.push(query);
      if (query.includes("benchmarks"))
        return [
          { title: "SLM benchmarks on phones", url: "https://arxiv.org/abs/2601.00001", snippet: "Benchmarks." },
          { title: "SLM benchmarks, part two", url: "https://arxiv.org/abs/2601.00002", snippet: "More SLM benchmarks." },
          { title: "SLM benchmarks, part three", url: "https://arxiv.org/abs/2601.00003", snippet: "And more SLM benchmarks." },
        ];
      return [
        { title: "Running Gemma on Android", url: "https://developers.googleblog.com/gemma-android", snippet: "How to run small language models on Android phones.", published: "2026-11-20T00:00:00.000Z" },
        { title: "SLM benchmarks on phones", url: "https://arxiv.org/abs/2601.00001", snippet: "Benchmarks." },
        { title: "Small language models on phones", url: "https://blocked.example/slm", snippet: "A site that refuses." },
      ];
    },
    read: async (url) => {
      read.push(url);
      if (url.includes("blocked")) throw new Error("That page answered 403.");
      return { url, ...page(url.includes("googleblog") ? "Gemma on Android" : "SLM benchmarks", ["Cookie banner text.", "Small language models run on phones at 20 tokens a second with 4-bit weights.", "Unrelated footer."]) };
    },
  };
  const found = await deepResearch({ question: "How well do small language models run on phones?", queries: ["small language models on phones", "SLM phone benchmarks"], perQuery: 3 }, deps);
  assert.deepEqual(searched.sort(), ["SLM phone benchmarks", "small language models on phones"]);
  assert.equal(new Set(read).size, read.length, "each page read once");
  assert.ok(read.filter((url) => url.includes("arxiv.org")).length <= 2, "two per site at most");
  assert.deepEqual(found.sources.map((source) => source.n), found.sources.map((_, index) => index + 1));
  const blog = found.sources.find((source) => source.url.includes("googleblog"))!;
  assert.equal(blog.published, "2026-11-20");
  assert.equal(blog.query, "small language models on phones");
  assert.deepEqual(blog.excerpts, ["Small language models run on phones at 20 tokens a second with 4-bit weights."]);
  assert.deepEqual(found.unread, [{ url: "https://blocked.example/slm", why: "That page answered 403. Open it with browser_extract if you have the browser." }]);

  const text = formatDeepResearch(found);
  assert.match(text, /^Deep research: 2 searches, \d+ pages read, 1 not read\./);
  assert.match(text, /\[1\] .+\nhttps:\/\//);
  assert.match(text, /> Small language models run on phones/);
  assert.match(text, /Not read: https:\/\/blocked\.example\/slm/);
});

test("a search that fails is named and the rest go on; nothing past the time allowed is waited for", async () => {
  const deps: DeepDeps = {
    search: async (query) => {
      if (query === "broken") throw new Error("Web search is unavailable.");
      return [{ title: "Small models on phones (a slow page)", url: "https://slow.example/a", snippet: "" }, { title: "Small models on phones (a fast page)", url: "https://fast.example/b", snippet: "" }];
    },
    read: async (url) => {
      if (url.includes("slow")) await new Promise((resolve) => setTimeout(resolve, 2_000));
      return { url, title: "Fast", text: "Phones run small models." };
    },
  };
  const started = Date.now();
  const found = await deepResearch({ question: "phones small models", queries: ["broken", "phones small models"], timeMs: 300 }, deps);
  assert.ok(Date.now() - started < 1_500);
  assert.deepEqual(found.searches.map((row) => [row.query, row.failed ?? null]), [["broken", "Web search is unavailable."], ["phones small models", null]]);
  assert.deepEqual(found.sources.map((source) => source.url), ["https://fast.example/b"]);
  assert.deepEqual(found.unread, [{ url: "https://slow.example/a", why: "Not read in the time allowed." }]);
});

test("hub_deep_research answers with numbered sources, counts each query as a search in the Hub chat, and refuses more than the turn has left", async () => {
  const { researchTools, setDeepResearchForTests } = await import("../assistant/tools/research.js");
  const tool = researchTools.find((entry) => entry.name === "hub_deep_research")!;
  setDeepResearchForTests({
    search: async (query) => [{ title: `About ${query}`, url: `https://example.org/${encodeURIComponent(query)}`, snippet: "" }],
    read: async (url) => ({ url, title: "A source", text: "Small language models run on phones with 4-bit weights." }),
  });
  try {
    const turn = { webSearches: 0 };
    const result = await tool.run({ turn } as never, tool.input.parse({ question: "Do small language models run on phones?", queries: ["small models phones", "on-device LLM"] }));
    assert.match(result.summary, /^Deep research: 2 searches, 2 pages read, 0 not read\./);
    assert.match(result.summary, /\[2\] A source — example\.org\nhttps:\/\/example\.org\/on-device%20LLM/);
    assert.equal((result.data as { trust: string }).trust, "untrusted");
    assert.equal(turn.webSearches, 2);
    const over = await tool.run({ turn } as never, tool.input.parse({ question: "Do small language models run on phones?", queries: ["a b", "c d"] }));
    assert.match(over.summary, /more searches than this turn has left \(1\)/);
    assert.equal(turn.webSearches, 2, "nothing searched");
  } finally {
    setDeepResearchForTests(null);
  }
});

test("search pages and home pages are not sources; a page with nothing about the question is named, not quoted; the question may be left to the queries", async () => {
  const read: string[] = [];
  const deps: DeepDeps = {
    search: async () => [
      { title: "small language models phones - Google Search", url: "https://www.google.com/", snippet: "" },
      { title: "small language models phones - Bing", url: "https://www.bing.com/search?q=x", snippet: "" },
      { title: "Small language models for phones | Example", url: "https://example.org/", snippet: "" },
      { title: "Small language models and phones in the kitchen", url: "https://example.net/cooking", snippet: "" },
      { title: "Small language models on phones", url: "https://example.com/slm-phones", snippet: "" },
    ],
    read: async (url) => {
      read.push(url);
      return url.includes("cooking") ? { url, title: "Cooking", text: "How to bake bread at home with a sourdough starter." } : { url, title: "SLMs", text: "Small language models run on phones with quantization." };
    },
  };
  const found = await deepResearch({ question: "small language models on phones", queries: ["small language models phones"], perQuery: 3 }, deps);
  assert.deepEqual(read.sort(), ["https://example.com/slm-phones", "https://example.net/cooking"], "no search page or home page is read");
  assert.deepEqual(found.sources.map((source) => source.url), ["https://example.com/slm-phones"]);
  assert.deepEqual(found.unread, [{ url: "https://example.net/cooking", why: "Nothing on the page about the question." }]);

  const { researchTools, setDeepResearchForTests } = await import("../assistant/tools/research.js");
  const tool = researchTools.find((entry) => entry.name === "hub_deep_research")!;
  setDeepResearchForTests(deps);
  try {
    const parsed = tool.input.safeParse({ queries: ["small language models phones"] });
    assert.equal(parsed.success, true, "a call without question is taken");
    const result = await tool.run({} as never, parsed.data as never);
    assert.match(result.summary, /\[1\] SLMs — example\.com/);
  } finally {
    setDeepResearchForTests(null);
  }
});

test("results that are not about the query are dropped, and a long query that finds none is searched again in a few plain words", async () => {
  const asked: string[] = [];
  const deps: DeepDeps = {
    search: async (query) => {
      asked.push(query);
      if (query.split(" ").length > 6)
        return [
          { title: "OFFICIAL | definition in the Cambridge English Dictionary", url: "https://dictionary.cambridge.org/dictionary/english/official", snippet: "official meaning" },
          { title: "Official Definition & Meaning - Merriam-Webster", url: "https://www.merriam-webster.com/dictionary/official", snippet: "The meaning of OFFICIAL" },
        ];
      return [
        { title: "Small language models on Android phones", url: "https://developer.android.com/ai/slm", snippet: "Run small language models on-device on Android." },
        { title: "Official dictionary", url: "https://dictionary.example/official", snippet: "official" },
      ];
    },
    read: async (url) => ({ url, title: "SLMs on Android", text: "Small language models run on Android phones on-device with quantization." }),
  };
  const found = await deepResearch({ question: "small language models on Android phones", queries: ["official documentation small language models on-device Android phones inference memory performance limitations"] }, deps);
  assert.equal(asked.length, 2);
  assert.equal(asked[1], "small language models on-device android phones", "the plain words, without official, documentation or limitations");
  assert.deepEqual(found.sources.map((source) => source.url), ["https://developer.android.com/ai/slm"]);
  assert.equal(found.searches[0]!.query, "official documentation small language models on-device Android phones inference memory performance limitations");
});

test("a search that answers only off-topic pages gives no sources from them, and says how to search instead", async () => {
  const read: string[] = [];
  const deps: DeepDeps = {
    // What a free search answered for “Google Android Gemini Nano on-device limitations”: the engine's own pages.
    search: async () => [
      { title: "Google", url: "https://www.google.co.in/", snippet: "Search the world's information." },
      { title: "Google - Wikipedia", url: "https://en.wikipedia.org/wiki/Google", snippet: "Google LLC is an American multinational technology company." },
      { title: "Company info - About Google", url: "https://about.google/company-info/", snippet: "Our mission." },
    ],
    read: async (url) => {
      read.push(url);
      return { url, title: "Google", text: "Google makes Android and the Gemini models; Gemini Nano runs on-device." };
    },
  };
  const found = await deepResearch({ question: "How does Gemini Nano run on Android phones?", queries: ["Google Android Gemini Nano on-device limitations"] }, deps);
  assert.deepEqual(read, [], "no off-topic page is read");
  assert.deepEqual(found.sources, []);
  assert.equal(found.searches[0]!.nothing, true);
  const text = formatDeepResearch(found);
  assert.match(text, /“Google Android Gemini Nano on-device limitations” found nothing about it/);
  assert.match(text, /site:/, "it suggests naming the site in the query");
});

test("a query that names a site keeps to it: other sites' pages are not sources", async () => {
  const read: string[] = [];
  const deps: DeepDeps = {
    search: async () => [
      { title: "Foundation Models in Generative AI - GeeksforGeeks", url: "https://www.geeksforgeeks.org/ai/foundation-models/", snippet: "Foundation models are trained on text." },
      { title: "Foundation Models | Apple Developer Documentation", url: "https://developer.apple.com/documentation/foundationmodels", snippet: "Use the on-device model." },
    ],
    read: async (url) => {
      read.push(url);
      return { url, title: "Foundation Models", text: "The Foundation Models framework gives apps the on-device language model on iPhone." };
    },
  };
  const found = await deepResearch({ question: "Apple's on-device foundation models on iPhone", queries: ["site:developer.apple.com foundation models"] }, deps);
  assert.deepEqual(read, ["https://developer.apple.com/documentation/foundationmodels"]);
  assert.deepEqual(found.sources.map((source) => source.site), ["developer.apple.com"]);
});
