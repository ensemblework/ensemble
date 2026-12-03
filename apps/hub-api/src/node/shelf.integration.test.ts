/**
 * What the Hub shows of Ensemble Node outside its Nodes tab (node/shelf.ts), against an in-memory database
 * with the model scripted: `GET /api/node/shelf` (the top three faces, what waits for the owner, how many
 * nodes work, only the account's own), a node's run in the top bar's agent tasks, and a node's turn in the
 * top bar's activity named for its node with a link to its chat.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { RuntimeTurn } from "../lib/model-turn.js";
import type { Activity } from "../lib/activity.js";

process.env.ENSEMBLE_NODE_WEB_ORIGIN = "https://node.example.test";
const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { postMessage } = await import("./store.js");
const { listActivities } = await import("../lib/activity.js");
const { redis } = await import("../lib/redis.js");
const { needsYouCount, nodeShelf, shelfOrder } = await import("./shelf.js");
after(() => h.close());

const json = (response: LightMyRequestResponse) => response.json() as any;

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  return user;
}

async function createNode(user: HttpUser, templateId: string) {
  const response = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response) as { node: { id: string; slug: string; name: string; avatar: unknown }; room: { id: string } };
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

test("the shelf ranking: latest DM message, then latest turn, then the nodes made first", () => {
  const at = (minutes: number | null) => (minutes === null ? null : minutesAgo(minutes));
  const row = (made: number, spoke: number | null, turned: number | null) => ({ createdAt: minutesAgo(made), spoke: at(spoke), turned: at(turned) });
  const rows = { quietOld: row(60, null, null), quietNew: row(10, null, null), turnedOnly: row(50, null, 1), spokeLong: row(40, 30, null), spokeNow: row(30, 2, null) };
  const order = Object.entries(rows).sort(([, a], [, b]) => shelfOrder(a, b)).map(([name]) => name);
  assert.deepEqual(order, ["spokeNow", "spokeLong", "turnedOnly", "quietOld", "quietNew"]);
});

test("needs-you counts open cards and runs waiting without a card of their own, once each", () => {
  const cards = [{ data: { type: "post", status: "pending" } }, { data: { type: "run_decision", jobId: "job-asking" } }];
  assert.equal(needsYouCount(cards, ["job-asking", "job-quiet"]), 3);
  assert.equal(needsYouCount([], []), 0);
});

test("GET /api/node/shelf: the account's top three faces, what waits, who works; nothing of anyone else's", async () => {
  const owner = await person();
  const stranger = await person();

  const empty = await stranger.inject({ url: "/api/node/shelf" });
  assert.equal(empty.statusCode, 200, empty.body);
  assert.deepEqual(json(empty), { nodeUrl: "https://node.example.test", nodes: [], total: 0, needsYou: 0, working: 0 });
  // An account without nodes costs one read: its cards are never looked at.
  let cardsRead = false;
  await nodeShelf(h.prisma, stranger.id, async () => { cardsRead = true; return []; });
  assert.equal(cardsRead, false);

  const assistant = await createNode(owner, "assistant");
  const developer = await createNode(owner, "developer");
  const tester = await createNode(owner, "tester");
  const writer = await createNode(owner, "writer");
  await h.prisma.nodeTurn.create({ data: { userId: owner.id, nodeId: tester.node.id, roomId: tester.room.id, reason: "dm", status: "done" } });
  await h.prisma.nodeAgent.update({ where: { id: developer.node.id }, data: { status: "paused" } });
  // A helper is neither a face nor counted, but its work is its node's.
  const helper = await h.prisma.nodeAgent.create({ data: { userId: owner.id, slug: `helper-${randomUUID().slice(0, 8)}`, name: "Helper", parentNodeId: assistant.node.id } });

  // Waiting for the owner: a card, a run's question with its card, and a run waiting with no card.
  await postMessage(h.prisma, { roomId: writer.room.id, userId: owner.id, authorKind: "node", authorNodeId: writer.node.id, kind: "approval", body: "Post this?", data: { type: "post", status: "pending" }, visibleTo: [owner.id] });
  await postMessage(h.prisma, { roomId: developer.room.id, userId: owner.id, authorKind: "node", authorNodeId: developer.node.id, kind: "approval", body: "Allow?", data: { type: "run_decision", status: "pending", jobId: "job-asking" }, visibleTo: [owner.id] });
  const run = (nodeId: string, roomId: string, status: string, jobId: string = randomUUID()) =>
    h.prisma.nodeRun.create({ data: { userId: owner.id, nodeId, roomId, jobId, taskId: randomUUID(), status } });
  await run(developer.node.id, developer.room.id, "waiting_approval", "job-asking");
  await run(tester.node.id, tester.room.id, "waiting_approval");
  // At work: a running turn, a claimed run, and the helper's running turn (its node, the assistant).
  await h.prisma.nodeTurn.create({ data: { userId: owner.id, nodeId: writer.node.id, roomId: writer.room.id, reason: "dm", status: "running" } });
  await run(developer.node.id, developer.room.id, "claimed");
  await h.prisma.nodeTurn.create({ data: { userId: owner.id, nodeId: helper.id, roomId: assistant.room.id, reason: "dm", status: "running" } });
  // Set after the cards above, which moved their rooms' last message.
  await h.prisma.nodeRoom.updateMany({ where: { id: { in: [assistant.room.id, tester.room.id] } }, data: { lastMessageAt: null } });
  await h.prisma.nodeRoom.update({ where: { id: writer.room.id }, data: { lastMessageAt: minutesAgo(1) } });
  await h.prisma.nodeRoom.update({ where: { id: developer.room.id }, data: { lastMessageAt: minutesAgo(5) } });
  // Another account's waiting and working rows count nowhere here.
  const theirs = await createNode(stranger, "assistant");
  await h.prisma.nodeTurn.create({ data: { userId: stranger.id, nodeId: theirs.node.id, roomId: theirs.room.id, reason: "dm", status: "running" } });

  const shelf = await owner.inject({ url: "/api/node/shelf" });
  assert.equal(shelf.statusCode, 200, shelf.body);
  const body = json(shelf);
  assert.equal(body.nodeUrl, "https://node.example.test");
  assert.deepEqual(body.nodes.map((node: { id: string }) => node.id), [writer.node.id, developer.node.id, tester.node.id]);
  assert.deepEqual(body.nodes[1], { id: developer.node.id, name: developer.node.name, avatar: developer.node.avatar, paused: true });
  assert.equal(body.nodes[0].paused, false);
  assert.deepEqual(Object.keys(body.nodes[0]).sort(), ["avatar", "id", "name", "paused"]);
  assert.equal(body.total, 4);
  assert.equal(body.needsYou, 3);
  assert.equal(body.working, 3);

  const others = json(await stranger.inject({ url: "/api/node/shelf" }));
  assert.deepEqual(others.nodes.map((node: { id: string }) => node.id), [theirs.node.id]);
  assert.equal(others.total, 1);
  assert.equal(others.needsYou, 0);
  assert.equal(others.working, 1);

  // Narrow keys never reach Node.
  const device = await h.asToken(owner, "device");
  assert.equal((await device.inject({ url: "/api/node/shelf" })).statusCode, 403);
  assert.equal((await h.app.inject({ url: "/api/node/shelf" })).statusCode, 401);
});

test("the shelf counts a run by its job's own state, not the poller's copy of it a few seconds behind", async () => {
  const owner = await person();
  const made = await createNode(owner, "developer");
  const task = await h.prisma.task.create({ data: { userId: owner.id, title: "Ship it", owner: "agent", status: "in_progress", createdBy: "agent" } });
  const job = (status: "running" | "succeeded" | "waiting_approval") => h.prisma.workspaceJob.create({ data: { userId: owner.id, taskId: task.id, kind: "code", provider: "codex", model: "default", status, executionMode: "sandbox" } });
  const run = (jobId: string, status: string) => h.prisma.nodeRun.create({ data: { userId: owner.id, nodeId: made.node.id, roomId: made.room.id, jobId, taskId: task.id, status } });
  const ended = await job("succeeded");
  await run(ended.id, "running");
  const read = async () => json(await owner.inject({ url: "/api/node/shelf" })) as { working: number; needsYou: number };
  assert.equal((await read()).working, 0, "the run ended though the poller has not seen it yet");
  const started = await job("running");
  await run(started.id, "queued");
  assert.equal((await read()).working, 1, "the run started though the poller still says queued");
  const asking = await job("waiting_approval");
  await run(asking.id, "running");
  assert.equal((await read()).needsYou, 1, "a run waiting on its owner, by its job");
});

test("a node's run in the top bar names its node and opens its chat; another account's run does not", async () => {
  const owner = await person();
  const made = await createNode(owner, "researcher");
  const task = await h.prisma.task.create({ data: { userId: owner.id, title: "Compare the vendors", owner: "agent", status: "in_progress", createdBy: "agent" } });
  const job = await h.prisma.workspaceJob.create({ data: { userId: owner.id, taskId: task.id, kind: "research", provider: "codex", model: "default", status: "running", executionMode: "sandbox" } });
  const plain = await h.prisma.workspaceJob.create({ data: { userId: owner.id, taskId: task.id, kind: "research", provider: "codex", model: "default", status: "queued", executionMode: "sandbox" } });
  await h.prisma.nodeRun.create({ data: { userId: owner.id, nodeId: made.node.id, roomId: made.room.id, jobId: job.id, taskId: task.id, status: "running" } });

  const state = await owner.inject({ url: "/api/agent/state" });
  assert.equal(state.statusCode, 200, state.body);
  const body = json(state);
  const running = body.running.find((row: { id: string }) => row.id === job.id);
  assert.deepEqual(running.node, { id: made.node.id, name: made.node.name, avatar: made.node.avatar, paused: false });
  assert.equal(running.href, `/nodes/r/${made.room.id}`);
  const queued = body.queued.find((row: { id: string }) => row.id === plain.id);
  assert.equal(queued.node, undefined);
  assert.equal(queued.href, undefined);
});

test("a node's turn shows in its owner's top bar as that node at work, with a link to its chat", async () => {
  const owner = await person();
  const made = await createNode(owner, "assistant");
  const seen: Activity[][] = [];
  setAskRuntimeStreamForTests(async (args) => {
    seen.push(await listActivities(redis, owner.id));
    const turn: RuntimeTurn = { text: "On it.", toolCalls: [], model: "test-model", credits: 0, tokensIn: 10, tokensOut: 5, reasoning: "", raw: {}, finishReason: "stop", cutOff: false };
    args.onDelta?.(turn.text);
    return turn;
  });
  try {
    const posted = await owner.inject({ method: "POST", url: `/api/node/rooms/${made.room.id}/messages`, payload: { body: "Find   the\nflights to Lisbon" } });
    assert.equal(posted.statusCode, 201, posted.body);
    await settleTurns();
  } finally {
    setAskRuntimeStreamForTests(null);
  }
  const row = seen.flat().find((activity) => activity.kind === "assistant");
  assert.ok(row, "the turn was in the activity panel while the model worked");
  assert.equal(row.label, `${made.node.name} is working`);
  assert.equal(row.href, `/nodes/r/${made.room.id}`);
  assert.deepEqual(row.node, { id: made.node.id, name: made.node.name, avatar: made.node.avatar });
  assert.match(row.detail ?? "", /^Find the flights to Lisbon$/);
  assert.deepEqual((await listActivities(redis, owner.id)).filter((activity) => activity.kind === "assistant"), []);
});
