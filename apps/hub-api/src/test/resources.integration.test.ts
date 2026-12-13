import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { createHttpHarness, type HttpUser } from "./http.js";
import { MISSING_ID, type HttpMethod } from "../lib/route-inventory.js";
import { resourceRouteCoverage as routeCoverage, type RouteCheck } from "./route-coverage.js";
import { Settings, emptyWorkspace, workspaceSchema } from "@ensemble/shared-types";
import { plotMentionEntities } from "../plots/mentions.js";
import { STARTER_SOURCE } from "@ensemble/block-diagrams";

const harness = await createHttpHarness();
const { commentPageText } = await import("../routes/comments.js");
const a = await harness.asUser();
const b = await harness.asUser();
const covered = new Map<string, Set<RouteCheck>>();
after(async () => {
  try {
    for (const [route, checks] of Object.entries(routeCoverage)) {
      for (const check of checks) assert.ok(covered.get(route)?.has(check), `Unexecuted coverage claim: ${check} ${route}`);
    }
  } finally {
    await harness.close();
  }
});

function pattern(path: string): string {
  return path.split("?")[0]!
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id")
    .replace(/^\/api\/pages\/[^/]+\/:id\//, "/api/pages/:kind/:id/")
    .replace(/^\/api\/preferences\/[^/]+$/, "/api/preferences/:key")
    .replace(/^\/api\/layouts\/[^/]+/, "/api/layouts/:surface");
}

function track(method: HttpMethod, url: string, category: RouteCheck): void {
  const key = `${method} ${pattern(url)}`;
  const checks = covered.get(key) ?? new Set<RouteCheck>();
  checks.add(category);
  covered.set(key, checks);
}

async function check(user: HttpUser, method: HttpMethod, url: string, expected: number, category: RouteCheck, payload?: unknown, internal = false) {
  const options: InjectOptions = { method, url, ...(payload === undefined ? {} : { payload: JSON.stringify(payload), headers: { "content-type": "application/json" } }) };
  const response = internal ? await harness.internal(user, options) : await user.inject(options);
  assert.equal(response.statusCode, expected, `${category} ${method} ${url}: ${response.body}`);
  track(method, url, category);
  return response.body ? (String(response.headers["content-type"]).includes("json") ? response.json() : response.body) : null;
}

async function created(path: string, field: string, body?: unknown): Promise<string> {
  const response = await check(a, "POST", path, 201, "happy-path", body);
  assert.equal(typeof response[field].id, "string");
  return response[field].id;
}

async function hidden(method: HttpMethod, path: string, body?: unknown, internal = false) {
  await check(b, method, path, 404, "isolation", body, internal);
  await check(a, method, path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, MISSING_ID), 404, "unknown-id", body, internal);
}

test("task CRUD, page, board and nested histories are private and preserve owner writes", async () => {
  const id = await created("/api/tasks", "task", { title: "Private task" });
  assert.equal((await check(a, "GET", `/api/tasks/${id}`, 200, "happy-path")).task.title, "Private task");
  assert.ok((await check(a, "GET", "/api/tasks", 200, "happy-path")).tasks.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/tasks", 200, "isolation")).tasks.some((row: { id: string }) => row.id === id));
  await hidden("GET", `/api/tasks/${id}`);
  await hidden("PATCH", `/api/tasks/${id}`, { title: "Stolen" });
  assert.equal((await check(a, "PATCH", `/api/tasks/${id}`, 200, "happy-path", { title: "Changed" })).task.title, "Changed");
  const page = { revision: 0, content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Private notes" }] }] } };
  await hidden("GET", `/api/tasks/${id}/page`);
  await hidden("PUT", `/api/tasks/${id}/page`, page);
  assert.equal((await check(a, "GET", `/api/tasks/${id}/page`, 200, "happy-path")).taskId, id);
  assert.equal((await check(a, "PUT", `/api/tasks/${id}/page`, 200, "happy-path", page)).revision, 1);
  await check(a, "PUT", `/api/tasks/${id}/page`, 400, "invalid-input", { revision: "bad", content: [] });
  await hidden("POST", `/api/tasks/${id}/move`, { status: "todo" });
  assert.equal((await check(a, "POST", `/api/tasks/${id}/move`, 200, "happy-path", { status: "todo" })).task.status, "todo");
  await check(a, "POST", `/api/tasks/${id}/move`, 400, "invalid-input", { status: "bogus" });
  for (const suffix of ["transitions", "runs"]) {
    await hidden("GET", `/api/tasks/${id}/${suffix}`);
    const history = await check(a, "GET", `/api/tasks/${id}/${suffix}`, 200, "happy-path");
    assert.ok(Array.isArray(history[suffix]));
  }
  await check(a, "POST", "/api/tasks", 400, "invalid-input", { title: 42 });
  await check(a, "PATCH", `/api/tasks/${id}`, 400, "invalid-input", { priority: "invalid" });
  await hidden("DELETE", `/api/tasks/${id}`);
  await check(a, "DELETE", `/api/tasks/${id}`, 200, "happy-path");
  await check(a, "GET", `/api/tasks/${id}`, 404, "unknown-id");
});

test("live page editing: joining, steps, catching up and flushing stay inside the page's space", async () => {
  const pageId = await created("/api/pages", "page");
  const taskId = await created("/api/tasks", "task", { title: "Live task", notes: "Notes" });
  for (const path of [`/api/pages/${pageId}/collab`, `/api/tasks/${taskId}/page/collab`]) {
    const joined = await check(a, "GET", path, 200, "happy-path");
    assert.equal(joined.version, 0);
    await hidden("GET", path);
    await hidden("GET", `${path}?epoch=${joined.epoch}&version=0`);
    await check(a, "GET", `${path}?epoch=${joined.epoch}&version=-1`, 400, "invalid-input");
    const steps = [{ stepType: "replace", from: 1, to: 1, slice: { content: [{ type: "text", text: "Hi " }] } }];
    const body = { epoch: joined.epoch, version: 0, clientID: joined.clientID, token: joined.token, steps };
    await hidden("POST", path, body);
    const posted = await check(a, "POST", path, 200, "happy-path", { ...body, flush: true });
    // A task page never saved starts from the task's notes, whose block gets its id from the server.
    const named = path.includes("/tasks/") ? ["server"] : [];
    assert.equal(posted.version, 1 + named.length);
    assert.equal(typeof posted.revision, "number");
    assert.deepEqual((await check(a, "GET", `${path}?epoch=${joined.epoch}&version=0`, 200, "happy-path")).clientIDs, [joined.clientID, ...named]);
    await check(a, "POST", path, 400, "invalid-input", { ...body, version: "bad" });
    await check(a, "POST", path, 400, "invalid-input", { ...body, version: posted.version, steps: [{ stepType: "replace", from: 999, to: 999 }] });
  }
  assert.match(JSON.stringify((await check(a, "GET", `/api/pages/${pageId}`, 200, "happy-path")).content), /Hi /);
  assert.match(JSON.stringify((await check(a, "GET", `/api/tasks/${taskId}/page`, 200, "happy-path")).content), /Hi Notes/);
});

test("page/task conversion keeps the document, mentions, discussions, and diagram links", async () => {
  const id = await created("/api/pages", "page");
  await check(a, "PATCH", `/api/pages/${id}`, 200, "happy-path", { title: "Research note" });
  const content = { type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "Private page content" }, { type: "mention", attrs: { kind: "dataset", id: "data-id", label: "epochs.csv" } }, { type: "mention", attrs: { kind: "dataset", id: "data-id", label: "epochs.csv" } }] },
    { type: "ensembleReply", attrs: { threadId: "thread", pageKind: "page", pageId: id, prompt: "Explain" } },
  ] };
  const saved = await check(a, "PUT", `/api/pages/${id}`, 200, "happy-path", { revision: 1, content });
  const working = await harness.prisma.pageDiscussion.create({ data: {
    userId: a.id, pageKind: "page", pageId: id, sourceKind: "page", sourceId: id,
    kind: "ensemble", authorKind: "ensemble", body: { text: "Working" }, status: "streaming",
  } });
  await check(a, "POST", `/api/pages/page/${id}/convert`, 409, "invalid-input", { revision: saved.revision });
  await harness.prisma.pageDiscussion.update({ where: { id: working.id }, data: { status: "open" } });
  const comment = (await check(a, "POST", `/api/pages/page/${id}/comments`, 201, "happy-path", { body: { text: "Keep this comment" } })).comment;
  const diagramId = await created("/api/diagrams", "diagram");
  await check(a, "PUT", "/api/diagrams/links", 200, "happy-path", { targetKind: "page", targetId: id, diagramIds: [diagramId] });
  await hidden("POST", `/api/pages/page/${id}/convert`, { revision: saved.revision });
  await check(a, "POST", `/api/pages/page/${id}/convert`, 400, "invalid-input", { revision: "wrong" });
  await check(a, "POST", `/api/pages/page/${id}/convert`, 409, "invalid-input", { revision: 0 });
  const converted = await check(a, "POST", `/api/pages/page/${id}/convert`, 200, "happy-path", { revision: saved.revision });
  const task = (await check(a, "GET", `/api/tasks/${converted.id}`, 200, "happy-path")).task;
  assert.equal(task.title, "Research note");
  assert.equal(task.status, "todo");
  const linked = await check(a, "GET", `/api/tasks/${task.id}/page`, 200, "happy-path");
  assert.equal(linked.content.content[1].attrs.pageKind, "task");
  assert.equal(linked.content.content[1].attrs.pageId, task.id);
  assert.equal(linked.mentions[0].kind, "dataset");
  assert.equal(linked.mentions.length, 1);
  assert.equal((await harness.prisma.pageDiscussion.findUniqueOrThrow({ where: { id: comment.id } })).pageId, task.id);
  assert.equal(await harness.prisma.diagramLink.count({ where: { userId: a.id, targetKind: "task", targetId: task.id, diagramId } }), 1);
  const run = await harness.prisma.run.create({ data: { userId: a.id, taskId: task.id, worker: "fixture" } });
  await check(a, "POST", `/api/pages/task/${task.id}/convert`, 409, "invalid-input", { revision: linked.revision });
  await harness.prisma.run.update({ where: { id: run.id }, data: { endedAt: new Date(), outcome: "success" } });
  await hidden("POST", `/api/pages/task/${task.id}/convert`, { revision: linked.revision });
  const back = await check(a, "POST", `/api/pages/task/${task.id}/convert`, 200, "happy-path", { revision: linked.revision });
  assert.equal(back.id, id);
  const note = await check(a, "GET", `/api/pages/${id}`, 200, "happy-path");
  assert.equal(note.content.content[0].content[0].text, "Private page content");
  assert.equal(note.content.content[1].attrs.pageKind, "page");
  assert.equal(note.content.content[1].attrs.pageId, id);
  assert.equal((await harness.prisma.pageDiscussion.findUniqueOrThrow({ where: { id: comment.id } })).taskId, null);
  assert.equal(await harness.prisma.diagramLink.count({ where: { userId: a.id, targetKind: "page", targetId: id, diagramId } }), 1);
  assert.equal((await harness.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).deletedAt !== null, true);
  assert.match(await commentPageText(harness.prisma, a.id, "page", id), /Research note[\s\S]*Private page content[\s\S]*@epochs.csv/);
  assert.match(await commentPageText(harness.prisma, a.id, "page", id), /dataset:data-id/);
  const live = { type: "doc" as const, content: [{ type: "paragraph", content: [{ type: "text", text: "Unsaved newest text" }] }] };
  assert.match(await commentPageText(harness.prisma, a.id, "page", id, live), /Unsaved newest text/);
  assert.doesNotMatch(await commentPageText(harness.prisma, a.id, "page", id, live), /Private page content/);
  assert.equal(await commentPageText(harness.prisma, b.id, "page", id), "");
});

test("plot spaces retain their tiles, stay independently addressable, and reject foreign data", async () => {
  const datasetId = await created("/api/plots/datasets", "dataset", { filename: "epochs.csv", text: "epoch,accuracy\n1,0.7\n2,0.8" });
  const config = workspaceSchema.parse({ kind: "workspace", datasetIds: [datasetId], tiles: [{ id: "accuracy", title: "Accuracy", chart: "line" }] });
  const first = await created("/api/plots", "plot", { title: "Training", config });
  const second = await created("/api/plots", "plot", { title: "Ablation", config: emptyWorkspace() });
  const read = await check(a, "GET", `/api/plots/${first}`, 200, "happy-path");
  assert.equal(read.plot.config.kind, "workspace");
  assert.equal(read.plot.config.tiles[0].title, "Accuracy");
  const space = await check(a, "GET", `/api/plots/workspace?id=${first}`, 200, "happy-path");
  assert.equal(space.workspace.id, first);
  await check(a, "PUT", "/api/plots/workspace", 200, "happy-path", { id: second, config: emptyWorkspace(), title: "Renamed space" });
  assert.equal((await check(a, "GET", `/api/plots/workspace?id=${first}`, 200, "happy-path")).workspace.title, "Training");
  assert.equal((await b.inject({ method: "GET", url: `/api/plots/workspace?id=${first}` })).statusCode, 404);
  const foreign = (await check(b, "POST", "/api/plots/datasets", 201, "happy-path", { text: "epoch,accuracy\n1,0.5" })).dataset.id;
  // Another account's table never stays in a space: it is dropped on save (liveDatasets), as a deleted one is.
  const bad = { ...emptyWorkspace(), datasetIds: [foreign] };
  const posted = await a.inject({ method: "POST", url: "/api/plots", payload: { config: bad } });
  assert.equal(posted.statusCode, 201, posted.body);
  assert.deepEqual(posted.json().plot.config.datasetIds, []);
  const mixed = { ...config, datasetIds: [datasetId, foreign] };
  const put = await a.inject({ method: "PUT", url: "/api/plots/workspace", payload: { id: first, config: mixed } });
  assert.equal(put.statusCode, 200, put.body);
  assert.deepEqual(put.json().workspace.config.datasetIds, [datasetId]);
  const entities = await check(a, "GET", "/api/entities", 200, "happy-path");
  assert.ok(entities.entities.some((row: { kind: string; id: string }) => row.kind === "dataset" && row.id === datasetId));
  assert.ok(entities.entities.some((row: { kind: string; id: string }) => row.kind === "plot" && row.id === `${first}/accuracy`));
  assert.ok(!entities.entities.some((row: { id: string }) => row.id === foreign));
  const projected = plotMentionEntities([{ id: first, title: "Training", config }], [{ id: datasetId, name: "epochs.csv", format: "csv" }]);
  assert.equal(projected[0]?.kind, "plot");
  assert.ok(projected[0] && "isSpace" in projected[0] && projected[0].isSpace);
  assert.equal(projected[1]?.parentId, first);
  const { getTool } = await import("../assistant/registry.js");
  const readPlot = getTool("hub_get_plot")!;
  const ctx = { app: harness.app, prisma: harness.prisma, userId: a.id, actor: "agent" as const, settings: Settings.parse({}) };
  const tile = await readPlot.run(ctx, { plotId: first, tileId: "accuracy" });
  assert.deepEqual(tile.data, { id: first, title: "Training", datasetIds: [datasetId], config });
  await assert.rejects(readPlot.run({ ...ctx, userId: b.id }, { plotId: first }), /not on your account/);
  await assert.rejects(readPlot.run(ctx, { plotId: first, tileId: "missing" }), /not in this plot space/);
});

test("an inline request reads live page context and creates actual diagrams and plots under preview policy", async () => {
  const person = await harness.asUser();
  await harness.prisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: new Date() } });
  const page = (await person.inject({ method: "POST", url: "/api/pages" })).json().page;
  const dataset = (await person.inject({ method: "POST", url: "/api/plots/datasets", payload: { filename: "epochs.csv", text: "epoch,accuracy\n1,0.7\n2,0.8" } })).json().dataset;
  const settings = await person.inject({ method: "PATCH", url: "/api/settings", payload: {
    assistant: { defaultTier: "medium", writePolicy: "preview" },
    models: { medium: { provider: "google", model: "gemini-2.5-flash" } },
  } });
  assert.equal(settings.statusCode, 200, settings.body);
  const { setCredentialResolverForTests } = await import("../runtime/credentials.js");
  const { setRuntimeFetchForTests } = await import("../runtime/models.js");
  const { setRuntimeSleepForTests, resetBuckets } = await import("../runtime/pace.js");
  const previous = process.env.ENSEMBLE_INPROCESS_RUNTIME;
  process.env.ENSEMBLE_INPROCESS_RUNTIME = "1";
  setCredentialResolverForTests(async (_id, provider) => ({ provider, secret: "inline-test-key", baseUrl: null, source: "you" }));
  setRuntimeSleepForTests(async () => undefined);
  resetBuckets();
  let turns = 0;
  const prompts: string[] = [];
  setRuntimeFetchForTests(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    prompts.push(JSON.stringify(body.messages));
    const calls = turns === 0 ? [
      { name: "hub_get_dataset", arguments: JSON.stringify({ datasetId: dataset.id }) },
      { name: "hub_validate_diagram", arguments: JSON.stringify({ text: STARTER_SOURCE }) },
    ] : turns === 1 ? [
      { name: "hub_create_plot", arguments: JSON.stringify({ title: "Epoch accuracy", datasetId: dataset.id, config: { chart: "line", x: "epoch", series: [{ y: "accuracy", axis: "left" }] } }) },
      { name: "hub_create_diagram", arguments: JSON.stringify({ title: "Requested diagram", text: STARTER_SOURCE, links: [{ kind: "page", id: page.id }] }) },
    ] : [];
    turns += 1;
    const message = { role: "assistant", content: calls.length ? "" : "Created the requested artifacts.", ...(calls.length ? { tool_calls: calls.map((call, index) => ({ index, id: `inline-${turns}-${index}`, type: "function", function: call })) } : {}) };
    const result = { model: "gemini-2.5-flash", choices: [{ index: 0, ...(body.stream ? { delta: message } : { message }), finish_reason: calls.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
    return new Response(body.stream ? `data: ${JSON.stringify(result)}\n\ndata: [DONE]\n\n` : JSON.stringify(result), { headers: { "content-type": body.stream ? "text/event-stream" : "application/json" } });
  });
  try {
    const response = await person.inject({ method: "POST", url: `/api/pages/page/${page.id}/ensemble`, payload: {
      prompt: "Create a diagram and plot epoch vs accuracy from @epochs.csv",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Latest unsaved page context" }] }] },
      mentions: [{ kind: "dataset", id: dataset.id, label: "epochs.csv" }],
    } });
    assert.equal(response.statusCode, 200, response.body);
    assert.doesNotMatch(response.body, /event: error/);
    assert.ok(prompts.some((prompt) => prompt.includes("Latest unsaved page context") && prompt.includes(dataset.id)));
    assert.equal(await harness.prisma.plot.count({ where: { userId: person.id, title: "Epoch accuracy" } }), 1);
    assert.equal(await harness.prisma.blockDiagram.count({ where: { userId: person.id, title: "Requested diagram" } }), 1);
    const answer = await harness.prisma.pageDiscussion.findFirstOrThrow({ where: { userId: person.id, pageKind: "page", pageId: page.id, authorKind: "ensemble" } });
    const calls = answer.toolCalls as Array<{ name: string; state: string; href?: string }>;
    assert.equal(calls.filter((call) => call.name.startsWith("hub_create_") && call.state === "ok" && call.href).length, 2);
    assert.equal(await harness.prisma.diagramLink.count({ where: { userId: person.id, targetKind: "page", targetId: page.id } }), 1);
  } finally {
    if (previous === undefined) delete process.env.ENSEMBLE_INPROCESS_RUNTIME;
    else process.env.ENSEMBLE_INPROCESS_RUNTIME = previous;
    setRuntimeFetchForTests(null);
    setCredentialResolverForTests(null);
    setRuntimeSleepForTests(null);
    resetBuckets();
  }
});

test("projects, people and repos reject foreign reads/writes and preserve CRUD", async () => {
  const families = [
    { path: "/api/projects", field: "project", body: { name: "Private project" }, patch: { summary: "updated" }, bad: { name: 4 }, read: true },
    { path: "/api/people", field: "person", body: { name: "Private person" }, patch: { role: "updated" }, bad: { name: 4 }, read: false },
    { path: "/api/repos", field: "repo", body: { fullName: "fictional/private" }, patch: { description: "updated" }, bad: { fullName: false, tracked: "wrong" }, read: false },
  ];
  for (const family of families) {
    const id = await created(family.path, family.field, family.body);
    const listKey = family.path.slice("/api/".length);
    assert.ok((await check(a, "GET", family.path, 200, "happy-path"))[listKey].some((row: { id: string }) => row.id === id));
    assert.ok(!(await check(b, "GET", family.path, 200, "isolation"))[listKey].some((row: { id: string }) => row.id === id));
    if (family.read) {
      await hidden("GET", `${family.path}/${id}`);
      assert.equal((await check(a, "GET", `${family.path}/${id}`, 200, "happy-path"))[family.field].id, id);
    }
    await hidden("PATCH", `${family.path}/${id}`, family.patch);
    await check(a, "PATCH", `${family.path}/${id}`, 200, "happy-path", family.patch);
    await check(a, "PATCH", `${family.path}/${id}`, 400, "invalid-input", family.path === "/api/repos" ? { tracked: "wrong" } : { name: 4 });
    await check(a, "POST", family.path, 400, "invalid-input", family.bad);
    await hidden("DELETE", `${family.path}/${id}`);
    // A project or person goes to Trash and answers with its Undo entry; a repo answers with what it removed.
    const removed = await check(a, "DELETE", `${family.path}/${id}`, 200, "happy-path");
    if (family.path !== "/api/repos") assert.equal(typeof removed.undoEntryId, "string");
  }
});

test("linked writes cannot cross user boundaries or silently ignore missing neighbors", async () => {
  const ownProject = await created("/api/projects", "project", { name: "Relations" });
  const foreignProject = (await check(b, "POST", "/api/projects", 201, "happy-path", { name: "Foreign" })).project.id;
  const foreignPerson = (await check(b, "POST", "/api/people", 201, "happy-path", { name: "Foreign" })).person.id;
  const foreignRepo = (await check(b, "POST", "/api/repos", 201, "happy-path", { fullName: "fictional/foreign" })).repo.id;
  const foreignTask = (await check(b, "POST", "/api/tasks", 201, "happy-path", { title: "Foreign" })).task.id;
  const foreignSkill = (await check(b, "POST", "/api/skills", 201, "happy-path", { name: "Foreign" })).skill.id;
  const foreignDeliverable = (await check(b, "POST", "/api/deliverables", 201, "happy-path", { title: "Foreign", projectId: foreignProject })).deliverable.id;
  const ownTask = await created("/api/tasks", "task", { title: "Relations" });
  for (const [key, id] of [["projectId", foreignProject], ["repoId", foreignRepo], ["deliverableId", foreignDeliverable], ["people", [foreignPerson]]] as const) {
    if (key === "projectId" || key === "people") await check(a, "POST", "/api/tasks", 404, "relation-isolation", { title: "Illegal", [key]: id });
    await check(a, "PATCH", `/api/tasks/${ownTask}`, 404, "relation-isolation", { [key]: id });
  }
  await check(a, "PATCH", `/api/tasks/${ownTask}`, 404, "relation-isolation", { skillIds: [foreignSkill] });
  await check(a, "PATCH", `/api/tasks/${ownTask}`, 404, "relation-isolation", { skillIds: [MISSING_ID] });
  for (const key of ["beforeId", "afterId"]) {
    await check(a, "POST", `/api/tasks/${ownTask}/move`, 404, "relation-isolation", { status: "todo", [key]: foreignTask });
    await check(a, "POST", `/api/tasks/${ownTask}/move`, 404, "relation-isolation", { status: "todo", [key]: MISSING_ID });
  }
  for (const body of [{ personIds: [foreignPerson] }, { repoIds: [foreignRepo] }, { personIds: [MISSING_ID] }]) {
    await check(a, "PATCH", `/api/projects/${ownProject}`, 404, "relation-isolation", body);
  }
  assert.equal(await harness.prisma.projectPerson.count({ where: { projectId: ownProject } }), 0);
  assert.equal(await harness.prisma.projectRepo.count({ where: { projectId: ownProject } }), 0);
  await check(a, "POST", "/api/deliverables", 404, "relation-isolation", { title: "Illegal", projectId: foreignProject });
  await check(a, "POST", "/api/deliverables", 404, "relation-isolation", { title: "Missing", projectId: MISSING_ID });
});

test("projects start untitled like pages, names may repeat, the page body saves as Markdown, and meeting notes link to owned projects only", async () => {
  const first = await check(a, "POST", "/api/projects", 201, "happy-path", {});
  const second = await check(a, "POST", "/api/projects", 201, "happy-path", {});
  assert.equal(first.project.name, "Untitled project");
  assert.equal(second.project.name, "Untitled project");
  assert.notEqual(first.project.id, second.project.id);
  const id = first.project.id as string;
  const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Ship by Friday" }] }] };
  await check(a, "PATCH", `/api/projects/${id}`, 200, "happy-path", { content });
  const detail = (await check(a, "GET", `/api/projects/${id}`, 200, "happy-path")).project;
  assert.match(detail.notes, /Ship by Friday/);
  assert.equal(detail.content.content[0].type, "paragraph");
  // An agent's notes (hub_update_project sends only notes) replace the page the person sees too.
  await check(a, "PATCH", `/api/projects/${id}`, 200, "happy-path", { notes: "## Plan\n- Ship by Friday\n- Review on Monday" });
  const rewritten = (await check(a, "GET", `/api/projects/${id}`, 200, "happy-path")).project;
  assert.equal(rewritten.notes, "## Plan\n- Ship by Friday\n- Review on Monday");
  assert.deepEqual(rewritten.content.content.map((node: { type: string }) => node.type), ["heading", "bulletList"]);
  const meeting = (await check(a, "POST", "/api/meetings/sessions", 201, "happy-path", { title: "Kickoff", projectId: id })).session;
  assert.equal(meeting.projectId, id);
  assert.deepEqual((await check(a, "GET", `/api/projects/${id}`, 200, "happy-path")).project.meetingSessions.map((row: { id: string }) => row.id), [meeting.id]);
  const foreign = (await check(b, "POST", "/api/projects", 201, "happy-path", { name: "Foreign" })).project.id;
  await check(a, "PATCH", `/api/meetings/sessions/${meeting.id}`, 404, "relation-isolation", { projectId: foreign });
  await check(a, "POST", "/api/meetings/sessions", 404, "relation-isolation", { title: "Stolen", projectId: foreign });
  assert.equal((await check(a, "PATCH", `/api/meetings/sessions/${meeting.id}`, 200, "happy-path", { projectId: null })).session.projectId, null);
});

test("deliverables and reminders have isolated CRUD, and invalid dates are 400", async () => {
  const projectId = await created("/api/projects", "project", { name: "Delivery" });
  const id = await created("/api/deliverables", "deliverable", { title: "Private deliverable", projectId, due: "2030-01-01" });
  assert.ok((await check(a, "GET", "/api/deliverables", 200, "happy-path")).deliverables.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/deliverables", 200, "isolation")).deliverables.some((row: { id: string }) => row.id === id));
  await hidden("PATCH", `/api/deliverables/${id}`, { notes: "stolen" });
  assert.equal((await check(a, "PATCH", `/api/deliverables/${id}`, 200, "happy-path", { notes: "updated" })).deliverable.notes, "updated");
  await check(a, "PATCH", `/api/deliverables/${id}`, 400, "invalid-input", { due: "not-a-date" });
  await check(a, "POST", "/api/deliverables", 400, "invalid-input", { title: "bad", projectId, due: "bad" });
  await hidden("DELETE", `/api/deliverables/${id}`);
  await check(a, "DELETE", `/api/deliverables/${id}`, 200, "happy-path");
  const reminder = await created("/api/reminders", "reminder", { title: "Private reminder", dueDate: "2030-01-01", timeZone: "UTC" });
  assert.ok((await check(a, "GET", "/api/reminders", 200, "happy-path")).reminders.some((row: { id: string }) => row.id === reminder));
  assert.ok(!(await check(b, "GET", "/api/reminders", 200, "isolation")).reminders.some((row: { id: string }) => row.id === reminder));
  await hidden("POST", `/api/reminders/${reminder}/dismiss`);
  await check(a, "POST", `/api/reminders/${reminder}/dismiss`, 204, "happy-path");
  await check(a, "POST", "/api/reminders", 400, "invalid-input", { title: "bad", dueDate: "not-a-date" });
  await hidden("DELETE", `/api/reminders/${reminder}`);
  await check(a, "DELETE", `/api/reminders/${reminder}`, 200, "happy-path");
  await check(a, "GET", "/api/calendar?from=bad&to=worse", 400, "invalid-input");
  await check(a, "GET", "/api/calendar?from=2030-01-02&to=2030-01-01", 400, "invalid-input");
  assert.ok(Array.isArray((await check(a, "GET", "/api/calendar?from=2030-01-01&to=2030-02-01", 200, "happy-path")).events));
});

test("comments are scoped to both the author and an owned page; no model call is needed", async () => {
  const task = await created("/api/tasks", "task", { title: "Comment page" });
  const project = await created("/api/projects", "project", { name: "Comment project" });
  const comment = await created(`/api/pages/task/${task}/comments`, "comment", { body: { text: "private" } });
  assert.equal((await check(a, "GET", `/api/pages/task/${task}/comments`, 200, "happy-path")).comments[0].id, comment);
  for (const [kind, id] of [["task", task], ["project", project]]) {
    await hidden("GET", `/api/pages/${kind}/${id}/comments`);
    await hidden("POST", `/api/pages/${kind}/${id}/comments`, { body: { text: "stolen" } });
    await hidden("POST", `/api/pages/${kind}/${id}/ensemble`, { prompt: "stolen" });
    await check(b, "POST", `/api/pages/${kind}/${id}/comments`, 404, "relation-isolation", { body: { text: "stolen" } });
    await check(b, "POST", `/api/pages/${kind}/${id}/ensemble`, 404, "relation-isolation", { prompt: "stolen" });
  }
  const secondTask = await created("/api/tasks", "task", { title: "Other comment page" });
  await check(a, "POST", `/api/pages/task/${secondTask}/ensemble`, 404, "relation-isolation", { prompt: "wrong parent", parentId: comment });
  await check(a, "GET", `/api/pages/unsupported/${task}/comments`, 400, "invalid-input");
  await check(a, "POST", `/api/pages/task/${task}/comments`, 400, "invalid-input", { body: 12 });
  await check(a, "POST", `/api/pages/task/${task}/ensemble`, 400, "invalid-input", { prompt: 12 });
  await hidden("PATCH", `/api/comments/${comment}`, { body: { text: "stolen" } });
  assert.equal((await check(a, "PATCH", `/api/comments/${comment}`, 200, "happy-path", { body: { text: "updated" } })).comment.body.text, "updated");
  await check(a, "PATCH", `/api/comments/${comment}`, 400, "invalid-input", { status: "bogus" });
  await hidden("DELETE", `/api/comments/${comment}`);
  await check(a, "DELETE", `/api/comments/${comment}`, 204, "happy-path");
  assert.equal(await harness.prisma.pageDiscussion.count({ where: { userId: b.id, pageId: task } }), 0);
  assert.equal(await harness.prisma.assistantConversation.count({ where: { userId: b.id } }), 0);
});

test("standalone pages preserve save/read/rename/delete while hiding foreign ids", async () => {
  const id = await created("/api/pages", "page");
  assert.ok((await check(a, "GET", "/api/pages", 200, "happy-path")).pages.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/pages", 200, "isolation")).pages.some((row: { id: string }) => row.id === id));
  const body = { revision: 1, content: { type: "doc", content: [] } };
  await hidden("GET", `/api/pages/${id}`);
  await hidden("PATCH", `/api/pages/${id}`, { title: "stolen" });
  await hidden("PUT", `/api/pages/${id}`, body);
  await check(a, "GET", `/api/pages/${id}`, 200, "happy-path");
  assert.equal((await check(a, "PATCH", `/api/pages/${id}`, 200, "happy-path", { title: "Renamed" })).page.title, "Renamed");
  await check(a, "PUT", `/api/pages/${id}`, 200, "happy-path", body);
  await check(a, "PATCH", `/api/pages/${id}`, 400, "invalid-input", { title: false });
  await check(a, "PUT", `/api/pages/${id}`, 400, "invalid-input", { revision: "bad" });
  await hidden("DELETE", `/api/pages/${id}`);
  await check(a, "DELETE", `/api/pages/${id}`, 204, "happy-path");
});

test("runs and internal steps enforce owner isolation and reject invalid status/index", async () => {
  const taskId = await created("/api/tasks", "task", { title: "Run task" });
  const run = await harness.prisma.run.create({ data: { userId: a.id, taskId, worker: "test-worker" } });
  assert.ok((await check(a, "GET", "/api/runs", 200, "happy-path")).runs.some((row: { id: string }) => row.id === run.id));
  assert.ok(!(await check(b, "GET", "/api/runs", 200, "isolation")).runs.some((row: { id: string }) => row.id === run.id));
  await hidden("GET", `/api/runs/${run.id}`);
  assert.equal((await check(a, "GET", `/api/runs/${run.id}`, 200, "happy-path")).run.task.id, taskId);
  await check(a, "GET", "/api/runs?take=-1", 400, "invalid-input");
  await check(a, "GET", "/api/runs?take=1.5", 400, "invalid-input");
  await hidden("POST", `/api/internal/runs/${run.id}/steps`, { index: 0, status: "done" }, true);
  const step = await check(a, "POST", `/api/internal/runs/${run.id}/steps`, 200, "happy-path", { index: 0, status: "done", title: "Safe fixture" }, true);
  assert.equal(step.step.runId, run.id);
  await check(a, "POST", `/api/internal/runs/${run.id}/steps`, 400, "invalid-input", { index: -1, status: "bogus" }, true);
  await check(a, "POST", "/api/internal/ledger", 204, "happy-path", { action: "http.test", taskId, runId: run.id }, true);
  for (const body of [{ taskId }, { runId: run.id }, { taskId: MISSING_ID }, { runId: MISSING_ID }]) {
    await check(b, "POST", "/api/internal/ledger", 404, "relation-isolation", { action: "http.test", ...body }, true);
  }
  await check(a, "POST", "/api/internal/ledger", 400, "invalid-input", { action: 5 }, true);
  // A run still going cannot be deleted (routes/runs.ts): this one has ended.
  await harness.prisma.run.update({ where: { id: run.id }, data: { endedAt: new Date() } });
  await hidden("DELETE", `/api/runs/${run.id}`);
  await check(a, "DELETE", `/api/runs/${run.id}`, 204, "happy-path");
  await check(a, "GET", `/api/runs/${run.id}`, 404, "unknown-id");
  // Undo of a delete: only the owner brings their run back.
  await hidden("POST", `/api/runs/${run.id}/restore`);
  await check(a, "POST", `/api/runs/${run.id}/restore`, 204, "happy-path");
  await check(a, "GET", `/api/runs/${run.id}`, 200, "happy-path");
  await check(a, "DELETE", `/api/runs/${run.id}`, 204, "happy-path");
});

test("Cancel queued empties only the caller's own queue", async () => {
  const taskId = await created("/api/tasks", "task", { title: "Queued task" });
  const job = await harness.prisma.workspaceJob.create({ data: { userId: a.id, taskId, status: "queued", executionMode: "native", model: "test-model" } });
  await check(b, "POST", "/api/agent/cancel-queued", 200, "isolation");
  assert.equal((await harness.prisma.workspaceJob.findUniqueOrThrow({ where: { id: job.id } })).status, "queued");
  assert.equal((await check(a, "POST", "/api/agent/cancel-queued", 200, "happy-path")).cancelled, 1);
  assert.equal((await harness.prisma.workspaceJob.findUniqueOrThrow({ where: { id: job.id } })).status, "cancelled");
});

test("skills have isolated edit/restore/delete and malformed input is a client error; delete is Trash with Undo", async () => {
  const id = await created("/api/skills", "skill", { name: "Private skill" });
  assert.ok((await check(a, "GET", "/api/skills", 200, "happy-path")).skills.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/skills", 200, "isolation")).skills.some((row: { id: string }) => row.id === id));
  for (const [method, suffix, body] of [
    ["PATCH", "", { name: "Updated" }],
    ["POST", "/restore", { version: 1 }],
  ] as const) {
    await hidden(method, `/api/skills/${id}${suffix}`, body);
    await check(a, method, `/api/skills/${id}${suffix}`, 200, "happy-path", body);
    await check(a, method, `/api/skills/${id}${suffix}`, 400, "invalid-input", suffix === "/restore" ? { version: "bad" } : { name: false });
  }
  await check(a, "POST", "/api/skills", 400, "invalid-input", { name: 4 });
  await hidden("DELETE", `/api/skills/${id}`);
  const { undoEntryId } = await check(a, "DELETE", `/api/skills/${id}`, 200, "happy-path");
  assert.ok(undoEntryId);
  const trashed = await harness.prisma.skill.findUniqueOrThrow({ where: { id } });
  assert.ok(trashed.deletedAt, "in Trash, not gone");
  assert.equal(await harness.prisma.skillVersion.count({ where: { skillId: id } }), 2, "with its kept versions: created, then restored");
  await check(a, "GET", `/api/skills/${id}`, 404, "unknown-id");
  await check(a, "DELETE", `/api/skills/${id}`, 404, "unknown-id");
  assert.ok((await check(a, "GET", "/api/deleted", 200, "happy-path")).items.some((row: { kind: string; id: string }) => row.kind === "skill" && row.id === id));
  const replacement = await created("/api/skills", "skill", { name: "Private skill" });
  assert.notEqual(replacement, id);
  await check(a, "POST", "/api/undo", 200, "happy-path", { entryId: undoEntryId });
  assert.equal((await check(a, "GET", `/api/skills/${id}`, 200, "happy-path")).skill.deletedAt, null, "Undo brings it back");
});

test("library skills: add, update from the source and upstream are private; malformed input is a client error", async () => {
  const body = "---\nname: research\ndescription: Use when researching.\n---\n\nRead sources.\n";
  const source = { kind: "github", repo: "acme/skills", ref: "main", commit: "a".repeat(40), path: "skills/research", url: "https://github.com/acme/skills/tree/main/skills/research", files: [] };
  const id = (await check(a, "POST", "/api/skills/library", 200, "happy-path", { items: [{ body, source }] })).added[0].id;
  await check(a, "POST", "/api/skills/library", 400, "invalid-input", { items: "nope" });
  assert.ok(!(await check(b, "GET", "/api/skills?view=list", 200, "isolation")).skills.some((row: { id: string }) => row.id === id));
  const update = { body, source: { ...source, commit: "b".repeat(40) }, expectedVersion: 1 };
  await hidden("POST", `/api/skills/${id}/update`, update);
  assert.equal((await check(a, "POST", `/api/skills/${id}/update`, 200, "happy-path", update)).skill.version, 2);
  await check(a, "POST", `/api/skills/${id}/update`, 400, "invalid-input", { body: 5 });
  const replace = { body, source: { ...source, path: "skills/other", url: "https://github.com/acme/skills/tree/main/skills/other" }, expectedVersion: 2 };
  await hidden("POST", `/api/skills/${id}/replace`, replace);
  assert.equal((await check(a, "POST", `/api/skills/${id}/replace`, 200, "happy-path", replace)).skill.version, 3);
  await check(a, "POST", `/api/skills/${id}/replace`, 400, "invalid-input", { body: 5 });
  const upstream = { upstream: { commit: "c".repeat(40), checkedAt: "2026-12-02T10:00:00.000Z" } };
  await hidden("PATCH", `/api/skills/${id}/upstream`, upstream);
  assert.equal((await check(a, "PATCH", `/api/skills/${id}/upstream`, 200, "happy-path", upstream)).skill.upstream.commit, "c".repeat(40));
  await check(a, "PATCH", `/api/skills/${id}/upstream`, 400, "invalid-input", { upstream: { commit: "main" } });
});

test("Needs me removes status-only and ended approvals, and persists task dismissal without changing the board", async () => {
  const user = await harness.asUser();
  const create = (title: string, status: "blocked" | "waiting_approval" = "waiting_approval") => harness.prisma.task.create({ data: { userId: user.id, title, status, updatedAt: new Date("2026-01-01T00:00:00Z") } });
  const blocked = await create("Failed run I handled myself", "blocked");
  const phantom = await create("An MCP edit with no approval");
  const live = await create("A real running approval");
  const finished = await create("Run finished");
  const gone = await create("Run removed");
  const makeRun = (taskId: string) => harness.prisma.run.create({ data: { userId: user.id, taskId, worker: "fixture" } });
  const liveRun = await makeRun(live.id);
  const finishedRun = await makeRun(finished.id);
  await harness.prisma.run.update({ where: { id: finishedRun.id }, data: { outcome: "failed", endedAt: new Date() } });
  const removedRun = await makeRun(gone.id);
  await harness.prisma.run.update({ where: { id: removedRun.id }, data: { deletedAt: new Date() } });
  const approval = (runId: string, taskId: string) => harness.prisma.approval.create({ data: { userId: user.id, runId, taskId, kind: "other", title: "Permission", preview: {} } });
  const activeApproval = await approval(liveRun.id, live.id);
  const staleApproval = await approval(finishedRun.id, finished.id);
  await approval(removedRun.id, gone.id);
  const expired = await approval(liveRun.id, live.id);
  await harness.prisma.approval.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
  const waiting = async () => {
    const response = await user.inject({ method: "GET", url: "/api/tasks?needsMe=true" });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().tasks as Array<{ id: string }>;
  };
  assert.deepEqual((await waiting()).map(row => row.id), [blocked.id], "a real approval is in Approvals, not a second info-only task card");
  assert.ok(!(await waiting()).some(row => row.id === phantom.id));
  const approvals = await user.inject({ method: "GET", url: "/api/approvals" });
  assert.deepEqual(approvals.json().approvals.map((row: { id: string }) => row.id), [activeApproval.id]);
  const staleAnswer = await user.inject({ method: "POST", url: `/api/approvals/${staleApproval.id}/decide`, payload: { decision: "approved" } });
  assert.equal(staleAnswer.statusCode, 409);
  assert.equal((await harness.prisma.approval.findUniqueOrThrow({ where: { id: staleApproval.id } })).decision, null, "nothing is approved or rejected automatically");
  const key = `desk.needs-me.dismissed.${blocked.id}`;
  assert.equal((await user.inject({ method: "PUT", url: `/api/preferences/${key}`, payload: { value: blocked.updatedAt.toISOString() } })).statusCode, 200);
  assert.ok(!(await waiting()).some(row => row.id === blocked.id));
  const counted = (await user.inject({ method: "GET", url: "/api/shell" })).json();
  assert.equal(counted.needsMe, 0, "an Approval-table approval is not in Needs me's count: answering one moved no work");
  assert.equal("approvals" in counted, false);
  const { loadSurfaceContext } = await import("../ensemble/surfaces.js");
  const context = await loadSurfaceContext(harness.prisma, user.id, { surface: "needs_me" });
  assert.deepEqual(context.entities.map(row => row.id), [], "inline context matches the visible queue: no Approval-table rows, and the waiting task was removed");
  assert.doesNotMatch(context.facts, /approval/i);
  const { listDecisions } = await import("../bridge/service.js");
  const bridge = await listDecisions(harness.prisma, user.id, { limit: 20 });
  assert.deepEqual(bridge.needsMe.approvals.map(row => row.id), [activeApproval.id], "bridge reads exclude ended and expired approvals too");
  const board = (await user.inject({ method: "GET", url: "/api/tasks" })).json().tasks;
  assert.ok(board.some((row: { id: string; status: string }) => row.id === blocked.id && row.status === "blocked"));
  const notification = await harness.prisma.notification.create({ data: { userId: user.id, kind: "agent", title: "Needs you", body: "", subject: `task:${blocked.id}`, url: `/tasks/${blocked.id}` } });
  const bell = (await user.inject({ method: "GET", url: "/api/notifications" })).json();
  assert.ok(!bell.notifications.some((row: { id: string }) => row.id === notification.id), "the bell follows the same dismissal");
  const readBefore = await harness.prisma.notification.create({ data: { userId: user.id, kind: "agent", title: "Read earlier", body: "", subject: `task:${blocked.id}`, url: `/tasks/${blocked.id}`, readAt: new Date(Date.now() - 60_000) } });
  // Undo of "Remove from Needs me": the task and its bell notice come back; a notice read before stays read.
  assert.equal((await user.inject({ method: "DELETE", url: `/api/preferences/${key}` })).statusCode, 204);
  assert.ok((await waiting()).some(row => row.id === blocked.id));
  const back = (await user.inject({ method: "GET", url: "/api/notifications" })).json();
  assert.ok(back.notifications.some((row: { id: string }) => row.id === notification.id), "Undo brings the bell's notice back");
  assert.ok(!back.notifications.some((row: { id: string }) => row.id === readBefore.id));
  assert.equal((await b.inject({ method: "GET", url: "/api/tasks?needsMe=true" })).json().tasks.some((row: { id: string }) => row.id === blocked.id), false);
  await harness.prisma.task.update({ where: { id: blocked.id }, data: { notes: "A new blocker" } });
  assert.ok((await waiting()).some(row => row.id === blocked.id), "new task activity can need a new answer");
  await harness.prisma.task.update({ where: { id: live.id }, data: { status: "done" } });
  assert.ok(!(await waiting()).some(row => row.id === live.id));
  assert.equal((await user.inject({ method: "GET", url: "/api/approvals" })).json().approvals.length, 0);
});

test("the sidebar's Needs me count holds what Needs me lists, waiting tasks included", async () => {
  const user = await harness.asUser();
  await harness.prisma.task.create({ data: { userId: user.id, title: "Northwind clock skew", status: "blocked", owner: "me", createdBy: "me" } });
  const shell = await user.inject({ method: "GET", url: "/api/shell" });
  assert.equal(shell.statusCode, 200, shell.body);
  assert.equal(shell.json().needsMe, 1, "the waiting task Needs me lists");
  const waiting = await user.inject({ method: "GET", url: "/api/tasks?needsMe=true" });
  assert.equal(waiting.json().tasks.length, shell.json().needsMe - shell.json().decisions - (shell.json().nodeApprovals ?? 0));
});

test("Needs me lists every request it counts, and counts only the ones you can answer", async () => {
  const user = await harness.asUser();
  const expiresAt = new Date(Date.now() + 3_600_000);
  await harness.prisma.agentDecision.createMany({
    data: Array.from({ length: 120 }, (_, i) => ({ userId: user.id, source: "claude", event: "permission", toolName: "Bash", title: `Request ${i}`, detail: {}, expiresAt, requestedAt: new Date(Date.now() - (200 - i) * 1000) })),
  });
  // A run on someone else's computer in a shared space: listed so the owner sees it, answered only by that person.
  await harness.prisma.agentDecision.create({ data: { userId: user.id, source: "ensemble", event: "question", toolName: "Question", title: "Their question", detail: { runnerAccountId: b.id }, expiresAt } });
  const list = (await user.inject({ method: "GET", url: "/api/decisions?surface=hub" })).json().decisions as Array<{ title: string; canAnswer: boolean }>;
  assert.equal(list.length, 121, "the list is not cut at 100 while the count goes on");
  assert.equal(list[0]?.title, "Request 0", "oldest first");
  assert.equal(list.find((row) => row.title === "Their question")?.canAnswer, false);
  const shell = (await user.inject({ method: "GET", url: "/api/shell" })).json();
  assert.equal(shell.decisions, 120);
  assert.equal(shell.needsMe, 120, "a request only someone else can answer shows but does not count");
  const { normalize } = await import("../lib/decisions.js");
  assert.equal(normalize("claude", "permission", { tool_name: "mcp__github__create_pull_request", tool_input: { repo: "fieldnote/relay" } }).title, "Create pull request in GitHub", "a request's title names no tool");
  assert.equal(normalize("cursor", "beforeMCPExecution", { tool_name: "create_issue" }).title, "Create issue");
});

test("a permission whose run is gone closes without answering the tool", async () => {
  const user = await harness.asUser();
  const decision = await harness.prisma.agentDecision.create({ data: { userId: user.id, source: "ensemble", event: "question", toolName: "fixture", title: "Orphan request", sessionId: MISSING_ID, detail: {}, expiresAt: new Date(Date.now() + 60_000) } });
  const shell = await user.inject({ method: "GET", url: "/api/shell" });
  assert.equal(shell.statusCode, 200, shell.body);
  assert.equal(shell.json().decisions, 0, "orphan requests do not linger in the sidebar count");
  const response = await user.inject({ method: "GET", url: "/api/decisions?surface=hub" });
  assert.equal(response.statusCode, 200, response.body);
  assert.ok(!response.json().decisions.some((row: { id: string }) => row.id === decision.id));
  const closed = await harness.prisma.agentDecision.findUniqueOrThrow({ where: { id: decision.id } });
  assert.equal(closed.status, "expired");
  assert.equal(closed.decision, null);
});

test("settings and preferences never overwrite or reveal another account", async () => {
  const beforeB = (await check(b, "GET", "/api/settings", 200, "isolation")).settings;
  const settings = await check(a, "PATCH", "/api/settings", 200, "happy-path", { timezone: "UTC" });
  assert.equal(settings.settings.timezone, "UTC");
  assert.equal((await check(a, "GET", "/api/settings", 200, "happy-path")).settings.timezone, "UTC");
  assert.deepEqual((await check(b, "GET", "/api/settings", 200, "isolation")).settings, beforeB);
  await check(b, "PATCH", "/api/settings", 200, "isolation", { timezone: "Europe/London" });
  assert.equal((await check(a, "GET", "/api/settings", 200, "happy-path")).settings.timezone, "UTC");
  await check(a, "PATCH", "/api/settings", 400, "invalid-input", [1, 2]);
  await check(a, "PATCH", "/api/settings", 400, "invalid-input", { timezone: false });
  await check(a, "PUT", "/api/settings/modules", 400, "invalid-input", { id: 12, on: "yes" });
  await check(a, "PUT", "/api/preferences/http-isolation", 200, "happy-path", { value: { text: "private" } });
  await check(b, "PUT", "/api/preferences/http-isolation", 200, "isolation", { value: { text: "other" } });
  const read = await check(a, "GET", "/api/preferences", 200, "happy-path");
  assert.equal(read.preferences.find((row: { key: string }) => row.key === "http-isolation").value.text, "private");
  const foreign = await check(b, "GET", "/api/preferences", 200, "isolation");
  assert.equal(foreign.preferences.find((row: { key: string }) => row.key === "http-isolation").value.text, "other");
  await check(a, "PUT", "/api/preferences/hub.settings", 400, "invalid-input", { value: {} });
});

test("documents enforce owner ids, private original bytes and owned manual tags", async () => {
  const body = { filename: "private.txt", dataBase64: Buffer.from("Private original").toString("base64"), summarize: false };
  const id = await created("/api/documents", "document", body);
  assert.ok((await check(a, "GET", "/api/documents", 200, "happy-path")).files.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/documents", 200, "isolation")).files.some((row: { id: string }) => row.id === id));
  for (const suffix of ["text", "original"]) {
    await hidden("GET", `/api/documents/${id}/${suffix}`);
    const result = await check(a, "GET", `/api/documents/${id}/${suffix}`, 200, "happy-path");
    assert.equal(suffix === "text" ? result.text : result, "Private original");
  }
  await hidden("PATCH", `/api/documents/${id}/tags`, { projectIds: [] });
  const ownProject = await created("/api/projects", "project", { name: "Document tags" });
  await check(a, "PATCH", `/api/documents/${id}/tags`, 200, "happy-path", { projectIds: [ownProject] });
  for (const [key, path, field, payload] of [
    ["projectIds", "/api/projects", "project", { name: "Foreign tags" }],
    ["personIds", "/api/people", "person", { name: "Foreign tags" }],
    ["repoIds", "/api/repos", "repo", { fullName: "fictional/foreign-tags" }],
    ["taskIds", "/api/tasks", "task", { title: "Foreign tags" }],
  ] as const) {
    const foreign = (await check(b, "POST", path, 201, "happy-path", payload))[field].id;
    await check(a, "POST", "/api/documents", 404, "relation-isolation", { ...body, tags: { [key]: [foreign] } });
    await check(a, "PATCH", `/api/documents/${id}/tags`, 404, "relation-isolation", { [key]: [foreign] });
  }
  assert.deepEqual((await harness.prisma.document.findUniqueOrThrow({ where: { id } })).projectIds, [ownProject]);
  await check(a, "POST", "/api/documents", 400, "invalid-input", { filename: false });
  await check(a, "PATCH", `/api/documents/${id}/tags`, 400, "invalid-input", { projectIds: false });
  await hidden("DELETE", `/api/documents/${id}`);
  await check(a, "DELETE", `/api/documents/${id}`, 204, "happy-path");
});

test("diagram revisions, SVG, duplicate and link relation writes are private", async () => {
  const id = await created("/api/diagrams", "diagram", { title: "Private diagram" });
  const current = (await check(a, "GET", `/api/diagrams/${id}`, 200, "happy-path")).diagram;
  assert.ok((await check(a, "GET", "/api/diagrams", 200, "happy-path")).diagrams.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/diagrams", 200, "isolation")).diagrams.some((row: { id: string }) => row.id === id));
  for (const suffix of ["", "/svg", "/revisions"]) {
    await hidden("GET", `/api/diagrams/${id}${suffix}`);
    const result = await check(a, "GET", `/api/diagrams/${id}${suffix}`, 200, "happy-path");
    if (suffix === "/svg") assert.match(result, /<svg/);
  }
  await hidden("PATCH", `/api/diagrams/${id}`, { version: 1, title: "stolen" });
  await check(a, "PATCH", `/api/diagrams/${id}`, 200, "happy-path", { version: 1, source: current.source, title: "Updated" });
  await hidden("POST", `/api/diagrams/${id}/restore`, { version: 1 });
  await check(a, "POST", `/api/diagrams/${id}/restore`, 200, "happy-path", { version: 1 });
  await hidden("POST", `/api/diagrams/${id}/duplicate`);
  await check(a, "POST", `/api/diagrams/${id}/duplicate`, 201, "happy-path");
  const task = await created("/api/tasks", "task", { title: "Linked diagram" });
  await check(a, "PUT", "/api/diagrams/links", 200, "happy-path", { targetKind: "task", targetId: task, diagramIds: [id] });
  assert.ok((await check(a, "GET", "/api/diagrams/links", 200, "happy-path")).links.some((row: { targetId: string }) => row.targetId === task));
  assert.deepEqual((await check(b, "GET", "/api/diagrams/links", 200, "isolation")).links, []);
  await check(b, "PUT", "/api/diagrams/links", 404, "relation-isolation", { targetKind: "task", targetId: task, diagramIds: [id] });
  const otherDiagram = (await check(b, "POST", "/api/diagrams", 201, "happy-path", {})).diagram.id;
  await check(a, "PUT", "/api/diagrams/links", 404, "relation-isolation", { targetKind: "task", targetId: task, diagramIds: [otherDiagram] });
  await check(a, "POST", "/api/diagrams", 400, "invalid-input", { title: false });
  await check(a, "PATCH", `/api/diagrams/${id}`, 400, "invalid-input", { version: false });
  await check(a, "POST", `/api/diagrams/${id}/restore`, 400, "invalid-input", { version: false });
  await check(a, "PUT", "/api/diagrams/links", 400, "invalid-input", { targetKind: "invalid" });
  await hidden("DELETE", `/api/diagrams/${id}`);
  await check(a, "DELETE", `/api/diagrams/${id}`, 204, "happy-path");
});

test("plots and text datasets have isolated CRUD and cannot link a foreign dataset", async () => {
  const datasetId = await created("/api/plots/datasets", "dataset", { name: "Private CSV", filename: "private.csv", text: "x,y\n1,2\n3,4" });
  const id = await created("/api/plots", "plot", { title: "Private plot", datasetId });
  for (const [path, key, rowId] of [["/api/plots", "plots", id], ["/api/plots/datasets", "datasets", datasetId]]) {
    assert.ok((await check(a, "GET", path!, 200, "happy-path"))[key!].some((row: { id: string }) => row.id === rowId));
    assert.ok(!(await check(b, "GET", path!, 200, "isolation"))[key!].some((row: { id: string }) => row.id === rowId));
    await hidden("GET", `${path}/${rowId}`);
    await check(a, "GET", `${path}/${rowId}`, 200, "happy-path");
  }
  const columns = [{ name: "x", type: "number" }, { name: "y", type: "number" }];
  await hidden("PATCH", `/api/plots/datasets/${datasetId}`, { columns });
  await check(a, "PATCH", `/api/plots/datasets/${datasetId}`, 200, "happy-path", { columns, name: "Updated CSV" });
  await hidden("PATCH", `/api/plots/${id}`, { title: "stolen" });
  await check(a, "PATCH", `/api/plots/${id}`, 200, "happy-path", { title: "Updated plot" });
  const foreign = (await check(b, "POST", "/api/plots/datasets", 201, "happy-path", { text: "x,y\n1,2" })).dataset.id;
  await check(a, "POST", "/api/plots", 404, "relation-isolation", { datasetId: foreign });
  await check(a, "PATCH", `/api/plots/${id}`, 404, "relation-isolation", { datasetId: foreign });
  await hidden("POST", `/api/plots/${id}/duplicate`);
  await check(a, "POST", `/api/plots/${id}/duplicate`, 201, "happy-path");
  await check(a, "POST", "/api/plots", 400, "invalid-input", { title: false });
  await check(a, "POST", "/api/plots/datasets", 400, "invalid-input", { text: false });
  await check(a, "PATCH", `/api/plots/${id}`, 400, "invalid-input", { title: false });
  await check(a, "PATCH", `/api/plots/datasets/${datasetId}`, 400, "invalid-input", { columns: [] });
  await hidden("DELETE", `/api/plots/${id}`);
  await check(a, "DELETE", `/api/plots/${id}`, 204, "happy-path");
  await hidden("DELETE", `/api/plots/datasets/${datasetId}`);
  await check(a, "DELETE", `/api/plots/datasets/${datasetId}`, 204, "happy-path");
});

test("assistant conversations and stop actions stay private without invoking a provider", async () => {
  const id = await created("/api/assistant/conversations", "conversation", { title: "Private conversation" });
  await harness.prisma.assistantMessage.create({ data: { userId: a.id, conversationId: id, role: "user", content: "Private message" } });
  assert.ok((await check(a, "GET", "/api/assistant/conversations", 200, "happy-path")).conversations.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/assistant/conversations", 200, "isolation")).conversations.some((row: { id: string }) => row.id === id));
  await hidden("GET", `/api/assistant/conversations/${id}/messages`);
  assert.equal((await check(a, "GET", `/api/assistant/conversations/${id}/messages`, 200, "happy-path")).messages[0].content, "Private message");
  await hidden("POST", `/api/assistant/conversations/${id}/stop`);
  await check(a, "POST", `/api/assistant/conversations/${id}/stop`, 204, "happy-path");
  await check(a, "POST", "/api/assistant/conversations", 400, "invalid-input", { title: false });
  await hidden("DELETE", `/api/assistant/conversations/${id}`);
  await check(a, "DELETE", `/api/assistant/conversations/${id}`, 204, "happy-path");
  assert.equal(await harness.prisma.assistantMessage.count({ where: { conversationId: id } }), 0, "its messages go with it");
  assert.ok(!(await check(a, "GET", "/api/assistant/conversations", 200, "happy-path")).conversations.some((row: { id: string }) => row.id === id));
  await check(a, "DELETE", `/api/assistant/conversations/${id}`, 404, "unknown-id");
});

test("decisions, cancel and saved rules are scoped before long polling or writes", async () => {
  // Unrelated sessions always stay in their own editor, even with a legacy setting.
  const skipped = await check(a, "POST", "/api/decisions", 200, "happy-path", { source: "other", event: "permission", payload: { tool_name: "fixture" }, waitSeconds: 5 });
  assert.equal(skipped.status, "skipped");
  await check(a, "PATCH", "/api/settings", 200, "happy-path", { orchestration: { editorRequests: "all" } });
  const stillSkipped = await check(a, "POST", "/api/decisions", 200, "happy-path", { source: "other", event: "permission", payload: { tool_name: "fixture" }, waitSeconds: 5 });
  assert.equal(stillSkipped.status, "skipped");
  const handoffTask = await harness.prisma.task.create({ data: { userId: a.id, title: "Handoff fixture", createdBy: "me" } });
  await harness.prisma.agentHandoff.create({ data: { userId: a.id, taskId: handoffTask.id, app: "claude", folder: "/fixture", marker: `fixture-${handoffTask.id}`, sessions: ["ensemble-fixture"] } });
  const ask = await check(a, "POST", "/api/decisions", 202, "happy-path", { source: "other", event: "permission", payload: { tool_name: "fixture", session_id: "ensemble-fixture" }, waitSeconds: 5 });
  assert.equal(typeof ask.id, "string");
  assert.ok((await check(a, "GET", "/api/decisions", 200, "happy-path")).decisions.some((row: { id: string }) => row.id === ask.id));
  assert.ok(!(await check(b, "GET", "/api/decisions", 200, "isolation")).decisions.some((row: { id: string }) => row.id === ask.id));
  await hidden("GET", `/api/decisions/${ask.id}/wait?timeout=1`);
  await hidden("POST", `/api/decisions/${ask.id}/decide`, { decision: "deny" });
  await hidden("POST", `/api/decisions/${ask.id}/cancel`);
  await check(a, "POST", `/api/decisions/${ask.id}/decide`, 200, "happy-path", { decision: "deny" });
  await check(a, "GET", `/api/decisions/${ask.id}/wait?timeout=1`, 200, "happy-path");
  await check(a, "POST", `/api/decisions/${ask.id}/cancel`, 204, "happy-path");
  // Decided for you: a question Ensemble answered because nobody did is dismissed only by whoever could have answered it.
  const now = new Date();
  const auto = await harness.prisma.agentDecision.create({
    data: { userId: a.id, source: "ensemble", event: "question", toolName: "question", title: "Which table keeps the export?", detail: { options: ["exports", "reports"], recommended: "exports" }, status: "decided", decision: "allow", scope: "auto", reason: "exports", decidedAt: now, autoDecidedAt: now, autoChoice: "exports", expiresAt: new Date(now.getTime() + 3_600_000) },
  });
  await hidden("POST", `/api/decisions/${auto.id}/dismiss`);
  await check(a, "POST", `/api/decisions/${auto.id}/dismiss`, 204, "happy-path");
  assert.ok(!(await check(a, "GET", "/api/decisions?status=auto", 200, "happy-path")).decisions.some((row: { id: string }) => row.id === auto.id));
  await check(a, "POST", "/api/decisions", 400, "invalid-input", { source: false });
  await check(a, "GET", "/api/decisions?status=invalid", 400, "invalid-input");
  await check(a, "GET", `/api/decisions/${ask.id}/wait?timeout=bad`, 400, "invalid-input");
  await check(a, "POST", `/api/decisions/${ask.id}/decide`, 400, "invalid-input", { decision: false });
  const rule = await harness.prisma.decisionRule.create({ data: { userId: a.id, source: "other", toolName: "fixture", pattern: "*", decision: "deny" } });
  assert.ok((await check(a, "GET", "/api/decision-rules", 200, "happy-path")).rules.some((row: { id: string }) => row.id === rule.id));
  assert.deepEqual((await check(b, "GET", "/api/decision-rules", 200, "isolation")).rules, []);
  await hidden("DELETE", `/api/decision-rules/${rule.id}`);
  await check(a, "DELETE", `/api/decision-rules/${rule.id}`, 204, "happy-path");
});

test("deleted-record lists and bulk restore operate only on the current user's rows", async () => {
  const id = await created("/api/tasks", "task", { title: "Deleted private" });
  await check(a, "DELETE", `/api/tasks/${id}`, 200, "happy-path");
  assert.ok((await check(a, "GET", "/api/deleted", 200, "happy-path")).items.some((row: { id: string }) => row.id === id));
  assert.ok(!(await check(b, "GET", "/api/deleted", 200, "isolation")).items.some((row: { id: string }) => row.id === id));
  assert.equal((await check(b, "POST", "/api/deleted/restore", 200, "isolation", { kind: "task", id })).restored, 0);
  assert.equal((await check(a, "POST", "/api/deleted/restore", 200, "happy-path", { kind: "task", id })).restored, 1);
  await check(a, "POST", "/api/deleted/restore", 400, "invalid-input", { kind: "invalid" });
});

test("deleted notes retain their document, disappear from access and search, and support Undo, Redo, Trash restore, and retention", async () => {
  const id = await created("/api/pages", "page");
  const title = `Recoverable note ${id}`;
  await check(a, "PATCH", `/api/pages/${id}`, 200, "happy-path", { title });
  const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Keep the content" }, { type: "mention", attrs: { kind: "dataset", id: "dataset-id", label: "measurements.csv" } }] }] };
  await check(a, "PUT", `/api/pages/${id}`, 200, "happy-path", { revision: 1, content });
  // The saved document is the one sent, with its blocks named (`page-blocks.ts`).
  const saved = (await harness.prisma.taskPage.findUniqueOrThrow({ where: { id } })).content as typeof content;
  assert.equal(saved.content[0]!.content[0]!.text, "Keep the content");
  const comment = (await check(a, "POST", `/api/pages/page/${id}/comments`, 201, "happy-path", { body: { text: "Keep the discussion" } })).comment;
  await check(a, "DELETE", `/api/pages/${id}`, 204, "happy-path");
  const stored = await harness.prisma.taskPage.findUniqueOrThrow({ where: { id }, include: { mentions: true } });
  assert.ok(stored.deletedAt);
  assert.deepEqual(stored.content, saved);
  assert.equal(stored.mentions.length, 1);
  assert.ok(await harness.prisma.pageDiscussion.findUnique({ where: { id: comment.id } }));
  await check(a, "GET", `/api/pages/${id}`, 404, "unknown-id");
  assert.equal((await a.inject({ method: "PATCH", url: `/api/pages/${id}`, payload: { title: "Hidden" } })).statusCode, 404);
  assert.equal((await a.inject({ method: "GET", url: `/api/pages/page/${id}/comments` })).statusCode, 404);
  const { resourceTitle } = await import("../sharing/store.js");
  const { searchHub } = await import("../bridge/service.js");
  assert.equal(await resourceTitle(harness.prisma, a.id, "page", id), null);
  assert.ok(!(await searchHub(harness.prisma, a.id, title, 10)).results.some((row) => row.id === id));
  assert.ok((await check(a, "GET", "/api/deleted", 200, "happy-path")).items.some((row: { id: string; kind: string }) => row.id === id && row.kind === "page"));
  assert.equal((await check(b, "POST", "/api/deleted/restore", 200, "isolation", { kind: "page", id })).restored, 0);
  const undo = await a.inject({ method: "POST", url: "/api/undo", payload: {} });
  assert.equal(undo.statusCode, 200, undo.body);
  assert.deepEqual((await check(a, "GET", `/api/pages/${id}`, 200, "happy-path")).content, saved);
  const redo = await a.inject({ method: "POST", url: "/api/redo", payload: {} });
  assert.equal(redo.statusCode, 200, redo.body);
  await check(a, "GET", `/api/pages/${id}`, 404, "unknown-id");
  assert.equal((await check(a, "POST", "/api/deleted/restore", 200, "happy-path", { kind: "page", id })).restored, 1);
  assert.deepEqual((await check(a, "GET", `/api/pages/${id}`, 200, "happy-path")).content, saved);
  assert.equal(await resourceTitle(harness.prisma, a.id, "page", id), title);
  await check(a, "DELETE", `/api/pages/${id}`, 204, "happy-path");
  await harness.prisma.taskPage.update({ where: { id }, data: { deletedAt: new Date("2000-01-01") } });
  const { runRetention } = await import("../jobs/retention.js");
  await runRetention(harness.app, a.id, { deletedDays: 30, completedDays: 365_000 });
  assert.equal(await harness.prisma.taskPage.findUnique({ where: { id } }), null);
  assert.equal(await harness.prisma.pageDiscussion.findUnique({ where: { id: comment.id } }), null);
});

test("completed records, pin/reopen and approval decisions hide foreign ids", async () => {
  const taskId = await created("/api/tasks", "task", { title: "Completed private", status: "done" });
  const projectId = await created("/api/projects", "project", { name: "Completed private" });
  const deliverableId = await created("/api/deliverables", "deliverable", { title: "Completed private", projectId });
  await check(a, "PATCH", `/api/deliverables/${deliverableId}`, 200, "happy-path", { status: "completed" });
  const completed = await check(a, "GET", "/api/completed", 200, "happy-path");
  assert.ok(completed.items.some((row: { id: string }) => row.id === taskId));
  assert.ok(completed.items.some((row: { id: string }) => row.id === deliverableId));
  assert.ok(!(await check(b, "GET", "/api/completed", 200, "isolation")).items.some((row: { id: string }) => [taskId, deliverableId].includes(row.id)));
  for (const [path, id] of [["/api/tasks", taskId], ["/api/deliverables", deliverableId]]) {
    await hidden("POST", `${path}/${id}/pin`, { pinned: true });
    await hidden("POST", `${path}/${id}/reopen`);
    await check(a, "POST", `${path}/${id}/pin`, 200, "happy-path", { pinned: true });
    await check(a, "POST", `${path}/${id}/reopen`, 200, "happy-path");
    await check(a, "POST", `${path}/${id}/pin`, 400, "invalid-input", { pinned: false.toString() });
  }
  await check(a, "GET", "/api/completed?kind=invalid", 400, "invalid-input");
  const run = await harness.prisma.run.create({ data: { userId: a.id, taskId, worker: "fixture" } });
  const approval = await harness.prisma.approval.create({ data: { userId: a.id, runId: run.id, taskId, kind: "other", title: "Private approval", preview: {} } });
  assert.ok((await check(a, "GET", "/api/approvals", 200, "happy-path")).approvals.some((row: { id: string }) => row.id === approval.id));
  assert.ok(!(await check(b, "GET", "/api/approvals", 200, "isolation")).approvals.some((row: { id: string }) => row.id === approval.id));
  await hidden("POST", `/api/approvals/${approval.id}/decide`, { decision: "rejected" });
  await check(a, "POST", `/api/approvals/${approval.id}/decide`, 400, "invalid-input", { decision: false });
  await check(a, "POST", `/api/approvals/${approval.id}/decide`, 200, "happy-path", { decision: "rejected" });
});

test("notifications and meeting session writes remain scoped to the current account", async () => {
  const notification = await harness.prisma.notification.create({ data: { userId: a.id, kind: "fixture", title: "Private notification", body: "" } });
  assert.ok((await check(a, "GET", "/api/notifications", 200, "happy-path")).notifications.some((row: { id: string }) => row.id === notification.id));
  assert.ok(!(await check(b, "GET", "/api/notifications", 200, "isolation")).notifications.some((row: { id: string }) => row.id === notification.id));
  await hidden("POST", `/api/notifications/${notification.id}/read`);
  await check(b, "POST", "/api/notifications/read", 200, "isolation");
  assert.equal((await harness.prisma.notification.findUniqueOrThrow({ where: { id: notification.id } })).readAt, null);
  assert.equal((await check(a, "POST", `/api/notifications/${notification.id}/read`, 200, "happy-path")).updated, 1);
  await check(a, "POST", "/api/notifications/read", 200, "happy-path");
  const session = (await check(a, "POST", "/api/meetings/sessions", 201, "happy-path", { title: "Private meeting" })).session;
  assert.ok((await check(a, "GET", "/api/meetings/sessions", 200, "happy-path")).sessions.some((row: { id: string }) => row.id === session.id));
  assert.ok(!(await check(b, "GET", "/api/meetings/sessions", 200, "isolation")).sessions.some((row: { id: string }) => row.id === session.id));
  await hidden("GET", `/api/meetings/sessions/${session.id}`);
  await check(a, "GET", `/api/meetings/sessions/${session.id}`, 200, "happy-path");
  await hidden("PATCH", `/api/meetings/sessions/${session.id}`, { notes: "stolen" });
  assert.equal((await check(a, "PATCH", `/api/meetings/sessions/${session.id}`, 200, "happy-path", { notes: "Private notes" })).session.notes, "Private notes");
  await hidden("PATCH", `/api/meetings/sessions/${session.id}`, { title: "Stolen title" });
  const renamed = await check(a, "PATCH", `/api/meetings/sessions/${session.id}`, 200, "happy-path", { title: "Planning meeting" });
  assert.equal(renamed.session.title, "Planning meeting");
  assert.equal(renamed.session.notes, "Private notes");
  await check(a, "PATCH", `/api/meetings/sessions/${session.id}`, 400, "invalid-input", { title: "   " });
  await check(a, "PATCH", `/api/meetings/sessions/${session.id}`, 400, "invalid-input", {});
  for (const suffix of ["end", "recap"]) {
    await hidden("POST", `/api/meetings/sessions/${session.id}/${suffix}`);
    await check(a, "POST", `/api/meetings/sessions/${session.id}/${suffix}`, 200, "happy-path");
  }
  await check(a, "POST", "/api/meetings/sessions", 400, "invalid-input", { title: false });
  await check(a, "PATCH", `/api/meetings/sessions/${session.id}`, 400, "invalid-input", { notes: false });
  await check(a, "POST", "/api/meetings/sessions", 404, "relation-isolation", { artifactId: MISSING_ID });
  await hidden("DELETE", `/api/meetings/sessions/${session.id}`);
  await check(a, "DELETE", `/api/meetings/sessions/${session.id}`, 200, "happy-path");
  const mirror = await harness.prisma.meetingSession.findUniqueOrThrow({ where: { id: session.id } });
  assert.ok(mirror.meetingNoteId);
  assert.ok((await harness.prisma.meetingNote.findUniqueOrThrow({ where: { id: mirror.meetingNoteId! } })).deletedAt);
  assert.equal((await check(b, "POST", "/api/deleted/restore", 200, "isolation", { kind: "meeting", id: session.id })).restored, 0);
  assert.equal((await check(a, "POST", "/api/deleted/restore", 200, "happy-path", { kind: "meeting", id: session.id })).restored, 1);
  assert.equal((await harness.prisma.meetingNote.findUniqueOrThrow({ where: { id: mirror.meetingNoteId! } })).deletedAt, null);
});

test("layout saves and resets are per-user and reject foreign project configuration", async () => {
  const beforeB = await check(b, "GET", "/api/layouts/today", 200, "isolation");
  const document = { v: 1, placements: [{ type: "focus", size: "m" }] };
  await check(a, "PUT", "/api/layouts/today", 200, "happy-path", document);
  assert.deepEqual((await check(a, "GET", "/api/layouts/today", 200, "happy-path")).document, document);
  assert.deepEqual((await check(b, "GET", "/api/layouts/today", 200, "isolation")).document, beforeB.document);
  await check(b, "PUT", "/api/layouts/today", 200, "isolation", { v: 1, placements: [] });
  assert.deepEqual((await check(a, "GET", "/api/layouts/today", 200, "happy-path")).document, document);
  await check(b, "POST", "/api/layouts/today/reset", 200, "isolation");
  assert.deepEqual((await check(a, "GET", "/api/layouts/today", 200, "happy-path")).document, document);
  await check(a, "POST", "/api/layouts/today/reset", 200, "happy-path");
  const projectId = (await check(b, "POST", "/api/projects", 201, "happy-path", { name: "Foreign layout project" })).project.id;
  const ownProject = await created("/api/projects", "project", { name: "Owned layout project" });
  await check(a, "PUT", "/api/layouts/today", 200, "happy-path", { v: 1, placements: [{ type: "focus", size: "m", config: { projectId: ownProject } }] });
  const foreignSave = await check(a, "PUT", "/api/layouts/today", 400, "relation-isolation", { v: 1, placements: [{ type: "focus", size: "m", config: { projectId } }] });
  assert.equal(foreignSave.error, "That project is not yours.");
  await check(a, "GET", "/api/layouts/invalid", 400, "invalid-input");
  await check(a, "PUT", "/api/layouts/today", 400, "invalid-input", { v: false, placements: false });
});

test("real paired-device tokens reach only their own job handlers and can be revoked", async () => {
  const anonymous = { ...a, inject: (request: InjectOptions) => harness.app.inject(request) };
  const pair = await check(a, "POST", "/api/devices/pair", 201, "happy-path");
  const registerBody = { code: pair.code, name: "HTTP fixture", platform: "macos" };
  const registered = await check(anonymous, "POST", "/api/devices/register", 201, "happy-path", registerBody);
  await check(anonymous, "POST", "/api/devices/register", 400, "invalid-input", { code: false });
  const deviceUser = { ...a, inject: (request: InjectOptions) => harness.app.inject({ ...request, headers: { ...request.headers, authorization: `Bearer ${registered.token}` } }) };
  const foreignToken = await harness.asToken(b, "device");
  await harness.prisma.device.create({ data: { userId: b.id, tokenId: foreignToken.id, name: "Other fixture", platform: "macos" } });
  const foreignDevice = { ...b, inject: foreignToken.inject };
  assert.ok((await check(a, "GET", "/api/devices", 200, "happy-path")).devices.some((row: { id: string }) => row.id === registered.device.id));
  assert.ok(!(await check(b, "GET", "/api/devices", 200, "isolation")).devices.some((row: { id: string }) => row.id === registered.device.id));
  await check(deviceUser, "POST", "/api/devices/self/heartbeat", 200, "happy-path", {});
  await check(deviceUser, "POST", "/api/devices/self/heartbeat", 400, "invalid-input", { runningJobIds: false });
  await check(deviceUser, "POST", "/api/devices/self/claim", 204, "happy-path");
  const taskId = await created("/api/tasks", "task", { title: "Device fixture" });
  const job = await harness.prisma.workspaceJob.create({
    data: { userId: a.id, taskId, deviceId: registered.device.id, executionMode: "auto", model: "fixture", status: "running", leaseToken: "fixture-lease", leaseUntil: new Date(Date.now() + 60_000) },
  });
  const progress = { leaseToken: "fixture-lease", progress: "Private" };
  await check(foreignDevice, "POST", `/api/devices/self/jobs/${job.id}/progress`, 404, "isolation", progress);
  await check(deviceUser, "POST", `/api/devices/self/jobs/${MISSING_ID}/progress`, 404, "unknown-id", progress);
  await check(deviceUser, "POST", `/api/devices/self/jobs/${job.id}/progress`, 400, "invalid-input", { leaseToken: false });
  await check(deviceUser, "POST", `/api/devices/self/jobs/${job.id}/progress`, 200, "happy-path", progress);
  const cloudState = { agent: "copilot-cli", ref: "task-1", via: "web", url: "https://github.com/fictional/app/tasks/task-1", status: "running", repo: "fictional/app", startedAt: new Date().toISOString(), syncedAt: new Date().toISOString() };
  const cloudJob = await harness.prisma.workspaceJob.create({
    data: { userId: a.id, taskId, deviceId: registered.device.id, kind: "code", executionMode: "native", model: "default", status: "running", leaseToken: "cloud-lease", leaseUntil: new Date(Date.now() + 60_000), context: { cloudRun: { agent: "copilot-cli", environment: "fictional/app", base: "main" } }, cloud: cloudState },
  });
  assert.ok((await check(deviceUser, "GET", "/api/devices/self/cloud-runs", 200, "happy-path")).runs.some((run: { id: string }) => run.id === cloudJob.id));
  assert.deepEqual((await check(foreignDevice, "GET", "/api/devices/self/cloud-runs", 200, "isolation")).runs, []);
  assert.equal((await check(deviceUser, "GET", "/api/devices/self/cloud/github", 200, "happy-path")).ready, false, "no GitHub connection on this account");
  const copilot = `/api/devices/self/jobs/${cloudJob.id}/copilot`;
  const read = { leaseToken: "cloud-lease", op: "read", repo: "fictional/app", task: "task-1" };
  await check(foreignDevice, "POST", copilot, 404, "isolation", read);
  await check(deviceUser, "POST", copilot, 400, "invalid-input", { leaseToken: "cloud-lease", op: "read", repo: "not a repo" });
  const { saveAccount } = await import("../connectors/accounts.js");
  await saveAccount(a.id, "github", { accessToken: "gho_fixture", scopes: ["repo"], account: "fictional" });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "api.github.com") return realFetch(input, init);
    const found = url.pathname === "/agents/repos/fictional/app/tasks/task-1";
    return new Response(JSON.stringify(found ? { id: "task-1", state: "in_progress", artifacts: [], sessions: [] } : { message: "Not Found" }), { status: found ? 200 : 404, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const copilotRead = await check(deviceUser, "POST", copilot, 200, "happy-path", read);
    assert.equal(copilotRead.task.id, "task-1");
    assert.doesNotMatch(JSON.stringify(copilotRead), /gho_fixture/, "the token stays on the web");
  } finally {
    globalThis.fetch = realFetch;
  }
  await hidden("DELETE", `/api/devices/${registered.device.id}`);
  await check(a, "DELETE", `/api/devices/${registered.device.id}`, 204, "happy-path");
  const denied = await deviceUser.inject({ method: "POST", url: "/api/devices/self/heartbeat", payload: {} });
  assert.equal(denied.statusCode, 401, denied.body);
});

test("assistant apply checks the conversation and task before running relation writes", async () => {
  const conversationId = await created("/api/assistant/conversations", "conversation", { title: "Apply fixture" });
  const create = { conversationId, name: "hub_create_tasks", input: { tasks: [{ title: "Applied private task" }] } };
  const beforeB = await harness.prisma.task.count({ where: { userId: b.id } });
  await check(b, "POST", "/api/assistant/apply", 404, "relation-isolation", create);
  await check(a, "POST", "/api/assistant/apply", 404, "relation-isolation", { ...create, conversationId: MISSING_ID });
  assert.equal(await harness.prisma.task.count({ where: { userId: b.id } }), beforeB);
  await check(a, "POST", "/api/assistant/apply", 200, "happy-path", create);
  const task = await harness.prisma.task.findFirstOrThrow({ where: { userId: a.id, title: create.input.tasks[0]!.title } });
  await check(b, "POST", "/api/assistant/apply", 404, "isolation", {
    name: "hub_update_task", input: { taskId: task.id, matchTitle: task.title, title: "Stolen" },
  });
  assert.equal((await harness.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).title, task.title);
  await check(a, "POST", "/api/assistant/apply", 400, "invalid-input", { name: false });
});

test("Ensemble replies and watcher cancel actions hide foreign identifiers", async () => {
  const row = await harness.prisma.ensembleReply.create({
    data: { userId: a.id, surface: "board", anchorKey: "private-fixture", prompt: "Fixture", content: "Private reply", toolCalls: [{ id: "fixture-call", state: "awaiting_approval" }] },
  });
  assert.equal((await check(a, "GET", "/api/ensemble/replies?surface=board&anchorKey=private-fixture", 200, "happy-path")).replies[0].id, row.id);
  assert.deepEqual((await check(b, "GET", "/api/ensemble/replies?surface=board&anchorKey=private-fixture", 200, "isolation")).replies, []);
  await hidden("POST", `/api/ensemble/replies/${row.id}/applied`, { callId: "fixture-call" });
  await check(a, "POST", `/api/ensemble/replies/${row.id}/applied`, 200, "happy-path", { callId: "fixture-call" });
  await check(a, "POST", `/api/ensemble/replies/${row.id}/applied`, 400, "invalid-input", { callId: false });
  await check(a, "GET", "/api/ensemble/replies", 400, "invalid-input");
  const watcher = await harness.prisma.watcher.create({ data: { userId: a.id, scopeKind: "task", scopeId: MISSING_ID, condition: "fixture" } });
  assert.ok((await check(a, "GET", "/api/watchers", 200, "happy-path")).watchers.some((row: { id: string }) => row.id === watcher.id));
  assert.deepEqual((await check(b, "GET", "/api/watchers", 200, "isolation")).watchers, []);
  await hidden("POST", `/api/watchers/${watcher.id}/cancel`);
  assert.equal((await check(a, "POST", `/api/watchers/${watcher.id}/cancel`, 200, "happy-path")).watcher.status, "cancelled");
});

test("OAuth-only sessions remain real shell accounts, and unverified hosted browser notes/context still work", async () => {
  const oauth = await harness.asUser();
  await harness.prisma.user.update({ where: { id: oauth.id }, data: { passwordHash: null, emailVerifiedAt: null } });
  await harness.prisma.authIdentity.create({ data: { userId: oauth.id, provider: "google", subject: `fixture-${oauth.id}`, email: oauth.email } });
  const originalNodeEnv = process.env.NODE_ENV;
  assert.equal((await check(oauth, "GET", "/api/shell", 200, "happy-path")).hostCode, true, "a self-hosted Ensemble's own Code folders");
  process.env.NODE_ENV = "production";
  try {
    const shell = await check(oauth, "GET", "/api/shell", 200, "happy-path");
    assert.deepEqual(shell.user, { id: oauth.id, email: oauth.email, name: "HTTP test user", avatar: null, emailVerified: false, hasPassword: false, handwritingAi: false });
    assert.equal(shell.verificationRequired, true);
    assert.equal(shell.hostCode, false, "hosted, not the operator: no /api/code calls");
    assert.equal(shell.via, "session");
    assert.equal((await check(b, "GET", "/api/shell", 200, "isolation")).user.id, b.id);
    const page = (await check(oauth, "POST", "/api/pages", 201, "happy-path")).page;
    await check(oauth, "PUT", `/api/pages/${page.id}`, 200, "happy-path", { revision: 1, content: { type: "doc", content: [{ type: "paragraph" }] } });
    await check(oauth, "GET", `/api/pages/${page.id}`, 200, "happy-path");
    const project = (await check(oauth, "POST", "/api/projects", 201, "happy-path", { name: "Unverified browser context" })).project;
    await check(oauth, "PATCH", `/api/projects/${project.id}`, 200, "happy-path", { summary: "Still editable" });
    await check(oauth, "GET", `/api/projects/${project.id}`, 200, "happy-path");
    const person = (await check(oauth, "POST", "/api/people", 201, "happy-path", { name: "Fictional colleague" })).person;
    assert.ok((await check(oauth, "GET", "/api/people", 200, "happy-path")).people.some((row: { id: string }) => row.id === person.id));
    await check(oauth, "PATCH", "/api/settings", 200, "happy-path", { timezone: "UTC" });
    const task = (await check(oauth, "POST", "/api/tasks", 201, "happy-path", { title: "Unverified browser page" })).task;
    await check(oauth, "POST", `/api/pages/task/${task.id}/comments`, 201, "happy-path", { body: { text: "Manual comments remain usable." } });
    await check(oauth, "GET", `/api/pages/task/${task.id}/comments`, 200, "happy-path");
    for (const [url, payload] of [
      ["/api/assistant/turn", { message: "Must verify before a stream opens." }],
      [`/api/pages/task/${task.id}/ensemble`, { prompt: "Must verify before a stream opens." }],
      ["/api/ensemble/invoke", { surface: "board", prompt: "Must verify before a stream opens." }],
    ] as const) {
      const denied = await oauth.inject({ method: "POST", url, payload });
      assert.equal(denied.statusCode, 403, denied.body);
      assert.match(String(denied.headers["content-type"]), /^application\/json/);
      assert.equal(denied.json().code, "EMAIL_UNVERIFIED");
      track("POST", url, "hosted-verification");
    }
    assert.equal(await harness.prisma.assistantConversation.count({ where: { userId: oauth.id } }), 0);
    assert.equal(await harness.prisma.assistantMessage.count({ where: { userId: oauth.id } }), 0);
    assert.equal(await harness.prisma.ensembleReply.count({ where: { userId: oauth.id } }), 0);
    assert.equal(await harness.prisma.pageDiscussion.count({ where: { userId: oauth.id, authorKind: "ensemble" } }), 0);
    const beforeParsing = await oauth.inject({
      method: "POST",
      url: "/api/assistant/turn",
      headers: { "content-type": "application/json" },
      payload: '{"broken":',
    });
    assert.equal(beforeParsing.statusCode, 403, beforeParsing.body);
    assert.equal(beforeParsing.json().code, "EMAIL_UNVERIFIED");
    const addCodeRoot = () => oauth.inject({
      method: "PATCH",
      url: "/api/settings",
      payload: { code: { roots: ["/tmp/ensemble-should-not-be-resolved"] } },
    });
    const unverifiedRoot = await addCodeRoot();
    assert.equal(unverifiedRoot.statusCode, 403, unverifiedRoot.body);
    assert.equal(unverifiedRoot.json().code, "EMAIL_UNVERIFIED");
    await harness.prisma.user.update({ where: { id: oauth.id }, data: { emailVerifiedAt: new Date() } });
    await check(oauth, "POST", "/api/assistant/turn", 400, "invalid-input", { message: null });
    const nonOperatorRoot = await addCodeRoot();
    assert.equal(nonOperatorRoot.statusCode, 403, nonOperatorRoot.body);
    assert.equal(nonOperatorRoot.json().code, "HOST_ACCESS_DENIED");
    await harness.prisma.user.update({ where: { id: oauth.id }, data: { emailVerifiedAt: null } });
    const { ensureDesktopUser } = await import("../lib/desktop-user.js");
    assert.equal(await ensureDesktopUser(oauth.id), oauth.id);
    const retained = await harness.prisma.user.findUniqueOrThrow({ where: { id: oauth.id } });
    assert.equal(retained.passwordHash, null);
    assert.equal(retained.email, oauth.email);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});

test("generic preferences cannot reset internal daily job usage, including after task deletion", async () => {
  const key = `hosted.agent-jobs.${new Date().toISOString().slice(0, 10)}`;
  await harness.prisma.preference.create({ data: { userId: a.id, key, value: { count: 50 }, source: "system" } });
  const reset = await a.inject({ method: "PUT", url: `/api/preferences/${key}`, payload: { value: { count: 0 } } });
  assert.equal(reset.statusCode, 403, reset.body);
  const remove = await a.inject({ method: "DELETE", url: `/api/preferences/${key}` });
  assert.equal(remove.statusCode, 403, remove.body);
  assert.deepEqual((await harness.prisma.preference.findUniqueOrThrow({ where: { userId_key: { userId: a.id, key } } })).value, { count: 50 });
  const taskId = await created("/api/tasks", "task", { title: "Delete must not reset daily usage" });
  await check(a, "DELETE", `/api/tasks/${taskId}`, 200, "happy-path");
  assert.deepEqual((await harness.prisma.preference.findUniqueOrThrow({ where: { userId_key: { userId: a.id, key } } })).value, { count: 50 });
  assert.ok(!(await check(a, "GET", "/api/preferences", 200, "happy-path")).preferences.some((row: { key: string }) => row.key === key));
  await check(a, "PUT", "/api/preferences/erasable-normal-preference", 200, "happy-path", { value: "mine" });
  await check(b, "DELETE", "/api/preferences/erasable-normal-preference", 204, "isolation");
  assert.equal((await harness.prisma.preference.findUniqueOrThrow({ where: { userId_key: { userId: a.id, key: "erasable-normal-preference" } } })).deletedAt, null);
  await check(a, "DELETE", "/api/preferences/erasable-normal-preference", 204, "happy-path");
});

test("agents and nodes read a timed due on the person's day, and a date-only due on its own date", async () => {
  const user = await harness.asUser();
  const { saveSettings } = await import("../lib/settings.js");
  await saveSettings(harness.prisma, user.id, { timezone: "America/Los_Angeles" });
  // 03:00 UTC on 15 Jan is still the 14th in Los Angeles; a date-only due is the 15th everywhere.
  const project = await harness.prisma.project.create({ data: { userId: user.id, name: "Relay" } });
  const timed = await harness.prisma.task.create({ data: { userId: user.id, title: "Timed due", status: "todo", owner: "me", createdBy: "me", due: new Date("2026-01-15T03:00:00.000Z"), projectId: project.id } });
  await harness.prisma.task.create({ data: { userId: user.id, title: "Date-only due", status: "todo", owner: "me", createdBy: "me", due: new Date("2026-01-15T00:00:00.000Z") } });
  await harness.prisma.deliverable.create({ data: { userId: user.id, projectId: project.id, title: "Launch notes", due: new Date("2026-01-15T03:00:00.000Z") } });

  const { loadSurfaceContext } = await import("../ensemble/surfaces.js");
  const board = await loadSurfaceContext(harness.prisma, user.id, { surface: "board" });
  assert.match(board.facts, /“Timed due”.* due 2026-01-14/);
  assert.match(board.facts, /“Date-only due”.* due 2026-01-15/);

  const { runChatTool } = await import("../workspace/engines/chat-tools.js");
  const listed = await runChatTool({ prisma: harness.prisma, userId: user.id, taskId: timed.id, event: async () => undefined } as never, "ensemble_list_tasks", {});
  assert.match(listed, /Timed due \[todo, due 2026-01-14\]/);
  assert.match(listed, /Date-only due \[todo, due 2026-01-15\]/);

  const { loadOpenPage } = await import("../assistant/state.js");
  const open = await loadOpenPage(harness.prisma, user.id, { path: `/tasks/${timed.id}`, taskId: timed.id }, "America/Los_Angeles", "2026-01-14", "Wednesday");
  assert.equal(open?.open?.due, "2026-01-14");

  const { projectBrief } = await import("../workspace/agent-projects.js");
  assert.match((await projectBrief(harness.prisma, user.id, project.id))?.brief ?? "", /Launch notes, due 2026-01-14/);
});
