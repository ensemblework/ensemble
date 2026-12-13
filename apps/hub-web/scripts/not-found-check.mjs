#!/usr/bin/env node
/**
 * Unknown addresses against the built Hub under `next start`: each must answer 404 with the branded page.
 * The middleware unit tests (lib/app-routes.test.ts) check the middleware's own response; only a running
 * server shows the status the browser gets. The server runs twice: on its default host, and bound to one with
 * `--hostname`, as in a container, where Next turns a middleware rewrite into a proxy that loses the 404.
 * Run `pnpm build` first.
 *
 *   pnpm --filter @ensemble/hub-web check:not-found
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";

const app = join(import.meta.dirname, "..");
if (!existsSync(join(app, process.env.NEXT_DIST_DIR ?? ".next", "BUILD_ID"))) {
  console.error("No production build here. Run `pnpm --filter @ensemble/hub-web build` first.");
  process.exit(1);
}

const DOCUMENT = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const SIGNED_IN = { cookie: "ensemble_session=not-found-check" };
const NOT_FOUND_TITLE = /<title>Page not found/;

/** Signed-out document loads: addresses the middleware hands on, and addresses it does not see. */
const SIGNED_OUT = ["/no-such-page", "/dev", "/dev/other", "/code/nope", "/tasks/a/b", "/missing", "/fonts/nope", "/templates/nope", "/doodles/nope.svg", "/icon-9999.png"];

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

let origin = "";
async function get(path, headers) {
  const response = await fetch(`${origin}${path}`, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
  return { status: response.status, location: response.headers.get("location") ?? "", type: response.headers.get("content-type") ?? "", body: await response.text() };
}

const failures = [];
function expect(ok, label, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${got}`);
  if (!ok) failures.push(label);
}

const next = createRequire(join(app, "package.json")).resolve("next/dist/bin/next");

/** One `next start`, on the default host or bound to `hostname`, and every check against it. */
async function run(hostname) {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  const mode = hostname ? `--hostname ${hostname}` : "default host";
  console.log(`\nnext start, ${mode}`);
  const server = spawn(process.execPath, [next, "start", "--port", String(port), ...(hostname ? ["--hostname", hostname] : [])], {
    cwd: app,
    // next.config.ts refuses to load without NEXT_PUBLIC_HUB_API; its /api rewrite is not used here.
    env: { NEXT_PUBLIC_HUB_API: "https://api.example.com", ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (chunk) => (log += chunk));
  server.stderr.on("data", (chunk) => (log += chunk));
  try {
    const deadline = Date.now() + 90_000;
    for (;;) {
      if (server.exitCode !== null) throw new Error(`next start exited (${server.exitCode})`);
      try {
        if ((await get("/login", DOCUMENT)).status === 200) break;
      } catch {}
      if (Date.now() > deadline) throw new Error("next start did not answer /login within 90 s");
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(true, `${mode}: GET /login`, "200");

    for (const path of SIGNED_OUT) {
      const response = await get(path, DOCUMENT);
      const page = NOT_FOUND_TITLE.test(response.body);
      expect(response.status === 404 && page, `${mode}: signed out GET ${path}`, `${response.status}${page ? ", not-found page" : ""}`);
    }

    // The session check calls the build's NEXT_PUBLIC_HUB_API, which a check has no account on. Any answer but an
    // explicit 401 keeps the 404 inside the hub; a 401 sends the stale session to login. Never a 200.
    const signedIn = await get("/no-such-page", { ...DOCUMENT, ...SIGNED_IN });
    const toLogin = signedIn.status === 307 && /\/login\?next=%2Fno-such-page$/.test(signedIn.location);
    expect((signedIn.status === 404 && NOT_FOUND_TITLE.test(signedIn.body)) || toLogin, `${mode}: signed in GET /no-such-page`, toLogin ? "307 to login (the API said 401)" : String(signedIn.status));

    // A client navigation's data request answers 404 too; the router then loads the document, which is the 404 above.
    const data = await get("/no-such-page", { ...SIGNED_IN, rsc: "1" });
    expect(data.status === 404, `${mode}: signed in RSC /no-such-page`, `${data.status} ${data.type}`);
  } catch (error) {
    failures.push(`${mode}: ${error}`);
    console.error(String(error));
    console.error(log.slice(-4000));
  } finally {
    server.kill("SIGTERM");
    await new Promise((resolve) => (server.exitCode !== null ? resolve() : server.once("exit", resolve)));
  }
}

await run(null);
await run("127.0.0.1");

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nEvery unknown address answers 404 under next start.");
