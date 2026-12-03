/**
 * The Hub's side of the bridge to Ensemble Node in its Nodes tab (contract v1): the Node site runs in an
 * iframe at `GUEST/<path>?embed=ensemble`, and the two talk only through `postMessage`, each checking the
 * exact origin of every message. Pure: `components/nodes/node-frame-host.tsx` wires it to the window.
 */
import { isAppRoute } from "./app-routes";

export const NODES_PATH = "/nodes";
/** The Node page `/nodes` frames: its chats. */
export const NODE_HOME = "/chat";
export const EMBED_PARAM = "embed";
export const EMBED_VALUE = "ensemble";
/** The Hub's mode on the frame's first address, so Node paints it before its script runs; `init` and `theme` follow. */
export const THEME_PARAM = "theme";
export const BRIDGE_VERSION = 1;
/** How long the frame has to say `hello` before the tab offers Retry. */
export const HELLO_TIMEOUT_MS = 8_000;
const MAX_PATH = 2048;

export type ThemeMode = "light" | "dark";

export type GuestMessage =
  | { type: "hello"; path: string }
  | { type: "navigated"; path: string; title?: string }
  | { type: "open"; path: string }
  | { type: "attention"; needsYou: number; working: number; unread: number }
  | { type: "signed-out" };

export type HostMessage =
  | { type: "init"; mode: ThemeMode }
  | { type: "theme"; mode: ThemeMode }
  | { type: "navigate"; path: string }
  | { type: "visible"; visible: boolean };

/** Node's website origin from the API's `nodeUrl`: one exact http(s) origin, or null. */
export function guestOrigin(nodeUrl: string | null | undefined): string | null {
  if (!nodeUrl) return null;
  try {
    const url = new URL(nodeUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * A path inside one app: starts with one `/`, no backslash or control character, and stays on the origin
 * it is read against. Returns it as path, query and hash, or null.
 */
function samePath(path: unknown, base: string): URL | null {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > MAX_PATH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(path)) return null;
  try {
    const url = new URL(path, base);
    return url.origin === new URL(base).origin ? url : null;
  } catch {
    return null;
  }
}

/** Drops the frame's own address flags (`embed`, `theme`) from a query. */
function dropFlags(url: URL): URL {
  url.searchParams.delete(EMBED_PARAM);
  url.searchParams.delete(THEME_PARAM);
  return url;
}

/** A Node page path with its query and hash, without the frame's flags; null when it is not one. */
export function nodePath(path: unknown): string | null {
  const url = samePath(path, "https://node.invalid");
  if (!url) return null;
  dropFlags(url);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** A Hub page `open` may go to: Hub-relative, on the Hub's own origin, one of its app routes. */
export function hubPath(path: unknown, hubOrigin: string): string | null {
  const url = samePath(path, hubOrigin);
  if (!url || !isAppRoute(url.pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

export function isNodesPath(pathname: string): boolean {
  return pathname === NODES_PATH || pathname.startsWith(`${NODES_PATH}/`);
}

/** The Hub address that shows a Node page: `/nodes<path>`, with Node's home as `/nodes` itself. */
export function hubPathFor(guest: string): string {
  const url = dropFlags(new URL(guest, "https://node.invalid"));
  const path = url.pathname === NODE_HOME || url.pathname === "/" ? "" : url.pathname;
  return `${NODES_PATH}${path}${url.search}${url.hash}`;
}

/** The Node page a Hub address under `/nodes` shows (`/nodes/r/abc?x=1` → `/r/abc?x=1`), or null outside it. */
export function guestPathFor(hubPathname: string, search = "", hash = ""): string | null {
  if (!isNodesPath(hubPathname)) return null;
  const rest = hubPathname.slice(NODES_PATH.length) || NODE_HOME;
  return nodePath(`${rest}${search}${hash}`);
}

/** What the frame loads for a Node page: `GUEST/<path>?embed=ensemble&theme=<mode>` (a hash stays last). */
export function frameSrc(origin: string, guestPath: string, mode: ThemeMode): string {
  const url = new URL(nodePath(guestPath) ?? NODE_HOME, origin);
  url.searchParams.set(EMBED_PARAM, EMBED_VALUE);
  url.searchParams.set(THEME_PARAM, mode);
  return url.toString();
}

/** The same Node page on the standalone site, for Open in a new window. */
export function standaloneUrl(origin: string, guestPath: string): string {
  return new URL(nodePath(guestPath) ?? NODE_HOME, origin).toString();
}

/** The tab's title while a Node page shows. */
export function nodesTitle(title?: string | null): string {
  const clean = title?.replace(/\s+/g, " ").trim().slice(0, 120);
  return clean ? `${clean} · Nodes` : "Nodes";
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);

/**
 * A message from the frame, or null: only from Node's exact origin (and, when given, the frame's own
 * window), in contract v1's shape, with each payload checked.
 */
export function readGuestMessage(event: { origin: string; data: unknown; source?: unknown }, expected: { origin: string; source?: unknown }): GuestMessage | null {
  if (event.origin !== expected.origin) return null;
  if (expected.source !== undefined && event.source !== expected.source) return null;
  const data = event.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const message = data as Record<string, unknown>;
  if (message.source !== "ensemble-node" || message.v !== BRIDGE_VERSION) return null;
  switch (message.type) {
    case "hello": {
      const path = nodePath(message.path);
      return path ? { type: "hello", path } : null;
    }
    // Checked against the Hub's own routes where it is followed (`hubPath`).
    case "open":
      return typeof message.path === "string" ? { type: "open", path: message.path } : null;
    case "navigated": {
      const path = nodePath(message.path);
      if (!path) return null;
      return typeof message.title === "string" ? { type: "navigated", path, title: message.title } : { type: "navigated", path };
    }
    case "attention": {
      const needsYou = count(message.needsYou);
      const working = count(message.working);
      const unread = count(message.unread);
      return needsYou === null || working === null || unread === null ? null : { type: "attention", needsYou, working, unread };
    }
    case "signed-out":
      return { type: "signed-out" };
    default:
      return null;
  }
}

/** A message for the frame, in contract v1's envelope. */
export function hostMessage(message: HostMessage): HostMessage & { source: "ensemble-hub"; v: typeof BRIDGE_VERSION } {
  return { source: "ensemble-hub", v: BRIDGE_VERSION, ...message };
}

/** The Hub's resolved light or dark mode (`data-theme` from lib/prefs.ts `applyAppearance`). */
export function themeMode(root: { dataset: DOMStringMap }): ThemeMode {
  return root.dataset.theme === "light" ? "light" : "dark";
}
