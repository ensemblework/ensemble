import assert from "node:assert/strict";
import test from "node:test";
import { aboutProcess, candidateKey, failureSignature, parseReport, verdictOf, type StepReport } from "./report.js";

const report = (value: Partial<StepReport>): StepReport => ({ outcome: "pass", summary: "Checked.", ...value });

test("a verification passes only when every check passed", () => {
  assert.deepEqual(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "pass" }] })), { outcome: "pass", problem: null });
  const failed = verdictOf("verify", report({ checks: [{ name: "renders", verdict: "pass" }, { name: "pipe in title", verdict: "fail" }] }));
  assert.equal(failed.outcome, "fail");
  assert.match(failed.problem!, /pipe in title/);
  assert.equal(verdictOf("verify", report({ checks: [] })).outcome, "blocked");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "live account", verdict: "blocked" }, { name: "renders", verdict: "pass" }] })).outcome, "blocked");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "skipped" }] })).outcome, "blocked");
});

test("a verification's mandatory criteria each need a passing check", () => {
  const value = report({ checks: [{ id: "tables", name: "tables", verdict: "pass" }] });
  assert.equal(verdictOf("verify", value, ["tables"]).outcome, "pass");
  assert.equal(verdictOf("verify", value, ["tables", "links"]).outcome, "blocked");
});

test("a fail or blocked report is taken; a fail without a failing check is flagged", () => {
  assert.deepEqual(verdictOf("verify", report({ outcome: "blocked", blockedBy: "login_required" })), { outcome: "blocked", problem: null });
  const bare = verdictOf("verify", report({ outcome: "fail" }));
  assert.equal(bare.outcome, "fail");
  assert.ok(bare.problem);
  assert.deepEqual(verdictOf("verify", report({ outcome: "fail", checks: [{ name: "x", verdict: "fail" }] })), { outcome: "fail", problem: null });
});

test("other kinds finish or are blocked", () => {
  assert.equal(verdictOf("build", report({ outcome: "done" })).outcome, "done");
  assert.equal(verdictOf("build", report({ outcome: "pass" })).outcome, "done");
  assert.equal(verdictOf("build", report({ outcome: "fail" })).outcome, "blocked");
  assert.equal(verdictOf("build", report({ outcome: "done", checks: [{ name: "unit tests", verdict: "fail" }] })).outcome, "blocked");
  assert.equal(verdictOf("other", report({ outcome: "blocked" })).outcome, "blocked");
});

test("a failure's signature ignores commits, paths, numbers and times", () => {
  const first = report({ outcome: "fail", subject: { commit: "4ea13ef" }, checks: [{ name: "Pipe in title", verdict: "fail", detail: "Row 12 at /tmp/a/b.md lost cell 3 (sha 4ea13ef, 2026-10-29 12:03)" }] });
  const second = report({ outcome: "fail", subject: { commit: "9bc2210" }, checks: [{ name: "pipe in title", verdict: "fail", detail: "Row 14 at /home/x/c.md lost cell 2 (sha 9bc2210aa, 2026-10-30 09:41)" }] });
  assert.equal(failureSignature(first), failureSignature(second));
  const other = report({ outcome: "fail", checks: [{ name: "links", verdict: "fail" }] });
  assert.notEqual(failureSignature(first), failureSignature(other));
});

test("reports parse strictly; candidates key on commit, then content", () => {
  assert.equal(parseReport({ outcome: "pass", summary: "x", extra: 1 }), null);
  assert.equal(parseReport({ outcome: "nope", summary: "x" }), null);
  assert.ok(parseReport({ outcome: "done", summary: "x", subject: { commit: "abc1234" } }));
  assert.equal(candidateKey({ commit: "abc1234", contentHash: "f00" }), "abc1234");
  assert.equal(candidateKey({ contentHash: "f00" }), "f00");
  assert.equal(candidateKey(undefined), null);
});

test("report v2: partial, uncertain and stopped are taken as reported and never count as done", () => {
  const value = report({ outcome: "partial", summary: "Two of three pages.", remaining: ["the settings page"], ownerDecision: "Keep the old URL?", provenance: { agent: "codex", modelReported: "gpt-6" } });
  assert.ok(parseReport(value), "the new fields parse");
  assert.deepEqual(verdictOf("build", value), { outcome: "partial", problem: null });
  assert.deepEqual(verdictOf("verify", report({ outcome: "uncertain", checks: [{ name: "renders", verdict: "pass" }] })), { outcome: "uncertain", problem: null });
  assert.equal(verdictOf("build", report({ outcome: "stopped" })).outcome, "stopped");
  assert.equal(parseReport({ ...value, provenance: { agent: "codex", invented: true } }), null, "provenance is strict");
});

test("a review gives a verdict for every criterion it judges, each pass on evidence of strength A or B", () => {
  const checks = [
    { id: "a1", name: "reduced motion", verdict: "pass" as const, strength: "A" as const },
    { id: "a2", name: "setup route", verdict: "pass" as const, strength: "B" as const },
  ];
  assert.deepEqual(verdictOf("review", report({ checks }), ["a1"], ["a1", "a2"]), { outcome: "pass", problem: null });
  const unjudged = verdictOf("review", report({ checks: checks.slice(0, 1) }), ["a1"], ["a1", "a2"]);
  assert.equal(unjudged.outcome, "blocked");
  assert.match(unjudged.problem!, /none for “a2”/);
  const weak = verdictOf("review", report({ checks: [checks[0]!, { ...checks[1]!, strength: "C" as const }] }), [], ["a1", "a2"]);
  assert.equal(weak.outcome, "blocked");
  assert.match(weak.problem!, /never C/);
  assert.equal(verdictOf("verify", report({ checks: [{ ...checks[1]!, strength: "C" as const }] })).outcome, "pass", "a verification keeps its own rules");
  assert.equal(verdictOf("review", report({ outcome: "fail", checks: [{ id: "a1", name: "reduced motion", verdict: "fail", detail: "still animates" }] }), [], ["a1"]).outcome, "fail");
});

test("a tester's tests from the spec are done when written: tests that fail against the build are the check's to judge", () => {
  const failing: StepReport = { outcome: "done", summary: "Wrote 12 tests; 2 fail against the build.", checks: [{ name: "python3 -m unittest", verdict: "fail", detail: "2 failures" }] };
  assert.deepEqual(verdictOf("other", failing), { outcome: "blocked", problem: "It reported done, but its own check “python3 -m unittest” failed." }, "any other step's own failing check blocks it");
  assert.deepEqual(verdictOf("other", failing, [], [], { tests: true }), { outcome: "done", problem: null });
  assert.deepEqual(verdictOf("build", { ...failing, outcome: "fail" }, [], [], { tests: true }), { outcome: "done", problem: null });
  assert.deepEqual(verdictOf("other", { outcome: "blocked", summary: "No spec to write from." }, [], [], { tests: true }), { outcome: "blocked", problem: null }, "a real block is still one");
  assert.deepEqual(verdictOf("verify", failing, [], [], { tests: true }).outcome, "fail", "a check is judged as a check");
});

test("a check judges the work's outcome: one it could not run on how the work was made never blocks it", () => {
  // code-team-mini on the real site: both behaviour checks passed, “spec-first” could not be proven (no git history), and the step ended blocked.
  const real = report({
    outcome: "uncertain",
    summary: "Independent behavioral verification passed. Spec-first is blocked: no independently readable record of the baseline.",
    checks: [
      { id: "json-behavior", name: "json-behavior", verdict: "pass" },
      { id: "legacy-output", name: "legacy-output", verdict: "pass" },
      { id: "spec-first", name: "spec-first", verdict: "blocked", detail: "No git history to bind the baseline SHA-256 to the pre-edit file." },
    ],
  });
  const verdict = verdictOf("verify", real, ["json-behavior", "legacy-output", "spec-first"], [], { record: ["spec-first"] });
  assert.equal(verdict.outcome, "pass");
  assert.equal(verdict.problem, null);
  assert.deepEqual(verdict.process?.map((check) => check.name), ["spec-first"], "the process claim is set aside, kept for the report");
  // Without the plan marking it, its words say it is about the order of work.
  assert.equal(verdictOf("verify", real, ["json-behavior", "legacy-output"]).outcome, "pass");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "pass" }, { name: "Tests were written before the implementation", verdict: "skipped" }] })).outcome, "pass");
  assert.equal(verdictOf("review", report({ checks: [{ id: "a1", name: "json", verdict: "pass", strength: "A" }, { name: "test-first order", verdict: "blocked" }] }), ["a1"], ["a1"]).outcome, "pass");
  // A check that failed is never set aside, whatever it is about.
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "pass" }, { name: "spec-first", verdict: "fail", detail: "The coder edited first." }] })).outcome, "fail");
  assert.equal(verdictOf("verify", real, ["json-behavior", "legacy-output"], [], { record: ["spec-first"] }).outcome, "pass");
  assert.equal(verdictOf("verify", report({ checks: [...real.checks!.slice(0, 2), { ...real.checks![2]!, verdict: "fail" }] }), ["json-behavior", "legacy-output"], [], { record: ["spec-first"] }).outcome, "fail", "a failed check of a record criterion too");
});

test("review finding: outcome criteria about history, order or test-driven work stay outcome criteria, and their failing checks fail", () => {
  const outcomes = [
    "git history is a single squashed commit after the rebase",
    "git log shows the fix commit on main",
    "The order of steps in the checkout wizard matches the design",
    "The guide explains test-driven development",
    "Migration runs the tests before changes are applied to production",
    "CHANGELOG lists the order of changes newest first",
  ];
  for (const text of outcomes) {
    assert.equal(aboutProcess(text), false, text);
    // Unattached and blocked, it still blocks; it is no process claim.
    assert.equal(verdictOf("verify", report({ checks: [{ id: "AC-1", name: "builds", verdict: "pass" }, { name: text, verdict: "blocked" }] }), ["AC-1"]).outcome, "blocked", text);
  }
  assert.equal(verdictOf("verify", report({ checks: [{ id: "AC-1", name: "builds", verdict: "pass" }, { name: "git history is linear", verdict: "fail" }] }), ["AC-1"]).outcome, "fail");
});

test("review finding: a check reported blocked with a failing check of the work fails, so the work is repaired", () => {
  const blocked = verdictOf("verify", report({ outcome: "blocked", summary: "Could not finish.", checks: [{ name: "renders", verdict: "fail", detail: "blank page" }, { name: "links", verdict: "blocked" }] }));
  assert.equal(blocked.outcome, "fail");
  assert.match(blocked.problem!, /It reported blocked, but “renders” failed/);
  assert.equal(verdictOf("review", report({ outcome: "blocked", summary: "No browser." })).outcome, "blocked", "a block with nothing failing stays one");
});

test("process checks never stand in for the work: outcome checks still decide", () => {
  assert.equal(verdictOf("verify", report({ checks: [{ name: "spec-first", verdict: "pass" }] })).outcome, "blocked", "a pass needs a check of the work");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "blocked" }, { name: "spec-first", verdict: "blocked" }] })).outcome, "blocked");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "fail" }, { name: "spec-first", verdict: "pass" }] })).outcome, "fail");
  assert.equal(verdictOf("verify", report({ outcome: "uncertain", checks: [{ name: "renders", verdict: "skipped" }, { name: "spec-first", verdict: "blocked" }] })).outcome, "uncertain", "uncertain about the work stays uncertain");
  assert.equal(verdictOf("verify", report({ outcome: "uncertain", checks: [{ name: "renders", verdict: "pass" }] })).outcome, "uncertain", "uncertain with no process claim stays as reported");
  assert.equal(verdictOf("verify", report({ outcome: "blocked", checks: [{ name: "renders", verdict: "pass" }, { name: "spec-first", verdict: "blocked" }] })).outcome, "blocked", "a block the worker chose stays one");
  // An outcome criterion keeps its id's rules whatever its check is called.
  assert.equal(verdictOf("verify", report({ checks: [{ id: "a2", name: "tests before the change", verdict: "blocked" }, { id: "a1", name: "renders", verdict: "pass" }] }), ["a1", "a2"]).outcome, "blocked");
  // Words about output order are not about how the work was made.
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "pass" }, { name: "Existing tests pass before and after the change", verdict: "blocked" }] })).outcome, "blocked");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "renders", verdict: "pass" }, { name: "--json before or after the file names", verdict: "skipped" }] })).outcome, "blocked");
});

test("a check named with an acceptance id covers that criterion", () => {
  // The packet asks for each check “named with its id”: a coding agent puts the id in the name.
  const named = report({ checks: [{ name: "A1: JSON flag before the names", verdict: "pass" }, { name: "a2 plain output unchanged", verdict: "pass" }] });
  assert.equal(verdictOf("verify", named, ["A1", "A2"]).outcome, "pass");
  assert.equal(verdictOf("review", report({ checks: [{ name: "A1", verdict: "pass", strength: "A" }] }), ["A1"], ["A1"]).outcome, "pass");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "A10 totals", verdict: "pass" }] }), ["A1"]).outcome, "blocked", "A10 is not A1");
  assert.equal(verdictOf("verify", report({ checks: [{ name: "json-behavior", verdict: "pass" }] }), ["json"]).outcome, "blocked", "a longer word is not the id");
});

test("aboutProcess: the order or authorship of the work, not what it does", () => {
  for (const text of ["spec-first", "Spec first order", "Tests are written from the spec before the coder changes wc_tool.py", "the tester writes the tests for --json from this spec before the coder changes wc_tool.py", "Tests written by the tester", "test-first"]) {
    assert.equal(aboutProcess(text), true, text);
  }
  for (const text of ["--json prints a JSON array", "Plain output stays exactly as it is", "Existing tests pass before and after the change", "--json before or after the file names", "Output keeps the order of the files", "The migration runs before the server starts", "A regression test fails without the fix", "TDD", "the order of the commits", "git history shows the tests came first", "The red run is recorded before the change"]) {
    assert.equal(aboutProcess(text), false, text);
  }
});
