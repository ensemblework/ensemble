import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AWAKE_GRACE_MS } from "@ensemble/shared-types/awake";
import { AwakeEngine } from "./engine.js";
import type { AwakePlatform, Journal, LidState, Muted } from "./platform.js";

type Calls = string[];

function fakePlatform(calls: Calls, state: { lid: LidState; ok?: boolean; defaultsOk?: boolean; journalOnMute?: () => Journal | null }): AwakePlatform {
  return {
    os: "linux",
    async start({ lid, record }) {
      calls.push(`start lid=${lid}`);
      if (state.ok === false) return { ok: false, lidHeld: false, problem: "no" };
      if (lid) await record({ disableSleep: true });
      return { ok: true, lidHeld: lid, problem: null };
    },
    async check() {
      return null;
    },
    async stop() {
      calls.push("stop");
    },
    async restore(journal) {
      calls.push(`restore ${JSON.stringify({ disableSleep: journal.disableSleep ?? false, muted: journal.muted?.outputs.length ?? 0 })}`);
      return true;
    },
    restoreScript() {
      return "#!/bin/sh\n";
    },
    async restoreDefaults() {
      calls.push("restoreDefaults");
      return state.defaultsOk ?? true;
    },
    async lidReady() {
      return true;
    },
    async lid() {
      return state.lid;
    },
    async battery() {
      return { percent: 90, onBattery: true };
    },
    async hot() {
      return false;
    },
    async mute(record) {
      const muted: Muted = { by: "wpctl", outputs: [{ id: "55", name: "Speakers" }] };
      await record(muted);
      calls.push(`mute journal=${state.journalOnMute?.()?.muted?.outputs.length ?? "?"}`);
      return muted;
    },
    async unmute() {
      calls.push("unmute");
    },
    async sleepNow() {
      calls.push("sleepNow");
    },
    async afterRelease({ lid }) {
      calls.push(`afterRelease closed=${lid.closed}`);
    },
  };
}

function setup(options: { runs?: () => number; lid?: LidState; ok?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ensemble-awake-engine-"));
  const calls: Calls = [];
  const clock = { now: 1_000_000 };
  const state = { lid: options.lid ?? { closed: false, docked: false }, ok: options.ok, defaultsOk: true as boolean, journalOnMute: () => null as Journal | null };
  const guard = { installs: 0, removes: 0 };
  let runs = 1;
  const engine = new AwakeEngine({
    appDataDir: dir,
    platform: fakePlatform(calls, state),
    countRuns: async () => options.runs?.() ?? runs,
    guard: { install: async () => ((guard.installs += 1), true), remove: async () => void (guard.removes += 1) },
    log: { warn: () => undefined, info: () => undefined },
    now: () => clock.now,
    tickMs: 3_600_000,
  });
  state.journalOnMute = () => {
    try {
      return JSON.parse(readFileSync(join(dir, "awake", "journal.json"), "utf8")) as Journal;
    } catch {
      return null;
    }
  };
  return {
    dir,
    calls,
    clock,
    state,
    guard,
    engine,
    setRuns: (n: number) => void (runs = n),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("holds while a run is active, mutes a closed lid after recording it, and puts everything back", async () => {
  const t = setup();
  try {
    await t.engine.start();
    await t.engine.tick();
    assert.deepEqual(t.calls, ["start lid=true"]);
    assert.equal(t.guard.installs, 1, "the guard is in place before anything lasting changes");
    assert.ok(existsSync(join(t.dir, "awake", "lease")));
    assert.equal(JSON.parse(readFileSync(join(t.dir, "awake", "journal.json"), "utf8")).disableSleep, true);
    assert.equal(t.engine.status().summary, "1 run active · keeping awake");

    t.state.lid = { closed: true, docked: false };
    await t.engine.tick();
    assert.equal(t.calls.at(-1), "mute journal=1", "the outputs were on disk before they were muted");
    assert.equal(t.engine.status().muted, true);

    t.state.lid = { closed: false, docked: false };
    await t.engine.tick();
    assert.equal(t.calls.at(-1), "unmute");
    assert.equal(JSON.parse(readFileSync(join(t.dir, "awake", "journal.json"), "utf8")).muted, undefined);

    t.setRuns(0);
    t.clock.now += 1_000;
    await t.engine.tick();
    assert.equal(t.engine.status().state, "grace");
    t.clock.now += AWAKE_GRACE_MS;
    await t.engine.tick();
    assert.deepEqual(t.calls.slice(-3), ["stop", 'restore {"disableSleep":true,"muted":0}', "afterRelease closed=false"]);
    assert.equal(t.engine.status().state, "idle");
    for (const name of ["journal.json", "lease", "restore.sh"]) assert.equal(existsSync(join(t.dir, "awake", name)), false);
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("at a desk with another display, a closed lid is not muted", async () => {
  const t = setup({ lid: { closed: true, docked: true } });
  try {
    await t.engine.start();
    await t.engine.tick();
    assert.ok(!t.calls.some((call) => call.startsWith("mute")));
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("a runtime that stopped while holding is undone at the next start", async () => {
  const t = setup({ runs: () => 0 });
  try {
    mkdirSync(join(t.dir, "awake"), { recursive: true });
    writeFileSync(join(t.dir, "awake", "journal.json"), JSON.stringify({ version: 1, pid: 99999, startedAt: "x", disableSleep: true, muted: { by: "wpctl", outputs: [{ id: "1", name: "a" }] } }));
    await t.engine.start();
    assert.deepEqual(t.calls, ['restore {"disableSleep":true,"muted":1}']);
    assert.equal(existsSync(join(t.dir, "awake", "journal.json")), false);
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("an unreadable record puts back safe defaults, and keeps the guard's script until that works", async () => {
  const t = setup({ runs: () => 0 });
  try {
    mkdirSync(join(t.dir, "awake"), { recursive: true });
    writeFileSync(join(t.dir, "awake", "journal.json"), "{broken");
    writeFileSync(join(t.dir, "awake", "restore.sh"), "#!/bin/sh\nexit 0\n");
    t.state.defaultsOk = false;
    await t.engine.recover();
    assert.deepEqual(t.calls, ["restoreDefaults"]);
    assert.equal(existsSync(join(t.dir, "awake", "restore.sh")), true, "the guard keeps its script");
    t.state.defaultsOk = true;
    writeFileSync(join(t.dir, "awake", "journal.json"), "{broken again");
    await t.engine.recover();
    assert.equal(existsSync(join(t.dir, "awake", "restore.sh")), false);
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("switched off: the hold ends at once and the guard goes", async () => {
  const t = setup();
  try {
    await t.engine.start();
    await t.engine.tick();
    const status = await t.engine.updateSettings({ enabled: false });
    assert.equal(status.state, "off");
    assert.ok(t.calls.includes("stop"));
    assert.equal(t.guard.removes, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(t.dir, "awake.json"), "utf8")), { enabled: false, lid: true, mute: true, maxHours: 2, tray: true });
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("lid close off: only idle sleep is held", async () => {
  const t = setup();
  try {
    writeFileSync(join(t.dir, "awake.json"), JSON.stringify({ lid: false }));
    await t.engine.start();
    await t.engine.tick();
    assert.deepEqual(t.calls, ["start lid=false"]);
    // Turning it on mid-hold takes the hold again with the lid.
    await t.engine.updateSettings({ lid: true });
    assert.ok(t.calls.includes("start lid=true"));
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("a hold the system refuses is reported, not retried every few seconds", async () => {
  const t = setup({ ok: false });
  try {
    await t.engine.start();
    await t.engine.tick();
    await t.engine.tick();
    assert.equal(t.calls.filter((call) => call.startsWith("start")).length, 1);
    assert.equal(t.engine.status().summary, "1 run active · sleep allowed: could not hold sleep");
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("sleep now ends the hold and asks the system to sleep", async () => {
  const t = setup();
  try {
    await t.engine.start();
    await t.engine.tick();
    await t.engine.sleepNow();
    assert.deepEqual(t.calls.slice(-2), ["afterRelease closed=false", "sleepNow"]);
  } finally {
    await t.engine.stop();
    t.cleanup();
  }
});

test("stopping the runtime while holding puts everything back", async () => {
  const t = setup();
  await t.engine.start();
  await t.engine.tick();
  await t.engine.stop();
  assert.ok(t.calls.includes("stop"));
  assert.equal(existsSync(join(t.dir, "awake", "journal.json")), false);
  t.cleanup();
});
