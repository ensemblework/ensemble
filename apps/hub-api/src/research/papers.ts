/**
 * Papers for the research tools: search arXiv and Semantic Scholar (by relevance, or newest first within the
 * years asked), find a paper by its arXiv id, link, DOI or title, find its official code, and papers related to
 * it. Every link is one a service returned (an arXiv id becomes its abs page, a DOI its doi.org link); nothing
 * is guessed. Neither service needs a key: Semantic Scholar without one is often busy, so arXiv carries on alone.
 * The arXiv and Semantic Scholar calls follow Hermes Agent's arxiv skill (MIT, skills/research/arxiv/SKILL.md).
 */
import { githubRepo, linkedRepos, NOT_THEIRS, parseRepo, readmeOf, searchRepos, type RepoFacts } from "./github.js";
import { decodeEntities, jsonOf, refusal, researchGet, ResearchError, xmlField } from "./http.js";

export interface Paper {
  title: string;
  /** Up to four names, then "et al.". */
  authors: string;
  /** First posted on arXiv, else published, YYYY-MM-DD. */
  date: string | null;
  year: number | null;
  venue: string;
  citations: number | null;
  /** Without its version ("2407.08608"). */
  arxivId: string | null;
  /** https://arxiv.org/abs/<id>, only for an id arXiv or Semantic Scholar gave. */
  absUrl: string | null;
  semanticScholarId: string | null;
  /** The best link the services gave: the arXiv page, else the DOI, else Semantic Scholar's page. */
  url: string;
  abstract: string;
  /** github.com links the paper's own abstract or arXiv comment gives as its code ("our code is available at", "Code:"). */
  codeLinks: string[];
  /** Other github.com links it gives: a benchmark, a dataset or a tool it uses. */
  otherLinks: string[];
  source: "arxiv" | "semantic_scholar" | "both";
}

/** A paper with what the code search reads: every author's name and the arXiv comment. */
type Found = Paper & { names: string[]; comment: string };

export type PaperSort = "relevance" | "newest";

const ARXIV = "https://export.arxiv.org/api/query";
const S2 = "https://api.semanticscholar.org/graph/v1";
const S2_FIELDS = "paperId,title,year,publicationDate,authors,venue,citationCount,url,abstract,externalIds";
const S2_LIST_FIELDS = "paperId,title,year,publicationDate,authors,venue,citationCount,url,externalIds";
const STOP = new Set(["a", "an", "and", "the", "of", "for", "in", "on", "to", "with", "via", "by", "is", "are", "from", "at", "as", "or", "its", "their", "towards", "toward", "using"]);

const arxivAbs = (id: string) => `https://arxiv.org/abs/${id}`;
/** A text's GitHub links: those it gives as the paper's code, and the rest. */
const links = (text: string) => {
  const found = linkedRepos(text);
  return { codeLinks: found.filter((row) => row.released).map((row) => row.url), otherLinks: found.filter((row) => !row.released).map((row) => row.url) };
};
/** Lower-case words and digits only: titles compared as people read them. */
const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const authorList = (names: readonly string[]) => names.slice(0, 4).join(", ") + (names.length > 4 ? " et al." : "");
const clip = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, chars - 1).replace(/\s+\S*$/, "")}…` : text);

/** An arXiv id in a text (an id, arXiv:id, an abs or pdf link, a Hugging Face papers link), without its version. */
export function arxivIdOf(text: string): string | null {
  const modern = /(?:^|[^\d.])(\d{4}\.\d{4,5})(?:v\d+)?(?![\d])/.exec(text);
  if (modern) return modern[1]!;
  const old = /\b([a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?\b/.exec(text);
  return old ? old[1]! : null;
}

// arXiv

function arxivEntries(xml: string, abstractChars: number): Found[] {
  return xml
    .split(/<entry>/)
    .slice(1)
    .flatMap((entry): Found[] => {
      const id = arxivIdOf(xmlField(entry, "id"));
      const title = xmlField(entry, "title");
      if (!id || !title || /^error$/i.test(title)) return [];
      const names = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((match) => xmlField(`<n>${match[1]}</n>`, "n")).filter(Boolean);
      const summary = xmlField(entry, "summary");
      const comment = xmlField(entry, "arxiv:comment");
      const date = xmlField(entry, "published").slice(0, 10) || null;
      return [
        {
          title,
          authors: authorList(names),
          names,
          date,
          year: date ? Number(date.slice(0, 4)) : null,
          venue: xmlField(entry, "arxiv:journal_ref") || "arXiv",
          citations: null,
          arxivId: id,
          absUrl: arxivAbs(id),
          semanticScholarId: null,
          url: arxivAbs(id),
          abstract: clip(summary, abstractChars),
          ...links(`${summary} ${comment}`),
          comment,
          source: "arxiv",
        },
      ];
    });
}

/** Words of a query as arXiv's search takes them: letters, digits, hyphens and dots, at most ten. */
function queryWords(text: string, max = 10): string[] {
  return text
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}.-]+/gu, "").replace(/^[.-]+|[.-]+$/g, ""))
    .filter((word) => word.length > 0)
    .slice(0, max);
}

async function arxivQuery(params: Record<string, string>, signal: AbortSignal | undefined, abstractChars: number): Promise<Found[]> {
  const url = new URL(ARXIV);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const reply = await researchGet(url, { service: "arXiv", accept: "application/atom+xml", signal, timeoutMs: 15_000 });
  if (reply.status !== 200) throw new ResearchError(refusal("arXiv", reply));
  return arxivEntries(reply.text, abstractChars);
}

function arxivSearch(query: string, options: { limit: number; fromYear?: number; toYear?: number; sort: PaperSort; signal?: AbortSignal; abstractChars: number }): Promise<Found[]> {
  const words = queryWords(query);
  if (!words.length) return Promise.resolve([]);
  let search = words.map((word) => `all:${word}`).join(" AND ");
  // The years go into the search itself, so a relevance search finds that window's best papers, not the best overall filtered afterwards.
  if (options.fromYear || options.toYear) search += ` AND submittedDate:[${options.fromYear ?? 1991}01010000 TO ${options.toYear ?? 2100}12312359]`;
  return arxivQuery(
    { search_query: search, start: "0", max_results: String(options.limit), sortBy: options.sort === "newest" ? "submittedDate" : "relevance", sortOrder: "descending" },
    options.signal,
    options.abstractChars,
  );
}

// Semantic Scholar

type S2Paper = {
  paperId?: string;
  title?: string;
  year?: number | null;
  publicationDate?: string | null;
  authors?: Array<{ name: string }>;
  venue?: string | null;
  citationCount?: number | null;
  url?: string | null;
  abstract?: string | null;
  externalIds?: { ArXiv?: string; DOI?: string } | null;
};

function fromScholar(row: S2Paper, abstractChars: number): Found | null {
  if (!row.title) return null;
  const arxivId = row.externalIds?.ArXiv ? (arxivIdOf(row.externalIds.ArXiv) ?? row.externalIds.ArXiv) : null;
  const doi = row.externalIds?.DOI ?? null;
  const names = (row.authors ?? []).map((author) => author.name);
  const abstract = row.abstract ?? "";
  return {
    title: row.title,
    authors: authorList(names),
    names,
    date: row.publicationDate ?? null,
    year: row.year ?? (row.publicationDate ? Number(row.publicationDate.slice(0, 4)) : null),
    venue: row.venue ?? "",
    citations: row.citationCount ?? null,
    arxivId,
    absUrl: arxivId ? arxivAbs(arxivId) : null,
    semanticScholarId: row.paperId ?? null,
    url: arxivId ? arxivAbs(arxivId) : doi ? `https://doi.org/${doi}` : (row.url ?? ""),
    abstract: clip(abstract, abstractChars),
    ...links(abstract),
    comment: "",
    source: "semantic_scholar",
  };
}

async function scholarGet<T>(path: string, params: Record<string, string>, signal: AbortSignal | undefined, notFound?: string): Promise<T> {
  const url = new URL(path.startsWith("https://") ? path : `${S2}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return jsonOf<T>("Semantic Scholar", await researchGet(url, { service: "Semantic Scholar", signal, timeoutMs: 15_000 }), notFound);
}

async function scholarSearch(query: string, options: { limit: number; fromYear?: number; toYear?: number; signal?: AbortSignal; abstractChars: number }): Promise<Found[]> {
  const params: Record<string, string> = { query, limit: String(options.limit), fields: S2_FIELDS };
  if (options.fromYear || options.toYear) params.year = `${options.fromYear ?? ""}-${options.toYear ?? ""}`;
  const data = await scholarGet<{ data?: S2Paper[] }>("/paper/search", params, options.signal);
  return (data.data ?? []).flatMap((row) => fromScholar(row, options.abstractChars) ?? []);
}

// Search

/**
 * One row per paper: Semantic Scholar's citations, venue and id join arXiv's row for the same paper, found by its
 * arXiv id, else by the same title in the same year. Two rows of one service are two papers.
 */
function merge(lists: Found[][]): Found[] {
  const rows: Found[] = [];
  const find = (paper: Found) =>
    rows.find(
      (row) =>
        (paper.arxivId && row.arxivId === paper.arxivId) ||
        (!(paper.arxivId && row.arxivId) && row.source !== "both" && row.source !== paper.source && row.year !== null && row.year === paper.year && norm(row.title) === norm(paper.title)),
    );
  for (const paper of lists.flat()) {
    const same = find(paper);
    if (!same) {
      rows.push({ ...paper });
      continue;
    }
    const arxiv = same.source !== "semantic_scholar" ? same : paper;
    const scholar = same.source === "semantic_scholar" ? same : paper;
    Object.assign(same, {
      ...arxiv,
      semanticScholarId: scholar.semanticScholarId ?? arxiv.semanticScholarId,
      citations: scholar.citations ?? arxiv.citations,
      venue: scholar.venue && !/arxiv/i.test(scholar.venue) ? scholar.venue : arxiv.venue,
      abstract: arxiv.abstract || scholar.abstract,
      codeLinks: [...new Set([...arxiv.codeLinks, ...scholar.codeLinks])],
      otherLinks: [...new Set([...arxiv.otherLinks, ...scholar.otherLinks])].filter((url) => !arxiv.codeLinks.includes(url) && !scholar.codeLinks.includes(url)),
      source: arxiv === scholar ? arxiv.source : "both",
    });
  }
  return rows;
}

/** The two lists taken in turn, Semantic Scholar's first: each ranks by relevance its own way. */
function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if (index < a.length) out.push(a[index]!);
    if (index < b.length) out.push(b[index]!);
  }
  return out;
}

const publicPaper = ({ names: _names, comment: _comment, ...paper }: Found): Paper => paper;

/**
 * Papers on a topic from Semantic Scholar and arXiv, one row per paper: by relevance, or `newest` first (arXiv
 * asked for its newest submissions). The years go into both searches. A service that fails is a note while the
 * other answers; both failing is a ResearchError.
 */
export async function searchPapers(
  query: string,
  options: { limit?: number; fromYear?: number; toYear?: number; sort?: PaperSort; signal?: AbortSignal; abstractChars?: number } = {},
): Promise<{ papers: Paper[]; notes: string[] }> {
  const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
  const sort = options.sort ?? "relevance";
  const abstractChars = options.abstractChars ?? 900;
  const notes: string[] = [];
  const failed = (service: string) => (error: unknown) => {
    if (options.signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    notes.push(message.startsWith(service) ? message : `${service}: ${message}`);
    return null;
  };
  const shared = { limit, fromYear: options.fromYear, toYear: options.toYear, signal: options.signal, abstractChars };
  const [scholar, preprints] = await Promise.all([scholarSearch(query, shared).catch(failed("Semantic Scholar")), arxivSearch(query, { ...shared, sort }).catch(failed("arXiv"))]);
  if (!scholar && !preprints) throw new ResearchError(notes.join(" "));
  const inYears = (paper: Found) => (!options.fromYear || (paper.year ?? 0) >= options.fromYear) && (!options.toYear || (paper.year ?? 9999) <= options.toYear);
  let papers = merge(sort === "newest" ? [preprints ?? [], scholar ?? []] : [interleave(scholar ?? [], preprints ?? [])]).filter(inYears);
  if (sort === "newest") papers = papers.map((paper, order) => ({ paper, order })).sort((a, b) => (b.paper.date ?? "").localeCompare(a.paper.date ?? "") || a.order - b.order).map((row) => row.paper);
  return { papers: papers.slice(0, limit).map(publicPaper), notes };
}

// One paper

/** How well a title answers what was asked: 3 the title or its name before the colon, 2 its start, 1 most of its words. */
function titleScore(title: string, wanted: string): number {
  const have = norm(title);
  const want = norm(wanted);
  if (!want) return 0;
  if (have === want || norm(title.split(":")[0]!) === want) return 3;
  if (have.startsWith(`${want} `)) return 2;
  const a = new Set(have.split(" "));
  const b = new Set(want.split(" "));
  const shared = [...b].filter((word) => a.has(word)).length;
  return shared / new Set([...a, ...b]).size >= 0.75 ? 1 : 0;
}

/** The entry that is the paper asked for by title; the earliest of equally good matches (the original, not a follow-up). */
function bestByTitle(entries: Found[], wanted: string): Found | null {
  const scored = entries.map((entry) => ({ entry, score: titleScore(entry.title, wanted) })).filter((row) => row.score > 0);
  scored.sort((a, b) => b.score - a.score || (a.entry.date ?? "9").localeCompare(b.entry.date ?? "9"));
  return scored[0]?.entry ?? null;
}

async function arxivById(id: string, signal?: AbortSignal): Promise<Found | null> {
  const [entry] = await arxivQuery({ id_list: id, max_results: "1" }, signal, 1_500);
  return entry ?? null;
}

/**
 * The paper a reference names: an arXiv id or link, a DOI, or a title (arXiv's title search, then Semantic
 * Scholar's title match). A ResearchError when neither finds it.
 */
export async function resolvePaper(reference: string, options: { signal?: AbortSignal } = {}): Promise<{ paper: Found; notes: string[] }> {
  const { signal } = options;
  const notes: string[] = [];
  const note = (error: unknown) => {
    if (signal?.aborted) throw error;
    notes.push(error instanceof Error ? error.message : String(error));
    return null;
  };
  const scholarPaper = async (id: string) => {
    const row = await scholarGet<S2Paper>(`/paper/${id}`, { fields: S2_FIELDS }, signal, "has no such paper").catch(note);
    const found = row ? fromScholar(row, 1_500) : null;
    // Semantic Scholar knows its arXiv id: arXiv's own entry carries the comment the code search reads.
    const fromArxiv = found?.arxivId ? await arxivById(found.arxivId, signal).catch(note) : null;
    return fromArxiv ? merge([[fromArxiv], [found!]])[0]! : found;
  };
  const id = /arxiv|^\s*[\d.v]+\s*$|^[a-z-]+(\.[A-Z]{2})?\/\d{7}/i.test(reference) || /huggingface\.co\/papers\//i.test(reference) ? arxivIdOf(reference) : null;
  const doi = /\b(10\.\d{4,9}\/[^\s"<>]+)/.exec(reference)?.[1]?.replace(/[.,;)]+$/, "");
  let paper: Found | null = null;
  if (id) paper = (await arxivById(id, signal).catch(note)) ?? (await scholarPaper(`arXiv:${id}`));
  else if (doi) paper = await scholarPaper(`DOI:${encodeURIComponent(doi)}`);
  else {
    const title = reference.trim().replace(/^["“']|["”']$/g, "");
    const words = queryWords(title.replace(/:/g, " "), 12).filter((word) => !STOP.has(word.toLowerCase()));
    const entries = words.length ? await arxivQuery({ search_query: words.map((word) => `ti:${word}`).join(" AND "), max_results: "10", sortBy: "relevance" }, signal, 1_500).catch(note) : null;
    paper = entries ? bestByTitle(entries, title) : null;
    if (!paper) {
      const match = await scholarGet<{ data?: S2Paper[] }>("/paper/search/match", { query: title, fields: S2_FIELDS }, signal, "found no paper with that title").catch(note);
      // Semantic Scholar always names its closest title: it counts only when that is the title asked for.
      const row = match?.data?.[0];
      const found = row?.title && titleScore(row.title, title) > 0 ? fromScholar(row, 1_500) : null;
      const fromArxiv = found?.arxivId ? await arxivById(found.arxivId, signal).catch(note) : null;
      paper = fromArxiv ? merge([[fromArxiv], [found!]])[0]! : found;
    }
  }
  if (!paper) {
    const why = notes.filter((line) => !/has no such paper|found no paper/.test(line));
    throw new ResearchError(`Could not find that paper on arXiv or Semantic Scholar.${why.length ? ` ${why.join(" ")}` : ""} Pass its arXiv id or link (arxiv.org/abs/…), its DOI, or its exact title.`);
  }
  return { paper, notes: notes.filter((line) => !/has no such paper|found no paper/.test(line)) };
}

// Code

export type Confidence = "high" | "medium" | "low";

export type CodeRepo = {
  fullName: string;
  url: string;
  /** How it was found, and why it is that sure. */
  how: string;
  confidence: Confidence;
  /** True only at high: the paper itself gives it as its code. Below that it is a candidate. */
  official?: boolean;
  stars?: number;
  license?: string | null;
  licenseName?: string | null;
  licenseNote?: string;
  defaultBranch?: string;
  pushedAt?: string | null;
  description?: string | null;
};

const RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };
const repoOf = (url: string) => url.replace(/^https:\/\/github\.com\//, "");

/** The name a paper goes by: the part of its title before a colon, when that is short ("FlashAttention-3"). */
function shortName(title: string): string | null {
  const head = title.split(":")[0]!.trim();
  return head !== title.trim() && head.split(/\s+/).length <= 4 ? head : null;
}

/** A paper's name as words GitHub matches in a repository's name: "FlashAttention-3" is "Flash Attention". */
function nameWords(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter((word) => word && !/^v?\d+(\.\d+)*$/i.test(word))
    .join(" ");
}

/** An author whose surname is a word of the repository's owner or name (Tri Dao, Dao-AILab). */
function authorIn(fullName: string, names: readonly string[]): string | null {
  const words = fullName.toLowerCase().split(/[/._-]+/);
  for (const name of names) {
    const surname = name.trim().split(/\s+/).at(-1)?.toLowerCase().replace(/[^\p{L}]/gu, "") ?? "";
    if (surname.length >= 3 && words.some((word) => word === surname || (surname.length >= 4 && word.startsWith(surname)))) return name;
  }
  return null;
}

/** A README that calls itself a port, a reimplementation or unofficial is not the paper's own code. */
const UNOFFICIAL = /\bun-?official\b|\bre-?implement(?:ation|ations|ed|s)?\b|\bnot (?:the |an )?official\b|\bthird[- ]party\b|\bport(?:ed)? (?:of|to|from)\b/i;
/** A README that says it is the official code ("the official PyTorch implementation of …"). */
const OFFICIAL = /\bofficial\s+(?:[\w-]+\s+){0,3}?(?:code|codebase|implementation|repository|repo|release)\b/i;

/** A README's title and first paragraph, badges and images dropped: where it says what it is. */
function readmeOpening(readme: string): string {
  const lines = readme.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>/gi, " ").split(/\r?\n/);
  const kept: string[] = [];
  let paragraph = false;
  for (const line of lines) {
    const text = line.trim();
    if (!text) {
      if (paragraph) break;
      continue;
    }
    if (/^(?:#{1,6}\s|<\/?(?:p|div|h\d|a|br)\b)/i.test(text)) {
      if (paragraph) break;
      kept.push(text);
      continue;
    }
    kept.push(text);
    paragraph = true;
  }
  return kept.join("\n").slice(0, 800);
}

/** A README speaking of itself as a port ("This is an unofficial …"), wherever it says so. */
const SELF_UNOFFICIAL = /\bthis (?:is|repo(?:sitory)? is|project is|code(?:base)? is|implementation is)\s+(?:an?\s+|the\s+)?(?:un-?official|re-?implementation|port|third[- ]party)\b/i;

/**
 * What a README says about the paper: cites it (its arXiv id or title), names it, claims to be its official code, or
 * says it is not: in its opening (badges and images dropped), where a README says what it is, or anywhere as
 * "this is an unofficial …". An official README listing others' unofficial ports further down stays official.
 */
function readmeSays(readme: string, paper: Found, name: string | null) {
  const title = norm(paper.title);
  const cites = Boolean((paper.arxivId && readme.includes(paper.arxivId)) || (title.length > 20 && norm(readme).includes(title)));
  const names = Boolean(name && readme.toLowerCase().includes(name.toLowerCase()));
  const opening = readmeOpening(readme);
  const unofficial = UNOFFICIAL.test(opening) || SELF_UNOFFICIAL.test(readme);
  return { cites, names, unofficial, official: !unofficial && OFFICIAL.test(readme) };
}

/**
 * A GitHub search on the paper's name, each hit judged by its README. Citing the paper is not enough (a port or a
 * reader's notes cite it in their BibTeX): medium only when the README is about the paper and its owner carries an
 * author's name or it says it is the official code; never when it calls itself unofficial. The rest are low.
 */
async function searchedRepos(paper: Found, signal: AbortSignal | undefined, notes: string[]): Promise<CodeRepo[]> {
  const name = shortName(paper.title);
  const words = name ? nameWords(name) : queryWords(paper.title.replace(/:/g, " "), 12).filter((word) => !STOP.has(word.toLowerCase())).slice(0, 5).join(" ");
  if (!words.trim()) return [];
  let hits;
  try {
    hits = await searchRepos(`${words} in:name${name ? "" : ",description"}`, { signal, perPage: 5 });
  } catch (error) {
    if (signal?.aborted) throw error;
    notes.push(error instanceof Error ? error.message : String(error));
    return [];
  }
  return Promise.all(
    hits.slice(0, 3).map(async (hit): Promise<CodeRepo> => {
      const says = readmeSays((await readmeOf(hit.fullName, { signal })) ?? "", paper, name);
      const author = authorIn(hit.fullName, paper.names);
      const row = { fullName: hit.fullName, url: hit.url, stars: hit.stars };
      const found = `A GitHub search for “${words}” found it`;
      const about = says.names ? `names “${name}”` : "cites the paper";
      if ((says.cites || says.names) && !says.unofficial && (author || says.official))
        return { ...row, confidence: "medium", how: author ? `${found}: its README ${about} and its owner carries the name of the author ${author}.` : `${found}: its README ${about}, and its README says it is the official code.` };
      if (says.cites || says.names)
        return { ...row, confidence: "low", how: says.unofficial ? `${found}: its README ${about} but calls itself unofficial (a port or a reimplementation), so it is not the paper's own code.` : `${found}: its README ${about}, but nothing says it is the official code.` };
      return { ...row, confidence: "low", how: `${found} by name; its README does not name the paper.` };
    }),
  );
}

/**
 * Links a paper's full text gives as its own code. In the link's own sentence there must be a release in the paper's
 * name ("We open-source FlashAttention-3", "FlashAttention-3 is available at <link>") or in the authors' own words
 * ("our code is available at", "we release our implementation"). Nothing may stand between it and the link that
 * gives the link to another work ("built on", "using", a baseline: `NOT_THEIRS`), nor another link. The full text
 * cites many projects ("For DeepSpeed, the code is available at …", "we use the official implementation of MAE …");
 * only these are the paper's own.
 */
export function ownReleases(text: string, name: string | null): Set<string> {
  const found = new Set<string>();
  const escaped = name && name.length >= 3 ? name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : null;
  const phrases = [
    /\bour\s+(?:(?:source\s+)?code(?:base)?|implementation|repository|repo|models?\s+and\s+code)\b/gi,
    /\bwe\s+(?:will\s+|also\s+)?(?:release|open[- ]?source|publish|make\s+(?:\w+\s+){0,3}(?:available|public))\b/gi,
    ...(escaped ? [new RegExp(String.raw`\b${escaped}(?:'s\s+code)?\s+(?:is|are|will be|has been)\s+(?:publicly\s+|openly\s+|freely\s+)?(?:available|released|open[- ]?sourced|hosted)\b`, "gi")] : []),
  ];
  for (const match of text.matchAll(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+/gi)) {
    const repo = parseRepo(match[0]);
    if (!repo) continue;
    const before = text.slice(Math.max(0, match.index! - 240), match.index!);
    const sentence = before.split(/[.!?;]\s+(?=\S)/).at(-1) ?? before;
    const own = phrases.some((phrase) => {
      const last = [...sentence.matchAll(phrase)].at(-1);
      if (!last) return false;
      const gap = sentence.slice(last.index! + last[0].length);
      return gap.length <= 120 && !NOT_THEIRS.test(gap) && !/github\.com\//i.test(gap);
    });
    if (own) found.add(`https://github.com/${repo}`.toLowerCase());
  }
  return found;
}

/** Links of the arXiv page as text: an anchor's address in place of its words ("this https URL"), tags dropped. */
const pageText = (html: string) => decodeEntities(html.replace(/<a\b[^>]*\bhref="([^"]+)"[^>]*>[\s\S]*?<\/a>/gi, " $1 ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

/**
 * A paper's official code, in order of trust: a link the paper gives as its code (a code-release phrase beside it,
 * in its abstract, arXiv comment or arXiv page), or one it links whose README cites the paper and says it is the
 * official code (high); one it links otherwise, or whose README only cites the paper (medium); any README that
 * calls itself unofficial is low; the repository Hugging Face's paper page names (medium); a
 * GitHub search on its name, judged by each README (`searchedRepos`). The chosen repository (high or medium) comes
 * with its licence and stars; `official` only at high. The rest are candidates.
 */
export async function paperCode(reference: string, options: { signal?: AbortSignal } = {}): Promise<{ paper: Paper; repo: CodeRepo | null; candidates: CodeRepo[]; notes: string[]; checked: string[] }> {
  const { signal } = options;
  const { paper, notes } = await resolvePaper(reference, { signal });
  const soft = <T>(work: Promise<T>): Promise<T | null> =>
    work.catch((error: unknown) => {
      if (signal?.aborted) throw error;
      notes.push(error instanceof Error ? error.message : String(error));
      return null;
    });
  const name = shortName(paper.title);
  // A README that calls itself unofficial is never the paper's code, whatever links it; citing the paper is not enough for high.
  function judged(url: string, released: boolean, where: string): Promise<CodeRepo>;
  function judged(url: string, released: boolean, where: string, onlyIfCited: true): Promise<CodeRepo | null>;
  async function judged(url: string, released: boolean, where: string, onlyIfCited = false): Promise<CodeRepo | null> {
    const row = { fullName: repoOf(url), url };
    const readme = await readmeOf(row.fullName, { signal });
    const says = readme ? readmeSays(readme, paper, name) : null;
    if (onlyIfCited && !says?.cites) return null;
    if (says?.unofficial) return { ...row, confidence: "low", how: `The paper links it ${where}, but its README calls itself unofficial (a port or a reimplementation), so it is not the paper's own code.` };
    if (released) return { ...row, confidence: "high", how: `The paper gives it as its code ${where}.` };
    if (says?.cites && says.official) return { ...row, confidence: "high", how: `The paper links it ${where}, and its README cites the paper and says it is the official code.` };
    if (says?.cites) return { ...row, confidence: "medium", how: `The paper links it ${where}, and its README cites the paper, but nothing says it is the official code.` };
    return { ...row, confidence: "medium", how: `The paper links it ${where}, but not as its own code (it may be a benchmark, a dataset or a tool it uses).` };
  }
  const has = (level: Confidence) => candidates.some((row) => RANK[row.confidence] >= RANK[level]);
  // Where it looked, in order, for the answer to say plainly (keyless sources first; GitHub's search, limited without a sign-in, last).
  const checked = ["its abstract and arXiv comment"];
  let candidates: CodeRepo[] = await Promise.all([
    ...paper.codeLinks.map((url) => judged(url, true, "in its abstract or arXiv comment")),
    ...paper.otherLinks.slice(0, 3).map((url) => judged(url, false, "in its abstract or arXiv comment")),
  ]);
  if (!has("high") && paper.arxivId) {
    const page = await soft(researchGet(arxivAbs(paper.arxivId), { service: "arXiv", accept: "text/html", signal, timeoutMs: 15_000 }));
    if (page?.status === 200) checked.push("its arXiv page");
    const fresh = page?.status === 200 ? linkedRepos(pageText(page.text)).filter((link) => !candidates.some((row) => row.url.toLowerCase() === link.url.toLowerCase())) : [];
    candidates = [...candidates, ...(await Promise.all(fresh.slice(0, 3).map((link) => judged(link.url, link.released, "on its arXiv page"))))];
  }
  // The paper's own full text (arXiv's HTML version): "the code is available at …" is often only there. Only links it gives
  // as its code count: the full text cites many other projects' repositories.
  if (!has("high") && paper.arxivId) {
    const full = await soft(researchGet(`https://arxiv.org/html/${encodeURIComponent(paper.arxivId)}`, { service: "arXiv", accept: "text/html", signal, timeoutMs: 20_000 }));
    if (full?.status === 200) checked.push("its full text on arXiv");
    const text = full?.status === 200 ? pageText(full.text) : "";
    const own = ownReleases(text, name);
    const linked = text ? linkedRepos(text).filter((link) => !candidates.some((row) => row.url.toLowerCase() === link.url.toLowerCase())) : [];
    const mine = linked.filter((link) => own.has(link.url.toLowerCase())).slice(0, 2);
    // Any other link there is a project it cites: a candidate only when that project's README cites the paper.
    const cited = linked.filter((link) => !own.has(link.url.toLowerCase())).slice(0, 3);
    const theirs = await Promise.all(cited.map((link) => judged(link.url, false, "in its full text on arXiv", true)));
    candidates = [...candidates, ...(await Promise.all(mine.map((link) => judged(link.url, true, "in its full text on arXiv")))), ...theirs.filter((row): row is CodeRepo => row !== null)];
  }
  if (!has("medium") && paper.arxivId) {
    const reply = await soft(researchGet(`https://huggingface.co/api/papers/${encodeURIComponent(paper.arxivId)}`, { service: "Hugging Face", signal, timeoutMs: 10_000 }));
    if (reply?.status === 200) checked.push("Hugging Face's page for it");
    let named = "";
    try {
      named = reply?.status === 200 ? String((JSON.parse(reply.text || "{}") as { githubRepo?: unknown }).githubRepo ?? "") : "";
    } catch {
      // Not JSON (a web page, a sign-in): Hugging Face names nothing this time.
    }
    candidates = [...candidates, ...linkedRepos(named).map((link): CodeRepo => ({ fullName: repoOf(link.url), url: link.url, confidence: "medium", how: "Hugging Face's page for the paper links it as the paper's code." }))];
  }
  if (!has("medium")) {
    const before = notes.length;
    candidates = [...candidates, ...(await searchedRepos(paper, signal, notes))];
    if (notes.length === before) checked.push("GitHub's search");
  }
  candidates.sort((a, b) => RANK[b.confidence] - RANK[a.confidence] || (b.stars ?? 0) - (a.stars ?? 0));
  const best = candidates[0] && candidates[0].confidence !== "low" ? candidates[0] : null;
  let repo: CodeRepo | null = best ? { ...best, official: best.confidence === "high" } : null;
  if (best) {
    const facts: RepoFacts | null = await soft(githubRepo(best.fullName, { signal }));
    if (facts)
      repo = {
        ...repo!,
        fullName: facts.fullName,
        url: facts.url,
        stars: facts.stars,
        license: facts.license,
        licenseName: facts.licenseName,
        ...(facts.licenseNote ? { licenseNote: facts.licenseNote } : {}),
        defaultBranch: facts.defaultBranch,
        pushedAt: facts.pushedAt,
        description: facts.description,
      };
  }
  return { paper: publicPaper(paper), repo, candidates: candidates.filter((row) => row !== best), notes, checked };
}

// Related papers

export type RelatedKind = "similar" | "cites" | "cited_by";

/**
 * Papers related to one: Semantic Scholar's recommendations (`similar`), the papers it cites (`cites`) or the
 * papers citing it (`cited_by`). When Semantic Scholar will not answer, an arXiv search on the title's words,
 * said so in the notes.
 */
export async function relatedPapers(
  reference: string,
  options: { kind?: RelatedKind; limit?: number; signal?: AbortSignal } = {},
): Promise<{ paper: Paper; source: string; papers: Paper[]; notes: string[] }> {
  const { signal } = options;
  const kind = options.kind ?? "similar";
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 20);
  const { paper, notes } = await resolvePaper(reference, { signal });
  const key = paper.arxivId ? `arXiv:${paper.arxivId}` : paper.semanticScholarId;
  const itself = (row: Found) => (paper.arxivId && row.arxivId === paper.arxivId) || norm(row.title) === norm(paper.title);
  if (key) {
    try {
      const rows =
        kind === "similar"
          ? ((await scholarGet<{ recommendedPapers?: S2Paper[] }>(`https://api.semanticscholar.org/recommendations/v1/papers/forpaper/${key}`, { limit: String(limit), fields: S2_LIST_FIELDS }, signal, "has no recommendations for this paper")).recommendedPapers ?? [])
          : ((await scholarGet<{ data?: Array<{ citedPaper?: S2Paper; citingPaper?: S2Paper }> }>(`/paper/${key}/${kind === "cites" ? "references" : "citations"}`, { limit: String(limit), fields: S2_LIST_FIELDS }, signal, "has no such paper")).data ?? []).map(
              (row) => (kind === "cites" ? row.citedPaper : row.citingPaper) ?? {},
            );
      const papers = rows.flatMap((row) => fromScholar(row, 0) ?? []).filter((row) => !itself(row));
      return { paper: publicPaper(paper), source: `semantic_scholar_${kind === "similar" ? "recommendations" : kind === "cites" ? "references" : "citations"}`, papers: papers.slice(0, limit).map(publicPaper), notes };
    } catch (error) {
      if (signal?.aborted) throw error;
      notes.push(error instanceof Error ? error.message : String(error));
    }
  }
  // The title's distinctive words, any of them, by relevance.
  const words = queryWords(paper.title.replace(/:/g, " "), 12).filter((word) => !STOP.has(word.toLowerCase()) && word.length > 2);
  const name = shortName(paper.title);
  const terms = [...new Set([...(name ? nameWords(name).split(" ") : []), ...words])].slice(0, 6);
  const found = terms.length ? await arxivQuery({ search_query: terms.map((word) => `all:${word}`).join(" OR "), max_results: String(limit + 2), sortBy: "relevance", sortOrder: "descending" }, signal, 300) : [];
  notes.push("These come from an arXiv search on the paper's title words, not from Semantic Scholar: check that each is related before citing it.");
  return { paper: publicPaper(paper), source: "arxiv_search", papers: found.filter((row) => !itself(row)).slice(0, limit).map(publicPaper), notes };
}
