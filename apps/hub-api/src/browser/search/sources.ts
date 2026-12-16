/**
 * Keyless sources made for programs, for `web_search` on this computer (eval-v2/web-stack.md §2.1): Hacker News
 * (Algolia's API), GitHub's repository search, Wikipedia's search API, arXiv's API, Stack Exchange's API (Stack
 * Overflow and its sister sites), MDN's search, npm's registry search and PyPI's project pages (by name: PyPI has no
 * search API). A search on one of their sites asks them first, instead of a search engine's page; Wikipedia, Stack
 * Overflow and MDN also answer a search no engine could (each paused, checking or failing). They show no checks, and
 * each is asked at its own pace under the name Ensemble-Research with its address (research/http.ts), as their terms
 * ask: Wikimedia one request at a time, arXiv one every 3 seconds, GitHub's search within its limit without a sign-in,
 * Stack Exchange within its keyless quota (300 requests a day from one address, and its `backoff`). Marginalia is not
 * used: its public key is for experiments and its data is licensed for non-commercial use.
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
  /** Whether it keeps to `freshness` (its API's date filter, or its results' dates checked); else the answer says it does not. */
  dates: boolean;
  /** Every host it reads for a search, its API's included (Algolia's for Hacker News): a site the owner never wants captured is not asked. */
  hosts(filters: SearchFilters, market: string | null): string[];
  search(query: string, filters: SearchFilters, market: string | null, signal: AbortSignal): Promise<EngineHit[]>;
};

const DAY = 86_400_000;
const FRESH_DAYS: Record<string, number> = { day: 1, week: 7, month: 31 };
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

const hackerNews: KeylessSource = {
  id: "hacker_news",
  name: "Hacker News",
  sites: ["news.ycombinator.com"],
  dates: true,
  hosts: () => ["news.ycombinator.com", "hn.algolia.com"],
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
  dates: true,
  hosts: () => ["github.com", "api.github.com"],
  async search(query, filters, _market, signal) {
    // GitHub's own date filter: repositories pushed to within the time asked.
    const since = filters.freshness ? new Date(Date.now() - FRESH_DAYS[filters.freshness]! * DAY).toISOString().slice(0, 10) : null;
    const repos = await searchRepos(since ? `${query} pushed:>${since}` : query, { signal, perPage: 8 });
    return repos.map((repo) => ({ title: repo.fullName, url: repo.url, snippet: `${repo.description ?? "No description."} ${repo.stars} stars.` }));
  },
};

/** Wikipedia's language: the site's when one is asked (de.wikipedia.org), else the market's ("pt-BR" is pt), else English. */
const wikiLanguage = (filters: SearchFilters, market: string | null) => {
  for (const site of filters.sites ?? []) {
    const named = /^([a-z]{2,3}(?:-[a-z]{2,4})?)\.(?:m\.)?wikipedia\.org$/i.exec(site.replace(/^www\./, ""));
    if (named) return named[1]!.toLowerCase();
  }
  const language = (market ?? "en").split("-")[0]!.toLowerCase();
  return /^[a-z]{2,3}$/.test(language) ? language : "en";
};

const wikipedia: KeylessSource = {
  id: "wikipedia",
  name: "Wikipedia",
  sites: ["wikipedia.org"],
  fallback: true,
  // Its search has no date filter.
  dates: false,
  hosts: (filters, market) => [`${wikiLanguage(filters, market)}.wikipedia.org`, "wikipedia.org"],
  async search(query, filters, market, signal) {
    const language = wikiLanguage(filters, market);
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
  dates: true,
  hosts: () => ["arxiv.org", "export.arxiv.org"],
  async search(query, filters, _market, signal) {
    const found = await searchPapers(query, { limit: 8, sort: filters.freshness ? "newest" : "relevance", abstractChars: 300, signal });
    // Newest first, then kept to the time asked by each paper's date.
    const since = filters.freshness ? new Date(Date.now() - FRESH_DAYS[filters.freshness]! * DAY).toISOString().slice(0, 10) : null;
    return found.papers.filter((paper) => !since || (paper.date !== null && paper.date >= since)).map((paper) => ({ title: paper.title, url: paper.absUrl ?? paper.url, snippet: `${paper.authors}. ${paper.abstract}`.trim(), ...(paper.date ? { published: paper.date } : {}) }));
  },
};

/** Stack Exchange's sites that are not `<name>.stackexchange.com`, by their API name. */
const STACK_SITES: Record<string, string> = {
  "stackoverflow.com": "stackoverflow",
  "superuser.com": "superuser",
  "serverfault.com": "serverfault",
  "askubuntu.com": "askubuntu",
  "mathoverflow.net": "mathoverflow.net",
  "stackapps.com": "stackapps",
};
/** The Stack Exchange site a search asks: the one asked for (unix.stackexchange.com is "unix"), else Stack Overflow. */
const stackSite = (filters: SearchFilters): { api: string; host: string } => {
  for (const site of filters.sites ?? []) {
    const host = site.toLowerCase().replace(/^www\./, "");
    for (const [own, api] of Object.entries(STACK_SITES)) if (host === own || host.endsWith(`.${own}`)) return { api, host: own };
    const named = /^([a-z0-9-]+)\.stackexchange\.com$/.exec(host);
    if (named && named[1] !== "api" && named[1] !== "meta") return { api: named[1]!, host };
  }
  return { api: "stackoverflow", host: "stackoverflow.com" };
};
/** Stack Exchange asks a client to wait this long after an answer that carries `backoff`: until then it is not asked. */
let stackQuietUntil = 0;
export function resetStackExchangeForTests(): void {
  stackQuietUntil = 0;
}

const stackExchange: KeylessSource = {
  id: "stack_exchange",
  name: "Stack Exchange",
  sites: ["stackoverflow.com", "stackexchange.com", "superuser.com", "serverfault.com", "askubuntu.com", "mathoverflow.net", "stackapps.com"],
  fallback: true,
  dates: true,
  hosts: (filters) => [stackSite(filters).host, "api.stackexchange.com"],
  async search(query, filters, _market, signal) {
    if (Date.now() < stackQuietUntil) throw new Error(`Stack Exchange asked to wait until ${new Date(stackQuietUntil).toTimeString().slice(0, 5)} before the next search.`);
    const site = stackSite(filters);
    const url = new URL("https://api.stackexchange.com/2.3/search/advanced");
    for (const [key, value] of Object.entries({ q: query, site: site.api, order: "desc", sort: "relevance", pagesize: "8" })) url.searchParams.set(key, value);
    if (filters.freshness) url.searchParams.set("fromdate", String(Math.floor((Date.now() - FRESH_DAYS[filters.freshness]! * DAY) / 1000)));
    const reply = await researchGet(url, { service: "Stack Exchange", signal, timeoutMs: 10_000 });
    // Over its keyless quota or too fast: its own words (`error_message`), then not asked until it allows.
    const data = jsonOf<{ items?: Array<{ title?: string; link?: string; score?: number; answer_count?: number; is_answered?: boolean; creation_date?: number; tags?: string[] }>; backoff?: number; error_message?: string; quota_remaining?: number }>("Stack Exchange", reply.status === 400 ? { ...reply, status: 200 } : reply);
    if (data.backoff) stackQuietUntil = Date.now() + Math.min(data.backoff, 3_600) * 1000;
    if (data.error_message) {
      stackQuietUntil = Math.max(stackQuietUntil, Date.now() + 10 * 60_000);
      throw new Error(`Stack Exchange refused the search: ${plain(data.error_message).slice(0, 160)}`);
    }
    if (data.quota_remaining === 0) stackQuietUntil = Math.max(stackQuietUntil, Date.now() + 60 * 60_000);
    return (data.items ?? []).flatMap((item) => {
      if (!item.title || !item.link || !/^https:\/\//.test(item.link)) return [];
      const tags = item.tags?.length ? `; tagged ${item.tags.slice(0, 5).join(", ")}` : "";
      const answers = `${item.answer_count ?? 0} answer${item.answer_count === 1 ? "" : "s"}${item.is_answered ? ", one accepted or upvoted" : ""}`;
      return [{ title: plain(item.title), url: item.link, snippet: `A question with ${item.score ?? 0} votes and ${answers}${tags}.`, ...(item.creation_date ? { published: new Date(item.creation_date * 1000).toISOString().slice(0, 10) } : {}) }];
    });
  },
};

/** MDN's language: the market's when MDN has it ("fr-CA" is fr), else English. */
const MDN_LOCALES: Record<string, string> = { de: "de", es: "es", fr: "fr", ja: "ja", ko: "ko", pt: "pt-BR", ru: "ru", zh: "zh-CN" };
const mdnLocale = (market: string | null) => MDN_LOCALES[(market ?? "").split("-")[0]!.toLowerCase()] ?? "en-US";

const mdn: KeylessSource = {
  id: "mdn",
  name: "MDN",
  sites: ["developer.mozilla.org"],
  fallback: true,
  // Its search has no date filter: reference pages, kept up to date.
  dates: false,
  hosts: () => ["developer.mozilla.org"],
  async search(query, _filters, market, signal) {
    const url = new URL("https://developer.mozilla.org/api/v1/search");
    for (const [key, value] of Object.entries({ q: query, locale: mdnLocale(market), size: "8" })) url.searchParams.set(key, value);
    const reply = await researchGet(url, { service: "MDN", signal, timeoutMs: 10_000 });
    if (reply.status !== 200) throw new Error(`MDN's search answered ${reply.status}.`);
    const data = jsonOf<{ documents?: Array<{ title?: string; mdn_url?: string; summary?: string }> }>("MDN", reply);
    return (data.documents ?? []).flatMap((doc) => (doc.title && doc.mdn_url?.startsWith("/") ? [{ title: plain(doc.title), url: `https://developer.mozilla.org${doc.mdn_url}`, snippet: plain(doc.summary ?? "").slice(0, 300) }] : []));
  },
};

const npm: KeylessSource = {
  id: "npm",
  name: "npm",
  sites: ["npmjs.com"],
  dates: true,
  hosts: () => ["www.npmjs.com", "registry.npmjs.org"],
  async search(query, filters, _market, signal) {
    const url = new URL("https://registry.npmjs.org/-/v1/search");
    url.searchParams.set("text", query);
    url.searchParams.set("size", "8");
    const reply = await researchGet(url, { service: "npm", signal, timeoutMs: 10_000 });
    if (reply.status !== 200) throw new Error(`npm's search answered ${reply.status}.`);
    const data = jsonOf<{ objects?: Array<{ package?: { name?: string; version?: string; description?: string; date?: string }; downloads?: { weekly?: number } }> }>("npm", reply);
    // Its search has no date filter: kept to the time asked by each package's last release.
    const since = filters.freshness ? new Date(Date.now() - FRESH_DAYS[filters.freshness]! * DAY).toISOString().slice(0, 10) : null;
    return (data.objects ?? []).flatMap((row) => {
      const pkg = row.package;
      if (!pkg?.name || !/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(pkg.name)) return [];
      const published = pkg.date?.slice(0, 10);
      if (since && (!published || published < since)) return [];
      const weekly = row.downloads?.weekly !== undefined ? ` ${row.downloads.weekly.toLocaleString("en-US")} downloads a week.` : "";
      return [{ title: `${pkg.name}${pkg.version ? ` ${pkg.version}` : ""}`, url: `https://www.npmjs.com/package/${pkg.name}`, snippet: `${plain(pkg.description ?? "No description.").slice(0, 300)}${weekly}`, ...(published ? { published } : {}) }];
    });
  },
};

/**
 * PyPI's project names a search may mean: its words joined ("python dateutil" is python-dateutil), and each telling word
 * (three at most). A longer search is a question, and PyPI, with no search API, cannot answer it.
 */
const PYPI_SKIP = new Set(["a", "an", "the", "of", "in", "on", "for", "and", "or", "to", "how", "what", "with", "python", "package", "library", "pip", "install"]);
const pypiNames = (query: string) => {
  const all = query.toLowerCase().split(/\s+/).filter(Boolean);
  // A question, not a project's name: nothing to look up.
  if (all.length > 4 || !all.every((word) => /^[a-z0-9][a-z0-9._-]*$/.test(word))) return [];
  const words = all.filter((word) => !PYPI_SKIP.has(word));
  return [...new Set([...(all.length > 1 ? [all.join("-")] : []), ...(words.length > 1 ? [words.join("-")] : []), ...words.slice(0, 3)])].filter((name) => name.length <= 80);
};

const pypi: KeylessSource = {
  id: "pypi",
  name: "PyPI",
  sites: ["pypi.org"],
  // Each project's newest release date is checked against the time asked.
  dates: true,
  hosts: () => ["pypi.org"],
  async search(query, filters, _market, signal) {
    const since = filters.freshness ? new Date(Date.now() - FRESH_DAYS[filters.freshness]! * DAY).toISOString().slice(0, 10) : null;
    const found: EngineHit[] = [];
    for (const name of pypiNames(query)) {
      const reply = await researchGet(new URL(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`), { service: "PyPI", signal, timeoutMs: 10_000 });
      if (reply.status === 404) continue;
      if (reply.status !== 200) throw new Error(`PyPI answered ${reply.status}.`);
      const data = jsonOf<{ info?: { name?: string; version?: string; summary?: string | null; project_url?: string }; urls?: Array<{ upload_time_iso_8601?: string }> }>("PyPI", reply);
      if (!data.info?.name) continue;
      const published = data.urls?.[0]?.upload_time_iso_8601?.slice(0, 10);
      if (since && (!published || published < since)) continue;
      const url = `https://pypi.org/project/${encodeURIComponent(data.info.name)}/`;
      if (!found.some((hit) => hit.url === url)) found.push({ title: `${data.info.name}${data.info.version ? ` ${data.info.version}` : ""}`, url, snippet: plain(data.info.summary ?? "A Python package.").slice(0, 300), ...(published ? { published } : {}) });
    }
    return found;
  },
};

/** Every keyless source, in the order they are asked. */
export const KEYLESS_SOURCES: readonly KeylessSource[] = [hackerNews, github, arxiv, stackExchange, npm, pypi, mdn, wikipedia];

/** Whether a source searches a site ("en.wikipedia.org" is on wikipedia.org). */
export function sourceCovers(source: KeylessSource, site: string): boolean {
  const host = site.toLowerCase().replace(/^www\./, "");
  return source.sites.some((own) => host === own || host.endsWith(`.${own}`));
}
