/**
 * Node's pages as the Hub's native view draws them: the same pages as the site's `app/(app)` routes, matched by
 * their path. Pure, so it is tested (routes.test.ts) and kept in step with the folders under `app/(app)`.
 */

export type NativeRoute =
  | "chat"
  | "room"
  | "node"
  | "card"
  | "new"
  | "search"
  | "settings"
  | "routines"
  | "sessions"
  | "computers"
  | "connections"
  | "requests";

/** The site's `app/(app)` folders, each a page here. `activity` goes to the chats, as the site's page redirects. */
export const NATIVE_SECTIONS: Readonly<Record<string, NativeRoute>> = {
  chat: "chat",
  r: "room",
  n: "node",
  c: "card",
  new: "new",
  search: "search",
  settings: "settings",
  routines: "routines",
  sessions: "sessions",
  computers: "computers",
  connections: "connections",
  requests: "requests",
  activity: "chat",
};

/** The page and its parameter (`/r/abc` is the room abc). Anything else, Node's home `/` included, is the chats. */
export function matchNative(pathname: string): { route: NativeRoute; params: Record<string, string> } {
  const [section = "", id, ...rest] = pathname.split("/").slice(1);
  const route = NATIVE_SECTIONS[section];
  if (!route) return { route: "chat", params: {} };
  const key = route === "room" ? "roomId" : route === "node" ? "nodeId" : route === "card" ? "cardId" : null;
  if (!key) return rest.length || id ? { route: id ? "chat" : route, params: {} } : { route, params: {} };
  if (!id || rest.length) return { route: "chat", params: {} };
  let value: string;
  try {
    value = decodeURIComponent(id);
  } catch {
    return { route: "chat", params: {} };
  }
  return { route, params: { [key]: value } };
}

/** A Node path split into its page, query and hash (`/r/a?x=1#m` → `/r/a`, `?x=1`, `#m`). */
export function splitPath(path: string): { pathname: string; search: string; hash: string } {
  const url = new URL(path.startsWith("/") ? path : `/${path}`, "https://node.invalid");
  return { pathname: url.pathname, search: url.search, hash: url.hash };
}
