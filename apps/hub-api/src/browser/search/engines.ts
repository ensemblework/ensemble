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
  read(page: { html: string; url: string; status: number | null }): EnginePage;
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

function verdict(hits: EngineHit[], root: HtmlElement, html: string, challenge: RegExp | null): EnginePage {
  const text = pageText(root);
  if (hits.length) return { status: "ok", hits };
  if (challenge && challenge.test(`${text}\n${html.slice(0, 50_000)}`)) return { status: "challenge", hits: [], note: "a check or a refusal" };
  if (NO_RESULTS.test(text)) return { status: "empty", hits: [] };
  return { status: html.length > 15_000 ? "parser_stale" : "empty", hits: [], ...(html.length > 15_000 ? { note: "a page of results the parser does not know" } : {}) };
}

const DDG_FRESH: Record<string, string> = { day: "d", week: "w", month: "m" };

/** DuckDuckGo's region (`kl`) for a market: en-US is us-en; none is all regions. */
function ddgRegion(market: string | null): string {
  const [language, country] = (market ?? "").split("-");
  return language && country ? `${country.toLowerCase()}-${language.toLowerCase()}` : "wt-wt";
}

/** DuckDuckGo refusing a browser it takes for a bot (its "anomaly" page, HTTP 202). */
const DDG_CHECK = /anomaly-modal|bots use duckduckgo too|select all squares containing a duck|please complete the following challenge/i;

const duckduckgo: SearchEngine = {
  id: "duckduckgo",
  name: "DuckDuckGo",
  family: "duckduckgo",
  url: (query, filters, market) => `https://html.duckduckgo.com/html/?q=${enc(query)}&kl=${ddgRegion(market)}${filters.freshness ? `&df=${DDG_FRESH[filters.freshness]}` : ""}`,
  read({ html, url, status }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "div.result").filter((block) => !classes(block).includes("result--ad"));
    const hits = fromBlocks(blocks, url, "duckduckgo", (block) => {
      const link = querySelector(block, "a.result__a");
      return link ? { title: collapse(textOf(link)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, ".result__snippet"))) } : null;
    });
    const page = verdict(hits, root, html, DDG_CHECK);
    return status === 202 && !hits.length ? { status: "challenge", hits: [], note: "DuckDuckGo's anomaly page (202)" } : page;
  },
};

const duckduckgoLite: SearchEngine = {
  id: "duckduckgo_lite",
  name: "DuckDuckGo Lite",
  family: "duckduckgo",
  url: (query, filters, market) => `https://lite.duckduckgo.com/lite/?q=${enc(query)}&kl=${ddgRegion(market)}${filters.freshness ? `&df=${DDG_FRESH[filters.freshness]}` : ""}`,
  read({ html, url, status }) {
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
    const page = verdict(hits, root, html, DDG_CHECK);
    return status === 202 && !hits.length ? { status: "challenge", hits: [], note: "DuckDuckGo's anomaly page (202)" } : page;
  },
};

const YAHOO_FRESH: Record<string, string> = { day: "d", week: "w", month: "m" };

const yahoo: SearchEngine = {
  id: "yahoo",
  name: "Yahoo",
  family: "yahoo",
  url: (query, filters) => `https://search.yahoo.com/search?p=${enc(query)}&ei=UTF-8${filters.freshness ? `&btf=${YAHOO_FRESH[filters.freshness]}` : ""}`,
  read({ html, url }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "div.algo");
    const hits = fromBlocks(blocks, url, "yahoo", (block) => {
      const link = querySelector(block, ".compTitle a") ?? querySelector(block, "h3 a") ?? querySelector(block, "a");
      const title = querySelector(block, "h3");
      if (!link || !title) return null;
      // The heading may start with the site's name and address before its title.
      const heading = querySelector(title, "span") ?? title;
      return { title: collapse(textOf(heading)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, ".compText"))) };
    });
    return verdict(hits, root, html, /\bunusual traffic\b|\bare you a robot\b|captcha/i);
  },
};

const BING_FRESH: Record<string, string> = { day: 'ex1:"ez1"', week: 'ex1:"ez2"', month: 'ex1:"ez3"' };

const bing: SearchEngine = {
  id: "bing",
  name: "Bing",
  family: "bing",
  url: (query, filters, market) =>
    `https://www.bing.com/search?q=${enc(query)}${market ? `&mkt=${enc(market)}&setlang=${enc(market)}` : "&setlang=en"}${filters.freshness ? `&filters=${enc(BING_FRESH[filters.freshness]!)}` : ""}`,
  read({ html, url }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "li.b_algo");
    const hits = fromBlocks(blocks, url, "bing", (block) => {
      const link = querySelector(block, "h2 a");
      return link ? { title: collapse(textOf(link)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, ".b_caption p") ?? querySelector(block, "p"))) } : null;
    });
    return verdict(hits, root, html, /\bverify you are a human\b|\bunusual traffic\b|captcha/i);
  },
};

const MOJEEK_FRESH: Record<string, string> = { day: "1", week: "7", month: "31" };

const mojeek: SearchEngine = {
  id: "mojeek",
  name: "Mojeek",
  family: "mojeek",
  url: (query, filters) => `https://www.mojeek.com/search?q=${enc(query)}${filters.freshness ? `&since=${MOJEEK_FRESH[filters.freshness]}` : ""}`,
  read({ html, url, status }) {
    const root = parseHtml(html);
    const blocks = querySelectorAll(root, "ul.results-standard li");
    const hits = fromBlocks(blocks, url, "mojeek", (block) => {
      const link = querySelector(block, "a.title") ?? querySelector(block, "h2 a");
      return link ? { title: collapse(textOf(link)), href: attr(link, "href"), snippet: collapse(textOf(querySelector(block, "p.s"))) } : null;
    });
    if (status === 403 && !hits.length) return { status: "challenge", hits: [], note: "Mojeek refused (403)" };
    return verdict(hits, root, html, /captcha|automated (?:queries|requests)|\bunusual\b/i);
  },
};

const GOOGLE_FRESH: Record<string, string> = { day: "qdr:d", week: "qdr:w", month: "qdr:m" };

const google: SearchEngine = {
  id: "google",
  name: "Google",
  family: "google",
  url: (query, filters, market) => `https://www.google.com/search?q=${enc(query)}&hl=${enc((market ?? "en").split("-")[0]!)}&num=10${filters.freshness ? `&tbs=${GOOGLE_FRESH[filters.freshness]}` : ""}`,
  read({ html, url }) {
    if (/\/sorry\//.test(url)) return { status: "challenge", hits: [], note: "Google's unusual-traffic page" };
    if (/^https:\/\/consent\.google\./.test(url)) return { status: "consent", hits: [], note: "Google's consent page" };
    const root = parseHtml(html);
    const search = querySelector(root, "#search") ?? root;
    // A result is a heading inside a link; its block holds the snippet.
    const blocks: HtmlElement[] = [];
    for (const heading of querySelectorAll(search, "h3")) {
      let node: HtmlElement | null = heading.parent;
      while (node && node.tag !== "a") node = node.parent;
      if (!node) continue;
      let block: HtmlElement | null = node;
      for (let depth = 0; block?.parent && depth < 6; depth += 1) {
        block = block.parent;
        if (block.attrs["data-hveid"] !== undefined || classes(block).includes("g")) break;
      }
      if (block) blocks.push(block);
    }
    const hits = fromBlocks(blocks, url, "google", (block) => {
      const heading = querySelector(block, "h3");
      let link: HtmlElement | null = heading?.parent ?? null;
      while (link && link.tag !== "a") link = link.parent;
      const snippet = querySelector(block, ".VwiC3b") ?? querySelector(block, "[data-sncf]");
      return heading && link ? { title: collapse(textOf(heading)), href: attr(link, "href"), snippet: collapse(textOf(snippet)) } : null;
    });
    return verdict(hits, root, html, /unusual traffic from your computer network|\bnot a robot\b/i);
  },
};

/** Every engine, in the order they are asked (index.ts asks them in turn until enough results are about the query). */
export const SEARCH_ENGINES: readonly SearchEngine[] = [duckduckgo, duckduckgoLite, yahoo, mojeek, google, bing];
