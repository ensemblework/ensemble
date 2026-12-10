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

/** Development-only pages (`app/dev`). They answer 404 in production builds and need no account. */
const DEV_ONLY = new Set(["/dev/ink", "/dev/annotate"]);

/** A development-only page (the ink harness), whether or not this build serves it. */
export function isDevOnlyRoute(pathname: string): boolean {
  return DEV_ONLY.has(pathname);
}

export function isDevRoute(pathname: string): boolean {
  return (process.env.NODE_ENV !== "production" || process.env.ENSEMBLE_INK_HARNESS === "1") && DEV_ONLY.has(pathname);
}

export function isAppRoute(pathname: string): boolean {
  if (EXACT.has(pathname) || isDevRoute(pathname)) return true;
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
