/**
 * What the Hub shows of Ensemble Node outside its Nodes tab. The shelf item (`GET /api/node/shelf`, docs/35
 * §9): the account's top three nodes' faces, how many things wait for its owner and how many nodes are at
 * work, and where Node's website is; a few indexed reads, cached by the Hub for 30 seconds and read again on
 * `activity.changed`. And which of the top bar's agent tasks a node started (`nodeJobs`).
 */
import type { PrismaClient } from "@prisma/client";
import { nodeWebOrigin } from "../lib/node-origin.js";

/** How many faces the shelf stacks. */
export const SHELF_FACES = 3;

/** Run states that mean a node's session is at work on a computer. */
const AT_WORK = new Set(["claimed", "running"]);
/** A run not over yet, as the poller last saw it (node/runs.ts); its job says where it is now. */
export const RUNS_UNDER_WAY = ["queued", "claimed", "running", "stopping", "waiting_approval"];
/** How many runs under way the shelf and Node's sidebar (`GET /api/node/activity`) read: both count from the same set. */
export const UNDER_WAY_LIMIT = 100;

export type ShelfNode = { id: string; name: string; avatar: unknown; paused: boolean };
export type NodeShelf = { nodeUrl: string | null; nodes: ShelfNode[]; total: number; needsYou: number; working: number };

type Ranked = { createdAt: Date; spoke: Date | null; turned: Date | null };
const time = (date: Date | null) => date?.getTime() ?? Number.NEGATIVE_INFINITY;

/** Most recent DM message first, then the latest turn, then the nodes made first. */
export function shelfOrder(a: Ranked, b: Ranked): number {
  return time(b.spoke) - time(a.spoke) || time(b.turned) - time(a.turned) || a.createdAt.getTime() - b.createdAt.getTime();
}

/**
 * Open cards for the owner plus runs waiting on the owner's answer that have no card of their own, the
 * same count as Node's sidebar (`waitingRooms` on the website, from `GET /api/node/activity`).
 */
export function needsYouCount(cards: ReadonlyArray<{ data: unknown }>, waitingJobIds: readonly string[]): number {
  const asking = new Set<string>();
  for (const card of cards) {
    const data = card.data as { type?: unknown; jobId?: unknown } | null;
    if (data?.type === "run_decision" && typeof data.jobId === "string") asking.add(data.jobId);
  }
  return cards.length + waitingJobIds.filter((jobId) => !asking.has(jobId)).length;
}

/** `pending`: the owner's pending approval cards, as `GET /api/node/activity` lists them; read only when the account has nodes. */
export async function nodeShelf(prisma: PrismaClient, accountId: string, pending: () => Promise<ReadonlyArray<{ data: unknown }>>): Promise<NodeShelf> {
  // Helpers too: a helper at work is its node at work.
  const all = await prisma.nodeAgent.findMany({ where: { userId: accountId }, select: { id: true, name: true, avatar: true, status: true, createdAt: true, parentNodeId: true } });
  const nodes = all.filter((node) => !node.parentNodeId);
  // Most accounts have no nodes: nothing else to read.
  if (!nodes.length) return { nodeUrl: nodeWebOrigin(), nodes: [], total: 0, needsYou: 0, working: 0 };
  const ids = nodes.map((node) => node.id);
  const [cards, runs, busyTurns, dms] = await Promise.all([
    pending(),
    prisma.nodeRun.findMany({ where: { userId: accountId, status: { in: RUNS_UNDER_WAY } }, select: { jobId: true, nodeId: true, status: true }, orderBy: { createdAt: "desc" }, take: UNDER_WAY_LIMIT }),
    prisma.nodeTurn.findMany({ where: { userId: accountId, status: "running" }, select: { nodeId: true }, take: 100 }),
    prisma.nodeRoomMember.findMany({ where: { nodeId: { in: ids }, room: { kind: "dm", userId: accountId, archivedAt: null } }, select: { nodeId: true, room: { select: { lastMessageAt: true } } } }),
  ]);
  // The poller's copy of a run's state lags its job by a few seconds: the job's own state, read by id, is what the
  // Hub's activity event just said (a run that ended is no longer at work).
  const spoke = new Map<string, Date | null>();
  for (const row of dms) if (row.nodeId && time(row.room.lastMessageAt) > time(spoke.get(row.nodeId) ?? null)) spoke.set(row.nodeId, row.room.lastMessageAt);
  // A node whose DM has no message yet falls back to its latest turn: only those are read, so this is usually skipped.
  const quiet = ids.filter((id) => !spoke.has(id));
  const [jobs, turns] = await Promise.all([
    runs.length ? prisma.workspaceJob.findMany({ where: { id: { in: runs.map((run) => run.jobId) } }, select: { id: true, status: true } }) : [],
    quiet.length ? prisma.nodeTurn.groupBy({ by: ["nodeId"], where: { nodeId: { in: quiet } }, _max: { createdAt: true } }) : [],
  ]);
  const live = new Map(jobs.map((job) => [job.id, job.status]));
  const now = runs.map((run) => ({ ...run, status: live.get(run.jobId) ?? run.status }));
  const waiting = now.filter((run) => run.status === "waiting_approval");
  const busyRuns = now.filter((run) => AT_WORK.has(run.status));
  const turned = new Map(turns.map((row) => [row.nodeId, row._max.createdAt]));
  const top = nodes
    .map((node) => ({ node, createdAt: node.createdAt, spoke: spoke.get(node.id) ?? null, turned: turned.get(node.id) ?? null }))
    .sort(shelfOrder)
    .slice(0, SHELF_FACES)
    .map(({ node }) => ({ id: node.id, name: node.name, avatar: node.avatar, paused: node.status === "paused" }));
  const parentOf = new Map(all.map((node) => [node.id, node.parentNodeId ?? node.id]));
  const working = new Set([...busyRuns, ...busyTurns].map((row) => parentOf.get(row.nodeId)).filter((id): id is string => Boolean(id))).size;
  return { nodeUrl: nodeWebOrigin(), nodes: top, total: nodes.length, needsYou: needsYouCount(cards, waiting.map((row) => row.jobId)), working };
}

/** A run a node of the account started, for the top bar's row: the node's face and the chat it opens in the Nodes tab. */
export type NodeJob = { node: ShelfNode; href: string };

/** Which of these jobs the account's own nodes started (one read by the unique `job_id`, one for the nodes). */
export async function nodeJobs(prisma: PrismaClient, accountId: string, jobIds: readonly string[]): Promise<Map<string, NodeJob>> {
  if (!jobIds.length) return new Map();
  const runs = await prisma.nodeRun.findMany({ where: { jobId: { in: [...jobIds] }, userId: accountId }, select: { jobId: true, nodeId: true, roomId: true } });
  if (!runs.length) return new Map();
  const nodes = await prisma.nodeAgent.findMany({ where: { id: { in: runs.map((run) => run.nodeId) }, userId: accountId }, select: { id: true, name: true, avatar: true, status: true } });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const found = new Map<string, NodeJob>();
  for (const run of runs) {
    const node = byId.get(run.nodeId);
    if (node) found.set(run.jobId, { node: { id: node.id, name: node.name, avatar: node.avatar, paused: node.status === "paused" }, href: `/nodes/r/${encodeURIComponent(run.roomId)}` });
  }
  return found;
}

/** One of the account's Node conversations, for the Hub's Ask a node picker, Search and jump, and chat links. */
export type NodeChat = { roomId: string; kind: "dm" | "crew" | "room"; title: string; lastMessageAt: string | null; node: (ShelfNode & { slug: string }) | null };
export type NodeChats = { chats: NodeChat[]; requests: Array<{ id: string; roomId: string }> };

/** How many conversations the Hub lists; the newest first. */
export const CHATS_LIMIT = 300;
const CHAT_KINDS = ["dm", "crew", "room"];
/** Room requests still to be answered: a room request's proposal on Today opens its room. */
const OPEN_REQUESTS = ["open", "awaiting_owner"];

/**
 * The account's conversations in Ensemble Node (`GET /api/node/chats`): its nodes' direct chats with each node's face,
 * its crews and rooms with people, newest first, without helpers' task rooms; and the rooms of room requests to or
 * from it that are still open. Three reads and no counts, so the Hub can ask for it whenever a picker opens.
 */
export async function nodeChats(prisma: PrismaClient, accountId: string): Promise<NodeChats> {
  const memberships = await prisma.nodeRoomMember.findMany({
    where: { userId: accountId, nodeId: null, room: { archivedAt: null, kind: { in: CHAT_KINDS } } },
    select: { room: { select: { id: true, kind: true, title: true, lastMessageAt: true, createdAt: true } } },
    orderBy: { room: { lastMessageAt: { sort: "desc", nulls: "last" } } },
    take: CHATS_LIMIT,
  });
  if (!memberships.length) return { chats: [], requests: [] };
  const roomIds = memberships.map((row) => row.room.id);
  const dms = memberships.filter((row) => row.room.kind === "dm").map((row) => row.room.id);
  const [faces, requests] = await Promise.all([
    dms.length
      ? prisma.nodeRoomMember.findMany({ where: { roomId: { in: dms }, node: { userId: accountId, parentNodeId: null } }, select: { roomId: true, node: { select: { id: true, slug: true, name: true, avatar: true, status: true } } } })
      : [],
    prisma.nodePeerRequest.findMany({ where: { roomId: { in: roomIds }, status: { in: OPEN_REQUESTS }, OR: [{ toAccountId: accountId }, { fromAccountId: accountId }] }, select: { id: true, roomId: true }, take: 100 }),
  ]);
  const faceOf = new Map(faces.filter((row) => row.node).map((row) => [row.roomId, row.node!]));
  const chats = memberships.flatMap(({ room }): NodeChat[] => {
    const node = room.kind === "dm" ? faceOf.get(room.id) : undefined;
    // A direct chat with another person's node, or with none any more, is not one of mine to ask.
    if (room.kind === "dm" && !node) return [];
    return [{
      roomId: room.id,
      kind: room.kind as NodeChat["kind"],
      title: node?.name ?? room.title,
      lastMessageAt: room.lastMessageAt?.toISOString() ?? null,
      node: node ? { id: node.id, slug: node.slug, name: node.name, avatar: node.avatar, paused: node.status === "paused" } : null,
    }];
  });
  return { chats, requests };
}
