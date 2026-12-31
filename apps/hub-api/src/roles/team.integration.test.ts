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
// The simulated computer leaves some runs at work: they end before the accounts go (a dedicated Postgres test database).
after(() => h.close({ endRuns: true }));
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
  // The builder in its own worktree, so the reviewer (who takes the folder, as every role in it does) can run beside it.
  const built = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add a retry wrapper to lib/api.ts with exponential backoff.", title: "Retry wrapper", isolation: "worktree" });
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
  assert.match(wake.instructions, new RegExp(`Builder \\(thread ${builderTask.id}, Copilot · mai-code-2\\): done\\.`));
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
  assert.match(String((await tool(s, steer, "ensemble_delegate", { role: "tester", task: "Test it again." })).error), /stopped the team after this turn began/, "a turn sent before Stop team hands out nothing after it");
  await complete(s, steer, "Told the person.");
  const later = await lead(s, "Test it again.");
  const second = await tool(s, later, "ensemble_delegate", { role: "tester", task: "Test it again." });
  const secondJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: second.id as string } });
  const stop = await s.user.inject({ method: "POST", url: `/api/agent/jobs/${later.id}/stop` });
  assert.equal(stop.statusCode, 204, stop.body);
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: secondJob.id } })).status, "cancelled", "stopping the lead stops its roles");
  await complete(s, later, "Stopped.", "cancelled");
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
  const { existsSync, mkdtempSync, writeFileSync, realpathSync } = await import("node:fs");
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
    const leadJob = await db.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "running", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", externalRoot: repo, repoPath: repo, accessMode: "auto", delivery: "commit", context: { chat: true, surface: "code", teamRoles } } });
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
    assert.match(wake.instructions, /Builder \(thread .*\): done\.\nIts work is on the branch team\/builder-[^\n]*, in its own worktree\.\nAdded retries on branch team\/builder-/);
    assert.match(wake.instructions, /Integrate the roles' worktree branches yourself/);

    // Its worktree stays while its branch is not in the folder; once merged it goes, and the branch stays.
    const { cleanTeamWorktrees } = await import("./team-worktrees.js");
    const tree = child.externalRoot!;
    writeFileSync(join(tree, "retry.ts"), "export const retries = 3;\n");
    execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=T", "add", "."], { cwd: tree });
    execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=T", "commit", "-q", "-m", "retries"], { cwd: tree });
    const kept = await cleanTeamWorktrees(db, user.id, { merged: true });
    assert.deepEqual(kept.map((row) => [row.state, row.reason]), [["kept", `Its branch ${answer.branch} is not merged into the folder yet.`]]);
    git("merge", "-q", answer.branch);
    const removed = await cleanTeamWorktrees(db, user.id, { merged: true });
    assert.deepEqual(removed.map((row) => row.state), ["removed"]);
    assert.equal(existsSync(tree), false);
    assert.match(execFileSync("git", ["branch", "--list", answer.branch], { cwd: repo }).toString(), /team\/builder-/, "the branch stays");
    made = null;
    // The Team panel says so, from the lead's turn that found it.
    await db.workspaceEvent.create({ data: { jobId: wake.id, kind: "team_worktrees", data: { worktrees: removed } } });
    const { teamView } = await import("./team-run.js");
    assert.equal((await teamView(db, user.id, thread.id))!.children[0]!.worktree?.state, "removed");
    // A follow-up to that role makes its worktree again from its branch.
    await db.workspaceJob.update({ where: { id: wake.id }, data: { status: "running" } });
    const followed = JSON.parse(await answerTeamTool(db, { ...wake, status: "running" }, "ensemble_message_role", { id: answer.id, message: "Also log each retry." })) as { error?: string };
    assert.equal(followed.error, undefined, JSON.stringify(followed));
    assert.equal(existsSync(join(tree, "retry.ts")), true);
    made = tree;
    // The person stops the team while that follow-up waits: the round ends with no wake, so its merged worktree goes now,
    // with no lead's turn after it, and the Team panel reads so from the lead's latest turn.
    const { recordTeamStop } = await import("./team-run.js");
    await db.workspaceJob.update({ where: { id: wake.id }, data: { status: "succeeded", finishedAt: new Date() } });
    const waiting = await db.workspaceJob.findFirstOrThrow({ where: { taskId: answer.id, status: "queued" } });
    const { cleanTeamWorktrees: clean } = await import("./team-worktrees.js");
    assert.deepEqual((await clean(db, user.id, { merged: true })).map((row) => [row.state, row.reason]), [["kept", "A role still works in it."]], "a follow-up waiting to start there holds it");
    await recordTeamStop(db, user.id, thread.id, "team");
    await db.workspaceJob.update({ where: { id: waiting.id }, data: { status: "cancelled", finishedAt: new Date() } });
    await settleTeam(db, waiting.id);
    assert.equal(existsSync(tree), false, "removed once the stopped round ended");
    assert.equal((await teamView(db, user.id, thread.id))!.children[0]!.worktree?.state, "removed");
    made = null;
  } finally {
    setTeamAgentsForTests(null);
    if (desktop === undefined) delete process.env.ENSEMBLE_DESKTOP;
    else process.env.ENSEMBLE_DESKTOP = desktop;
    if (made && repo) execFileSync("git", ["worktree", "remove", "--force", made], { cwd: repo });
  }
});

test("a child's turn is clamped to the lead's turn that sends it, field by field", async () => {
  const { clampToLead } = await import("./team-run.js");
  const { Assign } = await import("../workspace/assign.js");
  const wide = Assign.parse({ taskId: "6f1c2b9e-0d1e-4f62-9a55-1b2c3d4e5f60", kind: "code", chat: true, surface: "code", engine: "codex", mode: "unattended", delivery: "push", network: true, useCredentials: true, sandbox: false, toolsOff: ["notion"], secrets: ["API_A", "API_B"], outsideAccess: "read-write", maxMinutes: 60, maxToolCalls: 200 });
  const lead = { unattended: false, accessMode: "auto", networkAccess: true, delivery: "commit", askBeforePublish: true, useCredentials: false, executionMode: "sandbox", maxMinutes: 30, maxTurns: null, maxToolCalls: 80, context: { toolsOff: ["gmail"], secrets: ["API_B", "API_C"], outsideAccess: "read" } };
  const out = clampToLead(wide, lead, { canEdit: true });
  assert.deepEqual(
    { mode: out.mode, accessMode: out.accessMode, delivery: out.delivery, network: out.network, useCredentials: out.useCredentials, sandbox: out.sandbox, askBeforePublish: out.askBeforePublish, secrets: out.secrets, outsideAccess: out.outsideAccess, maxMinutes: out.maxMinutes, maxToolCalls: out.maxToolCalls },
    { mode: "review", accessMode: "read-write", delivery: "commit", network: true, useCredentials: false, sandbox: true, askBeforePublish: true, secrets: ["API_B"], outsideAccess: "read", maxMinutes: 30, maxToolCalls: 80 },
  );
  assert.ok(out.toolsOff?.includes("notion") && out.toolsOff?.includes("gmail"), JSON.stringify(out.toolsOff));
  const reader = clampToLead(wide, { ...lead, networkAccess: false }, { canEdit: false });
  assert.deepEqual([reader.accessMode, reader.delivery, reader.network], ["review", "local", false]);
  // A lead with no list of secrets (the computer's setting decides) leaves the child none, never its older, broader list.
  assert.equal(clampToLead(wide, { ...lead, context: { toolsOff: ["gmail"] } }, { canEdit: true }).secrets, undefined);
  // A child the person moved to the agent's own cloud comes back to the computer, under its judge, unless the lead is there.
  const cloudy = Assign.parse({ ...wide, engine: "codex", target: "cloud" });
  assert.equal(clampToLead(cloudy, lead, { canEdit: true }).target, undefined);
});

test("ensemble_message_role holds the follow-up to the lead's turn as it is now, not to the child's old settings", async () => {
  const s = await setup();
  const first = await lead(s, "Build it.", { mode: "unattended", delivery: "push", network: true });
  const built = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Build the retry wrapper.", isolation: "worktree" });
  const builderJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: built.id as string } });
  assert.deepEqual([builderJob.unattended, builderJob.accessMode, builderJob.delivery], [true, "read-write", "push"]);
  await complete(s, first, "Delegated.");
  await complete(s, (await claim(s))!, "Built.");
  const wake = (await claim(s))!;
  // The person narrowed the lead since: Ask, read only, no internet, no commits.
  await db.workspaceJob.update({ where: { id: wake.id }, data: { unattended: false, accessMode: "review", networkAccess: false, delivery: "local", useCredentials: false } });
  await tool(s, wake, "ensemble_message_role", { id: built.id, message: "Fix the backoff." });
  const follow = await db.workspaceJob.findFirstOrThrow({ where: { taskId: built.id as string }, orderBy: { createdAt: "desc" } });
  assert.equal(follow.continueFromJobId, builderJob.id);
  assert.deepEqual({ accessMode: follow.accessMode, unattended: follow.unattended, network: follow.networkAccess, delivery: follow.delivery }, { accessMode: "review", unattended: false, network: false, delivery: "local" });
  // The lead's mode broad again, but the person made the Builder read only in the team since: its follow-up reads only.
  const now = await db.workspaceJob.findUniqueOrThrow({ where: { id: wake.id } });
  const context = now.context as { teamRoles: { roles: Array<{ slug: string; canEdit: boolean }> } };
  for (const one of context.teamRoles.roles) if (one.slug === "builder") one.canEdit = false;
  await db.workspaceJob.update({ where: { id: wake.id }, data: { accessMode: "read-write", delivery: "push", context: context as object } });
  assert.equal((await tool(s, wake, "ensemble_message_role", { id: built.id, message: "And the jitter." })).error, undefined);
  const again = await db.workspaceJob.findFirstOrThrow({ where: { taskId: built.id as string }, orderBy: { createdAt: "desc" } });
  assert.deepEqual([again.accessMode, again.delivery], ["review", "local"]);
});

test("the person's stop sticks: a stopped round never wakes the lead, now or after their next message", async () => {
  // Stop team after one role finished.
  const s = await setup();
  const first = await lead(s);
  await tool(s, first, "ensemble_delegate", { role: "tester", task: "Test part A.", isolation: "worktree" });
  await tool(s, first, "ensemble_delegate", { role: "tester", task: "Test part B.", isolation: "worktree" });
  await complete(s, first, "Delegated.");
  const one = (await claim(s))!;
  const two = (await claim(s))!;
  await complete(s, one, "Part A passed.");
  assert.deepEqual((await s.user.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/team/stop` })).json(), { stopped: 1 });
  await complete(s, two, "Stopped.", "cancelled");
  assert.equal((await wakes(s)).length, 0);
  const next = await lead(s, "What happened?");
  const c = await tool(s, next, "ensemble_delegate", { role: "tester", task: "Test part B again.", isolation: "worktree" });
  await complete(s, next, "Part A passed, part B was stopped; I started it again.");
  assert.equal((await wakes(s)).length, 0, "the stopped round is closed");
  await complete(s, (await claim(s))!, "Part B passed.");
  const woken = await wakes(s);
  assert.equal(woken.length, 1, "a step handed out again wakes the lead");
  assert.deepEqual((woken[0]!.context as { teamWake: { reports: string[] } }).teamWake.reports, [(await db.workspaceJob.findFirstOrThrow({ where: { taskId: c.id as string } })).id]);

  // Stopping the lead while a role works.
  const t = await setup();
  const lead1 = await lead(t);
  await tool(t, lead1, "ensemble_delegate", { role: "tester", task: "Test part A.", isolation: "worktree" });
  await tool(t, lead1, "ensemble_delegate", { role: "tester", task: "Test part B.", isolation: "worktree" });
  const a = (await claim(t))!;
  const b = (await claim(t))!;
  await complete(t, a, "Part A passed.");
  assert.equal((await t.user.inject({ method: "POST", url: `/api/agent/jobs/${lead1.id}/stop` })).statusCode, 204);
  await complete(t, lead1, "Stopped.", "cancelled");
  await complete(t, b, "Stopped.", "cancelled");
  const after = await lead(t, "What happened?");
  await complete(t, after, "Part A passed; part B was stopped.");
  assert.equal((await wakes(t)).length, 0, "no wake after the person's next message either");

  // A message with the team off closes the round too.
  const u = await setup();
  const lead2 = await lead(u);
  await tool(u, lead2, "ensemble_delegate", { role: "tester", task: "Test part A.", isolation: "worktree" });
  await complete(u, lead2, "Delegated.");
  const role = (await claim(u))!;
  const off = await u.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...u.turn, taskId: u.thread.id, continueFromJobId: lead2.id, instructions: "Do it yourself.", team: { ...u.team, on: false } } });
  assert.equal(off.statusCode, 201, off.body);
  assert.ok((await db.workspaceJob.findUniqueOrThrow({ where: { id: role.id } })).cancelRequestedAt, "the role still at work is stopped, not left to report to no one");
  const offTurn = (await claim(u))!;
  await complete(u, offTurn, "Done myself.");
  await complete(u, role, "Part A passed.");
  const on = await lead(u, "Carry on.");
  await complete(u, on, "Nothing left.");
  assert.equal((await wakes(u)).length, 0);
});

test("a long thread's wake reads its latest turns: never one while the lead works, and it continues the latest", async () => {
  const s = await setup();
  const first = await lead(s);
  await complete(s, first, "Ready.");
  const context = (await db.workspaceJob.findUniqueOrThrow({ where: { id: first.id } })).context as object;
  const old = Date.now() - 86_400_000;
  await db.workspaceJob.createMany({ data: Array.from({ length: 400 }, (_, index) => ({ userId: s.user.id, taskId: s.thread.id, kind: "code", status: "succeeded" as const, executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", deviceId: s.device.id, context, createdAt: new Date(old + index), finishedAt: new Date(old + index) })) });
  const live = await lead(s, "Build it.");
  await tool(s, live, "ensemble_delegate", { role: "tester", task: "Test it.", isolation: "worktree" });
  await complete(s, (await claim(s))!, "Tested.");
  assert.equal((await wakes(s)).length, 0, "the lead still works");
  await complete(s, live, "Delegated.");
  const woken = await wakes(s);
  assert.equal(woken.length, 1);
  assert.equal(woken[0]!.continueFromJobId, live.id);
  const view = (await s.user.inject({ method: "GET", url: `/api/agent/threads/${s.thread.id}` })).json<{ turns: Array<{ id: string }>; thread: { place: { folder: string | null } }; wakes: { count: number } }>();
  assert.equal(view.turns.at(-1)!.id, woken[0]!.id, "the thread shows its latest turns");
  assert.equal(view.thread.place.folder, FOLDER, "and where it works, from its first turn");
  assert.equal(view.wakes.count, 1);
});

test("a wake that cannot be made notifies once, under its own subject, and is tried again only after a while", async () => {
  const { sweepTeams } = await import("./team-run.js");
  const s = await setup();
  const first = await lead(s);
  await tool(s, first, "ensemble_delegate", { role: "tester", task: "Test it.", isolation: "worktree" });
  await complete(s, first, "Delegated.");
  const child = (await claim(s))!;
  // The computer stops running teams: its lead's wake is refused.
  await db.device.update({ where: { id: s.device.id }, data: { capabilities: { ...CAPS, team: 0 } } });
  await complete(s, child, "Tested.");
  for (let sweep = 0; sweep < 3; sweep += 1) await sweepTeams(db);
  const notices = await db.notification.findMany({ where: { userId: s.user.id, subject: { startsWith: "team" } } });
  assert.deepEqual(notices.map((row) => row.subject), [`team-wake-failed:${s.thread.id}`]);
  assert.match(notices[0]!.body, /Ensemble tries again every 30 minutes for two hours\./);
  assert.equal(await db.workspaceEvent.count({ where: { kind: "team_wake_failed", job: { taskId: s.thread.id } } }), 1, "not tried again at every sweep");
  assert.equal((await wakes(s)).length, 0);
  // The computer runs teams again; half an hour on, a retry wakes the lead and the notice goes.
  await db.device.update({ where: { id: s.device.id }, data: { capabilities: CAPS as object } });
  await db.workspaceEvent.updateMany({ where: { kind: "team_wake_failed", job: { taskId: s.thread.id } }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
  await sweepTeams(db);
  assert.equal((await wakes(s)).length, 1);
  assert.ok((await db.notification.findFirstOrThrow({ where: { userId: s.user.id, subject: `team-wake-failed:${s.thread.id}` } })).readAt, "withdrawn once the lead is woken");
});

test("one level only, read-only roles, commits for worktrees, a cap on steps, shared spaces and Stop and send", async () => {
  const s = await setup();
  const first = await lead(s);
  // A read-only role reads the shared folder: no worktree for it.
  const review = await tool(s, first, "ensemble_delegate", { role: "reviewer", task: "Review it.", isolation: "worktree" });
  assert.equal(review.isolation, "shared");
  const reviewJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: review.id as string } });
  assert.deepEqual([(reviewJob.context as { role: { isolation: string; worktree: unknown } }).role.isolation, (reviewJob.context as { role: { worktree: unknown } }).role.worktree], ["shared", null]);
  assert.deepEqual(reviewJob.resourceKeys, [`read:${FOLDER}`], "it reads the folder beside other readers");
  // A turn sent straight to a role's thread with the team on leads no team.
  const direct = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: review.id, folder: FOLDER, instructions: "Lead a team.", team: s.team } });
  assert.equal(direct.statusCode, 201, direct.body);
  const directJob = await db.workspaceJob.findUniqueOrThrow({ where: { id: direct.json<{ jobId: string }>().jobId } });
  assert.equal((directJob.context as { teamRoles?: unknown }).teamRoles, undefined);
  // A fork of a role's thread is a thread of its own, without the role.
  const done = await db.workspaceJob.create({ data: { userId: s.user.id, taskId: review.id as string, kind: "code", status: "succeeded", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", deviceId: s.device.id, context: reviewJob.context as object, finishedAt: new Date() } });
  const fork = await s.user.inject({ method: "POST", url: `/api/agent/threads/${review.id}/fork`, payload: { jobId: done.id, turn: { ...s.turn, instructions: "Take it from here." } } });
  assert.equal(fork.statusCode, 200, fork.body);
  const forked = await db.workspaceJob.findUniqueOrThrow({ where: { id: fork.json<{ jobId: string }>().jobId } });
  assert.equal((forked.context as { role?: unknown }).role, undefined);
  await s.user.inject({ method: "POST", url: `/api/agent/jobs/${forked.id}/stop` });

  // A worktree role commits on its branch: refused where the thread allows no commits.
  await s.user.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/team/stop` });
  await complete(s, first, "Stopped.", "cancelled");
  const local = await lead(s, "Build it.", { delivery: "local" });
  assert.match(String((await tool(s, local, "ensemble_delegate", { role: "tester", task: "Test it.", isolation: "worktree" })).error), /allows no commits/);
  // At most 12 steps since the person's last message.
  for (let index = 0; index < 12; index += 1) assert.equal((await tool(s, local, "ensemble_delegate", { role: "tester", task: `Check ${index}.` })).error, undefined);
  assert.match(String((await tool(s, local, "ensemble_delegate", { role: "tester", task: "One more." })).error), /handed out 12 steps since the person's last message/);
  // Stop and send stops the lead's turn and leaves its roles at work.
  const kept = await db.workspaceJob.count({ where: { task: { parentTaskId: s.thread.id }, status: "queued" } });
  assert.equal((await s.user.inject({ method: "POST", url: `/api/agent/jobs/${local.id}/stop`, payload: { team: false } })).statusCode, 204);
  assert.equal(await db.workspaceJob.count({ where: { task: { parentTaskId: s.thread.id }, status: "queued" } }), kept);

  // In a space shared with them, a member's turn leads no team.
  const { runInScope } = await import("../sharing/context.js");
  const { createJob } = await import("../workspace/assign.js");
  const member = await h.asUser();
  await db.spaceMember.create({ data: { spaceId: s.user.id, accountId: member.id, role: "editor", addedBy: s.user.id } });
  const memberToken = await h.asToken(member, "device");
  const theirs = await db.device.create({ data: { userId: member.id, tokenId: memberToken.id, name: "Member laptop", platform: "linux", appVersion: "0.9.16", lastSeenAt: new Date(), capabilities: CAPS as object } });
  const made = await runInScope({ spaceId: s.user.id, accountId: member.id, access: { kind: "member", role: "editor", ownerId: s.user.id } }, () =>
    createJob(db, s.user.id, { ...(s.turn as object), deviceId: theirs.id, taskId: s.thread.id, folder: FOLDER, instructions: "Work as a team.", team: s.team } as never),
  );
  const memberJob = await db.workspaceJob.findUniqueOrThrow({ where: { id: made!.jobId } });
  assert.equal((memberJob.context as { teamRoles?: unknown }).teamRoles, undefined);
});

test("a read-only run's sandbox leaves its folder unwritable", async () => {
  const { engineSandboxPaths } = await import("../workspace/engines/claude-code.js");
  const ctx = { root: "/work/app", job: { unattended: false }, accessMode: "review" as const, outsideAccess: null, grants: [] };
  const paths = await engineSandboxPaths(ctx as never);
  assert.equal(paths.writable.includes("/work/app"), false);
  assert.deepEqual(paths.readOnly, ["/work/app"], "and on Claude Code's list of folders it may not write");
  assert.equal((await engineSandboxPaths({ ...ctx, accessMode: "auto" } as never)).writable.includes("/work/app"), true);
});

test("roles that only read run side by side after a builder; a change waits for them, and they let an older change go first", async () => {
  const s = await setup();
  const first = await lead(s);
  const keys = async (id: unknown) => (await db.workspaceJob.findFirstOrThrow({ where: { taskId: id as string }, orderBy: { createdAt: "desc" } })).resourceKeys;
  const builder = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add the retry wrapper." });
  const readers = [];
  for (const task of ["Review the wrapper.", "Triage the retry bug.", "Review the tests."]) readers.push(await tool(s, first, "ensemble_delegate", { role: "reviewer", task }));
  const tester = await tool(s, first, "ensemble_delegate", { role: "tester", task: "Run the suite." });
  assert.deepEqual(await keys(builder.id), [`dir:${FOLDER}`]);
  assert.deepEqual(await keys(readers[0]!.id), [`read:${FOLDER}`]);
  assert.deepEqual(await keys(tester.id), [`dir:${FOLDER}`], "a tester changes the folder as it runs the tests");
  await complete(s, first, "Delegated the build, three checks and the suite.");

  const building = (await claim(s))!;
  assert.equal(building.instructions.includes("Add the retry wrapper."), true);
  assert.equal(await claim(s), null, "the readers and the tester wait while the builder works");
  await complete(s, building, "Built.");
  const reading = [(await claim(s))!, (await claim(s))!, (await claim(s))!];
  assert.deepEqual(reading.map((spec) => spec.accessMode), ["review", "review", "review"], "three readers start together");
  assert.equal(await claim(s), null, "the tester, queued after them, waits for all of them");
  // The person's message to the lead meanwhile waits too: its turn holds the folder it changes.
  const sent = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.turn, taskId: s.thread.id, folder: FOLDER, instructions: "Also log each retry.", team: s.team } });
  assert.equal(sent.statusCode, 201, sent.body);
  assert.ok((await db.workspaceJob.findUniqueOrThrow({ where: { id: sent.json<{ jobId: string }>().jobId } })).resourceKeys.includes(`dir:${FOLDER}`));
  assert.equal(await claim(s), null);
  for (const spec of reading.slice(0, 2)) await complete(s, spec, "Reviewed.\n```findings\n```");
  assert.equal(await claim(s), null, "one reader still reads");
  await complete(s, reading[2]!, "Reviewed.\n```findings\n```");
  const testing = (await claim(s))!;
  assert.match(testing.instructions, /Run the suite\./);
  assert.equal(await claim(s), null, "the lead's turn waits for the tester");
  await complete(s, testing, "Suite passed.");
  const next = (await claim(s))!;
  assert.match(next.instructions, /Also log each retry\./);
  await complete(s, next, "Noted.");
  // Then the wake with the round's reports.
  const woken = (await claim(s))!;
  assert.match(woken.instructions, /your team finished round 1/);
  await complete(s, woken, "Read the reports.");

  // A reader lets an older queued change go first, so readers that keep coming never hold back a fix round.
  const again = await lead(s, "Check it once more.");
  const a = await tool(s, again, "ensemble_delegate", { role: "reviewer", task: "Review A." });
  const fix = await tool(s, again, "ensemble_delegate", { role: "tester", task: "Fix the flaky test." });
  const b = await tool(s, again, "ensemble_delegate", { role: "reviewer", task: "Review B." });
  await complete(s, again, "Delegated.");
  const first2 = (await claim(s))!;
  assert.match(first2.instructions, /Review A\./);
  assert.equal(await claim(s), null, "the fix waits for the reader at work, and the later reader for the fix");
  await complete(s, first2, "Reviewed.");
  const fixing = (await claim(s))!;
  assert.match(fixing.instructions, /Fix the flaky test\./);
  assert.equal(await claim(s), null);
  await complete(s, fixing, "Fixed.");
  assert.match((await claim(s))!.instructions, /Review B\./);
  assert.ok(a.id && fix.id && b.id);
});

test("trashing a lead's thread by any path takes its roles' threads and stops them, and the stop sticks", async () => {
  const { trashTasks } = await import("../services/records.js");
  const { afterThreadDeleted } = await import("./team-run.js");
  const s = await setup();
  const first = await lead(s);
  const child = await tool(s, first, "ensemble_delegate", { role: "tester", task: "Test it.", isolation: "worktree" });
  await db.$transaction((tx) => trashTasks(tx, s.user.id, [s.thread.id], "agent"));
  assert.ok((await db.task.findUniqueOrThrow({ where: { id: child.id as string } })).deletedAt, "the batch delete takes the child");
  await afterThreadDeleted(h.app, s.user.id, s.thread.id);
  assert.equal((await db.workspaceJob.findFirstOrThrow({ where: { taskId: child.id as string } })).status, "cancelled");
  assert.equal(await db.workspaceEvent.count({ where: { kind: "team_stop", job: { taskId: s.thread.id } } }), 1);
});

test("stops win their races: a step after Stop team, a stop as a step is made, a wake already queued", async () => {
  const { setBetweenCheckAndMakeForTests } = await import("./team-run.js");
  const s = await setup();
  const stopTeam = () => s.user.inject({ method: "POST", url: `/api/agent/threads/${s.thread.id}/team/stop` });
  // Stop team while the lead still works: nothing more starts from that turn.
  const first = await lead(s);
  assert.deepEqual((await stopTeam()).json(), { stopped: 0 });
  assert.match(String((await tool(s, first, "ensemble_delegate", { role: "tester", task: "Test it." })).error), /stopped the team after this turn began/);
  assert.equal(await db.task.count({ where: { parentTaskId: s.thread.id } }), 0);
  await complete(s, first, "Told the person.");

  // A stop that lands between the check and the run being made: the run is withdrawn before any computer takes it.
  const second = await lead(s, "Try again.");
  setBetweenCheckAndMakeForTests(async () => {
    await stopTeam();
  });
  try {
    assert.match(String((await tool(s, second, "ensemble_delegate", { role: "tester", task: "Test it." })).error), /stopped the team after this turn began/);
  } finally {
    setBetweenCheckAndMakeForTests(null);
  }
  assert.deepEqual((await db.workspaceJob.findMany({ where: { task: { parentTaskId: s.thread.id } } })).map((row) => row.status), ["cancelled"]);
  await complete(s, second, "Stopped.");
  assert.equal(await claim(s), null, "nothing of it is left to run");

  // A follow-up raced by a stop is withdrawn the same way.
  const third = await lead(s, "Once more.");
  const step = await tool(s, third, "ensemble_delegate", { role: "tester", task: "Test it.", isolation: "worktree" });
  await complete(s, third, "Delegated.");
  await complete(s, (await claim(s))!, "Tested.");
  // A wake queued before Stop team stops with the roles: it would hand the stopped work out again.
  const [wake] = await wakes(s);
  assert.equal(wake!.status, "queued");
  assert.deepEqual((await stopTeam()).json(), { stopped: 1 });
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: wake!.id } })).status, "cancelled");
  const fourth = await lead(s, "Fix what the tester found.");
  setBetweenCheckAndMakeForTests(async () => {
    await stopTeam();
  });
  try {
    assert.match(String((await tool(s, fourth, "ensemble_message_role", { id: step.id, message: "Fix it." })).error), /stopped the team after this turn began/);
  } finally {
    setBetweenCheckAndMakeForTests(null);
  }
  const follow = await db.workspaceJob.findFirstOrThrow({ where: { taskId: step.id as string }, orderBy: { createdAt: "desc" } });
  assert.equal(follow.status, "cancelled");
});

test("at most 12 steps since the person's message, even when the lead asks for them all at once", async () => {
  const s = await setup();
  const first = await lead(s);
  const answers = await Promise.all(Array.from({ length: 15 }, (_, index) => tool(s, first, "ensemble_delegate", { role: "tester", task: `Check ${index}.`, isolation: "worktree" })));
  assert.equal(answers.filter((row) => !row.error).length, 12);
  assert.equal(await db.task.count({ where: { parentTaskId: s.thread.id } }), 12);
});

test("a role's worktree on a paired computer: kept while its lead hands out steps, and made again from its branch for a later turn", async () => {
  const { execFileSync } = await import("node:child_process");
  const { existsSync, mkdirSync, rmSync, writeFileSync, realpathSync } = await import("node:fs");
  const { basename, join } = await import("node:path");
  const { randomUUID } = await import("node:crypto");
  const { workspaceRoot } = await import("../workspace/guard.js");
  const { prepareWorktree } = await import("../workspace/worktrees.js");
  const { leadTurnWorktrees } = await import("./team-worktrees.js");
  const { teamWorktree } = await import("../remote/accept.js");
  const { env } = await import("../config.js");
  const user = await h.asUser();
  const workspace = await workspaceRoot();
  // The lead's folder, one Code may use on that computer (inside its workspace).
  const repo = join(workspace, "team-test-repos", randomUUID().slice(0, 8));
  mkdirSync(repo, { recursive: true });
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=T", ...args], { cwd });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "api.ts"), "export const x = 1;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "first");
  const real = realpathSync(repo);
  const role = { worktree: { name: `team-${randomUUID().slice(0, 8)}-${randomUUID().slice(0, 8)}`, branch: `team/builder-${randomUUID().slice(0, 8)}`, source: real } } as never;
  const made = await prepareWorktree({ userId: env.ENSEMBLE_DEV_USER_ID, folder: real, workspace, spec: { name: (role as { worktree: { name: string } }).worktree.name, branch: (role as { worktree: { branch: string } }).worktree.branch } });
  try {
    writeFileSync(join(made.path, "retry.ts"), "export const retries = 3;\n");
    git(made.path, "add", ".");
    git(made.path, "commit", "-q", "-m", "retries");
    git(real, "merge", "-q", (role as { worktree: { branch: string } }).worktree.branch);
    // The lead's turn that sent the builder a follow-up ends: the worktree stays, as that follow-up is on its way from the web.
    const thread = await db.task.create({ data: { userId: user.id, title: "Retries", owner: "agent", status: "todo", sourceRef: "code:paired-test", createdBy: "me" } });
    const leadJob = await db.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "succeeded", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", externalRoot: made.path, context: { chat: true, surface: "code" } } });
    await db.workspaceEvent.create({ data: { jobId: leadJob.id, kind: "team_step", data: { tool: "ensemble_message_role" } } });
    assert.equal(await leadTurnWorktrees(db, user.id, leadJob.id), null);
    assert.ok(existsSync(made.path));
    const again = () => teamWorktree(db, { assign: { continueFromJobId: randomUUID() } } as never, role);
    const state = (rows: Array<{ name: string; state: string }> | null) => (rows ?? []).filter((row) => row.name === basename(made.path)).map((row) => row.state);
    // Stop team after that step: no follow-up is on its way, so the turn's end removes it after all.
    await db.workspaceEvent.create({ data: { jobId: leadJob.id, kind: "team_stop", data: { reason: "team" } } });
    assert.deepEqual(state(await leadTurnWorktrees(db, user.id, leadJob.id)), ["removed"]);
    await again();
    // A step after the stop holds it again, unless that turn itself was stopped (stopping a lead stops its team).
    const stopped = await db.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "cancelled", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", context: { chat: true, surface: "code" } } });
    await db.workspaceEvent.create({ data: { jobId: stopped.id, kind: "team_step", data: { tool: "ensemble_delegate" } } });
    assert.equal(await leadTurnWorktrees(db, user.id, stopped.id), null);
    assert.deepEqual(state(await leadTurnWorktrees(db, user.id, stopped.id, { stopped: true })), ["removed"]);
    await again();
    // A turn of the thread with its team off removes it: its message stopped the roles and hands out no step.
    const { teamOffWorktrees } = await import("./team-worktrees.js");
    const other = await db.task.create({ data: { userId: user.id, title: "No team here", owner: "agent", status: "todo", sourceRef: "code:paired-test-2", createdBy: "me" } });
    const plain = await db.workspaceJob.create({ data: { userId: user.id, taskId: other.id, kind: "code", status: "succeeded", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", context: { chat: true, surface: "code" } } });
    assert.equal(await teamOffWorktrees(db, user.id, plain), null, "a thread that never led a team looks at none");
    await db.workspaceJob.update({ where: { id: leadJob.id }, data: { context: { chat: true, surface: "code", teamRoles: { lead: null, roles: [] } } } });
    const off = await db.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "succeeded", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", context: { chat: true, surface: "code" } } });
    assert.deepEqual(state(await teamOffWorktrees(db, user.id, off)), ["removed"]);
    await again();
    // A turn that handed out nothing removes it, its branch merged.
    const quiet = await db.workspaceJob.create({ data: { userId: user.id, taskId: thread.id, kind: "code", status: "succeeded", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli", context: { chat: true, surface: "code" } } });
    const removed = (await leadTurnWorktrees(db, user.id, quiet.id)) ?? [];
    assert.deepEqual(removed.filter((row) => row.name === basename(made.path)).map((row) => row.state), ["removed"]);
    assert.equal(existsSync(made.path), false);
    // The follow-up reaches the computer: its worktree is made again from its branch, with the work merged before.
    const gitDir = await teamWorktree(db, { assign: { continueFromJobId: randomUUID() } } as never, role);
    assert.equal(gitDir, join(real, ".git"));
    assert.equal(existsSync(join(made.path, "retry.ts")), true);
    // A folder Code may not use there is never one it is made from.
    git(made.path, "checkout", "-q", "--detach");
    execFileSync("git", ["worktree", "remove", "--force", made.path], { cwd: real });
    await assert.rejects(teamWorktree(db, { assign: { continueFromJobId: randomUUID() } } as never, { worktree: { ...(role as { worktree: object }).worktree, source: "/etc" } } as never), /does not know the folder/);
  } finally {
    if (existsSync(made.path)) execFileSync("git", ["worktree", "remove", "--force", made.path], { cwd: real });
    rmSync(real, { recursive: true, force: true });
  }
});

test("a reader steered ahead of its session's older change starts first, then the change: claims never wait in a circle", async () => {
  const { claimQueuedJob } = await import("../workspace/queue-policy.js");
  const user = await h.asUser();
  await saveSettings(db, user.id, { orchestration: { maxConcurrentJobs: 8 } });
  const run = { userId: user.id, kind: "code", executionMode: "native", model: "gpt-6.1-terra", provider: "copilot-cli" };
  /** A session that ran once, in the folder. */
  const session = async (title: string) => {
    const task = await db.task.create({ data: { userId: user.id, title, owner: "agent", status: "todo", createdBy: "me" } });
    const root = await db.workspaceJob.create({ data: { ...run, taskId: task.id, status: "succeeded", resourceKeys: [`dir:${FOLDER}`], claimedAt: new Date(), finishedAt: new Date() } });
    return { task, root };
  };
  const queued = (of: { task: { id: string }; root: { id: string } }, reads: boolean, position: number) =>
    db.workspaceJob.create({ data: { ...run, taskId: of.task.id, status: "queued", continueFromJobId: of.root.id, resourceKeys: [reads ? `read:${FOLDER}` : `dir:${FOLDER}`], accessMode: reads ? "review" : "read-write", queuePosition: position } });
  const take = (id: string) => claimQueuedJob(db, id, { status: "claimed", claimedAt: new Date() });
  const end = (id: string) => db.workspaceJob.update({ where: { id }, data: { status: "succeeded", finishedAt: new Date() } });

  // One session: the person put a newer read-only message before its older change (Node's steer and reorder do this).
  const one = await session("One session");
  const change = await queued(one, false, 2);
  const reader = await queued(one, true, 1);
  assert.equal(await take(change.id), false, "the change waits for the reader its session puts first");
  assert.equal(await take(reader.id), true, "the reader does not wait for the change behind it");
  await end(reader.id);
  assert.equal(await take(change.id), true);
  await end(change.id);

  // Two sessions, each with a reader steered ahead of its own older change: the oldest change's session goes first.
  const a = await session("Session A");
  const b = await session("Session B");
  const changeA = await queued(a, false, 2);
  const changeB = await queued(b, false, 2);
  const readerB = await queued(b, true, 1);
  const readerA = await queued(a, true, 1);
  assert.equal(await take(readerB.id), false, "B's reader waits for A's older change");
  assert.equal(await take(changeB.id), false, "B's change waits for B's reader");
  assert.equal(await take(changeA.id), false, "A's change waits for A's reader");
  assert.equal(await take(readerA.id), true, "A's reader stands at its change's place, before B's change");
  await end(readerA.id);
  assert.equal(await take(changeA.id), true);
  assert.equal(await take(readerB.id), false, "B's reader waits while A's change works in the folder");
  await end(changeA.id);
  assert.equal(await take(readerB.id), true);
  await end(readerB.id);
  assert.equal(await take(changeB.id), true);
  await end(changeB.id);
});

test("a role whose agent is out of usage runs its step on the backup the person set, says so, and never swaps without one", async () => {
  const resetsAt = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const limited = (scope?: string): SubscriptionAgent[] => [{ ...AGENTS[0]!, limits: [{ id: "weekly", label: "weekly limit", usedPercent: 100, resetsAt, ...(scope ? { scope } : {}) }], limitsAt: new Date().toISOString() }, AGENTS[1]!];
  const s = await setup({ ...CAPS, agents: limited("MAI") });
  await db.agentRole.update({ where: { id: s.roles.builder.id }, data: { backupAgent: "copilot-cli", backupModel: "gpt-6.1-terra", backupEffort: "high" } });
  // The reviewer on the used-up model with no backup: it runs (and fails) there, never on a model the person did not pick.
  await db.agentRole.update({ where: { id: s.roles.reviewer.id }, data: { model: "mai-code-2" } });
  const first = await lead(s);
  const roles = (await db.workspaceJob.findUniqueOrThrow({ where: { id: first.id } })).context as { teamRoles: { roles: Array<{ name: string; backup: unknown }> } };
  assert.deepEqual(roles.teamRoles.roles[0]!.backup, { agent: "copilot-cli", model: "gpt-6.1-terra", effort: "high" });

  const built = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add a retry wrapper.", isolation: "worktree" });
  assert.match(String(built.backup), /^Copilot is out of its plan's usage on Studio: its weekly limit is used up until .* This step runs on Builder's backup, Copilot · gpt-6\.1-terra · high effort\.$/);
  const job = await db.workspaceJob.findFirstOrThrow({ where: { taskId: built.id as string } });
  assert.deepEqual([job.provider, job.model, job.reasoningEffort], ["copilot-cli", "gpt-6.1-terra", "high"]);
  assert.equal((job.context as { role: { backup: { reason: string } } }).role.backup.reason, built.backup);
  const reviewed = await tool(s, first, "ensemble_delegate", { role: "reviewer", task: "Review it.", isolation: "worktree" });
  assert.equal(reviewed.backup, undefined);
  assert.equal((await db.workspaceJob.findFirstOrThrow({ where: { taskId: reviewed.id as string } })).model, "mai-code-2");
  const view = await tool(s, first, "ensemble_team", {});
  assert.deepEqual((view.children as Array<{ role: string; backup?: string }>).map((child) => Boolean(child.backup)), [true, false]);
  const detail = (await s.user.inject({ method: "GET", url: `/api/agent/threads/${s.thread.id}` })).json<{ children: Array<{ backup: string | null }> }>();
  assert.deepEqual(detail.children.map((child) => Boolean(child.backup)), [true, false]);

  // The whole plan used up: the backup on the same agent is out too, and nothing starts.
  await db.device.update({ where: { id: s.device.id }, data: { capabilities: { ...CAPS, agents: limited() } as object } });
  const refused = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add another wrapper.", isolation: "worktree" });
  assert.match(String(refused.error), /Builder's backup is out of usage too/);
  assert.equal(await db.task.count({ where: { parentTaskId: s.thread.id } }), 2);
});

test("a run that ended on its plan's limit: the wake says so, a follow-up there is refused, and a new step runs on the backup", async () => {
  const s = await setup();
  await db.agentRole.update({ where: { id: s.roles.builder.id }, data: { backupAgent: "copilot-cli", backupModel: "gpt-6.1-terra" } });
  const first = await lead(s);
  const built = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add a retry wrapper." });
  assert.equal(built.backup, undefined, "its own agent has usage left");
  await complete(s, first, "Delegated the wrapper.");
  const child = (await claim(s))!;
  assert.equal(child.model, "mai-code-2");
  await complete(s, child, "Copilot stopped: You've hit your usage limit for MAI Code 2.", "failed");
  const [wake] = await wakes(s);
  assert.match(wake!.instructions, /Builder \(thread .*\): out of usage\.\nIts agent is out of its plan's usage\. Delegate the step again with ensemble_delegate: it runs on the role's backup, Copilot · gpt-6\.1-terra\./);

  const woken = (await claim(s))!;
  const followUp = await tool(s, woken, "ensemble_message_role", { id: built.id as string, message: "Try again." });
  assert.match(String(followUp.error), /its last run there ended on the plan's limit at .* Delegate a new step to Builder with ensemble_delegate instead/);
  const again = await tool(s, woken, "ensemble_delegate", { role: "builder", task: "Add a retry wrapper (the last try stopped on the usage limit)." });
  assert.match(String(again.backup), /its last run there ended on the plan's limit/);
  const backupJob = await db.workspaceJob.findFirstOrThrow({ where: { taskId: again.id as string } });
  assert.deepEqual([backupJob.provider, backupJob.model], ["copilot-cli", "gpt-6.1-terra"]);
  await complete(s, woken, "Delegated it again on the backup.");
  const onBackup = (await claim(s))!;
  await complete(s, onBackup, "Copilot stopped: You've hit your usage limit.", "failed");
  const later = await wakes(s);
  assert.match(later[1]!.instructions, /Copilot · gpt-6\.1-terra, its backup\): out of usage\.\nThis step ran on Builder's backup, which is out of its plan's usage too\./);
});
