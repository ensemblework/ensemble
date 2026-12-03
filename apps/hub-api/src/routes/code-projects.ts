/**
 * The projects of the Agents sidebar (docs/16 §9): Ensemble's own projects (the Projects page), shown there
 * once a thread works in one or the person made or picked it there. A thread's project is its task's
 * `projectId`; a project made here is a new Ensemble project. `settings.code.projects` keeps the projects
 * picked here, the folder each one's new threads start in (null: a new folder in Ensemble's workspace) and
 * the team they start with (`/api/roles`). Removing a project from the sidebar leaves the Ensemble project
 * as it is.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { TeamChoice, type CodeSettingsShape } from "@ensemble/shared-types";
import { MODULE_DENIED, hasModule } from "@ensemble/shared-types/modules";
import { CODE_THREAD_PREFIX } from "../lib/node-tasks.js";
import { changeSettings, loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { keptTeam } from "../roles/team.js";

type Entry = CodeSettingsShape["projects"][number];

/** A project as the Agents sidebar lists it, with the team its new threads start with (null: none). */
export type AgentsProject = { id: string; name: string; folder: string | null; deviceId: string | null; team: TeamChoice | null; threads: number; at: string };

/**
 * The projects the sidebar shows: the ones made or picked there, then the ones a thread works in, each
 * once, with its folder and how many threads it has. A project that is gone (in Trash, or another space's)
 * is left out.
 */
export function agentsProjects(entries: readonly Entry[], projects: ReadonlyArray<{ id: string; name: string; updatedAt: Date }>, used: ReadonlyMap<string, { threads: number; at: Date | null }>): AgentsProject[] {
  const known = new Map(projects.map((row) => [row.id, row]));
  const out: AgentsProject[] = [];
  const seen = new Set<string>();
  const add = (id: string, entry: Entry | null) => {
    const project = known.get(id);
    if (!project || seen.has(id)) return;
    seen.add(id);
    const usage = used.get(id);
    const at = usage?.at && usage.at > project.updatedAt ? usage.at : project.updatedAt;
    out.push({ id, name: project.name, folder: entry?.folder ?? null, deviceId: entry?.deviceId ?? null, team: entry?.team ?? null, threads: usage?.threads ?? 0, at: at.toISOString() });
  };
  for (const entry of entries) add(entry.id, entry);
  for (const id of used.keys()) add(id, null);
  return out;
}

/** The registry with `entry` first, each project once, at most as many as the settings keep. */
export function withEntry(entries: readonly Entry[], entry: Entry): Entry[] {
  return [entry, ...entries.filter((row) => row.id !== entry.id)].slice(0, 200);
}

/**
 * The registry with a project's team set (null: none): in its place, or first when the project had no entry
 * and `add` (else the registry as it is).
 */
export function withTeam(entries: readonly Entry[], id: string, team: TeamChoice | null, add = true): Entry[] {
  const change = (row: Entry): Entry => {
    const { team: _old, ...rest } = row;
    return team ? { ...rest, team: keptTeam(team) } : rest;
  };
  if (entries.some((row) => row.id === id)) return entries.map((row) => (row.id === id ? change(row) : row));
  if (!add) return [...entries];
  return withEntry(entries, change({ id, folder: null, deviceId: null }));
}

const PROJECT = { id: true, name: true, updatedAt: true } as const;

export async function codeProjectRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request, reply) => {
    if (!hasModule(request.modules, "workspace")) return reply.code(404).send({ error: MODULE_DENIED });
  });
  const { prisma } = app;

  /** The threads in each project, and when the newest of them last changed. */
  const usage = async (userId: string, ids?: string[]) => {
    const rows = await prisma.task.groupBy({
      by: ["projectId"],
      where: { userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX }, projectId: ids ? { in: ids } : { not: null } },
      _count: { _all: true },
      _max: { updatedAt: true },
    });
    return new Map(rows.filter((row) => row.projectId).map((row) => [row.projectId!, { threads: row._count._all, at: row._max.updatedAt }]));
  };

  const one = async (userId: string, id: string, entries: readonly Entry[]): Promise<AgentsProject | null> => {
    const project = await prisma.project.findFirst({ where: { id, userId, deletedAt: null }, select: PROJECT });
    return project ? (agentsProjects(entries.filter((row) => row.id === id), [project], await usage(userId, [id]))[0] ?? null) : null;
  };

  app.get("/api/agent/projects", async (request) => {
    const entries = (await loadSettings(prisma, request.userId)).code.projects;
    const used = await usage(request.userId);
    const ids = [...new Set([...entries.map((row) => row.id), ...used.keys()])];
    const projects = ids.length ? await prisma.project.findMany({ where: { id: { in: ids }, userId: request.userId, deletedAt: null }, select: PROJECT }) : [];
    return { projects: agentsProjects(entries, projects, used) };
  });

  // A new Ensemble project by its name, or one that exists by its id, shown in the sidebar from now on.
  app.post("/api/agent/projects", async (request, reply) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        id: z.string().uuid().optional(),
        folder: z.string().trim().min(1).max(1000).nullish(),
        deviceId: z.string().uuid().nullish(),
      })
      .refine((row) => Boolean(row.name) !== Boolean(row.id), "Give a name for a new project, or the id of one.")
      .parse(request.body ?? {});
    let id = body.id ?? null;
    if (id) {
      if (!(await prisma.project.findFirst({ where: { id, userId: request.userId, deletedAt: null }, select: { id: true } }))) return reply.code(404).send({ error: "That project is gone." });
    } else {
      const made = await prisma.project.create({ data: { userId: request.userId, name: body.name!, createdBy: "me" }, select: { id: true } });
      id = made.id;
      sseHub.publish(request.userId, { event: "context", data: { kind: "project", id } });
    }
    const projectId = id;
    const saved = await changeSettings(prisma, request.userId, (settings) => {
      const entries = settings.code.projects;
      const before = entries.find((row) => row.id === projectId);
      const entry: Entry = { ...before, id: projectId, folder: body.folder !== undefined ? (body.folder ?? null) : (before?.folder ?? null), deviceId: body.deviceId !== undefined ? (body.deviceId ?? null) : (before?.deviceId ?? null) };
      return { code: { projects: withEntry(entries, entry) } };
    });
    return reply.code(body.id ? 200 : 201).send({ project: await one(request.userId, id, saved.code.projects) });
  });

  /**
   * The folder a project's new threads start in (null: a new folder in Ensemble's workspace), and the team
   * they start with (null: none). Only what is given changes.
   */
  app.patch("/api/agent/projects/:id", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ folder: z.string().trim().min(1).max(1000).nullable().optional(), deviceId: z.string().uuid().nullish(), team: TeamChoice.nullable().optional() })
      .refine((row) => row.folder !== undefined || row.team !== undefined, "Give the project's folder or its team.")
      .parse(request.body ?? {});
    if (!(await prisma.project.findFirst({ where: { id, userId: request.userId, deletedAt: null }, select: { id: true } }))) return reply.code(404).send({ error: "That project is gone." });
    if (body.team?.roleIds.length) {
      const roleIds = [...new Set(body.team.roleIds)];
      const found = await prisma.agentRole.count({ where: { userId: request.userId, id: { in: roleIds }, deletedAt: null } });
      if (found !== roleIds.length) return reply.code(400).send({ error: "A role in that team is not one of this space's roles." });
    }
    // A team alone never puts back a project taken off the sidebar: it joins only a project with threads.
    const addTeam = body.folder !== undefined || (await usage(request.userId, [id])).size > 0;
    // Read and saved under the settings lock: a team and a folder saved at once both stay.
    const saved = await changeSettings(prisma, request.userId, (settings) => {
      let entries = settings.code.projects;
      if (body.folder !== undefined) {
        const before = entries.find((row) => row.id === id);
        entries = withEntry(entries, { ...before, id, folder: body.folder, deviceId: body.folder ? (body.deviceId ?? null) : null });
      }
      if (body.team !== undefined) entries = withTeam(entries, id, body.team, addTeam);
      return { code: { projects: entries } };
    });
    return { project: await one(request.userId, id, saved.code.projects) };
  });

  // Off the sidebar; the Ensemble project and its threads stay. A project with threads shows again.
  app.delete("/api/agent/projects/:id", async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    if ((await loadSettings(prisma, request.userId)).code.projects.some((row) => row.id === id)) {
      await changeSettings(prisma, request.userId, (settings) => ({ code: { projects: settings.code.projects.filter((row) => row.id !== id) } }));
    }
    return { ok: true };
  });
}
