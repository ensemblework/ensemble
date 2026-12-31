import assert from "node:assert/strict";
import test from "node:test";
import { answeredForJob, answeredNote, approvalsForRun, decisionBody, decisionsForJob, decisionView, runDecisionRow, runDecisionView } from "./decisions";
import type { AgentDecision, ApprovalRecord } from "./types";

const decision = (more: Partial<AgentDecision> = {}, detail: AgentDecision["detail"] = {}): AgentDecision => ({
  id: "d1",
  source: "ensemble",
  event: "permission",
  toolName: "Permission",
  title: "Run npm install?",
  detail,
  cwd: null,
  canAnswer: true,
  status: "pending",
  requestedAt: "2026-10-26T10:00:00.000Z",
  expiresAt: "2026-10-27T10:00:00.000Z",
  ...more,
});

test("a run's permission: once, for this run only off a computer, and never for a push", () => {
  assert.deepEqual(decisionView(decision({}, { command: "npm i" })), { kind: "permission", forRun: true, confirm: false });
  assert.deepEqual(decisionView(decision({}, { command: "npm i", deviceId: "d", deviceName: "MacBook" })), { kind: "permission", forRun: false, confirm: false });
  assert.deepEqual(decisionView(decision({ toolName: "git push" }, { command: "git push" })), { kind: "permission", forRun: false, confirm: false });
  assert.deepEqual(decisionView(decision({}, { deviceId: "d", confirm: true })), { kind: "permission", forRun: false, confirm: true });
  // Only that computer may approve it, and Ensemble refuses every answer from here (Deny too): the card says where, with no buttons.
  assert.deepEqual(decisionView(decision({}, { deviceId: "d", deviceName: "MacBook", tier: "high_risk" })), { kind: "on-computer", computer: "MacBook" });
  assert.deepEqual(decisionView(decision({}, { deviceId: "d", tier: "run_branch_push" })), { kind: "on-computer", computer: "that computer" });
  assert.deepEqual(decisionView(decision({ canAnswer: false })), { kind: "elsewhere" });
  // An editor's own cards keep Allow once and Deny; their multiple-choice questions go to Ensemble.
  assert.deepEqual(decisionView(decision({ source: "claude" }, { command: "rm -rf build" })), { kind: "permission", forRun: false, confirm: false });
  assert.deepEqual(decisionView(decision({ source: "claude", event: "PreToolUse" }, { options: ["A", "B"] })), { kind: "in-ensemble" });
});

test("a run's question: its options, the recommended one, and a typed answer only when allowed", () => {
  const options = ["Postgres", "SQLite"];
  assert.deepEqual(decisionView(decision({ event: "question" }, { options, recommended: "SQLite", deviceId: "d" })), { kind: "question", options, recommended: "SQLite", custom: false, confirm: false });
  assert.deepEqual(decisionView(decision({ event: "question" }, { options, recommended: "MySQL", allowCustom: true, deviceId: "d" })), { kind: "question", options, recommended: null, custom: true, confirm: false });
  assert.equal((decisionView(decision({ event: "question" }, {})) as { custom: boolean }).custom, true);
  assert.equal((decisionView(decision({ event: "question" }, { deviceId: "d" })) as { custom: boolean }).custom, false);
});

test("the answer sent, and the note shown after", () => {
  assert.deepEqual(decisionBody({ allow: true }), { decision: "allow", scope: "once" });
  assert.deepEqual(decisionBody({ allow: true, forRun: true }), { decision: "allow", scope: "session" });
  assert.deepEqual(decisionBody({ allow: false, forRun: true }), { decision: "deny", scope: "once" });
  assert.deepEqual(decisionBody({ allow: true, answer: "  SQLite ", confirmed: true }), { decision: "allow", scope: "once", reason: "SQLite", confirmed: true });
  const permission = decisionView(decision());
  assert.equal(answeredNote(permission, { decision: "allow", scope: "session" }), "Allowed for this run.");
  assert.equal(answeredNote(permission, { decision: "deny", scope: "once" }), "Denied. The agent was told.");
  assert.equal(answeredNote(decisionView(decision({ event: "question" })), { decision: "allow", scope: "once", reason: "x" }), "Answer sent. The agent continues.");
});

test("a run card shows only its own pending cards, oldest first", () => {
  const rows = [
    decision({ id: "b", requestedAt: "2026-10-26T10:05:00.000Z" }, { jobId: "job-1" }),
    decision({ id: "a" }, { jobId: "job-1" }),
    decision({ id: "c" }, { jobId: "job-2" }),
    decision({ id: "d", status: "decided" }, { jobId: "job-1" }),
    decision({ id: "e" }, null),
  ];
  assert.deepEqual(decisionsForJob(rows, "job-1").map((row) => row.id), ["a", "b"]);
  assert.deepEqual(decisionsForJob(rows, null), []);
  const approval = (id: string, runId: string, decided: string | null = null): ApprovalRecord => ({ id, runId, taskId: null, kind: "publish", title: "Push", preview: null, decision: decided, requestedAt: "2026-10-26T10:00:00.000Z" });
  assert.deepEqual(approvalsForRun([approval("x", "run-1"), approval("y", "run-2"), approval("z", "run-1", "approved")], "run-1").map((row) => row.id), ["x"]);
});

test("a run's questions are found by the job that asked or by the session that is the job, pending or answered", () => {
  const rows = [
    decision({ id: "by-session", sessionId: "job-9", requestedAt: "2026-10-26T10:01:00.000Z" }, {}),
    decision({ id: "by-detail" }, { jobId: "job-9" }),
    decision({ id: "answered", sessionId: "job-9", status: "decided", decision: "allow", scope: "once" }, { command: "npm test" }),
    decision({ id: "expired", status: "expired", requestedAt: "2026-10-26T09:00:00.000Z" }, { jobId: "job-9" }),
    decision({ id: "other", sessionId: "job-8", status: "decided" }, {}),
  ];
  assert.deepEqual(decisionsForJob(rows, "job-9").map((row) => row.id), ["by-detail", "by-session"]);
  assert.deepEqual(answeredForJob(rows, "job-9").map((row) => row.id), ["expired", "answered"]);
  assert.deepEqual(answeredForJob(rows, undefined), []);
  const approval = (id: string, more: Partial<ApprovalRecord>): ApprovalRecord => ({ id, runId: "r-0", taskId: null, kind: "publish", title: "Push", preview: null, decision: null, requestedAt: "2026-10-26T10:00:00.000Z", ...more });
  assert.deepEqual(approvalsForRun([approval("by-job", { jobId: "job-9" }), approval("by-run", { runId: "run-9" }), approval("neither", {})], "run-9", "job-9").map((row) => row.id), ["by-job", "by-run"]);
  assert.deepEqual(approvalsForRun([approval("by-job", { jobId: "job-9" })], null, "job-9").map((row) => row.id), ["by-job"], "before the job's run is known");
  assert.deepEqual(approvalsForRun([approval("x", {})], null, null), []);
});

test("a run's card in the chat answers as Ensemble's row says, else from the card, and the run card leaves it out", () => {
  const card = { decisionId: "d1", jobId: "J1", event: "question", title: "Which branch?", options: ["main", "develop", "main", ""], allowCustom: true, recommended: "main" };
  assert.deepEqual(runDecisionView(card), { kind: "question", options: ["main", "develop"], recommended: "main", custom: true, confirm: false }, "without the row: the card's options, deduplicated");
  // An agent's own multiple-choice question is answered on the card too.
  assert.deepEqual(runDecisionView(card, decision({ source: "copilot", event: "question" }, { options: ["main", "develop"], deviceId: "d" })), { kind: "question", options: ["main", "develop"], recommended: "main", custom: true, confirm: false });
  assert.deepEqual(runDecisionView({ event: "permission", command: "python3 search.py" }), { kind: "permission", forRun: false, confirm: false }, "once only unless Ensemble's row allows more");
  assert.deepEqual(runDecisionView({ event: "permission" }, decision({}, { command: "npm i" })), { kind: "permission", forRun: true, confirm: false }, "a run on Ensemble's own server may be allowed for the run");
  assert.deepEqual(runDecisionView({ event: "permission" }, decision({}, { deviceId: "d", confirm: true })), { kind: "permission", forRun: false, confirm: true }, "a risky one is confirmed first");
  assert.deepEqual(runDecisionView({ event: "permission" }, decision({}, { deviceId: "d", deviceName: "MacBook", tier: "run_branch_push" })), { kind: "on-computer", computer: "MacBook" });
  assert.equal(runDecisionView({ event: "question", options: [] }).kind === "question" && (runDecisionView({ event: "question", options: [] }) as { custom: boolean }).custom, true, "a question without options takes words");
  const row = runDecisionRow({ ...card, cwd: "/work/prices" });
  assert.deepEqual([row.id, row.event, row.detail?.jobId, row.cwd], ["d1", "question", "J1", "/work/prices"]);
  const rows = [decision({ id: "a", sessionId: "J1" }), decision({ id: "b", sessionId: "J1", requestedAt: "2026-10-26T11:00:00.000Z" }), decision({ id: "c", sessionId: "J1", status: "decided" }), decision({ id: "e", sessionId: "J1", status: "decided" })];
  const hasCard = (id: string) => id === "a" || id === "c";
  assert.deepEqual(decisionsForJob(rows, "J1", hasCard).map((row) => row.id), ["b"], "a question with its own card waits on that card");
  assert.deepEqual(answeredForJob(rows, "J1", hasCard).map((row) => row.id), ["e"], "and keeps its checkpoint there");
  assert.deepEqual(decisionsForJob(rows, "J1").map((row) => row.id), ["a", "b"], "without cards (an older Ensemble), the run card shows them all");
});
