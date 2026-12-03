/**
 * Runs' asks against an in-memory database (workspace/ask-timers.ts, docs/16 §9, docs/02 §3.3): an ask
 * of a Code tab thread waits in the thread while the person is there, then reaches Needs me with its
 * alert; elsewhere it reaches Needs me at once. A question nobody answered is answered at its deadline
 * with the agent's own recommended option, or the agent is told to choose; permissions, Ensemble Node's
 * runs and Always wait are never answered; one answer and one record however often the sweep runs; a
 * paired computer gets Ensemble's answer as an ordinary one; Needs me's Decided for you lists it.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { WorkspaceJob } from "@prisma/client";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const db = h.prisma;
const { askPerson } = await import("./tools.js");
const { judgeEngineCall } = await import("./engines/judge.js");
const { AGENTS_TAB_HOLD_MS, DECIDE_BEFORE_EXPIRY_MS, autoDecide, decideTime, sweepAskTimers } = await import("./ask-timers.js");
const { markCodePresent, unwatchThread, watchThread } = await import("../lib/code-watch.js");
const { saveSettings } = await import("../lib/settings.js");
const { judgeAnswer, actionHash } = await import("../remote/policy.js");
const { parseAnswer } = await import("../remote/contract.js");
type Ctx = Parameters<typeof askPerson>[0];

const scratch = mkdtempSync(join(tmpdir(), "ensemble-ask-timers-"));
after(async () => {
  await h.close();
  rmSync(scratch, { recursive: true, force: true });
});

const MINUTE = 60_000;
const near = (actual: Date | null | undefined, expected: number, slack = 5_000) => {
  assert.ok(actual, "a time is set");
  assert.ok(Math.abs(actual.getTime() - expected) <= slack, `${actual.toISOString()} is about ${new Date(expected).toISOString()}`);
};

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 5_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await probe();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** A run of a Code tab thread (`thread: true`) or of a board task, with the context askPerson needs. */
async function run(user: HttpUser, options: { thread?: boolean; context?: Record<string, unknown> } = {}) {
  const task = await db.task.create({
    data: options.thread
      ? { userId: user.id, title: "CSV export", owner: "agent", status: "todo", sourceKind: "other", sourceRef: "code:local:fieldnote", createdBy: "me" }
      : { userId: user.id, title: "Fix the CSV export", owner: "agent", status: "in_progress", createdBy: "me" },
  });
  const job = await db.workspaceJob.create({
    data: { userId: user.id, taskId: task.id, kind: "code", status: "running", executionMode: "native", provider: "claude-code", model: "", instructions: "Carry on.", context: (options.context ?? { chat: true, surface: "code" }) as never },
  });
  const ctx = {
    prisma: db,
    job,
    userId: user.id,
    taskId: task.id,
    taskTitle: task.title,
    root: scratch,
    sandboxed: false,
    network: true,
    signal: new AbortController().signal,
    accessMode: "read-write",
    trusted: true,
    explicitTrust: false,
    silentWorkspace: true,
    blockedOutside: [],
    decisions: [],
    strength: "advisory",
    touched: new Set<string>(),
    event: async () => undefined,
    progress: async () => undefined,
    waitForPerson: async <T>(work: () => Promise<T>) => work(),
  } as unknown as Ctx;
  return { task, job, ctx };
}

const QUESTION = { event: "question" as const, toolName: "question", title: "Which table keeps the export?", options: ["exports (Recommended)", "reports"], allowCustom: true, recommended: "exports (Recommended)", recommendedByAgent: true };

/** The ask the run just made, once it has been placed (held or in Needs me). */
async function asked(job: Pick<WorkspaceJob, "id">) {
  return until("the ask to be placed", async () => {
    const row = await db.agentDecision.findFirst({ where: { sessionId: job.id }, orderBy: { requestedAt: "desc" } });
    return row && (row.holdUntil || row.surfacedAt) ? row : null;
  });
}

const alerts = (id: string) => db.notification.count({ where: { subject: `decision:${id}` } });
async function needsMe(user: HttpUser): Promise<string[]> {
  const response = await user.inject({ method: "GET", url: "/api/decisions?surface=hub" });
  assert.equal(response.statusCode, 200, response.body);
  return (response.json() as { decisions: Array<{ id: string }> }).decisions.map((row) => row.id);
}
async function badge(user: HttpUser): Promise<number> {
  const response = await user.inject({ method: "GET", url: "/api/shell" });
  assert.equal(response.statusCode, 200, response.body);
  return (response.json() as { needsMe: number }).needsMe;
}
/** Moves an ask's time on: its hold and its deadline are already past. */
const pastHold = (id: string) => db.agentDecision.update({ where: { id }, data: { holdUntil: new Date(Date.now() - 1_000) } });
const pastDeadline = (id: string) => db.agentDecision.update({ where: { id }, data: { decideAt: new Date(Date.now() - 1_000) } });

test("an ask in the thread the person has open waits there 2 minutes, then reaches Needs me with an alert, once", async () => {
  const user = await h.asUser();
  const { task, job, ctx } = await run(user, { thread: true });
  await watchThread(user.id, task.id);
  const answer = askPerson(ctx, QUESTION);
  const row = await asked(job);
  near(row.holdUntil, row.requestedAt.getTime() + AGENTS_TAB_HOLD_MS);
  assert.equal(row.surfacedAt, null);
  assert.equal(row.decideAt, null, "the deadline counts from Needs me");
  assert.equal(row.recommendedByAgent, true);
  assert.equal(await alerts(row.id), 0, "no alert while the person is on the thread");
  assert.deepEqual(await needsMe(user), [], "held asks stay out of Needs me");
  assert.equal(await badge(user), 0);
  const thread = await user.inject({ method: "GET", url: `/api/agent/threads/${task.id}` });
  assert.deepEqual((thread.json() as { asks: Array<{ id: string; holdUntil: string }> }).asks.map((ask) => [ask.id, Boolean(ask.holdUntil)]), [[row.id, true]], "the thread shows its held card");

  // Still on the thread when the hold ends: it goes to Needs me anyway, and notifies.
  await pastHold(row.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 1, decided: 0 });
  const surfaced = await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } });
  assert.ok(surfaced.surfacedAt);
  near(surfaced.decideAt, surfaced.surfacedAt.getTime() + 60 * MINUTE);
  const notice = await db.notification.findFirstOrThrow({ where: { subject: `decision:${row.id}` } });
  assert.equal(notice.urgent, true);
  assert.equal(notice.url, `/code?view=agent&thread=${encodeURIComponent(task.id)}`);
  assert.deepEqual(await needsMe(user), [row.id]);
  assert.equal(await badge(user), 1);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await alerts(row.id), 1, "one alert, however often the sweep runs");

  const decided = await user.inject({ method: "POST", url: `/api/decisions/${row.id}/decide`, payload: { decision: "allow", reason: "reports" } });
  assert.equal(decided.statusCode, 200, decided.body);
  assert.deepEqual(await answer, { decision: "allow", answer: "reports" });
  await unwatchThread(user.id, task.id);
});

test("on the Agents tab a thread's ask waits in the thread; a board task's run, not on the tab, reaches Needs me at once", async () => {
  const user = await h.asUser();
  await markCodePresent(user.id, true);
  try {
    const thread = await run(user, { thread: true });
    const held = askPerson(thread.ctx, { event: "permission", toolName: "Bash", title: "Run npm install", command: "npm install" });
    const heldRow = await asked(thread.job);
    assert.ok(heldRow.holdUntil);
    assert.equal(await alerts(heldRow.id), 0);

    const board = await run(user);
    const now = askPerson(board.ctx, QUESTION);
    const boardRow = await asked(board.job);
    assert.equal(boardRow.holdUntil, null);
    assert.ok(boardRow.surfacedAt);
    assert.equal(await alerts(boardRow.id), 1);
    assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${boardRow.id}` } })).url, "/needs-me");
    assert.deepEqual(await needsMe(user), [boardRow.id]);

    for (const [id, pending] of [[heldRow.id, held], [boardRow.id, now]] as const) {
      await user.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "deny" } });
      await pending;
    }
  } finally {
    await markCodePresent(user.id, false);
  }
});

test("away from the thread an ask reaches Needs me at once; at its deadline Ensemble picks the agent's recommended option, once", async () => {
  const user = await h.asUser();
  const { task, job, ctx } = await run(user, { thread: true });
  const answer = askPerson(ctx, QUESTION);
  const row = await asked(job);
  assert.equal(row.holdUntil, null);
  near(row.decideAt, row.surfacedAt!.getTime() + 60 * MINUTE);
  assert.equal(await alerts(row.id), 1);
  assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${row.id}` } })).url, `/code?view=agent&thread=${encodeURIComponent(task.id)}`);

  await pastDeadline(row.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 1 });
  assert.deepEqual(await answer, { decision: "allow", answer: "exports (Recommended)" });
  const decided = await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(decided.status, "decided");
  assert.equal(decided.scope, "auto");
  assert.equal(decided.autoChoice, "exports (Recommended)");
  assert.ok(decided.autoDecidedAt);

  // A restart's sweep, the per-ask timer and a second process all find it answered: one answer, one record.
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await autoDecide(h.app, row.id), null);
  assert.equal(await db.auditLedger.count({ where: { userId: user.id, action: "decision.auto" } }), 1);
  assert.equal(await db.agentDecision.count({ where: { userId: user.id, autoDecidedAt: { not: null } } }), 1);
  // Nothing waits on the person: out of the badge, into Decided for you with a link to the thread.
  assert.equal(await badge(user), 0);
  const list = await user.inject({ method: "GET", url: "/api/decisions?status=auto&surface=hub" });
  assert.equal(list.statusCode, 200, list.body);
  const [shown] = (list.json() as { decisions: Array<{ id: string; autoChoice: string; recommendedByAgent: boolean; link: string; detail: { options: string[] } }> }).decisions;
  assert.equal(shown?.id, row.id);
  assert.equal(shown?.autoChoice, "exports (Recommended)");
  assert.equal(shown?.recommendedByAgent, true);
  assert.deepEqual(shown?.detail.options, QUESTION.options);
  assert.equal(shown?.link, `/code?view=agent&thread=${encodeURIComponent(task.id)}`);

  const other = await h.asUser();
  assert.equal((await other.inject({ method: "POST", url: `/api/decisions/${row.id}/dismiss` })).statusCode, 404, "someone else's record is not theirs to dismiss");
  assert.equal((await user.inject({ method: "POST", url: `/api/decisions/${row.id}/dismiss` })).statusCode, 204);
  assert.deepEqual((await user.inject({ method: "GET", url: "/api/decisions?status=auto&surface=hub" })).json(), { decisions: [] });
  assert.equal((await user.inject({ method: "POST", url: `/api/decisions/${randomUUID()}/dismiss` })).statusCode, 404);
});

test("a recommendation that is only Ensemble's first option is not picked: the agent is told to choose and say which", async () => {
  const user = await h.asUser();
  const { job, ctx } = await run(user);
  // Claude Code's question with no option marked "(Recommended)": the judge falls back to the first.
  const judged = judgeEngineCall(ctx as never, { tool: "AskUserQuestion", input: { questions: [{ question: "Keep the old column names?", options: [{ label: "Yes" }, { label: "No" }] }] } });
  const row = await asked(job);
  assert.equal(row.recommendedByAgent, false);
  assert.equal((row.detail as { recommended: string }).recommended, "Yes");
  await pastDeadline(row.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 1 });
  const verdict = await judged;
  assert.equal(verdict.decision, "deny");
  assert.match(verdict.message ?? "", /did not answer this question\. Make a sensible choice, say which in your summary/);
  const decided = await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } });
  assert.deepEqual([decided.decision, decided.scope, decided.autoChoice], ["deny", "auto", null]);
  assert.ok(decided.autoDecidedAt);

  // The same question with the agent's own mark is the agent's recommendation.
  const marked = run(user).then(({ job: next, ctx: nextCtx }) => ({ next, pending: judgeEngineCall(nextCtx as never, { tool: "AskUserQuestion", input: { questions: [{ question: "Keep the old column names?", options: [{ label: "Yes" }, { label: "No (Recommended)" }] }] } }) }));
  const { next, pending } = await marked;
  const markedRow = await asked(next);
  assert.equal(markedRow.recommendedByAgent, true);
  await pastDeadline(markedRow.id);
  await sweepAskTimers(h.app);
  assert.deepEqual(((await pending).updatedInput as { answers: Record<string, string> }).answers, { "Keep the old column names?": "No (Recommended)" });
});

test("permissions, sign-ins and Ensemble Node's runs are never answered; Always wait waits; 24 hours answers before the card expires", async () => {
  const user = await h.asUser();
  const permission = await run(user);
  const allow = askPerson(permission.ctx, { event: "permission", toolName: "Bash", title: "Run npm install", command: "npm install" });
  const permissionRow = await asked(permission.job);
  assert.equal(permissionRow.decideAt, null);
  const signIn = await run(user);
  const login = askPerson(signIn.ctx, { event: "question", toolName: "browser_login_needed", title: "Sign in to example.com for this task", options: ["Use my saved login", "Not now"], recommended: "Use my saved login" });
  const signInRow = await asked(signIn.job);
  assert.equal(signInRow.decideAt, null);

  // A node's run: as before, Needs me at once with its alert, and never a deadline (Ensemble Node keeps its own path).
  await markCodePresent(user.id, true);
  const node = await run(user);
  const room = await db.nodeRoom.create({ data: { userId: user.id, kind: "task", title: "Node room", settings: {}, archivedAt: new Date() } });
  await db.nodeRun.create({ data: { userId: user.id, nodeId: randomUUID(), roomId: room.id, jobId: node.job.id, taskId: node.task.id } });
  const nodeAsk = askPerson(node.ctx, QUESTION);
  const nodeRow = await asked(node.job);
  await markCodePresent(user.id, false);
  assert.deepEqual([nodeRow.holdUntil, nodeRow.decideAt], [null, null]);
  assert.equal(await alerts(nodeRow.id), 1);

  // Even a deadline set by hand answers none of them.
  for (const id of [permissionRow.id, signInRow.id, nodeRow.id]) await pastDeadline(id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  for (const id of [permissionRow.id, signInRow.id, nodeRow.id]) assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id } })).status, "pending");

  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: null } });
  const waiting = await run(user);
  const never = askPerson(waiting.ctx, QUESTION);
  assert.equal((await asked(waiting.job)).decideAt, null, "Always wait");

  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: 1440 } });
  const day = await run(user);
  const dayAsk = askPerson(day.ctx, QUESTION);
  const dayRow = await asked(day.job);
  assert.equal(dayRow.decideAt?.getTime(), dayRow.expiresAt.getTime() - DECIDE_BEFORE_EXPIRY_MS, "before the card expires");
  assert.ok(dayRow.decideAt!.getTime() < dayRow.requestedAt.getTime() + 86_400_000, "and before the agent's own 86,400 s wait");
  assert.equal(decideTime(new Date(), 60, new Date(Date.now() + MINUTE)), null, "a card about to expire gets no deadline");

  for (const [id, pending] of [[permissionRow.id, allow], [signInRow.id, login], [nodeRow.id, nodeAsk], [(await asked(waiting.job)).id, never], [dayRow.id, dayAsk]] as const) {
    await user.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "deny" } });
    await pending;
  }
});

test("a paired computer's question: the web answers it at the deadline and the computer applies it as any answer", async () => {
  const user = await h.asUser();
  const key = await h.asToken(user, "device");
  const laptop = await db.device.create({ data: { userId: user.id, name: "Mira's laptop", platform: "linux", tokenId: key.id, lastSeenAt: new Date() } });
  const lease = async () => {
    const task = await db.task.create({ data: { userId: user.id, title: "Fix the CSV export", owner: "agent", status: "in_progress", createdBy: "me" } });
    const leaseToken = randomUUID();
    const job = await db.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", status: "running", executionMode: "native", model: "", instructions: "x", deviceId: laptop.id, leaseOwner: laptop.id, leaseToken, leaseUntil: new Date(Date.now() + 10 * MINUTE) } });
    return { job, leaseToken };
  };
  const local = (id: string, options: string[]) => ({ id, event: "question", toolName: "question", title: QUESTION.title, detail: { options, allowCustom: true }, status: "pending" });

  for (const [flag, expected] of [[true, { decision: "allow", reason: "exports (Recommended)" }], [undefined, { decision: "deny", reason: null }]] as const) {
    const { job, leaseToken } = await lease();
    const ask = await key.inject({
      method: "POST",
      url: `/api/devices/self/jobs/${job.id}/ask`,
      payload: { leaseToken, title: QUESTION.title, event: "question", toolName: "question", options: QUESTION.options, allowCustom: true, recommended: QUESTION.recommended, ...(flag === undefined ? {} : { recommendedByAgent: flag }) },
    });
    assert.equal(ask.statusCode, 201, ask.body);
    const { decisionId } = ask.json() as { decisionId: string };
    const row = await db.agentDecision.findUniqueOrThrow({ where: { id: decisionId } });
    assert.equal(row.recommendedByAgent, flag ?? null, "an older computer says nothing: not known, so not picked");
    assert.ok(row.decideAt);
    await pastDeadline(decisionId);
    assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 1 });
    assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: decisionId } })).scope, "auto");

    // What the computer reads is a one-time answer, which its Ensemble applies unchanged.
    const read = await key.inject({ method: "GET", url: `/api/devices/self/decisions/${decisionId}?timeout=1` });
    assert.equal(read.statusCode, 200, read.body);
    const body = read.json() as { status: string; decision: string; scope: string; reason: string | null };
    assert.deepEqual([body.status, body.decision, body.scope, body.reason], ["decided", expected.decision, "once", expected.reason]);
    const asked = local(randomUUID(), QUESTION.options);
    const verdict = judgeAnswer({ askedId: decisionId, hash: actionHash(asked), risk: "ordinary", local: asked, answer: parseAnswer(read.json()) });
    assert.deepEqual(verdict, { kind: "apply", decision: expected.decision, reason: expected.reason });
  }
});
