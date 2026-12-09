/**
 * Pages that exist on their own, apart from the hub catch-all.
 * An unknown URL is not in this set: signed-in visitors get the in-shell 404,
 * signed-out visitors get the standalone page.
 */
const EXACT = new Set([
  "/",
  "/login",
  "/signup",
  "/forgot",
  "/reset",
  "/verify",
  "/oauth",
  "/link",
  "/today",
  "/morning-brief",
  "/board",
  "/needs-me",
  "/runs",
  "/context",
  "/skills",
  "/workspace",
  "/code",
  "/code/review",
  "/nodes",
  "/metrics",
  "/meetings",
  "/routines",
  "/recap",
  "/completed",
  "/trash",
  "/connect",
  "/settings",
  "/start",
  "/spaces",
  "/spaces/new",
  "/shared",
  "/shared-by-me",
  "/welcome",
  "/unavailable",
  "/diagrams",
  "/whiteboard",
  "/plots",
  "/files",
  "/pages",
  "/marketplace",
  "/projects",
  "/tasks",
  "/lost",
]);

/** One dynamic segment under a real page, such as /tasks/:id. */
const ONE_SEGMENT = ["/tasks/", "/pages/", "/files/", "/projects/", "/plots/", "/diagrams/", "/whiteboard/", "/connect/", "/marketplace/", "/shared/", "/p/"];

/** Any path under a page that hands it on: the Nodes tab shows Ensemble Node's page of that path. */
const ANY_DEPTH = ["/nodes/"];

export function isAppRoute(pathname: string): boolean {
  if (EXACT.has(pathname)) return true;
  if (ANY_DEPTH.some((prefix) => pathname.startsWith(prefix) && pathname.length > prefix.length)) return true;
  for (const prefix of ONE_SEGMENT) {
    if (!pathname.startsWith(prefix)) continue;
    const rest = pathname.slice(prefix.length);
    if (rest.length > 0 && !rest.includes("/")) return true;
  }
  return false;
}

export const APP_EXACT_ROUTES: readonly string[] = [...EXACT];
export const APP_DYNAMIC_PREFIXES: readonly string[] = ONE_SEGMENT;
export const APP_CATCH_ALL_PREFIXES: readonly string[] = ANY_DEPTH;
