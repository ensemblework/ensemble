import assert from "node:assert/strict";
import test from "node:test";
import { resolveStep, stepList, type RefStep } from "./step-refs.js";

const steps: RefStep[] = [
  { id: "s1-444668", handle: "swe-1", kind: "build", brief: "Add a copy button to code blocks in pages.", status: "blocked", outcome: "blocked" },
  { id: "s2-a1b2c3", handle: "swe-2", kind: "build", brief: "Finish GitHub issue ensemblework/ensemble#322: the export menu.", status: "done", outcome: "done" },
  { id: "s3-d4e5f6", handle: "reviewer", kind: "review", brief: "Review both changes.", status: "waiting" },
  { id: "s4-0a0b0c", handle: "swe-2", kind: "build", brief: "Polish the export menu's icons.", status: "working" },
  { id: "s5-123abc", handle: "swe-1", kind: "build", brief: "Old attempt at the copy button.", status: "stopped", supersededBy: "s1-444668" },
];

const id = (ref: string, prefer?: "open" | "latest") => {
  const found = resolveStep(ref, steps, prefer ? { prefer } : {});
  return "id" in found ? found.id : null;
};

test("a step is found by its id, its short id, its member when that member has one open step, or words of its brief", () => {
  assert.equal(id("s1-444668"), "s1-444668");
  assert.equal(id("S1-444668"), "s1-444668", "case does not matter");
  assert.equal(id("s1"), "s1-444668", "the short id");
  assert.equal(id("s3-d4e5"), "s3-d4e5f6", "a prefix of the id");
  assert.equal(id("swe1"), "s1-444668", "the member, written without its hyphen: its one open step (the replaced one does not count)");
  assert.equal(id("@swe-1"), "s1-444668");
  assert.equal(id("copy button"), "s1-444668", "words of one step's brief");
  assert.equal(id("ensemble#322"), "s2-a1b2c3");
  assert.equal(id("swe-2"), "s4-0a0b0c", "the member's one step that is not finished");
  assert.equal(id("swe-2", "latest"), "s4-0a0b0c", "for after: the member's latest step");
});

test("a reference that matches several steps, or none, is refused with every step's references, one per line", () => {
  const many = resolveStep("export menu", steps);
  assert.ok("problem" in many);
  assert.match(many.problem, /“export menu” matches more than one step/);
  const none = resolveStep("swe1b", steps);
  assert.ok("problem" in none);
  assert.match(none.problem, /“swe1b” is not a step of this plan/);
  const list = stepList(steps);
  assert.match(list, /^The plan's steps \(use the id, the short id, or the member when it has one open step\):\n- s1-444668 \(s1\): @swe-1, build, blocked: “Add a copy button to code blocks in pages\.”/);
  assert.doesNotMatch(list, /s5-123abc/, "a replaced step is not offered");
});

test("a new plan's steps may name each other by member or words of a brief; a name that fits none is left for the plan's check", async () => {
  process.env.DATABASE_URL ??= "postgresql://localhost/unused";
  const { namedSteps } = await import("./plan-tools.js");
  const { PlanInput } = await import("./plan-contract.js");
  const plan = PlanInput.parse({
    goal: "graphkit",
    requirements: [{ id: "R1", text: "Graph class", acceptance: [{ id: "A1", text: "bfs order" }] }],
    steps: [
      { id: "Build", to: "coder", kind: "build", requirementIds: ["R1"], brief: "Implement graphkit." },
      { id: "tests", to: "tester", kind: "other", requirementIds: ["R1"], brief: "Write tests from the spec." },
      { id: "check", to: "tester", kind: "verify", requirementIds: ["R1"], brief: "Run the tests.", after: ["@coder", "Write tests from the spec"], verifies: "build" },
      { id: "review", to: "reviewer", kind: "review", requirementIds: ["R1"], brief: "Review it.", after: ["check", "nowhere"], verifies: "Build" },
    ],
  });
  const { input, unknown } = namedSteps(plan);
  assert.deepEqual(input.steps[2]!.after, ["Build", "tests"]);
  assert.equal(input.steps[2]!.verifies, "Build", "the id in another case");
  assert.deepEqual(input.steps[3]!.after, ["check", "nowhere"]);
  assert.equal(unknown, true);
});
