/**
 * A crew that is quiet and does not stall (docs/35 §6.2 "Who sees what", the crew-brain v3 contract, WS-B), end to
 * end against an in-memory database with the model scripted: a step that blocks while another works wakes the
 * lead at once and its words go on the plan card; a lead turn that changes a live plan says so on the card, not in
 * the chat, while a direct answer still posts; a step's question of fact goes to the lead, not to the owner; a
 * plan step's permission card carries its plan; a step whose model runs on an offline computer waits for it; and
 * "stop all" counts plans, not nodes.
 */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { randomBytes } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { RuntimeTurn } from "../lib/model-turn.js";
import { crewPlan } from "../test/crew-plans.js";

const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns, abortAllTurns, recoverTurns } = await import("./queue.js");
const { resetHeuristicsCache } = await import("./heuristics.js");
const { sseHub } = await import("../lib/sse.js");
after(() => h.close());

type Call = { name: string; arguments: Record<string, unknown> };
type Step = { calls?: Call[]; text?: string; then?: string; wait?: Promise<void> };
/** `tools`: the tools offered; `history`: the messages before this turn's own; `size`: characters of the prompt and the tool list. */
type Seen = { slug: string; transcript: string; tools: string[]; history: number; size: number };
let script: (turn: Seen) => Step = () => ({ text: "ok" });
const seen: Seen[] = [];

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const system = messages.filter((row) => row.role === "system").map((row) => String(row.content)).join("\n");
  const slug = /You are .+? \(@([a-z0-9-]+)\), (?:an Ensemble Node|a temporary helper)/.exec(system)?.[1] ?? "?";
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  const chatTools = (args.chatTools ?? []) as Array<{ function: { name: string } }>;
  const lastUser = messages.map((row) => row.role).lastIndexOf("user");
  const current: Seen = { slug, transcript, tools: chatTools.map((spec) => spec.function.name), history: messages.slice(0, lastUser).filter((row) => row.role !== "system").length, size: JSON.stringify(messages).length + JSON.stringify(chatTools).length };
  if (!second) seen.push(current);
  const step = script(current);
  if (!second && step.wait) {
    await Promise.race([step.wait, new Promise<void>((resolve) => args.signal?.addEventListener("abort", () => resolve(), { once: true }))]);
    if (args.signal?.aborted) {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    }
  }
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

/** Slow turns still held when a test ends (it failed early): let go, so the next test starts clean. */
const held: Array<() => void> = [];

afterEach(async () => {
  for (const release of held.splice(0)) release();
  // Turns still waiting for a computer stop waiting.
  await h.prisma.nodeTurn.updateMany({ where: { status: "queued", outcome: "offline" }, data: { status: "failed", outcome: "cancelled" } });
  abortAllTurns();
  await settleTurns();
  seen.length = 0;
  delete process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG;
  resetHeuristicsCache();
});

const json = (response: LightMyRequestResponse) => response.json() as any;

async function until<T>(check: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function later(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => (release = resolve));
  held.push(release);
  return { promise, release };
}

async function person(name: string): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, emailVerifiedAt: new Date() } });
  return user;
}

async function crewOf(user: HttpUser, templates: string[], lead = 0) {
  const ids: string[] = [];
  for (const templateId of templates) {
    const made = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId } });
    assert.equal(made.statusCode, 201, made.body);
    ids.push((json(made) as { node: { id: string } }).node.id);
  }
  const made = await user.inject({ method: "POST", url: "/api/node/crews", payload: { title: `Crew ${randomBytes(3).toString("hex")}`, nodeIds: ids, leadNodeId: ids[lead] } });
  assert.equal(made.statusCode, 201, made.body);
  return { ids, crew: json(made).room as { id: string } };
}

async function post(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response).message as { id: string };
}

async function read(user: HttpUser, roomId: string) {
  const response = await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` });
  assert.equal(response.statusCode, 200, response.body);
  return json(response).messages as Array<{ id: string; kind: string; body: string; authorKind: string; authorNodeId: string | null; planId?: string | null; data: any }>;
}

/** What the owner reads in the timeline after their request: no card shown inside the plan card. */
async function visible(user: HttpUser, roomId: string, after: string) {
  const rows = await read(user, roomId);
  return rows.slice(rows.findIndex((row) => row.id === after) + 1).filter((row) => !row.planId && row.authorKind !== "human");
}

const report = (outcome: "done" | "blocked", summary: string): Step => ({ calls: [{ name: "node_step_report", arguments: { outcome, summary } }], then: "(no reply)" });
/** A crew lead hands work over with node_plan (its tier has no node_delegate, node/lead-tier.ts): one build step per entry unless a kind is given. */
const crewSteps = (...steps: Array<{ to: string; brief: string; kind?: string }>): Call => crewPlan(steps.map((step) => ({ kind: "build", ...step })));
const planCard = async (user: HttpUser, roomId: string) => (await read(user, roomId)).filter((row) => row.kind === "plan").at(-1)!;

test("F1: a step that blocks while another works wakes the lead at once; its words go on the plan card, and the owner is asked only once nothing else runs", async () => {
  const ines = await person("Ines");
  const { crew } = await crewOf(ines, ["manager", "feature-engineer", "feature-engineer"]);
  const slowA = later();
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("two parts")) return { calls: [crewSteps({ to: "builder", brief: "Part A." }, { to: "builder-2", brief: "Part B." })], then: "Plan: A and B side by side." };
    if (turn.slug === "manager" && turn.transcript.includes("ended stuck while other steps still work")) return { text: "Left @builder-2's step for now: it needs the deploy key." };
    if (turn.slug === "manager" && turn.transcript.includes("your re-plan turn")) return { text: "A second turn for the same step." };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "A is in. B is not: it needs the deploy key." };
    if (turn.slug === "builder") return { ...report("done", "A is in."), wait: slowA.promise };
    // Only the owner can give the key (blockedBy missing_access): left by the lead, it goes to the owner without another try.
    if (turn.slug === "builder-2") return { calls: [{ name: "node_step_report", arguments: { outcome: "blocked", summary: "No access to the repository: the deploy key is missing.", blockedBy: "missing_access" } }], then: "(no reply)" };
    return { text: "unexpected" };
  };
  const asked = await post(ines, crew.id, "@manager two parts, A and B, side by side");
  // While @builder still works, its lead hears of @builder-2's block: no waiting for the plan to go quiet.
  await until(() => seen.some((row) => row.slug === "manager" && row.transcript.includes("ended stuck while other steps still work")), "the lead's unblock turn");
  const unblock = seen.find((row) => row.transcript.includes("ended stuck while other steps still work"))!;
  assert.match(unblock.transcript, /step s\d+-[0-9a-f]+: @builder-2 \(build, blocked\): No access to the repository/);
  assert.match(unblock.transcript, /Still going:\n- @builder \(build, working\)/);
  const noted = await until(async () => {
    const card = await planCard(ines, crew.id);
    return card.data.note ? card : null;
  }, "the note on the plan card");
  assert.equal(noted.data.note.text, "Left @builder-2's step for now: it needs the deploy key.");
  assert.equal(noted.data.steps.find((row: { handle: string }) => row.handle === "builder").status, "working");
  assert.deepEqual((await visible(ines, crew.id, asked.id)).map((row) => row.kind), ["plan"], "the lead's words are on the card, not in the chat");

  slowA.release();
  await settleTurns();
  assert.ok(!seen.some((row) => row.transcript.includes("your re-plan turn")), "its unblock turn was the lead's turn for that step: no second one");
  // Nothing else can run: the owner gets the one decision.
  const decision = (await read(ines, crew.id)).find((row) => row.kind === "approval" && row.data.type === "plan_decision");
  assert.ok(decision, "the owner's card for the stuck step");
  const answered = await ines.inject({ method: "POST", url: `/api/node/approvals/${decision.id}`, payload: { decision: "discard" } });
  assert.equal(answered.statusCode, 200, answered.body);
  await settleTurns();
  const shown = await visible(ines, crew.id, asked.id);
  assert.deepEqual(shown.map((row) => row.kind), ["plan", "approval", "text"], "the plan card, the one decision, the one report");
  assert.equal(shown.at(-1)!.body, "A is in. B is not: it needs the deploy key.");
  const decided = await h.prisma.nodeDecision.findFirst({ where: { userId: ines.id, kind: "posting" } });
  assert.deepEqual(decided?.choice, { action: "note", why: "unblock" }, "the posting budget's choice is recorded");
});

test("a lead turn that changes a live plan says so on the card; a direct answer still posts", async () => {
  const ines = await person("Ines");
  const { crew } = await crewOf(ines, ["manager", "feature-engineer", "tester"]);
  const slow = later();
  let planId = "";
  let buildStep = "";
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("build the importer")) return { calls: [crewSteps({ to: "builder", brief: "Build the importer." })], then: "Plan: @builder builds it." };
    if (turn.slug === "manager" && turn.transcript.includes("also test it")) {
      return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "t9", to: "tester", brief: "Test the importer.", kind: "verify", after: [buildStep], verifies: buildStep }] } }], then: "Added a test step after the build." };
    }
    if (turn.slug === "manager" && turn.transcript.includes("how long")) return { text: "About ten minutes: the build is half done." };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "The importer is built and tested." };
    if (turn.slug === "builder") return { ...report("done", "Built."), wait: slow.promise };
    if (turn.slug === "tester") return { calls: [{ name: "node_step_report", arguments: { outcome: "pass", summary: "Imports pass.", checks: [{ name: "imports a CSV", verdict: "pass", strength: "A" }] } }], then: "(no reply)" };
    return { text: "unexpected" };
  };
  const asked = await post(ines, crew.id, "@manager build the importer");
  const plan = await until(() => h.prisma.nodeMission.findFirst({ where: { userId: ines.id, status: "running" }, include: { steps: true } }), "the plan");
  planId = plan.id;
  buildStep = plan.steps[0]!.id;
  await post(ines, crew.id, "also test it");
  await until(async () => (await planCard(ines, crew.id)).data.note, "the note on the plan card");
  assert.equal((await planCard(ines, crew.id)).data.note.text, "Added a test step after the build.");
  assert.equal((await planCard(ines, crew.id)).data.steps.length, 2, "the change was made");
  await post(ines, crew.id, "how long?");
  await until(async () => (await visible(ines, crew.id, asked.id)).some((row) => row.kind === "text"), "the direct answer");
  slow.release();
  await settleTurns();
  const texts = (await visible(ines, crew.id, asked.id)).filter((row) => row.kind === "text").map((row) => row.body);
  assert.deepEqual(texts, ["About ten minutes: the build is half done.", "The importer is built and tested."], "the direct answer and the report post; the change of plan is on the card");
  const decided = await h.prisma.nodeDecision.findMany({ where: { userId: ines.id, kind: "posting" }, select: { choice: true } });
  assert.deepEqual(decided.map((row) => row.choice), [{ action: "note", why: "plan_changed" }]);
});

test("stop all counts plans, not nodes", async () => {
  const ines = await person("Ines");
  // The members first and the lead last: each member's steps stop before the lead's whole plan does.
  const { crew } = await crewOf(ines, ["feature-engineer", "feature-engineer", "manager"], 2);
  const slow = later();
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("two parts")) return { calls: [crewSteps({ to: "builder", brief: "Part A." }, { to: "builder-2", brief: "Part B." })], then: "Plan: A and B." };
    if (turn.slug === "builder" || turn.slug === "builder-2") return { ...report("done", "Done."), wait: slow.promise };
    return { text: "(no reply)" };
  };
  await post(ines, crew.id, "@manager two parts, A and B");
  await until(() => seen.filter((row) => row.slug.startsWith("builder")).length === 2, "both builders working");
  await post(ines, crew.id, "stop all");
  slow.release();
  await settleTurns();
  const line = (await read(ines, crew.id)).filter((row) => row.kind === "status").at(-1)!;
  assert.match(line.body, /^Stopped 1 plan\b/, line.body);
});

test("a step whose model runs on an offline computer waits for it, says so on the card, and runs once it is back; never the raw error", async () => {
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ offline: { checkSeconds: 5, waitMinutes: 30 } });
  resetHeuristicsCache();
  const ines = await person("Ines");
  const key = await h.asToken(ines, "device");
  const copilot = { id: "copilot-cli", via: "cli", version: "1.0.200", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra" }], typedModels: true, checkedAt: new Date().toISOString() };
  const laptop = await h.prisma.device.create({
    data: { userId: ines.id, name: "Ines's laptop", platform: "linux", appVersion: "cli-0.9.0", tokenId: key.id, lastSeenAt: new Date(Date.now() - 3 * 3600_000), capabilities: { assistantTurns: 6, agents: [copilot] } },
  });
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { provider: "copilot-cli", model: "gpt-6.1-terra" } });
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("add the task")) return { calls: [crewSteps({ to: "builder", brief: "Add a task “Renew the domain” to the owner's board.", kind: "other" })], then: "Plan: @builder adds it." };
    return { text: "Done: the task is on the board." };
  };
  const asked = await post(ines, crew.id, "@manager add the task");
  const parked = await until(() => h.prisma.nodeTurn.findFirst({ where: { nodeId: ids[1]!, status: "queued", outcome: "offline" } }), "the step's turn waiting for the computer");
  abortAllTurns();
  await settleTurns();
  const card = await planCard(ines, crew.id);
  const step = card.data.steps[0];
  assert.equal(step.status, "working", "not blocked");
  assert.equal(step.progress, "Waiting for Ines's laptop to come back online.");
  const shown = await visible(ines, crew.id, asked.id);
  assert.deepEqual(shown.map((row) => row.kind), ["plan"], "no error in the chat");
  assert.ok(!JSON.stringify(shown).includes("none is online"));

  // The computer is back: the step's turn runs there.
  await h.prisma.device.update({ where: { id: laptop.id }, data: { lastSeenAt: new Date() } });
  await h.prisma.nodeTurn.update({ where: { id: parked.id }, data: { runAfter: new Date() } });
  const failures: unknown[] = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${laptop.id}` || frame.event !== "assistant.turn") return;
    const id = String((frame.data as { id?: unknown }).id);
    setTimeout(
      () =>
        void (async () => {
          assert.equal((await key.inject({ method: "GET", url: `/api/devices/self/assistant-turns/${id}` })).statusCode, 200);
          const tool = await key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/tool`, payload: { name: "node_step_report", input: { outcome: "done", summary: "Added “Renew the domain”." } } });
          assert.equal(tool.statusCode, 200, tool.body);
          const result = { text: "Checking the board…\n\n(no reply)", model: "gpt-6.1-terra", tokensIn: 10, tokensOut: 2, costUsd: null, resumed: false };
          assert.equal((await key.inject({ method: "POST", url: `/api/devices/self/assistant-turns/${id}/done`, payload: { result } })).statusCode, 200);
        })().catch((error: unknown) => failures.push(error)),
      5,
    );
  });
  try {
    await recoverTurns(h.app);
    await until(async () => (await planCard(ines, crew.id)).data.steps[0].status === "done", "the step done", 20_000);
    await settleTurns();
  } finally {
    stop();
  }
  assert.deepEqual(failures, []);
  assert.equal((await planCard(ines, crew.id)).data.steps[0].result, "Added “Renew the domain”.");
});

test("past its longest wait, a step on an offline computer ends blocked with words for its lead, not the raw error", async () => {
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ offline: { checkSeconds: 5, waitMinutes: 1 } });
  resetHeuristicsCache();
  const ines = await person("Ines");
  const key = await h.asToken(ines, "device");
  await h.prisma.device.create({ data: { userId: ines.id, name: "Ines's laptop", platform: "linux", appVersion: "cli-0.9.0", tokenId: key.id, lastSeenAt: new Date(Date.now() - 3 * 3600_000), capabilities: { assistantTurns: 6, agents: [] } } });
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { provider: "copilot-cli", model: "gpt-6.1-terra" } });
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("add the task")) return { calls: [crewSteps({ to: "builder", brief: "Add the task.", kind: "other" })], then: "Plan: @builder adds it." };
    return { text: "(no reply)" };
  };
  await post(ines, crew.id, "@manager add the task");
  const parked = await until(() => h.prisma.nodeTurn.findFirst({ where: { nodeId: ids[1]!, status: "queued", outcome: "offline" } }), "the step's turn waiting");
  abortAllTurns();
  await settleTurns();
  // It has waited its longest: the next try gives up.
  const first = parked.originTurnId ?? parked.id;
  await h.prisma.nodeTurn.update({ where: { id: first }, data: { createdAt: new Date(Date.now() - 2 * 60_000), finishedAt: new Date(Date.now() - 2 * 60_000) } });
  await h.prisma.nodeTurn.update({ where: { id: parked.id }, data: { runAfter: new Date() } });
  await recoverTurns(h.app);
  await until(async () => (await planCard(ines, crew.id)).data.steps[0].status === "blocked", "the step blocked");
  await settleTurns();
  const step = (await planCard(ines, crew.id)).data.steps[0];
  assert.match(step.result, /Ines's laptop was offline for 2 minutes, so this could not go on/);
  assert.doesNotMatch(step.result, /none is online|Open Ensemble on it/);
});

test("a plan step's question of fact goes to the lead, which takes the agent's suggestion in a slim turn; its permission card carries the plan", async (t) => {
  const ines = await person("Ines");
  const key = await h.asToken(ines, "device");
  const laptop = await h.prisma.device.create({ data: { userId: ines.id, name: "Ines's laptop", platform: "linux", tokenId: key.id, lastSeenAt: new Date(), capabilities: { folders: ["app"], engines: ["copilot"] } as never } });
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer"]);
  const slow = later();
  let decisionId = "";
  script = (turn) => {
    // The question turn quotes the owner's words too: it is told apart by its question.
    if (turn.slug === "manager" && turn.transcript.includes("coding agent")) return { calls: [{ name: "node_answer_question", arguments: { decision: decisionId, answer: "vitest", quote: "vitest", source: "default" } }], then: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("ship the fix")) return { calls: [crewSteps({ to: "builder", brief: "Fix the login bug." })], then: "Plan: @builder fixes it." };
    if (turn.slug === "builder") return { ...report("done", "Fixed."), wait: slow.promise };
    return { text: "(no reply)" };
  };
  await post(ines, crew.id, "@manager ship the fix");
  const mission = await until(() => h.prisma.nodeMission.findFirst({ where: { userId: ines.id, status: "running" }, include: { steps: true } }), "the plan");
  await until(() => seen.some((row) => row.slug === "builder"), "the builder working");
  // The builder's coding run, on the laptop, for its step.
  const task = await h.prisma.task.create({ data: { userId: ines.id, title: "Fix the login bug" } });
  const leaseToken = randomBytes(8).toString("hex");
  const job = await h.prisma.workspaceJob.create({
    data: { userId: ines.id, taskId: task.id, deviceId: laptop.id, kind: "code", executionMode: "sandbox", model: "copilot", provider: "copilot", status: "running", leaseOwner: laptop.id, leaseUntil: new Date(Date.now() + 600_000), leaseToken },
  });
  await h.prisma.nodeRun.create({ data: { userId: ines.id, nodeId: ids[1]!, roomId: crew.id, jobId: job.id, taskId: task.id, status: "running", planId: mission.id, planStep: mission.steps[0]!.id } });
  const notices = await h.prisma.notification.count({ where: { userId: ines.id, kind: "decision" } });
  const question = await key.inject({ method: "POST", url: `/api/devices/self/jobs/${job.id}/ask`, payload: { leaseToken, title: "Which test runner should I use?", event: "question", options: ["vitest", "jest"], recommended: "vitest", tier: "ordinary" } });
  assert.equal(question.statusCode, 201, question.body);
  decisionId = json(question).decisionId;
  await until(async () => (await h.prisma.agentDecision.findUnique({ where: { id: decisionId } }))?.status === "decided", "the lead's answer");
  // The slim tier: the question and what the lead may quote, in a conversation of its own, with only the answer and a few reads.
  const planning = seen.find((row) => row.slug === "manager" && row.transcript.includes("ship the fix"))!;
  const asked = seen.find((row) => row.slug === "manager" && row.transcript.includes("coding agent"))!;
  assert.match(asked.transcript, /asks: “Which test runner should I use\?” \(options: “vitest”, “jest”\); it suggests “vitest”/);
  assert.match(asked.transcript, /Your owner's words \(source owner\):\n“@manager ship the fix”/);
  assert.match(asked.transcript, /The step's brief \(source step\):\nFix the login bug\./);
  assert.match(asked.transcript, /On the board:\n- s1-[0-9a-f]{6} build @builder: working/);
  assert.doesNotMatch(asked.transcript, /The crew board|Your work board/, "no boards");
  assert.equal(asked.history, 0, "no history of the crew's conversation");
  assert.ok(asked.tools.includes("node_answer_question"));
  assert.ok(asked.tools.every((name) => name === "node_answer_question" || name === "node_computer_files" || /^hub_(read|search)_/.test(name)), asked.tools.join(", "));
  assert.ok(asked.tools.length <= 6, asked.tools.join(", "));
  t.diagnostic(`question turn: ${asked.tools.length} tools, ${asked.size} characters; the lead's planning turn: ${planning.tools.length} tools, ${planning.size} characters`);
  assert.ok(asked.size < planning.size / 2, `${asked.size} against ${planning.size}`);
  const answered = await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: decisionId } });
  assert.equal(answered.reason, "vitest");
  assert.equal((answered.detail as { answeredBy?: { source?: string } }).answeredBy?.source, "default");
  assert.equal(await h.prisma.nodeMessage.count({ where: { roomId: crew.id, kind: "approval", data: { path: ["decisionId"], equals: decisionId } } }), 0, "no card for the owner");
  assert.equal(await h.prisma.notification.count({ where: { userId: ines.id, kind: "decision" } }), notices, "and no alert");

  // A permission is never the lead's: it is the owner's card, inside the plan card.
  const permission = await key.inject({ method: "POST", url: `/api/devices/self/jobs/${job.id}/ask`, payload: { leaseToken, title: "Push to origin/dev?", command: "git push origin dev", event: "permission", tier: "ordinary" } });
  assert.equal(permission.statusCode, 201, permission.body);
  const card = await until(() => h.prisma.nodeMessage.findFirst({ where: { roomId: crew.id, kind: "approval", data: { path: ["decisionId"], equals: json(permission).decisionId } } }), "the permission card");
  assert.equal(card.planId, mission.id);
  slow.release();
  await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "cancelled" } });
});

/** A paired laptop that is off (seen three hours ago), and a crew whose builder thinks on Copilot there. */
async function offlineCrew(name: string, templates = ["manager", "feature-engineer"], onLaptop: number[] = [1]) {
  const owner = await person(name);
  const key = await h.asToken(owner, "device");
  await h.prisma.device.create({ data: { userId: owner.id, name: `${name}'s laptop`, platform: "linux", appVersion: "cli-0.9.0", tokenId: key.id, lastSeenAt: new Date(Date.now() - 3 * 3600_000), capabilities: { assistantTurns: 6, agents: [] } } });
  const made = await crewOf(owner, templates);
  for (const index of onLaptop) await h.prisma.nodeAgent.update({ where: { id: made.ids[index]! }, data: { provider: "copilot-cli", model: "gpt-6.1-terra" } });
  return { owner, ...made };
}

test("a computer that goes to sleep 40 minutes into a step's turn is waited for from then, not from when the turn began", async () => {
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ offline: { checkSeconds: 5, waitMinutes: 30 } });
  resetHeuristicsCache();
  const { owner, ids, crew } = await offlineCrew("Oona");
  script = (turn) => (turn.slug === "manager" && turn.transcript.includes("add the task") ? { calls: [crewSteps({ to: "builder", brief: "Add the task.", kind: "other" })], then: "Plan: @builder adds it." } : { text: "(no reply)" });
  await post(owner, crew.id, "@manager add the task");
  const parked = await until(() => h.prisma.nodeTurn.findFirst({ where: { nodeId: ids[1]!, status: "queued", outcome: "offline" } }), "the step's turn waiting");
  abortAllTurns();
  await settleTurns();
  // The turn chain began 40 minutes ago; the computer went away just now.
  await h.prisma.nodeTurn.update({ where: { id: parked.originTurnId ?? parked.id }, data: { createdAt: new Date(Date.now() - 40 * 60_000) } });
  await h.prisma.nodeTurn.update({ where: { id: parked.id }, data: { runAfter: new Date() } });
  await recoverTurns(h.app);
  await until(() => h.prisma.nodeTurn.findFirst({ where: { nodeId: ids[1]!, status: "queued", outcome: "offline", runAfter: { gt: new Date() } } }), "the turn still waiting");
  assert.equal((await planCard(owner, crew.id)).data.steps[0].status, "working", "not given up");
});

test("a run's end that gives up on an offline computer tells its owner, and a report that gives up is not a silent end of the plan", async () => {
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ offline: { checkSeconds: 5, waitMinutes: 1 } });
  resetHeuristicsCache();
  const { owner, ids, crew } = await offlineCrew("Pia", ["manager", "feature-engineer"], []);
  const giveUp = async (nodeId: string) => {
    const parked = await until(() => h.prisma.nodeTurn.findFirst({ where: { nodeId, status: "queued", outcome: "offline" } }), "a turn waiting for the computer");
    abortAllTurns();
    await settleTurns();
    const long = new Date(Date.now() - 2 * 60_000);
    await h.prisma.nodeTurn.updateMany({ where: { OR: [{ id: parked.originTurnId ?? parked.id }, { originTurnId: parked.originTurnId ?? parked.id }] }, data: { createdAt: long, finishedAt: long } });
    await h.prisma.nodeTurn.update({ where: { id: parked.id }, data: { runAfter: new Date() } });
    await recoverTurns(h.app);
    await settleTurns();
  };
  // A run outside a plan ended while the node's computer was off.
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { provider: "copilot-cli", model: "gpt-6.1-terra" } });
  const { enqueueTurn } = await import("./queue.js");
  await enqueueTurn(h.app, { nodeId: ids[1]!, roomId: crew.id, reason: "run", note: "Your agent run ended (succeeded): Renamed the setting." });
  await giveUp(ids[1]!);
  const notices = (await read(owner, crew.id)).filter((row) => row.kind === "error" && row.authorNodeId === ids[1]);
  assert.equal(notices.length, 1, "its owner hears it");
  assert.match(notices[0]!.body, /Pia's laptop was offline for 2 minutes/);
  assert.match(notices[0]!.body, /Ask @builder again once Pia's laptop is back/);

  // The plan's work is done, and its lead's report waits for the computer, then gives up.
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { provider: null, model: null } });
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("add the task")) return { calls: [crewSteps({ to: "builder", brief: "Add the task.", kind: "other" })], then: "Plan: @builder adds it." };
    if (turn.slug === "builder") return report("done", "Added the task.");
    return { text: "(no reply)" };
  };
  const slow = later();
  const original = script;
  script = (turn) => (turn.slug === "builder" ? { ...report("done", "Added the task."), wait: slow.promise } : original(turn));
  await post(owner, crew.id, "@manager add the task");
  await until(() => seen.find((row) => row.slug === "builder"), "the step");
  await h.prisma.nodeAgent.update({ where: { id: ids[0]! }, data: { provider: "copilot-cli", model: "gpt-6.1-terra" } });
  slow.release();
  await giveUp(ids[0]!);
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: crew.id } });
  assert.equal(mission.status, "reporting", "the plan waits for its report; it did not end without one");
  assert.equal(mission.note, null, "the card no longer says it waits for the computer");
  const said = (await read(owner, crew.id)).filter((row) => row.kind === "error" && row.authorNodeId === ids[0]);
  assert.match(said.at(-1)?.body ?? "", /could not write the plan's report: Pia's laptop was offline/);
});

test("questions held for a lead are found however many other questions wait, oldest first", async () => {
  const { releaseHeldQuestions } = await import("./run-decisions.js");
  const ines = await person("Ines");
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer"]);
  const old = new Date(Date.now() - 3_600_000);
  const later = new Date(Date.now() + 86_400_000);
  // Many questions of other people's runs wait, none held for a lead.
  const other = await person("Otto");
  await h.prisma.agentDecision.createMany({ data: Array.from({ length: 120 }, (_, index) => ({ userId: other.id, source: "ensemble", event: "question", toolName: "Question", title: `Other question ${index}`, status: "pending", requestedAt: old, expiresAt: later })) });
  // One held for Ines's lead, whose turn is over: it goes to Ines now.
  const jobId = `job-${randomBytes(4).toString("hex")}`;
  await h.prisma.nodeRun.create({ data: { userId: ines.id, nodeId: ids[1]!, roomId: crew.id, jobId, taskId: `task-${jobId}` } });
  const held = await h.prisma.agentDecision.create({ data: { userId: ines.id, source: "ensemble", event: "question", toolName: "Question", title: "Which test runner should I use?", sessionId: jobId, status: "pending", requestedAt: old, expiresAt: later, detail: { heldForLead: { nodeId: ids[0]!, turnId: "00000000-0000-4000-8000-000000000000" } } } });
  assert.ok((await releaseHeldQuestions(h.app, { olderThanMs: 60_000 })) >= 1);
  const cards = (await read(ines, crew.id)).filter((row) => row.kind === "approval" && JSON.stringify(row.data).includes(held.id));
  assert.equal(cards.length, 1, "its owner's card");
  // It is its owner's now: no longer held for the lead, and never released again.
  const after = await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: held.id } });
  assert.equal((after.detail as { heldForLead?: unknown }).heldForLead, undefined);
  assert.equal(await releaseHeldQuestions(h.app, { olderThanMs: 60_000 }), 0);
});

test("a card inside a plan card counts as unread only while it waits for its owner; status lines never do", async () => {
  const { postMessage } = await import("./store.js");
  const ines = await person("Ines");
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer"]);
  const unread = async () => (json(await ines.inject({ method: "GET", url: "/api/node/rooms" })).rooms as Array<{ id: string; unread: number }>).find((row) => row.id === crew.id)!.unread;
  const { message: card } = await postMessage(h.prisma, { roomId: crew.id, userId: ines.id, authorKind: "node", authorNodeId: ids[0]!, kind: "plan", body: "Plan", data: {} });
  await ines.inject({ method: "POST", url: `/api/node/rooms/${crew.id}/read`, payload: { seq: card.seq } });
  const before = await unread();
  const { message: ask } = await postMessage(h.prisma, { roomId: crew.id, userId: ines.id, authorKind: "node", authorNodeId: ids[1]!, kind: "approval", body: "@builder wants to run commands in graphkit", data: { type: "computer", status: "pending" }, planId: card.id, visibleTo: [ines.id] });
  await postMessage(h.prisma, { roomId: crew.id, userId: ines.id, authorKind: "node", authorNodeId: ids[1]!, kind: "run", body: "Run", data: {}, planId: card.id });
  await postMessage(h.prisma, { roomId: crew.id, userId: ines.id, authorKind: "node", kind: "status", body: "@builder joined", data: {} });
  assert.equal(await unread(), before + 1, "the waiting card counts; the step's run card and the status line do not");
  await h.prisma.nodeMessage.update({ where: { id: ask.id }, data: { data: { type: "computer", status: "allowed" } } });
  assert.equal(await unread(), before, "answered: it is the plan card's again");
});

test("one card for a plan's folder that two members asked about names both, each with its latest command", async () => {
  const { postMessage } = await import("./store.js");
  const { askOwner, computerCard } = await import("./device-tool-decisions.js");
  const ines = await person("Ines");
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer", "tester"]);
  const { message: plan } = await postMessage(h.prisma, { roomId: crew.id, userId: ines.id, authorKind: "node", authorNodeId: ids[0]!, kind: "plan", body: "Plan", data: {} });
  await h.prisma.nodeMission.create({ data: { id: plan.id, userId: ines.id, leadNodeId: ids[0]!, originRoomId: crew.id, status: "running", goal: "graphkit", constraints: { folder: "~/ensemble-workspace/graphkit" } } });
  // The computer says its home folder, so the plan's "~/" folder is known there.
  const key = await h.asToken(ines, "device");
  const laptop = await h.prisma.device.create({ data: { userId: ines.id, name: "Laptop", platform: "linux", tokenId: key.id, lastSeenAt: new Date(), capabilities: { home: "/home/ines" } } });
  const ask = async (index: number, slug: string, call: string) => {
    const card = { nodeId: ids[index]!, nodeSlug: slug, roomId: crew.id, private: false, planId: plan.id, planStep: `s${index}`, mission: plan.id, deviceId: laptop.id, deviceName: "Laptop", capability: "run" as const, target: "/home/ines/ensemble-workspace/graphkit", label: "graphkit", scope: "folder" as const };
    const { row } = await askOwner(h.app, ines.id, card, call, false);
    return computerCard(h.app, row, { node: { id: ids[index]!, slug, userId: ines.id }, roomId: crew.id, private: false, rootMessageId: null, call, planId: plan.id, planStep: `s${index}` });
  };
  const first = await ask(2, "tester", "Run: pytest");
  const merged = await ask(1, "builder", "Write: graphkit/paths.py");
  assert.equal(merged.id, first.id, "one card for the plan's folder");
  assert.match(merged.body, /^@tester and @builder want to run commands in graphkit/);
  const askers = (merged.data as { askers?: Array<{ handle: string; call: string }> }).askers ?? [];
  assert.deepEqual(askers.map((row) => [row.handle, row.call]), [["tester", "Run: pytest"], ["builder", "Write: graphkit/paths.py"]]);
  const again = await ask(2, "tester", "Run: pytest -k bfs");
  assert.deepEqual(((again.data as { askers?: Array<{ handle: string; call: string }> }).askers ?? []).map((row) => [row.handle, row.call]), [["tester", "Run: pytest -k bfs"], ["builder", "Write: graphkit/paths.py"]], "each member's latest");
});

test("a push asked about by an older computer as a folder question still gets Allow once only, and no answer covers the next one", async () => {
  const { askOwner, grantScope } = await import("./device-tool-decisions.js");
  const ines = await person("Ines");
  const { ids, crew } = await crewOf(ines, ["manager", "feature-engineer"]);
  const base = { nodeId: ids[1]!, nodeSlug: "builder", roomId: crew.id, private: false, planId: null, planStep: null, mission: "conversation", deviceId: "laptop", deviceName: "Laptop", target: "/home/ines/ensemble-workspace/graphkit", label: "graphkit", scope: "folder" as const };
  // The computer's tools (CLI 0.9.3 asks for the folder, with the command in the call).
  const device = await askOwner(h.app, ines.id, { ...base, capability: "run" as const }, "Run: git -C . push origin main", false);
  assert.deepEqual((device.row.detail as { options: string[] }).options, ["Once"]);
  // The agent's own shell on an older computer: a write ask for the folder whose operation is the push.
  const own = await askOwner(h.app, ines.id, { ...base, capability: "run" as const, own: { what: "run commands", kind: "write" as const } }, "Run: npm publish\nIn: ~/ensemble-workspace/graphkit", false);
  assert.deepEqual((own.row.detail as { options: string[] }).options, ["Allow once"]);
  // Even an answer naming a wider choice is only for this call.
  assert.equal(grantScope({ decision: "allow", reason: "Always for this folder", detail: device.row.detail }), "once");
  assert.equal(grantScope({ decision: "allow", reason: "Allow changes and commands", detail: own.row.detail }), "once");
  // A local command keeps its usual choices.
  const local = await askOwner(h.app, ines.id, { ...base, capability: "run" as const, deviceId: "laptop-2" }, "Run: npm test", false);
  assert.ok((local.row.detail as { options: string[] }).options.length > 1);
});

test("a turn that queued for 35 minutes and then finds the computer offline starts its wait then", async () => {
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ offline: { checkSeconds: 5, waitMinutes: 30 } });
  resetHeuristicsCache();
  const { parkOffline } = await import("./queue.js");
  const { owner, ids, crew } = await offlineCrew("Quinn");
  // It waited in line for 35 minutes, ran just now, and its computer was off: its first try ends offline now.
  const turn = await h.prisma.nodeTurn.create({ data: { userId: owner.id, nodeId: ids[1]!, roomId: crew.id, reason: "run", note: "Your agent run ended.", status: "failed", outcome: "offline", createdAt: new Date(Date.now() - 35 * 60_000), finishedAt: new Date() } });
  assert.equal(await parkOffline(h.app, turn, "Quinn's laptop"), true, "it waits, rather than giving up at once");
  assert.ok(await h.prisma.nodeTurn.findFirst({ where: { originTurnId: turn.id, status: "queued", outcome: "offline" } }));
});
