/**
 * Where the person is in Ensemble Node (docs/35 §8.6): which of its rooms they have open in front of them now. An
 * open room says so every 15 s while its page is visible or its phone screen is focused
 * (`POST /api/node/rooms/:id/watch {open}`), and `open: false` when it no longer is. An ask whose card is in a room
 * the owner watches waits in that chat before it goes to Needs me (workspace/ask-timers.ts).
 */
import type { NodeMessage, PrismaClient } from "@prisma/client";
import { WATCH_TTL_SECONDS } from "./code-watch.js";
import { nodeWebOrigin } from "./node-origin.js";
import { redis } from "./redis.js";

const key = (accountId: string, roomId: string) => `node:watch:${accountId}:${roomId}`;

/** Marks the room open for another while (`WATCH_TTL_SECONDS`). True when it was not open before. */
export async function watchRoom(accountId: string, roomId: string): Promise<boolean> {
  const before = await redis.get(key(accountId, roomId));
  await redis.set(key(accountId, roomId), "1", "EX", WATCH_TTL_SECONDS);
  return !before;
}

/** The room is no longer in front of the person. True when it was. */
export async function unwatchRoom(accountId: string, roomId: string): Promise<boolean> {
  return (await redis.del(key(accountId, roomId))) > 0;
}

/** True while the person has the room open on a screen. Never throws: without Redis nothing is watched. */
export async function watchingRoom(accountId: string, roomId: string | null | undefined): Promise<boolean> {
  if (!roomId) return false;
  try {
    return Boolean(await redis.get(key(accountId, roomId)));
  } catch {
    return false;
  }
}

/** Where a Node card opens on Ensemble Node's site, or null without one. */
export function nodeCardUrl(card: Pick<NodeMessage, "id" | "roomId">): string | null {
  const origin = nodeWebOrigin();
  return origin ? `${origin}/r/${card.roomId}#m-${card.id}` : null;
}

/** The pending cards of a decision in Node chats (a computer card, a run's question card), oldest first. */
export function decisionCards(prisma: Pick<PrismaClient, "nodeMessage">, row: { id: string; userId: string }): Promise<Array<Pick<NodeMessage, "id" | "roomId">>> {
  return prisma.nodeMessage.findMany({
    where: { userId: row.userId, kind: "approval", AND: [{ data: { path: ["decisionId"], equals: row.id } }, { data: { path: ["status"], equals: "pending" } }] },
    select: { id: true, roomId: true },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
}
