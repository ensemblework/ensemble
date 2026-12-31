"use client";

/**
 * The open conversation's work, shared between the chat (which has its messages and publishes the tree)
 * and the chat list (which shows it under that conversation, as ORCA nests sessions under a project).
 * Also which item is open in the work panel, so a row in the list and its line in the chat highlight
 * together. Browser memory only.
 */
import { useSyncExternalStore } from "react";
import { EMPTY_WORK, type RoomWork } from "@node/lib/work-tree";
import type { HelperThread } from "@node/lib/threads";

/** What the work panel shows: one card (a plan or a run, by message id), or the whole tree. */
export type WorkFocus = { roomId: string; messageId: string | null } | null;

export type PublishedWork = {
  roomId: string;
  work: RoomWork;
  helpers: Array<{ thread: HelperThread; working: boolean; messageId: string | null }>;
  actions: { open: (messageId: string | null) => void; ask: (messageId: string) => void; helper: (thread: HelperThread) => void };
};

type State = { published: PublishedWork | null; focus: WorkFocus };
let state: State = { published: null, focus: null };
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

const sameWork = (a: PublishedWork | null, b: PublishedWork | null) =>
  a === b || (a !== null && b !== null && a.roomId === b.roomId && JSON.stringify([a.work, a.helpers.map((row) => [row.thread.roomId, row.working, row.messageId, row.thread.count])]) === JSON.stringify([b.work, b.helpers.map((row) => [row.thread.roomId, row.working, row.messageId, row.thread.count])]));

export function publishWork(next: PublishedWork | null, roomId: string) {
  if (!next && state.published?.roomId !== roomId) return;
  if (sameWork(state.published, next)) {
    // The same tree: keep the latest actions without waking the list.
    if (next && state.published) state.published.actions = next.actions;
    return;
  }
  state = { ...state, published: next };
  emit();
}

export function focusWork(focus: WorkFocus) {
  if (focus?.roomId === state.focus?.roomId && focus?.messageId === state.focus?.messageId) return;
  state = { ...state, focus };
  emit();
}

export function usePublishedWork(roomId: string | null): PublishedWork | null {
  const published = useSyncExternalStore(subscribe, () => state.published, () => null);
  return roomId && published?.roomId === roomId ? published : null;
}

export function useWorkFocus(roomId: string | null): WorkFocus {
  const focus = useSyncExternalStore(subscribe, () => state.focus, () => null);
  return roomId && focus?.roomId === roomId ? focus : null;
}

export { EMPTY_WORK };
