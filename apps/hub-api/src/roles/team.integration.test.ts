/**
 * Teams of roles in the Agents tab (docs/16 §9 Team turns), against the database, with a simulated paired computer
 * that claims runs and ends them through its own routes: a lead's turn keeps its resolved team; its run tools,
 * relayed under the job's lease, make child threads with the role's agent, model, mode and skills; a child's end
 * wakes the lead once, after the last of them; a follow-up goes to the same child thread; the guards (an agent not on
 * that computer, a role's own thread, the most roles at work, an older computer); stopping and deleting the lead.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { SubscriptionAgent } from "@ensemble/shared-types";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());
const db = h.prisma;
const { saveSettings } = await import("../lib/settings.js");
const { settleTeam } = await import("./team-run.js");

const AGENTS: SubscriptionAgent[] = [
  { id: "copilot-cli", via: "cli", version: "1.0.40", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra" }, { id: "mai-code-2", label: "MAI Code 2" }], checkedAt: new Date().toISOString() },
  { id: "codex", via: "cli", version: "0.130.0", signedIn: false, models: [], checkedAt: new Date().toISOString() },
];
const CAPS = { codeAgent: 2, team: 1, engines: ["copilot-cli", "codex", "claude-code"], agents: AGENTS };
const FOLDER = "/work/app";

type Spec = { id: string; leaseToken: string; instructions: string; provider: string; model: string; reasoningEffort: string | null; accessMode: string; codeFolder?: string; team?: Record<string, unknown>; packet?: { roleSkills?: Array<{ name: string }> } };

async function setup(capabilities: Record<string, unknown> = CAPS) {
  const user = await h.asUser();
  await saveSettings(db, user.id, { orchestration: { maxConcurrentJobs: 8 } });
  const token = await h.asToken(user, "device");
  const device = await db.device.create({ data: { userId: user.id, tokenId: token.id, name: "Studio", platform: "linux", appVersion: "0.9.16", lastSeenAt: new Date(), capabilities: capabilities as object } });
  const checklist = await db.skill.create({ data: { userId: user.id, slug: "build-checklist", name: "Build checklist", description: "Use when building.", body: "Run the tests before you report.", provenance: "library" } });
  const role = (slug: string, name: string, over: Record<string, unknown>) =>
    db.agentRole.create({ data: { userId: user.id, slug, name, summary: `${name} things.`, instructions: `${name} carefully.`, mode: "prefer", canEdit: true, ...over } });
  const planning = await db.skill.create({ data: { userId: user.id, slug: "writing-plans", name: "Writing plans", description: "Use when planning.", body: "Write the plan first.", provenance: "library" } });
  const orchestrator = await role("orchestrator", "Orchestrator", { leads: true, instructions: "Plan, then hand off.", skillIds: [planning.id], position: 0 });
  const builder = await role("builder", "Builder", { agent: "copilot-cli", model: "mai-code-2", effort: "medium", skillIds: [checklist.id], position: 1 });
  const reviewer = await role("reviewer", "Reviewer", { agent: "copilot-cli", model: "gpt-6.1-terra", canEdit: false, position: 2 });
  const codexer = await role("codexer", "Codexer", { agent: "codex", model: null, position: 3 });
  const tester = await role("tester", "Tester", { position: 4 });
  const team = { on: true, roleIds: [orchestrator.id, builder.id, reviewer.id, codexer.id, tester.id] };
  const thread = (await user.inject({ method: "POST", url: "/api/agent/threads", payload: { deviceId: device.id, folder: FOLDER, message: "Add retries" } })).json<{ thread: { id: string } }>().thread;
  const turn = { kind: "code", chat: true, surface: "code", engine: "copilot-cli", model: "gpt-6.1-terra", reasoningEffort: "medium", deviceId: device.id, markDone: false, branchMode: "as-is", mode: "review" };
  return { user, token, device, team, thread, turn, roles: { orchestrator, builder, reviewer, codexer, tester }, checklist };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function claim(s: Setup): Promise<Spec | null> {
  const response = await s.token.inject({ method: "POST", url: "/api/devices/self/claim", payload: {} });
  if (response.statusCode === 204) return null;
  assert.equal(response.statusCode, 200, response.body);
  return response.json<Spec>();
}

async function complete(s: Setup, spec: Spec, summary: string, outcome = "succeeded") {
  const done = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/complete`, payload: { leaseToken: spec.leaseToken, outcome, summary, results: [] } });
  assert.equal(done.statusCode, 200, done.body);
}

async function tool(s: Setup, spec: Spec, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/team`, headers: { "x-ensemble-job-lease": spec.leaseToken }, payload: { name, args } });
  assert.equal(response.statusCode, 200, response.body);
  return JSON.parse(response.json<{ text: string }>().text) as Record<string, unknown>;
}

async function lead(s: Setup, instructions = "Add retries to the API client.", extra: Record<string, unknown> = {}): Promise<Spec> {
  const sent = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: s.thread.id, folder: FOLDER, instructions, team: s.team, ...extra } });
  assert.equal(sent.statusCode, 201, sent.body);
  const spec = await claim(s);
  assert.ok(spec, "the lead's turn is claimed");
  return spec;
}

const wakes = async (s: Setup) => (await db.workspaceJob.findMany({ where: { taskId: s.thread.id }, orderBy: { createdAt: "asc" } })).filter((row) => (row.context as { teamWake?: unknown } | null)?.teamWake);

test("a lead's turn keeps its resolved team, and its claim carries the roles and the lead role's skills", async () => {
  const s = await setup();
  const spec = await lead(s);
  const job = await db.workspaceJob.findUniqueOrThrow({ where: { id: spec.id } });
  const roles = (job.context as { teamRoles: { lead: { name: string }; roles: Array<{ name: string; agent: string | null; model: string | null }> } }).teamRoles;
  assert.equal(roles.lead.name, "Orchestrator");
  assert.deepEqual(roles.roles.map((role) => role.name), ["Builder", "Reviewer", "Codexer", "Tester"]);
  assert.deepEqual((spec.team as { roles: { roles: unknown[] } }).roles.roles.length, 4);
  assert.deepEqual(spec.packet?.roleSkills?.map((skill) => skill.name), ["Writing plans"], "the lead's own role brings its skills");
  // A later edit to a role leaves this round as it was.
  await db.agentRole.update({ where: { id: s.roles.builder.id }, data: { model: "gpt-6.1-terra" } });
  const kept = (await db.workspaceJob.findUniqueOrThrow({ where: { id: spec.id } })).context as { teamRoles: { roles: Array<{ model: string | null }> } };
  assert.equal(kept.teamRoles.roles[0]!.model, "mai-code-2");
});

test("delegate makes a child thread with the role's agent, model, mode and skills; the last child's end wakes the lead once", async () => {
  const s = await setup();
  const first = await lead(s);
  const built = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add a retry wrapper to lib/api.ts with exponential backoff.", title: "Retry wrapper" });
  assert.equal(built.role, "Builder");
  assert.equal(built.status, "queued");
  const reviewed = await tool(s, first, "ensemble_delegate", { role: "Reviewer", task: "Review the retry wrapper in lib/api.ts." });
  const builderTask = await db.task.findUniqueOrThrow({ where: { id: built.id as string } });
  assert.equal(builderTask.parentTaskId, s.thread.id);
  assert.equal(builderTask.title, "Builder · Retry wrapper");
  const builderJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: builderTask.id } });
  assert.deepEqual([builderJob.provider, builderJob.model, builderJob.reasoningEffort, builderJob.deviceId, builderJob.parentJobId], ["copilot-cli", "mai-code-2", "medium", s.device.id, first.id]);
  assert.equal(builderJob.accessMode, "auto", "the lead's Review only mode, never broader");
  const builderContext = builderJob.context as { role: { name: string; leadTaskId: string }; teamStep: boolean; codeFolder: string; teamRoles?: unknown; surface: string };
  assert.deepEqual([builderContext.role.name, builderContext.role.leadTaskId, builderContext.teamStep, builderContext.codeFolder, builderContext.surface], ["Builder", s.thread.id, true, FOLDER, "code"]);
  assert.equal(builderContext.teamRoles, undefined, "a child leads no team (depth 1)");
  const reviewerJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: reviewed.id as string } });
  assert.deepEqual([reviewerJob.accessMode, reviewerJob.delivery, reviewerJob.model], ["review", "local", "gpt-6.1-terra"], "a role that may not change files reads only");

  // The lead ends its turn: nothing wakes it while its roles work.
  await complete(s, first, "Delegated the wrapper and its review.");
  assert.equal((await wakes(s)).length, 0);

  // The children are claimed with their role, their skills and the lead's words.
  const one = (await claim(s))!;
  const two = (await claim(s))!;
  const builderSpec = one.id === builderJob.id ? one : two;
  const reviewerSpec = one.id === builderJob.id ? two : one;
  assert.deepEqual(builderSpec.team, { role: { ...(builderContext.role as object) }, step: true });
  assert.equal(builderSpec.codeFolder, FOLDER);
  assert.deepEqual(builderSpec.packet?.roleSkills?.map((skill) => skill.name), ["Build checklist"]);
  assert.equal(reviewerSpec.accessMode, "review");

  // Only the run's own lease, only known tools, only the thread's owner.
  const wrongLease = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${builderSpec.id}/team`, headers: { "x-ensemble-job-lease": "not-the-lease" }, payload: { name: "ensemble_team", args: {} } });
  assert.equal(wrongLease.statusCode, 409);
  const unknown = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${builderSpec.id}/team`, headers: { "x-ensemble-job-lease": builderSpec.leaseToken }, payload: { name: "ensemble_spawn", args: {} } });
  assert.equal(unknown.statusCode, 400);
  const stranger = await h.asUser();
  assert.equal((await stranger.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/team/stop` })).statusCode, 404);
  assert.equal((await s.user.inject({ method: "POST", url: `/api/agent/threads/${builderSpec.id}/team/stop` })).statusCode, 404, "a run's id is not a thread");
  // A role's own thread has no team tools.
  const refused = await tool(s, builderSpec, "ensemble_delegate", { role: "tester", task: "Test it." });
  assert.match(String(refused.error), /Only a thread's lead/);

  await complete(s, builderSpec, "Added retryWithBackoff in lib/api.ts and two tests. Branch: none.");
  assert.equal((await wakes(s)).length, 0, "the reviewer still works");
  await complete(s, reviewerSpec, "Reviewed.\n\n## Important\n- lib/api.ts:42 retries a 400\n\nMinor: none");
  const woken = await wakes(s);
  assert.equal(woken.length, 1, "one wake after the last child");
  const wake = woken[0]!;
  assert.equal(wake.continueFromJobId, first.id);
  assert.match(wake.instructions, /^Ensemble: your team finished round 1\./);
  assert.match(wake.instructions, new RegExp(`Builder \\(thread ${builderTask.id}, GitHub Copilot · mai-code-2\\): done\\.`));
  assert.match(wake.instructions, /Reviewer \(thread .*\): done\.\nFindings: 0 critical, 1 important, 0 minor\./);
  assert.equal((wake.context as { teamWake: { reports: string[] } }).teamWake.reports.length, 2);
  assert.ok((wake.context as { teamRoles?: unknown }).teamRoles, "a wake leads with the round's team");

  // Settling again (a retry, the sweep) makes no second wake.
  await settleTeam(db, reviewerJob.id);
  await settleTeam(db, builderJob.id);
  assert.equal((await wakes(s)).length, 1);

  // The Agents tab reads the team: children, the reports with their findings, and each child's lead and role.
  const detail = (await s.user.inject({ method: "GET", url: `/api/agent/threads/${s.thread.id}` })).json<{ children: Array<{ id: string; role: { name: string }; state: string; title: string; agent: string; model: string; round: number }>; reports: Array<{ role: string; findings: Array<{ severity: string; file?: string; line?: number }> }>; turns: Array<{ wake?: boolean }> }>();
  assert.deepEqual(detail.children.map((child) => [child.role.name, child.state, child.round]), [["Builder", "done", 1], ["Reviewer", "done", 1]]);
  assert.equal(detail.children[0]!.title, "Retry wrapper");
  assert.deepEqual([detail.children[0]!.agent, detail.children[0]!.model], ["copilot-cli", "mai-code-2"]);
  assert.deepEqual(detail.reports.find((report) => report.role === "Reviewer")!.findings, [{ severity: "important", text: "retries a 400", file: "lib/api.ts", line: 42 }]);
  assert.deepEqual(detail.turns.map((turn) => Boolean(turn.wake)), [false, true]);
  const childDetail = (await s.user.inject({ method: "GET", url: `/api/agent/threads/${builderTask.id}` })).json<{ thread: { parent: { id: string }; role: { name: string }; roleTitle: string } }>();
  assert.deepEqual([childDetail.thread.parent.id, childDetail.thread.role.name, childDetail.thread.roleTitle], [s.thread.id, "Builder", "Retry wrapper"]);
  const list = (await s.user.inject({ method: "GET", url: "/api/agent/threads" })).json<{ threads: Array<{ id: string; parentId: string | null; role: { name: string } | null }> }>().threads;
  assert.deepEqual(list.find((row) => row.id === builderTask.id)?.parentId, s.thread.id);
  assert.equal(list.find((row) => row.id === s.thread.id)?.role, null);

  // The woken lead sends the finding back to the same builder, which goes on in its own session; its end wakes the lead again.
  const second = (await claim(s))!;
  assert.equal(second.id, wake.id);
  assert.deepEqual((second.team as { wake: { round: number } }).wake.round, 1);
  const planned = await tool(s, second, "ensemble_team", { plan: [{ title: "Build the wrapper", roles: ["Builder"], status: "done" }, { title: "Fix the review's finding", roles: ["Builder"], status: "in progress" }] });
  assert.equal(planned.plan, "kept");
  assert.deepEqual((planned.children as Array<{ state: string }>).map((child) => child.state), ["done", "done"]);
  const again = await tool(s, second, "ensemble_message_role", { id: builderTask.id, message: "Do not retry 4xx answers (lib/api.ts:42)." });
  assert.equal(again.role, "Builder");
  const followUp = await db.workspaceJob.findFirstOrThrow({ where: { taskId: builderTask.id }, orderBy: { createdAt: "desc" } });
  assert.deepEqual([followUp.continueFromJobId, followUp.parentJobId, followUp.model, followUp.instructions], [builderJob.id, wake.id, "mai-code-2", "Do not retry 4xx answers (lib/api.ts:42)."]);
  assert.equal((followUp.context as { role: { name: string } }).role.name, "Builder");
  await complete(s, second, "Sent the finding back.");
  const fix = (await claim(s))!;
  assert.equal(fix.id, followUp.id);
  await complete(s, fix, "4xx answers are no longer retried.");
  const later = await wakes(s);
  assert.equal(later.length, 2);
  assert.match(later[1]!.instructions, /round 2/);
  assert.doesNotMatch(later[1]!.instructions, /Reviewer/, "only the reports since the last wake");
  const view = (await s.user.inject({ method: "GET", url: `/api/agent/threads/${s.thread.id}` })).json<{ plan: Array<{ title: string; status: string }>; children: Array<{ round: number }>; wakes: { count: number; max: number } }>();
  assert.deepEqual(view.plan.map((step) => step.status), ["done", "doing"]);
  assert.equal(view.children[0]!.round, 2);
  assert.deepEqual(view.wakes, { count: 2, max: 30 });
});

test("guards: a role's agent not on that computer, a bad input, an unknown role and the most roles at work", async () => {
  const s = await setup();
  const first = await lead(s);
  assert.match(String((await tool(s, first, "ensemble_delegate", { role: "codexer", task: "Port it." })).error), /Codex, which is not signed in on Studio/);
  assert.match(String((await tool(s, first, "ensemble_delegate", { role: "builder" })).error), /task/);
  assert.match(String((await tool(s, first, "ensemble_delegate", { role: "publisher", task: "Ship it." })).error), /No role “publisher” in this team/);
  assert.match(String((await tool(s, first, "ensemble_message_role", { id: s.thread.id, message: "Hi" })).error), /not one of your team's threads/);
  assert.equal(await db.task.count({ where: { parentTaskId: s.thread.id } }), 0, "nothing is made for a refused call");

  // Five steps: four start, the fifth waits for one of them to finish.
  const made = [];
  for (let index = 0; index < 5; index += 1) made.push(await tool(s, first, "ensemble_delegate", { role: "tester", task: `Test part ${index}.`, isolation: "worktree" }));
  assert.deepEqual(made.map((row) => row.status), ["queued", "queued", "queued", "queued", "waiting"]);
  assert.match(String(made[0]!.branch), /^team\/tester-/);
  await complete(s, first, "Delegated five test steps.");
  const running = [];
  for (let index = 0; index < 4; index += 1) running.push((await claim(s))!);
  assert.equal(await claim(s), null, "the fifth waits");
  assert.ok((running[0]!.team as { role: { worktree: { name: string } } }).role.worktree.name.startsWith("team-"));
  await complete(s, running[0]!, "Part tested.");
  assert.ok(await claim(s), "a slot is free again");
});

test("stopping the lead stops its roles; deleting it takes their threads, and restoring it brings them back", async () => {
  const s = await setup();
  const first = await lead(s);
  const child = await tool(s, first, "ensemble_delegate", { role: "tester", task: "Test it." });
  const job = await db.workspaceJob.findFirstOrThrow({ where: { taskId: child.id as string } });
  // A steer stops the lead's turn and leaves the team alone.
  const steered = await s.user.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/steer`, payload: { jobId: first.id, turn: { ...s.turn, instructions: "Also log each retry.", team: s.team } } });
  assert.equal(steered.statusCode, 200, steered.body);
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: job.id } })).status, "queued");
  assert.match(String((await tool(s, first, "ensemble_delegate", { role: "tester", task: "More." })).error), /stopped this turn/, "a turn stopped for a steer starts nothing more");
  await complete(s, first, "Stopped for the new message.", "cancelled");
  // Stop team stops the roles, not the lead.
  const stopped = await s.user.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/team/stop` });
  assert.deepEqual(stopped.json(), { stopped: 1 });
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: job.id } })).status, "cancelled");

  const steer = (await claim(s))!;
  assert.ok((steer.team as { roles?: unknown }).roles, "the steered turn leads the team too");
  const second = await tool(s, steer, "ensemble_delegate", { role: "tester", task: "Test it again." });
  const secondJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: second.id as string } });
  const stop = await s.user.inject({ method: "POST", url: `/api/agent/jobs/${steer.id}/stop` });
  assert.equal(stop.statusCode, 204, stop.body);
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: secondJob.id } })).status, "cancelled", "stopping the lead stops its roles");
  await complete(s, steer, "Stopped.", "cancelled");
  assert.equal((await wakes(s)).length, 0, "a round the person stopped wakes no one");

  const removed = await s.user.inject({ method: "DELETE", url: `/api/tasks/${s.thread.id}` });
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal(await db.task.count({ where: { parentTaskId: s.thread.id, deletedAt: null } }), 0, "its roles' threads go with it");
  const restored = await s.user.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/restore` });
  assert.equal(restored.statusCode, 200, restored.body);
  assert.equal(await db.task.count({ where: { parentTaskId: s.thread.id, deletedAt: null } }), 2, "and come back with it");
  await s.user.inject({ method: "DELETE", url: `/api/tasks/${s.thread.id}` });
  const purged = await s.user.inject({ method: "DELETE", url: `/api/agent/threads/${s.thread.id}` });
  assert.equal(purged.statusCode, 204, purged.body);
  const bin = (await s.user.inject({ method: "GET", url: "/api/agent/threads?bin=1" })).json<{ threads: Array<{ id: string }> }>().threads;
  assert.deepEqual(bin, [], "deleted for good together: none is left in the Bin");
});

test("a computer whose Ensemble runs no teams refuses a team turn with its version", async () => {
  const s = await setup({ codeAgent: 2, engines: ["copilot-cli"], agents: AGENTS });
  const sent = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: s.thread.id, folder: FOLDER, instructions: "Add retries.", team: s.team } });
  assert.equal(sent.statusCode, 403, sent.body);
  assert.match(sent.json<{ error: string }>().error, /Ensemble 0\.9\.16 on Studio is too old to work as a team/);
  // The same turn with the team off goes as before.
  const off = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: s.thread.id, folder: FOLDER, instructions: "Add retries.", team: { ...s.team, on: false } } });
  assert.equal(off.statusCode, 201, off.body);
});


test("on this computer alone: a role in its own worktree gets one made now, and its end wakes the lead here", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, realpathSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { setTeamAgentsForTests, answerTeamTool } = await import("./team-run.js");
  const { workspaceRoot } = await import("../workspace/guard.js");
  const desktop = process.env.ENSEMBLE_DESKTOP;
  process.env.ENSEMBLE_DESKTOP = "1";
  setTeamAgentsForTests(AGENTS);
  let made: string | null = null;
  let repo = "";
  try {
    repo = realpathSync(mkdtempSync(join(tmpdir(), "team-repo-")));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=T", ...args], { cwd: repo });
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "api.ts"), "export const x = 1;\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    const user = await h.asUser();
    const roles = await db.agentRole.create({ data: { userId: user.id, slug: "builder", name: "Builder", agent: "copilot-cli", model: "mai-code-2", canEdit: true } });
    const thread = await db.task.create({ data: { userId: user.id, title: "Retries", owner: "agent", status: "todo", sourceRef: "code:local-test", createdBy: "me" } });
    const { resolveTeam } = await import("./team.js");
    const teamRoles = await resolveTeam(db, user.id, { on: true, roleIds: [roles.id] });
    const leadJob = await db.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "running", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", externalRoot: repo, repoPath: repo, accessMode: "auto", context: { chat: true, surface: "code", teamRoles } } });
    const answer = JSON.parse(await answerTeamTool(db, leadJob, "ensemble_delegate", { role: "builder", task: "Add retries.", isolation: "worktree" })) as { id: string; branch: string; error?: string };
    assert.equal(answer.error, undefined, JSON.stringify(answer));
    const child = await db.workspaceJob.findFirstOrThrow({ where: { taskId: answer.id } });
    made = child.externalRoot;
    assert.ok(child.externalRoot?.startsWith(join(await workspaceRoot(), "worktrees", "team-")), String(child.externalRoot));
    assert.match(execFileSync("git", ["branch", "--list", answer.branch], { cwd: repo }).toString(), new RegExp(answer.branch.replace(/\//g, "\\/")));
    assert.equal(await db.decisionRule.count({ where: { sessionId: child.id, toolName: "outside" } }), 1, "its commits may reach the repository's git folder");
    assert.deepEqual([child.provider, child.model, child.accessMode, child.parentJobId], ["copilot-cli", "mai-code-2", "auto", leadJob.id]);

    await db.workspaceJob.update({ where: { id: leadJob.id }, data: { status: "succeeded", finishedAt: new Date() } });
    await settleTeam(db, leadJob.id);
    assert.equal(await db.workspaceJob.count({ where: { taskId: thread.id } }), 1, "no wake while the role works");
    await db.workspaceJob.update({ where: { id: child.id }, data: { status: "succeeded", finishedAt: new Date(), summary: "Added retries on branch " + answer.branch } });
    await settleTeam(db, child.id);
    const wake = await db.workspaceJob.findFirstOrThrow({ where: { taskId: thread.id, id: { not: leadJob.id } } });
    assert.deepEqual([wake.continueFromJobId, wake.deviceId, wake.provider], [leadJob.id, null, "copilot-cli"]);
    assert.match(wake.instructions, /Builder \(thread .*\): done\.\nAdded retries on branch team\/builder-/);
  } finally {
    setTeamAgentsForTests(null);
    if (desktop === undefined) delete process.env.ENSEMBLE_DESKTOP;
    else process.env.ENSEMBLE_DESKTOP = desktop;
    if (made && repo) execFileSync("git", ["worktree", "remove", "--force", made], { cwd: repo });
  }
});
