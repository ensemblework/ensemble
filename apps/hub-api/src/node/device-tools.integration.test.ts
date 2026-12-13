/**
 * A node's own tools on its owner's computer, from the server's side (node/device-tools.ts): each call
 * goes to the computer as `node.tool.request` and comes back as its answer. The first use of a folder
 * asks on an owner-only card in the chat; the call waits for the answer and goes again by itself, hears
 * no, or (not answered in time, or the owner wrote meanwhile) parks its turn without a reply until the
 * answer wakes it with the call to make again; a plan step waiting so stays working. Public pages need
 * no answer unless the owner asks before browsing; a node's tool operation is its own across
 * conversations; what it captures comes with its reply; terminal screenshots and shared files go as
 * their requests; unattended calls say so; an older computer is asked to update; a long command runs
 * on in the background and wakes its node once when it ends, unless the node stopped it, a newer
 * attempt at the same sign-in replaced it, or it was a sign-in that ran out of time; a failure it knows
 * comes with a hint. A model call past its limit says so. Node runs get only the secrets they name.
 * The computer is simulated: it hears frames on its event stream and answers with its device key.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test, { after, afterEach } from "node:test";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import { crewPlan } from "../test/crew-plans.js";
import type { RuntimeTurn } from "../lib/model-turn.js";

// A call waits this long for its owner here; tests that let it run out set less.
process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS = "60000";
const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { saveSettings } = await import("../lib/settings.js");
const { RunProfile } = await import("@ensemble/shared-types");
const { sseHub } = await import("../lib/sse.js");
const { deviceTools, forComputer, signInWhich, unseenNote, unseenPaths } = await import("./device-tools.js");
const { postMessage } = await import("./store.js");
const { ModelTimeoutError } = await import("../lib/model-timeout.js");
after(() => h.close());

type Call = { name: string; arguments: Record<string, unknown> };
type Seen = { slug: string; transcript: string; tools: string[] };
let script: (turn: Seen) => { calls?: Call[]; text?: string; then?: string; fails?: Error } = () => ({ text: "ok" });
const seen: Seen[] = [];

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const system = messages.filter((row) => row.role === "system").map((row) => String(row.content)).join("\n");
  const slug = /You are .+? \(@([a-z0-9-]+)\), (?:an Ensemble Node|a temporary helper)/.exec(system)?.[1] ?? "?";
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  const current: Seen = { slug, transcript, tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name) };
  if (!second) seen.push(current);
  const step = script(current);
  if (step.fails) throw step.fails;
  const calls = second ? [] : (step.calls ?? []);
  const text = second ? (step.then ?? "Done.") : calls.length ? "" : (step.text ?? "ok");
  const turn: RuntimeTurn = {
    text,
    toolCalls: calls.map((call, index) => ({ id: `call-${randomBytes(4).toString("hex")}-${index}`, name: call.name, arguments: JSON.stringify(call.arguments) })),
    model: "test-model",
    credits: 0,
    tokensIn: 10,
    tokensOut: 5,
    reasoning: "",
    raw: {},
    finishReason: "stop",
    cutOff: false,
  };
  if (text) args.onDelta?.(text);
  return turn;
});

afterEach(async () => {
  await settleTurns();
  seen.length = 0;
  script = () => ({ text: "ok" });
});

const json = (response: LightMyRequestResponse) => response.json() as any;

async function person(name: string): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, emailVerifiedAt: new Date() } });
  return user;
}

/** Mira's computer, new enough for node tools, with her run profile in the mode given. */
async function laptopFor(user: HttpUser, mode: "ask" | "unattended" = "ask", capabilities: Record<string, unknown> = { nodeTools: 1 }) {
  const key = await h.asToken(user, "device");
  const laptop = await h.prisma.device.create({ data: { userId: user.id, name: "Mira's laptop", platform: "linux", tokenId: key.id, lastSeenAt: new Date(), capabilities: { folders: ["app"], engines: ["claude-code"], ...capabilities } as never } });
  await saveSettings(h.prisma, user.id, { runProfiles: [RunProfile.parse({ id: "main", name: "Main", engine: "claude-code", mode, delivery: "local", deviceId: laptop.id })], defaultRunProfileId: "main" });
  return { laptop, key };
}

async function createNode(user: HttpUser) {
  const response = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId: "assistant" } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response) as { node: { id: string; slug: string }; room: { id: string } };
}

async function say(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  await settleTurns();
}

async function lastReply(user: HttpUser, roomId: string, nodeId: string) {
  const response = await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` });
  const rows = json(response).messages as Array<{ authorNodeId: string | null; body: string; data: { tools?: Array<{ name: string; state: string; summary: string | null }> } }>;
  return rows.filter((row) => row.authorNodeId === nodeId).at(-1)!;
}

/** The simulated computer: answers each node tool request with `answer(data)`, and records what it heard. */
function computer(laptopId: string, key: { inject: HttpUser["inject"] }, answer: (data: Record<string, unknown>) => { status: number; body: Record<string, unknown> } | Promise<{ status: number; body: Record<string, unknown> }>) {
  const heard: Array<Record<string, unknown>> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${laptopId}` || frame.event !== "node.tool.request") return;
    const data = frame.data as Record<string, unknown> & { id: string };
    heard.push(data);
    setTimeout(async () => {
      const reply = await answer(data);
      await key.inject({ method: "POST", url: `/api/devices/self/code-requests/${data.id}`, payload: reply });
    }, 5);
  });
  return { heard, stop };
}

const gitStatus = { calls: [{ name: "computer_git", arguments: { folder: "app", op: "status" } }], then: "Checked." };

test("file tracking failures are visible without rejecting an otherwise successful command", async () => {
  const user = await person("File tracking owner");
  const { laptop, key } = await laptopFor(user, "unattended", { nodeTools: 3 });
  const { node, room } = await createNode(user);
  script = () => ({ calls: [{ name: "computer_run", arguments: { folder: "app", command: "pwd" } }], then: "Command ran." });
  const device = computer(laptop.id, key, () => ({ status: 200, body: { stdout: "/project\n", exitCode: 0, fileTrackingError: "Edited-file tracking is unavailable (EACCES)." } }));
  try {
    await say(user, room.id, "Show the working folder");
    const messages = await rows(user, room.id);
    const warning = messages.find(message => message.data?.type === "file_tracking");
    assert.ok(warning?.private);
    assert.match(warning!.body, /unavailable/);
    assert.equal((await lastReply(user, room.id, node.id)).body, "Command ran.");
  } finally { device.stop(); }
});

/** Posts a message without waiting for the turns it starts (one may wait for its owner). */
async function post(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response).message as { id: string };
}

async function until<T>(check: () => Promise<T | null | undefined | false>, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

type Card = { id: string; kind: string; body: string; private: boolean; authorNodeId: string | null; data: Record<string, any> };

async function rows(user: HttpUser, roomId: string): Promise<Card[]> {
  return json(await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` })).messages as Card[];
}

/** The computer card in a room, once it is there. */
const computerCard = (user: HttpUser, roomId: string, status = "pending") =>
  until(async () => (await rows(user, roomId)).find((row) => row.kind === "approval" && row.data.type === "computer" && row.data.status === status), `a ${status} computer card`);

/** The node's text messages in a room (its replies; cards and run cards aside). */
const replies = async (user: HttpUser, roomId: string, nodeId: string) => (await rows(user, roomId)).filter((row) => row.authorNodeId === nodeId && row.kind === "text");

/** A computer that asks its owner about a folder (or address) until a call carries their answer for it; it keeps "This mission" and "Always" itself. */
function askingComputer(laptopId: string, key: { inject: HttpUser["inject"] }, ask: Record<string, unknown>, ok: (data: Record<string, unknown>) => Record<string, unknown> = () => ({ exitCode: 0, output: "## main\n M src/app.ts\n" })) {
  let kept = false;
  return computer(laptopId, key, (data) => {
    const grants = (data.grants as Array<{ id: string; scope: string; target: string }>).filter((grant) => grant.target === ask.target);
    if (!grants.length && !kept) return { status: 428, body: { ask } };
    if (grants.some((grant) => grant.scope !== "once")) kept = true;
    return { status: 200, body: { ...ok(data), ...(grants.length ? { grantsUsed: grants.map((grant) => grant.id) } : {}) } };
  });
}

const waitSetting = process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS;
const nodeOrigin = process.env.ENSEMBLE_NODE_WEB_ORIGIN;
afterEach(() => {
  if (waitSetting === undefined) delete process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS;
  else process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS = waitSetting;
  if (nodeOrigin === undefined) delete process.env.ENSEMBLE_NODE_WEB_ORIGIN;
  else process.env.ENSEMBLE_NODE_WEB_ORIGIN = nodeOrigin;
});

test("the first use of a folder asks on a card in the chat; the call waits, and once allowed it goes again by itself", async () => {
  process.env.ENSEMBLE_NODE_WEB_ORIGIN = "https://node.example.test";
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const { node, room } = await createNode(mira);
  const ask = { capability: "git", target: "/home/mira/projects/app", label: "app", scope: "folder", weak: false };
  const device = askingComputer(laptop.id, key, ask);
  const statuses: Array<Record<string, unknown>> = [];
  const listen = sseHub.onFrame(({ userId, frame }) => {
    if (userId === `node:${mira.id}` && frame.event === "node.status") statuses.push(frame.data as Record<string, unknown>);
  });
  try {
    script = (turn) => (turn.transcript.includes("what changed") ? gitStatus : { text: "ok" });
    await post(mira, room.id, "what changed in app?");
    const card = await computerCard(mira, room.id);
    assert.ok(seen[0]!.tools.includes("computer_run") && seen[0]!.tools.includes("computer_git") && seen[0]!.tools.includes("computer_terminal_screenshot") && seen[0]!.tools.includes("node_share_file") && seen[0]!.tools.includes("computer_sudo"), "a DM with its owner has the computer tools");
    assert.equal(device.heard.length, 1);
    assert.equal(device.heard[0]!.attended, true, "the owner's profile asks first");
    assert.equal(device.heard[0]!.tool, "git");
    assert.equal(device.heard[0]!.nodeSlug, node.slug, "the computer knows the node's own folder by its handle");
    const decisions = await h.prisma.agentDecision.findMany({ where: { userId: mira.id, toolName: "Computer tools" } });
    assert.equal(decisions.length, 1);
    assert.match(decisions[0]!.title, /@assistant wants to read git in app on Mira's laptop/);
    // The card: in this chat, for the owner only, naming the call and the answers.
    assert.equal(card.private, true);
    assert.deepEqual((await h.prisma.nodeMessage.findUniqueOrThrow({ where: { id: card.id } })).visibleTo, [mira.id]);
    assert.equal(card.authorNodeId, node.id);
    const { answeredAt: _answeredAt, ...shape } = card.data;
    const asking = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id } });
    assert.deepEqual(shape, { type: "computer", status: "pending", decisionId: decisions[0]!.id, capability: "git", label: "app", scope: "folder", deviceName: "Mira's laptop", call: "git status", options: ["Once", "This mission", "Always for this folder"], answer: null, private: false, turnId: asking.id });
    assert.match(card.body, /@assistant wants to read git in app on Mira's laptop/);
    const notice = await h.prisma.notification.findFirstOrThrow({ where: { userId: mira.id, kind: "decision" } });
    assert.equal(notice.url, `https://node.example.test/r/${room.id}#m-${card.id}`, "the notification opens the card in the Node chat");
    assert.ok(statuses.some((row) => row.state === "waiting" && row.cardId === card.id && row.roomId === room.id), "the node shows as waiting for its owner");

    // Its decision is Needs me's entry everywhere: Node, the CLI, the phone and the Hub (asked with the chat not open,
    // it is there at once, node/needs-me.ts), linking to its card; the card itself is only in the Node chat.
    const needs = json(await mira.inject({ method: "GET", url: "/api/decisions" })).decisions as Array<{ id: string; canAnswer: boolean }>;
    assert.ok(needs.some((row) => row.id === decisions[0]!.id && row.canAnswer), "answerable on Node's Needs me, the CLI and the phone");
    const hub = json(await mira.inject({ method: "GET", url: "/api/decisions?surface=hub" })).decisions as Array<{ id: string; origin: { computer: string | null; node: { slug: string; url: string | null } | null } | null }>;
    const listed = hub.find((row) => row.id === decisions[0]!.id);
    assert.equal(listed?.origin?.computer, "Mira's laptop", "the Hub's Needs me names the computer");
    assert.equal(listed?.origin?.node?.slug, node.slug);
    assert.equal(listed?.origin?.node?.url, `https://node.example.test/r/${room.id}#m-${card.id}`, "and links to the card");
    assert.equal(json(await mira.inject({ method: "GET", url: "/api/shell" })).decisions, 1);
    assert.ok(!(json(await mira.inject({ method: "GET", url: "/api/node/approvals" })).approvals as Array<{ id: string }>).some((row) => row.id === card.id), "the card is not listed besides its decision");
    assert.equal(json(await mira.inject({ method: "GET", url: "/api/shell" })).nodeApprovals, 0);
    const bridge = await h.asToken(mira, "bridge");
    assert.deepEqual(json(await bridge.inject({ method: "GET", url: "/api/bridge/node" })).approvals, [], "nor by the CLI's Node tab");
    assert.ok((json(await mira.inject({ method: "GET", url: "/api/node/activity" })).approvals as Array<{ id: string }>).some((row) => row.id === card.id), "Node's own activity keeps it");

    // The owner answers on the card (as the Node chat sends it): the waiting call goes again with the answer and returns.
    const answered = await mira.inject({ method: "POST", url: `/api/decisions/${decisions[0]!.id}/decide`, payload: { decision: "allow", scope: "once", reason: "This mission" } });
    assert.equal(answered.statusCode, 200, answered.body);
    await settleTurns();
    assert.equal(device.heard.length, 2);
    assert.deepEqual(device.heard[1]!.grants, [{ id: decisions[0]!.id, scope: "mission", target: ask.target }]);
    const reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.equal(reply.body, "Checked.");
    assert.deepEqual(reply.data.tools!.map((tool: { name: string; state: string }) => [tool.name, tool.state]), [["computer_git", "ok"]]);
    assert.ok(!JSON.stringify(reply).includes("Needs me"));
    const settled = (await rows(mira, room.id)).find((row) => row.id === card.id)!;
    assert.deepEqual([settled.data.status, settled.data.answer, typeof settled.data.answeredAt], ["allowed", "This mission", "string"]);
    const detail = (await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: decisions[0]!.id } })).detail as { nodeTool: { delivered: boolean; announced: boolean } };
    assert.deepEqual([detail.nodeTool.delivered, detail.nodeTool.announced], [true, true]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), 1, "the answer does not wake the node a second time");

    // Once used, the answer is the computer's to keep: it is not sent again.
    await say(mira, room.id, "what changed in app?");
    assert.deepEqual(device.heard.at(-1)!.grants, []);
  } finally {
    listen();
    device.stop();
  }
});

test("an answer no call has used yet goes only with a call it covers: Once and This mission with one of the same conversation or plan, Always with any, one about the agent's own calls never", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const { node, room } = await createNode(mira);
  const target = "/home/mira/projects/app";
  const here = `conversation:${room.id}:shared`;
  // Answers on cards whose turns parked, before the calls they wake have used them.
  const answered = async (reason: string, mission: string, own?: { what: string; kind: string }) =>
    (
      await h.prisma.agentDecision.create({
        data: {
          userId: mira.id, source: "ensemble", event: "question", toolName: "Computer tools", title: "@assistant wants to read git in app on Mira's laptop", status: "decided", decision: "allow", reason, decidedAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
          detail: { options: own ? ["Allow changes and commands", "Allow changes and commands for this run"] : ["Once", "This mission", "Always for this folder"], nodeTool: { nodeId: node.id, nodeSlug: node.slug, roomId: room.id, private: false, planId: null, planStep: null, mission, deviceId: laptop.id, deviceName: "Mira's laptop", capability: "git", target, label: "app", scope: "folder", ...(own ? { own } : {}), parked: [], delivered: false, announced: false } },
        },
      })
    ).id;
  const elsewhere = "conversation:another-room:private";
  await answered("Once", elsewhere);
  await answered("This mission", "plan-7");
  const always = await answered("Always for this folder", elsewhere);
  const mission = await answered("This mission", here);
  await answered("Allow changes and commands for this run", here, { what: "change src/app.ts", kind: "write" });
  await answered("Allow changes and commands", here, { what: "change src/app.ts", kind: "write" });
  const device = computer(laptop.id, key, () => ({ status: 200, body: { exitCode: 0, output: "## main\n" } }));
  try {
    script = (turn) => (turn.transcript.includes("what changed") ? gitStatus : { text: "ok" });
    await say(mira, room.id, "what changed in app?");
    assert.equal(device.heard.length, 1);
    const sent = (device.heard[0]!.grants as Array<{ id: string; scope: string }>).map((grant) => [grant.id, grant.scope]);
    assert.deepEqual(sent.sort(), [[always, "always"], [mission, "mission"]].sort(), "another conversation's or a plan's Once and This mission stay for their calls; the agent's own answers go back by its own asks");
  } finally {
    device.stop();
  }
});

test("an app on the node's own agent screen is asked about as its own screen, not the owner's", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "ask", { nodeTools: 1, desktop: 1 });
  const { node, room } = await createNode(mira);
  const ask = { capability: "desktop", target: "org.gnome.Ptyxis", label: "Terminal", scope: "app", weak: false, screen: "agent" };
  const device = askingComputer(laptop.id, key, ask, () => ({ ok: true, summary: "Typed.", evidence: [], refused: [] }));
  try {
    script = (turn) => (turn.transcript.includes("terminal") ? { calls: [{ name: "desktop_act", arguments: { screen: "agent", foreground: true, steps: [{ action: "type", text: "ls" }] } }], then: "Typed ls." } : { text: "ok" });
    await post(mira, room.id, "type ls in a terminal on your own screen");
    const card = await computerCard(mira, room.id);
    assert.equal(card.body, `@${node.slug} wants to use Terminal on its own screen on Mira's laptop`);
    assert.deepEqual([card.data.scope, card.data.screen, card.data.options], ["app", "agent", ["This mission"]]);
    const allowed = await mira.inject({ method: "POST", url: `/api/decisions/${card.data.decisionId}/decide`, payload: { decision: "allow", scope: "once", reason: "This mission" } });
    assert.equal(allowed.statusCode, 200, allowed.body);
    await settleTurns();
    assert.equal(device.heard.length, 2, "the call went again with the answer");
  } finally {
    device.stop();
  }
});

test("no to the owner's screen: the node hears that its own screen is ready, only where it is", async () => {
  const ask = { capability: "desktop", target: "screen:owner", label: "the pointer and keyboard", scope: "app", weak: false, screen: "owner" };
  const ownScreen = 'Your own screen is ready: use screen "agent" for this.';
  for (const agentReady of [true, false]) {
    const mira = await person("Mira");
    const { laptop, key } = await laptopFor(mira, "ask", { nodeTools: 1, desktop: 1, desktopReadiness: { ready: true, session: "wayland", agentScreen: { ready: agentReady, version: null } } });
    const { node, room } = await createNode(mira);
    const device = askingComputer(laptop.id, key, ask, () => ({ ok: true, summary: "Opened.", evidence: [], refused: [] }));
    try {
      script = (turn) => (turn.transcript.includes("calculator") ? { calls: [{ name: "desktop_open", arguments: { app: "org.gnome.Calculator", screen: "owner" } }], then: "Not opened." } : { text: "ok" });
      await post(mira, room.id, "open the calculator on my computer");
      const card = await computerCard(mira, room.id);
      const denied = await mira.inject({ method: "POST", url: `/api/decisions/${card.data.decisionId}/decide`, payload: { decision: "deny", scope: "once" } });
      assert.equal(denied.statusCode, 200, denied.body);
      await settleTurns();
      const summary = (await replies(mira, room.id, node.id)).at(-1)!.data.tools[0].summary as string;
      assert.match(summary, /Your owner chose not to allow this call/);
      assert.equal(summary.includes(ownScreen), agentReady, summary);
    } finally {
      device.stop();
    }
  }
});

test("no on the card: the call hears it and the node goes on without it", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const { node, room } = await createNode(mira);
  const device = askingComputer(laptop.id, key, { capability: "run", target: "/home/mira/projects/app", label: "app", scope: "folder", weak: false });
  try {
    script = (turn) => (turn.transcript.includes("run the tests") ? { calls: [{ name: "computer_run", arguments: { folder: "app", command: "npm test" } }], then: "I could not run them: you said no." } : { text: "ok" });
    await post(mira, room.id, "run the tests in app");
    const card = await computerCard(mira, room.id);
    assert.equal(card.data.call, "Run: npm test");
    const denied = await mira.inject({ method: "POST", url: `/api/decisions/${card.data.decisionId}/decide`, payload: { decision: "deny", scope: "once" } });
    assert.equal(denied.statusCode, 200, denied.body);
    await settleTurns();
    assert.equal(device.heard.length, 1, "nothing ran");
    const reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools[0].summary, /Your owner chose not to allow this call \(Run: npm test\) in app on Mira's laptop/);
    const after = (await rows(mira, room.id)).find((row) => row.id === card.id)!;
    assert.deepEqual([after.data.status, after.data.answer], ["denied", "No"]);
  } finally {
    device.stop();
  }
});

test("not answered in time: the turn parks without a reply, and the answer later wakes the node with the call to make again", async () => {
  process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS = "300";
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const { node, room } = await createNode(mira);
  const ask = { capability: "git", target: "/home/mira/projects/app", label: "app", scope: "folder", weak: false };
  const device = askingComputer(laptop.id, key, ask);
  try {
    script = (turn) => (turn.transcript.includes("what changed") || turn.transcript.includes("Make this call again now") ? gitStatus : { text: "ok" });
    await say(mira, room.id, "what changed in app?");
    const card = await computerCard(mira, room.id);
    assert.deepEqual(await replies(mira, room.id, node.id), [], "no reply: nothing like “please approve”");
    const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id } });
    assert.equal(turn.status, "done");
    assert.equal(turn.outcome, "parked", "its real outcome is kept");
    const conversation = (await h.prisma.nodeRoomMember.findFirstOrThrow({ where: { roomId: room.id, nodeId: node.id } })).conversationId!;
    const note = await h.prisma.assistantMessage.findFirstOrThrow({ where: { conversationId: conversation, role: "assistant" }, orderBy: { createdAt: "desc" } });
    assert.equal(note.content, "Waiting for Mira to answer the card about git status (in app on Mira's laptop).", "the next turn knows what it waits for");

    // The owner answers later, here in the Hub: the card says so, and the node is woken with the exact call.
    const answered = await mira.inject({ method: "POST", url: `/api/decisions/${card.data.decisionId}/decide`, payload: { decision: "allow", scope: "once", reason: "Always for this folder" } });
    assert.equal(answered.statusCode, 200, answered.body);
    await until(async () => seen.some((row) => row.transcript.includes("Make this call again now")), "the node to be woken");
    await settleTurns();
    const woken = seen.find((row) => row.transcript.includes("Make this call again now"))!;
    assert.match(woken.transcript, /Your owner allowed your computer tools in app on Mira's laptop from now on\. Make this call again now: computer_git \{"folder":"app","op":"status","args":\[\]\}/);
    assert.deepEqual(device.heard.at(-1)!.grants, [{ id: card.data.decisionId, scope: "always", target: ask.target }]);
    assert.equal((await replies(mira, room.id, node.id)).at(-1)!.body, "Checked.");
    const after = (await rows(mira, room.id)).find((row) => row.id === card.id)!;
    assert.deepEqual([after.data.status, after.data.answer], ["allowed", "Always for this folder"]);
  } finally {
    device.stop();
  }
});

test("two steps of one plan parked on one question: the answer wakes each with its own call", async () => {
  process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS = "300";
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const lead = json(await mira.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId: "manager" } })).node as { id: string; slug: string };
  const worker = await createNode(mira);
  const crew = await mira.inject({ method: "POST", url: "/api/node/crews", payload: { title: "App", nodeIds: [lead.id, worker.node.id], leadNodeId: lead.id } });
  assert.equal(crew.statusCode, 201, crew.body);
  const crewRoom = json(crew).room as { id: string };
  const target = "/home/mira/projects/app";
  let kept = false;
  // The second step's question comes a little later, so it finds the first one waiting.
  const device = computer(laptop.id, key, async (data) => {
    const grants = (data.grants as Array<{ id: string; scope: string; target: string }>).filter((grant) => grant.target === target);
    if (grants.some((grant) => grant.scope !== "once")) kept = true;
    if (!grants.length && !kept) {
      if (data.op === "log") await new Promise((resolve) => setTimeout(resolve, 150));
      return { status: 428, body: { ask: { capability: "git", target, label: "app", scope: "folder", weak: false } } };
    }
    return { status: 200, body: { exitCode: 0, output: data.op === "log" ? "abc123 Fix\n" : "## main\n", ...(grants.length ? { grantsUsed: grants.map((grant) => grant.id) } : {}) } };
  });
  const git = (op: string) => ({ name: "computer_git", arguments: { folder: "app", op } });
  const report = (summary: string) => ({ name: "node_step_report", arguments: { outcome: "done", summary } });
  try {
    script = (turn) => {
      if (turn.transcript.includes("Make this call again now")) return { calls: turn.transcript.includes('"op":"log"') ? [git("log"), report("The log is read.")] : [git("status"), report("The status is read.")], then: "(no reply)" };
      if (turn.transcript.includes("Read the git status in app")) return { calls: [git("status")], then: "(no reply)" };
      if (turn.transcript.includes("Read the git log in app")) return { calls: [git("log")], then: "(no reply)" };
      if (turn.transcript.includes("look at app")) {
        return { calls: [crewPlan([{ to: worker.node.slug, brief: "Read the git status in app.", kind: "research" }, { to: worker.node.slug, brief: "Read the git log in app.", kind: "research" }])], then: "Planned." };
      }
      return { text: "Both are read." };
    };
    await say(mira, crewRoom.id, `@${lead.slug} look at app`);
    const questions = await h.prisma.agentDecision.findMany({ where: { userId: mira.id } });
    assert.equal(questions.length, 1, "one question for the plan's folder");
    const parked = (questions[0]!.detail as { nodeTool: { parked: Array<{ planStep: string; retry: string }> } }).nodeTool.parked;
    assert.equal(parked.length, 2, "both steps wait on it");
    const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { userId: mira.id } });
    assert.deepEqual((await h.prisma.nodeStep.findMany({ where: { missionId: mission.id } })).map((row) => row.status), ["working", "working"]);

    const answered = await mira.inject({ method: "POST", url: `/api/decisions/${questions[0]!.id}/decide`, payload: { decision: "allow", scope: "once", reason: "This mission" } });
    assert.equal(answered.statusCode, 200, answered.body);
    await until(async () => (await h.prisma.nodeStep.findMany({ where: { missionId: mission.id } })).every((row) => row.status === "done"), "both steps to finish");
    await settleTurns();
    const woken = seen.filter((row) => row.transcript.includes("Make this call again now"));
    assert.equal(woken.length, 2, "each step is woken once");
    assert.ok(woken.some((row) => row.transcript.includes('"op":"status"')) && woken.some((row) => row.transcript.includes('"op":"log"')), "each with its own call");
  } finally {
    device.stop();
  }
});

test("a new message from the owner ends the wait: the waiting turn parks and the message is answered next", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const { node, room } = await createNode(mira);
  const device = askingComputer(laptop.id, key, { capability: "run", target: "/home/mira/projects/app", label: "app", scope: "folder", weak: false });
  try {
    script = (turn) => (turn.transcript.includes("build app") ? { calls: [{ name: "computer_run", arguments: { folder: "app", command: "npm run build" } }], then: "Built." } : turn.transcript.includes("how is it going") ? { text: "Still waiting for your answer on the card." } : { text: "ok" });
    await post(mira, room.id, "build app");
    const card = await computerCard(mira, room.id);
    const started = Date.now();
    await say(mira, room.id, "how is it going?");
    assert.ok(Date.now() - started < 10_000, "the wait ended at once, not after its time");
    const said = await replies(mira, room.id, node.id);
    assert.deepEqual(said.map((row) => row.body), ["Still waiting for your answer on the card."], "the first turn parked without a reply; the new message got one");
    assert.equal((await rows(mira, room.id)).find((row) => row.id === card.id)!.data.status, "pending", "the card still waits");
    assert.equal(device.heard.length, 1);
  } finally {
    device.stop();
  }
});

test("a plan step waiting for its owner stays working: it is not nudged or blocked, and the answer carries it on", async () => {
  process.env.ENSEMBLE_NODE_PERMISSION_WAIT_MS = "300";
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira);
  const lead = await mira.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId: "manager" } });
  const worker = await createNode(mira);
  const crew = await mira.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Release", nodeIds: [json(lead).node.id, worker.node.id], leadNodeId: json(lead).node.id } });
  assert.equal(crew.statusCode, 201, crew.body);
  const crewRoom = json(crew).room as { id: string };
  const ask = { capability: "git", target: "/home/mira/projects/app", label: "app", scope: "folder", weak: false };
  const device = askingComputer(laptop.id, key, ask);
  try {
    script = (turn) => {
      if (turn.transcript.includes("Make this call again now")) return { calls: [gitStatus.calls[0]!, { name: "node_step_report", arguments: { outcome: "done", summary: "app has one change: src/app.ts." } }], then: "(no reply)" };
      if (turn.transcript.includes("Read git status in app")) return gitStatus;
      if (turn.transcript.includes("check app")) return { calls: [crewPlan([{ to: worker.node.slug, brief: "Read git status in app and report it.", kind: "research" }])], then: "Planned." };
      return { text: "app has one change." };
    };
    await say(mira, crewRoom.id, `@${json(lead).node.slug} check app`);
    const card = await computerCard(mira, crewRoom.id);
    const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { userId: mira.id } });
    const step = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: mission.id } });
    assert.deepEqual(card.data.plan, { id: mission.id, step: step.id }, "the card names its step");
    assert.equal(step.status, "working", "the step waits for its owner, not blocked");
    assert.equal(step.nudged, false);
    assert.match(step.progress ?? "", /Waiting for Mira's answer on a card/);
    const { stepCardsWaiting } = await import("./plans.js");
    assert.equal(await stepCardsWaiting(h.prisma, mission.id, step.id), 1);

    const answered = await mira.inject({ method: "POST", url: `/api/decisions/${card.data.decisionId}/decide`, payload: { decision: "allow", scope: "once", reason: "Once" } });
    assert.equal(answered.statusCode, 200, answered.body);
    await until(async () => (await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: mission.id } })).status === "done", "the step to finish");
    await settleTurns();
    assert.deepEqual(device.heard.at(-1)!.grants, [{ id: card.data.decisionId, scope: "once", target: ask.target }]);
  } finally {
    device.stop();
  }
});

test("the computer decides about public pages; the owner's choice to be asked goes with each call; the node's tabs are its own across conversations", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "ask", { nodeTools: 2, browser: 1, capture: { browser: true } });
  const { node, room } = await createNode(mira);
  const device = computer(laptop.id, key, () => ({ status: 200, body: { ok: true, summary: "Opened t1: Example Domain.", evidence: [], refused: [] } }));
  try {
    script = (turn) => (turn.transcript.includes("open example") ? { calls: [{ name: "browser_open", arguments: { url: "https://www.example.com/pricing?plan=pro" } }], then: "Opened." } : { text: "ok" });
    await say(mira, room.id, "open example.com");
    const first = device.heard[0]!;
    assert.equal(first.tool, "browser");
    // No answer is made up on the web: the computer allows public pages itself and asks for its own and its network's (device-tools/policy.ts).
    assert.deepEqual(first.grants, []);
    assert.equal(first.askBeforeBrowsing, undefined);
    assert.equal(first.operation, `node:${node.id}:own`, "one operation per node");
    assert.equal((await replies(mira, room.id, node.id)).at(-1)!.data.tools[0].state, "ok");
    assert.equal(await h.prisma.agentDecision.count({ where: { userId: mira.id } }), 0);

    // The same node in a crew: the same operation, so its tabs carry across.
    const crew = await mira.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Research", nodeIds: [node.id], leadNodeId: node.id } });
    assert.equal(crew.statusCode, 201, crew.body);
    await say(mira, json(crew).room.id, `@${node.slug} open example.com`);
    assert.equal(device.heard[1]!.operation, `node:${node.id}:own`);

    // The owner asks to be asked before a node opens a new website: the computer hears it with the call.
    const saved = await mira.inject({ method: "PATCH", url: "/api/settings", payload: { node: { askBeforeBrowsing: true } } });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(json(saved).settings.node.askBeforeBrowsing, true);
    await say(mira, room.id, "open example.com");
    assert.equal(device.heard[2]!.askBeforeBrowsing, true);
  } finally {
    device.stop();
  }
});

test("Ensemble's web search and reading is a beta, off unless the owner turns it on: off, a node gets none of its tools (the computer's web_search, web_read and web_map, hub_web_search, hub_read_web_page, hub_deep_research) and the computer is never asked; on, today's", async () => {
  const { Settings } = await import("@ensemble/shared-types");
  assert.equal(Settings.parse({}).node.ensembleWeb, false, "off for a new account");
  assert.equal(Settings.parse({ node: { askBeforeBrowsing: true } }).node.ensembleWeb, false, "and for one saved before the setting");
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 6, capture: { browser: true } });
  const { room } = await createNode(mira);
  const web = ["web_search", "web_read", "web_map", "hub_web_search", "hub_read_web_page", "hub_deep_research"];
  const device = computer(laptop.id, key, () => ({ status: 200, body: { ok: true, summary: "Found.", result: { hits: [] }, evidence: [], refused: [] } }));
  const offered: string[][] = [];
  try {
    script = (turn) => {
      offered.push(turn.tools);
      return turn.transcript.includes("look up") ? { calls: [{ name: "hub_use_tool", arguments: { name: "hub_web_search", input: { query: "node.js 24 lts" } } }], then: "Done." } : { text: "ok" };
    };
    await say(mira, room.id, "look up the node.js 24 lts release date on the web");
    assert.ok(offered.length > 0);
    for (const tools of offered) assert.deepEqual(tools.filter((name) => web.includes(name)), [], "none of the beta's tools, not even held back");
    assert.equal(device.heard.length, 0, "the computer's search is never asked");
    assert.ok(offered.flat().includes("browser_open"), "the browser tools that act on sites stay");

    // On: today's set, the computer's search among it.
    await saveSettings(h.prisma, mira.id, { node: { ensembleWeb: true } });
    offered.length = 0;
    script = (turn) => (offered.push(turn.tools), turn.transcript.includes("search again") ? { calls: [{ name: "hub_web_search", arguments: { query: "node.js 24 lts" } }], then: "Found." } : { text: "ok" });
    await say(mira, room.id, "search again on the web for the node.js 24 lts release");
    assert.ok(offered.flat().includes("hub_web_search"));
    assert.deepEqual(device.heard.map((row) => row.name), ["web_search"]);
  } finally {
    device.stop();
  }
});

test("web_search and web_read run in the computer's own browser as browser tools; a computer too old for one is told to update", async () => {
  const mira = await person("Mira");
  await saveSettings(h.prisma, mira.id, { node: { ensembleWeb: true } });
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 5, capture: { browser: true } });
  const { room } = await createNode(mira);
  const device = computer(laptop.id, key, () => ({ status: 200, body: { ok: true, summary: "3 results for “node.js 24 lts”, from this computer's browser (duckduckgo: ok (3 of 8 about it)).", result: { hits: [] }, evidence: [], refused: [] } }));
  try {
    script = (turn) => (turn.transcript.includes("search the web") ? { calls: [{ name: "web_search", arguments: { query: "node.js 24 lts", freshness: "month" } }], then: "Found." } : { text: "ok" });
    await say(mira, room.id, "search the web for node.js 24 lts");
    const heard = device.heard[0]!;
    assert.equal(heard.tool, "browser");
    assert.equal(heard.name, "web_search");
    assert.deepEqual(heard.input, { query: "node.js 24 lts", freshness: "month" });
    assert.equal((await replies(mira, room.id, (await h.prisma.nodeAgent.findFirstOrThrow({ where: { userId: mira.id } })).id)).at(-1)!.data.tools[0].state, "ok");

    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2, browser: 4, capture: { browser: true } } } });
    await say(mira, room.id, "search the web again for node.js 24 lts");
    const calls = (await replies(mira, room.id, (await h.prisma.nodeAgent.findFirstOrThrow({ where: { userId: mira.id } })).id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(calls[0]!.summary, /Update Ensemble on Mira's laptop to use web_search/);
    assert.equal(device.heard.length, 1, "an older computer is not asked");

    // web_read from browser 6 on.
    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2, browser: 5, capture: { browser: true } } } });
    script = (turn) => (turn.transcript.includes("read the release page") ? { calls: [{ name: "web_read", arguments: { url: "https://nodejs.org/en/about/previous-releases" } }], then: "Read." } : { text: "ok" });
    await say(mira, room.id, "read the release page");
    const read = (await replies(mira, room.id, (await h.prisma.nodeAgent.findFirstOrThrow({ where: { userId: mira.id } })).id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(read[0]!.summary, /Update Ensemble on Mira's laptop to use web_read/);
    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2, browser: 6, capture: { browser: true } } } });
    await say(mira, room.id, "read the release page");
    assert.equal(device.heard.at(-1)!.name, "web_read");
    assert.equal(device.heard.at(-1)!.tool, "browser");
  } finally {
    device.stop();
  }
});

test("hub_web_search and hub_read_web_page ask the owner's computer first (free, keyless); news stays on the server's feeds; an older computer falls back to the server's search", async () => {
  const mira = await person("Mira");
  await saveSettings(h.prisma, mira.id, { node: { ensembleWeb: true } });
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 6, capture: { browser: true } });
  const { room } = await createNode(mira);
  const nodeId = (await h.prisma.nodeAgent.findFirstOrThrow({ where: { userId: mira.id } })).id;
  const device = computer(laptop.id, key, (request) =>
    request.name === "web_read" && String((request.input as { url?: unknown }).url).includes("private.example")
      ? { status: 200, body: { ok: true, summary: "Read 0 pages.", result: { pages: [], failed: [{ url: (request.input as { url?: unknown }).url, why: "A site your owner never wants captured: not read.", refused: true }] }, evidence: [], refused: [] } }
      : request.name === "web_search" && String((request.input as { query?: unknown }).query).includes("mediapipe")
      ? { status: 200, body: { ok: true, summary: "No search engine is available on this computer right now (duckduckgo: paused, mojeek: paused).", result: { query: "site:ai.google.dev mediapipe", hits: [], tried: [{ engine: "duckduckgo", status: "paused", note: "DuckDuckGo is not asked until 19:49 (this computer's time), after a check" }, { engine: "mojeek", status: "paused", note: "Mojeek is not asked until 19:52 (this computer's time), after a check" }], cached: false }, evidence: [], refused: [] } }
      : request.name === "web_search"
      ? { status: 200, body: { ok: true, summary: "2 results.", result: { query: "node.js 24 lts", hits: [{ title: "Node.js 24 (LTS)", url: "https://nodejs.org/en/blog/release/v24.11.0", snippet: "The LTS release.", published: new Date().toISOString().slice(0, 10), source: "nodejs.org", engine: "duckduckgo" }, { title: "Node.js 24 (LTS) is out", url: "https://nodejs.org/en/blog/announcements/v24", snippet: "Older.", published: "2025-10-28", source: "nodejs.org", engine: "duckduckgo" }], tried: [{ engine: "duckduckgo", status: "ok", found: 8, about: 1 }], cached: false }, evidence: [], refused: [] } }
      : { status: 200, body: { ok: true, summary: "Read 1 page.", result: { pages: [{ url: "https://nodejs.org/en/about/previous-releases", landed: "https://nodejs.org/en/about/previous-releases", title: "Node.js Releases", markdown: "# Node.js Releases\n\nv24 is LTS.", truncated: false, chars: 30, metadata: {}, via: "fetch" }], failed: [] }, evidence: [], refused: [] } },
  );
  try {
    script = (turn) =>
      turn.transcript.includes("find the lts")
        ? { calls: [{ name: "hub_web_search", arguments: { query: "node.js 24 lts", site: "nodejs.org", date_after: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10) } }, { name: "hub_read_web_page", arguments: { url: "https://nodejs.org/en/about/previous-releases" } }], then: "Found." }
        : { text: "ok" };
    await say(mira, room.id, "find the lts");
    assert.deepEqual(device.heard.map((row) => [row.tool, row.name]), [["browser", "web_search"], ["browser", "web_read"]]);
    assert.deepEqual(device.heard[0]!.input, { query: "node.js 24 lts", sites: ["nodejs.org"], freshness: "week" }, "a range that ends today is the computer's freshness");
    const tools = (await replies(mira, room.id, nodeId)).at(-1)!.data.tools as Array<{ name: string; summary: string; state: string }>;
    assert.deepEqual(tools.map((row) => [row.name, row.state]), [["hub_web_search", "ok"], ["hub_read_web_page", "ok"]]);
    assert.match(tools[0]!.summary, /1 result.*this computer's search/i, "the one dated before the days asked is left out");

    // A page the owner's rules refuse on the computer is not read on the server instead: the refusal is final.
    script = (turn) => (turn.transcript.includes("read the notes") ? { calls: [{ name: "hub_read_web_page", arguments: { url: "https://private.example/notes" } }], then: "Not read." } : { text: "ok" });
    await say(mira, room.id, "read the notes");
    const refused = (await replies(mira, room.id, nodeId)).at(-1)!.data.tools as Array<{ name: string; summary: string; state: string }>;
    assert.equal(refused[0]!.name, "hub_read_web_page");
    assert.notEqual(refused[0]!.state, "ok");
    assert.match(refused[0]!.summary, /Not read: A site your owner never wants captured/);
    assert.equal(device.heard.length, 3, "asked once, on the computer only");

    // News stays on the server's feeds: the computer is not asked.
    script = (turn) => (turn.transcript.includes("tech news") ? { calls: [{ name: "hub_web_search", arguments: { query: "tech news", news: true } }], then: "News." } : { text: "ok" });
    await say(mira, room.id, "tech news");
    assert.equal(device.heard.length, 3);

    // A computer too old for web_search: the server's own search answers, as before.
    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2, browser: 4, capture: { browser: true } } } });
    script = (turn) => (turn.transcript.includes("search again") ? { calls: [{ name: "hub_web_search", arguments: { query: "node.js 24 lts" } }], then: "Done." } : { text: "ok" });
    await say(mira, room.id, "search again");
    assert.equal(device.heard.length, 3, "the older computer is not asked");
    const again = (await replies(mira, room.id, nodeId)).at(-1)!.data.tools as Array<{ name: string; summary: string }>;
    assert.equal(again[0]!.name, "hub_web_search");
    assert.doesNotMatch(again[0]!.summary, /this computer's search/i);
    assert.match(again[0]!.summary, /Searched by Ensemble's server, not your owner's computer: Update Ensemble on Mira's laptop to use web_search/, "the server's answer says why the computer did not answer");

    // The computer answered but found nothing (its engines paused): the server's search answers, and says so with the engines' notes.
    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2, browser: 6, capture: { browser: true } } } });
    script = (turn) => (turn.transcript.includes("look up mediapipe") ? { calls: [{ name: "hub_web_search", arguments: { query: "site:ai.google.dev mediapipe" } }], then: "Done." } : { text: "ok" });
    await say(mira, room.id, "look up mediapipe");
    assert.equal(device.heard.length, 4, "the computer was asked");
    const paused = (await replies(mira, room.id, nodeId)).at(-1)!.data.tools as Array<{ name: string; summary: string }>;
    assert.match(paused[0]!.summary, /Searched by Ensemble's server, not Mira's laptop: its search found nothing \(DuckDuckGo is not asked until 19:49 \(this computer's time\), after a check; Mojeek is not asked until 19:52/);
  } finally {
    device.stop();
  }
});

/** Evidence the computer uploaded for the node's operation, as the evidence route would keep it. */
async function uploaded(owner: string, nodeId: string, laptopId: string, kind: string, name: string, mime = "image/png") {
  const id = randomUUID();
  await h.prisma.jobEvidence.create({ data: { id, userId: owner, nodeId, operation: `node:${nodeId}:own`, deviceId: laptopId, kind, name, mime, size: 3, sha256: "c".repeat(64), storageKey: id, bytes: new Uint8Array([1, 2, 3]) } });
  return id;
}

test("what the node captures comes with its reply by itself; its own choice with node_show wins", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 1, capture: { browser: true } });
  const { node, room } = await createNode(mira);
  const shots: string[] = [];
  const device = computer(laptop.id, key, async () => {
    const id = await uploaded(mira.id, node.id, laptop.id, "screenshot", `shot-${shots.length + 1}.png`);
    shots.push(id);
    return { status: 200, body: { ok: true, summary: "Captured.", evidence: [{ id, name: `shot-${shots.length}.png`, kind: "screenshot", held: false, local: false }], refused: [] } };
  });
  try {
    const shoot = { name: "browser_screenshot", arguments: { tab: "t1" } };
    script = (turn) => (turn.transcript.includes("screenshot of example") ? { calls: [shoot, shoot], then: "Here is example.com." } : { text: "ok" });
    await say(mira, room.id, "send me a screenshot of example.com");
    const reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.deepEqual(reply.data.media.map((item: { evidenceId: string }) => item.evidenceId), [shots[0], shots[1]], "in the order taken, without node_show");
    assert.match(reply.data.tools[0].summary, /This screenshot will appear with your reply\./);

    // A model that says nothing after its tools is asked once for its reply; nothing it captured is lost.
    script = (turn) =>
      turn.transcript.includes("one more of example") ? { calls: [shoot], then: "" } : turn.transcript.includes("you wrote nothing") ? { text: "Here it is." } : { text: "ok" };
    await say(mira, room.id, "one more of example.com");
    const answered = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.equal(answered.body, "Here it is.");
    assert.deepEqual(answered.data.media.map((item: { evidenceId: string }) => item.evidenceId), [shots.at(-1)]);
    assert.ok(seen.some((row) => row.transcript.includes("Your tools have answered, but you wrote nothing.")));

    const older = await uploaded(mira.id, node.id, laptop.id, "screenshot", "older.png");
    script = (turn) => (turn.transcript.includes("the older one") ? { calls: [shoot, { name: "node_show", arguments: { evidence: [older] } }], then: "Here is the older one." } : { text: "ok" });
    await say(mira, room.id, "show me the older one");
    const chosen = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.deepEqual(chosen.data.media.map((item: { evidenceId: string }) => item.evidenceId), [older], "node_show chose");
  } finally {
    device.stop();
  }
});

test("a terminal screenshot and a shared file: their requests, the screen as text, and the files with the reply", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2 });
  const { node, room } = await createNode(mira);
  const device = computer(laptop.id, key, async (data) => {
    if (data.tool === "terminal") {
      const id = await uploaded(mira.id, node.id, laptop.id, "screenshot", "htop.png");
      return { status: 200, body: { ok: true, summary: "Captured the terminal.", result: { screen: "  PID USER      PR  NI\n    1 root      20   0", exitCode: null, ended: false }, evidence: [{ id, name: "htop.png", kind: "screenshot", held: false, local: false }], refused: [] } };
    }
    if (data.tool === "files" && data.action === "share") {
      const id = await uploaded(mira.id, node.id, laptop.id, "report", "report.md", "text/markdown");
      return { status: 200, body: { ok: true, summary: "Shared report.md.", evidence: [{ id, name: "report.md", kind: "report", held: false, local: false }], refused: [] } };
    }
    return { status: 200, body: { exitCode: 0, output: "ok\n" } };
  });
  try {
    script = (turn) => (turn.transcript.includes("htop") ? { calls: [{ name: "computer_terminal_screenshot", arguments: { command: "htop", seconds: 2 } }], then: "Here is htop." } : { text: "ok" });
    await say(mira, room.id, "send me a screenshot of htop");
    const asked = device.heard[0]!;
    assert.deepEqual([asked.tool, asked.command, asked.seconds, asked.columns, asked.rows, asked.folder, asked.operation, asked.nodeSlug], ["terminal", "htop", 2, 120, 32, undefined, `node:${node.id}:own`, node.slug]);
    assert.match(String(asked.uploadId), /^[0-9a-f-]{36}$/);
    let reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.equal(reply.data.media.length, 1);
    assert.match(reply.data.tools[0].summary, /This screenshot will appear with your reply/);
    const call = await h.prisma.assistantMessage.findFirstOrThrow({ where: { role: "assistant", userId: mira.id }, orderBy: { createdAt: "desc" } });
    assert.match(JSON.stringify(call.toolCalls), /computer_terminal_screenshot/);

    script = (turn) => (turn.transcript.includes("the report") ? { calls: [{ name: "computer_files_write", arguments: { path: "report.md", content: "# Report\n" } }, { name: "node_share_file", arguments: { path: "report.md", caption: "The weekly report" } }], then: "The report is attached." } : { text: "ok" });
    await say(mira, room.id, "write the report and send it here");
    const [write, share] = device.heard.slice(1);
    assert.deepEqual([write!.tool, write!.action, write!.folder, write!.nodeSlug], ["files", "write", undefined, node.slug], "no folder: the node's own folder");
    assert.deepEqual([share!.tool, share!.action, share!.path, share!.caption, share!.operation], ["files", "share", "report.md", "The weekly report", `node:${node.id}:own`]);
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.deepEqual(reply.data.media.map((item: { kind: string; name: string }) => [item.kind, item.name]), [["report", "report.md"]]);

    // The hard floor is checked before anything is sent.
    const heard = device.heard.length;
    script = (turn) => (turn.transcript.includes("wipe") ? { calls: [{ name: "computer_run", arguments: { command: "rm -rf /" } }], then: "Refused." } : { text: "ok" });
    await say(mira, room.id, "wipe the disk");
    assert.equal(device.heard.length, heard);
    assert.match((await replies(mira, room.id, node.id)).at(-1)!.data.tools[0].summary, /Refused by Ensemble's hard floor/);

    // An older computer: asked to update for what it lacks.
    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 1 } } });
    script = (turn) => (turn.transcript.includes("htop again") ? { calls: [{ name: "computer_terminal_screenshot", arguments: { command: "htop" } }, { name: "computer_run", arguments: { command: "ls" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "htop again");
    const tools = (await replies(mira, room.id, node.id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(tools[0]!.summary, /Update Ensemble on Mira's laptop \(`ensemble update`, or the desktop app's update\) to take terminal screenshots there/);
    assert.match(tools[1]!.summary, /to work in your own folder there/);
    assert.equal(device.heard.length, heard, "nothing was sent to it");
  } finally {
    device.stop();
  }
});

test("a file the owner attached goes onto the computer (node_save_attachment) and into Files (hub_save_file with attachment); a folder is shared zipped", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, nodeFiles: 1 });
  const { node, room } = await createNode(mira);
  const csv = Buffer.from("region,sales\nnorth,10\nsouth,12\n");
  const uploadedFile = await mira.inject({ method: "POST", url: "/api/documents", payload: { filename: "sales.csv", mediaType: "text/csv", dataBase64: csv.toString("base64"), summarize: false } });
  assert.equal(uploadedFile.statusCode, 201, uploadedFile.body);
  const fileId = json(uploadedFile).file.id as string;
  const tom = await person("Tom");
  const tomKey = (await laptopFor(tom, "unattended", { nodeTools: 2, nodeFiles: 1 })).key;
  const fetched: Array<{ status: number; bytes: Buffer }> = [];
  const device = computer(laptop.id, key, async (data) => {
    if (data.tool === "files" && data.action === "save") {
      const url = `/api/devices/self/node-files/${data.downloadId}`;
      fetched.push({ status: (await tomKey.inject({ method: "GET", url })).statusCode, bytes: Buffer.alloc(0) });
      const got = await key.inject({ method: "GET", url });
      fetched.push({ status: got.statusCode, bytes: got.rawPayload });
      fetched.push({ status: (await key.inject({ method: "GET", url })).statusCode, bytes: Buffer.alloc(0) });
      return { status: 200, body: { path: data.path, bytes: got.rawPayload.length, created: true } };
    }
    if (data.tool === "files" && data.action === "share") {
      const id = await uploaded(mira.id, node.id, laptop.id, "file", "results.zip", "application/zip");
      return { status: 200, body: { ok: true, summary: "Shared results as results.zip (3 files, 2 KB). Left out: node_modules (dependencies or caches).", evidence: [{ id, name: "results.zip", kind: "file", held: false, local: false }], refused: [] } };
    }
    return { status: 200, body: { exitCode: 0, output: "ok\n" } };
  });
  try {
    script = (turn) => (turn.transcript.includes("put it on my computer") ? { calls: [{ name: "node_save_attachment", arguments: { attachment: "Sales.CSV", path: "data/" } }], then: "It is in data/sales.csv." } : { text: "ok" });
    const sent = await mira.inject({ method: "POST", url: `/api/node/rooms/${room.id}/messages`, payload: { body: "here are the numbers, put it on my computer", files: [fileId] } });
    assert.equal(sent.statusCode, 201, sent.body);
    await settleTurns();
    assert.match(seen[0]!.transcript, /put it on my computer \[attached “sales\.csv”; onto the computer: node_save_attachment\]/, "said where the file is, not in the persona");
    assert.ok(seen[0]!.tools.includes("node_save_attachment"));
    const asked = device.heard[0]!;
    assert.deepEqual([asked.tool, asked.action, asked.folder, asked.path, asked.size, asked.overwrite], ["files", "save", undefined, "data/sales.csv", csv.length, false]);
    assert.equal(asked.sha256, createHash("sha256").update(csv).digest("hex"));
    assert.deepEqual(fetched.map((row) => row.status), [410, 200, 410], "only that computer, only once");
    assert.deepEqual(fetched[1]!.bytes, csv);
    let tools = (await replies(mira, room.id, node.id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(tools[0]!.summary, /Saved data\/sales\.csv in your own folder on Mira's laptop: “sales\.csv”/);
    assert.ok(await h.prisma.auditLedger.findFirst({ where: { userId: mira.id, action: "node.file_download" } }));

    // A name that was not attached here: told which were.
    script = (turn) => (turn.transcript.includes("the budget") ? { calls: [{ name: "node_save_attachment", arguments: { attachment: "budget.xlsx" } }], then: "Not attached." } : { text: "ok" });
    await say(mira, room.id, "and the budget");
    tools = (await replies(mira, room.id, node.id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(tools[0]!.summary, /No file called “budget\.xlsx” is attached in this chat[\s\S]*Attached here: “sales\.csv”/);

    // Into Ensemble Files: it is already there; a project tags it.
    const project = await h.prisma.project.create({ data: { userId: mira.id, name: "Q3 review" } });
    script = (turn) => (turn.transcript.includes("my files") ? { calls: [{ name: "hub_save_file", arguments: { attachment: "sales.csv", projectId: project.id } }], then: "It is in your Files." } : { text: "ok" });
    await say(mira, room.id, "save the attachment to my files under the Q3 project");
    tools = (await replies(mira, room.id, node.id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(tools[0]!.summary, /“sales\.csv” \(\d+ bytes\) is already in Ensemble Files/);
    assert.deepEqual((await h.prisma.document.findUniqueOrThrow({ where: { id: fileId } })).projectIds, [project.id]);
    assert.equal(await h.prisma.document.count({ where: { userId: mira.id, deletedAt: null } }), 1, "no copy in the same space");

    // A folder: shared as one zip, which comes with the reply as a file.
    script = (turn) => (turn.transcript.includes("results folder") ? { calls: [{ name: "node_share_file", arguments: { path: "results" } }], then: "Here it is." } : { text: "ok" });
    await say(mira, room.id, "send me the results folder");
    const reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.deepEqual(reply.data.media.map((item: Record<string, unknown>) => [item.kind, item.name, item.mime]), [["file", "results.zip", "application/zip"]]);
    assert.match(reply.data.tools[0].summary, /Left out: node_modules/);

    // An older computer: asked to update before anything is sent; a folder there gets the same hint.
    const heard = device.heard.length;
    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2 } } });
    script = (turn) => (turn.transcript.includes("once more") ? { calls: [{ name: "node_save_attachment", arguments: { attachment: "sales.csv" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "once more");
    tools = (await replies(mira, room.id, node.id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(tools[0]!.summary, /Update Ensemble on Mira's laptop \(`ensemble update`, or the desktop app's update\) to put files from this chat on it/);
    assert.equal(device.heard.length, heard);
  } finally {
    device.stop();
  }
  const old = computer(laptop.id, key, () => ({ status: 403, body: { error: "/home/mira/ensemble/nodes/x/results is not a regular file." } }));
  try {
    script = (turn) => (turn.transcript.includes("folder again") ? { calls: [{ name: "node_share_file", arguments: { path: "results" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "the folder again");
    const tools = (await replies(mira, room.id, node.id)).at(-1)!.data.tools as Array<{ summary: string }>;
    assert.match(tools[0]!.summary, /Update Ensemble on Mira's laptop .* to share a folder: it is zipped there[\s\S]*zip -r results\.zip results/);
  } finally {
    old.stop();
  }
});

test("unattended calls say so; the computer's refusal is the node's answer; an older computer is asked to update", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended");
  const { node, room } = await createNode(mira);
  const device = computer(laptop.id, key, (data) => (data.op === "show" ? { status: 403, body: { error: "~/.ssh holds keys, sign-ins or browser data." } } : { status: 200, body: { exitCode: 0, output: "## main\n" } }));
  try {
    script = () => gitStatus;
    await say(mira, room.id, "status of app?");
    assert.equal(device.heard[0]!.attended, false);
    assert.equal(await h.prisma.agentDecision.count({ where: { userId: mira.id } }), 0, "nothing to ask unattended");
    script = () => ({ calls: [{ name: "computer_git", arguments: { folder: "app", op: "show" } }], then: "Refused." });
    await say(mira, room.id, "show the key");
    const refused = (await lastReply(mira, room.id, node.id)).data.tools![0]!;
    assert.equal(refused.state, "failed");
    assert.match(refused.summary!, /refused: ~\/\.ssh holds keys/);
  } finally {
    device.stop();
  }

  await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"] } } });
  script = () => gitStatus;
  await say(mira, room.id, "status of app?");
  assert.match((await lastReply(mira, room.id, node.id)).data.tools![0]!.summary!, /Update Ensemble on Mira's laptop/);
});

test("computer_run without a folder runs in the node's own folder and says so; a path it cannot see there brings the folders the computer shares", async () => {
  const mira = await person("Mira");
  const folders = [{ label: "notes", kind: "folder", access: "read-write" }, { label: "app", kind: "repo", access: "read-write" }];
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, folders, sandbox: "strong", sandboxInfo: { mechanism: "bubblewrap", osSandbox: true } });
  const { node, room } = await createNode(mira);
  const device = computer(laptop.id, key, (data) => {
    if (data.command === "pwd") return { status: 200, body: { exitCode: 0, output: `/home/mira/ensemble-workspace/nodes/${node.slug}\n` } };
    if (data.folder === "notes") return data.command === "ls" ? { status: 200, body: { exitCode: 0, output: "alpha-plan.md\n" } } : { status: 200, body: { exitCode: 1, output: "cat: /home/mira/notes/missing.md: No such file or directory\n" } };
    if (data.folder === "app") return { status: 200, body: { exitCode: 1, output: "npm ERR! Missing script: \"test\"\n" } };
    // The sandbox shows a command only the folder it runs in: the owner's other folders are not there.
    return { status: 200, body: { exitCode: 2, output: "ls: cannot access '/home/mira/notes': No such file or directory\n" } };
  });
  const said = async (body: string, call: Record<string, unknown>) => {
    script = () => ({ calls: [{ name: "computer_run", arguments: call }], then: "Done." });
    await say(mira, room.id, body);
    return (await lastReply(mira, room.id, node.id)).data.tools![0]!.summary!;
  };
  try {
    assert.match(await said("where do you work?", { command: "pwd" }), /^Exit code 0 in your own folder on Mira's laptop\.$/);
    assert.equal(device.heard[0]!.folder, undefined, "the computer runs it in the node's own folder");
    const unseen = await said("what is in /home/mira/notes?", { command: "ls -la -- /home/mira/notes" });
    assert.match(unseen, /^Exit code 2 in your own folder on Mira's laptop\./);
    assert.match(unseen, /`\/home\/mira\/notes` cannot be seen from your own folder/);
    assert.match(unseen, /name that folder in folder: one Mira's laptop shares \(“notes”, “app”\) or its full path/);
    assert.match(await said("and now?", { folder: "notes", command: "ls" }), /^Exit code 0\.$/);
    assert.match(await said("open the missing one", { folder: "notes", command: "cat /home/mira/notes/missing.md" }), /^Exit code 1\.$/, "a file missing in the folder it named brings no list");
    assert.match(await said("run the tests", { folder: "app", command: "npm test" }), /^Exit code 1\.$/, "a failure that names no path it cannot see brings no list");
  } finally {
    device.stop();
  }
  const row = await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: node.id } });
  const scopeRoom = await h.prisma.nodeRoom.findUniqueOrThrow({ where: { id: room.id } });
  const scope = { prisma: h.prisma, node: row, room: scopeRoom, lineage: { rootMessageId: null, botDepth: 0, fromNonOwner: false }, privateTo: null, ownerOnly: true, redis: h.app.redis as never, dispatch: async () => undefined, turnId: "t", plan: null };
  assert.match(deviceTools(scope).find((tool) => tool.name === "computer_run")!.description, /Without folder it runs in your own folder: to work in a folder of your owner's, name it as folder\./);
});

test("unseenPaths: the paths a failed command could not see, from its own error lines", () => {
  const own = { own: "assistant" };
  assert.deepEqual(unseenPaths("ls -la -- /home/mira/notes", "ls: cannot access '/home/mira/notes': No such file or directory\n", own), ["/home/mira/notes"]);
  assert.deepEqual(unseenPaths('bash -c "cat ~/notes/plan.md | head"', "cat: /home/mira/notes/plan.md: No such file or directory\n", own), ["~/notes/plan.md"]);
  assert.deepEqual(unseenPaths("python3 ../data/run.py", "python3: can't open file '/w/nodes/data/run.py': [Errno 2] No such file or directory\n", own), ["../data/run.py"], "as the program resolved it");
  assert.deepEqual(unseenPaths("cat ../data/run.py", "cat: ../data/run.py: Permission denied\n", own), ["../data/run.py"]);
  assert.deepEqual(unseenPaths("cat ../data/run.py", "cat: ../data/run.py: No such file or directory\n", { ...own, cwd: "src/app" }), [], "../ from a subfolder may still be inside");
  assert.deepEqual(unseenPaths("/usr/bin/python3 script.py", "python3: can't open file 'script.py': [Errno 2] No such file or directory\n", own), [], "a program's own path is not what was missing");
  assert.deepEqual(unseenPaths("ls /home/mira/ensemble-workspace/nodes/assistant/out", "ls: cannot access '/home/mira/ensemble-workspace/nodes/assistant/out': No such file or directory\n", own), [], "a path in the node's own folder is visible there");
  assert.deepEqual(unseenPaths("npm test", "npm ERR! Missing script: \"test\"\n", own), []);
  const missing = "cat: /home/mira/notes/missing.md: No such file or directory\n";
  assert.deepEqual(unseenPaths("cat /home/mira/notes/missing.md", missing, { folder: "notes" }), [], "under a folder named by its label it may only be missing");
  assert.deepEqual(unseenPaths("cat /home/mira/notes/missing.md", missing, { folder: "/home/mira/notes/" }), [], "inside a folder named by its full path");
  assert.deepEqual(unseenPaths("cat /home/mira/app/plan.md", "cat: /home/mira/app/plan.md: No such file or directory\n", { folder: "/home/mira/notes" }), ["/home/mira/app/plan.md"]);
  assert.deepEqual(unseenPaths("cat ../app/plan.md", "cat: ../app/plan.md: No such file or directory\n", { folder: "notes" }), ["../app/plan.md"], "../ from a folder's top leaves it");
});

test("unseenNote: only a computer whose OS sandbox hides the other folders names the ones to use", () => {
  const run = { command: "ls /home/mira/notes", output: "ls: cannot access '/home/mira/notes': No such file or directory\n" };
  const folders = [{ label: "notes", kind: "folder", access: "read-write" }];
  const laptop = (sandboxInfo: { mechanism: string; osSandbox: boolean }) => ({ name: "Mira's laptop", capabilities: { folders, sandbox: sandboxInfo.osSandbox ? "strong" : "advisory", sandboxInfo } });
  assert.equal(unseenNote(run, "assistant", laptop({ mechanism: "none", osSandbox: false }), []), null, "without one the command sees every folder: the path is only missing");
  assert.equal(unseenNote(run, "assistant", laptop({ mechanism: "landlock", osSandbox: true }), []), "`/home/mira/notes` cannot be seen from your own folder: a command sees only the folder it runs in. To work there, name that folder in folder: one Mira's laptop shares (“notes”) or its full path.");
  assert.match(unseenNote(run, "assistant", { name: "Mira's laptop", capabilities: { sandbox: "reduced" } }, [])!, /name that folder in folder: its full path\.$/, "a computer that publishes only its sandbox's strength, and shares nothing");
  assert.match(unseenNote(run, "assistant", laptop({ mechanism: "bubblewrap", osSandbox: true }), ["app"])!, /name that folder in folder: one you may use \(“app”\)\.$/, "a helper names only its own folders");
  assert.equal(unseenNote({ ...run, output: "" }, "assistant", laptop({ mechanism: "bubblewrap", osSandbox: true }), []), null);
});

test("the computer tools are the owner's alone: not in a turn someone else started or that others read", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira);
  const row = await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: node.id } });
  const scopeRoom = await h.prisma.nodeRoom.findUniqueOrThrow({ where: { id: room.id } });
  const scope = { prisma: h.prisma, node: row, room: scopeRoom, lineage: { rootMessageId: null, botDepth: 0, fromNonOwner: false }, privateTo: null, ownerOnly: true, redis: h.app.redis as never, dispatch: async () => undefined, turnId: "t", plan: null };
  assert.ok(deviceTools(scope).some((tool) => tool.name === "computer_run"));
  // Desktop control comes with them; its looks never count as progress for runaway detection (assistant/runaway.ts).
  const desktop = Object.fromEntries(deviceTools(scope).filter((tool) => tool.name.startsWith("desktop_")).map((tool) => [tool.name, tool.readOnly === true]));
  assert.deepEqual(desktop, { desktop_status: true, desktop_apps: true, desktop_open: false, desktop_observe: true, desktop_act: false, desktop_zoom: true, desktop_record: false, desktop_handoff: false });
  assert.deepEqual(deviceTools({ ...scope, lineage: { ...scope.lineage, fromNonOwner: true } }), []);
  assert.deepEqual(deviceTools({ ...scope, ownerOnly: false }), []);
});

test("a long command runs on in the background and wakes its node once when it ends; its output stays readable", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended");
  const { node, room } = await createNode(mira);
  let runId = "";
  const post = (seq: number, text: string, done = false) =>
    key.inject({ method: "POST", url: `/api/devices/self/tool-runs/${runId}/output`, payload: { seq, text, done, ...(done ? { exitCode: 0, wake: true } : {}) } });
  const device = computer(laptop.id, key, (data) => {
    runId = String(data.runId);
    return { status: 202, body: { runId, background: true, output: "building…\n" } };
  });
  try {
    script = (turn) =>
      turn.transcript.includes("ended after")
        ? { calls: [{ name: "computer_run_output", arguments: { run: runId } }], then: "The build passed." }
        : { calls: [{ name: "computer_run", arguments: { folder: "app", command: "npm run build", timeoutSec: 900 } }], then: "It is building; I will say when it ends." };
    await say(mira, room.id, "build app");
    assert.equal(device.heard[0]!.tool, "run");
    assert.match((await lastReply(mira, room.id, node.id)).data.tools![0]!.summary!, /running in the background/);
    const turnsBefore = await h.prisma.nodeTurn.count({ where: { nodeId: node.id } });
    assert.equal((await post(0, "step 1 of 2\n")).statusCode, 200);
    assert.equal((await post(1, "built in 5 min\n", true)).statusCode, 200);
    // The end arrives twice (a retried post): the node wakes once.
    assert.equal((await post(1, "built in 5 min\n", true)).statusCode, 409);
    assert.equal((await post(2, "", true)).statusCode, 200);
    await settleTurns();
    const woken = seen.filter((turn) => turn.transcript.includes("ended after"));
    assert.equal(woken.length, 1);
    assert.match(woken[0]!.transcript, /`npm run build` in app on Mira's laptop ended after .*, exit code 0/);
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), turnsBefore + 1);
    const read = (await lastReply(mira, room.id, node.id)).data.tools![0]!;
    assert.equal(read.name, "computer_run_output");
    assert.equal(read.state, "ok");
    // Another computer cannot write into this run's output.
    const other = await person("Tom");
    const tomKey = await h.asToken(other, "device");
    await h.prisma.device.create({ data: { userId: other.id, name: "Tom's PC", platform: "linux", tokenId: tomKey.id, lastSeenAt: new Date() } });
    assert.equal((await tomKey.inject({ method: "POST", url: `/api/devices/self/tool-runs/${runId}/output`, payload: { seq: 3, text: "x" } })).statusCode, 410);
  } finally {
    device.stop();
  }
});

test("a CLI sign-in runs 15 minutes in the background; the code it prints is on one owner-only card in the chat (the node may say it here), which follows the command's end; no other computer posts there, and no code in the ledger", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, cliLogins: 1 });
  const { node, room } = await createNode(mira);
  const url = "https://microsoft.com/devicelogin";
  const code = "FWQZ8N3XP";
  let runId = "";
  const posts: number[] = [];
  const device = computer(laptop.id, key, async (data) => {
    runId = String(data.runId);
    // The computer posts the code it found as it answers.
    const posted = await key.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: node.id, operation: runId, operationId: String(data.operationId), url, code, command: String(data.command) } });
    posts.push(posted.statusCode);
    return { status: 202, body: { runId, background: true, output: `To sign in, use a web browser to open the page ${url} and enter the code ${code} to authenticate.\n`, deviceCodes: [{ url, code }] } };
  });
  try {
    script = (turn) => (turn.transcript.includes("sign in to azure") ? { calls: [{ name: "computer_run", arguments: { command: "az login --use-device-code" } }], then: "The code is on the card." } : { text: "ok" });
    await say(mira, room.id, "sign in to azure on my computer");
    assert.equal(device.heard[0]!.background, true, "a sign-in runs in the background");
    assert.equal(device.heard[0]!.timeoutSec, 900, "for 15 minutes");
    assert.deepEqual(posts, [200]);
    const summary = (await lastReply(mira, room.id, node.id)).data.tools![0]!.summary!;
    assert.match(summary, /up to 15 minutes/);
    assert.match(summary, new RegExp(`sign-in code for ${url}: ${code}\\. Your owner got it on a card in this chat`));
    assert.match(summary, /you may say the code if they ask; never repeat it in a room with other people/);
    const cards = (await rows(mira, room.id)).filter((row) => row.data.type === "device_code");
    assert.equal(cards.length, 1);
    const card = cards[0]!;
    assert.equal(card.kind, "text");
    assert.equal(card.authorNodeId, node.id);
    // The computer here answers in the turn's own process, so its card may name the turn; a real computer's request does not.
    const { turnId: _turnId, ...shape } = card.data;
    assert.deepEqual(
      { ...shape, expiresAt: typeof card.data.expiresAt },
      { type: "device_code", status: "pending", url, code, command: "az login --use-device-code", computer: "Mira's laptop", deviceId: laptop.id, operation: runId, expiresAt: "string" },
    );
    assert.ok(Math.abs(Date.parse(card.data.expiresAt) - Date.now() - 15 * 60_000) < 60_000, "good for 15 minutes");
    assert.match(card.body, new RegExp(`open ${url} and enter the code ${code}`));
    const stored = await h.prisma.nodeMessage.findUniqueOrThrow({ where: { id: card.id } });
    assert.deepEqual(stored.visibleTo, [mira.id], "only the owner sees it");

    // The same code again is the same card; the command's end settles it.
    const again = await key.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: node.id, operation: runId, url, code, command: "az login --use-device-code" } });
    assert.equal(json(again).messageId, card.id);
    const ended = await key.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: node.id, operation: runId, url, code, command: "az login --use-device-code", status: "done" } });
    assert.equal(ended.statusCode, 200);
    assert.equal((await rows(mira, room.id)).find((row) => row.id === card.id)!.data.status, "done");

    // Another account's computer, or another node's name, posts nothing here.
    const tom = await person("Tom");
    const tomKey = await h.asToken(tom, "device");
    await h.prisma.device.create({ data: { userId: tom.id, name: "Tom's PC", platform: "linux", tokenId: tomKey.id, lastSeenAt: new Date() } });
    assert.equal((await tomKey.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: node.id, operation: runId, url, code: "ABCD1234", command: "x" } })).statusCode, 404);
    assert.equal((await key.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: randomUUID(), operation: runId, url, code: "ABCD1234", command: "x" } })).statusCode, 404);
    const ledger = await h.prisma.auditLedger.findMany({ where: { userId: mira.id, action: "node.device_code" } });
    assert.deepEqual(ledger.map((row) => (row.payload as { status: string }).status), ["pending", "done"]);
    assert.ok(!JSON.stringify(ledger).includes(code), "the code is never in the ledger");
  } finally {
    device.stop();
  }
});

/** A computer that runs each command in the background (its run id kept in `runs`) and stops one when asked. */
function backgroundComputer(laptopId: string, key: { inject: HttpUser["inject"] }, onRun: (data: Record<string, unknown>) => Promise<void> | void = () => undefined) {
  const runs: string[] = [];
  const stops: string[] = [];
  const device = computer(laptopId, key, async (data) => {
    if (data.tool === "run_stop") {
      stops.push(String(data.runId));
      return { status: 200, body: { stopped: true } };
    }
    runs.push(String(data.runId));
    await onRun(data);
    return { status: 202, body: { runId: String(data.runId), background: true, output: "" } };
  });
  return { ...device, runs, stops };
}

/** The computer posts a run's last chunk: how it ended. */
const endRun = (key: { inject: HttpUser["inject"] }, runId: string, end: { exitCode: number; text?: string; timedOut?: boolean }) =>
  key.inject({ method: "POST", url: `/api/devices/self/tool-runs/${runId}/output`, payload: { seq: 0, text: end.text ?? "", done: true, exitCode: end.exitCode, wake: true, ...(end.timedOut ? { timedOut: true } : {}) } });

test("which sign-in a command is: its program and subcommand, whatever its options", () => {
  assert.equal(signInWhich("az login --use-device-code"), "az login");
  assert.equal(signInWhich("az login --tenant 1111"), "az login");
  assert.equal(signInWhich('bash -c "az login && az account show"'), "az login");
  assert.equal(signInWhich("gh auth login --web -h github.com"), "gh auth login");
  assert.equal(signInWhich("gcloud auth login --no-browser"), "gcloud auth login");
  assert.equal(signInWhich("aws sso login --profile dev"), "aws sso login");
  assert.equal(signInWhich("npm test"), null);
});

test("a newer attempt at a sign-in replaces the older one: stopped on the computer, its card says so, and its end wakes no one", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 3, cliLogins: 1 });
  const { node, room } = await createNode(mira);
  const url = "https://microsoft.com/devicelogin";
  const device = backgroundComputer(laptop.id, key, async (data) => {
    if (String(data.command).includes("--use-device-code")) await key.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: node.id, operation: String(data.runId), url, code: "FWQZ8N3XP", command: String(data.command) } });
  });
  try {
    script = (turn) =>
      turn.transcript.includes("with a code")
        ? { calls: [{ name: "computer_run", arguments: { command: "az login --use-device-code" } }], then: "The code is on the card." }
        : turn.transcript.includes("in the browser")
          ? { calls: [{ name: "computer_run", arguments: { command: "az login" } }], then: "The sign-in is on the card." }
          : { text: "ok" };
    await say(mira, room.id, "sign in to azure with a code");
    const [older] = device.runs;
    const card = (await rows(mira, room.id)).find((row) => row.data.type === "device_code")!;
    assert.equal(card.data.status, "pending");
    await say(mira, room.id, "sign in to azure in the browser");
    assert.deepEqual(device.stops, [older], "the older attempt is stopped on the computer");
    assert.equal(device.heard.at(-1)!.command, "az login");
    const replaced = (await rows(mira, room.id)).find((row) => row.id === card.id)!;
    assert.deepEqual([replaced.data.status, replaced.data.note], ["replaced", "Replaced by a newer sign-in."]);

    // The browser attempt opened a page: its card. A third attempt replaces it too, and frees its tab there.
    const loginId = `lg_${randomBytes(16).toString("hex")}`;
    const login = { loginId, origin: "https://login.microsoftonline.com", tab: "t3", profile: null, saved: false, display: false, expiresAt: new Date(Date.now() + 900_000).toISOString(), source: "cli", command: "az login" };
    assert.equal((await key.inject({ method: "POST", url: "/api/devices/self/nodes/logins", payload: { nodeId: node.id, operation: device.runs[1], login } })).statusCode, 200);
    const page = (await rows(mira, room.id)).find((row) => row.data.type === "login" && row.data.loginId === loginId)!;
    assert.deepEqual([page.data.status, page.data.run], ["pending", device.runs[1]]);
    await say(mira, room.id, "sign in to azure in the browser");
    assert.deepEqual(device.stops, [older, device.runs[1]]);
    const ended = (await rows(mira, room.id)).find((row) => row.id === page.id)!;
    assert.deepEqual([ended.data.status, ended.data.note, ended.data.replaced], ["ended", "Replaced by a newer sign-in.", true]);
    // The older command's end (killed) wakes no one; the code it posts as it ends leaves the card as it is.
    const turns = await h.prisma.nodeTurn.count({ where: { nodeId: node.id } });
    assert.equal((await endRun(key, older!, { exitCode: 143 })).statusCode, 200);
    await key.inject({ method: "POST", url: "/api/devices/self/nodes/device-codes", payload: { nodeId: node.id, operation: older, url, code: "FWQZ8N3XP", command: "az login --use-device-code", status: "expired" } });
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), turns);
    assert.equal((await rows(mira, room.id)).find((row) => row.id === card.id)!.data.status, "replaced");
    // The newest attempt signs in: that wakes the node.
    assert.equal((await endRun(key, device.runs[2]!, { exitCode: 0, text: "[]\n" })).statusCode, 200);
    await settleTurns();
    assert.equal(seen.filter((turn) => turn.transcript.includes("`az login` in your own folder")).length, 1);
  } finally {
    device.stop();
  }
});

test("Not now on a command's sign-in: the command's end wakes no one, so the node does not try again unasked", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 3, cliLogins: 1 });
  const { node, room } = await createNode(mira);
  const device = backgroundComputer(laptop.id, key);
  try {
    script = (turn) => (turn.transcript.includes("sign in to azure") ? { calls: [{ name: "computer_run", arguments: { command: "az login" } }], then: "The sign-in is on the card." } : { text: "ok" });
    await say(mira, room.id, "sign in to azure");
    const loginId = `lg_${randomBytes(16).toString("hex")}`;
    const login = { loginId, origin: "https://login.microsoftonline.com", tab: "t3", profile: null, saved: false, display: false, expiresAt: new Date(Date.now() + 900_000).toISOString(), source: "cli", command: "az login" };
    assert.equal((await key.inject({ method: "POST", url: "/api/devices/self/nodes/logins", payload: { nodeId: node.id, operation: device.runs[0], login } })).statusCode, 200);
    const page = (await rows(mira, room.id)).find((row) => row.data.type === "login" && row.data.loginId === loginId)!;
    // The computer is away: Not now settles the card here, and its sign-in ends there by itself.
    await h.prisma.device.update({ where: { id: laptop.id }, data: { lastSeenAt: new Date(Date.now() - 3_600_000) } });
    assert.equal((await mira.inject({ method: "POST", url: `/api/node/approvals/${page.id}`, payload: { decision: "discard" } })).statusCode, 200);
    const turns = await h.prisma.nodeTurn.count({ where: { nodeId: node.id } });
    assert.equal((await endRun(key, device.runs[0]!, { exitCode: 137 })).statusCode, 200);
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), turns, "the declined card already says so");
  } finally {
    device.stop();
  }
});

test("a sign-in that ran out of time wakes no one; one that failed early does, with what to do instead", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 3 });
  const { node, room } = await createNode(mira);
  const device = backgroundComputer(laptop.id, key);
  try {
    script = (turn) => (turn.transcript.includes("sign in") ? { calls: [{ name: "computer_run", arguments: { command: "az login --use-device-code" } }], then: "On the card." } : { text: "ok" });
    await say(mira, room.id, "sign in to azure");
    const turns = await h.prisma.nodeTurn.count({ where: { nodeId: node.id } });
    await endRun(key, device.runs[0]!, { exitCode: 1, text: "\n[stopped after 900 s]", timedOut: true });
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), turns, "its card already says it timed out");

    await say(mira, room.id, "sign in to azure again");
    const blocked = "AADSTS530035: Access has been blocked by security defaults. Security defaults is set up by the admin of the tenant.\nTrace ID: 0a1b2c3d-1111-2222-3333-444455556666\n";
    await endRun(key, device.runs[1]!, { exitCode: 1, text: blocked });
    await settleTurns();
    const woken = seen.filter((turn) => turn.transcript.includes("ended after"));
    assert.equal(woken.length, 1);
    assert.match(woken[0]!.transcript, /Hint: Device-code sign-in is blocked by this account's security defaults: run plain `az login` \(browser sign-in\) instead\./);

    await say(mira, room.id, "sign in to azure once more");
    const none = "The following tenants don't contain accessible subscriptions. Use `az login --allow-no-subscriptions` to have tenant level access.\n72f988bf-86f1-41af-91ab-2d7cd011db47 'Contoso'\nNo subscriptions found for mira@example.com.\n";
    await endRun(key, device.runs[2]!, { exitCode: 1, text: none });
    await settleTurns();
    const last = seen.filter((turn) => turn.transcript.includes("ended after")).at(-1)!;
    assert.match(last.transcript, /Hint: .*`az login --tenant 72f988bf-86f1-41af-91ab-2d7cd011db47`, and `az account list --all`/);
  } finally {
    device.stop();
  }
});

test("computer_run_stop stops a background run on the computer and wakes no one; an older computer cannot, and the node is told", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 3 });
  const { node, room } = await createNode(mira);
  const device = backgroundComputer(laptop.id, key);
  try {
    script = (turn) =>
      turn.transcript.includes("never mind")
        ? { calls: [{ name: "computer_run_stop", arguments: { run: device.runs.at(-1) } }], then: "Stopped." }
        : { calls: [{ name: "computer_run", arguments: { command: "npm run dev", background: true } }], then: "It is running." };
    await say(mira, room.id, "start the dev server");
    await say(mira, room.id, "never mind");
    assert.deepEqual(device.stops, [device.runs[0]]);
    assert.match((await lastReply(mira, room.id, node.id)).data.tools![0]!.summary!, /Stopped `npm run dev` on Mira's laptop, and what it started\. You are not woken for it\./);
    const turns = await h.prisma.nodeTurn.count({ where: { nodeId: node.id } });
    await endRun(key, device.runs[0]!, { exitCode: 143 });
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), turns);

    await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["app"], engines: ["claude-code"], nodeTools: 2 } as never } });
    await say(mira, room.id, "start it again");
    await say(mira, room.id, "never mind");
    assert.equal(device.stops.length, 1, "an older computer is not asked");
    assert.match((await lastReply(mira, room.id, node.id)).data.tools![0]!.summary!, /too old to stop a command from here\. It ends by itself at its time limit, and you are not woken for it\./);
    await endRun(key, device.runs[1]!, { exitCode: 0 });
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { nodeId: node.id } }), turns + 2);
  } finally {
    device.stop();
  }
});

test("a model call past its limit ends the turn with which model and how long, not the raw abort", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira);
  script = () => ({ fails: new ModelTimeoutError("gpt-6.1-sol", 900_000) });
  await say(mira, room.id, "find SOTA VLM papers from official sources");
  const notice = (await rows(mira, room.id)).filter((row) => row.authorNodeId === node.id && row.kind === "error").at(-1)!;
  assert.equal(notice.body, "GPT-6.1 Sol did not answer within 15 minutes, so I stopped waiting. Ask again, or try a narrower question.");
});

test("Ensemble Node's web beta is a node's: a Hub research run on a computer keeps web_search and fetch_url with the setting at its default", async () => {
  const mira = await person("Mira");
  const { key, laptop } = await laptopFor(mira);
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Compare the two vector databases", owner: "agent", status: "todo", createdBy: "agent" } });
  const assigned = await mira.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: task.id, kind: "research", deviceId: laptop.id } });
  assert.ok(assigned.statusCode < 300, assigned.body);
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id, taskId: task.id } });
  assert.equal((job.context as { webOff?: unknown } | null)?.webOff, undefined, "not a node's run: nothing turns Ensemble's web off");
  const claim = await key.inject({ method: "POST", url: "/api/devices/self/claim" });
  assert.equal(claim.statusCode, 200, claim.body);
  assert.equal(json(claim).kind, "research");
  assert.equal(json(claim).ensembleWeb, undefined, "the claim carries no web beta for a run that is not a node's");
  // What the computer makes of it (remote/accept.ts: webOff only for ensembleWeb false), and the tools Ensemble's own agent then has.
  const { webOffOf } = await import("./web-beta.js");
  const { toolSpecs } = await import("../workspace/tools.js");
  const context = json(claim).ensembleWeb === false ? { webOff: true } : {};
  const names = toolSpecs("research", true, false, webOffOf(context)).map((spec) => spec.name);
  for (const name of ["web_search", "fetch_url", "search_papers"]) assert.ok(names.includes(name), `${name} stays`);
});

test("a node's agent run gets only the secrets it names: none by default, a saved request's name once saved", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "ask", { secrets: 1 });
  const { node, room } = await createNode(mira);
  script = () => ({ calls: [{ name: "node_session_start", arguments: { title: "Test payments", prompt: "Run the payment tests.", folder: "app" } }], then: "Started." });
  await say(mira, room.id, "run the payment tests");
  const first = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id }, orderBy: { createdAt: "desc" } });
  assert.deepEqual((first.context as { secrets?: unknown }).secrets, [], "no saved secret by default");
  assert.equal((first.context as { webOff?: unknown }).webOff, true, "made here, the node's run leaves Ensemble's web tools out itself (a desktop runtime runs it with no claim)");
  const claim = await key.inject({ method: "POST", url: "/api/devices/self/claim" });
  assert.equal(claim.statusCode, 200, claim.body);
  assert.deepEqual(json(claim).secrets, [], "the computer is told: none");
  assert.equal(json(claim).keepsProcesses, true, "a node's session run outside a plan keeps what its agent left running, there too");
  assert.equal(json(claim).ensembleWeb, false, "Ensemble's web beta is off: the run's Ensemble tools leave out web_search, web_read and web_map there");

  await postMessage(h.prisma, { roomId: room.id, userId: mira.id, authorKind: "node", authorNodeId: node.id, kind: "approval", body: "To call the payments API.", data: { type: "secret", status: "saved", name: "STRIPE_KEY", deviceId: "x", computer: "Mira's laptop" }, visibleTo: [mira.id] });
  await say(mira, room.id, "run them again with the key");
  const second = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id, id: { not: first.id } }, orderBy: { createdAt: "desc" } });
  assert.deepEqual((second.context as { secrets?: unknown }).secrets, ["STRIPE_KEY"]);
});

test("a 0.6.0 computer gets the browser tools' older inputs, so a focused screenshot still works there", () => {
  const request = { tool: "browser", name: "browser_screenshot", input: { tab: "t1", focus: "the price chart", clean: true }, operation: "op" };
  assert.deepEqual(forComputer({ capabilities: { browser: 1 } }, request).input, { tab: "t1" });
  assert.deepEqual(forComputer({ capabilities: { browser: 2 } }, request), request);
  const signIn = { tool: "browser", name: "browser_login_needed", input: { tab: "t1", purpose: "human_check" } };
  assert.deepEqual(forComputer({ capabilities: { browser: 2, logins: 1 } }, signIn).input, { tab: "t1" }, "a sign-in's purpose only for logins 2");
  assert.equal(forComputer({ capabilities: { browser: 2, logins: 2 } }, signIn), signIn);
  const command = { tool: "run", command: "ls", mode: "x" };
  assert.deepEqual(forComputer({ capabilities: { browser: 1 } }, command), command, "only browser calls change");
});

test("browser_find reads a snapshot on any computer; a click that would buy or add to a cart never reaches the computer; textGone waits as text hidden; choosing an option needs browser 3; flights are not shopping and need browser 4", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 2, capture: { browser: true } });
  const { node, room } = await createNode(mira);
  const SNAPSHOT = `- main [ref=e1]:\n  - heading "PlayStation 5 Slim (Disc)" [ref=e2]\n  - group "Offer" [ref=e3]:\n    - text: ₹54,990\n    - button "Add to Cart" [ref=e4]\n    - button "Buy Now" [ref=e5]\n  - link "Specifications" [ref=e6]\n  - form "Checkout" [ref=e7]:\n    - textbox "Card holder" [ref=e8]\n    - button "Place order" [ref=e9]`;
  const device = computer(laptop.id, key, (data) => {
    if (data.name === "browser_snapshot") return { status: 200, body: { ok: true, summary: `PS5\n${SNAPSHOT}`, result: { tab: "t1", url: "https://shop.example/ps5", title: "PS5", snapshot: SNAPSHOT, truncated: false }, evidence: [], refused: [] } };
    return { status: 200, body: { ok: true, summary: "Done.", result: { tab: "t1" }, evidence: [], refused: [] } };
  });
  try {
    script = (turn) => (turn.transcript.includes("find the price") ? { calls: [{ name: "browser_find", arguments: { tab: "t1", query: "₹" } }], then: "₹54,990." } : { text: "ok" });
    await say(mira, room.id, "find the price on that tab");
    assert.deepEqual([device.heard[0]!.name, (device.heard[0]!.input as { tab: string }).tab], ["browser_snapshot", "t1"], "asked as a snapshot, which every computer answers");
    let reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools[0].summary, /1 line match “₹”:\n.*text: ₹54,990 {4}\(in: - group "Offer" \[ref=e3\]:\)/);

    // The snapshot read is known: the click is judged on it and never sent.
    const heard = device.heard.length;
    script = (turn) => (turn.transcript.includes("add it to the cart") ? { calls: [{ name: "browser_click", arguments: { tab: "t1", ref: "e4" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "add it to the cart");
    assert.equal(device.heard.length, heard, "nothing reached the computer");
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.equal(reply.data.tools[0].state, "failed");
    assert.match(reply.data.tools[0].summary, /This would add to a cart \(button "Add to Cart"\)\. The browser tools never add to a cart, buy on their own\..*live_view/);

    // A harmless click goes through; textGone waits for the text to go.
    script = (turn) => (turn.transcript.includes("open the specs") ? { calls: [{ name: "browser_click", arguments: { tab: "t1", ref: "e6" } }, { name: "browser_wait", arguments: { tab: "t1", textGone: "Loading" } }], then: "Opened." } : { text: "ok" });
    await say(mira, room.id, "open the specs");
    const [click, wait] = device.heard.slice(heard);
    assert.deepEqual([click!.name, wait!.name, wait!.input], ["browser_click", "browser_wait", { tab: "t1", text: "Loading", state: "hidden" }]);

    // Typing with submit in the checkout form presses its Place order: refused before it is sent.
    let sent = device.heard.length;
    script = (turn) => (turn.transcript.includes("fill the card holder") ? { calls: [{ name: "browser_type", arguments: { tab: "t1", ref: "e8", text: "Mira Chen", submit: true } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "fill the card holder and submit");
    assert.ok(!device.heard.slice(sent).some((data) => data.name === "browser_type"), "never sent");
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools.at(-1).summary, /This would buy or pay \(button "Place order"\)/);

    // Enter where focus is not known, on a computer too old to check focus itself, with a buy button on the page: refused.
    sent = device.heard.length;
    script = (turn) => (turn.transcript.includes("press enter") ? { calls: [{ name: "browser_press", arguments: { tab: "t1", key: "Enter" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "press enter there");
    assert.ok(!device.heard.slice(sent).some((data) => data.name === "browser_press"));
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools.at(-1).summary, /This would add to a cart/);

    // A ref the page does not show cannot be named: nothing is pressed.
    sent = device.heard.length;
    script = (turn) => (turn.transcript.includes("click e99") ? { calls: [{ name: "browser_click", arguments: { tab: "t1", ref: "e99" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "click e99");
    assert.ok(!device.heard.slice(sent).some((data) => data.name === "browser_click"));
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools.at(-1).summary, /What this would press could not be read/);

    // After an action on the tab the page may be another: the next click reads it again.
    sent = device.heard.length;
    script = (turn) => (turn.transcript.includes("open the specs again") ? { calls: [{ name: "browser_click", arguments: { tab: "t1", ref: "e6" } }, { name: "browser_click", arguments: { tab: "t1", ref: "e6" } }], then: "Opened." } : { text: "ok" });
    await say(mira, room.id, "open the specs again");
    assert.deepEqual(device.heard.slice(sent).map((data) => data.name), ["browser_click", "browser_snapshot", "browser_click"], "the first click is judged on the page last read, the second on the page read again");

    // A dropdown needs a computer that chooses options itself.
    script = (turn) => (turn.transcript.includes("pick economy") ? { calls: [{ name: "browser_select_option", arguments: { tab: "t1", ref: "e9", values: ["Economy"] } }], then: "Picked." } : { text: "ok" });
    await say(mira, room.id, "pick economy");
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools[0].summary, /Update Ensemble on Mira's laptop to use browser_select_option/);

    // Flights: browser_shop never searches stores for them, on a computer of any version; browser_flights needs browser 4.
    sent = device.heard.length;
    script = (turn) => (turn.transcript.includes("cheapest flights") ? { calls: [{ name: "browser_shop", arguments: { query: "one-way flights BLR to DEL 4 December 2026", stores: ["skyscanner.co.in", "kayak.co.in"] } }, { name: "browser_flights", arguments: { from: "BLR", to: "DEL", date: "2026-12-04" } }], then: "Could not." } : { text: "ok" });
    await say(mira, room.id, "the cheapest flights to Delhi on Friday");
    assert.ok(!device.heard.slice(sent).some((data) => data.name === "browser_shop" || data.name === "browser_flights"), "neither reaches the computer");
    reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools[0].summary, /browser_shop compares products in stores, not flights: use browser_flights/);
    assert.match(reply.data.tools[1].summary, /Update Ensemble on Mira's laptop to use browser_flights[\s\S]*google\.com\/travel\/flights\?q=/);
  } finally {
    device.stop();
  }
});

test("recording a page opening starts on a blank tab, then opens the page in it, as calls every computer answers", async () => {
  const mira = await person("Recording owner");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 2, capture: { browser: true } });
  const { node, room } = await createNode(mira);
  const device = computer(laptop.id, key, (data) => {
    const input = data.input as Record<string, unknown>;
    if (data.name === "browser_open" && input.url === "about:blank") return { status: 200, body: { ok: true, summary: "Opened t7: about:blank.", result: { tab: "t7", url: "about:blank", title: "" }, evidence: [], refused: [] } };
    if (data.name === "browser_record") return { status: 200, body: { ok: true, summary: "Recording video of t7.", result: { tab: "t7", recording: "video" }, evidence: [], refused: [] } };
    return { status: 200, body: { ok: true, summary: "Opened t7: Example Domain (200).", result: { tab: "t7", url: "https://example.com/", title: "Example Domain", status: 200 }, evidence: [], refused: [] } };
  });
  try {
    script = (turn) => (turn.transcript.includes("record example.com opening") ? { calls: [{ name: "browser_record", arguments: { action: "start", kind: "video", url: "https://example.com" } }], then: "Recording." } : { text: "ok" });
    await say(mira, room.id, "record example.com opening");
    assert.deepEqual(
      device.heard.map((data) => [data.name, (data.input as Record<string, unknown>).url ?? null, (data.input as Record<string, unknown>).tab ?? null, (data.input as Record<string, unknown>).action ?? null]),
      [
        ["browser_open", "about:blank", null, null],
        ["browser_record", null, "t7", "start"],
        ["browser_open", "https://example.com", "t7", null],
      ],
      "the recording starts before the page loads",
    );
    const reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools[0].summary, /Recording video of t7\. It started on a blank page, then opened t7: Example Domain/);
    assert.match(reply.data.tools[0].summary, /browser_record \{tab: "t7", action: "stop"\}/);
  } finally {
    device.stop();
  }
});

test("a recording for so many seconds is waited out by the node and stopped as any stop, on any computer", async () => {
  const mira = await person("Seconds owner");
  const { laptop, key } = await laptopFor(mira, "unattended", { nodeTools: 2, browser: 2, capture: { browser: true } });
  const { node, room } = await createNode(mira);
  const device = computer(laptop.id, key, (data) => {
    const input = data.input as Record<string, unknown>;
    if (data.name === "browser_open") return { status: 200, body: { ok: true, summary: `Opened t5: ${String(input.url)}.`, result: { tab: "t5", url: input.url, title: "" }, evidence: [], refused: [] } };
    return { status: 200, body: { ok: true, summary: input.action === "stop" ? "Saved /e/clip.webm (2.0 s)." : "Recording video of t5.", result: { tab: "t5", recording: input.action === "stop" ? null : "video" }, evidence: [], refused: [] } };
  });
  try {
    script = (turn) => (turn.transcript.includes("record example for 2 seconds") ? { calls: [{ name: "browser_record", arguments: { action: "start", kind: "video", url: "https://example.com", seconds: 2 } }], then: "Recorded." } : { text: "ok" });
    await say(mira, room.id, "record example for 2 seconds");
    const heard = device.heard.map((data) => [data.name, (data.input as Record<string, unknown>).action ?? null, "seconds" in (data.input as Record<string, unknown>)]);
    assert.deepEqual(heard, [["browser_open", null, false], ["browser_record", "start", false], ["browser_open", null, false], ["browser_record", "stop", false]], "no computer is sent seconds");
    const reply = (await replies(mira, room.id, node.id)).at(-1)!;
    assert.match(reply.data.tools[0].summary, /Saved \/e\/clip\.webm/);
  } finally {
    device.stop();
  }
});
