/**
 * Direct dispatch end to end (ensemble-node docs/design B8) against an in-memory database with the model
 * scripted: work in files goes from its packet straight to a coding agent, and its worker's report ends
 * the step, so no step node takes a model turn between hand-over and verdict; a failed check repairs the
 * build in the builder's own session and retests in the checker's; a run that ends without its result is
 * asked once, then its node judges; "ask me before computer work" still holds the packet for a card.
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
const { pollRuns } = await import("./runs.js");
const { saveSettings } = await import("../lib/settings.js");
const { RunProfile } = await import("@ensemble/shared-types");
after(() => h.close());

type Call = { name: string; arguments: Record<string, unknown> };
type Step = { calls?: Call[]; text?: string; then?: string };
type Seen = { slug: string; transcript: string; tools: string[] };
let script: (turn: Seen) => Step = () => ({ text: "ok" });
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

async function laptopFor(user: HttpUser) {
  const key = await h.asToken(user, "device");
  const laptop = await h.prisma.device.create({
    data: { userId: user.id, name: "Laptop", platform: "linux", tokenId: key.id, capabilities: { folders: ["live-test"], engines: ["claude-code", "codex"] }, lastSeenAt: new Date() },
  });
  await saveSettings(h.prisma, user.id, { runProfiles: [RunProfile.parse({ id: "careful", name: "Careful", engine: "claude-code", mode: "ask", delivery: "local", deviceId: laptop.id })], defaultRunProfileId: "careful" });
  return laptop;
}

async function crew(user: HttpUser) {
  const ids: Record<string, string> = {};
  for (const template of ["manager", "feature-engineer", "tester"]) ids[template] = (await createNode(user, template)).node.id;
  const made = await user.inject({ method: "POST", url: "/api/node/crews", payload: { title: `Crew ${randomBytes(3).toString("hex")}`, nodeIds: Object.values(ids), leadNodeId: ids.manager } });
  assert.equal(made.statusCode, 201, made.body);
  return { ids, room: json(made).room as { id: string } };
}

const PLAN = {
  goal: "Markdown tables render record titles safely",
  requirements: [{ id: "R1", text: "Titles containing | stay in one cell", acceptance: [{ id: "A1", text: "A title with | renders in one cell" }] }],
  constraints: { folder: "~/ensemble-workspace/live-test", branch: "live-testing", publish: "push", agent: "codex", notes: ["Webapp only."] },
  steps: [
    { id: "build", to: "builder", kind: "build", requirementIds: ["R1"], brief: "Escape | in record titles in Markdown tables." },
    { id: "check", to: "tester", kind: "verify", requirementIds: ["R1"], brief: "Check record titles with | in tables.", after: ["build"], verifies: "build" },
  ],
};

async function post(user: HttpUser, roomId: string, body: string) {
  const response = await user.inject({ method: "POST", url: `/api/node/rooms/${roomId}/messages`, payload: { body } });
  assert.equal(response.statusCode, 201, response.body);
  await settleTurns();
}

/** The live run of a step: its node run and job. */
async function runOf(planId: string, stepKind: "build" | "verify", index = 0) {
  const step = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: planId, kind: stepKind, tests: null }, orderBy: { position: "asc" } });
  const runs = await h.prisma.nodeRun.findMany({ where: { planId, planStep: step.id }, orderBy: { createdAt: "asc" } });
  const run = runs[index];
  assert.ok(run, `run ${index} of the ${stepKind} step`);
  const row = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: run.jobId }, include: { task: { select: { description: true } } } });
  // What the agent is given: an off-board run's prompt is its task's description, plus any instructions.
  const job = { ...row, instructions: [row.task?.description, row.instructions].filter(Boolean).join("\n\n") };
  return { step, run, job, runs };
}

async function finish(jobId: string, report: Record<string, unknown> | null, summary = "Done.") {
  await h.prisma.workspaceJob.update({ where: { id: jobId }, data: { status: "succeeded", summary, startedAt: new Date(), finishedAt: new Date(), ...(report ? { report: report as never } : {}) } });
  await pollRuns(h.app);
  await settleTurns();
}

const planScript = (report: string): ((turn: Seen) => Step) => (turn) => {
  if (turn.slug === "manager" && turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_plan", arguments: PLAN }], then: "Planned: build, then an independent check." };
  if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: report };
  return { text: "(no reply)" };
};

test("work in files goes straight from its packet to the agent; reports end the steps with no step-node turn", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  script = planScript("Fixed and checked: titles with | stay in one cell.");
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });

  const build = await runOf(mission.id, "build");
  assert.equal(build.job.folderLabel, "live-test", "the mission's folder path resolves to the folder the laptop shares");
  assert.equal(build.job.provider, "codex", "the plan's agent");
  for (const part of ["## Your part", "Escape | in record titles", "A1 (must pass): A title with | renders in one cell", "Branch: live-testing.", "Webapp only.", "report_result"]) {
    assert.ok(build.job.instructions?.includes(part), `the agent's instructions carry “${part}”`);
  }
  assert.equal(build.job.instructions?.split("Branch: live-testing.").length, 2, "each constraint once");
  const card = await h.prisma.nodeMessage.findUniqueOrThrow({ where: { id: build.run.messageId! } });
  assert.match(String((card.data as { told?: string }).told), /## Goal\nMarkdown tables render record titles safely/);

  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes in titles.", subject: { branch: "live-testing", commit: "abc1234" } });
  const check = await runOf(mission.id, "verify");
  assert.notEqual(check.run.sessionId, build.run.sessionId, "a check runs in its own session");
  assert.match(check.job.instructions ?? "", /independently, at commit abc1234 on live-testing/);
  await finish(check.job.id, { outcome: "pass", summary: "Titles with | stay in one cell.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass" }], subject: { commit: "abc1234" } });

  const ended = await h.prisma.nodeMission.findUniqueOrThrow({ where: { id: mission.id } });
  assert.equal(ended.status, "succeeded");
  // Only the lead thought: once to plan, once to report. No step node took a turn.
  assert.deepEqual(seen.map((turn) => turn.slug), ["manager", "manager"]);
});

test("a crew's file step with no folder or repository uses its worker's run profile place", async () => {
  const mira = await person("Mira");
  const laptop = await laptopFor(mira);
  await saveSettings(h.prisma, mira.id, { runProfiles: [RunProfile.parse({ id: "live", name: "Live", engine: "codex", deviceId: laptop.id, place: { kind: "folder", label: "live-test" } })], defaultRunProfileId: "live" });
  const { room } = await crew(mira);
  script = (turn) => turn.slug === "manager" && turn.transcript.includes("fix the tables")
    ? { calls: [{ name: "node_plan", arguments: { ...PLAN, constraints: { agent: "codex" } } }], then: "Building and checking it." }
    : { text: "(no reply)" };
  await post(mira, room.id, "Please fix the tables bug.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const build = await runOf(mission.id, "build");
  assert.deepEqual([build.job.folderLabel, build.job.deviceId, build.job.repoUrl], ["live-test", laptop.id, null]);
});

test("a repair whose session cannot go on starts a new session in the worker's run profile folder", async () => {
  const mira = await person("Mira");
  const laptop = await laptopFor(mira);
  await saveSettings(h.prisma, mira.id, { runProfiles: [RunProfile.parse({ id: "live", name: "Live", engine: "codex", deviceId: laptop.id, place: { kind: "folder", label: "live-test" } })], defaultRunProfileId: "live" });
  const { room } = await crew(mira);
  script = (turn) => turn.slug === "manager" && turn.transcript.includes("fix the tables")
    ? { calls: [{ name: "node_plan", arguments: { ...PLAN, constraints: { agent: "codex" } } }], then: "Building and checking it." }
    : { text: "(no reply)" };
  await post(mira, room.id, "Please fix the tables bug.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const build = await runOf(mission.id, "build");
  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });
  const check = await runOf(mission.id, "verify");
  // The laptop can no longer carry on a session, so the repair cannot continue the builder's.
  await h.prisma.device.update({ where: { id: laptop.id }, data: { appVersion: "0.1.0" } });
  await finish(check.job.id, { outcome: "fail", summary: "Links break.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "fail", detail: "the link after it breaks" }], subject: { commit: "abc1234" } });
  const repair = await runOf(mission.id, "build", 1);
  assert.notEqual(repair.run.sessionId, build.run.sessionId, "a new session");
  assert.deepEqual([repair.job.folderLabel, repair.job.deviceId, repair.job.repoUrl], ["live-test", laptop.id, null]);
});

test("a failed check repairs the build in the builder's own session, then retests in the checker's", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  script = planScript("Fixed after one repair.");
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const build = await runOf(mission.id, "build");
  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });
  const check = await runOf(mission.id, "verify");
  await finish(check.job.id, { outcome: "fail", summary: "Links break.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "fail", detail: "the link after it breaks" }], subject: { commit: "abc1234" } });

  const repair = await runOf(mission.id, "build", 1);
  assert.equal(repair.run.sessionId, build.run.sessionId, "the repair continues the builder's session");
  assert.match(repair.job.instructions ?? "", /FAILED\. This is attempt 2/);
  assert.match(repair.job.instructions ?? "", /- FAIL A1 pipe title in one cell: the link after it breaks/);
  await finish(repair.job.id, { outcome: "done", summary: "Fixed the links too.", subject: { commit: "def5678" } });

  const retest = await runOf(mission.id, "verify", 1);
  assert.equal(retest.run.sessionId, check.run.sessionId, "the retest continues the checker's session");
  assert.match(retest.job.instructions ?? "", /Check the new candidate: commit def5678/);
  await finish(retest.job.id, { outcome: "pass", summary: "All good.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass" }], subject: { commit: "def5678" } });
  assert.equal((await h.prisma.nodeMission.findUniqueOrThrow({ where: { id: mission.id } })).status, "succeeded");
  assert.deepEqual(seen.map((turn) => turn.slug), ["manager", "manager"]);
});

test("a run that ends without its result is asked once in its session; then its node judges with the step in front of it", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_plan", arguments: PLAN }], then: "Planned." };
    if (turn.slug === "builder" && turn.transcript.includes("handed straight to the agent")) return { calls: [{ name: "node_step_report", arguments: { outcome: "done", summary: "The agent fixed it (commit abc1234); it did not report.", subject: { commit: "abc1234" } } }], then: "(no reply)" };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const build = await runOf(mission.id, "build");
  await finish(build.job.id, null, "Fixed it.");
  const asked = await runOf(mission.id, "build", 1);
  assert.equal(asked.run.sessionId, build.run.sessionId);
  assert.match(asked.job.instructions ?? "", /You finished “Build: Escape \| in record titles in Markdown tables” without reporting your result/);
  assert.equal(seen.filter((turn) => turn.slug === "builder").length, 0, "nobody thought yet");

  await finish(asked.job.id, null, "Already done.");
  const turn = seen.find((row) => row.slug === "builder");
  assert.ok(turn, "then the builder node judges");
  assert.match(turn.transcript, /Your step \(build\), which Ensemble handed straight to the agent: Escape \| in record titles/);
  // In a crew its work goes on in that session, or the step ends blocked for its lead: never its own hands on the computer.
  assert.match(turn.transcript, /Go on in its coding session, never on the computer yourself/);
  for (const name of ["computer_run", "computer_files_write", "computer_git", "terminal_open", "browser_open"]) assert.ok(!turn.tools.includes(name), `${name} is not offered`);
  for (const name of ["node_session_send", "node_step_report", "node_step_blocked"]) assert.ok(turn.tools.includes(name), `${name} is offered`);
  assert.equal(await h.prisma.nodeRun.count({ where: { planId: mission.id } }), 3, "the build, the ask, and now the check");
});

test("a node's own run ending in its DM still wakes it with its hands, as before", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const made = await createNode(mira, "feature-engineer");
  script = (turn) => (turn.slug === made.node.slug && turn.transcript.includes("fix the readme") ? { calls: [{ name: "node_session_start", arguments: { title: "Fix the README", prompt: "Fix the typo in README.md.", folder: "live-test" } }], then: "Started." } : { text: "(no reply)" });
  await post(mira, made.room.id, "fix the readme typo");
  const run = await h.prisma.nodeRun.findFirstOrThrow({ where: { nodeId: made.node.id } });
  await finish(run.jobId, null, "Fixed the typo.");
  const woke = seen.filter((turn) => turn.slug === made.node.slug).at(-1)!;
  assert.match(woke.transcript, /Tell whoever asked in one short message/);
  assert.ok(woke.tools.includes("computer_run"), "a DM keeps its hands");
});

test("ask me before computer work: the packet waits on the owner's card; no job until they approve", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { ids, room } = await crew(mira);
  const careful = await mira.inject({ method: "PATCH", url: `/api/node/nodes/${ids["feature-engineer"]}`, payload: { autonomy: { computerWork: "ask" } } });
  assert.equal(careful.statusCode, 200, careful.body);
  script = planScript("Done.");
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  assert.equal(await h.prisma.nodeRun.count({ where: { planId: mission.id } }), 0);
  const cards = await h.prisma.nodeMessage.findMany({ where: { kind: "approval", roomId: room.id } });
  assert.equal(cards.length, 1);
  assert.match(cards[0]!.body, /## Your part/);
  const approved = await mira.inject({ method: "POST", url: `/api/node/approvals/${cards[0]!.id}`, payload: { decision: "approve" } });
  assert.equal(approved.statusCode, 200, approved.body);
  await settleTurns();
  const build = await runOf(mission.id, "build");
  assert.equal(build.job.folderLabel, "live-test");
  const card = await h.prisma.nodeMessage.findUniqueOrThrow({ where: { id: build.run.messageId! } });
  assert.match(String((card.data as { told?: string }).told), /## Your part/, "the approved run shows what the agent was told");
});

test("a plan's report shows the checked screenshots and video; node_show shows only the owner's files; files open for whoever reads the message", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  script = planScript("Fixed and checked. Here it is working.");
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const file = (jobId: string, kind: string, name: string, mime: string) =>
    h.prisma.jobEvidence.create({ data: { userId: mira.id, jobId, kind, name, mime, size: 4, sha256: randomBytes(8).toString("hex"), storageKey: `k-${name}`, bytes: Buffer.from("data") } });
  const build = await runOf(mission.id, "build");
  const log = await file(build.job.id, "log", "build.log", "text/plain");
  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });
  const check = await runOf(mission.id, "verify");
  const shot = await file(check.job.id, "screenshot", "table.png", "image/png");
  const video = await file(check.job.id, "video", "table.webm", "video/webm");
  await finish(check.job.id, { outcome: "pass", summary: "One cell.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass", evidence: [shot.id] }], evidence: [{ kind: "video", ref: video.id, caption: "Typing a title with |" }], subject: { commit: "abc1234" } });

  const messages = json(await mira.inject({ method: "GET", url: `/api/node/rooms/${room.id}/messages` })).messages as Array<{ kind: string; authorKind: string; body: string; data: any }>;
  const reported = messages.find((row) => row.kind === "text" && row.authorKind === "node" && row.body.includes("Here it is working"))!;
  assert.deepEqual(reported.data.media.map((row: { name: string }) => row.name), ["table.webm", "table.png"], "named media first, video first; no logs");
  assert.equal(reported.data.media[0].caption, "Typing a title with |");
  assert.ok(!reported.data.media.some((row: { evidenceId: string }) => row.evidenceId === log.id));

  assert.equal((await mira.inject({ method: "GET", url: `/api/node/evidence/${video.id}` })).statusCode, 200);
  const stranger = await person("Ben");
  assert.equal((await stranger.inject({ method: "GET", url: `/api/node/evidence/${video.id}` })).statusCode, 404);

  // node_show: the owner's own file, attached to the reply; someone else's file is refused.
  const theirs = await h.prisma.workspaceJob.create({ data: { userId: stranger.id, taskId: (await h.prisma.task.create({ data: { userId: stranger.id, title: "x", owner: "agent", status: "todo", createdBy: "agent" } })).id, kind: "code", provider: "codex", model: "default", status: "succeeded", executionMode: "sandbox" } });
  const foreign = await h.prisma.jobEvidence.create({ data: { userId: stranger.id, jobId: theirs.id, kind: "screenshot", name: "theirs.png", mime: "image/png", size: 4, sha256: "y", storageKey: "y", bytes: Buffer.from("data") } });
  const dm = (await h.prisma.nodeRoom.findFirstOrThrow({ where: { userId: mira.id, kind: "dm", members: { some: { node: { slug: "manager" } } } } })).id;
  script = (turn) => (turn.transcript.includes("show me the table") ? { calls: [{ name: "node_show", arguments: { evidence: [shot.id, foreign.id] } }], then: "This is the table now." } : { text: "(no reply)" });
  await post(mira, dm, "show me the table");
  const shown = (json(await mira.inject({ method: "GET", url: `/api/node/rooms/${dm}/messages` })).messages as Array<{ body: string; data: any }>).find((row) => row.body === "This is the table now.")!;
  assert.deepEqual(shown.data.media.map((row: { name: string }) => row.name), ["table.png"]);
});

test("a repaired step's report shows only the passing attempt's captures", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  script = planScript("Fixed after a repair.");
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const file = (jobId: string, name: string) =>
    h.prisma.jobEvidence.create({ data: { userId: mira.id, jobId, kind: "screenshot", name, mime: "image/png", size: 4, sha256: randomBytes(8).toString("hex"), storageKey: `k-${name}`, bytes: Buffer.from("data") } });
  const build = await runOf(mission.id, "build");
  await finish(build.job.id, { outcome: "done", summary: "Escaped.", subject: { commit: "abc1234" } });
  const check = await runOf(mission.id, "verify");
  await file(check.job.id, "broken.png");
  await finish(check.job.id, { outcome: "fail", summary: "Breaks.", checks: [{ id: "A1", name: "one cell", verdict: "fail", detail: "split" }], subject: { commit: "abc1234" } });
  const repair = await runOf(mission.id, "build", 1);
  await finish(repair.job.id, { outcome: "done", summary: "Fixed.", subject: { commit: "def5678" } });
  const retest = await runOf(mission.id, "verify", 1);
  await file(retest.job.id, "fixed.png");
  await finish(retest.job.id, { outcome: "pass", summary: "One cell.", checks: [{ id: "A1", name: "one cell", verdict: "pass" }], subject: { commit: "def5678" } });
  const messages = json(await mira.inject({ method: "GET", url: `/api/node/rooms/${room.id}/messages` })).messages as Array<{ kind: string; authorKind: string; body: string; data: any }>;
  const reported = messages.find((row) => row.kind === "text" && row.authorKind === "node" && row.body === "Fixed after a repair.")!;
  assert.deepEqual(reported.data.media.map((row: { name: string }) => row.name), ["fixed.png"], "the failed check's capture is not shown as the result");
});

test("confirm before sending: a picture that does not show what was asked fails the check and the build is repaired; one that does is shown", async () => {
  // Included models are offered, so a model that reads pictures judges them (node/vision.ts).
  const before = { ...process.env };
  Object.assign(process.env, { AZURE_FOUNDRY_RESOURCE: "ensemble-ai", AZURE_FOUNDRY_API_KEY: "test-key", ENSEMBLE_INCLUDED_MODELS: "gpt-6-luna,gpt-6.1-sol" });
  try {
    const mira = await person("Mira");
    await laptopFor(mira);
    const { room } = await crew(mira);
    const pictures = { ...PLAN, requirements: [{ ...PLAN.requirements[0]!, evidence: ["screenshot"] }] };
    let verdict: "pass" | "fail" = "fail";
    const judged: string[] = [];
    script = (turn) => {
      if (turn.slug === "manager" && turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_plan", arguments: pictures }], then: "Planned." };
      if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Fixed and checked; here it is." };
      if (turn.transcript.includes("What was asked:")) {
        judged.push(turn.transcript);
        const id = /Picture id ([0-9a-f-]{36})/.exec(turn.transcript)![1];
        return { text: JSON.stringify({ pictures: [{ id, verdict, reason: verdict === "pass" ? "The title sits in one cell." : "The page is blank." }] }) };
      }
      return { text: "(no reply)" };
    };
    await post(mira, room.id, "Please fix the tables bug, then have it checked.");
    const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
    const file = (jobId: string, name: string) =>
      h.prisma.jobEvidence.create({ data: { userId: mira.id, jobId, kind: "screenshot", name, mime: "image/png", size: 4, sha256: randomBytes(8).toString("hex"), storageKey: `k-${name}`, bytes: Buffer.from("data") } });
    const build = await runOf(mission.id, "build");
    await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });

    // The checker says pass and names a screenshot, but the screenshot shows nothing: the check fails.
    const check = await runOf(mission.id, "verify");
    const blank = await file(check.job.id, "blank.png");
    await finish(check.job.id, { outcome: "pass", summary: "One cell.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass", evidence: [blank.id] }], subject: { commit: "abc1234" } });
    assert.equal(judged.length, 1);
    assert.match(judged[0]!, /What was asked:\n- Titles containing \| stay in one cell\n {2}Acceptance: A title with \| renders in one cell/);
    const checked = await h.prisma.nodeStep.findUniqueOrThrow({ where: { missionId_id: { missionId: mission.id, id: check.step.id } } });
    const vision = ((checked.attempts as Array<{ checks?: Array<{ name: string; verdict: string; detail?: string }> }>)[0]!.checks ?? []).find((row) => row.name.startsWith("Vision:"));
    assert.deepEqual([vision?.verdict, vision?.detail], ["fail", "The page is blank."]);
    const repair = await runOf(mission.id, "build", 1);
    assert.match(repair.job.instructions ?? "", /FAIL Vision: blank\.png shows what was asked: The page is blank\./, "the repair is told what the picture showed");

    // Repaired and checked again: the new screenshot shows it, so it is the one shown.
    verdict = "pass";
    await finish(repair.job.id, { outcome: "done", summary: "Fixed.", subject: { commit: "def5678" } });
    const retest = await runOf(mission.id, "verify", 1);
    const fixed = await file(retest.job.id, "fixed.png");
    await finish(retest.job.id, { outcome: "pass", summary: "One cell.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass", evidence: [fixed.id] }], subject: { commit: "def5678" } });
    assert.equal((await h.prisma.nodeMission.findUniqueOrThrow({ where: { id: mission.id } })).status, "succeeded");
    const messages = json(await mira.inject({ method: "GET", url: `/api/node/rooms/${room.id}/messages` })).messages as Array<{ kind: string; authorKind: string; body: string; data: any }>;
    const reported = messages.find((row) => row.kind === "text" && row.authorKind === "node" && row.body.startsWith("Fixed and checked"))!;
    assert.deepEqual(reported.data.media.map((row: { name: string }) => row.name), ["fixed.png"]);
  } finally {
    for (const key of ["AZURE_FOUNDRY_RESOURCE", "AZURE_FOUNDRY_API_KEY", "ENSEMBLE_INCLUDED_MODELS"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("a small follow-up the lead assigns to the member who built the work goes on in that member's session; a check's never, and none past the window", async () => {
  const { resetHeuristicsCache } = await import("./heuristics.js");
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  const followUp = { name: "node_assign", arguments: { to: "builder", deliverable: "Add a --json flag that prints the same numbers as JSON.", kind: "build", folder: "~/ensemble-workspace/live-test" } };
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_plan", arguments: PLAN }], then: "Building and checking it." };
    if (turn.slug === "manager" && turn.transcript.includes("--json")) return { calls: [followUp], then: "@builder adds it." };
    if (turn.slug === "manager" && turn.transcript.includes("nothing left to run")) return { text: "Done." };
    return { text: "(no reply)" };
  };
  await post(mira, room.id, "Please fix the tables bug, then have it checked.");
  const first = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const build = await runOf(first.id, "build");
  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });
  const check = await runOf(first.id, "verify");
  await finish(check.job.id, { outcome: "pass", summary: "One cell.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass" }], subject: { commit: "abc1234" } });
  assert.equal((await h.prisma.nodeMission.findUniqueOrThrow({ where: { id: first.id } })).status, "succeeded");

  await post(mira, room.id, "@manager also add a --json flag");
  const second = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id, id: { not: first.id } } });
  const more = await runOf(second.id, "build");
  assert.equal(more.run.sessionId, build.run.sessionId, "the builder's session goes on with it");
  assert.notEqual(more.run.sessionId, check.run.sessionId);
  assert.match(more.job.instructions ?? "", /Add a --json flag/);
  await finish(more.job.id, { outcome: "done", summary: "Added --json.", subject: { commit: "def5678" } });

  // Past the window (or with it off) a follow-up starts afresh.
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ plans: { continueSessionHours: 0 } });
  resetHeuristicsCache();
  try {
    await post(mira, room.id, "@manager and a --json test too");
    const third = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id, id: { notIn: [first.id, second.id] } } });
    const fresh = await runOf(third.id, "build");
    assert.notEqual(fresh.run.sessionId, build.run.sessionId);
  } finally {
    delete process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG;
    resetHeuristicsCache();
  }
});

test("a tester's tests from the spec go straight to a coding session beside the build, not through the tester's own turn or the build's place in line", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  const plan = {
    ...PLAN,
    steps: [
      { id: "build", to: "builder", kind: "build", requirementIds: ["R1"], brief: "Escape | in record titles in Markdown tables." },
      { id: "tests", to: "tester", kind: "build", tests: "spec", requirementIds: ["R1"], brief: "Write tests/test_tables.py from the spec, not from the code." },
      { id: "check", to: "tester", kind: "verify", requirementIds: ["R1"], brief: "Run the tests against the build.", after: ["build", "tests"], verifies: "build" },
    ],
  };
  // Tests marked from the spec that wait for the build are not: the plan is refused before anything starts.
  const waiting = { ...plan, steps: plan.steps.map((row) => (row.id === "tests" ? { ...row, after: ["build"] } : row)) };
  script = (turn) => (turn.slug === "manager" && turn.transcript.includes("once it is built") ? { calls: [{ name: "node_plan", arguments: waiting }], then: "Planning." } : { text: "(no reply)" });
  await post(mira, room.id, "Please fix the tables bug; tests once it is built.");
  assert.equal(await h.prisma.nodeMission.count({ where: { originRoomId: room.id } }), 0);
  script = (turn) => (turn.slug === "manager" && turn.transcript.includes("fix the tables") ? { calls: [{ name: "node_plan", arguments: plan }], then: "Building; tests from the spec at the same time." } : { text: "(no reply)" });
  await post(mira, room.id, "Please fix the tables bug; the tester writes tests from the spec.");
  const mission = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const build = await runOf(mission.id, "build");
  const testsStep = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: mission.id, tests: "spec" } });
  const testRuns = await h.prisma.nodeRun.findMany({ where: { planId: mission.id, planStep: testsStep.id } });
  assert.equal(testRuns.length, 1, "the tests run in a coding session at once, while the build still runs");
  assert.notEqual(testRuns[0]!.sessionId, build.run.sessionId);
  const testsJob = await h.prisma.workspaceJob.findUniqueOrThrow({ where: { id: testRuns[0]!.jobId }, include: { task: { select: { description: true } } } });
  assert.match([testsJob.task?.description, testsJob.instructions].join("\n"), /You write the tests only: @builder builds the code in step s1-[0-9a-f]{6} at the same time/);
  assert.match(build.job.instructions ?? "", /The tests for this work are @tester's \(step s2-[0-9a-f]{6}\), written from the spec while you build\. Do not write or edit test files/);
  assert.deepEqual(seen.map((turn) => turn.slug), ["manager", "manager"], "no turn of the tester's own: no computer cards of its own tools");
  // Its tests fail against a build not finished yet: the step is done (its tests are written), and the check judges the build.
  await finish(testsJob.id, { outcome: "done", summary: "Wrote tests/test_tables.py; 2 fail against the build so far.", checks: [{ name: "python3 -m unittest tests/test_tables.py", verdict: "fail", detail: "2 failures" }], subject: { commit: "t1" } });
  const tests = await h.prisma.nodeStep.findUniqueOrThrow({ where: { missionId_id: { missionId: mission.id, id: testsStep.id } } });
  assert.deepEqual([tests.status, tests.outcome], ["done", "done"]);
  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });
  const check = await runOf(mission.id, "verify");
  assert.match(check.job.instructions ?? "", /independently, at commit abc1234/);
});

test("a follow-up build after a plan whose tester wrote the tests from the spec leaves those tests to the tester", async () => {
  const mira = await person("Mira");
  await laptopFor(mira);
  const { room } = await crew(mira);
  const plan = {
    ...PLAN,
    steps: [
      { id: "build", to: "builder", kind: "build", requirementIds: ["R1"], brief: "Escape | in record titles in Markdown tables." },
      { id: "tests", to: "tester", kind: "build", tests: "spec", requirementIds: ["R1"], brief: "Write tests/test_tables.py from the spec." },
      { id: "check", to: "tester", kind: "verify", requirementIds: ["R1"], brief: "Run the tests against the build.", after: ["build", "tests"], verifies: "build" },
    ],
  };
  script = (turn) => {
    if (turn.slug === "manager" && turn.transcript.includes("fix the tables")) return { calls: [{ name: "node_plan", arguments: plan }], then: "Building; tests from the spec too." };
    if (turn.slug === "manager" && turn.transcript.includes("--json")) return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Add a --json flag.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder adds it." };
    if (turn.slug === "manager" && turn.transcript.includes("--csv")) return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Add a --csv flag.", kind: "build", folder: "~/elsewhere/live-test" } }], then: "@builder adds it." };
    if (turn.slug === "manager" && turn.transcript.includes("--yaml")) return { calls: [{ name: "node_assign", arguments: { to: "builder", deliverable: "Add a --yaml flag.", kind: "build", folder: "~/ensemble-workspace/live-test" } }], then: "@builder adds it." };
    return { text: "Done." };
  };
  await post(mira, room.id, "Please fix the tables bug; the tester writes tests from the spec.");
  const first = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id } });
  const testsStep = await h.prisma.nodeStep.findFirstOrThrow({ where: { missionId: first.id, tests: "spec" } });
  const build = await runOf(first.id, "build");
  const testsRun = await h.prisma.nodeRun.findFirstOrThrow({ where: { planId: first.id, planStep: testsStep.id } });
  await finish(testsRun.jobId, { outcome: "done", summary: "Wrote the tests.", subject: { commit: "t1" } });
  await finish(build.job.id, { outcome: "done", summary: "Escaped pipes.", subject: { commit: "abc1234" } });
  const check = await runOf(first.id, "verify");
  await finish(check.job.id, { outcome: "pass", summary: "One cell.", checks: [{ id: "A1", name: "pipe title in one cell", verdict: "pass" }], subject: { commit: "abc1234" } });
  await post(mira, room.id, "@manager also add a --json flag");
  const second = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id, id: { not: first.id } } });
  const more = await runOf(second.id, "build");
  assert.ok((more.job.instructions ?? "").includes(`The tests here are @tester's (step ${testsStep.id} of an earlier plan). Do not write or edit test files`), more.job.instructions ?? "");
  await finish(more.job.id, { outcome: "done", summary: "Added --json.", subject: { commit: "def5678" } });

  // Another folder of the same name is another project: its tests are not the tester's.
  await post(mira, room.id, "@manager also add a --csv flag");
  const third = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id, id: { notIn: [first.id, second.id] } } });
  const csv = await runOf(third.id, "build");
  assert.doesNotMatch(csv.job.instructions ?? "", /The tests here are/);
  await finish(csv.job.id, { outcome: "done", summary: "Added --csv.", subject: { commit: "0a1b2c3" } });

  // The same folder on another computer is another checkout: nor are its tests.
  const key = await h.asToken(mira, "device");
  const desktop = await h.prisma.device.create({ data: { userId: mira.id, name: "Desktop", platform: "linux", tokenId: key.id, capabilities: { folders: ["live-test"], engines: ["claude-code", "codex"] }, lastSeenAt: new Date(Date.now() + 60_000) } });
  await post(mira, room.id, "@manager also add a --yaml flag");
  const fourth = await h.prisma.nodeMission.findFirstOrThrow({ where: { originRoomId: room.id, id: { notIn: [first.id, second.id, third.id] } } });
  const yaml = await runOf(fourth.id, "build");
  assert.equal(yaml.job.deviceId, desktop.id, "it runs on the desktop");
  assert.doesNotMatch(yaml.job.instructions ?? "", /The tests here are/);
});
