"use client";

import { useEffect, useRef } from "react";
import { nodeFetch } from "./api";
import { ENSEMBLE_API } from "./config";
import { pageSeen, useHostVisible } from "./embed-client";
import { clientId, inOrder, roomPresence, watchBody, watchPath, type WatchLine } from "./room-presence";

/** This window's client id, made once when the page loads (a reload makes a new one; the page that went away closed its own). */
let client: string | null = null;
const windowClient = () => (client ??= clientId(crypto.getRandomValues(new Uint8Array(20))));

/**
 * One watch (`POST /api/node/rooms/:id/watch {open, client}`), never in the way: nothing on screen waits
 * for it, and an error, a cancel (`signal`, a request that hung) or an older Ensemble's 404 changes nothing
 * there. `keepalive` lets a close sent as the page goes away still arrive. Opening carries this window's Node place, like every request, so a
 * window that lost the place is refused. Closing does not: on pagehide the gate releases the place at the
 * same moment, and a window that lost the place still clears its own mark; the close must count either way.
 */
async function sendWatch(roomId: string, open: boolean, signal?: AbortSignal): Promise<number | null> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(watchBody(open, windowClient())), keepalive: true, signal };
  try {
    const response = open ? await nodeFetch(watchPath(roomId), init) : await fetch(`${ENSEMBLE_API}${watchPath(roomId)}`, { ...init, credentials: "include" });
    return response.status;
  } catch {
    return null;
  }
}

/** The window's one line of watches, shared by every room view it shows, so a room left and opened again stays in order. */
let line: WatchLine | null = null;
const windowLine = () => (line ??= inOrder(sendWatch, (ms) => new Promise((resolve) => setTimeout(resolve, ms))));

/**
 * Tells Ensemble while this chat is open in front of you (rules in `room-presence.ts`), so a node's
 * question here waits in the chat for a minute before it also goes to Needs me. Called once by the open
 * room view. `roomId`: null until the room is known. `shown`: the conversation is on the page, not the
 * room's Board or the file editor in its place (`conversationInView`). `place`: this window holds Node's
 * one place (`usePlaceAccess`); only that window reports, standalone or inside Ensemble's Nodes tab.
 */
export function useRoomPresence(roomId: string | null, shown: boolean, place: boolean) {
  // Inside Ensemble the frame stays "visible" while the Hub hides the Nodes tab: `pageSeen` reads both.
  const hostVisible = useHostVisible();
  const presence = useRef<ReturnType<typeof roomPresence> | null>(null);

  useEffect(() => {
    const current = roomPresence(windowLine(), { every: (run, ms) => setInterval(run, ms), clear: (handle) => clearInterval(handle) });
    presence.current = current;
    const seen = () => current.update({ seen: pageSeen() });
    // A close, a reload or a navigation away, or the page going into the browser's cache (pageshow brings it back).
    const gone = () => current.leave();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("pageshow", seen);
    window.addEventListener("pagehide", gone);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("pageshow", seen);
      window.removeEventListener("pagehide", gone);
      presence.current = null;
      current.stop();
    };
  }, []);

  useEffect(() => {
    presence.current?.update({ roomId, shown, place, seen: pageSeen() });
  }, [roomId, shown, place, hostVisible]);
}
