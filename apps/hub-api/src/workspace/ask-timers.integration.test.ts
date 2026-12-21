/**
 * Runs' asks against an in-memory database, or a dedicated Postgres with ENSEMBLE_TEST_DATABASE_URL
 * (workspace/ask-timers.ts, docs/16 §9, docs/02 §3.3): an ask of a Code tab thread is in its thread and in
 * Needs me at once; while the person is in the thread only its alert waits, then comes; elsewhere, or soon after
 * they leave, it alerts at once. A question nobody answered is answered at its deadline with the agent's own
 * recommended option, and the agent hears it was not the person's; or the agent is told to choose.
 * Ensemble Node's runs' questions are answered the same way, but not while a plan's lead has one first.
 * Permissions, questions that amount to consent and Always wait are never answered,
 * and the setting is read again at the deadline. One answer and one record however often the sweep runs;
 * a paired computer applies Ensemble's answer as Ensemble's; Needs me's Decided for you lists it. Every
 * test ends its runs, so the harness can delete its accounts.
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
const { askPerson, runTool } = await import("./tools.js");
const { judgeEngineCall } = await import("./engines/judge.js");
const slices = await import("./engines/ask-slices.js");
const { ASK_HOLD_MS, DECIDE_BEFORE_EXPIRY_MS, LEFT_GRACE_MS, autoDecide, decideTime, releaseHeldAsks, sweepAskTimers } = await import("./ask-timers.js");
const { markCodePresent, onAgentsTab, onCodeTab, unwatchThread, watchThread } = await import("../lib/code-watch.js");
const { saveSettings } = await import("../lib/settings.js");
const { judgeAnswer, actionHash } = await import("../remote/policy.js");
const { parseAnswer } = await import("../remote/contract.js");
const { applyAnswer } = await import("../routes/decisions.js");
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

/** Ends every run of the person's still going: a live run keeps the harness from deleting the account on a real database. */
const endRuns = (user: HttpUser) => db.workspaceJob.updateMany({ where: { userId: user.id, status: { in: ["queued", "running", "waiting_approval"] } }, data: { status: "succeeded" } });

/** A run of a Code tab thread (`thread: true`) or of a board task, with the context askPerson needs and the events it records. */
async function run(user: HttpUser, options: { thread?: boolean; context?: Record<string, unknown>; runRow?: boolean } = {}) {
  const task = await db.task.create({
    data: options.thread
      ? { userId: user.id, title: "CSV export", owner: "agent", status: "todo", sourceKind: "other", sourceRef: "code:local:fieldnote", createdBy: "me" }
      : { userId: user.id, title: "Fix the CSV export", owner: "agent", status: "in_progress", createdBy: "me" },
  });
  const runRow = options.runRow ? await db.run.create({ data: { taskId: task.id, userId: user.id, worker: "workspace" } }) : null;
  const job = await db.workspaceJob.create({
    data: { userId: user.id, taskId: task.id, kind: "code", status: "running", executionMode: "native", provider: "claude-code", model: "", instructions: "Carry on.", context: (options.context ?? { chat: true, surface: "code" }) as never, ...(runRow ? { runId: runRow.id } : {}) },
  });
  const events: Array<{ kind: string; data: Record<string, unknown> }> = [];
  const decisions: Array<{ question: string; options: string[]; recommended: string | null; by?: string }> = [];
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
    decisions,
    strength: "advisory",
    touched: new Set<string>(),
    event: async (kind: string, data: Record<string, unknown>) => void events.push({ kind, data }),
    progress: async () => undefined,
    waitForPerson: async <T>(work: () => Promise<T>) => work(),
  } as unknown as Ctx;
  return { task, job, ctx, events, decisions, runId: runRow?.id ?? null };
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
/** An ask placed outside its thread alerts just after `surfacedAt` is written (`placeAsk`): wait for it, then check there is one. */
async function alertedOnce(id: string): Promise<void> {
  await until("the ask's alert", async () => (await alerts(id)) > 0);
  assert.equal(await alerts(id), 1);
}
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
async function decidedList(user: HttpUser) {
  const response = await user.inject({ method: "GET", url: "/api/decisions?status=auto&surface=hub" });
  assert.equal(response.statusCode, 200, response.body);
  return (response.json() as { decisions: Array<{ id: string; autoChoice: string | null; recommendedByAgent: boolean | null; link: string | null; detail: { options: string[] } }> }).decisions;
}
/** Moves an ask's time on: its hold has ended; or it reached Needs me an hour ago (the default wait), so its deadline is just past. */
const pastHold = (id: string) => db.agentDecision.update({ where: { id }, data: { holdUntil: new Date(Date.now() - 1_000) } });
const pastDeadline = (id: string) => db.agentDecision.update({ where: { id }, data: { surfacedAt: new Date(Date.now() - 61 * MINUTE), decideAt: new Date(Date.now() - MINUTE) } });
const deny = (user: HttpUser, id: string) => user.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "deny" } });

test("an ask in the thread the person has open is in Needs me at once; its alert waits a minute, then comes once", async () => {
  const user = await h.asUser();
  const { task, job, ctx } = await run(user, { thread: true });
  await watchThread(user.id, task.id);
  const answer = askPerson(ctx, QUESTION);
  const row = await asked(job);
  near(row.holdUntil, row.requestedAt.getTime() + ASK_HOLD_MS);
  assert.equal(row.surfacedAt, null);
  assert.equal(row.decideAt, null, "the deadline counts from the alert");
  assert.equal(row.recommendedByAgent, true);
  assert.equal(await alerts(row.id), 0, "no alert while the person is on the thread");
  assert.deepEqual(await needsMe(user), [row.id], "in Needs me at once, though its alert waits");
  assert.equal(await badge(user), 1);
  const thread = await user.inject({ method: "GET", url: `/api/agent/threads/${task.id}` });
  assert.deepEqual((thread.json() as { asks: Array<{ id: string; holdUntil: string }> }).asks.map((ask) => [ask.id, Boolean(ask.holdUntil)]), [[row.id, true]], "the thread shows its held card");

  // Still on the thread when the hold ends: it alerts anyway, and stays listed once.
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
  await endRuns(user);
});

test("on the Agents tab a thread's ask waits in the thread; a board task's run, or a folder's editor window without that thread, does not hold", async () => {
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
    await alertedOnce(boardRow.id);
    assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${boardRow.id}` } })).url, "/needs-me");
    assert.deepEqual(await needsMe(user), [heldRow.id, boardRow.id], "both are in Needs me: only the thread's alert waits");

    for (const [id, pending] of [[heldRow.id, held], [boardRow.id, now]] as const) {
      await deny(user, id);
      await pending;
    }
  } finally {
    await markCodePresent(user.id, false);
  }

  // A folder's editor window is Code, but not the Agents tab: only the thread it shows holds that thread's asks.
  await markCodePresent(user.id, true, "editor-tab", "editor");
  try {
    assert.equal(await onCodeTab(user.id), true, "a finished turn stays quiet there");
    assert.equal(await onAgentsTab(user.id), false);
    const elsewhere = await run(user, { thread: true });
    const pending = askPerson(elsewhere.ctx, QUESTION);
    const row = await asked(elsewhere.job);
    assert.deepEqual([row.holdUntil, Boolean(row.surfacedAt)], [null, true], "another thread's ask alerts at once");
    await deny(user, row.id);
    await pending;

    const shown = await run(user, { thread: true });
    await watchThread(user.id, shown.task.id);
    const waiting = askPerson(shown.ctx, QUESTION);
    assert.ok((await asked(shown.job)).holdUntil, "the thread the editor window shows holds its own ask");
    await deny(user, (await asked(shown.job)).id);
    await waiting;
    await unwatchThread(user.id, shown.task.id);
  } finally {
    await markCodePresent(user.id, false, "editor-tab", "editor");
  }
  await endRuns(user);
});

test("presence counts each browser tab; when the person leaves, the asks held for them alert shortly", async () => {
  const user = await h.asUser();
  const presence = (tab: string, present: boolean) => user.inject({ method: "POST", url: "/api/agent/code-presence", payload: { present, tab, surface: "agents" } });
  assert.equal((await presence("tab-a", true)).statusCode, 204);
  assert.equal((await presence("tab-b", true)).statusCode, 204);
  assert.equal((await user.inject({ method: "POST", url: "/api/agent/code-presence", payload: { present: true, tab: "bad tab!" } })).statusCode, 400);
  const { job, ctx } = await run(user, { thread: true });
  const answer = askPerson(ctx, QUESTION);
  const row = await asked(job);
  assert.ok(row.holdUntil);
  assert.deepEqual(await needsMe(user), [row.id]);

  // One of two tabs closes: the person is still on the Agents tab, so the ask's alert still waits (it is listed all along).
  await presence("tab-a", false);
  assert.equal(await onAgentsTab(user.id), true);
  assert.equal(await releaseHeldAsks(db, user.id), 0);
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } })).surfacedAt, null);

  // The last one goes: shortly after, the ask alerts, without waiting the rest of its minute.
  const left = Date.now();
  await presence("tab-b", false);
  assert.equal(await onAgentsTab(user.id), false);
  await until("the held ask's alert", async () => (await alerts(row.id)) === 1, LEFT_GRACE_MS + 5_000);
  const surfaced = (await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } })).surfacedAt!;
  assert.ok(surfaced.getTime() - left >= LEFT_GRACE_MS - 100, "a page moving between views has a moment to say it is back");
  assert.ok(surfaced.getTime() < row.holdUntil!.getTime(), "before its minute ended");
  assert.deepEqual(await needsMe(user), [row.id]);
  assert.equal(await releaseHeldAsks(db, user.id), 0, "once");

  await deny(user, row.id);
  await answer;
  await endRuns(user);
});

test("away from the thread an ask reaches Needs me at once; at its deadline Ensemble picks the agent's recommended option, the agent hears it was not the person's, once", async () => {
  const user = await h.asUser();
  const { task, job, ctx, events, decisions } = await run(user, { thread: true });
  const answer = askPerson(ctx, QUESTION);
  const row = await asked(job);
  assert.equal(row.holdUntil, null);
  near(row.decideAt, row.surfacedAt!.getTime() + 60 * MINUTE);
  await alertedOnce(row.id);
  assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${row.id}` } })).url, `/code?view=agent&thread=${encodeURIComponent(task.id)}`);

  await pastDeadline(row.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 1 });
  assert.deepEqual(await answer, { decision: "allow", answer: "exports (Recommended)", auto: true });
  // The run records it with the decisions made without the person, and its summary lists it apart.
  assert.deepEqual(decisions, [{ question: QUESTION.title, options: QUESTION.options, recommended: "exports (Recommended)", by: "timer" }]);
  assert.deepEqual(events.filter((event) => event.kind === "decision").map((event) => event.data), [{ question: QUESTION.title, options: QUESTION.options, recommended: "exports (Recommended)", by: "timer" }]);
  const decided = await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(decided.status, "decided");
  assert.equal(decided.scope, "auto");
  assert.equal(decided.autoChoice, "exports (Recommended)");
  assert.ok(decided.autoDecidedAt);

  // The person answering a moment too late is told what was picked.
  const late = await user.inject({ method: "POST", url: `/api/decisions/${row.id}/decide`, payload: { decision: "allow", reason: "reports" } });
  assert.equal(late.statusCode, 409);
  assert.equal((late.json() as { error: string }).error, "Ensemble already answered: exports (the agent's recommendation).");

  // A restart's sweep, the per-ask timer and a second process all find it answered: one answer, one record.
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await autoDecide(h.app, row.id), null);
  assert.equal(await db.auditLedger.count({ where: { userId: user.id, action: "decision.auto" } }), 1);
  assert.equal(await db.agentDecision.count({ where: { userId: user.id, autoDecidedAt: { not: null } } }), 1);
  // Nothing waits on the person: out of the badge, into Decided for you with a link to the thread.
  assert.equal(await badge(user), 0);
  const [shown] = await decidedList(user);
  assert.equal(shown?.id, row.id);
  assert.equal(shown?.autoChoice, "exports (Recommended)");
  assert.equal(shown?.recommendedByAgent, true);
  assert.deepEqual(shown?.detail.options, QUESTION.options);
  assert.equal(shown?.link, `/code?view=agent&thread=${encodeURIComponent(task.id)}`);
  // The shell says when it last got a question, for the sidebar's unread dot; a dismissed one no longer counts.
  const shell = async (who: typeof user) => (await who.inject({ method: "GET", url: "/api/shell" })).json<{ decidedForYouAt: string | null }>().decidedForYouAt;
  assert.equal(await shell(user), decided.autoDecidedAt!.toISOString());

  const other = await h.asUser();
  assert.equal(await shell(other), null, "another person's answers are not theirs");
  assert.equal((await other.inject({ method: "POST", url: `/api/decisions/${row.id}/dismiss` })).statusCode, 404, "someone else's record is not theirs to dismiss");
  assert.equal((await user.inject({ method: "POST", url: `/api/decisions/${row.id}/dismiss` })).statusCode, 204);
  assert.deepEqual(await decidedList(user), []);
  assert.equal(await shell(user), null);
  assert.equal((await user.inject({ method: "POST", url: `/api/decisions/${randomUUID()}/dismiss` })).statusCode, 404);
  await endRuns(user);
});

test("Ensemble's own ask_user tool and Claude Code's question tell the agent the pick was not the person's", async () => {
  const user = await h.asUser();
  const own = await run(user);
  const pending = runTool(own.ctx, "ask_user", { question: "Which table keeps the export?", options: ["exports", "reports"], recommended: "exports" });
  const ownRow = await asked(own.job);
  assert.equal(ownRow.toolName, "Question");
  await pastDeadline(ownRow.id);
  await sweepAskTimers(h.app);
  const result = (await pending).result as { answer: string; auto: boolean; note: string };
  assert.equal(result.answer, "exports");
  assert.equal(result.auto, true);
  assert.equal(result.note, 'Nobody answered in time, so Ensemble picked your own recommended option ("exports"). It is not the person\'s approval: treat it as your own decision and list it in your summary.');
  assert.doesNotMatch(result.note, /\n/, "one line");

  const claude = await run(user);
  const judged = judgeEngineCall(claude.ctx as never, { tool: "AskUserQuestion", input: { questions: [{ question: "Keep the old column names?", options: [{ label: "Yes" }, { label: "No (Recommended)" }] }] } });
  const claudeRow = await asked(claude.job);
  await pastDeadline(claudeRow.id);
  await sweepAskTimers(h.app);
  const verdict = await judged;
  assert.equal(verdict.decision, "allow");
  // The answer itself says it was Ensemble's pick, next to the hook's `additionalContext` note.
  assert.deepEqual((verdict.updatedInput as { answers: Record<string, string> }).answers, { "Keep the old column names?": "No (Recommended) (picked by Ensemble: nobody answered)" });
  assert.match(verdict.note ?? "", /^Nobody answered in time, so Ensemble picked your own recommended option \("No \(Recommended\)"\)\. It is not the person's approval/);
  assert.equal(claude.decisions[0]?.by, "timer");

  // The person's own answer carries no such note.
  const answered = await run(user);
  const mine = judgeEngineCall(answered.ctx as never, { tool: "AskUserQuestion", input: { questions: [{ question: "Keep the old column names?", options: [{ label: "Yes" }, { label: "No (Recommended)" }] }] } });
  await user.inject({ method: "POST", url: `/api/decisions/${(await asked(answered.job)).id}/decide`, payload: { decision: "allow", reason: "Yes" } });
  const theirs = await mine;
  assert.equal(theirs.note, undefined);
  assert.deepEqual((theirs.updatedInput as { answers: Record<string, string> }).answers, { "Keep the old column names?": "Yes" });
  assert.deepEqual(answered.decisions, []);
  await endRuns(user);
});

test("a recommendation that is only Ensemble's first option is not picked: the agent is told to choose and say which", async () => {
  const user = await h.asUser();
  const { job, ctx, decisions } = await run(user);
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
  assert.deepEqual(decisions, [{ question: "Keep the old column names?", options: ["Yes", "No"], recommended: null, by: "timer" }], "the summary lists it as left to the agent");
  const decided = await db.agentDecision.findUniqueOrThrow({ where: { id: row.id } });
  assert.deepEqual([decided.decision, decided.scope, decided.autoChoice], ["deny", "auto", null]);
  assert.ok(decided.autoDecidedAt);
  const late = await user.inject({ method: "POST", url: `/api/decisions/${row.id}/decide`, payload: { decision: "allow", reason: "No" } });
  assert.equal((late.json() as { error: string }).error, "Ensemble already answered: the agent chooses.");
  await endRuns(user);
});

test("permissions, sign-ins and questions that amount to consent are never answered, a node run's question is; Always wait waits; 24 hours answers before the card expires", async () => {
  const user = await h.asUser();
  const permission = await run(user);
  const allow = askPerson(permission.ctx, { event: "permission", toolName: "Bash", title: "Run npm install", command: "npm install" });
  const permissionRow = await asked(permission.job);
  assert.equal(permissionRow.decideAt, null);
  const signIn = await run(user);
  const login = askPerson(signIn.ctx, { event: "question", toolName: "browser_login_needed", title: "Sign in to example.com for this task", options: ["Use my saved login", "Not now"], recommended: "Use my saved login" });
  const signInRow = await asked(signIn.job);
  assert.equal(signInRow.decideAt, null);

  // A question whose answer is consent waits like a permission, though the agent recommended an option.
  const consent: Array<{ row: Awaited<ReturnType<typeof asked>>; pending: Promise<unknown> }> = [];
  for (const [title, options] of [
    ["Drop the production exports table and recreate it?", ["Drop and recreate", "Keep it"]],
    ["Which way should I go?", ["Keep the history", "Reset the branch to main"]],
    ["Should I email the customer the report?", ["Send it now", "Wait"]],
    ["Store the API key in the config file?", ["Yes", "No"]],
    ["The new plan costs $20 a month. Upgrade?", ["Upgrade", "Stay"]],
    ["Ready to ship?", ["Push the branch", "Keep it local"]],
  ] as const) {
    const consentRun = await run(user);
    const pending = askPerson(consentRun.ctx, { ...QUESTION, title, options: [...options], recommended: options[0] });
    const row = await asked(consentRun.job);
    assert.equal(row.decideAt, null, title);
    consent.push({ row, pending });
  }

  // A node's run: Needs me at once with its alert, and a deadline like any run's (docs/35 §8.6).
  await markCodePresent(user.id, true);
  const node = await run(user);
  const room = await db.nodeRoom.create({ data: { userId: user.id, kind: "task", title: "Node room", settings: {}, archivedAt: new Date() } });
  await db.nodeRun.create({ data: { userId: user.id, nodeId: randomUUID(), roomId: room.id, jobId: node.job.id, taskId: node.task.id } });
  const nodeAsk = askPerson(node.ctx, QUESTION);
  const nodeRow = await asked(node.job);
  await markCodePresent(user.id, false);
  assert.equal(nodeRow.holdUntil, null);
  near(nodeRow.decideAt, nodeRow.surfacedAt!.getTime() + 60 * MINUTE);
  await alertedOnce(nodeRow.id);

  // Even a deadline set by hand answers none of them, and is cleared.
  const never = [permissionRow.id, signInRow.id, ...consent.map((item) => item.row.id)];
  for (const id of never) await pastDeadline(id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  for (const id of never) assert.deepEqual(await db.agentDecision.findUniqueOrThrow({ where: { id }, select: { status: true, decideAt: true } }), { status: "pending", decideAt: null });

  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: null } });
  const waiting = await run(user);
  const alwaysWait = askPerson(waiting.ctx, QUESTION);
  assert.equal((await asked(waiting.job)).decideAt, null, "Always wait");

  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: 1440 } });
  const day = await run(user);
  const dayAsk = askPerson(day.ctx, QUESTION);
  const dayRow = await asked(day.job);
  assert.equal(dayRow.decideAt?.getTime(), dayRow.expiresAt.getTime() - DECIDE_BEFORE_EXPIRY_MS, "before the card expires");
  assert.ok(dayRow.decideAt!.getTime() < dayRow.requestedAt.getTime() + 86_400_000, "and before the agent's own 86,400 s wait");
  assert.equal(decideTime(new Date(), 60, new Date(Date.now() + MINUTE)), null, "a card about to expire gets no deadline");

  for (const [id, pending] of [[permissionRow.id, allow], [signInRow.id, login], [nodeRow.id, nodeAsk], [(await asked(waiting.job)).id, alwaysWait], [dayRow.id, dayAsk], ...consent.map((item) => [item.row.id, item.pending] as const)] as const) {
    await deny(user, id);
    await pending;
  }
  await endRuns(user);
});

test("the wait is read again: Always wait clears a waiting question's deadline, a longer wait moves it, a shorter one keeps the time the card shows", async () => {
  const user = await h.asUser();
  const setWait = async (minutes: number | null) => {
    const saved = await user.inject({ method: "PATCH", url: "/api/settings", payload: { orchestration: { decisionWaitMinutes: minutes } } });
    assert.equal(saved.statusCode, 200, saved.body);
  };
  const deadline = async (id: string) => (await db.agentDecision.findUniqueOrThrow({ where: { id } })).decideAt;

  // Changed in Settings: the cards follow at once.
  const first = await run(user);
  const firstAsk = askPerson(first.ctx, QUESTION);
  const row = await asked(first.job);
  near(row.decideAt, row.surfacedAt!.getTime() + 60 * MINUTE);
  await setWait(120);
  near(await deadline(row.id), row.surfacedAt!.getTime() + 120 * MINUTE);
  await setWait(15);
  near(await deadline(row.id), row.surfacedAt!.getTime() + 120 * MINUTE, 5_000);
  await setWait(null);
  assert.equal(await deadline(row.id), null);
  await setWait(60);
  assert.equal(await deadline(row.id), null, "a question asked under Always wait keeps waiting");

  // Changed some other way (another process, a copied space): the deadline reads the setting when it comes.
  const later = await run(user);
  const laterAsk = askPerson(later.ctx, QUESTION);
  const laterRow = await asked(later.job);
  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: null } });
  await pastDeadline(laterRow.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.deepEqual(await db.agentDecision.findUniqueOrThrow({ where: { id: laterRow.id }, select: { status: true, decideAt: true } }), { status: "pending", decideAt: null });

  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: 60 } });
  const longer = await run(user);
  const longerAsk = askPerson(longer.ctx, QUESTION);
  const longerRow = await asked(longer.job);
  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: 240 } });
  const moved = await pastDeadline(longerRow.id);
  assert.equal(await autoDecide(h.app, longerRow.id), null);
  near(await deadline(longerRow.id), moved.surfacedAt!.getTime() + 240 * MINUTE);
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: longerRow.id } })).status, "pending");

  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: 60 } });
  const shorter = await run(user);
  const shorterAsk = askPerson(shorter.ctx, QUESTION);
  const shorterRow = await asked(shorter.job);
  await saveSettings(db, user.id, { orchestration: { decisionWaitMinutes: 15 } });
  await pastDeadline(shorterRow.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 1 }, "at the time its card showed, a shorter wait answers");
  assert.equal((await shorterAsk).auto, true);

  for (const [id, pending] of [[row.id, firstAsk], [laterRow.id, laterAsk], [longerRow.id, longerAsk]] as const) {
    await deny(user, id);
    await pending;
  }
  await endRuns(user);
});

test("Decided for you links only to screens the person has: the thread with Code, the run with Runs, else the task or nothing", async () => {
  const user = await h.asUser();
  const thread = await run(user, { thread: true, runRow: true });
  const board = await run(user, { runRow: true });
  for (const item of [thread, board]) {
    const pending = askPerson(item.ctx, QUESTION);
    const row = await asked(item.job);
    await pastDeadline(row.id);
    await sweepAskTimers(h.app);
    await pending;
  }
  const links = async (modules: string) => {
    await db.session.updateMany({ where: { userId: user.id }, data: { modules } });
    const rows = await decidedList(user);
    return Object.fromEntries(rows.map((row) => [row.id, row.link]));
  };
  const threadId = (await asked(thread.job)).id;
  const boardId = (await asked(board.job)).id;
  assert.deepEqual(await links("code,runs,workspace"), { [threadId]: `/code?view=agent&thread=${encodeURIComponent(thread.task.id)}`, [boardId]: `/runs?run=${encodeURIComponent(board.runId!)}` });
  assert.deepEqual(await links("code,workspace"), { [threadId]: `/code?view=agent&thread=${encodeURIComponent(thread.task.id)}`, [boardId]: `/tasks/${board.task.id}` });
  assert.deepEqual(await links("runs,workspace"), { [threadId]: `/runs?run=${encodeURIComponent(thread.runId!)}`, [boardId]: `/runs?run=${encodeURIComponent(board.runId!)}` });
  assert.deepEqual(await links("workspace"), { [threadId]: null, [boardId]: `/tasks/${board.task.id}` });
  await endRuns(user);
});

test("a paired computer's question: the web answers it at the deadline, and the computer applies it as Ensemble's answer", async () => {
  const user = await h.asUser();
  const key = await h.asToken(user, "device");
  const laptop = await db.device.create({ data: { userId: user.id, name: "Mira's laptop", platform: "linux", tokenId: key.id, lastSeenAt: new Date() } });
  const lease = async () => {
    const task = await db.task.create({ data: { userId: user.id, title: "Fix the CSV export", owner: "agent", status: "in_progress", createdBy: "me" } });
    const leaseToken = randomUUID();
    const job = await db.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", status: "running", executionMode: "native", model: "", instructions: "x", deviceId: laptop.id, leaseOwner: laptop.id, leaseToken, leaseUntil: new Date(Date.now() + 10 * MINUTE) } });
    return { job, leaseToken };
  };
  const ask = async (extra: Record<string, unknown> = {}) => {
    const { job, leaseToken } = await lease();
    const response = await key.inject({
      method: "POST",
      url: `/api/devices/self/jobs/${job.id}/ask`,
      payload: { leaseToken, title: QUESTION.title, event: "question", toolName: "question", options: QUESTION.options, allowCustom: true, recommended: QUESTION.recommended, ...extra },
    });
    assert.equal(response.statusCode, 201, response.body);
    return (response.json() as { decisionId: string }).decisionId;
  };

  for (const [flag, expected] of [[true, { decision: "allow", reason: "exports (Recommended)" }], [undefined, { decision: "deny", reason: null }]] as const) {
    const decisionId = await ask(flag === undefined ? {} : { recommendedByAgent: flag });
    const row = await db.agentDecision.findUniqueOrThrow({ where: { id: decisionId } });
    assert.equal(row.recommendedByAgent, flag ?? null, "an older computer says nothing: not known, so not picked");
    assert.ok(row.decideAt);
    await pastDeadline(decisionId);
    assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 1 });
    assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: decisionId } })).scope, "auto");

    // What the computer reads is a one-time answer marked `auto`: an older computer applies it as any answer.
    const read = await key.inject({ method: "GET", url: `/api/devices/self/decisions/${decisionId}?timeout=1` });
    assert.equal(read.statusCode, 200, read.body);
    const body = read.json() as { status: string; decision: string; scope: string; reason: string | null; auto: boolean };
    assert.deepEqual([body.status, body.decision, body.scope, body.reason, body.auto], ["decided", expected.decision, "once", expected.reason, true]);

    // This computer's Ensemble applies it as Ensemble's own answer, so its agent hears the same as on the web.
    const local = await run(user, { context: { origin: "web", hostedJobId: randomUUID() } });
    const waiting = askPerson(local.ctx, { ...QUESTION, recommendedByAgent: flag ?? false });
    const localRow = await asked(local.job);
    assert.equal(localRow.decideAt, null, "a run taken from the web is answered on the web");
    const verdict = judgeAnswer({ askedId: decisionId, hash: actionHash(localRow as never), risk: "ordinary", local: localRow as never, answer: parseAnswer(read.json()) });
    assert.deepEqual(verdict, { kind: "apply", decision: expected.decision, reason: expected.reason, auto: true });
    if (verdict.kind !== "apply") throw new Error("not applied");
    await applyAnswer(h.app, user.id, localRow.id, { decision: verdict.decision, scope: "auto", reason: verdict.reason ?? undefined }, "system");
    assert.deepEqual(await waiting, expected.reason ? { decision: "allow", answer: expected.reason, auto: true } : { decision: "expired", answer: null, auto: true });
    assert.equal(local.decisions[0]?.by, "timer");
  }

  // A computer's question marked for confirmation, or answered only on that computer: never answered by Ensemble,
  // even when asked to directly.
  for (const extra of [{ confirm: true }, { tier: "high_risk" }, { tier: "run_branch_push" }]) {
    const decisionId = await ask({ ...extra, recommendedByAgent: true });
    assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: decisionId } })).decideAt, null, JSON.stringify(extra));
    await assert.rejects(
      applyAnswer(h.app, user.id, decisionId, { decision: "allow", scope: "auto", reason: QUESTION.recommended }, "system"),
      (error: { statusCode?: number; message?: string }) => error.statusCode === 400 && /waits for the person's own answer/.test(error.message ?? ""),
    );
  }
  // One that does not say which tool asked is not taken for an agent's question.
  const unnamed = await ask({ toolName: undefined, recommendedByAgent: true });
  const unnamedRow = await db.agentDecision.findUniqueOrThrow({ where: { id: unnamed } });
  assert.deepEqual([unnamedRow.toolName, unnamedRow.decideAt], ["question (unknown)", null]);
  await pastDeadline(unnamed);
  assert.equal(await autoDecide(h.app, unnamed), null);
  await endRuns(user);
});

test("an agent with its own MCP time limit hears the question is still open, calls again with its id, and gets the answer or Ensemble's pick on the same card", async () => {
  const user = await h.asUser();
  const ask = { questions: [{ question: "Keep the old column names?", options: [{ label: "Yes" }, { label: "No (Recommended)" }] }] };

  // Nobody answers within the slice: the card stays on Needs me and the agent is told to call again.
  const cursor = await run(user);
  const first = await judgeEngineCall(cursor.ctx as never, { tool: "AskUserQuestion", input: ask, sliceMs: 150 });
  assert.equal(first.decision, "deny");
  assert.equal(first.question, "Keep the old column names?");
  const card = await asked(cursor.job);
  assert.equal(first.waitingFor, card.id);
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: card.id } })).status, "pending");
  assert.ok((await needsMe(user)).includes(card.id), "still on Needs me between calls");

  // The next call waits on the same card and gets the person's answer.
  const second = judgeEngineCall(cursor.ctx as never, { tool: "AskUserQuestion", input: {}, sliceMs: 5_000, waitingFor: card.id });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await user.inject({ method: "POST", url: `/api/decisions/${card.id}/decide`, payload: { decision: "allow", reason: "Yes" } });
  const answered = await second;
  assert.equal(answered.decision, "allow");
  assert.deepEqual((answered.updatedInput as { answers: Record<string, string> }).answers, { "Keep the old column names?": "Yes" });
  assert.equal(await db.agentDecision.count({ where: { sessionId: cursor.job.id } }), 1, "one card for every call");

  // The card is no longer open: a call for it again, or from another run, is told so.
  const again = await judgeEngineCall(cursor.ctx as never, { tool: "AskUserQuestion", input: {}, sliceMs: 150, waitingFor: card.id });
  assert.equal(again.decision, "deny");
  assert.equal(again.waitingFor, undefined);
  assert.match(again.message ?? "", /no longer open/);

  // The deadline passes while the agent is between calls: its next call hears Ensemble's pick, marked as such.
  const gemini = await run(user);
  const held = await judgeEngineCall(gemini.ctx as never, { tool: "AskUserQuestion", input: ask, sliceMs: 150 });
  const other = await run(user);
  assert.match((await judgeEngineCall(other.ctx as never, { tool: "AskUserQuestion", input: {}, sliceMs: 150, waitingFor: held.waitingFor })).message ?? "", /no longer open/, "another run's card");
  await pastDeadline(held.waitingFor!);
  await sweepAskTimers(h.app);
  const picked = await judgeEngineCall(gemini.ctx as never, { tool: "AskUserQuestion", input: {}, sliceMs: 150, waitingFor: held.waitingFor });
  assert.equal(picked.decision, "allow");
  assert.deepEqual((picked.updatedInput as { answers: Record<string, string> }).answers, { "Keep the old column names?": "No (Recommended) (picked by Ensemble: nobody answered)" });
  assert.match(picked.note ?? "", /^Nobody answered in time/);
  assert.equal(gemini.decisions[0]?.by, "timer");

  // An agent that does not come back: its card is withdrawn once the hold runs out.
  const gone = await run(user);
  const previous = slices.hold.ms;
  slices.hold.ms = 100;
  try {
    const left = await judgeEngineCall(gone.ctx as never, { tool: "AskUserQuestion", input: ask, sliceMs: 100 });
    await until("the card to be withdrawn", async () => (await db.agentDecision.findUniqueOrThrow({ where: { id: left.waitingFor! } })).status === "expired");
  } finally {
    slices.hold.ms = previous;
  }
  assert.equal(slices.heldCount(), 0, "nothing held once every card is answered or withdrawn");
  await endRuns(user);
});
