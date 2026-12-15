/**
 * The Hub's Agents tab and the sessions nodes manage (docs/35 §8.12) against an in-memory database, with
 * the node's model scripted and the computer played through the device routes: a node's session listed
 * with its node and chat, in Runs too; stopping it from the Agents tab, on the node's work board; "Continue
 * in the Agents tab" (a thread that continues the session, which the node lets go); and "Hand this thread to
 * a node", taking the session over or watching its turn at work and reporting once when it ends.
 */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { randomBytes } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { RuntimeTurn } from "../lib/model-turn.js";

const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { saveSettings } = await import("../lib/settings.js");
const { RunProfile } = await import("@ensemble/shared-types");
const { sessionEvents, sessionEventLine, sessionOwners } = await import("./session-queue.js");
const { pollWatches } = await import("./agents-tab.js");
after(() => h.close({ endRuns: true }));

type Call = { name: string; arguments: Record<string, unknown> };
type Step = { calls?: Call[]; text?: string; then?: string };
let script: (transcript: string) => Step = () => ({ text: "(no reply)" });

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  const step = script(transcript);
  const calls = second ? [] : (step.calls ?? []);
  const text = second ? (step.then ?? "(no reply)") : calls.length ? "" : (step.text ?? "(no reply)");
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
  script = () => ({ text: "(no reply)" });
});

const json = (response: LightMyRequestResponse) => response.json() as any;

async function person(name: string): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, emailVerifiedAt: new Date() } });
  return user;
}

async function createNode(user: HttpUser, templateId: string) {
  const response = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response) as { node: { id: string; slug: string; name: string }; room: { id: string } };
}

async function say(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  await settleTurns();
}

/** A paired computer sharing the "ensemble" folder, with Claude Code as the default run profile's agent. */
async function laptopFor(user: HttpUser, name: string, folders: string[] = ["ensemble"]) {
  const key = await h.asToken(user, "device");
  const laptop = await h.prisma.device.create({
    data: { userId: user.id, name, platform: "macos", appVersion: folders.length ? "cli-0.4.30" : "0.9.16", tokenId: key.id, capabilities: { ...(folders.length ? { folders } : {}), engines: ["claude-code", "codex"], sessions: 1 } as never, lastSeenAt: new Date() },
  });
  await saveSettings(h.prisma, user.id, { runProfiles: [RunProfile.parse({ id: "careful", name: "Careful", engine: "claude-code", mode: "ask", delivery: "local", deviceId: laptop.id })], defaultRunProfileId: "careful" });
  return { laptop, key };
}

type Device = Awaited<ReturnType<typeof laptopFor>>["key"];
type Spec = { id: string; leaseToken: string; continueFromJobId: string | null };

async function claim(key: Device): Promise<Spec | null> {
  const response = await key.inject({ method: "POST", url: "/api/devices/self/claim" });
  if (response.statusCode === 204) return null;
  assert.equal(response.statusCode, 200, response.body);
  return json(response) as Spec;
}

async function complete(key: Device, spec: Spec, outcome: "succeeded" | "failed" | "cancelled" = "succeeded") {
  const response = await key.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/complete`, payload: { leaseToken: spec.leaseToken, outcome, summary: "Done: the changelog is updated." } });
  assert.equal(response.statusCode, 200, response.body);
}

const startCall = (title: string, prompt: string): Step => ({ calls: [{ name: "node_session_start", arguments: { title, prompt, folder: "ensemble" } }], then: "(no reply)" });

/** A node starts a session on the person's computer; returns its node run. */
async function nodeSession(user: HttpUser, roomId: string, nodeId: string, title = "Update the changelog") {
  script = () => startCall(title, "Update CHANGELOG.md with this week's changes");
  await say(user, roomId, "Update the changelog in my project");
  return h.prisma.nodeRun.findFirstOrThrow({ where: { userId: user.id, nodeId }, orderBy: { createdAt: "desc" } });
}

/** One of the person's own Agents-tab threads with a turn on their computer. */
async function personThread(user: HttpUser, deviceId: string, message = "Add retries") {
  const thread = json(await user.inject({ method: "POST", url: "/api/agent/threads", payload: { deviceId, message } })).thread as { id: string };
  const assigned = await user.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: thread.id, instructions: message, chat: true, surface: "code", engine: "claude-code", deviceId, mode: "ask", markDone: false, branchMode: "as-is" } });
  assert.equal(assigned.statusCode, 201, assigned.body);
  return { threadId: thread.id, jobId: json(assigned).jobId as string };
}

const agentsTab = async (user: HttpUser) => {
  const response = await user.inject({ method: "GET", url: "/api/node/agents-tab" });
  assert.equal(response.statusCode, 200, response.body);
  return json(response) as { sessions: Array<{ id: string; title: string; node: { id: string; name: string; slug: string }; href: string; room: { id: string; kind: string } | null; status: string }>; threads: Record<string, { sessionId: string; node: { id: string }; href: string }> };
};

test("a node's session shows its node in the Agents tab and in Runs, and stops from the Agents tab on the node's work board", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "assistant");
  const run = await nodeSession(mira, room.id, node.id);
  const sessionId = run.sessionId ?? run.jobId;

  const tab = await agentsTab(mira);
  const row = tab.sessions.find((item) => item.id === sessionId);
  assert.ok(row, "the node's session is listed");
  assert.equal(row.node.id, node.id);
  assert.equal(row.node.slug, node.slug);
  assert.equal(row.href, `/nodes/r/${room.id}`, "its link opens the node's chat");
  assert.equal(row.room?.kind, "dm");
  assert.deepEqual(tab.threads, {});

  // Stopped from the Agents tab: the node's work board says where.
  const spec = await claim(key);
  assert.equal(spec?.id, run.jobId);
  const stopped = await mira.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/control`, payload: { action: "stop", from: "agents" } });
  assert.equal(stopped.statusCode, 200, stopped.body);
  const events = await sessionEvents(h.prisma, node.id, { sessionId });
  const stop = events.find((event) => event.action === "stop");
  assert.ok(stop);
  assert.equal(stop.via, "agents");
  assert.match(sessionEventLine(stop), /^Your owner stopped the session from the Agents tab/);
  await complete(key, spec!, "cancelled");
  await settleTurns();

  // Runs names the node too (its run is recorded as the computer reports back).
  const job = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: run.jobId }, select: { runId: true } });
  assert.ok(job.runId);
  const runs = json(await mira.inject({ method: "GET", url: "/api/runs" })).runs as Array<{ id: string; node: { node: { id: string }; href: string } | null }>;
  const listed = runs.find((item) => item.id === job.runId);
  assert.equal(listed?.node?.node.id, node.id);
  assert.equal(listed?.node?.href, `/nodes/r/${room.id}`);
  const one = json(await mira.inject({ method: "GET", url: `/api/runs/${job.runId}` }));
  assert.equal(one.run.node.node.id, node.id);

  // Someone else sees none of it.
  const ben = await person("Ben");
  assert.deepEqual((await agentsTab(ben)).sessions, []);
  assert.equal((json(await ben.inject({ method: "GET", url: "/api/runs" })).runs as unknown[]).length, 0);
  assert.equal((await ben.inject({ method: "GET", url: `/api/runs/${job.runId}` })).statusCode, 404);
  assert.equal((await mira.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/control`, payload: { action: "stop", from: "elsewhere" } })).statusCode, 400);
});

test("Continue in the Agents tab: a thread that continues the session, which the node lets go", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "assistant");
  const run = await nodeSession(mira, room.id, node.id);
  const sessionId = run.sessionId ?? run.jobId;
  const spec = await claim(key);
  assert.ok(spec);

  // Not while it works.
  const busy = await mira.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/continue`, payload: { message: "Also add the release date" } });
  assert.equal(busy.statusCode, 409, busy.body);
  await complete(key, spec);
  await settleTurns();

  assert.equal((await mira.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/continue`, payload: { message: "  " } })).statusCode, 400);
  const ben = await person("Ben");
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/continue`, payload: { message: "Mine now" } })).statusCode, 404, "another account's session is not theirs");

  const made = await mira.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/continue`, payload: { message: "Also add the release date" } });
  assert.equal(made.statusCode, 201, made.body);
  const { thread, jobId } = json(made) as { thread: { id: string; title: string }; jobId: string };
  const task = await h.prisma.task.findUniqueOrThrow({ where: { id: thread.id } });
  assert.match(task.sourceRef, /^code:/, "it is an Agents-tab thread");
  assert.equal(task.title, "Update the changelog");
  const turn = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: jobId } });
  assert.equal(turn.continueFromJobId, run.jobId, "its first turn continues the node's session");
  assert.equal(turn.taskId, thread.id);

  // The node let it go: no node manages it, and its work board says so.
  assert.equal((await sessionOwners(h.prisma, mira.id, [sessionId])).get(sessionId), undefined);
  const release = (await sessionEvents(h.prisma, node.id, { sessionId })).find((event) => event.action === "release");
  assert.ok(release);
  assert.match(sessionEventLine(release), /took this session back.*no longer yours/);
  const tab = await agentsTab(mira);
  assert.equal(tab.sessions.some((item) => item.id === sessionId), false, "it is a thread now, not a node's session");
  assert.equal(tab.threads[thread.id], undefined);
  const threads = json(await mira.inject({ method: "GET", url: "/api/agent/threads" })).threads as Array<{ id: string }>;
  assert.ok(threads.some((item) => item.id === thread.id));

  // A session no node manages has nothing to continue from here.
  const again = await mira.inject({ method: "POST", url: `/api/node/sessions/${sessionId}/continue`, payload: { message: "Once more" } });
  assert.equal(again.statusCode, 409, again.body);
});

test("Hand this thread to a node: take it over, or watch the turn at work and report once", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "Mira's laptop", []);
  const { node, room } = await createNode(mira, "assistant");
  const { threadId, jobId } = await personThread(mira, laptop.id);
  const spec = await claim(key);
  assert.equal(spec?.id, jobId);

  const ben = await person("Ben");
  const bens = await createNode(ben, "assistant");
  assert.equal((await mira.inject({ method: "POST", url: `/api/node/agent-threads/${threadId}/hand-over`, payload: { nodeId: bens.node.id, mode: "watch" } })).statusCode, 404, "someone else's node");
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/agent-threads/${threadId}/hand-over`, payload: { nodeId: bens.node.id, mode: "watch" } })).statusCode, 404, "someone else's thread");
  assert.equal((await mira.inject({ method: "POST", url: `/api/node/agent-threads/${threadId}/hand-over`, payload: { nodeId: node.id, mode: "follow" } })).statusCode, 400);

  // Watch: the session stays Mira's; the node hears once when the turn ends.
  const watched = await mira.inject({ method: "POST", url: `/api/node/agent-threads/${threadId}/hand-over`, payload: { nodeId: node.id, mode: "watch", note: "Tell me if the tests fail" } });
  assert.equal(watched.statusCode, 200, watched.body);
  assert.equal(json(watched).watching, jobId);
  assert.equal((await sessionOwners(h.prisma, mira.id, [jobId])).get(jobId), undefined, "watching takes nothing over");
  const status = (await h.prisma.nodeMessage.findMany({ where: { roomId: room.id, kind: "status" } })).map((row) => row.body);
  assert.ok(status.some((body) => /watch “Add retries”/.test(body)));
  await pollWatches(h.app);
  assert.equal(await h.prisma.nodeOutbox.count({ where: { operationId: { startsWith: "watch:" } } }), 0, "nothing yet: the turn is at work");
  await complete(key, spec!);
  await pollWatches(h.app);
  await pollWatches(h.app);
  const watch = await h.prisma.nodeWatch.findFirstOrThrow({ where: { nodeId: node.id, jobId } });
  assert.ok(watch.reportedAt);
  const woken = await h.prisma.nodeOutbox.findMany({ where: { operationId: `watch:${watch.id}:end` } });
  assert.equal(woken.length, 1, "woken once");
  const note = String(((woken[0]!.payload as { request: { note: string } }).request).note);
  assert.match(note, /“Add retries”, finished/);
  assert.match(note, /Tell me if the tests fail/);
  assert.match(note, /never use it/);
  const nothing = await mira.inject({ method: "POST", url: `/api/node/agent-threads/${threadId}/hand-over`, payload: { nodeId: node.id, mode: "watch" } });
  assert.equal(nothing.statusCode, 409, "nothing is running to watch");

  // Take over: the node manages the session now and is woken in its chat; the thread shows it.
  const taken = await mira.inject({ method: "POST", url: `/api/node/agent-threads/${threadId}/hand-over`, payload: { nodeId: node.id, mode: "take_over", note: "Finish the retries and open a PR" } });
  assert.equal(taken.statusCode, 200, taken.body);
  assert.equal(json(taken).href, `/nodes/r/${room.id}`);
  assert.equal((await sessionOwners(h.prisma, mira.id, [jobId])).get(jobId), node.id);
  const adopt = (await sessionEvents(h.prisma, node.id, { sessionId: jobId })).find((event) => event.action === "adopt");
  assert.ok(adopt);
  assert.match(sessionEventLine(adopt), /^Your owner handed you this session: “Finish the retries and open a PR” from the Agents tab/);
  const turn = await h.prisma.nodeTurn.findFirst({ where: { nodeId: node.id, reason: "handoff" } });
  assert.ok(turn, "the node is woken in its chat");
  assert.equal(turn.roomId, room.id);
  const tab = await agentsTab(mira);
  assert.equal(tab.threads[threadId]?.node.id, node.id);
  assert.equal(tab.threads[threadId]?.sessionId, jobId);
  assert.equal(tab.sessions.some((item) => item.id === jobId), false, "a thread stays a thread");
});
