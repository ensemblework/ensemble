/**
 * find-skill on the hosted `/mcp` (docs/CONTEXT_BRIDGE.md §5.6), where no local copy exists: the space's
 * enabled skills and Ensemble's own skills for agents (the compiled module), ranked over the same fields as the
 * CLI's local copy (name, description, `when_to_use`, keywords, headings and the first 2,000 characters of the
 * text), then the one or two bodies it loads. SQL reads only those parts of each text; the index is kept per space
 * (`hostedFinders`), holds no more than that, and is built again only when the space's skills revision moves
 * (`skill_revisions`, one indexed read per call). A load reads the one skill it names. A library skill's other files stay on GitHub: the answer links them at their commit and
 * Ensemble never fetches them.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { SKILLS, type BundledSkill } from "@ensemble/prompts";
import {
  catalogSkill,
  CATALOG_CATEGORIES,
  ENSEMBLE_SKILL_ID,
  ensembleCard,
  findSkill,
  FRONT_MATTER_MAX,
  frontMatterOf,
  frontMatterValue,
  HEADING_LINE,
  headingsOf,
  INDEXED_START,
  skillContent,
  skillFinder,
  withoutFrontMatter,
  type FindSkillInput,
  type FindSkillResult,
  type LoadedSkill,
  type SkillCard,
  type SkillFinder,
} from "@ensemble/skill-library";
import { MANUAL_ONLY_HEAD } from "@ensemble/skill-library/skill-md";
import { skillKind, SkillSource } from "@ensemble/shared-types";
import { NO_PURPOSE_SQL } from "../lib/skill-purpose.js";
import { reposOf } from "./manifest.js";
import { manualOnlyFlag } from "./manual-only.js";

type Meta = { id: string; slug: string; name: string; description: string; provenance: string; scope: unknown; source: unknown; license: string | null; size: number; manualOnly: boolean | null };
type IndexRow = Meta & { head: string; headings: string };

const RAW = "https://raw.githubusercontent.com";
/**
 * The start of a text SQL reads: front matter at its longest (it holds `when_to_use`) and the indexed start, and at least
 * what decides a manual-only flag the database does not know yet (skills/manual-only.ts `UNKNOWN_MANUAL_HEAD`).
 */
const HEAD_CHARS = Math.max(FRONT_MATTER_MAX + INDEXED_START + 64, MANUAL_ONLY_HEAD + 1);
/** At most this much of a skill's heading lines is read. */
const HEADINGS_CHARS = 20_000;
/** A reference of one of Ensemble's skills answered as text, at most this many characters (local: `RESOURCE_CHARS`). */
const RESOURCE_CHARS = 200_000;
/** Which skills are the space's enabled ones, for the cards and a load alike. */
const ENABLED = (spaceId: string) => Prisma.sql`user_id = ${spaceId} AND deleted_at IS NULL AND enabled = true AND ${NO_PURPOSE_SQL}`;
// A heading line as `HEADING_LINE` reads one; `n`: ^ at every line, [^\n] within it.
const HEADING_SQL = "^(#{1,6}[ \t\r\f\v][^\n]*)";

/** Ensemble's own skills that agents read (`audience` has `agent`, docs/04 §2.1), and their cards: the same in every space. */
const FOR_AGENTS: readonly BundledSkill[] = (Object.values(SKILLS) as readonly BundledSkill[]).filter((skill) => skill.audience.includes("agent"));
const ENSEMBLE_CARDS: readonly SkillCard[] = FOR_AGENTS.map((skill) =>
  ensembleCard({ name: skill.name, description: skill.description, keywords: skill.keywords, body: skill.body, references: skill.references.map((ref) => ref.path) }),
);
const ensembleSkill = (card: SkillCard) => FOR_AGENTS.find((skill) => ENSEMBLE_SKILL_ID(skill.name) === card.id);

function rawLink(source: Extract<SkillSource, { kind: "github" }>, path: string): string {
  const parts = [...(source.path === "." ? [] : source.path.split("/")), ...path.split("/")].map(encodeURIComponent).join("/");
  return `${RAW}/${source.repo}/${source.commit}/${parts}`;
}

function githubOf(value: unknown): Extract<SkillSource, { kind: "github" }> | null {
  const parsed = value ? SkillSource.safeParse(value) : null;
  return parsed?.success && parsed.data.kind === "github" ? parsed.data : null;
}

/** A row as a card, without what the index reads of its text; `head`: the start of its text, for a manual-only flag not stored yet. */
function cardOf(row: Meta, head: string | null): SkillCard {
  const github = githubOf(row.source);
  const category = github?.catalogId ? catalogSkill(github.catalogId)?.category : undefined;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: skillKind(row.provenance),
    description: row.description,
    keywords: category ? [category, CATALOG_CATEGORIES.find((item) => item.id === category)?.label ?? ""] : [],
    size: Number(row.size),
    manualOnly: manualOnlyFlag({ manualOnly: row.manualOnly, head: row.manualOnly === null ? head : null, source: row.source }),
    repos: reposOf(row.scope, github ?? undefined),
    ...(github ? { origin: { repo: github.repo, commit: github.commit, path: github.path, license: row.license } } : {}),
    resources: github ? github.files.map((file) => file.path).filter((path) => path !== "SKILL.md") : [],
  };
}

/**
 * What the index reads of a text, from the parts SQL gave: the start of the text and its heading lines. A front matter
 * line that looks like a heading (a YAML comment) comes first in SQL's list and is not one of the body's: it is dropped.
 */
export function indexedFromParts(head: string, headingLines: string): Pick<SkillCard, "whenToUse" | "indexed"> {
  const split = frontMatterOf(head);
  const inFrontMatter = split ? split.yaml.split("\n").filter((line) => HEADING_LINE.test(line)).length : 0;
  const lines = headingLines ? headingLines.split("\n").slice(inFrontMatter) : [];
  const whenToUse = frontMatterValue(head, "when_to_use");
  return { ...(whenToUse ? { whenToUse } : {}), indexed: { headings: headingsOf(lines.join("\n")), start: withoutFrontMatter(head).slice(0, INDEXED_START) } };
}

/** The space's enabled skills as cards, with what the index reads of each text and no more: one read. */
export async function hostedCards(db: Pick<PrismaClient, "$queryRaw">, spaceId: string): Promise<SkillCard[]> {
  const rows = await db.$queryRaw<IndexRow[]>(Prisma.sql`
    SELECT id, slug, name, description, provenance::text AS provenance, scope, source, license, COALESCE(body_chars, char_length(body)) AS size,
      manual_only AS "manualOnly", left(body, ${HEAD_CHARS}::int) AS head,
      left(array_to_string(ARRAY(SELECT m[1] FROM regexp_matches(body, ${HEADING_SQL}, 'gn') AS m), E'\\n'), ${HEADINGS_CHARS}::int) AS headings
    FROM skills
    WHERE ${ENABLED(spaceId)}`);
  return rows.map((row) => ({ ...cardOf(row, row.head), ...indexedFromParts(row.head, row.headings) }));
}

/** The space's skills revision (`skill_revisions`, moved by a trigger whenever a skill changes what find-skill reads): one indexed read. */
async function revisionOf(db: Pick<PrismaClient, "$queryRaw">, spaceId: string): Promise<string> {
  const [row] = await db.$queryRaw<Array<{ revision: number | bigint }>>(Prisma.sql`SELECT revision FROM skill_revisions WHERE space_id = ${spaceId}`);
  return String(row?.revision ?? 0);
}

export type FinderLimits = {
  /** Spaces whose index is kept. */
  spaces: number;
  /** Characters of skill text the indexes hold together (what they read of each text, names and descriptions). */
  chars: number;
  /** How long an index nobody used is kept. */
  idleMs: number;
};

export const FINDER_LIMITS: FinderLimits = { spaces: 100, chars: 8_000_000, idleMs: 30 * 60_000 };

type Cached = { key: string; finder: SkillFinder; chars: number; usedAt: number };

/** Each space's finder, kept while its skills stay as they were, within `limits` (the least recently used go first). */
export function hostedFinders(limits: FinderLimits = FINDER_LIMITS) {
  const kept = new Map<string, Cached>();
  let chars = 0;
  const drop = (spaceId: string) => {
    chars -= kept.get(spaceId)?.chars ?? 0;
    kept.delete(spaceId);
  };
  return {
    async get(db: Pick<PrismaClient, "$queryRaw">, spaceId: string, now = Date.now()): Promise<SkillFinder> {
      for (const [id, entry] of kept) if (now - entry.usedAt >= limits.idleMs) drop(id);
      const key = await revisionOf(db, spaceId);
      const cached = kept.get(spaceId);
      drop(spaceId);
      const finder = cached?.key === key ? cached.finder : skillFinder([...(await hostedCards(db, spaceId)), ...ENSEMBLE_CARDS]);
      const size = cached?.key === key ? cached.chars : finder.index.texts.reduce((sum, text) => sum + text.length, 0);
      // Map order is use order: the first entries are the least recently used.
      kept.set(spaceId, { key, finder, chars: size, usedAt: now });
      chars += size;
      for (const id of kept.keys()) {
        if (id === spaceId || (kept.size <= limits.spaces && chars <= limits.chars)) break;
        drop(id);
      }
      return finder;
    },
    stats: () => ({ spaces: kept.size, chars, ids: [...kept.keys()] }),
    clear: () => {
      kept.clear();
      chars = 0;
    },
  };
}

const finders = hostedFinders();

/** The space's finder: the kept one while its skills are as they were, else built again from one read. */
export function hostedFinder(db: Pick<PrismaClient, "$queryRaw">, spaceId: string): Promise<SkillFinder> {
  return finders.get(db, spaceId);
}

/** Tests: forget every kept index. */
export function clearHostedFinders(): void {
  finders.clear();
}

/** The whole text of the skills asked for: Ensemble's from the module, the space's from one read. */
async function bodiesOf(db: Pick<PrismaClient, "skill">, spaceId: string, cards: readonly SkillCard[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const own = cards.filter((card) => card.kind !== "ensemble").map((card) => card.id);
  for (const card of cards) {
    const skill = card.kind === "ensemble" ? ensembleSkill(card) : undefined;
    if (skill) out.set(card.id, skill.body);
  }
  if (own.length) {
    const rows = await db.skill.findMany({ where: { id: { in: own }, userId: spaceId, deletedAt: null, enabled: true }, select: { id: true, body: true } });
    for (const row of rows) out.set(row.id, row.body);
  }
  return out;
}

export async function hostedFind(db: Pick<PrismaClient, "$queryRaw" | "skill">, spaceId: string, input: FindSkillInput): Promise<FindSkillResult> {
  const finder = await hostedFinder(db, spaceId);
  return findSkill(finder, input, (ids) => bodiesOf(db, spaceId, ids.flatMap((id) => finder.cards.get(id) ?? [])));
}

/**
 * The one skill a load names, with its text: by id, else by exact name or slug, the space's own before Ensemble's
 * (`ensemble:<name>` is always Ensemble's), as `cardFor` reads a finder. Null when there is none, or several of the
 * space's share the name. Reads that skill only, never the space's whole index.
 */
async function loadCard(db: Pick<PrismaClient, "$queryRaw">, spaceId: string, wanted: string): Promise<{ card: SkillCard; body: string; source?: unknown } | null> {
  const ours = ENSEMBLE_CARDS.find((card) => card.id === wanted);
  if (ours) return { card: ours, body: ensembleSkill(ours)!.body };
  const key = wanted.trim().toLowerCase();
  const rows = await db.$queryRaw<Array<Meta & { body: string }>>(Prisma.sql`
    SELECT id, slug, name, description, provenance::text AS provenance, scope, source, license, COALESCE(body_chars, char_length(body)) AS size, manual_only AS "manualOnly", body
    FROM skills
    WHERE ${ENABLED(spaceId)} AND (id = ${wanted} OR lower(slug) = ${key} OR lower(name) = ${key})
    LIMIT 3`);
  const row = rows.find((item) => item.id === wanted) ?? (rows.length === 1 ? rows[0] : undefined);
  if (row) return { card: cardOf(row, row.body), body: row.body, source: row.source };
  if (rows.length) return null;
  const named = ENSEMBLE_CARDS.find((card) => card.name.toLowerCase() === key);
  return named ? { card: named, body: ensembleSkill(named)!.body } : null;
}

type Origin = { repo: string; commit: string; path: string; license: string | null };

export type HostedLoad = LoadedSkill & { source?: Origin };
export type HostedResource = {
  id: string;
  name: string;
  kind: SkillCard["kind"];
  source?: Origin;
  /** A library skill's file: where it is on GitHub. One of Ensemble's references: its text. */
  resource: { path: string; url: string; note: string } | { path: string; text: string; truncated: boolean };
};

/** One skill's text by id (or exact name), or one of its files; null when there is none. */
export async function hostedLoad(db: Pick<PrismaClient, "$queryRaw">, spaceId: string, wanted: string, resource?: string): Promise<HostedLoad | HostedResource | { error: string } | null> {
  const found = await loadCard(db, spaceId, wanted);
  if (!found) return null;
  const { card, body, source } = found;
  const origin: Origin | undefined = card.origin ? { repo: card.origin.repo, commit: card.origin.commit, path: card.origin.path ?? ".", license: card.origin.license ?? null } : undefined;
  if (resource) {
    if (!card.resources?.includes(resource)) return { error: `${resource} is not one of this skill's files.${card.resources?.length ? ` Its files: ${card.resources.slice(0, 20).join(", ")}.` : ""}` };
    if (card.kind === "ensemble") {
      const text = ensembleSkill(card)?.references.find((ref) => ref.path === resource)?.text;
      if (text === undefined) return { error: `${resource} is not one of this skill's files.` };
      return { id: card.id, name: card.name, kind: card.kind, resource: { path: resource, text: text.slice(0, RESOURCE_CHARS), truncated: text.length > RESOURCE_CHARS } };
    }
    const github = githubOf(source);
    if (!github) return { error: "This skill has no files beside its text." };
    return {
      id: card.id,
      name: card.name,
      kind: card.kind,
      ...(origin ? { source: origin } : {}),
      resource: { path: resource, url: rawLink(github, resource), note: "Read it from GitHub at the skill's commit, or connect through the Ensemble CLI (ensemble mcp), which keeps a copy on your computer." },
    };
  }
  return { ...skillContent(card, body), ...(origin ? { source: origin } : {}) };
}
