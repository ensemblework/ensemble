"use client";

/**
 * What nodes are doing right now, from the event stream: who is thinking in which room, the reply
 * being written (owner only) and the tools it is using. Not stored; a reload starts empty.
 *
 * A reply its owner waits for shows at once (`expect`): the node's working row appears the moment a message
 * is sent, before the stream says the node started, and stays until it does (or answers).
 *
 * Reply text arrives a few characters at a time. Deltas are buffered and applied once per frame,
 * and only the room they belong to re-renders; the busy list (sidebar, start page) re-renders only
 * when a node starts or stops thinking, never for text.
 */
import { useSyncExternalStore } from "react";
import type { EntityRef } from "./entity-text";

export type LiveCall = { name: string; state?: string; summary?: string; refs?: EntityRef[] };
/**
 * `refs`: the records the turn showed the model, so the text being written shows titles, not ids.
 * `private`: the reply is for its owner's My crew in a room with other people (the stream says so).
 * `waiting`: the node's call waits for its owner's answer on a card (`cardId`, when the stream names it).
 */
/** `since`: when it started this turn, for the activity line's time. `steps`: calls this reply made so far (only the last few are kept in `tools`). */
export type LiveNode = { thinking: boolean; text: string; tools: LiveCall[]; posted?: boolean; note?: string | null; refs?: EntityRef[]; showIds?: boolean; private?: boolean; waiting?: { cardId: string | null } | null; since?: number; steps?: number };
export type LiveRow = { nodeId: string } & LiveNode;

const state = new Map<string, LiveNode>();
const roomListeners = new Map<string, Set<() => void>>();
const busyListeners = new Set<() => void>();
/** Each room's rows as last read, kept until the room changes so React sees the same array. */
const roomRows = new Map<string, LiveRow[]>();
let busy: Set<string> = new Set();

const key = (roomId: string, nodeId: string) => `${roomId}:${nodeId}`;
const EMPTY: LiveRow[] = [];

/**
 * A reply this window waits for, one per room: set the moment its owner sends, so the node's working row
 * shows at once (the API reads the room, its settings and its board before it says the node is thinking).
 * It ends when the node starts (thinking, a frame, waiting on a card), when it or Ensemble posts here, when
 * the send fails or is stopped, or after `EXPECT_MS` with no sign at all. `busyAtSend`: the node was
 * already working here, so its next message may answer the earlier ask: only its next start, or a message
 * that answers this one, ends the wait (and its going quiet leaves `EXPECT_GRACE_MS` for the next turn).
 */
export type Expecting = { nodeId: string; clientId: string; private: boolean; since: number; busyAtSend: boolean; messageId: string | null };
export const EXPECT_MS = 3 * 60_000;
export const EXPECT_GRACE_MS = 20_000;
const expecting = new Map<string, Expecting>();
const expiry = new Map<string, ReturnType<typeof setTimeout>>();

function notifyRoom(roomId: string) {
  for (const listener of roomListeners.get(roomId) ?? []) listener();
}

function setExpecting(roomId: string, next: Expecting | null, wait = EXPECT_MS) {
  busyDirty = true;
  schedule();
  const timer = expiry.get(roomId);
  if (timer) clearTimeout(timer);
  expiry.delete(roomId);
  if (next) {
    expecting.set(roomId, next);
    const ends = setTimeout(() => {
      // The same message's wait (`sent` adds its id to a copy), not a newer one's.
      if (expecting.get(roomId)?.clientId !== next.clientId) return;
      expiry.delete(roomId);
      expecting.delete(roomId);
      busyDirty = true;
      schedule();
      notifyRoom(roomId);
    }, wait);
    (ends as { unref?: () => void }).unref?.();
    expiry.set(roomId, ends);
  } else if (!expecting.delete(roomId)) return;
  notifyRoom(roomId);
}

/**
 * The node waited for started or posted here (`nodeId`; null: Ensemble's own line about the room): the wait
 * ends, unless it was already working when the message went and this is not the answer (see `Expecting`).
 * Another node (someone else's, or another of mine) never ends it.
 */
function started(roomId: string, nodeId: string | null, answers: boolean) {
  const current = expecting.get(roomId);
  if (!current || (nodeId !== null && nodeId !== current.nodeId)) return;
  if (answers || !current.busyAtSend) setExpecting(roomId, null);
}

const pendingText = new Map<string, string>();
const dirtyRooms = new Set<string>();
let busyDirty = false;
let scheduled: ReturnType<typeof setTimeout> | number | null = null;

function frame(run: () => void) {
  if (typeof requestAnimationFrame === "function") return requestAnimationFrame(run);
  return setTimeout(run, 16);
}

/** Busy: thinking, or answering a message just sent (the chat list says "Working…" at once). */
function busyNow(): Set<string> {
  const next = new Set<string>();
  for (const [id, value] of state) if (value.thinking) next.add(id.slice(id.indexOf(":") + 1));
  for (const wait of expecting.values()) next.add(wait.nodeId);
  return next;
}

/** A node that starts thinking keeps when it started; one that stops forgets it. */
/** A node at work (thinking, or waiting on my answer) keeps when its turn started; one that stopped forgets it. */
function withSince(before: LiveNode | undefined, after: LiveNode): LiveNode {
  if (!after.thinking && !after.waiting) return after.since ? { ...after, since: undefined } : after;
  if (after.since) return after;
  return { ...after, since: (before?.thinking || before?.waiting) && before.since ? before.since : Date.now() };
}

/** Applies buffered text and tells the rooms (and the busy list) that changed. */
function flush() {
  scheduled = null;
  for (const [id, text] of pendingText) {
    const before = state.get(id);
    if (!before?.thinking) busyDirty = true;
    state.set(id, withSince(before, { ...(before ?? { tools: [] }), thinking: true, note: null, posted: false, text: (before?.text ?? "") + text }));
    dirtyRooms.add(id.slice(0, id.indexOf(":")));
  }
  pendingText.clear();
  const rooms = [...dirtyRooms];
  dirtyRooms.clear();
  for (const room of rooms) {
    roomRows.delete(room);
    for (const listener of roomListeners.get(room) ?? []) listener();
  }
  if (busyDirty) {
    busyDirty = false;
    const next = busyNow();
    if (next.size !== busy.size || [...next].some((id) => !busy.has(id))) {
      busy = next;
      for (const listener of busyListeners) listener();
    }
  }
}

function schedule() {
  scheduled ??= frame(flush);
}

/** A change other than text: buffered text for that node goes first, so nothing is reordered. */
function change(roomId: string, nodeId: string, next: (current: LiveNode | undefined) => LiveNode | null) {
  const id = key(roomId, nodeId);
  const wasThinking = Boolean(state.get(id)?.thinking);
  const text = pendingText.get(id);
  if (text !== undefined) {
    pendingText.delete(id);
    const current = state.get(id);
    state.set(id, withSince(current, { ...(current ?? { tools: [] }), thinking: true, note: null, posted: false, text: (current?.text ?? "") + text }));
  }
  const before = state.get(id);
  const changed = next(before);
  const after = changed ? withSince(before, changed) : null;
  if (!after) {
    if (text !== undefined) {
      if (!wasThinking) busyDirty = true;
      dirtyRooms.add(roomId);
      schedule();
    }
    return;
  }
  state.set(id, after);
  if (wasThinking !== after.thinking) busyDirty = true;
  dirtyRooms.add(roomId);
  schedule();
}

const placed = (isPrivate: boolean | undefined) => (typeof isPrivate === "boolean" ? { private: isPrivate } : {});

export const live = {
  /** Thinking, waiting for its owner's answer on a card (`waiting`), or done. */
  status(roomId: string, nodeId: string, thinking: boolean, isPrivate?: boolean, waiting?: { cardId: string | null } | null) {
    if (thinking || waiting) started(roomId, nodeId, true);
    else {
      // The turn that was working when the message went ended: the next one, for that message, starts within moments.
      const current = expecting.get(roomId);
      if (current?.busyAtSend && current.nodeId === nodeId) setExpecting(roomId, { ...current, busyAtSend: false }, EXPECT_GRACE_MS);
    }
    change(roomId, nodeId, (current) =>
      thinking
        ? { ...(current ?? { text: "", tools: [] }), thinking: true, waiting: null, posted: false, ...placed(isPrivate) }
        : waiting
          ? { ...(current ?? { text: "", tools: [] }), thinking: false, waiting, ...placed(isPrivate) }
          : { thinking: false, text: "", tools: [] },
    );
  },
  /** Which thread a reply being written is for, as each frame says: My crew (private) or the room's shared one. */
  place(roomId: string, nodeId: string, isPrivate: boolean) {
    started(roomId, nodeId, false);
    change(roomId, nodeId, (current) => (current?.private === isPrivate ? null : { ...(current ?? { text: "", tools: [] }), thinking: true, private: isPrivate }));
  },
  delta(roomId: string, nodeId: string, text: string) {
    started(roomId, nodeId, false);
    const id = key(roomId, nodeId);
    pendingText.set(id, (pendingText.get(id) ?? "") + text);
    schedule();
  },
  /** What the turn waits on, as the API says it ("Waiting for MacBook…"); its next call or words end it. */
  note(roomId: string, nodeId: string, text: string) {
    started(roomId, nodeId, false);
    change(roomId, nodeId, (current) => ({ ...(current ?? { text: "", tools: [] }), thinking: true, posted: false, note: text.trim() || null }));
  },
  tool(roomId: string, nodeId: string, call: LiveCall) {
    started(roomId, nodeId, false);
    // Only the last few calls show, but every call's records are kept for the text.
    change(roomId, nodeId, (current) => ({ ...(current ?? { text: "", tools: [] }), thinking: true, tools: [...(current?.tools ?? []), call].slice(-6), note: null, posted: false, steps: (current?.steps ?? 0) + 1, refs: [...(call.refs ?? []), ...(current?.refs ?? [])] }));
  },
  /**
   * A new message of the node's was posted (its reply, with its own steps row): the text and steps being shown go,
   * and `posted` hides the live row until the node does something new in the same turn.
   */
  posted(roomId: string, nodeId: string) {
    change(roomId, nodeId, (current) => (current ? { ...current, text: "", tools: [], steps: 0, refs: [], showIds: false, note: null, posted: true } : null));
  },
  /** The records this turn showed the model, sent before its text; `showIds` when someone asked for ids. */
  refs(roomId: string, nodeId: string, refs: EntityRef[], showIds: boolean) {
    started(roomId, nodeId, false);
    change(roomId, nodeId, (current) => ({ ...(current ?? { text: "", tools: [] }), thinking: true, refs: [...(current?.refs ?? []), ...refs], showIds }));
  },
  /**
   * Who is thinking or waiting now, as the API says when a stream opens (`node.statuses`): what this window
   * missed while its stream was down. Rows it does not name went quiet; the ones it names keep their text.
   */
  replace(rows: ReadonlyArray<{ roomId: string; nodeId: string; state: string; private?: boolean; cardId?: string | null }>) {
    const named = new Set(rows.map((row) => key(row.roomId, row.nodeId)));
    for (const [id, value] of [...state]) {
      if (named.has(id) || (!value.thinking && !value.waiting)) continue;
      const at = id.indexOf(":");
      change(id.slice(0, at), id.slice(at + 1), () => ({ thinking: false, text: "", tools: [] }));
    }
    for (const row of rows) {
      const current = state.get(key(row.roomId, row.nodeId));
      if (row.state === "thinking" && current?.thinking) continue;
      live.status(row.roomId, row.nodeId, row.state === "thinking", row.private, row.state === "waiting" ? { cardId: row.cardId ?? null } : null);
    }
  },
  /** Its owner sent a message here that this node should answer: its working row shows now. */
  expect(roomId: string, wait: { nodeId: string; clientId: string; private: boolean }, now = Date.now()) {
    setExpecting(roomId, { ...wait, since: now, busyAtSend: Boolean(state.get(key(roomId, wait.nodeId))?.thinking), messageId: null });
  },
  /** The message is in: its id, so the reply that answers it can be told apart. */
  sent(roomId: string, clientId: string, messageId: string) {
    const current = expecting.get(roomId);
    if (current?.clientId !== clientId || current.messageId === messageId) return;
    expecting.set(roomId, { ...current, messageId });
    notifyRoom(roomId);
  },
  /** No reply is coming for it (the send failed, the work was stopped); with `clientId`, only for that message. */
  unexpect(roomId: string, clientId?: string) {
    if (clientId && expecting.get(roomId)?.clientId !== clientId) return;
    setExpecting(roomId, null);
  },
  /** A message that was not a person's arrived here (`node.message`): a node's reply, or Ensemble's line about the room. */
  arrived(message: { roomId: string; authorKind: string; authorNodeId: string | null; rootMessageId: string | null }) {
    if (message.authorKind === "human") return;
    const current = expecting.get(message.roomId);
    if (!current) return;
    if (message.authorKind !== "node") return started(message.roomId, null, true);
    started(message.roomId, message.authorNodeId, current.messageId !== null && message.rootMessageId === current.messageId);
  },
  /** Applies everything buffered now (tests, and before a reader that cannot wait a frame). */
  flush() {
    if (scheduled !== null) {
      if (typeof cancelAnimationFrame === "function" && typeof scheduled === "number") cancelAnimationFrame(scheduled);
      else clearTimeout(scheduled as ReturnType<typeof setTimeout>);
    }
    flush();
  },
  /** Forgets everything (tests). */
  reset() {
    state.clear();
    pendingText.clear();
    dirtyRooms.clear();
    roomRows.clear();
    busy = new Set();
    busyDirty = false;
    for (const timer of expiry.values()) clearTimeout(timer);
    expiry.clear();
    expecting.clear();
  },
};

/** The reply this window waits for in a room; the same object until it changes. */
export function expectSnapshot(roomId: string): Expecting | null {
  return expecting.get(roomId) ?? null;
}

/**
 * Whether a room's messages already hold the reply to what it waits for (read again after the stream
 * missed it): a node's or Ensemble's message after the one sent, unless the node was busy when it went
 * and the message does not answer it.
 */
export function answeredIn(wait: Expecting, messages: ReadonlyArray<{ id: string; seq: number; authorKind: string; authorNodeId: string | null; rootMessageId: string | null; sending?: boolean }>): boolean {
  if (!wait.messageId) return false;
  const sent = messages.find((row) => row.id === wait.messageId);
  if (!sent) return false;
  return messages.some(
    (row) =>
      row.seq > sent.seq &&
      !row.sending &&
      (row.authorKind === "system" || (row.authorKind === "node" && row.authorNodeId === wait.nodeId && (!wait.busyAtSend || row.rootMessageId === wait.messageId))),
  );
}

/** The rows for one room, the same array until that room changes. */
export function roomSnapshot(roomId: string): LiveRow[] {
  const cached = roomRows.get(roomId);
  if (cached) return cached;
  const out: LiveRow[] = [];
  const prefix = `${roomId}:`;
  for (const [id, value] of state) {
    if (id.startsWith(prefix) && (value.thinking || value.text || value.waiting)) out.push({ nodeId: id.slice(prefix.length), ...value });
  }
  const rows = out.length ? out : EMPTY;
  roomRows.set(roomId, rows);
  return rows;
}

/** Node ids thinking anywhere, the same set until one starts or stops. */
export function busySnapshot(): Set<string> {
  return busy;
}

export function subscribeRoom(roomId: string, listener: () => void): () => void {
  let set = roomListeners.get(roomId);
  if (!set) roomListeners.set(roomId, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) roomListeners.delete(roomId);
  };
}

export function subscribeBusy(listener: () => void): () => void {
  busyListeners.add(listener);
  return () => busyListeners.delete(listener);
}

const NO_BUSY: Set<string> = new Set();

/** Nodes busy in a room, with what they are writing. */
export function useLiveRoom(roomId: string): LiveRow[] {
  return useSyncExternalStore(
    (listener) => subscribeRoom(roomId, listener),
    () => roomSnapshot(roomId),
    () => EMPTY,
  );
}

/** The reply this window waits for in a room, if any. */
export function useExpecting(roomId: string): Expecting | null {
  return useSyncExternalStore(
    (listener) => subscribeRoom(roomId, listener),
    () => expectSnapshot(roomId),
    () => null,
  );
}

/** Node ids thinking anywhere. */
export function useBusyNodes(): Set<string> {
  return useSyncExternalStore(subscribeBusy, busySnapshot, () => NO_BUSY);
}
