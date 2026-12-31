import assert from "node:assert/strict";
import test from "node:test";
import { keptThreadSkills, ThreadSkills, threadSkillOff, threadSkillsCount, threadSkillsOf } from "./thread-skills.js";

test("a thread's skills choice keeps only what changes something", () => {
  assert.equal(keptThreadSkills(null), null);
  assert.equal(keptThreadSkills({ off: [], add: [], suggest: true }), null);
  assert.deepEqual(keptThreadSkills({ off: ["diagrams", "diagrams", " "], add: ["s1"], suggest: false }), { off: ["diagrams"], add: ["s1"], suggest: false });
});

test("a job's choice is read leniently", () => {
  assert.deepEqual(threadSkillsOf({ threadSkills: { off: ["ensemble"] } }), { off: ["ensemble"] });
  assert.equal(threadSkillsOf({ threadSkills: { off: "ensemble" } }), null);
  assert.equal(threadSkillsOf(null), null);
  assert.equal(threadSkillsOf({}), null);
});

test("Ensemble's skills go off by name, the owner's by id", () => {
  const choice = { off: ["diagrams", "s1"] };
  assert.equal(threadSkillOff(choice, { source: "ensemble", id: null, name: "diagrams" }), true);
  assert.equal(threadSkillOff(choice, { source: "ensemble", id: null, name: "plots" }), false);
  assert.equal(threadSkillOff(choice, { source: "owner", id: "s1", name: "diagrams" }), true);
  assert.equal(threadSkillOff(choice, { source: "library", id: "s2", name: "diagrams" }), false, "an owner's skill named like Ensemble's is not off by that name");
  assert.equal(threadSkillsCount({ off: ["a"], add: ["b", "c"], suggest: false }), 4);
});

test("the schema bounds the lists", () => {
  assert.equal(ThreadSkills.safeParse({ add: Array.from({ length: 13 }, (_, i) => `s${i}`) }).success, false);
  assert.equal(ThreadSkills.safeParse({ off: ["x".repeat(101)] }).success, false);
});
