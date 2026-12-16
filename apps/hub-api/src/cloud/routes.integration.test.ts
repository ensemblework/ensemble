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
      // Codex's window is at 100% but not one that stops runs: it never blocks.
      { id: "codex", ready: true, environments: [{ id: "env_1", label: "octo/app" }], limits: [{ id: "extra", label: "Cloud tasks", usedPercent: 100 }], checkedAt: now() },
      { id: "copilot-cli", ready: false, problem: "GitHub CLI is not signed in. Run gh auth login.", checkedAt: now() },
      {
        id: "cursor-agent",
        ready: true,
        limits: [{ id: "cursor-spend", label: "On-demand spend", usedPercent: 100, stops: true, resetsAt: "2099-01-01T00:00:00.000Z", used: 20, limit: 20, unit: "dollars" }],
        checkedAt: now(),
      },
    ]));
    const old = await register("Old laptop", { folders: ["App"], engines: [...CODE_ENGINES] });
    const device = { authorization: `Bearer ${studio.token}` };
    const assign = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/agent/assign", headers, payload: { taskId: task.id, kind: "code", ...payload } });

    const tooOld = await assign({ engine: "codex", deviceId: old.id, target: "cloud", repoUrl: "octo/app" });
    assert.equal(tooOld.statusCode, 403);
    assert.match(tooOld.json().error, /Old laptop is too old to start Codex cloud/);
    const notReady = await assign({ engine: "copilot-cli", deviceId: studio.id, target: "cloud", repoUrl: "octo/app" });
    assert.match(notReady.json().error, /Studio cannot start Copilot cloud yet: GitHub CLI is not signed in/);
    const spent = await assign({ engine: "cursor-agent", deviceId: studio.id, target: "cloud", repoUrl: "octo/app" });
    assert.equal(spent.statusCode, 403);
    assert.equal(spent.json().error, "Cursor cloud is out of on-demand spend until January 1. Wait for it to start over, or raise the spend limit in Cursor's dashboard.");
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

    // A Codex without `codex cloud` hands the run off to a terminal window there: it ends here while the work goes on.
    assert.equal(retried.markDone, true);
    const handed = (await app.inject({ method: "POST", url: "/api/devices/self/claim", headers: device })).json() as { id: string; leaseToken: string };
    assert.equal(handed.id, retried.id);
    const handoff = { agent: "codex", ref: null, url: "https://chatgpt.com/codex", status: "handed_off", repo: "octo/app", startedAt: now(), syncedAt: now() };
    assert.equal((await app.inject({ method: "POST", url: `/api/devices/self/jobs/${handed.id}/progress`, headers: device, payload: { leaseToken: handed.leaseToken, progress: "Started from a terminal window", events: [], cloud: handoff } })).statusCode, 200);
    const done = await app.inject({ method: "POST", url: `/api/devices/self/jobs/${handed.id}/complete`, headers: device, payload: { leaseToken: handed.leaseToken, outcome: "succeeded", summary: "Started in Codex cloud from a terminal window on this computer.", results: [] } });
    assert.equal(done.statusCode, 200, done.body);
    assert.notEqual((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, "done", "a hand-off is not the work done");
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

test("the desktop app's own Hub lists this computer's clouds beside the paired computers; any other Hub lists none", async (t) => {
  if (!(await databaseReady())) return t.skip("Postgres is not reachable");
  const { forgetCloudAgentsForTests, setCloudAgentsForTests } = await import("./computer/detect.js");
  const user = await prisma.user.create({ data: { email: `cloud-desk-${Date.now()}-${randomBytes(3).toString("hex")}@ensemble.test`, name: "Desk" } });
  const raw = randomBytes(32).toString("base64url");
  await prisma.session.create({ data: { id: sha256(raw), userId: user.id, expiresAt: new Date(Date.now() + DAY), modules: "code,diagrams,metrics,runs,skills,workspace" } });
  const headers = { cookie: `ensemble_session=${raw}` };
  const app = Fastify();
  app.decorate("prisma", prisma);
  install(app);
  await app.register(deviceRoutes);
  const saved = process.env.ENSEMBLE_DESKTOP;
  const rows = [
    { id: "codex" as const, ready: true, environments: [{ id: "env_1", label: "octo/app" }], checkedAt: now() },
    { id: "cursor-agent" as const, ready: false, problem: "Add a Cursor API key.", checkedAt: now() },
  ];
  try {
    delete process.env.ENSEMBLE_DESKTOP;
    const hosted = (await app.inject({ method: "GET", url: "/api/devices", headers })).json() as { localCloud: unknown };
    assert.equal(hosted.localCloud, null);

    process.env.ENSEMBLE_DESKTOP = "1";
    setCloudAgentsForTests(rows);
    const desktop = (await app.inject({ method: "GET", url: "/api/devices", headers })).json() as { serverRunner: boolean; localCloud: { cloudAgents: typeof rows } };
    assert.equal(desktop.serverRunner, true);
    assert.deepEqual(desktop.localCloud.cloudAgents.map((row) => [row.id, row.ready]), [["codex", true], ["cursor-agent", false]]);
  } finally {
    if (saved === undefined) delete process.env.ENSEMBLE_DESKTOP;
    else process.env.ENSEMBLE_DESKTOP = saved;
    forgetCloudAgentsForTests();
    await app.close();
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});

test("a tier set to its agent's cloud sends Auto's tasks there when the computer can start it, and an Agents-tab message runs there with its thread", async (t) => {
  if (!(await databaseReady())) return t.skip("Postgres is not reachable");
  const { codeThreadRoutes } = await import("../routes/code-threads.js");
  const user = await prisma.user.create({ data: { email: `cloud-tier-${Date.now()}-${randomBytes(3).toString("hex")}@ensemble.test`, name: "Tier" } });
  const raw = randomBytes(32).toString("base64url");
  await prisma.session.create({ data: { id: sha256(raw), userId: user.id, expiresAt: new Date(Date.now() + DAY), modules: "code,diagrams,metrics,runs,skills,workspace" } });
  const headers = { cookie: `ensemble_session=${raw}` };
  const app = Fastify();
  app.decorate("prisma", prisma);
  app.decorate("redis", { get: async () => null, set: async () => "OK", del: async () => 1, sadd: async () => 1 } as unknown as Redis);
  install(app);
  await app.register(deviceRoutes);
  await app.register(agentRoutes);
  await app.register(codeThreadRoutes);
  const register = async (name: string, capabilities: Record<string, unknown>) => {
    const code = ((await app.inject({ method: "POST", url: "/api/devices/pair", headers })).json() as { code: string }).code;
    const body = (await app.inject({ method: "POST", url: "/api/devices/register", payload: { code, name, platform: "macos", appVersion: "0.9.11", capabilities } })).json() as { token: string; device: { id: string } };
    return { token: body.token, id: body.device.id };
  };
  try {
    const studio = await register("Studio", { ...cloudCapabilities([{ id: "codex", ready: true, checkedAt: now() }]), cloudRuns: 2, codeAgent: 1 });
    const level1 = await register("Laptop", { ...cloudCapabilities([{ id: "codex", ready: true, checkedAt: now() }]), codeAgent: 1 });
    const old = await register("Old laptop", { folders: ["App"], engines: [...CODE_ENGINES] });
    await saveSettings(prisma, user.id, { models: { medium: { provider: "codex", model: "default", effort: "default", cloud: true } } });
    const task = await prisma.task.create({ data: { userId: user.id, title: "Fix login", createdBy: "me", status: "todo" } });
    const auto = async (payload: Record<string, unknown>) => {
      const made = await app.inject({ method: "POST", url: "/api/agent/assign", headers, payload: { taskId: task.id, kind: "code", repoUrl: "octo/app", ...payload } });
      assert.equal(made.statusCode, 201, made.body);
      return prisma.workspaceJob.findUniqueOrThrow({ where: { id: (made.json() as { jobId: string }).jobId } });
    };
    const inCloud = (job: { context: unknown }) => (job.context as { cloudRun?: { agent: string } } | null)?.cloudRun?.agent ?? null;

    const tiered = await auto({ deviceId: studio.id });
    assert.equal(tiered.provider, "codex");
    assert.equal(inCloud(tiered), "codex", "Auto follows the tier to Codex cloud");
    assert.equal(inCloud(await auto({ deviceId: old.id })), null, "a computer that cannot start it runs it itself");
    assert.equal(inCloud(await auto({ deviceId: studio.id, target: "computer" })), null, "the computer, when chosen");
    assert.equal(inCloud(await auto({ deviceId: studio.id, engine: "codex" })), null, "a named agent follows its own choice, not the tier's");

    // The Agents tab: a thread's next message in Codex cloud starts a new run there, with the thread so far.
    const thread = await prisma.task.create({ data: { userId: user.id, title: "Login thread", createdBy: "me", status: "todo", sourceRef: `code:${randomBytes(6).toString("hex")}` } });
    const earlier = await prisma.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "succeeded", executionMode: "native", model: "default", provider: "codex", deviceId: studio.id, instructions: "Find the login bug", summary: "It is the redirect in auth.ts." } });
    const turn = { kind: "code", engine: "codex", instructions: "Fix it and add a test", deviceId: studio.id, target: "cloud", cloud: {}, chat: true, surface: "code", folder: "~/app", markDone: false, branchMode: "as-is" };
    const tooOld = await app.inject({ method: "POST", url: "/api/agent/assign", headers, payload: { ...turn, deviceId: level1.id, taskId: thread.id, continueFromJobId: earlier.id } });
    assert.match(tooOld.json().error, /Laptop is too old to start Codex cloud from the Agents tab/, "a computer that starts cloud runs but not a thread's");
    const sent = await app.inject({ method: "POST", url: "/api/agent/assign", headers, payload: { ...turn, taskId: thread.id, continueFromJobId: earlier.id } });
    assert.equal(sent.statusCode, 201, sent.body);
    const cloudTurn = await prisma.workspaceJob.findUniqueOrThrow({ where: { id: (sent.json() as { jobId: string }).jobId } });
    assert.equal(cloudTurn.instructions, "Fix it and add a test", "the person's message stays as they wrote it");
    assert.equal(cloudTurn.continueFromJobId, null, "nothing continues on the computer");
    const request = (cloudTurn.context as { cloudRun: { agent: string; thread?: string }; codeFolder?: string }).cloudRun;
    assert.equal(request.agent, "codex");
    assert.match(request.thread ?? "", /You: Find the login bug\nAgent: It is the redirect in auth\.ts\./);

    const device = { authorization: `Bearer ${studio.token}` };
    let spec: { id: string; cloud?: { thread?: string }; chat?: boolean; codeFolder?: string; packet?: unknown } | null = null;
    for (let tries = 0; tries < 8 && spec?.id !== cloudTurn.id; tries += 1) {
      const claimed = await app.inject({ method: "POST", url: "/api/devices/self/claim", headers: device });
      if (claimed.statusCode !== 200) break;
      spec = claimed.json();
    }
    assert.equal(spec?.id, cloudTurn.id);
    assert.equal(spec?.chat, true);
    assert.equal(spec?.codeFolder, "~/app", "the computer reads the folder's GitHub remote");
    assert.match(spec?.cloud?.thread ?? "", /Find the login bug/);
    assert.equal(spec?.packet, undefined, "no Agents-tab packet: the agent starts in its cloud from the task alone");

    const steer = await app.inject({ method: "POST", url: `/api/agent/threads/${thread.id}/steer`, headers, payload: { jobId: cloudTurn.id, turn } });
    assert.equal(steer.statusCode, 409, steer.body);
    assert.match(steer.json().error, /Codex cloud takes no steer/);
  } finally {
    await app.close();
    await prisma.workspaceEvent.deleteMany({ where: { job: { userId: user.id } } });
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

test("a computer without a GitHub sign-in has the web start and read its Copilot task with the person's GitHub connection, which never leaves the web", async (t) => {
  if (!(await databaseReady())) return t.skip("Postgres is not reachable");
  const { saveAccount } = await import("../connectors/accounts.js");
  const realFetch = globalThis.fetch;
  const github: Array<{ method: string; path: string; token: string; model?: string }> = [];
  const tasks = new Map<string, { state: string; pull: number | null }>();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "api.github.com") return realFetch(input, init);
    const token = String(new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
    github.push({ method: init?.method ?? "GET", path: url.pathname, token, ...(init?.body ? { model: (JSON.parse(String(init.body)) as { model?: string }).model } : {}) });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/agents/tasks") return json(200, { tasks: [] });
    if (url.pathname === "/agents/repos/octo/app/tasks" && init?.method === "POST") {
      tasks.set("task-1", { state: "queued", pull: null });
      return json(201, { id: "task-1", html_url: "https://github.com/octo/app/tasks/task-1", state: "queued" });
    }
    const read = /^\/agents\/repos\/octo\/app\/tasks\/(.+)$/.exec(url.pathname);
    if (read && tasks.has(read[1]!)) {
      const task = tasks.get(read[1]!)!;
      return json(200, { id: read[1], state: task.state, artifacts: task.pull ? [{ provider: "github", type: "pull", data: { id: task.pull } }] : [], sessions: [] });
    }
    if (url.pathname === "/repos/octo/app/pulls/4") return json(200, { html_url: "https://github.com/octo/app/pull/4" });
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  const user = await prisma.user.create({ data: { email: `cloud-gh-${Date.now()}-${randomBytes(3).toString("hex")}@ensemble.test`, name: "Octo", emailVerifiedAt: new Date() } });
  const raw = randomBytes(32).toString("base64url");
  await prisma.session.create({ data: { id: sha256(raw), userId: user.id, expiresAt: new Date(Date.now() + DAY), modules: "code,diagrams,metrics,runs,skills,workspace" } });
  const headers = { cookie: `ensemble_session=${raw}` };
  const app = Fastify();
  app.decorate("prisma", prisma);
  app.decorate("redis", { get: async () => null, set: async () => "OK", del: async () => 1, sadd: async () => 1 } as unknown as Redis);
  install(app);
  await app.register(deviceRoutes);
  await app.register(agentRoutes);
  try {
    const code = ((await app.inject({ method: "POST", url: "/api/devices/pair", headers })).json() as { code: string }).code;
    const studio = (await app.inject({ method: "POST", url: "/api/devices/register", payload: { code, name: "Studio", platform: "linux", appVersion: "0.9.14", capabilities: { ...cloudCapabilities([{ id: "copilot-cli", ready: true, account: "octo", checkedAt: now() }]), cloudRuns: 2 } } })).json() as { token: string; device: { id: string } };
    const device = { authorization: `Bearer ${studio.token}` };

    const before = (await app.inject({ method: "GET", url: "/api/devices/self/cloud/github", headers: device })).json() as { ready: boolean; problem: string };
    assert.equal(before.ready, false);
    assert.match(before.problem, /GitHub connected in Ensemble/);
    await saveAccount(user.id, "github", { accessToken: "gho_connection", scopes: ["repo", "read:user", "read:org"], account: "octo" });
    const after = (await app.inject({ method: "GET", url: "/api/devices/self/cloud/github", headers: device })).json() as { ready: boolean; account: string };
    assert.deepEqual([after.ready, after.account], [true, "octo"], "connecting GitHub counts at the next check");

    const task = await prisma.task.create({ data: { userId: user.id, title: "Fix login", createdBy: "me", status: "todo" } });
    const made = await app.inject({ method: "POST", url: "/api/agent/assign", headers, payload: { taskId: task.id, kind: "code", engine: "copilot-cli", model: "claude-opus-4.6", reasoningEffort: "xhigh", contextTier: "long_context", deviceId: studio.device.id, target: "cloud", repoUrl: "octo/app" } });
    assert.equal(made.statusCode, 201, made.body);
    const spec = (await app.inject({ method: "POST", url: "/api/devices/self/claim", headers: device })).json() as { id: string; leaseToken: string; model: string; reasoningEffort: string; contextTier: string };
    assert.deepEqual([spec.model, spec.reasoningEffort, spec.contextTier], ["claude-opus-4.6", "xhigh", "long_context"], "the computer gets the model, thinking and context picked");
    const call = (payload: Record<string, unknown>, lease = spec.leaseToken) => app.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/copilot`, headers: device, payload: { leaseToken: lease, ...payload } });

    assert.equal((await call({ op: "start", repo: "octo/app", prompt: "Fix login" }, "not-the-lease")).statusCode, 409);
    const started = await call({ op: "start", repo: "octo/app", base: "main", prompt: "Fix login" });
    assert.equal(started.statusCode, 200, started.body);
    assert.deepEqual([(started.json() as { task: { id: string }; model: string }).task.id, (started.json() as { model: string }).model], ["task-1", "claude-opus-4.6"]);
    assert.equal(github.find((row) => row.method === "POST")?.model, "claude-opus-4.6", "the web starts it with the run's own model");
    assert.doesNotMatch(started.body, /gho_connection/, "the token stays on the web");
    assert.ok(github.every((row) => row.token === "gho_connection"));

    const state = { agent: "copilot-cli", ref: "task-1", via: "web", url: "https://github.com/octo/app/tasks/task-1", status: "running", repo: "octo/app", startedAt: now(), syncedAt: now() };
    assert.equal((await app.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/progress`, headers: device, payload: { leaseToken: spec.leaseToken, progress: "Working in Copilot cloud agent", events: [], cloud: state } })).statusCode, 200);
    assert.equal((await call({ op: "start", repo: "octo/app", prompt: "Again" })).statusCode, 409, "a run starts once");
    assert.equal((await call({ op: "read", repo: "octo/app", task: "someone-elses" })).statusCode, 409, "only this run's task");
    tasks.set("task-1", { state: "completed", pull: 4 });
    const read = (await call({ op: "read", repo: "octo/app", task: "task-1" })).json() as { task: { state: string }; pullRequest: string };
    assert.deepEqual([read.task.state, read.pullRequest], ["completed", "https://github.com/octo/app/pull/4"]);
  } finally {
    globalThis.fetch = realFetch;
    await app.close();
    await prisma.workspaceEvent.deleteMany({ where: { job: { userId: user.id } } });
    await prisma.workspaceJob.deleteMany({ where: { userId: user.id } });
    await prisma.task.deleteMany({ where: { userId: user.id } });
    await prisma.device.deleteMany({ where: { userId: user.id } });
    await prisma.authToken.deleteMany({ where: { userId: user.id } });
    await prisma.taskTransition.deleteMany({ where: { userId: user.id } });
    await prisma.auditLedger.deleteMany({ where: { userId: user.id } });
    await prisma.devicePairing.deleteMany({ where: { userId: user.id } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});
