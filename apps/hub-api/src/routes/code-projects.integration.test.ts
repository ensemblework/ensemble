/**
 * The Agents sidebar's projects (routes/code-projects.ts) against an in-memory database: a project made
 * there is an Ensemble project, a thread can be in one, the sidebar lists only projects made, picked or
 * used there, and a thread stays off the project's tasks on the Projects page.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());

type Listed = { id: string; name: string; folder: string | null; deviceId: string | null; threads: number };

test("a project made in Agents is an Ensemble project, and a thread in it stays off its tasks", async () => {
  const me = await h.asUser();
  const made = await me.inject({ method: "POST", url: "/api/agent/projects", payload: { name: "Fieldnote web" } });
  assert.equal(made.statusCode, 201);
  const project = made.json().project as Listed;
  assert.equal(project.name, "Fieldnote web");
  assert.equal(project.threads, 0);

  const everywhere = (await me.inject({ method: "GET", url: "/api/projects" })).json().projects as Array<{ id: string; taskCount: number }>;
  assert.equal(everywhere.find((row) => row.id === project.id)?.taskCount, 0);
  const sidebar = (await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects as Listed[];
  assert.deepEqual(sidebar.map((row) => row.id), [project.id]);

  const thread = await me.inject({ method: "POST", url: "/api/agent/threads", payload: { folder: null, title: "Plan the checkout", projectId: project.id } });
  assert.equal(thread.statusCode, 200);
  assert.deepEqual(thread.json().thread.project, { id: project.id, name: "Fieldnote web" });
  const listed = (await me.inject({ method: "GET", url: "/api/agent/threads" })).json().threads as Array<{ id: string; project: { id: string } | null }>;
  assert.equal(listed.find((row) => row.id === thread.json().thread.id)?.project?.id, project.id);

  const after = (await me.inject({ method: "GET", url: "/api/projects" })).json().projects as Array<{ id: string; taskCount: number }>;
  assert.equal(after.find((row) => row.id === project.id)?.taskCount, 0, "a thread is not one of the project's tasks");
  const detail = (await me.inject({ method: "GET", url: `/api/projects/${project.id}` })).json().project as { tasks: unknown[] };
  assert.equal(detail.tasks.length, 0);
  const counted = (await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects as Listed[];
  assert.equal(counted[0]?.threads, 1);
});

test("the sidebar lists projects picked there or with threads, never the rest", async () => {
  const me = await h.asUser();
  const make = async (name: string) => (await me.inject({ method: "POST", url: "/api/projects", payload: { name } })).json().project.id as string;
  const unused = await make("Quarterly plan");
  const used = await make("Billing");
  const picked = await make("Docs site");
  await me.inject({ method: "POST", url: "/api/agent/threads", payload: { folder: "/work/billing", title: "Fix invoices", projectId: used } });
  const pick = await me.inject({ method: "POST", url: "/api/agent/projects", payload: { id: picked, folder: "/work/docs" } });
  assert.equal(pick.statusCode, 200);
  assert.equal((pick.json().project as Listed).folder, "/work/docs");

  const ids = ((await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects as Listed[]).map((row) => row.id);
  assert.deepEqual(new Set(ids), new Set([used, picked]));
  assert.ok(!ids.includes(unused));

  const moved = await me.inject({ method: "PATCH", url: `/api/agent/projects/${used}`, payload: { folder: "/work/billing-v2" } });
  assert.equal((moved.json().project as Listed).folder, "/work/billing-v2");
  const cleared = await me.inject({ method: "PATCH", url: `/api/agent/projects/${used}`, payload: { folder: null } });
  assert.equal((cleared.json().project as Listed).folder, null);

  // Off the sidebar: a project with threads still shows, one without them goes. The Ensemble projects stay.
  await me.inject({ method: "DELETE", url: `/api/agent/projects/${used}` });
  await me.inject({ method: "DELETE", url: `/api/agent/projects/${picked}` });
  const left = ((await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects as Listed[]).map((row) => row.id);
  assert.deepEqual(left, [used]);
  const still = ((await me.inject({ method: "GET", url: "/api/projects" })).json().projects as Array<{ id: string }>).map((row) => row.id);
  assert.ok(still.includes(picked));

  // A project in Trash leaves the sidebar, and its threads go to the Bin with it.
  await me.inject({ method: "DELETE", url: `/api/projects/${used}` });
  assert.deepEqual((await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects, []);
  assert.deepEqual((await me.inject({ method: "GET", url: "/api/agent/threads" })).json().threads, []);
});

test("deleting a project takes its threads and their teams to the Bin, and Undo or a restore brings them back", async () => {
  const me = await h.asUser();
  const make = async (name: string) => (await me.inject({ method: "POST", url: "/api/projects", payload: { name } })).json().project.id as string;
  const billing = await make("Billing");
  const docs = await make("Docs");
  const thread = async (title: string, projectId: string | null) => (await me.inject({ method: "POST", url: "/api/agent/threads", payload: { folder: "/work/billing", title, projectId } })).json().thread.id as string;
  const lead = await thread("Fix invoices", billing);
  const other = await thread("Retry webhooks", billing);
  const elsewhere = await thread("Write the guide", docs);
  const loose = await thread("Look around", null);
  // A role's thread under the lead (roles/team-run.ts): it carries no project of its own.
  const role = await h.prisma.task.create({ data: { userId: me.id, title: "Builder · Fix invoices", owner: "agent", status: "todo", sourceKind: "other", sourceRef: (await h.prisma.task.findUniqueOrThrow({ where: { id: lead } })).sourceRef, createdBy: "agent", parentTaskId: lead }, select: { id: true } });
  // A board task in the project is not a thread: it stays.
  const board = (await me.inject({ method: "POST", url: "/api/tasks", payload: { title: "Send the invoices", projectId: billing } })).json().task.id as string;

  const listed = async () => ((await me.inject({ method: "GET", url: "/api/agent/threads" })).json().threads as Array<{ id: string }>).map((row) => row.id).sort();
  const bin = async () => ((await me.inject({ method: "GET", url: "/api/agent/threads?bin=1" })).json().threads as Array<{ id: string }>).map((row) => row.id).sort();
  const everything = [lead, other, elsewhere, loose, role.id].sort();
  assert.deepEqual(await listed(), everything);

  const deleted = await me.inject({ method: "DELETE", url: `/api/projects/${billing}` });
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.json().threads, 2, "it counts the project's own threads");
  assert.deepEqual(await listed(), [elsewhere, loose].sort());
  assert.deepEqual(await bin(), [lead, other, role.id].sort());
  const project = await h.prisma.project.findUniqueOrThrow({ where: { id: billing } });
  const binned = await h.prisma.task.findMany({ where: { id: { in: [lead, other, role.id] } }, select: { deletedAt: true } });
  assert.ok(binned.every((row) => row.deletedAt?.getTime() === project.deletedAt?.getTime()), "they go at the same moment as the project");
  assert.equal((await h.prisma.task.findUniqueOrThrow({ where: { id: board } })).deletedAt, null);

  // Undo brings the project and its threads back together.
  const undone = await me.inject({ method: "POST", url: "/api/undo", payload: { entryId: deleted.json().undoEntryId } });
  assert.equal(undone.statusCode, 200);
  assert.deepEqual(await listed(), everything);
  assert.deepEqual(await bin(), []);

  // Deleted again and restored from Trash: the threads still in the Bin come back with it; one deleted on its own stays.
  await me.inject({ method: "DELETE", url: `/api/tasks/${other}` });
  const again = await me.inject({ method: "DELETE", url: `/api/projects/${billing}` });
  assert.equal(again.json().threads, 1);
  assert.deepEqual(await bin(), [lead, other, role.id].sort());
  const restored = await me.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "project", id: billing } });
  assert.equal(restored.statusCode, 200);
  assert.deepEqual(await listed(), [lead, elsewhere, loose, role.id].sort());
  assert.deepEqual(await bin(), [other]);
  const back = (await me.inject({ method: "GET", url: "/api/agent/threads" })).json().threads as Array<{ id: string; project: { id: string } | null }>;
  assert.equal(back.find((row) => row.id === lead)?.project?.id, billing);
});

test("another person's project cannot hold a thread or join the sidebar", async () => {
  const me = await h.asUser();
  const other = await h.asUser();
  const theirs = (await other.inject({ method: "POST", url: "/api/projects", payload: { name: "Private" } })).json().project.id as string;
  assert.equal((await me.inject({ method: "POST", url: "/api/agent/threads", payload: { folder: null, title: "Peek", projectId: theirs } })).statusCode, 404);
  assert.equal((await me.inject({ method: "POST", url: "/api/agent/projects", payload: { id: theirs } })).statusCode, 404);
  assert.equal((await me.inject({ method: "PATCH", url: `/api/agent/projects/${theirs}`, payload: { folder: "/tmp" } })).statusCode, 404);
  assert.equal((await me.inject({ method: "POST", url: "/api/agent/projects", payload: {} })).statusCode, 400);
});

test("folders and teams saved at once for several projects all stay", async () => {
  const me = await h.asUser();
  const role = (await me.inject({ method: "POST", url: "/api/roles", payload: { name: "Builder" } })).json().role.id as string;
  const ids = await Promise.all(["Billing", "Docs", "Search", "Mobile"].map(async (name) => (await me.inject({ method: "POST", url: "/api/agent/projects", payload: { name } })).json().project.id as string));
  const team = { on: true, roleIds: [role] };
  const answers = await Promise.all(
    ids.flatMap((id, index) => [
      me.inject({ method: "PATCH", url: `/api/agent/projects/${id}`, payload: { team } }),
      me.inject({ method: "PATCH", url: `/api/agent/projects/${id}`, payload: { folder: `/work/${index}` } }),
    ]),
  );
  assert.deepEqual(answers.map((answer) => answer.statusCode), ids.flatMap(() => [200, 200]));
  const listed = (await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects as Array<Listed & { team: unknown }>;
  for (const [index, id] of ids.entries()) {
    const row = listed.find((item) => item.id === id);
    assert.equal(row?.folder, `/work/${index}`, "the folder stays");
    assert.deepEqual(row?.team, team, "the team stays");
  }
});

test("a team saved after a project leaves the sidebar does not bring it back", async () => {
  const me = await h.asUser();
  const role = (await me.inject({ method: "POST", url: "/api/roles", payload: { name: "Reviewer" } })).json().role.id as string;
  const picked = (await me.inject({ method: "POST", url: "/api/agent/projects", payload: { name: "Docs" } })).json().project.id as string;
  const used = (await me.inject({ method: "POST", url: "/api/projects", payload: { name: "Billing" } })).json().project.id as string;
  await me.inject({ method: "POST", url: "/api/agent/threads", payload: { folder: null, title: "Fix invoices", projectId: used } });
  await me.inject({ method: "DELETE", url: `/api/agent/projects/${picked}` });
  const team = { on: true, roleIds: [role] };

  const late = await me.inject({ method: "PATCH", url: `/api/agent/projects/${picked}`, payload: { team } });
  assert.equal(late.statusCode, 200);
  assert.equal(late.json().project, null);
  const kept = await me.inject({ method: "PATCH", url: `/api/agent/projects/${used}`, payload: { team } });
  assert.deepEqual((kept.json().project as { team: unknown }).team, team, "a project with threads takes its team");

  const listed = (await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects as Listed[];
  assert.deepEqual(listed.map((row) => row.id), [used]);
});

test("a project the assistant moves to Trash takes its threads too, and its restore brings them back", async () => {
  const { restoreOne, softDelete } = await import("../services/records.js");
  const me = await h.asUser();
  const project = (await me.inject({ method: "POST", url: "/api/projects", payload: { name: "Search" } })).json().project.id as string;
  const thread = (await me.inject({ method: "POST", url: "/api/agent/threads", payload: { folder: null, title: "Rank results", projectId: project } })).json().thread.id as string;
  await h.prisma.$transaction((tx) => softDelete(tx, me.id, "project", project, "agent"));
  const gone = await h.prisma.task.findUniqueOrThrow({ where: { id: thread } });
  const trashed = await h.prisma.project.findUniqueOrThrow({ where: { id: project } });
  assert.equal(gone.deletedAt?.getTime(), trashed.deletedAt?.getTime());
  const entry = await h.prisma.undoEntry.findFirstOrThrow({ where: { userId: me.id }, orderBy: { createdAt: "desc" } });
  assert.match(JSON.stringify(entry.ops), new RegExp(thread), "the Undo entry holds the thread");
  await restoreOne(h.prisma, me.id, "project", project);
  assert.equal((await h.prisma.task.findUniqueOrThrow({ where: { id: thread } })).deletedAt, null);
});
