/**
 * The crew board (node/board.ts) and the owner's words (node/owner-words.ts), pure: each live plan's steps with
 * their member, state, attempt and last evidence, the open questions, the assumptions, what the owner has
 * seen, within the token budget; and the owner's request and changes, kept and bounded for packets.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { crewBoard, evidenceLine, weakestStrength, type BoardMission, type BoardStep } from "./board.js";
import { boundedWords, ownerWordsOf, requestWords, withChange, OWNER_WORDS_STORED } from "./owner-words.js";

const NOW = Date.parse("2026-11-29T12:10:00.000Z");

function step(over: Partial<BoardStep> & Pick<BoardStep, "id" | "kind" | "handle">): BoardStep {
  return { status: "waiting", outcome: "unknown", attempt: 1, after: [], progress: null, result: null, attempts: [], ...over };
}

function mission(over: Partial<BoardMission> = {}): BoardMission {
  return {
    id: "m1",
    goal: "Build graphkit",
    status: "running",
    revision: 1,
    createdAt: "2026-11-29T12:04:00.000Z",
    notes: ["add_edge adds missing nodes", "shortest_path(a, a) is [a]"],
    ownerChanges: [],
    seen: { texts: 0, cards: 1 },
    steps: [
      step({
        id: "s1-aaaaaa",
        kind: "build",
        handle: "coder",
        status: "done",
        outcome: "done",
        attempts: [{ n: 1, reason: "first", outcome: "done", summary: "Built it.", checks: [{ name: "unit tests", verdict: "pass", strength: "B" }], candidate: { commit: "9b1c2d3e4f" }, startedAt: null, endedAt: null }],
      }),
      step({ id: "s2-bbbbbb", kind: "verify", handle: "tester", status: "working", progress: "Running 53 tests", after: ["s1-aaaaaa"] }),
      step({ id: "s3-cccccc", kind: "review", handle: "reviewer", after: ["s2-bbbbbb"] }),
    ],
    ...over,
  };
}

test("the board shows each step's member, state and last evidence, what the owner has seen, the open questions and the plan's assumptions", () => {
  const text = crewBoard([mission()], { now: NOW, maxTokens: 600 });
  assert.equal(
    text,
    [
      "Plan [m1] “Build graphkit”: running, revision 1, 6 min. Your owner has seen 0 messages and 1 card from the crew since they asked.",
      "- s1-aaaaaa build @coder: done: 1 of 1 checks pass at 9b1c2d3e4 (B)",
      "- s2-bbbbbb verify @tester: working: “Running 53 tests”",
      "- s3-cccccc review @reviewer: waiting for s2-bbbbbb",
      "Assumptions and rules in the plan:",
      "- add_edge adds missing nodes",
      "- shortest_path(a, a) is [a]",
    ].join("\n"),
  );
  const blocked = mission({
    ownerChanges: ["Every traversal visits neighbours in ascending order."],
    steps: [
      step({ id: "s1", kind: "build", handle: "coder", status: "blocked", outcome: "blocked", attempt: 2, result: "The folder is not on this computer.", attempts: [{ n: 1, reason: "first", outcome: "done", summary: "x", startedAt: null, endedAt: null }, { n: 2, reason: "repair", outcome: "blocked", summary: "No folder.", ownerDecision: "Which computer should it run on?", startedAt: null, endedAt: null }] }),
      step({ id: "s2", kind: "verify", handle: "tester", status: "working", attempts: [{ n: 1, reason: "first", outcome: "unknown", summary: null, amended: { at: "t" }, startedAt: null, endedAt: null }] }),
    ],
  });
  const lines = crewBoard([blocked], { now: NOW, maxTokens: 600 }).split("\n");
  assert.ok(lines.includes("- s1 build @coder: blocked, attempt 2: “The folder is not on this computer.”"), lines.join("\n"));
  assert.ok(lines.includes("- s1 @coder asks: Which computer should it run on?"));
  assert.ok(lines.includes("- s2 has your owner's change on its way (it is done again with it when this attempt ends)"));
  assert.ok(lines.includes("Your owner's changes: 1, the last: “Every traversal visits neighbours in ascending order.”"));
  assert.equal(crewBoard([], { now: NOW, maxTokens: 600 }), "", "nothing live, no board");
});

test("the board stays within its budget: long words shrink first, then the oldest plans go", () => {
  const long = "a very long progress line that goes on ".repeat(20);
  const big = mission({ steps: Array.from({ length: 12 }, (_, index) => step({ id: `s${index}`, kind: "build", handle: `m${index}`, status: "working", progress: long })) });
  const text = crewBoard([big], { now: NOW, maxTokens: 300 });
  assert.ok(text.length <= 1_200, String(text.length));
  assert.match(text, /^Plan \[m1\]/);
  const many = Array.from({ length: 6 }, (_, index) => mission({ id: `m${index}`, createdAt: `2026-11-29T12:0${index}:00.000Z`, steps: big.steps }));
  const kept = crewBoard(many, { now: NOW, maxTokens: 600 });
  assert.ok(kept.length <= 2_400, String(kept.length));
  assert.match(kept, /^Plan \[m5\]/, "the newest plan first");
  assert.match(kept, /older plans? not shown\)$/);
});

test("evidence lines: checks with the weakest strength of their passes, failures named, words otherwise", () => {
  assert.equal(weakestStrength([{ name: "a", verdict: "pass", strength: "A" }, { name: "b", verdict: "pass", strength: "B" }]), "B");
  assert.equal(weakestStrength([{ name: "a", verdict: "pass", strength: "A" }, { name: "b", verdict: "pass" }]), "C", "a pass with no strength is recollection");
  assert.equal(weakestStrength([{ name: "a", verdict: "fail", strength: "A" }]), null);
  const failed = step({ id: "s", kind: "verify", handle: "t", status: "done", outcome: "fail", attempts: [{ n: 1, reason: "first", outcome: "fail", summary: "x", checks: [{ id: "A1", name: "order", verdict: "fail" }, { id: "A2", name: "cycles", verdict: "pass", strength: "A" }], startedAt: null, endedAt: null }] });
  assert.equal(evidenceLine(failed), "1 of 2 checks pass, failing A1 (A)");
  assert.equal(evidenceLine(step({ id: "s", kind: "research", handle: "r", status: "done", result: "Three vendors compared.", attempts: [] })), "“Three vendors compared.”");
});

test("the owner's words: the request as written, each change kept, and bounded for a packet with the newest changes first", () => {
  assert.deepEqual(ownerWordsOf(null), { request: null, at: null, changes: [] });
  const start = requestWords("  Build graphkit with bfs and dfs.  ", "t0");
  assert.equal(start.request, "Build graphkit with bfs and dfs.");
  const changed = withChange(withChange(start, { text: "Ascending order everywhere.", at: "t1", steps: [] }), { text: "Add connected_components().", at: "t2", steps: ["s1"] });
  assert.deepEqual(ownerWordsOf({ ownerWords: changed }), changed, "read back as stored");
  assert.deepEqual(boundedWords(changed, 1_500), { request: "Build graphkit with bfs and dfs.", changes: ["Ascending order everywhere.", "Add connected_components()."], times: ["t1", "t2"], left: 0 });
  const many = Array.from({ length: 30 }, (_, index) => ({ text: `Change ${index}: ${"x".repeat(400)}`, at: `t${index}`, steps: [] })).reduce(withChange, requestWords("r".repeat(3_000), "t"));
  assert.equal(many.changes.length, OWNER_WORDS_STORED.changes, "the newest are kept");
  const bounded = boundedWords(many, 1_500);
  const size = (bounded.request?.length ?? 0) + bounded.changes.join("").length;
  assert.ok(size <= 1_600, String(size));
  assert.match(bounded.changes.at(-1)!, /^Change 29:/, "the newest change is kept");
  assert.ok(bounded.left > 0 && bounded.request!.length >= 200, "the request keeps its share");
  assert.equal(withChange(start, { text: "   ", at: "t", steps: [] }), start, "an empty change is none");
});
