/**
 * Node inside Ensemble (contract v1, Ensemble's private/node-in-ensemble/BRIDGE.md). The Hub (the host)
 * shows this site in an iframe at `<path>?embed=ensemble`; the two talk only through `postMessage`,
 * each checking the exact origin of every message. Pure rules here, tested; the browser side is
 * `components/embed-bridge.tsx`.
 */

export const EMBED_PARAM = "embed";
export const EMBED_VALUE = "ensemble";
/** The Hub's resolved light or dark on the frame's first load (`?embed=ensemble&theme=dark`), painted before hydration. */
export const THEME_PARAM = "theme";
/** This tab was opened by the Hub: internal navigations keep the flag. */
export const EMBED_KEY = "node.embed";
/** The host's last light/dark, for this tab only, so a reload inside the Hub paints it at once. */
export const EMBED_THEME_KEY = "node.embed.theme";
export const GUEST_SOURCE = "ensemble-node";
export const HOST_SOURCE = "ensemble-hub";
export const BRIDGE_VERSION = 1;

export type ThemeMode = "light" | "dark";
export const SURFACE_COLORS = ["bg", "sidebar", "panel", "raised", "bubble", "line", "ink", "muted", "faint", "accent", "accent-ink"] as const;
export type SurfaceColors = Record<typeof SURFACE_COLORS[number], string>;
export type Attention = { needsYou: number; working: number; unread: number };

type Guest<T extends string, P = object> = { source: typeof GUEST_SOURCE; v: typeof BRIDGE_VERSION; type: T } & P;
export type GuestMessage =
  | Guest<"hello", { path: string }>
  | Guest<"navigated", { path: string; title?: string }>
  | Guest<"open", { path: string }>
  | Guest<"attention", Attention>
  | Guest<"assistant-conversation", { id: string }>
  | Guest<"signed-out">
  | Guest<"zoom", { change: ZoomChange }>;

/** A zoom shortcut, for the window of Ensemble's desktop app (the Hub decides; Node never zooms itself). */
export type ZoomChange = "in" | "out" | "reset";

type Host<T extends string, P = object> = { source: typeof HOST_SOURCE; v: typeof BRIDGE_VERSION; type: T } & P;
export type HostMessage =
  | Host<"init", { mode: ThemeMode; sharedSurfaces?: boolean; host?: "desktop" }>
  | Host<"theme", { mode: ThemeMode }>
  | Host<"navigate", { path: string }>
  | Host<"surface-theme", { colors: SurfaceColors }>
  | Host<"visible", { visible: boolean }>
  | Host<"compose", { roomId: string; text: string }>;

/** A Hub message without its envelope, as the native view (lib/native.ts) hands it over directly. */
export type HostBody = HostMessage extends infer M ? (M extends unknown ? Omit<M, "source" | "v"> : never) : never;

/** The longest draft the Hub may start in a chat (`compose`, Ask a node in Ensemble). */
export const MAX_COMPOSE = 4_000;
const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;

const head = { source: GUEST_SOURCE, v: BRIDGE_VERSION } as const;
const count = (value: number) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/** What Node says to the Hub. */
export const guestMessage = {
  hello: (path: string): GuestMessage => ({ ...head, type: "hello", path }),
  navigated: (path: string, title?: string): GuestMessage => ({ ...head, type: "navigated", path, ...(title ? { title } : {}) }),
  open: (path: string): GuestMessage => ({ ...head, type: "open", path }),
  attention: (value: Attention): GuestMessage => ({ ...head, type: "attention", needsYou: count(value.needsYou), working: count(value.working), unread: count(value.unread) }),
  signedOut: (): GuestMessage => ({ ...head, type: "signed-out" }),
  assistantConversation: (id: string): GuestMessage => ({ ...head, type: "assistant-conversation", id }),
  zoom: (change: ZoomChange): GuestMessage => ({ ...head, type: "zoom", change }),
};

type ZoomKeyEvent = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean };

/**
 * The browsers' zoom shortcuts, for Ensemble's desktop app: Cmd on a Mac, Ctrl elsewhere, with = or + (the keypad's
 * too) to zoom in, - to zoom out and 0 for 100%, read by the key as typed (Ctrl+Insert, the keypad's 0 with Num Lock
 * off, stays Copy). On a Mac the app's View menu answers Cmd =, - and 0 by itself once the frame leaves them alone, so
 * only + and the Shift forms (= is Shift+0 on a German keyboard) are passed on; the app counts one step a press.
 */
export function zoomKey(event: ZoomKeyEvent, mac: boolean): ZoomChange | null {
  if (event.altKey || event.isComposing || (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return null;
  const { key } = event;
  if (mac && !event.shiftKey && (key === "=" || key === "-" || key === "0")) return null;
  if (key === "=" || key === "+") return "in";
  if (key === "-" || key === "_") return "out";
  // 0 resets only as itself: with Shift it is another key (= on a German keyboard, ) on a US one).
  if (key === "0" && !event.shiftKey) return "reset";
  return null;
}

/** Global surfaces belong to the Hub only while Node is embedded. */
export function sharedHubPath(path: string): string | null {
  if (!isNodeAppPath(path)) return null;
  const url = new URL(path, "https://node.invalid");
  if (url.pathname === "/routines") return `/routines${url.search}${url.hash}`;
  if (url.pathname === "/settings" || url.pathname === "/computers") {
    url.searchParams.set("tab", "nodes");
    return `/settings${url.search}${url.pathname === "/computers" ? "#computers" : url.hash}`;
  }
  return null;
}

/** An address's origin (`https://app.ensemblework.com`), or null when it is not an http(s) URL. */
export function originOf(value: string | null | undefined): string | null {
  try {
    const url = new URL(String(value ?? "").trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

const isLocal = (origin: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
export const LOCAL_HUB = "http://localhost:3000";

/**
 * Who may show Node in a frame (`Content-Security-Policy: frame-ancestors`): Node itself and its own
 * Ensemble (`NEXT_PUBLIC_ENSEMBLE_APP`), plus Ensemble's local dev server only when that is explicitly a
 * local address. Unset or invalid, a build allows only Node itself; the dev server (`next dev`, never
 * a build) allows the local Hub, which lib/config.ts links to by default.
 */
export function frameAncestors(app: string | undefined, { development = false }: { development?: boolean } = {}): string {
  const hub = app?.trim() ? originOf(app) : development ? LOCAL_HUB : null;
  const sources = ["'self'"];
  if (hub) sources.push(hub);
  if (hub && isLocal(hub) && hub !== LOCAL_HUB) sources.push(LOCAL_HUB);
  return `frame-ancestors ${sources.join(" ")}`;
}

/** A place in the Hub to open instead of this link: any URL on Ensemble's own origin, as a Hub-relative path. Else null. */
export function toHubPath(href: string | null | undefined, app: string): string | null {
  const hub = originOf(app);
  if (!hub || !href) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.origin !== hub || url.pathname.startsWith("//")) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

const NODE_SECTIONS = new Set(["chat", "r", "c", "n", "new", "requests", "search", "computers", "routines", "sessions", "connections", "activity", "settings", "welcome"]);

/** A path the Hub may move Node to (`/chat`, `/r/<id>`, `/settings#appearance`): this site's own pages, never sign-in. */
export function isNodeAppPath(path: unknown): path is string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 2000 || /[\u0000-\u001f\\]/.test(path)) return false;
  let url: URL;
  try {
    url = new URL(path, "https://node.invalid");
  } catch {
    return false;
  }
  return url.origin === "https://node.invalid" && NODE_SECTIONS.has(url.pathname.split("/")[1] ?? "");
}

/** A query string without the Hub's own parameters (`?a=1&embed=ensemble&theme=dark` → `?a=1`). */
export function withoutEmbed(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(EMBED_PARAM);
  params.delete(THEME_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** Whether this address asks for embedded mode. */
export const embedAsked = (search: string): boolean => new URLSearchParams(search).get(EMBED_PARAM) === EMBED_VALUE;

/** Embedded: the Hub opened this tab and it really is in a frame. */
export const isEmbedded = (flag: string | null | undefined, framed: boolean): boolean => flag === EMBED_VALUE && framed;

/** Checks a message from the host's own window and origin, and returns it when it is one of the contract's. */
export function readHostMessage(event: { origin: string; source: unknown; data: unknown }, expected: { app: string; parent: unknown }): HostMessage | null {
  const hub = originOf(expected.app);
  if (!hub || event.origin !== hub || event.source !== expected.parent || event.source == null) return null;
  const data = event.data;
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  if (row.source !== HOST_SOURCE || row.v !== BRIDGE_VERSION) return null;
  const message = { source: HOST_SOURCE, v: BRIDGE_VERSION } as const;
  switch (row.type) {
    case "init":
      return row.mode === "light" || row.mode === "dark" ? { ...message, type: "init", mode: row.mode, ...(row.sharedSurfaces === true ? { sharedSurfaces: true } : {}), ...(row.host === "desktop" ? { host: "desktop" as const } : {}) } : null;
    case "theme":
      return row.mode === "light" || row.mode === "dark" ? { ...message, type: row.type, mode: row.mode } : null;
    case "navigate":
      return typeof row.path === "string" ? { ...message, type: "navigate", path: row.path } : null;
    case "visible":
      return typeof row.visible === "boolean" ? { ...message, type: "visible", visible: row.visible } : null;
    // Ask a node in Ensemble: a draft for one of my chats. It only fills the composer; the person sends it, or not.
    case "compose":
      return typeof row.roomId === "string" && ROOM_ID.test(row.roomId) && typeof row.text === "string" && row.text.length <= MAX_COMPOSE ? { ...message, type: "compose", roomId: row.roomId, text: row.text } : null;
    case "surface-theme": {
      if (!row.colors || typeof row.colors !== "object") return null;
      const colors = row.colors as Record<string, unknown>;
      if (!SURFACE_COLORS.every((key) => typeof colors[key] === "string" && /^\d{1,3} \d{1,3} \d{1,3}$/.test(colors[key]) && colors[key].split(" ").every((part) => Number(part) <= 255))) return null;
      return { ...message, type: "surface-theme", colors: Object.fromEntries(SURFACE_COLORS.map((key) => [key, colors[key]])) as SurfaceColors };
    }
    default:
      return null;
  }
}

/** A plain left click: modifier keys and other buttons keep the browser's own new tab or window. */
export const plainClick = (event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** The page's name for the Hub's title (`<title> · Nodes`), where it costs nothing: a chat's or node's name, a section. */
export function pageTitle(pathname: string, names: { room: (id: string) => string | undefined; node: (id: string) => string | undefined }): string | undefined {
  const [, section = "", id = ""] = pathname.split("/");
  const decoded = (() => {
    try {
      return decodeURIComponent(id);
    } catch {
      return id;
    }
  })();
  if (section === "r" && decoded) return names.room(decoded);
  if (section === "n" && decoded) return names.node(decoded);
  return ({ new: "Create", requests: "Invites", search: "Search", routines: "Routines", sessions: "Sessions", connections: "Connections", settings: "Settings", computers: "Settings", welcome: "Welcome" } as Record<string, string>)[section];
}

/**
 * The Nodes tab's badge: things that wait for me (my open cards and runs waiting on my answer, one
 * question counted once), nodes at work (a live turn or a running run) and unread messages.
 */
export function attentionCounts(input: {
  waiting: ReadonlyMap<string, { count: number }>;
  busy: ReadonlySet<string>;
  runs?: readonly { status: string; nodeId: string }[];
  rooms: readonly { kind: string; unread?: number }[];
}): Attention {
  const working = new Set(input.busy);
  for (const run of input.runs ?? []) if (run.status === "running" || run.status === "claimed") working.add(run.nodeId);
  let needsYou = 0;
  for (const row of input.waiting.values()) needsYou += row.count;
  let unread = 0;
  for (const room of input.rooms) if (room.kind !== "task") unread += room.unread ?? 0;
  return { needsYou, working: working.size, unread };
}

/** The host's mode in this address (`?theme=dark`), or null. */
export function themeAsked(search: string): ThemeMode | null {
  const mode = new URLSearchParams(search).get(THEME_PARAM);
  return mode === "light" || mode === "dark" ? mode : null;
}

/**
 * The pre-hydration script: remembers the flag for this tab, marks `<html data-embed>` and paints the
 * Hub's mode: the address's `theme` on the first load (kept for the tab), else the last one it sent.
 * Then it takes `embed` and `theme` out of the frame's address, so a reload paints the current mode
 * (kept up to date by `theme` messages) rather than the one the frame was first opened with.
 */
export const EMBED_SCRIPT = `(()=>{try{const query=new URLSearchParams(location.search);let framed=true;try{framed=window.self!==window.top}catch{}let flag=null;try{if(query.get(${JSON.stringify(EMBED_PARAM)})===${JSON.stringify(EMBED_VALUE)})sessionStorage.setItem(${JSON.stringify(EMBED_KEY)},${JSON.stringify(EMBED_VALUE)});flag=sessionStorage.getItem(${JSON.stringify(EMBED_KEY)})}catch{flag=query.get(${JSON.stringify(EMBED_PARAM)})}if(flag!==${JSON.stringify(EMBED_VALUE)}||!framed)return;const root=document.documentElement;root.dataset.embed=${JSON.stringify(EMBED_VALUE)};let mode=query.get(${JSON.stringify(THEME_PARAM)});if(mode==="light"||mode==="dark"){try{sessionStorage.setItem(${JSON.stringify(EMBED_THEME_KEY)},mode)}catch{}}else{try{mode=sessionStorage.getItem(${JSON.stringify(EMBED_THEME_KEY)})}catch{}}if(mode==="light"||mode==="dark")root.dataset.theme=mode;if(query.has(${JSON.stringify(EMBED_PARAM)})||query.has(${JSON.stringify(THEME_PARAM)})){query.delete(${JSON.stringify(EMBED_PARAM)});query.delete(${JSON.stringify(THEME_PARAM)});const rest=query.toString();try{history.replaceState(history.state,"",location.pathname+(rest?"?"+rest:"")+location.hash)}catch{}}}catch{}})()`;
