/**
 * Research tools for the Hub assistant and Ensemble Node: papers (arXiv and Semantic Scholar), a paper's official
 * code and its licence, related papers, public GitHub repositories, and stock quotes. Each only reads public
 * services on Ensemble's server (research/*.ts), nothing is written; deep research's web searches and page reads run
 * on the person's own computer first (computer-web.ts). A node's
 * turn shows them when its words are about this work (the `research` tier, context/config.ts); otherwise
 * hub_use_tool names them.
 */
import { z } from "zod";
import { githubRepo, GitHubLimitError, parseRepo } from "../../research/github.js";
import { ResearchError } from "../../research/http.js";
import { trustForIngested } from "../../bridge/text.js";
import { paperCode, relatedPapers, searchPapers, type CodeRepo, type Paper } from "../../research/papers.js";
import { stockQuotes } from "../../research/quotes.js";
import { deepNote, deepResearch, deepSummary, type DeepDeps } from "../../research/deep.js";
import { newsSearch, searchMarket, webSearchFrom } from "../../workspace/research.js";
import { readWebPage } from "./web-page.js";
import { askComputerWeb, computerReadFailure, computerSearchResults, webLocalOnly } from "./computer-web.js";
import { WEB_SEARCHES_PER_TURN } from "./graph.js";
import { defineTool, toolOk, ToolBlockedError, type AnyHubTool, type ToolContext } from "../types.js";

/** A service's refusal as the model reads it: what failed, and what to do instead. */
async function guarded<T>(work: () => Promise<T>, remedy: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ResearchError) throw new ToolBlockedError(error.message, remedy);
    throw error;
  }
}

/** "a, b and c". */
const listed = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? "nothing"));

/** A paper as the model reads it: no empty fields. */
const shown = (paper: Paper) =>
  Object.fromEntries(Object.entries(paper).filter(([key, value]) => key === "arxivId" || key === "absUrl" || (value !== null && value !== "" && !(Array.isArray(value) && !value.length))));

const repoLine = (repo: CodeRepo) => `${repo.fullName} (${repo.confidence}${repo.license ? `, ${repo.license}` : ""}${repo.stars !== undefined ? `, ${repo.stars} stars` : ""})`;

/** Titles, abstracts, descriptions and READMEs come from the web: marked as the bridge marks outside text. */
const WEB = trustForIngested("web");

const PaperRef = z.string().min(3).max(400).describe("The paper: its arXiv id (2407.08608), an arxiv.org link, a DOI, or its title.");

/** Tests stand in for the searches and the page reads of hub_deep_research. */
let deepDeps: ((input: { market: string | null; news: boolean; freshness?: "day" | "week" | "month" }) => DeepDeps) | null = null;
export function setDeepResearchForTests(deps: DeepDeps | null): void {
  deepDeps = deps ? () => deps : null;
}

/** Deep research calls one turn may make: each is up to 12 searches and 8 page reads. */
export const DEEP_CALLS_PER_TURN = 2;

/** The sites the owner never wants captured, on their own computer (remote.json); none on a server without them. */
async function neverCaptured(): Promise<(url: string) => string | null> {
  try {
    const [{ loadSettings }, { siteRule }] = await Promise.all([import("../../remote/store.js"), import("../../browser/privacy.js")]);
    const never = loadSettings().captureSites.never;
    if (!never.length) return () => null;
    return (url) => (siteRule(url, { neverCapture: never }) === "never" ? "A site your owner never wants captured: not read." : null);
  } catch {
    return () => null;
  }
}

/**
 * hub_deep_research with its count of calls: a turn's own (a node's turn builds its tools afresh, node/tools.ts),
 * else the Hub chat turn's (`ctx.turn`). Without either, no count (a test, a catalog listing).
 */
function deepResearchTool(own: { deepResearchCalls?: number } | null) {
  return defineTool({
    name: "hub_deep_research",
    area: "context",
    description:
      "Research across several sources in one call: give the question and 2 to 6 short search queries that cover it (3 to 8 words each, as a person types: different angles, the official source's name, the year when it matters). " +
      `It runs the searches at once, reads the best pages (two per query by default, at most two per site, eight in all, within 45 seconds) and returns, numbered, each page's title, link, date and its passages about the question. Two calls a turn at most. ` +
      "Answer from them, citing each source by its link; call again with new queries for what is still open. Use it for a brief, a comparison or several sources; one fact needs only hub_web_search.",
    input: z.object({
      question: z.string().min(3).max(500).optional().describe("What the research must answer, in a sentence or two (default: the queries)."),
      queries: z.array(z.string().min(2).max(200)).min(1).max(6).describe("2 to 6 short search queries (3 to 8 words, as a person types), each a different angle on the question; one may name a site (site:developer.apple.com foundation models)."),
      perQuery: z.number().int().min(1).max(3).optional().describe("Pages read per query (default 2)."),
      news: z.boolean().optional().describe("true to search the news (dated stories) instead of the web."),
      freshness: z.enum(["day", "week", "month"]).optional().describe("Only results from the past day, week or month."),
      market: z.string().max(10).optional().describe("A market such as en-US or en-IN when results depend on the country."),
    }),
    isWrite: false,
    risk: "low",
    // Searches and reads public pages, and changes nothing.
    readOnly: true,
    async run(ctx: ToolContext, input) {
      const counted = own ?? ctx?.turn ?? null;
      if (counted && (counted.deepResearchCalls ?? 0) >= DEEP_CALLS_PER_TURN) {
        return toolOk(`That is two deep research calls this turn already: answer from what they found, or read a page you know with hub_read_web_page.`, { sources: [] });
      }
      // In the Hub chat every engine search counts against the turn's searches, a retry too.
      let maxSearches: number | undefined;
      if (ctx?.turn) {
        const limit = ctx.turn.webSearchLimit ?? WEB_SEARCHES_PER_TURN;
        maxSearches = Math.max(0, limit - ctx.turn.webSearches);
        if (input.queries.length > maxSearches) {
          return toolOk(`That is more searches than this turn has left (${maxSearches}). Use fewer queries, or answer with what you found.`, { sources: [] });
        }
      }
      if (counted) counted.deepResearchCalls = (counted.deepResearchCalls ?? 0) + 1;
      const market = searchMarket(input.market);
      // The person's own computer first for web searches and page reads, as hub_web_search and hub_read_web_page do
      // (computer-web.ts); the Hub's own only when no computer answers, never in a run that keeps the web to the computer.
      // News stays on the Hub's keyless feeds, which no engine gives.
      const deps: DeepDeps = deepDeps?.({ market, news: input.news === true, freshness: input.freshness }) ?? {
        search: async (query, signal) => {
          if (input.news) return (await newsSearch(query, { market, freshness: input.freshness ?? "week", signal })).hits;
          const answer = await askComputerWeb(ctx, "web_search", { query, ...(input.freshness ? { freshness: input.freshness } : {}), ...(input.market ? { market: input.market } : {}) });
          const hits = answer ? computerSearchResults(answer.result) : [];
          if (hits.length || webLocalOnly()) return hits.map((hit) => ({ title: String(hit.title ?? ""), url: String(hit.url ?? ""), snippet: String(hit.snippet ?? ""), ...(typeof hit.published === "string" ? { published: hit.published } : {}) }));
          return (await webSearchFrom(query, { market, signal, ...(input.freshness ? { freshness: input.freshness } : {}) })).hits;
        },
        read: async (url, focus, signal) => {
          const answer = await askComputerWeb(ctx, "web_read", { url, focus });
          const page = ((answer?.result.pages as Array<Record<string, unknown>> | undefined) ?? [])[0];
          if (page) return { url: String(page.landed ?? url), title: String(page.title ?? ""), text: String(page.markdown ?? "") };
          // The computer's reason is final (an owner's refusal above all): no read on the Hub instead.
          if (answer) throw new Error(computerReadFailure(answer.result).why);
          if (webLocalOnly()) throw new Error("No computer of yours answered, and this run keeps page reads to the computer.");
          return readWebPage(url, focus, { signal });
        },
        refuse: await neverCaptured(),
      };
      const question = input.question ?? input.queries.join("; ");
      const found = await deepResearch({ question, queries: input.queries, perQuery: input.perQuery, ...(maxSearches !== undefined ? { maxSearches } : {}) }, deps);
      if (ctx?.turn) ctx.turn.webSearches += found.searched;
      // The passages only in the data, marked untrusted; the summary is Ensemble's own line.
      return toolOk(deepSummary(found, question), { ...found, note: deepNote(found), ...WEB });
    },
  });
}

/** Ensemble's research tools for one node turn: its own count of deep research calls. */
export function nodeResearchTools(): AnyHubTool[] {
  const own = { deepResearchCalls: 0 };
  return researchTools.map((tool) => (tool.name === "hub_deep_research" ? deepResearchTool(own) : tool));
}

export const researchTools: AnyHubTool[] = [
  defineTool({
    name: "hub_search_papers",
    area: "context",
    description:
      "Search research papers on arXiv and Semantic Scholar. Each paper: title, authors, date first posted, arXiv id and abs link, Semantic Scholar id, venue, citations, the start of its abstract, codeLinks (GitHub links the paper gives as its code) and otherLinks (other GitHub links it gives, such as a benchmark). " +
      "sort: newest for recent work (arXiv's newest submissions first), else relevance. fromYear/toYear limit the years (2025 to 2026 for \"2025-2026\"). " +
      "Cite only the links returned; never invent an arXiv id or link. For a paper's official code use hub_paper_code.",
    input: z.object({
      query: z.string().min(2).max(300).describe("Topic words, for example speculative decoding LLM."),
      fromYear: z.number().int().min(1990).max(2100).optional(),
      toYear: z.number().int().min(1990).max(2100).optional(),
      sort: z.enum(["relevance", "newest"]).optional().describe("newest: the most recently posted first."),
      limit: z.number().int().min(1).max(10).optional().describe("Papers to return, 6 by default."),
    }),
    isWrite: false,
    risk: "low",
    // arXiv takes one request every 3 seconds from this server (research/http.ts): calls run one at a time, and only look.
    parallelSafe: false,
    readOnly: true,
    async run(_ctx, input) {
      const found = await guarded(
        () => searchPapers(input.query, { limit: input.limit ?? 6, fromYear: input.fromYear, toYear: input.toYear, sort: input.sort ?? "relevance", abstractChars: 320 }),
        "Try again in a minute, or search the web (hub_web_search with the topic and arxiv) and read the arXiv pages it finds.",
      );
      const sort = input.sort === "newest" ? "newest first" : "by relevance";
      const years = input.fromYear || input.toYear ? `, ${input.fromYear ?? "any year"} to ${input.toYear ?? "now"}` : "";
      return toolOk(
        found.papers.length ? `${found.papers.length} paper${found.papers.length === 1 ? "" : "s"}, ${sort}${years}.` : `No papers found${years}. Try other words, or fewer.`,
        { papers: found.papers.map(shown), sort: input.sort ?? "relevance", ...(found.notes.length ? { notes: found.notes } : {}), ...WEB },
      );
    },
  }),
  defineTool({
    name: "hub_paper_code",
    area: "context",
    description:
      "Find a paper's official code repository and its licence. paper: an arXiv id or link, a DOI, or the title. " +
      "It looks in order: the paper's own abstract and arXiv comment, its arXiv page, Hugging Face's page for the paper, then a GitHub search on its name, and says how it found the repository and how sure that is (confidence high, medium or low). " +
      "Only high (official: true) is the paper's official code. A medium repo is a likely candidate: say so, never \"the official code\". repo is null when nothing reaches medium: say no official code could be found, and name a low candidate only as such. Never invent a repository.",
    input: z.object({ paper: PaperRef }),
    isWrite: false,
    risk: "low",
    parallelSafe: false,
    readOnly: true,
    async run(_ctx, input) {
      const found = await guarded(() => paperCode(input.paper), "Pass the paper's arXiv id or link (find it with hub_search_papers), or try again in a minute.");
      const title = `“${found.paper.title}”`;
      return toolOk(
        found.repo
          ? found.repo.official
            ? `${title}: official code ${repoLine(found.repo)}.`
            : `${title}: candidate code ${repoLine(found.repo)}, not confirmed as the paper's own: say it is likely, not official.`
          : `No official code found for ${title}${found.candidates.length ? `; ${found.candidates.length} low-confidence candidate(s)` : ""}. Checked ${listed(found.checked)}.${found.notes.length ? ` ${found.notes.join(" ")}` : ""}`,
        { paper: shown(found.paper), repo: found.repo, candidates: found.candidates, checked: found.checked, ...(found.notes.length ? { notes: found.notes } : {}), ...WEB },
        found.repo ? { href: found.repo.url } : {},
      );
    },
  }),
  defineTool({
    name: "hub_related_papers",
    area: "context",
    description:
      "Papers related to one paper, with their links. kind: similar (Semantic Scholar's recommendations, the default), cites (the papers it cites), cited_by (papers that cite it). " +
      "When Semantic Scholar does not answer, the result comes from an arXiv search on the title's words and says so. Cite only the links returned; never invent one.",
    input: z.object({
      paper: PaperRef,
      kind: z.enum(["similar", "cites", "cited_by"]).optional(),
      limit: z.number().int().min(1).max(10).optional().describe("Papers to return, 5 by default."),
    }),
    isWrite: false,
    risk: "low",
    parallelSafe: false,
    readOnly: true,
    async run(_ctx, input) {
      const found = await guarded(() => relatedPapers(input.paper, { kind: input.kind ?? "similar", limit: input.limit ?? 5 }), "Pass the paper's arXiv id or link (find it with hub_search_papers), or try again in a minute.");
      return toolOk(
        `${found.papers.length} paper(s) related to “${found.paper.title}” (${found.source.replace(/_/g, " ")}).`,
        { paper: shown(found.paper), kind: input.kind ?? "similar", source: found.source, papers: found.papers.map(shown), ...(found.notes.length ? { notes: found.notes } : {}), ...WEB },
      );
    },
  }),
  defineTool({
    name: "hub_github_repo",
    area: "context",
    description:
      "A public GitHub repository's facts: stars, description, default branch, last push, language, archived, and its licence (the SPDX id GitHub detects, such as MIT or BSD-3-Clause). repo: owner/name or its github.com link. " +
      "Without a server token GitHub allows 60 requests an hour from Ensemble's server; it says when that is used up.",
    input: z.object({ repo: z.string().min(3).max(300).describe("owner/name, or the repository's github.com link.") }),
    isWrite: false,
    risk: "low",
    parallelSafe: true,
    async run(_ctx, input) {
      const name = parseRepo(input.repo);
      if (!name) throw new ToolBlockedError(`“${input.repo}” names no GitHub repository: pass owner/name or its github.com link.`, "For example Dao-AILab/flash-attention, or https://github.com/Dao-AILab/flash-attention.");
      try {
        const repo = await githubRepo(name);
        return toolOk(`${repo.fullName}: ${repo.stars} stars, licence ${repo.license ?? "not named"}, last push ${repo.pushedAt?.slice(0, 10) ?? "unknown"}.`, { repo, ...WEB }, { href: repo.url });
      } catch (error) {
        if (error instanceof GitHubLimitError) throw new ToolBlockedError(error.message, `Read the repository's page instead (hub_read_web_page on https://github.com/${name}), or try after that time.`);
        if (error instanceof ResearchError) throw new ToolBlockedError(error.message, "Check the owner and name (hub_paper_code or a web search finds a paper's repository), or try again in a minute.");
        throw error;
      }
    },
  }),
  defineTool({
    name: "hub_stock_quote",
    area: "context",
    description:
      "Current stock quotes from Yahoo Finance: price, change and % change against the previous close, currency, exchange, and the time of the quote (ISO, in the exchange's zone) with whether the market is open. " +
      "symbols: Yahoo's symbols (NVDA, RELIANCE.NS, ^NSEI, BTC-USD) or EXCHANGE:TICKER (NSE:RELIANCE, NASDAQ:NVDA). Give the source and the time with each quote. " +
      "Quotes only: it never trades, and you give no investment advice.",
    input: z.object({ symbols: z.array(z.string().min(1).max(30)).min(1).max(10).describe("Up to 10 symbols.") }),
    isWrite: false,
    risk: "low",
    parallelSafe: true,
    async run(_ctx, input) {
      const { quotes, errors } = await guarded(() => stockQuotes(input.symbols), "Try again in a minute.");
      if (!quotes.length) throw new ToolBlockedError(errors.map((row) => row.error).filter((line, index, all) => all.indexOf(line) === index).join(" "), "Check the symbols (an Indian listing ends .NS or .BO), or try again in a minute.");
      const line = (quote: (typeof quotes)[number]) =>
        `${quote.symbol} ${quote.price} ${quote.currency ?? ""}${quote.changePercent !== null ? ` (${quote.changePercent >= 0 ? "+" : ""}${quote.changePercent}%)` : ""}`.replace(/\s+\(/, " (");
      return toolOk(`${quotes.map(line).join("; ")}.${errors.length ? ` Not quoted: ${errors.map((row) => row.symbol).join(", ")}.` : ""}`, {
        quotes,
        errors,
        note: "Quotes only, from Yahoo Finance: cite it and each quote's time. A closed market's price is its last close. No investment advice.",
      });
    },
  }),
  deepResearchTool(null),
];

export const RESEARCH_TOOL_NAMES: readonly string[] = researchTools.map((tool) => tool.name);
