import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { NextRequest } from "next/server";
import { APP_CATCH_ALL_PREFIXES, APP_DYNAMIC_PREFIXES, APP_EXACT_ROUTES, NOT_FOUND_SHELL_HEADER, isAppRoute } from "./app-routes";
import { middleware } from "../middleware";

const APP = join(import.meta.dirname, "../app");

function pageFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) pageFiles(path, out);
    else if (name === "page.tsx") out.push(path);
  }
  return out;
}

function routeOf(file: string): string | null {
  const rel = relative(APP, file).replace(/\\/g, "/").replace(/(^|\/)page\.tsx$/, "");
  const parts = rel.split("/").filter((part) => part && !part.startsWith("("));
  if (parts.some((part) => part.startsWith("[..."))) return null;
  const route = `/${parts.map((part) => (part.startsWith("[") ? ":id" : part)).join("/")}`;
  return route === "/" ? "/" : route.replace(/\/$/, "");
}

/** The middleware handed the request on to Next untouched, with the not-found shell header set or not. */
function handedOn(response: Response, shell: boolean, label = "") {
  assert.equal(response.headers.get("location"), null, label);
  assert.equal(response.headers.get("x-middleware-rewrite"), null, `${label}: no rewrite, which a host-bound next start turns into a proxy`);
  assert.equal(response.headers.get("x-middleware-next"), "1", label);
  assert.equal(response.headers.get(`x-middleware-request-${NOT_FOUND_SHELL_HEADER}`), shell ? "1" : null, label);
}

test("the middleware route list matches the pages on disk", () => {
  const seen = new Set<string>();
  for (const file of pageFiles(APP)) {
    const route = routeOf(file);
    if (!route) continue;
    seen.add(route);
    if (route.includes(":id")) {
      const prefix = route.slice(0, route.indexOf(":id"));
      assert.ok(APP_DYNAMIC_PREFIXES.includes(prefix), prefix);
      assert.equal(isAppRoute(`${prefix}abc`), true);
      assert.equal(isAppRoute(`${prefix}abc/more`), false);
    } else {
      assert.equal(isAppRoute(route), true, route);
    }
  }
  for (const route of APP_EXACT_ROUTES) assert.equal(seen.has(route), true, route);
  for (const prefix of APP_CATCH_ALL_PREFIXES) {
    assert.ok(pageFiles(APP).some((file) => relative(APP, file).replace(/\\/g, "/").includes(`${prefix.slice(1)}[...`)), prefix);
    assert.equal(isAppRoute(`${prefix}r/abc`), true);
    assert.equal(isAppRoute(prefix), false);
  }
  assert.equal(isAppRoute("/missing"), false);
  assert.equal(isAppRoute("/no-such-page"), false);
  assert.equal(isAppRoute("/code/nope"), false);
});

test("the index of a section without its own list sends you to where that list lives", () => {
  const targets: Array<[string, string]> = [
    ["/tasks", "/board"],
    ["/spaces", "/settings?tab=spaces"],
    ["/projects", "/context?tab=projects"],
  ];
  for (const [route, target] of targets) {
    assert.equal(isAppRoute(route), true, route);
    const page = readFileSync(join(APP, `(hub)${route}/page.tsx`), "utf8");
    assert.match(page, new RegExp(`redirect\\("${target.replace(/[?]/g, "\\$&")}"\\)`), route);
  }
});

test("a signed-out unknown URL goes on to the standalone 404, and a real page still asks for login", async () => {
  for (const path of ["/no-such-page", "/missing", "/lost-and-found/x"]) {
    handedOn(await middleware(new NextRequest(`http://localhost:3000${path}`)), false, path);
  }
  // A shell header sent by the browser is dropped.
  const spoofed = await middleware(new NextRequest("http://localhost:3000/no-such-page", { headers: { [NOT_FOUND_SHELL_HEADER]: "1" } }));
  // The override list names every header the page gets; a header left off it is removed.
  const kept = spoofed.headers.get("x-middleware-override-headers");
  assert.notEqual(kept, null);
  assert.equal(kept?.split(",").includes(NOT_FOUND_SHELL_HEADER), false);
  assert.equal(spoofed.headers.get(`x-middleware-request-${NOT_FOUND_SHELL_HEADER}`), null);
  const today = await middleware(new NextRequest("http://localhost:3000/today"));
  assert.match(today.headers.get("location") ?? "", /\/login\?next=%2Ftoday$/);
});

test("recovery and verification pages work without a browser session", async () => {
  for (const path of ["/forgot", "/reset", "/verify"]) {
    const response = await middleware(new NextRequest(`http://localhost:3000${path}`));
    assert.equal(response.headers.get("location"), null, path);
    assert.equal(response.headers.get("x-middleware-next"), "1", path);
  }
});

test("MCP consent is a standalone public page and never loses its request to login or onboarding", async () => {
  const original = globalThis.fetch;
  let authReads = 0;
  globalThis.fetch = async () => {
    authReads++;
    return Response.json({ onboardingComplete: false });
  };
  try {
    const url = `http://localhost:3000/oauth?request=ens_oauth_request_${"a".repeat(43)}`;
    for (const cookie of ["", "ensemble_session=present"]) {
      const response = await middleware(new NextRequest(url, { headers: { accept: "text/html", ...(cookie ? { cookie } : {}) } }));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("x-middleware-rewrite"), null);
      assert.equal(response.headers.get("x-middleware-next"), "1");
    }
    assert.equal(authReads, 0);
    handedOn(await middleware(new NextRequest("http://localhost:3000/oauth/not-a-page")), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("a signed-in data request for an unknown URL goes on to the hub's 404 without an auth read", async () => {
  const original = globalThis.fetch;
  let authReads = 0;
  globalThis.fetch = (async () => {
    authReads++;
    return Response.json({ onboardingComplete: true });
  }) as typeof fetch;
  try {
    for (const header of ["rsc", "next-router-prefetch"]) {
      const response = await middleware(new NextRequest("http://localhost:3000/no-such-page", { headers: { [header]: "1", cookie: "ensemble_session=present" } }));
      handedOn(response, true, header);
    }
    handedOn(await middleware(new NextRequest("http://localhost:3000/today", { headers: { rsc: "1", cookie: "ensemble_session=present" } })), false, "/today");
    assert.equal(authReads, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test("app/not-found.tsx is the static 404 for every unknown address: no request API, which would make every id route answer 500", () => {
  const root = readFileSync(join(APP, "not-found.tsx"), "utf8");
  assert.match(root, /BrandStatus kind="404"/);
  // Next renders the root not-found inside every route: headers()/cookies() here turn id routes dynamic at runtime (500).
  assert.doesNotMatch(root, /from "next\/headers"|await (headers|cookies)\(/);
  const shell = readFileSync(join(APP, "../components/brand/hub-not-found-shell.tsx"), "utf8");
  assert.match(shell, /<HubLayout>/);
  assert.match(shell, /BrandStatus kind="404" shell/);
  assert.match(readFileSync(join(APP, "(hub)/not-found.tsx"), "utf8"), /BrandStatus kind="404" shell/);
  // The desktop app serves lost/index.html for an address it does not have.
  assert.match(readFileSync(join(APP, "(hub)/lost/page.tsx"), "utf8"), /BrandStatus kind="404" shell/);
});

test("no catch-all page sits under the hub layout, where notFound() answers 200 behind loading.tsx", () => {
  const catchAlls = pageFiles(APP)
    .map((file) => relative(APP, file).replace(/\\/g, "/"))
    .filter((file) => /^(\([^/]+\)\/)*\[\.\.\./.test(file));
  assert.deepEqual(catchAlls, []);
});

test("a signed-in document for an unknown URL is a 404 inside the hub", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ onboardingComplete: true, appearance: { accent: "violet", accentAt: 1, colorTheme: "lagoon" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  try {
    const response = await middleware(
      new NextRequest("http://localhost:3000/no-such-page", {
        headers: { cookie: "ensemble_session=present" },
      }),
    );
    handedOn(response, true);
    assert.match(response.headers.get("set-cookie") ?? "", /ensemble_accent=violet(?:@|%40)1/);
    assert.match(response.headers.get("set-cookie") ?? "", /ensemble_color_theme=lagoon(?:@|%40)1/);
  } finally {
    globalThis.fetch = original;
  }
});

test("a stale session on an unknown URL still goes to login", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response("no", { status: 401 })) as typeof fetch;
  try {
    const response = await middleware(
      new NextRequest("http://localhost:3000/no-such-page", {
        headers: { accept: "text/html", cookie: "ensemble_session=stale" },
      }),
    );
    assert.match(response.headers.get("location") ?? "", /\/login\?next=%2Fno-such-page$/);
  } finally {
    globalThis.fetch = original;
  }
});

test("a production build without the ink harness answers /dev/ink with a real 404, signed in or not", async () => {
  const env = process.env as Record<string, string | undefined>;
  const before = { node: env.NODE_ENV, harness: env.ENSEMBLE_INK_HARNESS };
  env.NODE_ENV = "production";
  delete env.ENSEMBLE_INK_HARNESS;
  try {
    for (const cookie of ["", "ensemble_session=present"]) {
      const response = await middleware(new NextRequest("http://localhost:3000/dev/ink", { headers: { accept: "text/html", ...(cookie ? { cookie } : {}) } }));
      assert.equal(response.status, 404);
      assert.equal(response.headers.get("x-middleware-rewrite"), null, "answered here, not rewritten");
      assert.equal(response.headers.get("x-middleware-next"), null);
      assert.equal(await response.text(), "Not found");
    }
    env.ENSEMBLE_INK_HARNESS = "1";
    const measured = await middleware(new NextRequest("http://localhost:3000/dev/ink"));
    assert.equal(measured.headers.get("x-middleware-next"), "1", "a build made to measure the stroke budget serves it");
  } finally {
    env.NODE_ENV = before.node;
    if (before.harness === undefined) delete env.ENSEMBLE_INK_HARNESS;
    else env.ENSEMBLE_INK_HARNESS = before.harness;
  }
});
