import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { BROWSER_SESSION_REQUIRED } from "../bridge/auth.js";
import { createHttpHarness, type HttpHarness, type HttpUser } from "../test/http.js";
import { cliAuthRouteCoverage, type RouteCheck } from "../test/route-coverage.js";

const originalEnv = { ...process.env };
process.env.NODE_ENV = "test";
process.env.HUB_WEB_ORIGIN = "http://hub.example.test";
process.env.HUB_API_PUBLIC_URL = "http://api.example.test";

const harness: HttpHarness = await createHttpHarness();
const { sseHub } = await import("../lib/sse.js");
const covered = new Map<string, Set<RouteCheck>>();

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

after(async () => {
  try {
    for (const [route, checks] of Object.entries(cliAuthRouteCoverage)) {
      for (const check of checks) assert.ok(covered.get(route)?.has(check), `Unexecuted CLI auth coverage claim: ${check} ${route}`);
    }
  } finally {
    await harness.close();
    process.env = originalEnv;
  }
});

function routeKey(method: string, url: string): string {
  return `${method} ${url.split("?")[0]}`;
}

function track(method: string, url: string, check: RouteCheck): void {
  const key = routeKey(method, url);
  const checks = covered.get(key) ?? new Set<RouteCheck>();
  checks.add(check);
  covered.set(key, checks);
}

async function inject(method: InjectOptions["method"], url: string, check: RouteCheck, options: Omit<InjectOptions, "method" | "url"> = {}) {
  const response = await harness.app.inject({ ...options, method, url });
  track(String(method), url, check);
  return response;
}

type Scope = "mcp" | "runner" | "web" | "transfer" | "mobile";

async function start(scopes: Scope[], clientName = "VS Code", platform = "darwin") {
  const response = await inject("POST", "/api/cli/auth/start", "happy-path", {
    payload: { clientName, platform, version: "0.1.0", scopes },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<{
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    verificationUriComplete: string;
    expiresIn: number;
    interval: number;
  }>();
}

async function approve(user: HttpUser, userCode: string, scopes: Scope[], decision: "approve" | "deny" = "approve", check: RouteCheck = "happy-path") {
  const response = await inject("POST", "/api/cli/auth/approve", check, {
    headers: { cookie: user.cookie },
    payload: { userCode, scopes, decision },
  });
  return response;
}

async function token(deviceCode: string, check: RouteCheck = "happy-path") {
  return inject("POST", "/api/cli/auth/token", check, { payload: { deviceCode } });
}

test("start, browser request, approve, token, bridge access, MCP gate, pairing, single-use, and logout", async () => {
  const user = await harness.asUser("cli-success@example.test");
  await harness.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  await harness.prisma.task.create({ data: { userId: user.id, title: "CLI visible task", status: "todo", todayFocus: "keep" } });

  const started = await start(["mcp", "runner"], "Akash MacBook");
  assert.match(started.deviceCode, /^[\w-]+$/);
  assert.match(started.userCode, /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(started.verificationUri, "http://hub.example.test/link");
  assert.equal(started.verificationUriComplete, `http://hub.example.test/link?code=${encodeURIComponent(started.userCode)}`);
  assert.equal(started.expiresIn, 600);
  assert.equal(started.interval, 5);

  const request = await inject("GET", `/api/cli/auth/request?code=${started.userCode.replace("-", "").toLowerCase()}`, "happy-path", {
    headers: { cookie: user.cookie },
  });
  assert.equal(request.statusCode, 200, request.body);
  assert.deepEqual(request.json().scopes, ["mcp", "runner"]);
  assert.equal(typeof request.json().requestedFrom, "string");
  assert.equal(request.json().sameNetwork, true);

  const approved = await approve(user, started.userCode.toLowerCase(), ["mcp", "runner"]);
  assert.equal(approved.statusCode, 200, approved.body);
  assert.deepEqual(approved.json(), { ok: true, scopes: ["mcp", "runner"] });

  const issued = await token(started.deviceCode);
  assert.equal(issued.statusCode, 200, issued.body);
  const body = issued.json<{
    token: string;
    tokenId: string;
    scopes: string[];
    account: { email: string; name: string };
    apiBase: string;
    appUrl: string;
    pairingCode: string;
    pairingExpiresAt: string;
  }>();
  assert.match(body.token, /^ens_/);
  assert.deepEqual(body.scopes, ["mcp", "runner"]);
  assert.equal(body.account.email, user.email);
  assert.equal(body.apiBase, "http://api.example.test");
  assert.equal(body.appUrl, "http://hub.example.test");
  assert.match(body.pairingCode, /^[A-Z0-9]{8}$/);
  const exchanged = await harness.prisma.cliAuthRequest.findFirstOrThrow({ where: { tokenId: body.tokenId } });
  assert.equal(exchanged.requestIp, null);
  assert.equal((await harness.prisma.apiToken.findUniqueOrThrow({ where: { id: body.tokenId } })).accountId, user.id, "the key knows the account that approved it");
  assert.ok(Date.parse(body.pairingExpiresAt) > Date.now());

  const today = await harness.app.inject({ method: "GET", url: "/api/bridge/today", headers: { authorization: `Bearer ${body.token}` } });
  assert.equal(today.statusCode, 200, today.body);
  assert.match(today.body, /CLI visible task/);

  const mcpGate = await harness.app.inject({ method: "GET", url: "/mcp", headers: { authorization: `Bearer ${body.token}` } });
  assert.equal(mcpGate.statusCode, 405, mcpGate.body);

  const registered = await harness.app.inject({
    method: "POST",
    url: "/api/devices/register",
    payload: { code: body.pairingCode, name: "Akash MacBook", platform: "macos", appVersion: "cli-test", capabilities: {} },
  });
  assert.equal(registered.statusCode, 201, registered.body);
  const deviceToken = registered.json<{ token: string; device: { id: string } }>();
  const selfDelete = await harness.app.inject({ method: "DELETE", url: "/api/devices/self", headers: { authorization: `Bearer ${deviceToken.token}` } });
  assert.equal(selfDelete.statusCode, 204, selfDelete.body);
  assert.ok((await harness.prisma.device.findUnique({ where: { id: deviceToken.device.id } }))?.revokedAt);

  const secondToken = await token(started.deviceCode, "invalid-input");
  assert.equal(secondToken.statusCode, 400);
  assert.equal(secondToken.json().error, "expired_token");

  const logout = await inject("POST", "/api/cli/logout", "happy-path", { headers: { authorization: `Bearer ${body.token}` } });
  assert.equal(logout.statusCode, 204, logout.body);
  const revoked = await harness.app.inject({ method: "GET", url: "/api/bridge/today", headers: { authorization: `Bearer ${body.token}` } });
  assert.equal(revoked.statusCode, 401, revoked.body);
});

test("deny is visible to the polling device as access_denied", async () => {
  const user = await harness.asUser("cli-deny@example.test");
  const started = await start(["mcp"], "Denied CLI");
  const denied = await approve(user, started.userCode, ["mcp"], "deny");
  assert.equal(denied.statusCode, 200, denied.body);
  assert.deepEqual(denied.json(), { ok: true, scopes: [] });
  const polled = await token(started.deviceCode, "invalid-input");
  assert.equal(polled.statusCode, 400);
  assert.equal(polled.json().error, "access_denied");
});

test("pending, fast poll and expired requests return the device-login errors", async () => {
  const pending = await start(["mcp"], "Pending CLI");
  const first = await token(pending.deviceCode, "invalid-input");
  assert.equal(first.statusCode, 400);
  assert.equal(first.json().error, "authorization_pending");
  const second = await token(pending.deviceCode, "invalid-input");
  assert.equal(second.statusCode, 400);
  assert.equal(second.json().error, "slow_down");

  const expired = await start(["mcp"], "Expired CLI");
  await harness.prisma.cliAuthRequest.updateMany({ where: { deviceCodeHash: sha256(expired.deviceCode) }, data: { expiresAt: new Date(0) } });
  const polled = await token(expired.deviceCode, "invalid-input");
  assert.equal(polled.statusCode, 400);
  assert.equal(polled.json().error, "expired_token");
});

test("unknown request code and invalid start body are rejected", async () => {
  const user = await harness.asUser("cli-unknown@example.test");
  const unknown = await inject("GET", "/api/cli/auth/request?code=BCDF-GHJK", "unknown-id", { headers: { cookie: user.cookie } });
  assert.equal(unknown.statusCode, 404, unknown.body);
  const invalid = await inject("POST", "/api/cli/auth/start", "invalid-input", {
    payload: { clientName: "", platform: "darwin", version: "0.1.0", scopes: [] },
  });
  assert.equal(invalid.statusCode, 400, invalid.body);
});

test("runner approval requires a verified email in hosted mode, while MCP-only does not", async () => {
  const user = await harness.asUser("cli-unverified@example.test");
  const previous = { nodeEnv: process.env.NODE_ENV, desktop: process.env.ENSEMBLE_DESKTOP };
  process.env.NODE_ENV = "production";
  process.env.ENSEMBLE_DESKTOP = "0";
  try {
    const runner = await start(["runner"], "Runner CLI");
    const rejected = await approve(user, runner.userCode, ["runner"], "approve", "invalid-input");
    assert.equal(rejected.statusCode, 403, rejected.body);
    assert.equal(rejected.json().code, "EMAIL_UNVERIFIED");

    const mcp = await start(["mcp"], "MCP CLI");
    const approved = await approve(user, mcp.userCode, ["mcp"]);
    assert.equal(approved.statusCode, 200, approved.body);
  } finally {
    process.env.NODE_ENV = previous.nodeEnv;
    process.env.ENSEMBLE_DESKTOP = previous.desktop;
  }
});

test("bearer tokens cannot approve a CLI login request", async () => {
  const user = await harness.asUser("cli-token-auth@example.test");
  const full = await harness.asToken(user, "full");
  const started = await start(["mcp"], "Token Auth CLI");
  const rejected = await inject("POST", "/api/cli/auth/approve", "invalid-input", {
    headers: { authorization: `Bearer ${full.token}` },
    payload: { userCode: started.userCode, scopes: ["mcp"], decision: "approve" },
  });
  assert.equal(rejected.statusCode, 403, rejected.body);
  assert.equal(rejected.json().error, BROWSER_SESSION_REQUIRED);
});

test("the desktop app's sign-in: pairing, a one-time window handoff and a transfer key, but no editor key", async () => {
  const user = await harness.asUser("cli-desktop@example.test");
  await harness.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  const started = await start(["runner", "web", "transfer"], "Mira's laptop");
  assert.equal((await approve(user, started.userCode, ["runner", "web", "transfer"])).statusCode, 200);
  const exchanged = await token(started.deviceCode);
  assert.equal(exchanged.statusCode, 200, exchanged.body);
  const body = exchanged.json<{ token: string | null; pairingCode?: string; webHandoff?: string; transferToken?: string }>();
  assert.equal(body.token, null, "no editor key unless editor access was asked for");
  assert.ok(body.pairingCode);
  assert.ok(body.webHandoff && body.transferToken);
  assert.equal(await harness.prisma.apiToken.count({ where: { userId: user.id, scope: "bridge" } }), 0);

  const handed = await harness.app.inject({ method: "GET", url: `/api/auth/handoff?code=${encodeURIComponent(body.webHandoff)}&to=/pages` });
  assert.equal(handed.statusCode, 302);
  assert.equal(handed.headers.location, "http://hub.example.test/pages");
  const cookies = ([] as string[]).concat(handed.headers["set-cookie"] ?? []);
  const session = cookies.find((cookie) => /session/.test(cookie))!.split(";")[0]!;
  const me = await harness.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: session } });
  assert.equal(me.json<{ user: { email: string } }>().user.email, "cli-desktop@example.test");
  const reused = await harness.app.inject({ method: "GET", url: `/api/auth/handoff?code=${encodeURIComponent(body.webHandoff)}` });
  assert.equal(reused.statusCode, 302);
  assert.match(String(reused.headers.location), /\/login\?expired=desktop$/);
  assert.equal(([] as string[]).concat(reused.headers["set-cookie"] ?? []).length, 0, "a handoff code works once");
  const offsite = await start(["web"], "Other");
  await approve(user, offsite.userCode, ["web"]);
  const second = (await token(offsite.deviceCode)).json<{ webHandoff: string }>();
  const away = await harness.app.inject({ method: "GET", url: `/api/auth/handoff?code=${encodeURIComponent(second.webHandoff)}&to=//evil.example` });
  assert.equal(away.headers.location, "http://hub.example.test/today", "only a path on the Ensemble site");

  const moving = await harness.app.inject({ method: "GET", url: "/api/transfer", headers: { authorization: `Bearer ${body.transferToken}` } });
  assert.equal(moving.statusCode, 200, moving.body);
  const elsewhere = await harness.app.inject({ method: "GET", url: "/api/tasks", headers: { authorization: `Bearer ${body.transferToken}` } });
  assert.equal(elsewhere.statusCode, 403);
});

test("the phone app's sign-in: a mobile key that works like a full key, reaches its computers, and cannot mint keys or approve sign-ins", async () => {
  const user = await harness.asUser("cli-mobile@example.test");
  await harness.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });

  const mixed = await inject("POST", "/api/cli/auth/start", "invalid-input", { payload: { clientName: "Mira's iPhone", platform: "ios", scopes: ["mobile", "mcp"] } });
  assert.equal(mixed.statusCode, 400, "a phone sign-in asks for mobile alone");

  const started = await start(["mobile"], "Mira's iPhone", "ios");
  const request = await inject("GET", `/api/cli/auth/request?code=${started.userCode}`, "happy-path", { headers: { cookie: user.cookie } });
  assert.deepEqual([request.json().scopes, request.json().clientName, request.json().platform], [["mobile"], "Mira's iPhone", "ios"]);
  assert.equal((await approve(user, started.userCode, ["mobile"])).statusCode, 200);
  const exchanged = await token(started.deviceCode);
  assert.equal(exchanged.statusCode, 200, exchanged.body);
  const body = exchanged.json<{ token: string; tokenId: string; scopes: string[]; canWrite: boolean; canUseApps: boolean; pairingCode?: string; webHandoff?: string }>();
  assert.match(body.token, /^ens_/);
  assert.deepEqual([body.scopes, body.canWrite, body.canUseApps], [["mobile"], true, true]);
  assert.equal(body.pairingCode, undefined);
  assert.equal(body.webHandoff, undefined);
  const row = await harness.prisma.apiToken.findUniqueOrThrow({ where: { id: body.tokenId } });
  assert.deepEqual([row.scope, row.name, row.userId, row.accountId], ["mobile", "Mira's iPhone", user.id, user.id]);
  const phone = { authorization: `Bearer ${body.token}` };

  // Settings lists it by the phone's name.
  const listed = await harness.app.inject({ method: "GET", url: "/api/tokens", headers: { cookie: user.cookie } });
  assert.ok(listed.json<{ tokens: Array<{ id: string; name: string; scope: string }> }>().tokens.some((key) => key.id === body.tokenId && key.name === "Mira's iPhone" && key.scope === "mobile"));

  // Like a full key: the rest of Ensemble and Ensemble Node.
  assert.equal((await harness.app.inject({ method: "GET", url: "/api/tasks", headers: phone })).statusCode, 200);
  const nodes = await harness.app.inject({ method: "GET", url: "/api/node/nodes", headers: phone });
  assert.equal(nodes.statusCode, 200, nodes.body);

  // Never mints a key or approves a sign-in: those stay with a signed-in page.
  for (const [url, payload] of [["/api/tokens", { name: "From the phone" }], ["/api/connect/token", {}]] as const) {
    const minted = await harness.app.inject({ method: "POST", url, headers: phone, payload });
    assert.equal(minted.statusCode, 403, `${url}: ${minted.body}`);
    assert.equal(minted.json().error, BROWSER_SESSION_REQUIRED);
  }
  const other = await start(["mcp"], "Someone's laptop");
  const approval = await inject("POST", "/api/cli/auth/approve", "invalid-input", { headers: phone, payload: { userCode: other.userCode, scopes: ["mcp"], decision: "approve" } });
  assert.equal(approval.statusCode, 403, approval.body);
  assert.equal((await inject("GET", `/api/cli/auth/request?code=${other.userCode}`, "unknown-id", { headers: phone })).statusCode, 403);
  assert.equal(await harness.prisma.apiToken.count({ where: { userId: user.id, scope: { in: ["full", "bridge"] } } }), 0);

  // The browser-only routes the phone needs: its computers, pairing one, and the Code tab and terminal there.
  const deviceKey = await harness.asToken(user, "device");
  const computer = await harness.prisma.device.create({
    data: { userId: user.id, name: "Studio Mac", platform: "darwin", appVersion: "0.9.0", tokenId: deviceKey.id, lastSeenAt: new Date(), capabilities: { code: true, browseFiles: true, webEdit: true, webTerminal: true } },
  });
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${computer.id}`) return;
    const data = frame.data as { id: string; method?: string; path?: string; op?: string };
    const answer = frame.event === "code.request" ? { status: 200, body: { echo: { method: data.method, path: data.path } } } : frame.event === "terminal.request" && data.op === "status" ? { status: 200, body: { roots: ["/work"], home: "/work" } } : null;
    if (answer) setTimeout(() => void deviceKey.inject({ method: "POST", url: `/api/devices/self/code-requests/${data.id}`, payload: answer }), 5);
  });
  const others = await Promise.all((["full", "bridge", "device", "hooks", "transfer"] as const).map(async (scope) => [scope, await harness.asToken(user, scope)] as const));
  try {
    const devices = await harness.app.inject({ method: "GET", url: "/api/devices", headers: phone });
    assert.equal(devices.statusCode, 200, devices.body);
    assert.deepEqual(devices.json<{ devices: Array<{ id: string }> }>().devices.map((device) => device.id), [computer.id]);
    const paired = await harness.app.inject({ method: "POST", url: "/api/devices/pair", headers: phone });
    assert.equal(paired.statusCode, 201, paired.body);
    assert.match(paired.json().code, /^[A-Z0-9]{8}$/);

    const code = await harness.app.inject({ method: "POST", url: `/api/devices/${computer.id}/code`, headers: phone, payload: { method: "GET", path: "/api/code/reviews" } });
    assert.equal(code.statusCode, 200, code.body);
    assert.deepEqual(code.json().echo, { method: "GET", path: "/api/code/reviews" });
    const terminal = await harness.app.inject({ method: "POST", url: `/api/devices/${computer.id}/terminal`, headers: phone, payload: { op: "status" } });
    assert.equal(terminal.statusCode, 200, terminal.body);
    assert.deepEqual(terminal.json(), { roots: ["/work"], home: "/work" });
    const refusedCall = await harness.app.inject({ method: "POST", url: `/api/devices/${computer.id}/code`, headers: phone, payload: { method: "GET", path: "/api/terminal/status" } });
    assert.equal(refusedCall.statusCode, 403, "only the listed Code calls, as from the browser");

    // Every other key stays refused there, as before.
    for (const [scope, key] of others) {
      const as = { authorization: `Bearer ${key.token}`, origin: "http://hub.example.test" };
      for (const [method, url, payload] of [
        ["GET", "/api/devices", undefined],
        ["POST", "/api/devices/pair", undefined],
        ["POST", `/api/devices/${computer.id}/code`, { method: "GET", path: "/api/code/reviews" }],
        ["POST", `/api/devices/${computer.id}/terminal`, { op: "status" }],
        ["GET", `/api/devices/${computer.id}/terminal/output?run=none`, undefined],
      ] as const) {
        const response = await harness.app.inject({ method, url, headers: as, ...(payload ? { payload } : {}) });
        assert.equal(response.statusCode, 403, `${scope} on ${method} ${url}: ${response.body}`);
      }
      if (scope !== "full") assert.equal((await harness.app.inject({ method: "GET", url: "/api/node/nodes", headers: as })).statusCode, 403, `${scope} on Node`);
    }
  } finally {
    stop();
  }

  // Revoked from Settings, the phone is signed out.
  assert.equal((await harness.app.inject({ method: "DELETE", url: `/api/tokens/${body.tokenId}`, headers: { cookie: user.cookie } })).statusCode, 204);
  assert.equal((await harness.app.inject({ method: "GET", url: "/api/tasks", headers: phone })).statusCode, 401);
  // Or signs itself out.
  const second = await harness.asToken(user, "mobile");
  assert.equal((await inject("POST", "/api/cli/logout", "happy-path", { headers: { authorization: `Bearer ${second.token}` } })).statusCode, 204);
  assert.equal((await harness.app.inject({ method: "GET", url: "/api/tasks", headers: { authorization: `Bearer ${second.token}` } })).statusCode, 401);
});

test("a phone approved from another space is the account's: listed and signed out from either space, and its own sign-out works whatever space it names", async () => {
  const user = await harness.asUser("cli-mobile-spaces@example.test");
  await harness.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date(), onboardingRole: "student", onboardingCompletedAt: new Date() } });
  const created = await harness.app.inject({ method: "POST", url: "/api/spaces", headers: { cookie: user.cookie }, payload: { name: "Thesis", templateId: "semester-desk", settings: { mode: "fresh" } } });
  assert.equal(created.statusCode, 201, created.body);
  const thesis = created.json<{ space: { id: string } }>().space.id;
  const inThesis = { cookie: `${user.cookie}; ensemble_space=${thesis}` };

  // Approved while the page has the other space open: the key's home is still the account's own space.
  const started = await start(["mobile"], "Mira's iPhone", "ios");
  const approved = await inject("POST", "/api/cli/auth/approve", "happy-path", { headers: inThesis, payload: { userCode: started.userCode, scopes: ["mobile"], decision: "approve" } });
  assert.equal(approved.statusCode, 200, approved.body);
  const body = (await token(started.deviceCode)).json<{ token: string; tokenId: string }>();
  const row = await harness.prisma.apiToken.findUniqueOrThrow({ where: { id: body.tokenId } });
  assert.deepEqual([row.userId, row.accountId], [user.id, user.id]);

  for (const headers of [{ cookie: user.cookie }, inThesis]) {
    const listed = await harness.app.inject({ method: "GET", url: "/api/tokens", headers });
    assert.ok(listed.json<{ tokens: Array<{ id: string }> }>().tokens.some((key) => key.id === body.tokenId), `listed with ${headers.cookie}`);
  }
  assert.equal((await harness.app.inject({ method: "DELETE", url: `/api/tokens/${body.tokenId}`, headers: inThesis })).statusCode, 204);
  assert.equal((await harness.app.inject({ method: "GET", url: "/api/tasks", headers: { authorization: `Bearer ${body.token}` } })).statusCode, 401, "signed out from the other space");

  // The phone's own sign-out revokes its key even when the request names another space.
  const second = await harness.asToken(user, "mobile");
  await harness.prisma.apiToken.update({ where: { id: second.id }, data: { accountId: user.id } });
  const phone = { authorization: `Bearer ${second.token}`, "x-ensemble-space": thesis };
  assert.equal((await harness.app.inject({ method: "GET", url: "/api/tasks", headers: phone })).statusCode, 200, "the key reaches the account's other space");
  assert.equal((await inject("POST", "/api/cli/logout", "happy-path", { headers: phone })).statusCode, 204);
  assert.equal((await harness.app.inject({ method: "GET", url: "/api/tasks", headers: { authorization: `Bearer ${second.token}` } })).statusCode, 401);
});
