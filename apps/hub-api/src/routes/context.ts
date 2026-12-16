/**
 * The Context DB (docs/03) — the Engineer Graph and everything linked to it.
 *
 * People, projects, repos, deliverables, skills and artifacts are nodes;
 * saved relationships and page @mentions are edges. Nothing here infers a
 * link from similarity: an edge exists because something recorded it.
 */
import { z } from "zod";
import type { ArtifactKind, Prisma } from "@prisma/client";
import { plotMentionEntities } from "../plots/mentions.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { accountIdOf, ownsOpenSpace } from "../lib/auth.js";
import { hasModule, ONBOARDING_TOUR_KEY, personInitials } from "@ensemble/shared-types";
import { appendLedger } from "../lib/ledger.js";
import { recordUndoBatch, type UndoOp } from "../lib/undo.js";
import { loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { arrange, CARD_CAP, emptyOrder, ORDER_KEY, OrderError, readOrder, sanitizeOrder, type LaneId, type OrderDocument } from "../context/order.js";
import { hidesSignupStarters } from "../marketplace/starters.js";
import { peopleCards } from "../context/people-view.js";
import { assertOwned } from "../services/records.js";
import { meetingNotesFields, searchWorkspace } from "../cowork/service.js";
import { fileDetail } from "../files/store.js";
import { mirrorSettings } from "../spaces/store.js";
import { isGuestIn, PRIVATE_ARTIFACT_KINDS, visibleArtifacts } from "../sharing/context.js";
import { ARTIFACT_SUPPRESSION, artifactOrigin, artifactSuppressionKey, NOT_UPLOADED } from "../context/artifacts.js";
import { ARTIFACT_KINDS } from "../desk/artifacts.js";
import { INTERNAL_TASK, ON_BOARD } from "../lib/node-tasks.js";
import { DISMISSED_PREFIX, restoreNeedsNotice } from "../lib/needs-me.js";
import { GraphError, itemNeighbors, relationsOf } from "../context/graph/neighbors.js";
import { parseItemRef, type GraphKind } from "../context/graph/refs.js";
import { rankedSearch, SEARCH_KINDS, type SearchKind } from "../context/graph/search.js";
import { guardedSave, lockSave, saveBase } from "../lib/save-conflict.js";
import { lockUserTransaction } from "../lib/user-lock.js";
import { recordLayoutUndo } from "../lib/undo.js";
import { noteProjectDeleted } from "../workspace/project-delete.js";
import { binProjectThreads } from "../workspace/thread-bin.js";
import { idsMoved, judgeInk } from "../pages/blocks.js";

const HOSTED_PREFERENCE_PREFIX = "hosted.";

function assertEditablePreference(key: string): void {
  if (key.startsWith(HOSTED_PREFERENCE_PREFIX)) {
    throw Object.assign(new Error("Hosted usage is managed by Ensemble, not as an editable preference."), { statusCode: 403 });
  }
}

function initials(name: string): string {
  return personInitials(name) || "?";
}

const WHEN = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

function stamp(value: Date): string {
  return WHEN.format(value);
}

function ago(value: Date): string {
  const days = Math.floor((Date.now() - value.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "1 day ago";
  if (days < 14) return `${days} days ago`;
  return stamp(value);
}

function countLabel(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function dayMonth(value: Date): { day: string; month: string } {
  const parts = WHEN.formatToParts(value);
  return {
    day: parts.find((part) => part.type === "day")?.value ?? "",
    month: (parts.find((part) => part.type === "month")?.value ?? "").slice(0, 3).toUpperCase(),
  };
}

/**
 * Someone already in this person's people: the same email (any case, also an address
 * recorded for them), or with no email, the same name.
 */
async function existingPerson(prisma: FastifyInstance["prisma"], userId: string, name: string, email: string | null) {
  const match: Prisma.PersonWhereInput = email
    ? {
        OR: [
          { email: { equals: email, mode: "insensitive" } },
          { upn: { equals: email, mode: "insensitive" } },
          { identities: { some: { kind: "email", value: email.toLowerCase() } } },
        ],
      }
    : { name: { equals: name, mode: "insensitive" } };
  return prisma.person.findFirst({ where: { userId, deletedAt: null, ...match }, select: { id: true, name: true, email: true } });
}

/** How a person relates to the account owner ("my manager", "client"). Blank clears it. */
const Relationship = z
  .string()
  .trim()
  .max(80)
  .nullish()
  .transform((value) => (value === undefined ? undefined : value || null));

/** A person's role on a project. Blank clears it; omitted keeps the saved role. */
const ProjectRole = z
  .string()
  .trim()
  .max(80)
  .nullish()
  .transform((value) => (value === undefined ? undefined : value || null));

/** "<ISO time>|<id>" of the last item on a page. */
function artifactCursor(value: string): { ts: Date; id: string } | null {
  const [when, id] = value.split("|");
  const ts = new Date(when ?? "");
  return id && !Number.isNaN(ts.getTime()) ? { ts, id } : null;
}

/** Newest page mentions the graph reads; standalone pages it shows. */
const GRAPH_MENTION_CAP = 3000;
const GRAPH_PAGE_CAP = 80;

type GraphEdge = { source: string; target: string; kind: string; label?: string };

/** The record id in a graph `focus`: a handle (`ensemble://<kind>/<id>`, also skill, diagram…), a Hub link, or an id. */
function graphNodeId(value: string): string | null {
  const ref = parseItemRef(value);
  if (ref) return ref.id;
  const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i.exec(value.trim())?.[1];
  return id ? id.toLowerCase() : null;
}

/** Ids within `depth` links of `focus`, either direction. */
function withinHops(focus: string, edges: readonly GraphEdge[], depth: number): Set<string> {
  const near = new Map<string, string[]>();
  const add = (from: string, to: string) => {
    const list = near.get(from);
    if (list) list.push(to);
    else near.set(from, [to]);
  };
  for (const edge of edges) {
    add(edge.source, edge.target);
    add(edge.target, edge.source);
  }
  const keep = new Set([focus]);
  let frontier = [focus];
  for (let hop = 0; hop < depth && frontier.length; hop += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of near.get(id) ?? []) {
        if (keep.has(other)) continue;
        keep.add(other);
        next.push(other);
      }
    }
    frontier = next;
  }
  return keep;
}

export async function contextRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;

  // ── people ──────────────────────────────────────────────────────────────

  app.get("/api/people", async (request) => {
    const userId = request.userId;
    const [people, tasks, notes, sessions] = await Promise.all([
      prisma.person.findMany({
        where: { userId, deletedAt: null },
        orderBy: [{ relationshipWeight: "desc" }, { name: "asc" }],
        include: { projects: { include: { project: { select: { id: true, name: true } } } } },
      }),
      prisma.task.findMany({
        where: { userId, deletedAt: null },
        select: { title: true, status: true, people: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 200,
      }),
      prisma.meetingNote.findMany({
        where: { userId, deletedAt: null },
        select: { title: true, personIds: true, askedAt: true },
        orderBy: { askedAt: "desc" },
        take: 40,
      }),
      prisma.meetingSession.findMany({
        where: { userId, deletedAt: null },
        select: { title: true, personIds: true, startedAt: true },
        orderBy: { startedAt: "desc" },
        take: 40,
      }),
    ]);
    return {
      people: peopleCards({
        people: people.map((person) => ({
          id: person.id,
          name: person.name,
          email: person.email,
          role: person.role,
          team: person.team,
          relationship: person.relationship,
          lastInteraction: person.lastInteraction?.toISOString() ?? null,
          confidence: person.confidence,
          projects: person.projects.map((link) => ({ ...link.project, role: link.role })),
        })),
        tasks: tasks.map((task) => ({
          title: task.title,
          status: task.status,
          people: task.people,
          updatedAt: task.updatedAt.toISOString(),
        })),
        notes: notes.map((note) => ({ title: note.title, personIds: note.personIds, askedAt: note.askedAt.toISOString() })),
        sessions: sessions.map((session) => ({ title: session.title, personIds: session.personIds, startedAt: session.startedAt.toISOString() })),
      }),
    };
  });

  app.post("/api/people", async (request, reply) => {
    const body = z
      .object({
        name: z.string().trim().min(1).transform((name) => name.replace(/\s+/g, " ")),
        email: z.string().trim().email().optional(),
        role: z.string().optional(),
        relationship: Relationship,
      })
      .parse(request.body);
    const email = body.email || null;
    const existing = await existingPerson(prisma, request.userId, body.name, email);
    if (existing) {
      return reply.code(409).send({ error: `${existing.name} is already in your people.`, code: "person_exists", person: existing });
    }
    const upn = email?.toLowerCase() ?? null;
    // Someone removed earlier keeps their address, which would clash with the unique key.
    const removed = upn ? await prisma.person.findFirst({ where: { userId: request.userId, upn, deletedAt: { not: null } }, select: { id: true } }) : null;
    const person = await prisma.person.create({
      data: { userId: request.userId, name: body.name, email, role: body.role, relationship: body.relationship ?? null, upn: removed ? null : upn },
    });
    return reply.code(201).send({ person });
  });

  app.patch("/api/people/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).optional(),
        email: z.string().nullish(),
        role: z.string().nullish(),
        team: z.string().nullish(),
        relationship: Relationship,
      })
      .parse(request.body);
    const found = await prisma.person.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!found) return reply.code(404).send({ error: "Person not found." });
    const person = await prisma.$transaction(async (tx) => {
      await lockSave(tx, "people", request.userId, id);
      const current = await tx.person.findFirstOrThrow({ where: { id, userId: request.userId, deletedAt: null } });
      return tx.person.update({ where: { id }, data: guardedSave(current, body, saveBase(request)) });
    });
    sseHub.publish(request.userId, { event: "context", data: { kind: "people", id } });
    return { person };
  });

  app.delete("/api/people/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const person = await prisma.person.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!person) return reply.code(404).send({ error: "Person not found." });
    // One Undo step brings the person back and lets sync find them again.
    const undoEntryId = await prisma.$transaction((tx) =>
      removeWithUndo(tx, request.userId, {
        model: "person",
        record: person,
        name: person.name,
        key: person.upn ?? person.name,
        label: `Removed ${person.name}`,
        subject: "person",
        href: "/context?tab=people",
        remove: () => tx.person.update({ where: { id }, data: { deletedAt: new Date() } }),
      }),
    );
    await appendLedger({ userId: request.userId, actor: "me", action: "person.delete", payload: { id } });
    // Every open Context (Overview, the graph, side panels) drops them.
    sseHub.publish(request.userId, { event: "context", data: { kind: "people", id } });
    return { undoEntryId };
  });

  // ── projects ────────────────────────────────────────────────────────────

  app.get("/api/projects", async (request) => {
    const projects = await prisma.project.findMany({
      where: { userId: request.userId, deletedAt: null },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      include: {
        repoLinks: { include: { repo: { select: { id: true, fullName: true } } } },
        people: { include: { person: { select: { id: true, name: true } } } },
        _count: { select: { deliverables: { where: { deletedAt: null } }, tasks: { where: { deletedAt: null, ...ON_BOARD } } } },
      },
    });
    return {
      projects: projects.map((project) => ({
        id: project.id,
        name: project.name,
        summary: project.summary,
        status: project.status,
        aliases: project.aliases,
        repos: project.repoLinks.map((link) => link.repo),
        people: project.people.map((link) => ({ ...link.person, role: link.role })),
        deliverableCount: project._count.deliverables,
        taskCount: project._count.tasks,
      })),
    };
  });

  app.get("/api/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = await prisma.project.findFirst({
      where: { id, userId: request.userId, deletedAt: null },
      include: {
        repoLinks: { include: { repo: true } },
        // Each row carries `role` (their role on this project) and `addedBy`.
        people: { include: { person: true }, orderBy: { createdAt: "asc" } },
        deliverables: { where: { deletedAt: null }, orderBy: { due: "asc" } },
        tasks: { where: { deletedAt: null, ...ON_BOARD }, orderBy: { boardOrder: "asc" }, take: 50 },
        meetingNotes: { where: { deletedAt: null }, orderBy: { askedAt: "desc" }, take: 20 },
        meetingSessions: { where: { deletedAt: null }, orderBy: { startedAt: "desc" }, take: 30, select: { id: true, title: true, startedAt: true, status: true } },
      },
    });
    if (!project) return reply.code(404).send({ error: "Project not found." });
    return { project };
  });

  app.post("/api/projects", async (request, reply) => {
    // Like a new page: no name yet is fine, and names may repeat.
    const body = z.object({ name: z.string().max(200).optional(), summary: z.string().optional() }).parse(request.body ?? {});
    const project = await prisma.project.create({
      data: { userId: request.userId, name: body.name?.trim() || "Untitled project", summary: body.summary ?? "", createdBy: "me" },
    });
    sseHub.publish(request.userId, { event: "context", data: { kind: "project", id: project.id } });
    return reply.code(201).send({ project });
  });

  app.patch("/api/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).optional(),
        summary: z.string().optional(),
        notes: z.string().optional(),
        /** The project page body (the block editor). Its Markdown becomes `notes`, for search and the assistant. */
        content: z.unknown().optional(),
        status: z.enum(["active", "done"]).optional(),
        /** Everyone on the project. Saved people keep their role and who added them. */
        personIds: z.array(z.string().uuid()).max(500).optional(),
        /** Everyone on the project, with roles: a role sets it, null or "" clears it, no `role` keeps it. */
        people: z.array(z.object({ id: z.string().uuid(), role: ProjectRole })).max(500).optional(),
        repoIds: z.array(z.string().uuid()).optional(),
      })
      .parse(request.body);
    if (body.personIds && body.people) return reply.code(400).send({ error: "Send people or personIds, not both." });
    const found = await prisma.project.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!found) return reply.code(404).send({ error: "Project not found." });
    let savedProject;
    await prisma.$transaction(async (tx) => {
      await lockSave(tx, "projects", request.userId, id);
      const current = await tx.project.findFirstOrThrow({ where: { id, userId: request.userId, deletedAt: null } });
      const membersNow = await tx.projectPerson.findMany({ where: { projectId: id }, select: { personId: true, role: true }, orderBy: { createdAt: "asc" } });
      const reposNow = await tx.projectRepo.findMany({ where: { projectId: id }, select: { repoId: true } });
      const base = saveBase(request);
      const peopleBefore = Array.isArray(base?.people) ? base.people.flatMap((row: unknown) => {
        if (!row || typeof row !== "object") return [];
        const member = row as { id?: string; person?: { id?: string }; role?: string | null };
        const personId = member.id ?? member.person?.id;
        return personId ? [{ id: personId, role: member.role ?? null }] : [];
      }) : [];
      const normalizedBase = base ? {
        ...base,
        ...(body.people ? { people: peopleBefore } : {}),
        ...(body.personIds ? { personIds: base.personIds ?? peopleBefore.map((row) => row.id) } : {}),
        ...(body.repoIds ? { repoIds: base.repoIds ?? (Array.isArray(base.repoLinks) ? base.repoLinks.flatMap((row) => {
          const repo = row as { repo?: { id?: string } };
          return repo.repo?.id ? [repo.repo.id] : [];
        }) : []) } : {}),
      } : undefined;
      const comparable = { ...current, people: membersNow.map((row) => ({ id: row.personId, role: row.role })), personIds: membersNow.map((row) => row.personId), repoIds: reposNow.map((row) => row.repoId) };
      const { personIds, people, repoIds, content, ...fields } = guardedSave(comparable, body, normalizedBase);
      const members = people
        ? new Map(people.map((row) => [row.id, row.role]))
        : personIds
          ? new Map(personIds.map((personId) => [personId, undefined as string | null | undefined]))
          : null;
      // The page and its Markdown move together: notes alone (an agent's hub_update_project) rebuild the page.
      const page = content !== undefined ? meetingNotesFields({ content }, current.content) : fields.notes !== undefined ? meetingNotesFields({ notes: fields.notes }, current.content) : null;
      const data = { ...fields, ...(page ? { notes: page.notes, content: page.content } : {}) };
      for (const personId of members?.keys() ?? []) await assertOwned(tx, request.userId, "person", personId);
      for (const repoId of repoIds ?? []) await assertOwned(tx, request.userId, "repo", repoId);
      await tx.project.update({
        where: { id },
        data: { ...data, completedAt: data.status === "done" ? new Date() : data.status === "active" ? null : undefined },
      });
      if (page) await judgeInk(tx, request.userId, "project", id, idsMoved(current.content, page.content));
      if (members) {
        const saved = new Map((await tx.projectPerson.findMany({ where: { projectId: id }, select: { personId: true, role: true } })).map((row) => [row.personId, row.role]));
        const removed = [...saved.keys()].filter((personId) => !members.has(personId));
        if (removed.length) await tx.projectPerson.deleteMany({ where: { projectId: id, personId: { in: removed } } });
        const added = [...members].filter(([personId]) => !saved.has(personId));
        if (added.length) {
          await tx.projectPerson.createMany({ data: added.map(([personId, role]) => ({ projectId: id, personId, role: role ?? null, addedBy: "me" as const })), skipDuplicates: true });
        }
        for (const [personId, role] of members) {
          if (role === undefined || !saved.has(personId) || saved.get(personId) === role) continue;
          await tx.projectPerson.update({ where: { projectId_personId: { projectId: id, personId } }, data: { role } });
        }
      }
      if (repoIds) {
        await tx.projectRepo.deleteMany({ where: { projectId: id } });
        await tx.projectRepo.createMany({ data: repoIds.map((repoId) => ({ projectId: id, repoId, addedBy: "me" })) });
      }
      savedProject = await tx.project.findUniqueOrThrow({ where: { id } });
    });
    sseHub.publish(request.userId, { event: "context", data: { kind: "project", id } });
    return { ok: true, project: savedProject };
  });

  app.delete("/api/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = await prisma.project.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
    if (!project) return reply.code(404).send({ error: "Project not found." });
    let threads = 0;
    const undoEntryId = await prisma.$transaction(async (tx) => {
      const at = new Date();
      // Its Code threads go to the Bin with it, in the same Undo step; their agent sessions go once they leave the Bin (docs/41 §6).
      const binned = await binProjectThreads(tx, request.userId, id, at);
      threads = binned.filter((row) => row.before.projectId === id).length;
      return removeWithUndo(tx, request.userId, {
        model: "project",
        record: project,
        name: project.name,
        key: project.name,
        label: `Deleted ${project.name}`,
        subject: "project",
        href: "/context?tab=projects",
        remove: () => tx.project.update({ where: { id }, data: { deletedAt: at } }),
        also: binned.map((row) => ({ op: "update" as const, model: "task" as const, id: row.before.id, before: row.before as unknown as Record<string, unknown>, after: row.after as unknown as Record<string, unknown> })),
      });
    });
    await appendLedger({ userId: request.userId, actor: "me", action: "project.delete", payload: { id, ...(threads ? { threads } : {}) } });
    sseHub.publish(request.userId, { event: "context", data: { kind: "project", id } });
    if (threads) {
      sseHub.publish(request.userId, { event: "task", data: { id, action: "delete" } });
      // The roles at work of a thread that led a team stop, as when the thread itself is deleted (roles/team-run.ts).
      await (await import("../roles/team-run.js")).afterProjectDeleted(app, request.userId, id).catch(() => undefined);
    }
    // The Codex projects Ensemble made for it on the person's computers go once it has stayed in Trash 10 minutes.
    void noteProjectDeleted(prisma, request.userId, id).catch((error: unknown) => app.log.warn({ err: error }, "Could not note a deleted project for its computers"));
    return { undoEntryId, threads };
  });

  // ── repos ───────────────────────────────────────────────────────────────

  app.get("/api/repos", async (request) => {
    const repos = await prisma.repo.findMany({
      where: { userId: request.userId, deletedAt: null },
      orderBy: [{ tracked: "desc" }, { fullName: "asc" }],
      include: { projects: { include: { project: { select: { id: true, name: true } } } } },
    });
    return {
      repos: repos.map((repo) => ({
        id: repo.id,
        fullName: repo.fullName,
        provider: repo.provider,
        url: repo.url,
        description: repo.description,
        defaultBranch: repo.defaultBranch,
        tracked: repo.tracked,
        myRole: repo.myRole,
        languages: repo.languages,
        lastSyncedAt: repo.lastSyncedAt?.toISOString() ?? null,
        projects: repo.projects.map((link) => link.project),
      })),
    };
  });

  app.post("/api/repos", async (request, reply) => {
    const body = z.object({ fullName: z.string().regex(/^[\w.-]+\/[\w.-]+$/), tracked: z.boolean().default(true) }).parse(request.body);
    const repo = await prisma.repo.upsert({
      where: { userId_fullName: { userId: request.userId, fullName: body.fullName } },
      create: {
        userId: request.userId,
        fullName: body.fullName,
        tracked: body.tracked,
        url: `https://github.com/${body.fullName}`,
      },
      update: { tracked: body.tracked, deletedAt: null },
    });
    return reply.code(201).send({ repo });
  });

  app.delete("/api/repos/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const { softDelete } = await import("../services/records.js");
    try {
      const result = await prisma.$transaction((tx) => softDelete(tx, request.userId, "repo", id, "me"));
      sseHub.publish(request.userId, { event: "context", data: { id } });
      return { ok: true, label: result.label };
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : "Repo not found." });
    }
  });

  app.patch("/api/repos/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ tracked: z.boolean().optional(), description: z.string().nullish() }).parse(request.body);
    const repo = await prisma.$transaction(async (tx) => {
      await lockSave(tx, "repos", request.userId, id);
      const current = await tx.repo.findFirst({ where: { id, userId: request.userId, deletedAt: null } });
      if (!current) return null;
      return tx.repo.update({ where: { id }, data: guardedSave(current, body, saveBase(request)) });
    });
    if (!repo) return reply.code(404).send({ error: "Repo not found." });
    return { ok: true, repo };
  });

  // ── preferences (learned + declared; settings live under hub.* keys) ────

  /**
   * In a space shared with you, `ui.*` (your shortcuts and chrome) is yours and lives on your
   * account; `desk.*` is the owner's Today; the rest is the space's context, which editors share.
   */
  const preferenceOwner = (request: FastifyRequest, key: string): string => {
    if (ownsOpenSpace(request)) return request.userId;
    if (key.startsWith("ui.")) return accountIdOf(request);
    // Settings and usage counters are never the space's to share.
    if (key.startsWith("hub.") || key.startsWith("hosted.")) throw Object.assign(new Error("Only the space's owner can change this."), { statusCode: 403 });
    const access = request.access;
    if (key.startsWith("desk.") || access?.kind !== "member" || access.role !== "editor") {
      throw Object.assign(new Error("Only the space's owner can change this."), { statusCode: 403 });
    }
    return request.userId;
  };

  app.get("/api/preferences", async (request) => {
    const hidden = [{ key: { startsWith: "hub." } }, { key: { startsWith: HOSTED_PREFERENCE_PREFIX } }];
    const preferences = await prisma.preference.findMany({
      where: { userId: request.userId, deletedAt: null, NOT: hidden },
      orderBy: { key: "asc" },
    });
    if (ownsOpenSpace(request)) return { preferences };
    const mine = await prisma.preference.findMany({
      where: { userId: accountIdOf(request), deletedAt: null, key: { startsWith: "ui." } },
      orderBy: { key: "asc" },
    });
    return { preferences: [...preferences.filter((row) => !row.key.startsWith("ui.")), ...mine] };
  });

  app.put("/api/preferences/:key", async (request, reply) => {
    const { key } = request.params as { key: string };
    assertEditablePreference(key);
    const owner = preferenceOwner(request, key);
    // Settings save through PATCH /api/settings, which checks what they hold (Code folders, for one).
    if (key === "hub.settings") return reply.code(400).send({ error: "Settings are saved from the Settings page, not as a preference." });
    // `undo`: a label for the undo history (a tile layout change), so Ctrl/Cmd+Z puts the old value back.
    const body = z.object({ value: z.unknown(), undo: z.string().trim().min(1).max(120).optional() }).parse(request.body);
    let undoEntryId: string | null = null;
    const preference = await prisma.$transaction(async (tx) => {
      await lockUserTransaction(tx, owner);
      const current = await tx.preference.findUnique({ where: { userId_key: { userId: owner, key } } });
      const changed = guardedSave({ value: current?.value ?? null }, { value: body.value }, saveBase(request));
      // Nothing changed against the version the client edited (it chose the saved copy, or put a value back): keep what is stored.
      const value = changed.value !== undefined ? changed.value : current && !current.deletedAt ? current.value : body.value;
      if (value === undefined) throw Object.assign(new Error("Supply a value to save."), { statusCode: 400 });
      const saved = await tx.preference.upsert({
        where: { userId_key: { userId: owner, key } },
        create: { userId: owner, key, value: value as never, source: "me", confidence: 1 },
        update: { value: value as never, source: "me", confidence: 1, deletedAt: null },
      });
      // Only the space's own preferences have an undo history; a key kept on the account (ui.*) does not.
      if (body.undo && owner === request.userId) {
        // With no saved row before, undoing removes it again, which brings back the default.
        const before = current ? { value: current.value, deletedAt: current.deletedAt } : { value: saved.value, deletedAt: saved.updatedAt };
        const after = { value: saved.value, deletedAt: null };
        const id = await recordLayoutUndo(tx, { userId: owner, key, rowId: saved.id, label: body.undo, before, after });
        undoEntryId = id && id !== "grouped" ? id : null;
      }
      return saved;
    });
    if (key.startsWith("ui.") && key !== ONBOARDING_TOUR_KEY) await mirrorSettings(prisma, owner);
    return { preference, undoEntryId };
  });

  app.delete("/api/preferences/:key", async (request, reply) => {
    const { key } = request.params as { key: string };
    assertEditablePreference(key);
    if (key === "hub.settings") return reply.code(400).send({ error: "Settings are changed from the Settings page, not as a preference." });
    const owner = preferenceOwner(request, key);
    const dismissed = key.startsWith(DISMISSED_PREFIX) ? await prisma.preference.findUnique({ where: { userId_key: { userId: owner, key } }, select: { updatedAt: true, deletedAt: true } }) : null;
    await prisma.preference.updateMany({ where: { userId: owner, key }, data: { deletedAt: new Date() } });
    // Undo of "Remove from Needs me": the bell's notice about the task comes back with it.
    if (dismissed && !dismissed.deletedAt) await restoreNeedsNotice(prisma, owner, key.slice(DISMISSED_PREFIX.length), dismissed.updatedAt);
    if (key.startsWith("ui.") && key !== ONBOARDING_TOUR_KEY) await mirrorSettings(prisma, owner);
    return reply.code(204).send();
  });

  // ── board (lanes, manual order, no undo) ────────────────────────────────

  app.get("/api/context/board", async (request) => {
    const userId = request.userId;
    const hideStarters = await hidesSignupStarters(prisma, userId);
    const starterTask = { NOT: [INTERNAL_TASK, ...(hideStarters ? [{ sourceRef: { startsWith: "template:" } }] : [])] };
    const starterPerson = hideStarters ? { OR: [{ upn: null }, { NOT: { upn: { startsWith: "template:" } } }] } : {};
    const starterDeliverable = hideStarters
      ? { OR: [{ sourceRef: null }, { NOT: { sourceRef: { startsWith: "template:" } } }] }
      : {};
    const [people, projects, repos, notes, artifacts, deliverables, tasks, taskCounts, pref] = await Promise.all([
      prisma.person.findMany({
        where: { userId, deletedAt: null, ...starterPerson },
        orderBy: [{ relationshipWeight: "desc" }, { name: "asc" }],
        include: { projects: { include: { project: { select: { id: true, name: true } } } } },
        take: CARD_CAP,
      }),
      prisma.project.findMany({
        where: { userId, deletedAt: null },
        orderBy: [{ status: "asc" }, { name: "asc" }],
        include: {
          repoLinks: { include: { repo: { select: { id: true, fullName: true } } } },
          people: { include: { person: { select: { id: true, name: true } } } },
          _count: { select: { deliverables: { where: { deletedAt: null } }, tasks: { where: { deletedAt: null, ...ON_BOARD } } } },
        },
        take: CARD_CAP,
      }),
      prisma.repo.findMany({
        where: { userId, deletedAt: null },
        orderBy: [{ tracked: "desc" }, { fullName: "asc" }],
        include: { projects: { include: { project: { select: { id: true, name: true } } } } },
        take: CARD_CAP,
      }),
      prisma.meetingNote.findMany({
        where: { userId, deletedAt: null },
        orderBy: { askedAt: "desc" },
        take: CARD_CAP,
        select: { id: true, title: true, askedAt: true, projectId: true, personIds: true },
      }),
      prisma.artifact.findMany({
        where: { userId, deletedAt: null, AND: [visibleArtifacts(userId)] },
        orderBy: { ts: "desc" },
        take: CARD_CAP,
        select: { id: true, kind: true, title: true, ts: true, projectId: true, repoId: true, url: true },
      }),
      prisma.deliverable.findMany({
        where: { userId, deletedAt: null, ...starterDeliverable },
        orderBy: [{ due: "asc" }, { title: "asc" }],
        take: CARD_CAP,
        select: { id: true, title: true, status: true, due: true, projectId: true, updatedAt: true },
      }),
      prisma.task.findMany({
        where: { userId, deletedAt: null, ...starterTask },
        orderBy: { updatedAt: "desc" },
        take: 80,
        select: { id: true, title: true, status: true, projectId: true, repoId: true, people: true, updatedAt: true },
      }),
      prisma.task.groupBy({
        by: ["projectId", "status"],
        where: { userId, deletedAt: null, projectId: { not: null }, ...starterTask },
        _count: { _all: true },
      }),
      prisma.preference.findFirst({ where: { userId, key: ORDER_KEY, deletedAt: null }, select: { value: true } }),
    ]);
    const order = readOrder(pref?.value ?? emptyOrder());
    const projectName = new Map(projects.map((project) => [project.id, project.name]));
    const personName = new Map(people.map((person) => [person.id, person.name]));
    const blank = {
      progress: null as { done: number; total: number } | null,
      members: [] as string[],
      language: null as string | null,
      day: null as string | null,
      month: null as string | null,
      activity: [] as Array<{ id: string; title: string; when: string }>,
      href: null as string | null,
    };
    const activityFor = (match: (task: (typeof tasks)[number]) => boolean) =>
      tasks
        .filter(match)
        .slice(0, 6)
        .map((task) => ({ id: task.id, title: task.title, when: ago(task.updatedAt) }));
    const peopleCards = people.map((person) => ({
      ...blank,
      id: person.id,
      lane: "people" as const,
      kind: "people" as const,
      title: person.name,
      subtitle: person.role || person.team || null,
      meta: person.lastInteraction ? ago(person.lastInteraction) : null,
      initials: initials(person.name),
      chips: person.projects.slice(0, 2).map((link) => link.project.name),
      projectIds: person.projects.map((link) => link.project.id),
      personIds: [] as string[],
      repoIds: [] as string[],
      artifactKind: null as string | null,
      activity: activityFor((task) => task.people.includes(person.id)),
    }));
    const doneByProject = new Map<string, number>();
    for (const row of taskCounts) {
      if (!row.projectId || row.status !== "done") continue;
      doneByProject.set(row.projectId, row._count._all);
    }
    const projectCards = projects.map((project) => {
      return {
        ...blank,
        id: project.id,
        lane: "projects" as const,
        kind: "project" as const,
        title: project.name,
        subtitle: project.summary ? project.summary.slice(0, 140) : null,
        meta: `${countLabel(project._count.tasks, "task")} · ${countLabel(project._count.deliverables, "deliverable")}`,
        initials: initials(project.name),
        chips: project.repoLinks.slice(0, 2).map((link) => link.repo.fullName),
        projectIds: [project.id],
        personIds: project.people.map((link) => link.person.id),
        repoIds: project.repoLinks.map((link) => link.repo.id),
        artifactKind: null,
        progress: { done: doneByProject.get(project.id) ?? 0, total: project._count.tasks },
        members: project.people.slice(0, 4).map((link) => initials(link.person.name)),
        activity: activityFor((task) => task.projectId === project.id),
      };
    });
    const repoCards = repos.map((repo) => {
      const [owner, name] = repo.fullName.includes("/") ? repo.fullName.split("/", 2) : ["", repo.fullName];
      const when = repo.lastSyncedAt ? dayMonth(repo.lastSyncedAt) : null;
      return {
        ...blank,
        id: repo.id,
        lane: "repos" as const,
        kind: "repo" as const,
        title: name || repo.fullName,
        subtitle: owner && owner !== name ? owner : null,
        meta: repo.lastSyncedAt ? `Synced ${ago(repo.lastSyncedAt)}` : null,
        href: repo.url || `https://github.com/${repo.fullName}`,
        initials: initials(name || repo.fullName),
        chips: repo.projects.slice(0, 2).map((link) => link.project.name),
        projectIds: repo.projects.map((link) => link.project.id),
        personIds: [] as string[],
        repoIds: [] as string[],
        artifactKind: null,
        language: repo.languages[0] || null,
        day: when?.day ?? null,
        month: when?.month ?? null,
        activity: activityFor((task) => task.repoId === repo.id),
      };
    });
    const meetingCards = notes.map((note) => {
      const when = dayMonth(note.askedAt);
      return {
        ...blank,
        id: note.id,
        lane: "meetings" as const,
        kind: "meeting" as const,
        title: note.title || "Meeting",
        subtitle: note.personIds.map((id) => personName.get(id)).filter(Boolean).slice(0, 3).join(", ") || null,
        meta: ago(note.askedAt),
        initials: "M",
        chips: note.projectId && projectName.get(note.projectId) ? [projectName.get(note.projectId)!] : [],
        projectIds: note.projectId ? [note.projectId] : [],
        personIds: note.personIds,
        repoIds: [] as string[],
        artifactKind: null,
        day: when.day,
        month: when.month,
      };
    });
    const deliverableCards = deliverables.map((row) => {
      const when = row.due ? dayMonth(row.due) : dayMonth(row.updatedAt);
      return {
        ...blank,
        id: row.id,
        lane: "artifacts" as const,
        kind: "artifact" as const,
        title: row.title,
        subtitle: "Deliverable",
        meta: row.due ? `Due ${stamp(row.due)}` : row.status,
        initials: "D",
        chips: row.projectId && projectName.get(row.projectId) ? [projectName.get(row.projectId)!] : [],
        projectIds: row.projectId ? [row.projectId] : [],
        personIds: [] as string[],
        repoIds: [] as string[],
        artifactKind: "deliverable",
        day: when.day,
        month: when.month,
        href: `/today?deliverable=${row.id}`,
      };
    });
    const artifactCards = [
      ...deliverableCards,
      ...artifacts.map((artifact) => {
        const when = dayMonth(artifact.ts);
        return {
          ...blank,
          id: artifact.id,
          lane: "artifacts" as const,
          kind: "artifact" as const,
          title: artifact.title || artifact.kind,
          subtitle: artifact.kind.replaceAll("_", " "),
          meta: ago(artifact.ts),
          initials: artifact.kind.slice(0, 1).toUpperCase(),
          chips: artifact.projectId && projectName.get(artifact.projectId) ? [projectName.get(artifact.projectId)!] : [],
          projectIds: artifact.projectId ? [artifact.projectId] : [],
          personIds: [] as string[],
          repoIds: artifact.repoId ? [artifact.repoId] : [],
          artifactKind: artifact.kind,
          day: when.day,
          month: when.month,
          href: artifact.url || null,
        };
      }),
    ].slice(0, CARD_CAP);
    const lanes = [
      { id: "people" as const, label: "People", cards: arrange(peopleCards, order.lanes.people) },
      { id: "projects" as const, label: "Projects", cards: arrange(projectCards, order.lanes.projects) },
      { id: "repos" as const, label: "Repos", cards: arrange(repoCards, order.lanes.repos) },
      { id: "meetings" as const, label: "Meetings", cards: arrange(meetingCards, order.lanes.meetings) },
      { id: "artifacts" as const, label: "Artifacts", cards: arrange(artifactCards, order.lanes.artifacts) },
    ];
    return { view: order.view, group: order.group, groups: order.groups, kinds: order.kinds ?? null, lanes };
  });

  app.put("/api/context/order", async (request, reply) => {
    const userId = request.userId;
    const before = await prisma.undoEntry.count({ where: { userId } });
    const [people, projects, repos, notes, artifacts, deliverables, tasks] = await Promise.all([
      prisma.person.findMany({ where: { userId, deletedAt: null }, select: { id: true } }),
      prisma.project.findMany({ where: { userId, deletedAt: null }, select: { id: true } }),
      prisma.repo.findMany({ where: { userId, deletedAt: null }, select: { id: true } }),
      prisma.meetingNote.findMany({ where: { userId, deletedAt: null }, select: { id: true }, take: 200 }),
      prisma.artifact.findMany({ where: { userId, deletedAt: null }, select: { id: true }, take: 200 }),
      prisma.deliverable.findMany({ where: { userId, deletedAt: null }, select: { id: true }, take: 200 }),
      prisma.task.findMany({ where: { userId, deletedAt: null }, select: { id: true }, take: 400 }),
    ]);
    const owned: Record<LaneId, Set<string>> = {
      people: new Set(people.map((row) => row.id)),
      projects: new Set(projects.map((row) => row.id)),
      repos: new Set(repos.map((row) => row.id)),
      meetings: new Set(notes.map((row) => row.id)),
      artifacts: new Set([...artifacts.map((row) => row.id), ...deliverables.map((row) => row.id)]),
    };
    let next: OrderDocument;
    try {
      next = sanitizeOrder(request.body, owned, new Set(tasks.map((row) => row.id)));
      const body = request.body as { kinds?: unknown };
      if (!Array.isArray(body?.kinds)) {
        const existing = await prisma.preference.findFirst({ where: { userId, key: ORDER_KEY, deletedAt: null } });
        const previous = existing ? readOrder(existing.value) : null;
        if (previous?.kinds) next = { ...next, kinds: previous.kinds };
      }
    } catch (error) {
      if (error instanceof OrderError) return reply.code(400).send({ error: error.message });
      throw error;
    }
    await prisma.preference.upsert({
      where: { userId_key: { userId, key: ORDER_KEY } },
      create: { userId, key: ORDER_KEY, value: next as never, source: "me", confidence: 1 },
      update: { value: next as never, source: "me", confidence: 1, deletedAt: null },
    });
    const after = await prisma.undoEntry.count({ where: { userId } });
    if (after !== before) throw new Error("Context order must stay off the undo stack.");
    return { ok: true, order: next };
  });

  // ── artifacts (normalized items from every source) ──────────────────────

  const ArtifactsQuery = z.object({
    kind: z
      .string()
      .refine((value) => ARTIFACT_KINDS.has(value), "Unknown kind.")
      .transform((value) => value as ArtifactKind)
      .optional(),
    q: z.string().optional(),
    take: z.coerce.number().default(60),
    /** "uploads": leave out uploaded files, which Files lists on their own. */
    exclude: z.enum(["uploads"]).optional(),
    /** `nextCursor` from the previous page. */
    before: z.string().max(200).optional(),
  });

  app.get("/api/artifacts", async (request, reply) => {
    const query = ArtifactsQuery.parse(request.query);
    const cursor = query.before ? artifactCursor(query.before) : null;
    if (query.before && !cursor) return reply.code(400).send({ error: "That page cursor is not valid." });
    const take = Math.max(1, Math.min(query.take, 200));
    const scope: Prisma.ArtifactWhereInput[] = [visibleArtifacts(request.userId), ...(query.exclude === "uploads" ? [NOT_UPLOADED] : [])];
    const rows = await prisma.artifact.findMany({
      where: {
        userId: request.userId,
        deletedAt: null,
        AND: [
          ...scope,
          ...(query.kind ? [{ kind: query.kind }] : []),
          ...(query.q ? [{ OR: [{ title: { contains: query.q, mode: "insensitive" as const } }, { text: { contains: query.q, mode: "insensitive" as const } }] }] : []),
          ...(cursor ? [{ OR: [{ ts: { lt: cursor.ts } }, { ts: cursor.ts, id: { lt: cursor.id } }] }] : []),
        ],
      },
      orderBy: [{ ts: "desc" }, { id: "desc" }],
      take: take + 1,
      select: { id: true, kind: true, title: true, url: true, ts: true, projectId: true, repoId: true, taskId: true, metadata: true, externalId: true },
    });
    const counts = await prisma.artifact.groupBy({
      by: ["kind"],
      where: { userId: request.userId, deletedAt: null, AND: scope },
      _count: true,
    });
    // Sync state describes the owner's connected apps.
    const sync = isGuestIn(request.userId) ? [] : await prisma.syncState.findMany({ where: { userId: request.userId } });
    const page = rows.slice(0, take);
    const last = page.at(-1);
    return {
      artifacts: page.map(({ externalId, ...row }) => ({ ...row, origin: artifactOrigin({ ...row, externalId }) })),
      counts: counts.map((row) => ({ kind: row.kind, count: row._count })),
      sync,
      nextCursor: rows.length > take && last ? `${last.ts.toISOString()}|${last.id}` : null,
    };
  });

  app.get("/api/artifacts/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = await prisma.artifact.findFirst({
      where: { id, userId: request.userId, deletedAt: null, AND: [visibleArtifacts(request.userId)] },
      select: {
        id: true,
        kind: true,
        title: true,
        url: true,
        ts: true,
        projectId: true,
        repoId: true,
        taskId: true,
        metadata: true,
        externalId: true,
        text: true,
        participants: true,
        authoredByMe: true,
        document: { select: { id: true, deletedAt: true } },
      },
    });
    if (!row) return reply.code(404).send({ error: "That item is not here anymore." });
    const { externalId, document, ...rest } = row;
    return {
      artifact: {
        ...rest,
        origin: artifactOrigin(row),
        // An uploaded file's text: Files opens the file itself.
        documentId: document && !document.deletedAt ? document.id : null,
      },
    };
  });

  // Owner-only (sharing/policy.ts). Removes a synced or attached item from every reader and keeps later syncs from bringing it back.
  app.delete("/api/artifacts/:id", async (request, reply) => {
    if (isGuestIn(request.userId)) return reply.code(403).send({ error: "Only the space's owner can remove items from their apps." });
    const userId = request.userId;
    const { id } = request.params as { id: string };
    const row = await prisma.artifact.findFirst({
      where: { id, userId, deletedAt: null },
      select: { id: true, kind: true, externalId: true, title: true, document: { select: { id: true } } },
    });
    if (!row) return reply.code(404).send({ error: "That item is not here anymore." });
    if (row.document || row.externalId.startsWith("file:")) {
      return reply.code(409).send({ error: "This is an uploaded file. Delete it in Files with DELETE /api/documents/:id.", documentId: row.document?.id ?? null });
    }
    const key = artifactSuppressionKey(row.kind, row.externalId);
    await prisma.$transaction([
      prisma.artifact.update({ where: { id }, data: { deletedAt: new Date() } }),
      prisma.contextSuppression.upsert({
        where: { userId_kind_key: { userId, kind: ARTIFACT_SUPPRESSION, key } },
        create: { userId, kind: ARTIFACT_SUPPRESSION, key, label: row.title.slice(0, 200), reason: "removed in Files" },
        update: {},
      }),
    ]);
    await appendLedger({ userId, actor: "me", action: "artifact.remove", payload: { id, kind: row.kind } });
    const inbox = (PRIVATE_ARTIFACT_KINDS as readonly string[]).includes(row.kind);
    sseHub.publish(userId, { event: "context", data: { kind: "artifact", id, action: "remove" }, ...(inbox ? { ownerOnly: true } : {}) });
    return reply.code(204).send();
  });

  // ── @mention entities ───────────────────────────────────────────────────

  app.get("/api/entities", async (request) => {
    const userId = request.userId;
    const [people, projects, repos, tasks, deliverables, skills, diagrams, plots, datasets, files, pages, meetings] = await Promise.all([
      prisma.person.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true, email: true }, take: 300 }),
      prisma.project.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true }, take: 200 }),
      prisma.repo.findMany({ where: { userId, deletedAt: null }, select: { id: true, fullName: true }, take: 200 }),
      prisma.task.findMany({
        where: { userId, deletedAt: null, status: { not: "dropped" }, ...ON_BOARD },
        select: { id: true, title: true, status: true },
        orderBy: { updatedAt: "desc" },
        take: 300,
      }),
      prisma.deliverable.findMany({ where: { userId, deletedAt: null }, select: { id: true, title: true }, take: 200 }),
      hasModule(request.modules, "skills")
        ? prisma.skill.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true }, take: 100 })
        : Promise.resolve([]),
      hasModule(request.modules, "diagrams")
        ? prisma.blockDiagram.findMany({ where: { userId, deletedAt: null }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" }, take: 100 })
        : Promise.resolve([]),
      hasModule(request.modules, "plots")
        ? prisma.plot.findMany({ where: { userId, deletedAt: null }, select: { id: true, title: true, config: true }, orderBy: { updatedAt: "desc" }, take: 100 })
        : Promise.resolve([]),
      hasModule(request.modules, "plots")
        ? prisma.plotDataset.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true, format: true }, orderBy: { updatedAt: "desc" }, take: 100 })
        : Promise.resolve([]),
      prisma.document.findMany({ where: { userId, deletedAt: null }, select: { id: true, filename: true, byteSize: true }, orderBy: { updatedAt: "desc" }, take: 200 }),
      // Pages of their own (a task's page is the task) and meeting notes written in Ensemble.
      prisma.taskPage.findMany({ where: { userId, deletedAt: null, taskId: null }, select: { id: true, title: true, parentId: true }, orderBy: { updatedAt: "desc" }, take: 300 }),
      prisma.meetingSession.findMany({ where: { userId, deletedAt: null }, select: { id: true, title: true, startedAt: true }, orderBy: { startedAt: "desc" }, take: 200 }),
    ]);
    return {
      entities: [
        ...people.map((row) => ({ kind: "people", id: row.id, label: row.name, detail: row.email ?? "" })),
        ...projects.map((row) => ({ kind: "project", id: row.id, label: row.name, detail: "" })),
        ...repos.map((row) => ({ kind: "repo", id: row.id, label: row.fullName, detail: "" })),
        ...tasks.map((row) => ({ kind: "task", id: row.id, label: row.title, detail: row.status })),
        ...deliverables.map((row) => ({ kind: "deliverable", id: row.id, label: row.title, detail: "" })),
        ...skills.map((row) => ({ kind: "skill", id: row.id, label: row.name, detail: "" })),
        ...diagrams.map((row) => ({ kind: "diagram", id: row.id, label: row.title, detail: "" })),
        ...plotMentionEntities(plots, datasets),
        ...files.map((row) => ({ kind: "file", id: row.id, label: row.filename, detail: fileDetail(row.filename, row.byteSize) })),
        ...pages.map((row) => ({ kind: "page", id: row.id, label: row.title || "Untitled page", detail: row.parentId ? "Inside a page" : "" })),
        ...meetings.map((row) => ({ kind: "meeting", id: row.id, label: row.title || "Meeting notes", detail: row.startedAt.toISOString().slice(0, 10) })),
      ],
    };
  });

  // ── one record and what it links to (context/graph) ─────────────────────

  app.get("/api/context/item", async (request, reply) => {
    const query = z
      .object({
        ref: z.string().max(400).optional(),
        kind: z.string().max(40).optional(),
        id: z.string().max(100).optional(),
        rel: z.string().max(40).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
        offset: z.coerce.number().int().min(0).max(5000).optional(),
      })
      .parse(request.query);
    const ref = parseItemRef(query.ref ?? (query.kind && query.id ? { kind: query.kind, id: query.id } : null));
    if (!ref) return reply.code(400).send({ error: "Name a record: ref=ensemble://<kind>/<id>, or kind and id." });
    try {
      const hood = await itemNeighbors({ db: prisma, userId: request.userId, modules: request.modules }, ref, { rel: query.rel, limit: query.limit, offset: query.offset });
      if (!hood) return reply.code(404).send({ error: "Not found, or it is in Trash." });
      return { ...hood, relations: relationsOf(hood.item.kind as GraphKind) };
    } catch (error) {
      if (error instanceof GraphError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
  });

  /**
   * One route for both readers: the Hub's search box reads `query` and `results` (cowork/service.ts
   * `searchWorkspace`); with `kinds`, `near` or `limit` it adds the ranked `terms` and `hits`
   * (context/graph/search.ts) for the graph and agents.
   */
  app.get("/api/context/search", async (request) => {
    const query = z
      .object({
        q: z.string().trim().min(1).max(500),
        kinds: z.string().max(200).optional(),
        near: z.string().max(400).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
      })
      .parse(request.query);
    const kinds = (query.kinds ?? "").split(",").map((kind) => kind.trim()).filter((kind): kind is SearchKind => (SEARCH_KINDS as readonly string[]).includes(kind));
    const box = await searchWorkspace(prisma, request.userId, query.q);
    if (!kinds.length && !query.near && !query.limit) return box;
    const ranked = await rankedSearch({ db: prisma, userId: request.userId, modules: request.modules }, query.q, { kinds, near: parseItemRef(query.near), limit: query.limit });
    return { ...box, ...ranked };
  });

  // ── the graph ───────────────────────────────────────────────────────────

  /**
   * Every saved link between records, for the Graph tab (docs/03 §4.4). Edge kinds: member (person →
   * project, `label` is their role on it), repo, project, deliverable, person, waiting (person → a task
   * waiting on them), skill, depends, mention (task page → record), page (standalone page → record),
   * note (project, repo or person → meeting), from_meeting (meeting → a task it produced), diagram,
   * artifact, attendee. `focus` (a record handle or id) with `depth` 1–2 keeps only what is that many
   * links from that record.
   */
  app.get("/api/context/graph", async (request, reply) => {
    const query = z
      .object({
        includeCompleted: z.string().optional(),
        focus: z.string().max(400).optional(),
        depth: z.coerce.number().int().min(1).max(2).optional(),
      })
      .parse(request.query);
    const userId = request.userId;
    const recentDone = query.includeCompleted === "true";
    const settings = await loadSettings(prisma, userId);
    const reviewDays = settings.contextReviewDays;
    const reviewSince = new Date(Date.now() - reviewDays * 86_400_000);
    const [people, projects, repos, tasks, deliverables, skills, projectPeople, projectRepos, mentions, notes, diagrams, diagramLinks, plots, artifacts, sessions, documents] =
      await Promise.all([
        prisma.person.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true, role: true, relationship: true } }),
        prisma.project.findMany({ where: { userId, deletedAt: null }, select: { id: true, name: true, status: true } }),
        prisma.repo.findMany({ where: { userId, deletedAt: null }, select: { id: true, fullName: true } }),
        prisma.task.findMany({
          where: {
            userId,
            deletedAt: null,
            ...ON_BOARD,
            OR: [
              { status: { notIn: ["done", "dropped"] } },
              ...(recentDone
                ? [{ status: "done" as const }]
                : reviewDays > 0
                  ? [{ status: "done" as const, completedAt: { gte: reviewSince } }]
                  : []),
            ],
          },
          select: {
            id: true,
            title: true,
            status: true,
            projectId: true,
            repoId: true,
            deliverableId: true,
            meetingNoteId: true,
            people: true,
            labels: true,
            skillIds: true,
            completedAt: true,
            dependsOn: true,
          },
          orderBy: { updatedAt: "desc" },
          take: 200,
        }),
        prisma.deliverable.findMany({
          where: { userId, deletedAt: null, ...(recentDone ? {} : { status: "upcoming" }) },
          select: { id: true, title: true, status: true, projectId: true },
        }),
        hasModule(request.modules, "skills")
          ? prisma.skill.findMany({ where: { userId, deletedAt: null, enabled: true }, select: { id: true, name: true } })
          : Promise.resolve([]),
        prisma.projectPerson.findMany({ where: { project: { userId } }, select: { projectId: true, personId: true, role: true } }),
        prisma.projectRepo.findMany({ where: { project: { userId } }, select: { projectId: true, repoId: true } }),
        prisma.taskPageMention.findMany({
          where: { page: { userId, deletedAt: null, OR: [{ taskId: null }, { task: { deletedAt: null } }] } },
          select: { kind: true, entityId: true, page: { select: { id: true, taskId: true, title: true } } },
          orderBy: { page: { updatedAt: "desc" } },
          take: GRAPH_MENTION_CAP,
        }),
        prisma.meetingNote.findMany({
          where: { userId, deletedAt: null },
          select: { id: true, title: true, projectId: true, repoId: true, personIds: true },
          take: 60,
          orderBy: { askedAt: "desc" },
        }),
        hasModule(request.modules, "diagrams")
          ? prisma.blockDiagram.findMany({ where: { userId, deletedAt: null }, select: { id: true, title: true }, take: 80 })
          : Promise.resolve([]),
        hasModule(request.modules, "diagrams")
          ? prisma.diagramLink.findMany({
              where: { userId, diagram: { deletedAt: null } },
              select: { diagramId: true, targetId: true },
              take: 200,
            })
          : Promise.resolve([]),
        hasModule(request.modules, "plots")
          ? prisma.plot.findMany({ where: { userId, deletedAt: null }, select: { id: true, title: true }, take: 80 })
          : Promise.resolve([]),
        prisma.artifact.findMany({
          where: { userId, deletedAt: null, AND: [visibleArtifacts(userId)] },
          select: { id: true, title: true, kind: true, url: true, projectId: true, repoId: true, taskId: true },
          orderBy: { ts: "desc" },
          take: 80,
        }),
        prisma.meetingSession.findMany({
          where: { userId, deletedAt: null },
          select: { id: true, title: true, personIds: true, artifactId: true, meetingNoteId: true, projectId: true },
          orderBy: { startedAt: "desc" },
          take: 40,
        }),
        prisma.document.findMany({
          where: { userId, deletedAt: null, artifactId: { not: null } },
          select: { artifactId: true, projectIds: true, personIds: true, taskIds: true, repoIds: true, deliverableIds: true },
          take: 40,
        }),
      ]);

    const nodes: Array<{ id: string; kind: string; label: string; sub: string; path?: string }> = [
      ...people.map((row) => ({ id: row.id, kind: "people", label: row.name, sub: [row.role, row.relationship].filter(Boolean).join(" · ") || "people" })),
      ...projects.map((row) => ({ id: row.id, kind: "project", label: row.name, sub: `project · ${row.status}` })),
      ...repos.map((row) => ({ id: row.id, kind: "repo", label: row.fullName, sub: "repo" })),
      ...tasks.map((row) => ({ id: row.id, kind: "task", label: row.title, sub: `task · ${row.status.replace("_", " ")}` })),
      ...deliverables.map((row) => ({ id: row.id, kind: "deliverable", label: row.title, sub: `deliverable · ${row.status}` })),
      ...skills.map((row) => ({ id: row.id, kind: "skill", label: row.name, sub: "skill" })),
      ...notes.map((row) => ({ id: row.id, kind: "note", label: row.title, sub: "meeting note", path: `/meetings?note=${row.id}` })),
      // Notes written in Ensemble for an imported meeting are that meeting; the rest are meetings of their own.
      ...sessions
        .filter((row) => !row.meetingNoteId)
        .map((row) => ({ id: row.id, kind: "note", label: row.title || "Meeting", sub: "meeting notes", path: `/meetings?session=${row.id}` })),
      ...diagrams.map((row) => ({ id: row.id, kind: "diagram", label: row.title, sub: "diagram" })),
      ...plots.map((row) => ({ id: row.id, kind: "plot", label: row.title, sub: "plot" })),
      // An item from a connected app opens at its source (`path` is its address there), when it has one.
      ...artifacts.map((row) => ({ id: row.id, kind: "artifact", label: row.title || "Untitled artifact", sub: `artifact · ${row.kind.replaceAll("_", " ")}`, ...(row.url ? { path: row.url } : {}) })),
    ];
    const ids = new Set(nodes.map((node) => node.id));
    // Standalone pages join the graph when they mention something on it; newest pages first.
    const pages = new Map<string, string>();
    for (const mention of mentions) {
      if (mention.page.taskId || pages.has(mention.page.id) || pages.size >= GRAPH_PAGE_CAP || !ids.has(mention.entityId)) continue;
      pages.set(mention.page.id, mention.page.title || "Untitled page");
    }
    for (const [id, title] of pages) {
      nodes.push({ id, kind: "page", label: title, sub: "page", path: `/pages/${id}` });
      ids.add(id);
    }
    const byName = new Map(people.map((row) => [row.name.toLowerCase(), row.id]));
    const edges: GraphEdge[] = [];
    const seen = new Set<string>();
    const link = (source: string | null | undefined, target: string | null | undefined, kind: string, label?: string | null) => {
      if (!source || !target || source === target || !ids.has(source) || !ids.has(target)) return;
      const key = `${source}|${target}|${kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      edges.push(label ? { source, target, kind, label } : { source, target, kind });
    };
    for (const row of projectPeople) link(row.personId, row.projectId, "member", row.role);
    for (const row of projectRepos) link(row.projectId, row.repoId, "repo");
    for (const task of tasks) {
      // A board may spell the label its own way.
      const waiting = task.labels.some((label) => label.toLowerCase() === "waiting-on");
      link(task.projectId, task.id, "project");
      link(task.repoId, task.id, "repo");
      link(task.id, task.deliverableId, "deliverable");
      link(task.meetingNoteId, task.id, "from_meeting");
      for (const person of task.people) link(byName.get(person.toLowerCase()) ?? person, task.id, waiting ? "waiting" : "person");
      for (const skillId of task.skillIds) link(task.id, skillId, "skill");
      for (const dependency of task.dependsOn) link(task.id, dependency, "depends");
    }
    for (const row of deliverables) link(row.projectId, row.id, "deliverable");
    for (const mention of mentions) {
      if (mention.page.taskId) link(mention.page.taskId, mention.entityId, "mention");
      else link(mention.page.id, mention.entityId, "page");
    }
    for (const note of notes) {
      link(note.projectId, note.id, "note");
      link(note.repoId, note.id, "note");
      for (const personId of note.personIds) link(personId, note.id, "note");
    }
    for (const row of diagramLinks) link(row.diagramId, row.targetId, "diagram");
    for (const row of artifacts) {
      link(row.projectId, row.id, "artifact");
      link(row.repoId, row.id, "artifact");
      link(row.taskId, row.id, "artifact");
    }
    const sameMeeting = new Map<string, string>();
    for (const session of sessions) {
      const meeting = session.meetingNoteId ?? session.id;
      if (session.meetingNoteId) sameMeeting.set(session.id, session.meetingNoteId);
      link(session.projectId, meeting, "note");
      for (const personId of session.personIds) {
        link(personId, meeting, "attendee");
        link(personId, session.artifactId, "attendee");
      }
    }
    for (const document of documents) {
      if (!document.artifactId) continue;
      for (const id of document.projectIds) link(id, document.artifactId, "artifact");
      for (const id of document.personIds) link(id, document.artifactId, "artifact");
      for (const id of document.taskIds) link(id, document.artifactId, "artifact");
      for (const id of document.repoIds) link(id, document.artifactId, "artifact");
      for (const id of document.deliverableIds) link(id, document.artifactId, "artifact");
    }
    if (query.focus === undefined) return { nodes, edges };
    const named = graphNodeId(query.focus);
    const focus = named ? (sameMeeting.get(named) ?? named) : null;
    if (!focus || !ids.has(focus)) {
      return reply.code(404).send({ error: "That record is not on the graph: it may be done, in Trash, or past the graph's limits." });
    }
    const depth = query.depth ?? 1;
    const keep = withinHops(focus, edges, depth);
    return {
      nodes: nodes.filter((node) => keep.has(node.id)),
      edges: edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target)),
      focus: { id: focus, depth },
    };
  });
}

/**
 * Remove a person or project (it goes to Trash) and stop sync from bringing it back, as one Undo
 * step: undoing restores the record and lifts the block. Returns the Undo entry's id.
 */
async function removeWithUndo(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { model: "person" | "project"; record: { id: string }; name: string; key: string; label: string; subject: string; href: string; remove: () => Promise<unknown>; also?: UndoOp[] },
): Promise<string | null> {
  const existing = await tx.contextSuppression.findUnique({ where: { userId_kind_key: { userId, kind: input.model, key: input.key } } });
  const removed = (await input.remove()) as Record<string, unknown>;
  const suppression = existing ?? (await tx.contextSuppression.create({ data: { userId, kind: input.model, key: input.key, label: input.name } }));
  const id = await recordUndoBatch(tx, {
    userId,
    label: input.label,
    kind: "delete",
    subject: input.subject,
    href: input.href,
    forward: [
      { op: "update", model: input.model, id: input.record.id, before: input.record as unknown as Record<string, unknown>, after: removed },
      // Also one left from an earlier removal (the record came back from Trash): Undo lets sync find it again either way.
      { op: "create" as const, model: "contextSuppression" as const, id: suppression.id, data: suppression as unknown as Record<string, unknown> },
      // What went with it, such as a project's Code threads.
      ...(input.also ?? []),
    ],
  });
  return id === "grouped" ? null : id;
}
