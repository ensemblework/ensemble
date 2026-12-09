/**
 * The live stream talks to hub-api directly. Vercel closes a proxied
 * response at about 120 seconds, so the EventSource must not use the
 * Next rewrite. Ordinary `/api` calls still go through that rewrite.
 * Cross-origin EventSource sends the session cookie only when
 * withCredentials is set.
 */
export function eventsStreamUrl(hubApi: string): string {
  const trimmed = hubApi.replace(/\/$/, "");
  const base = trimmed.includes("localhost") ? trimmed.replaceAll("localhost", "127.0.0.1") : trimmed;
  return `${base}/api/events`;
}

export function eventSourceInit(): { withCredentials: true } {
  return { withCredentials: true };
}

/** Live co-editing steps from the stream (`page.steps`), re-dispatched on `window` for open pages. */
export const PAGE_STEPS_EVENT = "ensemble:page-steps";
/** The stream reconnected after a drop: live pages fetch the steps they missed. */
export const LIVE_REOPENED_EVENT = "ensemble:live-reopened";
/** The stream opened, the first time too: presence reads who is here, since frames sent while it was closed never arrive. */
export const LIVE_OPENED_EVENT = "ensemble:live-opened";
/** `drawing.changed` from the stream (a page has new rows), re-dispatched on `window` for open drawing pages (lib/draw). */
export const DRAWING_CHANGED_EVENT = "ensemble:drawing-changed";
/** `drawing.pointer`, `drawing.live` and `drawing.watchers` from the stream (`{ event, data }`), re-dispatched on `window` for an open whiteboard. */
export const WHITEBOARD_FRAME_EVENT = "ensemble:whiteboard-frame";

let screen: string | null = null;

/**
 * This tab's screen id, named on the event stream's ticket. A whiteboard watches with it, so the frames only the
 * board's screens hear reach this tab's stream. One per page load.
 */
export function liveClientId(): string {
  if (screen) return screen;
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  screen = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return screen;
}
