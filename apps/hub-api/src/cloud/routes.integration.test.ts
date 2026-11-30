/**
 * Cloud runs on the web's side (docs/43), against Postgres: assigning one checks the computer that starts it;
 * only a computer that starts cloud runs is given one, whatever the slots; its progress keeps its state and a
 * lease for days that a heartbeat does not shorten; the computer lists the runs it follows; the end and Run
 * again work as for any run. Skips when the database is down.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import type { Redis } from "ioredis";
import { ZodError } from "zod";
import "../config.js";
import { CODE_ENGINES } from "@ensemble/shared-types";
import { identify, sha256 } from "../lib/auth.js";
import { prisma } from "../lib/prisma.js";
import { saveSettings } from "../lib/settings.js";
import { agentRoutes } from "../routes/agents.js";
import "../types.js";
import { deviceRoutes } from "../devices/routes.js";

async function databaseReady(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

function install(app: FastifyInstance): void {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ error: error.issues.map((issue) => issue.message).join("; ") });
    return reply.code((error as { statusCode?: number }).statusCode ?? 500).send({ error: error instanceof Error ? error.message : String(error) });
  });
  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0] ?? request.url;
    const who = await identify(request);
    if (!who) {
      if (path === "/api/devices/register") return;
      return reply.code(401).send({ error: "Sign in to Ensemble first." });
    }
    request.userId = who.userId;
    request.authVia = who.via;
    request.tokenScope = who.tokenScope;
    request.tokenId = who.tokenId;
    request.modules = who.modules ?? "code,diagrams,metrics,runs,skills,workspace";
  });
}

const DAY = 24 * 3600_000;
const now = () => new Date().toISOString();
const cloudCapabilities = (agents: Prisma.InputJsonObject[]) => ({ folders: ["App"], engines: [...CODE_ENGINES], pullRequests: 2, cloudRuns: 1, cloudAgents: agents });

test("a cloud run: checked when assigned, given only to a computer that starts them, synced with a lease for days, and ended", async (t) => {
  if (!(await databaseReady())) return t.skip("Postgres is not reachable");
  const user = await prisma.user.create({ data: { email: `cloud-${Date.now()}-${randomBytes(3).toString("hex")}@ensemble.test`, name: "Cloud" } });
  const raw = randomBytes(32).toString("base64url");
  await prisma.session.create({ data: { id: sha256(raw), userId: user.id, expiresAt: new Date(Date.now() + DAY), modules: "code,diagrams,metrics,runs,skills,workspace" } });
  const headers = { cookie: `ensemble_session=${raw}` };
  const app = Fastify();
  app.decorate("prisma", prisma);
  app.decorate("redis", { get: async () => null, set: async () => "OK", del: async () => 1, sadd: async () => 1 } as unknown as Redis);
  install(app);
  await app.register(deviceRoutes);
  await app.register(agentRoutes);
  const task = await prisma.task.create({ data: { userId: user.id, title: "Fix login", createdBy: "me", status: "todo" } });
  const register = async (name: string, capabilities: Record<string, unknown>) => {
    const code = ((await app.inject({ method: "POST", url: "/api/devices/pair", headers })).json() as { code: string }).code;
    const body = (await app.inject({ method: "POST", url: "/api/devices/register", payload: { code, name, platform: "macos", appVersion: "0.9.10", capabilities } })).json() as { token: string; device: { id: string } };
    return { token: body.token, id: body.device.id };
  };
  try {
    const studio = await register("Studio", cloudCapabilities([
      { id: "codex", ready: true, environments: [{ id: "env_1", label: "octo/app" }], checkedAt: now() },
      { id: "copilot-cli", ready: false, problem: "GitHub CLI is not signed in. Run gh auth login.", checkedAt: now() },
    ]));
    const old = await register("Old laptop", { folders: ["App"], engines: [...CODE_ENGINES] });
    const device = { authorization: `Bearer ${studio.token}` };
    const assign = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/agent/assign", headers, payload: { taskId: task.id, kind: "code", ...payload } });

    const tooOld = await assign({ engine: "codex", deviceId: old.id, target: "cloud", repoUrl: "octo/app" });
    assert.equal(tooOld.statusCode, 403);
    assert.match(tooOld.json().error, /Old laptop is too old to start Codex cloud/);
    const notReady = await assign({ engine: "copilot-cli", deviceId: studio.id, target: "cloud", repoUrl: "octo/app" });
    assert.match(notReady.json().error, /Studio cannot start Copilot cloud agent yet: GitHub CLI is not signed in/);
    const noCloud = await assign({ engine: "grok-cli", deviceId: studio.id, target: "cloud" });
    assert.match(noCloud.json().error, /Grok Build has no cloud runs/);
    const withPr = await assign({ engine: "codex", deviceId: studio.id, target: "cloud", pullRequest: { base: "main", merge: "ask" } });
    assert.match(withPr.json().error, /Turn the pull request off/);

    const made = await assign({ engine: "codex", model: "gpt-6.1-sol", deviceId: studio.id, target: "cloud", repoUrl: "octo/app", cloud: { environment: "octo/app", base: "main", pullRequest: true } });
    assert.equal(made.statusCode, 201, made.body);
    const jobId = (made.json() as { jobId: string }).jobId;
    const queued = await prisma.workspaceJob.findUniqueOrThrow({ where: { id: jobId } });
    assert.deepEqual((queued.context as { cloudRun: unknown }).cloudRun, { agent: "codex", environment: "octo/app", base: "main" }, "Codex takes no pull request choice");
    assert.deepEqual(queued.resourceKeys, [], "a cloud run holds no folder or repository here");

    // Every slot taken by a run on the computer: a cloud run still starts, as it uses none.
    await saveSettings(prisma, user.id, { orchestration: { maxConcurrentJobs: 1 } });
    await prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", status: "running", executionMode: "native", model: "default", deviceId: studio.id, leaseOwner: studio.id, leaseUntil: new Date(Date.now() + 60_000), resourceKeys: ["repo:https://github.com/octo/app.git"] } });

    // A computer that no longer says it starts cloud runs is not given one.
    await prisma.device.update({ where: { id: studio.id }, data: { capabilities: { folders: ["App"], engines: [...CODE_ENGINES] } } });
    assert.equal((await app.inject({ method: "POST", url: "/api/devices/self/claim", headers: device })).statusCode, 204);
    await prisma.device.update({ where: { id: studio.id }, data: { capabilities: cloudCapabilities([{ id: "codex", ready: true, checkedAt: now() }]) } });
    const claimed = await app.inject({ method: "POST", url: "/api/devices/self/claim", headers: device });
    assert.equal(claimed.statusCode, 200, claimed.body);
    const spec = claimed.json() as { id: string; leaseToken: string; cloud: unknown; repoUrl: string };
    assert.equal(spec.id, jobId);
    assert.deepEqual(spec.cloud, { agent: "codex", environment: "octo/app", base: "main" });
    assert.equal(spec.repoUrl, "https://github.com/octo/app.git");

    const state = { agent: "codex", ref: "task_e_1", url: "https://chatgpt.com/codex/tasks/task_e_1", status: "running", vendorStatus: "pending", repo: "octo/app", base: "main", startedAt: now(), syncedAt: now() };
    const posted = await app.inject({ method: "POST", url: `/api/devices/self/jobs/${jobId}/progress`, headers: device, payload: { leaseToken: spec.leaseToken, progress: "Working in Codex cloud", events: [], cloud: state } });
    assert.equal(posted.statusCode, 200, posted.body);
    const running = await prisma.workspaceJob.findUniqueOrThrow({ where: { id: jobId } });
    assert.equal(running.status, "running");
    assert.equal((running.cloud as { ref: string }).ref, "task_e_1");
    assert.ok(running.leaseUntil!.getTime() > Date.now() + 13 * DAY, "the lease lasts while the computer is off");
    assert.equal(await prisma.workspaceEvent.count({ where: { jobId, kind: "cloud" } }), 1);

    await app.inject({ method: "POST", url: "/api/devices/self/heartbeat", headers: device, payload: { runningJobIds: [jobId], capabilities: cloudCapabilities([]) } });
    assert.ok((await prisma.workspaceJob.findUniqueOrThrow({ where: { id: jobId } })).leaseUntil!.getTime() > Date.now() + 13 * DAY, "a heartbeat never shortens it");

    const listed = (await app.inject({ method: "GET", url: "/api/devices/self/cloud-runs", headers: device })).json() as { runs: Array<{ id: string; leaseToken: string; reattach: boolean; request: { agent: string }; state: { ref: string } }> };
    assert.deepEqual(listed.runs.map((run) => [run.id, run.leaseToken, run.reattach, run.request.agent, run.state.ref]), [[jobId, spec.leaseToken, false, "codex", "task_e_1"]]);
    const elsewhere = (await app.inject({ method: "GET", url: "/api/devices/self/cloud-runs", headers: { authorization: `Bearer ${old.token}` } })).json() as { runs: unknown[] };
    assert.deepEqual(elsewhere.runs, [], "another computer never sees this one's cloud runs or their lease");
    assert.equal((await app.inject({ method: "GET", url: "/api/devices/self/cloud-runs" })).statusCode, 401);

    const board = (await app.inject({ method: "GET", url: "/api/workspace", headers })).json() as { running: Array<{ id: string; cloudAgent: string; cloud: { status: string } }> };
    const card = board.running.find((row) => row.id === jobId);
    assert.equal(card?.cloudAgent, "codex");
    assert.equal(card?.cloud.status, "running");

    const ended = await app.inject({ method: "POST", url: `/api/devices/self/jobs/${jobId}/complete`, headers: device, payload: { leaseToken: spec.leaseToken, outcome: "failed", summary: "Failed in Codex cloud (error).", results: [], totals: { files: [{ path: "src/login.ts", added: 2, removed: 0 }] } } });
    assert.equal(ended.statusCode, 200, ended.body);
    assert.equal((await prisma.workspaceJob.findUniqueOrThrow({ where: { id: jobId } })).status, "failed");
    assert.deepEqual(((await app.inject({ method: "GET", url: "/api/devices/self/cloud-runs", headers: device })).json() as { runs: unknown[] }).runs, []);

    const again = await app.inject({ method: "POST", url: `/api/agent/jobs/${jobId}/retry`, headers });
    assert.ok(again.statusCode < 300, again.body);
    const retried = await prisma.workspaceJob.findFirstOrThrow({ where: { taskId: task.id, status: "queued" }, orderBy: { createdAt: "desc" } });
    assert.equal((retried.context as { cloudRun?: { agent: string } }).cloudRun?.agent, "codex", "Run again is a new run in the same cloud");
    assert.equal(retried.continueFromJobId, null);
  } finally {
    await app.close();
    await prisma.workspaceJob.deleteMany({ where: { userId: user.id } });
    await prisma.task.deleteMany({ where: { userId: user.id } });
    await prisma.device.deleteMany({ where: { userId: user.id } });
    await prisma.taskTransition.deleteMany({ where: { userId: user.id } });
    await prisma.auditLedger.deleteMany({ where: { userId: user.id } });
    await prisma.preference.deleteMany({ where: { userId: user.id } });
    await prisma.devicePairing.deleteMany({ where: { userId: user.id } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});

test("a cloud run of this computer's own Hub starts at once, ends with why when it cannot, and outlives a restart of the runtime", async (t) => {
  if (!(await databaseReady())) return t.skip("Postgres is not reachable");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { Assign, createJob } = await import("../workspace/assign.js");
  const { recoverServerJobs } = await import("../workspace/worker.js");
  const saved = { desktop: process.env.ENSEMBLE_DESKTOP, state: process.env.ENSEMBLE_REMOTE_STATE_DIR };
  const state = mkdtempSync(join(tmpdir(), "ensemble-local-cloud-"));
  process.env.ENSEMBLE_DESKTOP = "1";
  process.env.ENSEMBLE_REMOTE_STATE_DIR = state;
  const user = await prisma.user.create({ data: { email: `cloud-local-${Date.now()}-${randomBytes(3).toString("hex")}@ensemble.test`, name: "Local" } });
  const task = await prisma.task.create({ data: { userId: user.id, title: "Fix login", createdBy: "me", status: "todo" } });
  try {
    const made = await createJob(prisma, user.id, Assign.parse({ taskId: task.id, engine: "copilot-cli", target: "cloud", repoUrl: "https://gitlab.com/octo/app" }));
    assert.ok(made);
    const taken = await prisma.workspaceJob.findUniqueOrThrow({ where: { id: made.jobId } });
    assert.equal(taken.leaseOwner, "cloud");
    assert.ok(taken.leaseUntil!.getTime() > Date.now() + 13 * DAY);
    let ended = taken;
    for (let tries = 0; tries < 50 && !["blocked", "failed", "succeeded"].includes(ended.status); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      ended = await prisma.workspaceJob.findUniqueOrThrow({ where: { id: made.jobId } });
    }
    assert.equal(ended.status, "blocked", ended.error ?? "");
    assert.match(ended.summary ?? "", /not a GitHub repository/);

    // A run in the agent's cloud goes on while this runtime is off: its restart leaves it running.
    const running = await prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", status: "running", executionMode: "native", model: "default", leaseOwner: "cloud", leaseToken: "lease", leaseUntil: new Date(Date.now() + DAY), context: { cloudRun: { agent: "codex" } } } });
    await recoverServerJobs({ prisma } as unknown as FastifyInstance);
    assert.equal((await prisma.workspaceJob.findUniqueOrThrow({ where: { id: running.id } })).status, "running");
  } finally {
    if (saved.desktop === undefined) delete process.env.ENSEMBLE_DESKTOP;
    else process.env.ENSEMBLE_DESKTOP = saved.desktop;
    if (saved.state === undefined) delete process.env.ENSEMBLE_REMOTE_STATE_DIR;
    else process.env.ENSEMBLE_REMOTE_STATE_DIR = saved.state;
    rmSync(state, { recursive: true, force: true });
    await prisma.workspaceJob.deleteMany({ where: { userId: user.id } });
    await prisma.run.deleteMany({ where: { userId: user.id } });
    await prisma.taskTransition.deleteMany({ where: { userId: user.id } });
    await prisma.auditLedger.deleteMany({ where: { userId: user.id } });
    await prisma.notification.deleteMany({ where: { userId: user.id } });
    await prisma.task.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});
