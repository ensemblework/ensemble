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

  // A project in Trash leaves the sidebar, and its threads show by their folder.
  await me.inject({ method: "DELETE", url: `/api/projects/${used}` });
  assert.deepEqual((await me.inject({ method: "GET", url: "/api/agent/projects" })).json().projects, []);
  const threads = (await me.inject({ method: "GET", url: "/api/agent/threads" })).json().threads as Array<{ project: unknown }>;
  assert.ok(threads.every((row) => row.project === null));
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
