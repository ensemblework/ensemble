/**
 * The requirement ledger (node/plans.ts `ledger`): a requirement's state from the steps that cover it, as the plan card
 * shows it. A step a revision replaced no longer counts and its replacement's verdict does; a check judges only the
 * criteria that must pass.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { Requirement } from "./plans.js";
import type { StepState } from "./missions-core.js";

// node/plans.ts loads the server's config, which wants a database address; these tests never use one.
process.env.DATABASE_URL ??= "postgresql://localhost/unused";
const { ledger } = await import("./plans.js");
const { draftOf, finish, replaceStep, settle, stepById } = await import("./missions-core.js");

const NOW = "2026-11-30T10:00:00.000Z";

function step(id: string, kind: string, extra: Partial<StepState> = {}): StepState {
  return { id, position: 1, nodeId: `node-${id}`, handle: id, kind, executor: "node", brief: `Do ${id}.`, after: [], verifies: null, requirementIds: ["R1"], status: "waiting", outcome: "unknown", attempt: 1, attempts: [], report: null, result: null, progress: null, nudged: false, startedAt: null, endedAt: null, ...extra };
}

const R1: Requirement = { id: "R1", text: "Code blocks in pages get a copy button", status: "open", acceptance: [{ id: "A1", text: "A copy button on every code block", mandatory: true }] };
const status = (steps: StepState[], requirements: Requirement[] = [R1]) => ledger(requirements, [], steps, true).map((row) => row.status);

test("a requirement whose build was replaced is accepted on its replacement's work and the check of it; the replaced step's failure does not count", () => {
  const draft = draftOf({ id: "m", contract: 3, status: "running", reportedAt: null, ladder: true }, [step("s1", "build"), step("s2", "review", { after: ["s1"], verifies: "s1" })]);
  settle(draft, NOW);
  finish(draft, "s1", { status: "blocked", result: "No access.", report: { outcome: "blocked", summary: "No access." } }, NOW);
  // The lead replaces it with another member's build, covering what it covered.
  draft.steps.push(step("s3", "build", { position: 3 }));
  assert.equal(replaceStep(draft, "s1", "s3", NOW), true);
  settle(draft, NOW);
  finish(draft, "s3", { status: "done", result: "Added the button.", report: { outcome: "done", summary: "Added the button.", subject: { commit: "c1" } } }, NOW);
  settle(draft, NOW);
  assert.equal(stepById(draft, "s2")!.verifies, "s3");
  finish(draft, "s2", { status: "done", result: "Approved.", report: { outcome: "pass", summary: "Approved.", checks: [{ id: "A1", name: "copy button", verdict: "pass", strength: "A" }] } }, NOW, );
  assert.deepEqual(status(draft.steps), ["accepted"]);
});

test("a check replaced after it failed counts by its replacement's verdict", () => {
  const steps = [
    step("s1", "build", { status: "done", outcome: "done" }),
    step("s2", "verify", { verifies: "s1", status: "done", outcome: "fail", supersededBy: "s3" }),
    step("s3", "verify", { verifies: "s1", status: "done", outcome: "pass" }),
  ];
  assert.deepEqual(status(steps), ["accepted"]);
});

test("a requirement whose criteria need not pass is accepted when its steps are done, with no check of it", () => {
  const optional: Requirement = { ...R1, acceptance: [{ id: "A1", text: "A copy button on every code block", mandatory: false }] };
  assert.deepEqual(status([step("s1", "build", { status: "done", outcome: "done" })], [optional]), ["accepted"]);
  assert.deepEqual(status([step("s1", "build", { status: "done", outcome: "done" })]), ["failed"], "a criterion that must pass needs a passing check");
});
