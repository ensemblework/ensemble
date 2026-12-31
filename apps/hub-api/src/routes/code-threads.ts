/**
 * Threads of the Code tab's agent (docs/16 §9). A thread is an internal task off the board (`sourceRef`
 * `code:<key>`, `codeThreadRef`), keyed by the computer and the folder it works in, or by the computer
 * alone when it has no folder (it then works in a new folder in Ensemble's workspace). Its turns are the
 * chat runs on that task, each continuing the one before it in the agent's own session, so the thread is
 * the agent session (docs/41) and has no store of its own. Rename and delete are the task's own routes.
 * A thread may be in an Ensemble project: its task's `projectId` (code-projects.ts), kept by a fork.
 *
 * A turn's reply can be kept on a page with no model involved: an `agentBlock` that says which agent,
 * model, thread, folder and computer wrote it (`pages/agent-output.ts`), recorded on the run too.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { CLOUD_OFFERS, ENGINE_LABELS, isCodeEngine, threadSkillsOf, threadTitle } from "@ensemble/shared-types";
import { cloudRequestOf } from "../cloud/request.js";
import { MODULE_DENIED, hasModule } from "@ensemble/shared-types/modules";
import { CLIENT_ID, DEFAULT_CLIENT, markCodePresent, unwatchThread, watchThread } from "../lib/code-watch.js";
import { publicDecision } from "../lib/decisions.js";
import { canUseHostCredentials } from "../lib/hosted-access.js";
import { appendLedger } from "../lib/ledger.js";
import { CODE_THREAD_BIN_DAYS, CODE_THREAD_PREFIX, codeThreadRef } from "../lib/node-tasks.js";
import { loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { keepAgentOutput, keepAgentOutputOnDeliverable, keepAgentOutputOnMeeting, KeepTargetError } from "../pages/agent-output.js";
import { collabHub } from "../pages/live.js";
import { createStandalonePage, TaskPageError } from "../pages/store.js";
import { createTask } from "../services/tasks.js";
import { Assign, createJob } from "../workspace/assign.js";
import { jobToolsOff } from "../workspace/context-tools.js";
import { jobTeam } from "../roles/team.js";
import { bareTitle, childRoleOf, teamWakeOf } from "../roles/orchestration.js";
import { stopTeam, teamView } from "../roles/team-run.js";
import { MENTIONS_MARK, mentionsIn, withMentionedContent, withoutAttached } from "../workspace/mentioned.js";
import { codeTurnOf, steerOf } from "../workspace/trust.js";
import { parseCompletion } from "../workspace/completion.js";
import { parseHandoff, renderHandoff } from "../workspace/handoff-record.js";
import { forkOf } from "../workspace/sessions.js";
import type { SubAgentKind } from "../workspace/engines/sub-agents.js";
import { PacketSummarySchema } from "../workspace/turn-packet.js";
import { binStart, deleteFromBin, restoreTeam } from "../workspace/thread-bin.js";
import { stopJob } from "../workspace/worker.js";
import { leftAskPlace } from "../workspace/ask-timers.js";
import { card, onCurrentDevices } from "./agents.js";

const SUB_AGENT_KINDS: readonly SubAgentKind[] = ["inside", "thread", "chat"];

/** The run event that records where a turn's reply was kept. */
export const SAVED_EVENT = "code_saved";

/** Where a reply was kept: a page, a task's page, meeting notes or a deliverable's notes. */
export type KeptPlace = { kind: "page" | "task" | "meeting" | "deliverable"; id: string; pageId: string | null; taskId: string | null; title: string; href: string };

/** A kept-reply event as a place; events from before kinds were kept are pages or tasks' pages. */
export function keptPlace(data: unknown): KeptPlace | null {
  const row = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  const title = text(row.title) ?? "Page";
  if (row.kind === "meeting" || row.kind === "deliverable") {
    const id = text(row.id);
    const href = text(row.href);
    return id && href ? { kind: row.kind, id, pageId: null, taskId: null, title, href } : null;
  }
  const pageId = text(row.pageId);
  if (!pageId) return null;
  const taskId = text(row.taskId);
  return taskId ? { kind: "task", id: taskId, pageId, taskId, title, href: `/tasks/${taskId}` } : { kind: "page", id: pageId, pageId, taskId: null, title, href: `/pages/${pageId}` };
}

const JOB_INCLUDE = {
  task: { select: { id: true, title: true, priority: true, status: true } },
  review: { select: { id: true } },
  device: { select: { name: true, lastSeenAt: true, revokedAt: true } },
  run: { select: { completion: true, packet: true } },
  handoffs: { select: { id: true, reason: true, record: true }, orderBy: { createdAt: "desc" }, take: 1 },
} as const;

/**
 * How a turn's agent session started and what its packet carried (workspace/turn-packet.ts), and how the
 * turn ended, each state apart (workspace/completion.ts); null for a turn without them.
 */
export function turnHarness(job: { run: { completion: unknown; packet: unknown } | null; handoffs: Array<{ id: string; reason: string; record: unknown }> }) {
  const packet = PacketSummarySchema.safeParse(job.run?.packet);
  const handoff = job.handoffs[0];
  const record = handoff ? parseHandoff(handoff.record) : null;
  return {
    completion: parseCompletion(job.run?.completion),
    packet: packet.success ? { mode: packet.data.mode, operation: packet.data.operation ?? null, version: packet.data.version, base: packet.data.base, chars: packet.data.chars, sections: packet.data.sections.length, items: packet.data.items, skills: packet.data.skills, criteria: packet.data.criteria, project: packet.data.project ?? null } : null,
    handoff: handoff && record ? { id: handoff.id, reason: handoff.reason, from: record.from.agent, model: record.from.model.reported ?? record.from.model.requested, chars: renderHandoff(record).length } : null,
  };
}

type PlaceJob = { deviceId: string | null; externalRoot: string | null; repoPath: string | null; context: unknown; device?: { name: string } | null };

/**
 * Where a thread works, read from its first turn: the computer, the folder it was started in (null:
 * a new folder in the workspace), and the folder the agent actually works in. On Ensemble on the web
 * a run on this server keeps its paths to itself.
 */
export function threadPlace(job: PlaceJob | null, paths: boolean): { deviceId: string | null; deviceName: string | null; folder: string | null; workdir: string | null } {
  if (!job) return { deviceId: null, deviceName: null, folder: null, workdir: null };
  if (job.deviceId) return { deviceId: job.deviceId, deviceName: job.device?.name ?? null, folder: codeTurnOf(job.context)?.codeFolder ?? null, workdir: null };
  return { deviceId: null, deviceName: null, folder: paths ? job.externalRoot : null, workdir: paths ? job.repoPath || job.externalRoot : null };
}

/** The person's own words in a turn: its message without the mentions written after it for the agent. */
export function askedText(instructions: string): string {
  const at = instructions.indexOf("\n\n(Mentioned in Ensemble:");
  return (at >= 0 ? instructions.slice(0, at) : instructions).trim();
}

/** A kept reply as Markdown: what was asked, the answer, and the files the turn changed. */
export function keptMarkdown(turn: { instructions: string; summary: string | null; evidence: unknown }): string {
  const asked = askedText(turn.instructions);
  const evidence = (turn.evidence && typeof turn.evidence === "object" ? turn.evidence : {}) as { files?: Array<{ path?: unknown; added?: unknown; removed?: unknown }> };
  const files = (Array.isArray(evidence.files) ? evidence.files : []).filter((row) => typeof row.path === "string").slice(0, 30);
  return [
    asked ? asked.split("\n").map((line) => `> ${line}`).join("\n") : "",
    (turn.summary ?? "").trim(),
    files.length ? `Files changed: ${files.map((row) => `\`${String(row.path)}\` (+${Number(row.added) || 0} −${Number(row.removed) || 0})`).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A turn's message in two parts: the person's words and the mentions written after them (`withMentions` on the web). */
function messageParts(message: string): { text: string; mentions: string } {
  const instructions = withoutAttached(message);
  const at = instructions.indexOf(MENTIONS_MARK);
  if (at < 0) return { text: instructions.trim(), mentions: "" };
  return { text: instructions.slice(0, at).trim(), mentions: instructions.slice(at + MENTIONS_MARK.length).replace(/\)\s*$/, "").trim() };
}

/** A message that has not started yet with more of the person's words: one message, its mentions together. */
export function amendedMessage(before: string, more: string): string {
  const a = messageParts(before);
  const b = messageParts(more);
  const mentions = [a.mentions, b.mentions].filter(Boolean).join("; ");
  return `${[a.text, b.text].filter(Boolean).join("\n\n")}${mentions ? `${MENTIONS_MARK} ${mentions})` : ""}`;
}


const LIVE_TURN = new Set(["claimed", "running", "waiting_approval", "stopping"]);

/**
 * A fork's title: "parent title › its task", the task named from the fork's first message as a new thread's is
 * (`threadTitle`), or "Fork: parent title" when the message names none. Set once; a rename later is the person's.
 */
export function forkTitle(parent: string, message: string): string {
  const task = threadTitle(askedText(withoutAttached(message)));
  const named = task && task !== threadTitle("") ? `${parent} › ${task}` : `Fork: ${parent}`;
  return named.slice(0, 200);
}

/** A child its agent started in one of a thread's turns (workspace/engines/sub-agents.ts), as the sessions list nests it. */
export type ThreadSubAgent = { id: string; kind: SubAgentKind; engine: string; title: string | null; model: string | null; jobId: string; at: string };

/** The most sub-agents listed per thread, newest first. */
export const THREAD_SUB_AGENTS = 30;

type Db = Pick<FastifyInstance["prisma"], "workspaceJob" | "workspaceEvent">;

/**
 * The thread each fork came from: a fork's first turn names the turn it forked (`context.fork.from`), whose task is
 * that thread. Keyed by the fork's turn; a turn whose source is gone is left out.
 */
export async function forkSources(prisma: Db, userId: string, jobs: ReadonlyArray<{ id: string; taskId: string; context: unknown }>): Promise<Map<string, string>> {
  const taskOf = new Map(jobs.map((job) => [job.id, job.taskId]));
  const wanted = new Map<string, string>();
  for (const job of jobs) {
    const from = forkOf(job.context)?.from;
    if (from) wanted.set(job.id, from);
  }
  const missing = [...new Set([...wanted.values()].filter((id) => !taskOf.has(id)))];
  if (missing.length) {
    const rows = await prisma.workspaceJob.findMany({ where: { userId, id: { in: missing.slice(0, 500) } }, select: { id: true, taskId: true } });
    for (const row of rows) taskOf.set(row.id, row.taskId);
  }
  const found = new Map<string, string>();
  for (const [job, from] of wanted) {
    const source = taskOf.get(from);
    if (source && source !== taskOf.get(job)) found.set(job, source);
  }
  return found;
}

/**
 * The sub-agents each thread's turns started, from their runs' `sub_agent` events (docs/41 §6), newest first and
 * at most `THREAD_SUB_AGENTS` a thread. A child noted twice (its title came later) is listed once, with its title.
 */
export async function threadSubAgents(prisma: Db, jobs: ReadonlyArray<{ id: string; taskId: string }>): Promise<Map<string, ThreadSubAgent[]>> {
  const result = new Map<string, ThreadSubAgent[]>();
  if (!jobs.length) return result;
  const taskOf = new Map(jobs.map((job) => [job.id, job.taskId]));
  const rows = await prisma.workspaceEvent.findMany({ where: { jobId: { in: [...taskOf.keys()] }, kind: "sub_agent" }, select: { jobId: true, data: true, createdAt: true }, orderBy: { sequence: "desc" }, take: 3000 });
  const seen = new Map<string, ThreadSubAgent>();
  for (const row of rows) {
    const data = (row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data : {}) as Record<string, unknown>;
    const task = taskOf.get(row.jobId);
    if (!task || typeof data.id !== "string" || !data.id || typeof data.engine !== "string" || !SUB_AGENT_KINDS.includes(data.kind as SubAgentKind)) continue;
    const key = `${task}:${data.engine}:${data.id}`;
    const title = typeof data.title === "string" && data.title.trim() ? data.title.trim() : null;
    const known = seen.get(key);
    if (known) {
      // Events come newest first: the earlier note is when it started.
      known.at = row.createdAt.toISOString();
      known.title ??= title;
      continue;
    }
    const list = result.get(task) ?? [];
    if (list.length >= THREAD_SUB_AGENTS) continue;
    const made: ThreadSubAgent = { id: data.id, kind: data.kind as SubAgentKind, engine: data.engine, title, model: typeof data.model === "string" && data.model ? data.model : null, jobId: row.jobId, at: row.createdAt.toISOString() };
    seen.set(key, made);
    result.set(task, [...list, made]);
  }
  for (const [task, list] of result) result.set(task, [...list].sort((a, b) => b.at.localeCompare(a.at)));
  return result;
}

/** A record a thread came from, as the sessions list groups by it; `note`: meeting notes rather than a recorded meeting. */
export type ThreadSourceRef = { id: string; title: string; note?: true };
/** Where a thread came from, one record of each kind at most (docs/16 §9 *Find a thread*). */
export type ThreadFrom = { task?: ThreadSourceRef; meeting?: ThreadSourceRef; deliverable?: ThreadSourceRef };

type SourceDb = Pick<FastifyInstance["prisma"], "workspaceJob" | "task" | "meetingSession" | "meetingNote" | "deliverable">;

/**
 * The task, meeting and deliverable each thread came from: the board task a team thread was started for (`forTaskId`),
 * the meeting notes or deliverable the thread is linked to, else the first of each kind its first message @mentions.
 * A record in Trash, or not the person's, is left out, and so is a thread that came from none.
 */
export async function threadSources(
  prisma: SourceDb,
  userId: string,
  threads: ReadonlyArray<{ id: string; forTaskId: string | null; meetingNoteId: string | null; deliverableId: string | null }>,
): Promise<Map<string, ThreadFrom>> {
  const result = new Map<string, ThreadFrom>();
  if (!threads.length) return result;
  const firsts = await prisma.workspaceJob.findMany({
    where: { userId, taskId: { in: threads.map((row) => row.id) } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    distinct: ["taskId"],
    select: { taskId: true, instructions: true },
  });
  const mentioned = new Map(firsts.map((row) => [row.taskId, mentionsIn(row.instructions)]));
  type Kind = keyof ThreadFrom;
  const wanted = new Map<string, Record<Kind, string[]>>();
  const ids: Record<Kind, Set<string>> = { task: new Set(), meeting: new Set(), deliverable: new Set() };
  for (const thread of threads) {
    const mentions = mentioned.get(thread.id) ?? [];
    const of = (kind: Kind) => mentions.filter((row) => row.kind === kind).map((row) => row.id);
    const candidates: Record<Kind, string[]> = {
      task: [...(thread.forTaskId ? [thread.forTaskId] : []), ...of("task")],
      meeting: [...(thread.meetingNoteId ? [thread.meetingNoteId] : []), ...of("meeting")],
      deliverable: [...(thread.deliverableId ? [thread.deliverableId] : []), ...of("deliverable")],
    };
    for (const kind of Object.keys(ids) as Kind[]) for (const id of candidates[kind].filter(isUuid).slice(0, 5)) ids[kind].add(id);
    wanted.set(thread.id, candidates);
  }
  const list = (kind: Kind) => [...ids[kind]].slice(0, 1000);
  const [tasks, sessions, notes, deliverables] = await Promise.all([
    ids.task.size ? prisma.task.findMany({ where: { userId, id: { in: list("task") }, deletedAt: null, NOT: { sourceRef: { startsWith: CODE_THREAD_PREFIX } } }, select: { id: true, title: true } }) : [],
    ids.meeting.size ? prisma.meetingSession.findMany({ where: { userId, id: { in: list("meeting") }, deletedAt: null }, select: { id: true, title: true } }) : [],
    ids.meeting.size ? prisma.meetingNote.findMany({ where: { userId, id: { in: list("meeting") }, deletedAt: null }, select: { id: true, title: true } }) : [],
    ids.deliverable.size ? prisma.deliverable.findMany({ where: { userId, id: { in: list("deliverable") }, deletedAt: null }, select: { id: true, title: true } }) : [],
  ]);
  const found: Record<Kind, Map<string, ThreadSourceRef>> = {
    task: new Map(tasks.map((row) => [row.id, { id: row.id, title: row.title }])),
    meeting: new Map([...notes.map((row) => [row.id, { id: row.id, title: row.title, note: true as const }] as const), ...sessions.map((row) => [row.id, { id: row.id, title: row.title }] as const)]),
    deliverable: new Map(deliverables.map((row) => [row.id, { id: row.id, title: row.title }])),
  };
  for (const [thread, candidates] of wanted) {
    const from: ThreadFrom = {};
    for (const kind of Object.keys(found) as Kind[]) {
      const hit = candidates[kind].map((id) => found[kind].get(id)).find(Boolean);
      if (hit) from[kind] = hit;
    }
    if (Object.keys(from).length) result.set(thread, from);
  }
  return result;
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export async function codeThreadRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request, reply) => {
    if (!hasModule(request.modules, "workspace")) return reply.code(404).send({ error: MODULE_DENIED });
  });
  const { prisma } = app;

  app.get("/api/agent/threads", async (request) => {
    // With a folder: that folder's threads on that computer (the IDE). Without: every thread (the sessions list).
    // `bin=1`: the threads deleted in the last CODE_THREAD_BIN_DAYS, newest first, each with when it goes for good.
    const query = z.object({ deviceId: z.string().uuid().optional(), folder: z.string().trim().min(1).max(1000).optional(), bin: z.enum(["1"]).optional() }).parse(request.query);
    const binFrom = binStart();
    const tasks = await prisma.task.findMany({
      where: { userId: request.userId, deletedAt: query.bin ? { gte: binFrom } : null, sourceRef: query.folder ? codeThreadRef(query.deviceId, query.folder) : { startsWith: CODE_THREAD_PREFIX } },
      orderBy: query.bin ? { deletedAt: "desc" } : { updatedAt: "desc" },
      take: 200,
      select: { id: true, title: true, createdAt: true, updatedAt: true, deletedAt: true, parentTaskId: true, forTaskId: true, meetingNoteId: true, deliverableId: true, project: { select: { id: true, name: true, deletedAt: true } } },
    });
    const jobs = tasks.length
      ? await prisma.workspaceJob.findMany({
          where: { userId: request.userId, taskId: { in: tasks.map((task) => task.id) } },
          orderBy: { createdAt: "asc" },
          take: 4000,
          select: { id: true, taskId: true, status: true, provider: true, model: true, createdAt: true, deviceId: true, externalRoot: true, repoPath: true, context: true, device: { select: { name: true } } },
        })
      : [];
    const byTask = new Map<string, typeof jobs>();
    for (const job of jobs) byTask.set(job.taskId, [...(byTask.get(job.taskId) ?? []), job]);
    const paths = await canUseHostCredentials(request.userId);
    const forks = await forkSources(prisma, request.userId, jobs);
    const subAgents = query.bin ? new Map<string, ThreadSubAgent[]>() : await threadSubAgents(prisma, jobs);
    // Where each thread came from, for grouping the sessions by task, meeting or deliverable (docs/16 §9).
    const sources = query.bin ? new Map<string, ThreadFrom>() : await threadSources(prisma, request.userId, tasks);
    return {
      threads: tasks
        .map((task) => {
          const turns = byTask.get(task.id) ?? [];
          const last = turns[turns.length - 1] ?? null;
          // A role's child thread (roles/team-run.ts): its lead's thread and the role it works as, for nesting under the lead.
          const role = task.parentTaskId ? childRoleOf(last?.context ?? turns[0]?.context) : null;
          return {
            id: task.id,
            title: task.title,
            parentId: task.parentTaskId,
            role: role ? { id: role.id, name: role.name } : null,
            // A fork: the thread it was forked from, for nesting under it (docs/16 §9 The sessions).
            forkOf: forks.get(turns[0]?.id ?? "") ?? null,
            subAgents: subAgents.get(task.id) ?? [],
            createdAt: task.createdAt.toISOString(),
            updatedAt: (last && last.createdAt > task.updatedAt ? last.createdAt : task.updatedAt).toISOString(),
            turns: turns.length,
            last: last ? { id: last.id, status: last.status, engine: last.provider, model: last.model } : null,
            place: threadPlace(turns[0] ?? null, paths),
            project: task.project && !task.project.deletedAt ? { id: task.project.id, name: task.project.name } : null,
            from: sources.get(task.id) ?? {},
            ...(task.deletedAt ? { deletedAt: task.deletedAt.toISOString(), purgeAt: new Date(task.deletedAt.getTime() + CODE_THREAD_BIN_DAYS * 86_400_000).toISOString() } : {}),
          };
        })
        .sort((a, b) => (query.bin ? (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") : b.updatedAt.localeCompare(a.updatedAt))),
    };
  });

  app.post("/api/agent/threads", async (request, reply) => {
    const body = z
      .object({ deviceId: z.string().uuid().optional(), folder: z.string().trim().max(1000).nullish(), title: z.string().trim().max(200).optional(), message: z.string().trim().max(8000).optional(), projectId: z.string().uuid().nullish() })
      .parse(request.body);
    // A thread in an Ensemble project (code-projects.ts): its turns get the project's brief (turn-packet.ts).
    const project = body.projectId ? await prisma.project.findFirst({ where: { id: body.projectId, userId: request.userId, deletedAt: null }, select: { id: true, name: true } }) : null;
    if (body.projectId && !project) return reply.code(404).send({ error: "That project is gone." });
    const task = await prisma.task.create({
      // Named from the first message by a few of its words, without a model (shared-types thread-title.ts).
      data: { userId: request.userId, title: body.title || threadTitle(body.message ?? ""), owner: "agent", status: "todo", sourceKind: "other", sourceRef: codeThreadRef(body.deviceId, body.folder || null), createdBy: "me", projectId: project?.id ?? null },
      select: { id: true, title: true, createdAt: true, updatedAt: true },
    });
    return {
      thread: {
        id: task.id,
        title: task.title,
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString(),
        turns: 0,
        last: null,
        place: { deviceId: body.deviceId ?? null, deviceName: null, folder: body.folder || null, workdir: null },
        project,
      },
    };
  });

  app.get("/api/agent/threads/:id", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const task = await prisma.task.findFirst({ where: { id, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true, title: true, parentTaskId: true } });
    if (!task) return reply.code(404).send({ error: "That thread is gone." });
    // The latest 200 turns, oldest first.
    const jobs = (await prisma.workspaceJob.findMany({ where: { userId: request.userId, taskId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 200, include: JOB_INCLUDE })).reverse();
    // Where the thread works is read from its first turn, which a long thread's latest 200 leave out.
    const first = jobs.length === 200 ? await prisma.workspaceJob.findFirst({ where: { userId: request.userId, taskId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { deviceId: true, externalRoot: true, repoPath: true, context: true, device: { select: { name: true } } } }) : (jobs[0] ?? null);
    await onCurrentDevices(prisma, jobs);
    const paths = await canUseHostCredentials(request.userId);
    const events = jobs.length ? await prisma.workspaceEvent.findMany({ where: { jobId: { in: jobs.map((job) => job.id) }, kind: SAVED_EVENT }, orderBy: { sequence: "asc" } }) : [];
    const saved = new Map<string, KeptPlace[]>();
    for (const event of events) {
      const place = keptPlace(event.data);
      if (!place) continue;
      const list = (saved.get(event.jobId) ?? []).filter((row) => !(row.kind === place.kind && row.id === place.id));
      saved.set(event.jobId, [...list, place]);
    }
    // The thread's own requests, answered in place (in Needs me too); asked while the person is here, their alert waits (workspace/ask-timers.ts).
    const asks = jobs.length
      ? await prisma.agentDecision.findMany({ where: { userId: request.userId, status: "pending", sessionId: { in: jobs.map((job) => job.id) }, expiresAt: { gt: new Date() } }, orderBy: { requestedAt: "asc" }, take: 20 })
      : [];
    // A turn steered by a later message: it stopped for that message, which carries on its work.
    const steeredBy = new Map(jobs.filter((job) => steerOf(job.context) && job.continueFromJobId).map((job) => [job.continueFromJobId!, job.id]));
    // A thread's team (roles/team-run.ts): a lead's children, plan and the roles' reports; a child's lead and role.
    const { parentTaskId, ...own } = task;
    const role = parentTaskId ? childRoleOf(jobs.at(-1)?.context ?? jobs[0]?.context) : null;
    const lead = parentTaskId ? await prisma.task.findFirst({ where: { id: parentTaskId, userId: request.userId, deletedAt: null }, select: { id: true, title: true } }) : null;
    const team = parentTaskId ? null : await teamView(prisma, request.userId, id, jobs);
    // A fork: the thread it came from, while that thread is not deleted.
    const forkedJob = forkOf(first?.context)?.from;
    const forkSource = forkedJob ? await prisma.workspaceJob.findFirst({ where: { id: forkedJob, userId: request.userId }, select: { taskId: true } }) : null;
    const forkedFrom = forkSource && forkSource.taskId !== id ? await prisma.task.findFirst({ where: { id: forkSource.taskId, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true, title: true } }) : null;
    return {
      // The latest turn's switches, skills choice and team carry on to the next: reopening or continuing keeps them (tool-policy.ts, thread-skills.ts, roles/team.ts).
      thread: { ...own, place: threadPlace(first, paths), toolsOff: jobToolsOff(jobs.at(-1)?.context), skills: threadSkillsOf(jobs.at(-1)?.context), team: jobTeam(jobs.at(-1)?.context), parent: lead, forkedFrom, role: role ? { id: role.id, name: role.name } : null, ...(role ? { roleTitle: bareTitle(role.name, task.title) } : {}) },
      turns: jobs.map((job) => ({ ...card(job, undefined, { paths }), reviewId: job.review?.id ?? null, saved: saved.get(job.id) ?? [], steer: Boolean(steerOf(job.context)), steeredBy: steeredBy.get(job.id) ?? null, fork: Boolean(forkOf(job.context)), wake: Boolean(teamWakeOf(job.context)), ...turnHarness(job) })),
      asks: asks.map(publicDecision),
      children: team?.children ?? [],
      plan: team?.plan ?? null,
      reports: team?.reports ?? [],
      // The roles' asks waiting for the person, answered here as in their own threads (roles/team-run.ts `TeamAsk`).
      teamAsks: team?.asks ?? [],
      ...(team ? { wakes: team.wakes } : {}),
    };
  });

  /** Stops a lead thread's roles at work (its children), not the lead (roles/team-run.ts). */
  app.post("/api/agent/threads/:id/team/stop", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const thread = await prisma.task.findFirst({ where: { id, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true } });
    if (!thread) return reply.code(404).send({ error: "That thread is gone." });
    const stopped = await stopTeam(app, request.userId, id);
    if (stopped) await appendLedger({ userId: request.userId, actor: "me", action: "code.team_stop", taskId: id, payload: { runs: stopped } });
    return { stopped };
  });

  /** Brings a thread back from the Bin. */
  app.post("/api/agent/threads/:id/restore", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const deletedAt = (await prisma.task.findFirst({ where: { id, userId: request.userId }, select: { deletedAt: true } }))?.deletedAt ?? null;
    const restored = await prisma.task.updateMany({ where: { id, userId: request.userId, deletedAt: { gte: binStart() }, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, data: { deletedAt: null } });
    if (!restored.count) return reply.code(404).send({ error: "That thread is not in the Bin." });
    // Its roles' threads deleted with it come back with it (roles/team-run.ts).
    if (deletedAt) await restoreTeam(prisma, request.userId, id, deletedAt);
    sseHub.publish(request.userId, { event: "task", data: { id, action: "restore" } });
    return { ok: true };
  });

  /**
   * Deletes a thread in the Bin for good, with its turns and, through the session clean-up, its agent sessions
   * (`deleteFromBin` in workspace/thread-bin.ts). A thread not in the Bin goes there first (DELETE /api/tasks/:id).
   */
  app.delete("/api/agent/threads/:id", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const settings = await loadSettings(prisma, request.userId);
    const gone = await deleteFromBin(prisma, request.userId, { id, keepSessions: settings.orchestration.cleanSessions === false });
    if (!gone) return reply.code(404).send({ error: "That thread is not in the Bin." });
    await appendLedger({ userId: request.userId, actor: "me", action: "code.thread_purge", payload: { threadId: id } });
    sseHub.publish(request.userId, { event: "task", data: { id, action: "delete" } });
    return reply.code(204).send();
  });

  /**
   * The thread is open on a screen now: what its agent asks meanwhile, and a lead's roles, holds its urgent alert here
   * (it is in Needs me at once all the same). Closed: its asks held here alert shortly unless the person is still on the Agents tab or on another thread that
   * shows them, a role's thread or its lead's (`watchingAsk` in workspace/ask-timers.ts). `client` names the screen (a
   * browser window, an app launch): its close clears only its own mark, so another screen with the thread keeps it.
   */
  app.post("/api/agent/threads/:id/watch", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { open, client } = z.object({ open: z.boolean().default(true), client: z.string().regex(CLIENT_ID).default(DEFAULT_CLIENT) }).parse(request.body ?? {});
    const thread = await prisma.task.findFirst({ where: { id, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true } });
    if (!thread) return reply.code(404).send({ error: "That thread is gone." });
    await (open ? watchThread(request.userId, id, client) : unwatchThread(request.userId, id, client)).catch(() => false);
    if (!open) leftAskPlace(prisma, request.userId);
    return reply.code(204).send();
  });

  /**
   * One browser tab of Code is in front of the person (`present`), or no longer, by its own `tab` id: the Agents
   * tab (`surface: "agents"`) or a folder's editor window. Any tab quiets a thread's finished turn; only the
   * Agents tab holds a thread's ask's alert there, and leaving it sends the held asks' alerts shortly
   * (lib/code-watch.ts, workspace/ask-timers.ts).
   */
  app.post("/api/agent/code-presence", async (request, reply) => {
    const { present, tab, surface } = z
      .object({ present: z.boolean().default(true), tab: z.string().regex(/^[\w-]{1,64}$/).default("page"), surface: z.enum(["agents", "editor"]).default("agents") })
      .parse(request.body ?? {});
    await markCodePresent(request.userId, present, tab, surface).catch(() => undefined);
    if (!present) leftAskPlace(prisma, request.userId);
    return reply.code(204).send();
  });

  /**
   * A message while a turn is going on. A turn not started yet takes it into its own message. A turn at
   * work is steered: a new turn continues the same agent session with only the change (`context.steer`,
   * as Ensemble Node steers), and the one at work stops for it, keeping what it did.
   */
  app.post("/api/agent/threads/:id/steer", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ jobId: z.string().uuid(), turn: z.record(z.unknown()) }).parse(request.body);
    const input = Assign.parse({ ...body.turn, taskId: id, continueFromJobId: body.jobId });
    if (!input.chat || input.surface !== "code") return reply.code(400).send({ error: "Steer works on a message to the Code tab's agent." });
    const thread = await prisma.task.findFirst({ where: { id, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true } });
    if (!thread) return reply.code(404).send({ error: "That thread is gone." });
    const active = await prisma.workspaceJob.findFirst({ where: { id: body.jobId, userId: request.userId, taskId: id }, select: { id: true, status: true, instructions: true, cancelRequestedAt: true, context: true } });
    if (!active) return reply.code(404).send({ error: "That turn is not in this thread." });
    // A turn in the agent's own cloud takes no message from outside it (docs/43): steer it there, or wait for it.
    const cloud = cloudRequestOf(active.context);
    if (cloud) return reply.code(409).send({ error: `${CLOUD_OFFERS[cloud.agent].name} takes no steer from Ensemble. Steer it there, or send your message when it is done.` });
    if (active.status === "queued") {
      const instructions = await withMentionedContent(prisma, request.userId, amendedMessage(active.instructions, input.instructions));
      const changed = await prisma.workspaceJob.updateMany({ where: { id: active.id, status: "queued" }, data: { instructions } });
      if (changed.count === 1) {
        sseHub.publish(request.userId, { event: "workspace", data: { id: active.id } });
        return { jobId: active.id, delivery: "amended" as const };
      }
    }
    const steering = LIVE_TURN.has(active.status) || (active.status === "queued");
    const created = await createJob(prisma, request.userId, input, steering ? { context: { steer: { update: input.instructions } } } : {});
    if (!created) return reply.code(404).send({ error: "That thread is gone." });
    // A message with the team off: the roles still at work stop (roles/team-run.ts).
    await (await import("../roles/team-run.js")).afterTeamMessage(app, request.userId, created.jobId).catch((error: unknown) => request.log.warn({ err: error }, "could not stop the team's roles"));
    if (steering) {
      // What waited after the stopped turn now waits after this one.
      await prisma.workspaceJob.updateMany({ where: { continueFromJobId: active.id, status: "queued", id: { not: created.jobId } }, data: { continueFromJobId: created.jobId } });
      const now = await prisma.workspaceJob.findUnique({ where: { id: active.id }, select: { status: true, cancelRequestedAt: true } });
      // The turn stops for the message; a team it leads keeps working.
      if (now && LIVE_TURN.has(now.status) && now.status !== "stopping" && !now.cancelRequestedAt) await stopJob(app, request.userId, active.id, { team: false });
      await appendLedger({ userId: request.userId, actor: "me", action: "code.agent_steer", taskId: id, payload: { from: active.id, jobId: created.jobId } });
    }
    return { jobId: created.jobId, delivery: steering ? ("steered" as const) : ("queued" as const) };
  });

  /**
   * Forks a thread at one of its finished turns: a new thread in the same place whose first message
   * starts a new agent session, seeded with a handoff record of the thread's session up to that turn
   * (docs/41 §2). The thread it came from goes on as it was.
   */
  app.post("/api/agent/threads/:id/fork", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ jobId: z.string().uuid(), turn: z.record(z.unknown()) }).parse(request.body);
    const thread = await prisma.task.findFirst({ where: { id, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true, title: true, sourceRef: true, projectId: true } });
    if (!thread) return reply.code(404).send({ error: "That thread is gone." });
    const source = await prisma.workspaceJob.findFirst({ where: { id: body.jobId, userId: request.userId, taskId: id }, select: { id: true, status: true } });
    if (!source) return reply.code(404).send({ error: "That turn is not in this thread." });
    if (source.status === "queued" || LIVE_TURN.has(source.status)) return reply.code(409).send({ error: "Fork from a turn that has finished." });
    const probe = Assign.safeParse({ ...body.turn, taskId: id, continueFromJobId: source.id, fork: true });
    if (!probe.success || !probe.data.chat || probe.data.surface !== "code") return reply.code(400).send({ error: "A fork starts with a message to the Code tab's agent." });
    const task = await prisma.task.create({
      data: { userId: request.userId, title: forkTitle(thread.title, probe.data.instructions), owner: "agent", status: "todo", sourceKind: "other", sourceRef: thread.sourceRef, createdBy: "me", projectId: thread.projectId },
      select: { id: true, title: true, createdAt: true, updatedAt: true },
    });
    const created = await createJob(prisma, request.userId, { ...probe.data, taskId: task.id }).catch(async (error: unknown) => {
      await prisma.task.delete({ where: { id: task.id } }).catch(() => undefined);
      throw error;
    });
    if (!created) {
      await prisma.task.delete({ where: { id: task.id } }).catch(() => undefined);
      return reply.code(404).send({ error: "That thread is gone." });
    }
    await appendLedger({ userId: request.userId, actor: "me", action: "code.thread_fork", taskId: task.id, payload: { from: id, turn: source.id, jobId: created.jobId } });
    sseHub.publish(request.userId, { event: "task", data: { id: task.id, action: "create" } });
    return { thread: { id: task.id, title: task.title, createdAt: task.createdAt.toISOString(), updatedAt: task.updatedAt.toISOString() }, jobId: created.jobId };
  });

  /**
   * Keeps a finished turn's reply somewhere in Ensemble with no model involved: a page (new or any), a
   * task's page (a new task on a board, or any task), meeting notes (new or any), or a deliverable's notes.
   */
  app.post("/api/agent/threads/:id/save", async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const title = z.string().trim().min(1).max(200);
    const body = z
      .object({
        jobId: z.string().uuid(),
        pageId: z.string().uuid().optional(),
        taskId: z.string().uuid().optional(),
        newPage: z.object({ title }).optional(),
        newTask: z.object({ title, projectId: z.string().uuid().nullish() }).optional(),
        meetingId: z.string().uuid().optional(),
        newMeeting: z.object({ title }).optional(),
        deliverableId: z.string().uuid().optional(),
      })
      .refine((value) => [value.pageId, value.taskId, value.newPage, value.newTask, value.meetingId, value.newMeeting, value.deliverableId].filter(Boolean).length === 1, "Name one place to keep it.")
      .parse(request.body);
    const thread = await prisma.task.findFirst({ where: { id, userId: request.userId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true, title: true } });
    if (!thread) return reply.code(404).send({ error: "That thread is gone." });
    const job = await prisma.workspaceJob.findFirst({ where: { id: body.jobId, userId: request.userId, taskId: id }, include: { device: { select: { name: true } } } });
    if (!job) return reply.code(404).send({ error: "That turn is not in this thread." });
    if (!job.summary?.trim()) return reply.code(409).send({ error: "This turn has no reply to keep yet." });
    if (body.taskId === id) return reply.code(400).send({ error: "Pick a page or a task on your board." });
    const paths = await canUseHostCredentials(request.userId);
    const place = threadPlace(await prisma.workspaceJob.findFirst({ where: { taskId: id, userId: request.userId }, orderBy: { createdAt: "asc" }, select: { deviceId: true, externalRoot: true, repoPath: true, context: true, device: { select: { name: true } } } }), paths);
    const engine = job.provider && isCodeEngine(job.provider) ? ENGINE_LABELS[job.provider] : "The agent";
    const folderName = place.folder ? place.folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || place.folder : null;
    const evidence = (job.evidence && typeof job.evidence === "object" ? job.evidence : {}) as { model?: unknown };
    const markdown = keptMarkdown({ instructions: job.instructions, summary: job.summary, evidence: job.evidence });
    const meta = {
      source: "code-agent",
      jobId: job.id,
      runId: job.runId,
      engine: job.provider ?? "",
      model: typeof evidence.model === "string" && evidence.model ? evidence.model : job.model === "default" ? "" : job.model,
      title: `${engine}${folderName ? ` in ${folderName}` : ""} · ${thread.title}`.slice(0, 200),
      threadId: thread.id,
      folder: place.folder ?? "",
      computer: job.device?.name ?? place.deviceName ?? "",
    };
    try {
      let kept: KeptPlace;
      if (body.meetingId || body.newMeeting) {
        const meeting = await keepAgentOutputOnMeeting(prisma, request.userId, body.meetingId ? { meetingId: body.meetingId } : { newMeeting: body.newMeeting! }, markdown, meta);
        kept = { kind: "meeting", id: meeting.id, pageId: null, taskId: null, title: meeting.title, href: `/meetings?session=${encodeURIComponent(meeting.id)}` };
      } else if (body.deliverableId) {
        const deliverable = await keepAgentOutputOnDeliverable(prisma, request.userId, body.deliverableId, markdown, meta);
        kept = { kind: "deliverable", id: deliverable.id, pageId: null, taskId: null, title: deliverable.title, href: `/projects/${deliverable.projectId}` };
      } else {
        let target: { pageId: string } | { taskId: string };
        if (body.newPage) {
          const created = await prisma.$transaction((tx) => createStandalonePage(tx, request.userId, { title: body.newPage!.title, content: { type: "doc", content: [{ type: "paragraph" }] }, sourceFileId: null }));
          sseHub.publish(request.userId, { event: "page", data: { id: created.id, action: "create" } });
          target = { pageId: created.id };
        } else if (body.newTask) {
          const task = await prisma.$transaction((tx) => createTask(tx, request.userId, { title: body.newTask!.title, projectId: body.newTask!.projectId ?? null, status: "todo", owner: "me" }, "me"));
          await appendLedger({ userId: request.userId, actor: "me", action: "task.create", taskId: task.id, payload: { from: "code.agent_output", threadId: thread.id } });
          sseHub.publish(request.userId, { event: "task", data: { id: task.id, action: "create" } });
          target = { taskId: task.id };
        } else {
          target = body.pageId ? { pageId: body.pageId } : { taskId: body.taskId! };
          // Whatever people are typing on the page now is written back first, so the block lands after it.
          await collabHub.flush({ space: request.userId, kind: body.pageId ? "page" : "task", id: body.pageId ?? body.taskId! }).catch(() => undefined);
        }
        const page = await keepAgentOutput(prisma, request.userId, target, markdown, meta);
        kept = page.taskId
          ? { kind: "task", id: page.taskId, pageId: page.id, taskId: page.taskId, title: page.title, href: `/tasks/${page.taskId}` }
          : { kind: "page", id: page.id, pageId: page.id, taskId: null, title: page.title, href: `/pages/${page.id}` };
      }
      await prisma.workspaceEvent.create({ data: { jobId: job.id, kind: SAVED_EVENT, data: kept } });
      await appendLedger({ userId: request.userId, actor: "me", action: "code.agent_output_kept", taskId: kept.taskId ?? undefined, payload: { threadId: thread.id, jobId: job.id, kind: kept.kind, id: kept.id } });
      return { page: kept };
    } catch (error) {
      if (error instanceof TaskPageError || error instanceof KeepTargetError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
  });
}
