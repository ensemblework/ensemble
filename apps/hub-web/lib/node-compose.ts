/**
 * Ask a node about a record (docs/35 §9): the Hub opens the chat the person picked in the Nodes tab and has Ensemble
 * Node start a draft there with the record linked (`compose` over the bridge, lib/node-bridge.ts). The draft waits here
 * until the frame shows that chat; `components/nodes/node-frame-host.tsx` sends it then. Nothing is sent to a node:
 * the person reads the draft, adds to it and sends it themselves.
 */
import { refLink } from "@ensemble/shared-types";
import { NODES_PATH, nodePath } from "./node-bridge";

/** What a node can be asked about. The board is the space's own Board, which has no `ensemble://` link. */
export type AskSubject = { kind: "task" | "page" | "file" | "meeting" | "board"; id: string; title: string };
/** A draft asked for but not yet shown waits this long: a chat that never opens does not get it later. */
export const COMPOSE_TTL_MS = 60_000;
/** The longest draft the bridge carries (Node's own limit is the same). */
export const MAX_COMPOSE = 4_000;

/** The draft's first words: the record as a link the node can open, and room for the question after it. */
export function composeText(subject: AskSubject): string {
  const title = subject.title.replace(/\s+/g, " ").trim() || "Untitled";
  if (subject.kind === "board") return `About my board in Ensemble, ${title}: `.slice(0, MAX_COMPOSE);
  return `About ${refLink({ kind: subject.kind, id: subject.id, label: title })}: `.slice(0, MAX_COMPOSE);
}

/** A Node chat's address in the Hub. */
export const chatHref = (roomId: string): string => `${NODES_PATH}/r/${encodeURIComponent(roomId)}`;

type Pending = { roomId: string; text: string; at: number };
let pending: Pending | null = null;
const listeners = new Set<() => void>();

/** Starts a draft in `roomId` the next time the frame shows that chat. A newer ask replaces an older one. */
export function requestCompose(roomId: string, text: string, now = Date.now()): void {
  pending = { roomId, text: text.slice(0, MAX_COMPOSE), at: now };
  for (const listener of listeners) listener();
}

/** The chat a Node page shows (`/r/<room>…`), or null. */
export function chatOf(guestPath: string): string | null {
  const path = nodePath(guestPath);
  const match = path ? /^\/r\/([^/?#]+)/.exec(path) : null;
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/** The draft waiting for the chat this Node page shows, taken so it is sent once; null when none is due there. */
export function takeCompose(guestPath: string, now = Date.now()): { roomId: string; text: string } | null {
  if (!pending) return null;
  if (now - pending.at > COMPOSE_TTL_MS) {
    pending = null;
    return null;
  }
  if (chatOf(guestPath) !== pending.roomId) return null;
  const { roomId, text } = pending;
  pending = null;
  return { roomId, text };
}

/** Runs `listener` when a draft is asked for; returns the unsubscribe. */
export function onCompose(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tests only: forget any waiting draft. */
export function resetCompose(): void {
  pending = null;
}
