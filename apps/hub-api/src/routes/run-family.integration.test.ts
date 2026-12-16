/**
 * Runs › Recent runs nests runs and groups them (docs/06 §Runs): each row says which run started it (with its
 * title, so a row whose parent is on a later page still links to it) and how many it started, and where Runs can
 * group it: its task's Ensemble project and its repository. The run sheet links both ways.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const user = await h.asUser();
after(() => h.close());
const { repoName } = await import("./runs.js");

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const role = (name: string, leadTaskId: string) => ({ role: { id: `role-${name}`, slug: name.toLowerCase(), name, leadTaskId }, teamStep: true });

/** A finished run with its job, `minutes` ago. */
async function run(title: string, minutes: number, data: { projectId?: string; repoId?: string; parentJobId?: string; repoUrl?: string; folderLabel?: string; context?: object } = {}) {
  const task = await h.prisma.task.create({ data: { userId: user.id, title, createdBy: "me", projectId: data.projectId, repoId: data.repoId } });
  const row = await h.prisma.run.create({ data: { userId: user.id, taskId: task.id, worker: "workspace", outcome: "success", startedAt: minutesAgo(minutes), endedAt: minutesAgo(minutes - 1) } });
  const job = await h.prisma.workspaceJob.create({
    data: {
      userId: user.id, taskId: task.id, runId: row.id, status: "succeeded", kind: "code", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli",
      startedAt: minutesAgo(minutes), finishedAt: minutesAgo(minutes - 1), parentJobId: data.parentJobId, repoUrl: data.repoUrl, folderLabel: data.folderLabel, context: data.context ?? {},
    },
  });
  return { task, run: row, job };
}

type Row = { id: string; parentRunId: string | null; parent: { id: string; title: string } | null; childCount: number; project: { id: string; name: string } | null; repo: string | null };
const list = async (query = "take=50") => (await user.inject({ method: "GET", url: `/api/runs?${query}` })).json<{ runs: Row[] }>().runs;

test("each run says which run started it, how many it started, and its project and repository", async () => {
  const project = await h.prisma.project.create({ data: { userId: user.id, name: "App", createdBy: "me" } });
  const repo = await h.prisma.repo.create({ data: { userId: user.id, fullName: "fieldnote/relay", url: "https://github.com/fieldnote/relay" } });
  const lead = await run("Add retries to the API client", 60, { projectId: project.id, repoId: repo.id });
  const build = await run("Builder · Retry wrapper", 50, { parentJobId: lead.job.id, projectId: project.id, repoUrl: "git@github.com:fieldnote/relay.git", context: role("Builder", lead.task.id) });
  const review = await run("Reviewer · Check the wrapper", 40, { parentJobId: lead.job.id, projectId: project.id, context: role("Reviewer", lead.task.id) });
  const loose = await run("Summarise the week", 30, { folderLabel: "/work/notes" });

  const rows = await list();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const leadRow = byId.get(lead.run.id)!;
  assert.deepEqual([leadRow.parentRunId, leadRow.parent, leadRow.childCount], [null, null, 2]);
  assert.deepEqual(leadRow.project, { id: project.id, name: "App" });
  assert.equal(leadRow.repo, "fieldnote/relay", "the task's linked repository");
  const buildRow = byId.get(build.run.id)!;
  assert.deepEqual([buildRow.parentRunId, buildRow.parent, buildRow.childCount], [lead.run.id, { id: lead.run.id, title: "Add retries to the API client" }, 0]);
  assert.equal(buildRow.repo, "fieldnote/relay", "the run's remote, as owner/name");
  assert.equal(byId.get(review.run.id)!.repo, null, "nothing says where it worked");
  assert.deepEqual([byId.get(loose.run.id)!.project, byId.get(loose.run.id)!.repo], [null, "notes"], "a folder's own name");

  // The first page holds only the newest runs: a step there still names its lead, which is on a later page.
  const firstPage = await list("take=1&skip=1");
  assert.equal(firstPage[0]!.id, review.run.id);
  assert.deepEqual(firstPage[0]!.parent, { id: lead.run.id, title: "Add retries to the API client" });

  // The sheet goes both ways: the lead lists its steps in the order they started, each step names its lead.
  const sheet = (await user.inject({ method: "GET", url: `/api/runs/${lead.run.id}` })).json<{ run: { parent: unknown; childCount: number; children: Array<{ id: string; title: string; role: string | null; outcome: string | null }> } }>().run;
  assert.equal(sheet.parent, null);
  assert.equal(sheet.childCount, 2);
  assert.deepEqual(sheet.children.map((child) => [child.id, child.role, child.outcome]), [[build.run.id, "Builder", "success"], [review.run.id, "Reviewer", "success"]]);
  const step = (await user.inject({ method: "GET", url: `/api/runs/${build.run.id}` })).json<{ run: { parent: unknown; children: unknown[] } }>().run;
  assert.deepEqual(step.parent, { id: lead.run.id, title: "Add retries to the API client" });
  assert.deepEqual(step.children, []);

  // A deleted step is no longer counted or listed; a deleted lead leaves its steps as runs of their own.
  assert.equal((await user.inject({ method: "DELETE", url: `/api/runs/${review.run.id}` })).statusCode, 204);
  assert.equal((await list()).find((row) => row.id === lead.run.id)!.childCount, 1);
  assert.equal((await user.inject({ method: "DELETE", url: `/api/runs/${lead.run.id}` })).statusCode, 204);
  const orphan = (await list()).find((row) => row.id === build.run.id)!;
  assert.deepEqual([orphan.parentRunId, orphan.parent], [null, null]);

  // A project in Trash groups nothing.
  await h.prisma.project.update({ where: { id: project.id }, data: { deletedAt: new Date() } });
  assert.equal((await list()).find((row) => row.id === build.run.id)!.project, null);
});

test("Recent runs as a tree pages by the runs nothing listed started, each with every run it started, wherever they fall in time", async () => {
  const other = await h.asUser();
  const make = async (title: string, minutes: number, parentJobId?: string) => {
    const task = await h.prisma.task.create({ data: { userId: other.id, title, createdBy: "me" } });
    const row = await h.prisma.run.create({ data: { userId: other.id, taskId: task.id, worker: "workspace", outcome: "success", startedAt: minutesAgo(minutes) } });
    const job = await h.prisma.workspaceJob.create({ data: { userId: other.id, taskId: task.id, runId: row.id, status: "succeeded", kind: "code", executionMode: "native", model: "m", provider: "copilot-cli", parentJobId } });
    return { run: row, job };
  };
  const lead = await make("Lead", 90);
  const builder = await make("Builder · Wrapper", 10, lead.job.id);
  const nested = await make("Builder's helper", 5, builder.job.id);
  const newer = await make("A run of its own", 30);
  const newest = await make("The newest run", 1);
  const page = async (query: string) => (await other.inject({ method: "GET", url: `/api/runs?tree=1&${query}` })).json<{ total: number; tops: number; runs: Row[] }>();

  // The lead's steps started after two other runs, yet the second page brings them with their lead, and only there.
  const first = await page("take=2");
  assert.deepEqual([first.total, first.tops], [3, 2]);
  assert.deepEqual(first.runs.map((row) => row.id), [newest.run.id, newer.run.id]);
  const second = await page("take=2&skip=2");
  assert.equal(second.tops, 1);
  assert.deepEqual(second.runs.map((row) => row.id), [lead.run.id, builder.run.id, nested.run.id]);
  assert.equal(second.runs[2]!.parentRunId, builder.run.id);

  // A deleted lead leaves its step a run of its own, on the page its time puts it.
  assert.equal((await other.inject({ method: "DELETE", url: `/api/runs/${lead.run.id}` })).statusCode, 204);
  const after = await page("take=10");
  assert.deepEqual([after.total, after.tops], [3, 3]);
  assert.deepEqual(after.runs.map((row) => row.id), [newest.run.id, builder.run.id, newer.run.id, nested.run.id]);

  // Without tree a page is of every run, as before.
  const flat = (await other.inject({ method: "GET", url: "/api/runs?take=2" })).json<{ total: number; tops?: number; runs: Row[] }>();
  assert.deepEqual([flat.total, flat.tops, flat.runs.map((row) => row.id)], [4, undefined, [newest.run.id, nested.run.id]]);
});

test("another account's runs are never a parent or a child", async () => {
  const other = await h.asUser();
  const theirTask = await h.prisma.task.create({ data: { userId: other.id, title: "Their lead", createdBy: "me" } });
  const theirRun = await h.prisma.run.create({ data: { userId: other.id, taskId: theirTask.id, worker: "workspace", startedAt: minutesAgo(20) } });
  const theirJob = await h.prisma.workspaceJob.create({ data: { userId: other.id, taskId: theirTask.id, runId: theirRun.id, status: "succeeded", kind: "code", executionMode: "native", model: "m", provider: "copilot-cli" } });
  const mine = await run("Mine", 10, { parentJobId: theirJob.id });
  const row = (await list()).find((item) => item.id === mine.run.id)!;
  assert.deepEqual([row.parentRunId, row.parent], [null, null]);
  const theirs = (await other.inject({ method: "GET", url: `/api/runs/${theirRun.id}` })).json<{ run: { childCount: number; children: unknown[] } }>().run;
  assert.deepEqual([theirs.childCount, theirs.children], [0, []]);
});

test("a repository's short name comes from the task, the remote, the cloud or the folder", () => {
  assert.equal(repoName({ taskRepo: "acme/app", repoUrl: "https://github.com/other/thing" }), "acme/app");
  assert.equal(repoName({ repoUrl: "https://github.com/acme/app.git" }), "acme/app");
  assert.equal(repoName({ repoUrl: "git@gitlab.com:group/sub/app.git" }), "sub/app");
  assert.equal(repoName({ repoUrl: "https://dev.azure.com/acme/project/_git/app/" }), "project/app");
  assert.equal(repoName({ cloudRepo: "acme/site" }), "acme/site");
  assert.equal(repoName({ folder: "C:\\Users\\mira\\code\\relay" }), "relay");
  assert.equal(repoName({ folder: "/work/app/" }), "app");
  assert.equal(repoName({}), null);
});
