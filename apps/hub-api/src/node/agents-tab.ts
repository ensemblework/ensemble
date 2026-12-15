/**
 * The Hub's Agents tab and the sessions the person's nodes manage (docs/35 §8.12, docs/16 §9).
 *
 * - The tab lists each session a node manages with the node's face and name and a link to the node's chat
 *   (`/nodes/r/<room>`): a node's own session, or a crew step's, whose link is the crew's room. A session a
 *   node manages that is already an Agents-tab thread (a thread the person handed to a node) is that thread,
 *   marked with its node. Opening a node's session reads it (node/session-routes.ts) and can stop it, as the
 *   node's session card does, recorded for the node's work board ("from the Agents tab").
 * - "Continue in the Agents tab" (`continueInAgents`): a new Agents-tab thread whose first turn continues the
 *   session, so its agent remembers it. The node lets the session go (`release`): it is no longer the node's,
 *   and the node's work board says so. Earlier runs stay in the node's chat and in Runs.
 * - "Hand this thread to a node" (`handThreadToNode`): `take_over` moves the thread's session to the node
 *   (`adopt`, as a hand-over does) and wakes it in its chat to carry the thread on; `watch` leaves the
 *   session with the person and wakes the node once when the turn at work ends, to report it
 *   (`NodeWatch`, `pollWatches`).
 *
 * The rule that a node only ever uses its own sessions holds throughout: a session is one node's or none's.
 */
import type { FastifyInstance } from "fastify";
import type { NodeAgent, Prisma, PrismaClient, WorkspaceJobStatus } from "@prisma/client";
import { threadTitle } from "@ensemble/shared-types";
import { appendLedger } from "../lib/ledger.js";
import { CODE_THREAD_PREFIX, codeThreadRef } from "../lib/node-tasks.js";
import { truncateText } from "../lib/text.js";
import { sseHub } from "../lib/sse.js";
import { Assign, createJob } from "../workspace/assign.js";
import { listSessionGroups, resolveSession, type AgentSession } from "../workspace/sessions.js";
import { kickMissions } from "./plans.js";
import { enqueueTurn, type TurnRequest } from "./queue.js";
import { recordSessionEvent, refreshSessionCards, sessionOwners } from "./session-queue.js";
import { moveSession } from "./sessions.js";
import type { ShelfNode } from "./shelf.js";
import { postMessage } from "./store.js";
import { dmOf } from "./task-assignment.js";

/** A turn that ended (as node/runs.ts RUN_ENDED). */
const ENDED = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
/** A turn still going: queued or on its computer. */
const GOING_STATUSES: WorkspaceJobStatus[] = ["queued", "claimed", "running", "waiting_approval", "stopping"];
const GOING = new Set<string>(GOING_STATUSES);

const scopeOf = (accountId: string) => ({ space: accountId, runner: null });
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

/** The node that manages a session, as the Agents tab shows it: its face, and the chat its link opens. */
export type SessionNode = {
  node: ShelfNode & { slug: string };
  /** The chat in the Nodes tab: the room of the node's latest run in the session, else the node's own chat. */
  href: string;
  /** Where that chat is: the node's own chat, or the crew whose plan step the session works on. */
  room: { id: string; kind: string; title: string } | null;
};

/** A session a node manages that is not an Agents-tab thread: a row in the tab's Nodes group. */
export type NodeSessionRow = SessionNode & {
  id: string;
  title: string;
  agent: string;
  agentName: string;
  model: string | null;
  status: AgentSession["status"];
  lastStatus: string;
  computer: string | null;
  deviceId: string | null;
  folder: string;
  summary: string;
  runs: number;
  lastActiveAt: string;
};

export type AgentsTabNodes = {
  sessions: NodeSessionRow[];
  /** Agents-tab threads (by thread id) whose session a node manages. */
  threads: Record<string, SessionNode & { sessionId: string }>;
};

/** The sessions the account's nodes manage, as the Agents tab shows them (its recent sessions, as Node lists them). */
export async function agentsTabNodes(prisma: PrismaClient, accountId: string): Promise<AgentsTabNodes> {
  const groups = await listSessionGroups(prisma, scopeOf(accountId), { limit: 100 });
  const owners = await sessionOwners(prisma, accountId, groups.map((group) => group.session.id));
  const owned = groups.filter((group) => owners.has(group.session.id));
  if (!owned.length) return { sessions: [], threads: {} };
  const runIds = owned.flatMap((group) => group.runIds);
  const [nodes, jobs, runs] = await Promise.all([
    prisma.nodeAgent.findMany({ where: { userId: accountId, id: { in: [...new Set(owners.values())] } }, select: { id: true, name: true, slug: true, avatar: true, status: true } }),
    prisma.workspaceJob.findMany({ where: { userId: accountId, id: { in: runIds } }, select: { id: true, taskId: true, task: { select: { sourceRef: true, deletedAt: true } } } }),
    prisma.nodeRun.findMany({ where: { userId: accountId, jobId: { in: runIds } }, orderBy: { createdAt: "desc" }, select: { jobId: true, nodeId: true, room: { select: { id: true, kind: true, title: true, archivedAt: true } } } }),
  ]);
  const byNode = new Map(nodes.map((node) => [node.id, node]));
  const byJob = new Map(jobs.map((job) => [job.id, job]));
  // A node handed a session it has not run in yet: its own chat.
  const dms = new Map<string, { id: string; kind: string; title: string } | null>();
  const chatOf = async (nodeId: string) => {
    if (!dms.has(nodeId)) {
      const room = await prisma.nodeRoom.findFirst({ where: { kind: "dm", userId: accountId, archivedAt: null, members: { some: { nodeId } } }, select: { id: true, kind: true, title: true } });
      dms.set(nodeId, room);
    }
    return dms.get(nodeId) ?? null;
  };
  const sessions: NodeSessionRow[] = [];
  const threads: AgentsTabNodes["threads"] = {};
  for (const { session, runIds: ids } of owned) {
    const node = byNode.get(owners.get(session.id)!);
    if (!node) continue;
    const inSession = new Set(ids);
    const latest = runs.find((run) => inSession.has(run.jobId) && run.nodeId === node.id && !run.room.archivedAt);
    const room = latest ? { id: latest.room.id, kind: latest.room.kind, title: latest.room.title } : await chatOf(node.id);
    const managed: SessionNode = {
      node: { id: node.id, name: node.name, slug: node.slug, avatar: node.avatar, paused: node.status === "paused" },
      href: room ? `/nodes/r/${encodeURIComponent(room.id)}` : "/nodes",
      room,
    };
    const tasks = ids.map((id) => byJob.get(id)?.task).filter((task): task is NonNullable<typeof task> => Boolean(task));
    // A thread in the Bin keeps its session out of the tab, as the Agents tab leaves the thread out.
    if (tasks.some((task) => task.sourceRef?.startsWith(CODE_THREAD_PREFIX) && task.deletedAt)) continue;
    const thread = ids.map((id) => byJob.get(id)).find((job) => job?.task.sourceRef?.startsWith(CODE_THREAD_PREFIX) && !job.task.deletedAt);
    if (thread) {
      threads[thread.taskId] = { ...managed, sessionId: session.id };
      continue;
    }
    sessions.push({
      ...managed,
      id: session.id,
      title: session.title,
      agent: session.agent,
      agentName: session.agentName,
      model: session.model && session.model !== "default" ? session.model : null,
      status: session.status,
      lastStatus: session.lastStatus,
      computer: session.computer,
      deviceId: session.deviceId,
      folder: session.folder,
      summary: truncateText(session.summary, 300),
      runs: session.runs,
      lastActiveAt: session.lastActiveAt,
    });
  }
  return { sessions, threads };
}

/**
 * A node's session as a new Agents-tab thread: its first turn (`message`) continues the session, so the
 * agent remembers it, and the node lets it go. Refused for a session no node manages (it is the person's
 * already) and for one whose agent cannot be continued from the Agents tab.
 */
export async function continueInAgents(app: FastifyInstance, accountId: string, sessionId: string, message: string): Promise<{ thread: { id: string; title: string; createdAt: string; updatedAt: string }; jobId: string }> {
  const prisma = app.prisma;
  const session = await resolveSession(prisma, scopeOf(accountId), sessionId);
  if (!session) throw fail(404, "That session is not available.");
  const ownerId = (await sessionOwners(prisma, accountId, [session.id])).get(session.id);
  const node = ownerId ? await prisma.nodeAgent.findFirst({ where: { id: ownerId, userId: accountId } }) : null;
  if (!node) throw fail(409, "None of your nodes manages this session.");
  const live = await prisma.workspaceJob.count({ where: { userId: accountId, id: session.lastJobId, status: { in: GOING_STATUSES } } });
  if (live) throw fail(409, "Stop this session or wait for its run to end before you continue it in the Agents tab.");
  const task = await prisma.task.create({
    data: { userId: accountId, title: truncateText(session.title || threadTitle(message), 200), owner: "agent", status: "todo", sourceKind: "other", sourceRef: codeThreadRef(session.deviceId, null), createdBy: "me" },
    select: { id: true, title: true, createdAt: true, updatedAt: true },
  });
  const turn = Assign.parse({ taskId: task.id, instructions: message, chat: true, surface: "code", session: session.id });
  const created = await createJob(prisma, accountId, turn).catch(async (error: unknown) => {
    await prisma.task.delete({ where: { id: task.id } }).catch(() => undefined);
    throw error;
  });
  if (!created) {
    await prisma.task.delete({ where: { id: task.id } }).catch(() => undefined);
    throw fail(404, "That session is not available.");
  }
  // The node lets the session go: its work board says so, and it never uses the session again unless it is handed back.
  await recordSessionEvent(prisma, { userId: accountId, nodeId: node.id, sessionId: session.id, jobId: created.jobId, action: "release", actor: "owner", via: "agents", detail: { title: task.title, threadId: task.id } });
  await refreshSessionCards(prisma, accountId, session.id);
  await appendLedger({ userId: accountId, actor: "me", action: "node.session_continued_in_agents", taskId: task.id, payload: { nodeId: node.id, sessionId: session.id, jobId: created.jobId } });
  sseHub.publish(accountId, { event: "task", data: { id: task.id, action: "create" } });
  return { thread: { id: task.id, title: task.title, createdAt: task.createdAt.toISOString(), updatedAt: task.updatedAt.toISOString() }, jobId: created.jobId };
}

export type HandMode = "take_over" | "watch";

/** Hands an Agents-tab thread to one of the account's nodes: it takes the thread's session over, or watches its turn at work and reports. */
export async function handThreadToNode(
  app: FastifyInstance,
  accountId: string,
  threadId: string,
  input: { nodeId: string; mode: HandMode; note?: string | null },
): Promise<{ nodeId: string; roomId: string; href: string; sessionId: string; watching: string | null }> {
  const prisma = app.prisma;
  const thread = await prisma.task.findFirst({ where: { id: threadId, userId: accountId, deletedAt: null, sourceRef: { startsWith: CODE_THREAD_PREFIX } }, select: { id: true, title: true } });
  if (!thread) throw fail(404, "That thread is gone.");
  const node = await prisma.nodeAgent.findFirst({ where: { id: input.nodeId, userId: accountId, parentNodeId: null } });
  if (!node) throw fail(404, "That node is not one of yours.");
  if (node.status !== "active") throw fail(409, `@${node.slug} is paused. Resume it in the Nodes tab first.`);
  const last = await prisma.workspaceJob.findFirst({ where: { userId: accountId, taskId: thread.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, status: true } });
  const session = last ? await resolveSession(prisma, scopeOf(accountId), last.id) : null;
  if (!last || !session) throw fail(409, "This thread has no agent session yet. Send it a message first.");
  const ownerId = (await sessionOwners(prisma, accountId, [session.id])).get(session.id) ?? null;
  const room = await dmOf(prisma, node);
  const href = `/nodes/r/${encodeURIComponent(room.id)}`;
  const note = input.note?.trim() ? truncateText(input.note.trim(), 2000) : null;
  const named = `“${thread.title.replace(/[“”]/g, "")}”`;
  if (input.mode === "watch") {
    if (ownerId && ownerId !== node.id) throw fail(409, "Another of your nodes manages this thread's session. Hand it over to that node's chat instead.");
    if (!GOING.has(last.status)) throw fail(409, "Nothing is running in this thread to watch. Send it a message first.");
    await prisma.nodeWatch.upsert({
      where: { nodeId_jobId: { nodeId: node.id, jobId: last.id } },
      create: { userId: accountId, nodeId: node.id, taskId: thread.id, jobId: last.id, sessionId: session.id, note },
      update: { note, reportedAt: null },
    });
    await recordSessionEvent(prisma, { userId: accountId, nodeId: node.id, sessionId: session.id, jobId: last.id, action: "watch", actor: "owner", via: "agents", detail: { title: thread.title, threadId: thread.id, ...(note ? { note } : {}) } });
    await postMessage(prisma, { roomId: room.id, userId: accountId, authorKind: "system", kind: "status", body: `You asked @${node.slug} from the Agents tab to watch ${named} and report when its turn at work ends.`, data: { agentsHandOff: { mode: "watch", threadId: thread.id, sessionId: session.id, jobId: last.id } }, visibleTo: [accountId] });
    await appendLedger({ userId: accountId, actor: "me", action: "node.thread_watched", taskId: thread.id, payload: { nodeId: node.id, sessionId: session.id, jobId: last.id } });
    return { nodeId: node.id, roomId: room.id, href, sessionId: session.id, watching: last.id };
  }
  if (ownerId !== node.id) {
    const from = ownerId ? await prisma.nodeAgent.findUnique({ where: { id: ownerId }, select: { id: true, slug: true } }) : null;
    await moveSession(prisma, { accountId, sessionId: session.id, to: node, from, actor: "owner", via: "agents", ...(note ? { note } : {}) });
  }
  // Watching it no longer applies: the node manages the session now.
  await prisma.nodeWatch.updateMany({ where: { userId: accountId, sessionId: session.id, reportedAt: null }, data: { reportedAt: new Date() } });
  await postMessage(prisma, { roomId: room.id, userId: accountId, authorKind: "system", kind: "status", body: `You handed ${named} to @${node.slug} from the Agents tab: it manages that session now.`, data: { agentsHandOff: { mode: "take_over", threadId: thread.id, sessionId: session.id } }, visibleTo: [accountId] });
  const request: TurnRequest = {
    nodeId: node.id,
    roomId: room.id,
    reason: "handoff",
    triggerMessageId: null,
    operationId: `agents:${thread.id}:take_over:${Date.now()}`,
    note: [
      `Your owner handed you their Agents-tab thread ${named} from the Hub: its ${session.agentName} session in ${session.folder}${session.computer ? ` on ${session.computer}` : ""} is yours now. (Its session's id, for your tools only: ${session.id}.)`,
      GOING.has(last.status) ? "A turn is at work in it now; you hear when it ends." : `Its latest turn ${last.status === "succeeded" ? "finished" : last.status}.`,
      note ? `Their note: ${note}` : "They left no note: read what the session did (node_session_status) and tell them in one short message what you will do next; carry the work on only where it is clear what they want.",
    ].join("\n"),
  };
  await enqueueTurn(app, request);
  await appendLedger({ userId: accountId, actor: "me", action: "node.thread_handed_over", taskId: thread.id, payload: { nodeId: node.id, sessionId: session.id, from: ownerId } });
  return { nodeId: node.id, roomId: room.id, href, sessionId: session.id, watching: null };
}

/**
 * Wakes each node whose watched Agents-tab turn ended, once: the end is written to the outbox with the
 * watch's reportedAt, in one transaction, as a node run's end is (node/runs.ts).
 */
export async function pollWatches(app: FastifyInstance): Promise<void> {
  const prisma = app.prisma;
  const watches = await prisma.nodeWatch.findMany({ where: { reportedAt: null }, orderBy: { createdAt: "asc" }, take: 100 });
  if (!watches.length) return;
  const jobs = await prisma.workspaceJob.findMany({ where: { id: { in: watches.map((row) => row.jobId) } }, select: { id: true, status: true, summary: true, error: true, task: { select: { title: true } } } });
  const byId = new Map(jobs.map((job) => [job.id, job]));
  let woke = false;
  for (const watch of watches) {
    const job = byId.get(watch.jobId) ?? null;
    const status = job?.status ?? "cancelled";
    if (!ENDED.has(status)) continue;
    const node = await prisma.nodeAgent.findUnique({ where: { id: watch.nodeId } });
    const room = node ? await dmOf(prisma, node as NodeAgent).catch(() => null) : null;
    const title = (job?.task.title ?? "the thread").replace(/[“”]/g, "");
    const words = status === "succeeded" ? "finished" : status === "failed" ? "failed" : status === "interrupted" ? "was interrupted" : "was cancelled";
    const request: TurnRequest | null = node && room
      ? {
          nodeId: node.id,
          roomId: room.id,
          reason: "run",
          triggerMessageId: null,
          note: [
            `The Agents-tab turn your owner asked you to watch, in their thread “${title}”, ${words}. The session is theirs, not yours: never use it. (Its session's id, to read it only: ${watch.sessionId}.)`,
            job?.summary ? `Its summary: ${truncateText(job.summary, 3000)}` : "",
            job?.error ? `Error: ${truncateText(job.error, 800)}` : "",
            watch.note ? `Their note when they asked: ${watch.note}` : "",
            "Tell your owner in one short message: the outcome first, then what is next only if something is.",
          ].filter(Boolean).join("\n"),
        }
      : null;
    const operationId = `watch:${watch.id}:end`;
    const told = await prisma.$transaction(async (tx) => {
      const claimed = await tx.nodeWatch.updateMany({ where: { id: watch.id, reportedAt: null }, data: { reportedAt: new Date() } });
      if (claimed.count !== 1 || !request) return false;
      const payload = { request, status, summary: job?.summary ?? job?.error ?? null };
      await tx.nodeOutbox.upsert({ where: { operationId }, create: { operationId, missionId: null, kind: "wake", payload: payload as unknown as Prisma.InputJsonValue }, update: {} });
      return true;
    });
    woke ||= told;
  }
  if (woke) kickMissions(app);
}
