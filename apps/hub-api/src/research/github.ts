/**
 * Public GitHub repositories for the research tools: a repository's facts and licence, a name search, and a
 * README. Without a sign-in GitHub allows 60 API requests an hour from one address (`/search` 10 a minute); a
 * server `GITHUB_TOKEN` raises that (research/http.ts sends it to the API only). A README comes from
 * raw.githubusercontent.com, outside that count.
 */
import { jsonOf, refusal, researchGet, ResearchError, type ResearchReply } from "./http.js";

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
/** github.com paths that are GitHub's own pages, not an owner. */
const NOT_OWNERS = new Set(["orgs", "topics", "features", "sponsors", "marketplace", "settings", "login", "about", "pricing", "collections", "explore", "trending", "apps", "site", "search", "issues", "pulls", "notifications", "enterprise", "security", "readme", "customer-stories"]);

/** "owner/name" from owner/name, a github.com link (with any path after it) or a clone address; null otherwise. */
export function parseRepo(text: string): string | null {
  const value = text.trim().replace(/^git\+/, "");
  const linked = /^(?:https?:\/\/)?(?:www\.)?github\.com[/:]([^/\s?#]+)\/([^/\s?#]+)/i.exec(value) ?? /^git@github\.com:([^/\s]+)\/([^/\s]+)$/i.exec(value);
  const bare = /^([^/\s:]+)\/([^/\s:]+)$/.exec(value);
  const found = linked ?? (/github\.com|^[a-z]+:\/\//i.test(value) ? null : bare);
  if (!found) return null;
  const owner = found[1]!;
  const name = found[2]!.replace(/\.git$/i, "").replace(/[.,;:)]+$/, "");
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === ".." || NOT_OWNERS.has(owner.toLowerCase())) return null;
  return `${owner}/${name}`;
}

const CODE = String.raw`(?:code(?:base)?|source[- ]code|implementation)s?`;
/**
 * Code-release phrases ("our code is available at", "Code:", "we release our code", "official implementation",
 * "source code at"). Loose words are not enough: "implementation", "we provide" or "our models" alone say nothing
 * about which link is the paper's own code.
 */
const RELEASES = [
  // "Our code (and models) is/are (publicly) available | released | open-sourced | hosted | found …"
  new RegExp(String.raw`\b(?:(?:our|the|all|full)\s+)?${CODE}(?:\s*(?:,|and)\s*(?:the\s+)?[\w-]+){0,3}\s+(?:is|are|will be|has been|have been|can be|is being|shall be)\s+(?:made\s+)?(?:publicly\s+|openly\s+|freely\s+)?(?:available|released|open[- ]?sourced|hosted|found|accessed|accessible)\b`, "i"),
  // "We (will) release | open-source | publish | share | make (our) code …"
  new RegExp(String.raw`\bwe\s+(?:will\s+|also\s+)?(?:release|open[- ]?source|publish|share|make)\s+(?:(?:our|the|all)\s+)?${CODE}\b`, "i"),
  // "official implementation | code | repository"
  /\bofficial\s+(?:[\w-]+\s+){0,2}?(?:code(?:base)?|implementation|repository|repo)\b/i,
  // "Code: <link>", "Source code at <link>", "Code available at <link>", right before the link.
  new RegExp(String.raw`\b(?:${CODE}(?:\s*(?:,|and|&)\s*(?:the\s+)?[\w-]+){0,3}|github|project code)\s*(?:(?:is\s+|are\s+)?available\s+)?(?:at|on|here|from)?\s*:?\s*\(?\s*$`, "i"),
];
/** Words between a release phrase and the link that make the link someone else's (what the paper builds on). */
const NOT_THEIRS = /\b(?:based on|built (?:up)?on|build(?:s|ing)? (?:up)?on|extend(?:s|ing)?|following|follows?|using|uses|adapted from|forked from|derived from|on top of|instead of|unlike|compared? (?:to|with)|against|baselines?|benchmarks?|datasets?|prior|previous|existing|third[- ]party|others?')\b/i;

/** A release phrase in this text before a link (its own sentence), close to the link and with nothing in between that gives it to another work. */
function releasedBefore(sentence: string): boolean {
  for (const pattern of RELEASES) {
    const matches = [...sentence.matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`))];
    const last = matches.at(-1);
    if (!last) continue;
    const gap = sentence.slice(last.index! + last[0].length);
    // The phrase's own words count too: "prior implementations and benchmarks at" is someone else's code.
    if (gap.length <= 80 && !NOT_THEIRS.test(gap) && !NOT_THEIRS.test(last[0]) && !/github\.com\//i.test(gap)) return true;
  }
  return false;
}

/**
 * The github.com repositories a text links, each once, in order, and whether the text gives it as the paper's own
 * code: a code-release phrase in the link's own sentence, close before it. A benchmark, dataset or tool the paper
 * uses or builds on has none.
 */
export function linkedRepos(text: string): Array<{ url: string; released: boolean }> {
  const found: Array<{ url: string; released: boolean }> = [];
  for (const match of text.matchAll(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+/gi)) {
    const repo = parseRepo(match[0]);
    if (!repo || repo.toLowerCase().startsWith("arxiv/")) continue;
    const url = `https://github.com/${repo}`;
    const before = text.slice(Math.max(0, match.index! - 200), match.index!);
    // Only the link's own sentence: from the last full stop that ends one.
    const sentence = before.split(/[.!?;]\s+(?=\S)/).at(-1) ?? before;
    const released = releasedBefore(sentence);
    const same = found.find((row) => row.url.toLowerCase() === url.toLowerCase());
    if (same) same.released ||= released;
    else found.push({ url, released });
  }
  return found;
}

export type RepoFacts = {
  fullName: string;
  url: string;
  description: string | null;
  stars: number;
  forks: number | null;
  openIssues: number | null;
  defaultBranch: string;
  /** The last push to any branch, ISO. */
  pushedAt: string | null;
  /** The licence's SPDX id, as GitHub detects it from the licence file; null when it has none or cannot name it. */
  license: string | null;
  licenseName: string | null;
  licenseNote?: string;
  archived: boolean;
  fork: boolean;
  language: string | null;
  topics: string[];
  homepage: string | null;
};

type ApiRepo = {
  full_name: string;
  html_url: string;
  description?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  default_branch?: string;
  pushed_at?: string | null;
  archived?: boolean;
  fork?: boolean;
  language?: string | null;
  topics?: string[];
  homepage?: string | null;
  license?: { spdx_id?: string | null; name?: string | null } | null;
};

const API = { service: "GitHub", accept: "application/vnd.github+json", headers: { "X-GitHub-Api-Version": "2022-11-28" } };

/** GitHub's limit without a sign-in is used up (its search's is per minute, the rest per hour): when it resets. */
function limitReached(reply: ResearchReply): string | null {
  if (![403, 429].includes(reply.status) || reply.headers.get("x-ratelimit-remaining") !== "0") return null;
  const reset = Number(reply.headers.get("x-ratelimit-reset"));
  const at = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : null;
  const limit = reply.headers.get("x-ratelimit-limit") ?? "60";
  const whose = process.env.GITHUB_TOKEN?.trim() ? "for this server's token" : "without a sign-in";
  const per = reply.headers.get("x-ratelimit-resource") === "search" ? "searches a minute" : "requests an hour";
  return `GitHub's limit of ${limit} ${per} ${whose} is used up${at ? ` until ${at.slice(11, 16)} UTC on ${at.slice(0, 10)}` : ""}.`;
}

export class GitHubLimitError extends ResearchError {}

function checked(reply: ResearchReply, notFound: string): void {
  const limited = limitReached(reply);
  if (limited) throw new GitHubLimitError(limited);
  if (reply.status === 403 && /rate limit/i.test(reply.text)) throw new GitHubLimitError("GitHub is limiting requests without a sign-in from this server right now. Try again in a few minutes.");
  if (reply.status < 200 || reply.status >= 300) throw new ResearchError(refusal("GitHub", reply, notFound));
}

/** A public repository's facts and licence (`GET /repos/{owner}/{name}`). */
export async function githubRepo(fullName: string, options: { signal?: AbortSignal } = {}): Promise<RepoFacts> {
  const [owner, name] = fullName.split("/") as [string, string];
  const reply = await researchGet(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, { ...API, signal: options.signal });
  checked(reply, `has no public repository ${fullName}`);
  const row = jsonOf<ApiRepo>("GitHub", reply);
  const spdx = row.license?.spdx_id ?? null;
  const named = spdx && spdx !== "NOASSERTION" ? spdx : null;
  return {
    fullName: row.full_name,
    url: row.html_url,
    description: row.description ?? null,
    stars: row.stargazers_count ?? 0,
    forks: row.forks_count ?? null,
    openIssues: row.open_issues_count ?? null,
    defaultBranch: row.default_branch ?? "main",
    pushedAt: row.pushed_at ?? null,
    license: named,
    licenseName: row.license?.name ?? null,
    ...(!row.license
      ? { licenseNote: "GitHub finds no licence file: without one, the code is all rights reserved by default. Check the README for licence terms." }
      : !named
        ? { licenseNote: "GitHub could not name the licence (NOASSERTION): read the repository's LICENSE file for its terms." }
        : {}),
    archived: row.archived ?? false,
    fork: row.fork ?? false,
    language: row.language ?? null,
    topics: row.topics ?? [],
    homepage: row.homepage || null,
  };
}

export type RepoHit = { fullName: string; url: string; stars: number; description: string | null };

/** GitHub's repository search, best match first (`GET /search/repositories`). */
export async function searchRepos(query: string, options: { signal?: AbortSignal; perPage?: number } = {}): Promise<RepoHit[]> {
  const url = new URL("https://api.github.com/search/repositories");
  url.searchParams.set("q", query);
  url.searchParams.set("per_page", String(options.perPage ?? 5));
  const reply = await researchGet(url, { ...API, signal: options.signal });
  checked(reply, "found nothing");
  const data = jsonOf<{ items?: ApiRepo[] }>("GitHub", reply);
  return (data.items ?? []).map((row) => ({ fullName: row.full_name, url: row.html_url, stars: row.stargazers_count ?? 0, description: row.description ?? null }));
}

/** A repository's README text from its default branch, or null when it has none (or it could not be read). */
export async function readmeOf(fullName: string, options: { signal?: AbortSignal } = {}): Promise<string | null> {
  const [owner, name] = fullName.split("/") as [string, string];
  for (const file of ["README.md", "README.rst", "README"]) {
    try {
      const reply = await researchGet(`https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/HEAD/${file}`, { service: "GitHub", accept: "text/plain", signal: options.signal, timeoutMs: 10_000 });
      if (reply.status === 200) return reply.text.slice(0, 200_000);
      if (reply.status !== 404) return null;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      return null;
    }
  }
  return null;
}
