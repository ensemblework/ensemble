/**
 * A draft the Hub asked for (`compose` over the bridge, lib/embed.ts): Ask a node in Ensemble opens one of my chats
 * with the record linked in the composer. It waits here until that chat's view takes it, so a chat that is still
 * loading gets it too; it never sends anything. Pure apart from the module's own state, tested.
 */

/** A draft that no chat took this long is dropped: a chat opened much later does not get it. */
export const COMPOSE_TTL_MS = 60_000;

type Pending = { roomId: string; text: string; at: number };
let pending: Pending | null = null;
const listeners = new Set<() => void>();

/** Keeps the draft for `roomId` (a newer one replaces it) and tells the open chat views. */
export function offerCompose(roomId: string, text: string, now = Date.now()): void {
  pending = { roomId, text, at: now };
  for (const listener of listeners) listener();
}

/** The draft waiting for `roomId`, taken so it fills the composer once; null when there is none for it. */
export function takeCompose(roomId: string, now = Date.now()): string | null {
  if (!pending) return null;
  if (now - pending.at > COMPOSE_TTL_MS) {
    pending = null;
    return null;
  }
  if (pending.roomId !== roomId) return null;
  const { text } = pending;
  pending = null;
  return text;
}

/** Runs `listener` when a draft arrives; returns the unsubscribe. */
export function onCompose(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tests only. */
export function resetCompose(): void {
  pending = null;
}
