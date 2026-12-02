import { keysFor } from "../sharing/context.js";
import { requireVerifiedUser } from "../lib/hosted-access.js";
import { loadSettings } from "../lib/settings.js";
import { complete } from "../lib/runtime.js";
/**
 * Skill library (docs/04). A skill is a name, a description and a Markdown body of instructions.
 * Every body change is a new version; retrieval only ever reads the current
 * one, and the last three are kept for rollback.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { appendLedger } from "../lib/ledger.js";
import { declareModule } from "../lib/module-gate.js";
import { guardedSave, saveBase } from "../lib/save-conflict.js";
import { actorFor } from "../sharing/context.js";
import type { Prisma } from "@prisma/client";
import { notifySkillsChanged } from "../skills/notify.js";

const KEEP_VERSIONS = 3;

/** A new skill's body: the two questions a person answers, nothing else (no front matter, no hidden rules). */
export const NEW_SKILL_BODY = ["## When to use", "", "", "## How I like it done", "", ""].join("\n");

const SLUG_LENGTH = 60;

/** `base`, or `base-2`, `base-3`… when the person already has a skill with that slug. */
export function nextSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base.slice(0, SLUG_LENGTH - String(n).length - 1)}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** What every slug `nextSlug` makes from `base` starts with: a long base is cut to fit "-2", "-10"… */
function slugStem(base: string): string {
  return base.slice(0, SLUG_LENGTH - 10);
}

/** Who edited, for version history: a guest by name; the space's owner as "edited". */
async function editNote(prisma: FastifyInstance["prisma"], userId: string): Promise<string> {
  const guest = actorFor(userId);
  if (!guest) return "edited";
  const row = await prisma.user.findUnique({ where: { id: guest }, select: { name: true } });
  return `edited by ${row?.name.trim() || "a guest"}`;
}

/** Keeps the newest `KEEP_VERSIONS` versions. */
async function trimVersions(tx: Prisma.TransactionClient, skillId: string): Promise<void> {
  const stale = await tx.skillVersion.findMany({ where: { skillId }, orderBy: { version: "desc" }, skip: KEEP_VERSIONS, select: { id: true } });
  if (stale.length) await tx.skillVersion.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, SLUG_LENGTH) || "skill";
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

  app.get("/api/skills", async (request) => {
    const skills = await prisma.skill.findMany({
      where: { userId: request.userId, deletedAt: null },
      orderBy: [{ enabled: "desc" }, { name: "asc" }],
      include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } },
    });
    return { skills };
  });

  app.get("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const skill = await prisma.skill.findFirst({
      where: { id, userId: request.userId, deletedAt: null },
      include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } },
    });
    if (!skill) return reply.code(404).send({ error: "Skill not found." });
    return { skill };
  });

  app.post("/api/skills", async (request, reply) => {
    const body = z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(2000).default(""), body: z.string().max(100_000).optional() }).parse(request.body);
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
        return reply.code(201).send({ skill });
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
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        enabled: z.boolean().optional(),
        body: z.string().optional(),
        note: z.string().optional(),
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
      const next = await tx.skill.update({
        where: { id },
        data: {
          name: changed.name,
          description: changed.description,
          enabled: changed.enabled,
          ...(bodyChanged ? { body: changed.body, version: current.version + 1 } : {}),
        },
      });
      if (bodyChanged) {
        await tx.skillVersion.create({ data: { skillId: id, version: next.version, body: changed.body!, note } });
        await trimVersions(tx, id);
      }
      return next;
    });
    if (bodyChanged) {
      await appendLedger({ userId: request.userId, actor: "me", action: "skill.edit", payload: { id, version: updated.version } });
    }
    notifySkillsChanged(request.userId);
    return { skill: updated };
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
      const next = await tx.skill.update({ where: { id }, data: { body: target.body, version: skill.version + 1 } });
      await tx.skillVersion.create({ data: { skillId: id, version: next.version, body: target.body, note: `restored v${version}` } });
      await trimVersions(tx, id);
      return tx.skill.findUniqueOrThrow({ where: { id }, include: { versions: { orderBy: { version: "desc" }, take: KEEP_VERSIONS } } });
    });
    if (!restored) return reply.code(404).send({ error: "Version not found." });
    await appendLedger({ userId: request.userId, actor: "me", action: "skill.restore", payload: { id, from: version, version: restored.version } });
    notifySkillsChanged(request.userId);
    return { skill: restored };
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
