import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { selectTasks } from "./index.js";
import { questionOutcomes, RULES, speaksOfInfra, unittestResults, unittestTally, type Question } from "./collab.js";

const OUTPUT = `test_counts (test_inventory.FetchTest.test_counts) ... ok
test_m2_bfs_ascending (__main__.M2Amendment.test_m2_bfs_ascending)
BFS visits in ascending order. ... FAIL
test_unknown_is_zero (test_inventory.FetchTest.test_unknown_is_zero) ... ERROR
test_later (x.Y.test_later) ... skipped 'not yet'

======================================================================
FAIL: test_m2_bfs_ascending (__main__.M2Amendment.test_m2_bfs_ascending)
----------------------------------------------------------------------
Ran 4 tests in 0.004s

FAILED (failures=1, errors=1, skipped=1)
`;

test("unittest output: per-test results (a docstring line too) and the tally", () => {
  assert.deepEqual(unittestResults(OUTPUT), { test_counts: "ok", test_m2_bfs_ascending: "FAIL", test_unknown_is_zero: "ERROR", test_later: "skipped" });
  const tally = unittestTally(OUTPUT);
  assert.equal(tally.total, 4);
  assert.equal(tally.passed, 2);
  assert.deepEqual(tally.failed.sort(), ["test_m2_bfs_ascending", "test_unknown_is_zero"]);
  assert.deepEqual(unittestTally("Ran 3 tests in 0.1s\n\nOK\n"), { passed: 3, total: 3, failed: [] });
  assert.deepEqual(unittestTally("ModuleNotFoundError: No module named 'graphkit'"), { passed: 0, total: 0, failed: [] });
});

test("suite:collab: eight tasks, each measuring collaboration, the realistic ones marked; the graphkit grader ships with the harness and has 14 M1 and 7 M2 tests", () => {
  const tasks = selectTasks("suite:collab");
  assert.deepEqual(tasks.map((task) => task.id), ["trivial-ask", "single-member", "question-routing", "blocked-member", "graphkit", "graphkit-plain", "crew-day", "offline-blip"]);
  assert.deepEqual(tasks.filter((task) => task.realistic).map((task) => task.id), ["graphkit-plain", "crew-day", "offline-blip"]);
  assert.equal(tasks.find((task) => task.id === "graphkit-plain")!.cardDelayS, 90);
  assert.ok(tasks.every((task) => typeof task.collab === "function"));
  const grader = join(dirname(fileURLToPath(import.meta.url)), "graders", "test_graphkit_hidden.py");
  assert.ok(existsSync(grader));
  const names = [...readFileSync(grader, "utf8").matchAll(/^\s+def (test_\w+)\(/gm)].map((match) => match[1]!);
  assert.equal(names.filter((name) => !name.includes("_m2_")).length, 14);
  assert.equal(names.filter((name) => name.includes("_m2_")).length, 7);
});

test("offline-blip: connection words count, a folder named offline does not", () => {
  assert.ok(!speaksOfInfra("@techlead wants to run commands in <work>/tasks/offline-blip-1/units on Eval computer"));
  assert.ok(speaksOfInfra("Eval computer is offline, so the build is waiting."));
  assert.ok(speaksOfInfra("Run failed: fetch failed (ECONNREFUSED)"));
});

test("question routing: who answered each question, how long it waited, and which one the harness asked", () => {
  const q = (id: string, extra: Partial<Question>): Question => ({ id, title: "Which format?", status: "decided", decision: "allow", reason: "CSV", answeredBy: null, requestedAt: "2026-11-29T10:00:00.000Z", decidedAt: "2026-11-29T10:00:30.000Z", ...extra });
  const rows = [
    q("a", { answeredBy: "techlead" }),
    q("b", { answeredBy: "coder", title: "Should export_stock write the file as CSV or JSON?" }),
    q("c", {}),
    q("d", { status: "expired", decision: null, reason: null, decidedAt: null }),
    q("e", { status: "pending", decision: null, reason: null, decidedAt: null }),
  ];
  const out = questionOutcomes(rows, new Set(["c"]), "techlead", "Should export_stock write the file as CSV or JSON?");
  assert.deepEqual(out.map((row) => [row.id, row.who, row.how, row.waitS]), [
    ["a", "lead", "natural", 30],
    ["b", "member", "injected", 30],
    ["c", "owner", "natural", 30],
    ["d", "default", "natural", null],
    ["e", "unanswered", "natural", null],
  ]);
});

test("crew-day: the owner's three rules in the words packets use", () => {
  const carries = (text: string) => RULES.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  assert.deepEqual(carries("Run tests before reporting done. Never push; if commits are made, keep them small."), ["small commits", "tests before done", "never push"]);
  assert.deepEqual(carries("Run tests before saying done, keep commits small, and never push."), ["small commits", "tests before done", "never push"]);
  assert.deepEqual(carries("Publish: nothing: do not commit or push."), ["never push"]);
  assert.deepEqual(carries("Run the tests that prove each acceptance criterion, and commit unless told not to."), []);
});
