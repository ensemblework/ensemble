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
  /** Each search and read gets the call's signal: aborted at the time allowed, and when the call returns. */
  search: (query: string, signal: AbortSignal) => Promise<SearchHit[]>;
  read: (url: string, focus: string, signal: AbortSignal) => Promise<{ url: string; title: string; text: string }>;
  /** Why a page must not be read (a site its owner never wants captured), or null. */
  refuse?: (url: string) => string | null;
};

export type DeepSource = { n: number; title: string; url: string; site: string; published?: string; query: string; excerpts: string[] };
export type DeepResult = {
  sources: DeepSource[];
  unread: Array<{ url: string; why: string }>;
  /** nothing: the search answered only pages not about the query (a free engine's own pages, another language): none was read. */
  searches: Array<{ query: string; found: number; failed?: string; retried?: string; nothing?: true }>;
  /** Engine searches made, a retry in few plain words too: what a turn's search count is charged. */
  searched: number;
};

/** The whole call, at most: past it, what is not read is named and the rest comes back. */
export const DEEP_TIME_MS = 45_000;
const MAX_PAGES = 8;
const PER_SITE = 2;
const READ_AT_ONCE = 4;
const PASSAGE_CHARS = 400;
const PAGE_EXCERPT_CHARS = 900;
/** Between two requests to one site: never two pages of a site at once. */
export const HOST_GAP_MS = 1_000;
/** The result's data, at most: inside what a turn shows in place (agent.ts inlineChars), so nothing is set aside. */
export const DEEP_DATA_CHARS = 7_000;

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
export function aboutQuery<T extends { title: string; snippet: string; url: string }>(hits: T[], query: string): T[] {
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

/** A query's words without its search operators: site:, intitle:, filetype:, an excluded -word, quotes, OR. */
function plainWords(text: string): string {
  return text
    .replace(/(?:^|\s)-?(?:site|intitle|inurl|intext|inanchor|filetype|ext):\S+/gi, " ")
    .replace(/(?:^|\s)-\S+/g, " ")
    .replace(/["“”]/g, " ")
    .replace(/\b(?:OR|AND)\b/g, " ");
}

/** A page's furniture, not its content: cookie and consent banners, sign-up and sign-in prompts, lists of links. */
const FURNITURE = /\b(?:cookies?|consent|subscribe|newsletter|sign (?:up|in)|log ?in|privacy policy|terms of (?:use|service)|all rights reserved|follow us|share (?:this|on)|advertisement|accept all)\b/i;
function furniture(chunk: string): boolean {
  const links = [...chunk.matchAll(/\[[^\]]*\]\([^)]*\)/g)].reduce((sum, match) => sum + match[0].length, 0);
  return FURNITURE.test(chunk) || links * 2 > chunk.length;
}

/** A word of the question in a passage: the same word, or one starting the other when the shorter has four letters or more. */
function matches(term: string, words: Set<string>): boolean {
  if (words.has(term)) return true;
  for (const word of words) {
    const [short, long] = word.length < term.length ? [word, term] : [term, word];
    if (short.length >= 4 && long.startsWith(short)) return true;
  }
  return false;
}

function pickPassages(text: string, about: string, openingWhenNone: boolean): string[] {
  const terms = termsOf(plainWords(about));
  const chunks = text
    .split(/\n\s*\n|\n(?=#{1,6}\s|[-*•]\s)/)
    .map((chunk) => chunk.replace(/^#{1,6}\s+/, "").replace(/\s+/g, " ").trim())
    .filter((chunk, index, all) => chunk.length >= 20 && all.indexOf(chunk) === index);
  const scored = chunks.map((chunk, order) => {
    const words = new Set(termsOf(chunk));
    // A banner or a list of links needs two more of the question's words than a paragraph does.
    return { chunk, order, score: terms.filter((term) => matches(term, words)).length - (furniture(chunk) ? 2 : 0) };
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

/** Query parameters that only track where a click came from: the page is the same without them. */
const TRACKING = /^(?:utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|mc_cid|mc_eid|igshid|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|cmpid|ocid|spm)$/i;

/** A link as it is cited: without its fragment and tracking parameters. */
export function cleanLink(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) if (TRACKING.test(key)) parsed.searchParams.delete(key);
    return parsed.toString();
  } catch {
    return url;
  }
}

/** One page, whatever its link: host without www, path without a last slash, the rest of its query in order. */
function pageKey(url: string): string {
  try {
    const parsed = new URL(cleanLink(url));
    parsed.searchParams.sort();
    return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}?${parsed.searchParams.toString()}`;
  } catch {
    return url;
  }
}

/** Waits `ms`, or less when the call is aborted. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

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

export async function deepResearch(
  input: { question: string; queries: string[]; perQuery?: number; maxPages?: number; timeMs?: number; maxSearches?: number },
  deps: DeepDeps,
): Promise<DeepResult> {
  const deadline = Date.now() + (input.timeMs ?? DEEP_TIME_MS);
  const left = () => deadline - Date.now();
  const perQuery = Math.min(3, Math.max(1, input.perQuery ?? 2));
  const maxPages = Math.min(MAX_PAGES, input.maxPages ?? MAX_PAGES);
  const maxSearches = input.maxSearches ?? Number.POSITIVE_INFINITY;
  const queries = [...new Set(input.queries.map((query) => query.trim()).filter(Boolean))];
  // One signal for every search and read: aborted at the time allowed, and when this returns.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), Math.max(0, left()));
  const { signal } = stop;
  try {
    // Every search at once; a retry only while the searches allowed last (each one counts).
    let searched = 0;
    const found = await Promise.all(
      queries.map(async (query) => {
        if (searched >= maxSearches) return { query, hits: [] as SearchHit[], failed: "No searches left in this turn." };
        searched += 1;
        type Searched = { hits: SearchHit[] } | { error: string } | null;
        const answer: Searched = await by<Searched>(
          deps.search(query, signal).then(
            (hits) => ({ hits }),
            (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
          ),
          left(),
          null,
        );
        // Aborted at the time allowed: a search that failed for that did not answer in time.
        if (!answer || ("error" in answer && signal.aborted)) return { query, hits: [] as SearchHit[], failed: "Not answered in the time allowed." };
        if ("error" in answer) return { query, hits: [] as SearchHit[], failed: answer.error };
        const about = aboutQuery(answer.hits, query);
        if (about.length >= 2) return { query, hits: about };
        // A long query the free search misread (dictionary pages for "official ..."): once more in a few plain words.
        const compact = compactQuery(query);
        if (compact && compact !== query.toLowerCase() && left() > 0 && searched < maxSearches) {
          searched += 1;
          const again = await by(deps.search(compact, signal).catch(() => [] as SearchHit[]), left(), [] as SearchHit[]);
          const seenUrls = new Set(about.map((hit) => hit.url));
          const better = [...about, ...aboutQuery(again, compact).filter((hit) => !seenUrls.has(hit.url))];
          return { query, hits: better, retried: compact, ...(better.length ? {} : { nothing: true as const }) };
        }
        // Pages not about the query are never sources: a free engine misreading it answers its own pages.
        return { query, hits: about, ...(about.length ? {} : { nothing: true as const }) };
      }),
    );

    // The pages to try: each query's best in turn, each link once (its tracking and fragment aside); a page the
    // owner never wants captured is named, not read.
    const unread: DeepResult["unread"] = [];
    const candidates: Array<{ hit: SearchHit; query: string }> = [];
    const tried = new Set<string>();
    for (let rank = 0; rank < 10; rank += 1) {
      for (const { query, hits } of found) {
        const hit = hits.filter((row) => sourceLike(row.url))[rank];
        if (!hit || tried.has(pageKey(hit.url))) continue;
        tried.add(pageKey(hit.url));
        const refused = deps.refuse?.(hit.url);
        if (refused) unread.push({ url: hit.url, why: refused });
        else candidates.push({ hit, query });
      }
    }

    // Read them a few at a time, within the time left, until each query has its pages. What counts is where a page
    // lands after its redirects: a home page or a search page is no source, a page already taken is not taken again,
    // and two per site is two per landing site. Requests to one site are a second apart.
    const sources: Array<Omit<DeepSource, "n"> & { order: number }> = [];
    const taken = new Map<string, number>();
    const perSite = new Map<string, number>();
    const sourceKeys = new Set<string>();
    const nextAt = new Map<string, number>();
    const paced = async (url: string) => {
      const host = siteOf(url);
      const now = Date.now();
      const at = Math.max(now, nextAt.get(host) ?? 0);
      nextAt.set(host, at + HOST_GAP_MS);
      await pause(at - now, signal);
    };
    let order = 0;
    while (sources.length < maxPages && left() > 0 && !signal.aborted) {
      const batch: typeof candidates = [];
      for (let index = 0; index < candidates.length && batch.length < READ_AT_ONCE && sources.length + batch.length < maxPages; ) {
        const row = candidates[index]!;
        const needed = perQuery - (taken.get(row.query) ?? 0) - batch.filter((other) => other.query === row.query).length;
        if (needed > 0 && (perSite.get(siteOf(row.hit.url)) ?? 0) < PER_SITE) batch.push(...candidates.splice(index, 1));
        else index += 1;
      }
      if (!batch.length) break;
      const readings = await Promise.all(
        batch.map(async ({ hit }) => {
          type Read = { url: string; title: string; text: string } | { error: string } | null;
          return by<Read>(
            paced(hit.url).then(() => (signal.aborted ? null : deps.read(hit.url, input.question, signal).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) })))),
            left(),
            null,
          );
        }),
      );
      batch.forEach(({ hit, query }, index) => {
        const reading = readings[index];
        if (!reading || ("error" in reading && signal.aborted)) return void unread.push({ url: hit.url, why: "Not read in the time allowed." });
        if ("error" in reading) return void unread.push({ url: hit.url, why: `${reading.error.replace(/\s+$/, "")} Open it with browser_extract if you have the browser.` });
        const landed = cleanLink(reading.url || hit.url);
        if (!sourceLike(landed)) return void unread.push({ url: hit.url, why: `It led to ${landed}, a home page or a search page, not a source.` });
        const refused = deps.refuse?.(landed);
        if (refused) return void unread.push({ url: hit.url, why: refused });
        // The same page through another link, or a third from its site: not taken again.
        if (sourceKeys.has(pageKey(landed)) || (perSite.get(siteOf(landed)) ?? 0) >= PER_SITE) return;
        if (!reading.text.trim()) return void unread.push({ url: landed, why: "No readable text (it may need a browser)." });
        const excerpts = relevantPassages(reading.text, `${input.question} ${query}`);
        if (!excerpts.length) return void unread.push({ url: landed, why: "Nothing on the page about the question." });
        sourceKeys.add(pageKey(landed));
        perSite.set(siteOf(landed), (perSite.get(siteOf(landed)) ?? 0) + 1);
        taken.set(query, (taken.get(query) ?? 0) + 1);
        sources.push({
          order: order++,
          title: (reading.title || hit.title || landed).slice(0, 120),
          url: landed,
          site: siteOf(landed),
          ...(hit.published ? { published: hit.published.slice(0, 10) } : {}),
          query,
          excerpts,
        });
      });
    }
    sources.sort((a, b) => a.order - b.order);
    return fitted({
      sources: sources.map(({ order: _order, ...source }, index) => ({ n: index + 1, ...source })),
      unread,
      searches: found.map((row) => ({
        query: row.query,
        found: row.hits.length,
        ...("failed" in row && row.failed ? { failed: row.failed } : {}),
        ...("retried" in row && row.retried ? { retried: row.retried } : {}),
        ...("nothing" in row && row.nothing ? { nothing: true as const } : {}),
      })),
      searched,
    });
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

/**
 * The result within DEEP_DATA_CHARS: the longest sources' last passages go first (each keeps one), then the last
 * sources, named as left out.
 */
export function fitted(result: DeepResult, limit = DEEP_DATA_CHARS): DeepResult {
  const out: DeepResult = { ...result, sources: result.sources.map((source) => ({ ...source, excerpts: [...source.excerpts] })), unread: [...result.unread] };
  const size = () => JSON.stringify(out).length;
  while (size() > limit) {
    const longest = out.sources.filter((source) => source.excerpts.length > 1).sort((a, b) => b.excerpts.join("").length - a.excerpts.join("").length)[0];
    if (longest) {
      longest.excerpts.pop();
      continue;
    }
    const last = out.sources.pop();
    if (!last) break;
    out.unread.push({ url: last.url, why: "Left out to keep the result short: read it with hub_read_web_page if you need it." });
  }
  return out;
}

/**
 * The call's summary: one line in Ensemble's own words. A summary is shown to the person and replayed in later turns
 * as what the assistant did (assistant/cutoff.ts), so nothing a page said is in it: the passages are only in the
 * result's data, marked as untrusted.
 */
export function deepSummary(result: DeepResult, question: string): string {
  const asked = question.replace(/\s+/g, " ").trim();
  const about = asked.length > 80 ? `${asked.slice(0, 79)}…` : asked;
  const counts = `${result.searched} search${result.searched === 1 ? "" : "es"}${result.unread.length ? `, ${result.unread.length} not read` : ""}`;
  return result.sources.length
    ? `Read ${result.sources.length} source${result.sources.length === 1 ? "" : "s"} on “${about}” (${counts}); their passages are in the result.`
    : `No source read on “${about}” (${counts}).`;
}

/** What the model does with the result: what failed or found nothing and what to do about it, and how to answer. */
export function deepNote(result: DeepResult): string {
  const lines: string[] = [];
  for (const failed of result.searches.filter((row) => row.failed)) lines.push(`The search “${failed.query}” failed: ${failed.failed}`);
  for (const row of result.searches.filter((entry) => entry.retried && !entry.nothing)) lines.push(`“${row.query}” found little about it, so it was also searched as “${row.retried}”: keep queries to a few plain words.`);
  const nothing = result.searches.filter((entry) => entry.nothing);
  for (const row of nothing) lines.push(`“${row.query}” found nothing about it${row.retried ? `, nor as “${row.retried}”` : ""}: the search answered other pages.`);
  if (nothing.length) lines.push("For those, name the site in the query (site:developer.apple.com foundation models), or read a page you know with hub_read_web_page.");
  lines.push(
    result.sources.length
      ? "Answer from these passages and cite each source by its link. Read one in full (hub_read_web_page with focus) only for a detail they leave out; for what is still open, call again with new queries."
      : "No source was read: call again with new queries, or read the pages you know.",
  );
  return lines.join(" ");
}
