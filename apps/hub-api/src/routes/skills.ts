import { keysFor } from "../sharing/context.js";
import { requireVerifiedUser } from "../lib/hosted-access.js";
import { loadSettings } from "../lib/settings.js";
import { complete } from "../lib/runtime.js";
/**
 * Skills (docs/04). A skill is a name, a description and a Markdown body of instructions: learned
 * (written by the person or learned from their work) or library (added from a source, `skills/library.ts`).
 * Every body change is a new version; retrieval only ever reads the current
 * one, and the last three are kept for rollback.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { SKILL_BODY_MAX, skillKind } from "@ensemble/shared-types";
import { appendLedger } from "../lib/ledger.js";
import { declareModule } from "../lib/module-gate.js";
import { guardedSave, saveBase } from "../lib/save-conflict.js";
import type { Prisma } from "@prisma/client";
import { addLibrarySkills, guestName, isFetchedNote, LIBRARY_ITEMS_MAX, LIBRARY_REQUEST_BYTES_MAX, LIBRARY_UPDATE_BYTES_MAX, LibraryError, recordUpstream, replaceLibrarySkill, skillSummary, SUMMARY_SELECT, updateLibrarySkill } from "../skills/library.js";
import { nextSlug, slugify, slugStem } from "../skills/slugs.js";
import { KEEP_VERSIONS, trimVersions } from "../skills/versions.js";
import { notifySkillsChanged } from "../skills/notify.js";
import { sourceAfterEdit } from "../skills/manual-only.js";

export { nextSlug } from "../skills/slugs.js";

const NAME_MAX = 200;
const DESCRIPTION_MAX = 2000;

/** A skill as the API sends it: the row, its kind (`learned` or `library`), and its versions when read. */
const withKind = <T extends { provenance: string }>(skill: T) => ({ ...skill, kind: skillKind(skill.provenance) });

/** A new skill's body: the two questions a person answers, nothing else (no front matter, no hidden rules). */
export const NEW_SKILL_BODY = ["## When to use", "", "", "## How I like it done", "", ""].join("\n");


/** Who edited, for version history: a guest by name; the space's owner as "edited". */
async function editNote(prisma: FastifyInstance["prisma"], userId: string): Promise<string> {
  const guest = await guestName(prisma, userId);
  return guest ? `edited by ${guest}` : "edited";
}

/** Machine-checkable rules live in frontmatter as `rules:` bullet lines. */
function rulesFrom(body: string): Array<{ kind: string; value: string }> {
  const rules: Array<{ kind: string; value: string }> = [];
  for (const line of body.split("\n")) {
    const match = line.match(/^\s*-\s*(must-include|must-not-include|max-words|min-words):\s*(.+)$/i);
    if (match) rules.push({ kind: match[1]!.toLowerCase(), value: match[2]!.trim() });
  }
  return rules;
}

export async function skillRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "skills");
  const { prisma } = app;

  /** Every skill with its body and kept versions; `?view=list` without bodies or versions (the Library's list). */
  app.get("/api/skills", async (request) => {
    const { view } = z.object({ view: z.enum(["full", "list"]).default("full") }).parse(request.query ?? {});
    const where = { userId: request.userId, deletedAt: null };
    const orderBy: Prisma.SkillOrderByWithRelationInput[] = [{ enabled: "desc" }, { name: "asc" }];
    if (view === "list") return { skills: (await prisma.skill.findMany({ where, orderBy, select: SUMMARY_SELECT })).map(skillSummary) };
    const skills = await prisma.skill.findMany({ where, orderBy, include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } } });
    return { skills: skills.map(withKind) };
  });

  app.get("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const skill = await prisma.skill.findFirst({
      where: { id, userId: request.userId, deletedAt: null },
      include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } },
    });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    return { skill: withKind(skill) };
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
            confidence: 0.5,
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
      const library = current.provenance === "library";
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
      const source = skill.provenance === "library" && target.source ? { source: target.source as Prisma.InputJsonValue } : {};
      const library = skill.provenance === "library" ? { ...source, edited: !isFetchedNote(target.note) } : {};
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

  app.post("/api/skills/:id/test", async (request, reply) => {
    await requireVerifiedUser(keysFor(request.userId));
    const { id } = request.params as { id: string };
    const { prompt } = z.object({ prompt: z.string().trim().max(20_000).default("Show an example using this skill.") }).parse(request.body ?? {});
    const skill = await prisma.skill.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    const settings = await loadSettings(prisma, request.userId);
    const result = await complete({ userId: request.userId, settings, tier: "easy", purpose: "Test skill", system: `Follow this skill to produce a sample. You have no tools and must not claim to have taken actions.\n\n${skill.body}`, prompt });
    return { title: skill.name, body: result.text };
  });

  app.post("/api/skills/:id/score", async (request, reply) => {
    const { id } = request.params as { id: string };
    const { draft } = z.object({ draft: z.string().min(1) }).parse(request.body);
    const skill = await prisma.skill.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    const words = draft.trim().split(/\s+/).filter(Boolean).length;
    const lower = draft.toLowerCase();
    const results = rulesFrom(skill.body).map((rule) => {
      switch (rule.kind) {
        case "must-include":
          return { rule: `${rule.kind}: ${rule.value}`, pass: lower.includes(rule.value.toLowerCase()) };
        case "must-not-include":
          return { rule: `${rule.kind}: ${rule.value}`, pass: !lower.includes(rule.value.toLowerCase()) };
        case "max-words":
          return { rule: `${rule.kind}: ${rule.value}`, pass: words <= Number(rule.value) };
        case "min-words":
          return { rule: `${rule.kind}: ${rule.value}`, pass: words >= Number(rule.value) };
        default:
          return { rule: rule.kind, pass: true };
      }
    });
    const passed = results.filter((row) => row.pass).length;
    return {
      words,
      results,
      score: results.length ? passed / results.length : null,
      note: results.length ? undefined : "This skill has no machine-checkable rules yet. Add `rules:` lines to its frontmatter.",
    };
  });

  app.delete("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await prisma.skill.deleteMany({ where: { id, userId: request.userId } });
    if (!result.count) return reply.code(404).send({ error: "Skill not found." });
    notifySkillsChanged(request.userId);
    return reply.code(204).send();
  });
}
