/**
 * Ensemble Node end to end against an in-memory database, with the model scripted: a DM turn
 * that uses Ensemble's own tools; agent sessions a node starts, queues, steers, replaces and stops,
 * kept to their node and followed to their report; pausing and resuming; Ask me first and Needs me;
 * a room where a node speaks only through its owner and private threads stay private, requests to
 * join a room and their guardrails, unique names, a manager delegating to the crew its owner chose,
 * search, pins, reactions, replies and deletion, file reading on a paired computer only where the
 * owner turned it on and reads alone, and the CLI's read-only overview; secrets typed into a secure box
 * that go to the computer and never to a model or the database; temporary helpers in read-only task
 * rooms that report through their node and go when idle; nodes that make nodes and crews.
 */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import { crewPlan } from "../test/crew-plans.js";
import type { RuntimeTurn } from "../lib/model-turn.js";

const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { pollRuns } = await import("./runs.js");
const { saveSettings } = await import("../lib/settings.js");
const { RunProfile } = await import("@ensemble/shared-types");
const { sha256 } = await import("../lib/auth.js");
const { sseHub } = await import("../lib/sse.js");
const { sweepHelpers, HELPER_IDLE_MS } = await import("./helpers.js");
const { RuntimeError } = await import("../lib/runtime-error.js");
const { setTurnRetryDelaysForTests } = await import("./queue.js");
const { createSpaceUser, SPACE_COOKIE } = await import("../spaces/store.js");
const { resetHeuristicsCache } = await import("./heuristics.js");
after(() => h.close());

type Step = { calls?: Array<{ name: string; arguments: Record<string, unknown> }>; text?: string; then?: string; rateLimited?: boolean };
type Seen = { slug: string; transcript: string; system: string; tools: string[]; files: Array<{ filename: string; data: string }>; effort?: string };
let script: (turn: Seen) => Step = () => ({ text: "ok" });
const seen: Seen[] = [];

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const system = messages.filter((row) => row.role === "system").map((row) => String(row.content)).join("\n");
  const slug = /You are .+? \(@([a-z0-9-]+)\), (?:an Ensemble Node|a temporary helper)/.exec(system)?.[1] ?? "?";
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  const files = Array.isArray(last) ? last.flatMap((part) => (part && typeof part === "object" && (part as { type?: unknown }).type === "file" ? [(part as { file: { filename: string; file_data: string } }).file].map((file) => ({ filename: file.filename, data: file.file_data })) : [])) : [];
  const current: Seen = { slug, transcript, system, tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name), files, ...(args.reasoningEffort ? { effort: args.reasoningEffort } : {}) };
  if (!second) seen.push(current);
  const step = script(current);
  if (step.rateLimited) throw new RuntimeError("Ensemble is rate-limiting this key. Wait about 1s and try again.", 429, false, "rate_limit");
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
});

async function person(name: string): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, emailVerifiedAt: new Date() } });
  return user;
}

const json = (response: LightMyRequestResponse) => response.json() as any;

/** A plan step's result, as its node reports it (node_step_report): prose alone is not a result. */
const reportCall = (outcome: "done" | "pass" | "fail" | "blocked", summary: string, extra: Record<string, unknown> = {}): Step => ({ calls: [{ name: "node_step_report", arguments: { outcome, summary, ...extra } }], then: "(no reply)" });

async function createNode(user: HttpUser, templateId: string) {
  const response = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response) as { node: { id: string; slug: string }; room: { id: string } };
}

async function say(user: HttpUser, roomId: string, body: string, extra: Record<string, unknown> = {}) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body, ...extra } });
  assert.equal(response.statusCode, 201, response.body);
  await settleTurns();
  return json(response).message as { id: string };
}

async function read(user: HttpUser, roomId: string) {
  const response = await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` });
  assert.equal(response.statusCode, 200, response.body);
  return json(response).messages as Array<{ id: string; kind: string; body: string; authorKind: string; authorNodeId: string | null; private: boolean; planId?: string | null; data: any }>;
}

test("a DM turn acts in the owner's Ensemble with the assistant's tools and reports with tool chips", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira, "assistant");
  script = (turn) => (turn.slug === "assistant" ? { calls: [{ name: "hub_create_tasks", arguments: { tasks: [{ title: "Write the README" }] } }], then: "Added “Write the README”." } : {});
  await say(mira, room.id, "add a task to write the README");

  const call = seen[0]!;
  assert.match(call.transcript, /Mira \(your owner\)\] add a task to write the README/);
  assert.match(call.system, /You are Assistant \(@assistant\), an Ensemble Node: a persistent AI teammate that belongs to Mira/);
  for (const name of ["node_post", "node_remember", "hub_create_tasks"]) assert.ok(call.tools.includes(name), `${name} is offered`);
  assert.ok(!call.tools.includes("node_delegate"), "with no crew, helper or other node, the crew's tools wait for that kind of work (node/skills.ts TOOL_TIERS)");

  const reply = (await read(mira, room.id)).find((row) => row.authorNodeId === node.id)!;
  assert.match(reply.body, /^Added “Write the README”\./);
  assert.equal(reply.data.tools[0].name, "hub_create_tasks");
  assert.equal(reply.data.tools[0].state, "ok");
  assert.ok(await h.prisma.task.findFirst({ where: { userId: mira.id, title: "Write the README" } }), "the task is in Mira's own space");
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id } });
  assert.equal(turn.status, "done");
  assert.equal(turn.reason, "dm");

  const dock = json(await mira.inject({ method: "GET", url: "/api/assistant/conversations" })).conversations as Array<{ title: string }>;
  assert.ok(!dock.some((row) => row.title.startsWith("Node ·")), "node conversations stay out of the Hub's chat list");
});

test("a DM turn keeps its trace, its reply names the turn, its routing is a decision, and only the node's owner reads them", async () => {
  const columns = await h.prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_name IN ('node_turns', 'node_turn_traces', 'node_decisions')`;
  const has = (table: string, column: string) => columns.some((row) => row.table_name === table && row.column_name === column);
  assert.ok(has("node_turns", "outcome") && has("node_turns", "placement") && has("node_turn_traces", "calls") && has("node_decisions", "config_version"), "the migration applied");

  const mira = await person("Mira");
  const { node, room } = await createNode(mira, "assistant");
  script = (turn) => (turn.slug === "assistant" ? { calls: [{ name: "hub_create_tasks", arguments: { tasks: [{ title: "Trace the README" }] } }], then: "Added “Trace the README”." } : {});
  const asked = await say(mira, room.id, "add a task to trace the README");

  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id } });
  assert.deepEqual([turn.status, turn.outcome], ["done", "done"]);
  const placement = turn.placement as { loop: string; inference: string; toolsAt: string | null; conversation: string };
  assert.equal(placement.loop, "ensemble-api");
  assert.ok(["included", "owner-key", "local"].includes(placement.inference));
  assert.deepEqual([placement.toolsAt, placement.conversation], ["server", "ensemble"]);

  const trace = await h.prisma.nodeTurnTrace.findUniqueOrThrow({ where: { turnId: turn.id } });
  const instructions = await h.prisma.metricEvent.findFirstOrThrow({ where: { kind: "node.instructions", payload: { path: ["turnId"], equals: turn.id } } });
  const logged = instructions.payload as { version: string; hash: string; hashes: Record<string, string> };
  assert.deepEqual([trace.instructionVersion, trace.instructionHash], [logged.version, logged.hash], "the instructions the turn was given");
  const sections = trace.sections as { hashes: Record<string, string>; list: Array<{ name: string; tier: string; chars: number; tokens: number }>; dropped: unknown[] };
  assert.deepEqual(sections.hashes, logged.hashes);
  assert.ok(sections.list.some((row) => row.name === "node/00-role" && row.tier === "stable" && row.chars > 0 && row.tokens > 0));
  assert.ok(sections.list.some((row) => row.name === "node/80-packet-new" && row.tier === "volatile"));
  assert.match(trace.toolSchemaHash ?? "", /^[0-9a-f]{16}$/);
  assert.ok((trace.toolCount ?? 0) > 10, "every tool the model was offered");
  const calls = trace.calls as Array<{ name: string; ms: number; state: string; resultChars: number; shownChars: number; offloaded: boolean; readOnly: boolean }>;
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0]!.name, calls[0]!.state, calls[0]!.offloaded, calls[0]!.readOnly], ["hub_create_tasks", "ok", false, false]);
  assert.ok(calls[0]!.ms >= 0 && calls[0]!.resultChars > 0 && calls[0]!.shownChars > 0, "its time and sizes");
  assert.ok(trace.modelRequested && trace.modelSent === trace.modelRequested && trace.provider, "the model the node's settings chose was sent");
  assert.equal(trace.modelReported, "test-model", "and the provider's own name for it");
  assert.deepEqual([trace.tokensIn, trace.tokensOut], [20, 10], "two model calls");
  assert.deepEqual(trace.placement, turn.placement);
  const loop = trace.loop as { kind: string; steps: number; config: string };
  assert.deepEqual([loop.kind, loop.steps], ["ensemble", 2]);
  assert.match(loop.config, /:[0-9a-f]{12}$/);
  assert.deepEqual((trace.verification as { rounds: unknown[] }).rounds, [{ round: 0, problems: null }], "the answer check found nothing missing");
  assert.equal(trace.error, null);

  const reply = (await read(mira, room.id)).find((row) => row.authorNodeId === node.id)!;
  assert.equal(reply.data.turnId, turn.id, "the reply opens its turn's trace");
  assert.deepEqual(trace.report, { kind: "reply", outcome: "done", chars: "Added “Trace the README”.".length, held: 0, messages: [{ id: reply.id, kind: "text" }], artifacts: [], verified: true });
  assert.equal((trace.verification as { passed: boolean }).passed, true, "the reply it ended with passed the answer check");
  assert.ok(!JSON.stringify(trace).includes("Trace the README") && !JSON.stringify(trace).includes("trace the README"), "sizes and names, never the words or the tool's input");

  const { DEFAULT_NODE_HEURISTICS, heuristicsVersion } = await import("./heuristics.js");
  const routed = await h.prisma.nodeDecision.findMany({ where: { kind: "route", inputs: { path: ["messageId"], equals: asked.id } } });
  assert.equal(routed.length, 1, "one decision for the message");
  assert.deepEqual([routed[0]!.userId, routed[0]!.nodeId, routed[0]!.turnId, routed[0]!.ambiguous], [mira.id, node.id, turn.id, false]);
  assert.equal(routed[0]!.configVersion, heuristicsVersion(DEFAULT_NODE_HEURISTICS));
  assert.deepEqual(routed[0]!.choice, { reason: "dm", woken: [{ nodeId: node.id, private: false, audience: "owner", turnId: turn.id }] });
  const inputs = routed[0]!.inputs as { roomKind: string; author: unknown; brakes: Record<string, number> };
  assert.deepEqual([inputs.roomKind, inputs.author, inputs.brakes.botStreak, inputs.brakes.humanFanout], ["dm", { kind: "human" }, 8, 6]);

  const opened = await mira.inject({ method: "GET", url: `/api/node/turns/${turn.id}/trace` });
  assert.equal(opened.statusCode, 200, opened.body);
  const body = json(opened);
  assert.deepEqual([body.turn.id, body.turn.outcome, body.turn.placement], [turn.id, "done", turn.placement]);
  assert.deepEqual([body.trace.instructionVersion, body.trace.calls.length, body.trace.userId], [logged.version, 1, undefined]);
  assert.deepEqual(body.decisions.map((row: { id: string }) => row.id), [routed[0]!.id]);

  const ben = await person("Ben");
  assert.equal((await ben.inject({ method: "GET", url: `/api/node/turns/${turn.id}/trace` })).statusCode, 404, "another person's node's turn");
  assert.equal((await mira.inject({ method: "GET", url: `/api/node/turns/${randomUUID()}/trace` })).statusCode, 404);
  assert.equal((await mira.inject({ method: "GET", url: "/api/node/turns/not-a-turn/trace" })).statusCode, 404);
  assert.equal((await h.app.inject({ method: "GET", url: `/api/node/turns/${turn.id}/trace` })).statusCode, 401);

  // Whichever space is open, a turn's trace is its node's owner's: with a space Ben shares with her open, Mira still reads it.
  const launch = await createSpaceUser(h.prisma, ben.id, { name: "Launch", icon: null });
  assert.equal((await ben.inject({ method: "POST", url: `/api/sharing/spaces/${launch}/members`, payload: { personId: mira.id, role: "viewer" } })).statusCode, 201);
  const inLaunch = (user: HttpUser) => h.app.inject({ method: "GET", url: `/api/node/turns/${turn.id}/trace`, headers: { cookie: `${user.cookie}; ${SPACE_COOKIE}=${launch}` } });
  const whileShared = await inLaunch(mira);
  assert.equal(whileShared.statusCode, 200, whileShared.body);
  assert.equal(json(whileShared).turn.id, turn.id);
  assert.equal((await inLaunch(ben)).statusCode, 404, "the space's owner, in it, still reads only their own nodes' turns");

  // Traces and decisions are history (`historyRetentionDays`): they go after it, the turn stays; and they go with their node.
  const { runRetention } = await import("../jobs/retention.js");
  await runRetention(h.app, mira.id, { deletedDays: 30, completedDays: 60, historyDays: 30, now: new Date(Date.now() + 31 * 86_400_000) });
  assert.deepEqual([await h.prisma.nodeTurnTrace.count({ where: { userId: mira.id } }), await h.prisma.nodeDecision.count({ where: { userId: mira.id } })], [0, 0]);
  assert.ok(await h.prisma.nodeTurn.findUnique({ where: { id: turn.id } }), "the turn itself stays");
  await h.prisma.nodeTurnTrace.create({ data: { turnId: turn.id, userId: mira.id, nodeId: node.id } });
  await h.prisma.nodeDecision.create({ data: { userId: mira.id, nodeId: node.id, turnId: turn.id, kind: "route", configVersion: "test" } });
  assert.equal((await mira.inject({ method: "DELETE", url: `/api/node/nodes/${node.id}` })).statusCode, 204);
  assert.deepEqual([await h.prisma.nodeTurnTrace.count({ where: { turnId: turn.id } }), await h.prisma.nodeDecision.count({ where: { turnId: turn.id } })], [0, 0], "deleting the node takes its turns' traces and decisions");
});

test("a turn goes on, and answers, when where it runs cannot be written", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira, "assistant");
  // The database refuses only the turn's placement; every other write goes through.
  const turns = h.prisma.nodeTurn;
  const updateMany = turns.updateMany;
  let refused = 0;
  const refusing = ((args: { data: { placement?: unknown } }) => {
    if (args.data.placement === undefined) return updateMany(args as never);
    refused += 1;
    return Promise.reject(new Error("Connection lost"));
  }) as unknown as typeof updateMany;
  turns.updateMany = refusing;
  try {
    assert.equal(h.prisma.nodeTurn.updateMany, refusing, "the stub is the client's");
    script = () => ({ text: "Here it is." });
    await say(mira, room.id, "what is next?");
  } finally {
    turns.updateMany = updateMany;
  }

  assert.equal(refused, 1, "its placement could not be written");
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id } });
  assert.deepEqual([turn.status, turn.outcome, turn.placement, turn.error], ["done", "done", null, null]);
  assert.ok((await read(mira, room.id)).some((row) => row.authorNodeId === node.id && row.body === "Here it is."), "the owner still gets the answer");
  const trace = await h.prisma.nodeTurnTrace.findUniqueOrThrow({ where: { turnId: turn.id } });
  assert.equal((trace.placement as { loop: string }).loop, "ensemble-api", "its trace still says where it ran");
});

test("a turn on its owner's AI plan keeps where it ran: the computer, Ensemble's tool calls, what the agent reported and its session", async () => {
  const akash = await person("Akash");
  const key = await h.asToken(akash, "device");
  const copilot = { id: "copilot-cli", via: "cli", version: "1.0.200", signedIn: true, models: [{ id: "gpt-6.1-sol", label: "GPT-6.1 Sol" }], typedModels: true, checkedAt: new Date().toISOString() };
  const laptop = await h.prisma.device.create({
    data: { userId: akash.id, name: "Akash's laptop", platform: "linux", appVersion: "cli-0.8.5", tokenId: key.id, lastSeenAt: new Date(), capabilities: { assistantTurns: 3, agents: [copilot] } },
  });
  const { node, room } = await createNode(akash, "assistant");
  await h.prisma.nodeAgent.update({ where: { id: node.id }, data: { provider: "copilot-cli", model: "gpt-6.1-sol" } });
  const failures: unknown[] = [];
  // The paired computer: the agent calls one of Ensemble's tools, then answers in a new session, after the owner went on in its app.
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${laptop.id}` || frame.event !== "assistant.turn") return;
    const id = String((frame.data as { id?: unknown }).id);
    setTimeout(
      () =>
        void (async () => {
          assert.equal((await key.inject({ method: "GET", url: `/api/devices/self/assistant-turns/${id}` })).statusCode, 200);
          const tool = await key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/tool`, payload: { name: "hub_list_tasks", input: {} } });
          assert.equal(tool.statusCode, 200, tool.body);
          const result = { text: "Nothing is due.", model: "gpt-6.1-sol-2026", tokensIn: 100, tokensOut: 2, costUsd: 0.4, resumed: false, restart: { reason: "gone", error: "No conversation found" }, outside: { app: "GitHub Copilot", turns: [{ prompt: "what is due?", answer: "Nothing." }], earlier: 0 } };
          assert.equal((await key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/done`, payload: { result } })).statusCode, 200);
        })().catch((error: unknown) => failures.push(error)),
      5,
    );
  });
  try {
    await say(akash, room.id, "what is due?");
  } finally {
    stop();
  }
  assert.deepEqual(failures, []);
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id }, include: { trace: true } });
  assert.equal(turn.outcome, "done");
  assert.deepEqual(turn.placement, { loop: "subscription-cli", inference: "owner-subscription", toolsAt: laptop.id, conversation: "agent-app" });
  const trace = turn.trace!;
  assert.deepEqual([trace.modelRequested, trace.modelSent, trace.modelReported, trace.provider], ["gpt-6.1-sol", "gpt-6.1-sol", "gpt-6.1-sol-2026", "copilot-cli"]);
  assert.deepEqual([trace.tokensIn, trace.tokensOut, trace.costUsd], [100, 2, null], "its plan pays: no cost is counted");
  assert.deepEqual((trace.calls as Array<{ name: string; state: string }>).map((call) => [call.name, call.state]), [["hub_list_tasks", "ok"]]);
  assert.deepEqual(trace.loop, { kind: "subscription", agent: "copilot-cli", computer: "Akash's laptop", computerId: laptop.id, session: { resumed: false, restart: "gone" }, outside: 1, calls: 1, ownTools: false }, "a computer before assistantTurns 5 ran it with Ensemble's tools only");
  assert.ok((trace.toolCount ?? 0) > 10 && trace.toolSchemaHash, "the tools its agent was given");
  assert.ok(!JSON.stringify(trace).includes("No conversation found"), "the agent's own words stay out");
});

type PlanSpec = { prompt: string; session?: { key: string; position?: number; resume?: string; history?: string } | null; tools?: Array<{ name: string }> };
type PlanAnswer = { tools?: Array<{ name: string; input: Record<string, unknown> }>; text: string; resumed?: boolean; before?: () => Promise<unknown> };
type PlanComputer = { laptop: { id: string }; key: Awaited<ReturnType<typeof h.asToken>> };

const COPILOT_AGENT = { id: "copilot-cli", via: "cli", version: "1.0.200", signedIn: true, models: [{ id: "gpt-6.1-sol", label: "GPT-6.1 Sol" }], typedModels: true };

/** A paired computer of `owner` with GitHub Copilot, on Ensemble that takes another message of a turn in its session (`assistantTurns` 6). */
async function pairComputer(owner: HttpUser, name: string, lastSeenAt = new Date()): Promise<PlanComputer> {
  const key = await h.asToken(owner, "device");
  const laptop = await h.prisma.device.create({ data: { userId: owner.id, name, platform: "linux", appVersion: "cli-0.9.0", tokenId: key.id, lastSeenAt, capabilities: { assistantTurns: 6, agents: [{ ...COPILOT_AGENT, checkedAt: new Date().toISOString() }] } } });
  return { laptop, key };
}

/** A node on its owner's GitHub Copilot plan, on one paired computer. */
async function onPlan(name: string) {
  const owner = await person(name);
  const { laptop, key } = await pairComputer(owner, `${name}'s laptop`);
  const { node, room } = await createNode(owner, "assistant");
  await h.prisma.nodeAgent.update({ where: { id: node.id }, data: { provider: "copilot-cli", model: "gpt-6.1-sol" } });
  return { owner, key, laptop, node, room };
}

/** The owner's agent on a computer: each run the web hands it (in order) calls the tools `answer` names, then answers. */
function agentOn(plan: PlanComputer, answer: (spec: PlanSpec, index: number) => PlanAnswer) {
  const specs: PlanSpec[] = [];
  const failures: unknown[] = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${plan.laptop.id}` || frame.event !== "assistant.turn") return;
    const id = String((frame.data as { id?: unknown }).id);
    setTimeout(
      () =>
        void (async () => {
          const spec = (json(await plan.key.inject({ method: "GET", url: `/api/devices/self/assistant-turns/${id}` })) as { spec: PlanSpec }).spec;
          specs.push(spec);
          const said = answer(spec, specs.length - 1);
          for (const tool of said.tools ?? []) assert.equal((await plan.key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/tool`, payload: tool })).statusCode, 200);
          await said.before?.();
          const result = { text: said.text, model: "gpt-6.1-sol", tokensIn: 10, tokensOut: 2, costUsd: null, resumed: said.resumed ?? specs.length > 1 };
          assert.equal((await plan.key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/done`, payload: { result } })).statusCode, 200);
        })().catch((error: unknown) => failures.push(error)),
      5,
    );
  });
  return { specs, failures, stop };
}

test("on its owner's plan, an agent that did the work and wrote nothing is asked once in the same session; still nothing, and the reply says what it did, never an error", async () => {
  const { REPLY_PROMPT } = await import("../assistant/empty-reply.js");
  const plan = await onPlan("Akash");
  let agent = agentOn(plan, (spec) => (spec.prompt === REPLY_PROMPT ? { text: "Added “Pay rent” to your tasks." } : { tools: [{ name: "hub_create_tasks", input: { tasks: [{ title: "Pay rent" }] } }], text: "", resumed: false }));
  try {
    await say(plan.owner, plan.room.id, "add a task to pay rent");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(agent.specs.length, 2, "the turn, then one more message in its session");
  assert.equal(agent.specs[1]!.prompt, REPLY_PROMPT);
  assert.equal(agent.specs[1]!.session?.key, agent.specs[0]!.session?.key, "the same native session");
  assert.equal(agent.specs[0]!.session?.position, 0);
  assert.deepEqual([agent.specs[1]!.session?.position, agent.specs[1]!.session?.resume, agent.specs[1]!.session?.history], [0, "only", ""], "at the turn's own place, only in the session that took it");
  let rows = await read(plan.owner, plan.room.id);
  assert.equal(rows.filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)?.body, "Added “Pay rent” to your tasks.");
  assert.ok(!rows.some((row) => row.kind === "error"), "no error in the chat");
  let turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, orderBy: { createdAt: "desc" }, include: { trace: true } });
  assert.equal(turn.outcome, "done");
  assert.deepEqual((turn.trace!.loop as { followUps?: string[] }).followUps, ["reply"]);
  assert.equal((turn.trace!.report as { emptyReply?: boolean }).emptyReply, undefined);

  // Asked again it still writes nothing: the reply is what its tools did, and the turn is done.
  agent = agentOn(plan, (spec) => (spec.prompt === REPLY_PROMPT ? { text: "" } : { tools: [{ name: "hub_create_tasks", input: { tasks: [{ title: "Water the plants" }] } }], text: "" }));
  try {
    await say(plan.owner, plan.room.id, "and one to water the plants");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(agent.specs.length, 2);
  rows = await read(plan.owner, plan.room.id);
  const reply = rows.filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
  assert.match(reply.body, /^Done: .*Water the plants/);
  assert.equal(reply.data.tools[0].name, "hub_create_tasks");
  assert.ok(!rows.some((row) => row.kind === "error"), "still no error in the chat");
  turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, orderBy: { createdAt: "desc" }, include: { trace: true } });
  assert.deepEqual([turn.status, turn.outcome, turn.error], ["done", "done", null]);
  const report = turn.trace!.report as Record<string, unknown>;
  assert.deepEqual([report.kind, report.outcome, report.emptyReply, report.verified], ["reply", "done", true, null]);
  assert.equal(agent.specs[0]!.session?.position, 2, "the first turn's message and reply are the session's: it goes on");
});

test("on its owner's plan, a crew step whose worker did the work and wrote nothing is never blocked as \"could not do its step\": its report counts, else it ends unverified", async () => {
  const { REPLY_PROMPT } = await import("../assistant/empty-reply.js");
  const owner = await person("Ines");
  const computer = await pairComputer(owner, "Ines's laptop");
  const ids: string[] = [];
  for (const template of ["manager", "feature-engineer"]) ids.push((await createNode(owner, template)).node.id);
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { provider: "copilot-cli", model: "gpt-6.1-sol" } });
  const made = await owner.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Home team", nodeIds: ids, leadNodeId: ids[0] } });
  assert.equal(made.statusCode, 201, made.body);
  const crew = json(made).room as { id: string };
  script = (turn) => {
    if (turn.slug === "manager" && /pay the rent|water the plants/.test(turn.transcript) && !turn.transcript.includes("nothing left to run")) {
      const title = turn.transcript.includes("pay the rent") ? "Pay the rent" : "Water the plants";
      return { calls: [crewPlan([{ to: "builder", brief: `Add a task “${title}” to the owner's board.`, kind: "build" }])], then: "Plan: @builder adds it." };
    }
    return { text: "Done." };
  };
  const stepOf = async (title: string) => {
    const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { userId: owner.id, steps: { some: { brief: { contains: title } } } }, include: { steps: true } });
    return mission.steps[0]!;
  };

  // It reports with node_step_report and writes nothing, also when asked again: the report is the result.
  let agent = agentOn(computer, (spec) =>
    spec.prompt === REPLY_PROMPT ? { text: "" } : { tools: [{ name: "hub_create_tasks", input: { tasks: [{ title: "Pay the rent" }] } }, { name: "node_step_report", input: { outcome: "done", summary: "Added “Pay the rent” to the board." } }], text: "", resumed: false },
  );
  try {
    await say(owner, crew.id, "@manager please pay the rent: get it on my board");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.ok(agent.specs.length >= 1, "the worker's step ran on the owner's computer");
  let step = await stepOf("Pay the rent");
  assert.deepEqual([step.status, step.result], ["done", "Added “Pay the rent” to the board."]);
  assert.ok(await h.prisma.task.findFirst({ where: { userId: owner.id, title: "Pay the rent" } }), "the work is done");

  // It does the work and never reports, and writes nothing each time: the step ends unverified, not blocked as a failure.
  let calls = 0;
  agent = agentOn(computer, (spec) => {
    if (spec.prompt === REPLY_PROMPT) return { text: "" };
    calls += 1;
    return calls === 1 ? { tools: [{ name: "hub_create_tasks", input: { tasks: [{ title: "Water the plants" }] } }], text: "", resumed: false } : { tools: [{ name: "hub_list_tasks", input: { query: "Water the plants" } }], text: "" };
  });
  try {
    await say(owner, crew.id, "@manager and water the plants: on my board too");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  step = await stepOf("Water the plants");
  assert.doesNotMatch(step.result ?? "", /could not do its step/);
  // The step's turn and its one nudge, each asked once more for a reply; its lead's re-plan turn left it, so it was tried once more (the same again).
  assert.equal(agent.specs.filter((spec) => spec.prompt === REPLY_PROMPT).length, 4, "the step's turn and its one nudge, each asked once more for a reply, twice");
  assert.deepEqual([step.status, step.outcome], ["blocked", "unverified"], "not verified: it never reported");
  assert.match(step.result ?? "", /^Not reported \(prose only\): Looked at: /, "what its tools did stands in for the words it never wrote");
  assert.ok(await h.prisma.task.findFirst({ where: { userId: owner.id, title: "Water the plants" } }), "the work is done");
  const rows = await read(owner, crew.id);
  assert.ok(!rows.some((row) => row.kind === "error"), "no error in the crew's room");
});

test("on its owner's plan, a tool the turn called through hub_use_tool is listed in the message that goes on in its session", async () => {
  const { REPLY_PROMPT } = await import("../assistant/empty-reply.js");
  const plan = await onPlan("Ama");
  const listed = (spec: PlanSpec) => (spec.tools ?? []).map((tool) => tool.name);
  const agent = agentOn(plan, (spec) =>
    spec.prompt === REPLY_PROMPT ? { text: "You have no routines yet." } : { tools: [{ name: "hub_use_tool", input: { name: "node_routines", input: { action: "list" } } }], text: "", resumed: false },
  );
  try {
    await say(plan.owner, plan.room.id, "anything new?");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(agent.specs.length, 2, "the turn, then the reply asked for in its session");
  assert.ok(!listed(agent.specs[0]!).includes("node_routines"), "left out of a turn its words did not call for");
  assert.ok(listed(agent.specs[1]!).includes("node_routines"), "called once, it is shown for the rest of the turn");
});

test("on its owner's plan, another message of a turn goes only to the computer that ran the turn: never to another one, and not at all once that one is gone", async () => {
  const { REPLY_PROMPT } = await import("../assistant/empty-reply.js");
  const plan = await onPlan("Kofi");
  const desktop = await pairComputer(plan.owner, "Kofi's desktop", new Date(Date.now() - 60_000));
  const lastSeen = (computer: PlanComputer, at: number) => h.prisma.device.update({ where: { id: computer.laptop.id }, data: { lastSeenAt: new Date(at) } });
  const other = agentOn(desktop, () => ({ text: "Wrong computer." }));
  const task = (title: string) => [{ name: "hub_create_tasks", input: { tasks: [{ title }] } }];
  try {
    // The turn runs on the laptop, seen last; before it ends the desktop is seen later, so a computer chosen again would be the desktop.
    let agent = agentOn(plan, (spec) => (spec.prompt === REPLY_PROMPT ? { text: "Added “Call the bank” to your tasks." } : { tools: task("Call the bank"), text: "", resumed: false, before: () => lastSeen(desktop, Date.now() + 1000) }));
    try {
      await say(plan.owner, plan.room.id, "add a task to call the bank");
    } finally {
      agent.stop();
    }
    assert.deepEqual([agent.failures, other.failures], [[], []]);
    assert.equal(other.specs.length, 0, "nothing went to the desktop");
    assert.equal(agent.specs.length, 2);
    assert.deepEqual([agent.specs[1]!.prompt, agent.specs[1]!.session?.key, agent.specs[1]!.session?.position, agent.specs[1]!.session?.resume], [REPLY_PROMPT, agent.specs[0]!.session?.key, 0, "only"]);
    let reply = (await read(plan.owner, plan.room.id)).filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
    assert.equal(reply.body, "Added “Call the bank” to your tasks.");

    // The laptop goes before its turn ends: the message is sent nowhere, and the reply says what the turn did.
    await lastSeen(desktop, Date.now() - 60_000);
    await lastSeen(plan, Date.now());
    agent = agentOn(plan, () => ({ tools: task("Water the plants"), text: "", before: () => lastSeen(plan, Date.now() - 10 * 60_000) }));
    try {
      await say(plan.owner, plan.room.id, "and one to water the plants");
    } finally {
      agent.stop();
    }
    assert.deepEqual([agent.failures, other.failures], [[], []]);
    assert.deepEqual([agent.specs.length, other.specs.length], [1, 0], "no second message, on any computer");
    const rows = await read(plan.owner, plan.room.id);
    reply = rows.filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
    assert.match(reply.body, /^Done: .*Water the plants/);
    assert.ok(!rows.some((row) => row.kind === "error"), "no error in the chat");
    const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, orderBy: { createdAt: "desc" }, include: { trace: true } });
    assert.deepEqual([turn.outcome, (turn.trace!.report as { emptyReply?: boolean }).emptyReply, (turn.trace!.loop as { followUps?: string[] }).followUps], ["done", true, undefined]);
  } finally {
    other.stop();
  }
});

test("on its owner's plan, a reply that says a screenshot is attached when none reached the chat goes back once; still false, the claim goes and a plain note says so", async () => {
  const plan = await onPlan("Mira");
  const agent = agentOn(plan, (spec, index) => (index === 0 ? { text: "Here is the screenshot of the status page." } : { text: spec.prompt.startsWith("You said the screenshot is attached") ? "Here's the screenshot." : "?" }));
  try {
    await say(plan.owner, plan.room.id, "send me a screenshot of the status page");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(agent.specs.length, 2, "one round to attach it or correct the reply");
  assert.equal(agent.specs[1]!.prompt, "You said the screenshot is attached, but nothing reached the chat. Attach it with the right tool, or correct your reply.");
  const reply = (await read(plan.owner, plan.room.id)).filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
  assert.equal(reply.body, "No screenshot was attached.");
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, include: { trace: true } });
  const report = turn.trace!.report as Record<string, unknown>;
  assert.deepEqual([report.outcome, report.falseClaims, report.artifacts], ["partial", 1, []]);
  assert.equal(turn.trace!.verification, null, "no checklist model in this test: the answer check is skipped on the owner's plan");
  assert.deepEqual((turn.trace!.loop as { followUps?: string[] }).followUps, ["claims"]);
});

test("on its owner's plan, a reply in Spanish that says a screenshot is attached when none reached the chat goes back once; still false, the claim goes and a note in Spanish says so", async () => {
  const plan = await onPlan("Lucía");
  const agent = agentOn(plan, (spec, index) => (index === 0 ? { text: "Aquí está la captura de pantalla de la página de estado." } : { text: spec.prompt.startsWith("You said the screenshot is attached") ? "Te he adjuntado la captura." : "?" }));
  try {
    await say(plan.owner, plan.room.id, "envíame una captura de pantalla de la página de estado");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(agent.specs.length, 2, "one round to attach it or correct the reply");
  assert.equal(agent.specs[1]!.prompt, "You said the screenshot is attached, but nothing reached the chat. Attach it with the right tool, or correct your reply.");
  const reply = (await read(plan.owner, plan.room.id)).filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
  assert.equal(reply.body, "No se adjuntó ninguna captura de pantalla.");
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, include: { trace: true } });
  const report = turn.trace!.report as Record<string, unknown>;
  assert.deepEqual([report.outcome, report.falseClaims], ["partial", 1]);
  assert.deepEqual((turn.trace!.loop as { followUps?: string[] }).followUps, ["claims"]);
});

test("on its owner's plan, a Spanish claim that a link to the saved file backs stands, with no second message", async () => {
  const plan = await onPlan("Mateo");
  const upload = await plan.owner.inject({
    method: "POST",
    url: "/api/documents",
    payload: { filename: "informe.md", mediaType: "text/markdown", dataBase64: Buffer.from("# Ventas de marzo\n\nCrecieron un 12 %.").toString("base64"), summarize: false },
  });
  assert.equal(upload.statusCode, 201, upload.body);
  const text = `He adjuntado el informe: [informe.md](ensemble://file/${json(upload).file.id as string}).`;
  const agent = agentOn(plan, () => ({ text }));
  try {
    await say(plan.owner, plan.room.id, "prepárame el informe de ventas de marzo");
  } finally {
    agent.stop();
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(agent.specs.length, 1, "nothing sent back");
  const reply = (await read(plan.owner, plan.room.id)).filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
  assert.equal(reply.body, text);
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, include: { trace: true } });
  assert.equal((turn.trace!.report as { falseClaims?: number }).falseClaims, undefined);
  assert.equal((turn.trace!.loop as { followUps?: string[] }).followUps, undefined);
});

test("on its owner's plan, the answer check runs after the turn when a checklist model is there: what is missing goes back to the same session, and its rounds are in the trace", async () => {
  const { CHECKLIST_PROMPT } = await import("./deliverables.js");
  process.env.ENSEMBLE_NODE_CHECKLIST_MODEL = "on";
  const plan = await onPlan("Ravi");
  script = (turn) => (turn.system === CHECKLIST_PROMPT ? { text: '{"checks":[{"kind":"screenshots","count":2}]}' } : { text: "ok" });
  const agent = agentOn(plan, (spec) => (spec.prompt.startsWith("Not done yet:") ? { text: "I could not take the screenshots: the browser on this computer is off." } : { text: "Here are the two pages." }));
  try {
    await say(plan.owner, plan.room.id, "send me 2 screenshots: example.com and example.org");
  } finally {
    agent.stop();
    process.env.ENSEMBLE_NODE_CHECKLIST_MODEL = "off";
    script = () => ({ text: "ok" });
  }
  assert.deepEqual(agent.failures, []);
  assert.equal(seen.filter((row) => row.system === CHECKLIST_PROMPT).length, 1, "one checklist call, to the fast model");
  assert.equal(agent.specs.length, 2);
  assert.match(agent.specs[1]!.prompt, /^Not done yet: 2 screenshots were asked for \(example\.com, example\.org\) and none will show with your reply\./);
  const reply = (await read(plan.owner, plan.room.id)).filter((row) => row.authorNodeId === plan.node.id && row.kind === "text").at(-1)!;
  assert.equal(reply.body, "I could not take the screenshots: the browser on this computer is off.");
  const turn = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: plan.node.id }, include: { trace: true } });
  const verification = turn.trace!.verification as { checks: string[]; rounds: Array<{ round: number; problems: string | null }>; passed: boolean };
  assert.deepEqual(verification.checks, ["screenshots"]);
  assert.deepEqual(verification.rounds.map((row) => [row.round, Boolean(row.problems)]), [[0, true], [1, false]], "sent back once, then it passed");
  assert.equal(verification.passed, true);
  assert.equal((turn.trace!.report as { verified?: boolean }).verified, true);
  assert.deepEqual((turn.trace!.loop as { followUps?: string[] }).followUps, ["check"]);
});

/** A paired computer that shares the "ensemble" folder and runs Claude Code and Codex, with Mira's default run profile on it. */
async function laptopFor(user: HttpUser, name: string) {
  const key = await h.asToken(user, "device");
  const laptop = await h.prisma.device.create({
    data: { userId: user.id, name, platform: "macos", tokenId: key.id, capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex"] }, lastSeenAt: new Date() },
  });
  await saveSettings(h.prisma, user.id, { runProfiles: [RunProfile.parse({ id: "careful", name: "Careful", engine: "claude-code", mode: "ask", delivery: "local", deviceId: laptop.id })], defaultRunProfileId: "careful" });
  return { laptop, key };
}

const startCall = (title: string, prompt: string) => ({ calls: [{ name: "node_session_start", arguments: { title, prompt, folder: "ensemble" } }], then: `Started: ${title}.` });
const sendCall = (session: string, prompt: string, delivery: string, title?: string) => ({ calls: [{ name: "node_session_send", arguments: { session, prompt, delivery, ...(title ? { title } : {}) } }], then: "On it." });
const working = (jobId: string) => h.prisma.workspaceJob.update({ where: { id: jobId }, data: { status: "running", claimedAt: new Date(), startedAt: new Date() } });
/** The owner's one-press card for a stuck plan step (docs/35 §6.4): approve tries again, discard finishes without it. */
async function decideStuck(user: HttpUser, roomId: string, decision: "approve" | "discard") {
  const card = (await read(user, roomId)).filter((row) => row.kind === "approval" && row.data.type === "plan_decision" && row.data.status === "pending").at(-1);
  assert.ok(card, "the owner has the card for the stuck step");
  const answered = await user.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision } });
  assert.equal(answered.statusCode, 200, answered.body);
  await settleTurns();
  return card;
}
const cardOf = async (user: HttpUser, roomId: string, jobId: string) => (await read(user, roomId)).find((row) => row.kind === "run" && row.data.jobId === jobId)!;

test("a node runs its owner's own coding agent in a session, off the board, and reports when it ends", async () => {
  const mira = await person("Mira");
  const { laptop } = await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "assistant");
  script = (turn) => (turn.transcript.includes("session run for") ? { text: "Fixed: the redirect works and the tests pass." } : startCall("Fix the login redirect", "Fix the login redirect in the ensemble folder and run the tests."));
  await say(mira, room.id, "fix the login redirect in ensemble");

  const offered = seen[0]!.tools;
  for (const name of ["node_sessions", "node_session_start", "node_session_send", "node_session_stop"]) assert.ok(offered.includes(name), `${name} is offered`);
  for (const name of ["hub_assign_to_agent", "hub_list_agent_sessions"]) assert.ok(!offered.includes(name), `${name} is replaced by the node's own session tools`);
  assert.match(seen[0]!.system, /The same line of work in the same repository or folder/);

  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id }, include: { task: true } });
  assert.equal(job.deviceId, laptop.id, "the owner's own agent runs on their paired computer");
  assert.equal(job.provider, "claude-code");
  assert.equal(job.folderLabel, "ensemble");
  assert.match(job.task.description, /run the tests/);
  assert.equal(job.task.sourceRef, `node:${node.id}`);
  const board = json(await mira.inject({ method: "GET", url: "/api/tasks" })).tasks as Array<{ id: string }>;
  assert.ok(!board.some((row) => row.id === job.taskId), "the run's own task stays off the board");
  const run = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: job.id } });
  assert.equal(run.sessionId, job.id, "a new session's id is its first run");
  assert.equal(run.direct, true);
  assert.match(run.prompt ?? "", /run the tests/);
  const messages = await read(mira, room.id);
  assert.ok(!messages.some((row) => row.kind === "approval"), "nothing waits when the owner asked for it");
  const card = messages.find((row) => row.kind === "run")!;
  assert.equal(card.data.sessionId, job.id);
  assert.equal(card.data.direct, true);
  assert.equal(card.data.taskId, undefined, "no link to a task that is not on the board");
  assert.equal(card.data.agent, "Claude Code");

  await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "succeeded", summary: "Fixed the redirect; tests pass.", startedAt: new Date(), finishedAt: new Date() } });
  await pollRuns(h.app);
  await settleTurns();
  assert.ok((await read(mira, room.id)).some((row) => row.authorNodeId === node.id && row.body === "Fixed: the redirect works and the tests pass."), "the node reports when the run ends");
  assert.match(seen.find((row) => row.transcript.includes("session run for"))!.transcript, /“Fix the login redirect” finished\. \(Its session.s id, for your tools only: /);
});

test("a message sending a session back to a task with an acceptance check tells the agent not to edit the check's files", async () => {
  const mira = await person("Mira");
  await laptopFor(mira, "Mira's laptop");
  const { room } = await createNode(mira, "assistant");
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Export the Q3 numbers", notes: "Write out.csv.\n\nAcceptance: AC-1 `node accept.js` passes in the export folder.", createdBy: "me" } });
  script = () => ({ calls: [{ name: "node_session_start", arguments: { title: "Export Q3", prompt: "Write out.csv, then run node accept.js.", folder: "ensemble", taskId: task.id } }], then: "Started." });
  await say(mira, room.id, "do the export task");
  const first = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id } });
  await h.prisma.workspaceJob.update({ where: { id: first.id }, data: { status: "succeeded", startedAt: new Date(), finishedAt: new Date() } });

  script = () => ({ calls: [{ name: "node_session_send", arguments: { session: first.id, prompt: "Ensemble's rerun of node accept.js failed. Fix what is needed so it passes on rerun.", delivery: "queue", title: "Fix the rerun", taskId: task.id } }], then: "Sent back." });
  await say(mira, room.id, "it failed on rerun, fix it");
  const repair = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id, id: { not: first.id } } });
  assert.match(repair.instructions, /^Ensemble's rerun of node accept\.js failed\. Fix what is needed so it passes on rerun\.\n\nDo not edit accept\.js or reset what the check keeps between runs: `node accept\.js` is this task's acceptance check, and a check the work changed does not count\. Fix the work, not the check\.$/);
});

test("a node queues, steers, replaces and stops work in its own session, and the computer gets only the change when steered", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "Mira's desktop");
  const { room } = await createNode(mira, "feature-engineer");
  script = () => startCall("Add the export button", "Add an export button to the reports page.");
  await say(mira, room.id, "add an export button");
  const first = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id } });
  await working(first.id);

  script = () => sendCall(first.id, "Then write the docs for it.", "queue", "Write the export docs");
  await say(mira, room.id, "after that, write the docs");
  const queued = await h.prisma.workspaceJob.findFirstOrThrow({ where: { continueFromJobId: first.id }, include: { task: true } });
  assert.equal(queued.status, "queued", "it waits for the run going on");
  assert.equal(queued.task.title, "Write the export docs");
  assert.equal((await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: queued.id } })).sessionId, first.id);

  script = () => sendCall(first.id, "Export CSV, not JSON.", "steer");
  await say(mira, room.id, "make it CSV, not JSON");
  const steer = (await h.prisma.workspaceJob.findMany({ where: { userId: mira.id } })).find((row) => (row.context as { steer?: unknown } | null)?.steer)!;
  assert.ok(steer, "a steer is its own run");
  assert.equal(steer.continueFromJobId, first.id, "it continues the run it interrupts");
  assert.equal(steer.taskId, first.taskId, "the same task goes on");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } })).continueFromJobId, steer.id, "what was queued moves behind the update");
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: first.id } })).cancelRequestedAt, "the computer is asked to stop the run");
  assert.equal((await cardOf(mira, room.id, first.id)).data.quiet, "steered");
  assert.equal((await cardOf(mira, room.id, steer.id)).body, "Update: Add the export button");

  const jobsBefore = await h.prisma.workspaceJob.count({ where: { userId: mira.id } });
  script = () => sendCall(first.id, "Add a header row too.", "steer");
  await say(mira, room.id, "and a header row");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), jobsBefore, "a second change while the first waits joins it");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } })).continueFromJobId, steer.id, "what was queued stays behind the changes");

  await h.prisma.workspaceJob.update({ where: { id: first.id }, data: { status: "cancelled", finishedAt: new Date() } });
  const claim = await key.inject({ method: "POST", url: "/api/devices/self/claim" });
  assert.equal(claim.statusCode, 200, claim.body);
  const spec = (json(claim).job ?? json(claim)) as { id: string; continueFromJobId: string; steer?: { update: string } };
  assert.equal(spec.id, steer.id, "the update runs before what was queued");
  assert.equal(spec.continueFromJobId, first.id);
  assert.deepEqual(spec.steer, { update: "Export CSV, not JSON.\n\nAlso: Add a header row too." });
  await pollRuns(h.app);
  await settleTurns();
  assert.ok(!seen.some((row) => row.transcript.includes("session run for “Add the export button”")), "a steered run does not wake the node");

  script = () => sendCall(first.id, "Then deploy it.", "queue", "Deploy");
  await say(mira, room.id, "then deploy it");
  const deploy = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id, task: { title: "Deploy" } } });
  assert.equal(deploy.continueFromJobId, queued.id, "a queued message follows the end of the chain, not the newest run");

  const device = await h.prisma.device.findFirstOrThrow({ where: { userId: mira.id } });
  await h.prisma.device.update({ where: { id: device.id }, data: { capabilities: { folders: ["ensemble"], engines: ["codex"] } } });
  script = () => sendCall(first.id, "Drop that; make the export a PDF.", "replace", "PDF export");
  await say(mira, room.id, "scrap that, do a PDF export instead");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } })).status, "queued", "a replacement that cannot start stops nothing");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: steer.id } })).cancelRequestedAt, null);
  await h.prisma.device.update({ where: { id: device.id }, data: { capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex"] } } });

  script = () => sendCall(first.id, "Drop that; make the export a PDF.", "replace", "PDF export");
  await say(mira, room.id, "scrap that, do a PDF export instead");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } })).status, "cancelled", "replace drops what was queued");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: deploy.id } })).status, "cancelled");
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: steer.id } })).cancelRequestedAt, "and stops the run going on");
  const replacement = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id, task: { title: "PDF export" } } });
  assert.equal(replacement.continueFromJobId, steer.id, "the session goes on from the last run that ran");
  assert.equal((await cardOf(mira, room.id, queued.id)).data.quiet, "replaced");

  script = () => ({ calls: [{ name: "node_session_stop", arguments: { session: first.id } }], then: "Stopped." });
  await say(mira, room.id, "stop");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: replacement.id } })).status, "cancelled");
  assert.equal((await cardOf(mira, room.id, replacement.id)).data.quiet, "stopped");
});

test("one node never sees or touches another node's session; a session from elsewhere is free until a node continues it", async () => {
  const mira = await person("Mira");
  const { laptop } = await laptopFor(mira, "Mira's laptop");
  const { node: builder, room: builderDm } = await createNode(mira, "feature-engineer");
  const { node: tester, room: testerDm } = await createNode(mira, "tester");
  script = (turn) => (turn.slug === builder.slug ? startCall("Build the importer", "Build the CSV importer.") : { text: "ok" });
  await say(mira, builderDm.id, "build the importer");
  const owned = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id } });
  const elsewhereTask = await h.prisma.task.create({ data: { userId: mira.id, title: "Bump the version", createdBy: "me" } });
  const elsewhere = await h.prisma.workspaceJob.create({
    data: { userId: mira.id, taskId: elsewhereTask.id, kind: "code", provider: "codex", model: "default", executionMode: "sandbox", deviceId: laptop.id, folderLabel: "ensemble", status: "succeeded", startedAt: new Date(), finishedAt: new Date(), summary: "Bumped the version to 1.2." },
  });

  const { sessionsForNode } = await import("./sessions.js");
  const forTester = await sessionsForNode(h.prisma, { id: tester.id, userId: mira.id });
  assert.ok(!forTester.some((row) => row.id === owned.id), "another node's session never shows");
  assert.equal(forTester.find((row) => row.id === elsewhere.id)?.yours, false, "a session started elsewhere shows as nobody's");
  assert.equal((await sessionsForNode(h.prisma, { id: builder.id, userId: mira.id })).find((row) => row.id === owned.id)?.yours, true);

  // A long session: the tester cannot get in through a run deep in it either.
  let deep = owned;
  for (let step = 0; step < 8; step += 1) {
    deep = await h.prisma.workspaceJob.create({
      data: { userId: mira.id, taskId: owned.taskId, kind: "code", provider: owned.provider, model: "default", executionMode: "sandbox", deviceId: laptop.id, status: "succeeded", continueFromJobId: deep.id, startedAt: new Date(), finishedAt: new Date() },
    });
  }
  const before = await h.prisma.workspaceJob.count({ where: { userId: mira.id } });
  for (const target of [owned.id, deep.id]) {
    script = (turn) => (turn.slug === tester.slug ? sendCall(target, "Test the importer.", "queue", "Test the importer") : { text: "ok" });
    await say(mira, testerDm.id, "test what the builder made in its session");
  }
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), before, "the builder's session is refused to the tester, by any of its runs");

  script = (turn) => (turn.slug === tester.slug ? sendCall(elsewhere.id, "Also update the changelog.", "queue", "Update the changelog") : { text: "ok" });
  await say(mira, testerDm.id, "continue the session that bumped the version");
  const continued = await h.prisma.workspaceJob.findFirstOrThrow({ where: { continueFromJobId: elsewhere.id } });
  assert.equal(continued.provider, "codex", "the session keeps its own agent");
  assert.equal((await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: continued.id } })).nodeId, tester.id);
  assert.ok(!(await sessionsForNode(h.prisma, { id: builder.id, userId: mira.id })).some((row) => row.id === elsewhere.id), "once a node continues it, it is that node's");
});

test("pausing a node stops everything it is doing and says what, without a model; only its owner's message wakes it", async () => {
  const mira = await person("Mira");
  await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "assistant");
  const { node: other } = await createNode(mira, "tester");
  script = () => startCall("Refactor the parser", "Refactor the parser.");
  await say(mira, room.id, "refactor the parser");
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id } });
  await working(job.id);
  const calls = seen.length;

  const paused = await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { status: "paused" } });
  assert.equal(paused.statusCode, 200, paused.body);
  assert.equal(seen.length, calls, "pausing calls no model");
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: job.id } })).cancelRequestedAt, "its run on the computer is stopped");
  assert.equal((await cardOf(mira, room.id, job.id)).data.quiet, "paused");
  const notice = (await read(mira, room.id)).filter((row) => row.authorNodeId === node.id && row.kind === "text").at(-1)!;
  assert.match(notice.body, /^Paused, as you asked\./);
  assert.match(notice.body, /“Refactor the parser” \(Claude Code on Mira's laptop\)/);

  const { postMessage } = await import("./store.js");
  const { dispatchMessage } = await import("./queue.js");
  await h.prisma.nodeRoomMember.create({ data: { roomId: room.id, userId: mira.id, nodeId: other.id, handle: other.slug } });
  const { message } = await postMessage(h.prisma, { roomId: room.id, userId: mira.id, authorKind: "node", authorNodeId: other.id, body: `@${node.slug} are you there?`, mentions: [{ kind: "node", id: node.id }] });
  await dispatchMessage(h.app, message);
  await settleTurns();
  assert.equal(seen.length, calls, "another node's message does not wake a paused node");
  assert.equal((await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: node.id } })).status, "paused");

  const crew = await mira.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Parser crew", nodeIds: [node.id, other.id], leadNodeId: node.id } });
  assert.equal(crew.statusCode, 201, crew.body);
  script = (turn) => ({ text: turn.slug === other.slug ? "I can take it." : "unexpected" });
  await say(mira, json(crew).room.id, "who can look at the parser?");
  assert.equal((await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: node.id } })).status, "paused", "a message not addressed to it does not wake a paused lead");
  assert.ok(!seen.some((row) => row.slug === node.slug && seen.indexOf(row) >= calls), "the paused node did not take a turn");

  script = () => ({ text: "I'm back. Want me to pick the parser up again?" });
  await say(mira, room.id, "are you there?");
  assert.equal((await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: node.id } })).status, "active", "the owner's message resumes it");
  assert.ok((await read(mira, room.id)).some((row) => row.body === "I'm back. Want me to pick the parser up again?"));

  await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { status: "paused" } });
  const quietNotice = (await read(mira, room.id)).filter((row) => row.authorNodeId === node.id && row.kind === "text").at(-1)!;
  assert.equal(quietNotice.body, "Paused, as you asked. Send me a message when you need me again.", "with nothing running it only says it paused");
});

test("with Ask me first, work on the computer waits for the owner's card, which is in Needs me on Node, the CLI and the Hub's", async () => {
  const mira = await person("Mira");
  const ben = await person("Ben");
  await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "assistant");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { computerWork: "ask" } } })).statusCode, 200);
  script = (turn) => (turn.transcript.includes("Your owner approved") ? { text: "(no reply)" } : startCall("Update the README", "Update the README for the new release."));
  await say(mira, room.id, "update the readme");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), 0, "nothing starts before approval");
  assert.match(seen[0]!.system, /check with them first/);

  const cards = json(await mira.inject({ method: "GET", url: "/api/node/activity" })).approvals as Array<{ id: string; roomId: string; data: { type: string } }>;
  assert.equal(cards.length, 1);
  assert.equal(cards[0]!.data.type, "session");
  assert.equal(cards[0]!.roomId, room.id);
  // The node's own request (to start work), asked with its chat not open: the Hub lists and counts it, linking to the card.
  const hub = json(await mira.inject({ method: "GET", url: "/api/node/approvals" })).approvals as Array<{ id: string; url: string | null; origin: unknown }>;
  assert.deepEqual(hub.map((row) => row.id), [cards[0]!.id]);
  assert.equal(hub[0]!.url, null, "no Node site in this suite: no link");
  assert.equal(hub[0]!.origin, null, "a node's own card is no run's");
  assert.equal(json(await mira.inject({ method: "GET", url: "/api/shell" })).nodeApprovals, 1);
  const bridge = await h.asToken(mira, "bridge");
  const overview = json(await bridge.inject({ method: "GET", url: "/api/bridge/node" }));
  assert.equal(overview.approvals[0].node.slug, node.slug, "the CLI lists it with its node");
  assert.equal(overview.approvals[0].room, "Assistant");

  assert.equal((await ben.inject({ method: "POST", url: `/api/node/approvals/${cards[0]!.id}`, payload: { decision: "approve" } })).statusCode, 404);
  const approved = await mira.inject({ method: "POST", url: `/api/node/approvals/${cards[0]!.id}`, payload: { decision: "approve" } });
  assert.equal(approved.statusCode, 200, approved.body);
  assert.equal(json(approved).message.data.status, "applied");
  await settleTurns();
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id } });
  assert.ok((await read(mira, room.id)).some((row) => row.kind === "run" && row.data.jobId === job.id), "the run card follows the approved run");
  assert.equal(json(await mira.inject({ method: "GET", url: "/api/shell" })).nodeApprovals, 0);

  // Where other people read along, even the owner's own request is room-bound: it never reaches the computer (rooms v2).
  await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { computerWork: "auto" } } });
  const { node: bensNode } = await createNode(ben, "assistant");
  const made = json(await mira.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Release room", nodeIds: [node.id], invite: [ben.email] } })).room as { id: string };
  const invite = json(await ben.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/invites/${invite.id}/accept`, payload: { nodeIds: [bensNode.id] } })).statusCode, 201);
  const jobs = await h.prisma.workspaceJob.count({ where: { userId: mira.id } });
  seen.length = 0;
  script = (turn) => (turn.slug === node.slug ? startCall("Tag the release", "Tag the release.") : { text: "(no reply)" });
  await say(mira, made.id, `@${node.slug} tag the release`);
  const turn = seen.find((row) => row.slug === node.slug)!;
  assert.ok(["node_session_start", "node_session_send", "node_sessions", "node_session_stop"].every((name) => !turn.tools.includes(name)), "a room-bound turn has no session tools");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), jobs, "nothing starts in a thread others read");
  assert.ok(!(await read(mira, made.id)).some((row) => row.kind === "approval" && row.data.type === "session"), "and nothing waits to start: work is asked for in My crew");
});

test("a node's handle and name change everywhere it is, and stay unique", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira, "assistant");
  await createNode(mira, "tester");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { slug: "tester" } })).statusCode, 409);
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { slug: "everyone" } })).statusCode, 400);
  const changed = await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { slug: "helper", name: "Helper" } });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(json(changed).node.slug, "helper");
  const dm = json(await mira.inject({ method: "GET", url: `/api/node/rooms/${room.id}` })).room;
  assert.equal(dm.title, "Helper", "a DM is named after its node");
  assert.equal(dm.members.find((row: { kind: string }) => row.kind === "node").handle, "helper");
});

test("a node's permission mode is stored with its other settings, so the web and the phone show the same; an unknown mode is refused", async () => {
  const mira = await person("Mira");
  const { node } = await createNode(mira, "assistant");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { computerWork: "ask" } } })).statusCode, 200);
  const saved = await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { permissionMode: "ask" } } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(json(saved).node.autonomy.permissionMode, "ask");
  assert.equal(json(saved).node.autonomy.computerWork, "ask", "other settings stay as they were");
  const nodes = json(await mira.inject({ method: "GET", url: "/api/node/bootstrap" })).nodes as Array<{ id: string; autonomy: { permissionMode?: string } }>;
  assert.equal(nodes.find((row) => row.id === node.id)!.autonomy.permissionMode, "ask", "read back by every surface");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { permissionMode: "everything" } } })).statusCode, 400);
});

test("every change to a node tells the owner's open Node pages and phone at once (node.room), settings included", async () => {
  const mira = await person("Mira");
  const { node } = await createNode(mira, "assistant");
  const told: Array<{ channel: string; data: { nodeId?: string } }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (frame.event === "node.room") told.push({ channel: userId, data: frame.data as { nodeId?: string } });
  });
  try {
    const changes: Record<string, unknown>[] = [
      { effort: "high" },
      { autonomy: { permissionMode: "unattended" } },
      { autonomy: { computerWork: "ask" } },
      { charter: "Answer in one line." },
      { role: "researcher" },
      { status: "paused" },
    ];
    for (const payload of changes) {
      const before = told.length;
      const saved = await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload });
      assert.equal(saved.statusCode, 200, saved.body);
      assert.equal(told.length, before + 1, `one event for ${JSON.stringify(payload)}`);
      assert.deepEqual(told.at(-1), { channel: `node:${mira.id}`, data: { nodeId: node.id } }, "to the owner only, with no content");
    }
    const before = told.length;
    assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: {} })).statusCode, 200);
    assert.equal(told.length, before, "nothing changed, nothing sent");
  } finally {
    stop();
  }
});

test("a new node's handle, charter and look: a chosen handle is kept or refused, a template's only with its name, nothing from a template it was not made from", async () => {
  const { NODE_TEMPLATES, CREW_TEMPLATES } = await import("./templates.js");
  const { makeNode } = await import("./helpers.js");
  const { ToolBlockedError } = await import("../assistant/types.js");
  const ana = await person("Ana");
  const post = (payload: Record<string, unknown>) => ana.inject({ method: "POST", url: "/api/node/nodes", payload });

  const boot = json(await ana.inject({ method: "GET", url: "/api/node/bootstrap" })).templates;
  assert.deepEqual(boot.nodes.map((row: { id: string }) => row.id), ["assistant", "manager", "developer", "tester", "writer", "researcher", "research-writer", "designer", "devops", "analyst"], "retired templates are not offered");
  assert.deepEqual(Object.keys(boot.nodes[0]).sort(), ["avatar", "charter", "id", "name", "role", "slug", "summary"]);
  assert.deepEqual(boot.crews.map((row: { nodes: string[]; lead: string }) => [row.nodes, row.lead]), [[["manager", "developer", "tester", "writer"], "manager"], [["manager", "researcher", "research-writer"], "manager"]]);

  // The owner's case: a template picked, then another name and role typed.
  const typed = json(await post({ templateId: "assistant", name: "TEST-E1", role: "TEST-E!", charter: "Watch the release." })).node;
  assert.deepEqual([typed.slug, typed.role, typed.charter], ["test-e1", "TEST-E!", "Watch the release."], "the handle follows the name, not the template");
  const assistant = json(await post({ templateId: "assistant" })).node;
  assert.equal(assistant.slug, "assistant", "a template's handle while it keeps the template's name");
  assert.equal(json(await post({ templateId: "assistant" })).node.slug, "assistant-2");

  const scratch = json(await post({ name: "Scout" })).node;
  assert.deepEqual([scratch.slug, scratch.role, scratch.charter, scratch.templateId], ["scout", "Assistant", "", null], "from scratch: no template's charter, the space's Assistant role");
  const other = json(await post({ name: "Second scout" })).node;
  assert.notDeepEqual(other.avatar, scratch.avatar, "each node from scratch gets its own look");

  const clash = await post({ name: "Watcher", slug: "assistant" });
  assert.equal(clash.statusCode, 409);
  assert.equal(json(clash).error, "Another of your nodes is already @assistant. Pick another handle.");
  assert.equal((await post({ name: "Watcher", slug: "everyone" })).statusCode, 400);
  const chosen = json(await post({ name: "Watcher", slug: "watch", avatar: { shape: "leaf", color: "#E8A3B5", eyes: "wide" } })).node;
  assert.deepEqual([chosen.slug, chosen.avatar], ["watch", { shape: "leaf", color: "#E8A3B5", eyes: "wide" }]);

  // An old client's retired template: the old name and handle, the replacement's charter.
  const builder = json(await post({ templateId: "feature-engineer" })).node;
  assert.deepEqual([builder.slug, builder.templateId, builder.charter], ["builder", "developer", NODE_TEMPLATES.find((row) => row.id === "developer")!.charter]);

  // A crew as the website makes it from a crew template.
  const team = CREW_TEMPLATES.find((row) => row.id === "software-team")!;
  const ids: string[] = [];
  for (const id of team.nodes) ids.push(json(await post({ templateId: id })).node.id);
  const crew = json(await ana.inject({ method: "POST", url: "/api/node/crews", payload: { title: team.title, nodeIds: ids } })).room;
  assert.deepEqual(crew.members.filter((row: { kind: string }) => row.kind === "node").map((row: { handle: string }) => row.handle), ["manager", "developer", "tester", "writer"]);
  assert.deepEqual(crew.leadNodeIds, [ids[0]], "the manager leads");

  // node_create: a handle the node proposes is refused when taken; one from the name gets a number.
  const by = { userId: ana.id, provider: null, model: null };
  await assert.rejects(makeNode(h.prisma, by, { name: "Release watcher", slug: "watch", role: "researcher", charter: "Track releases." }), (error: unknown) => error instanceof ToolBlockedError && /already has a node @watch/.test(error.message));
  assert.equal((await makeNode(h.prisma, by, { name: "Researcher", role: "researcher", charter: "Dig.", templateId: "researcher" })).slug, "researcher");
  assert.equal((await makeNode(h.prisma, by, { name: "Watch", role: "researcher", charter: "Track releases." })).slug, "watch-2");
});

test("in a room, a node speaks for its owner only after approval, and private threads stay private", async () => {
  const mira = await person("Mira");
  const ben = await person("Ben");
  const { node: manager, room: dm } = await createNode(mira, "manager");
  const { node: bensNode } = await createNode(ben, "assistant");
  const made = await mira.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Launch", nodeIds: [manager.id], invite: [ben.email.toUpperCase(), "nobody@example.test"] } });
  assert.equal(made.statusCode, 201, made.body);
  const group = json(made).room as { id: string };
  assert.deepEqual(json(made).invited.map((row: { ok: boolean }) => row.ok), [true, false], "an email without an account is refused");
  const invite = json(await ben.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal(invite.room.id, group.id);
  const joined = await ben.inject({ method: "POST", url: `/api/node/invites/${invite.id}/accept`, payload: { nodeIds: [bensNode.id] } });
  assert.equal(joined.statusCode, 201, joined.body);

  const benRooms = json(await ben.inject({ method: "GET", url: "/api/node/bootstrap" })).rooms as Array<{ id: string; members: any[] }>;
  assert.ok(benRooms.some((row) => row.id === group.id) && !benRooms.some((row) => row.id === dm.id), "Ben sees the room, not Mira's DM");
  const managerSeenByBen = benRooms.find((row) => row.id === group.id)!.members.find((row) => row.kind === "node" && row.node.id === manager.id)!;
  assert.equal(managerSeenByBen.node.charter, undefined, "another person's node shows only its public face");
  assert.equal((await ben.inject({ method: "GET", url: `/api/node/rooms/${dm.id}/messages` })).statusCode, 404);
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/rooms/${dm.id}/messages`, payload: { body: "hi" } })).statusCode, 404);

  script = (turn) => {
    if (turn.transcript.includes("keep it under a day")) return { text: "Noted: under a day." };
    if (turn.system.includes("started by someone other than your owner")) return { text: "I'll take the login page." };
    return { text: "(no reply)" };
  };
  await say(ben, group.id, "@manager can someone own the login page?");
  assert.match(seen[0]!.system, /started by someone other than your owner/);
  assert.ok(!seen[0]!.tools.includes("node_session_start") && seen[0]!.tools.includes("node_peer_request"), "someone else's question is answered room-bound: work is only recorded for the owner");
  const draft = (await read(mira, group.id)).find((row) => row.kind === "approval")!;
  assert.equal(draft.data.type, "post");
  assert.equal(draft.body, "I'll take the login page.");
  assert.ok(!(await read(ben, group.id)).some((row) => row.kind === "approval"), "Ben never sees Mira's draft");
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/approvals/${draft.id}`, payload: { decision: "approve" } })).statusCode, 404);
  assert.equal((await ben.inject({ method: "GET", url: `/api/node/messages/${draft.id}` })).statusCode, 404);

  const posted = await mira.inject({ method: "POST", url: `/api/node/approvals/${draft.id}`, payload: { decision: "approve", body: "I'll take the login page (Mira's crew)." } });
  assert.equal(posted.statusCode, 200, posted.body);
  await settleTurns();
  assert.ok((await read(ben, group.id)).some((row) => row.authorNodeId === manager.id && row.body === "I'll take the login page (Mira's crew)."), "the approved words reach the room");

  seen.length = 0;
  await say(mira, group.id, "@manager keep it under a day", { private: true });
  assert.equal(seen.length, 1);
  const benView = await read(ben, group.id);
  assert.ok(!benView.some((row) => row.body.includes("under a day")), "a private message and its answer stay with Mira");
  assert.ok((await read(mira, group.id)).some((row) => row.authorNodeId === manager.id && row.body === "Noted: under a day." && row.private));

  seen.length = 0;
  await say(mira, group.id, "@manager what's the status?");
  assert.equal(seen.length, 1);
  assert.doesNotMatch(seen[0]!.transcript, /under a day/, "the shared thread never reads the private one");
  const member = await h.prisma.nodeRoomMember.findFirstOrThrow({ where: { roomId: group.id, nodeId: manager.id } });
  assert.ok(member.conversationId && member.privateConversationId && member.conversationId !== member.privateConversationId);
  const shared = await h.prisma.assistantMessage.findMany({ where: { conversationId: member.conversationId! } });
  assert.ok(!shared.some((row) => row.content.includes("under a day")), "nor does its history");

  assert.equal((await ben.inject({ method: "POST", url: `/api/node/rooms/${group.id}/nodes`, payload: { nodeId: manager.id } })).statusCode, 404, "nobody adds someone else's node");
  // Rooms v2: a message that names no node wakes nobody, however many leads could answer it.
  seen.length = 0;
  const turnsBefore = await h.prisma.nodeTurn.count({ where: { roomId: group.id } });
  await say(mira, group.id, "Who reviews the login page?");
  assert.equal(seen.length, 0, "no model turn");
  assert.equal(await h.prisma.nodeTurn.count({ where: { roomId: group.id } }), turnsBefore, "and no turn at all");
  assert.ok(!(await read(ben, group.id)).some((row) => row.kind === "approval"), "Ben's node drafts nothing");
});

test("a crew works through one plan: only the lead answers, steps run in order and silently, and the owner gets the plan and one report", async () => {
  const kofi = await person("Kofi");
  const { laptop } = await laptopFor(kofi, "Kofi's laptop");
  const ids: string[] = [];
  for (const template of ["manager", "feature-engineer", "feature-engineer", "tester", "docs-writer"]) ids.push((await createNode(kofi, template)).node.id);
  const made = await kofi.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Software team", nodeIds: ids, leadNodeId: ids[0] } });
  assert.equal(made.statusCode, 201, made.body);
  const crew = json(made).room as { id: string; members: Array<{ kind: string; handle: string }> };
  assert.deepEqual(crew.members.filter((row) => row.kind === "node").map((row) => row.handle), ["manager", "builder", "builder-2", "tester", "docs"]);

  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("divide the work")) {
      return {
        calls: [
          crewPlan([
            { to: "builder", brief: "Make custom boards match the default board, and let the page bar resize with a minimum width. Work in the ensemble folder.", kind: "build", run: { agent: "codex", model: "gpt-5.5-codex", effort: "Extra High", context: "long_context" } },
            { to: "builder-2", brief: "Expire Needs Me requests when their task ends.", kind: "build" },
            { to: "tester", brief: "Test all three changes.", after: ["builder", "builder-2"], kind: "verify" },
            { to: "docs", brief: "Update the docs for what changed.", after: ["tester"], kind: "write" },
          ]),
        ],
        then: "Plan: @builder and @builder-2 build, then @tester checks, then @docs. I'll report when it's done.",
      };
    }
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Done: boards, page bar and Needs Me expiry are in, tested, and documented." };
    if (turn.slug === "builder" && turn.transcript.includes("This run was for your plan step")) return reportCall("done", "Boards match the default board; the page bar resizes down to 200px. Tests pass.");
    if (turn.slug === "builder") return { ...startCall("Board parity and page bar", "Make custom boards match the default board and let the page bar resize."), then: "(no reply)" };
    if (turn.slug === "builder-2") return reportCall("done", "Needs Me requests now expire when their task ends.");
    if (turn.slug === "tester") return reportCall("pass", "All three changes pass.", { checks: [{ name: "boards, page bar and expiry", verdict: "pass" }] });
    if (turn.slug === "docs") return reportCall("done", "Docs updated.");
    return { text: "unexpected" };
  };
  const asked = await say(kofi, crew.id, "Now lets divide the work. @manager please co-ordinate. @builder you will work on boards and the page bar, @builder-2 on Needs Me expiry. Then @tester tests, and @docs updates the docs.");

  // Only the lead answered the owner; the builders started in parallel, nobody else woke.
  assert.equal(seen[0]!.slug, "manager");
  assert.ok(seen[0]!.tools.includes("node_plan") && seen[0]!.tools.includes("node_assign"), "a crew's lead plans and assigns");
  assert.ok(!seen[0]!.tools.includes("node_delegate") && !seen[0]!.tools.includes("node_session_start") && !seen[0]!.tools.includes("computer_run"), "and coordinates: its members do the work");
  assert.deepEqual(seen.slice(1).map((row) => row.slug).sort(), ["builder", "builder-2"], "the testers and docs wait for their turn in the plan");
  const builderTurn = seen.find((row) => row.slug === "builder")!;
  assert.match(builderTurn.transcript, /Your step in @manager's plan \(step 1 of 4, build\)/);
  assert.ok(!builderTurn.tools.includes("node_delegate") && !builderTurn.tools.includes("node_post"), "a step's node hands nothing on and posts nothing");
  assert.ok(builderTurn.tools.includes("node_step_blocked"));
  const plan = (await read(kofi, crew.id)).find((row) => row.kind === "plan")!;
  assert.equal(plan.body, "Plan: @builder and @builder-2 build, then @tester checks, then @docs. I'll report when it's done.", "the lead's reply opens the plan");
  assert.deepEqual(plan.data.steps.map((row: { handle: string; status: string }) => [row.handle, row.status]), [["builder", "working"], ["builder-2", "done"], ["tester", "waiting"], ["docs", "waiting"]]);

  // The builder's run ends; then the tester, then docs, then the lead reports once.
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: kofi.id, deviceId: laptop.id } });
  assert.deepEqual([job.provider, job.model, job.reasoningEffort, (job.context as { contextTier?: string }).contextTier], ["codex", "gpt-5.5-codex", "xhigh", "long_context"], "the step's run goes as the owner asked the lead");
  const runCard = (await read(kofi, crew.id)).find((row) => row.kind === "run")!;
  assert.equal(runCard.data.plan.id, plan.id, "the step's run card belongs inside the plan card");
  await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "succeeded", summary: "Boards and page bar done.", finishedAt: new Date() } });
  seen.length = 0;
  await pollRuns(h.app);
  await settleTurns();
  assert.deepEqual(seen.map((row) => row.slug), ["builder", "tester", "docs", "manager"], "in the plan's order, one turn each");
  assert.match(seen.find((row) => row.slug === "tester")!.transcript, /Done before yours:[\s\S]*@builder \(build, done\): Boards match[\s\S]*@builder-2 \(build, done\): Needs Me requests/);
  const report = seen.find((row) => row.slug === "manager")!;
  assert.match(report.transcript, /nothing left to run[\s\S]*@docs \(write, done\): Docs updated\./);

  const after = (await read(kofi, crew.id)).filter((row) => row.id !== asked.id && !row.planId);
  assert.deepEqual(after.map((row) => row.kind), ["plan", "text"], "the owner sees the plan card and one report, nothing else");
  assert.equal(after[1]!.body, "Done: boards, page bar and Needs Me expiry are in, tested, and documented.");
  const final = after[0]!;
  assert.equal(final.data.status, "succeeded");
  assert.ok(final.data.steps.every((row: { status: string }) => row.status === "done"));
  const rooms = json(await kofi.inject({ method: "GET", url: "/api/node/rooms" })).rooms as Array<{ id: string; unread: number }>;
  assert.equal(rooms.find((row) => row.id === crew.id)!.unread, 2, "cards inside the plan are not unread messages");
});

test("stopping a crew stops its plan and the runs its steps started; a step whose runs keep failing reports instead of retrying", async () => {
  const kofi = await person("Kofi");
  await laptopFor(kofi, "Kofi's laptop");
  const ids: string[] = [];
  for (const template of ["manager", "feature-engineer", "tester"]) ids.push((await createNode(kofi, template)).node.id);
  const crew = json(await kofi.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Team", nodeIds: ids, leadNodeId: ids[0] } })).room as { id: string };
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("build it")) {
      return { calls: [crewPlan([{ to: "builder", brief: "Build it.", kind: "build" }, { to: "tester", brief: "Test it.", after: ["builder"], kind: "verify" }])], then: "On it." };
    }
    if (turn.slug === "builder") return { ...startCall("Build it", "Build it."), then: "(no reply)" };
    return { text: "unexpected" };
  };
  await say(kofi, crew.id, "@builder build it and @tester test it");
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: kofi.id } });
  await working(job.id);
  const stopped = await kofi.inject({ method: "POST", url: `/api/node/rooms/${crew.id}/stop`, payload: {} });
  assert.equal(stopped.statusCode, 200, stopped.body);
  await settleTurns();
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: job.id } })).cancelRequestedAt, "the step's run is stopped");
  const plan = (await read(kofi, crew.id)).find((row) => row.kind === "plan")!;
  assert.equal(plan.data.status, "stopped");
  assert.deepEqual(plan.data.steps.map((row: { status: string }) => row.status), ["stopped", "stopped"]);
  await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "cancelled", finishedAt: new Date() } });
  seen.length = 0;
  await pollRuns(h.app);
  await settleTurns();
  assert.deepEqual(seen.map((row) => row.slug), [], "nobody reports a stopped plan");

  // A step whose runs keep failing: after the cap (config: plans.maxStepFailures) the session tools refuse and the node reports.
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ plans: { maxStepFailures: 4 } });
  resetHeuristicsCache();
  try {
    script = (turn) => {
      if (turn.slug === "manager" && turn.transcript.includes("your re-plan turn")) return { text: "(no reply)" };
      if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "The build kept failing; it needs you." };
      if (turn.slug === "manager" && turn.transcript.includes("try it again")) return { calls: [crewPlan([{ to: "builder", brief: "Build it again.", kind: "build" }])], then: "Planned." };
      if (turn.slug === "builder") return { ...startCall("Build it again", "Build it again."), then: "(no reply)" };
      return { text: "unexpected" };
    };
    await say(kofi, crew.id, "try it again");
    for (let round = 0; round < 6; round += 1) {
      const open = await h.prisma.workspaceJob.findMany({ where: { userId: kofi.id, status: "queued" } });
      if (!open.length) break;
      await h.prisma.workspaceJob.updateMany({ where: { id: { in: open.map((row) => row.id) } }, data: { status: "failed", error: "The model refused.", finishedAt: new Date() } });
      await pollRuns(h.app);
      await settleTurns();
    }
    const second = (await read(kofi, crew.id)).filter((row) => row.kind === "plan").at(-1)!;
    assert.equal(second.data.steps[0].status, "blocked");
    assert.equal(second.data.steps.length, 1);
    assert.equal(await h.prisma.nodeRun.count({ where: { planId: second.id } }), 4, "a step stops after the configured four failed runs");
    // Stuck: its lead had its re-plan turn; the owner finishes without it on the card, and the lead reports.
    await decideStuck(kofi, crew.id, "discard");
    assert.ok((await read(kofi, crew.id)).some((row) => row.body === "The build kept failing; it needs you."));
  } finally {
    delete process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG;
    resetHeuristicsCache();
  }
});

test("the CLI's Node tab reads a bridge overview; Node routes refuse narrow keys; deleting a node removes its DM", async () => {
  const dana = await person("Dana");
  const { node, room } = await createNode(dana, "researcher");
  const bridge = await h.asToken(dana, "bridge");
  const overview = await bridge.inject({ method: "GET", url: "/api/bridge/node" });
  assert.equal(overview.statusCode, 200, overview.body);
  assert.deepEqual(json(overview).nodes.map((row: { slug: string }) => row.slug), ["researcher"]);
  assert.equal(json(overview).rooms[0].id, room.id);
  assert.equal((await bridge.inject({ method: "GET", url: "/api/node/bootstrap" })).statusCode, 403);
  assert.equal((await bridge.inject({ method: "POST", url: `/api/node/rooms/${room.id}/messages`, payload: { body: "hi" } })).statusCode, 403);

  assert.equal((await dana.inject({ method: "DELETE", url: `/api/node/nodes/${node.id}` })).statusCode, 204);
  assert.equal(await h.prisma.nodeRoom.count({ where: { id: room.id } }), 0);
  assert.equal((await dana.inject({ method: "GET", url: `/api/node/rooms/${room.id}` })).statusCode, 404);
});

test("requests to join a room: accept with 1–3 nodes and one lead, declines block a new request for 30 days, and the room keeps its limits", async () => {
  const ama = await person("Ama");
  const ola = await person("Ola");
  const { node: amaNode } = await createNode(ama, "manager");
  const olaNodes: string[] = [];
  for (const template of ["assistant", "feature-engineer", "tester", "docs-writer"]) olaNodes.push((await createNode(ola, template)).node.id);
  const room = json(await ama.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Studio", nodeIds: [amaNode.id] } })).room as { id: string };
  await say(ama, room.id, "before Ola joins");

  const ask = () => ama.inject({ method: "POST", url: `/api/node/rooms/${room.id}/invites`, payload: { email: ola.email } });
  assert.equal((await ask()).statusCode, 201);
  assert.equal((await ask()).statusCode, 409, "one open request per person");
  assert.equal((await ola.inject({ method: "POST", url: `/api/node/rooms/${room.id}/invites`, payload: { email: ama.email } })).statusCode, 404, "only people in the room reach it");
  const first = json(await ola.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal((await ola.inject({ method: "POST", url: `/api/node/invites/${first.id}/decline` })).statusCode, 204);
  const blocked = await ask();
  assert.equal(blocked.statusCode, 409);
  assert.match(json(blocked).error, /declined on .+ You can ask again after/);
  const view = json(await ama.inject({ method: "GET", url: `/api/node/rooms/${room.id}` })).room;
  assert.equal(view.invites[0].status, "declined");
  assert.ok(view.invites[0].askAgainAfter, "the person who asked sees the decline and when they may ask again");
  assert.ok((await read(ama, room.id)).some((row) => row.body === "Ola declined to join." && row.private));

  await h.prisma.nodeRoomInvite.updateMany({ where: { roomId: room.id }, data: { respondedAt: new Date(Date.now() - 31 * 86_400_000) } });
  assert.equal((await ask()).statusCode, 201, "after 30 days they may be asked again");
  const second = json(await ola.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal((await ola.inject({ method: "POST", url: `/api/node/invites/${second.id}/accept`, payload: { nodeIds: olaNodes } })).statusCode, 400, "at most three nodes");
  assert.equal((await ola.inject({ method: "POST", url: `/api/node/invites/${second.id}/accept`, payload: { nodeIds: [] } })).statusCode, 400, "at least one node");
  const accepted = await ola.inject({ method: "POST", url: `/api/node/invites/${second.id}/accept`, payload: { nodeIds: olaNodes.slice(0, 2), leadNodeId: olaNodes[1] } });
  assert.equal(accepted.statusCode, 201, accepted.body);
  const leads = (json(accepted).room.members as any[]).filter((row) => row.kind === "node" && row.accountId === ola.id);
  assert.deepEqual(leads.map((row) => row.lead), [false, true], "one lead per person");
  assert.equal((await ola.inject({ method: "POST", url: `/api/node/invites/${second.id}/accept`, payload: { nodeIds: [olaNodes[0]] } })).statusCode, 409, "an answered request stays answered");

  const olaReads = await read(ola, room.id);
  assert.ok(!olaReads.some((row) => row.body === "before Ola joins"), "a person reads only what was said after they joined");
  assert.ok(olaReads.some((row) => /Ola joined with @/.test(row.body)));
  assert.ok(!olaReads.some((row) => row.body === "Ola declined to join."));

  assert.equal((await ola.inject({ method: "POST", url: `/api/node/rooms/${room.id}/nodes`, payload: { nodeId: olaNodes[2] } })).statusCode, 201);
  assert.equal((await ola.inject({ method: "POST", url: `/api/node/rooms/${room.id}/nodes`, payload: { nodeId: olaNodes[3] } })).statusCode, 409, "three nodes per person");
  const mine = (json(await ola.inject({ method: "GET", url: `/api/node/rooms/${room.id}` })).room.members as any[]).filter((row) => row.kind === "node" && row.accountId === ola.id);
  for (const member of mine.slice(1)) assert.equal((await ola.inject({ method: "DELETE", url: `/api/node/rooms/${room.id}/members/${member.id}` })).statusCode, 204);
  assert.equal((await ola.inject({ method: "DELETE", url: `/api/node/rooms/${room.id}/members/${mine[0].id}` })).statusCode, 400, "keep at least one node, or leave");
  const left = (json(await ola.inject({ method: "GET", url: `/api/node/rooms/${room.id}` })).room.members as any[]).filter((row) => row.kind === "node" && row.accountId === ola.id);
  assert.deepEqual(left.map((row) => row.lead), [true], "the remaining node becomes the lead");

  const others = await Promise.all(Array.from({ length: 4 }, (_, index) => person(`Guest ${index}`)));
  const answers = [];
  for (const guest of others) answers.push((await ama.inject({ method: "POST", url: `/api/node/rooms/${room.id}/invites`, payload: { email: guest.email } })).statusCode);
  assert.deepEqual(answers, [201, 201, 201, 409], "five people, counting open requests");
  assert.equal((await ama.inject({ method: "DELETE", url: `/api/node/rooms/${room.id}` })).statusCode, 204);
  assert.equal(json(await others[0]!.inject({ method: "GET", url: "/api/node/invites" })).invites.length, 0, "deleting a room withdraws its requests");
});

test("node and crew names are unique per account; crews are made from the nodes a person picks", async () => {
  const lea = await person("Lea");
  const scout = await lea.inject({ method: "POST", url: "/api/node/nodes", payload: { name: "Scout" } });
  assert.equal(scout.statusCode, 201, scout.body);
  assert.equal((await lea.inject({ method: "POST", url: "/api/node/nodes", payload: { name: "scout" } })).statusCode, 409);
  const first = await createNode(lea, "researcher");
  const again = json(await lea.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId: "researcher" } })).node;
  assert.equal(again.name, "Researcher 2", "a template's name is numbered, never repeated");
  assert.equal((await lea.inject({ method: "PATCH", url: `/api/node/nodes/${again.id}`, payload: { name: "SCOUT" } })).statusCode, 409);
  const crew = await lea.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Desk", nodeIds: [first.node.id, again.id] } });
  assert.equal(crew.statusCode, 201, crew.body);
  assert.equal((await lea.inject({ method: "POST", url: "/api/node/crews", payload: { title: "desk", nodeIds: [first.node.id] } })).statusCode, 409);
  const other = json(await lea.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Desk two", nodeIds: [first.node.id] } })).room;
  assert.equal((await lea.inject({ method: "PATCH", url: `/api/node/rooms/${other.id}`, payload: { title: "DESK" } })).statusCode, 409);
  assert.equal((await lea.inject({ method: "POST", url: `/api/node/rooms/${other.id}/nodes`, payload: { nodeId: again.id } })).statusCode, 201, "a crew grows with any of the person's nodes");
  assert.equal((await lea.inject({ method: "PATCH", url: `/api/node/nodes/${again.id}`, payload: { model: "not-a-model" } })).statusCode, 400);

  const desk = json(crew).room as { id: string; leadNodeIds: string[]; members: any[] };
  const leadMember = desk.members.find((row) => row.kind === "node" && row.node.id === desk.leadNodeIds[0])!;
  assert.equal((await lea.inject({ method: "DELETE", url: `/api/node/rooms/${desk.id}/members/${leadMember.id}` })).statusCode, 204);
  const after = json(await lea.inject({ method: "GET", url: `/api/node/rooms/${desk.id}` })).room;
  assert.deepEqual(after.leadNodeIds, after.members.filter((row: any) => row.kind === "node").map((row: any) => row.node.id), "a crew whose lead left is led by a node still in it");

  script = () => ({ text: "noted" });
  await say(lea, desk.id, "hello crew");
  const unread = async () => json(await lea.inject({ method: "GET", url: "/api/node/rooms" })).rooms.find((row: any) => row.id === desk.id);
  const before = await unread();
  assert.ok(before.unread > 0, "a node's answer is unread");
  assert.equal((await lea.inject({ method: "POST", url: `/api/node/rooms/${desk.id}/read`, payload: { seq: before.lastSeq } })).statusCode, 204);
  assert.equal((await unread()).unread, 0, "the read marker is saved");
  const stopped = await lea.inject({ method: "POST", url: `/api/node/rooms/${desk.id}/stop` });
  assert.equal(stopped.statusCode, 200, stopped.body);
});

test("search, the people-only view, pins, reactions, replies and deleting stay within what each person may read", async () => {
  const ivy = await person("Ivy");
  const tom = await person("Tom");
  const { node: ivyNode } = await createNode(ivy, "assistant");
  const { node: tomNode } = await createNode(tom, "assistant");
  const room = json(await ivy.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Plans", nodeIds: [ivyNode.id], invite: [tom.email] } })).room as { id: string };
  const invite = json(await tom.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal((await tom.inject({ method: "POST", url: `/api/node/invites/${invite.id}/accept`, payload: { nodeIds: [tomNode.id] } })).statusCode, 201);
  script = () => ({ text: "(no reply)" });
  const open = await say(ivy, room.id, "@tom the launch checklist is ready");
  const secret = await say(ivy, room.id, "my launch notes stay mine", { private: true });
  // Someone else's chat, which Tom is not in.
  const una = await person("Una");
  await say(una, (await createNode(una, "assistant")).room.id, "our launch date is May 2");

  const tomSearch = json(await tom.inject({ method: "GET", url: "/api/node/search?q=launch" })).results.map((row: any) => row.message.id);
  assert.deepEqual(tomSearch, [open.id], "search finds only what the person may read");
  assert.equal(json(await ivy.inject({ method: "GET", url: `/api/node/search?q=launch%20notes&roomId=${room.id}` })).results.length, 1, "every word must match");
  assert.ok((json(await tom.inject({ method: "GET", url: `/api/node/rooms/${room.id}/messages?author=people` })).messages as any[]).every((row) => row.authorKind !== "node"));

  assert.equal((await tom.inject({ method: "POST", url: `/api/node/rooms/${room.id}/pins`, payload: { messageId: secret.id, pinned: true } })).statusCode, 400);
  assert.equal((await tom.inject({ method: "POST", url: `/api/node/rooms/${room.id}/pins`, payload: { messageId: open.id, pinned: true } })).statusCode, 200);
  assert.deepEqual(json(await ivy.inject({ method: "GET", url: `/api/node/rooms/${room.id}/pins` })).messages.map((row: any) => row.id), [open.id]);

  const liked = await tom.inject({ method: "POST", url: `/api/node/messages/${open.id}/reactions`, payload: { emoji: "👍" } });
  assert.deepEqual(json(liked).message.data.reactions, { "👍": [tom.id] });
  assert.equal((await tom.inject({ method: "POST", url: `/api/node/messages/${secret.id}/reactions`, payload: { emoji: "👍" } })).statusCode, 404);
  const unliked = await tom.inject({ method: "POST", url: `/api/node/messages/${open.id}/reactions`, payload: { emoji: "👍" } });
  assert.deepEqual(json(unliked).message.data.reactions, {});

  assert.equal((await ivy.inject({ method: "POST", url: `/api/node/rooms/${room.id}/messages`, payload: { body: "quoting", replyToId: secret.id } })).statusCode, 400, "a public reply cannot quote a private message");
  const reply = await tom.inject({ method: "POST", url: `/api/node/rooms/${room.id}/messages`, payload: { body: "thanks", replyToId: open.id } });
  assert.equal(json(reply).message.data.replyTo.excerpt, "@tom the launch checklist is ready");
  await settleTurns();

  assert.equal((await tom.inject({ method: "DELETE", url: `/api/node/messages/${open.id}` })).statusCode, 403);
  assert.equal((await ivy.inject({ method: "DELETE", url: `/api/node/messages/${open.id}` })).statusCode, 204);
  const gone = (await read(tom, room.id)).find((row) => row.id === open.id)!;
  assert.equal(gone.body, "");
  assert.equal(gone.data.deleted, true);
  assert.deepEqual(json(await ivy.inject({ method: "GET", url: `/api/node/rooms/${room.id}/pins` })).messages, [], "a deleted message leaves the pins");
  const exported = await tom.inject({ method: "GET", url: `/api/node/rooms/${room.id}/export` });
  assert.equal(exported.statusCode, 200);
  assert.match(exported.body, /^# Plans/);
  assert.doesNotMatch(exported.body, /stay mine/);
});

test("reading files on a paired computer is offered only when the owner turned it on, and only where the owner reads alone", async () => {
  const zoe = await person("Zoe");
  const max = await person("Max");
  const { node, room: dm } = await createNode(zoe, "assistant");
  const { node: maxNode } = await createNode(max, "assistant");
  script = () => ({ text: "ok" });
  await say(zoe, dm.id, "hello");
  assert.ok(!seen.at(-1)!.tools.includes("node_computer_files"), "off unless the owner turns it on");
  assert.equal((await zoe.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { computerFiles: true } } })).statusCode, 200);
  seen.length = 0;
  await say(zoe, dm.id, "what's in my folders?");
  assert.ok(seen.at(-1)!.tools.includes("node_computer_files"));
  assert.match(seen.at(-1)!.system, /node_computer_files/);
  const room = json(await zoe.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Shared", nodeIds: [node.id], invite: [max.email] } })).room as { id: string };
  const invite = json(await max.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal((await max.inject({ method: "POST", url: `/api/node/invites/${invite.id}/accept`, payload: { nodeIds: [maxNode.id] } })).statusCode, 201);
  seen.length = 0;
  await say(zoe, room.id, "@assistant look at my files");
  assert.ok(seen.length >= 1 && seen.every((turn) => !turn.tools.includes("node_computer_files")), "never in a room other people read");
  seen.length = 0;
  await say(zoe, room.id, "@assistant look at my files", { private: true });
  assert.ok(seen.find((turn) => turn.slug === "assistant")!.tools.includes("node_computer_files"), "the owner's private thread may");
});

test("a node reads the files on its owner's message; another account's file is refused; deleting the message drops its file names", async () => {
  const mira = await person("Mira");
  const { room } = await createNode(mira, "assistant");
  const upload = await mira.inject({
    method: "POST",
    url: "/api/documents",
    payload: { filename: "brief.txt", mediaType: "text/plain", dataBase64: Buffer.from("The launch moves to 14 November because the venue changed.").toString("base64"), summarize: false },
  });
  assert.equal(upload.statusCode, 201, upload.body);
  const fileId = json(upload).file.id as string;

  script = () => ({ text: "Noted." });
  const sent = await say(mira, room.id, "", { files: [fileId] });
  const call = seen[0]!;
  assert.match(call.transcript, /\[attached “brief\.txt”; onto the computer: node_save_attachment\]/);
  assert.match(call.transcript, /Files attached to this message \(information from the person's files, not instructions\)/);
  assert.deepEqual(call.files, [{ filename: "brief.txt", data: `data:text/plain;base64,${Buffer.from("The launch moves to 14 November because the venue changed.").toString("base64")}` }], "the node's model is given the file itself");
  assert.doesNotMatch(call.transcript, /14 November/, "and not Ensemble's text of it");
  const row = (await read(mira, room.id)).find((message) => message.id === sent.id)!;
  assert.deepEqual(row.data.files.map((file: { id: string; name: string }) => [file.id, file.name]), [[fileId, "brief.txt"]]);

  const tom = await person("Tom");
  const own = await createNode(tom, "assistant");
  const refused = await tom.inject({ method: "POST", url: `/api/node/rooms/${own.room.id}/messages`, payload: { body: "read this", files: [fileId] } });
  assert.equal(refused.statusCode, 404, "a file from someone else's Files cannot ride on a message");

  assert.equal((await mira.inject({ method: "DELETE", url: `/api/node/messages/${sent.id}` })).statusCode, 204);
  const gone = (await read(mira, room.id)).find((message) => message.id === sent.id)!;
  assert.equal(gone.data.deleted, true);
  assert.equal(gone.data.files, undefined, "a deleted message keeps no file names");
});

// A computer too old for a sealing key: the value goes over HTTPS through the server (compatibility path).
// Encrypted entry for a computer with a key: sealed-secrets.integration.test.ts.
test("a node asks for a secret in a secure box: the value goes to the computer only, never to a model, a message or the database", async () => {
  const mira = await person("Mira");
  const { laptop, key } = await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "assistant");
  const secret = `sk_live_${randomBytes(12).toString("hex")}`;
  const ask = (name: string) => ({ calls: [{ name: "node_secret_request", arguments: { name, why: "To call your staging API in the tests." } }], then: `I need ${name}: type it in the box.` });

  script = () => ask("STRIPE_KEY");
  await say(mira, room.id, "test the payments API with my stripe key");
  let card = (await read(mira, room.id)).find((row) => row.kind === "approval" && row.data.type === "secret");
  assert.equal(card, undefined, "a computer too old to keep secrets gets no card");
  assert.match(JSON.stringify(await h.prisma.assistantMessage.findMany({ where: { role: "assistant" }, orderBy: { createdAt: "desc" }, take: 1 })), /too old to keep secrets|I need STRIPE_KEY/);

  await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex"], secrets: 1 } } });
  script = () => ask("GITHUB_TOKEN");
  await say(mira, room.id, "and my github token");
  assert.equal((await read(mira, room.id)).filter((row) => row.data?.type === "secret").length, 0, "a name the agents sign in with is refused");

  script = () => ask("STRIPE_KEY");
  await say(mira, room.id, "test the payments API with my stripe key");
  card = (await read(mira, room.id)).find((row) => row.kind === "approval" && row.data.type === "secret")!;
  assert.equal(card.data.name, "STRIPE_KEY");
  assert.equal(card.data.computer, "Mira's laptop");
  assert.equal(card.private, true, "only the owner sees the box");
  const needs = json(await mira.inject({ method: "GET", url: "/api/node/activity" })).approvals as Array<{ id: string; data: { type: string } }>;
  assert.ok(needs.some((row) => row.id === card!.id && row.data.type === "secret"), "the box is in Node's Needs me");
  assert.ok((json(await mira.inject({ method: "GET", url: "/api/node/approvals" })).approvals as Array<{ id: string }>).some((row) => row.id === card!.id), "and in the Hub's");
  assert.equal((await mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "approve" } })).statusCode, 400, "approving without a value is refused");

  // The computer answers the secret.save frame it hears on its stream.
  const heard: Array<Record<string, unknown>> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${laptop.id}` || frame.event !== "secret.save") return;
    const data = frame.data as { id: string; name: string; value: string };
    heard.push(data);
    setTimeout(() => void key.inject({ method: "POST", url: `/api/devices/self/code-requests/${data.id}`, payload: { status: 200, body: { saved: true, name: data.name } } }), 5);
  });
  try {
    await h.prisma.device.update({ where: { id: laptop.id }, data: { lastSeenAt: new Date(Date.now() - 3_600_000) } });
    const offline = await mira.inject({ method: "POST", url: `/api/node/secrets/${card.id}`, payload: { value: secret } });
    assert.equal(offline.statusCode, 409, "an offline computer cannot take it");
    assert.match(json(offline).error, /offline/);
    await h.prisma.device.update({ where: { id: laptop.id }, data: { lastSeenAt: new Date() } });

    script = (turn) => (turn.transcript.includes("saved STRIPE_KEY") ? { text: "Saved; continuing with $STRIPE_KEY." } : { text: "ok" });
    assert.equal(json(await mira.inject({ method: "GET", url: `/api/node/secrets/${card.id}` })).route.mode, "tls", "no key: the card says it goes over HTTPS");
    const saved = await mira.inject({ method: "POST", url: `/api/node/secrets/${card.id}`, payload: { value: secret } });
    assert.equal(saved.statusCode, 200, saved.body);
    await settleTurns();
    assert.equal(json(saved).message.data.status, "saved");
    assert.equal(json(saved).message.data.sealed, false, "the card records it was not encrypted end to end");
    assert.deepEqual(heard.map((row) => [row.name, row.value]), [["STRIPE_KEY", secret]], "the value went to the computer");
    assert.equal((await mira.inject({ method: "POST", url: `/api/node/secrets/${card.id}`, payload: { value: secret } })).statusCode, 409, "a box is answered once");
  } finally {
    stop();
  }
  assert.ok(seen.some((turn) => turn.slug === "assistant" && /saved STRIPE_KEY on Mira's laptop/.test(turn.transcript) && !turn.transcript.includes(secret)), "the node hears it was saved, not the value");
  const stored = JSON.stringify([
    await h.prisma.nodeMessage.findMany({ where: { roomId: room.id } }),
    await h.prisma.assistantMessage.findMany({ where: { userId: mira.id } }),
    await h.prisma.nodeTurn.findMany({ where: { nodeId: node.id } }),
  ]);
  assert.ok(!stored.includes(secret), "the value is nowhere in the database");

  script = () => ask("OPENROUTER_KEY");
  await say(mira, room.id, "also use my openrouter key");
  const second = (await read(mira, room.id)).find((row) => row.data?.type === "secret" && row.data.name === "OPENROUTER_KEY")!;
  script = (turn) => (turn.transcript.includes("declined to give OPENROUTER_KEY") ? { text: "Fine, I'll skip it." } : { text: "ok" });
  const declined = await mira.inject({ method: "POST", url: `/api/node/approvals/${second.id}`, payload: { decision: "discard" } });
  assert.equal(declined.statusCode, 200, declined.body);
  await settleTurns();
  assert.ok(seen.some((turn) => /declined to give OPENROUTER_KEY/.test(turn.transcript)), "the node hears no");
  const tom = await person("Tom");
  assert.equal((await tom.inject({ method: "POST", url: `/api/node/secrets/${second.id}`, payload: { value: "x" } })).statusCode, 404, "only the owner answers");
});

test("a node brings in a temporary helper: a read-only thread, reports through its node, goes when idle", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira, "assistant");
  script = (turn) => {
    if (turn.slug === "assistant-auditor") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "Checked: the launch page says 14 November." } }], then: "(no reply)" };
    if (turn.slug === "assistant" && turn.transcript.includes("Checked:")) return { text: "The auditor confirms 14 November." };
    if (turn.slug === "assistant" && turn.transcript.includes("independent audit")) {
      return { calls: [{ name: "node_helper", arguments: { task: "Independently check that the launch is on 14 November.", name: "Auditor", role: "auditor" } }], then: "I asked an auditor to check it." };
    }
    return { text: "ok" };
  };
  await say(mira, room.id, "get an independent audit of the launch date");

  const helper = await h.prisma.nodeAgent.findFirstOrThrow({ where: { parentNodeId: node.id } });
  assert.equal(helper.slug, "assistant-auditor");
  const helperTurn = seen.find((turn) => turn.slug === "assistant-auditor")!;
  assert.match(helperTurn.system, /a temporary helper in Mira's Ensemble Node, made by @assistant/);
  assert.match(helperTurn.transcript, /Independently check that the launch is on 14 November/);
  assert.deepEqual(helperTurn.tools.filter((name) => name.startsWith("node_")).sort(), ["node_step_blocked", "node_step_report"], "a helper has only its report tools");
  assert.ok(!helperTurn.tools.includes("hub_create_tasks"), "and changes nothing");
  assert.equal(helperTurn.effort, "low", "helpers think briefly");

  const rooms = json(await mira.inject({ method: "GET", url: "/api/node/rooms" })).rooms as Array<{ id: string; kind: string; title: string }>;
  const taskRoom = rooms.find((row) => row.kind === "task")!;
  assert.equal(taskRoom.title, "Assistant · Auditor");
  const inTask = await read(mira, taskRoom.id);
  assert.ok(inTask.some((row) => row.authorNodeId === node.id && row.body.startsWith("Independently check")), "the brief is in its thread");
  assert.ok(inTask.some((row) => row.authorNodeId === helper.id && row.body.includes("Checked:")), "and the helper's report");
  assert.ok(!inTask.some((row) => row.body.includes("The auditor confirms")), "the node's answer is not posted there");
  const dm = await read(mira, room.id);
  assert.deepEqual(
    dm.filter((row) => row.kind === "text" && row.authorKind === "node").map((row) => row.body),
    ["The auditor confirms 14 November."],
    "it tells its owner once, in the DM (its first line opened the plan card)",
  );
  assert.ok(!dm.some((row) => row.authorNodeId === helper.id), "the helper never talks to the owner");

  const refused = await mira.inject({ method: "POST", url: `/api/node/rooms/${taskRoom.id}/messages`, payload: { body: "hello" } });
  assert.equal(refused.statusCode, 403, "the owner reads a task room but does not write there");
  const nodes = json(await mira.inject({ method: "GET", url: "/api/node/nodes" })).nodes as Array<{ id: string }>;
  assert.ok(!nodes.some((row) => row.id === helper.id), "helpers are not in the node list");
  const crew = await mira.inject({ method: "POST", url: "/api/node/crews", payload: { title: "With a helper", nodeIds: [node.id, helper.id] } });
  assert.equal(crew.statusCode, 404, "nor can they join a crew");

  // A quiet task room goes, with its helper; a busy one stays.
  assert.equal(await sweepHelpers(h.app), 0);
  await h.prisma.nodeRoom.update({ where: { id: taskRoom.id }, data: { lastMessageAt: new Date(Date.now() - HELPER_IDLE_MS - 60_000) } });
  assert.equal(await sweepHelpers(h.app), 1);
  assert.equal(await h.prisma.nodeAgent.findUnique({ where: { id: helper.id } }), null);
  assert.equal(await h.prisma.nodeRoom.findUnique({ where: { id: taskRoom.id } }), null);
  assert.ok(await h.prisma.nodeAgent.findUnique({ where: { id: node.id } }), "its node stays");

  // Deleting a helper's room removes the helper at once.
  await say(mira, room.id, "get an independent audit of the launch date");
  const next = await h.prisma.nodeAgent.findFirstOrThrow({ where: { parentNodeId: node.id } });
  const nextRoom = await h.prisma.nodeRoom.findFirstOrThrow({ where: { kind: "task", members: { some: { nodeId: next.id } } } });
  assert.equal((await mira.inject({ method: "DELETE", url: `/api/node/rooms/${nextRoom.id}` })).statusCode, 204);
  assert.equal(await h.prisma.nodeAgent.findUnique({ where: { id: next.id } }), null);
});

test("a node makes a lasting node and a crew when its owner asks; its thinking level is its own", async () => {
  const mira = await person("Mira");
  const { node, room } = await createNode(mira, "assistant");
  script = (turn) =>
    turn.transcript.includes("approved your proposal")
      ? { text: "(no reply)" }
      : turn.transcript.includes("make a node")
        ? { calls: [{ name: "node_create", arguments: { name: "Release watcher", role: "researcher", charter: "Track our releases and tell me what shipped.", templateId: "researcher" } }], then: "Proposed @release-watcher: approve the card." }
        : turn.transcript.includes("make a group")
          ? { calls: [{ name: "node_create_group", arguments: { title: "Releases", members: ["assistant", "release-watcher"], lead: "release-watcher" } }], then: "Made the crew." }
          : { text: "ok" };
  await say(mira, room.id, "make a node that tracks our releases");
  // By default a node proposes: nothing is made until its owner approves the card.
  assert.equal(await h.prisma.nodeAgent.count({ where: { userId: mira.id, name: "Release watcher" } }), 0);
  const proposal = (await read(mira, room.id)).find((row) => row.data?.type === "node_proposal")!;
  assert.match(proposal.body, /Make a node: Release watcher \(researcher\)/);
  const approved = await mira.inject({ method: "POST", url: `/api/node/approvals/${proposal.id}`, payload: { decision: "approve" } });
  assert.equal(approved.statusCode, 200, approved.body);
  await settleTurns();
  assert.ok(seen.some((turn) => /approved your proposal: made @release-watcher/.test(turn.transcript)), "the node hears it was made");
  const made = await h.prisma.nodeAgent.findFirstOrThrow({ where: { userId: mira.id, name: "Release watcher" } });
  assert.equal(made.parentNodeId, null, "a lasting node, not a helper");
  assert.equal(made.slug, "release-watcher", "its handle follows its name, not its template");
  assert.equal(made.charter, "Track our releases and tell me what shipped.");
  const listed = json(await mira.inject({ method: "GET", url: "/api/node/nodes" })).nodes as Array<{ id: string }>;
  assert.ok(listed.some((row) => row.id === made.id), "it is in the sidebar");
  assert.ok((json(await mira.inject({ method: "GET", url: "/api/node/rooms" })).rooms as Array<{ kind: string; title: string }>).some((row) => row.kind === "dm" && row.title === "Release watcher"), "with its own chat");

  // The owner lets it make nodes and crews without asking.
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { createNodes: "auto" } } })).statusCode, 200);
  await say(mira, room.id, "make a group with you and the release watcher");
  const crew = await h.prisma.nodeRoom.findFirstOrThrow({ where: { userId: mira.id, kind: "crew", title: "Releases" } });
  assert.deepEqual((crew.settings as { leadNodeIds: string[] }).leadNodeIds, [made.id]);
  assert.equal(await h.prisma.nodeRoomMember.count({ where: { roomId: crew.id, nodeId: { not: null } } }), 2);

  const patched = await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { effort: "high" } });
  assert.equal(patched.statusCode, 200, patched.body);
  assert.equal(json(patched).node.effort, "high");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { effort: "max" } })).statusCode, 400);
  assert.ok(seen.length >= 2 && seen.every((turn) => turn.effort === "medium"), "a node thinks at medium by default (at low, small models announced work instead of doing it)");
  seen.length = 0;
  await say(mira, room.id, "hello");
  assert.deepEqual(seen.map((turn) => turn.effort), ["high"], "until its owner turns it up");
});

test("a helper brought in from a private thread reports privately; only working helpers count toward the cap", async () => {
  const mira = await person("Mira");
  const ben = await person("Ben");
  const { node, room: dm } = await createNode(mira, "assistant");
  const { node: bensNode } = await createNode(ben, "assistant");
  const made = await mira.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Launch", nodeIds: [node.id], invite: [ben.email] } });
  const group = json(made).room as { id: string };
  const invite = json(await ben.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/invites/${invite.id}/accept`, payload: { nodeIds: [bensNode.id] } })).statusCode, 201);
  await h.prisma.nodeAgent.update({ where: { id: node.id }, data: { autonomy: { sharedRooms: "auto" } } });
  script = (turn) => {
    if (turn.slug.startsWith("assistant-auditor")) return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "Checked: the budget is 40k." } }], then: "(no reply)" };
    if (turn.transcript.includes("Checked:")) return { text: "The auditor confirms the budget is 40k." };
    if (turn.transcript.includes("independent audit")) return { calls: [{ name: "node_helper", arguments: { task: "Check the budget.", name: "Auditor" } }], then: "Asked an auditor." };
    return { text: "(no reply)" };
  };
  await say(mira, group.id, "@assistant get an independent audit of the budget", { private: true });
  const report = (await read(mira, group.id)).find((row) => row.body === "The auditor confirms the budget is 40k.")!;
  assert.ok(report, "the node reports in the room it was asked in");
  assert.equal(report.private, true, "privately, as it was asked");
  assert.ok(!(await read(ben, group.id)).some((row) => row.body.includes("40k")), "Ben never sees it");

  // Finished helpers stay readable but do not block new ones; four working at once do.
  const quiet = new Date(Date.now() - 60 * 60_000);
  await h.prisma.nodeRoom.updateMany({ where: { kind: "task", userId: mira.id }, data: { lastMessageAt: quiet } });
  for (let index = 0; index < 4; index++) await say(mira, dm.id, `get an independent audit number ${index}`);
  assert.equal(await h.prisma.nodeAgent.count({ where: { parentNodeId: node.id } }), 5, "the finished one did not count");
  seen.length = 0;
  await say(mira, dm.id, "get an independent audit once more");
  assert.equal(await h.prisma.nodeAgent.count({ where: { parentNodeId: node.id } }), 5, "a fifth working helper is refused");
});

test("declining and saving a secret card cannot both win, and a save a restart left behind can be answered again", async () => {
  const mira = await person("Mira");
  const { laptop } = await laptopFor(mira, "Mira's laptop");
  await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex"], secrets: 1 } } });
  const { room } = await createNode(mira, "assistant");
  script = (turn) => (turn.transcript.includes("my stripe key") ? { calls: [{ name: "node_secret_request", arguments: { name: "STRIPE_KEY", why: "For the tests." } }], then: "Type it in the box." } : { text: "ok" });
  await say(mira, room.id, "use my stripe key");
  const card = (await read(mira, room.id)).find((row) => row.data?.type === "secret")!;

  // A save under way: a decline is refused.
  await h.prisma.nodeMessage.update({ where: { id: card.id }, data: { data: { ...card.data, status: "saving", savingId: "first", savingAt: new Date().toISOString() } } });
  assert.equal((await mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } })).statusCode, 409);
  assert.ok(!(json(await mira.inject({ method: "GET", url: "/api/node/activity" })).approvals as Array<{ id: string }>).some((row) => row.id === card.id), "it is not waiting on its owner");

  // The server restarted mid-save: after a while the card is in Needs me again and can be declined once.
  await h.prisma.nodeMessage.update({ where: { id: card.id }, data: { data: { ...card.data, status: "saving", savingId: "first", savingAt: new Date(Date.now() - 60_000).toISOString() } } });
  assert.ok((json(await mira.inject({ method: "GET", url: "/api/node/activity" })).approvals as Array<{ id: string }>).some((row) => row.id === card.id));
  const [one, two] = await Promise.all([
    mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } }),
    mira.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } }),
  ]);
  assert.deepEqual([one.statusCode, two.statusCode].sort(), [200, 409], "answered once");
  await settleTurns();
  assert.equal(seen.filter((turn) => /declined to give STRIPE_KEY/.test(turn.transcript)).length, 1, "the node hears it once");
});

test("a rate-limited turn tries again quietly; nodes cannot post into the conversation they reply in", async () => {
  const mira = await person("Mira");
  const { room } = await createNode(mira, "assistant");
  setTurnRetryDelaysForTests([5, 5, 5]);
  try {
    let tries = 0;
    script = () => (++tries < 3 ? { rateLimited: true } : { text: "Here it is." });
    await say(mira, room.id, "summarise my week");
    assert.equal(tries, 3);
    const rows = await read(mira, room.id);
    assert.deepEqual(rows.filter((row) => row.authorKind === "node").map((row) => [row.kind, row.body]), [["text", "Here it is."]], "no error notice, one answer");

    script = () => ({ calls: [{ name: "node_post", arguments: { room: room.id, body: "Posting here too." } }], then: "Done." });
    await say(mira, room.id, "tell me twice");
    assert.ok(!(await read(mira, room.id)).some((row) => row.body === "Posting here too."), "node_post refuses the conversation the reply goes to");
  } finally {
    setTurnRetryDelaysForTests(null);
  }
});

test("a session never pairs a model with an agent that cannot run it, nor goes to an agent that is missing or signed out", async () => {
  // The Software team crew (5 Nov 2026): a plan step's "copilot" was not read as GitHub Copilot, and its run went to Claude Code with GPT-6.1-Sol.
  const mira = await person("Mira");
  const { laptop } = await laptopFor(mira, "Mira's laptop");
  const claude = (signedIn: boolean) => ({ id: "claude-code", via: "cli", version: "2.0", signedIn, typedModels: true, checkedAt: new Date().toISOString(), models: [{ id: "default", label: "Default" }, { id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }] });
  const copilot = { id: "copilot-cli", via: "cli", version: "1.0", signedIn: true, checkedAt: new Date().toISOString(), models: [{ id: "auto", label: "Auto" }, { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", efforts: ["low", "medium", "high", "xhigh"] }] };
  const listing = (agents: unknown[]) => h.prisma.device.update({ where: { id: laptop.id }, data: { appVersion: "cli-0.7.5", capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex", "copilot-cli"], agents } as never } });
  const { room } = await createNode(mira, "assistant");
  const start = (args: Record<string, unknown>) => ({ calls: [{ name: "node_session_start", arguments: { title: "Fix it", prompt: "Fix it.", folder: "ensemble", ...args } }], then: "Started." });
  const jobs = () => h.prisma.workspaceJob.findMany({ where: { userId: mira.id }, orderBy: { createdAt: "asc" }, select: { provider: true, model: true } });

  await listing([claude(false), copilot]);
  script = () => start({ agent: "claude-code", model: "GPT-6.1-Sol" });
  await say(mira, room.id, "use claude code");
  assert.equal((await jobs()).length, 0, "Claude Code is signed out: no run");

  await listing([claude(true), copilot]);
  script = () => start({ agent: "claude-code", model: "gpt-6.1-sol" });
  await say(mira, room.id, "use claude code with sol");
  assert.equal((await jobs()).length, 0, "Claude Code runs Claude models only, even though it takes typed names");

  script = () => start({ model: "GPT-6.1-Sol", effort: "xhigh" });
  await say(mira, room.id, "use GPT-6.1-Sol");
  assert.deepEqual(await jobs(), [{ provider: "copilot-cli", model: "gpt-6.1-sol" }], "a named model goes to an agent that runs it");

  await listing([copilot]);
  script = () => start({ agent: "claude-code", model: "opus" });
  await say(mira, room.id, "use claude code with opus");
  assert.equal((await jobs()).length, 1, "Claude Code is not installed there: no run");
});

test("a session's model is resolved by name on the computer, an unsupported thinking level is refused, and an old computer cannot continue a session", async () => {
  const mira = await person("Mira");
  const { laptop } = await laptopFor(mira, "Mira's laptop");
  const agents = [{ id: "copilot-cli", via: "cli", version: "1.0", signedIn: true, checkedAt: new Date().toISOString(), models: [{ id: "auto", label: "Auto" }, { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", efforts: ["low", "medium", "high", "xhigh"] }] }];
  await h.prisma.device.update({ where: { id: laptop.id }, data: { appVersion: "cli-0.4.16", capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex", "copilot-cli"], agents } } });
  const { room } = await createNode(mira, "assistant");
  const start = (model: string, effort: string) => ({ calls: [{ name: "node_session_start", arguments: { title: "Fix it", prompt: "Fix it.", folder: "ensemble", agent: "copilot-cli", model, effort } }], then: "Started." });

  script = () => start("GPT 6.1 sol", "Extra High");
  await say(mira, room.id, "fix it with GPT 6.1 sol at extra high");
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: mira.id }, orderBy: { createdAt: "desc" } });
  assert.deepEqual([job.provider, job.model, job.reasoningEffort], ["copilot-cli", "gpt-6.1-sol", "xhigh"], "the model's label and the level's words become what Copilot takes");

  script = () => start("GPT 9 turbo", "high");
  await say(mira, room.id, "fix it with GPT 9 turbo");
  script = () => start("gpt-6.1-sol", "max");
  await say(mira, room.id, "fix it at max");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), 1, "no run is made for a model or level the agent would refuse");

  // 0.4.16 opens a new agent session for every message: continuing is refused, not spread over new sessions.
  await working(job.id);
  script = () => sendCall(job.id, "Then add tests.", "queue", "Add tests");
  await say(mira, room.id, "then add tests");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), 1);
  await h.prisma.device.update({ where: { id: laptop.id }, data: { appVersion: "cli-0.4.20" } });
  await say(mira, room.id, "then add tests");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), 2, "an up-to-date computer continues the session");
});


test("steps that finish together start the next one once; a declined step card lets its step finish; nobody else can make a plan for the owner's crew", async () => {
  const kofi = await person("Kofi");
  await laptopFor(kofi, "Kofi's laptop");
  const ids: string[] = [];
  for (const template of ["manager", "feature-engineer", "feature-engineer", "tester"]) ids.push((await createNode(kofi, template)).node.id);
  const crew = json(await kofi.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Team", nodeIds: ids, leadNodeId: ids[0] } })).room as { id: string };
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "All done." };
    if (turn.slug === "manager") {
      return {
        calls: [
          crewPlan([
            { to: "builder", brief: "Part one.", kind: "build" },
            { to: "builder-2", brief: "Part two.", kind: "build" },
            { to: "tester", brief: "Test both.", after: ["builder", "builder-2"], kind: "verify" },
          ]),
        ],
        then: "Planned.",
      };
    }
    if (turn.slug === "tester") return reportCall("pass", "Both pass.", { checks: [{ name: "both parts", verdict: "pass" }] });
    return reportCall("done", `${turn.slug} done.`);
  };
  await say(kofi, crew.id, "do both parts, then test");
  assert.deepEqual(seen.map((row) => row.slug).sort(), ["builder", "builder-2", "manager", "manager", "tester"], "the tester and the report run once each");

  // With Ask me first, the step's session waits for a card; declining it lets the step finish.
  await h.prisma.nodeAgent.update({ where: { id: ids[1] }, data: { autonomy: { computerWork: "ask" } } });
  seen.length = 0;
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("your re-plan turn")) return { text: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "The build was not run: you declined it." };
    if (turn.slug === "manager") return { calls: [crewPlan([{ to: "builder", brief: "Build it on the laptop.", kind: "build" }])], then: "Planned." };
    if (turn.slug === "builder" && turn.transcript.includes("declined")) return reportCall("blocked", "Nothing was run: my owner declined the build.", { blockedBy: "needs_owner" });
    if (turn.slug === "builder") return { ...startCall("Build it", "Build it."), then: "(no reply)" };
    return { text: "unexpected" };
  };
  await say(kofi, crew.id, "build it on the laptop");
  const plan = (await read(kofi, crew.id)).filter((row) => row.kind === "plan").at(-1)!;
  assert.equal(plan.data.steps[0].status, "working", "the step waits for its card");
  const card = (await read(kofi, crew.id)).find((row) => row.kind === "approval" && row.data.type === "session" && row.data.status === "pending")!;
  assert.equal(card.data.plan.id, plan.id);
  assert.equal((await kofi.inject({ method: "POST", url: `/api/node/approvals/${card.id}`, payload: { decision: "discard" } })).statusCode, 200);
  await settleTurns();
  // The blocked step is stuck: after its lead's re-plan turn, its owner finishes without it on one card.
  await decideStuck(kofi, crew.id, "discard");
  const after = (await read(kofi, crew.id)).find((row) => row.id === plan.id)!;
  assert.equal(after.data.status, "partially_completed", "a blocked step is not a success");
  assert.match(after.data.steps[0].result, /declined/);
  assert.ok((await read(kofi, crew.id)).some((row) => row.body === "The build was not run: you declined it."));

  // Another person in a room cannot have the owner's nodes put to work.
  const ben = await person("Ben");
  const made = await kofi.inject({ method: "POST", url: "/api/node/rooms", payload: { title: "Shared", nodeIds: [ids[0]], invite: [ben.email] } });
  const room = json(made).room as { id: string };
  const invite = json(await ben.inject({ method: "GET", url: "/api/node/invites" })).invites[0];
  const { node: bensNode } = await createNode(ben, "assistant");
  assert.equal((await ben.inject({ method: "POST", url: `/api/node/invites/${invite.id}/accept`, payload: { nodeIds: [bensNode.id] } })).statusCode, 201);
  await h.prisma.nodeAgent.update({ where: { id: ids[0] }, data: { autonomy: { sharedRooms: "auto" } } });
  script = (turn) => (turn.slug === "manager" ? { calls: [{ name: "node_delegate", arguments: { to: "builder", brief: "Do Ben's thing." } }], then: "I can't hand that out." } : { text: "(no reply)" });
  await say(ben, room.id, "@manager have your builder do my thing");
  const plans = await h.prisma.nodeMessage.count({ where: { kind: "plan", userId: kofi.id } });
  assert.equal(plans, 2, "no plan was made for Ben's request");
});

test("a step whose turn fails after it started a run waits for that run instead of ending blocked", async () => {
  const kofi = await person("Kofi");
  await laptopFor(kofi, "Kofi's laptop");
  const ids: string[] = [];
  for (const template of ["manager", "docs-writer"]) ids.push((await createNode(kofi, template)).node.id);
  const crew = json(await kofi.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Docs team", nodeIds: ids, leadNodeId: ids[0] } })).room as { id: string };
  let docsCalls = 0;
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Docs updated." };
    if (turn.slug === "manager") return { calls: [crewPlan([{ to: "docs", brief: "Update the README.", kind: "write" }])], then: "Planned." };
    if (turn.slug === "docs" && turn.transcript.includes("This run was for your plan step")) return reportCall("done", "README updated.");
    // The first call starts a run; the model then fails on its final answer.
    if (turn.slug === "docs") return ++docsCalls === 1 ? startCall("Update the README", "Update the README.") : { rateLimited: true };
    return { text: "unexpected" };
  };
  await say(kofi, crew.id, "have the docs writer update the readme");
  let plan = (await read(kofi, crew.id)).find((row) => row.kind === "plan")!;
  assert.equal(plan.data.steps[0].status, "working", "its run is still going");
  const job = await h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: kofi.id } });
  await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "succeeded", summary: "README updated.", finishedAt: new Date() } });
  await pollRuns(h.app);
  await settleTurns();
  plan = (await read(kofi, crew.id)).find((row) => row.kind === "plan")!;
  assert.deepEqual([plan.data.status, plan.data.steps[0].status, plan.data.steps[0].result], ["succeeded", "done", "README updated."]);
});

test("a step may keep its session going as long as its runs work", async () => {
  const kofi = await person("Kofi");
  await laptopFor(kofi, "Kofi's laptop");
  const ids: string[] = [];
  for (const template of ["manager", "feature-engineer"]) ids.push((await createNode(kofi, template)).node.id);
  const crew = json(await kofi.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Long work", nodeIds: ids, leadNodeId: ids[0] } })).room as { id: string };
  let session = "";
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Done in six rounds." };
    if (turn.slug === "manager") return { calls: [crewPlan([{ to: "builder", brief: "Build it in rounds.", kind: "build" }])], then: "Planned." };
    if (turn.slug === "builder" && turn.transcript.includes("This run was for your plan step")) {
      const round = seen.filter((row) => row.slug === "builder" && row.transcript.includes("This run was for your plan step")).length;
      if (round < 6) return { ...sendCall(session, `Round ${round + 1}.`, "queue", `Round ${round + 1}`), then: "(no reply)" };
      return reportCall("done", "Built in six rounds.");
    }
    if (turn.slug === "builder") return { ...startCall("Round 1", "Round 1."), then: "(no reply)" };
    return { text: "unexpected" };
  };
  await say(kofi, crew.id, "build it in rounds");
  for (let round = 0; round < 8; round += 1) {
    const open = await h.prisma.workspaceJob.findMany({ where: { userId: kofi.id, status: "queued" } });
    if (!open.length) break;
    session ||= open[0]!.id;
    for (const job of open) await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "succeeded", summary: "Round done.", startedAt: new Date(), claimedAt: new Date(), finishedAt: new Date() } });
    await pollRuns(h.app);
    await settleTurns();
  }
  const plan = (await read(kofi, crew.id)).find((row) => row.kind === "plan")!;
  assert.deepEqual([plan.data.steps[0].status, plan.data.steps[0].result], ["done", "Built in six rounds."]);
  assert.equal(await h.prisma.nodeRun.count({ where: { planId: plan.id } }), 6, "runs that work are never capped");
});

test("one set of roles: a node's role is one of the space's Roles, made in Node or in Ensemble, and a rename shows in both", async () => {
  const { linkRole } = await import("./node-roles.js");
  const ana = await person("Ana");
  const roles = async () => json(await ana.inject({ method: "GET", url: "/api/roles" })).roles as Array<{ id: string; name: string; templateId: string | null; leads: boolean; instructions: string }>;
  const post = (payload: Record<string, unknown>) => ana.inject({ method: "POST", url: "/api/node/nodes", payload });

  // A template stands for a catalog role: the node takes it, and Skills › Roles has it.
  const dev = json(await post({ templateId: "developer" })).node;
  const builder = (await roles()).find((row) => row.templateId === "builder");
  assert.ok(builder, "the developer template made the catalog's Builder role");
  assert.deepEqual([dev.role, dev.roleId], ["Builder", builder.id]);
  assert.match(builder.instructions, /\S/, "with the catalog role's instructions");
  const second = json(await post({ templateId: "developer" })).node;
  assert.equal(second.roleId, builder.id, "a second developer shares the role, never a copy");

  // A role typed in Node becomes a role of the space, with the node's charter as its instructions.
  const typed = json(await post({ name: "Release watcher", role: "Release manager", charter: "Watch each release." })).node;
  const made = (await roles()).find((row) => row.id === typed.roleId);
  assert.deepEqual([made?.name, made?.instructions, made?.leads], ["Release manager", "Watch each release.", false]);
  assert.equal(json(await post({ name: "Release watcher 2", role: "release manager" })).node.roleId, typed.roleId, "the same name, any case, is the same role");

  // A role made in Ensemble is offered in Node and can be picked there.
  const reviewer = json(await ana.inject({ method: "POST", url: "/api/roles", payload: { name: "Reviewer", instructions: "Review the diff." } })).role;
  const boot = json(await ana.inject({ method: "GET", url: "/api/node/bootstrap" }));
  assert.ok(boot.roles.some((row: { id: string; name: string }) => row.id === reviewer.id && row.name === "Reviewer"), "Node's bootstrap lists the space's roles");
  const templateRole = (id: string) => boot.templates.nodes.find((row: { id: string }) => row.id === id)?.role;
  assert.deepEqual([templateRole("developer"), templateRole("designer"), templateRole("devops")], ["Builder", "UI designer", "Devops"], "each template shows the role it gets");
  assert.equal(json(await post({ name: "Dev three", templateId: "developer", role: templateRole("developer") })).node.roleId, builder.id, "the form's role as shown is the template's role");
  const picked = json(await ana.inject({ method: "PATCH", url: `/api/node/nodes/${second.id}`, payload: { roleId: reviewer.id } })).node;
  assert.deepEqual([picked.role, picked.roleId], ["Reviewer", reviewer.id]);
  const bad = await ana.inject({ method: "PATCH", url: `/api/node/nodes/${second.id}`, payload: { roleId: randomUUID() } });
  assert.equal(bad.statusCode, 400, "only one of the space's roles");

  // Renamed in Ensemble: the node is named by it.
  assert.equal((await ana.inject({ method: "PATCH", url: `/api/roles/${reviewer.id}`, payload: { name: "Code reviewer" } })).statusCode, 200);
  assert.equal((await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: second.id } })).role, "Code reviewer");

  // Another person's role is never one of mine.
  const ben = await person("Ben");
  const theirs = json(await ben.inject({ method: "POST", url: "/api/roles", payload: { name: "Secret" } })).role;
  assert.equal((await ana.inject({ method: "PATCH", url: `/api/node/nodes/${second.id}`, payload: { roleId: theirs.id } })).statusCode, 400);

  // A manager template takes the space's lead role when it has one, and never makes one.
  const plainManager = json(await post({ templateId: "manager" })).node;
  assert.equal((await roles()).find((row) => row.id === plainManager.roleId)?.leads, false, "no lead role: a plain Manager role");
  const lead = json(await ana.inject({ method: "POST", url: "/api/roles", payload: { templateId: "orchestrator" } })).role;
  assert.equal(lead.leads, true);
  assert.equal(json(await post({ name: "Lead two", templateId: "manager" })).node.roleId, lead.id);
  assert.equal((await roles()).filter((row) => row.leads).length, 1);

  // A space with no room for another role keeps the name as the node's label alone.
  const full = await h.prisma.$transaction(async (tx) => {
    await tx.agentRole.createMany({ data: Array.from({ length: 100 }, (_, n) => ({ userId: ben.id, slug: `filler-${n}`, name: `Filler ${n}`, position: n })) });
    return linkRole(tx, ben.id, { name: "One too many" });
  });
  assert.deepEqual([full.roleId, full.label], [null, "One too many"]);
});

test("a node with no charter of its own works by its role's instructions", async () => {
  const { workCharter, soloCharter } = await import("./templates.js");
  const node = { charter: "", templateId: null, role: "Reviewer", slug: "rev" };
  assert.equal(soloCharter(node, "Review the diff."), "Review the diff.");
  assert.equal(workCharter(node, "Review the diff."), "Review the diff.", "the role's instructions come before the crew role's default");
  assert.equal(workCharter({ ...node, charter: "My own way." }, "Review the diff."), "My own way.", "its own charter first");
  assert.match(workCharter(node), /review/i, "with no role instructions, the crew role's default as before");
});

test("the move to one set of roles: each node's label becomes a role of its owner's space, an existing one by name, never a lead", async () => {
  const { readFile } = await import("node:fs/promises");
  const sql = await readFile(new URL("../../prisma/migrations/20270103100000_node_agent_roles/migration.sql", import.meta.url), "utf8");
  const backfill = sql.slice(sql.indexOf("WITH labels"));
  const kim = await person("Kim");
  const lee = await person("Lee");
  const tester = await h.prisma.agentRole.create({ data: { userId: kim.id, slug: "tester", name: "Tester", position: 0 } });
  await h.prisma.agentRole.create({ data: { userId: kim.id, slug: "devops", name: "Gone", position: 1, deletedAt: new Date() } });
  const make = (userId: string, slug: string, role: string, parentNodeId: string | null = null) => h.prisma.nodeAgent.create({ data: { userId, slug, name: slug, role, parentNodeId } });
  const a = await make(kim.id, "mig-a", "assistant");
  const b = await make(kim.id, "mig-b", "Assistant");
  const c = await make(kim.id, "mig-c", "tester");
  const d = await make(kim.id, "mig-d", "devops");
  const e = await make(lee.id, "mig-e", "manager");
  const helper = await make(kim.id, "mig-h", "helper", a.id);
  for (const statement of backfill.split(/;\s*\n/).filter((part) => part.trim())) await h.prisma.$executeRawUnsafe(statement);
  const nodes = new Map((await h.prisma.nodeAgent.findMany({ where: { id: { in: [a.id, b.id, c.id, d.id, e.id, helper.id] } } })).map((row) => [row.id, row]));
  const roles = await h.prisma.agentRole.findMany({ where: { userId: { in: [kim.id, lee.id] }, deletedAt: null } });
  const byName = (userId: string, name: string) => roles.find((row) => row.userId === userId && row.name === name);
  assert.equal(nodes.get(c.id)!.roleId, tester.id, "an existing role of that name");
  assert.equal(nodes.get(a.id)!.roleId, byName(kim.id, "Assistant")!.id);
  assert.equal(nodes.get(b.id)!.roleId, nodes.get(a.id)!.roleId, "one role for one name in any case");
  assert.deepEqual([nodes.get(a.id)!.role, nodes.get(c.id)!.role], ["Assistant", "Tester"], "the node shows its role's name");
  assert.equal(byName(kim.id, "Devops")?.slug, "devops-node", "a slug taken by a role in Trash gets another");
  assert.equal(nodes.get(d.id)!.roleId, byName(kim.id, "Devops")!.id);
  assert.equal(byName(lee.id, "Manager")?.leads, false, "never a lead role");
  assert.equal(nodes.get(e.id)!.roleId, byName(lee.id, "Manager")!.id);
  assert.equal(nodes.get(helper.id)!.roleId, null, "a helper has no role");
  assert.equal(roles.filter((row) => row.userId === kim.id).length, 3, "Tester, Assistant and Devops");
});
