/**
 * The skills manifest a computer keeps its local copy by (docs/26 §3.1, docs/CONTEXT_BRIDGE.md §5.6): the
 * enabled skills of every space a key or computer reaches, each with the SHA-256 and length of its body (kept
 * with the skill by a trigger, so no body is hashed or read for them). `etag` comes from the spaces alone: each one's
 * name, Skills module, find-skill switch and skills revision, which a trigger moves whenever a skill changes
 * what is listed here. A `304` is one indexed read of the spaces, with no skill row read.
 */
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { MANUAL_ONLY_HEAD, manualOnlyIn } from "@ensemble/skill-library/skill-md";
import { hasModule, parseModules, serializeModules, skillKind, SkillSource, type SkillManifest, type SkillManifestEntry, type SkillManifestSpace } from "@ensemble/shared-types";
import { SETTINGS_KEY } from "../lib/settings.js";
import { spaceLabel } from "../spaces/store.js";
import { crossSpaceAccount, defaultSpaceOf } from "../bridge/spaces.js";

type Db = Pick<PrismaClient, "preference" | "$queryRaw">;

/**
 * A space a manifest covers, with what decides its part: its Skills module, "Let editors find my skills"
 * (Settings › Connections › Editors & agents, on unless turned off) and its skills revision.
 */
export type ManifestScope = { id: string; name: string; default: boolean; skills: boolean; findSkills: boolean; revision: number };

type Row = {
  id: string;
  spaceId: string;
  scope: unknown;
  slug: string;
  name: string;
  description: string;
  provenance: string;
  version: number;
  source: unknown;
  license: string | null;
  sha256: string;
  size: number;
  /** The start of a body with front matter, for `manualOnlyIn`; null for one without. */
  head: string | null;
};

type ScopeRow = { id: string; name: string; spaceName: string | null; ownerId: string | null; moduleSet: string; revision: number; findOff: boolean };

/** Spaces with what decides their part of a manifest, their switch read from the stored settings without the rest: one read. */
const SCOPES = Prisma.sql`
  SELECT u.id, u.name, u.space_name AS "spaceName", u.owner_id AS "ownerId", u.module_set AS "moduleSet", u.skills_revision AS revision,
         COALESCE((p.value #> '{skills,findInEditors}') = 'false'::jsonb, false) AS "findOff"
  FROM users u
  LEFT JOIN preferences p ON p.user_id = u.id AND p.key = ${SETTINGS_KEY} AND p.deleted_at IS NULL`;

function scopeOf(row: ScopeRow, defaultId: string): ManifestScope {
  return { id: row.id, name: spaceLabel(row), default: row.id === defaultId, skills: hasModule(row.moduleSet, "skills"), findSkills: !row.findOff, revision: Number(row.revision) };
}

/** The account's own spaces: its first one and those it made. A space shared with it is the owner's to sync. */
export async function ownedScopes(db: Db, accountId: string, defaultId: string = accountId): Promise<ManifestScope[]> {
  const rows = await db.$queryRaw<ScopeRow[]>(Prisma.sql`${SCOPES} WHERE u.id = ${accountId} OR u.owner_id = ${accountId} ORDER BY u.space_position, u.created_at`);
  return rows.sort((a, b) => (a.id === accountId ? -1 : b.id === accountId ? 1 : 0)).map((row) => scopeOf(row, defaultId));
}

/** What a Context Bridge key reaches: every space its account owns, or only the space it was made in. */
export async function keyScopes(db: Db, request: Pick<FastifyRequest, "userId" | "authVia" | "tokenScope" | "tokenSpaceId" | "tokenAccountId">): Promise<ManifestScope[]> {
  const home = defaultSpaceOf(request);
  const account = crossSpaceAccount(request);
  if (account) return ownedScopes(db, account, home);
  const rows = await db.$queryRaw<ScopeRow[]>(Prisma.sql`${SCOPES} WHERE u.id = ${home}`);
  return rows.map((row) => scopeOf(row, home));
}

/**
 * "Let editors find my skills" in each space (Settings › Connections › Editors & agents), read from the
 * stored settings without the rest of them: on unless turned off.
 */
export async function findSkillsIn(db: Pick<PrismaClient, "preference">, spaceIds: readonly string[]): Promise<Map<string, boolean>> {
  const rows = spaceIds.length ? await db.preference.findMany({ where: { userId: { in: [...spaceIds] }, key: SETTINGS_KEY, deletedAt: null }, select: { userId: true, value: true } }) : [];
  const off = new Set(rows.filter((row) => (row.value as { skills?: { findInEditors?: unknown } } | null)?.skills?.findInEditors === false).map((row) => row.userId));
  return new Map(spaceIds.map((id) => [id, !off.has(id)]));
}

export async function findSkillsOn(db: Pick<PrismaClient, "preference">, spaceId: string): Promise<boolean> {
  return (await findSkillsIn(db, [spaceId])).get(spaceId) ?? true;
}

/** What an editor is told when it asks for a skill in a space where the switch is off. */
export const FIND_SKILLS_OFF = "Editors cannot find or read skills in this space: “Let editors find my skills” is off in Settings › Connections › Editors & agents.";

/**
 * The modules an editor's key reaches in a space: without Skills while "Let editors find my skills" is off
 * there, so no bridge search, brief or action gives an editor a skill. The switch is read only when the
 * space has Skills.
 */
export async function editorModules(db: Pick<PrismaClient, "preference">, spaceId: string, modules: string | null): Promise<string | null> {
  return !hasModule(modules, "skills") || (await findSkillsOn(db, spaceId)) ? modules : withoutSkills(modules);
}

export const withoutSkills = (modules: string | null): string => serializeModules([...parseModules(modules)].filter((id) => id !== "skills"));

/**
 * The start of a body that has front matter (`---` on line 1), enough for `manualOnlyIn`; null for one
 * without. Read with `left`, so a long body is not read whole for it.
 */
export const FRONT_MATTER_HEAD = Prisma.sql`CASE WHEN left(body, 4) LIKE '---%' OR left(body, 4) LIKE ${"\uFEFF---%"} THEN left(body, ${MANUAL_ONLY_HEAD + 1}::int) END`;

/** Never loaded by find-skill by itself: its GitHub source says so (Codex's agents/openai.yaml too), or its own front matter does. */
export function manualOnlyOf(source: SkillSource | undefined, head: string | null): boolean {
  return (source?.kind === "github" && source.manualOnly === true) || (head !== null && manualOnlyIn(head));
}

/**
 * A GitHub source after a person edited the skill's body: `manualOnly` follows the new text when the old
 * text was what said it, and stays when it came from the source alone (agents/openai.yaml). Null when the
 * source stays as it is.
 */
export function sourceAfterEdit(source: unknown, before: string, after: string): Prisma.InputJsonObject | null {
  if (!source || typeof source !== "object" || (source as { kind?: unknown }).kind !== "github") return null;
  const { manualOnly, ...rest } = source as Record<string, Prisma.InputJsonValue> & { manualOnly?: unknown };
  const was = manualOnly === true;
  const now = (was && !manualOnlyIn(before)) || manualOnlyIn(after);
  if (now === was) return null;
  return now ? { ...rest, manualOnly: true } : rest;
}

const REPO_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
/** Keys whose values name repositories: `repo`, `repos`, `repository`, `repositories`. */
const REPO_KEY = /^repo(?:s|sitory|sitories)?$/i;
/** A repository named in a GitHub link, or after `repo:` in a sentence. */
const REPO_MENTION = /(?:github\.com[/:]|\brepo(?:sitory)?:\s*)([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100})/gi;

const repoOf = (text: string) => text.replace(/\.git$/i, "").replace(/\.+$/, "");

/**
 * The repositories a skill is about: a library skill's own, the `owner/name` values under a `repo` or
 * `repos` key of its scope, and the ones its scope links on GitHub or names as `repo: owner/name`. Other
 * `x/y` values (a path such as `apps/web`) are not repositories.
 */
export function reposOf(scope: unknown, source: SkillSource | undefined): string[] {
  const found = new Set<string>(source?.kind === "github" ? [source.repo] : []);
  const visit = (value: unknown, depth: number, underRepoKey: boolean) => {
    if (found.size >= 20 || depth > 4) return;
    if (typeof value === "string") {
      const text = value.trim();
      if (underRepoKey && REPO_NAME.test(text)) found.add(repoOf(text));
      for (const match of text.slice(0, 2000).matchAll(REPO_MENTION)) {
        const repo = repoOf(match[1]!);
        if (REPO_NAME.test(repo) && found.size < 20) found.add(repo);
      }
    } else if (Array.isArray(value)) for (const item of value.slice(0, 50)) visit(item, depth + 1, underRepoKey);
    else if (value && typeof value === "object") for (const [key, item] of Object.entries(value).slice(0, 50)) visit(item, depth + 1, REPO_KEY.test(key));
  };
  visit(scope, 0, false);
  return [...found].slice(0, 20);
}

function entryOf(row: Row): SkillManifestEntry {
  const source = row.source ? SkillSource.safeParse(row.source) : null;
  const parsed = source?.success ? source.data : undefined;
  const repos = reposOf(row.scope, parsed);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    kind: skillKind(row.provenance),
    enabled: true,
    version: row.version,
    sha256: row.sha256,
    size: Number(row.size),
    ...(manualOnlyOf(parsed, row.head) ? { manualOnly: true } : {}),
    ...(parsed ? { source: parsed } : {}),
    ...(row.license ? { license: row.license } : {}),
    ...(repos.length ? { repos } : {}),
  };
}

/**
 * The enabled skills of these spaces, without bodies: a skill made for one feature (`scope.purpose`) is not one.
 * The hash and length are the stored ones; a row from before they were kept is read for them here.
 */
export async function manifestRows(db: Db, spaceIds: readonly string[]): Promise<Row[]> {
  if (!spaceIds.length) return [];
  return db.$queryRaw<Row[]>(Prisma.sql`
    SELECT id, user_id AS "spaceId", scope, slug, name, description, provenance::text AS provenance, version, source, license,
           COALESCE(body_sha256, encode(sha256(convert_to(body, 'UTF8')), 'hex')) AS sha256, COALESCE(body_chars, char_length(body)) AS size,
           ${FRONT_MATTER_HEAD} AS head
    FROM skills
    WHERE user_id IN (${Prisma.join([...spaceIds])}) AND deleted_at IS NULL AND enabled = true
      AND COALESCE(scope->>'purpose', '') = ''
    ORDER BY user_id, slug`);
}

/** What the manifest says for the same rows: change it when an entry would say something new about an unchanged skill. */
const MANIFEST_FORM = 2;

/**
 * The manifest's ETag, from its spaces alone: a skill that changes what its space lists moves the space's
 * revision. A tag from an older form never matches, so a computer holding one gets the whole manifest once.
 */
export function manifestTag(scopes: readonly ManifestScope[]): string {
  const spaces = scopes.map((scope) => [scope.id, scope.name, scope.default, scope.skills, scope.skills && scope.findSkills, scope.revision]);
  return createHash("sha256").update(JSON.stringify([MANIFEST_FORM, spaces])).digest("hex");
}

/** The manifest of these spaces. A space with Skills off is listed with none. */
export async function skillManifest(db: Db, scopes: readonly ManifestScope[]): Promise<SkillManifest> {
  const rows = await manifestRows(db, scopes.filter((scope) => scope.skills).map((scope) => scope.id));
  const spaces = scopes.map((scope): SkillManifestSpace => ({
    spaceId: scope.id,
    name: scope.name,
    findSkills: scope.skills && scope.findSkills,
    ...(scope.default ? { default: true } : {}),
    skills: rows.filter((row) => row.spaceId === scope.id).map(entryOf),
  }));
  return { etag: manifestTag(scopes), spaces };
}

/** Whether `If-None-Match` already names this tag (a proxy may have made it weak). */
export function tagMatches(header: string | string[] | undefined, tag: string): boolean {
  const value = Array.isArray(header) ? header.join(",") : header;
  if (!value) return false;
  return value.split(",").some((part) => {
    const clean = part.trim().replace(/^W\//, "");
    return clean === "*" || clean === `"${tag}"`;
  });
}

/** One enabled skill's body in these spaces, with its hash; null when it is not one. */
export async function skillBody(db: Pick<PrismaClient, "skill">, spaceIds: readonly string[], id: string): Promise<{ body: string; sha256: string } | null> {
  const skill = await db.skill.findFirst({ where: { id, userId: { in: [...spaceIds] }, deletedAt: null, enabled: true }, select: { body: true, scope: true } });
  const purpose = skill?.scope && typeof skill.scope === "object" ? (skill.scope as { purpose?: unknown }).purpose : null;
  if (!skill || (typeof purpose === "string" && purpose)) return null;
  return { body: skill.body, sha256: createHash("sha256").update(skill.body, "utf8").digest("hex") };
}
