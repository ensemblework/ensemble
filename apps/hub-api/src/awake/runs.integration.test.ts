import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { AWAKE_GRACE_MS } from "@ensemble/shared-types/awake";
import { createHttpHarness } from "../test/http.js";
import { AwakeEngine } from "./engine.js";
import type { AwakePlatform } from "./platform.js";

const h = await createHttpHarness();
// After the harness: work.ts reads the server's configuration when it loads.
const { activeRuns, holdWork } = await import("./work.js");
const db = h.prisma;
const scratch = mkdtempSync(join(tmpdir(), "ensemble-awake-runs-"));
after(async () => {
  rmSync(scratch, { recursive: true, force: true });
  await h.close();
});

async function job(status: "queued" | "claimed" | "running" | "stopping" | "waiting_approval" | "succeeded" | "failed" | "interrupted") {
  const user = await h.asUser();
  const task = await db.task.create({ data: { userId: user.id, title: "Fix the CSV export", owner: "agent", status: "todo", createdBy: "me" } });
  const run = await db.run.create({ data: { taskId: task.id, userId: user.id, worker: "workspace" } });
  return db.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", status, executionMode: "native", provider: "claude-code", model: "", instructions: "Carry on.", runId: run.id } });
}

test("active runs: only running jobs and open chat turns count; waiting, asking and finished ones do not", async () => {
  const before = await activeRuns(db);
  const live = await Promise.all((["running", "running"] as const).map(job));
  await Promise.all((["queued", "claimed", "waiting_approval", "succeeded", "failed", "interrupted"] as const).map(job));
  assert.equal(await activeRuns(db), before + live.length);
  const release = holdWork("turn");
  assert.equal(await activeRuns(db), before + live.length + 1);
  release();
  release();
  assert.equal(await activeRuns(db), before + live.length);
  await db.workspaceJob.updateMany({ where: { id: { in: live.map((row) => row.id) } }, data: { status: "succeeded" } });
  assert.equal(await activeRuns(db), before);
});

test("the engine holds for a real running job and lets go after it finishes", async () => {
  const calls: string[] = [];
  const platform: AwakePlatform = {
    os: "linux",
    start: async () => (calls.push("start"), { ok: true, lidHeld: true, problem: null }),
    check: async () => null,
    stop: async () => void calls.push("stop"),
    restore: async () => true,
    restoreScript: () => null,
    restoreDefaults: async () => true,
    lidReady: async () => true,
    lid: async () => ({ closed: false, docked: false }),
    battery: async () => ({ percent: null, onBattery: null }),
    hot: async () => null,
    mute: async () => null,
    unmute: async () => undefined,
    sleepNow: async () => undefined,
    afterRelease: async () => undefined,
  };
  const clock = { now: Date.now() };
  const engine = new AwakeEngine({
    appDataDir: scratch,
    platform,
    countRuns: () => activeRuns(db),
    guard: { install: async () => true, remove: async () => undefined },
    log: { warn: () => undefined, info: () => undefined },
    now: () => clock.now,
    tickMs: 3_600_000,
  });
  await db.workspaceJob.updateMany({ where: { status: "running" }, data: { status: "succeeded" } });
  await engine.start();
  await engine.tick();
  assert.equal(engine.status().state, "idle");
  const running = await job("running");
  await engine.tick();
  assert.equal(engine.status().state, "holding");
  assert.equal(engine.status().summary, "1 run active · keeping awake");
  await db.workspaceJob.update({ where: { id: running.id }, data: { status: "succeeded" } });
  clock.now += 5_000;
  await engine.tick();
  assert.equal(engine.status().state, "grace");
  clock.now += AWAKE_GRACE_MS;
  await engine.tick();
  assert.equal(engine.status().state, "idle");
  assert.deepEqual(calls, ["start", "stop"]);
  await engine.stop();
});

test("the hosted API has no keep-awake routes", async () => {
  const user = await h.asUser();
  assert.equal((await user.inject({ method: "GET", url: "/api/desktop/awake" })).statusCode, 404);
  assert.equal((await user.inject({ method: "PUT", url: "/api/desktop/awake", payload: { enabled: false } })).statusCode, 404);
  assert.equal((await user.inject({ method: "POST", url: "/api/desktop/awake/release", payload: {} })).statusCode, 404);
});
