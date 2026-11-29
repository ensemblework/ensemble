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
import { fetchPublicFile, SaveFileError } from "./save-file.js";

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

/** The page, asked once more when the server was busy or slow. */
async function fetchPage(url: string) {
  try {
    return await fetchPublicFile(url, MAX_PAGE_BYTES, undefined, PAGE_TIMEOUT_MS, true);
  } catch (error) {
    if (!(error instanceof SaveFileError) || !TRANSIENT.test(error.message)) throw error;
    await pause(700);
    return fetchPublicFile(url, MAX_PAGE_BYTES, undefined, RETRY_TIMEOUT_MS, true);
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

export const webPageTools: AnyHubTool[] = [
  defineTool({
    name: "hub_read_web_page",
    area: "context",
    description:
      "Read a public web page or PDF by its link: its main text as Markdown, and the products and prices it publishes. " +
      "Use it after hub_web_search to read the source itself before you answer (versions, dates, prices, specs, what a page says), or on a link the person gave. " +
      "focus: a few words naming the part you need (\"release schedule\", \"specifications\", \"pricing\"). " +
      "It cannot sign in, click or run the page's scripts; a page that comes back nearly empty needs another source.",
    input: z.object({
      url: z.string().min(8).max(2000).describe("The page's full http(s) link, from search results or the person."),
      focus: z.string().max(120).optional().describe("Words naming the part of the page to read."),
    }),
    isWrite: false,
    risk: "low",
    async run(_ctx, input) {
      let fetched;
      try {
        fetched = await fetchPage(input.url);
      } catch (error) {
        if (!(error instanceof SaveFileError)) throw error;
        const message = error.message.replace("That link", "That page");
        const refused = REFUSED.test(error.message);
        const gone = GONE.test(error.message);
        const archivable = !privateLink(input.url);
        const copy = (refused || gone || TRANSIENT.test(error.message)) && archivable ? await archivedCopy(input.url) : null;
        if (copy) {
          const why = refused ? `The site refused automated reads (${/answered (\d{3})/.exec(error.message)?.[1]})` : gone ? "The page is no longer at that address" : "The site did not answer in time";
          const page = await readFetched(copy.fetched, input.focus);
          const note = `${why}, so this is the Internet Archive's copy of ${copy.day}: prices, hours and stock may have changed since. Say it comes from that copy, or read the live page with browser_extract if you have it.`;
          const where = page.title ? `“${page.title}”` : new URL(page.url).hostname;
          return toolOk(`Read ${where} from the Internet Archive's copy of ${copy.day}.`, { ...page, source: "web-archive", archivedAt: copy.day, note: page.note ? `${note} ${page.note}` : note });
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
];
