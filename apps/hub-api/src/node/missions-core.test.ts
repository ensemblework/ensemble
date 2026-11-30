import assert from "node:assert/strict";
import test from "node:test";
import {
  amendSteered,
  amendSteps,
  amendTaken,
  beginUnblock,
  boundsProblems,
  canStart,
  checkAttempts,
  conclude,
  decide,
  draftOf,
  endUnblock,
  escalateRepeated,
  finalStatus,
  finish,
  heldBy,
  ownerAsked,
  markDelivered,
  overBudget,
  raiseConflicts,
  redoAmended,
  replaceStep,
  resultTakesChange,
  sameErrors,
  satisfied,
  settle,
  stallStep,
  stepById,
  tryAgain,
  unseen,
  type Draft,
  type MissionState,
  type StepState,
} from "./missions-core.js";
import type { StepReport } from "./report.js";

const NOW = "2026-11-01T10:00:00.000Z";

function step(id: string, kind: string, after: string[] = [], extra: Partial<StepState> = {}): StepState {
  return {
    id,
    position: Number(id.replace(/\D/g, "")) || 1,
    nodeId: `node-${id}`,
    handle: id,
    kind,
    executor: "node",
    brief: `Do ${id}`,
    after,
    verifies: null,
    requirementIds: [],
    status: "waiting",
    outcome: "unknown",
    attempt: 1,
    attempts: [],
    report: null,
    result: null,
    progress: null,
    nudged: false,
    startedAt: null,
    endedAt: null,
    ...extra,
  };
}

function mission(steps: StepState[], contract = 3, ladder = false): Draft {
  const state: MissionState = { id: "m1", contract, status: "running", reportedAt: null, ladder };
  return draftOf(state, steps);
}

function effects(draft: Draft, kind: string): Array<Record<string, unknown>> {
  return draft.effects.filter((effect) => effect.kind === kind) as unknown as Array<Record<string, unknown>>;
}

const pass = (summary = "All good.", commit?: string): StepReport => ({ outcome: "pass", summary, checks: [{ name: "renders", verdict: "pass" }], ...(commit ? { subject: { commit } } : {}) });
const fail = (detail = "Row 3 lost a cell", commit = "abc1234"): StepReport => ({ outcome: "fail", summary: "Table broke.", subject: { commit }, checks: [{ name: "pipe in title", verdict: "fail", detail }] });
const built = (commit: string): StepReport => ({ outcome: "done", summary: `Built ${commit}.`, subject: { commit } });

/** The reported incident: build A → test A → build B → test B, with B gated on A's test passing. */
function incident(): Draft {
  return mission([
    step("buildA", "build"),
    step("testA", "verify", ["buildA"], { verifies: "buildA" }),
    step("buildB", "build", ["testA"]),
    step("testB", "verify", ["buildB"], { verifies: "buildB" }),
  ]);
}

function turns(draft: Draft): string[] {
  return draft.effects.filter((effect) => effect.kind === "turn").map((effect) => `${effect.stepId}#${effect.attempt}:${effect.reason}`);
}

test("F1: a failed verification never releases the next feature; the build is repaired and retested", () => {
  const draft = incident();
  settle(draft, NOW);
  assert.deepEqual(turns(draft), ["buildA#1:first"]);
  draft.effects.length = 0;

  assert.ok(finish(draft, "buildA", { status: "done", result: "Built.", report: built("aaa1111") }, NOW));
  settle(draft, NOW);
  assert.deepEqual(turns(draft), ["testA#1:first"]);
  draft.effects.length = 0;

  // The tester's process finished normally but its report says FAIL.
  assert.ok(finish(draft, "testA", { status: "done", result: "FAIL: pipe in title", report: fail() }, NOW));
  assert.equal(stepById(draft, "testA")!.outcome, "fail");
  settle(draft, NOW);
  assert.equal(stepById(draft, "buildB")!.status, "waiting", "the next feature does not start");
  assert.equal(heldBy(draft, stepById(draft, "buildB")!), "testA");
  assert.deepEqual(turns(draft), ["buildA#2:repair"], "the builder repairs in a new attempt");
  draft.effects.length = 0;

  assert.ok(finish(draft, "buildA", { status: "done", result: "Escaped pipes.", report: built("bbb2222") }, NOW));
  settle(draft, NOW);
  assert.deepEqual(turns(draft), ["testA#2:retest"], "the tester checks the new candidate");
  assert.equal(stepById(draft, "testA")!.attempts.at(-1)!.candidate?.commit, "bbb2222");
  draft.effects.length = 0;

  assert.ok(finish(draft, "testA", { status: "done", result: "Pass.", report: pass("ok", "bbb2222") }, NOW));
  settle(draft, NOW);
  assert.deepEqual(turns(draft), ["buildB#1:first"], "only now does feature B start");
  draft.effects.length = 0;

  finish(draft, "buildB", { status: "done", result: "Built B.", report: built("ccc3333") }, NOW);
  settle(draft, NOW);
  finish(draft, "testB", { status: "done", result: "Pass.", report: pass() }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "reporting");
  assert.equal(conclude(draft, NOW), "succeeded", "a repaired-then-passed plan succeeds");
});

test("a repair that changes nothing goes to the lead instead of another retest", () => {
  const draft = incident();
  settle(draft, NOW);
  finish(draft, "buildA", { status: "done", result: "Built.", report: built("aaa1111") }, NOW);
  settle(draft, NOW);
  finish(draft, "testA", { status: "done", result: "FAIL", report: fail() }, NOW);
  settle(draft, NOW);
  draft.effects.length = 0;
  finish(draft, "buildA", { status: "done", result: "Tried.", report: built("aaa1111") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(turns(draft), [], "no retest of an unchanged candidate");
  const report = draft.effects.find((effect) => effect.kind === "report");
  assert.ok(report && report.kind === "report");
  assert.match(report.judgement.join(" "), /changed nothing/);
  assert.equal(draft.mission.status, "reporting");
});

test("the same failure twice asks the lead to decide; three times asks the owner", () => {
  const draft = incident();
  settle(draft, NOW);
  finish(draft, "buildA", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "testA", { status: "done", result: "FAIL", report: fail("Row 3 lost a cell", "c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "buildA", { status: "done", result: "Fix 1", report: built("c2") }, NOW);
  settle(draft, NOW);
  draft.effects.length = 0;
  // Same failure on a new commit: same signature (commits and numbers are ignored).
  finish(draft, "testA", { status: "done", result: "FAIL", report: fail("Row 9 lost a cell", "c2") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(turns(draft), []);
  const first = draft.effects.find((effect) => effect.kind === "report");
  assert.ok(first && first.kind === "report");
  assert.match(first.judgement.join(" "), /same way twice/);
  assert.equal(stepById(draft, "testA")!.attempts.at(-1)!.repair, "judgement");
});

test("a different failure after a repair is repaired again while the work's checks have room (no round limit of their own; plans.maxChecks bounds them)", () => {
  const draft = incident();
  settle(draft, NOW);
  finish(draft, "buildA", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "testA", { status: "done", result: "FAIL", report: fail("pipes", "c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "buildA", { status: "done", result: "Fix 1", report: built("c2") }, NOW);
  settle(draft, NOW);
  draft.effects.length = 0;
  const other: StepReport = { outcome: "fail", summary: "Links broke.", subject: { commit: "c2" }, checks: [{ name: "links", verdict: "fail", detail: "link lost" }] };
  finish(draft, "testA", { status: "done", result: "FAIL", report: other }, NOW);
  settle(draft, NOW);
  assert.deepEqual(turns(draft), ["buildA#3:repair"]);
});

test("a blocked or unverified step holds its dependants and the lead reports once", () => {
  const draft = mission([step("research", "research"), step("write", "write", ["research"])]);
  settle(draft, NOW);
  draft.effects.length = 0;
  finish(draft, "research", { status: "done", result: "I looked around." }, NOW);
  assert.equal(stepById(draft, "research")!.outcome, "unverified", "prose without a report is not a result");
  settle(draft, NOW);
  assert.equal(heldBy(draft, stepById(draft, "write")!), "research");
  assert.equal(draft.effects.filter((effect) => effect.kind === "report").length, 1);
  assert.equal(conclude(draft, NOW), "partially_completed");
  assert.equal(stepById(draft, "write")!.status, "skipped");
  assert.match(stepById(draft, "write")!.result!, /@research/);
});

test("contract-1 missions keep the old meaning: a finished step releases the next", () => {
  const draft = mission([step("a", "other"), step("b", "other", ["a"])], 1);
  settle(draft, NOW);
  draft.effects.length = 0;
  finish(draft, "a", { status: "done", result: "Done." }, NOW);
  settle(draft, NOW);
  assert.deepEqual(turns(draft), ["b#1:first"]);
});

test("an attempt that is not current cannot end the step", () => {
  const draft = incident();
  settle(draft, NOW);
  assert.equal(finish(draft, "buildA", { status: "done", result: "late", report: built("x"), attempt: 2 }, NOW), false);
  assert.equal(finish(draft, "buildA", { status: "done", result: "now", report: built("x"), attempt: 1 }, NOW), true);
  assert.equal(finish(draft, "buildA", { status: "done", result: "again", report: built("y") }, NOW), false, "an ended step does not end twice");
});

test("a verification without checks, or with a skipped check, is blocked, not passed", () => {
  const draft = incident();
  settle(draft, NOW);
  finish(draft, "buildA", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "testA", { status: "done", result: "Looks fine", report: { outcome: "pass", summary: "Looks fine", checks: [{ name: "live account", verdict: "skipped" }] } }, NOW);
  assert.equal(stepById(draft, "testA")!.outcome, "blocked");
  assert.equal(stepById(draft, "testA")!.status, "blocked");
  settle(draft, NOW);
  assert.equal(stepById(draft, "buildB")!.status, "waiting");
});

test("a result enters once: a second report for the same attempt changes nothing", () => {
  const draft = mission([step("b1", "build")]);
  settle(draft, NOW);
  assert.equal(finish(draft, "b1", { status: "done", result: "Built.", report: built("aaa1111") }, NOW), true);
  const reported = stepById(draft, "b1")!.attempts[0]!;
  assert.equal(reported.reportedAt, NOW);
  const again = { ...stepById(draft, "b1")!, status: "working" as const };
  const twice = draftOf(draft.mission, [again]);
  assert.equal(finish(twice, "b1", { status: "done", result: "Built again.", report: built("bbb2222") }, NOW), false, "the attempt already has its result");
  assert.equal(stepById(twice, "b1")!.result, "Built.");
});

test("the lead's seen list: results are delivered once, and one arriving later is unseen until the next turn", () => {
  const draft = mission([step("s1", "research"), step("s2", "research")]);
  settle(draft, NOW);
  finish(draft, "s1", { status: "done", result: "One.", report: { outcome: "done", summary: "One." } }, NOW);
  assert.deepEqual(unseen(draft.steps), [{ stepId: "s1", n: 1 }]);
  assert.deepEqual(markDelivered(draft, "turn-1", NOW), [{ stepId: "s1", n: 1 }]);
  assert.deepEqual(markDelivered(draft, "turn-2", NOW), [], "never carried twice");
  finish(draft, "s2", { status: "done", result: "Two.", report: { outcome: "done", summary: "Two." } }, NOW);
  assert.deepEqual(unseen(draft.steps), [{ stepId: "s2", n: 1 }]);
  assert.equal(stepById(draft, "s1")!.attempts[0]!.deliveredTo, "turn-1");
});

test("the ladder: a blocked step gets one re-plan turn of its lead, then its owner's card, and the mission waits", () => {
  const draft = mission([step("b1", "build"), step("t1", "verify", ["b1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "blocked", result: "No access to the repo.", report: { outcome: "blocked", summary: "No access to the repo.", blockedBy: "missing_access" } }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "replanning");
  assert.deepEqual(effects(draft, "replan").map((row) => row.steps), [["b1"]]);
  assert.equal(effects(draft, "report").length, 0, "the lead does not report yet");
  // The re-plan turn ended without a change: the owner gets the card, and the mission waits for it.
  draft.mission.status = "running";
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(draft.mission.status, "running");
  assert.deepEqual(effects(draft, "decide").map((row) => [row.stepId, row.why]), [["b1", "stuck"]]);
  draft.effects = [];
  settle(draft, NOW);
  assert.deepEqual(draft.effects, [], "asked once");
  // Finish without it: the lead reports, and the check that never ran is skipped.
  assert.equal(decide(draft, "b1", { by: "owner", how: "finish_without", at: NOW }), true);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "reporting");
  conclude(draft, NOW);
  assert.equal(draft.mission.status, "partially_completed");
});

test("without the ladder (a node's own work, a quiet routine) a blocked step goes straight to the lead's report", () => {
  const draft = mission([step("b1", "build")]);
  settle(draft, NOW);
  finish(draft, "b1", { status: "blocked", result: "No access.", report: { outcome: "blocked", summary: "No access." } }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "reporting");
});

test("the owner's retry starts the step again; a replacement takes over a stuck step and its check", () => {
  const draft = mission([step("b1", "build"), step("t1", "verify", ["b1"], { verifies: "b1" }), step("b2", "build", [])], 3, true);
  draft.steps = draft.steps.filter((row) => row.id !== "b2");
  settle(draft, NOW);
  finish(draft, "b1", { status: "blocked", result: "Stuck.", report: { outcome: "blocked", summary: "Stuck." } }, NOW);
  settle(draft, NOW);
  assert.equal(decide(draft, "b1", { by: "owner", how: "retry", at: NOW }), true);
  assert.equal(stepById(draft, "b1")!.status, "working");
  assert.deepEqual(turns(draft).at(-1), "b1#2:retry");

  const replaced = mission([step("b1", "build"), step("t1", "verify", ["b1"], { verifies: "b1" })], 3, true);
  settle(replaced, NOW);
  finish(replaced, "b1", { status: "done", result: "Built.", report: built("aaa1111") }, NOW);
  settle(replaced, NOW);
  finish(replaced, "t1", { status: "done", result: "Broke.", report: fail() }, NOW);
  settle(replaced, NOW);
  replaced.steps.push(step("b9", "build", [], { position: 9 }));
  assert.equal(replaceStep(replaced, "b1", "b9", NOW), false, "not while it is working (its repair started)");
  stepById(replaced, "b1")!.status = "blocked";
  assert.equal(replaceStep(replaced, "b1", "b9", NOW), true);
  const check = stepById(replaced, "t1")!;
  assert.equal(check.verifies, "b9");
  assert.deepEqual(check.after, ["b9"]);
  assert.equal(check.status, "waiting", "the check runs again, for the new build");
  assert.equal(stepById(replaced, "b1")!.supersededBy, "b9");
  settle(replaced, NOW);
  assert.equal(stepById(replaced, "b9")!.status, "working");
  finish(replaced, "b9", { status: "done", result: "Built.", report: built("ccc3333") }, NOW);
  settle(replaced, NOW);
  finish(replaced, "t1", { status: "done", result: "Fine.", report: pass("Fine.", "ccc3333") }, NOW);
  settle(replaced, NOW);
  assert.equal(replaced.mission.status, "reporting");
  assert.equal(finalStatus(replaced.steps), "succeeded", "a replaced step does not count");
});

test("a conflict holds a finished step's acceptance until it is resolved", () => {
  const draft = mission([step("w1", "write"), step("r1", "research", ["w1"])], 3, true);
  settle(draft, NOW);
  finish(draft, "w1", { status: "done", result: "Wrote it.", report: { outcome: "done", summary: "Wrote it." } }, NOW);
  assert.equal(raiseConflicts(draft, "w1", [{ ref: "spec.md", was: "aaaa1111", now: "bbbb2222", at: NOW }]), true);
  assert.equal(raiseConflicts(draft, "w1", [{ ref: "spec.md", was: "aaaa1111", now: "bbbb2222", at: NOW }]), false, "raised once");
  assert.equal(satisfied(stepById(draft, "w1")!), false);
  settle(draft, NOW);
  assert.equal(stepById(draft, "r1")!.status, "waiting");
  assert.equal(draft.mission.status, "replanning");
  assert.deepEqual(effects(draft, "replan").map((row) => row.steps), [["w1"]]);
  assert.equal(decide(draft, "w1", { by: "lead", how: "keep", at: NOW }), true);
  draft.mission.status = "running";
  settle(draft, NOW);
  assert.equal(stepById(draft, "r1")!.status, "working");
});

test("a stalled step is asked once, then ends blocked; the same failure across steps is found", () => {
  const draft = mission([step("s1", "research")], 3, true);
  settle(draft, NOW);
  assert.equal(stallStep(draft, "s1", 1, NOW, 15), "nudge");
  assert.equal(stallStep(draft, "s1", 1, NOW, 15), "block");
  assert.equal(stallStep(draft, "s1", 1, NOW, 15), null, "each rung once");
  const blocked = stepById(draft, "s1")!;
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.report?.blockedBy, "no_progress");
  const repeat = [1, 2, 3].map((n) => step(`x${n}`, "build", [], { status: "blocked", outcome: "blocked", attempts: [{ n: 1, reason: "first", outcome: "blocked", summary: `npm install failed: EACCES /tmp/run-${n}`, startedAt: NOW, endedAt: NOW }] }));
  assert.deepEqual(sameErrors(repeat, 3).map((row) => [row.count, row.stepId]), [[3, "x3"]]);
  assert.deepEqual(sameErrors(repeat, 4), []);
});

test("re-plan turns count along a replacement: with unblocking off, a replacement that gets stuck too goes to the owner's card", () => {
  const rules = { replanTurns: 1, unblock: false };
  const draft = mission([step("b1", "build")], 3, true);
  settle(draft, NOW, rules);
  finish(draft, "b1", { status: "blocked", result: "No access.", report: { outcome: "blocked", summary: "No access." } }, NOW);
  settle(draft, NOW, rules);
  assert.equal(draft.mission.status, "replanning");
  // The lead's re-plan: another node takes the step over.
  draft.steps.push(step("b2", "build", [], { position: 2 }));
  assert.equal(replaceStep(draft, "b1", "b2", NOW), true);
  draft.mission.status = "running";
  draft.effects = [];
  settle(draft, NOW, rules);
  assert.equal(stepById(draft, "b2")!.status, "working");
  finish(draft, "b2", { status: "blocked", result: "Still no access.", report: { outcome: "blocked", summary: "Still no access." } }, NOW);
  draft.effects = [];
  settle(draft, NOW, rules);
  assert.equal(draft.mission.status, "running", "no second re-plan turn: the step's one was used");
  assert.deepEqual(effects(draft, "replan"), []);
  assert.deepEqual(effects(draft, "decide").map((row) => row.stepId), ["b2"]);
});

test("the lead's turns count along replacements (escalation.unblockTurns): a replacement stuck too gets the second, the next goes to the owner's card once", () => {
  const draft = mission([step("b1", "build")], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "blocked", result: "No access.", report: { outcome: "blocked", summary: "No access." } }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "replanning");
  draft.steps.push(step("b2", "build", [], { position: 2 }));
  assert.equal(replaceStep(draft, "b1", "b2", NOW), true);
  draft.mission.status = "running";
  settle(draft, NOW);
  finish(draft, "b2", { status: "blocked", result: "Still no access.", report: { outcome: "blocked", summary: "Still no access." } }, NOW);
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(draft.mission.status, "replanning", "the lead's second turn for this step");
  assert.deepEqual(effects(draft, "replan").map((row) => row.steps), [["b2"]]);
  assert.deepEqual(effects(draft, "decide"), []);
  draft.steps.push(step("b3", "build", [], { position: 3 }));
  assert.equal(replaceStep(draft, "b2", "b3", NOW), true);
  draft.mission.status = "running";
  settle(draft, NOW);
  finish(draft, "b3", { status: "blocked", result: "Never any access.", report: { outcome: "blocked", summary: "Never any access." } }, NOW);
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(draft.mission.status, "running", "the lead's turns for this step are spent");
  assert.deepEqual(effects(draft, "replan"), []);
  assert.deepEqual(effects(draft, "decide").map((row) => row.stepId), ["b3"]);
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "decide"), [], "one card for the step");
});

test("a mission with no step done is never a success", () => {
  assert.equal(finalStatus([]), "stopped");
  assert.equal(finalStatus([step("s1", "research", [], { status: "done", outcome: "done" })]), "succeeded");
});

test("an owner's change: a working step is marked, a finished step it names redoes now, a waiting one needs nothing, a stopped one is left", () => {
  const draft = mission([
    step("b1", "build", [], { status: "done", outcome: "done", attempt: 1, attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built.", reportedAt: NOW, startedAt: NOW, endedAt: NOW }] }),
    step("b2", "build", [], { status: "working", attempt: 1, attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: NOW, endedAt: null }] }),
    step("v1", "verify", ["b2"], { verifies: "b2" }),
    step("x1", "research", [], { status: "stopped", outcome: "unknown" }),
  ]);
  const reached = amendSteps(draft, ["b1", "b2", "v1", "x1", "nope"], "2026-11-01T10:05:00.000Z");
  assert.deepEqual(reached, { working: ["b2"], restarted: ["b1"], waiting: ["v1"] });
  assert.deepEqual(stepById(draft, "b2")!.attempts[0]!.amended, { at: "2026-11-01T10:05:00.000Z", steered: null, taken: null, redone: null });
  const b1 = stepById(draft, "b1")!;
  assert.equal(b1.status, "working");
  assert.equal(b1.attempts.at(-1)!.reason, "amend", "a finished step named by the change is done again with it");
  assert.deepEqual(effects(draft, "turn").map((row) => [row.stepId, row.reason]), [["b1", "amend"]]);
  assert.equal(stepById(draft, "x1")!.status, "stopped");
});

test("a working step whose attempt ends without the change redoes with it once, even when it ended blocked; one that took it in does not", () => {
  const working = () =>
    mission([
      step("b1", "build", [], { status: "working", attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: NOW, endedAt: null }] }),
      step("v1", "verify", ["b1"], { verifies: "b1" }),
    ], 3, true);

  // Its session was not reached: the attempt ends blocked (the change would have needed the agent); it never stays blocked for it.
  const blocked = working();
  amendSteps(blocked, ["b1"], "2026-11-01T10:05:00.000Z");
  finish(blocked, "b1", { status: "blocked", result: "Needs the new rules." }, "2026-11-01T10:06:00.000Z");
  assert.deepEqual(redoAmended(blocked, "2026-11-01T10:06:00.000Z"), ["b1"]);
  settle(blocked, "2026-11-01T10:06:00.000Z");
  const b1 = stepById(blocked, "b1")!;
  assert.equal(b1.status, "working");
  assert.equal(b1.attempt, 2);
  assert.equal(b1.attempts[0]!.amended!.redone, "2026-11-01T10:06:00.000Z");
  assert.equal(effects(blocked, "replan").length, 0, "no re-plan: the step is working again");
  assert.deepEqual(redoAmended(blocked, "2026-11-01T10:07:00.000Z"), [], "once per change");

  // The change went into its session, and the run that carried it reported: it is in the result, so the step is done.
  const steered = working();
  amendSteps(steered, ["b1"], "2026-11-01T10:05:00.000Z");
  assert.equal(amendSteered(steered, "b1", 1, "job-2"), true);
  assert.equal(resultTakesChange(stepById(steered, "b1")!.attempts[0]!.amended!, { jobId: "job-1", startedAt: "2026-11-01T10:00:00.000Z" }), false, "the run before the change");
  assert.equal(resultTakesChange(stepById(steered, "b1")!.attempts[0]!.amended!, { jobId: "job-2", startedAt: "2026-11-01T10:05:01.000Z" }), true);
  assert.equal(amendTaken(steered, "b1", 1, "2026-11-01T10:08:00.000Z"), true);
  finish(steered, "b1", { status: "done", result: "Done with ascending order.", report: { outcome: "done", summary: "Done with ascending order." } }, "2026-11-01T10:08:00.000Z");
  assert.deepEqual(redoAmended(steered, "2026-11-01T10:08:00.000Z"), []);
  settle(steered, "2026-11-01T10:08:00.000Z");
  assert.equal(stepById(steered, "v1")!.status, "working", "its check starts on the result that has the change");

  // Not reached and ended done: done again with the change, and its check waits for that.
  const done = working();
  amendSteps(done, ["b1"], "2026-11-01T10:05:00.000Z");
  finish(done, "b1", { status: "done", result: "Done (old rules).", report: { outcome: "done", summary: "Done (old rules)." } }, "2026-11-01T10:06:00.000Z");
  redoAmended(done, "2026-11-01T10:06:00.000Z");
  settle(done, "2026-11-01T10:06:00.000Z");
  assert.equal(stepById(done, "b1")!.attempts.at(-1)!.reason, "amend");
  assert.equal(stepById(done, "v1")!.status, "waiting");
  // A stopped step is never redone; a change marked after the attempt moved on is not steered.
  const stopped = working();
  amendSteps(stopped, ["b1"], "2026-11-01T10:05:00.000Z");
  finish(stopped, "b1", { status: "stopped", result: "Stopped." }, "2026-11-01T10:06:00.000Z");
  assert.deepEqual(redoAmended(stopped, "2026-11-01T10:06:00.000Z"), []);
  assert.equal(amendSteered(stopped, "b1", 2, "job-3"), false);
});

/** Two builders side by side, each checked: one of them gets stuck while the other works (the production crew of 26 Nov). */
function sideBySide(): Draft {
  return mission([step("s1", "build"), step("s2", "build"), step("t1", "verify", ["s1", "s2"], { verifies: "s1" })], 3, true);
}
const blocked = (summary: string): StepReport => ({ outcome: "blocked", summary, blockedBy: "missing_access" });
const LATER = "2026-11-01T10:05:00.000Z";

test("F1: a step that ends blocked while another still works wakes its lead at once, once per attempt", () => {
  const draft = sideBySide();
  settle(draft, NOW);
  draft.effects = [];
  finish(draft, "s1", { status: "blocked", result: "The computer went offline.", report: blocked("The computer went offline.") }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "running", "the plan goes on: s2 still works");
  assert.deepEqual(effects(draft, "unblock").map((row) => [row.stepId, row.attempt, row.why]), [["s1", 1, "stuck"]]);
  assert.equal(stepById(draft, "s1")!.attempts.at(-1)!.escalation?.unblock, NOW);
  assert.deepEqual(effects(draft, "replan"), [], "no re-plan while other work runs");
  // Settling again (another step's progress) does not wake the lead twice for the same attempt.
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "unblock"), []);
});

test("a check that failed beyond the automatic repair wakes the lead too; a scheduled repair does not", () => {
  const draft = mission([step("b1", "build"), step("t1", "verify", ["b1"], { verifies: "b1" }), step("w1", "write")], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  draft.effects = [];
  finish(draft, "t1", { status: "done", result: "FAIL", report: fail("Row 3 lost a cell", "c1") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(effects(draft, "unblock"), [], "the repair is automatic: nobody is woken");
  finish(draft, "b1", { status: "done", result: "Fix 1", report: built("c2") }, NOW);
  settle(draft, NOW);
  draft.effects = [];
  finish(draft, "t1", { status: "done", result: "FAIL", report: fail("Row 9 lost a cell", "c2") }, NOW);
  settle(draft, NOW);
  assert.equal(stepById(draft, "w1")!.status, "working");
  assert.deepEqual(effects(draft, "unblock").map((row) => row.stepId), ["t1"], "the same failure twice: the lead judges it now");
});

test("the unblock turn takes its steps, the ladder waits for it, and once it ran it counts as the re-plan turn", () => {
  const draft = sideBySide();
  settle(draft, NOW);
  finish(draft, "s1", { status: "blocked", result: "No access.", report: blocked("No access.") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(beginUnblock(draft, "turn-a", NOW), ["s1"]);
  assert.deepEqual(beginUnblock(draft, "turn-b", NOW), [], "another chain finds nothing to take");
  assert.deepEqual(beginUnblock(draft, "turn-a", NOW), ["s1"], "the same chain (resumed, or tried again) takes it again");
  // s2 finishes while the lead's turn still runs: the ladder waits for it rather than asking the owner now.
  draft.effects = [];
  finish(draft, "s2", { status: "done", result: "Built.", report: built("c9") }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "running");
  assert.deepEqual(draft.effects.filter((row) => row.kind !== "expire_cards"), []);
  // The lead left it: no second re-plan turn, its owner gets the card.
  assert.equal(endUnblock(draft, "turn-a", LATER), true);
  assert.equal(endUnblock(draft, "turn-a", LATER), false, "ended once");
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "replan"), []);
  assert.deepEqual(effects(draft, "decide").map((row) => [row.stepId, row.why]), [["s1", "stuck"]]);
});

test("an unblock turn that never ran leaves the re-plan rung; one that never ended is waited for only so long", () => {
  const skipped = sideBySide();
  settle(skipped, NOW);
  finish(skipped, "s1", { status: "blocked", result: "No access.", report: blocked("No access.") }, NOW);
  settle(skipped, NOW);
  finish(skipped, "s2", { status: "done", result: "Built.", report: built("c9") }, NOW);
  skipped.effects = [];
  settle(skipped, NOW);
  assert.equal(skipped.mission.status, "replanning", "the lead never had its turn: it gets the re-plan turn");
  assert.deepEqual(beginUnblock(skipped, "late", NOW), [], "a mission that no longer runs has no unblock turn: the re-plan carries it");

  const hung = sideBySide();
  settle(hung, NOW);
  finish(hung, "s1", { status: "blocked", result: "No access.", report: blocked("No access.") }, NOW);
  settle(hung, NOW);
  beginUnblock(hung, "turn-a", NOW);
  finish(hung, "s2", { status: "done", result: "Built.", report: built("c9") }, NOW);
  hung.effects = [];
  settle(hung, "2026-11-01T10:20:00.000Z", { replanTurns: 1, unblock: true, unblockMinutes: 30 });
  assert.deepEqual(effects(hung, "decide"), [], "20 minutes: still waiting for the lead");
  settle(hung, "2026-11-01T10:31:00.000Z", { replanTurns: 1, unblock: true, unblockMinutes: 30 });
  assert.deepEqual(effects(hung, "decide").map((row) => row.stepId), ["s1"], "30 minutes: the owner's card");
});

test("the same failure three times goes to the owner at once, other work running or not; unblocking can be turned off", () => {
  const draft = mission([step("b1", "build"), step("t1", "verify", ["b1"], { verifies: "b1" }), step("w1", "write")], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "t1", { status: "done", result: "FAIL", report: fail("Row 1 lost a cell", "c1") }, NOW);
  settle(draft, NOW);
  finish(draft, "b1", { status: "done", result: "Fix 1", report: built("c2") }, NOW);
  settle(draft, NOW);
  finish(draft, "t1", { status: "done", result: "FAIL", report: fail("Row 2 lost a cell", "c2") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(effects(draft, "unblock").map((row) => row.stepId), ["t1"]);
  // The lead had it checked again as it was, and it failed the same way a third time.
  assert.equal(decide(draft, "t1", { by: "lead", how: "retry", at: NOW }), true);
  finish(draft, "t1", { status: "done", result: "FAIL", report: fail("Row 3 lost a cell", "c2") }, NOW);
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(stepById(draft, "w1")!.status, "working");
  assert.deepEqual(effects(draft, "unblock"), []);
  assert.deepEqual(effects(draft, "decide").map((row) => row.stepId), ["t1"], "its owner decides, now");

  const off = sideBySide();
  settle(off, NOW, { replanTurns: 1, unblock: false });
  finish(off, "s1", { status: "blocked", result: "No access.", report: blocked("No access.") }, NOW);
  settle(off, NOW, { replanTurns: 1, unblock: false });
  assert.deepEqual(effects(off, "unblock"), []);
});

test("the watchdog's same-error rule goes to the lead first, its owner last", () => {
  const draft = sideBySide();
  settle(draft, NOW, { replanTurns: 1, unblock: false });
  finish(draft, "s1", { status: "blocked", result: "npm install failed: EACCES", report: blocked("npm install failed: EACCES") }, NOW);
  settle(draft, NOW, { replanTurns: 1, unblock: false });
  draft.effects = [];
  assert.equal(escalateRepeated(draft, "s1", NOW), "lead");
  assert.deepEqual(effects(draft, "unblock").map((row) => [row.stepId, row.why]), [["s1", "same_error"]]);
  assert.equal(escalateRepeated(draft, "s1", NOW), "owner", "the lead already heard it: its owner is asked");
  assert.deepEqual(effects(draft, "decide").map((row) => [row.stepId, row.why]), [["s1", "same_error"]]);
  assert.equal(escalateRepeated(draft, "s1", NOW), null, "once");
  assert.equal(escalateRepeated(draft, "s2", NOW), null, "a working step is not stuck");
});

test("an owner's change is taken only by the run that carried it into the session, or by work that came after that run", () => {
  const at = "2026-11-01T10:05:00.000Z";
  // Not steered (no session reached): nothing the worker started from its old brief took it, however late it began.
  assert.equal(resultTakesChange({ at }, { startedAt: "2026-11-01T10:05:30.000Z" }), false, "a nudge or run-wake turn after the change never saw it");
  assert.equal(resultTakesChange({ at }, { jobId: "job-9", sessionId: "sess", startedAt: "2026-11-01T10:06:00.000Z" }), false, "a session started later from the old brief");
  const steered = { at, steered: "job-2" };
  const carrier = { sessionId: "sess", startedAt: "2026-11-01T10:05:01.000Z", endedAt: "2026-11-01T10:07:00.000Z" };
  assert.equal(resultTakesChange(steered, { jobId: "job-2", startedAt: carrier.startedAt }, carrier), true, "the run that carried it");
  assert.equal(resultTakesChange(steered, { jobId: "job-3", sessionId: "sess", startedAt: "2026-11-01T10:07:30.000Z" }, carrier), true, "a later run in the same session");
  assert.equal(resultTakesChange(steered, { jobId: "job-4", sessionId: "other", startedAt: "2026-11-01T10:07:30.000Z" }, carrier), false, "a run in another session");
  assert.equal(resultTakesChange(steered, { startedAt: "2026-11-01T10:07:10.000Z" }, carrier), true, "its node's turn after the carrying run ended");
  assert.equal(resultTakesChange(steered, { startedAt: "2026-11-01T10:06:00.000Z" }, carrier), false, "a turn that began while the change was still queued in the session");
  assert.equal(resultTakesChange(steered, { startedAt: "2026-11-01T10:08:00.000Z" }, { ...carrier, endedAt: null }), false, "the carrying run has not ended");
});

test("a step stuck again while others work gets the lead's second turn, then its owner's card once: no endless unblock turns", () => {
  const draft = sideBySide();
  settle(draft, NOW);
  finish(draft, "s1", { status: "blocked", result: "No access.", report: blocked("No access.") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(beginUnblock(draft, "turn-a", NOW), ["s1"]);
  // The lead tried it again; it ended blocked again while s2 still works.
  assert.equal(decide(draft, "s1", { by: "lead", how: "retry", at: NOW }), true);
  endUnblock(draft, "turn-a", NOW);
  draft.effects = [];
  settle(draft, LATER);
  finish(draft, "s1", { status: "blocked", result: "Still no access.", report: blocked("Still no access.") }, LATER);
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "unblock").map((row) => [row.stepId, row.attempt]), [["s1", 2]], "a bounded second chance for its lead");
  assert.deepEqual(effects(draft, "decide"), []);
  assert.deepEqual(beginUnblock(draft, "turn-b", LATER), ["s1"]);
  assert.equal(decide(draft, "s1", { by: "lead", how: "retry", at: LATER }), true);
  endUnblock(draft, "turn-b", LATER);
  settle(draft, LATER);
  finish(draft, "s1", { status: "blocked", result: "Never any access.", report: blocked("Never any access.") }, LATER);
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "unblock"), [], "the lead's turns for this step are spent");
  assert.deepEqual(effects(draft, "decide").map((row) => [row.stepId, row.attempt]), [["s1", 3]], "its owner decides, while s2 still works");
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual([...effects(draft, "unblock"), ...effects(draft, "decide")], [], "once");
  // With one turn (escalation.unblockTurns 1) the second block goes to the owner at once.
  const one = sideBySide();
  const rules = { replanTurns: 1, unblock: true, unblockTurns: 1 };
  settle(one, NOW, rules);
  finish(one, "s1", { status: "blocked", result: "No access.", report: blocked("No access.") }, NOW);
  settle(one, NOW, rules);
  beginUnblock(one, "turn-a", NOW);
  decide(one, "s1", { by: "lead", how: "retry", at: NOW });
  endUnblock(one, "turn-a", NOW);
  settle(one, LATER, rules);
  finish(one, "s1", { status: "blocked", result: "Still no access.", report: blocked("Still no access.") }, LATER);
  one.effects = [];
  settle(one, LATER, rules);
  assert.deepEqual(effects(one, "unblock"), []);
  assert.deepEqual(effects(one, "decide").map((row) => [row.stepId, row.attempt]), [["s1", 2]]);
});

test("the lead's unblock question to its owner is that step's one ask: no decision card for it afterwards", () => {
  const draft = sideBySide();
  settle(draft, NOW);
  finish(draft, "s1", { status: "blocked", result: "No deploy key.", report: blocked("No deploy key.") }, NOW);
  settle(draft, NOW);
  beginUnblock(draft, "turn-a", NOW);
  // The lead asked its owner the one question in its reply.
  assert.deepEqual(ownerAsked(draft, ["s1"], NOW), ["s1"]);
  endUnblock(draft, "turn-a", NOW);
  finish(draft, "s2", { status: "done", result: "Built.", report: built("c9") }, NOW);
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "decide"), [], "asked once, in the chat");
  assert.deepEqual(effects(draft, "replan"), []);
  assert.equal(draft.mission.status, "running", "the plan waits for the owner's answer");
  assert.deepEqual(ownerAsked(draft, ["s1"], LATER), [], "once");
});

test("a replacement stuck after the lead's unblock turn, with nothing else running, gets the lead's re-plan turn, not the owner's card", () => {
  // graphkit: the tester's step blocked while the build worked; the lead replaced it; the replacement blocked once the build was done.
  const draft = mission([step("b1", "build"), step("t1", "other"), step("v1", "verify", ["b1", "t1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW);
  finish(draft, "t1", { status: "blocked", result: "Unsure about the order.", report: blocked("Unsure about the order.") }, NOW);
  settle(draft, NOW);
  assert.deepEqual(effects(draft, "unblock").map((row) => row.stepId), ["t1"]);
  assert.deepEqual(beginUnblock(draft, "turn-a", NOW), ["t1"]);
  draft.steps.push(step("t2", "other", [], { position: 4 }));
  assert.equal(replaceStep(draft, "t1", "t2", NOW), true);
  endUnblock(draft, "turn-a", NOW);
  settle(draft, NOW);
  assert.equal(stepById(draft, "t2")!.status, "working");
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, LATER);
  finish(draft, "t2", { status: "blocked", result: "The spec changed under the tests.", report: blocked("The spec changed under the tests.") }, LATER);
  draft.effects = [];
  settle(draft, LATER);
  assert.equal(draft.mission.status, "replanning");
  assert.deepEqual(effects(draft, "replan").map((row) => row.steps), [["t2"]]);
  assert.deepEqual(effects(draft, "decide"), [], "the owner is not asked while the lead has a turn left");
});

test("spec-first tests and the build run side by side; a failing check sends the repair to the build, not to the tests", () => {
  const draft = mission([step("b1", "build"), step("t1", "build"), step("v1", "verify", ["b1", "t1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW);
  assert.deepEqual(draft.steps.filter((row) => row.status === "working").map((row) => row.id), ["b1", "t1"], "the tester starts at once");
  finish(draft, "t1", { status: "done", result: "Tests written.", report: built("t-c1") }, NOW);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  assert.equal(stepById(draft, "v1")!.status, "working", "the check runs after both");
  finish(draft, "v1", { status: "done", result: "FAIL", report: fail("bfs order", "c1") }, NOW);
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(stepById(draft, "b1")!.status, "working");
  assert.equal(stepById(draft, "b1")!.attempts.at(-1)!.reason, "repair");
  assert.equal(stepById(draft, "t1")!.status, "done", "the tests are not reopened");
});

test("a step claimed for replacement takes no more results, and the rules finish the replacement's wiring if it was cut off", () => {
  const draft = mission([step("b1", "build", [], { status: "working", attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: NOW, endedAt: null }] }), step("v1", "verify", ["b1"], { verifies: "b1" }), step("d1", "write", ["b1"]), step("b2", "build")], 3, true);
  // The revision claimed b1 for b2 in its own transaction; the process stopped before it rewired the plan.
  stepById(draft, "b1")!.supersededBy = "b2";
  assert.equal(finish(draft, "b1", { status: "done", result: "Built (old brief).", report: built("c-old") }, NOW), false, "a late report on the replaced step is stale");
  settle(draft, LATER);
  const b1 = stepById(draft, "b1")!;
  assert.equal(b1.status, "stopped");
  assert.deepEqual(stepById(draft, "d1")!.after, ["b2"], "what waited for b1 waits for b2");
  assert.equal(stepById(draft, "v1")!.verifies, "b2");
  assert.equal(stepById(draft, "b2")!.status, "working", "the replacement starts");
});

test("a tester's tests from the spec end done when they fail against the build; the check after both then judges the build", () => {
  const draft = mission([step("b1", "build"), step("t1", "other"), step("v1", "verify", ["b1", "t1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  finish(draft, "t1", { status: "done", result: "Tests written; 2 fail.", report: { outcome: "done", summary: "Tests written; 2 fail.", checks: [{ name: "unittest", verdict: "fail" }] }, tests: true }, NOW);
  assert.equal(stepById(draft, "t1")!.outcome, "done");
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(stepById(draft, "v1")!.status, "working", "the check runs the tests against the build");
  assert.deepEqual(effects(draft, "unblock"), []);
});

test("graphkit-plain (finding 14): a stuck step its lead's re-plan turn left as it was is tried once more, with why, before its owner's card; stuck again, the lead's second turn, then the card", () => {
  const draft = mission([step("b1", "build"), step("t1", "build", [], { tests: "spec" }), step("v1", "verify", ["b1", "t1"], { verifies: "b1" }), step("r1", "review", ["v1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW);
  finish(draft, "t1", { status: "done", result: "26 tests in tests/.", report: { outcome: "done", summary: "26 tests in tests/." }, tests: true }, NOW);
  const why = "`python3 -m unittest discover -v` finds zero tests: tests/ is the tester's, and I may not touch it.";
  finish(draft, "b1", { status: "blocked", result: why, report: { outcome: "blocked", summary: why } }, NOW);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "replanning", "nothing else can run: the lead's re-plan turn");
  // Its re-plan turn ended with the step as it was (its three revisions were refused).
  draft.mission.status = "running";
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(effects(draft, "decide"), [], "no card for the owner yet");
  const b1 = stepById(draft, "b1")!;
  assert.equal(b1.status, "working");
  assert.deepEqual(turns(draft), ["b1#2:retry"], "the same member, a fresh attempt");
  assert.deepEqual(b1.attempts[0]!.decision, { by: "ensemble", how: "retry", at: LATER, auto: "retry", note: "Its lead's turn left it stuck: tried once more, with why it was stuck." });
  // Stuck again: its lead's second turn (within escalation.unblockTurns), then its owner's one card, and no third try.
  finish(draft, "b1", { status: "blocked", result: why, report: { outcome: "blocked", summary: why } }, LATER);
  draft.effects = [];
  settle(draft, LATER);
  assert.equal(draft.mission.status, "replanning");
  assert.deepEqual(effects(draft, "replan").map((row) => row.steps), [["b1"]]);
  draft.mission.status = "running";
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(turns(draft), [], "tried again once along the step");
  assert.deepEqual(effects(draft, "decide").map((row) => [row.stepId, row.attempt]), [["b1", 2]]);
});

test("a step left stuck goes to its owner without another try when only the owner can unblock it, or its lead has no turn left for it", () => {
  for (const [label, report, rules] of [
    ["its worker says only the owner can unblock it", { outcome: "blocked", summary: "The deploy key is missing.", blockedBy: "missing_access" }, undefined],
    ["its worker names the owner's decision", { outcome: "blocked", summary: "Which licence?", ownerDecision: "MIT or Apache-2.0?" }, undefined],
    ["one lead turn per step (escalation.unblockTurns 1)", { outcome: "blocked", summary: "Stuck." }, { replanTurns: 1, unblock: true, unblockTurns: 1 }],
  ] as const) {
    const draft = mission([step("b1", "build"), step("v1", "verify", ["b1"], { verifies: "b1" })], 3, true);
    settle(draft, NOW, rules);
    finish(draft, "b1", { status: "blocked", result: report.summary, report: report as StepReport }, NOW);
    settle(draft, NOW, rules);
    assert.equal(draft.mission.status, "replanning", label);
    draft.mission.status = "running";
    draft.effects = [];
    settle(draft, LATER, rules);
    assert.deepEqual(turns(draft), [], label);
    assert.deepEqual(effects(draft, "decide").map((row) => row.stepId), ["b1"], label);
  }
});

test("a step stuck while others work, which its lead's unblock turn left as it was, is tried once more at once", () => {
  const draft = sideBySide();
  settle(draft, NOW);
  finish(draft, "s1", { status: "blocked", result: "The review never started: the folder was locked.", report: { outcome: "blocked", summary: "The review never started: the folder was locked." } }, NOW);
  settle(draft, NOW);
  assert.deepEqual(beginUnblock(draft, "turn-a", NOW), ["s1"]);
  draft.effects = [];
  endUnblock(draft, "turn-a", LATER);
  settle(draft, LATER);
  assert.deepEqual(turns(draft), ["s1#2:retry"], "while s2 still works");
  assert.equal(stepById(draft, "s2")!.status, "working");
  // The lead's own retry or replacement is never doubled: Ensemble tries again only what was left.
  const replaced = sideBySide();
  settle(replaced, NOW);
  finish(replaced, "s1", { status: "blocked", result: "Stuck.", report: { outcome: "blocked", summary: "Stuck." } }, NOW);
  settle(replaced, NOW);
  beginUnblock(replaced, "turn-a", NOW);
  assert.equal(decide(replaced, "s1", { by: "lead", how: "retry", at: NOW }), true);
  endUnblock(replaced, "turn-a", NOW);
  replaced.effects = [];
  settle(replaced, LATER);
  assert.deepEqual(turns(replaced), []);
  assert.equal(stepById(replaced, "s1")!.attempts.length, 2);
});

test("a step whose worker never reported (no words, a turn that failed, no progress) starts again once by itself, without a turn of its lead", () => {
  for (const infra of ["no_report", "turn_failed"] as const) {
    const draft = sideBySide();
    settle(draft, NOW);
    draft.effects = [];
    finish(draft, "s1", { status: "blocked", outcome: "unverified", result: "@s1 ended its step without a report.", infra }, NOW);
    assert.equal(stepById(draft, "s1")!.attempts[0]!.infra, infra);
    settle(draft, NOW);
    assert.deepEqual(effects(draft, "unblock"), [], `${infra}: its lead is not woken`);
    assert.deepEqual(turns(draft), ["s1#2:retry"], infra);
    assert.equal(stepById(draft, "s1")!.attempts[0]!.decision?.auto, "restart");
    // The same again: now its lead hears of it, and that turn is still its first for the step.
    finish(draft, "s1", { status: "blocked", outcome: "unverified", result: "@s1 ended its step without a report.", infra }, LATER);
    draft.effects = [];
    settle(draft, LATER);
    assert.deepEqual(effects(draft, "unblock").map((row) => [row.stepId, row.attempt]), [["s1", 2]], infra);
    assert.deepEqual(turns(draft), []);
  }
  // The watchdog's stall (asked once, then ended blocked): started again once, before the ladder.
  const stalled = mission([step("s1", "research")], 3, true);
  settle(stalled, NOW);
  stallStep(stalled, "s1", 1, NOW, 15);
  stallStep(stalled, "s1", 1, NOW, 15);
  stalled.effects = [];
  settle(stalled, NOW);
  assert.equal(stalled.mission.status, "running", "no re-plan turn");
  assert.deepEqual(turns(stalled), ["s1#2:retry"]);
});

test("a step whose agent runs failed as often as an attempt may is not tried again by itself", () => {
  const draft = mission([step("b1", "build")], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "blocked", outcome: "unverified", result: "@b1 ended its step without a report.", infra: "no_report", spent: true }, NOW);
  assert.equal(stepById(draft, "b1")!.attempts[0]!.spent, true);
  settle(draft, NOW);
  assert.equal(draft.mission.status, "replanning", "its lead hears of it at once");
  draft.mission.status = "running";
  draft.effects = [];
  settle(draft, LATER);
  assert.deepEqual(turns(draft), []);
  assert.deepEqual(effects(draft, "decide").map((row) => row.stepId), ["b1"]);
});

// ---------------------------------------------------------------------------------------------
// Bounds: the plan's growth, checks of one piece of work, and the mission's budget (crew-day run 1: 54.5 min, 244 credits)

const BOUNDS = { ...{ replanTurns: 1, unblock: true, unblockTurns: 2, unblockMinutes: 30 }, maxChecks: 2, maxAddedSteps: 4, budget: { leadTurns: 8, credits: 100, tokens: 20_000_000 } };
const ran = (n: number, reason: "first" | "retest" | "retry", outcome: "pass" | "fail" | "blocked", work?: string) => ({ n, reason, outcome, summary: null, startedAt: NOW, endedAt: NOW, ...(work ? { work } : {}) });

test("a check runs at most maxChecks times on one piece of work, along its own replacements: past it a failure is judged, not repaired again", () => {
  const draft = mission([step("b1", "build"), step("r1", "review", ["b1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW, BOUNDS);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW, BOUNDS);
  assert.equal(stepById(draft, "r1")!.attempts[0]!.work, "b1", "each check attempt records the work it checks");
  finish(draft, "r1", { status: "done", result: "Gap 1.", report: fail("Unicode separators untested", "c1") }, NOW);
  settle(draft, NOW, BOUNDS);
  assert.equal(stepById(draft, "b1")!.attempts.at(-1)!.reason, "repair", "the first failure is repaired");
  finish(draft, "b1", { status: "done", result: "Fixed.", report: built("c2") }, NOW);
  settle(draft, NOW, BOUNDS);
  assert.equal(stepById(draft, "r1")!.attempts.at(-1)!.reason, "retest");
  assert.equal(checkAttempts(draft, "r1"), 2);
  // A different failure: before, it was repaired again with no round limit (crew-day run 1's review loop).
  finish(draft, "r1", { status: "done", result: "Gap 2.", report: fail("casefold variants untested", "c2") }, NOW);
  draft.effects = [];
  settle(draft, NOW, BOUNDS);
  assert.deepEqual(turns(draft), [], "no third round");
  const judged = stepById(draft, "r1")!.attempts.at(-1)!;
  assert.equal(judged.repair, "judgement");
  assert.match(judged.judgement ?? "", /failed again after 2 runs on this work, the most one check gets: no more repairs/);
  // A replacement of the check continues its count; a retest an owner's change caused is not counted.
  const replaced = mission([step("b1", "build", [], { status: "done", outcome: "done" }), step("r0", "review", ["b1"], { verifies: "b1", status: "done", outcome: "fail", supersededBy: "r1", attempts: [ran(1, "first", "fail")] }), step("r1", "review", ["b1"], { verifies: "b1", status: "done", outcome: "pass", attempts: [ran(1, "first", "pass", "b1"), { ...ran(2, "retest", "pass", "b1"), cause: "amend" as const }] })], 3, true);
  assert.equal(checkAttempts(replaced, "r1"), 2, "r0's run and r1's first, not the owner's change's retest");
});

test("two checks of one build (tests from the spec and acceptance) each get their allowance: the first failure of each is repaired", () => {
  const draft = mission([step("b1", "build"), step("v1", "verify", ["b1"], { verifies: "b1" }), step("v2", "verify", ["b1"], { verifies: "b1" })], 3, true);
  settle(draft, NOW, BOUNDS);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW, BOUNDS);
  assert.deepEqual([stepById(draft, "v1")!.status, stepById(draft, "v2")!.status], ["working", "working"]);
  finish(draft, "v2", { status: "done", result: "Pass.", report: pass("Pass.", "c1") }, NOW);
  finish(draft, "v1", { status: "done", result: "Fail.", report: fail("Row 3 lost a cell", "c1") }, NOW);
  draft.effects = [];
  settle(draft, NOW, BOUNDS);
  assert.equal(stepById(draft, "v1")!.attempts.at(-1)!.repair, "scheduled", "v2's run is not v1's");
  assert.deepEqual(turns(draft), ["b1#2:repair"]);
  // Three checks of one build all start.
  const three = mission([step("b1", "build", [], { status: "done", outcome: "done", attempts: [{ ...ran(1, "first", "pass"), outcome: "done" as const }] }), ...[1, 2, 3].map((n) => step(`v${n}`, "verify", ["b1"], { verifies: "b1" }))], 3, true);
  settle(three, NOW, BOUNDS);
  assert.deepEqual(turns(three), ["v1#1:first", "v2#1:first", "v3#1:first"]);
});

test("a replacement build is new work: the checks re-pointed at it get their own allowance and start, so the plan never waits on them", () => {
  // A verify failed twice on b1 (judged); the lead replaces the build; the old verify, re-pointed at b2, checks it.
  const draft = mission([step("b1", "build", [], { status: "done", outcome: "done", attempts: [{ ...ran(1, "first", "pass"), outcome: "done" as const }, { ...ran(2, "retest", "pass"), reason: "repair" as const, outcome: "done" as const }] }), step("v1", "verify", ["b1"], { verifies: "b1", status: "done", outcome: "fail", attempts: [ran(1, "first", "fail", "b1"), { ...ran(2, "retest", "fail", "b1"), repair: "judgement" as const, judgement: "judged" }] })], 3, true);
  draft.steps.push(step("b2", "build", [], { position: 3, added: "lead" }));
  assert.equal(replaceStep(draft, "b1", "b2", NOW), true);
  settle(draft, NOW, BOUNDS);
  finish(draft, "b2", { status: "done", result: "Built anew.", report: built("c9") }, NOW);
  draft.effects = [];
  settle(draft, NOW, BOUNDS);
  assert.equal(stepById(draft, "v1")!.status, "working", "it checks the new build");
  assert.equal(checkAttempts(draft, "v1"), 1);
  assert.equal(canStart(draft, stepById(draft, "v1")!, BOUNDS), false, "working, not waiting");
});

test("a waiting check over its allowance never starts: it is skipped at once with why, which the report gives, so the plan ends", () => {
  // A check that replaced one which already ran twice on b1 (the revision would refuse it; a plan made before may have it).
  const draft = mission([step("b1", "build", [], { status: "done", outcome: "done", attempts: [{ ...ran(1, "first", "pass"), outcome: "done" as const }] }), step("r0", "review", ["b1"], { verifies: "b1", status: "done", outcome: "fail", supersededBy: "r1", attempts: [ran(1, "first", "fail", "b1"), ran(2, "retest", "fail", "b1")] }), step("r1", "review", ["b1"], { verifies: "b1", position: 3 })], 3, true);
  assert.equal(canStart(draft, stepById(draft, "r1")!, BOUNDS), false);
  settle(draft, NOW, BOUNDS);
  const r1 = stepById(draft, "r1")!;
  assert.equal(r1.status, "skipped");
  assert.match(r1.result ?? "", /Not started: this review already ran 2 times on @b1's work, the most one check gets/);
  assert.equal(draft.mission.status, "reporting", "nothing waits: the plan reports, once");
  assert.match((effects(draft, "report")[0] as { stop?: string }).stop ?? "", /checked as often as/);
  draft.effects = [];
  draft.mission.status = "running";
  settle(draft, LATER, BOUNDS);
  assert.equal(effects(draft, "turn").length, 0, "never started later either");
});

test("the mission's budget: at its lead turns, credits or tokens nothing new starts, no lead turn, no card and no retry; once nothing works its lead reports why it stopped", () => {
  for (const [label, spent] of [
    ["lead turns", { leadTurns: 8, credits: 0, tokens: 0 }],
    ["credits", { leadTurns: 1, credits: 101.5, tokens: 0 }],
    ["tokens", { leadTurns: 1, credits: 0, tokens: 20_400_000 }],
  ] as const) {
    const draft = sideBySide();
    settle(draft, NOW, BOUNDS);
    draft.mission.spent = { ...spent };
    assert.ok(overBudget(draft.mission, BOUNDS), label);
    draft.effects = [];
    finish(draft, "s1", { status: "blocked", result: "Stuck.", report: { outcome: "blocked", summary: "Stuck." } }, NOW);
    settle(draft, NOW, BOUNDS);
    assert.deepEqual([...effects(draft, "unblock"), ...effects(draft, "decide"), ...effects(draft, "turn")], [], `${label}: no lead turn, card or retry`);
    assert.equal(draft.mission.status, "running", `${label}: s2 still works, and finishes its attempt`);
    finish(draft, "s2", { status: "done", result: "Built.", report: built("c2") }, NOW);
    draft.effects = [];
    settle(draft, NOW, BOUNDS);
    assert.equal(stepById(draft, "t1")!.status, "waiting", `${label}: the check does not start`);
    assert.equal(draft.mission.status, "reporting", label);
    const report = effects(draft, "report")[0] as { stop?: string };
    assert.match(report.stop ?? "", new RegExp(`stopped at its budget: ${label === "lead turns" ? "8 of 8 lead turns" : label === "credits" ? "101.5 of 100 credits" : "20.4M of 20M tokens"}`), label);
    assert.deepEqual(effects(draft, "decide"), []);
  }
  // A card already waiting for its owner is withdrawn: the report carries the one decision.
  const waiting = mission([step("b1", "build")], 3, true);
  settle(waiting, NOW, BOUNDS);
  finish(waiting, "b1", { status: "blocked", result: "No key.", report: { outcome: "blocked", summary: "No key.", blockedBy: "missing_access" } }, NOW);
  settle(waiting, NOW, BOUNDS);
  waiting.mission.status = "running";
  settle(waiting, NOW, BOUNDS);
  assert.deepEqual(effects(waiting, "decide").map((row) => row.stepId), ["b1"]);
  waiting.mission.spent = { leadTurns: 8, credits: 0, tokens: 0 };
  waiting.effects = [];
  settle(waiting, LATER, BOUNDS);
  assert.equal(waiting.mission.status, "reporting");
  assert.ok(effects(waiting, "expire_cards").some((row) => (row.steps as string[] | null)?.includes("b1")), "its card is withdrawn");
  // A plan whose last step's spend crossed the line finished its work: a normal report, not "stopped".
  const finished = mission([step("b1", "build")], 3, true);
  settle(finished, NOW, BOUNDS);
  finished.mission.spent = { leadTurns: 0, credits: 0, tokens: 21_000_000 };
  finish(finished, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  finished.effects = [];
  settle(finished, NOW, BOUNDS);
  assert.equal(finished.mission.status, "reporting");
  assert.equal((effects(finished, "report")[0] as { stop?: string }).stop, undefined, "its work is done: an ordinary report");
});

test("the plan's growth: once its lead added maxAddedSteps steps on its own, a stuck step goes straight into the report: no re-plan turn, no card, a waiting card withdrawn", () => {
  const draft = mission([step("b1", "build"), step("v1", "verify", ["b1"], { verifies: "b1" }), ...[1, 2, 3, 4].map((n) => step(`x${n}`, "other", [], { position: 10 + n, added: "lead" as const, status: "done" as const, outcome: "done" as const }))], 3, true);
  settle(draft, NOW, BOUNDS);
  finish(draft, "b1", { status: "blocked", result: "Stuck.", report: { outcome: "blocked", summary: "Stuck." } }, NOW);
  draft.effects = [];
  settle(draft, NOW, BOUNDS);
  assert.deepEqual([...effects(draft, "replan"), ...effects(draft, "decide")], [], "no turn it could spend only on additions, no card");
  assert.equal(draft.mission.status, "reporting");
  assert.match((effects(draft, "report")[0] as { stop?: string }).stop ?? "", /Its lead already added 4 steps since it started, the most a plan takes/);
  // A card already waiting for its owner is withdrawn when the plan reports instead.
  const asked = mission([step("b1", "build"), step("b2", "build"), ...[1, 2, 3].map((n) => step(`x${n}`, "other", [], { position: 10 + n, added: "lead" as const, status: "done" as const, outcome: "done" as const }))], 3, true);
  settle(asked, NOW, BOUNDS);
  finish(asked, "b1", { status: "blocked", result: "No key.", report: { outcome: "blocked", summary: "No key.", blockedBy: "missing_access" } }, NOW);
  finish(asked, "b2", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(asked, NOW, BOUNDS);
  asked.mission.status = "running";
  settle(asked, NOW, BOUNDS);
  assert.deepEqual(effects(asked, "decide").map((row) => row.stepId), ["b1"]);
  asked.steps.push(step("x4", "other", [], { position: 20, added: "lead", status: "done", outcome: "done" }));
  asked.effects = [];
  settle(asked, LATER, BOUNDS);
  assert.equal(asked.mission.status, "reporting");
  assert.ok(effects(asked, "expire_cards").some((row) => (row.steps as string[] | null)?.includes("b1")), "its card is withdrawn");
  // Steps added in a turn its owner's message started do not count.
  const owner = mission([step("b1", "build"), ...[1, 2, 3, 4].map((n) => step(`x${n}`, "other", [], { position: 10 + n, added: "owner" as const, status: "done" as const, outcome: "done" as const }))], 3, true);
  settle(owner, NOW, BOUNDS);
  finish(owner, "b1", { status: "blocked", result: "Stuck.", report: { outcome: "blocked", summary: "Stuck." } }, NOW);
  settle(owner, NOW, BOUNDS);
  assert.equal(owner.mission.status, "replanning", "the ladder as before");
});

test("Ensemble's once-more counts inside the bounds: never past the budget, and never for a check that ran as often as one check may on its work", () => {
  const draft = mission([step("b1", "build", [], { status: "done", outcome: "done" }), step("r0", "review", ["b1"], { verifies: "b1", status: "done", outcome: "fail", supersededBy: "r1", attempts: [ran(1, "first", "fail", "b1")] }), step("r1", "review", ["b1"], { verifies: "b1", status: "blocked", outcome: "blocked", attempts: [{ ...ran(1, "first", "blocked", "b1"), summary: "The session ended.", escalation: { replan: NOW, why: "stuck" as const } }] })], 3, true);
  assert.equal(tryAgain(draft, stepById(draft, "r1")!, NOW, BOUNDS), null, "two runs of this review on b1 already");
  const spent = sideBySide();
  settle(spent, NOW, BOUNDS);
  finish(spent, "s1", { status: "blocked", outcome: "unverified", result: "@s1 ended its step without a report.", infra: "no_report" }, NOW);
  spent.mission.spent = { leadTurns: 0, credits: 100, tokens: 0 };
  assert.equal(tryAgain(spent, stepById(spent, "s1")!, NOW, BOUNDS), null, "at its budget");
});

test("a revision past its plan's bounds is refused: the plan's limits tell the lead to report, a check's only that check", () => {
  const plan = { steps: [step("b1", "build", [], { status: "done", outcome: "done" }), step("r1", "review", ["b1"], { verifies: "b1", status: "done", outcome: "fail", attempts: [ran(1, "first", "fail", "b1"), ran(2, "retest", "fail", "b1")] }), step("x1", "other", [], { added: "lead" }), step("x2", "other", [], { added: "lead" }), step("x3", "other", [], { added: "owner" })], spent: { leadTurns: 2, credits: 0, tokens: 0 } };
  assert.deepEqual(boundsProblems(plan, [{ id: "fix", kind: "build" }, { id: "r2", kind: "review", verifies: "b1" }], "lead", BOUNDS), [], "a fresh review has its own allowance; 4 added by the lead at most");
  const grown = boundsProblems(plan, [{ id: "a", kind: "build" }, { id: "b", kind: "build" }, { id: "c", kind: "build" }], "lead", BOUNDS);
  assert.deepEqual(grown.map((row) => row.scope), ["plan"]);
  assert.match(grown[0]!.text, /You already added 2 step\(s\) to this plan since it started, and 3 more would pass the most a plan takes \(4\)/);
  assert.match(grown[0]!.text, /Add none: leave what is stuck and end this turn with \(no reply\)/);
  const check = boundsProblems(plan, [{ id: "r1b", kind: "review", verifies: "b1", replaces: "r1" }], "lead", BOUNDS);
  assert.deepEqual(check.map((row) => row.scope), ["check"]);
  assert.match(check[0]!.text, /Step “r1b” replaces “r1”, which already ran 2 times on “b1”, the most one check gets: do not replace it\. Leave it as it is; the report says what did not pass\. Other changes to the plan are fine\./);
  assert.deepEqual(boundsProblems(plan, [{ id: "a" }, { id: "b" }, { id: "c" }].map((row) => ({ ...row, kind: "build" })), "owner", BOUNDS), [], "its owner's own additions do not count");
  assert.match(boundsProblems({ ...plan, spent: { leadTurns: 8, credits: 0, tokens: 0 } }, [{ id: "a", kind: "build" }], "owner", BOUNDS)[0]!.text, /This plan is at its budget \(8 of 8 lead turns\)/);
  assert.deepEqual(boundsProblems({ ...plan, spent: { leadTurns: 8, credits: 0, tokens: 0 } }, [], "lead", BOUNDS), [], "a revision that adds nothing is never refused");
});

test("code-team-mini (finding 17): a verify blocked on what it could not prove never holds the review of finished work", () => {
  const plan = () =>
    mission(
      [
        step("s1", "build", [], { requirementIds: ["R1"] }),
        step("s2", "build", ["s1"], { requirementIds: ["R1"] }),
        step("s3", "verify", ["s1", "s2"], { verifies: "s2", requirementIds: ["R1"] }),
        step("s4", "review", ["s3"], { verifies: "s2", requirementIds: ["R1"] }),
        step("s5", "write", ["s3"]),
      ],
      3,
      true,
    );
  const draft = plan();
  settle(draft, NOW);
  finish(draft, "s1", { status: "done", result: "Tests written; 3 fail as expected.", report: built("t1") }, NOW);
  settle(draft, NOW);
  finish(draft, "s2", { status: "done", result: "JSON flag added.", report: built("c1") }, NOW);
  settle(draft, NOW);
  // The checks of the work passed, its own outcome check could not run: not a fail of the build.
  finish(draft, "s3", { status: "done", result: "Behaviour passed; could not check one thing.", report: { outcome: "uncertain", summary: "Could not check it.", checks: [{ name: "json-behavior", verdict: "pass" }, { name: "legacy output", verdict: "skipped" }] } }, NOW);
  assert.equal(stepById(draft, "s3")!.status, "blocked");
  draft.effects = [];
  settle(draft, NOW);
  assert.equal(stepById(draft, "s4")!.status, "working", "the review of the finished build starts");
  assert.equal(heldBy(draft, stepById(draft, "s5")!), "s3", "other work after the check still waits for it");
  assert.equal(stepById(draft, "s5")!.status, "waiting");
  // A check that failed sends the build back for repair: the review waits for the repaired build's check.
  const failed = plan();
  settle(failed, NOW);
  finish(failed, "s1", { status: "done", result: "Tests.", report: built("t1") }, NOW);
  settle(failed, NOW);
  finish(failed, "s2", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(failed, NOW);
  finish(failed, "s3", { status: "done", result: "JSON broke.", report: fail("no array", "c1") }, NOW);
  settle(failed, NOW);
  assert.equal(stepById(failed, "s2")!.status, "working", "a repair");
  assert.equal(stepById(failed, "s4")!.status, "waiting");
  assert.ok(heldBy(failed, stepById(failed, "s4")!));
  // A check of other work is no reason to start.
  const other = mission([step("b1", "build"), step("b2", "build"), step("v1", "verify", ["b1"], { verifies: "b1" }), step("r2", "review", ["b2", "v1"], { verifies: "b2" })], 3, true);
  settle(other, NOW);
  finish(other, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  finish(other, "b2", { status: "done", result: "Built.", report: built("c2") }, NOW);
  settle(other, NOW);
  finish(other, "v1", { status: "blocked", result: "No browser.", report: { outcome: "blocked", summary: "No browser." } }, NOW);
  settle(other, NOW);
  assert.equal(stepById(other, "r2")!.status, "waiting");
  assert.equal(heldBy(other, stepById(other, "r2")!), "v1");
});

test("a verify whose checks of the work pass ends done, whatever it could not prove about how the work was made", () => {
  const draft = mission([step("b1", "build"), step("v1", "verify", ["b1"], { verifies: "b1", requirementIds: ["R1"] })], 3, true);
  settle(draft, NOW);
  finish(draft, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(draft, NOW);
  const report: StepReport = { outcome: "pass", summary: "Independent verification passed.", checks: [{ id: "json-behavior", name: "json-behavior", verdict: "pass" }, { id: "legacy-output", name: "legacy-output", verdict: "pass" }] };
  // Before: the plan's “spec-first” criterion was mandatory for this check, so a pass/pass report ended blocked, silently.
  finish(draft, "v1", { status: "done", result: report.summary, report, mandatory: ["json-behavior", "legacy-output"], record: ["spec-first"] }, NOW);
  assert.equal(stepById(draft, "v1")!.status, "done");
  assert.equal(stepById(draft, "v1")!.outcome, "pass");
  // A report its checks do not support says why it was not taken as given.
  const short = mission([step("b1", "build"), step("v1", "verify", ["b1"], { verifies: "b1" })], 3, true);
  settle(short, NOW);
  finish(short, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(short, NOW);
  finish(short, "v1", { status: "done", result: report.summary, report, mandatory: ["json-behavior", "legacy-output", "totals"] }, NOW);
  assert.equal(stepById(short, "v1")!.status, "blocked");
  assert.match(stepById(short, "v1")!.result!, /Not taken as pass: No passing check for “totals”/);
});

test("review finding: a review never runs on a build whose check failed, however that check ended", () => {
  const plan = () =>
    mission(
      [
        step("b1", "build", [], { requirementIds: ["R1"] }),
        step("v1", "verify", ["b1"], { verifies: "b1", requirementIds: ["R1"] }),
        step("r1", "review", ["v1"], { verifies: "b1", requirementIds: ["R1"] }),
      ],
      3,
      true,
    );
  // A check reported blocked with a failing check of the work fails: the build is repaired first.
  const reported = plan();
  settle(reported, NOW);
  finish(reported, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(reported, NOW);
  finish(reported, "v1", { status: "blocked", result: "Gave up.", report: { outcome: "blocked", summary: "Gave up.", checks: [{ name: "renders", verdict: "fail", detail: "blank" }, { name: "links", verdict: "blocked" }] } }, NOW);
  assert.equal(stepById(reported, "v1")!.outcome, "fail");
  settle(reported, NOW);
  assert.equal(stepById(reported, "b1")!.status, "working", "a repair");
  assert.equal(stepById(reported, "r1")!.status, "waiting");
  // A blocked check whose last attempt has a failing check holds the review, whatever its outcome says.
  const held = plan();
  settle(held, NOW);
  finish(held, "b1", { status: "done", result: "Built.", report: built("c1") }, NOW);
  settle(held, NOW);
  finish(held, "v1", { status: "blocked", result: "No progress.", outcome: "blocked" }, NOW);
  const v1 = stepById(held, "v1")!;
  v1.attempts.at(-1)!.checks = [{ name: "renders", verdict: "fail" }];
  held.effects = [];
  settle(held, NOW);
  assert.equal(stepById(held, "r1")!.status, "waiting");
  assert.equal(heldBy(held, stepById(held, "r1")!), "v1");
});
