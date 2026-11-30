import assert from "node:assert/strict";
import test from "node:test";
import { ensembleShare, headlineWindows, runPlanUsageOf, samePeriod, tightestWindow, usageChanges, usageKind, usageShortLabel } from "./plan-usage.js";
import type { UsageWindow } from "./subscriptions.js";

const at = (iso: string) => new Date(iso).toISOString();
const session = (usedPercent: number, resetsAt = at("2026-11-30T15:00:00Z")): UsageWindow => ({ id: "five_hour", label: "5-hour limit", usedPercent, resetsAt, minutes: 300 });
const week = (usedPercent: number, resetsAt = at("2026-12-04T09:00:00Z")): UsageWindow => ({ id: "seven_day", label: "Weekly limit", usedPercent, resetsAt, minutes: 10_080 });

test("a window's kind comes from its own kind, else its length; older computers send only the length", () => {
  assert.equal(usageKind({ minutes: 300 }), "session");
  assert.equal(usageKind({ minutes: 1440 }), "daily");
  assert.equal(usageKind({ minutes: 10_080 }), "weekly");
  assert.equal(usageKind({ minutes: 43_200 }), "monthly");
  assert.equal(usageKind({}), "other");
  assert.equal(usageKind({ kind: "monthly", minutes: 300 }), "monthly");
  assert.equal(usageShortLabel({ minutes: 300 }), "5h");
  assert.equal(usageShortLabel({ minutes: 10_080, scope: "Opus" }), "Opus wk");
});

test("a run's use of each window is the difference of its readings, from the window's new start when it started over", () => {
  const changes = usageChanges({ before: [session(40), week(58)], after: [session(43.5), week(59)] });
  assert.deepEqual(changes.map((row) => [row.id, row.points, row.startedOver]), [["five_hour", 3.5, false], ["seven_day", 1, false]]);
  const over = usageChanges({ before: [session(97)], after: [session(4, at("2026-11-30T20:00:00Z"))] });
  assert.deepEqual([over[0]!.points, over[0]!.startedOver], [4, true], "the 5-hour window started over: the run used what it shows since");
  const counted = usageChanges({ before: [{ id: "premium", label: "Premium requests", usedPercent: 50, used: 150, limit: 300, unit: "premium requests", resetsAt: at("2026-12-01T00:00:00Z") }], after: [{ id: "premium", label: "Premium requests", usedPercent: 52, used: 156, limit: 300, unit: "premium requests", resetsAt: at("2026-12-01T00:00:00Z") }] });
  assert.equal(counted[0]!.used, 6);
  assert.deepEqual(usageChanges({ before: [], after: [session(10)] }), [], "a window without a reading before is not guessed");
  assert.ok(samePeriod(at("2026-11-30T15:00:00Z"), at("2026-11-30T15:04:00Z")), "seconds or minutes of drift is the same period");
});

test("Ensemble's share of a window counts runs at the same time once and only the current period", () => {
  const current = session(60);
  const runs = [
    { startedAt: at("2026-11-30T10:00:00Z"), endedAt: at("2026-11-30T10:30:00Z"), before: [session(20)], after: [session(30)] },
    // Overlaps the first: together they used 30 → 38, not 10 + 18.
    { startedAt: at("2026-11-30T10:10:00Z"), endedAt: at("2026-11-30T10:40:00Z"), before: [session(22)], after: [session(38)] },
    { startedAt: at("2026-11-30T11:00:00Z"), endedAt: at("2026-11-30T11:20:00Z"), before: [session(45)], after: [session(50)] },
    // The window before this one: not counted.
    { startedAt: at("2026-11-30T05:00:00Z"), endedAt: at("2026-11-30T05:20:00Z"), before: [session(10, at("2026-11-30T09:00:00Z"))], after: [session(20, at("2026-11-30T09:00:00Z"))] },
  ];
  assert.deepEqual(ensembleShare(current, runs), { points: 23, runs: 3 });
  // A run across the window's start counts from the start.
  assert.deepEqual(ensembleShare(current, [{ startedAt: at("2026-11-30T09:50:00Z"), endedAt: at("2026-11-30T10:10:00Z"), before: [session(95, at("2026-11-30T09:55:00Z"))], after: [session(6)] }]), { points: 6, runs: 1 });
  assert.equal(ensembleShare({ ...current, resetsAt: undefined }, runs), null, "no reset time: the period cannot be told");
  assert.deepEqual(ensembleShare(session(5), runs.slice(0, 1)), { points: 5, runs: 1 }, "never more than the window shows");
});

test("the tightest and the headline windows read as Orca's status bar: session, then week, plan-wide first", () => {
  const opus: UsageWindow = { id: "seven_day_opus", label: "Weekly Opus limit", usedPercent: 59, minutes: 10_080, scope: "Opus" };
  assert.equal(tightestWindow([session(42), week(59), opus])!.id, "seven_day", "the plan-wide window wins a tie");
  assert.deepEqual(headlineWindows([opus, week(59), session(42)]).map((row) => row.id), ["five_hour", "seven_day", "seven_day_opus"]);
  assert.equal(runPlanUsageOf({ agent: "claude-code", before: [], after: [], startedAt: "x", endedAt: "y" }), null, "no reading after: nothing to show");
  assert.equal(runPlanUsageOf({ agent: "nope", before: [], after: [session(1)], startedAt: "x", endedAt: "y" }), null);
});
