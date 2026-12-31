/**
 * Skills (docs/04). A skill is a name, a description and a Markdown body of instructions: learned
 * (written by the person or learned from their work) or library (added from a source, `skills/library.ts`).
 * Every body change is a new version; retrieval only ever reads the current
 * one, and the last three are kept for rollback. Deleting a skill puts it in Trash, with Undo.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { SKILL_BODY_MAX, skillKind } from "@ensemble/shared-types";
import { SKILLS, type BundledSkill } from "@ensemble/prompts";
import { appendLedger } from "../lib/ledger.js";
import { declareModule } from "../lib/module-gate.js";
import { guardedSave, saveBase } from "../lib/save-conflict.js";
import { lastUndoId } from "../lib/undo.js";
import { softDelete } from "../services/records.js";
import type { Prisma } from "@prisma/client";
import { computerUsesOf, type ComputerUses } from "../skills/uses.js";
import { isGuestIn } from "../sharing/context.js";
import { addLibrarySkills, guestName, isFetchedNote, LIBRARY_ITEMS_MAX, LIBRARY_REQUEST_BYTES_MAX, LIBRARY_UPDATE_BYTES_MAX, LibraryError, recordUpstream, replaceLibrarySkill, skillSummary, SUMMARY_SELECT, updateLibrarySkill } from "../skills/library.js";
import { nextSlug, slugify, slugStem } from "../skills/slugs.js";
import { KEEP_VERSIONS, trimVersions } from "../skills/versions.js";
import { notifySkillsChanged } from "../skills/notify.js";
import { sourceAfterEdit } from "../skills/manual-only.js";

export { nextSlug } from "../skills/slugs.js";

const NAME_MAX = 200;
const DESCRIPTION_MAX = 2000;

/** A skill as the API sends it: the row, its kind (`learned` or `library`), and its versions when read. */
const withKind = <T extends { provenance: string }>(skill: T) => ({ ...skill, kind: skillKind(skill) });

/** A new skill's body: the two questions a person answers, nothing else (no front matter, no hidden rules). */
export const NEW_SKILL_BODY = ["## When to use", "", "", "## How I like it done", "", ""].join("\n");


/** Who edited, for version history: a guest by name; the space's owner as "edited". */
async function editNote(prisma: FastifyInstance["prisma"], userId: string): Promise<string> {
  const guest = await guestName(prisma, userId);
  return guest ? `edited by ${guest}` : "edited";
}

export async function skillRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "skills");
  const { prisma } = app;
  /** How often the owner's computers used the skills: the owner's to see, not a guest's (an empty map for one). */
  const usesFor = async (spaceId: string, ids: string[]) => (isGuestIn(spaceId) ? new Map<string, ComputerUses>() : computerUsesOf(prisma, ids));

  /** Every skill with its body and kept versions; `?view=list` without bodies or versions (the Library's list). */
  app.get("/api/skills", async (request) => {
    const { view } = z.object({ view: z.enum(["full", "list"]).default("full") }).parse(request.query ?? {});
    const where = { userId: request.userId, deletedAt: null };
    const orderBy: Prisma.SkillOrderByWithRelationInput[] = [{ enabled: "desc" }, { name: "asc" }];
    if (view === "list") {
      const rows = await prisma.skill.findMany({ where, orderBy, select: SUMMARY_SELECT });
      const uses = await usesFor(request.userId, rows.map((row) => row.id));
      return { skills: rows.map((row) => ({ ...skillSummary(row), computerUses: uses.get(row.id) ?? null })) };
    }
    const skills = await prisma.skill.findMany({ where, orderBy, include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } } });
    const uses = await usesFor(request.userId, skills.map((row) => row.id));
    return { skills: skills.map((skill) => ({ ...withKind(skill), computerUses: uses.get(skill.id) ?? null })) };
  });

  /**
   * Ensemble's own skills for agents (`metadata.audience` agent, the repository's `skills/<name>/SKILL.md`): what an agent
   * Ensemble starts may be pointed to besides the owner's (docs/04 §2.3). Read-only: the Agents tab shows what each says
   * and lets a thread switch them off (thread-skills.ts).
   */
  app.get("/api/skills/ensemble", async () => ({
    skills: (Object.values(SKILLS) as BundledSkill[])
      .filter((skill) => skill.audience.includes("agent"))
      .map((skill) => ({ name: skill.name, description: skill.description, license: skill.license, body: skill.body, references: skill.references.map((ref) => ref.path), sha256: skill.sha256 })),
  }));

  app.get("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const skill = await prisma.skill.findFirst({
      where: { id, userId: request.userId, deletedAt: null },
      include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } },
    });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    return { skill: { ...withKind(skill), computerUses: (await usesFor(request.userId, [skill.id])).get(skill.id) ?? null } };
  });

  app.post("/api/skills", async (request, reply) => {
    const body = z.object({ name: z.string().trim().min(1).max(NAME_MAX), description: z.string().max(DESCRIPTION_MAX).default(""), body: z.string().max(SKILL_BODY_MAX).optional() }).parse(request.body);
    const base = slugify(body.name);
    const skillBody = body.body ?? NEW_SKILL_BODY;
    // Two names can share a slug ("Release notes", "release notes!", or names in other scripts): the second gets a number.
    for (let attempt = 0; ; attempt += 1) {
      const taken = await prisma.skill.findMany({ where: { userId: request.userId, slug: { startsWith: slugStem(base) } }, select: { slug: true } });
      const slug = nextSlug(base, taken.map((row) => row.slug));
      try {
        const skill = await prisma.skill.create({
          data: {
            userId: request.userId,
            slug,
            name: body.name,
            description: body.description,
            body: skillBody,
            provenance: "declared",
            versions: { create: { version: 1, body: skillBody, note: "created" } },
          },
          include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } },
        });
        notifySkillsChanged(request.userId);
        return reply.code(201).send({ skill: withKind(skill) });
      } catch (error) {
        // Another request took the same slug between the read and the write.
        if ((error as { code?: string }).code !== "P2002" || attempt >= 4) throw error;
      }
    }
  });

  app.patch("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).max(NAME_MAX).optional(),
        description: z.string().max(DESCRIPTION_MAX).optional(),
        enabled: z.boolean().optional(),
        body: z.string().max(SKILL_BODY_MAX).optional(),
        note: z.string().max(200).optional(),
        expectedVersion: z.number().int().positive().optional(),
      })
      .parse(request.body);
    const skill = await prisma.skill.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    let bodyChanged = false;
    const note = body.note ?? (body.body !== undefined ? await editNote(prisma, request.userId) : "edited");
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM skills WHERE id = ${id} AND user_id = ${request.userId} FOR UPDATE`;
      const current = await tx.skill.findFirstOrThrow({ where: { id, userId: request.userId, deletedAt: null } });
      const changed = guardedSave(current, body, saveBase(request));
      if (!saveBase(request) && body.expectedVersion !== undefined && body.expectedVersion !== current.version) throw Object.assign(new Error("The skill changed. Read it again before editing."), { statusCode: 409 });
      bodyChanged = changed.body !== undefined && changed.body !== current.body;
      // A library skill a person edits says so; its version keeps the source the text came from, with manualOnly as the new text says.
      const library = skillKind(current) === "library";
      const source = bodyChanged && library ? sourceAfterEdit(current.source, current.body, changed.body!) : null;
      const next = await tx.skill.update({
        where: { id },
        data: {
          name: changed.name,
          description: changed.description,
          enabled: changed.enabled,
          ...(bodyChanged ? { body: changed.body, version: current.version + 1, ...(library ? { edited: true } : {}), ...(source ? { source } : {}) } : {}),
        },
      });
      if (bodyChanged) {
        await tx.skillVersion.create({ data: { skillId: id, version: next.version, body: changed.body!, note, ...(library && current.source ? { source: (source ?? current.source) as Prisma.InputJsonValue } : {}) } });
        await trimVersions(tx, id);
      }
      return next;
    });
    if (bodyChanged) {
      await appendLedger({ userId: request.userId, actor: "me", action: "skill.edit", payload: { id, version: updated.version } });
    }
    notifySkillsChanged(request.userId);
    return { skill: withKind(updated) };
  });

  /**
   * Publishes a kept version as a new one, under the same lock as an edit. `expectedVersion`, the
   * version on the person's screen, refuses the restore (409) when the skill changed since.
   */
  app.post("/api/skills/:id/restore", async (request, reply) => {
    const { id } = request.params as { id: string };
    const { version, expectedVersion } = z.object({ version: z.number().int(), expectedVersion: z.number().int().positive().optional() }).parse(request.body);
    const restored = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM skills WHERE id = ${id} AND user_id = ${request.userId} FOR UPDATE`;
      const skill = await tx.skill.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
      if (!skill) return null;
      if (expectedVersion !== undefined && expectedVersion !== skill.version) throw Object.assign(new Error("The skill changed. Read it again before restoring."), { statusCode: 409 });
      const target = await tx.skillVersion.findFirst({ where: { skillId: id, version } });
      if (!target) return null;
      // A library version brings back the source it came from; a version Ensemble fetched is not an edit.
      const source = skillKind(skill) === "library" && target.source ? { source: target.source as Prisma.InputJsonValue } : {};
      const library = skillKind(skill) === "library" ? { ...source, edited: !isFetchedNote(target.note) } : {};
      const next = await tx.skill.update({ where: { id }, data: { body: target.body, version: skill.version + 1, ...library } });
      await tx.skillVersion.create({ data: { skillId: id, version: next.version, body: target.body, note: `restored v${version}`, ...source } });
      await trimVersions(tx, id);
      return tx.skill.findUniqueOrThrow({ where: { id }, include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } } });
    });
    if (!restored) return reply.code(404).send({ error: "Version not found." });
    await appendLedger({ userId: request.userId, actor: "me", action: "skill.restore", payload: { id, from: version, version: restored.version } });
    notifySkillsChanged(request.userId);
    return { skill: withKind(restored) };
  });

  /**
   * Adds skills the person's side fetched (`@ensemble/skill-library` readSkillSource) to the library,
   * turned on: `{items: [{body, source, license?, name?}]}` → `{added, already, errors}` (by item index).
   */
  app.post("/api/skills/library", { bodyLimit: LIBRARY_REQUEST_BYTES_MAX }, async (request) => {
    const { items } = z.object({ items: z.array(z.unknown()).min(1).max(LIBRARY_ITEMS_MAX, `Add at most ${LIBRARY_ITEMS_MAX} skills at a time.`) }).parse(request.body);
    return addLibrarySkills(prisma, { spaceId: request.userId, actor: "me" }, items);
  });

  /** A library skill's newer text from its source: `{body, source, license?, expectedVersion}` → a new version. */
  app.post("/api/skills/:id/update", { bodyLimit: LIBRARY_UPDATE_BYTES_MAX }, async (request) => {
    const { id } = request.params as { id: string };
    return { skill: withKind(await updateLibrarySkill(prisma, { spaceId: request.userId, actor: "me" }, id, request.body)) };
  });

  /**
   * "Replace yours" (a name in use in the Add dialog): a library skill takes another source's text and
   * source, `{body, source, license?, expectedVersion}`; 409 `{error, id}` when another skill has that source.
   */
  app.post("/api/skills/:id/replace", { bodyLimit: LIBRARY_UPDATE_BYTES_MAX }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return { skill: withKind(await replaceLibrarySkill(prisma, { spaceId: request.userId, actor: "me" }, id, request.body)) };
    } catch (error) {
      if (error instanceof LibraryError && error.existingId) return reply.code(409).send({ error: error.message, id: error.existingId });
      throw error;
    }
  });

  /** The newest commit seen at a library skill's source: `{upstream: {commit, treeSha?, checkedAt}}`. */
  app.patch("/api/skills/:id/upstream", async (request) => {
    const { id } = request.params as { id: string };
    const { upstream } = z.object({ upstream: z.unknown() }).parse(request.body);
    return { skill: await recordUpstream(prisma, { spaceId: request.userId }, id, upstream) };
  });

  /** To Trash, with Undo: `GET /api/deleted` lists it and `POST /api/deleted/restore` brings it back. */
  app.delete("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const skill = await prisma.skill.findFirst({ where: { id, userId: request.userId, deletedAt: null }, select: { id: true } });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    const undoEntryId = await prisma.$transaction(async (tx) => {
      await softDelete(tx, request.userId, "skill", id, "me");
      return lastUndoId(tx) ?? null;
    });
    await appendLedger({ userId: request.userId, actor: "me", action: "skill.delete", payload: { id } });
    notifySkillsChanged(request.userId);
    return { undoEntryId };
  });
}
