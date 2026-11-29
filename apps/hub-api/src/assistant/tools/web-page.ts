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

/** One link's check (hub_check_links). */
type LinkCheck = { url: string; ok: boolean; status: number | null; verdict: "works" | "broken" | "refuses automated reads" | "did not answer" | "not checked"; finalUrl?: string; title?: string; note?: string };

const LINK_BYTES = 2 * 1024 * 1024;
const LINK_TIMEOUT_MS = 10_000;

/** Whether a link answers with a page or file, said so a reviewer can act on it. */
async function checkLink(url: string): Promise<LinkCheck> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const fetched = await fetchPublicFile(url, LINK_BYTES, undefined, LINK_TIMEOUT_MS, true);
      const head = fetched.bytes.subarray(0, 64 * 1024).toString("utf8");
      const title = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(head)?.[1]?.replace(/\s+/g, " ").trim();
      return { url, ok: true, status: 200, verdict: "works", ...(fetched.url !== url ? { finalUrl: fetched.url } : {}), ...(title ? { title } : {}) };
    } catch (error) {
      if (!(error instanceof SaveFileError)) return { url, ok: false, status: null, verdict: "not checked", note: "It could not be checked." };
      const status = Number(/answered (\d{3})/.exec(error.message)?.[1] ?? "") || null;
      if (TRANSIENT.test(error.message) && attempt === 1) {
        await pause(500);
        continue;
      }
      if (status && GONE.test(error.message)) return { url, ok: false, status, verdict: "broken", note: `It answered ${status}: the page is not there.` };
      if (status && REFUSED.test(error.message)) return { url, ok: false, status, verdict: "refuses automated reads", note: "The site refuses automated reads; it may work in a browser." };
      if (TRANSIENT.test(error.message)) return { url, ok: false, status, verdict: "did not answer", note: error.message.replace("That link", "It") };
      if (status) return { url, ok: false, status, verdict: "broken", note: `It answered ${status}.` };
      // A file too large to keep still answered.
      if (/larger than/.test(error.message)) return { url, ok: true, status: 200, verdict: "works", note: "A large file." };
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
  defineTool({
    name: "hub_check_links",
    area: "context",
    description:
      "Check that links work before you send or approve them: for each (up to 20, five at a time) whether it answers (works, broken, refuses automated reads, did not answer), its status, where a redirect ends and the page's title, so you can see it is the page you meant. A link that refuses automated reads may still work in a browser: say so rather than calling it broken.",
    input: z.object({ urls: z.array(z.string().min(8).max(2000)).min(1).max(20).describe("The links, as full http(s) addresses.") }),
    isWrite: false,
    risk: "low",
    async run(_ctx, input) {
      const urls = [...new Set(input.urls.map((url) => url.trim()))];
      const links = await eachLimited(urls, 5, checkLink);
      const count = (verdict: LinkCheck["verdict"]) => links.filter((link) => link.verdict === verdict).length;
      const parts = [
        count("broken") ? `${count("broken")} broken` : "",
        count("refuses automated reads") ? `${count("refuses automated reads")} refuses automated reads (open it in a browser to be sure)` : "",
        count("did not answer") ? `${count("did not answer")} did not answer` : "",
        count("not checked") ? `${count("not checked")} not checked` : "",
      ].filter(Boolean);
      return toolOk(`${count("works")} of ${links.length} link${links.length === 1 ? "" : "s"} work${count("works") === 1 && links.length === 1 ? "s" : ""}${parts.length ? `; ${parts.join("; ")}` : ""}.`, { links });
    },
  }),
];
