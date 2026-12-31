"use client";

/**
 * The health of the account's event stream (`useNodeEvents`): when to open it again after it closed, when an
 * open one has gone quiet, and whether the page should say it is reconnecting.
 *
 * A browser opens an event stream again by itself after a dropped connection, but never after an error
 * answer (a 502 while the API restarts), and a stream whose socket died while a laptop slept can look open
 * for minutes. Either way nothing reached the page: a message sent showed no reply and no working row.
 */
import { useEffect, useState, useSyncExternalStore } from "react";

/** Waits before opening a closed stream again: quickly at first, then every 30 s. */
export const STREAM_RETRY_MS = [1000, 2000, 5000, 10_000, 30_000] as const;
export const retryDelay = (attempt: number): number => STREAM_RETRY_MS[Math.min(Math.max(0, attempt), STREAM_RETRY_MS.length - 1)]!;

/** The API writes a ping every 25 s: an open stream silent for longer than this is dead. */
export const STREAM_QUIET_MS = 65_000;
/** When the page comes back (shown, online, or a reply is late), a stream silent for longer than this opens again at once. */
export const STREAM_RESUME_MS = 30_000;

/** Whether a stream last heard at `heard` should be opened again now. */
export function streamStale(heard: number, now: number, resumed: boolean): boolean {
  return now - heard > (resumed ? STREAM_RESUME_MS : STREAM_QUIET_MS);
}

/** Asks the stream to check itself now (a reply is late): it opens again if it has been quiet too long, or at once with `{ detail: { force: true } }`. */
export const STREAM_CHECK_EVENT = "node:stream-check";

/** How long the stream may be down before the page says so: a quick reconnect shows nothing. */
export const STREAM_DOWN_NOTICE_MS = 4000;

let downSince: number | null = null;
/** The stream closed because this browser is signed out: the page says so instead of "Reconnecting…". */
let out = false;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export const streamHealth = {
  up() {
    if (downSince === null && !out) return;
    downSince = null;
    out = false;
    tell();
  },
  signedOut() {
    if (out) return;
    out = true;
    tell();
  },
  isSignedOut: () => out,
  down(now = Date.now()) {
    if (downSince !== null) return;
    downSince = now;
    tell();
  },
  /** The stream was closed on purpose (signed out, Node live in another window): nothing to say. */
  reset() {
    streamHealth.up();
  },
  since: () => downSince,
};

/** Whether the stream stopped because this browser is signed out. */
export function useStreamSignedOut(): boolean {
  return useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => out,
    () => false,
  );
}

/** True while the stream has been down for longer than `STREAM_DOWN_NOTICE_MS`. */
export function useStreamDown(): boolean {
  const since = useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => downSince,
    () => null,
  );
  const [, tick] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const left = since + STREAM_DOWN_NOTICE_MS - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => tick((value) => value + 1), left);
    return () => clearTimeout(timer);
  }, [since]);
  return since !== null && Date.now() - since >= STREAM_DOWN_NOTICE_MS;
}
