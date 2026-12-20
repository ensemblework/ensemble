import assert from "node:assert/strict";
import test from "node:test";
import { AWAKE_DEFAULTS, type AwakeStatus } from "@ensemble/shared-types/awake";
import { formatAwake, macSetupCommand, parseAwakeArgs } from "./awake.js";

test("ensemble awake: parses each form", () => {
  assert.deepEqual(parseAwakeArgs([]), { kind: "status", json: false });
  assert.deepEqual(parseAwakeArgs(["status", "--json"]), { kind: "status", json: true });
  assert.deepEqual(parseAwakeArgs(["off"]), { kind: "set", patch: { enabled: false } });
  assert.deepEqual(parseAwakeArgs(["lid", "off"]), { kind: "set", patch: { lid: false } });
  assert.deepEqual(parseAwakeArgs(["mute", "on"]), { kind: "set", patch: { mute: true } });
  assert.deepEqual(parseAwakeArgs(["tray", "off"]), { kind: "set", patch: { tray: false } });
  assert.deepEqual(parseAwakeArgs(["max-hours", "3"]), { kind: "set", patch: { maxHours: 3 } });
  assert.ok("error" in parseAwakeArgs(["max-hours", "1.5"]));
  assert.deepEqual(parseAwakeArgs(["setup"]), { kind: "setup" });
  assert.deepEqual(parseAwakeArgs(["sleep"]), { kind: "sleep" });
  assert.ok("error" in parseAwakeArgs(["max-hours", "0"]));
  assert.ok("error" in parseAwakeArgs(["max-hours", "25"]));
  assert.ok("error" in parseAwakeArgs(["lid", "maybe"]));
  assert.ok("error" in parseAwakeArgs(["nap"]));
});

test("ensemble awake: says what holds and what does not", () => {
  const status: AwakeStatus = {
    settings: { ...AWAKE_DEFAULTS },
    state: "holding",
    runs: 2,
    heldSince: "2026-12-21T10:00:00.000Z",
    releasedBecause: null,
    summary: "2 runs active · keeping awake (not on lid close)",
    platform: "darwin",
    supported: true,
    lid: { supported: true, needsSetup: true, closed: false },
    battery: { percent: 64, onBattery: true },
    heat: { supported: true, hot: false },
    muted: false,
    problem: null,
  };
  const text = formatAwake(status);
  assert.match(text, /^Keep awake while Ensemble works: on$/m);
  assert.match(text, /Now: 2 runs active · keeping awake \(not on lid close\)/);
  assert.match(text, /Lid close: not held yet: run `ensemble awake setup` once/);
  assert.match(text, /Battery: 64% on battery/);
  assert.match(text, /Longest hold: 2 hours/);
  assert.match(text, /Tray icon for the runner: on/);
  assert.doesNotMatch(text, /—|--/);
});

test("ensemble awake setup: one sudo call with the two-command rule", () => {
  const setup = macSetupCommand("mira");
  assert.equal(setup.command, "/usr/bin/sudo");
  assert.deepEqual(setup.args.slice(0, 2), ["/bin/sh", "-c"]);
  assert.match(setup.args[2]!, /mira ALL=\(root\) NOPASSWD: \/usr\/bin\/pmset -a disablesleep 1/);
  assert.match(setup.args[2]!, /visudo -cf/);
});
