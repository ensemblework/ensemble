/**
 * One ask flow for Ensemble Node (workspace/ask-timers.ts, lib/node-watch.ts, docs/35 §8.6, docs/02 §3.3): an ask
 * always shows in its Node chat until answered, and is in the Hub's Needs me from the moment it is asked, with a
 * live frame. Asked while its owner has that chat open (`POST /api/node/rooms/:id/watch`), only its urgent alert
 * waits `ASK_HOLD_MS`; at once when the owner is elsewhere, or a moment after they leave, one alert opens its card
 * in the chat. That holds for a node's computer-tool questions, its runs' questions and its other cards for the
 * owner alone. Answered anywhere it leaves every list and every card says so, live; answered while its alert waits,
 * there is no alert. The Hub's lists and `GET /api/shell` count the same rows. The computer is simulated with its
 * device key.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test, { after, afterEach } from "node:test";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { RuntimeTurn } from "../lib/model-turn.js";

const NODE_SITE = "https://node.example.test";
process.env.ENSEMBLE_NODE_WEB_ORIGIN = NODE_SITE;
const h = await createHttpHarness();
const db = h.prisma;
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { postMessage, updateMessageData } = await import("./store.js");
const { askOwner, computerCard, noticeAsked } = await import("./device-tool-decisions.js");
const { ASK_HOLD_MS, LEFT_GRACE_MS, armCardHold, surfaceAsk, surfaceCard, sweepAskTimers } = await import("../workspace/ask-timers.js");
const { watchingRoom } = await import("../lib/node-watch.js");
const { isWatched } = await import("../lib/code-watch.js");
const { saveSettings } = await import("../lib/settings.js");
const { sseHub } = await import("../lib/sse.js");
after(async () => {
  delete process.env.ENSEMBLE_NODE_WEB_ORIGIN;
  await h.close({ endRuns: true });
});

setAskRuntimeStreamForTests(async (args) => {
  const turn: RuntimeTurn = { text: "ok", toolCalls: [], model: "test-model", credits: 0, tokensIn: 1, tokensOut: 1, reasoning: "", raw: {}, finishReason: "stop", cutOff: false };
  args.onDelta?.("ok");
  return turn;
});
afterEach(() => settleTurns());

const json = (response: LightMyRequestResponse) => response.json() as any;

async function until<T>(what: string, check: () => Promise<T | null | undefined | false>, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const near = (actual: Date | string | null | undefined, expected: number, slack = 5_000) => {
  assert.ok(actual, "a time is set");
  const at = new Date(actual).getTime();
  assert.ok(Math.abs(at - expected) <= slack, `${new Date(at).toISOString()} is about ${new Date(expected).toISOString()}`);
};

/** Mira, her computer (its device key), her node and their chat. */
async function setup() {
  const mira = await h.asUser();
  await db.user.update({ where: { id: mira.id }, data: { name: "Mira", emailVerifiedAt: new Date() } });
  const key = await h.asToken(mira, "device");
  const laptop = await db.device.create({ data: { userId: mira.id, name: "Mira's laptop", platform: "linux", tokenId: key.id, lastSeenAt: new Date(), capabilities: { folders: ["app"], engines: ["copilot"] } as never } });
  const created = await mira.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId: "assistant" } });
  assert.equal(created.statusCode, 201, created.body);
  const { node, room } = json(created) as { node: { id: string; slug: string }; room: { id: string } };
  return { mira, key, laptop, node, room };
}
type Env = Awaited<ReturnType<typeof setup>>;

const watch = (user: HttpUser, roomId: string, open: boolean, client?: string) => user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/watch`, payload: { open, ...(client ? { client } : {}) } });

/** A node's question about its computer tools in `roomId` (each `folder` its own question), as device-tools.ts asks it. */
async function computerQuestion(env: Env, folder = `site-${randomUUID().slice(0, 8)}`, roomId = env.room.id) {
  const tool = {
    nodeId: env.node.id,
    nodeSlug: env.node.slug,
    roomId,
    private: false,
    planId: null,
    planStep: null,
    mission: `room:${roomId}`,
    deviceId: env.laptop.id,
    deviceName: "Mira's laptop",
    capability: "files" as const,
    target: `/home/mira/${folder}`,
    label: `~/${folder}`,
    scope: "folder" as const,
  };
  const asked = await askOwner(h.app, env.mira.id, tool, "Write: README.md", false);
  const card = await computerCard(h.app, asked.row, { node: { id: env.node.id, slug: env.node.slug, userId: env.mira.id }, roomId, private: false, rootMessageId: null, call: "Write: README.md", planId: null, planStep: null });
  await noticeAsked(h.app, asked.row, roomId, card.id);
  return { id: asked.row.id, card, label: tool.label };
}

/** A node's drafted post for its owner alone: one of its own cards, answered with Approve or Discard. */
async function postCard(env: Env, roomId = env.room.id) {
  const { message } = await postMessage(db, { roomId, userId: env.mira.id, authorKind: "node", authorNodeId: env.node.id, kind: "approval", body: "Draft: the release notes are ready.", data: { type: "post", status: "pending" }, visibleTo: [env.mira.id] });
  return message;
}

const decision = (id: string) => db.agentDecision.findUniqueOrThrow({ where: { id } });
const cardData = async (id: string) => (await db.nodeMessage.findUniqueOrThrow({ where: { id } })).data as Record<string, unknown>;
const alerts = (subject: string) => db.notification.count({ where: { subject } });
const pastHold = (id: string) => db.agentDecision.update({ where: { id }, data: { holdUntil: new Date(Date.now() - 1_000) } });
async function pastCardHold(id: string) {
  const data = await cardData(id);
  await db.nodeMessage.update({ where: { id }, data: { data: { ...data, holdUntil: new Date(Date.now() - 1_000).toISOString() } } });
}

type HubDecision = { id: string; toolName: string; origin: { agent: string | null; folder: string | null; computer: string | null; node: { slug: string; name: string; roomId: string; room: string | null; url: string | null } | null } | null };
const hubDecisions = async (user: HttpUser) => json(await user.inject({ method: "GET", url: "/api/decisions?surface=hub" })).decisions as HubDecision[];
type HubCard = { id: string; roomId: string; url: string | null; node: { slug: string } | null; room: { id: string; title: string } | null; origin: unknown; data: { type: string } };
const hubCards = async (user: HttpUser) => json(await user.inject({ method: "GET", url: "/api/node/approvals" })).approvals as HubCard[];
const shell = async (user: HttpUser) => json(await user.inject({ method: "GET", url: "/api/shell" })) as { decisions: number; nodeApprovals: number; needsMe: number };
const bell = async (user: HttpUser) => json(await user.inject({ method: "GET", url: "/api/notifications" })).notifications as Array<{ id: string; title: string; url: string | null }>;

/** The Hub's two lists and the shell's counts agree. */
async function countsMatch(user: HttpUser) {
  const [decisions, cards, counts] = await Promise.all([hubDecisions(user), hubCards(user), shell(user)]);
  assert.equal(counts.decisions, decisions.length, "the shell counts the decisions Needs me lists");
  assert.equal(counts.nodeApprovals, cards.length, "the shell counts the cards Needs me lists");
  return { decisions, cards };
}

/** Frames on the person's own stream while `work` runs. */
async function framesDuring(userId: string, work: () => Promise<unknown>): Promise<Array<{ event: string; data: Record<string, unknown> }>> {
  const frames: Array<{ event: string; data: Record<string, unknown> }> = [];
  const stop = sseHub.onFrame(({ userId: to, frame }) => {
    if (to === userId) frames.push({ event: frame.event, data: frame.data as Record<string, unknown> });
  });
  try {
    await work();
  } finally {
    stop();
  }
  return frames;
}

test("the watch route marks a room its people have open, for a signed-in page, a full key and the phone's key; anyone else gets 404", async () => {
  const env = await setup();
  const ben = await h.asUser();
  assert.equal(await watchingRoom(env.mira.id, env.room.id), false);
  const opened = await watch(env.mira, env.room.id, true);
  assert.equal(opened.statusCode, 200, opened.body);
  assert.deepEqual(json(opened), { watching: true });
  assert.equal(await watchingRoom(env.mira.id, env.room.id), true);
  const closed = await watch(env.mira, env.room.id, false);
  assert.deepEqual(json(closed), { watching: false });
  assert.equal(await watchingRoom(env.mira.id, env.room.id), false);

  for (const scope of ["full", "mobile"] as const) {
    const key = await h.asToken(env.mira, scope);
    const response = await key.inject({ method: "POST", url: `/api/node/rooms/${env.room.id}/watch`, payload: { open: true } });
    assert.equal(response.statusCode, 200, `${scope}: ${response.body}`);
    assert.deepEqual(json(response), { watching: true });
    assert.deepEqual(json(await key.inject({ method: "POST", url: `/api/node/rooms/${env.room.id}/watch`, payload: { open: false } })), { watching: false });
  }
  for (const scope of ["bridge", "device"] as const) {
    const key = await h.asToken(env.mira, scope);
    assert.equal((await key.inject({ method: "POST", url: `/api/node/rooms/${env.room.id}/watch`, payload: { open: true } })).statusCode, 403, `a ${scope} key never reaches Node`);
  }
  assert.equal(await watchingRoom(env.mira.id, env.room.id), false);

  assert.equal((await watch(ben, env.room.id, true)).statusCode, 404, "someone not in the room");
  assert.equal(await watchingRoom(ben.id, env.room.id), false);
  assert.equal((await watch(env.mira, randomUUID(), true)).statusCode, 404, "a room that does not exist");
  assert.equal((await env.mira.inject({ method: "POST", url: `/api/node/rooms/${env.room.id}/watch`, payload: { open: "yes" } })).statusCode, 400);
  assert.equal((await watch(env.mira, env.room.id, true, "x".repeat(64))).statusCode, 200, "a screen's id of 64 characters");
  for (const client of ["", "a b", "x".repeat(65), "tab/1"]) assert.equal((await env.mira.inject({ method: "POST", url: `/api/node/rooms/${env.room.id}/watch`, payload: { open: true, client } })).statusCode, 400, `client ${client.slice(0, 8)} is refused`);
  await watch(env.mira, env.room.id, false, "x".repeat(64));
});

test("two screens with a chat open: one closing keeps the other's mark, and nothing held there alerts until both are gone", async () => {
  const env = await setup();
  assert.deepEqual(json(await watch(env.mira, env.room.id, true, "web-window-1")), { watching: true });
  assert.deepEqual(json(await watch(env.mira, env.room.id, true, "phone_launch-2")), { watching: true });
  const card = await postCard(env);
  assert.ok((await cardData(card.id)).holdUntil, "held while the chat is open");

  // The phone goes to the background: the web window still has the chat.
  assert.deepEqual(json(await watch(env.mira, env.room.id, false, "phone_launch-2")), { watching: false });
  assert.equal(await watchingRoom(env.mira.id, env.room.id), true, "the other screen's mark stays");
  await new Promise((resolve) => setTimeout(resolve, LEFT_GRACE_MS + 400));
  assert.equal((await cardData(card.id)).surfacedAt, undefined, "still held");
  assert.equal(await alerts(`node-card:${card.id}`), 0);

  // An older client without an id has a mark of its own too.
  await watch(env.mira, env.room.id, true);
  await watch(env.mira, env.room.id, false);
  assert.equal(await watchingRoom(env.mira.id, env.room.id), true);

  await watch(env.mira, env.room.id, false, "web-window-1");
  assert.equal(await watchingRoom(env.mira.id, env.room.id), false);
  await until("the held card's alert", async () => (await alerts(`node-card:${card.id}`)) === 1, LEFT_GRACE_MS + 5_000);
  assert.ok((await cardData(card.id)).surfacedAt);

  // A Code tab thread's watch is per screen the same way.
  const thread = await db.task.create({ data: { userId: env.mira.id, title: "CSV export", owner: "agent", status: "todo", sourceKind: "other", sourceRef: "code:local:fieldnote", createdBy: "me" } });
  const threadWatch = (open: boolean, client?: string) => env.mira.inject({ method: "POST", url: `/api/agent/threads/${thread.id}/watch`, payload: { open, ...(client ? { client } : {}) } });
  assert.equal((await threadWatch(true, "web-window-1")).statusCode, 204);
  assert.equal((await threadWatch(true, "phone_launch-2")).statusCode, 204);
  assert.equal((await threadWatch(false, "phone_launch-2")).statusCode, 204);
  assert.equal(await isWatched(env.mira.id, thread.id), true, "the web window still has the thread");
  assert.equal((await threadWatch(false, "web-window-1")).statusCode, 204);
  assert.equal(await isWatched(env.mira.id, thread.id), false);
  assert.equal((await env.mira.inject({ method: "POST", url: `/api/agent/threads/${thread.id}/watch`, payload: { open: true, client: "no spaces" } })).statusCode, 400);
});

test("a computer-tool question asked while its owner watches the chat is in Needs me at once; its alert waits a minute, then comes once and opens its card", async () => {
  const env = await setup();
  await watch(env.mira, env.room.id, true);
  let asked!: Awaited<ReturnType<typeof computerQuestion>>;
  const placed = await framesDuring(env.mira.id, async () => {
    asked = await computerQuestion(env);
  });
  const row = await decision(asked.id);
  near(row.holdUntil, row.requestedAt.getTime() + ASK_HOLD_MS);
  assert.equal(row.surfacedAt, null);
  assert.ok(placed.some((frame) => frame.event === "decision" && frame.data.id === asked.id && frame.data.status === "held"), "the stream says it is held");
  assert.equal(await alerts(`decision:${asked.id}`), 0, "no alert while the owner is in the chat");
  assert.equal((await cardData(asked.card.id)).status, "pending", "its card shows in the chat");
  let lists = await countsMatch(env.mira);
  assert.ok(lists.decisions.some((item) => item.id === asked.id), "a held ask is in the Hub's Needs me at once");
  assert.ok(!lists.cards.some((item) => item.id === asked.card.id), "its decision is listed, not its card");

  // Still in the chat when the hold ends (the timer, or the scheduler's sweep after a restart): it alerts anyway.
  await pastHold(asked.id);
  const surfacing = await framesDuring(env.mira.id, async () => assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 1, decided: 0 }));
  assert.ok(surfacing.some((frame) => frame.event === "decision" && frame.data.id === asked.id && frame.data.status === "pending"));
  assert.ok((await decision(asked.id)).surfacedAt);
  const notice = await db.notification.findFirstOrThrow({ where: { subject: `decision:${asked.id}` } });
  assert.equal(notice.urgent, true);
  assert.equal(notice.url, `${NODE_SITE}/r/${env.room.id}#m-${asked.card.id}`, "the alert opens the card in the Node chat");
  assert.match(notice.title, new RegExp(`^@${env.node.slug} wants to change files in ${asked.label}`));
  assert.ok((await bell(env.mira)).some((item) => item.id === notice.id), "the bell's Needs me has it");
  lists = await countsMatch(env.mira);
  const listed = lists.decisions.find((item) => item.id === asked.id);
  assert.ok(listed, "the Hub's Needs me lists the question");
  assert.equal(listed.toolName, "Computer tools");
  assert.deepEqual(listed.origin, {
    agent: null,
    folder: asked.label,
    computer: "Mira's laptop",
    task: null,
    node: { slug: env.node.slug, name: listed.origin!.node!.name, roomId: env.room.id, room: listed.origin!.node!.room, url: `${NODE_SITE}/r/${env.room.id}#m-${asked.card.id}` },
  });
  assert.ok(!lists.cards.some((item) => item.id === asked.card.id), "its card is not listed besides its decision");
  assert.equal((await cardData(asked.card.id)).status, "pending", "and it stays in the chat");
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await alerts(`decision:${asked.id}`), 1, "one alert, however often the sweep runs");

  // Answered from Needs me: the card in the chat says so at once, and nothing is left in any list or the bell.
  const answered = await env.mira.inject({ method: "POST", url: `/api/decisions/${asked.id}/decide`, payload: { decision: "allow", scope: "once", reason: "Once" } });
  assert.equal(answered.statusCode, 200, answered.body);
  const card = await cardData(asked.card.id);
  assert.equal(card.status, "allowed");
  assert.equal(card.answer, "Once");
  lists = await countsMatch(env.mira);
  assert.ok(!lists.decisions.some((item) => item.id === asked.id));
  assert.ok(!(await bell(env.mira)).some((item) => item.id === notice.id), "the alert leaves the bell");
  await watch(env.mira, env.room.id, false);
});

test("away from the chat a computer-tool question is in Needs me at once; with Node's requests kept on Node, the Hub leaves it out", async () => {
  const env = await setup();
  const asked = await computerQuestion(env);
  const row = await decision(asked.id);
  assert.equal(row.holdUntil, null);
  assert.ok(row.surfacedAt);
  assert.equal(await alerts(`decision:${asked.id}`), 1);
  assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${asked.id}` } })).url, `${NODE_SITE}/r/${env.room.id}#m-${asked.card.id}`);
  let lists = await countsMatch(env.mira);
  assert.ok(lists.decisions.some((item) => item.id === asked.id && item.origin?.computer === "Mira's laptop"));
  assert.equal((await shell(env.mira)).decisions, 1);

  await saveSettings(db, env.mira.id, { node: { needsInEnsemble: false } });
  lists = await countsMatch(env.mira);
  assert.ok(!lists.decisions.some((item) => item.id === asked.id), "kept in the Node chat");
  assert.equal((await shell(env.mira)).decisions, 0);
  const plain = json(await env.mira.inject({ method: "GET", url: "/api/decisions" })).decisions as Array<{ id: string }>;
  assert.ok(plain.some((item) => item.id === asked.id), "Node, the CLI and the phone's plain list still have it");
  await saveSettings(db, env.mira.id, { node: { needsInEnsemble: true } });

  await env.mira.inject({ method: "POST", url: `/api/decisions/${asked.id}/decide`, payload: { decision: "deny", scope: "once" } });
  assert.equal((await cardData(asked.card.id)).status, "denied");
});

test("leaving the chat alerts about the asks and cards held there after a moment; a room still open keeps its own alert waiting", async () => {
  const env = await setup();
  const other = json(await env.mira.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Launch", nodeIds: [env.node.id] } })).room as { id: string };
  await watch(env.mira, env.room.id, true);
  await watch(env.mira, other.id, true);
  const asked = await computerQuestion(env);
  const card = await postCard(env);
  const kept = await postCard(env, other.id);
  assert.ok((await decision(asked.id)).holdUntil);
  for (const id of [card.id, kept.id]) near(String((await cardData(id)).holdUntil), Date.now() + ASK_HOLD_MS);
  let lists = await countsMatch(env.mira);
  // Two cards posted in the same millisecond have no order between them: compared as sets.
  const ids = (rows: Array<{ id: string }>) => rows.map((item) => item.id).sort();
  assert.deepEqual([ids(lists.decisions), ids(lists.cards)], [[asked.id], [kept.id, card.id].sort()], "everything held is listed at once");
  const heldUntil = (await decision(asked.id)).holdUntil!;

  const left = Date.now();
  await watch(env.mira, env.room.id, false);
  await until("the held asks' alerts", async () => (await alerts(`decision:${asked.id}`)) === 1 && (await alerts(`node-card:${card.id}`)) === 1, LEFT_GRACE_MS + 5_000);
  const surfaced = (await decision(asked.id)).surfacedAt!;
  assert.ok(surfaced.getTime() - left >= LEFT_GRACE_MS - 100, "a page moving between views has a moment to say it is back");
  assert.ok(surfaced.getTime() < heldUntil.getTime(), "before its minute ended");
  const data = await cardData(card.id);
  assert.ok(data.surfacedAt, "the card has alerted");
  const notice = await db.notification.findFirstOrThrow({ where: { subject: `node-card:${card.id}` } });
  assert.equal(notice.url, `${NODE_SITE}/r/${env.room.id}#m-${card.id}`);
  assert.equal(notice.urgent, true);
  assert.equal(notice.kind, "decision");
  assert.match(notice.title, new RegExp(`^@${env.node.slug} needs you: Draft: the release notes are ready\\.`));
  assert.ok((await bell(env.mira)).some((item) => item.id === notice.id));
  assert.equal((await cardData(kept.id)).surfacedAt, undefined, "the room still open keeps its card");
  assert.equal(await alerts(`node-card:${kept.id}`), 0);
  lists = await countsMatch(env.mira);
  assert.deepEqual(lists.decisions.map((item) => item.id), [asked.id]);
  assert.deepEqual(ids(lists.cards), [kept.id, card.id].sort());

  // The other room's hold ends with the person still there: it alerts anyway, once.
  await pastCardHold(kept.id);
  const frames = await framesDuring(env.mira.id, async () => assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 1, decided: 0 }));
  assert.ok(frames.some((frame) => frame.event === "approval" && frame.data.source === "node" && frame.data.id === kept.id));
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await alerts(`node-card:${kept.id}`), 1);
  assert.equal((await countsMatch(env.mira)).cards.length, 2);

  for (const id of [card.id, kept.id]) assert.equal((await env.mira.inject({ method: "POST", url: `/api/node/approvals/${id}`, payload: { decision: "discard" } })).statusCode, 200);
  await env.mira.inject({ method: "POST", url: `/api/decisions/${asked.id}/decide`, payload: { decision: "deny", scope: "once" } });
  lists = await countsMatch(env.mira);
  assert.deepEqual([lists.decisions.length, lists.cards.length], [0, 0]);
  assert.ok(!(await bell(env.mira)).some((item) => item.id === notice.id), "an answered card's alert leaves the bell");
  await watch(env.mira, other.id, false);
});

test("an ask answered in the chat while its alert waits leaves Needs me at once and never reaches the bell", async () => {
  const env = await setup();
  await watch(env.mira, env.room.id, true);
  const asked = await computerQuestion(env);
  let card!: Awaited<ReturnType<typeof postCard>>;
  const posted = await framesDuring(env.mira.id, async () => {
    card = await postCard(env);
  });
  assert.ok(posted.some((frame) => frame.event === "approval" && frame.data.id === card.id && frame.data.status === "held"));
  assert.ok((await cardData(card.id)).holdUntil);
  const listed = await countsMatch(env.mira);
  assert.deepEqual([listed.decisions.map((item) => item.id), listed.cards.map((item) => item.id)], [[asked.id], [card.id]], "both in Needs me while their alerts wait");

  // The computer card's buttons answer its decision; the card's own route answers the card.
  assert.equal((await env.mira.inject({ method: "POST", url: `/api/decisions/${asked.id}/decide`, payload: { decision: "deny", scope: "once" } })).statusCode, 200);
  const discarded = await env.mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } });
  assert.equal(discarded.statusCode, 200, discarded.body);
  assert.equal(json(discarded).message.data.status, "discarded");
  assert.equal((await cardData(asked.card.id)).status, "denied");

  await pastHold(asked.id);
  await pastCardHold(card.id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await alerts(`decision:${asked.id}`), 0);
  assert.equal(await alerts(`node-card:${card.id}`), 0);
  await watch(env.mira, env.room.id, false);
  await new Promise((resolve) => setTimeout(resolve, LEFT_GRACE_MS + 300));
  assert.equal(await alerts(`decision:${asked.id}`), 0, "leaving later moves nothing");
  assert.equal(await alerts(`node-card:${card.id}`), 0);
  const lists = await countsMatch(env.mira);
  assert.deepEqual([lists.decisions.length, lists.cards.length], [0, 0]);
});

test("the Hub lists every card a node holds for its owner, with a link to it, besides its runs' and computer questions' decisions; answered there, the chat's card says so", async () => {
  const env = await setup();
  const card = await postCard(env);
  const placed = await cardData(card.id);
  assert.equal(placed.holdUntil, undefined, "not watched: no hold");
  assert.ok(placed.surfacedAt, "it alerts at once");
  const notice = await db.notification.findFirstOrThrow({ where: { subject: `node-card:${card.id}` } });
  assert.deepEqual([notice.urgent, notice.kind, notice.url], [true, "decision", `${NODE_SITE}/r/${env.room.id}#m-${card.id}`], "with its urgent alert, as any ask the owner is away from");
  const asked = await computerQuestion(env);
  const lists = await countsMatch(env.mira);
  assert.equal(lists.cards.length, 1);
  const listed = lists.cards[0]!;
  assert.equal(listed.id, card.id);
  assert.equal(listed.url, `${NODE_SITE}/r/${env.room.id}#m-${card.id}`);
  assert.equal(listed.node?.slug, env.node.slug);
  assert.equal(listed.room?.id, env.room.id);
  assert.equal(listed.origin, null, "a node's own card is no run's");
  assert.deepEqual(lists.decisions.map((item) => item.id), [asked.id], "the computer card's decision, not the card");
  const counts = await shell(env.mira);
  assert.deepEqual([counts.decisions, counts.nodeApprovals], [1, 1]);

  // Another account never sees Mira's cards or questions.
  const ben = await h.asUser();
  assert.deepEqual(await hubCards(ben), []);
  assert.ok(!(await hubDecisions(ben)).some((item) => item.id === asked.id));

  await saveSettings(db, env.mira.id, { node: { needsInEnsemble: false } });
  assert.deepEqual(await hubCards(env.mira), [], "kept on Node: the Hub lists none");
  assert.equal((await shell(env.mira)).nodeApprovals, 0);
  await saveSettings(db, env.mira.id, { node: { needsInEnsemble: true } });

  const answered = await env.mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } });
  assert.equal(answered.statusCode, 200, answered.body);
  const inChat = json(await env.mira.inject({ method: "GET", url: `/api/node/messages/${card.id}` })).message as { data: { status: string } };
  assert.equal(inChat.data.status, "discarded", "the chat's card is settled");
  assert.deepEqual(await hubCards(env.mira), []);
  await env.mira.inject({ method: "POST", url: `/api/decisions/${asked.id}/decide`, payload: { decision: "deny", scope: "once" } });
  assert.equal((await shell(env.mira)).needsMe, 0);
});

test("a node run's question asked while its owner watches the chat is in Needs me at once; its alert waits, then opens its card", async () => {
  const env = await setup();
  const task = await db.task.create({ data: { userId: env.mira.id, title: "Fix the login bug" } });
  const leaseToken = randomBytes(8).toString("hex");
  const job = await db.workspaceJob.create({
    data: { userId: env.mira.id, taskId: task.id, deviceId: env.laptop.id, kind: "code", executionMode: "sandbox", model: "copilot", provider: "copilot", status: "running", leaseOwner: env.laptop.id, leaseUntil: new Date(Date.now() + 600_000), leaseToken },
  });
  const { message: runCard } = await postMessage(db, { roomId: env.room.id, userId: env.mira.id, authorKind: "node", authorNodeId: env.node.id, kind: "run", body: task.title, data: { jobId: job.id, status: "running", private: false } });
  await db.nodeRun.create({ data: { userId: env.mira.id, nodeId: env.node.id, roomId: env.room.id, messageId: runCard.id, jobId: job.id, taskId: task.id, status: "running", settings: { resolved: { agent: "copilot-cli" } } } });

  await watch(env.mira, env.room.id, true);
  const asked = await env.key.inject({ method: "POST", url: `/api/devices/self/jobs/${job.id}/ask`, payload: { leaseToken, title: "Which table keeps the export?", event: "question", options: ["exports", "reports"] } });
  assert.equal(asked.statusCode, 201, asked.body);
  const id = json(asked).decisionId as string;
  const row = await decision(id);
  near(row.holdUntil, row.requestedAt.getTime() + ASK_HOLD_MS);
  assert.equal(row.surfacedAt, null);
  assert.equal(await alerts(`decision:${id}`), 0);
  const card = await db.nodeMessage.findFirstOrThrow({ where: { kind: "approval", AND: [{ data: { path: ["type"], equals: "run_decision" } }, { data: { path: ["decisionId"], equals: id } }] } });
  assert.equal((card.data as { status: string }).status, "pending", "the card is in the chat");
  assert.ok((await countsMatch(env.mira)).decisions.some((item) => item.id === id), "and in Needs me at once");

  await pastHold(id);
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 1, decided: 0 });
  const notice = await db.notification.findFirstOrThrow({ where: { subject: `decision:${id}` } });
  assert.equal(notice.url, `${NODE_SITE}/r/${env.room.id}#m-${card.id}`);
  assert.equal(notice.title, "Agent needs you: Which table keeps the export?");
  const listed = (await countsMatch(env.mira)).decisions.find((item) => item.id === id);
  assert.equal(listed?.origin?.node?.url, `${NODE_SITE}/r/${env.room.id}#m-${card.id}`);
  assert.equal((await decision(id)).decideAt, null, "Ensemble never answers a node run's question for the person");

  const answered = await env.mira.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "allow", scope: "once", reason: "exports" } });
  assert.equal(answered.statusCode, 200, answered.body);
  await until("the card to say it was answered", async () => ((await cardData(card.id)).status === "answered" ? true : null));
  assert.ok(!(await countsMatch(env.mira)).decisions.some((item) => item.id === id));
  await watch(env.mira, env.room.id, false);
});

test("a held ask's own timer alerts at the end of its hold, without the sweep", async () => {
  const env = await setup();
  await watch(env.mira, env.room.id, true);
  const card = await postCard(env);
  const asked = await computerQuestion(env);
  assert.ok((await cardData(card.id)).holdUntil);
  assert.ok((await decision(asked.id)).holdUntil);

  // The minute is shortened to a moment: the timers are the ones a hold arms.
  const soon = new Date(Date.now() + 300);
  const data = await cardData(card.id);
  const shortened = await db.nodeMessage.update({ where: { id: card.id }, data: { data: { ...data, holdUntil: soon.toISOString() } } });
  armCardHold(db, shortened);
  await db.agentDecision.update({ where: { id: asked.id }, data: { holdUntil: soon } });
  assert.equal(await surfaceAsk(db, asked.id), false, "not due yet: its timer is armed again for the new end");
  const frames = await framesDuring(env.mira.id, () => until("both alerts", async () => (await alerts(`node-card:${card.id}`)) === 1 && (await alerts(`decision:${asked.id}`)) === 1, 5_000));
  assert.ok((await cardData(card.id)).surfacedAt);
  assert.ok((await decision(asked.id)).surfacedAt);
  assert.ok(frames.some((frame) => frame.event === "approval" && frame.data.id === card.id));
  assert.ok(frames.some((frame) => frame.event === "decision" && frame.data.id === asked.id && frame.data.status === "pending"));
  const lists = await countsMatch(env.mira);
  assert.deepEqual([lists.cards.map((item) => item.id), lists.decisions.map((item) => item.id)], [[card.id], [asked.id]]);
  await watch(env.mira, env.room.id, false);
});

test("two attempts to alert about one held ask at once: one alert, one frame", async () => {
  const env = await setup();
  await watch(env.mira, env.room.id, true);
  const card = await postCard(env);
  const asked = await computerQuestion(env);
  let won: boolean[] = [];
  const frames = await framesDuring(env.mira.id, async () => {
    won = [...(await Promise.all([surfaceCard(db, card.id, { early: true }), surfaceCard(db, card.id, { early: true }), surfaceCard(db, card.id)])), ...(await Promise.all([surfaceAsk(db, asked.id, { early: true }), surfaceAsk(db, asked.id, { early: true })]))];
  });
  assert.equal(won.slice(0, 3).filter(Boolean).length, 1, "one card surfacing wins");
  assert.equal(won.slice(3).filter(Boolean).length, 1, "one decision surfacing wins");
  assert.equal(await alerts(`node-card:${card.id}`), 1);
  assert.equal(await alerts(`decision:${asked.id}`), 1);
  assert.equal(frames.filter((frame) => frame.event === "approval" && frame.data.id === card.id).length, 1);
  assert.equal(frames.filter((frame) => frame.event === "decision" && frame.data.id === asked.id && frame.data.status === "pending").length, 1);
  await watch(env.mira, env.room.id, false);
});

test("a held card that asks again after a failed attempt keeps its hold and its timer; one waiting for a code keeps its alert", async () => {
  const env = await setup();
  await watch(env.mira, env.room.id, true);
  const card = await postCard(env);
  // Ensemble acts on the owner's answer while the hold runs out: nothing surfaces meanwhile.
  const working = await updateMessageData(db, card, { status: "applying", holdUntil: new Date(Date.now() - 1_000).toISOString() });
  assert.deepEqual(await sweepAskTimers(h.app), { surfaced: 0, decided: 0 });
  assert.equal(await alerts(`node-card:${card.id}`), 0);
  // The attempt failed: the card asks again, and its hold being over, its timer alerts at once.
  await updateMessageData(db, working, { status: "pending", error: "Could not apply." });
  await until("the card's alert", async () => (await alerts(`node-card:${card.id}`)) === 1, 5_000);
  assert.ok((await cardData(card.id)).surfacedAt);
  assert.deepEqual((await countsMatch(env.mira)).cards.map((item) => item.id), [card.id]);
  await watch(env.mira, env.room.id, false);

  // A sign-in asked while the owner is away: in Needs me at once with its alert, which stays while the site asks for a code.
  const { message: login } = await postMessage(db, { roomId: env.room.id, userId: env.mira.id, authorKind: "node", authorNodeId: env.node.id, kind: "approval", body: `@${env.node.slug} needs you to sign in to portal.example.test.`, data: { type: "login", status: "pending" }, visibleTo: [env.mira.id] });
  const notice = await db.notification.findFirstOrThrow({ where: { subject: `node-card:${login.id}` } });
  assert.equal(notice.title, `@${env.node.slug} needs you to sign in to portal.example.test.`);
  const asking = await updateMessageData(db, login, { status: "needs_code", codeHint: "Enter the 6-digit code" });
  assert.ok((await hubCards(env.mira)).some((item) => item.id === login.id), "the Hub lists it");
  assert.ok((await bell(env.mira)).some((item) => item.id === notice.id), "and the bell keeps its alert");
  await updateMessageData(db, asking, { status: "signed_in" });
  assert.ok(!(await bell(env.mira)).some((item) => item.id === notice.id), "signed in: the alert leaves");
});

test("no number of computer or run cards pushes a card out of the Hub's list or its count; held cards are listed", async () => {
  const env = await setup();
  const card = await postCard(env);
  const later = Date.now() + 1_000;
  const room = await db.nodeRoom.findUniqueOrThrow({ where: { id: env.room.id }, select: { lastSeq: true } });
  const holdUntil = new Date(Date.now() + ASK_HOLD_MS).toISOString();
  const kinds = [...Array.from({ length: 30 }, () => ({ type: "computer", status: "pending", decisionId: randomUUID() })), ...Array.from({ length: 30 }, () => ({ type: "run_decision", status: "pending", decisionId: randomUUID() })), ...Array.from({ length: 10 }, () => ({ type: "post", status: "pending", holdUntil }))];
  await db.nodeMessage.createMany({
    data: kinds.map((data, index) => ({ roomId: env.room.id, seq: room.lastSeq + 100 + index, userId: env.mira.id, authorKind: "node", authorNodeId: env.node.id, kind: "approval", body: "Newer card", data, visibleTo: [env.mira.id], createdAt: new Date(later + index) })),
  });
  const lists = await countsMatch(env.mira);
  assert.equal(lists.cards.length, 11, "the held posts and the first card; no computer or run card");
  assert.ok(lists.cards.some((item) => item.id === card.id), "the oldest card is still listed");
  assert.ok(lists.cards.every((item) => item.data.type === "post"));
  assert.equal((await shell(env.mira)).nodeApprovals, 11);
  await db.nodeMessage.deleteMany({ where: { roomId: env.room.id, body: "Newer card" } });
});

/** Every frame published while `work` runs, on any channel (the person's Ensemble stream and their `node:` stream). */
async function allFramesDuring(work: () => Promise<unknown>): Promise<Array<{ to: string; event: string; data: Record<string, unknown> }>> {
  const frames: Array<{ to: string; event: string; data: Record<string, unknown> }> = [];
  const stop = sseHub.onFrame(({ userId: to, frame }) => frames.push({ to, event: frame.event, data: frame.data as Record<string, unknown> }));
  try {
    await work();
  } finally {
    stop();
  }
  return frames;
}

const chatCard = async (user: HttpUser, roomId: string, id: string) =>
  ((json(await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` })).messages as Array<{ id: string; kind: string; data: { status?: string } }>).find((item) => item.id === id) ?? null);

test("the owner's rule: an ask is in its chat until answered and in Needs me the moment it is asked; answered in either place, it settles everywhere live", async () => {
  const env = await setup();
  // The owner has the chat open: the strictest case, as only the alert may wait there.
  await watch(env.mira, env.room.id, true, "web-window");
  let asked!: Awaited<ReturnType<typeof computerQuestion>>;
  let card!: Awaited<ReturnType<typeof postCard>>;
  const placed = await allFramesDuring(async () => {
    asked = await computerQuestion(env);
    card = await postCard(env);
  });

  // 1. In the chat, pending, for its owner.
  for (const id of [asked.card.id, card.id]) assert.equal((await chatCard(env.mira, env.room.id, id))?.data.status, "pending", "the ask is in the chat");
  // 2. In Needs me at once, counted, and every open Needs me (the Hub's stream, Node's and the phone's `node.needs`) was told to read again.
  let lists = await countsMatch(env.mira);
  assert.deepEqual([lists.decisions.map((item) => item.id), lists.cards.map((item) => item.id)], [[asked.id], [card.id]]);
  assert.equal((await shell(env.mira)).needsMe, 2);
  assert.ok(placed.some((frame) => frame.to === env.mira.id && frame.event === "decision" && frame.data.id === asked.id), "the Hub hears of the question");
  assert.ok(placed.some((frame) => frame.to === env.mira.id && frame.event === "approval" && frame.data.id === card.id), "the Hub hears of the card");
  assert.ok(placed.some((frame) => frame.to === `node:${env.mira.id}` && frame.event === "node.needs" && frame.data.id === asked.id), "Node and the phone hear of the question, by its id");
  assert.ok(placed.some((frame) => frame.to === `node:${env.mira.id}` && frame.event === "node.needs" && frame.data.id === card.id), "and of the card");
  assert.ok(placed.some((frame) => frame.to === `node:${env.mira.id}` && frame.event === "node.message" && (frame.data as { id?: string }).id === card.id), "the chat gets the card live");
  // Only the alert waits while the owner is in the chat.
  assert.equal(await alerts(`decision:${asked.id}`), 0);
  assert.equal(await alerts(`node-card:${card.id}`), 0);

  // 3a. Answered in Needs me (the decide route): the chat's card settles live and Needs me is empty.
  const fromNeedsMe = await allFramesDuring(async () => {
    const answered = await env.mira.inject({ method: "POST", url: `/api/decisions/${asked.id}/decide`, payload: { decision: "allow", scope: "once", reason: "Once" } });
    assert.equal(answered.statusCode, 200, answered.body);
  });
  assert.equal((await chatCard(env.mira, env.room.id, asked.card.id))?.data.status, "allowed", "the chat says it was answered");
  assert.ok(fromNeedsMe.some((frame) => frame.to === `node:${env.mira.id}` && frame.event === "node.message.updated" && (frame.data as { id?: string }).id === asked.card.id), "the chat's card changes live");
  assert.ok(fromNeedsMe.some((frame) => frame.to === env.mira.id && frame.event === "decision" && frame.data.id === asked.id), "every Needs me hears it");

  // 3b. Answered in the chat (the card's own route): it leaves Needs me, live, and never alerts.
  const fromChat = await allFramesDuring(async () => {
    const answered = await env.mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } });
    assert.equal(answered.statusCode, 200, answered.body);
  });
  assert.ok(fromChat.some((frame) => frame.to === env.mira.id && frame.event === "approval" && frame.data.id === card.id), "the Hub's Needs me hears it");
  assert.ok(fromChat.some((frame) => frame.to === `node:${env.mira.id}` && frame.event === "node.needs" && frame.data.id === card.id), "Node's and the phone's Needs me hear it");
  lists = await countsMatch(env.mira);
  assert.deepEqual([lists.decisions.length, lists.cards.length], [0, 0], "nothing is left in Needs me");
  assert.equal((await shell(env.mira)).needsMe, 0);
  await watch(env.mira, env.room.id, false, "web-window");
  await new Promise((resolve) => setTimeout(resolve, LEFT_GRACE_MS + 300));
  assert.equal(await alerts(`decision:${asked.id}`), 0, "answered while its alert waited: no alert ever");
  assert.equal(await alerts(`node-card:${card.id}`), 0);
});
