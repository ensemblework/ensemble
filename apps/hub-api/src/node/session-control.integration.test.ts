/**
 * Ensemble Node's session control end to end against an in-memory database, with the model scripted and
 * the computer played through the device routes (or jobs updated directly): run settings as asked, sent
 * and observed, and F4 (a session continued with an explicit model and long context keeps both); a
 * setting the computer's agent cannot honour refused once; the session card's routes acting exactly as
 * the node's tools; queue order and the run each claimed run continues, also while claims, reorders,
 * cancels and steers race; the watchdog; a node answering its agent's questions only from a quoted
 * source; and Needs me requests that close with their run, refusing a late answer, first answer winning.
 */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LightMyRequestResponse } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import { crewPlan } from "../test/crew-plans.js";
import type { RuntimeTurn } from "../lib/model-turn.js";

const h = await createHttpHarness();
const { setAskRuntimeStreamForTests } = await import("../lib/model-turn.js");
const { settleTurns } = await import("./queue.js");
const { saveSettings } = await import("../lib/settings.js");
const { RunProfile } = await import("@ensemble/shared-types");
const { refreshRunCard, refreshRunSettings, settingsLine } = await import("./settings.js");
const { checkSessions, setWatchdogForTests, WATCHDOG } = await import("./watchdog.js");
const { sessionEvents } = await import("./session-queue.js");
const { sweepExpiredDeviceLeases } = await import("../devices/lease.js");
const { WORK_ENDED } = await import("../lib/decisions.js");
after(() => h.close());

type Call = { name: string; arguments: Record<string, unknown> };
type Step = { calls?: Call[]; text?: string; then?: string };
type Seen = { slug: string; transcript: string; tools: string[] };
let script: (turn: Seen) => Step = () => ({ text: "ok" });
const seen: Seen[] = [];
/** What each tool call returned to the model, in order. */
const results: string[] = [];

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const system = messages.filter((row) => row.role === "system").map((row) => String(row.content)).join("\n");
  const slug = /You are .+? \(@([a-z0-9-]+)\), (?:an Ensemble Node|a temporary helper)/.exec(system)?.[1] ?? "?";
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  const current: Seen = { slug, transcript, tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name) };
  if (second) {
    const tail: string[] = [];
    for (let index = messages.length - 1; index >= 0 && messages[index]!.role === "tool"; index -= 1) tail.unshift(typeof messages[index]!.content === "string" ? (messages[index]!.content as string) : JSON.stringify(messages[index]!.content));
    results.push(...tail);
  } else seen.push(current);
  const step = script(current);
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
  seen.length = 0;
  results.length = 0;
  script = () => ({ text: "(no reply)" });
  // Runs a test left on a computer end, so a real test database can delete its accounts afterwards.
  await h.prisma.workspaceJob.updateMany({ where: { status: { in: ["claimed", "running", "waiting_approval", "stopping"] } }, data: { status: "cancelled", finishedAt: new Date() } });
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
  return json(response) as { node: { id: string; slug: string }; room: { id: string } };
}

async function say(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  await settleTurns();
  return json(response).message as { id: string };
}

async function read(user: HttpUser, roomId: string) {
  const response = await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` });
  assert.equal(response.statusCode, 200, response.body);
  return json(response).messages as Array<{ id: string; kind: string; body: string; authorNodeId: string | null; data: any }>;
}

const COPILOT = {
  id: "copilot-cli",
  via: "cli",
  version: "1.0",
  signedIn: true,
  checkedAt: new Date().toISOString(),
  models: [
    { id: "gpt-6.1-sol", label: "GPT 6.1 Sol", efforts: ["low", "medium", "high", "xhigh"], contexts: [{ id: "default", label: "272K", tokens: 272_000 }, { id: "long_context", label: "1M", tokens: 1_000_000 }] },
    { id: "claude-opus-4.8", label: "Claude Opus 4.8", efforts: ["low", "medium", "high", "xhigh"], contexts: [{ id: "default", label: "200K", tokens: 200_000 }, { id: "long_context", label: "1M", tokens: 1_000_000 }] },
    { id: "gpt-5-mini", label: "GPT-5 mini", efforts: ["low", "medium", "high"], contexts: [{ id: "default", label: "128K", tokens: 128_000 }] },
  ],
};

/** A paired computer sharing the "ensemble" folder, with Claude Code as the default run profile's agent. */
async function laptopFor(user: HttpUser, name: string, agents: unknown[] = []) {
  const key = await h.asToken(user, "device");
  const laptop = await h.prisma.device.create({
    data: { userId: user.id, name, platform: "macos", appVersion: "cli-0.4.30", tokenId: key.id, capabilities: { folders: ["ensemble"], engines: ["claude-code", "codex", "copilot-cli"], sessions: 1, ...(agents.length ? { agents } : {}) } as never, lastSeenAt: new Date() },
  });
  await saveSettings(h.prisma, user.id, { runProfiles: [RunProfile.parse({ id: "careful", name: "Careful", engine: "claude-code", mode: "ask", delivery: "local", deviceId: laptop.id })], defaultRunProfileId: "careful" });
  return { laptop, key };
}

type Spec = { id: string; leaseToken: string; continueFromJobId: string | null; folderLabel: string | null; model: string; reasoningEffort: string | null; contextTier?: string; steer?: { update: string } };
type Device = Awaited<ReturnType<typeof laptopFor>>["key"];

/** The computer claims its next run; null when nothing may start. */
async function claim(key: Device): Promise<Spec | null> {
  const response = await key.inject({ method: "POST", url: "/api/devices/self/claim" });
  if (response.statusCode === 204) return null;
  assert.equal(response.statusCode, 200, response.body);
  return json(response) as Spec;
}

async function complete(key: Device, spec: Spec, outcome: "succeeded" | "failed" | "cancelled" = "succeeded", totals?: Record<string, unknown>) {
  const response = await key.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/complete`, payload: { leaseToken: spec.leaseToken, outcome, summary: "Done.", ...(totals ? { totals } : {}) } });
  assert.equal(response.statusCode, 200, response.body);
}

const call = (name: string, args: Record<string, unknown>, then = "(no reply)"): Step => ({ calls: [{ name, arguments: args }], then });
const startCall = (title: string, prompt: string, extra: Record<string, unknown> = {}) => call("node_session_start", { title, prompt, folder: "ensemble", ...extra });

test("file questions go directly into the editing agent session, queue without interrupting, and retry once", async () => {
  const user = await person("File owner");
  const { laptop, key } = await laptopFor(user, "File laptop", [COPILOT]);
  const { node, room } = await createNode(user, "assistant");
  script = () => startCall("Edit source", "Edit src/main.ts", { agent: "copilot-cli" });
  await say(user, room.id, "Edit the source in my project");
  const run = await h.prisma.nodeRun.findFirstOrThrow({ where: { userId: user.id, nodeId: node.id }, orderBy: { createdAt: "desc" } });
  const active = await claim(key);
  assert.ok(active);
  assert.equal(active.id, run.jobId);
  const fileId = "f".repeat(64);
  await h.prisma.workspaceJob.update({ where: { id: run.jobId }, data: { evidence: { files: [{ path: "src/main.ts", fileId, modifiedAt: new Date().toISOString() }] } } });
  const origin = "http://localhost:3000";
  const source = { kind: "job", id: run.jobId, path: "src/main.ts" };
  const resolved = await user.inject({ method: "POST", url: "/api/node/files/target", headers: { origin }, payload: { source } });
  assert.equal(resolved.statusCode, 200, resolved.body);
  const target = resolved.json().target as { sessionId: string; nodeId: string };
  assert.equal(target.nodeId, node.id);
  assert.equal(target.sessionId, run.sessionId ?? run.jobId);
  const clientId = randomUUID();
  const body = { body: "Why is this value wrong?", clientId, target, fileQuotes: [{ source, from: 4, to: 4, text: "const answer = 41;", hash: null, draft: false }] };
  seen.length = 0;
  const sent = await user.inject({ method: "POST", url: "/api/node/files/query", headers: { origin }, payload: body });
  assert.equal(sent.statusCode, 201, sent.body);
  const repeated = await user.inject({ method: "POST", url: "/api/node/files/query", headers: { origin }, payload: body });
  assert.equal(repeated.statusCode, 200, repeated.body);
  assert.equal(repeated.json().message.id, sent.json().message.id);
  const jobs = await h.prisma.workspaceJob.findMany({ where: { deviceId: laptop.id } });
  assert.equal(jobs.length, 2, "one continuation only");
  assert.equal(jobs.find(job => job.id === run.jobId)?.cancelRequestedAt, null);
  const queued = jobs.find(job => job.id !== run.jobId)!;
  assert.equal(queued.status, "queued");
  assert.equal(queued.continueFromJobId, run.jobId);
  const task = await h.prisma.task.findUniqueOrThrow({ where: { id: queued.taskId } });
  assert.match(task.description, /const answer = 41/);
  assert.match(task.description, /Why is this value wrong/);
  assert.equal(seen.length, 0, "the node model does not relay a direct agent-session query");
  const other = await createNode(user, "researcher");
  const turn = await h.prisma.nodeTurn.create({ data: { userId: user.id, nodeId: other.node.id, roomId: other.room.id, reason: "dm", status: "done" } });
  const changed = await key.inject({ method: "POST", url: "/api/devices/self/node-file-changes", payload: { turnId: turn.id, nodeId: other.node.id, files: [{ fileId, path: source.path, folder: "ensemble", updatedAt: new Date(Date.now() + 1000).toISOString() }] } });
  assert.equal(changed.statusCode, 200, changed.body);
  const afterChange = await user.inject({ method: "POST", url: "/api/node/files/query", headers: { origin }, payload: body });
  assert.equal(afterChange.statusCode, 200, "a lost acknowledgement remains idempotent even after another node edits the file");
  assert.equal(await h.prisma.workspaceJob.count({ where: { deviceId: laptop.id } }), 2);
});
const newestJob = (user: HttpUser) => h.prisma.workspaceJob.findFirstOrThrow({ where: { userId: user.id }, orderBy: { sequence: "desc" } });
const tuning = (job: { provider: string | null; model: string; reasoningEffort: string | null; context: unknown }) => [job.provider, job.model, job.reasoningEffort, (job.context as { contextTier?: string } | null)?.contextTier ?? null];

const control = (user: HttpUser, session: string, payload: Record<string, unknown>) => user.inject({ method: "POST", url: `/api/node/sessions/${session}/control`, payload });
const sessionOf = async (user: HttpUser, session: string) => {
  const response = await user.inject({ method: "GET", url: `/api/node/sessions/${session}` });
  assert.equal(response.statusCode, 200, response.body);
  return json(response).session as { id: string; nodeId: string | null; status: string; agent: string; agentName: string; running: { jobId: string } | null; queue: Array<{ jobId: string; title: string; prompt: string | null; position: number }>; runs: Array<{ jobId: string; status: string }> };
};

test("F4: a session continued with an explicit model and long context keeps both; each setting is kept, reset or named, and recorded as asked, sent and observed", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "Mira's laptop", [COPILOT]);
  const { room } = await createNode(mira, "assistant");
  script = () => startCall("Fix the redirect", "Fix the login redirect.", { agent: "copilot-cli", model: "GPT 6.1 Sol", effort: "Extra High", context: "long_context" });
  await say(mira, room.id, "fix the redirect with GPT 6.1 Sol, extra high, long context");
  const first = await newestJob(mira);
  assert.deepEqual(tuning(first), ["copilot-cli", "gpt-6.1-sol", "xhigh", "long_context"]);
  assert.match(first.instructions, /Ensemble already started you with gpt-6\.1-sol, xhigh thinking and the long context window\. Do not check these settings yourself\.$/, "the agent is told not to check its own settings");
  const run = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: first.id } });
  const recorded = run.settings as any;
  assert.deepEqual(recorded.requested, { agent: "copilot-cli", model: "GPT 6.1 Sol", effort: "Extra High", context: "long_context" }, "requested is what was asked, as asked");
  assert.deepEqual(recorded.resolved, { agent: "copilot-cli", model: "gpt-6.1-sol", effort: "xhigh", context: "long_context", fast: false }, "resolved is what the agent was sent");
  assert.deepEqual(recorded.observed, { agent: "not_reported", model: "not_reported", effort: "not_reported", context: "not_reported", fast: "not_reported" });
  const card = (await read(mira, room.id)).find((row) => row.kind === "run" && row.data.jobId === first.id)!;
  assert.deepEqual(card.data.settings, recorded, "the run card carries the same settings");
  assert.equal(card.data.session.id, first.id);
  assert.equal(card.data.session.agent, "GitHub Copilot");

  // The computer runs it and reports what Copilot said it runs with.
  const spec = (await claim(key))!;
  assert.deepEqual([spec.model, spec.reasoningEffort, spec.contextTier], ["gpt-6.1-sol", "xhigh", "long_context"]);
  const progress = await key.inject({
    method: "POST",
    url: `/api/devices/self/jobs/${spec.id}/progress`,
    payload: { leaseToken: spec.leaseToken, status: "running", progress: "Working", events: [{ kind: "engine", data: { engine: "copilot", model: "gpt-6.1-sol", session: "s-1", observed: { model: "gpt-6.1-sol", effort: "xhigh" } } }], observed: { model: "gpt-6.1-sol", effort: "xhigh" } },
  });
  assert.equal(progress.statusCode, 200, progress.body);
  assert.deepEqual((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: first.id } })).observedSettings, { model: "gpt-6.1-sol", effort: "xhigh" });
  const refreshed = await refreshRunSettings(h.prisma, await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: first.id } }));
  assert.deepEqual(refreshed!.observed, { agent: "copilot-cli", model: "gpt-6.1-sol", effort: "xhigh", context: "not_reported", fast: "not_reported" });
  assert.equal(settingsLine(refreshed), "GitHub Copilot · GPT 6.1 Sol · Extra High effort · long context (requested); observed model gpt-6.1-sol, effort xhigh, context not reported");
  await complete(key, spec, "succeeded", { model: "gpt-6.1-sol", files: [], observed: { model: "gpt-6.1-sol", effort: "xhigh", context: "long_context", contextTokens: 1_000_000 } });
  await refreshRunCard(h.prisma, await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: first.id } }));
  const settled = (await read(mira, room.id)).find((row) => row.kind === "run" && row.data.jobId === first.id)!;
  assert.equal(settled.data.settings.observed.context, "long_context", "the card shows what the engine reported");
  assert.match(settingsLine(settled.data.settings), /observed model gpt-6\.1-sol, effort xhigh, context long \(1M\)$/);
  const unchanged = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: first.id } });
  const cardBefore = await h.prisma.nodeMessage.findUniqueOrThrow({ where: { id: unchanged.messageId! } });
  await refreshRunCard(h.prisma, unchanged);
  assert.deepEqual((await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: first.id } })).updatedAt, unchanged.updatedAt, "nothing new, nothing written");
  assert.deepEqual((await h.prisma.nodeMessage.findUniqueOrThrow({ where: { id: unchanged.messageId! } })).data, cardBefore.data);

  const send = (args: Record<string, unknown>) => call("node_session_send", { session: first.id, prompt: "Next.", delivery: "queue", ...args });
  // F4: an explicit model and long context, both kept.
  script = () => send({ model: "Claude Opus 4.8", context: "long_context", title: "Add tests" });
  await say(mira, room.id, "add tests with Claude Opus 4.8, long context");
  const f4 = await newestJob(mira);
  assert.deepEqual(tuning(f4), ["copilot-cli", "claude-opus-4.8", "xhigh", "long_context"], "F4: the model and the long context window both stick, and the thinking level carries over");
  assert.deepEqual(((await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: f4.id } })).settings as any).requested, { model: "Claude Opus 4.8", context: "long_context" });

  // Naming only a model keeps the session's thinking level and window.
  script = () => send({ model: "gpt-6.1-sol", title: "Back to Sol" });
  await say(mira, room.id, "use GPT 6.1 Sol again");
  assert.deepEqual(tuning(await newestJob(mira)), ["copilot-cli", "gpt-6.1-sol", "xhigh", "long_context"]);

  // "default" resets just that setting to the agent's own; nothing comes from the model tier.
  script = () => send({ effort: "default", title: "Default thinking" });
  await say(mira, room.id, "use the default thinking level");
  assert.deepEqual(tuning(await newestJob(mira)), ["copilot-cli", "gpt-6.1-sol", null, "long_context"]);

  // A model without long context, while the session's long context carries over: refused once, nothing made.
  const before = await h.prisma.workspaceJob.count({ where: { userId: mira.id } });
  script = () => send({ model: "gpt-5-mini", title: "Mini" });
  await say(mira, room.id, "switch to GPT-5 mini");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), before, "no run is made with a setting quietly dropped");
  assert.ok(results.some((text) => text.includes("GitHub Copilot on Mira's laptop does not offer long context for GPT-5 mini. This session used long context, so it was kept.")), results.join("\n"));
  assert.ok(results.some((text) => text.includes("context: default")), "the refusal says what to do instead");

  // Naming the default window makes it go.
  script = () => send({ model: "gpt-5-mini", context: "default", title: "Mini" });
  await say(mira, room.id, "switch to GPT-5 mini with the default window");
  assert.deepEqual(tuning(await newestJob(mira)), ["copilot-cli", "gpt-5-mini", null, null]);

  // Starting a session the agent cannot honour is refused too.
  results.length = 0;
  const count = await h.prisma.workspaceJob.count({ where: { userId: mira.id } });
  script = () => startCall("Fast", "Do it fast.", { agent: "copilot-cli", model: "gpt-6.1-sol", fast: true });
  await say(mira, room.id, "do it in fast mode");
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: mira.id } }), count);
  assert.ok(results.some((text) => text.includes("GitHub Copilot has no fast mode.")), results.join("\n"));
});

test("the session card's routes act exactly as the node's tools: read, queue, steer, reorder, take out, replace and stop, for its owner's browser only", async () => {
  const mira = await person("Mira");
  const ben = await person("Ben");
  const { key } = await laptopFor(mira, "Mira's desktop");
  const { node, room } = await createNode(mira, "feature-engineer");
  script = () => startCall("Add the export button", "Add an export button to the reports page.");
  await say(mira, room.id, "add an export button");
  const root = await newestJob(mira);
  const running = (await claim(key))!;
  assert.equal(running.id, root.id);

  // The node queues one from the chat; its owner queues another from the card.
  script = () => call("node_session_send", { session: root.id, prompt: "Then write the docs.", delivery: "queue", title: "Write the docs" });
  await say(mira, room.id, "then write the docs");
  const docs = await newestJob(mira);
  const queued = await control(mira, root.id, { action: "queue", prompt: "Then add a changelog entry.", title: "Changelog" });
  assert.equal(queued.statusCode, 200, queued.body);
  const changelog = json(queued).jobId as string;
  const viaCard = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: changelog } });
  assert.equal(viaCard.continueFromJobId, docs.id, "the card's message queues after the chain's end, as the tool's does");
  assert.equal((await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: changelog } })).sessionId, root.id);
  assert.ok((await read(mira, room.id)).some((row) => row.kind === "run" && row.data.jobId === changelog), "it has its run card in the thread");

  let view = await sessionOf(mira, root.id);
  assert.equal(view.nodeId, node.id);
  assert.deepEqual([view.status, view.agent, view.agentName, view.running?.jobId], ["working", "claude-code", "Claude Code", root.id]);
  assert.deepEqual(view.queue.map((row) => [row.jobId, row.position]), [[docs.id, 1], [changelog, 2]]);
  assert.equal(view.queue[0]!.prompt, "Then write the docs.");
  const events = await sessionEvents(h.prisma, node.id, { sessionId: root.id });
  assert.deepEqual(events.map((row) => [row.action, row.actor, row.via]).reverse(), [["queue", "node", "chat"], ["queue", "owner", "card"]], "both are on the node's work board, with who did it");
  const newest = (await read(mira, room.id)).filter((row) => row.kind === "run").at(-1)!;
  assert.deepEqual(newest.data.session.queue.map((row: { jobId: string }) => row.jobId), [docs.id, changelog], "the session card shows the queue");

  // Only its owner, signed in in the browser.
  assert.equal((await ben.inject({ method: "GET", url: `/api/node/sessions/${root.id}` })).statusCode, 404);
  assert.equal((await control(ben, root.id, { action: "stop" })).statusCode, 404);
  const bridge = await h.asToken(mira, "bridge");
  assert.equal((await bridge.inject({ method: "GET", url: `/api/node/sessions/${root.id}` })).statusCode, 403);
  const full = await h.asToken(mira, "full");
  assert.equal((await full.inject({ method: "POST", url: `/api/node/sessions/${root.id}/control`, payload: { action: "stop" } })).statusCode, 403);
  assert.equal((await control(mira, root.id, { action: "queue" })).statusCode, 400, "a message needs words");

  // Reorder from the card; a stale order is refused and changes nothing.
  const reordered = await mira.inject({ method: "POST", url: `/api/node/sessions/${root.id}/queue`, payload: { order: [changelog, docs.id] } });
  assert.equal(reordered.statusCode, 200, reordered.body);
  view = await sessionOf(mira, root.id);
  assert.deepEqual(view.queue.map((row) => row.jobId), [changelog, docs.id]);
  const stale = await mira.inject({ method: "POST", url: `/api/node/sessions/${root.id}/queue`, payload: { order: [docs.id] } });
  assert.equal(stale.statusCode, 409, stale.body);
  assert.deepEqual((await sessionOf(mira, root.id)).queue.map((row) => row.jobId), [changelog, docs.id]);
  // The node reorders from the chat through the same function.
  script = () => call("node_session_queue", { session: root.id, order: [docs.id, changelog] });
  await say(mira, room.id, "docs first after all");
  assert.deepEqual((await sessionOf(mira, root.id)).queue.map((row) => row.jobId), [docs.id, changelog]);

  // Take one out from the card: it never starts, its card says so, and its end wakes nobody.
  assert.equal((await mira.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}/queue/${changelog}` })).statusCode, 204);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: changelog } })).status, "cancelled");
  assert.equal((await read(mira, room.id)).find((row) => row.kind === "run" && row.data.jobId === changelog)!.data.quiet, "cancelled");
  assert.equal((await mira.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}/queue/${changelog}` })).statusCode, 409, "a message no longer queued cannot be taken out");
  assert.equal((await mira.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}/queue/${randomUUID()}` })).statusCode, 404);

  // Steer from the card: a run that continues the one going on, first in the queue; the computer is asked to stop it.
  const steered = await control(mira, root.id, { action: "steer", prompt: "Export CSV, not JSON." });
  assert.equal(steered.statusCode, 200, steered.body);
  const steer = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: json(steered).jobId } });
  assert.equal(steer.continueFromJobId, root.id);
  assert.deepEqual((steer.context as { steer?: unknown }).steer, { update: "Export CSV, not JSON." });
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: root.id } })).cancelRequestedAt);
  assert.deepEqual((await sessionOf(mira, root.id)).queue.map((row) => row.jobId), [steer.id, docs.id], "the change goes before what was queued");

  // The computer ends the interrupted run and claims the change, which continues it.
  await complete(key, running, "cancelled");
  const next = (await claim(key))!;
  assert.deepEqual([next.id, next.continueFromJobId, next.steer?.update], [steer.id, root.id, "Export CSV, not JSON."]);

  // Stop, keeping the queue: only the run going on stops.
  assert.equal((await control(mira, root.id, { action: "stop", queued: "keep" })).statusCode, 200);
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: steer.id } })).cancelRequestedAt);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: docs.id } })).status, "queued");
  await complete(key, next, "cancelled");

  // Replace from the card: what is queued is dropped, the replacement continues the last run that ran.
  const replaced = await control(mira, root.id, { action: "replace", prompt: "Make the export a PDF instead.", title: "PDF export" });
  assert.equal(replaced.statusCode, 200, replaced.body);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: docs.id } })).status, "cancelled");
  const pdf = (await claim(key))!;
  assert.deepEqual([pdf.id, pdf.continueFromJobId], [json(replaced).jobId, steer.id], "it continues the run that actually ran last");

  // Stop and drop from the card: the run stops; the node is not woken for it.
  assert.equal((await control(mira, root.id, { action: "stop" })).statusCode, 200);
  assert.ok((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: pdf.id } })).cancelRequestedAt);
  assert.equal((await read(mira, room.id)).find((row) => row.kind === "run" && row.data.jobId === pdf.id)!.data.quiet, "stopped");
  const actions = (await sessionEvents(h.prisma, node.id, { sessionId: root.id })).map((row) => `${row.action}:${row.via}`).reverse();
  assert.deepEqual(actions, ["queue:chat", "queue:card", "reorder:card", "reorder:chat", "cancel:card", "steer:card", "stop:card", "replace:card", "stop:card"]);
});

test("an amendment to a session's run is recorded first, then goes into the brief of a run not started or is the run's next turn without stopping it; a stop records what it stopped", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "Mira's laptop");
  const { node, room } = await createNode(mira, "feature-engineer");
  script = () => startCall("Add the export button", "Add an export button to the reports page.");
  await say(mira, room.id, "add an export button");
  const root = await newestJob(mira);

  const brief = await control(mira, root.id, { action: "amend", prompt: "Use the blue style." });
  assert.equal(brief.statusCode, 200, brief.body);
  assert.equal(json(brief).jobId, root.id, "not started yet: the change is in its brief");
  assert.match((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: root.id } })).instructions ?? "", /Update from your owner: Use the blue style\./);

  const running = (await claim(key))!;
  script = () => call("node_session_send", { session: root.id, prompt: "Also add a CSV option.", delivery: "amend" });
  await say(mira, room.id, "also add a CSV option");
  const change = await newestJob(mira);
  assert.equal(change.continueFromJobId, root.id);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: root.id } })).cancelRequestedAt, null, "the run going on is not stopped");
  assert.deepEqual((await sessionOf(mira, root.id)).queue.map((row) => row.jobId), [change.id]);
  const joined = await control(mira, root.id, { action: "amend", prompt: "And a PDF option." });
  assert.equal(json(joined).jobId, change.id, "a second change joins the one waiting");

  await complete(key, running);
  const next = (await claim(key))!;
  assert.deepEqual([next.id, next.continueFromJobId, next.steer ?? null], [change.id, root.id, null], "its next turn, in the same conversation, with nothing interrupted");
  assert.match((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: change.id } })).instructions ?? "", /Also add a CSV option\.[\s\S]*And a PDF option\./);

  assert.equal((await control(mira, root.id, { action: "stop" })).statusCode, 200);
  const steers = await h.prisma.nodeSteer.findMany({ where: { nodeId: node.id, target: "session", targetId: root.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(
    steers.map((row) => [row.kind, row.operation, row.outcome, row.version, row.jobId]),
    [
      ["amendment", "brief", "accepted", 1, root.id],
      ["amendment", "next_turn", "accepted", 2, change.id],
      ["amendment", "next_turn", "accepted", 3, change.id],
      ["stop", "stop", "done", 0, null],
    ],
  );
  assert.deepEqual((steers[3]!.children as { stopped: Array<{ kind: string; id: string }> }).stopped.map((child) => [child.kind, child.id]), [["run", change.id]]);
  const actions = (await sessionEvents(h.prisma, node.id, { sessionId: root.id })).map((row) => `${row.action}:${row.via}`).reverse();
  assert.deepEqual(actions, ["amend:card", "amend:chat", "amend:card", "stop:card"]);
});

test("a session goes to another node when its node hands it over or from its card; a node takes over a session no node manages; the node that had it no longer sees it", async () => {
  const ama = await person("Ama");
  const { laptop } = await laptopFor(ama, "Ama's laptop");
  const builder = await createNode(ama, "feature-engineer");
  const writer = await createNode(ama, "tester");
  script = (turn) => (turn.slug === builder.node.slug ? startCall("Add the export button", "Add an export button to the reports page.") : { text: "(no reply)" });
  await say(ama, builder.room.id, "add an export button");
  const root = await newestJob(ama);

  // The node hands it over when asked, with a note for the node it goes to.
  script = (turn) => (turn.slug === builder.node.slug ? call("node_session_hand_over", { session: root.id, to: `@${writer.node.slug}`, note: "The docs are next." }) : { text: "(no reply)" });
  await say(ama, builder.room.id, "give that session to the tester");
  assert.match(results.at(-1)!, new RegExp(`@${writer.node.slug} manages the Claude Code session`));
  assert.equal((await sessionOf(ama, root.id)).nodeId, writer.node.id, "the card names the node it went to");
  const { sessionEventLine } = await import("./session-queue.js");
  const handed = (await sessionEvents(h.prisma, writer.node.id, { sessionId: root.id }))[0]!;
  assert.deepEqual([handed.action, handed.actor, handed.via], ["adopt", "node", "chat"]);
  assert.match(sessionEventLine(handed), new RegExp(`^@${builder.node.slug} handed you this session: “The docs are next.”`), "the new node's work board says who handed it over and why");

  // The node that had it can no longer use it; the one it went to can.
  script = (turn) => (turn.slug === builder.node.slug ? call("node_session_send", { session: root.id, prompt: "Also add a test.", delivery: "queue", title: "Test" }) : { text: "(no reply)" });
  await say(ama, builder.room.id, "also add a test");
  assert.match(results.at(-1)!, /belongs to another of your owner's nodes/);
  const { sessionsForNode } = await import("./sessions.js");
  assert.ok(!(await sessionsForNode(h.prisma, { id: builder.node.id, userId: ama.id })).some((row) => row.id === root.id));
  assert.equal((await sessionsForNode(h.prisma, { id: writer.node.id, userId: ama.id })).find((row) => row.id === root.id)?.yours, true);

  // Its card acts as that node, from that node's chat, where the new run's card goes.
  const queued = await control(ama, root.id, { action: "queue", prompt: "Then write the docs.", title: "Docs" });
  assert.equal(queued.statusCode, 200, queued.body);
  const docsRun = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: json(queued).jobId } });
  assert.deepEqual([docsRun.nodeId, docsRun.roomId], [writer.node.id, writer.room.id]);

  // The owner hands it back from the card; never to another account's node, nor another account's session.
  const back = await ama.inject({ method: "POST", url: `/api/node/sessions/${root.id}/hand-over`, payload: { nodeId: builder.node.id } });
  assert.equal(back.statusCode, 200, back.body);
  assert.equal((await sessionOf(ama, root.id)).nodeId, builder.node.id);
  const backLine = sessionEventLine((await sessionEvents(h.prisma, builder.node.id, { sessionId: root.id }))[0]!);
  assert.ok(backLine.startsWith(`Your owner handed you this session (@${writer.node.slug} had it) from the session card`), backLine);
  const kwame = await person("Kwame");
  const theirs = await createNode(kwame, "assistant");
  assert.equal((await ama.inject({ method: "POST", url: `/api/node/sessions/${root.id}/hand-over`, payload: { nodeId: theirs.node.id } })).statusCode, 404);
  assert.equal((await kwame.inject({ method: "POST", url: `/api/node/sessions/${root.id}/hand-over`, payload: { nodeId: theirs.node.id } })).statusCode, 404);

  // A session started elsewhere: a node takes it over without sending it anything; then only it sees it.
  const task = await h.prisma.task.create({ data: { userId: ama.id, title: "Bump the version", createdBy: "me" } });
  const elsewhere = await h.prisma.workspaceJob.create({
    data: { userId: ama.id, taskId: task.id, kind: "code", provider: "codex", model: "default", executionMode: "sandbox", deviceId: laptop.id, folderLabel: "ensemble", status: "succeeded", startedAt: new Date(), finishedAt: new Date(), summary: "Bumped the version." },
  });
  assert.equal((await sessionsForNode(h.prisma, { id: builder.node.id, userId: ama.id })).find((row) => row.id === elsewhere.id)?.yours, false);
  script = (turn) => (turn.slug === writer.node.slug ? call("node_session_adopt", { session: elsewhere.id }) : { text: "(no reply)" });
  await say(ama, writer.room.id, "look after the version bump session");
  assert.equal((await sessionsForNode(h.prisma, { id: writer.node.id, userId: ama.id })).find((row) => row.id === elsewhere.id)?.yours, true);
  assert.ok(!(await sessionsForNode(h.prisma, { id: builder.node.id, userId: ama.id })).some((row) => row.id === elsewhere.id), "other nodes no longer see it");
  assert.equal(sessionEventLine((await sessionEvents(h.prisma, writer.node.id, { sessionId: elsewhere.id }))[0]!).split(" (")[0], "You took the session over");

  // The owner's list of sessions names who manages each, so a session from the Hub can be given to a node; only theirs.
  const listed = json(await ama.inject({ method: "GET", url: "/api/node/sessions" })).sessions as Array<{ id: string; nodeId: string | null; card: { messageId: string; roomId: string } | null }>;
  assert.deepEqual(
    [root.id, elsewhere.id].map((id) => listed.find((row) => row.id === id)?.nodeId),
    [builder.node.id, writer.node.id],
  );
  assert.deepEqual(listed.find((row) => row.id === root.id)?.card, { messageId: docsRun.messageId, roomId: writer.room.id }, "its newest run card, to open it in its conversation");
  assert.equal(listed.find((row) => row.id === elsewhere.id)?.card, null, "a session from the Hub has no card in Node");
  const opened = json(await ama.inject({ method: "GET", url: `/api/node/sessions/${root.id}` })).session as { runs: Array<{ jobId: string; roomId: string | null }> };
  assert.equal(opened.runs.find((row) => row.jobId === docsRun.jobId)?.roomId, writer.room.id);
  assert.equal(json(await ama.inject({ method: "GET", url: "/api/node/sessions?q=version" })).sessions.length, 1, "it searches");
  assert.ok(!(json(await kwame.inject({ method: "GET", url: "/api/node/sessions" })).sessions as Array<{ id: string }>).some((row) => row.id === root.id));
  assert.equal((await (await h.asToken(ama, "full")).inject({ method: "GET", url: "/api/node/sessions" })).statusCode, 403, "the owner's browser only");
});

test("session inventory searches visible metadata and preserves exact run files and node/crew provenance", async () => {
  const user = await person("Session owner");
  const stranger = await person("Other owner");
  const { laptop } = await laptopFor(user, "Development computer");
  const builder = await createNode(user, "developer");
  for (const shape of ["pebble", "bloom"]) {
    const changed = await user.inject({ method: "PATCH", url: `/api/node/nodes/${builder.node.id}`, payload: { avatar: { shape, color: "#81B29A", eyes: "dot" } } });
    assert.equal(changed.statusCode, 200, changed.body);
    assert.equal(json(changed).node.avatar.shape, shape);
  }
  const crew = await user.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Release workshop", nodeIds: [builder.node.id], leadNodeId: builder.node.id } });
  assert.equal(crew.statusCode, 201, crew.body);
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Repair the parser", createdBy: "me" } });
  const at = (hours: number) => new Date(Date.now() - hours * 3600000);
  const data = { userId: user.id, taskId: task.id, kind: "code" as const, provider: "copilot-cli", model: "gpt-6.1-sol", executionMode: "sandbox" as const, deviceId: laptop.id, folderLabel: "workspace", status: "succeeded" as const, summary: "hidden-summary-needle" };
  const root = await h.prisma.workspaceJob.create({ data: { ...data, createdAt: at(4), startedAt: at(4), finishedAt: at(3), evidence: { files: [{ path: "src/parser.ts", fileId: "a".repeat(64), status: "modified" }, { path: "obsolete.txt", status: "added" }] } } });
  const next = await h.prisma.workspaceJob.create({ data: { ...data, continueFromJobId: root.id, createdAt: at(2), startedAt: at(2), finishedAt: at(1), evidence: { files: [{ path: "src/parser.ts", fileId: "a".repeat(64), status: "modified" }, { path: "guide.md", status: "added" }, { path: "obsolete.txt", status: "deleted" }] } } });
  const other = await h.prisma.workspaceJob.create({ data: { ...data, createdAt: at(5), startedAt: at(5), finishedAt: at(5), evidence: { files: [{ path: "only-other.txt", status: "added" }] } } });
  await h.prisma.nodeRun.createMany({ data: [
    { userId: user.id, nodeId: builder.node.id, roomId: json(crew).room.id, jobId: root.id, taskId: task.id, sessionId: root.id },
    { userId: user.id, nodeId: builder.node.id, roomId: builder.room.id, jobId: next.id, taskId: task.id, sessionId: root.id },
  ] });
  const list = async (q = "") => {
    const response = await user.inject({ method: "GET", url: `/api/node/sessions?q=${encodeURIComponent(q)}` });
    assert.equal(response.statusCode, 200, response.body);
    return json(response).sessions as Array<{ id: string; runs: number; usedBy: Array<{ node: { id: string }; room: { id: string; title: string } | null }>; files: Array<{ source: { id: string; path: string }; deleted: boolean }> }>;
  };
  const rows = await list();
  const session = rows.find(row => row.id === root.id)!;
  assert.equal(session.runs, 2);
  assert.deepEqual(new Set(session.files.map(file => file.source.path)), new Set(["src/parser.ts", "guide.md", "obsolete.txt"]));
  assert.equal(session.files.find(file => file.source.path === "src/parser.ts")?.source.id, next.id, "latest exact run reference");
  assert.equal(session.files.find(file => file.source.path === "obsolete.txt")?.deleted, true);
  assert.ok(session.usedBy.some(item => item.node.id === builder.node.id && item.room?.title === "Release workshop"));
  assert.ok(session.usedBy.some(item => item.node.id === builder.node.id && item.room === null), "DM usage has no invented crew");
  assert.deepEqual(rows.find(row => row.id === other.id)?.usedBy, [], "a Hub session has no invented node");
  assert.deepEqual((await list("Release workshop")).map(row => row.id), [root.id]);
  assert.deepEqual((await list("guide.md")).map(row => row.id), [root.id]);
  assert.equal((await list("gpt-6.1-sol")).length, 2);
  assert.deepEqual(await list("hidden-summary-needle"), [], "hidden summaries are not search matches");
  assert.ok(!json(await stranger.inject({ method: "GET", url: "/api/node/sessions" })).sessions.some((row: { id: string }) => row.id === root.id));
});

test("session deletion stops work, requires native acknowledgement, retries and cannot resume or cross accounts", async () => {
  const user = await person("Deletion owner");
  const stranger = await person("Other owner");
  const { laptop, key } = await laptopFor(user, "Deletion computer");
  const builder = await createNode(user, "developer");
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Disposable session", createdBy: "me" } });
  const root = await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", provider: "copilot-cli", model: "default", executionMode: "sandbox", deviceId: laptop.id, status: "running", startedAt: new Date(), claimedAt: new Date() } });
  const queued = await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", provider: "copilot-cli", model: "default", executionMode: "sandbox", deviceId: laptop.id, continueFromJobId: root.id, status: "queued" } });
  await h.prisma.nodeRun.create({ data: { userId: user.id, nodeId: builder.node.id, roomId: builder.room.id, jobId: root.id, taskId: task.id, sessionId: root.id } });
  script = () => call("node_session_delete", { session: root.id });
  await say(user, builder.room.id, "Delete the disposable agent session.");
  const approval = (await read(user, builder.room.id)).find(message => message.kind === "approval" && message.data.action === "delete")!;
  assert.ok(approval, "the owner-requested node tool raises a confirmation card");
  assert.equal(approval.data.status, "pending");
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: root.id } })).status, "running", "requesting confirmation does not stop or delete anything");
  assert.equal((await user.inject({ method: "POST", url: `/api/node/approvals/${approval.id}`, payload: { decision: "discard" } })).statusCode, 200);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: root.id } })).status, "running");
  const headers = { origin: process.env.HUB_WEB_ORIGIN ?? "http://localhost:3000" };
  const remove = (confirmed = true) => user.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}`, headers, payload: { confirmed } });
  assert.equal((await remove(false)).statusCode, 400);
  assert.equal((await stranger.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}`, headers, payload: { confirmed: true } })).statusCode, 404);
  assert.equal((await user.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}`, headers: { origin: "https://untrusted.example" }, payload: { confirmed: true } })).statusCode, 403);
  assert.equal((await (await h.asToken(user, "full")).inject({ method: "DELETE", url: `/api/node/sessions/${root.id}`, payload: { confirmed: true } })).statusCode, 403);
  assert.match((await remove()).body, /Update Ensemble/);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } })).status, "queued", "preflight failure does not stop work");
  await h.prisma.device.update({ where: { id: laptop.id }, data: { capabilities: { sessionDelete: 1 } } });
  const { sseHub } = await import("../lib/sse.js");
  let success = false, calls = 0;
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId !== `device:${laptop.id}` || frame.event !== "session.delete") return;
    calls++;
    const data = frame.data as { id: string; jobIds: string[] };
    assert.deepEqual(data.jobIds, [root.id], "only a run that reached the computer is relayed");
    void key.inject({ method: "POST", url: `/api/devices/self/code-requests/${data.id}`, payload: success ? { status: 200, body: { deleted: true } } : { status: 409, body: { error: "Native deletion failed; retry." } } });
  });
  const finishing = setInterval(() => {
    void h.prisma.workspaceJob.findUnique({ where: { id: root.id } }).then(job => {
      if (job?.cancelRequestedAt) return h.prisma.workspaceJob.updateMany({ where: { id: root.id, status: "running" }, data: { status: "cancelled", finishedAt: new Date() } });
    });
  }, 30);
  try {
    const failed = await remove();
    assert.equal(failed.statusCode, 409, failed.body);
    assert.match(failed.body, /Native deletion failed/);
    assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } })).status, "cancelled");
    const listed = json(await user.inject({ method: "GET", url: "/api/node/sessions" })).sessions.find((row: { id: string }) => row.id === root.id);
    assert.equal(listed.deletion.state, "pending", "failed deletion remains visible");
    assert.match(listed.deletion.error, /Native deletion failed/);
    const { pollRuns } = await import("./runs.js");
    await pollRuns(h.app);
    await settleTurns();
    assert.equal(await h.prisma.nodeTurn.count({ where: { userId: user.id, reason: "run" } }), 0, "deletion cancellation cannot wake the node to restart or report cancelled work");
    assert.equal((await control(user, root.id, { action: "queue", prompt: "Do not resurrect this." })).statusCode, 404);
    const { createCappedJob } = await import("../lib/hosted-limits.js");
    await assert.rejects(createCappedJob(h.prisma, user.id, { data: { userId: user.id, taskId: task.id, kind: "code", provider: "copilot-cli", model: "default", executionMode: "sandbox", continueFromJobId: root.id } }), /being deleted/);
    success = true;
    const done = await remove();
    assert.equal(done.statusCode, 200, done.body);
    assert.equal(calls, 2);
    assert.ok(!json(await user.inject({ method: "GET", url: "/api/node/sessions" })).sessions.some((row: { id: string }) => row.id === root.id));
    assert.equal((await remove()).statusCode, 200, "retry after success is idempotent");
    assert.equal(calls, 2, "completed deletion never repeats its native command");
    const descendant = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queued.id } });
    assert.equal((descendant.context as { sessionDeletion: { state: string } }).sessionDeletion.state, "deleted", "retained descendants cannot reappear as a session in a bounded inventory");
    assert.ok(await h.prisma.task.findUnique({ where: { id: task.id } }), "deletion does not delete the task or project");
  } finally { stop(); clearInterval(finishing); }
});

test("deleting a session says how many sessions of their own its agent started, which go with it", async () => {
  const user = await person("Tree owner");
  const { laptop } = await laptopFor(user, "Tree computer");
  const builder = await createNode(user, "developer");
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Delegating session", createdBy: "me" } });
  const root = await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", provider: "codex", model: "default", executionMode: "sandbox", deviceId: laptop.id, status: "succeeded", startedAt: new Date(), claimedAt: new Date(), finishedAt: new Date() } });
  const next = await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", provider: "codex", model: "default", executionMode: "sandbox", deviceId: laptop.id, continueFromJobId: root.id, status: "succeeded", startedAt: new Date(), claimedAt: new Date(), finishedAt: new Date() } });
  await h.prisma.nodeRun.create({ data: { userId: user.id, nodeId: builder.node.id, roomId: builder.room.id, jobId: root.id, taskId: task.id, sessionId: root.id } });
  // What the runs' agents started, as the computer relayed it: two threads of their own (one seen twice, once with its task) and a sub-agent inside the session.
  await h.prisma.workspaceEvent.createMany({ data: [
    { jobId: root.id, kind: "engine", data: { engine: "codex", session: "thread-root" } },
    { jobId: root.id, kind: "sub_agent", data: { engine: "codex", session: "thread-root", id: "thread-euclid", kind: "thread" } },
    { jobId: root.id, kind: "sub_agent", data: { engine: "codex", session: "thread-root", id: "thread-euclid", kind: "thread", title: "Reply PLUM" } },
    { jobId: next.id, kind: "sub_agent", data: { engine: "codex", session: "thread-root", id: "thread-james", kind: "thread", parent: "thread-euclid" } },
    { jobId: next.id, kind: "sub_agent", data: { engine: "codex", session: "thread-root", id: "call-1", kind: "inside" } },
  ] });
  const listed = json(await user.inject({ method: "GET", url: "/api/node/sessions" })).sessions.find((row: { id: string }) => row.id === root.id);
  assert.equal(listed.children, 2, "sessions of their own, each once; a sub-agent inside the session is part of it");
  script = () => call("node_session_delete", { session: root.id });
  await say(user, builder.room.id, "Delete the delegating session.");
  const approval = (await read(user, builder.room.id)).find(message => message.kind === "approval" && message.data.action === "delete")!;
  assert.ok(approval, "the owner-requested node tool raises a confirmation card");
  assert.match(JSON.stringify(approval), /This session started 2 more sessions\. They'll be deleted too\. Project files stay\./);
});

test("local session deletion propagates to exact native history and local inventory without deleting project files", async () => {
  const user = await person("Local deletion owner");
  const home = await mkdtemp(join(tmpdir(), "ensemble-local-delete-"));
  const config = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  const hosted = randomUUID(), native = randomUUID();
  const transcript = join(home, "projects", "fixture", native + ".jsonl");
  try {
    await mkdir(join(home, "projects", "fixture"), { recursive: true });
    await writeFile(transcript, "disposable native transcript");
    await writeFile(join(home, "project.ts"), "keep project");
    const task = await h.prisma.task.create({ data: { userId: user.id, title: "Disposable local session", createdBy: "me" } });
    const job = await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", provider: "claude-code", model: "default", executionMode: "sandbox", status: "succeeded", startedAt: new Date(), finishedAt: new Date(), context: { hostedJobId: hosted } } });
    await h.prisma.workspaceEvent.create({ data: { jobId: job.id, kind: "engine", data: { engine: "claude-code", session: native } } });
    const { deleteLocalJobSessions } = await import("../remote/session-delete.js");
    const { resolveSession, listSessions } = await import("../workspace/sessions.js");
    await assert.rejects(deleteLocalJobSessions(h.app, [randomUUID()], true, user.id), /could not be found/);
    await deleteLocalJobSessions(h.app, [hosted], true, user.id);
    await assert.rejects(stat(transcript), { code: "ENOENT" });
    assert.equal(await readFile(join(home, "project.ts"), "utf8"), "keep project");
    assert.equal(await resolveSession(h.prisma, { space: user.id, runner: null }, job.id), null);
    assert.equal((await listSessions(h.prisma, { space: user.id, runner: null })).length, 0);
    await deleteLocalJobSessions(h.app, [hosted], true, user.id);
    assert.equal(await h.prisma.preference.count({ where: { userId: user.id, key: { startsWith: "session.native-deleted:" } } }), 1, "native receipt avoids duplicate deletion on retry");
  } finally {
    if (config === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = config;
    await rm(home, { recursive: true, force: true });
  }
});

test("local session deletion also deletes the sessions of their own its agent started, by the ids its runs recorded", async () => {
  const user = await person("Local tree owner");
  const home = await mkdtemp(join(tmpdir(), "ensemble-local-tree-"));
  const saved = { CURSOR_CONFIG_DIR: process.env.CURSOR_CONFIG_DIR, CURSOR_DATA_DIR: process.env.CURSOR_DATA_DIR };
  process.env.CURSOR_CONFIG_DIR = join(home, "cursor");
  process.env.CURSOR_DATA_DIR = join(home, "cursor-data");
  const hosted = randomUUID(), native = randomUUID(), child = randomUUID(), other = randomUUID();
  try {
    for (const id of [native, child, other]) await mkdir(join(home, "cursor", "chats", "workspace", id), { recursive: true });
    // The child's store cannot be read for its parent here, so only the id its run recorded finds it.
    await writeFile(join(home, "cursor", "chats", "workspace", child, "store.db"), "unreadable");
    await writeFile(join(home, "cursor", "chats", "workspace", other, "store.db"), "keep");
    const task = await h.prisma.task.create({ data: { userId: user.id, title: "Delegating local session", createdBy: "me" } });
    const job = await h.prisma.workspaceJob.create({ data: { userId: user.id, taskId: task.id, kind: "code", provider: "cursor-agent", model: "default", executionMode: "sandbox", status: "succeeded", startedAt: new Date(), finishedAt: new Date(), context: { hostedJobId: hosted } } });
    await h.prisma.workspaceEvent.createMany({ data: [
      { jobId: job.id, kind: "engine", data: { engine: "cursor", session: native } },
      { jobId: job.id, kind: "sub_agent", data: { engine: "cursor-agent", session: native, id: child, kind: "chat", title: "Reply PLUM" } },
      { jobId: job.id, kind: "sub_agent", data: { engine: "codex", session: native, id: other, kind: "thread" } },
    ] });
    const { deleteLocalJobSessions } = await import("../remote/session-delete.js");
    await deleteLocalJobSessions(h.app, [hosted], true, user.id);
    for (const id of [native, child]) await assert.rejects(stat(join(home, "cursor", "chats", "workspace", id)), { code: "ENOENT" });
    assert.equal(await readFile(join(home, "cursor", "chats", "workspace", other, "store.db"), "utf8"), "keep", "another agent's child is not this agent's to delete");
    assert.equal(await h.prisma.preference.count({ where: { userId: user.id, key: { startsWith: "session.native-deleted:" } } }), 2, "the session and its child, each once");
  } finally {
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(home, { recursive: true, force: true });
  }
});

test("reordering changes the order runs start in; each claimed run continues the run that actually ran before it, and a session that never ran starts afresh in its folder", async () => {
  const kofi = await person("Kofi");
  const { key } = await laptopFor(kofi, "Kofi's laptop");
  const { room } = await createNode(kofi, "assistant");
  script = () => startCall("Refactor", "Refactor the parser.");
  await say(kofi, room.id, "refactor the parser");
  const root = await newestJob(kofi);
  await complete(key, (await claim(key))!);
  const queue: string[] = [];
  for (const title of ["One", "Two", "Three"]) queue.push(json(await control(kofi, root.id, { action: "queue", prompt: `Do ${title.toLowerCase()}.`, title })).jobId);
  assert.deepEqual((await h.prisma.workspaceJob.findMany({ where: { id: { in: queue } }, orderBy: { sequence: "asc" } })).map((row) => row.queuePosition), [1, 2, 3]);
  assert.equal((await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: queue[1]! } })).continueFromJobId, queue[0], "queued, a run starts from the end of the chain");

  assert.equal((await kofi.inject({ method: "POST", url: `/api/node/sessions/${root.id}/queue`, payload: { order: [queue[2], queue[0], queue[1]] } })).statusCode, 200);
  let previous = root.id;
  for (const expected of [queue[2], queue[0], queue[1]]) {
    const spec = (await claim(key))!;
    assert.equal(spec.id, expected, "runs start in the new order");
    assert.equal(spec.continueFromJobId, previous, "and each continues the run that ran just before it");
    assert.equal((await claim(key)), null, "one run of a session at a time");
    await complete(key, spec);
    previous = spec.id;
  }

  // A session whose first run never reached the computer: its next run starts in the session's folder.
  script = () => startCall("Write the guide", "Write the guide.");
  await say(kofi, room.id, "write the guide");
  const unstarted = await newestJob(kofi);
  const after = json(await control(kofi, unstarted.id, { action: "queue", prompt: "Then proofread it.", title: "Proofread" })).jobId as string;
  await h.prisma.workspaceJob.update({ where: { id: unstarted.id }, data: { status: "cancelled", finishedAt: new Date() } });
  const fresh = (await claim(key))!;
  assert.deepEqual([fresh.id, fresh.continueFromJobId, fresh.folderLabel], [after, unstarted.id, "ensemble"], "nothing ran: it starts afresh in the folder, still in the session");
});

/** A small seeded random, so a failing interleaving can be replayed. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const shuffle = <T>(items: T[], random: () => number): T[] => {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [out[index], out[other]] = [out[other]!, out[index]!];
  }
  return out;
};

/** The session's runs form one true line: every run reaches the first, those that ran each continue the one claimed before, one at a time. */
async function assertOneLine(userId: string, rootId: string, label: string) {
  const jobs = await h.prisma.workspaceJob.findMany({ where: { userId }, orderBy: { sequence: "asc" } });
  const byId = new Map(jobs.map((row) => [row.id, row]));
  for (const job of jobs) {
    let current = job;
    const visited = new Set<string>();
    while (current.continueFromJobId) {
      assert.ok(!visited.has(current.id), `${label}: no cycle through ${current.id}`);
      visited.add(current.id);
      const parent = byId.get(current.continueFromJobId);
      assert.ok(parent, `${label}: ${current.id} continues a run of the session`);
      current = parent!;
    }
    assert.equal(current.id, rootId, `${label}: ${job.id} belongs to the session`);
  }
  assert.ok(jobs.filter((row) => ["claimed", "running", "waiting_approval", "stopping"].includes(row.status)).length <= 1, `${label}: one run on the computer at a time`);
  const ran = jobs.filter((row) => row.claimedAt).sort((a, b) => a.claimedAt!.getTime() - b.claimedAt!.getTime() || Number(a.sequence - b.sequence));
  for (let index = 1; index < ran.length; index += 1) assert.equal(ran[index]!.continueFromJobId, ran[index - 1]!.id, `${label}: run ${index} continues the run claimed before it`);
  const parents = ran.slice(1).map((row) => row.continueFromJobId);
  assert.equal(new Set(parents).size, parents.length, `${label}: no two runs continue the same run`);
  const positions = jobs.filter((row) => row.status === "queued" && row.queuePosition !== null).map((row) => row.queuePosition);
  assert.equal(new Set(positions).size, positions.length, `${label}: queue positions are distinct`);
}

test("reordering while runs are claimed, taken out and steered never breaks or branches the resume chain", async () => {
  const kofi = await person("Kofi");
  const { key } = await laptopFor(kofi, "Kofi's laptop");
  const { room } = await createNode(kofi, "assistant");
  script = () => startCall("Build", "Build it.");
  await say(kofi, room.id, "build it");
  const root = await newestJob(kofi);
  let current: Spec | null = await claim(key);
  for (let index = 1; index <= 4; index += 1) await control(kofi, root.id, { action: "queue", prompt: `Step ${index}.`, title: `Step ${index}` });
  const random = seeded(20261102);
  const allowed = new Set([200, 204, 409]);
  for (let round = 0; round < 14; round += 1) {
    const queue = (await sessionOf(kofi, root.id)).queue.map((row) => row.jobId);
    const ops: Array<() => Promise<unknown>> = [
      async () => {
        if (current) {
          const done = current;
          current = null;
          await complete(key, done, random() < 0.7 ? "succeeded" : "cancelled");
        }
        const got = await claim(key);
        if (got) {
          assert.equal(current, null, `round ${round}: a second run of the session never starts while one is on the computer`);
          current = got;
        }
      },
      async () => {
        if (queue.length < 2) return;
        const response = await kofi.inject({ method: "POST", url: `/api/node/sessions/${root.id}/queue`, payload: { order: shuffle(queue, random) } });
        assert.ok(allowed.has(response.statusCode), response.body);
      },
      async () => {
        if (queue.length < 3 || random() < 0.5) return;
        const response = await kofi.inject({ method: "DELETE", url: `/api/node/sessions/${root.id}/queue/${queue[Math.floor(random() * queue.length)]}` });
        assert.ok(allowed.has(response.statusCode), response.body);
      },
      async () => {
        const response = await control(kofi, root.id, random() < 0.5 ? { action: "steer", prompt: `Change ${round}.` } : { action: "queue", prompt: `More ${round}.`, title: `More ${round}` });
        assert.ok(allowed.has(response.statusCode), response.body);
      },
      async () => {
        const got = await claim(key);
        if (got) {
          assert.equal(current, null, `round ${round}: a second run of the session never starts while one is on the computer`);
          current = got;
        }
      },
    ];
    await Promise.all(shuffle(ops, random).map((op) => op()));
    await assertOneLine(kofi.id, root.id, `round ${round}`);
  }
  // Everything left runs, in queue order, one line to the end.
  for (let guard = 0; guard < 60; guard += 1) {
    if (current) await complete(key, current);
    current = await claim(key);
    if (!current && !(await h.prisma.workspaceJob.count({ where: { userId: kofi.id, status: "queued" } }))) break;
    assert.ok(current, "what is queued can always start once nothing runs");
  }
  assert.equal(await h.prisma.workspaceJob.count({ where: { userId: kofi.id, status: "queued" } }), 0);
  await assertOneLine(kofi.id, root.id, "at the end");
});

test("the watchdog raises a stalled run, a repeated error, tokens without changes and files outside the folder once each, as attention turns", async () => {
  const lin = await person("Lin");
  const { key } = await laptopFor(lin, "Lin's laptop");
  const { node, room } = await createNode(lin, "assistant");
  script = () => startCall("Migrate the database", "Migrate the database.");
  await say(lin, room.id, "migrate the database");
  const job = await newestJob(lin);
  const spec = (await claim(key))!;
  const original = { ...WATCHDOG };
  setWatchdogForTests({ stallMs: 10 * 60_000, tokens: 5_000 });
  const attentions = async () => (await sessionEvents(h.prisma, node.id)).filter((row) => row.action === "attention").length;
  /** One watchdog pass; how many attention turns it gave this node. */
  const pass = async () => {
    const before = await attentions();
    await checkSessions(h.app);
    return (await attentions()) - before;
  };
  try {
    // The computer still checks in every half minute; that is not progress.
    const old = new Date(Date.now() - 20 * 60_000);
    await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { status: "running", startedAt: old, claimedAt: old, lastProgressAt: new Date(), progress: "Running migrations" } });
    seen.length = 0;
    script = () => ({ text: "(no reply)" });
    const spoken = (await read(lin, room.id)).filter((row) => row.authorNodeId === node.id && row.kind === "text").length;
    assert.equal(await pass(), 1);
    await settleTurns();
    const turn = seen.find((row) => row.transcript.includes("no progress for 20 minutes"))!;
    assert.ok(turn, "the node gets one attention turn");
    assert.match(turn.transcript, /Attention: the run “Migrate the database” in your session .+ has shown no progress for 20 minutes \(its last word: “Running migrations”\)\./);
    assert.match(turn.transcript, /not from your owner/);
    assert.equal((await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: node.id }, orderBy: { createdAt: "desc" } })).reason, "attention");
    assert.equal((await read(lin, room.id)).filter((row) => row.authorNodeId === node.id && row.kind === "text").length, spoken, "nothing is said in the chat");
    assert.equal(await pass(), 0, "once per run");

    // Searches that found nothing are the agent looking around, however many; four failures in a row are not yet a repeat.
    const failed = (command: string) => h.prisma.workspaceEvent.create({ data: { jobId: job.id, kind: "command", data: { command, exitCode: 1 } } });
    for (let index = 0; index < 6; index += 1) await failed("grep -rn migrate prisma");
    for (let index = 0; index < 4; index += 1) await failed("npx prisma migrate deploy");
    assert.equal(await pass(), 0);
    // The same failing command a fifth time, still the latest failures: raised, with the advice to leave it.
    await failed("npx prisma migrate deploy");
    await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { lastProgressAt: new Date() } });
    assert.equal(await pass(), 1);
    await settleTurns();
    const repeated = seen.find((row) => /has hit the same error 5 times, the last 5 in a row: “`npx prisma migrate deploy` failed \(exit 1\)”/.test(row.transcript));
    assert.ok(repeated, "the repeated error reaches the node once");
    assert.match(repeated!.transcript, /Usually leave it: agents recover from errors by themselves\. Steer only if the same failure keeps happening and you know the fix; never stop a run your owner asked for\./);

    // Tokens spent without a file changed.
    await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { tokensIn: 6_000, tokensOut: 500 } });
    assert.equal(await pass(), 1);
    await settleTurns();
    assert.ok(seen.some((row) => /has used about 7K tokens without changing a file/.test(row.transcript)));

    // A paused node hears nothing; the finding waits for it.
    await complete(key, spec, "succeeded", { files: [{ path: "~/.zshrc", added: 1, removed: 0 }, { path: "db/schema.sql", added: 3, removed: 1 }] });
    await h.prisma.nodeAgent.update({ where: { id: node.id }, data: { status: "paused" } });
    assert.equal(await pass(), 0);
    assert.deepEqual(Object.keys((await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: job.id } })).watchdog as object).sort(), ["no_changes", "repeated_error", "stalled"], "the finding stays open");
    await h.prisma.nodeAgent.update({ where: { id: node.id }, data: { status: "active" } });
    assert.equal(await pass(), 1, "files changed outside the folder, once the node is back");
    await settleTurns();
    assert.ok(seen.some((row) => /changed files outside its folder: ~\/\.zshrc\./.test(row.transcript)));
    assert.equal(await pass(), 0);
    const raised = (await sessionEvents(h.prisma, node.id, { sessionId: job.id })).filter((row) => row.action === "attention").map((row) => (row.detail as { condition: string }).condition).sort();
    assert.deepEqual(raised, ["no_changes", "outside_files", "repeated_error", "stalled"]);
  } finally {
    setWatchdogForTests(original);
  }
});

test("a watchdog note on a plan step's run reaches the step's own lane; its node steering or stopping that run goes on with the step, never “from outside”", async () => {
  const kofi = await person("Kofi");
  const { key } = await laptopFor(kofi, "Kofi's laptop");
  const lead = await createNode(kofi, "manager");
  const builder = await createNode(kofi, "feature-engineer");
  const made = await kofi.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Build crew", nodeIds: [lead.node.id, builder.node.id], leadNodeId: lead.node.id } });
  assert.equal(made.statusCode, 201, made.body);
  const crew = json(made).room as { id: string };
  let session = "";
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("build it")) return { calls: [crewPlan([{ to: "builder", brief: "Build it in the ensemble folder.", kind: "build" }])], then: "Planned." };
    if (turn.slug === "builder" && turn.transcript.includes("Attention:")) return call("node_session_send", { session, prompt: "Use the smaller migration instead.", delivery: "steer" });
    if (turn.slug === "builder" && turn.transcript.includes("Your step in")) return startCall("Build it", "Build it.");
    if (turn.slug === "builder" && turn.transcript.includes("stop the build")) return call("node_session_stop", { session });
    if (turn.slug === "builder" && turn.transcript.includes("bigger migration")) return call("node_session_send", { session, prompt: "Use the bigger migration after all.", delivery: "steer" });
    if (turn.slug === "builder" && turn.transcript.includes("You stopped the agent run")) return call("node_step_report", { outcome: "blocked", summary: "Stopped, as my owner asked.", blockedBy: "needs_owner" });
    return { text: "(no reply)" };
  };
  await say(kofi, crew.id, "build it");
  const first = await newestJob(kofi);
  session = first.id;
  const run = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: first.id } });
  assert.ok(run.planId && run.planStep, "the run does a plan step");
  await claim(key);
  const original = { ...WATCHDOG };
  setWatchdogForTests({ stallMs: 10 * 60_000 });
  try {
    const old = new Date(Date.now() - 20 * 60_000);
    await h.prisma.workspaceJob.update({ where: { id: first.id }, data: { status: "running", startedAt: old, claimedAt: old } });
    await checkSessions(h.app);
    await settleTurns();
  } finally {
    setWatchdogForTests(original);
  }
  const attention = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: builder.node.id, reason: "attention" } });
  assert.deepEqual([attention.planId, attention.planStep], [run.planId, run.planStep], "the note runs in the step's lane");
  const steered = await newestJob(kofi);
  assert.equal(steered.continueFromJobId, first.id, "the step's node steered its run");
  const next = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: steered.id } });
  assert.deepEqual([next.planId, next.planStep], [run.planId, run.planStep], "the steered run goes on with the step");
  const outside = async () => (await h.prisma.nodeTurn.findMany({ where: { nodeId: builder.node.id } })).filter((row) => /from outside the step/.test(row.note ?? ""));
  assert.deepEqual(await outside(), []);
  let step = await h.prisma.nodeStep.findUniqueOrThrow({ where: { missionId_id: { missionId: run.planId!, id: run.planStep! } } });
  assert.equal(step.status, "working", "and the step waits for it");

  // From its own chat too: steering the step's run there goes on with the step.
  await h.prisma.workspaceJob.update({ where: { id: first.id }, data: { status: "cancelled", finishedAt: new Date() } });
  assert.equal((await claim(key))?.id, steered.id);
  await say(kofi, builder.room.id, "tell it to use the bigger migration");
  const again = await newestJob(kofi);
  assert.equal(again.continueFromJobId, steered.id);
  const inherited = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: again.id } });
  assert.deepEqual([inherited.planId, inherited.planStep], [run.planId, run.planStep], "a steer from the node's chat continues the step");
  assert.deepEqual(await outside(), []);

  // Its owner tells the builder in its own chat to stop: the step hears it from its node, and reports.
  await say(kofi, builder.room.id, "stop the build");
  const stopped = (await h.prisma.nodeTurn.findMany({ where: { nodeId: builder.node.id, planStep: run.planStep } })).find((row) => /You stopped the agent run for your plan step from your conversation with your owner/.test(row.note ?? ""));
  assert.ok(stopped, "the step's lane hears its own node stopped the run");
  assert.deepEqual(await outside(), []);
  step = await h.prisma.nodeStep.findUniqueOrThrow({ where: { missionId_id: { missionId: run.planId!, id: run.planStep! } } });
  assert.deepEqual([step.status, step.result], ["blocked", "Stopped, as my owner asked."]);
});

test("one voice (crew-day): a watchdog note on a member's plan-step run that already ended reaches the member in the crew's conversation, and its words go on its step's line, never in the chat", async () => {
  const mira = await person("Mira");
  const { key } = await laptopFor(mira, "Mira's laptop");
  const lead = await createNode(mira, "manager");
  const coder = await createNode(mira, "feature-engineer");
  const made = await mira.inject({ method: "POST", url: "/api/node/crews", payload: { title: "Day crew", nodeIds: [lead.node.id, coder.node.id], leadNodeId: lead.node.id } });
  assert.equal(made.statusCode, 201, made.body);
  const crew = json(made).room as { id: string };
  const unasked = "Implementation is queued, and the tester is working. Verification and review are still waiting.";
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("build textstats")) return { calls: [crewPlan([{ to: "builder", brief: "Build textstats.py in the ensemble folder.", kind: "build" }])], then: "Planned." };
    if (turn.slug === "manager" && turn.transcript.includes("status?")) return { text: "In progress: @builder is building it." };
    if (turn.slug === "builder" && turn.transcript.includes("Your step in")) return startCall("Build textstats", "Build textstats.py.");
    // The coder's watchdog note in the crew's conversation: it reads the owner's "status?" there and answers it.
    if (turn.slug === "builder" && turn.transcript.includes("changed files outside its folder")) return { text: unasked };
    return { text: "(no reply)" };
  };
  await say(mira, crew.id, "build textstats");
  const job = await newestJob(mira);
  const run = await h.prisma.nodeRun.findUniqueOrThrow({ where: { jobId: job.id } });
  assert.ok(run.planId && run.planStep, "the run does the coder's plan step");
  const spec = (await claim(key))!;
  await say(mira, crew.id, "status?");
  // The run ends having written a scratch file in /tmp (crew-day: /tmp/textstats-missing.out); its end is not read yet,
  // so the step still works, as the coder's did while its change run waited.
  await complete(key, spec, "succeeded", { files: [{ path: "/tmp/textstats-missing.out", added: 1, removed: 0 }, { path: "textstats.py", added: 40, removed: 0 }] });
  await checkSessions(h.app);
  await settleTurns();
  const attention = await h.prisma.nodeTurn.findFirstOrThrow({ where: { nodeId: coder.node.id, reason: "attention" } });
  assert.deepEqual([attention.roomId, attention.planId, attention.planStep], [crew.id, null, null], "the path of finding 13: a conversation turn of the member in the crew's room, not its step's lane");
  assert.ok(seen.some((row) => row.slug === "builder" && row.transcript.includes("changed files outside its folder")), "the member took the note");
  const texts = (await read(mira, crew.id)).filter((row) => row.kind === "text" && row.authorNodeId);
  assert.deepEqual(texts.map((row) => row.authorNodeId), [lead.node.id], "one voice: only the lead wrote to the owner");
  assert.ok(!texts.some((row) => row.body === unasked));
  const step = await h.prisma.nodeStep.findUniqueOrThrow({ where: { missionId_id: { missionId: run.planId!, id: run.planStep! } } });
  assert.equal(step.progress, unasked, "its words are on its step's line, which its lead's board and the plan card show");
  const posting = await h.prisma.nodeDecision.findFirst({ where: { nodeId: coder.node.id, kind: "posting" } });
  assert.deepEqual(posting?.choice, { action: "note", why: "member" }, "recorded as a posting decision");
});

async function ask(key: Device, spec: Spec, title: string, extra: Record<string, unknown> = {}) {
  const response = await key.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/ask`, payload: { leaseToken: spec.leaseToken, title, event: "question", tier: "ordinary", ...extra } });
  assert.equal(response.statusCode, 201, response.body);
  return json(response).decisionId as string;
}

test("an agent's question of fact is answered by its node from the owner's own words; a permission, a refused topic or a made-up quote stays in Needs me", async () => {
  const ada = await person("Ada");
  const { key } = await laptopFor(ada, "Ada's laptop");
  const { node, room } = await createNode(ada, "feature-engineer");
  script = () => startCall("Fix the login redirect", "Fix the login redirect in the ensemble folder.");
  await say(ada, room.id, "Fix the login redirect in ensemble. Work on the testing branch and keep dark mode as it is.");
  const job = await newestJob(ada);
  const spec = (await claim(key))!;
  await h.prisma.workspaceJob.update({ where: { id: job.id }, data: { lastProgressAt: new Date() } });

  const branch = await ask(key, spec, "Which branch should I work on?", { options: ["main", "testing"] });
  const cost = await ask(key, spec, "The tests need the paid plan. Should I buy it?");
  const permission = await ask(key, spec, "Run `npm install`?", { event: "permission", command: "npm install" });
  seen.length = 0;
  script = (turn) =>
    turn.transcript.includes("Which branch should I work on?")
      ? call("node_answer_question", { decision: branch, answer: "testing", quote: "Work on the testing branch", source: "owner" })
      : { text: "(no reply)" };
  const before = (await sessionEvents(h.prisma, node.id)).filter((row) => row.action === "attention").length;
  await checkSessions(h.app);
  assert.equal((await sessionEvents(h.prisma, node.id)).filter((row) => row.action === "attention").length - before, 1, "only the question the node may answer reaches it");
  await settleTurns();
  const note = seen.find((row) => row.transcript.includes("Which branch should I work on?"))!;
  assert.match(note.transcript, /asks: “Which branch should I work on\?” \(options: “main”, “testing”\)\. It waits for your owner on the run's card in the chat/);
  assert.ok(note.tools.includes("node_answer_question"));
  const answered = await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: branch } });
  assert.deepEqual([answered.status, answered.decision, answered.reason], ["decided", "allow", "testing"]);
  assert.deepEqual((({ handle, source, quote }) => ({ handle, source, quote }))((answered.detail as any).answeredBy), { handle: node.slug, source: "owner", quote: "Work on the testing branch" });
  const fromComputer = json(await key.inject({ method: "GET", url: `/api/devices/self/decisions/${branch}?timeout=1` }));
  assert.deepEqual([fromComputer.status, fromComputer.reason], ["decided", "testing"], "the computer's agent gets the answer");
  const line = await h.prisma.workspaceEvent.findFirstOrThrow({ where: { jobId: job.id, kind: "needs_me_answered" } });
  assert.match((line.data as { title: string }).title, new RegExp(`^Answered by @${node.slug} from its owner's message: “testing”`));
  assert.ok((await sessionEvents(h.prisma, node.id, { sessionId: job.id })).some((row) => row.action === "answer"));

  // The node cannot answer the rest, whatever it tries.
  results.length = 0;
  const port = await ask(key, spec, "Which port should the dev server use?");
  const tries: Record<string, unknown>[] = [
    { decision: cost, answer: "Yes", quote: "Fix the login redirect in ensemble", source: "owner" },
    { decision: permission, answer: "allow", quote: "Fix the login redirect in ensemble", source: "owner" },
    { decision: port, answer: "3000", quote: "use port 3000 for the dev server", source: "owner" },
    { decision: port, answer: "3000", quote: "Work on the testing branch", source: "mission" },
  ];
  for (const args of tries) {
    script = () => call("node_answer_question", args);
    await say(ada, room.id, "answer the agent if you can");
  }
  for (const id of [cost, permission, port]) assert.equal((await h.prisma.agentDecision.findUniqueOrThrow({ where: { id } })).status, "pending", "it waits in Needs me");
  const said = results.join("\n");
  assert.match(said, /It is about cost, which only your owner decides\./);
  assert.match(said, /It asks for a permission, which only your owner gives\./);
  assert.match(said, /That quote is not in your owner's message, word for word\./);
  assert.match(said, /This run is not part of a mission\./);

  // Its owner can turn answering off: then the tool is not offered and no question reaches the node.
  const off = await ada.inject({ method: "PATCH", url: `/api/node/nodes/${node.id}`, payload: { autonomy: { answerAgentQuestions: false } } });
  assert.equal(off.statusCode, 200, off.body);
  seen.length = 0;
  script = () => ({ text: "(no reply)" });
  await ask(key, spec, "Should the button be blue?");
  const quiet = (await sessionEvents(h.prisma, node.id)).length;
  await checkSessions(h.app);
  assert.equal((await sessionEvents(h.prisma, node.id)).length, quiet, "no question reaches a node told not to answer");
  await say(ada, room.id, "anything new?");
  assert.ok(!seen.at(-1)!.tools.includes("node_answer_question"));
});

test("a run's end closes its Needs me requests in the same transaction; a late answer is refused and the first answer wins", async () => {
  const sam = await person("Sam");
  const { key } = await laptopFor(sam, "Sam's laptop");
  const { room } = await createNode(sam, "assistant");
  script = () => startCall("Ship it", "Ship it.");
  await say(sam, room.id, "ship it");
  const spec = (await claim(key))!;

  // Two answers at once: one wins, the other is told and changes nothing.
  const contested = await ask(key, spec, "Ready to continue?", { event: "permission" });
  const [allow, deny] = await Promise.all([
    sam.inject({ method: "POST", url: `/api/decisions/${contested}/decide`, payload: { decision: "allow" } }),
    sam.inject({ method: "POST", url: `/api/decisions/${contested}/decide`, payload: { decision: "deny" } }),
  ]);
  assert.deepEqual([allow.statusCode, deny.statusCode].sort(), [200, 409], `${allow.body} ${deny.body}`);
  const loser = allow.statusCode === 409 ? allow : deny;
  assert.equal(json(loser).error, "Already answered.");
  const kept = await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: contested } });
  assert.equal(kept.decision, allow.statusCode === 200 ? "allow" : "deny");

  // The run ends on the computer: its open request closes with it.
  const open = await ask(key, spec, "Which file?");
  await complete(key, spec, "failed");
  const closed = await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: open } });
  assert.deepEqual([closed.status, closed.reason], ["expired", WORK_ENDED]);
  assert.ok(closed.decidedAt);
  const late = await sam.inject({ method: "POST", url: `/api/decisions/${open}/decide`, payload: { decision: "allow" } });
  assert.equal(late.statusCode, 409);
  assert.equal(json(late).error, "This request ended with its work.");
  assert.deepEqual(await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: open } }), closed, "a late answer changes nothing");
  assert.ok(!json(await sam.inject({ method: "GET", url: "/api/decisions?status=pending" })).decisions.some((row: { id: string }) => row.id === open), "Needs me no longer lists it");

  // Every other way a run ends closes them too: a lease that ran out, a stop, a direct update.
  script = () => call("node_session_send", { session: spec.id, prompt: "Try again.", delivery: "queue", title: "Again" });
  await say(sam, room.id, "try again");
  const again = (await claim(key))!;
  const lost = await ask(key, again, "Which config?");
  await h.prisma.workspaceJob.update({ where: { id: again.id }, data: { leaseUntil: new Date(Date.now() - 1000) } });
  await sweepExpiredDeviceLeases(h.app);
  assert.deepEqual(await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: lost }, select: { status: true, reason: true } }), { status: "expired", reason: WORK_ENDED });

  const task = await h.prisma.task.create({ data: { userId: sam.id, title: "Elsewhere", createdBy: "me" } });
  const other = await h.prisma.workspaceJob.create({ data: { userId: sam.id, taskId: task.id, kind: "code", provider: "codex", model: "default", executionMode: "sandbox", status: "running", startedAt: new Date() } });
  const pending = await h.prisma.agentDecision.create({ data: { userId: sam.id, source: "ensemble", event: "question", toolName: "Question", title: "Which?", sessionId: other.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const editor = await h.prisma.agentDecision.create({ data: { userId: sam.id, source: "claude", event: "PreToolUse", toolName: "Bash", title: "Run ls", sessionId: other.id, expiresAt: new Date(Date.now() + 3600_000) } });
  await h.prisma.workspaceJob.update({ where: { id: other.id }, data: { status: "cancelled", finishedAt: new Date() } });
  assert.equal((await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: pending.id } })).status, "expired");
  assert.equal((await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: editor.id } })).status, "pending", "an editor's own prompt is not a run's request");

  // A request left pending by a run that ended before requests closed with it is refused and closed when answered.
  const stale = await h.prisma.agentDecision.create({ data: { userId: sam.id, source: "ensemble", event: "question", toolName: "Question", title: "Old?", sessionId: other.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const refused = await sam.inject({ method: "POST", url: `/api/decisions/${stale.id}/decide`, payload: { decision: "allow" } });
  assert.equal(refused.statusCode, 409);
  assert.equal(json(refused).error, "This request ended with its work.");
  assert.deepEqual(await h.prisma.agentDecision.findUniqueOrThrow({ where: { id: stale.id }, select: { status: true, reason: true } }), { status: "expired", reason: WORK_ENDED });
});

test("the owner's reply in the chat answers what its session waits on, and every Needs me drops it at once", async () => {
  const { sseHub } = await import("../lib/sse.js");
  const { pollRuns } = await import("./runs.js");
  const ada = await person("Ada");
  const { key } = await laptopFor(ada, "Ada's laptop");
  const { node, room } = await createNode(ada, "feature-engineer");
  script = () => startCall("Fix the login redirect", "Fix the login redirect in the ensemble folder.");
  await say(ada, room.id, "Fix the login redirect in ensemble.");
  script = () => ({ text: "(no reply)" });
  const job = await newestJob(ada);
  const spec = (await claim(key))!;
  const hubList = async () => json(await ada.inject({ method: "GET", url: "/api/decisions?surface=hub" })).decisions as Array<{ id: string; origin: { agent: string | null; folder: string | null; computer: string | null; node: { slug: string; roomId: string } | null } | null }>;
  const state = async (id: string) => {
    const row = await h.prisma.agentDecision.findUniqueOrThrow({ where: { id } });
    return [row.status, row.decision, row.reason];
  };

  // The Hub lists the session's question as the session's: its agent, folder and computer, via its node.
  const branch = await ask(key, spec, "Which branch should I use?", { allowCustom: true });
  const listed = (await hubList()).find((row) => row.id === branch)!;
  assert.deepEqual(listed.origin, { ...listed.origin, agent: "Claude Code", folder: "ensemble", computer: "Ada's laptop" });
  assert.deepEqual([listed.origin!.node!.slug, listed.origin!.node!.roomId], [node.slug, room.id]);
  assert.equal(json(await ada.inject({ method: "GET", url: "/api/shell" })).decisions, 1);

  // A typed reply in the chat is the answer: the computer's agent gets the words, and the Hub and Node hear it at once.
  const frames: Array<{ to: string; event: string; data: { id?: string; status?: string } }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => frames.push({ to: userId, event: frame.event, data: frame.data as { id?: string; status?: string } }));
  try {
    await say(ada, room.id, "Use the develop branch, please.");
  } finally {
    stop();
  }
  assert.deepEqual(await state(branch), ["decided", "allow", "Use the develop branch, please."]);
  assert.ok(frames.some((row) => row.to === ada.id && row.event === "decision" && row.data.id === branch && row.data.status === "decided"), "the Hub's Needs me hears it");
  assert.ok(frames.some((row) => row.to === `node:${ada.id}` && row.event === "node.needs"), "and so does Node's");
  const fromComputer = json(await key.inject({ method: "GET", url: `/api/devices/self/decisions/${branch}?timeout=1` }));
  assert.deepEqual([fromComputer.status, fromComputer.reason], ["decided", "Use the develop branch, please."]);
  assert.ok(!(await hubList()).some((row) => row.id === branch));
  assert.equal(json(await ada.inject({ method: "GET", url: "/api/shell" })).decisions, 0);
  const said = (await read(ada, room.id)).find((row) => row.kind === "status" && row.data?.answeredFromChat?.decisionId === branch);
  assert.equal(said?.body, "Sent your reply to Claude Code as its answer to “Which branch should I use?”.");
  assert.ok((await sessionEvents(h.prisma, node.id, { sessionId: job.id })).some((row) => row.action === "answer" && row.actor === "owner" && row.via === "chat"), "the node's work board says so");
  assert.ok(seen.some((turn) => turn.transcript.includes("Use the develop branch, please.")), "the node still reads the reply");

  // A question with options takes the one the reply names; a permission takes an explicit yes or no and waits on anything else.
  const database = await ask(key, spec, "Which database?", { options: ["Postgres", "MySQL"] });
  await say(ada, room.id, "let's go with postgres");
  assert.deepEqual(await state(database), ["decided", "allow", "Postgres"]);
  const install = await ask(key, spec, "Run `npm install`?", { event: "permission", command: "npm install" });
  await say(ada, room.id, "No thanks");
  assert.deepEqual(await state(install), ["decided", "deny", null]);
  const lint = await ask(key, spec, "Run `npm run lint`?", { event: "permission", command: "npm run lint" });
  await say(ada, room.id, "skip linting, just run the unit tests");
  assert.deepEqual((await state(lint))[0], "pending", "a message that is not a yes or a no never refuses what the agent asked");
  assert.equal((await read(ada, room.id)).find((row) => row.data?.answeredFromChat?.decisionId === lint), undefined);
  const pick = await ask(key, spec, "Which runner?", { options: ["Vitest", "Jest"] });
  await say(ada, room.id, "hmm, let me think about it");
  assert.deepEqual((await state(pick))[0], "pending", "nor closes a question it does not answer");
  assert.equal((await ada.inject({ method: "POST", url: `/api/decisions/${lint}/decide`, payload: { decision: "allow" } })).statusCode, 200);
  assert.equal((await ada.inject({ method: "POST", url: `/api/decisions/${pick}/decide`, payload: { decision: "allow", reason: "Vitest" } })).statusCode, 200);

  // Two waiting at once: a reply that answers neither in particular leaves both on their cards; with one left, it answers that one.
  const port = await ask(key, spec, "Which port?", { allowCustom: true });
  const tests = await ask(key, spec, "Run the end-to-end tests too?", { event: "permission", command: "pnpm e2e" });
  await say(ada, room.id, "3000");
  assert.deepEqual([(await state(port))[0], (await state(tests))[0]], ["pending", "pending"]);
  assert.equal((await ada.inject({ method: "POST", url: `/api/decisions/${tests}/decide`, payload: { decision: "allow" } })).statusCode, 200);
  await say(ada, room.id, "3000");
  assert.deepEqual(await state(port), ["decided", "allow", "3000"]);

  // The run ends: its requests close with it, and every Needs me hears it.
  const later = await ask(key, spec, "Anything else?", { allowCustom: true });
  frames.length = 0;
  const heard = sseHub.onFrame(({ userId, frame }) => frames.push({ to: userId, event: frame.event, data: frame.data as { id?: string; status?: string } }));
  try {
    await complete(key, spec, "failed");
    await pollRuns(h.app);
  } finally {
    heard();
  }
  assert.equal((await state(later))[0], "expired");
  assert.ok(frames.some((row) => row.to === ada.id && row.event === "decision" && row.data.id === later && row.data.status === "expired"), "announced when its run ended");
  assert.equal(json(await ada.inject({ method: "GET", url: "/api/shell" })).decisions, 0);
});

test("starting a session for work like an earlier one shows that session first; newSession starts one anyway", async () => {
  const user = await person("Fit owner");
  const { laptop, key } = await laptopFor(user, "Fit laptop", [COPILOT]);
  const { node, room } = await createNode(user, "assistant");
  script = () => startCall("Fix the rate limiter in src/auth/session.ts", "The rate limiter in src/auth/session.ts lets bursts through. Fix it.", { agent: "copilot-cli" });
  await say(user, room.id, "Fix the rate limiter");
  const first = await h.prisma.nodeRun.findFirstOrThrow({ where: { userId: user.id, nodeId: node.id }, orderBy: { createdAt: "desc" } });
  const spec = await claim(key);
  assert.equal(spec?.id, first.jobId);
  await complete(key, spec!);

  results.length = 0;
  script = () => startCall("Follow up: rate limiter test in src/auth/session.ts", "Add a test for the rate limiter in src/auth/session.ts.", { agent: "copilot-cli" });
  await say(user, room.id, "Also add a test for the rate limiter");
  assert.match(results.join("\n"), /Not started yet/);
  assert.match(results.join("\n"), /node_session_send/);
  assert.equal(await h.prisma.workspaceJob.count({ where: { deviceId: laptop.id } }), 1, "nothing new started");

  results.length = 0;
  script = () => startCall("Follow up: rate limiter test in src/auth/session.ts", "Add a test for the rate limiter in src/auth/session.ts.", { agent: "copilot-cli", newSession: true });
  await say(user, room.id, "Start a fresh session for it");
  assert.doesNotMatch(results.join("\n"), /Not started yet/);
  assert.equal(await h.prisma.workspaceJob.count({ where: { deviceId: laptop.id } }), 2, "a new session started");
});
