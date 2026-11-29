/**
 * Requests for the research tools (papers, their code, repositories, quotes, news). They go only to the public
 * services in `HOSTS`, over https, so nothing a model writes chooses where a request goes: its words end up in a
 * path or a query string, encoded. Each try has a time limit; a busy (5xx, 429) or silent service gets one more
 * try; what fails says what to do next. Tests answer the requests themselves (`setResearchFetchForTests`).
 */

export class ResearchError extends Error {}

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
]);

/** Answers past this are cut: a feed or an API page is far smaller. */
const MAX_BYTES = 4_000_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_MS = 1_000;

export const RESEARCH_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

let impl: typeof fetch = (input, init) => fetch(input, init);
let retryMs = DEFAULT_RETRY_MS;

/** Tests answer every research and search request; `retryDelayMs` (0 by default there) is the wait before the second try. */
export function setResearchFetchForTests(fn: typeof fetch | null, options: { retryDelayMs?: number } = {}): void {
  impl = fn ?? ((input, init) => fetch(input, init));
  retryMs = fn ? (options.retryDelayMs ?? 0) : DEFAULT_RETRY_MS;
}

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
};

const allowed = (url: URL) => url.protocol === "https:" && HOSTS.has(url.hostname);
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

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

/** One try: redirects followed only to the services above, at most three. */
async function once(url: URL, request: ResearchRequest): Promise<ResearchReply> {
  let current = url;
  const timeout = AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await impl(current, {
      headers: { "User-Agent": RESEARCH_UA, Accept: request.accept ?? "application/json", "Accept-Language": "en-US,en;q=0.9", ...request.headers },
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
 * means); a 5xx or 429, a time-out or a network failure is tried once more first, and a time-out or network
 * failure twice over is a ResearchError that says so.
 */
export async function researchGet(target: string | URL, request: ResearchRequest): Promise<ResearchReply> {
  const url = new URL(target);
  if (!allowed(url)) throw new ResearchError(`${url.hostname} is not one of the services the research tools call.`);
  let failure: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt) {
      // A 429's Retry-After when it is short; otherwise a moment.
      const after = Number(failure instanceof Object && "retryAfter" in failure ? (failure as { retryAfter: number }).retryAfter : NaN);
      await wait(Number.isFinite(after) && after > 0 && after <= 3 ? Math.max(after * 1000, retryMs) : retryMs, request.signal);
    }
    if (request.signal?.aborted) throw request.signal.reason ?? new ResearchError("Stopped.");
    try {
      const reply = await once(url, request);
      if ((reply.status >= 500 || reply.status === 429) && attempt === 0) {
        failure = { reply, retryAfter: Number(reply.headers.get("retry-after")) };
        continue;
      }
      return reply;
    } catch (error) {
      if (request.signal?.aborted || error instanceof ResearchError) throw error;
      failure = error;
    }
  }
  if (failure && typeof failure === "object" && "reply" in failure) return (failure as { reply: ResearchReply }).reply;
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
  if (reply.status === 429) return `${service} is limiting requests from this server right now (no account key is used). Try again in a minute.`;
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
