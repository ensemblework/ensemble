/**
 * Teams of roles at work (docs/16 §9 *Team turns*): the lead's run tools (`ensemble_delegate`,
 * `ensemble_message_role`, `ensemble_team`), answered where the account's records are (Ensemble on the web for a
 * paired computer's run, relayed under the job's lease; this Ensemble for its own), the wake of the lead when its
 * roles have all finished (`settleTeam`, called wherever a run ends), stopping a team, and what the Agents tab
 * reads about one (`teamView`). The decisions themselves are pure (roles/orchestration.ts).
 *
 * A role's step is a child Code thread: an internal task with `parentTaskId` = the lead's thread, in the same
 * place (computer and folder, or its own git worktree of that folder), whose turns carry `context.role` and run on
 * the role's agent, model and effort (the lead's when the role names none), never in a broader mode than the
 * lead's. Children get no team (depth 1). The server only creates these rows; the computer runs them.
 */
import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { Prisma, type PrismaClient, type WorkspaceJob } from "@prisma/client";
import { parseSubscriptionAgents, threadTitle, type CodeEngine, type SubscriptionAgent } from "@ensemble/shared-types";
import { jobToolsOff } from "../assistant/tool-policy.js";
import { deviceEngines } from "../devices/labels.js";
import { appendLedger } from "../lib/ledger.js";
import { sseHub } from "../lib/sse.js";
import { jobOrigin } from "../remote/origin.js";
import { Assign, createJob, type AssignInput } from "../workspace/assign.js";
import { profileInstructionsOf } from "../workspace/code-turn.js";
import { GuardError, workspaceRoot } from "../workspace/guard.js";
import { repeatAssignment } from "../workspace/repeat.js";
import { OUTSIDE_TOOL, RUN_RULE_SOURCE } from "../workspace/tools.js";
import { codeTurnOf, outsideAccessOf } from "../workspace/trust.js";
import { prepareWorktree } from "../workspace/worktrees.js";
import { jobTeam } from "./team.js";
import {
  bareTitle,
  childRoleOf,
  childState,
  childTitle,
  DelegateInput,
  findRole,
  inputProblem,
  isLive,
  isTeamLeadTurn,
  MAX_RUNNING_CHILDREN,
  MAX_WAKES,
  MessageRoleInput,
  modelId,
  parseFindings,
  reportText,
  roleTargetProblem,
  runOutcome,
  runsOnLabel,
  TeamInput,
  TeamPlan,
  teamSnapshotOf,
  teamWakeOf,
  wakeDecision,
  wakeMessage,
  wakesSincePerson,
  type ChildRole,
  type ChildState,
  type Finding,
  type PlanStep,
  type TeamRole,
  type TeamSnapshot,
} from "./orchestration.js";

export const TEAM_TOOLS = ["ensemble_delegate", "ensemble_message_role", "ensemble_team"] as const;
export type TeamToolName = (typeof TEAM_TOOLS)[number];
export const isTeamTool = (name: string): name is TeamToolName => (TEAM_TOOLS as readonly string[]).includes(name);

/** The lead's plan as `ensemble_team {plan}` last kept it: an event on the lead's run. */
export const TEAM_PLAN_EVENT = "team_plan";

type Db = PrismaClient;

const text = (value: unknown) => JSON.stringify(value, null, 2);
const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const firstName = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] || "the person";

/** The agents this computer has signed in, for a role's check in a run of this Ensemble's own; tests set them. */
let agentsHere: (() => Promise<SubscriptionAgent[]>) | null = null;
export function setTeamAgentsForTests(agents: SubscriptionAgent[] | null): void {
  agentsHere = agents ? async () => agents : null;
}

async function localAgents(): Promise<SubscriptionAgent[]> {
  if (agentsHere) return agentsHere();
  const { cachedAgents, detectAgents } = await import("../subscriptions/detect.js");
  return cachedAgents() ?? (await detectAgents().catch(() => []));
}

/**
 * Where a lead thread works: its computer and the folder its first turn opened (by its path on a paired computer,
 * `context.codeFolder`; its folder here, `externalRoot`), followed back through the turns it continues.
 */
export async function threadFolder(prisma: Db, job: Pick<WorkspaceJob, "id" | "userId" | "deviceId" | "externalRoot" | "context" | "continueFromJobId">): Promise<string | null> {
  let row: Pick<WorkspaceJob, "deviceId" | "externalRoot" | "context" | "continueFromJobId"> | null = job;
  for (let hops = 0; row && hops < 80; hops += 1) {
    const folder = row.deviceId ? codeTurnOf(row.context)?.codeFolder : row.externalRoot;
    if (folder) return folder;
    row = row.continueFromJobId ? await prisma.workspaceJob.findFirst({ where: { id: row.continueFromJobId, userId: job.userId }, select: { deviceId: true, externalRoot: true, context: true, continueFromJobId: true } }) : null;
  }
  return null;
}

/** Why a role cannot run where the lead's thread is, or null when it can. */
async function placeProblem(prisma: Db, lead: WorkspaceJob, role: TeamRole): Promise<string | null> {
  if (!role.agent) return null;
  if (lead.deviceId) {
    const device = await prisma.device.findFirst({ where: { id: lead.deviceId, revokedAt: null }, select: { name: true, capabilities: true } });
    if (!device) return "The thread's computer is no longer paired, so no role can start there.";
    const caps = (device.capabilities ?? {}) as { agents?: unknown };
    return roleTargetProblem({ role, agents: parseSubscriptionAgents(caps.agents), engines: deviceEngines(device.capabilities), computer: device.name });
  }
  return roleTargetProblem({ role, agents: await localAgents(), computer: "this computer" });
}

/** The child's first turn: the role's agent, model and effort (the lead's when it names none) in the lead's place and mode. */
function childAssign(lead: WorkspaceJob, role: TeamRole, input: { taskId: string; folder: string; instructions: string }): AssignInput {
  const own = Boolean(role.agent);
  const engine = (role.agent ?? lead.provider) as CodeEngine;
  const model = own ? modelId(role.model) : modelId(lead.model);
  const effort = own ? role.effort : lead.reasoningEffort;
  const context = (lead.context ?? {}) as { secrets?: unknown; contextTier?: unknown; fast?: unknown };
  const readOnly = !role.canEdit || lead.accessMode === "review";
  return Assign.parse({
    taskId: input.taskId,
    kind: "code",
    chat: true,
    surface: "code",
    engine,
    ...(model ? { model } : {}),
    ...(effort && effort !== "default" ? { reasoningEffort: effort } : {}),
    ...(!own && context.contextTier === "long_context" ? { contextTier: "long_context" } : {}),
    ...(!own && context.fast === true ? { fast: true } : {}),
    instructions: input.instructions,
    ...(lead.deviceId ? { deviceId: lead.deviceId } : {}),
    folder: input.folder,
    branchMode: "as-is",
    markDone: false,
    // Never broader than the lead's: its mode, its git limit, its sandbox and network; a role that may not change files reads only.
    mode: lead.unattended ? "unattended" : lead.accessMode === "auto" ? "review" : "ask",
    accessMode: readOnly ? "review" : "read-write",
    delivery: readOnly ? "local" : lead.delivery,
    askBeforePublish: lead.askBeforePublish,
    useCredentials: lead.useCredentials && !readOnly,
    sandbox: lead.executionMode === "sandbox",
    network: lead.networkAccess,
    ...(outsideAccessOf(lead.context) ? { outsideAccess: outsideAccessOf(lead.context)! } : {}),
    ...(lead.maxMinutes ? { maxMinutes: lead.maxMinutes } : {}),
    ...(lead.maxTurns ? { maxTurns: lead.maxTurns } : {}),
    maxToolCalls: lead.maxToolCalls,
    ...(jobToolsOff(lead.context).length ? { toolsOff: jobToolsOff(lead.context) } : {}),
    ...(Array.isArray(context.secrets) ? { secrets: context.secrets } : {}),
    ...(profileInstructionsOf(lead.context) ? { profileInstructions: profileInstructionsOf(lead.context)! } : {}),
  });
}

/** The next turn of a thread: its last turn's agent, model, place and mode, continuing its session, with a new message. */
function nextTurn(last: WorkspaceJob, instructions: string): AssignInput {
  const context = (last.context ?? {}) as { secrets?: unknown };
  const again = repeatAssignment({ ...last, instructions: "" });
  return Assign.parse({
    ...again,
    chat: true,
    surface: "code",
    continueFromJobId: last.id,
    instructions,
    markDone: false,
    branchMode: "as-is",
    branch: undefined,
    pullRequest: undefined,
    ...(Array.isArray(context.secrets) ? { secrets: context.secrets } : {}),
    ...(profileInstructionsOf(last.context) ? { profileInstructions: profileInstructionsOf(last.context)! } : {}),
  });
}

/** Children of a lead at work or waiting to start (queued, claimed, running, waiting for the person or stopping). */
async function runningChildren(prisma: Db, userId: string, leadTaskId: string): Promise<number> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId, deletedAt: null }, select: { id: true } });
  if (!children.length) return 0;
  const live = await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: children.map((row) => row.id) }, status: { in: ["queued", "claimed", "running", "waiting_approval", "stopping"] } }, select: { taskId: true } });
  return new Set(live.map((row) => row.taskId)).size;
}

const failure = (error: unknown) => (error instanceof GuardError || error instanceof Error ? error.message : String(error));

async function delegate(prisma: Db, lead: WorkspaceJob, snapshot: TeamSnapshot, input: DelegateInput): Promise<Record<string, unknown>> {
  const role = findRole(snapshot.roles, input.role);
  if (!role) return { error: `No role “${input.role}” in this team. Its roles: ${snapshot.roles.map((one) => `${one.name} (${one.slug})`).join(", ")}.` };
  if (lead.runnerAccountId) return { error: "A team works only in the person's own space. Do this step yourself." };
  if (lead.cancelRequestedAt) return { error: "The person stopped this turn, so nothing more starts from it." };
  const leadTask = await prisma.task.findFirst({ where: { id: lead.taskId, userId: lead.userId, deletedAt: null }, select: { id: true, sourceRef: true } });
  if (!leadTask) return { error: "This thread is gone." };
  const folder = await threadFolder(prisma, lead);
  if (!folder) return { error: "A team works in the thread's folder, and this thread has none. Do the step yourself, or ask the person to open the thread in a folder." };
  const problem = await placeProblem(prisma, lead, role);
  if (problem) return { error: problem };
  const taskId = randomUUID();
  const worktree = input.isolation === "worktree" ? { name: `team-${lead.taskId.slice(0, 8)}-${taskId.slice(0, 8)}`, branch: `team/${role.slug.slice(0, 40)}-${taskId.slice(0, 8)}` } : null;
  let place = folder;
  let gitDir: string | null = null;
  if (worktree && !lead.deviceId) {
    // On this computer the worktree is made now; a paired computer makes it as it takes the run (remote/accept.ts).
    try {
      const made = await prepareWorktree({ userId: lead.userId, folder, workspace: await workspaceRoot(), spec: worktree });
      place = made.path;
      gitDir = made.gitDir;
    } catch (error) {
      return { error: `No worktree could be made of the folder: ${failure(error)} Delegate with isolation "shared", or do the step yourself.` };
    }
  }
  const title = (input.title?.trim() || threadTitle(input.task) || role.name).slice(0, 160);
  await prisma.task.create({ data: { id: taskId, userId: lead.userId, title: childTitle(role.name, title), owner: "agent", status: "todo", sourceKind: "other", sourceRef: leadTask.sourceRef, createdBy: "agent", parentTaskId: leadTask.id } });
  const childRole: ChildRole = { id: role.id, slug: role.slug, name: role.name, summary: role.summary, instructions: role.instructions, canEdit: role.canEdit, skills: role.skills, leadTaskId: leadTask.id, isolation: input.isolation, worktree };
  const before = await runningChildren(prisma, lead.userId, leadTask.id);
  let jobId: string;
  try {
    const created = await createJob(prisma, lead.userId, childAssign(lead, role, { taskId, folder: place, instructions: input.task }), { parentJobId: lead.id, actor: "agent", context: { role: childRole, teamStep: true } as Prisma.InputJsonValue });
    if (!created) throw new Error("The role's thread could not be made.");
    jobId = created.jobId;
  } catch (error) {
    await prisma.task.delete({ where: { id: taskId } }).catch(() => undefined);
    return { error: failure(error) };
  }
  // Its commits land in the repository's own git folder, which every worktree shares.
  if (gitDir) await prisma.decisionRule.create({ data: { userId: lead.userId, source: RUN_RULE_SOURCE, toolName: OUTSIDE_TOOL, pattern: gitDir, decision: "allow", sessionId: jobId } });
  await appendLedger({ userId: lead.userId, actor: "agent", action: "code.team_delegate", taskId, payload: { lead: leadTask.id, leadJobId: lead.id, jobId, role: role.id, isolation: input.isolation } });
  sseHub.publish(lead.userId, { event: "task", data: { id: taskId, action: "create" } });
  return {
    id: taskId,
    role: role.name,
    status: before >= MAX_RUNNING_CHILDREN ? "waiting" : "queued",
    ...(worktree ? { branch: worktree.branch } : {}),
    next: before >= MAX_RUNNING_CHILDREN ? `It starts when one of the ${MAX_RUNNING_CHILDREN} roles at work finishes. End your turn: Ensemble wakes you with the reports.` : "End your turn when you have delegated what can start now: Ensemble wakes you with the reports. Do not poll.",
  };
}

async function messageRole(prisma: Db, lead: WorkspaceJob, input: { id: string; message: string }): Promise<Record<string, unknown>> {
  if (lead.cancelRequestedAt) return { error: "The person stopped this turn, so nothing more starts from it." };
  const child = await prisma.task.findFirst({ where: { id: input.id, userId: lead.userId, parentTaskId: lead.taskId, deletedAt: null }, select: { id: true } });
  if (!child) return { error: "That is not one of your team's threads. ensemble_team lists them." };
  const last = await prisma.workspaceJob.findFirst({ where: { taskId: child.id, userId: lead.userId }, orderBy: { createdAt: "desc" } });
  const role = childRoleOf(last?.context);
  if (!last || !role) return { error: "That thread has no turn to continue." };
  let jobId: string;
  try {
    const created = await createJob(prisma, lead.userId, nextTurn(last, input.message), { parentJobId: lead.id, actor: "agent", context: { role, teamStep: true } as Prisma.InputJsonValue });
    if (!created) throw new Error("That thread is gone.");
    jobId = created.jobId;
  } catch (error) {
    return { error: failure(error) };
  }
  await appendLedger({ userId: lead.userId, actor: "agent", action: "code.team_message", taskId: child.id, payload: { lead: lead.taskId, leadJobId: lead.id, jobId } });
  return { id: child.id, role: role.name, status: isLive(last.status) ? "queued after its current turn" : "queued", next: "End your turn: Ensemble wakes you with the report." };
}

/**
 * The answer to one of the lead's run tools, as text for its agent, for the lead's job where the account's records
 * are. A turn that does not lead a team (a child, a turn with the team off) is refused.
 */
export async function answerTeamTool(prisma: Db, lead: WorkspaceJob, name: TeamToolName, args: Record<string, unknown>): Promise<string> {
  const snapshot = isTeamLeadTurn(lead.context) ? teamSnapshotOf(lead.context) : null;
  if (!snapshot) return text({ error: "Only a thread's lead with its team on hands work to roles. Do the work yourself." });
  if (name === "ensemble_delegate") {
    const parsed = DelegateInput.safeParse(args);
    return text(parsed.success ? await delegate(prisma, lead, snapshot, parsed.data) : { error: inputProblem(parsed.error) });
  }
  if (name === "ensemble_message_role") {
    const parsed = MessageRoleInput.safeParse(args);
    return text(parsed.success ? await messageRole(prisma, lead, parsed.data) : { error: inputProblem(parsed.error) });
  }
  const parsed = TeamInput.safeParse(args);
  if (!parsed.success) return text({ error: inputProblem(parsed.error) });
  if (parsed.data.plan) {
    await prisma.workspaceEvent.create({ data: { jobId: lead.id, kind: TEAM_PLAN_EVENT, data: { steps: parsed.data.plan } as Prisma.InputJsonValue } });
    sseHub.publish(lead.userId, { event: "workspace", data: { id: lead.id } });
  }
  const view = await teamView(prisma, lead.userId, lead.taskId);
  return text({
    roles: snapshot.roles.map((role) => ({ role: role.name, slug: role.slug, mode: role.mode })),
    children: (view?.children ?? []).map((child) => ({ id: child.id, role: child.role.name, runsOn: runsOnLabel(child.agent, child.model), state: child.state, lastLine: child.lastLine, question: child.question, round: child.round, report: child.report ? clip(child.report, 1500) : null })),
    ...(parsed.data.plan ? { plan: "kept" } : {}),
  });
}

/** The lead's thread a run belongs to: its own (a lead's turn) or its parent (a child's turn); null outside a team. */
async function leadThreadOf(prisma: Db, job: Pick<WorkspaceJob, "taskId" | "userId" | "context">): Promise<string | null> {
  const task = await prisma.task.findFirst({ where: { id: job.taskId, userId: job.userId }, select: { id: true, parentTaskId: true } });
  if (!task) return null;
  if (task.parentTaskId) return task.parentTaskId;
  return teamSnapshotOf(job.context) || teamWakeOf(job.context) ? task.id : null;
}

/**
 * After a run ended (any way: done, failed, stopped, interrupted): wakes its team's lead when that was the last of
 * its roles at work and the lead is not at work itself (`wakeDecision`), with one turn carrying each role's report
 * since the last wake. Idempotent: the wake's operation id is made of the reports it carries, so a retry, a second
 * caller or the scheduler's sweep makes no second one. A run this computer took from the web is the web's to settle.
 */
export async function settleTeam(prisma: Db, jobId: string): Promise<void> {
  const job = await prisma.workspaceJob.findUnique({ where: { id: jobId }, select: { taskId: true, userId: true, context: true } });
  if (!job || jobOrigin(job.context) === "web") return;
  // Only a team's runs carry their part: a lead's resolved roles, a wake's reports or a role.
  if (!teamSnapshotOf(job.context) && !teamWakeOf(job.context) && !childRoleOf(job.context)) return;
  const lead = await leadThreadOf(prisma, job);
  if (lead) await wakeLead(prisma, job.userId, lead);
}

async function wakeLead(prisma: Db, userId: string, leadTaskId: string): Promise<void> {
  const leadTask = await prisma.task.findFirst({ where: { id: leadTaskId, userId, deletedAt: null }, select: { id: true, title: true } });
  if (!leadTask) return;
  const turns = await prisma.workspaceJob.findMany({ where: { userId, taskId: leadTaskId }, orderBy: { createdAt: "asc" }, take: 400 });
  const childTasks = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId, deletedAt: null }, select: { id: true, title: true }, orderBy: { createdAt: "asc" } });
  const runs = childTasks.length ? await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: childTasks.map((row) => row.id) } }, orderBy: { createdAt: "asc" } }) : [];
  const decision = wakeDecision({
    turns: turns.map((turn) => ({ id: turn.id, status: turn.status, wake: teamWakeOf(turn.context) })),
    children: childTasks.map((child) => ({ taskId: child.id, runs: runs.filter((run) => run.taskId === child.id).map((run) => ({ id: run.id, status: run.status })) })),
  });
  if (decision.kind === "wait" || decision.kind === "none") return;
  const last = turns.at(-1)!;
  const lastPerson = [...turns].reverse().find((turn) => !teamWakeOf(turn.context)) ?? turns[0]!;
  const url = `/code?view=agent&thread=${encodeURIComponent(leadTaskId)}`;
  const subject = `team:${leadTaskId}`;
  if (decision.kind === "cap") {
    const told = await prisma.notification.findFirst({ where: { userId, subject, createdAt: { gte: lastPerson.createdAt } }, select: { id: true } });
    if (!told) {
      await prisma.notification.create({ data: { userId, kind: "agent", title: `Team paused: ${leadTask.title}`.slice(0, 200), body: `Ensemble woke the lead ${decision.wakes} times since your last message. Read the roles' reports, then message the lead to go on.`, url, subject } });
      sseHub.publish(userId, { event: "notification", data: { subject } });
    }
    return;
  }
  // The team the round ran with; a team the person turned off since wakes no one.
  const snapshot = teamSnapshotOf(last.context);
  if (!snapshot || childRoleOf(last.context)) return;
  const owner = firstName((await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name);
  const byId = new Map(runs.map((run) => [run.id, run]));
  const entries = decision.reports.map((report) => {
    const run = byId.get(report.jobId)!;
    const role = childRoleOf(run.context);
    const body = reportText(run);
    return { taskId: report.taskId, role: role?.name ?? "A role", runsOn: runsOnLabel(run.provider, run.model), outcome: runOutcome(run), text: body, findings: parseFindings(body) };
  });
  const covers = decision.reports.flatMap((report) => report.covers).sort();
  const operationId = `team-wake:${leadTaskId}:${createHash("sha256").update(covers.join(",")).digest("hex").slice(0, 32)}`;
  try {
    const created = await createJob(prisma, userId, { ...nextTurn(last, wakeMessage({ owner, round: decision.round, entries })), ...(jobTeam(last.context) ? { team: jobTeam(last.context)! } : {}) }, {
      operationId,
      actor: "system",
      context: { teamRoles: snapshot, teamWake: { reports: covers, round: decision.round } } as Prisma.InputJsonValue,
    });
    if (created) await appendLedger({ userId, actor: "system", action: "code.team_wake", taskId: leadTaskId, payload: { jobId: created.jobId, round: decision.round, reports: covers.length } });
  } catch (error) {
    // Another caller woke it first with the same reports.
    if ((error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") || /unique constraint|operation_id/i.test(failure(error))) return;
    await appendLedger({ userId, actor: "system", action: "code.team_wake_failed", taskId: leadTaskId, payload: { error: failure(error).slice(0, 500) } });
    await prisma.notification.create({ data: { userId, kind: "agent", title: `Team finished, the lead did not start: ${leadTask.title}`.slice(0, 200), body: failure(error).slice(0, 300), url, subject } });
  }
}

/**
 * Leads with a child run that ended in the last two hours, settled again: a wake missed because this Ensemble
 * restarted between a run's end and its wake is made now (`settleTeam` is idempotent). The scheduler runs it,
 * over the child threads of the last week (`Task.parentTaskId` is indexed).
 */
export async function sweepTeams(prisma: Db, now = new Date()): Promise<void> {
  const children = await prisma.task.findMany({ where: { parentTaskId: { not: null }, deletedAt: null, createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, select: { id: true, userId: true, parentTaskId: true }, take: 2000 });
  if (!children.length) return;
  const ended = await prisma.workspaceJob.findMany({
    where: { userId: { in: [...new Set(children.map((row) => row.userId))] }, taskId: { in: children.map((row) => row.id) }, finishedAt: { gte: new Date(now.getTime() - 2 * 3600_000) } },
    select: { taskId: true },
  });
  const ids = new Set(ended.map((row) => row.taskId));
  const leads = new Map(children.filter((row) => ids.has(row.id)).map((row) => [`${row.userId}:${row.parentTaskId}`, { userId: row.userId, lead: row.parentTaskId! }]));
  for (const { userId, lead } of leads.values()) await wakeLead(prisma, userId, lead).catch(() => undefined);
}

/** The live runs of a lead thread's children: what "Stop team" and stopping the lead stop. */
export async function liveChildRuns(prisma: Db, userId: string, leadTaskId: string): Promise<string[]> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId }, select: { id: true } });
  if (!children.length) return [];
  const live = await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: children.map((row) => row.id) }, status: { in: ["queued", "claimed", "running", "waiting_approval"] } }, select: { id: true } });
  return live.map((row) => row.id);
}

/** Stops a lead thread's children (not the lead); the number of runs asked to stop. */
export async function stopTeam(app: FastifyInstance, userId: string, leadTaskId: string): Promise<number> {
  const { stopJob } = await import("../workspace/worker.js");
  const ids = await liveChildRuns(app.prisma, userId, leadTaskId);
  for (const id of ids) await stopJob(app, userId, id);
  return ids.length;
}

export type TeamChild = {
  /** The child thread's id (its task). */
  id: string;
  title: string;
  role: { id: string; name: string };
  agent: string | null;
  model: string | null;
  state: ChildState;
  lastLine: string | null;
  needsYou: boolean;
  question: string | null;
  /** Its turns so far: the first step is round 1, each follow-up from the lead one more. */
  round: number;
  isolation: "shared" | "worktree";
  branch: string | null;
  report: string | null;
  jobId: string | null;
  updatedAt: string;
};

export type TeamReport = { childId: string; jobId: string; role: string; agent: string | null; model: string | null; round: number; outcome: string; text: string; findings: Finding[]; at: string };

export type TeamView = {
  children: TeamChild[];
  plan: PlanStep[] | null;
  reports: TeamReport[];
  /** Ensemble's wakes of the lead since the person's last message, and the cap. */
  wakes: { count: number; max: number };
};

const lineOf = (value: string | null | undefined) => value?.split("\n").map((line) => line.trim()).find(Boolean) ?? null;

/**
 * What the Agents tab shows of a lead thread's team: its children, the lead's plan and the roles' reports, newest
 * first; null for a thread that never led one. `runs`: the thread's own runs, oldest first, when the caller has them.
 */
export async function teamView(prisma: Db, userId: string, taskId: string, runs?: ReadonlyArray<{ id: string; context: unknown }>): Promise<TeamView | null> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: taskId, deletedAt: null }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, title: true, updatedAt: true } });
  const leadRuns = runs ?? (await prisma.workspaceJob.findMany({ where: { userId, taskId }, orderBy: { createdAt: "asc" }, take: 400, select: { id: true, context: true } }));
  const led = leadRuns.some((run) => teamSnapshotOf(run.context));
  if (!children.length && !led) return null;
  const planEvent = led ? await prisma.workspaceEvent.findFirst({ where: { jobId: { in: leadRuns.map((run) => run.id) }, kind: TEAM_PLAN_EVENT }, orderBy: { sequence: "desc" } }) : null;
  const plan = TeamPlan.safeParse((planEvent?.data as { steps?: unknown } | null)?.steps);
  const wakes = { count: wakesSincePerson(leadRuns.map((run) => Boolean(teamWakeOf(run.context)))), max: MAX_WAKES };
  const childRuns = children.length
    ? await prisma.workspaceJob.findMany({
        where: { userId, taskId: { in: children.map((row) => row.id) } },
        orderBy: { createdAt: "asc" },
        select: { id: true, taskId: true, status: true, provider: true, model: true, progress: true, summary: true, error: true, report: true, startedAt: true, createdAt: true, finishedAt: true, context: true },
      })
    : [];
  const asks = childRuns.length ? await prisma.agentDecision.findMany({ where: { userId, status: "pending", sessionId: { in: childRuns.map((run) => run.id) }, expiresAt: { gt: new Date() } }, orderBy: { requestedAt: "asc" }, select: { sessionId: true, title: true, detail: true } }) : [];
  const askOf = new Map<string, string>();
  for (const ask of asks) {
    const detail = (ask.detail ?? {}) as { question?: unknown; questions?: Array<{ question?: unknown }> };
    const question = typeof detail.question === "string" ? detail.question : typeof detail.questions?.[0]?.question === "string" ? detail.questions[0].question : ask.title;
    if (ask.sessionId && !askOf.has(ask.sessionId)) askOf.set(ask.sessionId, String(question).slice(0, 300));
  }
  const reports: TeamReport[] = [];
  const out = children.map((child) => {
    const own = childRuns.filter((run) => run.taskId === child.id);
    const last = own.at(-1) ?? null;
    const role = childRoleOf(last?.context) ?? childRoleOf(own[0]?.context);
    const question = last ? (askOf.get(last.id) ?? null) : null;
    const state = childState(last, Boolean(question));
    own.forEach((run, index) => {
      if (isLive(run.status)) return;
      const body = reportText(run);
      reports.push({ childId: child.id, jobId: run.id, role: role?.name ?? "Role", agent: run.provider, model: modelId(run.model), round: index + 1, outcome: runOutcome(run), text: clip(body, 6000), findings: parseFindings(body), at: (run.finishedAt ?? run.createdAt).toISOString() });
    });
    const lastLine = !last ? null : state === "running" ? (last.progress ?? null) : state === "queued" ? "Queued" : state === "stopped" ? "Stopped" : state === "failed" ? `Failed: ${lineOf(last.error) ?? "no reason given"}` : state === "needs_you" ? (question ? `Asks: ${question}` : "Needs you") : lineOf(last.summary);
    const done = last && !isLive(last.status) ? reportText(last) : null;
    return {
      id: child.id,
      title: role ? bareTitle(role.name, child.title) : child.title,
      role: { id: role?.id ?? "", name: role?.name ?? "Role" },
      agent: last?.provider ?? null,
      model: modelId(last?.model),
      state,
      lastLine: lastLine ? clip(lastLine, 300) : null,
      needsYou: state === "needs_you",
      question,
      round: own.length,
      isolation: role?.isolation ?? "shared",
      branch: role?.worktree?.branch ?? null,
      report: done,
      jobId: last?.id ?? null,
      updatedAt: new Date(Math.max(child.updatedAt.getTime(), ...(last ? [(last.finishedAt ?? last.startedAt ?? last.createdAt).getTime()] : []))).toISOString(),
    };
  });
  reports.sort((a, b) => b.at.localeCompare(a.at));
  return { children: out, plan: plan.success ? plan.data : null, reports: reports.slice(0, 60), wakes };
}
