/**
 * Deep research in one call (hub_deep_research, docs/11 §Reading the web): the queries the model wrote, searched at
 * once; the best pages of each read (a few, at most two per site, each once); and from each page the passages about
 * the question, so the model answers from sources without a search, a read and another read per turn. No model runs
 * here: the model that called it plans the queries and writes the answer, and calls again with follow-up queries when
 * the passages leave a question open (the breadth-then-depth of dzhng/deep-research, MIT, with the planning and
 * learning left to the caller). Nothing runs on a paired computer, and a turn on the owner's own plan spends nothing.
 */
import type { SearchHit } from "../workspace/research.js";

export type DeepDeps = {
  search: (query: string) => Promise<SearchHit[]>;
  read: (url: string, focus: string) => Promise<{ url: string; title: string; text: string }>;
};

export type DeepSource = { n: number; title: string; url: string; site: string; published?: string; query: string; excerpts: string[] };
export type DeepResult = {
  sources: DeepSource[];
  unread: Array<{ url: string; why: string }>;
  /** nothing: the search answered only pages not about the query (a free engine's own pages, another language): none was read. */
  searches: Array<{ query: string; found: number; failed?: string; retried?: string; nothing?: true }>;
};

/** The whole call, at most: past it, what is not read is named and the rest comes back. */
export const DEEP_TIME_MS = 45_000;
const MAX_PAGES = 8;
const PER_SITE = 2;
const READ_AT_ONCE = 4;
const PASSAGE_CHARS = 400;
const PAGE_EXCERPT_CHARS = 900;

const STOP = new Set(["the", "and", "for", "with", "that", "this", "what", "which", "how", "why", "who", "when", "where", "are", "was", "were", "does", "did", "can", "from", "into", "about", "their", "they", "them", "its", "has", "have", "had", "will", "would", "should", "could", "than", "then", "there", "these", "those", "your", "you", "our", "not", "but", "all", "any", "more", "most", "some", "such", "well", "run", "runs"]);

/** Words a model adds to a query that a free search reads as the subject ("official" brings dictionaries). */
const GENERIC = new Set(["official", "documentation", "docs", "research", "study", "studies", "limitations", "limitation", "performance", "overview", "guide", "guides", "latest", "information", "details", "practical", "primary", "sources", "source", "inference", "memory", "analysis"]);

/** A query in a few plain words: without the generic ones, six at most. */
export function compactQuery(query: string): string {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word && !GENERIC.has(word.replace(/[^\p{L}\p{N}-]/gu, "")))
    .slice(0, 6)
    .join(" ");
}

/** The sites a query names (site:developer.apple.com), and its words without them. */
function siteParts(query: string): { sites: string[]; words: string } {
  const sites = [...query.matchAll(/(?:^|\s)site:(\S+)/gi)].map((match) => match[1]!.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""));
  return { sites, words: query.replace(/(?:^|\s)site:\S+/gi, " ").trim() };
}

/**
 * The results about the query: their title and snippet share two of its words (one for a query of one word). A
 * query that names a site keeps to it (a free engine does not always), and there one shared word is enough.
 */
function aboutQuery(hits: SearchHit[], query: string): SearchHit[] {
  const { sites, words: asked } = siteParts(query);
  const terms = termsOf(asked);
  const need = Math.min(sites.length ? 1 : 2, terms.length);
  return hits.filter((hit) => {
    if (sites.length) {
      const host = siteOf(hit.url);
      if (!sites.some((site) => host === site || host.endsWith(`.${site}`))) return false;
    }
    const words = new Set(termsOf(`${hit.title} ${hit.snippet}`));
    return terms.filter((term) => words.has(term)).length >= need;
  });
}

/** The words that make a passage about the question: its own and the query's, without the common ones. */
function termsOf(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 && !STOP.has(word)))];
}

/** A passage of at most PASSAGE_CHARS, cut at a sentence. */
function cut(text: string): string {
  if (text.length <= PASSAGE_CHARS) return text;
  const head = text.slice(0, PASSAGE_CHARS);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "));
  return end > 120 ? head.slice(0, end + 1) : `${head.replace(/\s+\S*$/, "")}…`;
}

/**
 * The parts of a page about `about` (the question and its query), in page order: its paragraphs scored by how many of
 * the question's words each holds, the best three kept within PAGE_EXCERPT_CHARS. A page with none: its opening.
 */
export function passages(text: string, about: string): string[] {
  return pickPassages(text, about, true);
}

/** The parts of a page about the question, or none: a page with nothing about it is not quoted (hub_deep_research). */
export function relevantPassages(text: string, about: string): string[] {
  return pickPassages(text, about, false);
}

function pickPassages(text: string, about: string, openingWhenNone: boolean): string[] {
  const terms = termsOf(about);
  const chunks = text
    .split(/\n\s*\n|\n(?=#{1,6}\s|[-*•]\s)/)
    .map((chunk) => chunk.replace(/^#{1,6}\s+/, "").replace(/\s+/g, " ").trim())
    .filter((chunk) => chunk.length >= 20);
  const scored = chunks.map((chunk, order) => {
    const words = new Set(termsOf(chunk));
    return { chunk, order, score: terms.filter((term) => words.has(term) || [...words].some((word) => word.startsWith(term) || term.startsWith(word))).length };
  });
  const best = scored
    .filter((row) => row.score >= Math.min(2, terms.length))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 3)
    .sort((a, b) => a.order - b.order);
  if (!best.length && !openingWhenNone) return [];
  const kept: string[] = [];
  let used = 0;
  for (const row of best.length ? best : scored.slice(0, 1)) {
    const passage = cut(row.chunk);
    if (used + passage.length > PAGE_EXCERPT_CHARS && kept.length) break;
    kept.push(passage);
    used += passage.length;
  }
  return kept.length ? kept : openingWhenNone && text.trim() ? [cut(text.trim().replace(/\s+/g, " "))] : [];
}

/** Search engines' pages and a site's home page are not sources: what is read is a page about something. */
const SEARCH_SITES = /(?:^|\.)(?:google|bing|duckduckgo|yahoo|baidu|yandex|ask|ecosia|startpage)\.[a-z.]+$/i;
function sourceLike(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (SEARCH_SITES.test(parsed.hostname)) return false;
    return !((parsed.pathname === "/" || parsed.pathname === "") && !parsed.search);
  } catch {
    return false;
  }
}

const siteOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** The value, or `fallback` once `ms` have passed. */
function by<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, ms));
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export async function deepResearch(input: { question: string; queries: string[]; perQuery?: number; maxPages?: number; timeMs?: number }, deps: DeepDeps): Promise<DeepResult> {
  const deadline = Date.now() + (input.timeMs ?? DEEP_TIME_MS);
  const left = () => deadline - Date.now();
  const perQuery = Math.min(3, Math.max(1, input.perQuery ?? 2));
  const maxPages = Math.min(MAX_PAGES, input.maxPages ?? MAX_PAGES);
  const queries = [...new Set(input.queries.map((query) => query.trim()).filter(Boolean))];

  // Every search at once.
  const found = await Promise.all(
    queries.map(async (query) => {
      type Searched = { hits: SearchHit[] } | { error: string } | null;
      const answer: Searched = await by<Searched>(
        deps.search(query).then(
          (hits) => ({ hits }),
          (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
        ),
        left(),
        null,
      );
      if (!answer) return { query, hits: [] as SearchHit[], failed: "Not answered in the time allowed." };
      if ("error" in answer) return { query, hits: [] as SearchHit[], failed: answer.error };
      const about = aboutQuery(answer.hits, query);
      if (about.length >= 2) return { query, hits: about };
      // A long query the free search misread (dictionary pages for "official ..."): once more in a few plain words.
      const compact = compactQuery(query);
      if (compact && compact !== query.toLowerCase() && left() > 0) {
        const again = await by(deps.search(compact).catch(() => [] as SearchHit[]), left(), [] as SearchHit[]);
        const seenUrls = new Set(about.map((hit) => hit.url));
        const better = [...about, ...aboutQuery(again, compact).filter((hit) => !seenUrls.has(hit.url))];
        return { query, hits: better, retried: compact, ...(better.length ? {} : { nothing: true as const }) };
      }
      // Pages not about the query are never sources: a free engine misreading it answers its own pages.
      return { query, hits: about, ...(about.length ? {} : { nothing: true as const }) };
    }),
  );

  // The pages to read: each query's best in turn, each page once, at most two from one site.
  const picked: Array<{ hit: SearchHit; query: string }> = [];
  const perSite = new Map<string, number>();
  const seen = new Set<string>();
  for (let rank = 0; rank < 10 && picked.length < maxPages; rank += 1) {
    for (const { query, hits } of found) {
      const taken = picked.filter((row) => row.query === query).length;
      if (taken >= perQuery || picked.length >= maxPages) continue;
      // Each query's next page that is a source (not a search page or a home page), not taken yet.
      const hit = hits.filter((row) => sourceLike(row.url))[rank];
      if (!hit || seen.has(hit.url)) continue;
      const site = siteOf(hit.url);
      if ((perSite.get(site) ?? 0) >= PER_SITE) continue;
      seen.add(hit.url);
      perSite.set(site, (perSite.get(site) ?? 0) + 1);
      picked.push({ hit, query });
    }
  }

  // Read them, a few at a time, within the time left.
  const sources: Array<Omit<DeepSource, "n"> & { order: number }> = [];
  const unread: DeepResult["unread"] = [];
  for (let start = 0; start < picked.length; start += READ_AT_ONCE) {
    const batch = picked.slice(start, start + READ_AT_ONCE);
    if (left() <= 0) {
      for (const { hit } of picked.slice(start)) unread.push({ url: hit.url, why: "Not read in the time allowed." });
      break;
    }
    await Promise.all(
      batch.map(async ({ hit, query }, index) => {
        type Read = { url: string; title: string; text: string } | { error: string } | null;
        const reading: Read = await by<Read>(
          deps.read(hit.url, input.question).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) })),
          left(),
          null,
        );
        if (!reading) return void unread.push({ url: hit.url, why: "Not read in the time allowed." });
        if ("error" in reading) return void unread.push({ url: hit.url, why: `${reading.error.replace(/\s+$/, "")} Open it with browser_extract if you have the browser.` });
        if (!reading.text.trim()) return void unread.push({ url: hit.url, why: "No readable text (it may need a browser)." });
        const excerpts = relevantPassages(reading.text, `${input.question} ${query}`);
        if (!excerpts.length) return void unread.push({ url: hit.url, why: "Nothing on the page about the question." });
        sources.push({
          order: start + index,
          title: (reading.title || hit.title || reading.url).slice(0, 200),
          url: reading.url || hit.url,
          site: siteOf(reading.url || hit.url),
          ...(hit.published ? { published: hit.published.slice(0, 10) } : {}),
          query,
          excerpts,
        });
      }),
    );
  }
  sources.sort((a, b) => a.order - b.order);
  return {
    sources: sources.map(({ order: _order, ...source }, index) => ({ n: index + 1, ...source })),
    unread,
    searches: found.map((row) => ({
      query: row.query,
      found: row.hits.length,
      ...("failed" in row && row.failed ? { failed: row.failed } : {}),
      ...("retried" in row && row.retried ? { retried: row.retried } : {}),
      ...("nothing" in row && row.nothing ? { nothing: true as const } : {}),
    })),
  };
}

/** The result as the model reads it: numbered sources with their links and passages, then what was not read. */
export function formatDeepResearch(result: DeepResult): string {
  const lines = [`Deep research: ${result.searches.length} searches, ${result.sources.length} pages read, ${result.unread.length} not read.`];
  for (const failed of result.searches.filter((row) => row.failed)) lines.push(`The search “${failed.query}” failed: ${failed.failed}`);
  for (const row of result.searches.filter((entry) => entry.retried && !entry.nothing)) lines.push(`“${row.query}” found little about it, so it was also searched as “${row.retried}”: keep queries to a few plain words.`);
  const nothing = result.searches.filter((entry) => entry.nothing);
  for (const row of nothing) lines.push(`“${row.query}” found nothing about it${row.retried ? `, nor as “${row.retried}”` : ""}: the search answered other pages.`);
  if (nothing.length) lines.push("For those, name the site in the query (site:developer.apple.com foundation models), or read a page you know with hub_read_web_page.");
  for (const source of result.sources) {
    lines.push("", `[${source.n}] ${source.title} — ${source.site}${source.published ? `, ${source.published}` : ""}`, source.url, ...source.excerpts.map((excerpt) => `> ${excerpt}`));
  }
  if (result.unread.length) lines.push("", ...result.unread.map((row) => `Not read: ${row.url} (${row.why})`));
  lines.push(
    "",
    result.sources.length
      ? "Answer from these passages and cite each source by its link. Read one in full (hub_read_web_page with focus) only for a detail they leave out; for what is still open, call again with new queries."
      : "No source was read: call again with new queries, or read the pages you know.",
  );
  return lines.join("\n");
}
