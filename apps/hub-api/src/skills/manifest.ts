/**
 * The skills manifest a computer keeps its local copy by (docs/26 §3.1, docs/CONTEXT_BRIDGE.md §5.6): the
 * enabled skills of every space a key or computer reaches, each with the SHA-256 of its body, worked out
 * by Postgres so no body leaves the database for it. `etag` is the SHA-256 of the spaces: a `304` costs
 * three small indexed reads (the spaces, their switches, the skills' rows).
 */
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { hasModule, skillKind, SkillSource, type SkillManifest, type SkillManifestEntry, type SkillManifestSpace } from "@ensemble/shared-types";
import { SETTINGS_KEY } from "../lib/settings.js";
import { spaceLabel } from "../spaces/store.js";
import { crossSpaceAccount, defaultSpaceOf } from "../bridge/spaces.js";

type Db = Pick<PrismaClient, "user" | "preference" | "$queryRaw">;

/** A space a manifest covers, with what decides its part. */
export type ManifestScope = { id: string; name: string; default: boolean; skills: boolean };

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
};

/** The account's own spaces: its first one and those it made. A space shared with it is the owner's to sync. */
export async function ownedScopes(db: Db, accountId: string, defaultId: string = accountId): Promise<ManifestScope[]> {
  const rows = await db.user.findMany({
    where: { OR: [{ id: accountId }, { ownerId: accountId }] },
    select: { id: true, name: true, spaceName: true, ownerId: true, moduleSet: true, spacePosition: true },
    orderBy: [{ spacePosition: "asc" }, { createdAt: "asc" }],
  });
  return rows
    .sort((a, b) => (a.id === accountId ? -1 : b.id === accountId ? 1 : 0))
    .map((row) => ({ id: row.id, name: spaceLabel(row), default: row.id === defaultId, skills: hasModule(row.moduleSet, "skills") }));
}

/** What a Context Bridge key reaches: every space its account owns, or only the space it was made in. */
export async function keyScopes(db: Db, request: Pick<FastifyRequest, "userId" | "authVia" | "tokenScope" | "tokenSpaceId" | "tokenAccountId">): Promise<ManifestScope[]> {
  const home = defaultSpaceOf(request);
  const account = crossSpaceAccount(request);
  if (account) return ownedScopes(db, account, home);
  const row = await db.user.findUnique({ where: { id: home }, select: { id: true, name: true, spaceName: true, ownerId: true, moduleSet: true } });
  return row ? [{ id: row.id, name: spaceLabel(row), default: true, skills: hasModule(row.moduleSet, "skills") }] : [];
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

const githubManualOnly = (source: SkillSource | undefined) => source?.kind === "github" && source.manualOnly === true;

const REPO_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** The repositories a skill is about: a library skill's own, and every `owner/name` its scope names. */
export function reposOf(scope: unknown, source: SkillSource | undefined): string[] {
  const found = new Set<string>(source?.kind === "github" ? [source.repo] : []);
  const visit = (value: unknown, depth: number) => {
    if (found.size >= 20 || depth > 4) return;
    if (typeof value === "string" && REPO_NAME.test(value.trim())) found.add(value.trim());
    else if (Array.isArray(value)) for (const item of value.slice(0, 50)) visit(item, depth + 1);
    else if (value && typeof value === "object") for (const item of Object.values(value).slice(0, 50)) visit(item, depth + 1);
  };
  visit(scope, 0);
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
    ...(githubManualOnly(parsed) ? { manualOnly: true } : {}),
    ...(parsed ? { source: parsed } : {}),
    ...(row.license ? { license: row.license } : {}),
    ...(repos.length ? { repos } : {}),
  };
}

/** The enabled skills of these spaces, without bodies: a skill made for one feature (`scope.purpose`) is not one. */
export async function manifestRows(db: Db, spaceIds: readonly string[]): Promise<Row[]> {
  if (!spaceIds.length) return [];
  return db.$queryRaw<Row[]>(Prisma.sql`
    SELECT id, user_id AS "spaceId", scope, slug, name, description, provenance::text AS provenance, version, source, license,
           encode(sha256(convert_to(body, 'UTF8')), 'hex') AS sha256, char_length(body) AS size
    FROM skills
    WHERE user_id IN (${Prisma.join([...spaceIds])}) AND deleted_at IS NULL AND enabled = true
      AND COALESCE(scope->>'purpose', '') = ''
    ORDER BY user_id, slug`);
}

export function manifestTag(spaces: readonly SkillManifestSpace[]): string {
  return createHash("sha256").update(JSON.stringify(spaces)).digest("hex");
}

/** The manifest of these spaces. A space with Skills off is listed with none. */
export async function skillManifest(db: Db, scopes: readonly ManifestScope[]): Promise<SkillManifest> {
  const on = scopes.filter((scope) => scope.skills).map((scope) => scope.id);
  const [rows, find] = await Promise.all([manifestRows(db, on), findSkillsIn(db, on)]);
  const spaces = scopes.map((scope): SkillManifestSpace => ({
    spaceId: scope.id,
    name: scope.name,
    findSkills: scope.skills && find.get(scope.id) !== false,
    ...(scope.default ? { default: true } : {}),
    skills: rows.filter((row) => row.spaceId === scope.id).map(entryOf),
  }));
  return { etag: manifestTag(spaces), spaces };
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
