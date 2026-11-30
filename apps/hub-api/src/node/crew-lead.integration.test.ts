/**
 * A crew's lead end to end (docs/35 §6.1-6.4), against an in-memory database with the model scripted: with
 * members it coordinates (its tools, its instructions, a roster with each member's role, model and workload,
 * the crew board in its turns while a plan is live); node_assign gives one member one deliverable, whose task
 * carries the member's role, the owner's own words and the crew; a plan that gives the lead member work is
 * refused; an owner's change reaches a working step in its session, or redoes it after its attempt, never
 * leaving it blocked; a working step can be replaced; the report turn asks for the short report.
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
const { settleTurns } = await import("./queue.js");
const { pollRuns } = await import("./runs.js");
const { saveSettings } = await import("../lib/settings.js");
const { RunProfile } = await import("@ensemble/shared-types");
const { loadPlan } = await import("./plans.js");
after(() => h.close());

type Call = { name: string; arguments: Record<string, unknown> };
type Step = { calls?: Call[]; text?: string; then?: string; hold?: Promise<void> };
type Seen = { slug: string; transcript: string; system: string; tools: string[] };
let script: (turn: Seen) => Step = () => ({ text: "ok" });
const seen: Seen[] = [];
const toolResults: string[] = [];
/** The latest description each tool was offered with. */
const described = new Map<string, string>();

setAskRuntimeStreamForTests(async (args) => {
  const messages = args.messages as Array<{ role?: string; content?: unknown }>;
  const system = messages.filter((row) => row.role === "system").map((row) => String(row.content)).join("\n");
  const slug = /You are .+? \(@([a-z0-9-]+)\), (?:an Ensemble Node|a temporary helper)/.exec(system)?.[1] ?? "?";
  const last = messages.filter((row) => row.role === "user").at(-1)?.content;
  const transcript = Array.isArray(last) ? last.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : "")).join("\n") : String(last ?? "");
  const second = messages.at(-1)?.role === "tool";
  const current: Seen = { slug, transcript, system, tools: ((args.chatTools ?? []) as Array<{ function: { name: string } }>).map((spec) => spec.function.name) };
  for (const spec of (args.chatTools ?? []) as Array<{ function: { name: string; description?: string } }>) described.set(spec.function.name, spec.function.description ?? "");
  if (!second) seen.push(current);
  else toolResults.push(String(messages.at(-1)?.content ?? ""));
  const step = script(current);
  if (!second && step.hold) await Promise.race([step.hold, new Promise<void>((resolve) => args.signal?.addEventListener("abort", () => resolve(), { once: true }))]);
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
  toolResults.length = 0;
});

const json = (response: LightMyRequestResponse) => response.json() as any;

async function person(name: string): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, emailVerifiedAt: new Date() } });
  return user;
}

async function crew(user: HttpUser, templates: string[]) {
  const ids: string[] = [];
  for (const templateId of templates) {
    const response = await user.inject({ method: "POST", url: "/api/node/nodes", payload: { templateId } });
    assert.equal(response.statusCode, 201, response.body);
    ids.push(json(response).node.id);
  }
  const made = await user.inject({ method: "POST", url: "/api/node/crews", payload: { title: `Crew ${randomBytes(3).toString("hex")}`, nodeIds: ids, leadNodeId: ids[0] } });
  assert.equal(made.statusCode, 201, made.body);
  return { ids, room: json(made).room as { id: string } };
}

async function laptopFor(user: HttpUser) {
  const key = await h.asToken(user, "device");
  const laptop = await h.prisma.device.create({ data: { userId: user.id, name: "Laptop", platform: "linux", tokenId: key.id, capabilities: { folders: ["live-test"], engines: ["claude-code", "codex"], reports: 2 }, lastSeenAt: new Date() } });
  await saveSettings(h.prisma, user.id, { runProfiles: [RunProfile.parse({ id: "careful", name: "Careful", engine: "claude-code", mode: "ask", delivery: "local", deviceId: laptop.id })], defaultRunProfileId: "careful" });
  return laptop;
}

/** Posts the owner's message; `settle: false` leaves its turns running (a held turn would never settle). */
async function post(user: HttpUser, roomId: string, body: string, options: { settle?: boolean } = {}) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  if (options.settle !== false) await settleTurns();
}

async function read(user: HttpUser, roomId: string) {
  const response = await user.inject({ method: "GET", url: `/api/node/rooms/${roomId}/messages` });
  assert.equal(response.statusCode, 200, response.body);
  return json(response).messages as Array<{ id: string; kind: string; body: string; authorKind: string; data: any }>;
}

async function until<T>(check: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string): Promise<T> {
  for (let tries = 0; tries < 400; tries += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

async function finishJob(jobId: string, report: Record<string, unknown>) {
  await h.prisma.workspaceJob.update({ where: { id: jobId }, data: { status: "succeeded", summary: "Done.", startedAt: new Date(), finishedAt: new Date(), report: report as never } });
  await pollRuns(h.app);
  await settleTurns();
}

const jobOf = async (planId: string, stepId: string, index = 0) => {
  const runs = await h.prisma.nodeRun.findMany({ where: { planId, planStep: stepId }, orderBy: { createdAt: "asc" } });
  assert.ok(runs[index], `run ${index} of step ${stepId}`);
  const job = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: runs[index]!.jobId }, include: { task: { select: { description: true } } } });
  return { run: runs[index]!, job, told: [job.task?.description, job.instructions].filter(Boolean).join("\n\n") };
};

test("a crew's lead with members coordinates: coordination and read tools, the lead's charter, and a roster with roles, models and workload", async () => {
  const mira = await person("Mira");
  const { ids, room } = await crew(mira, ["manager", "feature-engineer", "tester"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { model: "gpt-6.1-terra" } });
  script = (turn) => (turn.slug === "manager" ? { text: "Three of us: me, a builder and a tester." } : { text: "(no reply)" });
  await post(mira, room.id, "@manager who is in the crew?");
  const lead = seen.find((turn) => turn.slug === "manager")!;
  for (const name of ["node_assign", "node_plan", "node_plan_revise", "node_crew_add", "node_remember", "hub_create_tasks"]) assert.ok(lead.tools.includes(name), `${name} is offered`);
  for (const name of ["node_delegate", "node_session_start", "node_session_send", "computer_run", "computer_files_write", "node_work_start", "node_helper", "web_task", "browser_open", "hub_create_page"]) assert.ok(!lead.tools.includes(name), `${name} is the members' work`);
  assert.match(lead.system, /You lead this crew and are its one voice/);
  assert.doesNotMatch(lead.system, /Your agent sessions: node_sessions lists them|say in a line what you started/, "a solo node's sessions and its line about them");
  assert.match(lead.system, /- @builder: your owner's node “Feature engineer” \(engineer\): builds and fixes code through a coding agent, tests it and commits it; gpt-6\.1-terra; free/);
  assert.match(lead.system, /- @tester: your owner's node “Tester” \(tester\): tests others' work against the acceptance criteria, independently; the default model; free/);
  // A member, mentioned alone, keeps its own tools.
  script = (turn) => (turn.slug === "builder" ? { text: "Ready." } : { text: "(no reply)" });
  await post(mira, room.id, "@builder are you there?");
  assert.ok(seen.find((turn) => turn.slug === "builder")!.tools.includes("node_session_start"));
});

test("node_assign gives one member one deliverable: its task carries its role, the owner's words and the crew; the board shows the lead the work; the report is short", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  const ask = "@manager compare the three vendors' prices for me; a table with the source of each.";
  const research = gate();
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Vendor B is cheapest at 89 euros a month.\nThree prices compared, each with its source." };
    if (turn.slug === "manager" && turn.transcript.includes("how is it going")) return { text: "Still comparing the prices." };
    if (turn.slug === "manager") return { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices.", done: ["a table with each vendor's price and its source"] } }], then: "@researcher compares them." };
    if (turn.slug === "researcher") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "B 89, A 95, C 120 euros a month, each with its source." } }], then: "(no reply)", hold: research.opened };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, ask, { settle: false });
  const step = await until(() => seen.find((turn) => turn.slug === "researcher"), "the research step");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id }, include: { steps: true } });
  assert.equal(mission.steps.length, 1, "one row on the card");
  assert.equal((mission.ownerWords as { request: string }).request, ask, "the owner's words, as written");
  assert.match(step.transcript, /Your role:\nYou answer questions with sourced facts/);
  assert.ok(step.transcript.includes(`Your owner's words:\nWhat your owner asked, as written (their words are the authority; your lead's brief is how this step serves them):\n“${ask}”`), step.transcript);
  assert.match(step.transcript, /Crew: @manager \(lead\); @researcher \(researcher\), you\./);
  assert.match(step.transcript, /Done when:\n- a table with each vendor's price and its source/);

  // While it works, the lead's turn reads the board.
  await post(mira, room.id, "@manager how is it going?", { settle: false });
  const status = await until(() => seen.find((turn) => turn.slug === "manager" && turn.transcript.includes("how is it going")), "the lead's status turn");
  assert.match(status.transcript, /The crew board \(live, built by Ensemble from your plans in this room/);
  assert.match(status.transcript, new RegExp(`Plan \\[${mission.id}\\] “Compare the three vendors' prices\\.”: running, revision 0, \\d+ min\\. Your owner has seen 0 messages and 0 cards from the crew since they asked\\.`));
  assert.match(status.transcript, /- s1-[0-9a-f]{6} research @researcher: working/);
  assert.doesNotMatch(status.transcript, /- Plan \[/, "the work board leaves out what the crew board shows");

  research.open();
  await settleTurns();
  const report = seen.find((turn) => turn.slug === "manager" && turn.transcript.includes("nothing left to run"))!;
  assert.match(report.transcript, /Write your owner the final report, in at most 5 lines/);
  assert.doesNotMatch(report.transcript, /The crew board/, "its note states the plan in full: no second copy");
  assert.equal((await loadPlan(h.prisma, mission.id))!.data.status, "succeeded");
});

test("a plan that gives the lead building, writing, checking or reviewing is refused, with the member who could take it", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "feature-engineer"]);
  const plan = { goal: "Fix the build", steps: [{ id: "fix", to: "manager", kind: "build", brief: "Fix the failing build." }] };
  script = (turn) => (turn.slug === "manager" && turn.transcript.includes("fix the build") ? { calls: [{ name: "node_plan", arguments: plan }], then: "(no reply)" } : { text: "(no reply)" });
  await post(mira, room.id, "@manager fix the build yourself");
  assert.match(toolResults.join("\n"), /Step “fix” gives build work to you, the lead: give it to the member whose role fits \(@builder\)/);
  assert.equal(await h.prisma.nodeMission.count({ where: { userId: mira.id } }), 0);
});

test("an owner's change reaches a working step in its own session; the step finishes once, with the change in", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer"]);
  const change = "@manager change of plan: titles may also contain backslashes.";
  script = (turn) => {
    if (turn.slug !== "manager") return { text: "(no reply)" };
    if (turn.transcript.includes("nothing left to run")) return { text: "Titles with | and \\ render in one cell." };
    if (turn.transcript.includes("change of plan")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, amend: {}, constraints: { notes: ["Backslashes stay as typed."] } } }], then: "@builder takes backslashes in too." };
    return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." };
  };
  let planId = "";
  await post(mira, room.id, "@manager fix the tables: titles with | break them.");
  planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  const build = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } });
  const first = await jobOf(planId, build.id);
  assert.match(first.told, /## The owner's words\nWhat your owner asked, as written[^\n]*\n“@manager fix the tables: titles with \| break them\.”/);

  await post(mira, room.id, change);
  assert.match(toolResults.join("\n"), /your owner's change reached 1 working step\(s\), in their session/);
  const amended = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } });
  assert.equal(amended.packetVersion, 2, "a new version of its task");
  const header = (amended.packet as { header: { reason: string; owner: { changes: string[] } } }).header;
  assert.deepEqual([header.reason, header.owner.changes], ["amend", [change]]);
  // Its run had not started: the change is in its brief, and that same run carries it.
  const same = await jobOf(planId, build.id);
  assert.equal(same.job.id, first.job.id);
  assert.match(same.told, /Update from your owner: ## Changes\nThis is version 2 of this task[\s\S]*## Owner's change\n[\s\S]*“@manager change of plan: titles may also contain backslashes\.”/);
  assert.equal((amended.attempts as Array<{ amended?: { steered: string } }>)[0]!.amended!.steered, first.job.id);

  await finishJob(first.job.id, { outcome: "done", summary: "Escaped | and \\.", subject: { commit: "abc1234" } });
  const plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.steps[0]!.attempts.map((row) => row.reason), ["first"], "the change was taken in: no redo");
  assert.equal(plan.status, "succeeded");
  assert.deepEqual(plan.ownerWords?.changes.map((row) => row.text), [change]);
  assert.deepEqual(plan.constraints.notes, ["Backslashes stay as typed."]);
});

test("a working step whose work could not hear the change is done again with it, and never stays blocked for it", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  const first = gate();
  let planId = "";
  let researcherTurns = 0;
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Compared, monthly prices included." };
    if (turn.slug === "manager" && turn.transcript.includes("monthly prices")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, amend: { text: "Use monthly prices, not yearly." } } }], then: "(no reply)" };
    if (turn.slug === "manager") return { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices." } }], then: "On it." };
    if (turn.slug === "researcher") {
      researcherTurns += 1;
      if (researcherTurns === 1) return { calls: [{ name: "node_step_report", arguments: { outcome: "blocked", summary: "Prices are yearly only; not sure which to use.", blockedBy: "needs_owner" } }], then: "(no reply)", hold: first.opened };
      return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "Monthly: B 89, A 95, C 120." } }], then: "(no reply)" };
    }
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager compare the vendors", { settle: false });
  await until(() => seen.find((turn) => turn.slug === "researcher"), "the research step");
  planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  await post(mira, room.id, "@manager use monthly prices", { settle: false });
  await until(() => toolResults.find((text) => text.includes("owner's change reached")), "the change");
  assert.match(toolResults.join("\n"), /1 working step\(s\), which redo with it when their attempt ends/);
  first.open();
  await settleTurns();
  const plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.steps[0]!.attempts.map((row) => [row.reason, row.outcome]), [["first", "blocked"], ["amend", "done"]], "redone with the change instead of left blocked");
  const redo = seen.filter((turn) => turn.slug === "researcher")[1]!;
  // The change is the owner's own message as they wrote it, not the lead's rewording of it.
  assert.match(redo.transcript, /Your owner changed what they asked for after your part was first given\. Their words, as written:\n“@manager use monthly prices”/);
  assert.equal(plan.status, "succeeded");
  assert.equal(seen.filter((turn) => turn.slug === "manager" && turn.transcript.includes("your re-plan turn")).length, 0, "no re-plan for a blocked step");
});

test("a working step can be replaced: its run stops and the new step takes its place", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer", "feature-engineer"]);
  let planId = "";
  let stepId = "";
  script = (turn) => {
    if (turn.slug !== "manager") return { text: "(no reply)" };
    if (turn.transcript.includes("give it to the other builder")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "again", to: "builder-2", kind: "build", brief: "Escape | in record titles in Markdown tables.", replaces: stepId }] } }], then: "@builder-2 takes it." };
    return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." };
  };
  await post(mira, room.id, "@manager fix the tables");
  planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  stepId = (await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } })).id;
  const old = await jobOf(planId, stepId);
  await post(mira, room.id, "@manager give it to the other builder");
  assert.match(toolResults.join("\n"), /1 replaced/);
  const plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.steps.map((row) => [row.handle, row.status, row.supersededBy ?? null]), [["builder", "stopped", plan.steps[1]!.id], ["builder-2", "working", null]]);
  const stopped = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: old.job.id } });
  assert.ok(stopped.status === "cancelled" || stopped.cancelRequestedAt, `the old run is stopped (${stopped.status})`);
  assert.ok(await h.prisma.nodeRun.count({ where: { planId, planStep: plan.steps[1]!.id } }), "the new step has its own run");
});

test("only the owner's own message is stored as their words: a turn they did not start cannot amend from their old messages", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  let planId = "";
  script = (turn) => {
    if (turn.slug === "researcher") return { calls: [{ name: "node_step_report", arguments: { outcome: "blocked", summary: "The vendors' sites are down.", blockedBy: "missing_access" } }], then: "(no reply)" };
    // The lead's re-plan turn (nobody wrote anything new) tries to pass a change on from the owner's earlier words.
    if (turn.slug === "manager" && turn.transcript.includes("your re-plan turn")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, amend: {} } }], then: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("compare the vendors")) return { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices." } }], then: "On it." };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager compare the vendors", { settle: false });
  planId = (await until(() => h.prisma.nodeMission.findFirst({ where: { originRoomId: room.id } }), "the plan")).id;
  await settleTurns();
  assert.match(toolResults.join("\n"), /amend needs your owner's words/);
  const plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.ownerWords?.changes ?? [], [], "the owner's request was not stored again as a change");
  assert.deepEqual(plan.steps[0]!.attempts.map((row) => row.reason), ["first"], "and nothing was redone for it");
});

test("two revisions racing to replace the same working step: one takes it, the other is refused, and the old step ends replaced", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer", "feature-engineer"]);
  script = (turn) => (turn.slug === "manager" ? { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." } : { text: "(no reply)" });
  await post(mira, room.id, "@manager fix the tables");
  const planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  const stepId = (await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } })).id;
  const old = await jobOf(planId, stepId);
  const { revisePlan } = await import("./plans.js");
  const { StepInput } = await import("./plan-contract.js");
  const other = await h.prisma.nodeAgent.findFirstOrThrow({ where: { userId: mira.id, slug: "builder-2" } });
  const change = (id: string) => ({ add: [StepInput.parse({ id, to: "builder-2", kind: "build", brief: "Escape | in record titles.", replaces: stepId })], nodes: new Map([["builder-2", { node: other, handle: "builder-2" }]]) });
  const results = await Promise.allSettled([revisePlan(h.app, planId, change("a")), revisePlan(h.app, planId, change("b"))]);
  assert.equal(results.filter((row) => row.status === "fulfilled").length, 1, "one revision takes the step");
  assert.match(String((results.find((row) => row.status === "rejected") as PromiseRejectedResult | undefined)?.reason), /already replaced/);
  await settleTurns();
  const plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.steps.map((row) => [row.handle, row.status, Boolean(row.supersededBy)]), [["builder", "stopped", true], ["builder-2", "working", false]]);
  // The old run's end, whenever it comes, wakes nobody and changes nothing.
  await finishJob(old.job.id, { outcome: "done", summary: "Escaped |.", subject: { commit: "abc1234" } });
  assert.equal(await h.prisma.nodeTurn.count({ where: { planId, planStep: stepId, createdAt: { gt: old.run.createdAt } } }), 0);
  assert.equal((await loadPlan(h.prisma, planId))!.data.steps[0]!.status, "stopped");
});

test("an owner's change sent into a session as the step's attempt moves on is taken back: the queued message never reports onto the next attempt", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer"]);
  script = (turn) => (turn.slug === "manager" ? { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." } : { text: "(no reply)" });
  await post(mira, room.id, "@manager fix the tables");
  const planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  const row = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } });
  const first = await jobOf(planId, row.id);
  await h.prisma.workspaceJob.update({ where: { id: first.job.id }, data: { status: "running", startedAt: new Date() } });
  // The change reached the attempt, and its result took it in just as the change was being sent (the race).
  const at = new Date().toISOString();
  const attempts = (row.attempts as Array<Record<string, unknown>>).map((item) => ({ ...item, amended: { at, steered: null, taken: at, redone: null } }));
  await h.prisma.nodeStep.update({ where: { missionId_id: { missionId: planId, id: row.id } }, data: { attempts: attempts as never } });
  const { steerAmended } = await import("./amend.js");
  const result = await steerAmended(h.app, planId, [row.id]);
  assert.deepEqual(result.steered, []);
  const sent = await h.prisma.workspaceJob.findMany({ where: { userId: mira.id, id: { not: first.job.id } } });
  assert.ok(sent.length >= 1, "a message went into the session");
  for (const job of sent) assert.ok(job.status === "cancelled" || job.cancelRequestedAt, `the message sent too late is taken back (${job.status})`);
});

test("a lead whose only member is paused does not coordinate: it keeps a solo node's tools and rules, and can still get the work done", async () => {
  const mira = await person("Mira");
  const { ids, room } = await crew(mira, ["manager", "researcher"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { status: "paused" } });
  script = (turn) => (turn.slug === "manager" ? { text: "I can look that up myself." } : { text: "(no reply)" });
  await post(mira, room.id, "@manager what do the three vendors charge?");
  const lead = seen.find((turn) => turn.slug === "manager")!;
  assert.ok(!lead.tools.includes("node_assign"), "nobody to assign to");
  assert.ok(lead.tools.includes("node_delegate") || lead.tools.includes("node_session_start") || lead.tools.includes("node_work_start"), `its own hands: ${lead.tools.join(", ")}`);
  assert.doesNotMatch(lead.system, /You lead this crew and are its one voice/);
});

test("a coordinating lead's own earlier run ends: it reports and hands what is left to a member; no tool text points it at sessions", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { ids, room } = await crew(mira, ["manager", "feature-engineer"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[0]! }, data: { autonomy: { computerFiles: true } } });
  script = (turn) => (turn.slug === "manager" ? { text: "The migration finished; @builder can take the follow-up." } : { text: "(no reply)" });
  const { enqueueTurn } = await import("./queue.js");
  // A run it started on its own before the crew had members ends now.
  await enqueueTurn(h.app, { nodeId: ids[0]!, roomId: room.id, reason: "run", note: "Your agent run ended (succeeded): Migrated the database." });
  await settleTurns();
  const lead = seen.find((turn) => turn.slug === "manager")!;
  assert.ok(!lead.tools.includes("node_session_send") && !lead.tools.includes("node_session_start"), "no sessions in any of its turns");
  assert.match(lead.transcript, /You lead this crew now: report this run's result[^\n]*node_assign/);
  assert.ok(lead.tools.includes("node_computer_files"));
  assert.doesNotMatch(described.get("node_computer_files") ?? "", /node_session_start|node_session_send/);
  assert.match(described.get("node_computer_files") ?? "", /a member/);
});

test("the crew board shows this room's live plans, however many the lead runs in its other crews", async () => {
  const mira = await person("Mira");
  const { ids, room } = await crew(mira, ["manager", "researcher"]);
  const elsewhere = await crew(mira, ["researcher"]);
  const { postMessage } = await import("./store.js");
  const { loadCrewBoard } = await import("./board.js");
  const lead = await h.prisma.nodeAgent.findUniqueOrThrow({ where: { id: ids[0]! } });
  const planIn = async (roomId: string, goal: string) => {
    const { message } = await postMessage(h.prisma, { roomId, userId: mira.id, authorKind: "node", authorNodeId: lead.id, kind: "plan", body: goal, data: {} });
    await h.prisma.nodeMission.create({ data: { id: message.id, userId: mira.id, leadNodeId: lead.id, originRoomId: roomId, status: "running", goal } });
  };
  await planIn(room.id, "Compare the vendors");
  for (let index = 0; index < 7; index += 1) await planIn(elsewhere.room.id, `Other crew's plan ${index + 1}`);
  const board = await loadCrewBoard(h.prisma, lead, room, { maxTokens: 600 });
  assert.match(board.text, /Compare the vendors/);
  assert.doesNotMatch(board.text, /Other crew's plan/);
});

test("a lead whose crew has no member that can take work may plan its own building, from its crew or its DM", async () => {
  const mira = await person("Mira");
  const { ids, room } = await crew(mira, ["manager", "researcher"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[1]! }, data: { status: "paused" } });
  script = (turn) => (turn.slug === "manager" && turn.transcript.includes("write the summary") ? { calls: [crewPlan([{ to: "manager", kind: "write", brief: "Write the summary of the vendors' prices." }])], then: "I'll write it." } : { text: "(no reply)" });
  await post(mira, room.id, "@manager write the summary");
  assert.doesNotMatch(toolResults.join("\n"), /member who could take it|is a member's work/);
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { leadNodeId: ids[0]! }, include: { steps: true } });
  assert.deepEqual(mission.steps.map((row) => [row.handle, row.kind, row.executor]), [["manager", "write", "self"]]);
});

test("the owner asking how it is going mid-plan is never taken as a change of plan", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  const research = gate();
  let planId = "";
  script = (turn) => {
    if (turn.slug === "researcher") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "B 89, A 95, C 120." } }], then: "(no reply)", hold: research.opened };
    // The lead wrongly passes the owner's question on as a change.
    if (turn.slug === "manager" && turn.transcript.includes("how's it going")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, amend: {} } }], then: "Still comparing; about five minutes." };
    if (turn.slug === "manager" && turn.transcript.includes("compare the vendors")) return { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices." } }], then: "On it." };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager compare the vendors", { settle: false });
  await until(() => seen.find((turn) => turn.slug === "researcher"), "the research step");
  planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  try {
    await post(mira, room.id, "@manager how's it going?", { settle: false });
    await until(() => toolResults.find((text) => text.includes("not a change")), "the amendment refused");
  } finally {
    research.open();
    await settleTurns();
  }
  const plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.ownerWords?.changes ?? [], [], "no owner's change stored");
  assert.deepEqual(plan.steps[0]!.attempts.map((row) => row.reason), ["first"], "nothing steered or redone");
  assert.ok((await read(mira, room.id)).some((row) => row.kind === "text" && row.body.includes("Still comparing")), "the question got its answer");
});

test("the plan card opens with the lead's line; a lead that wrote none gets the plan's goal there, never a bare \"Plan\"", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  script = (turn) => (turn.slug === "manager" ? { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices." } }], then: "(no reply)" } : { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "B 89." } }], then: "(no reply)" });
  await post(mira, room.id, "@manager compare the vendors");
  const card = (await read(mira, room.id)).find((row) => row.kind === "plan")!;
  assert.notEqual(card.body, "Plan");
  assert.match(card.body, /Compare the three vendors' prices/);
});

test("a report turn that also calls a plan tool still posts the final report, unless the plan went on", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  let planId = "";
  script = (turn) => {
    if (turn.slug === "researcher") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "B 89, A 95, C 120." } }], then: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) {
      // It records a note on the plan as it reports: no new work.
      return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, constraints: { notes: ["Prices are monthly, in euros."] } } }], then: "Vendor B is cheapest at 89 euros a month." };
    }
    if (turn.slug === "manager") return { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices." } }], then: "@researcher compares them." };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager compare the vendors", { settle: false });
  planId = (await until(() => h.prisma.nodeMission.findFirst({ where: { originRoomId: room.id } }), "the plan")).id;
  await settleTurns();
  assert.equal(seen.filter((turn) => turn.slug === "manager" && turn.transcript.includes("nothing left to run")).length, 1, "one report turn");
  assert.ok((await read(mira, room.id)).some((row) => row.kind === "text" && row.body === "Vendor B is cheapest at 89 euros a month."), "the final report is posted");
  assert.equal((await h.prisma.nodeMission.findUniqueOrThrow({ where: { id: planId } })).status, "succeeded");
});

test("a report turn that adds work is not the final report: its words go on the card and the plan goes on", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "researcher"]);
  let planId = "";
  let stepId = "";
  script = (turn) => {
    if (turn.slug === "researcher") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "B 89, A 95, C 120." } }], then: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run") && seen.filter((row) => row.slug === "manager" && row.transcript.includes("nothing left to run")).length === 1) {
      return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "x1", to: "researcher", kind: "research", brief: "Check the yearly prices too.", after: [stepId] }] } }], then: "Adding a check of the yearly prices." };
    }
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Vendor B is cheapest, monthly and yearly." };
    if (turn.slug === "manager") return { calls: [{ name: "node_assign", arguments: { to: "researcher", deliverable: "Compare the three vendors' prices." } }], then: "@researcher compares them." };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager compare the vendors", { settle: false });
  const mission = await until(() => h.prisma.nodeMission.findFirst({ where: { originRoomId: room.id }, include: { steps: true } }), "the plan");
  planId = mission.id;
  stepId = mission.steps[0]!.id;
  await settleTurns();
  const texts = (await read(mira, room.id)).filter((row) => row.kind === "text").map((row) => row.body);
  assert.ok(!texts.includes("Adding a check of the yearly prices."), "not posted as a report");
  assert.equal((await h.prisma.nodeMission.findUniqueOrThrow({ where: { id: planId } })).note !== null, true, "it is the card's note");
  assert.ok(texts.includes("Vendor B is cheapest, monthly and yearly."), "the final report came once the added work was done");
});

test("the owner's crew rules: the lead keeps them in their words, every member's task and turn carries them, and a working step hears new ones", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer"]);
  script = (turn) => {
    if (turn.slug !== "manager") return { text: "(no reply)" };
    if (turn.transcript.includes("Rules for everyone")) return { calls: [{ name: "node_crew_rules", arguments: { action: "add", rules: ["keep commits small", "never push", "always use tabs"] } }], then: "Noted." };
    if (turn.transcript.includes("tabs, then")) return { calls: [{ name: "node_crew_rules", arguments: { action: "add", rules: ["keep commits small", "never push"] } }], then: "Noted." };
    if (turn.transcript.includes("Also for everyone")) return { calls: [{ name: "node_crew_rules", arguments: { action: "add", rules: ["run the tests before saying done"] } }], then: "Noted." };
    if (turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager Rules for everyone in this crew from now on: keep commits small, never push.");
  assert.match(toolResults.join("\n"), /These are not whole sentences of your owner's messages here, as written: “always use tabs”/, "only the owner's own words are kept");
  await post(mira, room.id, "@manager no tabs, then");
  const settings = (await h.prisma.nodeRoom.findUniqueOrThrow({ where: { id: room.id } })).settings as { crewRules?: { rules: string[] } };
  assert.deepEqual(settings.crewRules?.rules, ["keep commits small", "never push"]);

  await post(mira, room.id, "@manager fix the tables: titles with | break them.");
  const planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  const build = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } });
  const first = await jobOf(planId, build.id);
  assert.match(first.told, /## Crew rules\nYour owner's standing rules for everyone in this crew[^\n]*\n- “keep commits small”\n- “never push”/);
  // A member's own turn in the crew has them too.
  script = (turn) => (turn.slug === "builder" ? { text: "Here." } : turn.transcript.includes("Also for everyone") ? { calls: [{ name: "node_crew_rules", arguments: { action: "add", rules: ["run the tests before saying done"] } }], then: "Noted." } : { text: "(no reply)" });
  await post(mira, room.id, "@builder are you there?");
  assert.match(seen.find((turn) => turn.slug === "builder")!.system, /Your owner's standing rules for this crew, in their words[^\n]*\n- “keep commits small”\n- “never push”/);

  // A new rule while the build works: its task's next version carries it, sent into its session.
  await post(mira, room.id, "@manager Also for everyone: run the tests before saying done.");
  assert.match(toolResults.join("\n"), /The unfinished steps of your live plan took them now/);
  const step = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } });
  const header = (step.packet as { header: { packetVersion: number; rules: string[] } }).header;
  assert.equal(header.packetVersion, 2);
  assert.deepEqual(header.rules, ["keep commits small", "never push", "run the tests before saying done"]);
  const same = await jobOf(planId, build.id);
  assert.match(same.told, /## Crew rules\n[^\n]*\n- “keep commits small”\n- “never push”\n- “run the tests before saying done”/);
});

test("node_crew_rules is offered only in a turn its owner's message started, and drops a rule only when that message asks for it", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer"]);
  script = (turn) => {
    if (turn.slug !== "manager") return { text: "(no reply)" };
    if (turn.transcript.includes("nothing left to run")) return { text: "Titles with | stay in one cell now." };
    if (turn.transcript.includes("Rules for everyone")) return { calls: [{ name: "node_crew_rules", arguments: { action: "add", rules: ["keep commits small", "never push"] } }], then: "Noted." };
    if (turn.transcript.includes("one more rule")) return { calls: [{ name: "node_crew_rules", arguments: { action: "set", rules: ["keep commits small", "write a test for each bug"] } }], then: "Noted." };
    if (turn.transcript.includes("tidy up")) return { calls: [{ name: "node_crew_rules", arguments: { action: "clear" } }], then: "Cleared." };
    if (turn.transcript.includes("You may push now")) return { calls: [{ name: "node_crew_rules", arguments: { action: "set", rules: ["keep commits small"], asked: "You may push now." } }], then: "Noted." };
    if (turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." };
    return { text: "(no reply)" };
  };
  const rules = async () => ((await h.prisma.nodeRoom.findUniqueOrThrow({ where: { id: room.id } })).settings as { crewRules?: { rules: string[] } }).crewRules?.rules;
  await post(mira, room.id, "@manager Rules for everyone: keep commits small, never push.");
  assert.deepEqual(await rules(), ["keep commits small", "never push"]);
  // A set that leaves out a rule, or a clear, when the owner's message does not ask for it: refused.
  await post(mira, room.id, "@manager one more rule: write a test for each bug.");
  assert.match(toolResults.join("\n"), /This would drop “never push” from the crew's rules, and your owner's message here does not ask for it/);
  await post(mira, room.id, "@manager tidy up the README please.");
  assert.match(toolResults.join("\n"), /This would drop “keep commits small”, “never push” from the crew's rules/);
  assert.deepEqual(await rules(), ["keep commits small", "never push"]);
  // Asked for, in the owner's own sentence of this message: applied.
  await post(mira, room.id, "@manager You may push now. The other rule stays.");
  assert.deepEqual(await rules(), ["keep commits small"]);
  assert.ok(seen.filter((turn) => turn.slug === "manager").every((turn) => turn.tools.includes("node_crew_rules")), "offered in each turn a message of the owner's started");

  // The plan's report turn, which no message of the owner's started, is not offered it.
  await post(mira, room.id, "@manager fix the tables");
  const planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  const build = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } });
  await finishJob((await jobOf(planId, build.id)).job.id, { outcome: "done", summary: "Escaped | in titles.", subject: { commit: "abc1234" } });
  const report = seen.find((turn) => turn.slug === "manager" && turn.transcript.includes("nothing left to run"));
  assert.ok(report, "the report turn");
  assert.ok(!report.tools.includes("node_crew_rules"));
});

test("one owner's message is one change: a rule and a redo in it both land, once, however long it is; the same words sent again land again", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer", "feature-engineer"]);
  let planId = "";
  let login = "";
  const long = `@manager Keep commits small. ${"Some background on the login page. ".repeat(70)}Redo the login page.`;
  script = (turn) => {
    if (turn.slug !== "manager") return { text: "(no reply)" };
    if (turn.transcript.includes("nothing left to run")) return { text: "Done." };
    if (turn.transcript.includes("Some background")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, amend: { steps: [login] } } }, { name: "node_crew_rules", arguments: { action: "add", rules: ["Keep commits small"] } }], then: "Redoing it." };
    if (turn.transcript.includes("never push; redo")) return { calls: [{ name: "node_crew_rules", arguments: { action: "add", rules: ["never push"] } }, { name: "node_plan_revise", arguments: { plan: planId, amend: { steps: [login] } } }], then: "Redoing it." };
    if (turn.transcript.includes("Redo the login page")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, amend: { steps: [login] } } }], then: "Redoing it." };
    return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Build the login page.", kind: "build", folder: "~/ensemble-workspace/live-test", reviewer: "builder-2" } }], then: "@builder builds it." };
  };
  await post(mira, room.id, "@manager build the login page");
  planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  login = (await loadPlan(h.prisma, planId))!.data.steps[0]!.id;
  await finishJob((await jobOf(planId, login)).job.id, { outcome: "done", summary: "Built the login page.", subject: { commit: "abc1234" } });
  assert.equal((await loadPlan(h.prisma, planId))!.data.steps[1]!.status, "working", "the review works on it");

  // A rule and a redo of a finished step in one message: the rule reaches the working review, and the login page is done again.
  const both = "@manager never push; redo the login page.";
  await post(mira, room.id, both);
  let plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.steps[0]!.attempts.map((row) => row.reason), ["first", "amend"], "the login page is done again");
  assert.ok(plan.steps[1]!.attempts.at(-1)!.amended, "the working review has the change");
  assert.deepEqual(plan.ownerWords?.changes.map((row) => row.text), [both], "one change for the one message");

  // The same words, sent again on purpose: a change each time.
  const again = "@manager Redo the login page.";
  await post(mira, room.id, again);
  await post(mira, room.id, again);
  plan = (await loadPlan(h.prisma, planId))!.data;
  assert.deepEqual(plan.ownerWords?.changes.map((row) => row.text), [both, again, again]);
  assert.equal(toolResults.filter((text) => text.includes("your owner's change reached")).length, 3);

  // A message longer than a change is kept: the revision and the rule in it are still one change.
  await post(mira, room.id, long);
  plan = (await loadPlan(h.prisma, planId))!.data;
  assert.equal(plan.ownerWords?.changes.length, 4);
  assert.ok(long.startsWith(plan.ownerWords!.changes[3]!.text.slice(0, 1_000)));
});

test("a lead may name a step by its short id, its member or words of its brief; a name that fits none gets every step's references back", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira, ["manager", "feature-engineer", "feature-engineer"]);
  let planId = "";
  script = (turn) => {
    if (turn.slug !== "manager") return { text: "(no reply)" };
    if (turn.transcript.includes("ask the other builder")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "builder2b", to: "builder-2", kind: "build", brief: "Escape | in record titles in Markdown tables.", replaces: "swe1" }] } }], then: "Trying." };
    if (turn.transcript.includes("redo the review")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "again", to: "builder-2", kind: "build", brief: "Escape | in record titles.", replaces: "review" }] } }], then: "Trying." };
    if (turn.transcript.includes("add one and drop it")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "extra", to: "builder-2", kind: "build", brief: "Escape \\ in record titles." }], cancel: ["extra"] } }], then: "Trying." };
    if (turn.transcript.includes("give it to the other builder")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "swe1b", to: "builder-2", kind: "build", brief: "Escape | in record titles in Markdown tables.", replaces: "builder" }] } }], then: "@builder-2 takes it." };
    if (turn.transcript.includes("then check it")) return { calls: [{ name: "node_plan_revise", arguments: { plan: planId, add: [{ id: "chk", to: "builder", kind: "review", requirementIds: ["R1"], brief: "Review the escaping.", after: ["s2"], verifies: "in record titles" }] } }], then: "@builder reviews it." };
    return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Escape | in record titles in Markdown tables, ready for review.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder fixes it." };
  };
  await post(mira, room.id, "@manager fix the tables");
  planId = (await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } })).id;
  const first = (await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId } })).id;
  // A name that fits no step: refused, with each step's id, short id, member, kind, state and brief.
  await post(mira, room.id, "@manager ask the other builder");
  assert.match(toolResults.join("\n"), /“swe1” is not a step of this plan\.[\s\S]*The plan's steps \(use the id, the short id, or the member when it has one unfinished step\):\\n- s1-[0-9a-f]{6} \(s1\): @builder, build, working: “Escape \| in record titles/);
  // A word of the working build's brief never names the step a replacement stops.
  toolResults.length = 0;
  await post(mira, room.id, "@manager redo the review");
  assert.match(toolResults.join("\n"), /“review” is not a step of this plan\.[\s\S]*The plan's steps/);
  assert.equal((await loadPlan(h.prisma, planId))!.data.steps.length, 1, "nothing replaced");
  // A step the same revision adds is not one to cancel, replace, resolve or amend.
  toolResults.length = 0;
  await post(mira, room.id, "@manager add one and drop it");
  assert.match(toolResults.join("\n"), /cancel names “extra”: “extra” is a step this revision adds, not a step of the plan\.[\s\S]*The plan's steps/);
  assert.equal((await loadPlan(h.prisma, planId))!.data.steps.length, 1, "nothing added");
  // The member that has the one open step, and a label of the lead's own for the new step.
  await post(mira, room.id, "@manager give it to the other builder");
  assert.match(toolResults.join("\n"), /1 replaced/);
  let plan = (await loadPlan(h.prisma, planId))!.data;
  assert.equal(plan.steps.find((row) => row.id === first)!.supersededBy, plan.steps[1]!.id);
  assert.match(plan.steps[1]!.id, /^s2-[0-9a-f]{6}$/, "the lead's label is mapped to a stored id");
  // A short id in after, words of a brief in verifies.
  await post(mira, room.id, "@manager then check it");
  plan = (await loadPlan(h.prisma, planId))!.data;
  const check = plan.steps.find((row) => row.kind === "review")!;
  assert.deepEqual([check.after, check.verifies], [[plan.steps[1]!.id], plan.steps[1]!.id]);
});

test("a writer's whole result reaches its reviewer, links and all, and the reviewer can read any step of the plan in full", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "writer", "tester"]);
  const links = ["https://example.org/one", "https://example.org/two", "https://example.org/three"];
  const brief = `${"The brief, in about 150 words, plainly. ".repeat(38)}\nSources:\n${links.map((link, index) => `${index + 1}. ${link}`).join("\n")}`;
  const plan = {
    goal: "A 150-word brief with 3 checked sources",
    requirements: [{ id: "R1", text: "The brief", acceptance: [{ id: "A1", text: "Every link opens and says what the brief says" }] }],
    steps: [
      { id: "write", to: "writer", kind: "write", requirementIds: ["R1"], brief: "Write the brief with 3 sources." },
      { id: "review", to: "tester", kind: "review", requirementIds: ["R1"], brief: "Check every link.", after: ["write"], verifies: "write" },
    ],
  };
  let writeId = "";
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("brief about")) return { calls: [{ name: "node_plan", arguments: plan }], then: "Writing, then a review." };
    if (turn.slug === "writer") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: brief } }], then: "(no reply)" };
    if (turn.slug === "tester" && turn.transcript.includes("Done before yours")) return { calls: [{ name: "node_step_result", arguments: { step: writeId } }], then: "(no reply)" };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "@manager a brief about tide pools, 150 words, 3 checked sources", { settle: false });
  const mission = await until(() => h.prisma.nodeMission.findFirst({ where: { originRoomId: room.id }, include: { steps: true } }), "the plan");
  writeId = mission.steps.find((row) => row.kind === "write")!.id;
  const reviewer = await until(() => seen.find((turn) => turn.slug === "tester" && turn.transcript.includes("Done before yours")), "the review");
  for (const link of links) assert.ok(reviewer.transcript.includes(link), `${link} reaches the reviewer`);
  await until(() => toolResults.find((row) => row.includes(`Step ${writeId} by @writer`)), "the reviewer's read");
  const read = toolResults.find((row) => row.includes(`Step ${writeId} by @writer`))!;
  assert.match(read, new RegExp(`${brief.trim().length} characters, sha256 [0-9a-f]{12}`));
  assert.ok(read.includes("https://example.org/three"));
});

test("graphkit-plain (finding 14): a stuck build whose lead's revision was refused is tried once more by its builder, with why, instead of reaching the owner as a card", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "feature-engineer", "tester"]);
  const why = "`python3 -m unittest discover -v` finds zero tests: tests/ is @tester's, and I may not touch it.";
  let builds = 0;
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("build graphkit")) {
      return {
        calls: [
          {
            name: "node_plan",
            arguments: {
              goal: "Build graphkit, test it from the spec and check it.",
              steps: [
                { id: "s1", to: "builder", kind: "build", brief: "Build the graphkit package." },
                { id: "s2", to: "tester", kind: "build", tests: "spec", brief: "Write unittest tests in tests/ from the spec." },
                { id: "s3", to: "tester", kind: "verify", after: ["s1", "s2"], verifies: "s1", brief: "Run the tests against the build." },
              ],
            },
          },
        ],
        then: "Plan: @builder builds, @tester tests.",
      };
    }
    // Its turn for the stuck build (an unblock or a re-plan turn): the tester's fix, replacing the builder's build, is refused.
    const stuck = /step (s1-[0-9a-f]+): @builder \(build, blocked\)/.exec(turn.transcript)?.[1];
    const plan = /Plan \[([0-9a-f-]{36})\]/.exec(turn.transcript)?.[1];
    if (turn.slug === "manager" && stuck) return { calls: [{ name: "node_plan_revise", arguments: { plan, add: [{ id: "fix", to: "tester", kind: "build", brief: "Make tests/ discoverable from the root.", replaces: stuck }] } }], then: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Built and checked: 26 tests pass." };
    if (turn.slug === "builder") {
      builds += 1;
      return builds === 1
        ? { calls: [{ name: "node_step_report", arguments: { outcome: "blocked", summary: why } }], then: "(no reply)" }
        : { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "Added tests/__init__.py as the brief allows; root discovery finds 26 tests.", subject: { commit: "abc1234" } } }], then: "(no reply)" };
    }
    if (turn.slug === "tester" && turn.transcript.includes("Run the tests against the build")) {
      return { calls: [{ name: "node_step_report", arguments: { outcome: "pass", summary: "26 tests pass.", checks: [{ name: "python3 -m unittest discover -v", verdict: "pass", strength: "A" }] } }], then: "(no reply)" };
    }
    if (turn.slug === "tester") return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "26 tests in tests/." } }], then: "(no reply)" };
    return { text: "unexpected" };
  };
  await post(mira, room.id, "@manager build graphkit");
  await until(async () => (await read(mira, room.id)).find((row) => row.kind === "plan" && ["succeeded", "partially_completed", "failed"].includes(row.data.status)), "the plan's end");
  await settleTurns();
  // The lead's revision was refused with the shape that keeps the build the builder's.
  assert.ok(toolResults.some((text) => /replaces @builder's build “s1-[0-9a-f]+” with @tester's work[\s\S]*try “s1-[0-9a-f]+” again after it/.test(text)), toolResults.join("\n---\n"));
  // Ensemble tried the build once more, telling the builder why it was stuck.
  const again = seen.filter((row) => row.slug === "builder").at(1);
  assert.ok(again, "the builder's second attempt");
  assert.match(again!.transcript, /Attempt 2: your last attempt was stuck: `python3 -m unittest discover -v` finds zero tests/);
  const rows = await read(mira, room.id);
  assert.ok(!rows.some((row) => row.kind === "approval" && row.data.type === "plan_decision"), "no card for the owner");
  const plan = rows.find((row) => row.kind === "plan")!;
  assert.equal(plan.data.status, "succeeded");
  assert.ok(rows.some((row) => row.kind === "text" && row.body === "Built and checked: 26 tests pass."));
  const report = seen.filter((row) => row.slug === "manager").at(-1)!;
  assert.match(report.transcript, /@builder: it was stuck and was tried once more\./, "its report knows nobody chose that");
});

test("a crew's plan budget: at its lead turns the lead's additions are refused, nothing more is tried, no card, and one report says why it stopped and asks the one decision", async () => {
  const mira = await person("Mira");
  const { room } = await crew(mira, ["manager", "feature-engineer", "tester"]);
  // One lead turn per plan for this crew (the defaults are node/heuristics.ts `plans`).
  const set = await mira.inject({ method: "PATCH", url: `/api/node/rooms/${room.id}`, payload: { planBudget: { leadTurns: 1 } } });
  assert.equal(set.statusCode, 200, set.body);
  assert.deepEqual(json(set).room.planBudget, { leadTurns: 1 });
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("build the parser")) return { calls: [crewPlan([{ to: "builder", brief: "Build the parser.", kind: "build" }, { to: "tester", brief: "Test the parser.", after: ["builder"], kind: "verify" }])], then: "Plan: @builder builds, @tester tests." };
    const stuck = /step (s1-[0-9a-f]+): @builder \(build, blocked\)/.exec(turn.transcript)?.[1];
    const plan = /Plan \[([0-9a-f-]{36})\]/.exec(turn.transcript)?.[1];
    if (turn.slug === "manager" && stuck) return { calls: [{ name: "node_plan_revise", arguments: { plan, add: [{ id: "again", to: "builder", kind: "build", brief: "Build the parser another way.", replaces: stuck }] } }], then: "(no reply)" };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "The parser is not built: it stopped at its budget after the build got stuck on the grammar. Go on with a higher budget, or stop here?" };
    if (turn.slug === "builder") return { calls: [{ name: "node_step_report", arguments: { outcome: "blocked", summary: "The grammar is ambiguous at `a - -b`." } }], then: "(no reply)" };
    return { text: "unexpected" };
  };
  await post(mira, room.id, "@manager build the parser");
  await until(async () => (await read(mira, room.id)).find((row) => row.kind === "plan" && ["succeeded", "partially_completed", "failed"].includes(row.data.status)), "the plan's end");
  await settleTurns();
  assert.ok(toolResults.some((text) => /This plan is at its budget \(1 of 1 lead turns\)/.test(text)), toolResults.join("\n---\n"));
  assert.equal(seen.filter((row) => row.slug === "builder").length, 1, "no retry, no replacement");
  const report = seen.filter((row) => row.slug === "manager").at(-1)!;
  assert.match(report.transcript, /The plan stopped at its budget: 1 of 1 lead turns\. Nothing more was started\./);
  assert.match(report.transcript, /End with the one decision for your owner: go on/);
  const rows = await read(mira, room.id);
  assert.ok(!rows.some((row) => row.kind === "approval"), "no card");
  const texts = rows.filter((row) => row.kind === "text" && row.authorKind === "node").map((row) => row.body);
  assert.deepEqual(texts, ["The parser is not built: it stopped at its budget after the build got stuck on the grammar. Go on with a higher budget, or stop here?"], "one message");
  // Lead turns are at least 1; credits and tokens may be 0, no limit.
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/node/rooms/${room.id}`, payload: { planBudget: { leadTurns: 0 } } })).statusCode, 400);
  const unlimited = await mira.inject({ method: "PATCH", url: `/api/node/rooms/${room.id}`, payload: { planBudget: { leadTurns: 3, credits: 0, tokens: 0 } } });
  assert.equal(unlimited.statusCode, 200, unlimited.body);
  // Only the crew's maker sets it, and null goes back to the defaults.
  const cleared = await mira.inject({ method: "PATCH", url: `/api/node/rooms/${room.id}`, payload: { planBudget: null } });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(json(cleared).room.planBudget, undefined);
});

test("one voice reads whom the router woke: a member it woke alone answers in the chat; two named (one of them paused) go to the lead", async () => {
  const mira = await person("Mira");
  const { ids, room } = await crew(mira, ["manager", "feature-engineer", "tester"]);
  await h.prisma.nodeAgent.update({ where: { id: ids[2]! }, data: { status: "paused" } });
  script = (turn) => (turn.slug === "builder" ? { text: "On it: the parser's edge cases next." } : turn.slug === "manager" ? { text: "@builder takes over the tests' part once @tester is back." } : { text: "unexpected" });
  // Two named: a paused node its owner names is woken too (and resumed), so the router hands it to the lead.
  await post(mira, room.id, "@builder pick up what @tester left");
  // One named: the router woke @builder alone (its turn, not a re-reading of the message), so it answers itself.
  await post(mira, room.id, "@builder fix the parser's edge cases");
  const turns = await h.prisma.nodeTurn.findMany({ where: { userId: mira.id }, orderBy: { createdAt: "asc" }, select: { reason: true, nodeId: true } });
  assert.deepEqual(turns.map((row) => [row.reason, row.nodeId]), [["lead", ids[0]], ["mentioned", ids[1]]]);
  const texts = (await read(mira, room.id)).filter((row) => row.kind === "text" && row.authorKind === "node").map((row) => row.body);
  assert.deepEqual(texts, ["@builder takes over the tests' part once @tester is back.", "On it: the parser's edge cases next."]);
  assert.equal(await h.prisma.nodeDecision.count({ where: { userId: mira.id, kind: "posting" } }), 0);
});
