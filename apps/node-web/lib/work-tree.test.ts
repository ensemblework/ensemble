import assert from "node:assert/strict";
import test from "node:test";
import { isAsk, roomWork, runState, workCounts } from "./work-tree";
import type { Message } from "./types";

let seq = 0;
const message = (kind: Message["kind"], data: Record<string, unknown>, extra: Partial<Message> = {}): Message =>
  ({ id: `m${++seq}`, roomId: "crew", seq, kind, body: "", authorKind: "node", authorAccountId: "me", authorNodeId: "lead", data, private: false, mentions: [], rootMessageId: null, clientId: null, planId: null, createdAt: new Date(Date.UTC(2026, 10, 30, 10, seq)).toISOString(), ...extra }) as Message;
const step = (id: string, nodeId: string, extra: Record<string, unknown> = {}) => ({ id, nodeId, handle: nodeId, name: nodeId, brief: `Do ${id}.`, after: [], status: "waiting", result: null, progress: null, startedAt: null, endedAt: null, ...extra });
const owner = (id: string | null) => (id === "theirs" ? "ben" : "me");

test("a plan's steps keep their order and say who works, in which agent, and what waits for me", () => {
  const plan = message("plan", { type: "plan", status: "running", leadHandle: "lead", goal: "Ship the copy button", steps: [step("s1", "swe1", { status: "working", progress: "Editing code-block.tsx", run: { agent: "copilot-cli" } }), step("s2", "swe2", { status: "working" }), step("s3", "lead", { after: ["s1", "s2"] })] }, { body: "Here is the plan." });
  const run1 = message("run", { jobId: "j1", status: "running", plan: { id: plan.id, step: "s1" } }, { planId: plan.id, authorNodeId: "swe1" });
  const run2 = message("run", { jobId: "j2", status: "running", engine: "claude-code", plan: { id: plan.id, step: "s2" } }, { planId: plan.id, authorNodeId: "swe2" });
  const ask = message("approval", { type: "run_decision", status: "pending", jobId: "j2" }, { authorNodeId: "swe2" });
  const work = roomWork([plan, run1, run2, ask], "me", owner);
  assert.equal(work.plans.length, 1);
  const [row] = work.plans;
  assert.equal(row!.title, "Ship the copy button");
  assert.deepEqual([row!.done, row!.total], [0, 3]);
  assert.equal(row!.state, "needs-you", "a question from one of its runs marks the plan");
  assert.deepEqual(row!.steps.map((s) => [s.id, s.state, s.agent, s.runMessageId]), [["s1", "working", "copilot-cli", run1.id], ["s2", "needs-you", "claude-code", run2.id], ["s3", "waiting", null, null]]);
  assert.equal(row!.steps[0]!.label, "Editing code-block.tsx", "a working step says what it is doing");
  assert.deepEqual(work.asks, [ask.id]);
  assert.deepEqual(workCounts(work), { live: 1, asks: 1 });
});

test("sessions outside a plan: one row per session, live only, mine only", () => {
  const session = { id: "sess1", nodeId: "builder", queue: [{ jobId: "q" }] };
  const first = message("run", { jobId: "a", status: "succeeded", session }, { body: "Fix the redirect", authorNodeId: "builder" });
  const second = message("run", { jobId: "b", status: "running", engine: "codex", session }, { body: "Add the tests", authorNodeId: "builder" });
  const ended = message("run", { jobId: "c", status: "succeeded" }, { body: "Old work", authorNodeId: "builder" });
  const theirs = message("run", { jobId: "d", status: "running" }, { body: "Their work", authorNodeId: "theirs" });
  const work = roomWork([first, second, ended, theirs], "me", owner);
  assert.deepEqual(work.sessions.map((row) => [row.id, row.messageId, row.title, row.state, row.agent, row.queued]), [["sess1", second.id, "Add the tests", "working", "codex", 1]]);
});

test("an ended plan stays in view only while nothing else is going on", () => {
  const done = message("plan", { type: "plan", status: "succeeded", leadHandle: "lead", steps: [step("s1", "swe1", { status: "done", outcome: "done" })] }, { body: "Plan" });
  assert.deepEqual(roomWork([done], "me", owner).plans.map((row) => [row.state, row.label, row.live]), [["done", "Succeeded", false]]);
  const live = message("plan", { type: "plan", status: "running", leadHandle: "lead", steps: [step("s1", "swe1", { status: "working" })] }, { body: "Plan" });
  assert.deepEqual(roomWork([done, live], "me", owner).plans.map((row) => row.id), [live.id]);
  assert.equal(roomWork([done], "me", owner).plans[0]!.title, "Plan by @lead", "a plan with no goal or words is named by its lead");
});

test("other people's plans and answered questions are not mine to follow", () => {
  const theirs = message("plan", { type: "plan", status: "running", leadHandle: "x", steps: [step("s1", "x")] }, { authorAccountId: "ben" });
  const answered = message("approval", { type: "computer", status: "allowed" });
  assert.deepEqual(roomWork([theirs, answered], "me", owner), { plans: [], sessions: [], asks: [] });
});

test("a question the node's permission mode already answered is not waiting", () => {
  const shell = message("approval", { type: "run_decision", event: "permission", status: "pending", command: "python3 search.py" });
  const decision = message("approval", { type: "run_decision", event: "question", status: "pending", title: "Which branch?" });
  const work = roomWork([shell, decision], "me", owner, (row) => row.id !== shell.id);
  assert.deepEqual(work.asks, [decision.id]);
  assert.deepEqual(roomWork([shell], "me", owner).asks, [shell.id], "without a filter the shell still waits, as before");
});

test("a live view or a device code is shown in the chat, not asked in the tray", () => {
  const live = message("approval", { type: "live", status: "pending", state: "running" });
  const code = message("approval", { type: "device_code", status: "pending" });
  const question = message("approval", { type: "computer", status: "pending" });
  assert.deepEqual(roomWork([live, code, question], "me", owner).asks, [question.id]);
  assert.equal(isAsk(question), true);
  assert.equal(isAsk(live), false);
});

test("run states read at a glance", () => {
  assert.equal(runState("running"), "working");
  assert.equal(runState("waiting_approval"), "needs-you");
  assert.equal(runState("running", true), "needs-you");
  assert.equal(runState("queued"), "waiting");
  assert.equal(runState("claimed"), "waiting");
  assert.equal(runState("stopping"), "waiting");
  assert.equal(runState("failed"), "failed");
  assert.equal(runState("succeeded"), "done");
});
