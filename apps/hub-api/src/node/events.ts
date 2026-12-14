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

/**
 * A Node event stream. As it opens it gets `node.statuses`: who is thinking or waiting now (`statusSnapshot`), so a
 * page that reconnects, or opens while a node works, shows that node working at once instead of nothing until
 * the node's next event (the stream replays nothing it missed).
 */
export async function nodeEventStream(request: FastifyRequest, reply: FastifyReply, accountId: string): Promise<void> {
  await sseHandler(request, reply, nodeChannel(accountId), { accountId, owner: true });
  const socket = reply.raw;
  if (socket.destroyed || socket.writableEnded) return;
  try {
    socket.write(`event: node.statuses\ndata: ${JSON.stringify({ statuses: statusSnapshot(accountId) })}\n\n`);
  } catch {
    // The page already hung up.
  }
}

export type NodeStatusRow = { roomId: string; nodeId: string; state: "thinking" | "waiting"; private?: boolean; threadRootId?: string | null; cardId?: string | null };

/** How long a status is kept without a newer one: a turn that never said it ended does not show working forever. */
const STATUS_TTL_MS = 6 * 60 * 60 * 1000;
/** Per Node channel, each room and node's last `node.status` that was not idle, with when it was said. */
const statuses = new Map<string, Map<string, NodeStatusRow & { at: number }>>();
let remembering = false;

/**
 * Remembers every `node.status` written in this process, per channel: thinking and waiting are kept, anything else
 * (idle) forgets that room and node. It reads the frames as written, so it holds exactly what an open page heard.
 */
export function rememberStatuses(): void {
  if (remembering) return;
  remembering = true;
  sseHub.onFrame(({ userId, frame }) => {
    if (frame.event !== "node.status" || frame.to || !userId.startsWith("node:")) return;
    const data = frame.data as { roomId?: unknown; nodeId?: unknown; state?: unknown; private?: unknown; threadRootId?: unknown; cardId?: unknown } | null;
    if (!data || typeof data.roomId !== "string" || typeof data.nodeId !== "string") return;
    const key = `${data.roomId}:${data.nodeId}`;
    let rows = statuses.get(userId);
    if (data.state === "thinking" || data.state === "waiting") {
      if (!rows) statuses.set(userId, (rows = new Map()));
      rows.set(key, {
        roomId: data.roomId,
        nodeId: data.nodeId,
        state: data.state,
        ...(typeof data.private === "boolean" ? { private: data.private } : {}),
        ...(typeof data.threadRootId === "string" ? { threadRootId: data.threadRootId } : {}),
        ...(typeof data.cardId === "string" ? { cardId: data.cardId } : {}),
        at: Date.now(),
      });
      return;
    }
    rows?.delete(key);
    if (rows && !rows.size) statuses.delete(userId);
  });
}

/** Who is thinking or waiting now for this account, as its Node stream last heard; stale rows are dropped. */
export function statusSnapshot(accountId: string, now = Date.now()): NodeStatusRow[] {
  const channel = nodeChannel(accountId);
  const rows = statuses.get(channel);
  if (!rows) return [];
  const out: NodeStatusRow[] = [];
  for (const [key, { at, ...row }] of rows) {
    if (now - at > STATUS_TTL_MS) rows.delete(key);
    else out.push(row);
  }
  if (!rows.size) statuses.delete(channel);
  return out;
}

/** Needs me changes on the person's own channel: run approvals and agents' questions. */
const NEEDS_EVENTS = new Set(["decision", "approval"]);
let mirroring = false;

/**
 * Needs me changes reach the person's Node stream too, as `node.needs` with no content (Node
 * re-reads its lists), so its badge and cards update at once instead of on the next poll.
 */
export function mirrorNeedsMe(): void {
  if (mirroring) return;
  mirroring = true;
  sseHub.onFrame(({ userId, frame }) => {
    if (!NEEDS_EVENTS.has(frame.event) || userId.startsWith("node:") || frame.to) return;
    sseHub.publish(nodeChannel(userId), { event: "node.needs", data: { kind: frame.event } });
  });
}
