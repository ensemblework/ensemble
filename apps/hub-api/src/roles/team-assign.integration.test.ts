/**
 * A board task assigned to a team (docs/16 §9 Team turns from an assignment), against the database, with a simulated
 * paired computer that claims runs and ends them through its own routes: Assign with the team on starts the lead's
 * thread linked to the task, in the task's folder, with the task as its first message's mention; the roles' runs nest
 * under the lead's turn; once the team settles its outcome moves the task (done, review, blocked, back to To do); and
 * every assignment a team cannot take is refused with the reason, leaving no thread behind.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { SubscriptionAgent } from "@ensemble/shared-types";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());
const db = h.prisma;
const { saveSettings } = await import("../lib/settings.js");
const { teamFolder, teamMessage, teamPlaceProblem, teamTaskState } = await import("./team-assign.js");
const { codeThreadRef } = await import("../lib/node-tasks.js");

const AGENTS: SubscriptionAgent[] = [{ id: "copilot-cli", via: "cli", version: "1.0.40", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra" }, { id: "mai-code-2", label: "MAI Code 2" }], checkedAt: new Date().toISOString() }];
const CAPS = { codeAgent: 2, team: 1, engines: ["copilot-cli", "codex", "claude-code"], agents: AGENTS };
const FOLDER = "/work/app";

type Spec = { id: string; leaseToken: string; instructions: string; provider: string; model: string; codeFolder?: string; chat?: boolean; surface?: string; team?: { roles?: { roles: unknown[] } }; packet?: { acceptance?: Array<{ text: string }>; skills?: Array<{ name: string }> } };

async function setup(capabilities: Record<string, unknown> = CAPS) {
  const user = await h.asUser();
  const token = await h.asToken(user, "device");
  const device = await db.device.create({ data: { userId: user.id, tokenId: token.id, name: "Studio", platform: "linux", appVersion: "0.9.16", lastSeenAt: new Date(), capabilities: capabilities as object } });
  const project = await db.project.create({ data: { userId: user.id, name: "App", createdBy: "me" } });
  await saveSettings(db, user.id, { orchestration: { maxConcurrentJobs: 8 }, code: { projects: [{ id: project.id, folder: FOLDER, deviceId: device.id }] } });
  const style = await db.skill.create({ data: { userId: user.id, slug: "api-style", name: "API style", description: "Use when changing the API client.", body: "Keep functions small.", provenance: "declared" } });
  const role = (slug: string, name: string, over: Record<string, unknown>) =>
    db.agentRole.create({ data: { userId: user.id, slug, name, summary: `${name} things.`, instructions: `${name} carefully.`, mode: "prefer", canEdit: true, ...over } });
  const orchestrator = await role("orchestrator", "Orchestrator", { leads: true, position: 0 });
  const builder = await role("builder", "Builder", { agent: "copilot-cli", model: "mai-code-2", effort: "medium", position: 1 });
  const team = { on: true, roleIds: [orchestrator.id, builder.id] };
  const task = await db.task.create({
    data: { userId: user.id, title: "Add retries to the API client", description: "Retry failed calls.\n\nDone when:\n- `npm test` passes", owner: "me", status: "todo", projectId: project.id, skillIds: [style.id] },
  });
  const assign = { taskId: task.id, engine: "copilot-cli", model: "gpt-6.1-terra", reasoningEffort: "medium", deviceId: device.id, mode: "review", markDone: true, team };
  return { user, token, device, project, task, team, assign, roles: { orchestrator, builder } };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function claim(s: Setup): Promise<Spec | null> {
  const response = await s.token.inject({ method: "POST", url: "/api/devices/self/claim", payload: {} });
  if (response.statusCode === 204) return null;
  assert.equal(response.statusCode, 200, response.body);
  return response.json<Spec>();
}

async function complete(s: Setup, spec: Spec, summary: string, outcome = "succeeded", results: Array<{ kind: string; url: string }> = []) {
  const done = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/complete`, payload: { leaseToken: spec.leaseToken, outcome, summary, results } });
  assert.equal(done.statusCode, 200, done.body);
}

async function tool(s: Setup, spec: Spec, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await s.token.inject({ method: "POST", url: `/api/devices/self/jobs/${spec.id}/team`, headers: { "x-ensemble-job-lease": spec.leaseToken }, payload: { name, args } });
  assert.equal(response.statusCode, 200, response.body);
  return JSON.parse(response.json<{ text: string }>().text) as Record<string, unknown>;
}

async function assignTeam(s: Setup, extra: Record<string, unknown> = {}): Promise<{ jobId: string; threadId: string }> {
  const sent = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.assign, ...extra } });
  assert.equal(sent.statusCode, 201, sent.body);
  return sent.json<{ jobId: string; threadId: string }>();
}

const taskTeamOf = async (s: Setup) => (await s.user.inject({ method: "GET", url: `/api/agent/jobs?taskId=${s.task.id}` })).json<{ jobs: unknown[]; team: { threadId: string; state: string; roles: { total: number; working: number; names: string[] }; lead: { id: string; summary: string | null }; results: Array<{ url: string }>; folder: string | null } | null }>();
const status = async (s: Setup) => (await db.task.findUniqueOrThrow({ where: { id: s.task.id } })).status;

test("assigning a task with a team starts the lead's thread linked to the task, in its project's folder", async () => {
  const s = await setup();
  const started = await assignTeam(s, { instructions: "Keep the old signature." });
  const thread = await db.task.findUniqueOrThrow({ where: { id: started.threadId } });
  assert.equal(thread.forTaskId, s.task.id);
  assert.equal(thread.sourceRef, codeThreadRef(s.device.id, FOLDER), "an Agents-tab thread of that folder on that computer");
  assert.equal(thread.projectId, s.project.id);
  assert.equal(thread.title, s.task.title);
  assert.equal(await db.workspaceJob.count({ where: { taskId: s.task.id } }), 0, "no run of the task alone");

  const job = await db.workspaceJob.findUniqueOrThrow({ where: { id: started.jobId } });
  assert.equal(job.taskId, thread.id);
  assert.deepEqual([job.provider, job.model, job.reasoningEffort, job.deviceId, job.accessMode, job.markDone], ["copilot-cli", "gpt-6.1-terra", "medium", s.device.id, "auto", false]);
  const context = job.context as { chat: boolean; surface: string; codeFolder: string; team: { on: boolean }; teamRoles: { lead: { name: string }; roles: Array<{ name: string }> }; teamTask: { id: string; markDone: boolean } };
  assert.deepEqual([context.chat, context.surface, context.codeFolder], [true, "code", FOLDER]);
  assert.equal(context.team.on, true);
  assert.equal(context.teamRoles.lead.name, "Orchestrator");
  assert.deepEqual(context.teamRoles.roles.map((role) => role.name), ["Builder"]);
  assert.deepEqual(context.teamTask, { id: s.task.id, markDone: true });
  assert.match(job.instructions, /^Do this task with your team\.\n\nKeep the old signature\./);
  assert.match(job.instructions, new RegExp(`ensemble://task/${s.task.id}`));
  assert.match(job.instructions, /Retry failed calls\./, "the task's own words come with the message");

  const task = await db.task.findUniqueOrThrow({ where: { id: s.task.id } });
  assert.deepEqual([task.owner, task.status], ["agent", "todo"]);
  assert.equal((await db.taskTransition.findFirstOrThrow({ where: { taskId: s.task.id }, orderBy: { at: "desc" } })).reason, "Assigned to a team");
  assert.equal((await taskTeamOf(s)).team?.state, "queued");

  // The computer takes it as a lead's turn: the team's roles, the task's acceptance and its linked skill.
  const spec = (await claim(s))!;
  assert.equal(spec.id, job.id);
  assert.deepEqual([spec.chat, spec.surface, spec.codeFolder], [true, "code", FOLDER]);
  assert.equal(spec.team?.roles?.roles.length, 1);
  assert.deepEqual(spec.packet?.acceptance?.map((row) => row.text), ["`npm test` passes"]);
  assert.deepEqual(spec.packet?.skills?.map((row) => row.name), ["API style"]);
  assert.equal(await status(s), "in_progress", "the task is in progress while its team works");
  const view = (await taskTeamOf(s)).team!;
  assert.deepEqual([view.threadId, view.state, view.lead.id, view.folder], [thread.id, "queued", job.id, FOLDER], "taken, not started yet");
});

test("the roles' runs nest under the lead's turn, and the task gets the lead's outcome once the team settles", async () => {
  const s = await setup();
  const started = await assignTeam(s);
  const first = (await claim(s))!;
  const built = await tool(s, first, "ensemble_delegate", { role: "builder", task: "Add retryWithBackoff to lib/api.ts.", title: "Retry wrapper" });
  await complete(s, first, "Handed the wrapper to the Builder.");
  assert.equal(await status(s), "in_progress", "the lead's delegating turn is not the outcome");
  assert.equal((await taskTeamOf(s)).team?.state, "working");

  const child = (await claim(s))!;
  const childJob = await db.workspaceJob.findUniqueOrThrow({ where: { id: child.id } });
  assert.equal(childJob.parentJobId, first.id, "a role's run names the lead's turn that sent it");
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: built.id as string } })).forTaskId, null, "only the lead's thread links to the task");
  const pr = { kind: "pr", url: "https://github.com/acme/app/pull/7" };
  await complete(s, child, "Added retryWithBackoff and two tests.", "succeeded", [pr]);
  assert.equal(await status(s), "in_progress", "the lead is woken with the report");

  const wake = (await claim(s))!;
  assert.match(wake.instructions, /your team finished round 1/);
  await complete(s, wake, "Done: retries with backoff in lib/api.ts, tests pass. PR #7.");
  assert.equal(await status(s), "done", "the lead's last turn succeeded and the assignment marks the task done");
  const transition = await db.taskTransition.findFirstOrThrow({ where: { taskId: s.task.id, toStatus: "done" } });
  assert.equal(transition.reason, "The team finished");
  const view = (await taskTeamOf(s)).team!;
  assert.deepEqual([view.state, view.lead.summary, view.roles.total, view.roles.names], ["done", "Done: retries with backoff in lib/api.ts, tests pass. PR #7.", 1, ["Builder"]]);
  assert.deepEqual(view.results.map((row) => row.url), [pr.url], "the pull request a role opened");

  // Runs: the role's run under the lead's turn that handed it out.
  const runs = (await s.user.inject({ method: "GET", url: "/api/runs?take=20" })).json<{ runs: Array<{ id: string; jobId: string | null; parentRunId: string | null; role: string | null; team: boolean }> }>().runs;
  const leadRun = runs.find((run) => run.jobId === first.id)!;
  const childRun = runs.find((run) => run.jobId === child.id)!;
  assert.equal(childRun.parentRunId, leadRun.id);
  assert.equal(childRun.role, "Builder");
  assert.equal(leadRun.team, true);
  // The queue's card names its lead's turn too.
  const card = (await s.user.inject({ method: "GET", url: `/api/agent/jobs/${child.id}` })).json<{ job: { parentJobId: string | null } }>().job;
  assert.equal(card.parentJobId, first.id);
  // Settling again moves nothing and says nothing twice.
  const { reportTeamTask } = await import("./team-assign.js");
  await reportTeamTask(db, s.user.id, started.threadId);
  assert.equal(await db.taskTransition.count({ where: { taskId: s.task.id, toStatus: "done" } }), 1);
});

test("without Mark done the task waits for review; a failed lead blocks it; a stopped team puts it back", async () => {
  const review = await setup();
  await assignTeam(review, { markDone: false });
  const turn = (await claim(review))!;
  await complete(review, turn, "Added the retries myself; nothing to hand off.");
  assert.equal(await status(review), "waiting_approval");
  const notices = await db.notification.findMany({ where: { userId: review.user.id } });
  assert.deepEqual(notices.map((row) => row.title), [`Ready for review: ${review.task.title}`], "the task notifies, the thread does not");

  const failing = await setup();
  await assignTeam(failing);
  const broken = (await claim(failing))!;
  await complete(failing, broken, "Copilot is not signed in.", "failed");
  const blocked = await db.task.findUniqueOrThrow({ where: { id: failing.task.id } });
  assert.equal(blocked.status, "blocked");
  assert.match(JSON.stringify(blocked.blockedQuestion), /Copilot is not signed in/);
  assert.equal((await taskTeamOf(failing)).team?.state, "failed");

  const stopping = await setup();
  const started = await assignTeam(stopping);
  const lead = (await claim(stopping))!;
  await tool(stopping, lead, "ensemble_delegate", { role: "builder", task: "Add the wrapper." });
  await complete(stopping, lead, "Handed it to the Builder.");
  assert.equal((await stopping.user.inject({ method: "POST", url: `/api/agent/threads/${started.threadId}/team/stop` })).statusCode, 200);
  assert.equal(await status(stopping), "todo", "the person stopped the team");
  assert.equal((await taskTeamOf(stopping)).team?.state, "stopped");
});

test("an assignment a team cannot take is refused with the reason, and leaves no thread", async () => {
  const s = await setup();
  const refused = async (extra: Record<string, unknown>, reason: RegExp, as = s.user) => {
    const sent = await as.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.assign, ...extra } });
    assert.equal(sent.statusCode, 403, sent.body);
    assert.match(sent.json<{ error: string }>().error, reason);
  };
  const loose = await db.task.create({ data: { userId: s.user.id, title: "No project", owner: "me", status: "todo" } });
  await refused({ taskId: loose.id }, /A team works in a folder/);
  await refused({ target: "cloud" }, /not in Copilot cloud agent|not in GitHub Copilot|A team works on your computer/);
  await refused({ engine: "ensemble", model: undefined }, /Ensemble's agent works alone/);
  await refused({ pullRequest: { base: "main", merge: "ask" }, delivery: "commit" }, /Ensemble opens no pull request for a team/);
  await refused({ repoUrl: "acme/app" }, /not in a fresh clone/);
  const older = await setup({ ...CAPS, team: 0 });
  const sent = await older.user.inject({ method: "POST", url: "/api/agent/assign", payload: older.assign });
  assert.equal(sent.statusCode, 403);
  assert.match(sent.json<{ error: string }>().error, /Ensemble on Studio is too old to work as a team/);
  assert.equal(await db.task.count({ where: { userId: { in: [s.user.id, older.user.id] }, forTaskId: { not: null } } }), 0, "nothing half made");

  // In a space shared with them, a member gets no team.
  const { runInScope } = await import("../sharing/context.js");
  const { createJob } = await import("../workspace/assign.js");
  const member = await h.asUser();
  await db.spaceMember.create({ data: { spaceId: s.user.id, accountId: member.id, role: "editor", addedBy: s.user.id } });
  await assert.rejects(
    runInScope({ spaceId: s.user.id, accountId: member.id, access: { kind: "member", role: "editor", ownerId: s.user.id } }, () => createJob(db, s.user.id, { ...(s.assign as object), instructions: "" } as never)),
    /A team works only in the space owner's own space/,
  );

  // A team with no role to hand work to is a run alone, on the task itself.
  const alone = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { ...s.assign, team: { on: true, roleIds: [s.roles.orchestrator.id] } } });
  assert.equal(alone.statusCode, 201, alone.body);
  assert.equal((await db.workspaceJob.findUniqueOrThrow({ where: { id: alone.json<{ jobId: string }>().jobId } })).taskId, s.task.id);
});

test("a run profile's saved folder and an explicit folder are the team's folder; the message and states read right", async () => {
  const s = await setup();
  const loose = await db.task.create({ data: { userId: s.user.id, title: "Tidy the README", owner: "me", status: "proposed" } });
  const started = await assignTeam(s, { taskId: loose.id, place: { kind: "folder", label: "docs", path: "/work/docs" } });
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: started.threadId } })).sourceRef, codeThreadRef(s.device.id, "/work/docs"));
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: loose.id } })).status, "todo", "a proposed task becomes To do as it is assigned");

  assert.equal(teamFolder({ folder: "/work/site", deviceId: "d" }, { projectId: null }, []), "/work/site");
  assert.equal(teamFolder({ folder: "site", deviceId: "d" }, { projectId: null }, []), null, "a shared folder's label alone is no path");
  assert.equal(teamFolder({ deviceId: "d" }, { projectId: "p" }, [{ id: "p", folder: "/work/p", deviceId: "other" }]), null, "another computer's project folder");
  assert.equal(teamFolder({ deviceId: "d" }, { projectId: "p" }, [{ id: "p", folder: "/work/p", deviceId: "d" }]), "/work/p");
  assert.equal(teamFolder({ folder: "/work/../etc" }, { projectId: null }, []), null);

  assert.equal(
    teamMessage({ id: "t1", title: "Fix (the) login; now" }, { instructions: "", branchMode: "new", branch: "fix/login" }),
    "Do this task with your team.\n\nWork on a new branch, fix/login.\n\n(Mentioned in Ensemble: @Fix  the  login  now [task] ensemble://task/t1)",
  );
  const base = { engine: "copilot-cli", cloud: false, member: false, computer: { name: "Studio", capabilities: CAPS }, local: false, folder: "/w", continues: false, pullRequest: false, repoUrl: false };
  assert.equal(teamPlaceProblem(base), null);
  assert.match(teamPlaceProblem({ ...base, continues: true })!, /does not continue an earlier task/);
  assert.match(teamPlaceProblem({ ...base, computer: null })!, /Pick one of your paired computers/);
  assert.equal(teamPlaceProblem({ ...base, computer: null, local: true }), null, "the desktop app runs a team on this computer");

  const none = { kind: "none" } as const;
  assert.equal(teamTaskState({ latest: { status: "queued", startedAt: null }, first: true, decision: none, delegated: false, asking: false }), "queued");
  assert.equal(teamTaskState({ latest: { status: "queued", startedAt: null }, first: false, decision: none, delegated: false, asking: false }), "working", "a wake waiting is the team at work");
  assert.equal(teamTaskState({ latest: { status: "succeeded", startedAt: new Date() }, first: true, decision: { kind: "wait", reason: "children" }, delegated: true, asking: true }), "needs_you");
  assert.equal(teamTaskState({ latest: { status: "succeeded", startedAt: new Date() }, first: false, decision: { kind: "cap", wakes: 30 }, delegated: true, asking: false }), "paused");
  assert.equal(teamTaskState({ latest: { status: "succeeded", startedAt: new Date() }, first: false, decision: none, delegated: true, asking: false }), "stopped");
  assert.equal(teamTaskState({ latest: { status: "interrupted", startedAt: new Date() }, first: false, decision: none, delegated: false, asking: false }), "failed");
});
