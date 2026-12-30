/**
 * Agent roles (docs/04 §8): a name, a one-line summary, instructions, the skills the role uses, the agent,
 * model and effort it runs on (null: the same as the lead's), its hand-off mode and whether it may change
 * files. A lead role (`leads`, the Orchestrator template's) is the lead's own: the thread's agent plans with
 * its instructions and skills, and its agent, model and effort are the lead's when the person names none. Space
 * content like skills. A template role is a catalog role
 * (@ensemble/skill-library): its skills are added to the Library by the person's own browser or computer
 * first (the server never fetches a skill), and the role is created with the ids they got there. Deleting a
 * role puts it in Trash, with Undo.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AgentRole as AgentRoleRow, Prisma, PrismaClient } from "@prisma/client";
import { AgentRoleInput, AgentRolePatch, CODE_ENGINES, ReasoningEffort, ROLE_NAME_MAX, ROLES_MAX, skillKind, type AgentRoleRecord } from "@ensemble/shared-types";
import { catalogRole, templateRoleInput } from "@ensemble/skill-library";
import { appendLedger } from "../lib/ledger.js";
import { declareModule } from "../lib/module-gate.js";
import { guardedSave, saveBase } from "../lib/save-conflict.js";
import { sseHub } from "../lib/sse.js";
import { isGuestIn } from "../sharing/context.js";
import { recordUndoInTransaction } from "../lib/undo.js";
import { lockUserTransaction } from "../lib/user-lock.js";
import { leadClash, ROLE_ORDER, ROLE_ROOM } from "../roles/store.js";
import { publishTo } from "../node/events.js";
import { relabelNodes } from "../node/node-roles.js";
import { nextSlug } from "./skills.js";

type Db = Pick<Prisma.TransactionClient, "agentRole" | "skill">;

const SLUG_LENGTH = 60;
/** Ensemble Node reads the space's roles again: its role picker, and the nodes a renamed role relabelled (node/node-roles.ts). */
function tellNode(accounts: readonly string[]): void {
  if (accounts.length) publishTo([...new Set(accounts)], "node.room", { roles: true });
}

/** The database refused a second lead (a request outside the lock, or a role back from Trash meanwhile). */
const SECOND_LEAD = "Another role already leads your teams.";

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, SLUG_LENGTH) || "role";
}

/** `name`, or "name 2", "name 3"… when a role in the space has it. */
function nextName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((item) => item.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let n = 2; ; n += 1) {
    const candidate = `${name.slice(0, ROLE_NAME_MAX - String(n).length - 1)} ${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

const Agent = z.enum(CODE_ENGINES).nullable().optional();
const Effort = ReasoningEffort.nullable().optional();

/** A new role: its fields, or a template's with any of them changed. */
const CreateRole = AgentRoleInput.extend({
  name: AgentRoleInput.shape.name.optional(),
  agent: Agent,
  effort: Effort,
  backupAgent: Agent,
  backupEffort: Effort,
  templateId: z.string().min(1).max(100).optional(),
}).refine((body) => body.name !== undefined || body.templateId !== undefined, { message: "Give the role a name.", path: ["name"] });

const PatchRole = AgentRolePatch.extend({ agent: Agent, effort: Effort, backupAgent: Agent, backupEffort: Effort });

const Reorder = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(ROLES_MAX) });

function failure(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

/** Each id once, in order, and each a skill of this space that is not deleted. */
async function checkedSkills(db: Db, userId: string, ids: readonly string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const found = await db.skill.count({ where: { userId, id: { in: unique }, deletedAt: null } });
  if (found !== unique.length) throw failure(400, "A skill in this role is not one of this space's skills.");
  return unique;
}

/** The space's lead role other than `except`, if it has one. */
function otherLead(db: Db, userId: string, except?: string) {
  return db.agentRole.findFirst({ where: { userId, leads: true, deletedAt: null, ...(except ? { id: { not: except } } : {}) }, select: { name: true } });
}

/** Roles as the API returns them, with the skills each names that still exist, in its order. */
export async function roleRecords(db: Db, userId: string, rows: readonly AgentRoleRow[]): Promise<AgentRoleRecord[]> {
  const ids = [...new Set(rows.flatMap((row) => row.skillIds))];
  const skills = ids.length
    ? await db.skill.findMany({ where: { userId, id: { in: ids }, deletedAt: null }, select: { id: true, name: true, provenance: true, enabled: true } })
    : [];
  const byId = new Map(skills.map((skill) => [skill.id, { id: skill.id, name: skill.name, kind: skillKind(skill.provenance), enabled: skill.enabled }]));
  return rows.map((row) => {
    const live = [...new Set(row.skillIds)].flatMap((id) => byId.get(id) ?? []);
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      summary: row.summary,
      instructions: row.instructions,
      skillIds: live.map((skill) => skill.id),
      agent: row.agent,
      model: row.model,
      effort: row.effort,
      backupAgent: row.backupAgent,
      backupModel: row.backupModel,
      backupEffort: row.backupEffort,
      mode: row.mode === "always" ? "always" : "prefer",
      canEdit: row.canEdit,
      leads: row.leads,
      templateId: row.templateId,
      position: row.position,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      skills: live,
    };
  });
}

async function listRoles(db: Db, userId: string): Promise<AgentRoleRecord[]> {
  return roleRecords(db, userId, await db.agentRole.findMany({ where: { userId, deletedAt: null }, orderBy: ROLE_ORDER }));
}

const WEEK_MS = 7 * 24 * 3600_000;

/**
 * How many threads each role worked in since `since`: a thread is the lead's (a team's Code tab thread or board
 * task), counted once whether the role was its lead (`context.teamRoles.lead`) or took steps for it (`context.role`).
 */
export async function roleThreadsSince(db: Pick<PrismaClient, "$queryRaw">, userId: string, roleIds: string[], since: Date): Promise<Map<string, number>> {
  if (!roleIds.length) return new Map();
  const rows = await db.$queryRaw<Array<{ role_id: string; threads: number }>>`
    SELECT role_id, count(DISTINCT thread)::int AS threads FROM (
      SELECT context->'role'->>'id' AS role_id, context->'role'->>'leadTaskId' AS thread
        FROM workspace_jobs WHERE user_id = ${userId} AND created_at >= ${since} AND context->'role'->>'id' IS NOT NULL
      UNION ALL
      SELECT context->'teamRoles'->'lead'->>'id', task_id
        FROM workspace_jobs WHERE user_id = ${userId} AND created_at >= ${since} AND context->'teamRoles'->'lead'->>'id' IS NOT NULL
    ) used
    WHERE role_id = ANY(${roleIds}) AND thread IS NOT NULL
    GROUP BY role_id`;
  return new Map(rows.map((row) => [row.role_id, Number(row.threads)]));
}

export async function roleRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "skills");
  const { prisma } = app;

  // Each role with how many threads it worked in this week (`threadsThisWeek`; none for a guest of the space).
  app.get("/api/roles", async (request) => {
    const roles = await listRoles(prisma, request.userId);
    if (isGuestIn(request.userId)) return { roles };
    const counts = await roleThreadsSince(prisma, request.userId, roles.map((role) => role.id), new Date(Date.now() - WEEK_MS));
    return { roles: roles.map((role) => ({ ...role, threadsThisWeek: counts.get(role.id) ?? 0 })) };
  });

  app.post("/api/roles", async (request, reply) => {
    const { templateId, ...given } = CreateRole.parse(request.body ?? {});
    const template = templateId ? catalogRole(templateId) : null;
    if (templateId && !template) return reply.code(400).send({ error: "That template role is not in the catalog." });
    const fields = { ...(template ? templateRoleInput(template) : {}), ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) } as AgentRoleInput;
    // "Same as the lead" is the agent, model and effort together: a role with no agent keeps no model or effort.
    const agent = fields.agent ?? null;
    // The same for the backup: no backup agent, no backup model or effort.
    const backupAgent = fields.backupAgent ?? null;
    const created = await prisma.$transaction(async (tx) => {
      // One create or reorder at a time per space: the count, the name, the slug and the position stay true.
      await lockUserTransaction(tx, request.userId);
      const live = await tx.agentRole.findMany({ where: { userId: request.userId, deletedAt: null }, select: { name: true, position: true, leads: true } });
      if (live.length >= ROLES_MAX) throw failure(409, ROLE_ROOM);
      // A space has one lead role: a second Orchestrator from the template is a plain role.
      const leader = live.find((row) => row.leads);
      if (given.leads === true && leader) throw failure(409, `${leader.name} already leads your teams.`);
      const leads = fields.leads === true && !leader;
      const name = given.name ?? nextName(fields.name, live.map((row) => row.name));
      const skillIds = await checkedSkills(tx, request.userId, fields.skillIds ?? []);
      // Roles in Trash keep their slugs, so a new "Reviewer" beside one there is "reviewer-2".
      const base = slugify(name);
      const taken = await tx.agentRole.findMany({ where: { userId: request.userId, slug: { startsWith: base.slice(0, SLUG_LENGTH - 10) } }, select: { slug: true } });
      return tx.agentRole.create({
        data: {
          userId: request.userId,
          slug: nextSlug(base, taken.map((row) => row.slug)),
          name,
          summary: fields.summary ?? "",
          instructions: fields.instructions ?? "",
          skillIds,
          agent,
          model: agent ? (fields.model ?? null) : null,
          effort: agent ? (fields.effort ?? null) : null,
          backupAgent,
          backupModel: backupAgent ? (fields.backupModel ?? null) : null,
          backupEffort: backupAgent ? (fields.backupEffort ?? null) : null,
          mode: fields.mode ?? "prefer",
          canEdit: fields.canEdit ?? true,
          leads,
          templateId: template?.id ?? null,
          position: Math.max(-1, ...live.map((row) => row.position)) + 1,
        },
      });
    }).catch((error: unknown) => {
      throw leadClash(error) ? failure(409, SECOND_LEAD) : error;
    });
    await appendLedger({ userId: request.userId, actor: "me", action: "role.create", payload: { id: created.id, ...(created.templateId ? { templateId: created.templateId } : {}) } });
    sseHub.publish(request.userId, { event: "roles", data: { id: created.id, action: "create" } });
    tellNode([request.userId]);
    const [role] = await roleRecords(prisma, request.userId, [created]);
    return reply.code(201).send({ role });
  });

  /** Only the fields given change. `_base` (the role as the editor last read it) refuses an edit that clashes with a newer one (409). */
  app.patch("/api/roles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = PatchRole.parse(request.body ?? {});
    const updated = await prisma.$transaction(async (tx) => {
      // Making a role lead takes the space's lock first, as create does, so two cannot both see no other lead.
      if (body.leads === true) await lockUserTransaction(tx, request.userId);
      await tx.$queryRaw`SELECT id FROM agent_roles WHERE id = ${id} AND user_id = ${request.userId} FOR UPDATE`;
      const row = await tx.agentRole.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
      if (!row) return null;
      const [current] = await roleRecords(tx, request.userId, [row]);
      const { skills: _skills, ...saved } = current!;
      const changed = guardedSave(saved, body, saveBase(request));
      const data: Prisma.AgentRoleUpdateInput = {};
      if (changed.name !== undefined) data.name = changed.name;
      if (changed.summary !== undefined) data.summary = changed.summary;
      if (changed.instructions !== undefined) data.instructions = changed.instructions;
      if (changed.skillIds !== undefined) data.skillIds = await checkedSkills(tx, request.userId, changed.skillIds);
      if (changed.mode !== undefined) data.mode = changed.mode;
      if (changed.canEdit !== undefined) data.canEdit = changed.canEdit;
      if (changed.leads !== undefined && changed.leads !== row.leads) {
        const leader = changed.leads ? await otherLead(tx, request.userId, id) : null;
        if (leader) throw failure(409, `${leader.name} already leads your teams.`);
        data.leads = changed.leads;
      }
      // As on create: with no agent, no model or effort is kept.
      const agent = changed.agent !== undefined ? changed.agent : row.agent;
      const model = agent ? (changed.model !== undefined ? changed.model : row.model) : null;
      const effort = agent ? (changed.effort !== undefined ? changed.effort : row.effort) : null;
      if (agent !== row.agent) data.agent = agent;
      if (model !== row.model) data.model = model;
      if (effort !== row.effort) data.effort = effort;
      const backupAgent = changed.backupAgent !== undefined ? changed.backupAgent : row.backupAgent;
      const backupModel = backupAgent ? (changed.backupModel !== undefined ? changed.backupModel : row.backupModel) : null;
      const backupEffort = backupAgent ? (changed.backupEffort !== undefined ? changed.backupEffort : row.backupEffort) : null;
      if (backupAgent !== row.backupAgent) data.backupAgent = backupAgent;
      if (backupModel !== row.backupModel) data.backupModel = backupModel;
      if (backupEffort !== row.backupEffort) data.backupEffort = backupEffort;
      if (!Object.keys(data).length) return { row, fields: [] as string[] };
      return { row: await tx.agentRole.update({ where: { id }, data }), fields: Object.keys(data) };
    }).catch((error: unknown) => {
      throw leadClash(error) ? failure(409, SECOND_LEAD) : error;
    });
    if (!updated) return reply.code(404).send({ error: "Role not found." });
    if (updated.fields.length) {
      await appendLedger({ userId: request.userId, actor: "me", action: "role.edit", payload: { id, fields: updated.fields } });
      sseHub.publish(request.userId, { event: "roles", data: { id, action: "edit" } });
      // A node with this role is named by it.
      const relabelled = updated.fields.includes("name") ? await relabelNodes(prisma, id, updated.row.name) : [];
      tellNode([request.userId, ...relabelled]);
    }
    const [role] = await roleRecords(prisma, request.userId, [updated.row]);
    return { role };
  });

  /** To Trash, with Undo: `GET /api/deleted` lists it and `POST /api/deleted/restore` brings it back. */
  app.delete("/api/roles/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const undoEntryId = await prisma.$transaction(async (tx) => {
      const before = await tx.agentRole.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
      if (!before) return null;
      const after = await tx.agentRole.update({ where: { id }, data: { deletedAt: new Date() } });
      const change = { op: "update" as const, model: "agentRole" as const, id, before: before as unknown as Record<string, unknown>, after: after as unknown as Record<string, unknown> };
      return recordUndoInTransaction(tx, { userId: request.userId, label: `Moved “${before.name}” to Trash`, kind: "delete", actor: "me", subject: "role", inverse: change, forward: change });
    });
    if (undoEntryId === null) return reply.code(404).send({ error: "Role not found." });
    await appendLedger({ userId: request.userId, actor: "me", action: "role.delete", payload: { id } });
    sseHub.publish(request.userId, { event: "roles", data: { id, action: "delete" } });
    tellNode([request.userId]);
    return { undoEntryId };
  });

  /** The roles in `ids` first, in that order; the rest keep theirs after them. */
  app.post("/api/roles/reorder", async (request, reply) => {
    const { ids } = Reorder.parse(request.body ?? {});
    if (new Set(ids).size !== ids.length) return reply.code(400).send({ error: "A role is listed twice." });
    const roles = await prisma.$transaction(async (tx) => {
      await lockUserTransaction(tx, request.userId);
      const rows = await tx.agentRole.findMany({ where: { userId: request.userId, deletedAt: null }, orderBy: ROLE_ORDER, select: { id: true, position: true } });
      const known = new Set(rows.map((row) => row.id));
      if (ids.some((id) => !known.has(id))) return null;
      const order = [...ids, ...rows.map((row) => row.id).filter((id) => !ids.includes(id))];
      const was = new Map(rows.map((row) => [row.id, row.position]));
      for (const [position, id] of order.entries()) {
        if (was.get(id) !== position) await tx.agentRole.update({ where: { id }, data: { position } });
      }
      return listRoles(tx, request.userId);
    });
    if (!roles) return reply.code(404).send({ error: "Role not found." });
    sseHub.publish(request.userId, { event: "roles", data: { action: "reorder" } });
    tellNode([request.userId]);
    return { roles };
  });
}
