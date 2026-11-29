/**
 * The paper tools a node and the Hub assistant get (assistant/tools/research.ts, research/papers.ts): searching
 * arXiv and Semantic Scholar newest first or by relevance, finding a paper's official code and its licence, and
 * related papers. Every link comes from what a service returned. The services are faked; no network, no database.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../runtime/test-env.js";
import { atomFeed, fakeNetwork, json, text, type FakeNetwork } from "./testing.js";

const { researchTools } = await import("../assistant/tools/research.js");
const { ToolBlockedError } = await import("../assistant/types.js");

const tool = (name: string) => researchTools.find((entry) => entry.name === name)!;
const call = async (name: string, input: Record<string, unknown>) => tool(name).run({} as never, tool(name).input.parse(input));

let network: FakeNetwork | null = null;
afterEach(() => network?.restore());

const SPEC_2026 = { id: "2611.34776v1", title: "DFly2: Long-Context Speculative Decoding", published: "2026-11-25T17:37:49Z", authors: ["Hong Liu", "Rui Cen"], comment: "20 pages. Code: https://github.com/dfly-org/DFly2." };
const SPEC_2025 = { id: "2503.01234v2", title: "EAGLE-4: Faster Speculative Decoding", published: "2025-03-02T10:00:00Z", summary: "We release code at github.com/SafeAILab/EAGLE." };

test("newest first asks arXiv for the newest submissions within the years, merges Semantic Scholar's fields by arXiv id, and gives each paper its links", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([SPEC_2026, SPEC_2025])] },
    {
      at: "api.semanticscholar.org/graph/v1/paper/search",
      replies: [
        json({
          data: [
            { paperId: "s2-eagle", title: "EAGLE-4: Faster Speculative Decoding", year: 2025, publicationDate: "2025-03-02", authors: [{ name: "Yuhui Li" }], venue: "ICML", citationCount: 41, url: "https://www.semanticscholar.org/paper/s2-eagle", externalIds: { ArXiv: "2503.01234" } },
            { paperId: "s2-journal", title: "Speculative Decoding in Hardware", year: 2025, publicationDate: "2025-06-01", authors: [{ name: "Ana Ruiz" }], venue: "IEEE Micro", citationCount: 3, url: "https://www.semanticscholar.org/paper/s2-journal", externalIds: { DOI: "10.1109/mm.2025.1" } },
          ],
        }),
      ],
    },
  ]);
  const result = await call("hub_search_papers", { query: "speculative decoding", fromYear: 2025, toYear: 2026, sort: "newest" });
  const arxiv = network.hits("export.arxiv.org/api/query")[0]!;
  assert.equal(arxiv.searchParams.get("sortBy"), "submittedDate");
  assert.equal(arxiv.searchParams.get("sortOrder"), "descending");
  assert.match(arxiv.searchParams.get("search_query")!, /all:speculative AND all:decoding AND submittedDate:\[202501010000 TO 202612312359\]/);
  assert.equal(network.hits("api.semanticscholar.org")[0]!.searchParams.get("year"), "2025-2026");

  const papers = (result.data as { papers: Array<Record<string, unknown>> }).papers;
  assert.deepEqual(
    papers.map((paper) => [paper.title, paper.date, paper.arxivId, paper.absUrl, paper.semanticScholarId ?? null]),
    [
      ["DFly2: Long-Context Speculative Decoding", "2026-11-25", "2611.34776", "https://arxiv.org/abs/2611.34776", null],
      ["Speculative Decoding in Hardware", "2025-06-01", null, null, "s2-journal"],
      ["EAGLE-4: Faster Speculative Decoding", "2025-03-02", "2503.01234", "https://arxiv.org/abs/2503.01234", "s2-eagle"],
    ],
    "newest first, one row per paper",
  );
  assert.deepEqual(papers[0]!.codeLinks, ["https://github.com/dfly-org/DFly2"], "the arXiv comment's code link");
  assert.deepEqual(papers[2]!.codeLinks, ["https://github.com/SafeAILab/EAGLE"], "a link in the abstract without its scheme");
  assert.equal(papers[2]!.citations, 41);
  assert.equal(papers[1]!.url, "https://doi.org/10.1109/mm.2025.1", "a paper not on arXiv links its DOI, never a made-up arXiv link");
  assert.equal(papers[0]!.authors, "Hong Liu, Rui Cen");
  assert.match(result.summary, /^3 papers, newest first/);
});

test("relevance is the default, and a busy Semantic Scholar is tried once more, then left out with a note while arXiv answers", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([SPEC_2025])] },
    { at: "api.semanticscholar.org", replies: [json({ message: "Too Many Requests" }, 429)] },
  ]);
  const result = await call("hub_search_papers", { query: "speculative decoding" });
  assert.equal(network.hits("export.arxiv.org")[0]!.searchParams.get("sortBy"), "relevance");
  assert.equal(network.hits("api.semanticscholar.org").length, 2, "one more try");
  const data = result.data as { papers: Array<{ title: string }>; notes: string[] };
  assert.deepEqual(data.papers.map((paper) => paper.title), ["EAGLE-4: Faster Speculative Decoding"]);
  assert.match(data.notes.join(" "), /Semantic Scholar is limiting requests/);
});

test("arXiv down and Semantic Scholar refusing: the search says so instead of an empty list", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org", replies: ["timeout"] },
    { at: "api.semanticscholar.org", replies: [json({}, 503)] },
  ]);
  await assert.rejects(call("hub_search_papers", { query: "speculative decoding" }), (error: unknown) => {
    assert.ok(error instanceof ToolBlockedError);
    assert.match(error.message, /arXiv did not answer within 15 seconds, twice/);
    assert.match(error.message, /Semantic Scholar is unavailable/);
    assert.match(String(error.remedy), /hub_web_search/);
    return true;
  });
  assert.equal(network.hits("export.arxiv.org").length, 2, "a time-out is tried once more");
});

const FA3 = { id: "2407.08608v2", title: "FlashAttention-3: Fast and Accurate Attention with Asynchrony and Low-precision", published: "2024-07-11T15:44:48Z", authors: ["Jay Shah", "Ganesh Bikshandi", "Tri Dao"] };

test("a paper's own code link is its official repository; the result carries the repository's licence and stars", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([SPEC_2026])] },
    { at: "api.github.com/repos/dfly-org/DFly2", replies: [json({ full_name: "dfly-org/DFly2", html_url: "https://github.com/dfly-org/DFly2", stargazers_count: 310, default_branch: "main", pushed_at: "2026-11-27T08:00:00Z", license: { spdx_id: "Apache-2.0", name: "Apache License 2.0" } })] },
  ]);
  const result = await call("hub_paper_code", { paper: "https://arxiv.org/abs/2611.34776v1" });
  assert.equal(network.hits("export.arxiv.org")[0]!.searchParams.get("id_list"), "2611.34776");
  const data = result.data as { paper: { arxivId: string; absUrl: string }; repo: { fullName: string; url: string; confidence: string; how: string; license: string; stars: number } };
  assert.equal(data.paper.absUrl, "https://arxiv.org/abs/2611.34776");
  assert.deepEqual([data.repo.fullName, data.repo.url, data.repo.confidence, data.repo.license, data.repo.stars], ["dfly-org/DFly2", "https://github.com/dfly-org/DFly2", "high", "Apache-2.0", 310]);
  assert.match(data.repo.how, /arXiv/);
  assert.equal(network.hits("huggingface.co").length + network.hits("api.github.com/search").length, 0, "nothing searched once the paper names its code");
});

test("FlashAttention-3 by name: found on arXiv by title; with no link in the paper or on Hugging Face, a GitHub search whose README names it and whose owner is an author is the repository, said with how sure", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([FA3, { id: "2603.19001v1", title: "Split Heuristics for FlashAttention-3 Decoding", published: "2026-03-19T11:44:20Z" }])] },
    { at: "arxiv.org/abs", replies: [text("<html><body><blockquote class=\"abstract\">Attention ...</blockquote><a href=\"https://github.com/arXiv/arxiv-browse\">source</a></body></html>", 200, "text/html")] },
    { at: "huggingface.co/api/papers", replies: [json({ id: "2407.08608", title: FA3.title })] },
    {
      at: "api.github.com/search/repositories",
      replies: [
        json({
          items: [
            { full_name: "Dao-AILab/flash-attention", html_url: "https://github.com/Dao-AILab/flash-attention", stargazers_count: 25357 },
            { full_name: "someone/flash-attention-minimal", html_url: "https://github.com/someone/flash-attention-minimal", stargazers_count: 1204 },
          ],
        }),
      ],
    },
    { at: "raw.githubusercontent.com/Dao-AILab", replies: [text("# FlashAttention\n## FlashAttention-3 beta release\nFlashAttention-3 is optimized for Hopper GPUs.")] },
    { at: "raw.githubusercontent.com/someone", replies: [text("# A minimal flash attention in 100 lines")] },
    { at: "api.github.com/repos/Dao-AILab/flash-attention", replies: [json({ full_name: "Dao-AILab/flash-attention", html_url: "https://github.com/Dao-AILab/flash-attention", stargazers_count: 25357, default_branch: "main", pushed_at: "2026-11-29T18:17:53Z", license: { spdx_id: "BSD-3-Clause", name: "BSD 3-Clause \"New\" or \"Revised\" License" } })] },
  ]);
  const result = await call("hub_paper_code", { paper: "FlashAttention-3" });
  assert.match(network.hits("export.arxiv.org")[0]!.searchParams.get("search_query")!, /^ti:/);
  assert.match(network.hits("api.github.com/search")[0]!.searchParams.get("q")!, /flash attention/i);
  const data = result.data as { paper: { title: string; arxivId: string }; repo: { fullName: string; confidence: string; how: string; license: string }; candidates: Array<{ fullName: string }> };
  assert.equal(data.paper.arxivId, "2407.08608", "the paper itself, not a later one that names it");
  assert.equal(data.repo.fullName, "Dao-AILab/flash-attention");
  assert.equal(data.repo.confidence, "medium");
  assert.match(data.repo.how, /GitHub search/);
  assert.match(data.repo.how, /README names “FlashAttention-3”/);
  assert.match(data.repo.how, /Dao/);
  assert.equal(data.repo.license, "BSD-3-Clause");
  assert.ok(!data.candidates.some((row) => row.fullName === "arXiv/arxiv-browse"), "arXiv's own site links are not the paper's code");
});

test("Hugging Face's paper page names the repository when the paper does not", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([{ ...SPEC_2025, summary: "No link here." }])] },
    { at: "arxiv.org/abs", replies: [text("<html><body>No code link.</body></html>", 200, "text/html")] },
    { at: "huggingface.co/api/papers/2503.01234", replies: [json({ id: "2503.01234", githubRepo: "https://github.com/SafeAILab/EAGLE" })] },
    { at: "api.github.com/repos/SafeAILab/EAGLE", replies: [json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795977771" })] },
  ]);
  const result = await call("hub_paper_code", { paper: "arXiv:2503.01234" });
  const data = result.data as { repo: { fullName: string; confidence: string; how: string; license?: string }; notes: string[] };
  assert.deepEqual([data.repo.fullName, data.repo.confidence], ["SafeAILab/EAGLE", "medium"]);
  assert.match(data.repo.how, /Hugging Face/);
  assert.equal(data.repo.license, undefined, "no licence invented when GitHub would not say");
  assert.match(data.notes.join(" "), /GitHub's limit of 60 requests an hour without a sign-in is used up/);
});

test("a paper with no code anywhere says so, with the near misses and how sure they are", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([{ ...SPEC_2025, summary: "No link here." }])] },
    { at: "arxiv.org/abs", replies: [text("<html></html>", 200, "text/html")] },
    { at: "huggingface.co", replies: [json({ error: "Not found" }, 404)] },
    { at: "api.github.com/search/repositories", replies: [json({ items: [{ full_name: "fan/eagle-notes", html_url: "https://github.com/fan/eagle-notes", stargazers_count: 4 }] })] },
    { at: "raw.githubusercontent.com", replies: [text("My notes on bird watching.")] },
  ]);
  const result = await call("hub_paper_code", { paper: "2503.01234" });
  const data = result.data as { repo: null; candidates: Array<{ fullName: string; confidence: string }> };
  assert.equal(data.repo, null);
  assert.deepEqual(data.candidates.map((row) => [row.fullName, row.confidence]), [["fan/eagle-notes", "low"]]);
  assert.match(result.summary, /No official code found/);
});

test("a title that matches no paper is refused with what to pass instead", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org", replies: [atomFeed([])] },
    { at: "api.semanticscholar.org", replies: [json({ error: "Title match not found" }, 404)] },
  ]);
  await assert.rejects(call("hub_paper_code", { paper: "A paper nobody wrote about teapots" }), /Could not find that paper on arXiv or Semantic Scholar/);
});

test("related papers come from Semantic Scholar's recommendations, or its references and citations; when it refuses, an arXiv search on the title's words, said so", async () => {
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [atomFeed([FA3])] },
    {
      at: "api.semanticscholar.org/recommendations/v1/papers/forpaper/arXiv:2407.08608",
      replies: [
        json({
          recommendedPapers: [
            { paperId: "r1", title: "FlashMask-3: Mask-Aware Attention", year: 2026, publicationDate: "2026-10-13", url: "https://www.semanticscholar.org/paper/r1", externalIds: { ArXiv: "2610.17901" }, authors: [{ name: "Li Wei" }] },
            { paperId: "r2", title: "A Workshop Paper", year: 2026, url: "https://www.semanticscholar.org/paper/r2", externalIds: {} },
          ],
        }),
      ],
    },
    { at: "api.semanticscholar.org/graph/v1/paper/arXiv:2407.08608/references", replies: [json({ data: [{ citedPaper: { paperId: "c1", title: "FlashAttention-2", year: 2023, externalIds: { ArXiv: "2307.08691" }, url: "https://www.semanticscholar.org/paper/c1" } }] })] },
  ]);
  const similar = await call("hub_related_papers", { paper: "2407.08608" });
  const data = similar.data as { source: string; papers: Array<{ title: string; absUrl: string | null; url: string }> };
  assert.equal(data.source, "semantic_scholar_recommendations");
  assert.deepEqual(data.papers.map((paper) => [paper.title, paper.absUrl, paper.url]), [
    ["FlashMask-3: Mask-Aware Attention", "https://arxiv.org/abs/2610.17901", "https://arxiv.org/abs/2610.17901"],
    ["A Workshop Paper", null, "https://www.semanticscholar.org/paper/r2"],
  ]);
  const cites = await call("hub_related_papers", { paper: "2407.08608", kind: "cites" });
  assert.deepEqual((cites.data as { papers: Array<{ title: string }> }).papers.map((paper) => paper.title), ["FlashAttention-2"]);

  network.restore();
  network = fakeNetwork([
    { at: "export.arxiv.org/api/query", replies: [(url) => (url.searchParams.get("id_list") ? atomFeed([FA3]) : atomFeed([FA3, { id: "2307.08691v1", title: "FlashAttention-2: Faster Attention", published: "2023-07-17T00:00:00Z" }]))] },
    { at: "api.semanticscholar.org", replies: [json({ message: "Too Many Requests" }, 429)] },
  ]);
  const fallback = await call("hub_related_papers", { paper: "2407.08608" });
  const found = fallback.data as { source: string; papers: Array<{ title: string }>; notes: string[] };
  assert.equal(found.source, "arxiv_search");
  assert.deepEqual(found.papers.map((paper) => paper.title), ["FlashAttention-2: Faster Attention"], "never the paper itself");
  assert.match(found.notes.join(" "), /Semantic Scholar is limiting requests/);
});

test("the paper tools only read: none is a write, and each says where its links come from", () => {
  for (const name of ["hub_search_papers", "hub_paper_code", "hub_related_papers"]) {
    assert.equal(tool(name).isWrite, false, name);
    assert.equal(tool(name).parallelSafe, true, `${name} runs beside other reads, also as a node's own tool`);
    assert.match(tool(name).description, /[Nn]ever invent/, name);
  }
});
