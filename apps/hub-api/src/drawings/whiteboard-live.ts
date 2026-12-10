import type { PrismaClient } from "@prisma/client";
import { sseHub, type Frame } from "../lib/sse.js";
import { DrawingError } from "./store.js";
import { colorFor } from "../sharing/presence.js";
import { displayName, initialsOf } from "../sharing/store.js";

// Who is on a whiteboard, and who may draw (docs/stylus-drawing-build.md, D4). In memory, like the event stream
// and presence: production runs one API process. A screen says it has a board open with `POST
// /api/whiteboards/:id/watch` every `WATCH_RENEW_MS`; one not heard from for `WATCH_EXPIRES_MS` is gone. Up
// to `WHITEBOARD_LIVE_EDITORS` people draw at once; a person's tabs share their place. Pointer and live-stroke
// frames reach only the screens watching that board (`Frame.watchers`, lib/sse.ts).

/** People who may draw on one whiteboard at once. */
export const WHITEBOARD_LIVE_EDITORS = 5;
/** How often an open board renews its watch. */
export const WATCH_RENEW_MS = 15_000;
/** A watch not renewed for this long is gone, and its place is free. */
export const WATCH_EXPIRES_MS = 45_000;
/** Screens one board keeps. A screen past it is refused (429); nobody else's screen is dropped for it. */
export const SCREENS_MAX = 200;
/** Screens one person keeps on one board: a new one past it drops only that person's own oldest. */
export const SCREENS_PER_PERSON = 8;
const SWEEP_MS = 5_000;

/** Soft, readable on light and dark: a person keeps their colour, and two people on a board never share one. */
const SPARE = ["#E8590C", "#7048E8", "#0C8599", "#2F9E44", "#D6336C", "#E67700", "#1971C2", "#C2255C", "#5F3DC4", "#087F5B", "#9C36B5", "#364FC7"];

type Screen = { account: string; client: string; wantsEdit: boolean; at: number; since: number };

export type BoardPerson = {
  accountId: string;
  name: string;
  initials: string;
  color: string;
  /** Holds one of the board's places: may draw. */
  editing: boolean;
  /** Asked to draw, but every place is taken. */
  waiting: boolean;
};

export type WatchAnswer = {
  /** This screen's person may draw now. */
  editing: boolean;
  limit: number;
  /** Screens on the board, this one included: frames go out only while there is another. */
  screens: number;
  renewMs: number;
  expiresMs: number;
  people: BoardPerson[];
};

type Board = { space: string; id: string; screens: Map<string, Screen>; editors: Set<string>; colors: Map<string, string> };

const boards = new Map<string, Board>();
const names = new Map<string, { name: string; initials: string }>();
let sweeper: ReturnType<typeof setInterval> | null = null;

const boardKey = (space: string, id: string) => `${space}:${id}`;
const screenKey = (account: string, client: string) => `${account}:${client}`;

function boardOf(space: string, id: string, create: boolean): Board | null {
  const key = boardKey(space, id);
  let board = boards.get(key) ?? null;
  if (!board && create) {
    board = { space, id, screens: new Map(), editors: new Set(), colors: new Map() };
    boards.set(key, board);
  }
  return board;
}

/**
 * Hands out places: people already drawing keep theirs while any of their screens is here; free places go to
 * the people who asked first. Returns whether who draws changed.
 */
function allocate(board: Board): boolean {
  const before = [...board.editors].sort().join(",");
  const present = new Map<string, { wantsEdit: boolean; since: number }>();
  for (const screen of board.screens.values()) {
    const person = present.get(screen.account);
    present.set(screen.account, { wantsEdit: Boolean(person?.wantsEdit || screen.wantsEdit), since: Math.min(person?.since ?? Infinity, screen.since) });
  }
  for (const account of [...board.editors]) if (!present.get(account)?.wantsEdit) board.editors.delete(account);
  const waiting = [...present.entries()].filter(([account, person]) => person.wantsEdit && !board.editors.has(account)).sort((a, b) => a[1].since - b[1].since);
  for (const [account] of waiting) {
    if (board.editors.size >= WHITEBOARD_LIVE_EDITORS) break;
    board.editors.add(account);
  }
  for (const account of [...board.colors.keys()]) if (!present.has(account)) board.colors.delete(account);
  for (const account of present.keys()) {
    if (board.colors.has(account)) continue;
    const taken = new Set(board.colors.values());
    const own = colorFor(account);
    board.colors.set(account, taken.has(own) ? (SPARE.find((color) => !taken.has(color)) ?? own) : own);
  }
  return before !== [...board.editors].sort().join(",");
}

function expire(board: Board, now: number): boolean {
  let gone = false;
  for (const [key, screen] of board.screens) {
    if (screen.at >= now - WATCH_EXPIRES_MS) continue;
    board.screens.delete(key);
    gone = true;
  }
  return gone;
}

function people(board: Board): BoardPerson[] {
  const seen = new Map<string, BoardPerson>();
  for (const screen of [...board.screens.values()].sort((a, b) => a.since - b.since)) {
    const known = seen.get(screen.account);
    const person = names.get(screen.account) ?? { name: "Someone", initials: "?" };
    const editing = board.editors.has(screen.account);
    seen.set(screen.account, {
      accountId: screen.account,
      name: person.name,
      initials: person.initials,
      color: board.colors.get(screen.account) ?? colorFor(screen.account),
      editing,
      waiting: !editing && Boolean(known?.waiting || screen.wantsEdit),
    });
  }
  // People drawing first, then people watching, each in the order they came.
  return [...seen.values()].sort((a, b) => Number(b.editing) - Number(a.editing));
}

/** The screens watching a board, as `account:client` keys for the event stream's filter. */
export function watchersOf(space: string, id: string, now = Date.now()): Set<string> {
  const board = boardOf(space, id, false);
  if (!board) return new Set();
  if (expire(board, now)) settle(board);
  return new Set(board.screens.keys());
}

/** Who is on the board, and how many screens: a change of either is announced. */
function presence(board: Board): string {
  return `${board.screens.size}:${JSON.stringify(people(board))}`;
}

/**
 * Tells everyone on the board who is here and who draws, and open lists (only the lists: `whiteboard.live`) that
 * who is on it changed.
 */
function announce(board: Board): void {
  sseHub.publish(board.space, { event: "whiteboard.live", data: { id: board.id }, about: { kind: "whiteboard", id: board.id } });
  const watchers = new Set(board.screens.keys());
  if (!watchers.size) return;
  sseHub.publish(board.space, {
    event: "drawing.watchers",
    data: { kind: "whiteboard", id: board.id, limit: WHITEBOARD_LIVE_EDITORS, screens: board.screens.size, people: people(board) },
    about: { kind: "whiteboard", id: board.id },
    watchers,
  });
}

function settle(board: Board): void {
  allocate(board);
  announce(board);
  if (!board.screens.size) boards.delete(boardKey(board.space, board.id));
}

function startSweeper(): void {
  if (sweeper) return;
  sweeper = setInterval(() => sweepWatchers(), SWEEP_MS);
  sweeper.unref?.();
}

/** Drops screens that stopped renewing and tells their boards. Runs every few seconds. */
export function sweepWatchers(now = Date.now()): void {
  for (const board of [...boards.values()]) if (expire(board, now)) settle(board);
}

async function learnName(db: PrismaClient, account: string): Promise<void> {
  if (names.has(account)) return;
  const row = await db.user.findUnique({ where: { id: account }, select: { name: true, email: true } });
  if (names.size > 2000) names.clear();
  names.set(account, row ? { name: displayName(row.name, row.email), initials: initialsOf(row.name, row.email) } : { name: "Someone", initials: "?" });
}

/**
 * One screen opens (renews) or closes a board. `edit` asks for a place: granted while fewer than
 * `WHITEBOARD_LIVE_EDITORS` people hold one, or when this person already does on another screen. A person keeps
 * at most `SCREENS_PER_PERSON` screens on a board (a new one drops their own oldest); a new screen on a board
 * that has `SCREENS_MAX` is refused (429 `board_full`).
 */
export async function watchBoard(
  db: PrismaClient,
  input: { space: string; id: string; account: string; client: string; open: boolean; edit: boolean; now?: number },
): Promise<WatchAnswer> {
  const now = input.now ?? Date.now();
  startSweeper();
  if (input.open) await learnName(db, input.account);
  const board = boardOf(input.space, input.id, input.open);
  const key = screenKey(input.account, input.client);
  if (board) {
    const before = presence(board);
    expire(board, now);
    if (input.open) {
      const screen = board.screens.get(key);
      if (!screen) {
        const own = [...board.screens.entries()].filter(([, other]) => other.account === input.account).sort((a, b) => a[1].since - b[1].since);
        if (own.length >= SCREENS_PER_PERSON) board.screens.delete(own[0]![0]);
        else if (board.screens.size >= SCREENS_MAX) throw new DrawingError(429, "Too many screens have this whiteboard open. Try again in a moment.", "board_full");
      }
      board.screens.set(key, { account: input.account, client: input.client, wantsEdit: input.edit, at: now, since: screen?.since ?? now });
    } else {
      board.screens.delete(key);
    }
    allocate(board);
    if (presence(board) !== before) announce(board);
    if (!board.screens.size) boards.delete(boardKey(input.space, input.id));
  }
  return {
    editing: Boolean(input.open && board?.editors.has(input.account)),
    limit: WHITEBOARD_LIVE_EDITORS,
    screens: board?.screens.size ?? 0,
    renewMs: WATCH_RENEW_MS,
    expiresMs: WATCH_EXPIRES_MS,
    people: board ? people(board) : [],
  };
}

/** Whether this screen (`account:client`) is watching the board: pointer and live frames come only from one. */
export function isWatching(space: string, id: string, account: string, client: string, now = Date.now()): boolean {
  const board = boardOf(space, id, false);
  if (!board) return false;
  if (expire(board, now)) settle(board);
  return board.screens.has(screenKey(account, client));
}

/** How many people hold a place on the board now. */
export function drawingOn(space: string, id: string, now = Date.now()): number {
  const board = boardOf(space, id, false);
  if (!board) return 0;
  if (expire(board, now)) settle(board);
  return board.editors.size;
}

/** Whether this person holds one of the board's places: the element write and live frames need one. */
export function holdsPlace(space: string, id: string, account: string, now = Date.now()): boolean {
  const board = boardOf(space, id, false);
  if (!board) return false;
  if (expire(board, now)) settle(board);
  return board.editors.has(account);
}

/** People on each of these boards now, by board id: for the list's cards. */
export function boardsLive(space: string, ids: readonly string[], now = Date.now()): Map<string, BoardPerson[]> {
  const out = new Map<string, BoardPerson[]>();
  for (const id of ids) {
    const board = boardOf(space, id, false);
    if (!board) continue;
    if (expire(board, now)) settle(board);
    if (board.screens.size) out.set(id, people(board));
  }
  return out;
}

/** Someone lost access to these spaces: their screens leave every board there at once. */
export function dropPerson(spaceIds: readonly string[], account: string): void {
  for (const board of [...boards.values()]) {
    if (!spaceIds.includes(board.space)) continue;
    let gone = false;
    for (const [key, screen] of board.screens) {
      if (screen.account !== account) continue;
      board.screens.delete(key);
      gone = true;
    }
    if (gone) settle(board);
  }
}

/** Forget a cached name after it changed. */
export function forgetBoardName(account: string): void {
  names.delete(account);
}

/** A frame for the screens on one board, but not the screen that sent it. */
export function publishToBoard(space: string, id: string, from: { account: string; client: string }, frame: Omit<Frame, "watchers">): number {
  const watchers = watchersOf(space, id);
  watchers.delete(screenKey(from.account, from.client));
  if (!watchers.size) return 0;
  sseHub.publish(space, { ...frame, watchers });
  return watchers.size;
}

/** Test hook. */
export function resetWatchers(): void {
  boards.clear();
  names.clear();
}
