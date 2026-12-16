/**
 * Web search on a server's own search service (docs/11 §Reading the web): Brave Search (`BRAVE_SEARCH_API_KEY`),
 * Tavily (`TAVILY_API_KEY`) or the operator's own SearXNG (`SEARXNG_URL`), tried in that order before the free
 * search (workspace/research.ts `webSearchFrom`, `newsSearch`). Each returns the same results as the free search:
 * title, link, snippet and, when the service dates it, the day.
 *
 * A key goes only to its own service, in a request header, and to nothing else: never into an address, a result,
 * an error, a log or an agent's environment (subscriptions/detect.ts `NOT_FOR_AGENTS`). What fails says which
 * service and its status, so the free search answers and the operator can tell why.
 */
import { RESEARCH_UA, researchFetch, ResearchError } from "./http.js";
import type { Freshness, SearchHit } from "../workspace/research.js";

export type KeyedEngine = "brave" | "tavily" | "searxng";

/** What a search keeps to: a time (freshness, or days on or after `after` and on or before `before`) and sites. */
export interface SearchFilters {
  freshness?: Freshness;
  /** YYYY-MM-DD, both inclusive. */
  after?: string;
  before?: string;
  /** Bare domains (nodejs.org): their subdomains count too. */
  sites?: string[];
  /** The owner's time zone: `after` and `before` are their days. */
  timeZone?: string;
}

export interface KeyedOptions extends SearchFilters {
  market?: string | null;
  news?: boolean;
  signal?: AbortSignal;
  /** When every keyed service of this search must have answered (`keyedDeadline`). */
  deadline?: number;
}

const TIMEOUT_MS = 15_000;
const COUNT = 10;
/** All keyed services of one search together: past this, the free search answers. */
const BUDGET_MS = 20_000;
let budgetMs = BUDGET_MS;
/** A service that refused its key rests 10 minutes; one over its limit, 2. */
const QUIET_MS = { refused: 10 * 60_000, limited: 2 * 60_000 };
const quietUntil = new Map<KeyedEngine, number>();
/** Most of an answer read: a search's JSON is far smaller. */
const MAX_BYTES = 2_000_000;

export function setKeyedBudgetForTests(ms: number | null): void {
  budgetMs = ms ?? BUDGET_MS;
}
export function resetKeyedSearchForTests(): void {
  quietUntil.clear();
  budgetMs = BUDGET_MS;
}
/** The deadline for one search's keyed services. */
export const keyedDeadline = (): number => Date.now() + budgetMs;

const within = (signal: AbortSignal | undefined, deadline?: number) => {
  const ms = Math.max(0, Math.min(TIMEOUT_MS, (deadline ?? Infinity) - Date.now()));
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
};
const today = () => new Date().toISOString().slice(0, 10);
/** Every keyed request: Ensemble's research name, JSON, and never a redirect (a key goes to its own service's address only). */
const keyedInit = (init: RequestInit & { headers?: Record<string, string> }, options: KeyedOptions): RequestInit => ({
  ...init,
  redirect: "error",
  headers: { Accept: "application/json", "User-Agent": RESEARCH_UA, ...init.headers },
  signal: within(options.signal, options.deadline),
});

/** The JSON of an answer, read up to MAX_BYTES. */
async function jsonWithin(response: Response, engine: KeyedEngine): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return JSON.parse((await response.text()) || "{}");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new ResearchError(`${NAMES[engine]} sent more than ${MAX_BYTES / 1_000_000} MB.`);
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

/** The operator's SearXNG, as its search address, or null: only an http(s) address the server's settings give. A user name and password in it go in a header, never in the address. */
function searxngBase(env: NodeJS.ProcessEnv): { url: URL; auth: string | null } | null {
  const raw = env.SEARXNG_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const auth = url.username || url.password ? `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64")}` : null;
    url.username = "";
    url.password = "";
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/search`;
    url.search = "";
    url.hash = "";
    return { url, auth };
  } catch {
    return null;
  }
}

/** The search services this server has, in the order they are tried. */
export function keyedEngines(env: NodeJS.ProcessEnv = process.env): KeyedEngine[] {
  const engines: KeyedEngine[] = [];
  if (env.BRAVE_SEARCH_API_KEY?.trim()) engines.push("brave");
  if (env.TAVILY_API_KEY?.trim()) engines.push("tavily");
  if (searxngBase(env)) engines.push("searxng");
  // One that refused its key or is over its limit rests a while: it is not asked again on every search.
  return engines.filter((engine) => (quietUntil.get(engine) ?? 0) <= Date.now());
}

const NAMES: Record<KeyedEngine, string> = { brave: "Brave Search", tavily: "Tavily", searxng: "SearXNG" };

/** Why a service did not answer, in words that name it and its status but never the key. */
function refused(engine: KeyedEngine, status: number): ResearchError {
  const name = NAMES[engine];
  if (status === 401 || status === 403) {
    quietUntil.set(engine, Date.now() + QUIET_MS.refused);
    // A SearXNG answers 403 to a JSON search when its settings do not allow that format.
    if (engine === "searxng" && status === 403) return new ResearchError("SearXNG refused the search (403): allow its JSON format (`json` under `search: formats:` in its settings.yml), or check its password.");
    return new ResearchError(`${name} refused its key (${status}).`);
  }
  if (status === 429 || status === 432) {
    quietUntil.set(engine, Date.now() + QUIET_MS.limited);
    return new ResearchError(`${name} is over its limit (${status}).`);
  }
  return new ResearchError(`${name} answered ${status}.`);
}

const text = (value: unknown) =>
  typeof value === "string"
    ? value
        .replace(/<[^>]+>/g, "")
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim()
    : "";
const dated = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(value) ? `${value}Z` : value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
};
const httpLink = (value: unknown) => (typeof value === "string" && /^https?:\/\//i.test(value) && value.length <= 2_000 ? value : null);
const titleOf = (value: unknown, link: string) => (text(value) || link).slice(0, 300);
const snippetOf = (value: unknown) => text(value).slice(0, 500);

/** `query site:a` or `query (site:a OR site:b)`. */
export function withSites(query: string, sites?: string[]): string {
  if (!sites?.length) return query;
  const terms = sites.map((site) => `site:${site}`);
  return `${query} ${terms.length === 1 ? terms[0] : `(${terms.join(" OR ")})`}`;
}

const BRAVE_FRESH: Record<Freshness, string> = { day: "pd", week: "pw", month: "pm" };

async function brave(query: string, options: KeyedOptions, key: string): Promise<SearchHit[]> {
  const url = new URL(options.news ? "https://api.search.brave.com/res/v1/news/search" : "https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", withSites(query, options.sites));
  url.searchParams.set("count", String(COUNT));
  const country = options.market?.split("-")[1];
  if (country) url.searchParams.set("country", country);
  if (options.after || options.before) url.searchParams.set("freshness", `${options.after ?? "1970-01-01"}to${options.before ?? today()}`);
  else if (options.freshness) url.searchParams.set("freshness", BRAVE_FRESH[options.freshness]);
  const response = await researchFetch(url, keyedInit({ headers: { "X-Subscription-Token": key } }, options));
  if (!response.ok) throw refused("brave", response.status);
  const body = (await jsonWithin(response, "brave")) as { web?: { results?: unknown[] }; results?: unknown[] };
  const rows = (options.news ? body.results : body.web?.results) ?? [];
  const hits: SearchHit[] = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const link = httpLink(row.url);
    if (!link) continue;
    const published = dated(row.page_age);
    const source = text((row.meta_url as { hostname?: unknown } | undefined)?.hostname);
    hits.push({ title: titleOf(row.title, link), url: link, snippet: snippetOf(row.description), ...(published ? { published } : {}), ...(options.news && source ? { source: source.slice(0, 120) } : {}) });
  }
  return hits;
}

async function tavily(query: string, options: KeyedOptions, key: string): Promise<SearchHit[]> {
  const body: Record<string, unknown> = { query, max_results: COUNT, topic: options.news ? "news" : "general" };
  if (options.after) body.start_date = options.after;
  if (options.before) body.end_date = options.before;
  if (!options.after && !options.before && options.freshness) body.time_range = options.freshness;
  if (options.sites?.length) body.include_domains = options.sites;
  const response = await researchFetch("https://api.tavily.com/search", keyedInit({ method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) }, options));
  if (!response.ok) throw refused("tavily", response.status);
  const reply = (await jsonWithin(response, "tavily")) as { results?: unknown[] };
  const hits: SearchHit[] = [];
  for (const row of (reply.results ?? []) as Array<Record<string, unknown>>) {
    const link = httpLink(row.url);
    if (!link) continue;
    const published = dated(row.published_date);
    hits.push({ title: titleOf(row.title, link), url: link, snippet: snippetOf(row.content), ...(published ? { published } : {}) });
  }
  return hits;
}

/** SearXNG's coarse time range: the smallest that holds the days asked (they are checked again after). */
function searxngRange(options: KeyedOptions): string | null {
  if (options.after) {
    const days = (Date.now() - Date.parse(`${options.after}T00:00:00Z`)) / 86_400_000;
    return days <= 1 ? "day" : days <= 7 ? "week" : days <= 31 ? "month" : days <= 366 ? "year" : null;
  }
  return options.freshness ?? null;
}

async function searxng(query: string, options: KeyedOptions, base: { url: URL; auth: string | null }): Promise<SearchHit[]> {
  const url = new URL(base.url);
  url.searchParams.set("q", withSites(query, options.sites));
  url.searchParams.set("format", "json");
  if (options.news) url.searchParams.set("categories", "news");
  const range = searxngRange(options);
  if (range) url.searchParams.set("time_range", range);
  const language = options.market?.split("-")[0];
  if (language) url.searchParams.set("language", language);
  const response = await researchFetch(url, keyedInit({ headers: base.auth ? { Authorization: base.auth } : {} }, options));
  if (!response.ok) throw refused("searxng", response.status);
  const reply = (await jsonWithin(response, "searxng")) as { results?: unknown[] };
  const hits: SearchHit[] = [];
  for (const row of (reply.results ?? []) as Array<Record<string, unknown>>) {
    const link = httpLink(row.url);
    if (!link || hits.some((hit) => hit.url === link)) continue;
    const published = dated(row.publishedDate);
    hits.push({ title: titleOf(row.title, link), url: link, snippet: snippetOf(row.content), ...(published ? { published } : {}) });
    if (hits.length >= COUNT) break;
  }
  return hits;
}

/** One keyed service's results (filters applied by it; the caller checks them again). */
export async function keyedSearch(engine: KeyedEngine, query: string, options: KeyedOptions, env: NodeJS.ProcessEnv = process.env): Promise<SearchHit[]> {
  if (engine === "brave") return brave(query, options, env.BRAVE_SEARCH_API_KEY!.trim());
  if (engine === "tavily") return tavily(query, options, env.TAVILY_API_KEY!.trim());
  return searxng(query, options, searxngBase(env)!);
}

/** What a failed keyed search says: the service's own words above, or that it could not be reached. */
export function keyedFailure(engine: KeyedEngine, error: unknown): string {
  if (error instanceof ResearchError) return error.message;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return `${NAMES[engine]} did not answer in time.`;
  return `${NAMES[engine]} could not be reached.`;
}
