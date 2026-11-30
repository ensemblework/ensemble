/**
 * The search engines `web_search` reads in this computer's own browser (browser/search/index.ts), and how
 * each page is read: its link for a query (with the freshness in its own terms), its results parsed from
 * the page's HTML (title, link out of the engine's redirect, snippet, a date when shown), and its own signs
 * of a check or a refusal. Nothing here opens a page; tests read saved pages (search.test.ts).
 *
 * A check is never passed, waited out or clicked: a page that is one is `challenge`, and the engine pauses.
 */
import { attr, collapse, classes, descendants, parseHtml, querySelector, querySelectorAll, textOf, type HtmlElement } from "../html.js";
import type { SearchFilters } from "../../research/keyed-search.js";

export type EngineHit = { title: string; url: string; snippet: string; published?: string };

/**
 * What one engine's page held: results; a check or a refusal (`challenge`); its own "no results" (`empty`);
 * a consent page (`consent`); or a page with none of the markup its parser knows (`parser_stale`: the engine
 * changed its page, never read as "no results").
 */
export type EnginePage = { status: "ok" | "challenge" | "empty" | "consent" | "parser_stale"; hits: EngineHit[]; note?: string };

export type SearchEngine = {
  id: string;
  name: string;
  /** Engines of one company share a pause and a budget (DuckDuckGo's two doors). */
  family: string;
  url(query: string, filters: SearchFilters, market: string | null): string;
  /** `query`: what was searched, which the page repeats (its search box, "no results for …"): never read as a check. */
  read(page: { html: string; url: string; status: number | null; query?: string }): EnginePage;
};

const enc = encodeURIComponent;

/** A link of an engine's results as it points out: past DuckDuckGo's `uddg`, Yahoo's `RU=`, Bing's `u=a1…` and Google's `/url?q=`. */
export function unwrapLink(href: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host.endsWith("duckduckgo.com") && url.pathname.startsWith("/l/")) {
    const target = url.searchParams.get("uddg");
    return target ? unwrapLink(target, base) : null;
  }
  if (host === "r.search.yahoo.com") {
    const target = /\/RU=([^/]+)\//.exec(url.pathname)?.[1];
    return target ? unwrapLink(decodeURIComponent(target), base) : null;
  }
  if (host.endsWith("bing.com") && url.pathname === "/ck/a") {
    const u = url.searchParams.get("u");
    if (!u || !u.startsWith("a1")) return null;
    try {
      return unwrapLink(Buffer.from(u.slice(2).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"), base);
    } catch {
      return null;
    }
  }
  if (/(^|\.)google\.[a-z.]+$/.test(host) && url.pathname === "/url") {
    const target = url.searchParams.get("q") ?? url.searchParams.get("url");
    return target ? unwrapLink(target, base) : null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.toString();
}

/** A link that is the engine's own page (its settings, its next page, its ads), never a result. */
function ownLink(url: string, family: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().split(".").includes(family);
  } catch {
    return true;
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A date a snippet starts with ("Oct 2, 2026 · …", "2 Oct 2026 — …"), as YYYY-MM-DD, and the snippet without it. */
export function leadingDate(snippet: string): { published?: string; snippet: string } {
  const text = snippet.trim();
  const match = /^(?:([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})|(\d{1,2}) ([A-Z][a-z]{2})[a-z]*\.? (\d{4}))\s*[·—–-]\s*/.exec(text);
  if (!match) return { snippet: text };
  const month = MONTHS.indexOf((match[1] ?? match[5] ?? "").toLowerCase());
  const day = Number(match[2] ?? match[4]);
  const year = Number(match[3] ?? match[6]);
  if (month < 0 || !day || !year) return { snippet: text };
  return { published: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`, snippet: text.slice(match[0].length) };
}

/** Results read from blocks: each block's title, link and snippet, with the engine's own links and repeats left out. */
function fromBlocks(blocks: HtmlElement[], base: string, family: string, pick: (block: HtmlElement) => { title: string; href: string | null; snippet: string } | null): EngineHit[] {
  const hits: EngineHit[] = [];
  for (const block of blocks) {
    const picked = pick(block);
    if (!picked?.href || !picked.title) continue;
    const url = unwrapLink(picked.href, base);
    if (!url || ownLink(url, family) || hits.some((hit) => hit.url === url)) continue;
    const dated = leadingDate(picked.snippet);
    hits.push({ title: picked.title.slice(0, 300), url, snippet: dated.snippet.slice(0, 500), ...(dated.published ? { published: dated.published } : {}) });
  }
  return hits;
}

/** A page with results to read, a check, or neither: its text is checked for each engine's own signs. */
function pageText(root: HtmlElement): string {
  return collapse(textOf(querySelector(root, "body") ?? root)).slice(0, 20_000);
}

/** No results, as an engine says it. */
const NO_RESULTS = /\bno (?:results|web results|more results) (?:found|for)\b|\bdid not match any documents\b|\bwe did not find (?:any )?results\b|^no results\.?$/im;

/** A page's text without the query it repeats, so a search for "captcha" is never read as a check. */
function withoutQuery(text: string, query: string | undefined): string {
  const asked = (query ?? "").trim();
  return asked ? text.split(new RegExp(asked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi")).join(" ") : text;
}

function verdict(hits: EngineHit[], root: HtmlElement, html: string, challenge: RegExp | null, query?: string): EnginePage {
  if (hits.length) return { status: "ok", hits };
  // Only the page's own words, without the query it repeats: never its markup, where the search box holds the query.
  const text = withoutQuery(pageText(root), query);
  if (challenge && challenge.test(text)) return { status: "challenge", hits: [], note: "a check or a refusal" };
  if (NO_RESULTS.test(text)) return { status: "empty", hits: [] };
  return { status: html.length > 15_000 ? "parser_stale" : "empty", hits: [], ...(html.length > 15_000 ? { note: "a page of results the parser does not know" } : {}) };
}

const DDG_FRESH: Record<string, string> = { day: "d", week: "w", month: "m" };

/** DuckDuckGo's region (`kl`) for a market: en-US is us-en; none is all regions. */
function ddgRegion(market: string | null): string {
  const [language, country] = (market ?? "").split("-");
  return language && country ? `${country.toLowerCase()}-${language.toLowerCase()}` : "wt-wt";
}

/** DuckDuckGo refusing a browser it takes for a bot (its "anomaly" page, HTTP 202): its words, or its own modal's class. */
const DDG_CHECK = /bots use duckduckgo too|select all squares containing a duck|please complete the following challenge/i;
const DDG_MODAL = /class="[^"]*\banomaly-modal\b/i;

const duckduckgo: SearchEngine = {
  id: "duckduckgo",
  name: "DuckDuckGo",
  family: "duckduckgo",
  url: (query, filters, market) => `https://html.duckduckgo.com/html/?q=${enc(query)}&kl=${ddgRegion(market)}${filters.freshness ? `&df=${DDG_FRESH[filters.freshness]}` : ""}`,
  read({ html, url, status, query }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "div.result").filter((block) => !classes(block).includes("result--ad"));
    const hits = fromBlocks(blocks, url, "duckduckgo", (block) => {
      const link = querySelector(block, "a.result__a");
      return link ? { title: collapse(textOf(link)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, ".result__snippet"))) } : null;
    });
    const page = verdict(hits, root, html, DDG_CHECK, query);
    return !hits.length && (status === 202 || DDG_MODAL.test(html)) ? { status: "challenge", hits: [], note: "DuckDuckGo's anomaly page (202)" } : page;
  },
};

const duckduckgoLite: SearchEngine = {
  id: "duckduckgo_lite",
  name: "DuckDuckGo Lite",
  family: "duckduckgo",
  url: (query, filters, market) => `https://lite.duckduckgo.com/lite/?q=${enc(query)}&kl=${ddgRegion(market)}${filters.freshness ? `&df=${DDG_FRESH[filters.freshness]}` : ""}`,
  read({ html, url, status, query }) {
    const root = parseHtml(html);
    // A table of rows: a result's link, then its snippet; sponsored rows are marked.
    const cells = descendants(root).filter((node) => (node.tag === "a" && classes(node).includes("result-link")) || (node.tag === "td" && classes(node).includes("result-snippet")));
    const hits: EngineHit[] = [];
    for (let index = 0; index < cells.length; index += 1) {
      const link = cells[index]!;
      if (link.tag !== "a") continue;
      const row = link.parent?.parent;
      if (row && classes(row).some((name) => name.includes("sponsored"))) continue;
      const next = cells[index + 1];
      const snippet = next && next.tag === "td" ? collapse(textOf(next)) : "";
      const target = unwrapLink(attr(link, "href") ?? "", url || "https://lite.duckduckgo.com/lite/");
      if (!target || ownLink(target, "duckduckgo") || hits.some((hit) => hit.url === target)) continue;
      const dated = leadingDate(snippet);
      hits.push({ title: collapse(textOf(link)).slice(0, 300), url: target, snippet: dated.snippet.slice(0, 500), ...(dated.published ? { published: dated.published } : {}) });
    }
    const page = verdict(hits, root, html, DDG_CHECK, query);
    return !hits.length && (status === 202 || DDG_MODAL.test(html)) ? { status: "challenge", hits: [], note: "DuckDuckGo's anomaly page (202)" } : page;
  },
};

const BING_FRESH: Record<string, string> = { day: 'ex1:"ez1"', week: 'ex1:"ez2"', month: 'ex1:"ez3"' };

const bing: SearchEngine = {
  id: "bing",
  name: "Bing",
  family: "bing",
  url: (query, filters, market) =>
    `https://www.bing.com/search?q=${enc(query)}${market ? `&mkt=${enc(market)}&setlang=${enc(market)}` : "&setlang=en"}${filters.freshness ? `&filters=${enc(BING_FRESH[filters.freshness]!)}` : ""}`,
  read({ html, url, query }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "li.b_algo");
    const hits = fromBlocks(blocks, url, "bing", (block) => {
      const link = querySelector(block, "h2 a");
      return link ? { title: collapse(textOf(link)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, ".b_caption p") ?? querySelector(block, "p"))) } : null;
    });
    return verdict(hits, root, html, /\bverify you are a human\b|\bunusual traffic\b|\bcaptcha\b/i, query);
  },
};

const MOJEEK_FRESH: Record<string, string> = { day: "1", week: "7", month: "31" };

const mojeek: SearchEngine = {
  id: "mojeek",
  name: "Mojeek",
  family: "mojeek",
  url: (query, filters) => `https://www.mojeek.com/search?q=${enc(query)}${filters.freshness ? `&since=${MOJEEK_FRESH[filters.freshness]}` : ""}`,
  read({ html, url, status, query }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "ul.results-standard li");
    const hits = fromBlocks(blocks, url, "mojeek", (block) => {
      const link = querySelector(block, "a.title") ?? querySelector(block, "h2 a");
      return link ? { title: collapse(textOf(link)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, "p.s"))) } : null;
    });
    if (status === 403 && !hits.length) return { status: "challenge", hits: [], note: "Mojeek refused (403)" };
    return verdict(hits, root, html, /\bcaptcha\b|automated (?:queries|requests)|unusual traffic|\bare you a robot\b/i, query);
  },
};

/**
 * Every engine, in the order they are asked. Not Google or Yahoo: their terms forbid automated queries (the design's
 * terms table, eval-v2/web-stack.md).
 */
export const SEARCH_ENGINES: readonly SearchEngine[] = [duckduckgo, duckduckgoLite, mojeek, bing];
