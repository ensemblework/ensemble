/**
 * The Agents tab's session tree (docs/16 §9 The sessions) against an in-memory database: a fork names the thread it
 * came from and is titled "parent › task", and each thread lists the sub-agents its turns started, once each and
 * newest first.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
// After the harness: these load the database client it sets up.
const { CODE_THREAD_PREFIX } = await import("../lib/node-tasks.js");
const { forkTitle, THREAD_SUB_AGENTS } = await import("./code-threads.js");
const user = await h.asUser();
after(() => h.close());

type Listed = { id: string; title: string; forkOf: string | null; subAgents: Array<{ id: string; kind: string; engine: string; title: string | null; model: string | null; jobId: string; at: string }> };

async function thread(title: string) {
  return h.prisma.task.create({ data: { userId: user.id, title, owner: "agent", status: "todo", sourceKind: "other", sourceRef: `${CODE_THREAD_PREFIX}tree-test`, createdBy: "me" } });
}

async function turn(taskId: string, context: Record<string, unknown> = {}) {
  return h.prisma.workspaceJob.create({ data: { userId: user.id, taskId, status: "succeeded", kind: "code", executionMode: "native", model: "claude-opus", provider: "claude-code", finishedAt: new Date(), context } as never });
}

const list = async () => (await user.inject({ method: "GET", url: "/api/agent/threads" })).json().threads as Listed[];

test("a fork names the thread it came from, in the list and in the thread", async () => {
  const source = await thread("Add retries");
  const first = await turn(source.id);
  const fork = await thread("Add retries › Try backoff");
  await turn(fork.id, { fork: { from: first.id } });
  const plain = await thread("Fix the board");
  await turn(plain.id);

  const rows = await list();
  assert.equal(rows.find((row) => row.id === fork.id)?.forkOf, source.id);
  assert.equal(rows.find((row) => row.id === source.id)?.forkOf, null);
  assert.equal(rows.find((row) => row.id === plain.id)?.forkOf, null);

  const detail = (await user.inject({ method: "GET", url: `/api/agent/threads/${fork.id}` })).json().thread as { forkedFrom: { id: string; title: string } | null };
  assert.deepEqual(detail.forkedFrom, { id: source.id, title: "Add retries" });

  // The thread it came from in the Bin: the fork stands on its own.
  await h.prisma.task.update({ where: { id: source.id }, data: { deletedAt: new Date() } });
  assert.equal((await list()).find((row) => row.id === fork.id)?.forkOf, source.id, "the list nests only under a listed thread, so the web leaves it on its own");
  const after = (await user.inject({ method: "GET", url: `/api/agent/threads/${fork.id}` })).json().thread as { forkedFrom: unknown };
  assert.equal(after.forkedFrom, null);
});

test("each thread lists the sub-agents its turns started, once each with its title, newest first", async () => {
  const lead = await thread("Map the retry code");
  const one = await turn(lead.id);
  const two = await turn(lead.id);
  const note = (jobId: string, data: Record<string, string>, ms: number) => h.prisma.workspaceEvent.create({ data: { jobId, kind: "sub_agent", data, createdAt: new Date(Date.UTC(2026, 11, 13, 10, 0, 0, ms)) } });
  await note(one.id, { engine: "claude-code", session: "s1", id: "toolu_1", kind: "inside" }, 1);
  await note(one.id, { engine: "claude-code", session: "s1", id: "toolu_1", kind: "inside", title: "Find the retry helpers" }, 2);
  await note(two.id, { engine: "codex", session: "s2", id: "thread-2", kind: "thread", title: "Read the tests", model: "gpt-6" }, 3);
  await note(two.id, { engine: "codex", session: "s2", id: "bad", kind: "elsewhere" }, 4);

  const row = (await list()).find((item) => item.id === lead.id)!;
  assert.deepEqual(row.subAgents.map((sub) => [sub.id, sub.kind, sub.engine, sub.title, sub.model, sub.jobId]), [
    ["thread-2", "thread", "codex", "Read the tests", "gpt-6", two.id],
    ["toolu_1", "inside", "claude-code", "Find the retry helpers", null, one.id],
  ]);
  assert.equal(row.subAgents[1]!.at, new Date(Date.UTC(2026, 11, 13, 10, 0, 0, 1)).toISOString(), "a sub-agent noted twice is dated by its first note");
  assert.ok(THREAD_SUB_AGENTS >= 10);
});

test("a fork's title is its parent's and the task its first message names", () => {
  assert.equal(forkTitle("Add retries", "Try exponential backoff instead"), "Add retries › Exponential backoff instead");
  assert.equal(forkTitle("Add retries", "   "), "Fork: Add retries");
  assert.ok(forkTitle("x".repeat(190), "Try exponential backoff instead").length <= 200);
});

test("each thread names the task, meeting and deliverable it works from, for Group by in the sessions list", async () => {
  type From = { task?: { id: string; title: string }; meeting?: { id: string; title: string; note?: true }; deliverable?: { id: string; title: string } };
  const listFrom = async () => (await user.inject({ method: "GET", url: "/api/agent/threads" })).json().threads as Array<{ id: string; from: From }>;
  const project = await h.prisma.project.create({ data: { userId: user.id, name: "Launch" } as never });
  const board = await h.prisma.task.create({ data: { userId: user.id, title: "Fix the export", owner: "agent", status: "todo", sourceKind: "other", createdBy: "me" } });
  const other = await h.prisma.task.create({ data: { userId: user.id, title: "Login bug", owner: "agent", status: "todo", sourceKind: "other", createdBy: "me" } });
  const note = await h.prisma.meetingNote.create({ data: { userId: user.id, title: "Weekly sync" } as never });
  const deliverable = await h.prisma.deliverable.create({ data: { userId: user.id, projectId: project.id, title: "Beta release" } as never });

  // Linked on the thread itself: a team thread's board task, its meeting notes and deliverable.
  const linked = await thread("Export fix team");
  await h.prisma.task.update({ where: { id: linked.id }, data: { forTaskId: board.id, meetingNoteId: note.id, deliverableId: deliverable.id } });
  await turn(linked.id);
  // Mentioned in its first message only: the first task mention counts, a later turn's does not.
  const mentioned = await thread("Look at the login");
  await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: mentioned.id, status: "succeeded", kind: "code", executionMode: "native", model: "claude-opus", provider: "claude-code", finishedAt: new Date(), createdAt: new Date(Date.UTC(2026, 11, 1)), instructions: `Look at this\n\n(Mentioned in Ensemble: @Login bug [task] ensemble://task/${other.id}; @Weekly sync [meeting] ensemble://meeting/${note.id})` } as never });
  await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: mentioned.id, status: "succeeded", kind: "code", executionMode: "native", model: "claude-opus", provider: "claude-code", finishedAt: new Date(), createdAt: new Date(Date.UTC(2026, 11, 2)), instructions: `Now this\n\n(Mentioned in Ensemble: @Beta release [deliverable] ensemble://deliverable/${deliverable.id})` } as never });
  const plain = await thread("Tidy the readme");
  await turn(plain.id);

  let rows = await listFrom();
  assert.deepEqual(rows.find((row) => row.id === linked.id)?.from, {
    task: { id: board.id, title: "Fix the export" },
    meeting: { id: note.id, title: "Weekly sync", note: true },
    deliverable: { id: deliverable.id, title: "Beta release" },
  });
  assert.deepEqual(rows.find((row) => row.id === mentioned.id)?.from, { task: { id: other.id, title: "Login bug" }, meeting: { id: note.id, title: "Weekly sync", note: true } });
  assert.deepEqual(rows.find((row) => row.id === plain.id)?.from, {});

  // A record in Trash is no group to put a thread under.
  await h.prisma.task.update({ where: { id: board.id }, data: { deletedAt: new Date() } });
  rows = await listFrom();
  assert.equal(rows.find((row) => row.id === linked.id)?.from.task, undefined);
});
