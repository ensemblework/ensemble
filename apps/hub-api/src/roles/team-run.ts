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
import { Prisma, type AgentDecision, type PrismaClient, type WorkspaceJob } from "@prisma/client";
import { ENGINE_LABELS, parseSubscriptionAgents, planLimitText, threadTitle, usedUpWindow, type CodeEngine, type SubscriptionAgent } from "@ensemble/shared-types";
import { jobToolsOff } from "../assistant/tool-policy.js";
import { deviceEngines } from "../devices/labels.js";
import { publishDevice } from "../devices/publish.js";
import { closedRefusal, decideOnce, decisionBus, publicDecision } from "../lib/decisions.js";
import { appendLedger } from "../lib/ledger.js";
import { sseHub } from "../lib/sse.js";
import { jobOrigin } from "../remote/origin.js";
import { Assign, createJob, type AssignInput } from "../workspace/assign.js";
import { profileInstructionsOf } from "../workspace/code-turn.js";
import { GuardError, workspaceRoot } from "../workspace/guard.js";
import { repeatAssignment } from "../workspace/repeat.js";
import { OUTSIDE_TOOL, RUN_RULE_SOURCE } from "../workspace/tools.js";
import { codeTurnOf, outsideAccessOf, type OutsideAccess } from "../workspace/trust.js";
import { prepareWorktree } from "../workspace/worktrees.js";
import { cloudRequestOf } from "../cloud/request.js";
import { jobTeam, roleRunsOn } from "./team.js";
import { cleanTeamWorktrees, TEAM_STOP_EVENT, TEAM_WORKTREES_EVENT, type TeamWorktreeState } from "./team-worktrees.js";
import {
  AnswerRoleInput,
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
  MAX_STEPS_PER_MESSAGE,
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
  teamSpecOf,
  teamStepOf,
  teamWakeOf,
  WAITING_MAX,
  wakeDecision,
  wakeMessage,
  wakesSincePerson,
  type AnswerSource,
  type ChildRole,
  type ChildState,
  type Finding,
  type PlanStep,
  type TeamRole,
  type TeamSnapshot,
  type TeamSpec,
  type TeamWaiting,
  type TeamWake,
} from "./orchestration.js";

export const TEAM_TOOLS = ["ensemble_delegate", "ensemble_message_role", "ensemble_team", "ensemble_answer_role"] as const;
export type TeamToolName = (typeof TEAM_TOOLS)[number];
export const isTeamTool = (name: string): name is TeamToolName => (TEAM_TOOLS as readonly string[]).includes(name);

/** The lead's plan as `ensemble_team {plan}` last kept it: an event on the lead's run. */
export const TEAM_PLAN_EVENT = "team_plan";
/** A wake that could not be made, by its operation id: an event on the lead's latest run, for the notice and the retry. */
export const WAKE_FAILED_EVENT = "team_wake_failed";
/** The lead's turns read for a wake or the Team panel: the latest ones. */
const TURN_WINDOW = 400;
/** The children's runs read for a wake or the Team panel: the latest ones. */
const RUN_WINDOW = 2000;
/** The person's row lock is held only for a few reads and one write; a step waits its turn for it rather than fail. */
const LOCK_WAIT = { maxWait: 15_000, timeout: 20_000 };
/** A wake that failed is tried again only after this long. */
const WAKE_RETRY_MS = 30 * 60_000;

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

/**
 * Why a role (or the lead's own role, for the agent it names) cannot run on that computer, or null when it can: a paired
 * computer (`deviceId`) by the agents it reported, else this computer's Ensemble by the agents signed in here.
 */
export async function targetProblem(prisma: Db, deviceId: string | null, role: Pick<TeamRole, "name" | "agent" | "model" | "effort">): Promise<string | null> {
  if (!role.agent) return null;
  if (deviceId) {
    const device = await prisma.device.findFirst({ where: { id: deviceId, revokedAt: null }, select: { name: true, capabilities: true } });
    if (!device) return "The thread's computer is no longer paired, so no role can start there.";
    const caps = (device.capabilities ?? {}) as { agents?: unknown };
    return roleTargetProblem({ role, agents: parseSubscriptionAgents(caps.agents), engines: deviceEngines(device.capabilities), computer: device.name });
  }
  return roleTargetProblem({ role, agents: await localAgents(), computer: "this computer" });
}

/** A run of an agent that ended on its plan's limit counts as that agent out of usage there for this long. */
export const LIMIT_EVIDENCE_MS = 5 * 3_600_000;

/** A time as the lead and the team strip read it: "2026-12-16 15:00 UTC". */
const clock = (at: string | Date) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/**
 * Why an agent is out of its plan's usage on that computer now, in one sentence, or null when nothing says so: a usage
 * window at its limit as the computer last read it (`usedUpWindow`), else its latest run there in the last five hours
 * that ended on the plan's limit (`planLimitText`) with no run after it that finished.
 */
export async function outOfUsage(prisma: Db, userId: string, deviceId: string | null, agent: string, model: string | null, now = Date.now()): Promise<string | null> {
  const label = ENGINE_LABELS[agent as CodeEngine] ?? agent;
  let agents: SubscriptionAgent[] = [];
  let computer = "this computer";
  if (deviceId) {
    const device = await prisma.device.findFirst({ where: { id: deviceId, revokedAt: null }, select: { name: true, capabilities: true } });
    agents = parseSubscriptionAgents(((device?.capabilities ?? {}) as { agents?: unknown }).agents);
    computer = device?.name ?? "that computer";
  } else {
    agents = await localAgents().catch(() => []);
  }
  const window = usedUpWindow(agents.find((one) => one.id === agent), modelId(model), now);
  if (window) return `${label} is out of its plan's usage on ${computer}: its ${window.label} is used up${window.resetsAt ? ` until ${clock(window.resetsAt)}` : ""}.`;
  // The latest run of that agent there (of that model, when one is named: a backup on another model of the same agent
  // is the person's way round a limit of one model).
  const named = modelId(model);
  const recent = await prisma.workspaceJob.findMany({
    where: { userId, deviceId, provider: agent, status: { in: ["succeeded", "failed", "blocked"] }, finishedAt: { gte: new Date(now - LIMIT_EVIDENCE_MS) } },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    select: { status: true, error: true, finishedAt: true, model: true },
    take: 20,
  });
  const last = recent.find((run) => !named || modelId(run.model) === named);
  if (last && last.status !== "succeeded" && planLimitText(last.error)) return `${label} is out of its plan's usage on ${computer}: its last run there ended on the plan's limit at ${clock(last.finishedAt!)}.`;
  return null;
}

/**
 * The role a step runs as: the role itself, or, when it has a backup and its own agent (the lead's, for a role with
 * none) is out of usage there, the role on its backup with the reason, which the lead, the step's thread and the team
 * strip all show. Never a swap the person did not set: a role with no backup runs (or fails) on its own agent.
 */
export async function roleForStep(prisma: Db, lead: Pick<WorkspaceJob, "userId" | "deviceId" | "provider" | "model">, role: TeamRole): Promise<{ role: TeamRole; backup: string | null } | { error: string }> {
  const agent = role.agent ?? lead.provider;
  if (!role.backup || !agent) return { role, backup: null };
  const out = await outOfUsage(prisma, lead.userId, lead.deviceId, agent, role.agent ? role.model : lead.model);
  if (!out) return { role, backup: null };
  const backup: TeamRole = { ...role, agent: role.backup.agent, model: role.backup.model, effort: role.backup.effort };
  const problem = await targetProblem(prisma, lead.deviceId, backup);
  if (problem) return { error: `${out} ${role.name}'s backup cannot run there either: ${problem}` };
  if (role.backup.agent !== agent || modelId(role.backup.model) !== modelId(role.agent ? role.model : lead.model)) {
    const backupOut = await outOfUsage(prisma, lead.userId, lead.deviceId, role.backup.agent, role.backup.model);
    if (backupOut) return { error: `${out} ${role.name}'s backup is out of usage too: ${backupOut} Do the step yourself, or tell the person the team waits for a plan to start over.` };
  }
  return { role: backup, backup: `${out} This step runs on ${role.name}'s backup, ${roleRunsOn(role.backup)}.` };
}

const MODE_RANK = { ask: 0, review: 1, unattended: 2 } as const;
const DELIVERY_RANK = { local: 0, commit: 1, push: 2 } as const;
const OUTSIDE_RANK: Record<OutsideAccess, number> = { none: 0, read: 1, "read-write": 2 };
type Mode = keyof typeof MODE_RANK;
const narrower = <T extends string>(rank: Record<T, number>, a: T, b: T): T => (rank[a] <= rank[b] ? a : b);
const lower = (a: number | null | undefined, b: number | null | undefined) => (a && b ? Math.min(a, b) : (a ?? b ?? undefined));

/** The lead's turn as a child's ceiling: its mode, file access, internet, git limit, sandbox, apps, secrets, limits and place. */
export type LeadLimits = Pick<WorkspaceJob, "unattended" | "accessMode" | "networkAccess" | "delivery" | "askBeforePublish" | "useCredentials" | "executionMode" | "maxMinutes" | "maxTurns" | "maxToolCalls" | "context">;

const leadMode = (lead: Pick<WorkspaceJob, "unattended" | "accessMode">): Mode => (lead.unattended ? "unattended" : lead.accessMode === "auto" ? "review" : "ask");

/**
 * A child's turn no broader than the lead's turn that sends it, field by field: the narrower mode, read only when the
 * role may not change files or either is read only, the internet and the person's git sign-in only when both have
 * them, the narrower git limit, asking before publishing and the sandbox when either has them, every app either has
 * off, only the secrets both may use (none listed when the lead lists none), the narrower outside-folder access, the
 * lower limits, and the agent's own cloud only when the lead is there. Every turn Ensemble starts in a child
 * (`ensemble_delegate`, `ensemble_message_role`) goes through it, against the lead's turn as it is now.
 */
export function clampToLead(assign: AssignInput, lead: LeadLimits, role: { canEdit: boolean }): AssignInput {
  const childMode: Mode = assign.mode ?? (assign.unattended ? "unattended" : "ask");
  const readOnly = !role.canEdit || lead.accessMode === "review" || assign.accessMode === "review";
  const context = (lead.context ?? {}) as { secrets?: unknown };
  const leadSecrets = Array.isArray(context.secrets) ? context.secrets.filter((name): name is string => typeof name === "string") : null;
  // A lead without a list of its own (the computer's setting decides) leaves the child none either, never an older, broader one.
  const secrets = leadSecrets ? (assign.secrets ? assign.secrets.filter((name) => leadSecrets.includes(name)) : leadSecrets) : undefined;
  const leadOutside = outsideAccessOf(lead.context);
  const outside = leadOutside && assign.outsideAccess ? narrower(OUTSIDE_RANK, leadOutside, assign.outsideAccess) : (leadOutside ?? assign.outsideAccess);
  const toolsOff = [...new Set([...(assign.toolsOff ?? []), ...jobToolsOff(lead.context)])];
  return Assign.parse({
    ...assign,
    mode: narrower(MODE_RANK, childMode, leadMode(lead)),
    unattended: false,
    accessMode: readOnly ? "review" : "read-write",
    delivery: readOnly ? "local" : narrower(DELIVERY_RANK, assign.delivery, lead.delivery as keyof typeof DELIVERY_RANK),
    askBeforePublish: assign.askBeforePublish || lead.askBeforePublish,
    useCredentials: assign.useCredentials && lead.useCredentials && !readOnly,
    network: (assign.network ?? lead.networkAccess) && lead.networkAccess,
    sandbox: lead.executionMode === "sandbox" ? true : assign.sandbox,
    ...(outside ? { outsideAccess: outside } : {}),
    ...(lower(assign.maxMinutes, lead.maxMinutes) ? { maxMinutes: lower(assign.maxMinutes, lead.maxMinutes) } : {}),
    ...(lower(assign.maxTurns, lead.maxTurns) ? { maxTurns: lower(assign.maxTurns, lead.maxTurns) } : {}),
    maxToolCalls: lower(assign.maxToolCalls, lead.maxToolCalls) ?? lead.maxToolCalls,
    ...(toolsOff.length ? { toolsOff } : {}),
    secrets,
    // Only a lead in the agent's own cloud may have a role there: anywhere else the role works on the computer, under its judge.
    ...(cloudRequestOf(lead.context) ? {} : { target: undefined, cloud: undefined }),
  });
}

/** The child's first turn: the role's agent, model and effort (the lead's when it names none) in the lead's place, clamped to the lead. */
function childAssign(lead: WorkspaceJob, role: TeamRole, input: { taskId: string; folder: string; instructions: string }): AssignInput {
  const own = Boolean(role.agent);
  const engine = (role.agent ?? lead.provider) as CodeEngine;
  const model = own ? modelId(role.model) : modelId(lead.model);
  const effort = own ? role.effort : lead.reasoningEffort;
  const context = (lead.context ?? {}) as { contextTier?: unknown; fast?: unknown };
  const base = Assign.parse({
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
    delivery: lead.delivery,
    mode: leadMode(lead),
    ...(profileInstructionsOf(lead.context) ? { profileInstructions: profileInstructionsOf(lead.context)! } : {}),
  });
  return clampToLead(base, lead, role);
}

/** The next turn of a child thread: its session goes on, with the lead's message, clamped to the lead's turn as it is now. */
function nextChildTurn(last: WorkspaceJob, lead: WorkspaceJob, role: { canEdit: boolean }, instructions: string): AssignInput {
  return clampToLead(nextTurn(last, instructions), lead, role);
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

/** A lead thread's turn as a wake, the cap and the Team panel read it: whether it led the team, and the reports it carried. */
type Turn = { id: string; status: string; createdAt: Date; wake: TeamWake | null; team: boolean };

/**
 * The lead thread's latest turns, oldest first, and whether older ones were left out. Only the two facts of each turn's
 * context a wake needs are read (its `teamWake`, whether it has `teamRoles`), never the whole of it: a lead's context holds
 * its team's roles, and the scheduler's sweep reads these every minute.
 */
export async function latestTurns(prisma: Db | Prisma.TransactionClient, userId: string, taskId: string): Promise<{ turns: Turn[]; truncated: boolean }> {
  const rows = await prisma.$queryRaw<Array<{ id: string; status: string; created_at: Date; wake: unknown; team: boolean | null }>>`
    SELECT id, status::text AS status, created_at, context->'teamWake' AS wake,
      COALESCE(jsonb_typeof(context->'teamRoles'->'roles') = 'array' AND jsonb_array_length(context->'teamRoles'->'roles') > 0, false) AS team
    FROM workspace_jobs WHERE user_id = ${userId} AND task_id = ${taskId}
    ORDER BY created_at DESC, id DESC LIMIT ${TURN_WINDOW}`;
  const turns = rows.reverse().map((row) => ({ id: row.id, status: row.status, createdAt: new Date(row.created_at), wake: teamWakeOf({ teamWake: row.wake }), team: row.team === true }));
  return { turns, truncated: rows.length === TURN_WINDOW };
}

/** The person's stops of a lead's team, from its turns' events. */
export async function teamStops(prisma: Db, turnIds: readonly string[]): Promise<Date[]> {
  if (!turnIds.length) return [];
  const rows = await prisma.workspaceEvent.findMany({ where: { jobId: { in: [...turnIds] }, kind: TEAM_STOP_EVENT }, select: { createdAt: true } });
  return rows.map((row) => row.createdAt);
}

/**
 * The person stopped the team's work (`reason`: Stop team, the lead stopped, its thread deleted): kept on the lead's
 * latest turn, so every role's run made before it is closed and no later wake carries it (`teamClosedAt`).
 */
export async function recordTeamStop(prisma: Db, userId: string, leadTaskId: string, reason: "team" | "lead" | "deleted"): Promise<void> {
  // Under the person's row lock, as a step is handed out (`underStepLock`): that step sees this stop, or was made before it.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const latest = await tx.workspaceJob.findFirst({ where: { userId, taskId: leadTaskId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } });
    if (latest) await tx.workspaceEvent.create({ data: { jobId: latest.id, kind: TEAM_STOP_EVENT, data: { reason } } });
  }, LOCK_WAIT);
}

/**
 * Why nothing more starts from a lead's turn, or null: the turn was stopped, or the person stopped the team after the turn
 * began (Stop team, the lead stopped, its thread deleted). Read again under the step lock and once the step is made.
 */
async function stoppedSince(db: Db | Prisma.TransactionClient, lead: Pick<WorkspaceJob, "id" | "userId" | "taskId" | "createdAt">): Promise<string | null> {
  const now = await db.workspaceJob.findUnique({ where: { id: lead.id }, select: { cancelRequestedAt: true } });
  if (!now || now.cancelRequestedAt) return "The person stopped this turn, so nothing more starts from it.";
  const { turns } = await latestTurns(db, lead.userId, lead.taskId);
  const stop = await db.workspaceEvent.findFirst({ where: { jobId: { in: turns.map((turn) => turn.id) }, kind: TEAM_STOP_EVENT, createdAt: { gt: lead.createdAt } }, select: { id: true } });
  return stop ? "The person stopped the team after this turn began, so no step starts from it. Tell them where the work stands and end your turn." : null;
}

/**
 * A step handed out under the person's row lock (as `claimQueuedJob` and `recordTeamStop` take it): refused when the lead
 * is stopped (`stoppedSince`) or, for a new step, when it already handed out the most since the person's last message;
 * else `make` runs inside it. The refusal, or null.
 */
async function underStepLock(prisma: Db, lead: WorkspaceJob, options: { cap: boolean }, make: (tx: Prisma.TransactionClient) => Promise<void> = async () => undefined): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${lead.userId} FOR UPDATE`;
    const stopped = await stoppedSince(tx, lead);
    if (stopped) return stopped;
    if (options.cap) {
      // At most so many steps since the person's last message, so a lead cannot fan out without end.
      const { turns } = await latestTurns(tx, lead.userId, lead.taskId);
      const since = [...turns].reverse().find((turn) => !turn.wake)?.createdAt ?? null;
      const steps = await tx.task.count({ where: { userId: lead.userId, parentTaskId: lead.taskId, ...(since ? { createdAt: { gte: since } } : {}) } });
      if (steps >= MAX_STEPS_PER_MESSAGE) return `You have handed out ${steps} steps since the person's last message, the most a team takes. Finish with what the roles reported, or send a follow-up to one of their threads with ensemble_message_role.`;
    }
    await make(tx);
    return null;
  }, LOCK_WAIT);
}

/** Runs between a step's check under the lock and its run being made; tests put a stop there. */
let betweenCheckAndMake: (() => Promise<void>) | null = null;
export function setBetweenCheckAndMakeForTests(work: (() => Promise<void>) | null): void {
  betweenCheckAndMake = work;
}

/** A step just made after all: the person stopped the team as it was handed out. Its run is stopped before it starts, or as soon as it can be. */
async function withdrawStep(prisma: Db, userId: string, jobId: string, stop?: StopRun): Promise<void> {
  if (stop) {
    await stop(userId, jobId);
    return;
  }
  const cancelled = await prisma.workspaceJob.updateMany({ where: { id: jobId, status: "queued" }, data: { status: "cancelled", finishedAt: new Date(), error: "The person stopped the team as this step was handed out.", progress: "Cancelled" } });
  if (!cancelled.count) await prisma.workspaceJob.updateMany({ where: { id: jobId, status: { in: ["claimed", "running", "waiting_approval"] } }, data: { cancelRequestedAt: new Date(), progress: "Cancel requested" } });
}

/** Stops one run as the person's Stop does (workspace/worker.ts `stopJob`), where the caller can. */
export type StopRun = (userId: string, jobId: string) => Promise<unknown>;

/** Children of a lead at work or waiting to start (queued, claimed, running, waiting for the person or stopping). */
async function runningChildren(prisma: Db, userId: string, leadTaskId: string): Promise<number> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId, deletedAt: null }, select: { id: true } });
  if (!children.length) return 0;
  const live = await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: children.map((row) => row.id) }, status: { in: ["queued", "claimed", "running", "waiting_approval", "stopping"] } }, select: { taskId: true } });
  return new Set(live.map((row) => row.taskId)).size;
}

const failure = (error: unknown) => (error instanceof GuardError || error instanceof Error ? error.message : String(error));

async function delegate(prisma: Db, lead: WorkspaceJob, snapshot: TeamSnapshot, input: DelegateInput, stop?: StopRun): Promise<Record<string, unknown>> {
  const found = findRole(snapshot.roles, input.role);
  if (!found) return { error: `No role “${input.role}” in this team. Its roles: ${snapshot.roles.map((one) => `${one.name} (${one.slug})`).join(", ")}.` };
  if (lead.runnerAccountId) return { error: "A team works only in the person's own space. Do this step yourself." };
  if (lead.cancelRequestedAt) return { error: "The person stopped this turn, so nothing more starts from it." };
  const leadTask = await prisma.task.findFirst({ where: { id: lead.taskId, userId: lead.userId, deletedAt: null }, select: { id: true, sourceRef: true } });
  if (!leadTask) return { error: "This thread is gone." };
  const folder = await threadFolder(prisma, lead);
  if (!folder) return { error: "A team works in the thread's folder, and this thread has none. Do the step yourself, or ask the person to open the thread in a folder." };
  const problem = await targetProblem(prisma, lead.deviceId, found);
  if (problem) return { error: problem };
  // The role's own agent out of usage: its backup, when the person set one, and said so.
  const picked = await roleForStep(prisma, lead, found);
  if ("error" in picked) return { error: picked.error };
  const { role } = picked;
  const taskId = randomUUID();
  const probe = childAssign(lead, role, { taskId, folder, instructions: input.task });
  // A read-only role reads the shared folder; a worktree is for a role that commits its work on its branch.
  const readOnly = probe.accessMode === "review";
  if (input.isolation === "worktree" && !readOnly && probe.delivery === "local") return { error: 'A role in its own worktree commits its work on its branch, and this thread allows no commits (its git limit is "local"). Delegate with isolation "shared", or ask the person to allow commits.' };
  const isolation = readOnly ? "shared" : input.isolation;
  const worktree = isolation === "worktree" ? { name: `team-${lead.taskId.slice(0, 8)}-${taskId.slice(0, 8)}`, branch: `team/${role.slug.slice(0, 40)}-${taskId.slice(0, 8)}`, source: folder } : null;
  const title = (input.title?.trim() || threadTitle(input.task) || role.name).slice(0, 160);
  // The stop check, the cap and the child's thread together, under the person's row lock.
  const refused = await underStepLock(prisma, lead, { cap: true }, async (tx) => {
    await tx.task.create({ data: { id: taskId, userId: lead.userId, title: childTitle(role.name, title), owner: "agent", status: "todo", sourceKind: "other", sourceRef: leadTask.sourceRef, createdBy: "agent", parentTaskId: leadTask.id } });
  });
  if (refused) return { error: refused };
  await betweenCheckAndMake?.();
  let place = folder;
  let gitDir: string | null = null;
  if (worktree && !lead.deviceId) {
    // On this computer the worktree is made now; a paired computer makes it as it takes the run (remote/accept.ts).
    try {
      const made = await prepareWorktree({ userId: lead.userId, folder, workspace: await workspaceRoot(), spec: worktree });
      place = made.path;
      gitDir = made.gitDir;
    } catch (error) {
      await prisma.task.delete({ where: { id: taskId } }).catch(() => undefined);
      return { error: `No worktree could be made of the folder: ${failure(error)} Delegate with isolation "shared", or do the step yourself.` };
    }
  }
  const childRole: ChildRole = { id: role.id, slug: role.slug, name: role.name, summary: role.summary, instructions: role.instructions, canEdit: role.canEdit, skills: role.skills, leadTaskId: leadTask.id, isolation, folderReadOnly: lead.accessMode === "review", worktree, backup: picked.backup ? { reason: picked.backup } : null };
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
  // A stop that landed while the step was made: it does not start.
  const late = await stoppedSince(prisma, lead);
  if (late) {
    await withdrawStep(prisma, lead.userId, jobId, stop);
    return { error: late };
  }
  // Its commits land in the repository's own git folder, which every worktree shares.
  if (gitDir) await prisma.decisionRule.create({ data: { userId: lead.userId, source: RUN_RULE_SOURCE, toolName: OUTSIDE_TOOL, pattern: gitDir, decision: "allow", sessionId: jobId } });
  await appendLedger({ userId: lead.userId, actor: "agent", action: "code.team_delegate", taskId, payload: { lead: leadTask.id, leadJobId: lead.id, jobId, role: role.id, isolation: input.isolation, ...(picked.backup ? { backup: { agent: role.agent, model: role.model } } : {}) } });
  sseHub.publish(lead.userId, { event: "task", data: { id: taskId, action: "create" } });
  return {
    id: taskId,
    role: role.name,
    status: before >= MAX_RUNNING_CHILDREN ? "waiting" : "queued",
    ...(worktree ? { branch: worktree.branch } : {}),
    ...(isolation !== input.isolation ? { isolation, note: "A read-only role reads the shared folder: it gets no worktree." } : {}),
    ...(picked.backup ? { backup: picked.backup, runsOn: runsOnLabel(role.agent, role.model) } : {}),
    next: before >= MAX_RUNNING_CHILDREN ? `It starts when one of the ${MAX_RUNNING_CHILDREN} roles at work finishes. End your turn: Ensemble wakes you with the reports.` : "End your turn when you have delegated what can start now: Ensemble wakes you with the reports. Do not poll.",
  };
}

async function messageRole(prisma: Db, lead: WorkspaceJob, snapshot: TeamSnapshot, input: { id: string; message: string }, stop?: StopRun): Promise<Record<string, unknown>> {
  if (lead.cancelRequestedAt) return { error: "The person stopped this turn, so nothing more starts from it." };
  const child = await prisma.task.findFirst({ where: { id: input.id, userId: lead.userId, parentTaskId: lead.taskId, deletedAt: null }, select: { id: true } });
  if (!child) return { error: "That is not one of your team's threads. ensemble_team lists them." };
  const turns = await prisma.workspaceJob.findMany({ where: { taskId: child.id, userId: lead.userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 });
  // A turn the person sent to the agent's own cloud is not one a follow-up goes on from, unless the lead works there too.
  const last = cloudRequestOf(lead.context) ? turns[0] : turns.find((turn) => !cloudRequestOf(turn.context));
  const stored = childRoleOf(last?.context);
  if (!last || !stored) return { error: turns.length ? "That thread works in the agent's own cloud now, so a follow-up cannot go on there from here. Delegate a new step instead." : "That thread has no turn to continue." };
  // The role as the lead's team has it now: one the person made read only since then stays read only.
  const current = snapshot.roles.find((one) => one.id === stored.id);
  const folder = stored.worktree ? await threadFolder(prisma, lead) : null;
  const role: ChildRole = { ...stored, canEdit: stored.canEdit && (current?.canEdit ?? true), ...(stored.worktree ? { worktree: { ...stored.worktree, source: stored.worktree.source ?? folder ?? undefined } } : {}) };
  // A follow-up goes on in the thread's session, on its agent: one out of usage cannot move it, a new step can.
  if (current?.backup && last.provider) {
    const out = await outOfUsage(prisma, lead.userId, lead.deviceId, last.provider, last.model);
    if (out) return { error: `${out} A follow-up goes on in that thread's session, which stays on ${runsOnLabel(last.provider, last.model)}. Delegate a new step to ${current.name} with ensemble_delegate instead: it runs on the role's backup, ${roleRunsOn(current.backup)}, and starts without that thread's history, so say what it needs to know.` };
  }
  const refused = await underStepLock(prisma, lead, { cap: false });
  if (refused) return { error: refused };
  await betweenCheckAndMake?.();
  let jobId: string;
  try {
    // On this computer, a worktree the clean-up removed is made again from its branch (`createJob`, roles/team-worktrees.ts).
    const created = await createJob(prisma, lead.userId, nextChildTurn(last, lead, role, input.message), { parentJobId: lead.id, actor: "agent", context: { role, teamStep: true } as Prisma.InputJsonValue });
    if (!created) throw new Error("That thread is gone.");
    jobId = created.jobId;
  } catch (error) {
    return { error: failure(error) };
  }
  const late = await stoppedSince(prisma, lead);
  if (late) {
    await withdrawStep(prisma, lead.userId, jobId, stop);
    return { error: late };
  }
  // Its commits land in the repository's own git folder, which every worktree shares.
  if (role.worktree && !lead.deviceId) {
    const { ensureRoleWorktree } = await import("./team-worktrees.js");
    const gitDir = await ensureRoleWorktree(lead.userId, role, role.worktree.source).catch(() => null);
    if (gitDir) await prisma.decisionRule.create({ data: { userId: lead.userId, source: RUN_RULE_SOURCE, toolName: OUTSIDE_TOOL, pattern: gitDir, decision: "allow", sessionId: jobId } });
  }
  await appendLedger({ userId: lead.userId, actor: "agent", action: "code.team_message", taskId: child.id, payload: { lead: lead.taskId, leadJobId: lead.id, jobId } });
  return { id: child.id, role: role.name, status: isLive(last.status) ? "queued after its current turn" : "queued", next: "End your turn: Ensemble wakes you with the report." };
}

/**
 * The answer to one of the lead's run tools, as text for its agent, for the lead's job where the account's records
 * are. A turn that does not lead a team (a child, a turn with the team off) is refused.
 */
export async function answerTeamTool(prisma: Db, lead: WorkspaceJob, name: TeamToolName, args: Record<string, unknown>, options: { stop?: StopRun } = {}): Promise<string> {
  const snapshot = isTeamLeadTurn(lead.context) ? teamSnapshotOf(lead.context) : null;
  // A role's own thread never leads a team, however its turn was sent (one level only).
  const thread = snapshot ? await prisma.task.findFirst({ where: { id: lead.taskId, userId: lead.userId }, select: { parentTaskId: true } }) : null;
  if (!snapshot || !thread || thread.parentTaskId || lead.runnerAccountId) return text({ error: "Only a thread's lead with its team on hands work to roles. Do the work yourself." });
  if (name === "ensemble_delegate") {
    const parsed = DelegateInput.safeParse(args);
    return text(parsed.success ? await delegate(prisma, lead, snapshot, parsed.data, options.stop) : { error: inputProblem(parsed.error) });
  }
  if (name === "ensemble_message_role") {
    const parsed = MessageRoleInput.safeParse(args);
    return text(parsed.success ? await messageRole(prisma, lead, snapshot, parsed.data, options.stop) : { error: inputProblem(parsed.error) });
  }
  if (name === "ensemble_answer_role") {
    const parsed = AnswerRoleInput.safeParse(args);
    return text(parsed.success ? await answerRole(prisma, lead, parsed.data) : { error: inputProblem(parsed.error) });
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
    children: (view?.children ?? []).map((child) => ({ id: child.id, role: child.role.name, runsOn: runsOnLabel(child.agent, child.model), ...(child.backup ? { backup: child.backup } : {}), state: child.state, lastLine: child.lastLine, question: child.question, round: child.round, report: child.report ? clip(child.report, 1500) : null })),
    ...(parsed.data.plan ? { plan: "kept" } : {}),
  });
}

const SOURCE_WORDS: Record<AnswerSource, string> = { person: "the person's message", plan: "your plan", step: "the step you sent", suggested: "the agent's own recommendation" };

/** Whether the lead may answer this ask of a role: a decision question Ensemble itself could answer, never a permission or what waits for the person's own answer. */
async function leadMayAnswer(row: Pick<AgentDecision, "source" | "event" | "toolName" | "title" | "detail">): Promise<boolean> {
  const { decidable } = await import("../workspace/ask-timers.js");
  const detail = (row.detail ?? {}) as { confirm?: unknown; tier?: unknown };
  return decidable(row) && detail.confirm !== true && detail.tier !== "run_branch_push" && detail.tier !== "high_risk";
}

/**
 * The texts the lead may quote for a role's question: the person's own messages in the lead's thread (its turns
 * Ensemble did not start as a wake), and, written before the question was asked, the plan as the lead kept it and the
 * role's steps as the lead sent them (so the lead cannot write its own answer after the fact).
 */
async function answerSources(prisma: Db, lead: WorkspaceJob, childTaskId: string, before: Date): Promise<Record<Exclude<AnswerSource, "suggested">, string[]>> {
  const turns = await prisma.workspaceJob.findMany({ where: { userId: lead.userId, taskId: lead.taskId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, instructions: true, context: true } });
  const plans = turns.length ? await prisma.workspaceEvent.findMany({ where: { jobId: { in: turns.map((turn) => turn.id) }, kind: TEAM_PLAN_EVENT, createdAt: { lte: before } }, orderBy: { sequence: "desc" }, take: 1, select: { data: true } }) : [];
  const plan = TeamPlan.safeParse((plans[0]?.data as { steps?: unknown } | null)?.steps);
  const steps = await prisma.workspaceJob.findMany({ where: { userId: lead.userId, taskId: childTaskId, createdAt: { lte: before } }, orderBy: { createdAt: "desc" }, take: 20, select: { instructions: true, context: true } });
  return {
    person: turns.filter((turn) => !teamWakeOf(turn.context)).map((turn) => turn.instructions).filter((body) => body.trim()),
    plan: plan.success ? plan.data.map((step) => step.title) : [],
    step: steps.filter((turn) => teamStepOf(turn.context)).map((turn) => turn.instructions).filter((body) => body.trim()),
  };
}

/**
 * `ensemble_answer_role`: the lead answers a role's decision question when the person's words, its plan or the step it
 * sent settle it, quoting them word for word, or takes the agent's own recommended option. Only a question Ensemble
 * itself could answer for the person when nobody does (workspace/ask-timers.ts `decidable`): never a permission, and
 * nothing about the scope, security, cost, something destructive or that leaves the computer. The person sees who
 * answered and from what. The first answer wins, from anywhere.
 */
async function answerRole(prisma: Db, lead: WorkspaceJob, input: AnswerRoleInput): Promise<Record<string, unknown>> {
  if (lead.cancelRequestedAt) return { error: "The person stopped this turn, so it answers nothing more." };
  const child = await prisma.task.findFirst({ where: { id: input.id, userId: lead.userId, parentTaskId: lead.taskId, deletedAt: null }, select: { id: true } });
  if (!child) return { error: "That is not one of your team's threads. ensemble_team lists them." };
  const live = await prisma.workspaceJob.findMany({ where: { userId: lead.userId, taskId: child.id, status: { in: ["claimed", "running", "waiting_approval"] } }, select: { id: true, context: true } });
  const asks = live.length ? await prisma.agentDecision.findMany({ where: { userId: lead.userId, status: "pending", sessionId: { in: live.map((run) => run.id) }, expiresAt: { gt: new Date() } }, orderBy: { requestedAt: "asc" } }) : [];
  if (!asks.length) return { error: "That role asks nothing now: it may have been answered already. ensemble_team shows where it stands." };
  const answerable: AgentDecision[] = [];
  for (const ask of asks) if (await leadMayAnswer(ask)) answerable.push(ask);
  const row = answerable[0];
  if (!row) return { error: `${asks[0]!.event === "question" ? "That question" : "That request"} is the person's to answer: a permission, or a question about the scope, security, cost, something destructive or that leaves the computer. Leave it to them.` };
  const detail = (row.detail ?? {}) as Record<string, unknown>;
  const offered = (Array.isArray(detail.options) ? detail.options : []).filter((option): option is string => typeof option === "string");
  const picked = offered.find((option) => option.trim().toLowerCase() === input.answer.trim().toLowerCase());
  if (!picked) return { error: `Answer with one of its options: ${offered.map((option) => `“${option}”`).join(", ")}.` };
  const { normalizeQuote, quoteFound } = await import("../node/session-questions.js");
  let quote: string | null = null;
  if (input.source === "suggested") {
    const recommended = typeof detail.recommended === "string" ? detail.recommended : null;
    if (row.recommendedByAgent !== true || !recommended) return { error: "The agent recommended none of its options. Quote the person, your plan or the step you sent, or leave the question to the person." };
    if (normalizeQuote(recommended) !== normalizeQuote(picked)) return { error: `The agent recommended “${recommended}”: answer with it, or quote another source.` };
  } else {
    if (!input.quote) return { error: `Quote the words of ${SOURCE_WORDS[input.source]} that settle it, exactly.` };
    const texts = (await answerSources(prisma, lead, child.id, row.requestedAt))[input.source];
    if (!texts.length) return { error: `There is no ${SOURCE_WORDS[input.source].replace(/^the |^your /, "")}${input.source === "person" ? "" : " from before the question"} to quote. Quote another source, or leave the question to the person.` };
    if (!texts.some((body) => quoteFound(input.quote!, body))) return { error: `That quote is not in ${SOURCE_WORDS[input.source]}${input.source === "person" ? "" : " from before the question"}, word for word. Copy the words exactly, or leave the question to the person.` };
    quote = input.quote.slice(0, 1000);
  }
  const answeredBy = { lead: lead.id, leadTaskId: lead.taskId, source: input.source, quote, at: new Date().toISOString() };
  const decided = await decideOnce(prisma, row.id, { status: "decided", decision: "allow", scope: "once", reason: picked, decidedAt: new Date(), detail: { ...detail, answeredBy } as Prisma.InputJsonValue });
  if (!decided) {
    const now = await prisma.agentDecision.findUnique({ where: { id: row.id } });
    return { error: now ? closedRefusal(now) : "That question is gone." };
  }
  const { forgetAsk } = await import("../workspace/ask-timers.js");
  forgetAsk(row.id);
  decisionBus.emit(row.id);
  if (typeof detail.deviceId === "string" && detail.deviceId) publishDevice(detail.deviceId, "decision.answered", row.id, { decision: "allow", scope: "once", reason: picked });
  sseHub.publish(lead.userId, { event: "decision", data: { id: row.id, status: "decided", title: row.title, source: row.source, runnerAccountId: typeof detail.runnerAccountId === "string" ? detail.runnerAccountId : null } });
  const line = `Answered by the team's lead from ${SOURCE_WORDS[input.source].replace(/^your plan$/, "its plan").replace(/^the step you sent$/, "the step it sent")}: “${picked.slice(0, 200)}”`;
  const jobId = row.sessionId ?? live[0]!.id;
  await prisma.workspaceEvent.create({ data: { jobId, kind: "needs_me_answered", data: { decisionId: row.id, title: line, answer: picked, source: input.source, quote, leadJobId: lead.id } } });
  await appendLedger({ userId: lead.userId, actor: "agent", action: "decision.allow", taskId: child.id, payload: { source: row.source, tool: row.toolName, title: row.title, scope: "once", via: "lead", leadJobId: lead.id, from: input.source } });
  sseHub.publish(lead.userId, { event: "workspace", data: { id: jobId } });
  return { answered: row.title, answer: picked, from: input.source, next: "The role goes on with your answer. Say in your summary that you answered it and why." };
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
  const { reportTeamTask } = await import("./team-assign.js");
  // Only a team's runs carry their part: a lead's resolved roles, a wake's reports or a role.
  if (!teamSnapshotOf(job.context) && !teamWakeOf(job.context) && !childRoleOf(job.context)) {
    // A turn of a board task's team thread sent with the team off still settles that task (roles/team-assign.ts).
    if (codeTurnOf(job.context)) await reportTeamTask(prisma, job.userId, job.taskId);
    return;
  }
  const lead = await leadThreadOf(prisma, job);
  if (!lead) return;
  await wakeLead(prisma, job.userId, lead, { clean: true });
  // A board task's team (roles/team-assign.ts): once it settled, its outcome moves the task.
  await reportTeamTask(prisma, job.userId, lead);
}

/** The children of a lead thread and their latest runs, oldest first: only what the wake's decision reads. */
export async function childRunsOf(prisma: Db, userId: string, leadTaskId: string) {
  const childTasks = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId, deletedAt: null }, select: { id: true }, orderBy: { createdAt: "asc" } });
  const runs = childTasks.length ? (await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: childTasks.map((row) => row.id) } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: RUN_WINDOW, select: { id: true, taskId: true, status: true, createdAt: true } })).reverse() : [];
  return { childTasks, runs };
}

/**
 * `clean`: a run of the team just ended here (`settleTeam`, not the scheduler's sweep). A round that ends with no wake
 * (stopped, closed by a message with the team off, or at the cap) has no step on its way, so the team's merged
 * worktrees on this computer go now (team-worktrees.ts), and the Team panel reads what became of them on the lead's latest turn.
 */
async function wakeLead(prisma: Db, userId: string, leadTaskId: string, options: { clean?: boolean } = {}): Promise<void> {
  const leadTask = await prisma.task.findFirst({ where: { id: leadTaskId, userId, deletedAt: null }, select: { id: true, title: true } });
  if (!leadTask) return;
  const { turns, truncated } = await latestTurns(prisma, userId, leadTaskId);
  if (!turns.length) return;
  const { childTasks, runs } = await childRunsOf(prisma, userId, leadTaskId);
  const decision = wakeDecision({
    turns,
    children: childTasks.map((child) => ({ taskId: child.id, runs: runs.filter((run) => run.taskId === child.id).map((run) => ({ id: run.id, status: run.status, createdAt: run.createdAt })) })),
    stops: await teamStops(prisma, turns.map((turn) => turn.id)),
    // Runs older than the turns read are not this round's.
    since: truncated ? turns[0]!.createdAt : null,
  });
  if (decision.kind === "wait") return;
  const latest = turns.at(-1)!;
  if (options.clean && decision.kind !== "wake") {
    const trees = await cleanTeamWorktrees(prisma, userId, { merged: true }).catch(() => []);
    if (trees.length) await prisma.workspaceEvent.create({ data: { jobId: latest.id, kind: TEAM_WORKTREES_EVENT, data: { worktrees: trees } } });
  }
  if (decision.kind === "none") return;
  const lastPerson = [...turns].reverse().find((turn) => !turn.wake) ?? turns[0]!;
  const url = `/code?view=agent&thread=${encodeURIComponent(leadTaskId)}`;
  if (decision.kind === "cap") {
    const subject = `team:${leadTaskId}`;
    const told = await prisma.notification.findFirst({ where: { userId, subject, createdAt: { gte: lastPerson.createdAt } }, select: { id: true } });
    if (!told) {
      await prisma.notification.create({ data: { userId, kind: "agent", title: `Team paused: ${leadTask.title}`.slice(0, 200), body: `Ensemble woke the lead ${decision.wakes} times since your last message. Read the roles' reports, then message the lead to go on.`, url, subject } });
      sseHub.publish(userId, { event: "notification", data: { subject } });
    }
    return;
  }
  // The team the round ran with; a team the person turned off since wakes no one.
  if (!latest.team) return;
  const covers = decision.reports.flatMap((report) => report.covers).sort();
  const operationId = `team-wake:${leadTaskId}:${createHash("sha256").update(covers.join(",")).digest("hex").slice(0, 32)}`;
  // A wake that failed for these reports is tried again only after a while, not at every sweep.
  const failed = await prisma.workspaceEvent.findMany({ where: { jobId: { in: turns.map((turn) => turn.id) }, kind: WAKE_FAILED_EVENT }, orderBy: { sequence: "desc" }, take: 20, select: { createdAt: true, data: true } });
  const before = failed.filter((row) => (row.data as { operationId?: unknown } | null)?.operationId === operationId);
  if (before[0] && Date.now() - before[0].createdAt.getTime() < WAKE_RETRY_MS) return;
  const owner = firstName((await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name);
  // Whole rows only for the turn the wake continues and the runs it reports.
  const last = await prisma.workspaceJob.findUnique({ where: { id: latest.id } });
  const snapshot = last ? teamSnapshotOf(last.context) : null;
  if (!last || !snapshot || childRoleOf(last.context)) return;
  const reported = await prisma.workspaceJob.findMany({ where: { userId, id: { in: decision.reports.map((report) => report.jobId) } }, select: { id: true, status: true, provider: true, model: true, summary: true, error: true, report: true, context: true } });
  const byId = new Map(reported.map((run) => [run.id, run]));
  const entries = decision.reports.filter((report) => byId.has(report.jobId)).map((report) => {
    const run = byId.get(report.jobId)!;
    const role = childRoleOf(run.context);
    const body = reportText(run);
    // A role's step that ended on its agent's plan limit: the lead hears that a new step runs on the backup, when there is one.
    const backup = snapshot.roles.find((one) => one.id === role?.id)?.backup ?? null;
    const limited = run.status !== "succeeded" && planLimitText(run.error);
    const note = !limited ? null : role?.backup ? `This step ran on ${role.name}'s backup, which is out of its plan's usage too. Do the step yourself, or tell ${owner} it waits for a plan to start over.` : (backup ? `Its agent is out of its plan's usage. Delegate the step again with ensemble_delegate: it runs on the role's backup, ${roleRunsOn(backup)}.` : `Its agent is out of its plan's usage, and ${role?.name ?? "the role"} has no backup. Do the step yourself, or tell ${owner} it waits for the plan to start over.`);
    return { taskId: report.taskId, branch: role?.worktree?.branch ?? null, role: role?.name ?? "A role", runsOn: `${runsOnLabel(run.provider, run.model)}${role?.backup ? ", its backup" : ""}`, outcome: limited ? "out of usage" : runOutcome(run), text: note ? `${note}\n${body}` : body, findings: parseFindings(body) };
  });
  try {
    const created = await createJob(prisma, userId, { ...nextTurn(last, wakeMessage({ owner, round: decision.round, entries })), ...(jobTeam(last.context) ? { team: jobTeam(last.context)! } : {}) }, {
      operationId,
      actor: "system",
      context: { teamRoles: snapshot, teamWake: { reports: covers, round: decision.round } } as Prisma.InputJsonValue,
    });
    if (created) await appendLedger({ userId, actor: "system", action: "code.team_wake", taskId: leadTaskId, payload: { jobId: created.jobId, round: decision.round, reports: covers.length } });
    // A retry that woke it: the notice that it did not start goes.
    if (created && before.length) {
      const subject = `team-wake-failed:${leadTaskId}`;
      const withdrawn = await prisma.notification.updateMany({ where: { userId, subject, readAt: null }, data: { readAt: new Date() } });
      if (withdrawn.count) sseHub.publish(userId, { event: "notification", data: { subject } });
    }
  } catch (error) {
    // Another caller woke it first with the same reports.
    if ((error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") || /unique constraint|operation_id/i.test(failure(error))) return;
    const reason = failure(error).slice(0, 500);
    await prisma.workspaceEvent.create({ data: { jobId: last.id, kind: WAKE_FAILED_EVENT, data: { operationId, error: reason } } });
    await appendLedger({ userId, actor: "system", action: "code.team_wake_failed", taskId: leadTaskId, payload: { operationId, error: reason } });
    // Said once for these reports, under a subject of its own (the 30-wake notice keeps `team:<thread>`).
    if (!before.length) {
      const subject = `team-wake-failed:${leadTaskId}`;
      await prisma.notification.create({ data: { userId, kind: "agent", title: `Team finished, the lead did not start: ${leadTask.title}`.slice(0, 200), body: `${reason.slice(0, 220)} Ensemble tries again every 30 minutes for two hours.`, url, subject } });
      sseHub.publish(userId, { event: "notification", data: { subject } });
    }
  }
}

/**
 * Leads whose team may owe them a wake, settled again: a lead thread with a child run that ended in the last two hours,
 * so a wake missed when this Ensemble restarted between a run's end and its wake is made now, and a failed one is tried
 * again (`wakeLead` is idempotent, backs off after a failure and reads only the columns its decision needs). The
 * scheduler runs it over the child threads of the last week (`Task.parentTaskId` is indexed), newest first, page by page.
 */
export async function sweepTeams(prisma: Db, now = new Date()): Promise<void> {
  const since = new Date(now.getTime() - 2 * 3600_000);
  const leads = new Map<string, { userId: string; lead: string }>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const children: Array<{ id: string; userId: string; parentTaskId: string | null }> = await prisma.task.findMany({
      where: { parentTaskId: { not: null }, deletedAt: null, createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, userId: true, parentTaskId: true },
    });
    if (!children.length) break;
    cursor = children.at(-1)!.id;
    for (const userId of new Set(children.map((row) => row.userId))) {
      const mine = children.filter((row) => row.userId === userId);
      const ended = await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: mine.map((row) => row.id) }, finishedAt: { gte: since } }, select: { taskId: true }, distinct: ["taskId"] });
      const touched = new Set(ended.map((row) => row.taskId));
      for (const row of mine) if (touched.has(row.id)) leads.set(`${userId}:${row.parentTaskId}`, { userId, lead: row.parentTaskId! });
    }
    if (children.length < 500) break;
  }
  const { reportTeamTask } = await import("./team-assign.js");
  for (const { userId, lead } of leads.values()) {
    await wakeLead(prisma, userId, lead).catch(() => undefined);
    await reportTeamTask(prisma, userId, lead).catch(() => undefined);
  }
  // Board tasks' team threads with a turn of their own that ended meanwhile (one that worked alone has no role's thread),
  // whose task a restart may have left unmoved.
  const ended = await prisma.workspaceJob.findMany({ where: { finishedAt: { gte: since }, task: { forTaskId: { not: null } } }, select: { userId: true, taskId: true }, distinct: ["taskId"], take: 500 });
  for (const thread of ended) {
    if (leads.has(`${thread.userId}:${thread.taskId}`)) continue;
    await reportTeamTask(prisma, thread.userId, thread.taskId).catch(() => undefined);
  }
}

/**
 * After a task went to Trash: a Code thread that led a team took its roles' threads with it (`softDelete`); those at
 * work stop, and the stop is kept, so nothing from them wakes the thread if it is restored. Anything else: nothing.
 */
export async function afterThreadDeleted(app: FastifyInstance, userId: string, taskId: string): Promise<void> {
  if (!(await app.prisma.task.count({ where: { userId, parentTaskId: taskId } }))) return;
  await stopTeam(app, userId, taskId, "deleted");
}

/**
 * After a project went to Trash: its Code threads went to the Bin with it (`binProjectThreads`), and the roles at work
 * of those that led a team stop, as when one such thread is deleted (`afterThreadDeleted`).
 */
export async function afterProjectDeleted(app: FastifyInstance, userId: string, projectId: string): Promise<void> {
  const project = await app.prisma.project.findFirst({ where: { id: projectId, userId }, select: { deletedAt: true } });
  if (!project?.deletedAt) return;
  const threads = await app.prisma.task.findMany({ where: { userId, projectId, deletedAt: project.deletedAt }, select: { id: true } });
  if (!threads.length) return;
  const leads = await app.prisma.task.findMany({ where: { userId, parentTaskId: { in: threads.map((row) => row.id) } }, select: { parentTaskId: true }, distinct: ["parentTaskId"] });
  for (const row of leads) await stopTeam(app, userId, row.parentTaskId!, "deleted").catch(() => undefined);
}

/** The live runs of a lead thread's children: what "Stop team" and stopping the lead stop. */
export async function liveChildRuns(prisma: Db, userId: string, leadTaskId: string): Promise<string[]> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId }, select: { id: true } });
  if (!children.length) return [];
  const live = await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: children.map((row) => row.id) }, status: { in: ["queued", "claimed", "running", "waiting_approval"] } }, select: { id: true } });
  return live.map((row) => row.id);
}

/** A lead thread's wake turns not yet done (queued, or at work and not already stopping): what Stop team stops besides the roles. */
async function liveWakes(prisma: Db, userId: string, leadTaskId: string): Promise<string[]> {
  const live = await prisma.workspaceJob.findMany({ where: { userId, taskId: leadTaskId, status: { in: ["queued", "claimed", "running", "waiting_approval"] }, cancelRequestedAt: null }, select: { id: true, context: true } });
  return live.filter((job) => teamWakeOf(job.context)).map((job) => job.id);
}

/**
 * The person's stop of a lead's team (`reason`: Stop team, the lead stopped, its thread deleted): recorded first, so a
 * step the lead hands out at that moment sees it or is withdrawn as it is made (`underStepLock`, `stoppedSince`), and the
 * stopped round wakes no one now or later; then the children's runs at work stop, and a wake of the lead that has not
 * finished, which would hand the stopped work out again. The number of runs asked to stop.
 */
export async function stopTeam(app: FastifyInstance, userId: string, leadTaskId: string, reason: "team" | "lead" | "deleted" = "team"): Promise<number> {
  const { stopJob } = await import("../workspace/worker.js");
  await recordTeamStop(app.prisma, userId, leadTaskId, reason);
  const ids = [...(await liveChildRuns(app.prisma, userId, leadTaskId)), ...(await liveWakes(app.prisma, userId, leadTaskId))];
  for (const id of ids) await stopJob(app, userId, id, { team: false });
  return ids.length;
}

/**
 * After the person sent a lead's thread a message with the team off: the roles still at work stop. That message closes
 * their runs (`teamClosedAt`), so what they would report reaches no one; the lead's turn says the team is off and its
 * roles stopped (`code/34-team-off`). The number of runs asked to stop.
 */
export async function afterTeamMessage(app: FastifyInstance, userId: string, jobId: string): Promise<number> {
  const job = await app.prisma.workspaceJob.findFirst({ where: { id: jobId, userId }, select: { taskId: true, context: true } });
  if (!job || !codeTurnOf(job.context) || teamSnapshotOf(job.context) || childRoleOf(job.context) || teamWakeOf(job.context)) return 0;
  const ids = await liveChildRuns(app.prisma, userId, job.taskId);
  if (!ids.length) return 0;
  const { stopJob } = await import("../workspace/worker.js");
  for (const id of ids) await stopJob(app, userId, id, { team: false });
  await appendLedger({ userId, actor: "me", action: "code.team_off", taskId: job.taskId, payload: { jobId, stopped: ids.length } });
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
  /** Its branch, for a role in its own worktree. */
  branch: string | null;
  /**
   * Its worktree, for a role in one: `active` while it is there, `removed` once its branch was merged (the branch
   * stays), `kept` with the reason (its branch not merged yet, changes not committed). Read as the lead's turns end.
   */
  worktree: { name: string; branch: string; state: "active" | "kept" | "removed"; reason: string | null } | null;
  report: string | null;
  jobId: string | null;
  /** Its latest step runs on the role's backup: why (its own agent was out of usage there). Null: on the role's own agent. */
  backup: string | null;
  updatedAt: string;
};

export type TeamReport = { childId: string; jobId: string; role: string; agent: string | null; model: string | null; round: number; outcome: string; text: string; findings: Finding[]; at: string };

/**
 * A role's question or permission request that waits for the person, whole, as the lead's thread shows it to answer
 * there ("Reviewer asks"): the role, and the role's thread, which shows it too. Whichever answers first wins.
 */
export type TeamAsk = ReturnType<typeof publicDecision> & { role: { id: string; name: string }; thread: { id: string; title: string } };

export type TeamView = {
  children: TeamChild[];
  plan: PlanStep[] | null;
  reports: TeamReport[];
  /** Ensemble's wakes of the lead since the person's last message, and the cap. */
  wakes: { count: number; max: number };
  /** The roles' pending asks, oldest first. */
  asks: TeamAsk[];
};

const lineOf = (value: string | null | undefined) => value?.split("\n").map((line) => line.trim()).find(Boolean) ?? null;

/** The question an ask puts to the person: its question (or its first one), else its title. */
function askQuestion(ask: { title: string; detail: unknown }): string {
  const detail = (ask.detail ?? {}) as { question?: unknown; questions?: Array<{ question?: unknown }> };
  const question = typeof detail.question === "string" ? detail.question : typeof detail.questions?.[0]?.question === "string" ? detail.questions[0].question : ask.title;
  return String(question).slice(0, 300);
}

/** A permission request as one line: its title, and the command when the title does not already show it. */
function askRequest(ask: { title: string; detail: unknown }): string {
  const command = (ask.detail as { command?: unknown } | null)?.command;
  const text = typeof command === "string" && command.trim() && !ask.title.includes(command.trim()) ? `${ask.title} (${command.trim().split("\n")[0]})` : ask.title;
  return text.slice(0, 400);
}

/**
 * The roles of a lead's team that wait for the person now, oldest ask first: each role's thread with a run at work and
 * its pending question or permission request, with a decision question's options and whether the lead may answer it
 * (`ensemble_answer_role`). Told to the lead's next turn (`code/35-team-waiting`).
 */
export async function waitingRoles(prisma: Db, userId: string, leadTaskId: string): Promise<TeamWaiting[]> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: leadTaskId, deletedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50, select: { id: true } });
  if (!children.length) return [];
  const live = await prisma.workspaceJob.findMany({ where: { userId, taskId: { in: children.map((row) => row.id) }, status: { in: ["claimed", "running", "waiting_approval"] } }, select: { id: true, taskId: true, context: true } });
  if (!live.length) return [];
  const asks = await prisma.agentDecision.findMany({
    where: { userId, status: "pending", sessionId: { in: live.map((run) => run.id) }, expiresAt: { gt: new Date() } },
    orderBy: { requestedAt: "asc" },
    take: WAITING_MAX,
    select: { sessionId: true, source: true, event: true, toolName: true, title: true, detail: true },
  });
  const out: TeamWaiting[] = [];
  for (const ask of asks) {
    const run = live.find((row) => row.id === ask.sessionId);
    if (!run) continue;
    const question = ask.event === "question";
    const options = question ? ((ask.detail as { options?: unknown } | null)?.options as unknown[] | undefined)?.filter((option): option is string => typeof option === "string").map((option) => option.slice(0, 200)).slice(0, 6) : undefined;
    const lead = await leadMayAnswer(ask);
    out.push({ role: childRoleOf(run.context)?.name ?? "A role", thread: run.taskId, kind: question ? "question" : "permission", text: question ? askQuestion(ask) : askRequest(ask), ...(options?.length ? { options } : {}), ...(lead ? { lead: true } : {}) });
  }
  return out;
}

/** A turn's team as its claim carries it (`teamSpecOf`): a lead's turn also says which of its roles wait for the person now. */
export async function claimTeam(prisma: Db, job: Pick<WorkspaceJob, "userId" | "taskId" | "context">): Promise<TeamSpec | null> {
  const spec = teamSpecOf(job.context);
  if (!spec?.roles || spec.role) return spec;
  const waiting = await waitingRoles(prisma, job.userId, job.taskId).catch(() => []);
  return waiting.length ? { ...spec, waiting } : spec;
}

/**
 * What the Agents tab shows of a lead thread's team: its children, the lead's plan, the roles' reports, newest first,
 * and their asks waiting for the person (`asks`), answered in the lead's thread as in their own; null for a thread that
 * never led one. `runs`: the thread's latest runs, oldest first, when the caller has them.
 */
export async function teamView(prisma: Db, userId: string, taskId: string, runs?: ReadonlyArray<{ id: string; context: unknown }>): Promise<TeamView | null> {
  const children = await prisma.task.findMany({ where: { userId, parentTaskId: taskId, deletedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50, select: { id: true, title: true, updatedAt: true } }).then((rows) => rows.reverse());
  const leadRuns = runs ? runs.map((run) => ({ id: run.id, team: Boolean(teamSnapshotOf(run.context)), wake: teamWakeOf(run.context) })) : (await latestTurns(prisma, userId, taskId)).turns;
  const led = leadRuns.some((run) => run.team);
  if (!children.length && !led) return null;
  const ids = leadRuns.map((run) => run.id);
  const planEvent = led ? await prisma.workspaceEvent.findFirst({ where: { jobId: { in: ids }, kind: TEAM_PLAN_EVENT }, orderBy: { sequence: "desc" } }) : null;
  const plan = TeamPlan.safeParse((planEvent?.data as { steps?: unknown } | null)?.steps);
  const wakes = { count: wakesSincePerson(leadRuns.map((run) => Boolean(run.wake))), max: MAX_WAKES };
  // What became of the team's worktrees, as the lead's turns last found them (team-worktrees.ts).
  const trees = new Map<string, TeamWorktreeState>();
  for (const event of led ? await prisma.workspaceEvent.findMany({ where: { jobId: { in: ids }, kind: TEAM_WORKTREES_EVENT }, orderBy: { sequence: "asc" }, select: { data: true } }) : []) {
    const rows = (event.data as { worktrees?: unknown } | null)?.worktrees;
    for (const row of Array.isArray(rows) ? (rows as TeamWorktreeState[]) : []) if (row && typeof row.name === "string") trees.set(row.name, row);
  }
  const childRuns = children.length
    ? (
        await prisma.workspaceJob.findMany({
          where: { userId, taskId: { in: children.map((row) => row.id) } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: RUN_WINDOW,
          select: { id: true, taskId: true, status: true, provider: true, model: true, progress: true, summary: true, error: true, report: true, startedAt: true, createdAt: true, finishedAt: true, context: true },
        })
      ).reverse()
    : [];
  // The roles' pending asks, held in their thread or not: the lead's thread shows them to answer there, by role.
  const asks = childRuns.length ? await prisma.agentDecision.findMany({ where: { userId, status: "pending", sessionId: { in: childRuns.map((run) => run.id) }, expiresAt: { gt: new Date() } }, orderBy: { requestedAt: "asc" }, take: 50 }) : [];
  const askOf = new Map<string, string>();
  for (const ask of asks) if (ask.sessionId && !askOf.has(ask.sessionId)) askOf.set(ask.sessionId, askQuestion(ask));
  const reports: TeamReport[] = [];
  const teamAsks: TeamAsk[] = [];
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
    const title = role ? bareTitle(role.name, child.title) : child.title;
    for (const ask of asks) if (own.some((run) => run.id === ask.sessionId)) teamAsks.push({ ...publicDecision(ask), role: { id: role?.id ?? "", name: role?.name ?? "Role" }, thread: { id: child.id, title } });
    const lastLine = !last ? null : state === "running" ? (last.progress ?? null) : state === "queued" ? "Queued" : state === "stopped" ? "Stopped" : state === "failed" ? `Failed: ${lineOf(last.error) ?? "no reason given"}` : state === "needs_you" ? (question ? `Asks: ${question}` : "Needs you") : lineOf(last.summary);
    const done = last && !isLive(last.status) ? reportText(last) : null;
    return {
      id: child.id,
      title,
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
      worktree: role?.worktree ? { name: role.worktree.name, branch: role.worktree.branch, state: (trees.get(role.worktree.name)?.state ?? "active") as "active" | "kept" | "removed", reason: trees.get(role.worktree.name)?.reason ?? null } : null,
      report: done,
      jobId: last?.id ?? null,
      backup: childRoleOf(last?.context)?.backup?.reason ?? null,
      updatedAt: new Date(Math.max(child.updatedAt.getTime(), ...(last ? [(last.finishedAt ?? last.startedAt ?? last.createdAt).getTime()] : []))).toISOString(),
    };
  });
  reports.sort((a, b) => b.at.localeCompare(a.at));
  teamAsks.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  return { children: out, plan: plan.success ? plan.data : null, reports: reports.slice(0, 60), wakes, asks: teamAsks };
}
