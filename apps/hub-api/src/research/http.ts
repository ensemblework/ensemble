/**
 * Requests for the research tools (papers, their code, repositories, quotes, news). They go only to the public
 * services in `HOSTS`, over https, so nothing a model writes chooses where a request goes: its words end up in a
 * path or a query string, encoded. The server's address is shared by everyone on it, so the APIs are asked as
 * Ensemble-Research with its address, at each service's own pace (`PACE`: arXiv one request every 3 seconds,
 * Semantic Scholar about one a second, for every call on the server), and answers are kept a while (`KEEP`).
 * Each try has a time limit; a busy (5xx, 429) or silent service gets one more try, after its Retry-After when
 * that is at most 3 seconds (a longer one is not waited for); what fails says what to do next. A server
 * `GITHUB_TOKEN` raises GitHub's limit and goes to its API only. Tests answer the requests themselves
 * (`setResearchFetchForTests`).
 */

export class ResearchError extends Error {}

/**
 * The GitHub token configured for Ensemble: `ENSEMBLE_GITHUB_TOKEN`, or on the server its `GITHUB_TOKEN`. On the owner's
 * computer (`ENSEMBLE_DESKTOP=1`) a `GITHUB_TOKEN` in their shell is theirs for other tools and is never sent.
 */
export function githubToken(): string | undefined {
  return process.env.ENSEMBLE_GITHUB_TOKEN?.trim() || (process.env.ENSEMBLE_DESKTOP === "1" ? undefined : process.env.GITHUB_TOKEN?.trim()) || undefined;
}

/** The services these tools call. A redirect elsewhere is refused. */
const HOSTS = new Set([
  "export.arxiv.org",
  "arxiv.org",
  "api.semanticscholar.org",
  "api.github.com",
  "raw.githubusercontent.com",
  "huggingface.co",
  "query1.finance.yahoo.com",
  "query2.finance.yahoo.com",
  "news.google.com",
  "www.bing.com",
  // The computer's keyless sources for web_search (browser/search/sources.ts): APIs made for programs.
  "hn.algolia.com",
  "api.stackexchange.com",
  "registry.npmjs.org",
  "pypi.org",
  "developer.mozilla.org",
  // Techmeme's feed (RSS, published for syndication): the day's main tech stories, for "the biggest tech news".
  "www.techmeme.com",
]);
/** Wikipedia in any language (`en.wikipedia.org`, `pt-br.wikipedia.org`): its search API. */
const WIKIPEDIA = /^[a-z]{2,3}(?:-[a-z]{2,4})?\.wikipedia\.org$/;

/** Answers past this are cut: a feed or an API page is far smaller. */
const MAX_BYTES = 4_000_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_MS = 1_000;
/** The longest Retry-After waited for; a service asking for more is not tried again in this call. */
const MAX_RETRY_AFTER_MS = 3_000;

/** How the research tools name themselves to the APIs. */
export const RESEARCH_UA = "Ensemble-Research/1 (+https://ensemblework.com)";
/** A desktop Chrome, only for sites that answer a bot-like client with less (Bing). */
export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Each service's pace, shared by its hosts and by every call on this server: the gap between two requests. */
const PACE: Record<string, { key: string; gapMs: number }> = {
  "export.arxiv.org": { key: "arXiv", gapMs: 3_000 },
  "arxiv.org": { key: "arXiv", gapMs: 3_000 },
  "api.semanticscholar.org": { key: "Semantic Scholar", gapMs: 1_100 },
  "hn.algolia.com": { key: "Hacker News", gapMs: 1_000 },
  // Stack Exchange's keyless quota is per address and day; it asks for no more than 30 requests a second.
  "api.stackexchange.com": { key: "Stack Exchange", gapMs: 1_000 },
  "developer.mozilla.org": { key: "MDN", gapMs: 1_000 },
};
/** A request that would wait longer than this for its turn is refused rather than queued. */
const MAX_QUEUE_MS = 20_000;

/** How long an answer is kept, by host and path: a repository an hour, papers a day; quotes and news never. */
function keepFor(url: URL): number {
  const hour = 3_600_000;
  if (url.hostname === "api.github.com" || url.hostname === "raw.githubusercontent.com") return hour;
  if (["export.arxiv.org", "arxiv.org", "api.semanticscholar.org", "huggingface.co"].includes(url.hostname)) return 24 * hour;
  return 0;
}
const KEEP_MAX_ENTRIES = 200;
const KEEP_MAX_CHARS = 500_000;

type Clock = { now: () => number; sleep: (ms: number, signal?: AbortSignal) => Promise<void> };
const realSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
const REAL_CLOCK: Clock = { now: () => Date.now(), sleep: realSleep };

let impl: typeof fetch = (input, init) => fetch(input, init);
let retryMs = DEFAULT_RETRY_MS;
let clock: Clock = REAL_CLOCK;
let pacing = true;
const nextSlot = new Map<string, number>();
const kept = new Map<string, { until: number; reply: ResearchReply }>();

/**
 * Tests answer every research and search request. `retryDelayMs` (0 by default there) is the wait before the
 * second try; `now` and `sleep` stand in for the clock; `pacing` (off by default there) keeps the services' pace.
 * The kept answers and the pace start afresh.
 */
export function setResearchFetchForTests(
  fn: typeof fetch | null,
  options: { retryDelayMs?: number; pacing?: boolean; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): void {
  impl = fn ?? ((input, init) => fetch(input, init));
  retryMs = fn ? (options.retryDelayMs ?? 0) : DEFAULT_RETRY_MS;
  pacing = fn ? (options.pacing ?? false) : true;
  clock = fn ? { now: options.now ?? (() => Date.now()), sleep: options.sleep ?? (() => Promise.resolve()) } : REAL_CLOCK;
  nextSlot.clear();
  kept.clear();
  seam += 1;
}

/** Bumped each time tests set the fetch, so answers kept elsewhere (workspace/research.ts) start afresh too. */
let seam = 0;
export const researchSeam = (): number => seam;

/** The fetch in use, for the web search's engines (workspace/research.ts), which share the test seam. */
export function researchFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  return impl(input, init);
}

export type ResearchReply = { status: number; text: string; headers: Headers; url: string };

export type ResearchRequest = {
  /** The service's name as people know it ("arXiv", "GitHub"), for errors. */
  service: string;
  accept?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** `browser` for a site that needs a browser's user agent (Bing). */
  userAgent?: "research" | "browser";
};

const allowed = (url: URL) => url.protocol === "https:" && (HOSTS.has(url.hostname) || WIKIPEDIA.test(url.hostname));

/** Waits for this service's turn; refuses when the queue is already longer than `MAX_QUEUE_MS`. */
async function paced(url: URL, service: string, signal?: AbortSignal): Promise<void> {
  // Wikimedia asks for one request at a time: about one a second here.
  const pace = pacing ? (PACE[url.hostname] ?? (WIKIPEDIA.test(url.hostname) ? { key: "Wikipedia", gapMs: 1_000 } : undefined)) : undefined;
  if (!pace) return;
  const now = clock.now();
  const at = Math.max(now, nextSlot.get(pace.key) ?? 0);
  if (at - now > MAX_QUEUE_MS) throw new ResearchError(`${service} is busy with other requests from this server (it takes one every ${pace.gapMs / 1000} seconds). Try again in a minute.`);
  nextSlot.set(pace.key, at + pace.gapMs);
  if (at > now) await clock.sleep(at - now, signal);
}

/** Retry-After in milliseconds (seconds or an HTTP date), or null. */
function retryAfterMs(reply: ResearchReply): number | null {
  const value = reply.headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - clock.now()) : null;
}

async function bodyOf(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    chunks.push(value);
    if (size > MAX_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** One try: redirects followed only to the services above, at most three, each at its service's pace. */
async function once(url: URL, request: ResearchRequest): Promise<ResearchReply> {
  let current = url;
  const timeout = AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  for (let hop = 0; hop < 4; hop += 1) {
    await paced(current, request.service, request.signal);
    // A token configured for Ensemble, only for GitHub's API; it never appears in an answer or a log line.
    const token = current.hostname === "api.github.com" ? githubToken() : undefined;
    const response = await impl(current, {
      headers: {
        "User-Agent": request.userAgent === "browser" ? BROWSER_UA : RESEARCH_UA,
        Accept: request.accept ?? "application/json",
        "Accept-Language": "en-US,en;q=0.9",
        ...request.headers,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: "manual",
      signal,
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      const next = new URL(location, current);
      if (!allowed(next)) throw new ResearchError(`${request.service} sent the request on to ${next.hostname}, which these tools do not call.`);
      current = next;
      continue;
    }
    return { status: response.status, text: await bodyOf(response), headers: response.headers, url: current.toString() };
  }
  throw new ResearchError(`${request.service} redirected too many times.`);
}

/**
 * A GET to one of the research services. Any answer comes back with its status (the caller says what a 404
 * means); a 5xx or 429, a time-out or a network failure is tried once more first (after a Retry-After of at most
 * 3 seconds; a longer one comes back as it is), and a time-out or network failure twice over is a ResearchError
 * that says so. A good answer from a service in `keepFor` is kept and given again while it is fresh.
 */
export async function researchGet(target: string | URL, request: ResearchRequest): Promise<ResearchReply> {
  const url = new URL(target);
  if (!allowed(url)) throw new ResearchError(`${url.hostname} is not one of the services the research tools call.`);
  const key = url.toString();
  const keep = keepFor(url);
  const hit = keep ? kept.get(key) : undefined;
  if (hit && hit.until > clock.now()) return hit.reply;
  let failure: unknown = null;
  let last: ResearchReply | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt) {
      const after = last ? retryAfterMs(last) : null;
      const pause = after !== null ? Math.max(after, retryMs) : retryMs;
      if (pause > 0) await clock.sleep(pause, request.signal);
    }
    if (request.signal?.aborted) throw request.signal.reason ?? new ResearchError("Stopped.");
    try {
      const reply = await once(url, request);
      if (reply.status >= 500 || reply.status === 429) {
        last = reply;
        const after = retryAfterMs(reply);
        // A service that asks for a long wait is not tried again now: the caller says how long.
        if (attempt === 0 && !(after !== null && after > MAX_RETRY_AFTER_MS)) continue;
        return reply;
      }
      if (keep && reply.status === 200 && reply.text.length <= KEEP_MAX_CHARS) {
        if (kept.size >= KEEP_MAX_ENTRIES) kept.delete(kept.keys().next().value!);
        kept.set(key, { until: clock.now() + keep, reply });
      }
      return reply;
    } catch (error) {
      if (request.signal?.aborted || error instanceof ResearchError) throw error;
      failure = error;
    }
  }
  if (last) return last;
  const timedOut = failure instanceof Error && (failure.name === "TimeoutError" || failure.name === "AbortError");
  throw new ResearchError(
    timedOut
      ? `${request.service} did not answer within ${Math.round((request.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)} seconds, twice. Try again in a minute.`
      : `${request.service} could not be reached, twice. Try again in a minute.`,
  );
}

/** Why a service refused, in words a model can act on. */
export function refusal(service: string, reply: ResearchReply, notFound = "has nothing at that address"): string {
  if (reply.status === 404) return `${service} ${notFound}.`;
  const after = retryAfterMs(reply);
  if (reply.status === 429 || ((reply.status === 503) && after !== null)) {
    if (after !== null && after > MAX_RETRY_AFTER_MS) return `${service} is limiting requests from this server and asks to wait ${Math.ceil(after / 1000)} seconds. Try again after that.`;
    if (reply.status === 429) return `${service} is limiting requests from this server right now (no account key is used). Try again in a minute.`;
  }
  if (reply.status >= 500) return `${service} is unavailable right now (it answered ${reply.status}, twice). Try again in a minute.`;
  return `${service} answered ${reply.status}.`;
}

/** The JSON of an answer that succeeded; a ResearchError otherwise. */
export function jsonOf<T>(service: string, reply: ResearchReply, notFound?: string): T {
  if (reply.status < 200 || reply.status >= 300) throw new ResearchError(refusal(service, reply, notFound));
  try {
    return JSON.parse(reply.text) as T;
  } catch {
    throw new ResearchError(`${service} answered with something that is not JSON.`);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HTML and XML entities as text. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** A field of an XML item as plain text: CDATA opened, entities decoded, markup dropped, spaces folded. */
export function xmlField(block: string, name: string): string {
  const raw = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block)?.[1] ?? "";
  return decodeEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"))
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}
