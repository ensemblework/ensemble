/**
 * Keyless sources made for programs, for `web_search` on this computer (eval-v2/web-stack.md §2.1): Hacker News
 * (Algolia's API), GitHub's repository search, Wikipedia's search API and arXiv's API. A search on one of their sites
 * asks them first, instead of a search engine's page; Wikipedia also answers a search no engine could (each paused,
 * checking or failing). They show no checks, and each is asked at its own pace under the name Ensemble-Research with
 * its address (research/http.ts), as their terms ask: Wikimedia one request at a time, arXiv one every 3 seconds,
 * GitHub's search within its limit without a sign-in. Marginalia is not used: its public key is for experiments and its
 * data is licensed for non-commercial use.
 */
import { searchRepos } from "../../research/github.js";
import { jsonOf, researchGet } from "../../research/http.js";
import type { SearchFilters } from "../../research/keyed-search.js";
import { searchPapers } from "../../research/papers.js";
import type { EngineHit } from "./engines.js";

export type KeylessSource = {
  id: string;
  name: string;
  /** The sites it searches: a search on one of them asks it first. */
  sites: readonly string[];
  /** Asked, on no site, when no search engine could answer. */
  fallback?: boolean;
  search(query: string, filters: SearchFilters, market: string | null, signal: AbortSignal): Promise<EngineHit[]>;
};

const DAY = 86_400_000;
const FRESH_DAYS: Record<string, number> = { day: 1, week: 7, month: 31 };
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

const hackerNews: KeylessSource = {
  id: "hacker_news",
  name: "Hacker News",
  sites: ["news.ycombinator.com"],
  async search(query, filters, _market, signal) {
    const url = new URL("https://hn.algolia.com/api/v1/search");
    url.searchParams.set("query", query);
    url.searchParams.set("tags", "story");
    url.searchParams.set("hitsPerPage", "10");
    if (filters.freshness) url.searchParams.set("numericFilters", `created_at_i>${Math.floor((Date.now() - FRESH_DAYS[filters.freshness]! * DAY) / 1000)}`);
    const reply = await researchGet(url, { service: "Hacker News", signal, timeoutMs: 10_000 });
    if (reply.status !== 200) throw new Error(`Hacker News's search answered ${reply.status}.`);
    const data = jsonOf<{ hits?: Array<{ objectID?: string; title?: string; url?: string | null; points?: number; num_comments?: number; created_at?: string }> }>("Hacker News", reply);
    return (data.hits ?? []).flatMap((hit) => {
      if (!hit.objectID || !hit.title) return [];
      let linked = "";
      try {
        linked = hit.url ? `; it links to ${new URL(hit.url).hostname.replace(/^www\./, "")}` : "";
      } catch {
        // A story without a valid link: its discussion only.
      }
      return [{ title: hit.title, url: `https://news.ycombinator.com/item?id=${hit.objectID}`, snippet: `${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments${linked}.`, ...(hit.created_at ? { published: hit.created_at.slice(0, 10) } : {}) }];
    });
  },
};

const github: KeylessSource = {
  id: "github",
  name: "GitHub",
  sites: ["github.com"],
  async search(query, _filters, _market, signal) {
    const repos = await searchRepos(query, { signal, perPage: 8 });
    return repos.map((repo) => ({ title: repo.fullName, url: repo.url, snippet: `${repo.description ?? "No description."} ${repo.stars} stars.` }));
  },
};

/** Wikipedia's language for a market ("pt-BR" is pt), English without one. */
const wikiLanguage = (market: string | null) => {
  const language = (market ?? "en").split("-")[0]!.toLowerCase();
  return /^[a-z]{2,3}$/.test(language) ? language : "en";
};

const wikipedia: KeylessSource = {
  id: "wikipedia",
  name: "Wikipedia",
  sites: ["wikipedia.org"],
  fallback: true,
  async search(query, _filters, market, signal) {
    const language = wikiLanguage(market);
    const url = new URL(`https://${language}.wikipedia.org/w/api.php`);
    for (const [key, value] of Object.entries({ action: "query", list: "search", srsearch: query, srlimit: "8", format: "json", utf8: "1" })) url.searchParams.set(key, value);
    const reply = await researchGet(url, { service: "Wikipedia", signal, timeoutMs: 10_000 });
    if (reply.status !== 200) throw new Error(`Wikipedia's search answered ${reply.status}.`);
    const data = jsonOf<{ query?: { search?: Array<{ title?: string; snippet?: string }> } }>("Wikipedia", reply);
    return (data.query?.search ?? []).flatMap((row) => (row.title ? [{ title: row.title, url: `https://${language}.wikipedia.org/wiki/${encodeURIComponent(row.title.replace(/ /g, "_"))}`, snippet: plain(row.snippet ?? "") }] : []));
  },
};

const arxiv: KeylessSource = {
  id: "arxiv",
  name: "arXiv",
  sites: ["arxiv.org"],
  async search(query, filters, _market, signal) {
    const found = await searchPapers(query, { limit: 8, sort: filters.freshness ? "newest" : "relevance", abstractChars: 300, signal });
    return found.papers.map((paper) => ({ title: paper.title, url: paper.absUrl ?? paper.url, snippet: `${paper.authors}. ${paper.abstract}`.trim(), ...(paper.date ? { published: paper.date } : {}) }));
  },
};

/** Every keyless source, in the order they are asked. */
export const KEYLESS_SOURCES: readonly KeylessSource[] = [hackerNews, github, arxiv, wikipedia];

/** Whether a source searches a site ("en.wikipedia.org" is on wikipedia.org). */
export function sourceCovers(source: KeylessSource, site: string): boolean {
  const host = site.toLowerCase().replace(/^www\./, "");
  return source.sites.some((own) => host === own || host.endsWith(`.${own}`));
}
