import { AppColorTheme } from "@ensemble/shared-types";
import { BadPathError, normalizePath } from "@ensemble/shared-types/modules";
import { NextResponse, type NextRequest } from "next/server";
import { isAnonymousAsset } from "@/lib/anonymous-asset";
import { NOT_FOUND_SHELL_HEADER, isAppRoute, isDevOnlyRoute, isDevRoute } from "@/lib/app-routes";
import { isExcalidrawAsset } from "@/lib/excalidraw-assets";
import { cleanContextHref } from "@/lib/context-href";
import { resolveHubApi } from "./lib/hub-origin";
import { sessionCookieDelete } from "./lib/session-cookie";
import { ensembleCookieName } from "@ensemble/shared-types/cookie-site";

const SESSION_COOKIE = ensembleCookieName("session", process.env.ENSEMBLE_COOKIE_NAMESPACE);

const PUBLIC = new Set(["/login", "/signup", "/forgot", "/reset", "/verify", "/oauth"]);
const API = resolveHubApi({
  NEXT_PUBLIC_HUB_API: process.env.NEXT_PUBLIC_HUB_API,
  NODE_ENV: process.env.NODE_ENV,
});

/** Document loads only. RSC payloads and prefetches must not wait on auth. */
function wantsHtml(request: NextRequest): boolean {
  if (request.headers.get("rsc") === "1") return false;
  if (request.headers.get("next-router-prefetch") === "1") return false;
  if (request.headers.get("purpose") === "prefetch") return false;
  return (request.headers.get("accept") ?? "").includes("text/html");
}

function unavailable(request: NextRequest, commitUrl: boolean) {
  const url = request.nextUrl.clone();
  url.pathname = "/unavailable";
  url.search = "";
  // A document load keeps the 404 on the requested path. A client navigation
  // follows a redirect so the address bar lands on the in-shell 404 page.
  if (commitUrl) return NextResponse.redirect(url);
  return NextResponse.rewrite(url, { status: 404 });
}

/**
 * An unknown address goes on to Next untouched. It reaches no page, so Next answers 404 with `app/not-found.tsx`
 * and the address bar keeps the URL. No rewrite: under `next start` bound to a host name (`-H`, or a container),
 * a rewrite's address no longer matches the server's own and Next proxies it, which loses the 404 (a 200, or a 500).
 * Signed in, a request header asks the page for the card inside the hub.
 */
function notFoundPage(request: NextRequest, shell: boolean, carry?: NextResponse) {
  const headers = new Headers(request.headers);
  headers.delete(NOT_FOUND_SHELL_HEADER);
  if (shell) headers.set(NOT_FOUND_SHELL_HEADER, "1");
  const response = NextResponse.next({ request: { headers } });
  for (const name of ["ensemble_accent", "ensemble_color_theme"]) {
    const cookie = carry?.cookies.get(name);
    if (cookie) response.cookies.set(name, cookie.value, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 400 });
  }
  return response;
}

function isDataRequest(request: NextRequest): boolean {
  if (request.headers.get("rsc") === "1") return true;
  if (request.headers.get("next-router-prefetch") === "1") return true;
  if (request.headers.get("purpose") === "prefetch") return true;
  return false;
}

function loginRedirect(request: NextRequest, dropCookie: boolean) {
  const url = request.nextUrl.clone();
  const next = url.pathname + url.search;
  url.pathname = "/login";
  url.search = "";
  if (next !== "/") url.searchParams.set("next", next);
  const response = NextResponse.redirect(url);
  if (dropCookie) {
    const cookie = sessionCookieDelete(process.env.ENSEMBLE_COOKIE_DOMAIN, process.env.ENSEMBLE_COOKIE_NAMESPACE);
    response.cookies.delete(cookie);
  }
  return response;
}

/**
 * A missing cookie never receives the hub shell. A present cookie is checked
 * against `/api/auth/me` on HTML document loads so a stale session does not
 * paint chrome before the client redirect. RSC and prefetch skip that hop.
 */
export async function middleware(request: NextRequest) {
  let pathname = request.nextUrl.pathname;
  // The whiteboard's fonts (file names are case-sensitive, so before normalizing): the copied files, and a plain
  // 404 for anything else in their folder.
  if (pathname.startsWith("/excalidraw-assets/")) {
    return isExcalidrawAsset(pathname) ? NextResponse.next() : new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  try {
    pathname = normalizePath(pathname);
  } catch (error) {
    if (error instanceof BadPathError) return unavailable(request, !wantsHtml(request));
  }
  if (
    pathname.startsWith("/api") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/templates/") ||
    pathname.startsWith("/fonts/") ||
    pathname === "/health" ||
    isAnonymousAsset(pathname)
  ) {
    return NextResponse.next();
  }
  // A development-only page in a build that leaves it out: a plain 404 from here.
  if (isDevOnlyRoute(pathname) && !isDevRoute(pathname)) {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  if (PUBLIC.has(pathname) || isDevRoute(pathname)) return NextResponse.next();
  // Context's old widgets view and its removed tabs, and Files' old Connected items view, answer with a
  // redirect to the current page; the pages do the same in the packaged UI, which has no middleware.
  const moved = pathname === "/context" ? cleanContextHref(request.nextUrl.searchParams) : pathname === "/files" && request.nextUrl.searchParams.get("view") === "apps" ? "/files" : null;
  if (moved) return NextResponse.redirect(new URL(moved, request.url));
  // Public links: anyone with the address, signed in or not (docs/29 §7).
  if (/^\/p\/[A-Za-z0-9_-]{20,64}$/.test(pathname)) return NextResponse.next();
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  const unknown = !isAppRoute(pathname);
  // Unknown URLs are not login walls. No session gets the standalone 404, a
  // session the card inside the hub; both answer 404 (notFoundPage). There is
  // no catch-all page under the hub layout: notFound() there answers 200,
  // because (hub)/loading.tsx sends the response before the page runs.
  if (unknown && !session) return notFoundPage(request, false);
  if (!session) return loginRedirect(request, false);
  // RSC and prefetch must not wait on /api/auth/me. A slow auth check (the
  // fetch below is capped at 1.2s) aborts the in-flight prefetch when the
  // person clicks, and Next then drops that first click on gated routes
  // such as Metrics. Document loads still check the session. An unknown URL
  // is treated as a document even when Accept is */*, so curl gets a 404.
  if (isDataRequest(request)) return unknown ? notFoundPage(request, true) : NextResponse.next();
  if (!unknown && !wantsHtml(request)) return NextResponse.next();
  try {
    const me = await fetch(`${API}/api/auth/me`, {
      headers: { cookie: `${SESSION_COOKIE}=${session}` },
      cache: "no-store",
      signal: AbortSignal.timeout(1200),
    });
    // Only an explicit 401 means the session is invalid. A restart, a network
    // blip, or a 5xx must not delete the cookie or bounce the user to login.
    if (me.status === 401) return loginRedirect(request, true);
    if (!me.ok) return unknown ? notFoundPage(request, true) : NextResponse.next();
    const response = NextResponse.next();
    let devTools = false;
    try {
      const body = (await me.json()) as {
        onboardingComplete?: boolean;
        modules?: string | null;
        devTools?: boolean;
        appearance?: { accent?: string; accentCustom?: string | null; accentAt?: number; colorTheme?: string };
      };
      devTools = body.devTools === true;
      // A CLI login approval must not be lost to onboarding; the code expires in minutes.
      if (body.onboardingComplete === false && pathname !== "/start" && pathname !== "/link") {
        const start = request.nextUrl.clone();
        start.pathname = "/start";
        start.search = "";
        return NextResponse.redirect(start);
      }
      // A feature that is off stays on its own URL. The shell shows an enable
      // landing. Data routes stay refused until the feature is turned on.
      const custom = body.appearance?.accentCustom;
      const accent = body.appearance?.accent;
      const stamp = typeof body.appearance?.accentAt === "number" ? body.appearance.accentAt : 0;
      const value =
        typeof custom === "string" && /^#[0-9a-fA-F]{6}$/.test(custom)
          ? `c:${custom}`
          : typeof accent === "string" && /^[a-z]+$/.test(accent)
            ? accent
            : "";
      const palette = AppColorTheme.safeParse(body.appearance?.colorTheme);
      if (palette.success) response.cookies.set("ensemble_color_theme", `${palette.data}@${stamp}`, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 400 });
      if (value) {
        response.cookies.set("ensemble_accent", `${value}@${stamp}`, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 400 });
      }
    } catch {
      return unknown ? notFoundPage(request, true) : NextResponse.next();
    }
    if (pathname === "/marketplace" || pathname.startsWith("/marketplace/")) {
      response.headers.set("x-robots-tag", "noindex, nofollow");
      if (!devTools) return unavailable(request, !wantsHtml(request));
    }
    if (unknown) return notFoundPage(request, true, response);
    return response;
  } catch {
    return unknown ? notFoundPage(request, true) : NextResponse.next();
  }
}

export const config = {
  matcher: [
    "/((?!api/|health$|pyodide/|_next/static|_next/image|templates/|fonts/|providers/[a-z0-9-]+\\.svg$|doodles/[a-z0-9-]+\\.svg$|spelling/en-(?:us|gb)\\.(?:aff|dic)$|brand/(?:favicon|mark|apple)-[a-f0-9]{12}\\.(?:ico|png|svg)$|icon\\.svg|favicon\\.ico|robots\\.txt|apple-icon(?:\\.png)?|apple-touch-icon\\.png|manifest\\.webmanifest|site\\.webmanifest|icon(?:-maskable)?-\\d+\\.png|brand-icon-\\d+\\.png|og-image\\.png|opengraph-image|twitter-image|offline\\.html|404\\.html|500\\.html).*)",
  ],
};
