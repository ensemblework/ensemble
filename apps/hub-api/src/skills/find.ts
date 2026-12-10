/**
 * find-skill on the hosted `/mcp` (docs/CONTEXT_BRIDGE.md §5.6), where no local copy exists: the space's
 * enabled skills ranked from one read of their names, descriptions and sources (no bodies), then the
 * one or two bodies it loads. A library skill's other files stay on GitHub: the answer links them at
 * their commit and Ensemble never fetches them.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { catalogSkill, CATALOG_CATEGORIES, cardFor, findSkill, skillContent, skillFinder, type FindSkillInput, type FindSkillResult, type LoadedSkill, type SkillCard } from "@ensemble/skill-library";
import { skillKind, SkillSource } from "@ensemble/shared-types";
import { reposOf } from "./manifest.js";
import { resolveManualOnly, UNKNOWN_MANUAL_HEAD } from "./manual-only.js";

type Row = { id: string; slug: string; name: string; description: string; provenance: string; scope: unknown; source: unknown; license: string | null; size: number; sha256: string; manualOnly: boolean | null; head: string | null };

const RAW = "https://raw.githubusercontent.com";

function rawLink(source: Extract<SkillSource, { kind: "github" }>, path: string): string {
  const parts = [...(source.path === "." ? [] : source.path.split("/")), ...path.split("/")].map(encodeURIComponent).join("/");
  return `${RAW}/${source.repo}/${source.commit}/${parts}`;
}

function githubOf(value: unknown): Extract<SkillSource, { kind: "github" }> | null {
  const parsed = value ? SkillSource.safeParse(value) : null;
  return parsed?.success && parsed.data.kind === "github" ? parsed.data : null;
}

/** The space's enabled skills as cards: one read, without bodies (the start of one only while its manual-only flag is unknown). */
export async function hostedCards(db: Pick<PrismaClient, "$queryRaw" | "$executeRaw">, spaceId: string): Promise<SkillCard[]> {
  const rows = await db.$queryRaw<Row[]>(Prisma.sql`
    SELECT id, slug, name, description, provenance::text AS provenance, scope, source, license, COALESCE(body_chars, char_length(body)) AS size,
           body_sha256 AS sha256, manual_only AS "manualOnly", ${UNKNOWN_MANUAL_HEAD} AS head
    FROM skills
    WHERE user_id = ${spaceId} AND deleted_at IS NULL AND enabled = true AND COALESCE(scope->>'purpose', '') = ''`);
  const manual = await resolveManualOnly(db, rows);
  return rows.map((row): SkillCard => {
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
      manualOnly: manual.get(row.id) ?? false,
      repos: reposOf(row.scope, github ?? undefined),
      ...(github ? { origin: { repo: github.repo, commit: github.commit, path: github.path, license: row.license } } : {}),
      resources: github ? github.files.map((file) => file.path).filter((path) => path !== "SKILL.md") : [],
    };
  });
}

async function bodiesOf(db: Pick<PrismaClient, "skill">, spaceId: string, ids: string[]): Promise<Map<string, string>> {
  const rows = await db.skill.findMany({ where: { id: { in: ids }, userId: spaceId, deletedAt: null, enabled: true }, select: { id: true, body: true } });
  return new Map(rows.map((row) => [row.id, row.body]));
}

export async function hostedFind(db: Pick<PrismaClient, "$queryRaw" | "$executeRaw" | "skill">, spaceId: string, input: FindSkillInput): Promise<FindSkillResult> {
  const finder = skillFinder(await hostedCards(db, spaceId));
  return findSkill(finder, input, (ids) => bodiesOf(db, spaceId, ids));
}

type Origin = { repo: string; commit: string; path: string; license: string | null };

export type HostedLoad = LoadedSkill & { source?: Origin };
export type HostedResource = { id: string; name: string; kind: SkillCard["kind"]; source?: Origin; resource: { path: string; url: string; note: string } };

/** One skill's text by id (or exact name), or where one of its files is; null when there is none. */
export async function hostedLoad(db: Pick<PrismaClient, "$queryRaw" | "$executeRaw" | "skill">, spaceId: string, wanted: string, resource?: string): Promise<HostedLoad | HostedResource | { error: string } | null> {
  const finder = skillFinder(await hostedCards(db, spaceId));
  const card = cardFor(finder, wanted);
  if (!card) return null;
  const origin: Origin | undefined = card.origin ? { repo: card.origin.repo, commit: card.origin.commit, path: card.origin.path ?? ".", license: card.origin.license ?? null } : undefined;
  if (resource) {
    if (!card.resources?.includes(resource)) return { error: `${resource} is not one of this skill's files.${card.resources?.length ? ` Its files: ${card.resources.slice(0, 20).join(", ")}.` : ""}` };
    const row = await db.skill.findFirst({ where: { id: card.id, userId: spaceId }, select: { source: true } });
    const github = githubOf(row?.source);
    if (!github) return { error: "This skill has no files beside its text." };
    return {
      id: card.id,
      name: card.name,
      kind: card.kind,
      ...(origin ? { source: origin } : {}),
      resource: { path: resource, url: rawLink(github, resource), note: "Read it from GitHub at the skill's commit, or connect through the Ensemble CLI (ensemble mcp), which keeps a copy on your computer." },
    };
  }
  const body = (await bodiesOf(db, spaceId, [card.id])).get(card.id);
  if (body === undefined) return null;
  return { ...skillContent(card, body), ...(origin ? { source: origin } : {}) };
}
