/**
 * A team's asks through its lead (docs/16 §9 Team turns), against the database, with a simulated paired computer: a
 * role's question or permission request shows in the lead's thread by role and is answered there or in the role's own
 * thread, the first answer winning and reaching the role; Needs me lists it at once, naming the role and linking the
 * lead's thread, and the lead's thread on screen holds its roles' asks' alerts as their own would; the lead's next
 * turn hears which roles wait;
 * and the lead role's own agent, model and thinking lead a team left to Auto, checked on that computer.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { SubscriptionAgent } from "@ensemble/shared-types";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
// The simulated computer leaves runs at work: they end before the accounts go.
after(() => h.close({ endRuns: true }));
const db = h.prisma;
const { saveSettings } = await import("../lib/settings.js");
const { markCodePresent, unwatchThread, watchThread } = await import("../lib/code-watch.js");
const { LEFT_GRACE_MS, releaseHeldAsks, sweepAskTimers } = await import("../workspace/ask-timers.js");
const { waitingRoles } = await import("./team-run.js");
const { teamContextOf, teamWaitingOf, waitingLines } = await import("./orchestration.js");

const AGENTS: SubscriptionAgent[] = [
  { id: "copilot-cli", via: "cli", version: "1.0.40", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", efforts: ["low", "medium", "high"] }, { id: "mai-code-2", label: "MAI Code 2", efforts: ["low", "medium", "high"] }], checkedAt: new Date().toISOString() },
  { id: "codex", via: "cli", version: "0.130.0", signedIn: false, models: [], checkedAt: new Date().toISOString() },
];
const CAPS = { codeAgent: 2, team: 1, engines: ["copilot-cli", "codex", "claude-code"], agents: AGENTS };
const FOLDER = "/work/app";

type Spec = { id: string; leaseToken: string; provider: string; model: string; reasoningEffort: string | null; team?: { waiting?: Array<{ role: string; thread: string; kind: string; text: string }> } };
type Ask = { id: string; event: string; title: string; detail: { command?: string | null; taskId?: string }; role: { id: string; name: string }; thread: { id: string; title: string } };

async function setup(lead: Record<string, unknown> = {}) {
  const user = await h.asUser();
  await saveSettings(db, user.id, { orchestration: { maxConcurrentJobs: 8 } });
  const token = await h.asToken(user, "device");
  const device = await db.device.create({ data: { userId: user.id, tokenId: token.id, name: "Studio", platform: "linux", appVersion: "0.9.16", lastSeenAt: new Date(), capabilities: CAPS as object } });
  const role = (slug: string, name: string, over: Record<string, unknown>) =>
    db.agentRole.create({ data: { userId: user.id, slug, name, summary: `${name} things.`, instructions: `${name} carefully.`, mode: "prefer", canEdit: true, ...over } });
  const orchestrator = await role("orchestrator", "Orchestrator", { leads: true, position: 0, ...lead });
  const builder = await role("builder", "Builder", { agent: "copilot-cli", model: "mai-code-2", effort: "medium", position: 1 });
  const reviewer = await role("reviewer", "Reviewer", { agent: "copilot-cli", model: "gpt-6.1-terra", canEdit: false, position: 2 });
  const team = { on: true, roleIds: [orchestrator.id, builder.id, reviewer.id] };
  const thread = (await user.inject({ method: "POST", url: "/api/agent/threads", payload: { deviceId: device.id, folder: FOLDER, message: "Add retries" } })).json<{ thread: { id: string } }>().thread;
  const turn = { kind: "code", chat: true, surface: "code", engine: "copilot-cli", model: "gpt-6.1-terra", reasoningEffort: "medium", deviceId: device.id, markDone: false, branchMode: "as-is", mode: "ask", folder: FOLDER, team };
  return { user, token, device, team, thread, turn, roles: { orchestrator, builder, reviewer } };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function claim(s: Setup): Promise<Spec> {
  const response = await s.token.inject({ method: "POST", url: "/api/devices/self/claim", payload: {} });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<Spec>();
}

async function send(s: Setup, instructions: string, extra: Record<string, unknown> = {}): Promise<Spec> {
  const previous = await db.workspaceJob.findFirst({ where: { taskId: s.thread.id }, orderBy: { createdAt: "desc" } });
  const sent = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: s.thread.id, instructions, ...(previous ? { continueFromJobId: previous.id } : {}), ...extra } });
  assert.equal(sent.statusCode, 201, sent.body);
  return claim(s);
}

async function tool(s: Setup, spec: Spec, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/team`, headers: { "x-ensemble-job-lease": spec.leaseToken }, payload: { name, args } });
  assert.equal(response.statusCode, 200, response.body);
  return JSON.parse(response.json<{ text: string }>().text) as Record<string, unknown>;
}

async function complete(s: Setup, spec: Spec, summary: string) {
  const done = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/complete`, payload: { leaseToken: spec.leaseToken, outcome: "succeeded", summary, results: [] } });
  assert.equal(done.statusCode, 200, done.body);
}

async function ask(s: Setup, spec: Spec, body: Record<string, unknown>): Promise<string> {
  const response = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/ask`, payload: { leaseToken: spec.leaseToken, ...body } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ decisionId: string }>().decisionId;
}

/**
 * The lead hands one step to the Builder and ends its turn; the computer takes the Builder's run. `worktree`: the Builder
 * works in its own worktree, so the lead's next turn need not wait for the folder.
 */
async function builderAtWork(s: Setup, isolation: "shared" | "worktree" = "shared") {
  const lead = await send(s, "Add retries to the API client.");
  const step = await tool(s, lead, "ensemble_delegate", { role: "builder", task: "Add a retry wrapper to lib/api.ts.", title: "Retry wrapper", isolation });
  await complete(s, lead, "Handed the wrapper to the Builder.");
  const child = await claim(s);
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: child.id } })).taskId, step.id);
  return { lead, child, childThread: step.id as string };
}

const thread = async (user: HttpUser, id: string) => {
  const response = await user.inject({ method: "GET", url: `/api/agent/threads/${id}` });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<{ asks: Array<{ id: string }>; teamAsks: Ask[]; children: Array<{ id: string; state: string; question: string | null }> }>();
};
const needsMe = async (user: HttpUser) => {
  const response = await user.inject({ method: "GET", url: "/api/decisions?surface=hub" });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<{ decisions: Array<{ id: string; origin?: { role?: string | null; lead?: { id: string; title: string } | null } | null }> }>().decisions;
};
const leadUrl = (s: Setup) => `/code?view=agent&thread=${encodeURIComponent(s.thread.id)}`;

test("a role's permission request shows in the lead's thread by role; an answer there reaches the role, and the first answer wins", async () => {
  const s = await setup();
  const { child, childThread } = await builderAtWork(s);
  const id = await ask(s, child, { title: "Run npm install", event: "permission", toolName: "Bash", command: "npm install" });

  const lead = await thread(s.user, s.thread.id);
  assert.equal(lead.teamAsks.length, 1);
  const shown = lead.teamAsks[0]!;
  assert.deepEqual([shown.id, shown.event, shown.role.name, shown.thread.id, shown.thread.title, shown.detail.command], [id, "permission", "Builder", childThread, "Retry wrapper", "npm install"]);
  assert.equal(lead.asks.length, 0, "the lead's own asks stay its own");
  assert.equal(lead.children[0]!.state, "needs_you");
  assert.deepEqual((await thread(s.user, childThread)).asks.map((row) => row.id), [id], "the role's own thread shows it too");

  // Answered in the lead's thread: the computer that runs the role gets the answer.
  const answered = await s.user.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "allow", scope: "once" } });
  assert.equal(answered.statusCode, 200, answered.body);
  const read = await s.token.inject({ method: "GET", url: `/api/devices/self/decisions/${id}?timeout=1` });
  assert.equal(read.statusCode, 200, read.body);
  assert.deepEqual([read.json<{ status: string }>().status, read.json<{ decision: string }>().decision], ["decided", "allow"]);

  // The same card in the role's own thread is answered already.
  const again = await s.user.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "deny", scope: "once" } });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id } })).decision, "allow");
  assert.equal((await thread(s.user, s.thread.id)).teamAsks.length, 0);
  assert.equal((await thread(s.user, childThread)).asks.length, 0);
});

test("the lead's thread on screen holds its roles' asks' alerts; Needs me names the role and links the lead's thread at once", async () => {
  const s = await setup();
  const { child } = await builderAtWork(s);
  await markCodePresent(s.user.id, false);
  await watchThread(s.user.id, s.thread.id);
  const held = await ask(s, child, { title: "Which table keeps the export?", event: "question", options: ["exports", "reports"] });
  const row = await db.agentDecision.findUniqueOrThrow({ where: { id: held } });
  assert.ok(row.holdUntil, "held while the lead's thread is open");
  assert.equal(row.surfacedAt, null);
  assert.equal(await db.notification.count({ where: { subject: `decision:${held}` } }), 0);
  const card = (await needsMe(s.user)).find((item) => item.id === held);
  assert.ok(card, "in Needs me at once, though its alert waits");
  assert.equal(card.origin?.role, "Builder");
  assert.deepEqual(card.origin?.lead, { id: s.thread.id, title: (await db.task.findUniqueOrThrow({ where: { id: s.thread.id } })).title });

  // Its hold ends unanswered: an alert that opens the lead's thread.
  await db.agentDecision.update({ where: { id: held }, data: { holdUntil: new Date(Date.now() - 1_000) } });
  await sweepAskTimers(h.app);
  assert.ok((await needsMe(s.user)).some((item) => item.id === held), "still listed once");
  assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${held}` } })).url, leadUrl(s));

  // Away from the lead's thread, a role's ask alerts at once, with a link to the lead's thread.
  await unwatchThread(s.user.id, s.thread.id);
  const now = await ask(s, child, { title: "May it start the dev server on port 3000?", event: "question", options: ["Yes", "No"] });
  const placed = await db.agentDecision.findUniqueOrThrow({ where: { id: now } });
  assert.equal(placed.holdUntil, null);
  assert.ok(placed.surfacedAt);
  assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${now}` } })).url, leadUrl(s));
});

test("leaving a role's thread keeps its ask's alert held while the lead's thread is open; leaving the lead's thread sends the alert", async () => {
  const s = await setup();
  const { child, childThread } = await builderAtWork(s);
  await markCodePresent(s.user.id, false);
  const watch = (id: string, open: boolean) => s.user.inject({ method: "POST", url: `/api/agent/threads/${id}/watch`, payload: { open } });
  assert.equal((await watch(s.thread.id, true)).statusCode, 204);
  assert.equal((await watch(childThread, true)).statusCode, 204);
  const id = await ask(s, child, { title: "Which table keeps the export?", event: "question", options: ["exports", "reports"] });
  const held = await db.agentDecision.findUniqueOrThrow({ where: { id } });
  assert.ok(held.holdUntil);

  // The role's thread closes; the lead's, which shows the ask too, is still open.
  assert.equal((await watch(childThread, false)).statusCode, 204);
  assert.equal(await releaseHeldAsks(db, s.user.id), 0);
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id } })).surfacedAt, null);
  assert.ok((await needsMe(s.user)).some((item) => item.id === id), "listed all along");

  // The lead's thread closes too: shortly after, its alert to the lead's thread, before its hold ends.
  assert.equal((await watch(s.thread.id, false)).statusCode, 204);
  const started = Date.now();
  while (!(await db.notification.count({ where: { subject: `decision:${id}` } })) && Date.now() - started < LEFT_GRACE_MS + 5_000) await new Promise((resolve) => setTimeout(resolve, 50));
  const surfaced = await db.agentDecision.findUniqueOrThrow({ where: { id } });
  assert.ok(surfaced.surfacedAt, "alerted once the person left both threads");
  assert.ok(surfaced.surfacedAt.getTime() < held.holdUntil.getTime(), "without waiting the rest of its hold");
  assert.ok((await needsMe(s.user)).some((item) => item.id === id));
  assert.equal((await db.notification.findFirstOrThrow({ where: { subject: `decision:${id}` } })).url, leadUrl(s));
  assert.equal(await releaseHeldAsks(db, s.user.id), 0, "once");
});

test("the lead's next turn hears which roles wait for the person, and on what", async () => {
  const s = await setup();
  const { child, childThread } = await builderAtWork(s, "worktree");
  await ask(s, child, { title: "Install the packages", event: "permission", toolName: "Bash", command: "npm install" });
  assert.deepEqual(await waitingRoles(db, s.user.id, s.thread.id), [{ role: "Builder", thread: childThread, kind: "permission", text: "Install the packages (npm install)" }]);

  // The person messages the lead while the Builder waits: the claim says so, and the computer keeps it for the packet.
  const next = await send(s, "How is it going?");
  assert.deepEqual(next.team?.waiting, [{ role: "Builder", thread: childThread, kind: "permission", text: "Install the packages (npm install)" }]);
  const kept = teamContextOf(next.team);
  assert.deepEqual(teamWaitingOf(kept), next.team?.waiting);
  assert.deepEqual(waitingLines(teamWaitingOf(kept)), [`- Builder (thread ${childThread}) asks to: Install the packages (npm install)`]);
  // Only a lead's turn keeps them: a role's own never does.
  const role = ((await db.workspaceJob.findUniqueOrThrow({ where: { id: child.id } })).context as { role: unknown }).role;
  assert.equal(teamContextOf({ role, waiting: next.team?.waiting }).teamWaiting, undefined);
});

test("a team left to Auto leads on the lead role's agent, model and thinking, checked on that computer", async () => {
  const s = await setup({ agent: "copilot-cli", model: "mai-code-2", effort: "low" });
  // A Code tab message that names no agent.
  const auto = await send(s, "Add retries to the API client.", { engine: "ensemble", model: undefined, reasoningEffort: undefined });
  assert.deepEqual([auto.provider, auto.model, auto.reasoningEffort], ["copilot-cli", "mai-code-2", "low"]);
  await complete(s, auto, "Nothing to hand out yet.");
  // An agent the person names wins.
  const named = await send(s, "Go on.");
  assert.deepEqual([named.provider, named.model], ["copilot-cli", "gpt-6.1-terra"]);
  await complete(s, named, "Done.");

  // A board task assigned with its team on and the agent left to Auto.
  const task = await db.task.create({ data: { userId: s.user.id, title: "Add retries to the API client", owner: "me", status: "todo" } });
  const assigned = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: task.id, engine: "ensemble", deviceId: s.device.id, mode: "review", markDone: true, team: s.team, folder: FOLDER } });
  assert.equal(assigned.statusCode, 201, assigned.body);
  const lead = await db.workspaceJob.findUniqueOrThrow({ where: { id: assigned.json<{ jobId: string }>().jobId } });
  assert.deepEqual([lead.provider, lead.model, lead.reasoningEffort], ["copilot-cli", "mai-code-2", "low"]);

  // The lead role on an agent that computer has not signed in: refused with the reason, nothing made.
  await db.agentRole.update({ where: { id: s.roles.orchestrator.id }, data: { agent: "codex", model: null, effort: null } });
  const other = await db.task.create({ data: { userId: s.user.id, title: "Add jitter", owner: "me", status: "todo" } });
  const refused = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: other.id, engine: "ensemble", deviceId: s.device.id, mode: "review", markDone: true, team: s.team, folder: FOLDER } });
  assert.equal(refused.statusCode, 403, refused.body);
  assert.equal(refused.json<{ error: string }>().error, "Orchestrator runs on Codex, which is not signed in on Studio. Sign in there, or change the role's agent. Or pick another agent for this run.");
  assert.equal(await db.task.count({ where: { userId: s.user.id, forTaskId: other.id } }), 0, "no thread half made");
  const turn = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: s.thread.id, instructions: "Again.", engine: "ensemble", model: undefined, reasoningEffort: undefined } });
  assert.equal(turn.statusCode, 403, turn.body);
  assert.match(turn.json<{ error: string }>().error, /^Orchestrator runs on Codex, which is not signed in on Studio\./);
  // A model the agent does not offer there is refused too, never swapped.
  await db.agentRole.update({ where: { id: s.roles.orchestrator.id }, data: { agent: "copilot-cli", model: "gpt-7-sol", effort: null } });
  const model = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: other.id, engine: "ensemble", deviceId: s.device.id, mode: "review", markDone: true, team: s.team, folder: FOLDER } });
  assert.equal(model.statusCode, 403, model.body);
  assert.match(model.json<{ error: string }>().error, /^Orchestrator runs on Copilot with gpt-7-sol, which Copilot on Studio does not offer\./);
});

test("the lead answers a role's decision question only when the person, its plan or its step settles it, and never a permission", async () => {
  const s = await setup();
  const { child, childThread } = await builderAtWork(s, "worktree");
  const id = await ask(s, child, { title: "Which table keeps the retry log?", event: "question", toolName: "question", options: ["exports", "reports"], recommended: "reports", recommendedByAgent: true });
  assert.deepEqual(await waitingRoles(db, s.user.id, s.thread.id), [{ role: "Builder", thread: childThread, kind: "question", text: "Which table keeps the retry log?", options: ["exports", "reports"], lead: true }]);

  // The person writes to the lead: its turn hears the question, its options, and that it may answer it.
  const next = await send(s, "Keep the retry log in the exports table, please.");
  assert.deepEqual(waitingLines(teamWaitingOf(teamContextOf(next.team))), [`- Builder (thread ${childThread}) asks: Which table keeps the retry log? Options: “exports”, “reports”. [you may answer]`]);

  // Only an option, only from a source that says so, word for word.
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "logs", source: "person", quote: "exports table" })).error), /one of its options/);
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "exports", source: "plan", quote: "exports table" })).error), /no plan/);
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "exports", source: "person", quote: "the logs table" })).error), /not in the person's message/);
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "exports", source: "suggested" })).error), /recommended “reports”/);
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: s.thread.id, answer: "exports", source: "suggested" })).error), /not one of your team's threads/);

  const answered = await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "Exports", source: "person", quote: "in the exports table" });
  assert.deepEqual([answered.answer, answered.from], ["exports", "person"]);
  const row = await db.agentDecision.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([row.status, row.decision, row.reason, (row.detail as { answeredBy?: { source?: string; leadTaskId?: string } }).answeredBy?.source], ["decided", "allow", "exports", "person"]);
  const line = await db.workspaceEvent.findFirstOrThrow({ where: { jobId: child.id, kind: "needs_me_answered" } });
  assert.equal((line.data as { title: string }).title, "Answered by the team's lead from the person's message: “exports”");
  // The first answer wins: there is nothing more to answer, and the person's own answer is refused as for any other.
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "reports", source: "suggested" })).error), /asks nothing now/);
  assert.equal((await s.user.inject({ method: "POST", url: `/api/decisions/${id}/decide`, payload: { decision: "allow", scope: "once", reason: "reports" } })).statusCode, 409);

  // The agent's own recommended option, when nothing says otherwise.
  const second = await ask(s, child, { title: "Which retry count?", event: "question", toolName: "question", options: ["3", "5"], recommended: "5", recommendedByAgent: true });
  assert.equal((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "5", source: "suggested" })).answer, "5");
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: second } })).reason, "5");

  // A permission, or a question that amounts to consent, stays the person's.
  const allow = await ask(s, child, { title: "Install the packages", event: "permission", toolName: "Bash", command: "npm install" });
  assert.equal((await waitingRoles(db, s.user.id, s.thread.id))[0]!.lead, undefined);
  assert.match(String((await tool(s, next, "ensemble_answer_role", { id: childThread, answer: "Yes", source: "suggested" })).error), /the person's to answer/);
  assert.equal((await db.agentDecision.findUniqueOrThrow({ where: { id: allow } })).status, "pending");
});
