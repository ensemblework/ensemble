/**
 * Read-only research tools: web search (with freshness and news), paper search, reading a page.
 *
 * None of them needs a key. fetchUrl refuses private and loopback addresses,
 * so a prompt-injected page cannot point the agent at Ensemble's own API or the
 * home network. Papers live in research/papers.ts; the search engines share its test seam (research/http.ts).
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { decodeEntities, researchFetch, researchGet, ResearchError, researchSeam, setResearchFetchForTests, xmlField } from "../research/http.js";
import { keyedDeadline, keyedEngines, keyedFailure, keyedSearch, withSites, type KeyedEngine, type SearchFilters } from "../research/keyed-search.js";

export { ResearchError };
export type { SearchFilters };
export { searchPapers, type Paper } from "../research/papers.js";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 Ensemble";

function decode(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

const strip = (html: string) => decode(html.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

function privateAddress(address: string): boolean {
  if (address === "::1" || address.startsWith("fe80:") || address.startsWith("fc") || address.startsWith("fd")) return true;
  const v4 = address.replace(/^::ffff:/, "");
  const parts = v4.split(".").map(Number);
  if (parts.length !== 4) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

async function assertPublic(url: URL): Promise<void> {
  if (!["http:", "https:"].includes(url.protocol)) throw new ResearchError("Only http and https pages can be read.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new ResearchError("Local addresses are off limits.");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((row) => row.address);
  if (addresses.some(privateAddress)) throw new ResearchError("That address is on a private network. The agent may only read public pages.");
}

async function get(url: string, signal?: AbortSignal, accept = "text/html,application/json,application/xml;q=0.9,*/*;q=0.5"): Promise<{ text: string; type: string; url: string }> {
  let current = new URL(url);
  for (let hop = 0; hop < 5; hop += 1) {
    await assertPublic(current);
    const response = await fetch(current, {
      headers: { "User-Agent": UA, Accept: accept },
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    });
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      current = new URL(response.headers.get("location")!, current);
      continue;
    }
    if (!response.ok) throw new ResearchError(`${current.host} answered ${response.status}.`);
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      chunks.push(value);
      if (size > 3_000_000) {
        await reader.cancel();
        break;
      }
    }
    return { text: Buffer.concat(chunks).toString("utf8"), type: response.headers.get("content-type") ?? "", url: current.toString() };
  }
  throw new ResearchError("Too many redirects.");
}

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  /** When the engine dates it (news always, Bing's web results often), ISO. */
  published?: string;
  /** A news story's publisher, and its site when the link goes through Google News. */
  source?: string;
  site?: string;
  /** A news story from a major outlet or aggregator (`MAJOR_NEWS`): listed first. */
  major?: boolean;
  /** One of Google News's top stories for the topic asked, in its order. */
  top?: boolean;
  /** A curated list of the day's main stories that carries it ("Techmeme"). */
  featured?: string;
  /** For "the biggest … news": one of the day's main stories (on a curated list, or carried by two or more major outlets). */
  big?: boolean;
  /** A news story's outlets when more than one carries it (its own first): Google News's coverage and the same story's other results, folded into one row. */
  outlets?: string[];
}

/** How recent results must be: the past day, week or month. */
export type Freshness = "day" | "week" | "month";
const FRESH_MS: Record<Freshness, number> = { day: 86_400_000, week: 7 * 86_400_000, month: 31 * 86_400_000 };
/** Bing's web filter, Bing News's interval and DuckDuckGo's `df` for each freshness; Google News's `when:`. */
const BING_WEB: Record<Freshness, string> = { day: 'ex1:"ez1"', week: 'ex1:"ez2"', month: 'ex1:"ez3"' };
const BING_NEWS: Record<Freshness, string> = { day: 'interval="7"', week: 'interval="8"', month: 'interval="9"' };
const DUCK: Record<Freshness, string> = { day: "d", week: "w", month: "m" };
const GOOGLE_WHEN: Record<Freshness, string> = { day: "1d", week: "7d", month: "30d" };

/** An RSS date as ISO, or undefined. */
const isoDate = (text: string) => {
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
};

/** A desktop Chrome, as search pages expect: Bing answers a bare or bot-like client with fewer or no results. */
const SEARCH_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SEARCH_TIMEOUT_MS = 15_000;

const searchFetch: typeof fetch = (input, init) => researchFetch(input as string | URL, init);

/** Tests answer the search requests themselves (the research tools' seam: research/http.ts); nothing kept carries over. */
export function setWebSearchFetchForTests(fn: typeof fetch | null): void {
  setResearchFetchForTests(fn);
}

const within = (signal: AbortSignal | undefined) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)]) : AbortSignal.timeout(SEARCH_TIMEOUT_MS));

/** A market such as en-US, as Bing takes it; anything else is left out. */
export function searchMarket(value: string | null | undefined): string | null {
  const found = /^([a-z]{2,3})[-_]([a-z]{2})$/i.exec(value?.trim() ?? "");
  return found ? `${found[1]!.toLowerCase()}-${found[2]!.toUpperCase()}` : null;
}

const DAY_MS = 86_400_000;
const epochDay = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
const todayIso = () => new Date().toISOString().slice(0, 10);
const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

/** The day an instant falls on in `timeZone` (the owner's), YYYY-MM-DD. */
function dayIn(instant: string, timeZone: string | undefined): string {
  if (!timeZone || timeZone === "UTC") return instant.slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));
  } catch {
    return instant.slice(0, 10);
  }
}

/**
 * The days the engines are asked for: the owner's days a day wider on each side (the engines count UTC days), and
 * no end before tomorrow in UTC, so the owner's today is never cut off. What comes back is checked in their zone (`fits`).
 */
function engineDays(filters: SearchFilters): SearchFilters {
  if (!filters.after && !filters.before) return filters;
  return { ...filters, ...(filters.after ? { after: shiftDay(filters.after, -1) } : {}), before: filters.before ? shiftDay(filters.before, 1) : shiftDay(todayIso(), 1) };
}

/** A result on one of the sites asked (a subdomain counts), and not dated outside the owner's days asked; an undated one is kept. */
function fits(hit: SearchHit, filters: SearchFilters): boolean {
  if (filters.sites?.length) {
    let host = "";
    try {
      host = new URL(hit.site ?? hit.url).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      return false;
    }
    if (!filters.sites.some((site) => host === site || host.endsWith(`.${site}`))) return false;
  }
  if (hit.published && (filters.after || filters.before)) {
    const day = dayIn(hit.published, filters.timeZone);
    if ((filters.after && day < filters.after) || (filters.before && day > filters.before)) return false;
  }
  return true;
}

/** Bing's RSS results (no key): titles, links and descriptions, without Bing's own links. */
async function bingSearch(query: string, market: string | null, signal: AbortSignal | undefined, filters: SearchFilters): Promise<SearchHit[]> {
  const url = new URL("https://www.bing.com/search");
  url.searchParams.set("format", "rss");
  url.searchParams.set("q", withSites(query, filters.sites));
  // A day range is Bing's ez5 filter, in days since 1970; else its past day, week or month.
  if (filters.after || filters.before) url.searchParams.set("filters", `ex1:"ez5_${epochDay(filters.after ?? "1990-01-01")}_${epochDay(filters.before ?? todayIso())}"`);
  else if (filters.freshness) url.searchParams.set("filters", BING_WEB[filters.freshness]);
  if (market) {
    url.searchParams.set("mkt", market);
    url.searchParams.set("setlang", market);
  }
  const response = await searchFetch(url, {
    headers: { "User-Agent": SEARCH_UA, Accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.5", "Accept-Language": market ? `${market},${market.split("-")[0]};q=0.9` : "en-US,en;q=0.9" },
    signal: within(signal),
  });
  if (!response.ok) throw new ResearchError(`Bing answered ${response.status}.`);
  const xml = await response.text();
  const hits: SearchHit[] = [];
  for (const item of xml.split(/<item>/i).slice(1)) {
    // Markup may come escaped (&lt;b&gt;) or in CDATA: what is left after decoding is markup too.
    const field = (name: string) =>
      strip((new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "i").exec(item)?.[1] ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"))
        .replace(/<\/?[a-z][^>]*>/gi, "")
        .replace(/\s+/g, " ")
        .trim();
    const link = field("link");
    let host = "";
    try {
      host = new URL(link).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(link) || host === "bing.com" || host.endsWith(".bing.com")) continue;
    if (hits.some((hit) => hit.url === link)) continue;
    const published = isoDate(field("pubDate"));
    hits.push({ title: field("title") || link, url: link, snippet: field("description"), ...(published ? { published } : {}) });
    if (hits.length >= 8) break;
  }
  return hits;
}

async function webSearchOnce(query: string, endpoint: string, signal: AbortSignal | undefined, filters: SearchFilters): Promise<SearchHit[]> {
  // DuckDuckGo takes a day range as from..to.
  const df = filters.after || filters.before ? `${filters.after ?? "1990-01-01"}..${filters.before ?? todayIso()}` : filters.freshness ? DUCK[filters.freshness] : null;
  const body = new URLSearchParams({ q: withSites(query, filters.sites), kl: "wt-wt", ...(df ? { df } : {}) });
  const response = await searchFetch(endpoint, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: within(signal),
  });
  if (!response.ok) throw new ResearchError(`Web search is unavailable (${response.status}).`);
  const html = await response.text();
  const hits: SearchHit[] = [];
  const blocks = html.split(/<div class="result(?:s_links|__body)[^"]*"/).slice(1);
  for (const block of blocks) {
    const link = block.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    let href = decode(link[1]!);
    const wrapped = href.match(/[?&]uddg=([^&]+)/);
    if (wrapped) href = decodeURIComponent(wrapped[1]!);
    if (href.startsWith("//")) href = `https:${href}`;
    if (!href.startsWith("http") || href.includes("duckduckgo.com/y.js")) continue;
    const snippet = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|span)>/);
    hits.push({ title: strip(link[2]!), url: href, snippet: snippet ? strip(snippet[1]!) : "" });
    if (hits.length >= 8) break;
  }
  if (!hits.length && /anomaly|captcha/i.test(html)) throw new ResearchError("Web search is unavailable.");
  return hits;
}

/** A search's answer, kept a few minutes: the same search again (a retry, the next turn) asks no engine. */
const KEEP_SEARCH_MS = 10 * 60_000;
const KEEP_SEARCHES = 200;
const keptSearches = new Map<string, { until: number; found: WebSearchFound }>();
let keptSeam = -1;

export type WebSearchFound = {
  hits: SearchHit[];
  engine: "bing" | "duckduckgo" | KeyedEngine;
  /** Why a server's own search service did not answer (its name and status, never its key), when one was tried. */
  failed?: string[];
};

/** Results of `more` that `hits` does not have yet, after them. */
function merged(hits: SearchHit[], more: SearchHit[]): SearchHit[] {
  const out = [...hits];
  for (const hit of more) if (!out.some((row) => row.url === hit.url)) out.push(hit);
  return out;
}

/**
 * A web search: the server's own search service first (Brave, Tavily or SearXNG, research/keyed-search.ts), then
 * with no key Bing's RSS results (for a market such as en-US when given) and DuckDuckGo's HTML page, which is also
 * asked when Bing finds fewer than 3. `sites` and a day range (`after`, `before`) or `freshness` go to each engine
 * in its own terms and are checked again on what comes back. Empty when the engines answered with nothing;
 * ResearchError when none answered.
 */
export async function webSearchFrom(query: string, options: { signal?: AbortSignal; market?: string | null } & SearchFilters = {}): Promise<WebSearchFound> {
  const { signal } = options;
  const market = searchMarket(options.market);
  const filters: SearchFilters = { freshness: options.freshness, after: options.after, before: options.before, sites: options.sites, ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  const asked = engineDays(filters);
  const key = JSON.stringify({ query, market, ...filters });
  if (keptSeam !== researchSeam()) {
    keptSearches.clear();
    keptSeam = researchSeam();
  }
  const kept = keptSearches.get(key);
  if (kept && kept.until > Date.now()) return kept.found;
  const keep = (found: WebSearchFound): WebSearchFound => {
    if (found.hits.length) {
      keptSearches.delete(key);
      keptSearches.set(key, { until: Date.now() + KEEP_SEARCH_MS, found });
      while (keptSearches.size > KEEP_SEARCHES) keptSearches.delete(keptSearches.keys().next().value!);
    }
    return found;
  };
  const failed: string[] = [];
  const withFailures = (found: WebSearchFound): WebSearchFound => (failed.length ? { ...found, failed } : found);
  let answered = false;
  const deadline = keyedDeadline();
  for (const engine of keyedEngines()) {
    // The keyed services share one deadline: past it, the free search answers.
    if (Date.now() >= deadline) break;
    try {
      const hits = (await keyedSearch(engine, query, { ...asked, market, signal, deadline })).filter((hit) => fits(hit, filters));
      if (hits.length) return keep(withFailures({ hits, engine }));
      answered = true;
    } catch (error) {
      if (signal?.aborted) throw error;
      failed.push(keyedFailure(engine, error));
    }
  }
  let found: SearchHit[] = [];
  try {
    found = (await bingSearch(query, market, signal, asked)).filter((hit) => fits(hit, filters));
    answered = true;
    if (found.length >= 3) return keep(withFailures({ hits: found, engine: "bing" }));
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  for (const endpoint of ["https://html.duckduckgo.com/html/", "https://duckduckgo.com/html/"]) {
    try {
      const more = (await webSearchOnce(query, endpoint, signal, asked)).filter((hit) => fits(hit, filters));
      answered = true;
      if (found.length || more.length) return keep(withFailures({ hits: merged(found, more).slice(0, 8), engine: found.length ? "bing" : "duckduckgo" }));
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  if (found.length) return keep(withFailures({ hits: found, engine: "bing" }));
  if (answered) return withFailures({ hits: [], engine: "bing" });
  throw new ResearchError("Web search is unavailable.");
}

export async function webSearch(query: string, signal?: AbortSignal, options: { market?: string | null } = {}): Promise<SearchHit[]> {
  return (await webSearchFrom(query, { signal, market: options.market })).hits;
}

/** Major news outlets and aggregators, by site: their stories come first (an undated profile on a minor site does not lead the day's news). */
const MAJOR_NEWS = /(?:^|\.)(?:reuters\.com|apnews\.com|bbc\.co\.uk|bbc\.com|bloomberg\.com|ft\.com|wsj\.com|nytimes\.com|washingtonpost\.com|theguardian\.com|cnbc\.com|cnn\.com|npr\.org|axios\.com|economist\.com|theverge\.com|techcrunch\.com|arstechnica\.com|wired\.com|engadget\.com|theregister\.com|zdnet\.com|cnet\.com|venturebeat\.com|theinformation\.com|semafor\.com|aljazeera\.com|thehindu\.com|livemint\.com|economictimes\.indiatimes\.com|hindustantimes\.com|indianexpress\.com|ndtv\.com|nikkei\.com|asia\.nikkei\.com|scmp\.com|politico\.com|theatlantic\.com|lemonde\.fr|spiegel\.de|dw\.com)$/i;
/** Their publishers' names, whole: "CNN Underscored" (shopping deals) is not CNN. Aggregators (Techmeme) find stories; the original is cited. */
const MAJOR_SOURCE = /^(?:reuters|associated press|the associated press|ap|ap news|bbc|bbc news|the new york times|new york times|the wall street journal|wall street journal|the washington post|washington post|the guardian|guardian|bloomberg|financial times|the wall street journal|the new york times|the washington post|the guardian|cnbc|cnn|npr|axios|the economist|the verge|techcrunch|ars technica|wired|engadget|the register|zdnet|cnet|venturebeat|the information|semafor|al jazeera|the hindu|mint|the economic times|hindustan times|the indian express|ndtv|nikkei asia|south china morning post|politico)$/i;

/** A story from a major outlet: by its publisher's exact name when the feed gives one, else by its site. */
function majorOutlet(hit: SearchHit): boolean {
  if (hit.source?.trim()) return MAJOR_SOURCE.test(hit.source.trim());
  try {
    return MAJOR_NEWS.test(new URL(hit.site ?? hit.url).hostname);
  } catch {
    return false;
  }
}

/** A major outlet by its name ("The Verge") or its site ("theverge.com"). */
const majorName = (name: string) => MAJOR_SOURCE.test(name.trim()) || MAJOR_NEWS.test(name.trim());

/** The publisher of a story: its name when the feed gives one, else its site. */
function outletOf(hit: SearchHit): string {
  if (hit.source?.trim()) return hit.source.trim();
  try {
    return new URL(hit.site ?? hit.url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Words that do not tell one story from another. */
const STORY_STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "into", "over", "after", "about", "amid", "says", "say", "said", "new", "how", "why", "what", "who", "will", "its", "his", "her", "their", "are", "was", "has", "have", "more", "than", "just", "now", "gets", "get", "best", "top", "you", "your", "our", "report", "reports", "update", "live"]);

/** A headline's words that name its story: lower case, without the common ones, plural and past endings cut. */
function storyWords(title: string): Set<string> {
  const out = new Set<string>();
  for (let word of title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/)) {
    if (!word || STORY_STOP.has(word) || (word.length < 3 && !/\d/.test(word))) continue;
    if (word.length > 6 && word.endsWith("ing")) word = word.slice(0, -3);
    else if (word.length > 5 && word.endsWith("ed")) word = word.slice(0, -2);
    else if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) word = word.slice(0, -1);
    out.add(word);
  }
  return out;
}

/** Two outlets' headlines of one story: three such words shared and half the shorter one's, or most of both. */
function sameStory(a: Set<string>, b: Set<string>): boolean {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return (shared >= 3 && shared * 2 >= Math.min(a.size, b.size)) || (shared >= 2 && shared * 2 >= a.size + b.size - shared);
}

/** A shopping roundup, not news ("Best laptop deals", "60% off"): after the stories. */
const ROUNDUP = /\b(?:deals|\d+% off|on sale|coupons?|promo codes?|gift guide)\b/i;

type Story = { hits: SearchHit[]; words: Array<Set<string>>; outlets: string[] };

/** The outlets that carry a story, each once, in order. */
function addOutlets(into: string[], more: readonly string[]): void {
  for (const outlet of more) if (outlet && !into.some((known) => known.toLowerCase() === outlet.toLowerCase())) into.push(outlet);
}

/** The story a headline belongs to among these, if any. */
function storyOf(stories: Story[], hit: SearchHit): Story | undefined {
  const words = storyWords(hit.title);
  const title = hit.title.trim().toLowerCase();
  return stories.find((story) => story.hits.some((seen) => seen.title.trim().toLowerCase() === title) || (words.size > 0 && story.words.some((seen) => sameStory(seen, words))));
}

/** One row per story: each result joins the first story it repeats, its outlets with it. */
function stories(hits: SearchHit[]): Story[] {
  const out: Story[] = [];
  for (const hit of hits) {
    const story = storyOf(out, hit);
    const outlets = hit.outlets?.length ? hit.outlets : [outletOf(hit)];
    if (story) {
      story.hits.push(hit);
      story.words.push(storyWords(hit.title));
      addOutlets(story.outlets, outlets);
    } else {
      const fresh: Story = { hits: [hit], words: [storyWords(hit.title)], outlets: [] };
      addOutlets(fresh.outlets, outlets);
      out.push(fresh);
    }
  }
  return out;
}

/**
 * The stories more outlets carry first, a major outlet counting twice (one outlet's piece does not lead a story five
 * carry), else in the order given; roundups last. Each is its first result, with its outlets when several carry it.
 */
function byCoverage(rows: Story[]): SearchHit[] {
  const coverage = (story: Story) => story.outlets.length + story.outlets.filter(majorName).length;
  return rows
    .map((story, order) => ({ story, order, roundup: ROUNDUP.test(story.hits[0]!.title) }))
    .sort((a, b) => Number(a.roundup) - Number(b.roundup) || coverage(b.story) - coverage(a.story) || a.order - b.order)
    .map(({ story }) => {
      const { outlets: _outlets, ...hit } = story.hits[0]!;
      return story.outlets.length > 1 ? { ...hit, outlets: story.outlets } : hit;
    });
}

/** Stories of the time asked, one row per story: those more outlets carry first (`byCoverage`), then the major outlets', then newest first; undated ones last. */
function freshFirst(hits: SearchHit[], freshness: Freshness | null, limit: number): SearchHit[] {
  const since = freshness ? Date.now() - FRESH_MS[freshness] : -Infinity;
  const ordered = hits
    .filter((hit) => !hit.published || Date.parse(hit.published) >= since)
    .map((hit, order) => ({ hit: majorOutlet(hit) ? { ...hit, major: true } : hit, order }))
    .sort((a, b) => Number(Boolean(b.hit.major)) - Number(Boolean(a.hit.major)) || (b.hit.published ?? "").localeCompare(a.hit.published ?? "") || a.order - b.order)
    .map((row) => row.hit);
  return byCoverage(stories(ordered)).slice(0, limit);
}

/** Bing's news feed (no key): each story's publisher link (from Bing's click link), date and source. */
async function bingNews(query: string, market: string | null, freshness: Freshness | null, signal?: AbortSignal): Promise<SearchHit[]> {
  const url = new URL("https://www.bing.com/news/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "rss");
  // A day range has no interval here: its days are checked on the stories.
  if (freshness) url.searchParams.set("qft", BING_NEWS[freshness]);
  if (market) {
    url.searchParams.set("mkt", market);
    url.searchParams.set("setlang", market);
  }
  // Bing answers a bot-like client with fewer or no results: a browser's user agent, as for its web search.
  const reply = await researchGet(url, { service: "Bing News", accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.5", signal, timeoutMs: SEARCH_TIMEOUT_MS, userAgent: "browser" });
  if (reply.status !== 200) throw new ResearchError(`Bing News answered ${reply.status}.`);
  const hits: SearchHit[] = [];
  for (const item of reply.text.split(/<item>/i).slice(1)) {
    let link = xmlField(item, "link");
    try {
      const parsed = new URL(link);
      if (parsed.hostname.endsWith("bing.com")) link = parsed.searchParams.get("url") ?? "";
      if (!/^https?:\/\//i.test(link) || new URL(link).hostname.endsWith("bing.com")) continue;
    } catch {
      continue;
    }
    if (hits.some((hit) => hit.url === link)) continue;
    const published = isoDate(xmlField(item, "pubDate"));
    const source = xmlField(item, "News:Source");
    hits.push({ title: xmlField(item, "title") || link, url: link, snippet: xmlField(item, "description"), ...(published ? { published } : {}), ...(source ? { source } : {}) });
  }
  return hits;
}

/** Google News's feed (no key): its links open the story through Google; the publisher's name and site come beside them. */
async function googleNews(query: string, market: string | null, window: Freshness | { after?: string; before?: string }, signal?: AbortSignal): Promise<SearchHit[]> {
  const [language, country] = (market ?? "en-US").split("-") as [string, string];
  const url = new URL("https://news.google.com/rss/search");
  // Google News takes a day range as after: and before: (before is exclusive, so the day after).
  const range =
    typeof window === "string"
      ? `when:${GOOGLE_WHEN[window]}`
      : [window.after ? `after:${window.after}` : "", window.before ? `before:${new Date(Date.parse(`${window.before}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)}` : ""].filter(Boolean).join(" ");
  url.searchParams.set("q", `${query} ${range}`.trim());
  url.searchParams.set("hl", `${language}-${country}`);
  url.searchParams.set("gl", country);
  url.searchParams.set("ceid", `${country}:${language}`);
  const reply = await researchGet(url, { service: "Google News", accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.5", signal, timeoutMs: SEARCH_TIMEOUT_MS });
  if (reply.status !== 200) throw new ResearchError(`Google News answered ${reply.status}.`);
  return googleItems(reply.text);
}

/** Google News's topics, by the words that ask for them. */
const NEWS_TOPICS: Array<[RegExp, string, string]> = [
  [/\b(?:tech|technology|ai|gadgets?|software|internet|startups?)\b/i, "TECHNOLOGY", "technology"],
  [/\b(?:business|markets?|economy|finance|financial)\b/i, "BUSINESS", "business"],
  [/\bscience\b/i, "SCIENCE", "science"],
  [/\bhealth\b/i, "HEALTH", "health"],
  [/\bsports?\b/i, "SPORTS", "sports"],
  [/\b(?:entertainment|movies?|films?|music|celebrit(?:y|ies))\b/i, "ENTERTAINMENT", "entertainment"],
  [/\b(?:world|international|global)\b/i, "WORLD", "world"],
];
/** A request for the day's main stories rather than news about one thing. */
const TOP_ASK = /\b(?:top|biggest|big|major|main|most important|headlines?|trending)\b/i;

/** The Google News topic a query asks the top stories of ("the biggest tech news today"), or null. */
export function headlineTopic(query: string): { id: string; name: string } | null {
  if (!TOP_ASK.test(query)) return null;
  const found = NEWS_TOPICS.find(([words]) => words.test(query));
  return found ? { id: found[1], name: found[2] } : null;
}

/** Google News's top stories for a topic now, in its own order (its editors' and ranking's choice of the day's main stories). */
async function googleTopStories(topic: string, market: string | null, signal?: AbortSignal): Promise<SearchHit[]> {
  const [language, country] = (market ?? "en-US").split("-") as [string, string];
  const url = new URL(`https://news.google.com/rss/headlines/section/topic/${topic}`);
  url.searchParams.set("hl", `${language}-${country}`);
  url.searchParams.set("gl", country);
  url.searchParams.set("ceid", `${country}:${language}`);
  const reply = await researchGet(url, { service: "Google News", accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.5", signal, timeoutMs: SEARCH_TIMEOUT_MS });
  if (reply.status !== 200) throw new ResearchError(`Google News answered ${reply.status}.`);
  return googleItems(reply.text).map((hit) => ({ ...hit, top: true }));
}

/**
 * Techmeme's front page as its feed gives it (RSS, published for syndication): the day's main tech stories as its
 * editors pick them, each with its original article's link, publisher and date ("Headline (Publisher)").
 */
async function techmemeStories(signal?: AbortSignal): Promise<SearchHit[]> {
  const reply = await researchGet("https://www.techmeme.com/feed.xml", { service: "Techmeme", accept: "application/rss+xml,application/xml;q=0.9,*/*;q=0.5", signal, timeoutMs: SEARCH_TIMEOUT_MS });
  if (reply.status !== 200) throw new ResearchError(`Techmeme answered ${reply.status}.`);
  const hits: SearchHit[] = [];
  for (const item of reply.text.split(/<item>/i).slice(1)) {
    const heading = decodeEntities(xmlField(item, "title"));
    const publisher = /\(([^()]+)\)\s*$/.exec(heading)?.[1]?.trim();
    const title = publisher ? heading.slice(0, heading.lastIndexOf("(")).trim() : heading;
    const description = item.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
    // The original article: the first link in the description that is not Techmeme's own.
    const original = [...description.matchAll(/HREF="(https?:\/\/[^"]+)"/gi)].map((match) => match[1]!).find((link) => !/^https?:\/\/(?:www\.)?techmeme\.com\//i.test(link));
    const link = original ?? xmlField(item, "link");
    if (!title || !/^https?:\/\//i.test(link)) continue;
    const published = isoDate(xmlField(item, "pubDate"));
    hits.push({ title, url: link, snippet: "", ...(published ? { published } : {}), ...(publisher ? { source: publisher } : {}), top: true, featured: "Techmeme" });
  }
  return hits;
}

/** The stories of a Google News feed: its link, the title without " - Publisher", the publisher, its site and the date. */
function googleItems(xml: string): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const item of xml.split(/<item>/i).slice(1)) {
    const link = xmlField(item, "link");
    if (!/^https:\/\//i.test(link)) continue;
    const source = xmlField(item, "source");
    const site = /<source[^>]*\surl="([^"]+)"/i.exec(item)?.[1];
    // Google ends a title with " - Publisher".
    const title = xmlField(item, "title").replace(source ? new RegExp(`\\s+-\\s+${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) : /$^/, "");
    const published = isoDate(xmlField(item, "pubDate"));
    // A top story's description lists its coverage: each outlet's name in a <font> after its headline.
    const description = decodeEntities((/<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"));
    const outlets: string[] = [];
    addOutlets(outlets, [source, ...[...description.matchAll(/<font[^>]*>([\s\S]*?)<\/font>/gi)].map((match) => decodeEntities(match[1]!).replace(/\s+/g, " ").trim())]);
    hits.push({ title: title || link, url: link, snippet: "", ...(published ? { published } : {}), ...(source ? { source } : {}), ...(site ? { site } : {}), ...(outlets.length > 1 ? { outlets } : {}) });
  }
  return hits;
}

/**
 * News stories: the server's own search service first (research/keyed-search.ts), then with no key Bing's news
 * feed and Google News, for the past day, week (the default) or month, or a day range, and only from `sites` when
 * given; each with its link, publisher and date, newest first. ResearchError when none answered.
 */
export async function newsSearch(
  query: string,
  options: { signal?: AbortSignal; market?: string | null; limit?: number } & SearchFilters = {},
): Promise<{ hits: SearchHit[]; engine: "bing_news" | "google_news" | "google_news_top" | KeyedEngine; note?: string; failed?: string[] }> {
  const ranged = Boolean(options.after || options.before);
  const freshness = options.freshness ?? "week";
  const market = searchMarket(options.market);
  const limit = options.limit ?? 10;
  const filters: SearchFilters = { freshness: options.freshness, after: options.after, before: options.before, sites: options.sites, ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  const wide = engineDays(filters);
  const deadline = keyedDeadline();
  // A day range is checked on each story's day in the owner's zone; else the past day, week or month.
  const keep = (hits: SearchHit[]) => freshFirst(hits.filter((hit) => fits(hit, filters)), ranged ? null : freshness, limit);
  const failures: string[] = [];
  const failed: string[] = [];
  const withFailures = <T extends object>(found: T) => (failed.length ? { ...found, failed } : found);
  let answered: "bing_news" | "google_news" | KeyedEngine | null = null;
  for (const engine of keyedEngines()) {
    if (Date.now() >= deadline) break;
    try {
      const hits = keep(await keyedSearch(engine, query, { ...wide, freshness: ranged ? undefined : freshness, market, news: true, signal: options.signal, deadline }));
      if (hits.length) return withFailures({ hits, engine });
      answered ??= engine;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      failed.push(keyedFailure(engine, error));
    }
  }
  // "The biggest tech news today": a word search finds stories that use the words, not the day's main ones. Google
  // News's top stories for the topic come first, then the word search's that it does not have. Not for sites, which
  // the top stories do not keep to, nor for a day range that ends before today in the owner's zone (they are today's);
  // a range that reaches today ("today, 30 November") keeps them to its days.
  const nowRange = ranged && (!options.before || options.before >= dayIn(new Date().toISOString(), filters.timeZone));
  const topic = (ranged && !nowRange) || options.sites?.length ? null : headlineTopic(query);
  let top: SearchHit[] = [];
  if (topic) {
    const since = Date.now() - FRESH_MS[freshness];
    const inTime = (hit: SearchHit) => (ranged ? fits(hit, filters) : !hit.published || Date.parse(hit.published) >= since);
    // For technology, Techmeme's front page too: its editors' choice of the day's main stories, first.
    const [curated, google] = await Promise.all([
      topic.id === "TECHNOLOGY" ? techmemeStories(options.signal).catch((error: unknown) => (options.signal?.aborted ? Promise.reject(error) : [])) : Promise.resolve([] as SearchHit[]),
      googleTopStories(topic.id, market, options.signal).catch((error: unknown) => (options.signal?.aborted ? Promise.reject(error) : [])),
    ]);
    top = [...curated.filter(inTime).slice(0, 10), ...google.filter(inTime).slice(0, 8)];
  }
  // The top stories, those more outlets carry first (a major one counting twice): Google's coverage of each, and the
  // word search's same story folded in (its outlets added, not listed again).
  // The day's main stories come first (`big`): on a curated list (Techmeme), or carried by two or more major outlets.
  // A top story only minor outlets carry (a leak on one gadget site, a hobby port) comes after them (finding 5).
  const isBig = (story: Story) => !ROUNDUP.test(story.hits[0]!.title) && (story.hits.some((hit) => hit.featured) || story.outlets.filter(majorName).length >= 2);
  let bigCount = 0;
  const withTop = (hits: SearchHit[]) => {
    const topStories = stories(top);
    const rest: SearchHit[] = [];
    for (const hit of hits) {
      const story = storyOf(topStories, hit);
      if (story) addOutlets(story.outlets, hit.outlets?.length ? hit.outlets : [outletOf(hit)]);
      else rest.push(hit);
    }
    const big = topStories.filter(isBig);
    bigCount = big.length;
    const featuredOf = (story: Story) => story.hits.find((hit) => hit.featured)?.featured;
    const lead = byCoverage(big).map((hit) => {
      const story = big.find((row) => row.hits.some((seen) => seen.url === hit.url))!;
      const featured = featuredOf(story);
      return { ...hit, big: true, ...(featured ? { featured } : {}) };
    });
    return [...lead, ...byCoverage(topStories.filter((story) => !isBig(story))), ...rest].slice(0, Math.max(limit, topStories.length + 3));
  };
  const topCount = stories(top).length;
  const topSources = top.some((hit) => hit.featured) ? "Techmeme's front page and Google News's top stories" : "Google News's top stories";
  const topNote = () =>
    topic && top.length
      ? `The first ${topCount} are ${topSources} for ${topic.name} now. The first ${bigCount} (big: true) are the day's main stories: on Techmeme (featured) or carried by two or more major outlets, those more outlets carry first (outlets: who carries each). Pick "the biggest" from these only${bigCount < 3 ? `; there are only ${bigCount}, so say the rest are smaller` : ""}; the top stories after them are carried by smaller outlets. Give each story's date (its published date here when the article shows none) and its original publisher (Google News links open through Google News, the publisher beside each).`
      : "";
  const asked = withSites(query, options.sites);
  if (top.length >= 3) {
    let rest: SearchHit[] = [];
    try {
      rest = keep(await bingNews(asked, market, ranged ? null : freshness, options.signal));
    } catch (error) {
      if (options.signal?.aborted) throw error;
    }
    const hits = withTop(rest);
    return withFailures({ hits, engine: "google_news_top" as const, note: topNote() });
  }
  try {
    const hits = keep(await bingNews(asked, market, ranged ? null : freshness, options.signal));
    if (hits.length) {
      const ranked = withTop(hits);
      const note = topNote();
      return withFailures({ hits: ranked, engine: "bing_news" as const, ...(note ? { note } : {}) });
    }
    answered ??= "bing_news";
  } catch (error) {
    if (options.signal?.aborted) throw error;
    failures.push(error instanceof Error ? error.message : String(error));
  }
  try {
    const hits = keep(await googleNews(asked, market, ranged ? { after: wide.after, before: wide.before } : freshness, options.signal));
    if (hits.length) {
      const ranked = withTop(hits);
      const note = topNote();
      return withFailures({ hits: ranked, engine: "google_news" as const, note: `${note ? `${note} ` : ""}Google News links open each story through Google News; the publisher's site is beside each one.` });
    }
    answered ??= "google_news";
  } catch (error) {
    if (options.signal?.aborted) throw error;
    failures.push(error instanceof Error ? error.message : String(error));
  }
  if (answered) return withFailures({ hits: [], engine: answered });
  throw new ResearchError(`News search is unavailable: ${[...failed, ...failures].join(" ")}`);
}

export async function fetchUrl(url: string, signal?: AbortSignal): Promise<{ url: string; title: string; text: string; truncated: boolean }> {
  const page = await get(url, signal);
  let text = page.text;
  let title = "";
  if (page.type.includes("html") || /<html/i.test(text.slice(0, 500))) {
    title = strip(text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    text = text
      .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article|br)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n");
    text = decode(text.replace(/<[^>]+>/g, " "))
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }
  const limit = 14_000;
  return { url: page.url, title, text: text.slice(0, limit), truncated: text.length > limit };
}
