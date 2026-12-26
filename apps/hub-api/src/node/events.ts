/**
 * Live frames for Ensemble Node. Each account has its own channel (`node:<account>`), separate
 * from the space stream, so a frame reaches exactly the people a message is visible to.
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import { sseHandler, sseHub } from "../lib/sse.js";

export const nodeChannel = (accountId: string): string => `node:${accountId}`;

export function publishTo(accountIds: Iterable<string>, event: string, data: unknown): void {
  for (const accountId of new Set(accountIds)) sseHub.publish(nodeChannel(accountId), { event, data });
}

/** Which of the remembered statuses still stand: their turn (or, without one, their node in that room) runs now. */
export type RunningCheck = { turn: (turnId: string) => boolean; node: (nodeId: string, roomId: string) => boolean };

/**
 * A Node event stream. As it opens it gets `node.statuses`: who is thinking or waiting now (`statusSnapshot`), so a
 * page that reconnects, or opens while a node works, shows that node working at once instead of nothing until
 * the node's next event (the stream replays nothing it missed). `running` keeps only turns that still run.
 */
export async function nodeEventStream(request: FastifyRequest, reply: FastifyReply, accountId: string, running?: RunningCheck): Promise<void> {
  await sseHandler(request, reply, nodeChannel(accountId), { accountId, owner: true });
  const socket = reply.raw;
  if (socket.destroyed || socket.writableEnded) return;
  try {
    socket.write(`event: node.statuses\ndata: ${JSON.stringify({ statuses: statusSnapshot(accountId, { running }) })}\n\n`);
  } catch {
    // The page already hung up.
  }
}

export type NodeStatusRow = { roomId: string; nodeId: string; state: "thinking" | "waiting"; private?: boolean; threadRootId?: string | null; cardId?: string | null };
type Remembered = NodeStatusRow & { turnId: string | null; at: number };

/** How long a status is kept without a newer one, at most (a turn that never said it ended is also dropped once it stops running). */
const STATUS_TTL_MS = 6 * 60 * 60 * 1000;
/** How often old statuses are swept from memory, for people who never open a stream again. */
const SWEEP_MS = 10 * 60 * 1000;
/** Per Node channel, the last `node.status` of each turn that was not idle (keyed `room:node:turn`, `-` for none). */
const statuses = new Map<string, Map<string, Remembered>>();
let remembering = false;
let swept = Date.now();

function sweep(now: number): void {
  swept = now;
  for (const [channel, rows] of statuses) {
    for (const [key, row] of rows) if (now - row.at > STATUS_TTL_MS) rows.delete(key);
    if (!rows.size) statuses.delete(channel);
  }
}

/**
 * Remembers every `node.status` written in this process, per channel and turn: thinking and waiting are kept; idle
 * forgets that turn (and a status said without a turn, as a task's grace says it), or, without a turn, the node in
 * that room. It reads the frames as written, so it holds what an open page heard.
 */
export function rememberStatuses(): void {
  if (remembering) return;
  remembering = true;
  sseHub.onFrame(({ userId, frame }) => {
    if (frame.event !== "node.status" || frame.to || !userId.startsWith("node:")) return;
    const data = frame.data as { roomId?: unknown; nodeId?: unknown; state?: unknown; private?: unknown; threadRootId?: unknown; cardId?: unknown; turnId?: unknown } | null;
    if (!data || typeof data.roomId !== "string" || typeof data.nodeId !== "string") return;
    const now = Date.now();
    if (now - swept > SWEEP_MS) sweep(now);
    const turnId = typeof data.turnId === "string" ? data.turnId : null;
    const base = `${data.roomId}:${data.nodeId}:`;
    let rows = statuses.get(userId);
    if (data.state === "thinking" || data.state === "waiting") {
      if (!rows) statuses.set(userId, (rows = new Map()));
      rows.set(base + (turnId ?? "-"), {
        roomId: data.roomId,
        nodeId: data.nodeId,
        state: data.state,
        ...(typeof data.private === "boolean" ? { private: data.private } : {}),
        ...(typeof data.threadRootId === "string" ? { threadRootId: data.threadRootId } : {}),
        ...(typeof data.cardId === "string" ? { cardId: data.cardId } : {}),
        turnId,
        at: now,
      });
      return;
    }
    if (!rows) return;
    if (turnId) {
      rows.delete(base + turnId);
      rows.delete(`${base}-`);
    } else for (const key of [...rows.keys()]) if (key.startsWith(base)) rows.delete(key);
    if (!rows.size) statuses.delete(userId);
  });
}

/**
 * Who is thinking or waiting now for this account, one row per room and node (waiting wins over thinking): what its
 * Node stream last heard, kept only while that turn (or that node in that room) still runs per `running`, and
 * never older than the TTL.
 */
export function statusSnapshot(accountId: string, options: { now?: number; running?: RunningCheck } = {}): NodeStatusRow[] {
  const now = options.now ?? Date.now();
  const channel = nodeChannel(accountId);
  const rows = statuses.get(channel);
  if (!rows) return [];
  const out = new Map<string, NodeStatusRow>();
  for (const [key, { at, turnId, ...row }] of rows) {
    const stale = now - at > STATUS_TTL_MS;
    const stopped = options.running ? !(turnId ? options.running.turn(turnId) : options.running.node(row.nodeId, row.roomId)) : false;
    if (stale || stopped) {
      rows.delete(key);
      continue;
    }
    const one = `${row.roomId}:${row.nodeId}`;
    if (!out.has(one) || row.state === "waiting") out.set(one, row);
  }
  if (!rows.size) statuses.delete(channel);
  return [...out.values()];
}

/** Needs me changes on the person's own channel: run approvals and agents' questions. */
const NEEDS_EVENTS = new Set(["decision", "approval"]);
let mirroring = false;

/**
 * Needs me changes reach the person's Node stream too, as `node.needs` with no content but the id it is about (a
 * decision's id, or a node card's), when there is one: Node re-reads its lists and that card, so its badge and cards
 * update at once instead of on the next poll.
 */
export function mirrorNeedsMe(): void {
  if (mirroring) return;
  mirroring = true;
  sseHub.onFrame(({ userId, frame }) => {
    if (userId.startsWith("node:") || frame.to) return;
    // A request or question written with no event of its own (lib/live-writes.ts) moves Needs me too.
    if (frame.event === "changed") {
      const models = (frame.data as { models?: unknown } | null)?.models;
      const kind = Array.isArray(models) ? (models.includes("agentDecision") ? "decision" : models.includes("approval") ? "approval" : null) : null;
      if (kind) sseHub.publish(nodeChannel(userId), { event: "node.needs", data: { kind } });
      return;
    }
    if (!NEEDS_EVENTS.has(frame.event)) return;
    const id = (frame.data as { id?: unknown } | null)?.id;
    sseHub.publish(nodeChannel(userId), { event: "node.needs", data: { kind: frame.event, ...(typeof id === "string" ? { id } : {}) } });
  });
}
