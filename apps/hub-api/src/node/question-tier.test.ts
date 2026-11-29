import assert from "node:assert/strict";
import test from "node:test";
import { QUESTION_HUB_TOOLS, QUESTION_NODE_TOOLS, questionNote, questionTurn } from "./question-tier.js";
import type { PlanData, PlanStep } from "./plans.js";

function step(over: Partial<PlanStep> & Pick<PlanStep, "id" | "kind">): PlanStep {
  return {
    nodeId: `node-${over.id}`,
    handle: over.id,
    name: over.id,
    executor: "node",
    brief: `Do ${over.id}.`,
    after: [],
    verifies: null,
    requirementIds: [],
    status: "working",
    held: false,
    heldBy: null,
    outcome: "unknown",
    attempt: 1,
    attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, startedAt: null, endedAt: null }],
    result: null,
    progress: null,
    startedAt: null,
    endedAt: null,
    sessionId: null,
    ...over,
  };
}

const build = step({ id: "s1-ab12cd", handle: "coder", kind: "build", requirementIds: ["R1"], brief: "Implement textstats.py: python3 textstats.py FILE prints the line count, the word count and the three most common words.", progress: "Writing the counter." });
const other = step({ id: "s2-ef34ab", handle: "tester", kind: "other", brief: "Write test_textstats.py from the spec.".repeat(3), progress: "x".repeat(400) });
const data: PlanData = {
  type: "plan",
  version: 3,
  contract: 3,
  missionId: "m1",
  kind: "plan",
  leadNodeId: "lead",
  leadHandle: "techlead",
  leadTurnId: null,
  originRoomId: "room",
  originPrivate: false,
  status: "running",
  revision: 0,
  goal: "textstats.py prints line and word counts and the top words",
  constraints: { folder: "textstats", notes: ["Standard library only.", "Ties sort alphabetically."] },
  requirements: [{ id: "R1", text: "Counts and top words", status: "in_progress", acceptance: [{ id: "A1", text: "Three most common words with their counts", mandatory: true }] }],
  deferred: [],
  steps: [build, other],
  routine: null,
  ownerWords: { request: "Build textstats.py, standard library only. Words are case-insensitive.", at: "t0", changes: [{ text: "Also: punctuation around a word doesn't count.", at: "t1", steps: [] }] },
};

test("a lead's turn for its step's question is told only what answers it: the question, what it may quote, and that step's line on the board", () => {
  const note = questionNote({
    data,
    step: build,
    question: { id: "q-1", title: "Should words be compared case-insensitively?", options: ["yes", "no"], recommended: "yes" },
    rules: ["keep commits small", "never push"],
  });
  assert.match(note, /^@coder's coding agent \(step s1-ab12cd of your plan, build\) asks: “Should words be compared case-insensitively\?” \(options: “yes”, “no”\); it suggests “yes”\. It waits for the answer \(question q-1\)\./);
  assert.match(note, /Your owner's words \(source owner\):\n“Build textstats\.py, standard library only\. Words are case-insensitive\.”\n“Also: punctuation around a word doesn't count\.”/);
  assert.match(note, /The crew's rules \(source owner\):\n- “keep commits small”\n- “never push”/);
  assert.match(note, /The plan's goal and requirements \(source mission\):\ntextstats\.py prints line and word counts and the top words\nR1: Counts and top words \(A1: Three most common words with their counts\)/);
  assert.match(note, /The step's brief \(source step\):\nImplement textstats\.py/);
  assert.match(note, /The plan's constraints \(source constraints\):\n- Where: folder textstats\.\n- Standard library only\.\n- Ties sort alphabetically\./);
  assert.match(note, /On the board:\n- s1-ab12cd build @coder: working: “Writing the counter\.”/);
  assert.doesNotMatch(note, /s2-ef34ab/, "no other step");
  assert.match(note, /node_answer_question/);
  assert.match(note, /reply exactly \(no reply\)/);
  assert.ok(note.length < 4_000, String(note.length));
});

test("a question turn is the lead's turn the step's question queued; its tools are the answer and a few reads", () => {
  assert.equal(questionTurn({ reason: "attention", planStep: null, operationId: "question:q-1" }), true);
  assert.equal(questionTurn({ reason: "attention", planStep: null, operationId: "watchdog:x" }), false);
  assert.equal(questionTurn({ reason: "lead", planStep: null, operationId: "question:q-1" }), false);
  assert.equal(questionTurn({ reason: "attention", planStep: "s1", operationId: "question:q-1" }), false);
  assert.deepEqual([...QUESTION_NODE_TOOLS].sort(), ["node_answer_question", "node_computer_files"]);
  assert.ok(QUESTION_HUB_TOOLS.every((name) => /^hub_(read|search)_/.test(name)), "reads only");
});
