/**
 * `hub_read_web_page`: reads a public web page or PDF for the assistant, so an answer can rest on the
 * source itself rather than a search snippet. Fetched here with save-file.ts's guards (http(s) only,
 * every address and redirect checked against private networks, a size cap and a time limit), then read
 * like a node's browser_extract (browser/extract.ts: main content as Markdown, products and prices from
 * structured data). It runs no page script and signs in nowhere: pages built by scripts, or behind a
 * sign-in, are work for an Ensemble Node's browser on a paired computer.
 *
 * A server that is busy or slow (a time-out, 5xx, a dropped connection) is asked once more. A page the site
 * refuses (401, 403, 429, 451, 503), that is gone (404, 410) or that stays slow is read from the Internet
 * Archive's latest copy when it has one (archive.org's availability API, then the copy without its toolbar),
 * marked as such with its date, since prices, hours and stock may have changed since.
 */
import { z } from "zod";
import { extractHtml } from "../../browser/extract.js";
import { defineTool, toolOk, ToolBlockedError, type AnyHubTool } from "../types.js";
import { fetchPublicFile, probePublicLink, SaveFileError, type Probed } from "./save-file.js";
import { askComputerWeb, computerReadFailure, computerReadNotRead, webLocalOnly } from "./computer-web.js";
import { trustForIngested } from "../../bridge/text.js";

/** UTF-8, or UTF-16 when a byte order mark says so (as files/extract.ts decodeText). */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  return new TextDecoder("utf-8").decode(bytes);
}

const MAX_PAGE_BYTES = 10 * 1024 * 1024;
/** The first try, and the try after a busy or slow answer. */
const PAGE_TIMEOUT_MS = 15_000;
const RETRY_TIMEOUT_MS = 20_000;
const ARCHIVE_TIMEOUT_MS = 12_000;

const ARCHIVE = { api: "https://archive.org/wayback/available", web: "https://web.archive.org/web" };
let archive = ARCHIVE;

/** Points the Internet Archive's doors at a test server; null puts them back. */
export function setWebArchiveForTests(doors: { api: string; web: string } | null): void {
  archive = doors ?? ARCHIVE;
}

/** A failure worth one more try: the server was busy, slow or dropped the connection. */
const TRANSIENT = /took too long|stopped before it finished|could not be reached \((?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|EPIPE|socket hang up|UND_ERR\w*)|answered (?:408|425|500|502|503|504|520|521|522|523|524)\./i;
/** A page the site refuses to automated reads, or that is no longer there: the archive may have it. */
const REFUSED = /answered (?:401|403|429|451|503)\./;
const GONE = /answered (?:404|410)\./;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A link that may carry a signature, a session, a token or a private place (a query, a fragment, a user name): never sent to the archive. */
export function privateLink(raw: string): boolean {
  try {
    const url = new URL(raw);
    return Boolean(url.search || url.hash || url.username || url.password || raw.includes("#"));
  } catch {
    return true;
  }
}

/** A page a site gave the reader that holds next to nothing: its links, a bot page. */
const THIN_PAGE_CHARS = 400;

/**
 * A public page or PDF as the model reads it (hub_deep_research): its title, link and text about `focus`. Read under
 * Ensemble's own name (EnsembleReader) first; a browser's name only when the site requires one (it refuses the reader,
 * 401, 403 or 429, or gives it a near-empty page), a second later. Stopped when `signal` is.
 */
export async function readWebPage(url: string, focus?: string, options: { signal?: AbortSignal } = {}): Promise<{ url: string; title: string; text: string }> {
  // The page's main text, and the part about `focus` when that is another: a focus alone can pick a list of links.
  const both = async (fetched: Awaited<ReturnType<typeof fetchPage>>): Promise<PageReading> => {
    const whole = await readFetched(fetched);
    if (!focus || whole.part?.startsWith("PDF")) return whole;
    const focused = await readFetched(fetched, focus);
    return focused.text.trim() && !whole.text.includes(focused.text.trim()) ? { ...whole, text: `${whole.text}\n\n${focused.text}` } : whole;
  };
  const asBrowser = async () => {
    await pause(1_000);
    if (options.signal?.aborted) throw new Error("That page was not read in the time allowed.");
    return both(await fetchPage(url, { signal: options.signal }));
  };
  try {
    let page: PageReading;
    try {
      page = await both(await fetchPage(url, { signal: options.signal, reader: true }));
    } catch (error) {
      if (!(error instanceof SaveFileError) || !/answered (?:401|403|429)\./.test(error.message) || options.signal?.aborted) throw error;
      page = await asBrowser();
    }
    if (page.chars < THIN_PAGE_CHARS && !options.signal?.aborted) {
      const again = await asBrowser().catch(() => null);
      if (again && again.chars > page.chars) page = again;
    }
    return { url: page.url, title: page.title, text: page.text };
  } catch (error) {
    if (error instanceof SaveFileError) throw new Error(error.message.replace("That link", "That page"));
    throw error;
  }
}

/** The page, asked once more when the server was busy or slow (not after the caller stopped). */
async function fetchPage(url: string, options: { signal?: AbortSignal; reader?: boolean } = {}) {
  try {
    return await fetchPublicFile(url, MAX_PAGE_BYTES, undefined, PAGE_TIMEOUT_MS, true, options);
  } catch (error) {
    if (!(error instanceof SaveFileError) || !TRANSIENT.test(error.message) || options.signal?.aborted) throw error;
    await pause(700);
    return fetchPublicFile(url, MAX_PAGE_BYTES, undefined, RETRY_TIMEOUT_MS, true, options);
  }
}

/** The Internet Archive's latest copy of `url` without its toolbar, and its date; null when it has none. */
async function archivedCopy(url: string): Promise<{ fetched: Awaited<ReturnType<typeof fetchPublicFile>>; day: string } | null> {
  try {
    const answer = await fetchPublicFile(`${archive.api}?url=${encodeURIComponent(url)}`, 256 * 1024, undefined, ARCHIVE_TIMEOUT_MS);
    const closest = (JSON.parse(answer.bytes.toString("utf8")) as { archived_snapshots?: { closest?: { available?: boolean; status?: string; timestamp?: string } } }).archived_snapshots?.closest;
    if (!closest?.available || !/^\d{14}$/.test(closest.timestamp ?? "") || (closest.status && !closest.status.startsWith("2"))) return null;
    const stamp = closest.timestamp!;
    const fetched = await fetchPublicFile(`${archive.web}/${stamp}id_/${url}`, MAX_PAGE_BYTES, undefined, RETRY_TIMEOUT_MS, true);
    return { fetched: { ...fetched, url }, day: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}` };
  } catch {
    return null;
  }
}
/** The page text sent to the model; the loop cuts a result at 6,000 characters (agent.ts), so this leaves room for the rest. */
export const PAGE_TEXT_CHARS = 4_500;
const MAX_PRODUCTS = 8;

export type PageReading = {
  title: string;
  url: string;
  text: string;
  /** Characters of readable text on the page, before cutting. */
  chars: number;
  truncated: boolean;
  part?: string;
  products?: Array<Record<string, unknown>>;
  note?: string;
  /** Read from the Internet Archive's copy (of `archivedAt`), not the site itself. */
  source?: "web-archive";
  archivedAt?: string;
};

/** What a fetched page or file says, as the model reads it. */
export async function readFetched(fetched: { bytes: Buffer; url: string; contentType: string }, focus?: string): Promise<PageReading> {
  const { bytes, url, contentType } = fetched;
  const pdf = contentType === "application/pdf" || bytes.subarray(0, 1024).toString("latin1").includes("%PDF-");
  if (pdf) {
    // Loaded only for a PDF: the file reader brings the database client with it.
    const { binaryText } = await import("../../files/extract.js");
    const read = await binaryText("pdf", bytes);
    if (!read.text.trim()) return { title: "", url, text: "", chars: 0, truncated: false, note: read.warnings[0] ?? "This PDF has no text to read (it may be scanned)." };
    const text = read.text.slice(0, PAGE_TEXT_CHARS);
    return { title: "", url, text, chars: read.text.length, truncated: read.text.length > text.length, part: `PDF, ${read.pageCount ?? "?"} pages` };
  }
  const raw = decodeText(bytes);
  const html = /html|xml/.test(contentType) || /^\s*</.test(raw.slice(0, 200));
  if (!html) {
    const text = raw.slice(0, PAGE_TEXT_CHARS);
    return { title: "", url, text, chars: raw.length, truncated: raw.length > text.length };
  }
  const page = extractHtml(raw, { url, maxChars: PAGE_TEXT_CHARS, ...(focus ? { focus } : {}) });
  const products = page.products.slice(0, MAX_PRODUCTS).map((product) => Object.fromEntries(Object.entries(product).filter(([, value]) => value !== null && value !== undefined)));
  const thin = page.chars < 300;
  return {
    title: page.title,
    url,
    text: page.markdown,
    chars: page.chars,
    truncated: page.truncated,
    part: page.part,
    ...(products.length ? { products } : {}),
    ...(thin
      ? { note: "Little text came back: the page is probably built by scripts or behind a sign-in. Try another source from the search, or say it could not be read." }
      : page.truncated
        ? { note: `Only the start of the page is shown (${PAGE_TEXT_CHARS} of ${page.chars} characters). To read another part, call again with focus: words that name it.` }
        : {}),
  };
}

/** One link's check (hub_check_links). `ok`: it works and looks like the page meant. */
type LinkVerdict = "works" | "maybe" | "broken" | "refuses automated reads" | "did not answer" | "not opened" | "not checked";
type LinkCheck = { url: string; ok: boolean; status: number | null; verdict: LinkVerdict; finalUrl?: string; title?: string; note?: string };

/** The most a link check reads, and only from a server that does not answer HEAD. */
export const LINK_READ_BYTES = 256 * 1024;
/** The whole batch, and one link, at most. */
const LINK_TIMES = { batchMs: 30_000, linkMs: 10_000 };
let linkTimes = LINK_TIMES;
/** Less time than this left: a link is not started, nor asked again. */
const LEAST_MS = 100;

export function setLinkCheckTimesForTests(times: { batchMs: number; linkMs: number } | null): void {
  linkTimes = times ?? LINK_TIMES;
}

/** Path words that make a link an action rather than a page: opening it may unsubscribe, confirm, verify or activate something. */
const ACTION_VERBS = new Set(["unsubscribe", "unsub", "optout", "resubscribe", "confirm", "verify", "activate", "approve", "decline", "revoke", "magiclink", "onetime", "otp"]);
const ACTION_PAIRS: Array<[string, string]> = [["opt", "out"], ["one", "time"], ["magic", "link"], ["reset", "password"], ["password", "reset"], ["accept", "invite"], ["accept", "invitation"]];
/** Query parameters that carry a token, a code or an action. */
const TOKEN_PARAM = /^(?:token|.*[_-]token|otp|code|key|sig|signature|.*[_-]signature|nonce|ticket|hash|oobcode|magic|invite|invitation|confirm|confirmation|verify|verification|unsubscribe|reset|auth)$/i;
/** A verify or confirm word, alone or with what it verifies (emailVerification, confirm-account), is an action. */
const ACTION_WORD = /^(?:verif(?:y|ication|ications)|confirm(?:ation|ations)?|unsubscribe|unsub|activat(?:e|ion)|magiclink|optout|otp|onetime)$/;
const ACTION_OBJECTS = new Set(["email", "e", "mail", "account", "subscription", "signup", "registration", "user", "address", "your", "login", "phone", "device", "identity", "code", "link"]);
/** A path part after one of these that is an opaque string is a token. */
const TOKEN_BEFORE = new Set(["t", "token", "tokens", "auth", "magic", "magic-link", "magiclink", "verify", "confirm", "reset", "invite", "invites", "invitation", "invitations", "unsubscribe", "activate", "activation", "otp", "login", "signin", "sign-in"]);
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/;
/** A random-looking string: 32 or more letters and digits in both cases (a git commit's lowercase hex is not one). */
const opaque = (value: string) => value.length >= 32 && /^[A-Za-z0-9_-]+$/.test(value) && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);
const ONE_TIME_NOTE = "Not opened: looks like a one-time link (unsubscribe, confirm, verify, a sign-in or an invite): opening it could act on it.";
const ONE_TIME_HOP = "Not opened: looks like a one-time link (it redirects to one), so it was not followed there.";

/** A link that may act when opened: an unsubscribe, confirm, verify, magic sign-in or invite link, or one that carries a token. */
export function oneTimeLink(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (JWT.test(raw)) return true;
  const segments = url.pathname.split("/").filter(Boolean).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
  const invite = (segment: string) => /^invit(?:e|es|ation|ations)$/i.test(segment);
  for (const [index, segment] of segments.entries()) {
    // Words as written, camelCase too (ConfirmSubscription, emailVerification).
    const words = segment.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[-_.\s]+/).filter(Boolean);
    const lower = segment.toLowerCase();
    if (ACTION_VERBS.has(words[0] ?? "") || ACTION_VERBS.has(words.join(""))) return true;
    if (words.some((word, at) => ACTION_PAIRS.some(([a, b]) => word === a && words[at + 1] === b))) return true;
    if (words.length <= 3 && words.some((word) => ACTION_WORD.test(word)) && words.every((word) => ACTION_WORD.test(word) || ACTION_OBJECTS.has(word))) return true;
    // A magic sign-in (/auth/magic?t=…), an invitation answered (/invitations/<id>/accept) or opened with its query.
    if (lower === "magic" && ((index > 0 && /^(?:auth|login|signin|sign-in|account|session)$/i.test(segments[index - 1]!)) || url.search)) return true;
    if (/^(?:accept|decline|join)$/.test(lower) && segments.slice(0, index).some(invite)) return true;
    if (invite(segment) && index === segments.length - 1 && url.search) return true;
    if (index > 0 && TOKEN_BEFORE.has(segments[index - 1]!.toLowerCase()) && opaque(segment)) return true;
  }
  for (const [name, value] of url.searchParams) if (TOKEN_PARAM.test(name) || ACTION_VERBS.has(name.toLowerCase()) || opaque(value)) return true;
  return false;
}

/** The same address but for a trailing slash (and how the host is written). */
function sameAddress(a: string, b: string): boolean {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    const path = (url: URL) => url.pathname.replace(/\/+$/, "") || "/";
    return x.protocol === y.protocol && x.host.toLowerCase() === y.host.toLowerCase() && path(x) === path(y) && x.search === y.search;
  } catch {
    return a === b;
  }
}

const siteOf = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, "");
const SIGN_IN_PATH = /(?:^|\/)(?:log-?in|sign-?in|sign_in|auth|sso|oauth2?|authorize|session\/new)(?:$|[/.?])/i;
const SIGN_IN_HOST = /^(?:login|signin|accounts?|auth|sso|idp?)\./i;
const NOT_FOUND_TITLE = /\b(?:page not found|not found|404|no longer (?:available|exists)|does(?:n['’]t| not) exist|page (?:unavailable|missing))\b/i;
const PARKING_HOST = /(?:^|\.)(?:sedoparking\.com|sedo\.com|bodis\.com|parkingcrew\.net|above\.com|afternic\.com|dan\.com|hugedomains\.com|undeveloped\.com|domainmarket\.com|parklogic\.com|uniregistry\.com)$/i;
const PARKED_TEXT = /\b(?:this domain (?:name )?(?:is|may be) for sale|buy this domain|domain (?:is )?(?:parked|for sale)|parked (?:free|domain)|domain parking|inquire about this domain)\b/i;

function titleOf(bytes: Buffer): string | undefined {
  return /<title[^>]*>([^<]{1,300})<\/title>/i.exec(bytes.subarray(0, 64 * 1024).toString("utf8"))?.[1]?.replace(/\s+/g, " ").trim() || undefined;
}

/**
 * Why a link that answered may not be the page meant: it ends on another site, the site's home page or a
 * sign-in page; it is nearly empty or its title says not found; or the domain is parked. Each is one note.
 */
export function linkDoubts(original: string, probed: { url: string; contentType?: string; length?: number | null; bytes?: Buffer | null; cut?: boolean }): string[] {
  let from: URL;
  let to: URL;
  try {
    from = new URL(original);
    to = new URL(probed.url);
  } catch {
    return [];
  }
  const doubts: string[] = [];
  const head = probed.bytes ? probed.bytes.subarray(0, 64 * 1024).toString("utf8") : "";
  const parked = (siteOf(to) !== siteOf(from) && (PARKING_HOST.test(to.hostname) || new RegExp(`^ww\\d+\\.${siteOf(from).replace(/\./g, "\\.")}$`, "i").test(to.hostname))) || PARKED_TEXT.test(head);
  if (parked) doubts.push("It looks like a parked domain (for sale), not the page meant.");
  else if (siteOf(to) !== siteOf(from)) doubts.push(`It ends on another site (${to.hostname}), not ${from.hostname}: check it is the page meant.`);
  else if (to.pathname === "/" && !to.search && from.pathname !== "/") doubts.push("It ends on the site's home page, not the page linked: the page may have moved or been removed.");
  const signIn = (url: URL) => SIGN_IN_PATH.test(url.pathname) || SIGN_IN_HOST.test(url.hostname);
  if (!signIn(from) && (signIn(to) || /<input[^>]+type=["']?password/i.test(head))) doubts.push("It ends on a sign-in page: the page needs an account, so what it shows could not be checked.");
  const html = /html/.test(probed.contentType ?? "") || /^\s*</.test(head.slice(0, 200));
  const size = probed.bytes && !probed.cut ? probed.bytes.byteLength : probed.length && probed.length > 0 ? probed.length : null;
  if (html && size !== null && size < 512) doubts.push(`The page is nearly empty (${size} bytes): it may be built by scripts, or an error page.`);
  const title = probed.bytes ? titleOf(probed.bytes) : undefined;
  if (title && NOT_FOUND_TITLE.test(title)) doubts.push(`Its title (“${title}”) says the page was not found.`);
  return doubts;
}

/**
 * Whether a link answers with the page meant, said so a reviewer can act on it. It is asked with HEAD (a
 * GET of at most 256 KB only when the server refuses HEAD with 405 or 501), and never opened when it looks
 * one-time, nor followed to a redirect that does; every request stops by the batch's `deadline`.
 */
async function checkLink(url: string, deadline: number): Promise<LinkCheck> {
  if (oneTimeLink(url)) return { url, ok: false, status: null, verdict: "not opened", note: ONE_TIME_NOTE };
  const refuseRedirect = (next: string) => (oneTimeLink(next) ? ONE_TIME_HOP : null);
  const timeLeft = () => Math.min(linkTimes.linkMs, deadline - Date.now());
  for (let attempt = 1; ; attempt += 1) {
    if (timeLeft() < LEAST_MS) return { url, ok: false, status: null, verdict: "not checked", note: `Not checked: the check reached its time limit (${Math.round(linkTimes.batchMs / 1000)} s for all the links).` };
    try {
      let probed: Probed;
      try {
        probed = await probePublicLink(url, "HEAD", { timeoutMs: timeLeft(), refuseRedirect });
      } catch (error) {
        if (!(error instanceof SaveFileError) || !/answered (?:405|501)\./.test(error.message)) throw error;
        probed = await probePublicLink(url, "GET", { timeoutMs: Math.max(LEAST_MS, timeLeft()), maxBytes: LINK_READ_BYTES, refuseRedirect });
      }
      const doubts = linkDoubts(url, probed);
      const title = probed.bytes ? titleOf(probed.bytes) : undefined;
      return {
        url,
        ok: !doubts.length,
        status: probed.status,
        verdict: doubts.length ? "maybe" : "works",
        ...(sameAddress(url, probed.url) ? {} : { finalUrl: probed.url }),
        ...(title ? { title } : {}),
        ...(doubts.length ? { note: doubts.join(" ") } : {}),
      };
    } catch (error) {
      if (!(error instanceof SaveFileError)) return { url, ok: false, status: null, verdict: "not checked", note: "It could not be checked." };
      if (error.message === ONE_TIME_HOP) return { url, ok: false, status: null, verdict: "not opened", note: ONE_TIME_HOP };
      const status = Number(/answered (\d{3})/.exec(error.message)?.[1] ?? "") || null;
      if (TRANSIENT.test(error.message) && attempt === 1 && deadline - Date.now() > 500 + LEAST_MS) {
        await pause(500);
        continue;
      }
      if (status && GONE.test(error.message)) return { url, ok: false, status, verdict: "broken", note: `It answered ${status}: the page is not there.` };
      if (status && REFUSED.test(error.message)) return { url, ok: false, status, verdict: "refuses automated reads", note: "The site refuses automated reads; it may work in a browser." };
      if (TRANSIENT.test(error.message)) return { url, ok: false, status, verdict: "did not answer", note: error.message.replace("That link", "It") };
      if (status) return { url, ok: false, status, verdict: "broken", note: `It answered ${status}.` };
      return { url, ok: false, status: null, verdict: "not checked", note: error.message.replace("That link", "It") };
    }
  }
}

/** Runs `work` over `items`, `limit` at a time, keeping their order. */
async function eachLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let index = next++; index < items.length; index = next++) out[index] = await work(items[index]!);
  }));
  return out;
}

export const webPageTools: AnyHubTool[] = [
  defineTool({
    name: "hub_read_web_page",
    area: "context",
    description:
      "Read a public web page or PDF by its link: its main text as Markdown, and the products and prices it publishes. " +
      "Use it after hub_web_search to read the source itself before you answer (versions, dates, prices, specs, what a page says), or on a link the person gave. " +
      "focus: a few words naming the part you need (\"release schedule\", \"specifications\", \"pricing\"). " +
      "It cannot sign in, click or run the page's scripts; a page that comes back nearly empty needs another source. " +
      "A site that refuses automated reads: read it live with browser_extract when you have the browser; archive: true reads the Internet Archive's dated copy only when the live page cannot be read.",
    input: z.object({
      url: z.string().min(8).max(2000).describe("The page's full http(s) link, from search results or the person."),
      focus: z.string().max(120).optional().describe("Words naming the part of the page to read."),
      archive: z.boolean().optional().describe("true: the live page could not be read (browser_extract too), so read the Internet Archive's latest copy, with its date."),
    }),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      // The person's own computer first: its web_read (fetch, else its browser), free (computer-web.ts).
      if (!(input as { archive?: boolean }).archive) {
        const answer = await askComputerWeb(ctx, "web_read", { url: (input as { url: string }).url, ...((input as { focus?: string }).focus ? { focus: (input as { focus?: string }).focus } : {}) });
        const page = ((answer?.result.pages as Array<Record<string, unknown>> | undefined) ?? [])[0];
        if (answer && page) {
          return toolOk(`Read “${String(page.title || page.landed)}” on ${answer.computer} (${String(page.via)}).`, { url: page.landed, title: page.title, text: page.markdown, truncated: page.truncated, chars: page.chars, metadata: page.metadata, provider: "computer", ...trustForIngested("web") });
        }
        // The computer answered without the page: its reason is final, and an owner's refusal is never read here instead.
        if (answer) {
          const told = computerReadNotRead(answer.computer, computerReadFailure(answer.result));
          throw new ToolBlockedError(told.message, told.remedy);
        }
        if (webLocalOnly()) return toolOk("No computer of yours answered, and this run keeps page reads to the computer.", { provider: "unavailable" });
      }
      let fetched;
      try {
        fetched = await fetchPage(input.url);
      } catch (error) {
        if (!(error instanceof SaveFileError)) throw error;
        const message = error.message.replace("That link", "That page");
        const refused = REFUSED.test(error.message);
        const gone = GONE.test(error.message);
        const archivable = !privateLink(input.url);
        // With the computer's browser, a page the site keeps from scripts (or that did not answer) is read live there first:
        // the archive's copy may be weeks old, and the official page beats any third-party guide.
        if (ctx?.liveBrowser && (refused || TRANSIENT.test(error.message)) && !input.archive) {
          throw new ToolBlockedError(
            message,
            `Read the live page with browser_extract {url: ${JSON.stringify(input.url)}${input.focus ? `, focus: ${JSON.stringify(input.focus)}` : ""}}: the computer's browser renders it as a person sees it. Cite the official page; a third-party page only alongside it, never instead. Only if the live page cannot be read either, call hub_read_web_page again with archive: true for the Internet Archive's dated copy; never when the browser says your owner does not want the site captured: then do not read it at all.`,
          );
        }
        const copy = (refused || gone || TRANSIENT.test(error.message)) && archivable ? await archivedCopy(input.url) : null;
        if (copy) {
          const why = refused ? `The site refused automated reads (${/answered (\d{3})/.exec(error.message)?.[1]})` : gone ? "The page is no longer at that address" : "The site did not answer in time";
          const page = await readFetched(copy.fetched, input.focus);
          const age = Math.max(0, Math.floor((Date.now() - Date.parse(`${copy.day}T00:00:00Z`)) / 86_400_000));
          const note = `${why}, so this is the Internet Archive's copy of ${copy.day}, ${age} days old, not the live page: today's hours, prices, stock or anything current may have changed since. Say it comes from that copy and how old it is${ctx?.liveBrowser ? "" : ", or read the live page with browser_extract if you have it"}.`;
          const where = page.title ? `“${page.title}”` : new URL(page.url).hostname;
          return toolOk(`Read ${where} from the Internet Archive's copy of ${copy.day} (${age} days old).`, { ...page, source: "web-archive", archivedAt: copy.day, ageDays: age, note: page.note ? `${note} ${page.note}` : note });
        }
        const noArchive = archivable ? "" : " The Internet Archive is not asked for a link with a query, a fragment or a user name (it may be signed or private).";
        throw new ToolBlockedError(
          message,
          `${refused
            ? `The site refuses automated reads${archivable ? " and the Internet Archive has no copy" : ""}. Read it with browser_extract if you have the browser, use another source from the search, or say it could not be read.`
            : gone
              ? "Find its current address with hub_web_search, or use another source."
              : TRANSIENT.test(error.message)
                ? "It failed twice. Use another source from the search, or try browser_extract if you have the browser."
                : ""}${noArchive}`.trim() || undefined,
        );
      }
      const page = await readFetched(fetched, input.focus);
      const where = page.title ? `“${page.title}”` : new URL(page.url).hostname;
      return toolOk(page.text ? `Read ${where}.` : `Could not read text from ${where}.`, page);
    },
  }),
  defineTool({
    name: "hub_check_links",
    area: "context",
    description:
      "Check that links work before you send or approve them: for each (up to 20, five at a time, 30 seconds in all) whether it answers and is the page meant: works, maybe (it answers, but perhaps not with the page meant: another site, the site's home page, a sign-in, a not-found or parked page; read its note), broken, refuses automated reads, did not answer, not opened, not checked; its status and where a redirect ends. " +
      "Each link is asked with HEAD, so a title comes back only from a server that refuses HEAD (then the first 256 KB are read). " +
      "A link that looks one-time (unsubscribe, confirm, verify, a magic sign-in, an invite, a token) is never opened: open it yourself if you mean to. " +
      "A link that refuses automated reads may still work in a browser: say so rather than calling it broken.",
    input: z.object({ urls: z.array(z.string().min(8).max(2000)).min(1).max(20).describe("The links, as full http(s) addresses.") }),
    isWrite: false,
    risk: "low",
    async run(_ctx, input) {
      const urls = [...new Set(input.urls.map((url) => url.trim()))];
      const deadline = Date.now() + linkTimes.batchMs;
      const links = await eachLimited(urls, 5, (url) => checkLink(url, deadline));
      const count = (verdict: LinkCheck["verdict"]) => links.filter((link) => link.verdict === verdict).length;
      const parts = [
        count("maybe") ? `${count("maybe")} maybe not the page meant (see each note)` : "",
        count("broken") ? `${count("broken")} broken` : "",
        count("refuses automated reads") ? `${count("refuses automated reads")} refuses automated reads (open it in a browser to be sure)` : "",
        count("did not answer") ? `${count("did not answer")} did not answer` : "",
        count("not opened") ? `${count("not opened")} not opened (${count("not opened") === 1 ? "it looks like a one-time link: open it yourself if you mean to" : "they look like one-time links: open them yourself if you mean to"})` : "",
        count("not checked") ? `${count("not checked")} not checked` : "",
      ].filter(Boolean);
      return toolOk(`${count("works")} of ${links.length} link${links.length === 1 ? "" : "s"} work${count("works") === 1 && links.length === 1 ? "s" : ""}${parts.length ? `; ${parts.join("; ")}` : ""}.`, { links });
    },
  }),
];
