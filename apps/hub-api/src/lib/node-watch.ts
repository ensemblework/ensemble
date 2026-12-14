/**
 * Where the person is in Ensemble Node (docs/35 §8.6): which of its rooms they have open in front of them now, per
 * screen. An open room says so every 15 s while its page is visible or its phone screen is focused
 * (`POST /api/node/rooms/:id/watch {open, client}`), and `open: false` when it no longer is. Each screen (`client`, a
 * browser window or an app launch) has its own mark `node:watch:<account>:<room>:<client>` (40 s, listed in
 * `node:watch-clients:<account>:<room>`), so one closing never clears another's. An ask whose card is in a room the
 * owner has open on any screen holds its urgent alert there (it is in Needs me at once, workspace/ask-timers.ts).
 */
import type { NodeMessage, PrismaClient } from "@prisma/client";
import { DEFAULT_CLIENT, markPlace, placeOpen, type PlaceMarks } from "./code-watch.js";
import { nodeWebOrigin } from "./node-origin.js";

const roomMarks = (accountId: string, roomId: string): PlaceMarks => ({ mark: (client) => `node:watch:${accountId}:${roomId}:${client}`, clients: `node:watch-clients:${accountId}:${roomId}` });

/** Marks the room open on this screen for another while. True when it was not open on any screen before. */
export async function watchRoom(accountId: string, roomId: string, client = DEFAULT_CLIENT): Promise<boolean> {
  return markPlace(roomMarks(accountId, roomId), client, true);
}

/** The room is no longer in front of the person on this screen; other screens' marks stay. True when this screen had it open. */
export async function unwatchRoom(accountId: string, roomId: string, client = DEFAULT_CLIENT): Promise<boolean> {
  return markPlace(roomMarks(accountId, roomId), client, false);
}

/** True while the person has the room open on any screen. Never throws: without Redis nothing is watched. */
export async function watchingRoom(accountId: string, roomId: string | null | undefined): Promise<boolean> {
  if (!roomId) return false;
  return placeOpen(roomMarks(accountId, roomId));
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
