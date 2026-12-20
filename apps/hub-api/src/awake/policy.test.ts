import assert from "node:assert/strict";
import test from "node:test";
import { AWAKE_DEFAULTS, AWAKE_GRACE_MS, awakeSummary, parseAwakeSettings } from "@ensemble/shared-types/awake";
import { decide, EMPTY_MEMORY, shouldMute, type PolicyInput } from "./policy.js";

const settings = { ...AWAKE_DEFAULTS };
const base: PolicyInput = { now: 1_000_000, settings, runs: 1, battery: { percent: 80, onBattery: true }, hot: false };

test("holds while runs are active, then through the grace time, then lets go", () => {
  let d = decide(EMPTY_MEMORY, base);
  assert.equal(d.state, "holding");
  assert.equal(d.hold, true);
  assert.equal(d.memory.heldSince, base.now);
  d = decide(d.memory, { ...base, now: base.now + 10_000, runs: 0 });
  assert.equal(d.state, "grace");
  assert.equal(d.hold, true);
  d = decide(d.memory, { ...base, now: base.now + 10_000 + AWAKE_GRACE_MS, runs: 0 });
  assert.equal(d.state, "idle");
  assert.equal(d.hold, false);
  assert.deepEqual(d.memory, EMPTY_MEMORY);
});

test("nothing running: no hold, and off means off", () => {
  assert.equal(decide(EMPTY_MEMORY, { ...base, runs: 0 }).state, "idle");
  const off = decide(EMPTY_MEMORY, { ...base, settings: { ...settings, enabled: false } });
  assert.equal(off.state, "off");
  assert.equal(off.hold, false);
});

test("the longest hold ends it until the runs end", () => {
  let d = decide(EMPTY_MEMORY, base);
  d = decide(d.memory, { ...base, now: base.now + 2 * 3_600_000 });
  assert.equal(d.state, "released");
  assert.equal(d.releasedBecause, "max-hours");
  // Still running later: stays released.
  d = decide(d.memory, { ...base, now: base.now + 3 * 3_600_000 });
  assert.equal(d.hold, false);
  // The runs end and a new one starts after the grace time: a new hold.
  d = decide(d.memory, { ...base, now: base.now + 3 * 3_600_000 + 1, runs: 0 });
  d = decide(d.memory, { ...base, now: base.now + 3 * 3_600_000 + AWAKE_GRACE_MS + 2, runs: 0 });
  d = decide(d.memory, { ...base, now: base.now + 4 * 3_600_000 });
  assert.equal(d.state, "holding");
});

test("a shorter setting ends the hold sooner", () => {
  let d = decide(EMPTY_MEMORY, { ...base, settings: { ...settings, maxHours: 1 } });
  d = decide(d.memory, { ...base, settings: { ...settings, maxHours: 1 }, now: base.now + 60 * 60_000 });
  assert.equal(d.releasedBecause, "max-hours");
});

test("battery below the floor on battery lets go, and resumes a little above it or on power", () => {
  let d = decide(EMPTY_MEMORY, { ...base, battery: { percent: 19, onBattery: true } });
  assert.equal(d.releasedBecause, "battery");
  d = decide(d.memory, { ...base, battery: { percent: 21, onBattery: true } });
  assert.equal(d.hold, false, "within the hysteresis");
  d = decide(d.memory, { ...base, battery: { percent: 23, onBattery: true } });
  assert.equal(d.hold, true);
  d = decide(d.memory, { ...base, battery: { percent: 10, onBattery: false } });
  assert.equal(d.hold, true, "charging at 10% keeps holding");
  d = decide(EMPTY_MEMORY, { ...base, battery: { percent: null, onBattery: null } });
  assert.equal(d.hold, true, "a desktop without a battery holds");
});

test("too hot ends the hold for the rest of the busy period", () => {
  let d = decide(EMPTY_MEMORY, base);
  d = decide(d.memory, { ...base, hot: true });
  assert.equal(d.releasedBecause, "heat");
  d = decide(d.memory, { ...base, hot: false });
  assert.equal(d.hold, false);
  assert.equal(awakeSummary({ state: d.state, runs: 1, releasedBecause: d.releasedBecause }), "1 run active · sleep allowed: too hot");
});

test("a hold that could not be taken says so", () => {
  const d = decide(EMPTY_MEMORY, { ...base, runs: 2, unavailable: true });
  assert.equal(d.state, "released");
  assert.equal(awakeSummary({ state: d.state, runs: 2, releasedBecause: d.releasedBecause }), "2 runs active · sleep allowed: could not hold sleep");
});

test("mutes only with the lid closed, away from another display, while a closed lid is held", () => {
  const input = { hold: true, settings, lidHeld: true, lidClosed: true, docked: false };
  assert.equal(shouldMute(input), true);
  assert.equal(shouldMute({ ...input, docked: true }), false);
  assert.equal(shouldMute({ ...input, docked: null }), false, "unknown displays: never mute a desk");
  assert.equal(shouldMute({ ...input, lidClosed: false }), false);
  assert.equal(shouldMute({ ...input, lidHeld: false }), false);
  assert.equal(shouldMute({ ...input, settings: { ...settings, mute: false } }), false);
  assert.equal(shouldMute({ ...input, hold: false }), false);
});

test("settings read leniently and status lines read plainly", () => {
  assert.deepEqual(parseAwakeSettings({ enabled: false, maxHours: 99, lid: "yes" }), { enabled: false, lid: true, mute: true, maxHours: 24, tray: true });
  assert.equal(parseAwakeSettings({ maxHours: 2.6 }).maxHours, 3);
  assert.deepEqual(parseAwakeSettings(null), { ...AWAKE_DEFAULTS });
  assert.equal(awakeSummary({ state: "holding", runs: 2, releasedBecause: null }), "2 runs active · keeping awake");
  assert.equal(awakeSummary({ state: "holding", runs: 1, releasedBecause: null, lidNeedsSetup: true }), "1 run active · keeping awake (not on lid close)");
  assert.equal(awakeSummary({ state: "idle", runs: 0, releasedBecause: null }), "Idle");
  assert.equal(awakeSummary({ state: "off", runs: 0, releasedBecause: null }), "Keep awake is off");
  for (const state of ["off", "idle", "holding", "grace", "released"] as const) {
    assert.doesNotMatch(awakeSummary({ state, runs: 3, releasedBecause: "battery" }), /—|--/);
  }
});
