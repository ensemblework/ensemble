import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { WorkspaceJobStatus } from "@prisma/client";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const user = await h.asUser();
after(() => h.close());

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

async function task(title: string, data: { repoId?: string } = {}) {
  return h.prisma.task.create({ data: { userId: user.id, title, createdBy: "me", ...data } });
}

async function job(taskId: string, status: WorkspaceJobStatus, data: Record<string, unknown> = {}) {
  const finished = ["succeeded", "failed", "cancelled", "interrupted", "blocked"].includes(status);
  return h.prisma.workspaceJob.create({
    data: { userId: user.id, taskId, status, kind: "code", executionMode: "native", model: "claude-sonnet-4-5", provider: "claude-code", startedAt: hoursAgo(1), finishedAt: finished ? hoursAgo(0.5) : null, ...data },
  });
}

test("the board lists live jobs and what each waiting one asks, never an Approval-table row; queued cards say briefly what they wait for", async () => {
  const repo = await h.prisma.repo.create({ data: { userId: user.id, fullName: "fieldnote/relay", url: "https://github.com/fieldnote/relay" } });
  const asking = await task("Push the retry helper", { repoId: repo.id });
  const asked = await job(asking.id, "waiting_approval", { progress: "Wants to push" });
  await h.prisma.agentDecision.create({ data: { userId: user.id, source: "ensemble", event: "beforeShellExecution", toolName: "git", title: "Push branch ensemble/retry to origin", sessionId: asked.id, expiresAt: new Date(Date.now() + 86_400_000) } });
  const after = await task("Review the replay state", { repoId: repo.id });
  await job(after.id, "queued");
  const done = await task("Write the budget");
  await job(done.id, "succeeded");

  // An Approval-table row from an older database: Needs me no longer lists it, so Needs you does not either (docs/02 §3.3).
  const signed = await task("Review the attempt signature change");
  const waitingRun = await h.prisma.run.create({ data: { userId: user.id, taskId: signed.id, worker: "coder", outcome: "waiting_approval", startedAt: hoursAgo(3) } });
  await h.prisma.approval.create({ data: { userId: user.id, runId: waitingRun.id, taskId: signed.id, kind: "open_pr", title: "Open a pull request for ensemble/attempt-signature", preview: {} } });

  const board = (await user.inject({ method: "GET", url: "/api/workspace?live=1" })).json();
  assert.equal(board.waiting.length, 1);
  assert.deepEqual(board.waiting[0].request, { kind: "question", id: board.waiting[0].request.id, text: "Push branch ensemble/retry to origin" });
  assert.equal(board.requests, undefined);
  assert.ok(!JSON.stringify(board).includes("Open a pull request for ensemble/attempt-signature"));
  // Nothing answers such a row, so it no longer keeps a run in history: a day-old run with one can be deleted.
  const stale = await h.prisma.run.create({ data: { userId: user.id, taskId: signed.id, worker: "coder", outcome: "waiting_approval", startedAt: hoursAgo(30) } });
  await h.prisma.approval.create({ data: { userId: user.id, runId: stale.id, taskId: signed.id, kind: "open_pr", title: "Open an older pull request", preview: {} } });
  const removed = await user.inject({ method: "DELETE", url: `/api/runs/${stale.id}` });
  assert.equal(removed.statusCode, 204, removed.body);
  assert.equal(board.stopped, undefined, "finished jobs are run history's, not the board's");
  assert.equal(board.completed, undefined);
  assert.ok(!JSON.stringify(board).includes("Write the budget"));
  const queued = board.queued[0];
  assert.equal(queued.waitingBrief, "After: Push the retry helper");
  assert.match(queued.waitingFor, /which is waiting for you: it starts when that one ends\.$/, "a waiting job is called waiting, not running");

  // The CLI's live view (apps/cli/src/tui/model.ts) reads both lists from the default answer.
  const cli = (await user.inject({ method: "GET", url: "/api/workspace" })).json();
  assert.deepEqual(cli.completed.map((row: { title: string }) => row.title), ["Write the budget"]);
  assert.ok(Array.isArray(cli.stopped));
  assert.equal(cli.requests, undefined);
});

test("the board names the lead's turn behind each role step, so the lanes nest it; another account's job is never named", async () => {
  const leadTask = await task("Ship the export");
  const leadTurn = await job(leadTask.id, "succeeded");
  const leadRun = await h.prisma.run.create({ data: { userId: user.id, taskId: leadTask.id, worker: "workspace", outcome: "success", startedAt: hoursAgo(1) } });
  await h.prisma.workspaceJob.update({ where: { id: leadTurn.id }, data: { runId: leadRun.id } });
  const writer = await job((await task("Writer · Ship the export")).id, "running", { parentJobId: leadTurn.id });
  const tester = await job((await task("Tester · Ship the export")).id, "queued", { parentJobId: leadTurn.id });
  const other = await h.asUser();
  const theirTask = await h.prisma.task.create({ data: { userId: other.id, title: "Their lead", createdBy: "me" } });
  const theirs = await h.prisma.workspaceJob.create({ data: { userId: other.id, taskId: theirTask.id, status: "succeeded", kind: "code", executionMode: "native", model: "m", provider: "claude-code", finishedAt: new Date() } });
  const stray = await job((await task("Stray step")).id, "running", { parentJobId: theirs.id });

  const board = (await user.inject({ method: "GET", url: "/api/workspace?live=1" })).json();
  const byId = (id: string) => [...board.running, ...board.queued, ...board.waiting].find((row: { id: string }) => row.id === id);
  const parent = { jobId: leadTurn.id, taskId: leadTask.id, title: "Ship the export", status: "succeeded", runId: leadRun.id };
  assert.deepEqual(byId(writer.id).parent, parent);
  assert.deepEqual(byId(tester.id).parent, parent);
  assert.equal(byId(stray.id).parent, null, "a parent of another account is never named");
  assert.ok(!JSON.stringify(board).includes("Their lead"));

  // A deleted lead run keeps the lead named, without a trace to open.
  await h.prisma.run.update({ where: { id: leadRun.id }, data: { deletedAt: new Date() } });
  const after = (await user.inject({ method: "GET", url: "/api/workspace?live=1" })).json();
  assert.equal(after.running.find((row: { id: string }) => row.id === writer.id).parent.runId, null);
  await h.prisma.workspaceJob.updateMany({ where: { id: { in: [writer.id, tester.id, stray.id] } }, data: { status: "succeeded", finishedAt: new Date() } });
});

test("Cancel queued cancels only the caller's own queue; running work and a member's queued job keep going", async () => {
  const running = await job((await task("Keep running")).id, "running");
  const first = await job((await task("Queued one")).id, "queued");
  const second = await job((await task("Queued two")).id, "queued");
  const member = await h.asUser();
  const theirs = await job((await task("Queued on a member's computer")).id, "queued", { runnerAccountId: member.id });
  const response = await user.inject({ method: "POST", url: "/api/agent/cancel-queued" });
  assert.equal(response.statusCode, 200, response.body);
  assert.ok(response.json().cancelled >= 2);
  const rows = await h.prisma.workspaceJob.findMany({ where: { id: { in: [running.id, first.id, second.id] } }, select: { id: true, status: true } });
  assert.equal(rows.find((row) => row.id === running.id)?.status, "running");
  assert.deepEqual(rows.filter((row) => row.id !== running.id).map((row) => row.status), ["cancelled", "cancelled"]);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: theirs.id } })).status, "queued", "a job queued on someone else's computer is theirs to cancel");
  await h.prisma.workspaceJob.updateMany({ where: { id: { in: [running.id, theirs.id] } }, data: { status: "succeeded", finishedAt: new Date() } });
});

test("history offers Run again only on a task's newest stopped job, refuses to delete live runs, restores a deleted one, and pages", async () => {
  const retried = await task("Review the SDK helper");
  const olderRun = await h.prisma.run.create({ data: { userId: user.id, taskId: retried.id, worker: "workspace", outcome: "cancelled", startedAt: hoursAgo(5), endedAt: hoursAgo(4) } });
  await job(retried.id, "cancelled", { runId: olderRun.id, createdAt: hoursAgo(5) });
  const newerRun = await h.prisma.run.create({ data: { userId: user.id, taskId: retried.id, worker: "workspace", outcome: "cancelled", startedAt: hoursAgo(2), endedAt: hoursAgo(1) } });
  const newer = await job(retried.id, "interrupted", { runId: newerRun.id, createdAt: hoursAgo(2) });
  const liveTask = await task("Still going");
  const liveRun = await h.prisma.run.create({ data: { userId: user.id, taskId: liveTask.id, worker: "workspace", startedAt: hoursAgo(0.2) } });
  await job(liveTask.id, "running", { runId: liveRun.id });

  const list = (await user.inject({ method: "GET", url: "/api/runs?take=200" })).json();
  const row = (id: string) => list.runs.find((run: { id: string }) => run.id === id);
  assert.equal(row(newerRun.id).canRetry, true);
  assert.equal(row(newerRun.id).jobId, newer.id);
  assert.equal(row(olderRun.id).canRetry, false, "an older stopped run of the same task never starts a second copy");
  assert.equal(row(liveRun.id).canRetry, false);
  assert.equal(row(liveRun.id).deletable, false);
  assert.equal(row(newerRun.id).deletable, true);
  assert.equal(row(newerRun.id).costUsd, null, "a run on the person's own Claude plan shows no dollars");
  assert.equal(row(newerRun.id).credits, null, "nor credits: Claude does not count them");

  const sheet = (await user.inject({ method: "GET", url: `/api/runs/${newerRun.id}` })).json();
  assert.equal(sheet.run.canRetry, true);
  assert.deepEqual(sheet.run.cost, { costUsd: null, credits: null });

  const refused = await user.inject({ method: "DELETE", url: `/api/runs/${liveRun.id}` });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /Stop this run/);

  assert.equal((await user.inject({ method: "DELETE", url: `/api/runs/${newerRun.id}` })).statusCode, 204);
  assert.equal((await user.inject({ method: "GET", url: `/api/runs/${newerRun.id}` })).statusCode, 404);
  assert.equal((await user.inject({ method: "POST", url: `/api/runs/${newerRun.id}/restore` })).statusCode, 204);
  assert.equal((await user.inject({ method: "GET", url: `/api/runs/${newerRun.id}` })).statusCode, 200);

  const firstPage = (await user.inject({ method: "GET", url: "/api/runs?take=2" })).json();
  const secondPage = (await user.inject({ method: "GET", url: "/api/runs?take=2&skip=2" })).json();
  assert.equal(firstPage.runs.length, 2);
  assert.ok(firstPage.total > 2);
  assert.ok(secondPage.runs.length > 0);
  assert.ok(secondPage.runs.every((run: { id: string }) => !firstPage.runs.some((seen: { id: string }) => seen.id === run.id)), "pages do not overlap");
});

test("a run still going cannot be deleted, whatever Approval row it has; credits show only for a provider that counts them", async () => {
  const waiting = await task("Send the summary");
  const run = await h.prisma.run.create({ data: { userId: user.id, taskId: waiting.id, worker: "coder", outcome: "waiting_approval", startedAt: hoursAgo(1) } });
  await h.prisma.approval.create({ data: { userId: user.id, runId: run.id, taskId: waiting.id, kind: "send_email", title: "Send the summary to Jonah", preview: {} } });
  const list = (await user.inject({ method: "GET", url: "/api/runs?take=200" })).json();
  assert.equal(list.runs.find((row: { id: string }) => row.id === run.id).deletable, false);
  const refused = await user.inject({ method: "DELETE", url: `/api/runs/${run.id}` });
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json().error, "Stop this run before deleting it.", "not sent to Needs me, which does not list Approval rows");

  const included = await task("Draft with included credits");
  const creditRun = await h.prisma.run.create({ data: { userId: user.id, taskId: included.id, worker: "coder", outcome: "success", plannerCredits: 1.5, startedAt: hoursAgo(1), endedAt: hoursAgo(0.9) } });
  await h.prisma.runStep.create({ data: { runId: creditRun.id, index: 0, title: "Draft", status: "done", model: "mai-ds-r1", credits: 2 } });
  const keyed = await task("Draft with an API key");
  const keyRun = await h.prisma.run.create({ data: { userId: user.id, taskId: keyed.id, worker: "coder", outcome: "success", startedAt: hoursAgo(1), endedAt: hoursAgo(0.9) } });
  await h.prisma.runStep.create({ data: { runId: keyRun.id, index: 0, title: "Draft", status: "done", model: "gemini-2.5-pro", tokensIn: 1_000_000, tokensOut: 0 } });
  const rows = (await user.inject({ method: "GET", url: "/api/runs?take=200" })).json().runs;
  const credit = rows.find((row: { id: string }) => row.id === creditRun.id);
  assert.deepEqual([credit.credits, credit.costUsd], [3.5, null], "included credits: the planner's and every step's, no dollars");
  const key = rows.find((row: { id: string }) => row.id === keyRun.id);
  assert.deepEqual([key.credits, key.costUsd], [null, 1.25], "a per-token provider: dollars from list prices, no credits");
  const silent = await task("Draft with no token counts");
  const silentRun = await h.prisma.run.create({ data: { userId: user.id, taskId: silent.id, worker: "coder", outcome: "success", startedAt: hoursAgo(1), endedAt: hoursAgo(0.9) } });
  await h.prisma.runStep.create({ data: { runId: silentRun.id, index: 0, title: "Draft", status: "done", model: "gemini-2.5-pro" } });
  const quiet = (await user.inject({ method: "GET", url: "/api/runs?take=200" })).json().runs.find((row: { id: string }) => row.id === silentRun.id);
  assert.equal(quiet.costUsd, null, "no tokens reported is no cost, not $0");
  const sheet = (await user.inject({ method: "GET", url: `/api/runs/${creditRun.id}` })).json();
  assert.deepEqual(sheet.run.cost, { costUsd: null, credits: 3.5 }, "the sheet shows the same cost as the row");
});

test("a run of Ensemble's own agent that has not ended cannot be deleted; one left open for a day can", async () => {
  const going = await task("Draft the partner note");
  const live = await h.prisma.run.create({ data: { userId: user.id, taskId: going.id, worker: "coder", startedAt: hoursAgo(0.5) } });
  const left = await h.prisma.run.create({ data: { userId: user.id, taskId: going.id, worker: "coder", startedAt: hoursAgo(30) } });
  const rows = (await user.inject({ method: "GET", url: "/api/runs?take=200" })).json().runs;
  assert.equal(rows.find((row: { id: string }) => row.id === live.id).deletable, false);
  assert.equal(rows.find((row: { id: string }) => row.id === left.id).deletable, true, "an abandoned row stays deletable");
  const refused = await user.inject({ method: "DELETE", url: `/api/runs/${live.id}` });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /Stop this run/);
  assert.equal((await user.inject({ method: "DELETE", url: `/api/runs/${left.id}` })).statusCode, 204);
});
