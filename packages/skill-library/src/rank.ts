/**
 * Ranking skills against what an agent is about to do (find-skill, docs/CONTEXT_BRIDGE.md §5.6): the owner's
 * and Ensemble's own, by BM25F over a skill's name, description, keywords, headings and the start of its text,
 * with light stemming, stopwords and a small table of developer synonyms. No embeddings and no network: the CLI
 * builds the index from its local copy and its install's share/skills, the hosted `/mcp` from one database read
 * and the compiled module.
 */
import type { SkillKind } from "@ensemble/shared-types";
import { frontMatterOf, readYaml } from "./skill-md.js";

/** The kinds find-skill ranks: the owner's (`learned`, `library`) and Ensemble's own (`ensemble`, docs/04 §2.1). */
export type FinderKind = SkillKind | "ensemble";

export type RankDoc = {
  id: string;
  name: string;
  slug?: string;
  kind: FinderKind;
  description?: string;
  /** Claude Code's `when_to_use`, read with the description. */
  whenToUse?: string;
  /** Tags, the catalog category and similar words. */
  keywords?: readonly string[];
  /** The skill's text: its headings and its first 2,000 characters are indexed (front matter is skipped). */
  body?: string;
  /** What the index reads of the text, worked out already where the text is not kept (the hosted find, Ensemble's skills): `indexedText`. */
  indexed?: IndexedText;
  /** Characters in the whole body. */
  size?: number;
  /** Repositories the skill is about (`owner/name` or a name): a library skill's source, its scope. */
  repos?: readonly string[];
  manualOnly?: boolean;
  /** When it was last used on this computer, in ms. */
  usedAt?: number;
};

export type RankQuery = {
  /** What the agent is about to do, in the task's own words. */
  task: string;
  repo?: string;
  /** Paths the agent will touch. */
  files?: readonly string[];
  kinds?: readonly FinderKind[];
  now?: number;
};

/** `coverage`: the share of the task's words it matched (a synonym counts for its word). */
export type RankedSkill = { id: string; score: number; coverage: number; why: string[] };

type Field = "name" | "description" | "keywords" | "headings" | "body";

const FIELDS: Record<Field, { weight: number; b: number }> = {
  name: { weight: 3, b: 0.3 },
  description: { weight: 2, b: 0.6 },
  keywords: { weight: 2, b: 0.3 },
  headings: { weight: 1, b: 0.5 },
  body: { weight: 0.5, b: 0.75 },
};
const FIELD_ORDER = Object.keys(FIELDS) as Field[];
const K1 = 1.2;
/** The start of a skill's text the index reads, after its front matter. */
export const INDEXED_START = 2_000;
/**
 * Scores are divided by the weight of a word only one skill has, so they read the same in a library of
 * five skills or five hundred. Below this a match is noise (one weak word in a long text).
 */
export const SCORE_FLOOR = 0.5;
/** And below this share of the best match. */
const RELATIVE_FLOOR = 0.25;
const SYNONYM_WEIGHT = 0.3;
const CONTEXT_WEIGHT = 0.3;
const LARGE_BODY = 50_000;
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;

const STOPWORDS = new Set(
  (
    "a an the and or but nor so to of in on at by for from with without into onto about over under up down out off " +
    "is are was were be been being am do does did done have has had having it its it's this that these those there here " +
    "i me my mine we us our you your yours he she they them their his her what which who whom whose when where why how " +
    "can could would should will shall may might must need needs want wants please let lets help just also very " +
    "some any all each every both either more most other such than then too only own same no not yes " +
    "use uses using used make makes get gets new now one two via etc ok if as"
  ).split(" "),
);

/** Lowercase word stems: `debugging` and `debugged` → `debug`, `fixes` → `fix`, `writer` → `writ`. */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (/(?:x|ch|sh|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  let cut = false;
  if (w.endsWith("ing") && w.length - 3 >= 3) {
    w = w.slice(0, -3);
    cut = true;
  } else if (w.endsWith("ed") && w.length - 2 >= 3) {
    w = w.slice(0, -2);
    cut = true;
  } else if (w.endsWith("er") && w.length - 2 >= 4) {
    w = w.slice(0, -2);
    cut = true;
  } else if (w.endsWith("ure") && w.length - 3 >= 4) {
    w = w.slice(0, -3);
  }
  if (cut && /([b-df-hj-km-np-rtv-y])\1$/.test(w)) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** Words of a text as stems, without stopwords; `camelCase` and `kebab-case` split. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  for (const raw of spaced.split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 2) continue;
    const lower = raw.toLowerCase();
    if (STOPWORDS.has(lower)) continue;
    out.push(stem(lower));
  }
  return out;
}

/** Developer words that mean the same thing for finding a skill (R4 §4.4). */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["bug", "debug", "fix", "failing", "failure", "broken", "error", "crash", "regression", "exception"],
  ["review", "pr", "diff", "feedback", "critique"],
  ["test", "tdd", "spec", "e2e"],
  ["ui", "ux", "design", "frontend", "css", "interface", "layout", "style"],
  ["docs", "doc", "readme", "adr", "changelog", "documentation", "document"],
  ["commit", "pr", "branch", "merge", "ship", "release"],
  ["plan", "design", "brainstorm", "spec", "idea"],
  ["security", "vulnerability", "vuln", "owasp", "auth", "injection", "xss"],
  ["diagram", "mermaid", "architecture", "flowchart"],
  ["research", "investigate", "sources"],
  ["subagent", "parallel", "delegate", "dispatch", "orchestrate"],
  ["react", "nextjs", "jsx", "tsx", "component"],
];

const SYNONYMS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of SYNONYM_GROUPS) {
    const stems = [...new Set(group.map((word) => stem(word)))];
    for (const word of stems) {
      const set = map.get(word) ?? new Set<string>();
      for (const other of stems) if (other !== word) set.add(other);
      map.set(word, set);
    }
  }
  return map;
})();

/** Words a file path suggests: `Button.test.tsx` → test, tsx, react. */
const EXTENSION_WORDS: Record<string, string[]> = {
  tsx: ["react", "frontend"],
  jsx: ["react", "frontend"],
  css: ["css", "ui"],
  scss: ["css", "ui"],
  html: ["frontend", "ui"],
  md: ["docs"],
  mdx: ["docs"],
  sql: ["database"],
  py: ["python"],
  rs: ["rust"],
  go: ["go"],
};

function fileWords(path: string): string[] {
  const name = path.split(/[\\/]/).pop() ?? path;
  const parts = name.toLowerCase().split(".");
  const words = [...tokenize(parts[0] ?? "")];
  for (const part of parts.slice(1)) {
    if (part === "test" || part === "spec") words.push("test");
    for (const word of EXTENSION_WORDS[part] ?? []) words.push(stem(word));
  }
  if (/(?:^|[\\/])(?:tests?|__tests__|e2e)[\\/]/.test(path)) words.push("test");
  return words;
}

/** A skill text without its front matter block (`frontMatterOf` in skill-md.ts). */
export function withoutFrontMatter(text: string): string {
  const split = frontMatterOf(text);
  return split ? split.body.replace(/^\s*\n/, "") : text;
}

/** One value of a skill's front matter (`when_to_use`) as text, read with the importer's parser; undefined when there is none. */
export function frontMatterValue(text: string, key: string): string | undefined {
  const split = frontMatterOf(text);
  const read = split ? readYaml(split.yaml) : null;
  if (!read || "error" in read) return undefined;
  const value = read.map[key];
  if (typeof value === "string") return value.trim() || undefined;
  return typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
}

/** A Markdown heading line, as the index counts one (the hosted find reads them with the same pattern in SQL). */
export const HEADING_LINE = /^#{1,6}[ \t\r\f\v]/;

/** The text of every heading line, one string. */
export function headingsOf(body: string): string {
  return body
    .split(/\r?\n/)
    .filter((line) => HEADING_LINE.test(line))
    .map((line) => line.replace(/^#+\s*/, ""))
    .join(" ");
}

/** What the index reads of a skill's text besides its name, description and keywords: its headings and its first `INDEXED_START` characters, front matter skipped. */
export type IndexedText = { headings: string; start: string };

/** The parts of a skill's text the index reads: `when_to_use` from its front matter, its headings, the start of its body. Nothing else of the text is needed to rank it. */
export function indexedText(text: string): { whenToUse?: string; indexed: IndexedText } {
  const body = withoutFrontMatter(text);
  const whenToUse = frontMatterValue(text, "when_to_use");
  return { ...(whenToUse ? { whenToUse } : {}), indexed: { headings: headingsOf(body), start: body.slice(0, INDEXED_START) } };
}

type Posting = { doc: number; tf: number; fields: number };

export type SkillIndex = {
  docs: readonly RankDoc[];
  postings: ReadonlyMap<string, readonly Posting[]>;
  /** Each skill's name, description and text in lowercase (what the index reads of it, when that is all it has), to find a repository it names. */
  texts: readonly string[];
};

/** What the index reads of a skill's text: given (`indexed`), or from its whole text. */
function viewOf(doc: RankDoc): IndexedText {
  if (doc.indexed) return doc.indexed;
  const text = withoutFrontMatter(doc.body ?? "");
  return { headings: headingsOf(text), start: text.slice(0, INDEXED_START) };
}

function fieldTokens(doc: RankDoc): Record<Field, string[]> {
  const view = viewOf(doc);
  return {
    name: [...new Set([...tokenize(doc.slug ?? ""), ...tokenize(doc.name)])],
    description: tokenize(`${doc.description ?? ""} ${doc.whenToUse ?? ""}`),
    keywords: tokenize((doc.keywords ?? []).join(" ")),
    headings: tokenize(view.headings),
    body: tokenize(view.start),
  };
}

/** The index over a set of skills; build it when the set changes, query it per task. */
export function buildSkillIndex(docs: readonly RankDoc[]): SkillIndex {
  const tokens = docs.map(fieldTokens);
  const average = Object.fromEntries(
    FIELD_ORDER.map((field) => {
      const lengths = tokens.map((row) => row[field].length);
      const sum = lengths.reduce((total, length) => total + length, 0);
      return [field, sum / Math.max(1, lengths.length) || 1];
    }),
  ) as Record<Field, number>;
  const postings = new Map<string, Posting[]>();
  tokens.forEach((fields, doc) => {
    const weighted = new Map<string, { tf: number; fields: number }>();
    FIELD_ORDER.forEach((field, bit) => {
      const { weight, b } = FIELDS[field];
      const norm = 1 - b + b * (fields[field].length / average[field]);
      const counts = new Map<string, number>();
      for (const token of fields[field]) counts.set(token, (counts.get(token) ?? 0) + 1);
      for (const [token, count] of counts) {
        const row = weighted.get(token) ?? { tf: 0, fields: 0 };
        row.tf += (weight * count) / norm;
        row.fields |= 1 << bit;
        weighted.set(token, row);
      }
    });
    for (const [token, row] of weighted) {
      const list = postings.get(token) ?? [];
      list.push({ doc, tf: row.tf, fields: row.fields });
      postings.set(token, list);
    }
  });
  const texts = docs.map((doc) => `${doc.name}\n${doc.description ?? ""}\n${doc.whenToUse ?? ""}\n${doc.indexed ? `${doc.indexed.start}\n${doc.indexed.headings}` : (doc.body ?? "")}`.toLowerCase());
  return { docs, postings, texts };
}

/**
 * Whether a skill is about the repository: listed in its `repos` (its source, its scope) by `owner/name`
 * or by name, or named as `owner/name` in its text.
 */
function aboutRepo(index: SkillIndex, position: number, repo: string): boolean {
  const doc = index.docs[position]!;
  const name = repo.split("/").pop();
  if (doc.repos?.some((row) => row.toLowerCase() === repo || row.toLowerCase() === name)) return true;
  return repo.includes("/") && namesRepo(index.texts[position]!, repo);
}

/** `owner/name` as a whole in the text: not the end of a longer owner, nor the start of a longer name. */
function namesRepo(text: string, repo: string): boolean {
  for (let at = text.indexOf(repo); at >= 0; at = text.indexOf(repo, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text.slice(at + repo.length, at + repo.length + 2);
    if (!/[a-z0-9._-]/.test(before) && !/^(?:[a-z0-9_-]|\.[a-z0-9_-])/.test(after)) return true;
  }
  return false;
}

type QueryTerm = { term: string; weight: number; of: string };

function queryTerms(query: RankQuery, words: readonly string[]): QueryTerm[] {
  const terms = new Map<string, QueryTerm>();
  const add = (term: string, weight: number, of: string) => {
    const current = terms.get(term);
    if (!current || current.weight < weight) terms.set(term, { term, weight, of });
  };
  for (const word of words) add(word, 1, word);
  for (const word of words) for (const other of SYNONYMS.get(word) ?? []) add(other, SYNONYM_WEIGHT, word);
  const repoName = query.repo?.split("/").pop();
  for (const word of repoName ? tokenize(repoName) : []) add(word, CONTEXT_WEIGHT, word);
  for (const path of query.files ?? []) for (const word of fileWords(path)) add(word, CONTEXT_WEIGHT, word);
  return [...terms.values()];
}

function idf(index: SkillIndex, term: string): number {
  const df = index.postings.get(term)?.length ?? 0;
  const n = index.docs.length;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

function scored(index: SkillIndex, query: RankQuery, words: readonly string[]): RankedSkill[] {
  const terms = queryTerms(query, words);
  const kinds = query.kinds?.length ? new Set(query.kinds) : null;
  const totals = new Map<number, { score: number; covered: Set<string>; why: Map<Field, Set<string>> }>();
  for (const { term, weight, of } of terms) {
    const list = index.postings.get(term);
    if (!list) continue;
    const weightOfTerm = idf(index, term) * weight;
    for (const posting of list) {
      const doc = index.docs[posting.doc]!;
      if (kinds && !kinds.has(doc.kind)) continue;
      const row = totals.get(posting.doc) ?? { score: 0, covered: new Set<string>(), why: new Map() };
      row.score += (weightOfTerm * posting.tf * (K1 + 1)) / (posting.tf + K1);
      if (words.includes(of)) row.covered.add(of);
      const field = FIELD_ORDER.find((_, bit) => posting.fields & (1 << bit))!;
      const seen = row.why.get(field) ?? new Set<string>();
      seen.add(term === of ? term : `${term} (${of})`);
      row.why.set(field, seen);
      totals.set(posting.doc, row);
    }
  }
  const now = query.now ?? Date.now();
  const repo = query.repo?.toLowerCase();
  const scale = Math.log(1 + (index.docs.length - 0.5) / 1.5) || 1;
  const out: RankedSkill[] = [];
  for (const [position, row] of totals) {
    const doc = index.docs[position]!;
    // A skill that matches more of the task's words beats one that matches one word many times.
    const coverage = words.length ? row.covered.size / words.length : 0;
    let score = (row.score / scale) * (words.length ? 0.6 + 0.4 * coverage : 1);
    if (repo && aboutRepo(index, position, repo)) score *= 1.25;
    if (doc.usedAt && now - doc.usedAt < RECENT_MS) score *= 1.1;
    const why = FIELD_ORDER.filter((field) => row.why.has(field)).map((field) => `${field}: ${[...row.why.get(field)!].slice(0, 4).join(", ")}`);
    out.push({ id: doc.id, score, coverage, why });
  }
  return out;
}

const docsById = (index: SkillIndex) => new Map(index.docs.map((doc) => [doc.id, doc]));

function order(index: SkillIndex, rows: RankedSkill[]): RankedSkill[] {
  const docs = docsById(index);
  // Learned skills reflect how the owner works: they win a tie.
  return rows.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 1e-9) return diff;
    const kind = (docs.get(a.id)!.kind === "learned" ? 0 : 1) - (docs.get(b.id)!.kind === "learned" ? 0 : 1);
    return kind || docs.get(a.id)!.name.localeCompare(docs.get(b.id)!.name);
  });
}

/** A very large skill costs a lot to load: it ranks lower unless it is clearly the best. */
function penalize(index: SkillIndex, rows: RankedSkill[]): RankedSkill[] {
  const docs = docsById(index);
  const [first, second] = rows;
  return rows.map((row) => {
    const size = docs.get(row.id)!.size ?? 0;
    if (size <= LARGE_BODY) return row;
    if (row === first && (!second || first.score >= 1.5 * second.score)) return row;
    return { ...row, score: row.score * 0.8 };
  });
}

function aboveFloor(rows: RankedSkill[]): RankedSkill[] {
  const top = rows[0]?.score ?? 0;
  return rows.filter((row) => row.score >= SCORE_FLOOR && row.score >= RELATIVE_FLOOR * top);
}

/**
 * The skills that fit the task, best first, each with a score and why it matched; only those above
 * the floor. Skills that match at least half of the task's words come first; when too few do, the
 * ones that match fewer of them follow, so a task of several words still finds a skill named by one.
 */
export function rankSkills(index: SkillIndex, query: RankQuery): RankedSkill[] {
  const words = [...new Set(tokenize(query.task))];
  const rows = aboveFloor(order(index, penalize(index, order(index, scored(index, query, words)))));
  return [...rows.filter((row) => row.coverage >= 0.5), ...rows.filter((row) => row.coverage < 0.5)];
}
