/**
 * Library skills (docs/04 §9): skills a person adds from a source (a GitHub folder, a web address,
 * pasted text). Their side fetches them (`@ensemble/skill-library`); the server only checks and keeps
 * what it is given: the SKILL.md text exactly as fetched, the source it came from (repository, commit,
 * folder, file list), the licence, and the newest commit seen upstream. Never mined, never given to
 * the Hub assistant or Ensemble Node (`lib/skill-kinds.ts`).
 */
import { Prisma, type Actor, type PrismaClient, type Skill } from "@prisma/client";
import { z } from "zod";
import { LIBRARY_PROVENANCE, SKILL_BODY_MAX, SkillSource, SkillUpstream, skillKind, type SkillSource as SkillSourceValue } from "@ensemble/shared-types";
import { parseSkillMd } from "@ensemble/skill-library/skill-md";
import { spdxId } from "@ensemble/skill-library/license";
import { catalogSkill, reviewedCommit } from "@ensemble/skill-library/catalog";
import { skillFileOf } from "@ensemble/skill-library/upstream";
import { appendLedger } from "../lib/ledger.js";
import { LIBRARY_ONLY } from "../lib/skill-kinds.js";
import { lockUserTransaction } from "../lib/user-lock.js";
import { actorFor } from "../sharing/context.js";
import { notifySkillsChanged } from "./notify.js";
import { nextSlug, slugify, slugStem } from "./slugs.js";
import { KEEP_VERSIONS, trimVersions } from "./versions.js";

type Db = PrismaClient;

/** Skills one request may add, and the request's size: what `ensemble skills add` sends in one batch fits under it. */
export const LIBRARY_ITEMS_MAX = 50;
export const LIBRARY_REQUEST_BYTES_MAX = 4 * 1024 * 1024;
/** One update or replace: a skill's text (100,000 characters) and its file list fit in far less. */
export const LIBRARY_UPDATE_BYTES_MAX = 1024 * 1024;
const NAME_MAX = 200;
const DESCRIPTION_MAX = 2000;
const LICENSE_MAX = 200;

export const LibraryItem = z.object({
  /** The SKILL.md as fetched, front matter included. */
  body: z.string().min(1).max(SKILL_BODY_MAX, "This skill is over 100,000 characters and can't be added."),
  source: SkillSource,
  /** The licence the person's side found (SPDX, or the source's words); null: none. Else the front matter's. */
  license: z.string().trim().max(LICENSE_MAX).nullable().optional(),
  /** A name of the person's choosing; else the front matter's. */
  name: z.string().trim().min(1).max(NAME_MAX).optional(),
});
export type LibraryItem = z.infer<typeof LibraryItem>;

/** Where and by whom: the space, the ledger's actor, and the key's name when an editor's key adds. */
export type LibraryActor = { spaceId: string; actor: Actor; key?: string };

export class LibraryError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    /** The skill already there, when that is why (a replace whose source another skill has). */
    readonly existingId?: string,
  ) {
    super(message);
  }
}

const shortCommit = (commit: string) => commit.slice(0, 7);

/** Where a source is, in a version note: "obra/superpowers · 22f0b46", a host, or pasted text. */
export function sourceLabel(source: SkillSourceValue): string {
  if (source.kind === "github") return `${source.repo} · ${shortCommit(source.commit)}`;
  if (source.kind === "url") return new URL(source.url).host;
  return "pasted text";
}

/** The note on a version Ensemble fetched: "Added from …", "Updated from …" or "Replaced with …". */
const FETCHED = /^(?:(?:Added|Updated) from|Replaced with) /;
export const isFetchedNote = (note: string | null | undefined) => FETCHED.test(note ?? "");

/**
 * Someone the space is shared with, by name, when they are the one asking; null for the space's owner.
 * Version notes name them ("edited by Ana", "Updated from … by Ana"), so the owner sees whose change it was.
 */
export async function guestName(prisma: Pick<Db, "user">, spaceId: string): Promise<string | null> {
  const guest = actorFor(spaceId);
  if (!guest) return null;
  const row = await prisma.user.findUnique({ where: { id: guest }, select: { name: true } });
  return row?.name.trim() || "a guest";
}

const byGuest = (name: string | null) => (name ? ` by ${name}` : "");

/** The key two adds of one skill share: its repository and folder (and file, for a skill read from one file), or its address. */
function sameSource(source: SkillSourceValue): string | null {
  if (source.kind === "github") {
    const single = source.files.length === 1 && source.files[0]!.path.toLowerCase() !== "skill.md" ? `:${source.files[0]!.path}` : "";
    return `github:${source.repo.toLowerCase()}:${source.path}${single}`;
  }
  if (source.kind === "url") return `url:${source.url}`;
  return null;
}

function storedSource(value: Prisma.JsonValue | null): SkillSourceValue | null {
  const parsed = SkillSource.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The folder a source's SKILL.md is in, which names the skill when its front matter does not. */
function folderName(source: SkillSourceValue): string | undefined {
  if (source.kind === "github") return source.path === "." ? source.repo.split("/")[1] : source.path.split("/").pop();
  if (source.kind === "url") {
    const parts = new URL(source.url).pathname.split("/").filter(Boolean);
    const last = parts.at(-1) ?? "";
    return (/^skill\.md$/i.test(last) ? parts.at(-2) : last.replace(/\.[^.]+$/, "")) || undefined;
  }
  return undefined;
}

/** The text read as a skill: its name, description and licence, or why it is not one. */
/** A source that names a catalog skill is that skill's: the catalog's repository and folder. */
function catalogMismatch(source: SkillSourceValue): string | null {
  if (source.kind !== "github" || !source.catalogId) return null;
  const entry = catalogSkill(source.catalogId);
  if (!entry) return "That skill is not in the catalog.";
  return entry.source.repo.toLowerCase() === source.repo.toLowerCase() && entry.source.path === source.path ? null : "That is not where the catalog's skill is.";
}

function readSkill(item: LibraryItem): { name: string; slugBase: string; description: string; license: string | null } | { error: string } {
  const mismatch = catalogMismatch(item.source);
  if (mismatch) return { error: mismatch };
  // parseSkillMd refuses front matter over 16,384 characters before reading it, and reads in one linear pass.
  const parsed = parseSkillMd(item.body, folderName(item.source) ?? item.name);
  if (!parsed.ok) return { error: parsed.reason };
  const name = (item.name ?? parsed.name).slice(0, NAME_MAX);
  const license = item.license !== undefined ? item.license : (spdxId(parsed.license) ?? parsed.license?.slice(0, LICENSE_MAX) ?? null);
  return { name, slugBase: slugify(item.name ?? parsed.slug), description: parsed.description.slice(0, DESCRIPTION_MAX), license: license || null };
}

/**
 * A skill for lists: no bodies, no versions. A GitHub source lists only the skill's own file (its
 * SKILL.md, or the one file it was read from), which `updateAvailable` and `checkUpstream` compare;
 * `fileCount` counts them all. `catalogName` is the catalog's name for a skill added from it.
 */
export function skillSummary(skill: Pick<Skill, "id" | "slug" | "name" | "description" | "version" | "enabled" | "provenance" | "confidence" | "minedFrom" | "lastUsedAt" | "createdAt" | "updatedAt" | "source" | "license" | "fetchedAt" | "upstream" | "edited">) {
  const source = storedSource(skill.source);
  const own = source?.kind === "github" ? skillFileOf(source) : undefined;
  const shown = source?.kind === "github" ? { ...source, files: own ? [own] : [] } : source;
  return {
    id: skill.id,
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    version: skill.version,
    enabled: skill.enabled,
    provenance: skill.provenance,
    kind: skillKind(skill.provenance),
    confidence: skill.confidence,
    minedFrom: skill.minedFrom,
    lastUsedAt: skill.lastUsedAt,
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
    source: shown,
    fileCount: source?.kind === "github" ? source.files.length : 0,
    catalogName: (source?.kind === "github" && source.catalogId ? catalogSkill(source.catalogId)?.name : null) ?? null,
    license: skill.license,
    fetchedAt: skill.fetchedAt,
    upstream: skill.upstream,
    edited: skill.edited,
  };
}
export type SkillSummary = ReturnType<typeof skillSummary>;

export const SUMMARY_SELECT = {
  id: true,
  slug: true,
  name: true,
  description: true,
  version: true,
  enabled: true,
  provenance: true,
  confidence: true,
  minedFrom: true,
  lastUsedAt: true,
  createdAt: true,
  updatedAt: true,
  source: true,
  license: true,
  fetchedAt: true,
  upstream: true,
  edited: true,
} satisfies Prisma.SkillSelect;

export type AddResult = {
  added: SkillSummary[];
  /** Skills already in the space from the same source: the item's index and the skill there. */
  already: Array<{ index: number; id: string; name: string }>;
  errors: Array<{ index: number; error: string }>;
};

/**
 * Adds skills fetched from their sources to the space's library, turned on. A skill from a source
 * the space already has (the same repository and folder, or address) is not added twice: its id
 * comes back in `already`. A name in use gets a number (`release-notes-2`).
 */
export async function addLibrarySkills(prisma: Db, who: LibraryActor, items: unknown[]): Promise<AddResult> {
  if (items.length > LIBRARY_ITEMS_MAX) throw new LibraryError(`Add at most ${LIBRARY_ITEMS_MAX} skills at a time.`, 400);
  const result: AddResult = { added: [], already: [], errors: [] };
  const ready: Array<{ index: number; item: LibraryItem; read: Exclude<ReturnType<typeof readSkill>, { error: string }> }> = [];
  for (const [index, raw] of items.entries()) {
    const parsed = LibraryItem.safeParse(raw);
    if (!parsed.success) {
      result.errors.push({ index, error: parsed.error.issues[0]?.message ?? "This skill could not be read." });
      continue;
    }
    const read = readSkill(parsed.data);
    if ("error" in read) result.errors.push({ index, error: read.error });
    else ready.push({ index, item: parsed.data, read });
  }
  if (!ready.length) return result;

  const now = new Date();
  for (let attempt = 0; ; attempt += 1) {
    try {
      const created = await prisma.$transaction(async (tx) => {
        await lockUserTransaction(tx, who.spaceId);
        // Trash too, newest deleted first: a source whose copy is in Trash brings that copy back.
        const library = await tx.skill.findMany({ where: { userId: who.spaceId, ...LIBRARY_ONLY }, orderBy: { deletedAt: { sort: "desc", nulls: "first" } }, select: { id: true, name: true, source: true, body: true, version: true, deletedAt: true } });
        const known = new Map<string, { id: string; name: string }>();
        const trashed = new Map<string, (typeof library)[number]>();
        for (const row of library) {
          const source = storedSource(row.source);
          const key = source ? sameSource(source) : null;
          if (!key) continue;
          if (!row.deletedAt) known.set(key, { id: row.id, name: row.name });
          else if (!trashed.has(key)) trashed.set(key, row);
        }
        const taken = new Set((await tx.skill.findMany({ where: { userId: who.spaceId }, select: { slug: true } })).map((row) => row.slug));
        const made: Array<{ index: number; skill: Skill }> = [];
        const same: AddResult["already"] = [];
        for (const { index, item, read } of ready) {
          const key = sameSource(item.source);
          const existing = key ? known.get(key) : undefined;
          if (existing) {
            same.push({ index, ...existing });
            continue;
          }
          const back = key ? trashed.get(key) : undefined;
          if (back && key) {
            // Out of Trash with its id (its roles get it again) and this text, never a second copy beside it.
            trashed.delete(key);
            const changed = back.body !== item.body || JSON.stringify(back.source) !== JSON.stringify(item.source);
            const skill = await tx.skill.update({
              where: { id: back.id },
              data: {
                deletedAt: null,
                enabled: true,
                name: read.name,
                description: read.description,
                license: read.license,
                source: item.source as Prisma.InputJsonValue,
                fetchedAt: now,
                upstream: Prisma.DbNull,
                edited: false,
                ...(changed ? { body: item.body, version: back.version + 1 } : {}),
              },
            });
            if (changed) {
              await tx.skillVersion.create({ data: { skillId: back.id, version: skill.version, body: item.body, note: `Added from ${sourceLabel(item.source)}`, source: item.source as Prisma.InputJsonValue } });
              await trimVersions(tx, back.id);
            }
            known.set(key, { id: skill.id, name: skill.name });
            made.push({ index, skill });
            continue;
          }
          const slug = nextSlug(read.slugBase, [...taken].filter((one) => one.startsWith(slugStem(read.slugBase))));
          taken.add(slug);
          const note = `Added from ${sourceLabel(item.source)}`;
          const skill = await tx.skill.create({
            data: {
              userId: who.spaceId,
              slug,
              name: read.name,
              description: read.description,
              body: item.body,
              provenance: LIBRARY_PROVENANCE,
              enabled: true,
              confidence: 0.5,
              source: item.source as Prisma.InputJsonValue,
              license: read.license,
              fetchedAt: now,
              edited: false,
              versions: { create: { version: 1, body: item.body, note, source: item.source as Prisma.InputJsonValue } },
            },
          });
          if (key) known.set(key, { id: skill.id, name: skill.name });
          made.push({ index, skill });
        }
        return { made, same };
      });
      result.already.push(...created.same);
      result.added.push(...created.made.map((row) => skillSummary(row.skill)));
      if (created.made.length) notifySkillsChanged(who.spaceId);
      for (const { skill } of created.made) {
        const source = storedSource(skill.source)!;
        await appendLedger({ userId: who.spaceId, actor: who.actor, action: "skill.add", payload: { id: skill.id, source: source.kind, ...(source.kind === "github" ? { repo: source.repo, path: source.path, commit: source.commit } : {}), ...(source.kind === "url" ? { url: source.url } : {}), ...(who.key ? { key: who.key } : {}) } });
      }
      return result;
    } catch (error) {
      // A skill made elsewhere took a slug between the read and the write.
      if ((error as { code?: string }).code !== "P2002" || attempt >= 3) throw error;
    }
  }
}

export const LibraryUpdate = z.object({
  body: LibraryItem.shape.body,
  source: SkillSource,
  license: LibraryItem.shape.license,
  /** The version on the person's screen; a skill changed since is refused (409). */
  expectedVersion: z.number().int().positive(),
});

/**
 * Replaces a library skill's text with a newer one from its source, as a new version ("Updated from
 * obra/superpowers · 22f0b46", and "by <name>" when someone it is shared with did it); the old text
 * stays in version history. Clears `edited` and the update seen upstream.
 */
export async function updateLibrarySkill(prisma: Db, who: LibraryActor, id: string, input: unknown) {
  const update = LibraryUpdate.parse(input);
  const read = readSkill({ body: update.body, source: update.source, license: update.license });
  if ("error" in read) throw new LibraryError(`This text is not a skill: ${read.error}`, 400);
  const by = byGuest(await guestName(prisma, who.spaceId));
  let changed = false;
  const skill = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM skills WHERE id = ${id} AND user_id = ${who.spaceId} FOR UPDATE`;
    const current = await tx.skill.findFirst({ where: { id, userId: who.spaceId, deletedAt: null } });
    if (!current) throw new LibraryError("Skill not found.", 404);
    if (skillKind(current) !== "library") throw new LibraryError("Only a skill added from a source can be updated from it.", 400);
    if (current.version !== update.expectedVersion) throw new LibraryError("The skill changed. Read it again before updating.", 409);
    // An update comes from where the skill came from: never another repository, folder or address.
    const stored = storedSource(current.source);
    if (!stored || sameSource(stored) !== sameSource(update.source) || stored.kind !== update.source.kind) throw new LibraryError("This text is from another source than the skill's.", 400);
    changed = current.body !== update.body || JSON.stringify(current.source) !== JSON.stringify(update.source);
    const next = await tx.skill.update({
      where: { id },
      data: {
        description: read.description,
        license: read.license,
        source: update.source as Prisma.InputJsonValue,
        fetchedAt: new Date(),
        upstream: Prisma.DbNull,
        edited: false,
        ...(changed ? { body: update.body, version: current.version + 1 } : {}),
      },
    });
    if (changed) {
      await tx.skillVersion.create({ data: { skillId: id, version: next.version, body: update.body, note: `Updated from ${sourceLabel(update.source)}${by}`, source: update.source as Prisma.InputJsonValue } });
      await trimVersions(tx, id);
    }
    return tx.skill.findUniqueOrThrow({ where: { id }, include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } } });
  });
  if (changed) {
    await appendLedger({ userId: who.spaceId, actor: who.actor, action: "skill.update", payload: { id, version: skill.version, ...(update.source.kind === "github" ? { repo: update.source.repo, commit: update.source.commit } : {}) } });
  }
  notifySkillsChanged(who.spaceId);
  return skill;
}

/**
 * "Replace yours" in the Add dialog (a name in use): a library skill takes another source's text, as a
 * new version noted "Replaced with obra/superpowers · 22f0b46" (with "by <name>" for someone it is
 * shared with); the old text stays in history. Only a library skill, only from the version on screen
 * (`expectedVersion`), and never a source another library skill of the space already has (409 with
 * that skill's id). Clears `edited` and the upstream.
 */
export async function replaceLibrarySkill(prisma: Db, who: LibraryActor, id: string, input: unknown) {
  const update = LibraryUpdate.parse(input);
  const read = readSkill({ body: update.body, source: update.source, license: update.license });
  if ("error" in read) throw new LibraryError(`This text is not a skill: ${read.error}`, 400);
  const key = sameSource(update.source);
  const by = byGuest(await guestName(prisma, who.spaceId));
  const skill = await prisma.$transaction(async (tx) => {
    await lockUserTransaction(tx, who.spaceId);
    await tx.$queryRaw`SELECT id FROM skills WHERE id = ${id} AND user_id = ${who.spaceId} FOR UPDATE`;
    const current = await tx.skill.findFirst({ where: { id, userId: who.spaceId, deletedAt: null } });
    if (!current) throw new LibraryError("Skill not found.", 404);
    if (skillKind(current) !== "library") throw new LibraryError("Only a skill added from a source can be replaced with another.", 400);
    if (current.version !== update.expectedVersion) throw new LibraryError("The skill changed. Read it again before replacing it.", 409);
    if (key) {
      const others = await tx.skill.findMany({ where: { userId: who.spaceId, ...LIBRARY_ONLY, deletedAt: null, id: { not: id } }, select: { id: true, source: true } });
      const taken = others.find((row) => {
        const source = storedSource(row.source);
        return source !== null && sameSource(source) === key;
      });
      if (taken) throw new LibraryError("Another skill in your library comes from that source.", 409, taken.id);
    }
    const next = await tx.skill.update({
      where: { id },
      data: {
        body: update.body,
        version: current.version + 1,
        description: read.description,
        license: read.license,
        source: update.source as Prisma.InputJsonValue,
        fetchedAt: new Date(),
        upstream: Prisma.DbNull,
        edited: false,
      },
    });
    await tx.skillVersion.create({ data: { skillId: id, version: next.version, body: update.body, note: `Replaced with ${sourceLabel(update.source)}${by}`, source: update.source as Prisma.InputJsonValue } });
    await trimVersions(tx, id);
    return tx.skill.findUniqueOrThrow({ where: { id }, include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } } });
  });
  await appendLedger({ userId: who.spaceId, actor: who.actor, action: "skill.replace", payload: { id, version: skill.version, source: update.source.kind, ...(update.source.kind === "github" ? { repo: update.source.repo, path: update.source.path, commit: update.source.commit } : {}) } });
  notifySkillsChanged(who.spaceId);
  return skill;
}

/**
 * Keeps the newest commit seen at a library skill's source (`SkillUpstream`); the Skills page shows "Update
 * available" from it. For a skill added from the catalog only the commit Ensemble reviewed is kept
 * (`reviewedCommit`): a check that saw where its ref moved since changes nothing. Not in the skills manifest,
 * so the computers are not told.
 */
export async function recordUpstream(prisma: Db, who: Pick<LibraryActor, "spaceId">, id: string, input: unknown): Promise<SkillSummary> {
  const upstream = SkillUpstream.parse(input);
  const current = await prisma.skill.findFirst({ where: { id, userId: who.spaceId, deletedAt: null }, select: SUMMARY_SELECT });
  if (!current) throw new LibraryError("Skill not found.", 404);
  if (skillKind(current) !== "library") throw new LibraryError("Only a skill added from a source has an upstream.", 400);
  const source = SkillSource.safeParse(current.source);
  const reviewed = source.success ? reviewedCommit(source.data) : undefined;
  if (reviewed !== undefined && upstream.commit !== reviewed) return skillSummary(current);
  const skill = await prisma.skill.update({ where: { id }, data: { upstream: upstream as Prisma.InputJsonValue }, select: SUMMARY_SELECT });
  return skillSummary(skill);
}
