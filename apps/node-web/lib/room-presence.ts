/**
 * Room presence: while a chat is open in front of you, Node tells Ensemble you are in it
 * (`POST /api/node/rooms/:id/watch {open, client}`), so a question a node asks there waits in the chat
 * for a minute before it also goes to Needs me and the bell. Ensemble keeps a mark for each client (a
 * window here, an app launch on a phone) and forgets it 40 seconds after its last `open: true`, so a
 * window says it again every 15 seconds, and says `open: false` when you stop looking (the page is
 * hidden or closed, the room's Board or the file editor takes the conversation's place, another chat
 * opens, the view goes away). A close clears only that window's own mark. The rules are here, pure and
 * tested; the browser side is `use-room-presence.ts`.
 */

export const WATCH_EVERY_MS = 15_000;
/** How long a watch may take before it is cancelled and the next one of its window goes. */
export const WATCH_SETTLE_MS = 10_000;

export const watchPath = (roomId: string): string => `/api/node/rooms/${encodeURIComponent(roomId)}/watch`;

/** What Ensemble takes as a client's id: 1 to 64 letters, digits, `_` or `-`. */
export const CLIENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ID_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** A window's client id from random bytes, one letter for each (20 bytes: 20 letters, 120 bits). */
export const clientId = (bytes: Uint8Array): string => Array.from(bytes, (byte) => ID_LETTERS[byte & 63]).join("");

/** A watch's body: this window's client goes with every open and close. */
export const watchBody = (open: boolean, client: string): { open: boolean; client: string } => ({ open, client });

/**
 * What decides it: the open room (null: none), whether someone can see the page (`pageSeen`: inside
 * Ensemble, also whether the Hub shows the Nodes tab), whether the conversation itself is on the page
 * (`conversationInView`), and whether this window holds Node's one place.
 */
export type PresenceInput = { roomId: string | null; seen: boolean; shown: boolean; place: boolean };

/**
 * Whether the conversation, with its cards, is on the page: not while the room's Board shows in its
 * place, nor while the file editor hides it (full editor, or a screen too narrow for both).
 */
export const conversationInView = ({ board, editorHidesChat }: { board: boolean; editorHidesChat: boolean }): boolean => !board && !editorHidesChat;

/**
 * Sends one watch and resolves with the answer's status, or null when no answer came (also when `signal`
 * cancelled it). Never rejects.
 */
export type WatchSend = (roomId: string, open: boolean, signal?: AbortSignal) => Promise<number | null>;

/**
 * A window's watches, in order: each waits for the one before it to settle, so Ensemble never applies an
 * older open after a newer close, or the reverse. One that hangs is cancelled after `WATCH_SETTLE_MS`, so it
 * cannot land late, and the next goes. As the page goes away nothing can wait: `flush` sends the closes
 * still waiting at once, and drops the opens and cancels one on its way (a chat is not left marked after
 * the page has gone); `now` sends after them at once (the close on pagehide).
 */
export type WatchLine = { send: WatchSend; now: WatchSend; flush: () => void };

export function inOrder(send: WatchSend, wait: (ms: number) => Promise<void>, settle = WATCH_SETTLE_MS): WatchLine {
  type Waiting = { roomId: string; open: boolean; done: (result: number | null | Promise<number | null>) => void };
  const waiting: Waiting[] = [];
  let busy = false;
  // The one on its way: an open still on its way when the page goes away is cancelled too.
  let current: { open: boolean; cancel: AbortController; settled: boolean } | null = null;
  const go = (item: Waiting, signal?: AbortSignal) => {
    const result = send(item.roomId, item.open, signal).catch(() => null);
    item.done(result);
    return result;
  };
  const next = () => {
    const item = waiting.shift();
    busy = Boolean(item);
    if (!item) return;
    const sending = { open: item.open, cancel: new AbortController(), settled: false };
    current = sending;
    const result = go(item, sending.cancel.signal).finally(() => {
      sending.settled = true;
    });
    const late = wait(settle).then(() => {
      if (!sending.settled) sending.cancel.abort();
    });
    void Promise.race([result, late]).then(next);
  };
  const flush = () => {
    if (current?.open && !current.settled) current.cancel.abort();
    for (const item of waiting.splice(0)) {
      if (item.open) item.done(null);
      else void go(item);
    }
  };
  return {
    send: (roomId, open) =>
      new Promise((resolve) => {
        waiting.push({ roomId, open, done: resolve });
        if (!busy) next();
      }),
    now: (roomId, open) => {
      flush();
      return send(roomId, open).catch(() => null);
    },
    flush,
  };
}

export type PresenceTimers<H> = { every: (run: () => void, ms: number) => H; clear: (handle: H) => void };

/** The room this window reports, or null. A room Ensemble did not know to watch (`unknown`) is not asked again while its view stays open. */
export function watchedRoom(input: PresenceInput, unknown: ReadonlySet<string>): string | null {
  return input.roomId && input.seen && input.shown && input.place && !unknown.has(input.roomId) ? input.roomId : null;
}

/**
 * One open room view's presence, sent through its window's line (`inOrder`). `update` takes what changed;
 * `leave` is the page going away (its close skips the line); `stop` ends it for good (the view unmounts).
 *
 * - Watching starts with `open: true` at once and repeats every 15 seconds.
 * - It stops with `open: false` when the page is hidden, the Board or the file editor hides the
 *   conversation, the room changes or the view goes away; it opens again at once when they are back.
 * - Losing Node's place closes it at once: the chat stops counting as open here straight away, and the
 *   close clears only this window's own mark, while the window that took the place reports for itself.
 * - A 404 (an Ensemble without this route, or a room I am not a person in) stops it for that room
 *   until the chat is opened again (a new view asks again).
 */
export function roomPresence<H>(sender: WatchLine, timers: PresenceTimers<H>) {
  let input: PresenceInput = { roomId: null, seen: false, shown: false, place: false };
  let watching: string | null = null;
  let timer: { handle: H } | null = null;
  let stopped = false;
  const unknown = new Set<string>();

  const stopTimer = () => {
    if (timer) timers.clear(timer.handle);
    timer = null;
  };
  const beat = (roomId: string) => {
    void sender.send(roomId, true).then((status) => {
      if (status !== 404) return;
      unknown.add(roomId);
      if (watching === roomId) {
        stopTimer();
        watching = null;
      }
    });
  };
  const apply = (close: WatchSend = sender.send) => {
    const room = watchedRoom(input, unknown);
    if (room === watching) return;
    stopTimer();
    if (watching) void close(watching, false);
    watching = room;
    if (!room) return;
    beat(room);
    timer = { handle: timers.every(() => beat(room), WATCH_EVERY_MS) };
  };

  return {
    update(next: Partial<PresenceInput>) {
      if (stopped) return;
      input = { ...input, ...next };
      apply();
    },
    /** The page goes away (pagehide): what waits in the window's line and this close leave at once; pageshow's `update` opens again. */
    leave() {
      if (stopped) return;
      sender.flush();
      input = { ...input, seen: false };
      apply(sender.now);
    },
    stop() {
      input = { ...input, roomId: null };
      apply();
      stopped = true;
    },
    /** The room reported as watched now, or null. */
    watching: () => watching,
  };
}
