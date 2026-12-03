/**
 * A board task assigned to a team (docs/16 §9 *Team turns from an assignment*, docs/06 §3): Assign with the team
 * on starts the lead thread the Agents tab uses, a Code thread (an internal task, `code:<computer>:<folder>`) on
 * the chosen computer and in the folder the person chose (`teamFolder`), linked to the task by `Task.forTaskId`.
 * Its first message mentions the task, so the turn packet carries the task's page, acceptance criteria, linked
 * skills and project brief (workspace/turn-packet.ts); its turns carry the assignment's agent, model, mode, git
 * limit and limits and the roles the lead hands steps to (roles/team-run.ts). The task is with the agent while the
 * team works; once the team has settled (no turn of the lead or a role at work, no wake to come), its outcome moves
 * the task once, as a run's end does (`reportTeamTask`), and the task page shows the thread and its state (`taskTeam`).
 */
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type Task, type WorkspaceJob } from "@prisma/client";
import { CLOUD_OFFERS, ENGINE_LABELS, isCloudAgent, isCodeEngine, type CodeEngine, type Settings } from "@ensemble/shared-types";
import { deviceCodesWithAgent, deviceEngines, deviceRunsTeams } from "../devices/labels.js";
import { appendLedger } from "../lib/ledger.js";
import { codeThreadRef } from "../lib/node-tasks.js";
import { sseHub } from "../lib/sse.js";
import { actorFor } from "../sharing/context.js";
import { Assign, createJob, handOver, withTierAgent, type AssignInput, type CreateJobOptions } from "../workspace/assign.js";
import { GuardError } from "../workspace/guard.js";
import { MENTIONS_MARK } from "../workspace/mentioned.js";
import { codeTurnOf } from "../workspace/trust.js";
import { childRoleOf, isLive, modelId, wakeDecision, type WakeDecision } from "./orchestration.js";
import { resolveTeam, type ResolvedRole } from "./team.js";
import { childRunsOf, latestTurns, targetProblem, teamStops } from "./team-run.js";

type Db = PrismaClient;

/** `context.teamTask` on the lead's first turn: the board task it works on and whether its end marks that task done. */
export type TeamTask = { id: string; markDone: boolean };

export function teamTaskOf(context: unknown): TeamTask | null {
  const value = context && typeof context === "object" ? (context as { teamTask?: unknown }).teamTask : undefined;
  if (!value || typeof value !== "object") return null;
  const { id, markDone } = value as { id?: unknown; markDone?: unknown };
  return typeof id === "string" && id ? { id, markDone: markDone !== false } : null;
}

const firstLine = (value: string | null | undefined) => value?.split("\n").map((line) => line.trim()).find(Boolean) ?? null;

/** A path a computer can name a folder by: absolute or from the home folder, never with `..`. */
const PATH = /^(?:\/|~|[A-Za-z]:[\\/])/;
const usablePath = (value: string | null | undefined): string | null => {
  const path = value?.trim() ?? "";
  return path && path.length <= 1000 && PATH.test(path) && !/[\0\n\r]/.test(path) && !path.split(/[\\/]/).includes("..") ? path : null;
};

/**
 * The folder a team works in, by its path on the computer that runs it: only one the person chose, the folder the
 * assignment names (a path, as Assign's Choose… or the project's folder under Where it works gives it), else its run
 * profile's saved folder. Null otherwise: its own checkout, a fresh clone or a shared folder's label alone gives the
 * team no folder, so it never works in the project's own folder unasked.
 */
export function teamFolder(input: Pick<AssignInput, "folder" | "place">): string | null {
  return usablePath(input.folder) ?? (input.place?.kind === "folder" ? usablePath(input.place.path) : null);
}

/** A computer as `teamPlaceProblem` reads it. */
export type TeamComputer = { name: string; capabilities: unknown };

/**
 * Why this assignment cannot go to a team, or null when it can. Every reason is one the Assign dialog's Team row
 * shows too (`assignTeamProblem` in apps/hub-web/lib/team-assign.ts), so the server never ignores a team in silence.
 */
export function teamPlaceProblem(input: {
  engine: string;
  /** The agent's own cloud the run asks for. */
  cloud: boolean;
  /** Someone the space is shared with: a team is the space owner's. */
  member: boolean;
  /** The paired computer it goes to; null: this computer's own Ensemble. */
  computer: TeamComputer | null;
  /** This Ensemble runs coding agents itself (the desktop app or the CLI's own runtime). */
  local: boolean;
  /** The folder the person chose for it, by its path (`teamFolder`). */
  folder: string | null;
  /** A folder named only by the label its computer shares it under: no path a team can work in. */
  folderLabel: boolean;
  continues: boolean;
  pullRequest: boolean;
  repoUrl: boolean;
}): string | null {
  if (input.member) return "A team works only in the space owner's own space. Assign it without a team here.";
  if (!isCodeEngine(input.engine)) return "Ensemble's agent works alone. Pick a coding agent under Agent to lead a team.";
  const agent = ENGINE_LABELS[input.engine as CodeEngine];
  if (input.cloud && isCloudAgent(input.engine)) return `Teams work on your computer, not in ${CLOUD_OFFERS[input.engine].name}. Choose a computer under Runs on to work as a team.`;
  if (!input.computer && !input.local) return `Teams work on one of your computers. ${agent} runs on your own computer with your own sign-in. Choose one under Runs on.`;
  if (input.computer) {
    const caps = input.computer.capabilities;
    if (!deviceEngines(caps).includes(input.engine)) return `Ensemble on ${input.computer.name} is too old to run ${agent} there. Update it on that computer, then assign again.`;
    if (!deviceRunsTeams(caps) || !deviceCodesWithAgent(caps)) return `Ensemble on ${input.computer.name} is too old for teams. Update it there with \`ensemble update\`, or the desktop app's update.`;
  }
  // The name Where it works gives the computer's folders (apps/hub-web/lib/device-copy.ts folderPlace).
  const place = `Pick “A folder on ${input.computer?.name.trim() || "your computer"}” under Where it works.`;
  if (input.continues) return `A team starts a thread of its own. It does not continue an earlier task. ${place}`;
  if (input.pullRequest) return "Ensemble opens no pull request for a team. Its roles open their own. Choose another Git option to work as a team.";
  if (input.repoUrl || (!input.folder && !input.folderLabel)) return `Teams work in a folder you choose. ${place}`;
  if (!input.folder) return "Teams work in a folder you choose. Pick it with Choose… under Where it works, so the team has its path.";
  return null;
}

/**
 * A team's run that names no agent (Auto: Ensemble's agent, no model, no agent session) runs its lead on the lead role's
 * agent, model and thinking, when that role names an agent (docs/04 §8). Null when it does not apply: the run keeps what
 * it names, or the task's tier decides as for a run alone.
 */
export function leadPick(input: AssignInput, lead: Pick<ResolvedRole, "agent" | "model" | "effort"> | null): AssignInput | null {
  if (!lead?.agent || !isCodeEngine(lead.agent) || input.engine !== "ensemble" || input.model?.trim() || input.session) return null;
  const model = modelId(lead.model);
  const effort = lead.effort && lead.effort !== "default" ? lead.effort : undefined;
  return { ...input, engine: lead.agent, model: model ?? undefined, reasoningEffort: effort };
}

/**
 * The lead role's agent, model and thinking on the computer the run goes to (`deviceId`, else this computer's Ensemble),
 * checked as a role's are (`targetProblem`): set up and signed in there, the model one it offers, the thinking one it
 * takes. Refused with the reason, never another agent or model in its place.
 */
async function leadProblem(prisma: Db, deviceId: string | null, lead: ResolvedRole): Promise<string | null> {
  const problem = await targetProblem(prisma, deviceId, lead);
  return problem ? `${problem} Or pick another agent for this run.` : null;
}

/**
 * A Code tab message of a thread working as a team that names no agent: its lead's agent, model and thinking from the
 * lead role (`leadPick`), checked on that computer (`leadProblem`). As it came otherwise.
 */
export async function withLeadAgent(prisma: Db, userId: string, input: AssignInput): Promise<AssignInput> {
  if (!input.team?.on || input.engine !== "ensemble" || input.model?.trim()) return input;
  const team = await resolveTeam(prisma, userId, input.team);
  const picked = team.roles.length ? leadPick(input, team.lead) : null;
  if (!picked || !team.lead) return input;
  const problem = await leadProblem(prisma, input.deviceId ?? null, team.lead);
  if (problem) throw new GuardError(problem);
  return picked;
}

/** The thread's first message: the person's words for this attempt, a branch it asked for, and the task as a mention. */
export function teamMessage(task: Pick<Task, "id" | "title">, input: Pick<AssignInput, "instructions" | "branchMode" | "branch">): string {
  const branch = input.branch?.trim();
  const words = [
    "Do this task with your team.",
    input.instructions.trim(),
    branch && input.branchMode === "new" ? `Work on a new branch, ${branch}.` : branch && input.branchMode === "existing" ? `Work on the branch ${branch}.` : "",
  ].filter(Boolean);
  const label = task.title.replace(/\s+/g, " ").replace(/[;()]/g, " ").trim().slice(0, 160) || "Task";
  return `${words.join("\n\n").slice(0, 7000)}${MENTIONS_MARK} @${label} [task] ensemble://task/${task.id})`;
}

/**
 * Starts a board task's team: the lead's thread linked to the task and its first turn, the task handed to the agent.
 * Null when the team has no role to hand work to (the run goes ahead alone, as with the team off). Refused with the
 * reason (`teamPlaceProblem`) when the assignment cannot go to a team.
 */
export async function startTeam(prisma: Db, userId: string, task: Task, input: AssignInput, settings: Settings, options: CreateJobOptions): Promise<{ jobId: string; threadId: string } | null> {
  const reason = (over: Partial<Parameters<typeof teamPlaceProblem>[0]>) => teamPlaceProblem({ engine: "", cloud: false, member: false, computer: null, local: false, folder: null, folderLabel: false, continues: false, pullRequest: false, repoUrl: false, ...over });
  if (actorFor(userId)) throw new GuardError(reason({ member: true })!);
  const team = await resolveTeam(prisma, userId, input.team);
  if (!team.roles.length) return null;
  // An agent left to Auto: the lead role's when it names one, else the task's own tier, as for a run alone (the thread's own task has none).
  const led = leadPick(input, team.lead);
  const tiered = led ?? withTierAgent(input, settings.models[task.complexity]);
  const device = input.deviceId ? await prisma.device.findFirst({ where: { id: input.deviceId, userId, revokedAt: null }, select: { id: true, name: true, capabilities: true } }) : null;
  if (input.deviceId && !device) throw new GuardError("That computer is not paired.");
  const folder = teamFolder(input);
  const problem = teamPlaceProblem({
    engine: tiered.engine,
    cloud: input.target === "cloud",
    member: false,
    computer: device,
    local: process.env.ENSEMBLE_DESKTOP === "1",
    folder,
    folderLabel: Boolean(input.folderLabel?.trim() || (input.place?.kind === "folder" && input.place.label.trim())),
    continues: Boolean(input.continueFromJobId || input.session),
    pullRequest: Boolean(input.pullRequest),
    repoUrl: Boolean(input.repoUrl?.trim()),
  });
  if (problem) throw new GuardError(problem);
  const leadRefusal = led && team.lead ? await leadProblem(prisma, device?.id ?? null, team.lead) : null;
  if (leadRefusal) throw new GuardError(leadRefusal);
  // The lead's first turn is checked before its thread is made, so a refused one leaves nothing behind.
  const threadId = randomUUID();
  const turn = Assign.parse({
    taskId: threadId,
    kind: "code",
    chat: true,
    surface: "code",
    engine: tiered.engine,
    ...(tiered.model?.trim() ? { model: tiered.model.trim() } : {}),
    ...(tiered.reasoningEffort ? { reasoningEffort: tiered.reasoningEffort } : {}),
    ...(tiered.contextTier ? { contextTier: tiered.contextTier } : {}),
    ...(tiered.fast ? { fast: true } : {}),
    instructions: teamMessage(task, input),
    ...(device ? { deviceId: device.id } : {}),
    folder: folder!,
    branchMode: "as-is",
    markDone: false,
    delivery: input.delivery,
    askBeforePublish: input.askBeforePublish,
    useCredentials: input.useCredentials,
    ...(input.sandbox !== undefined ? { sandbox: input.sandbox } : {}),
    ...(input.network !== undefined ? { network: input.network } : {}),
    mode: input.mode ?? (input.unattended ? "unattended" : "ask"),
    ...(input.accessMode ? { accessMode: input.accessMode } : {}),
    ...(input.trust ? { trust: input.trust } : {}),
    ...(input.outsideAccess ? { outsideAccess: input.outsideAccess } : {}),
    ...(input.maxMinutes ? { maxMinutes: input.maxMinutes } : {}),
    ...(input.maxToolCalls ? { maxToolCalls: input.maxToolCalls } : {}),
    ...(input.maxTurns ? { maxTurns: input.maxTurns } : {}),
    ...(input.secrets?.length ? { secrets: input.secrets } : {}),
    ...(input.toolsOff?.length ? { toolsOff: input.toolsOff } : {}),
    team: input.team,
  });
  const thread = await prisma.task.create({
    data: {
      id: threadId,
      userId,
      title: task.title.slice(0, 200),
      owner: "agent",
      status: "todo",
      sourceKind: "other",
      sourceRef: codeThreadRef(device?.id ?? null, folder),
      createdBy: options.actor === "agent" || options.actor === "system" ? options.actor : "me",
      projectId: task.projectId,
      complexity: task.complexity,
      forTaskId: task.id,
    },
    select: { id: true },
  });
  // Anything that fails from here takes the thread with it, and its turn (`onDelete: Cascade`), and gives the task
  // back as it was: no team half made.
  let handed = false;
  const undo = async () => {
    await prisma.task.delete({ where: { id: thread.id } }).catch(() => undefined);
    if (handed) {
      const { owner, status, completedAt, assigneeNodeId, assigneeRoomId } = task;
      await prisma.task.update({ where: { id: task.id }, data: { owner, status, completedAt, assigneeNodeId, assigneeRoomId } }).catch(() => undefined);
    }
  };
  const base = typeof options.context === "object" && options.context !== null && !Array.isArray(options.context) ? (options.context as Record<string, unknown>) : {};
  let created: { jobId: string } | null;
  try {
    created = await createJob(prisma, userId, turn, {
      ...(options.operationId ? { operationId: options.operationId } : {}),
      ...(options.actor ? { actor: options.actor } : {}),
      keepSettings: true,
      context: { ...base, teamTask: { id: task.id, markDone: input.markDone } satisfies TeamTask } as Prisma.InputJsonValue,
    });
    if (created) {
      const status = ["proposed", "done", "dropped", "blocked", "waiting_approval"].includes(task.status) ? "todo" : task.status;
      handed = true;
      const holder = await handOver(prisma, userId, task, status, options);
      if (task.owner !== holder || task.status !== status) {
        await prisma.taskTransition.create({ data: { userId, taskId: task.id, fromStatus: task.status, toStatus: status, fromOwner: task.owner, toOwner: holder, actor: options.actor ?? "me", reason: TEAM_ASSIGNED } });
      }
      await appendLedger({ userId, actor: options.actor ?? "me", action: "task.assign_team", taskId: task.id, payload: { threadId: thread.id, jobId: created.jobId, engine: tiered.engine, deviceId: device?.id ?? null, roles: team.roles.length, retryOf: options.retryOf ?? null } });
    }
  } catch (error) {
    await undo();
    throw error;
  }
  if (!created) {
    await undo();
    return null;
  }
  sseHub.publish(userId, { event: "task", data: { id: thread.id, action: "create" } });
  sseHub.publish(userId, { event: "task", data: { id: task.id, action: "assign" } });
  return { jobId: created.jobId, threadId: thread.id };
}

/** Why the team moved its task, as its transitions say: any other move since the team started is someone else's, and stands. */
const TEAM_ASSIGNED = "Assigned to a team";
const TEAM_MOVED: Record<"started" | Exclude<TeamTaskState, "queued" | "working" | "needs_you">, string> = {
  started: "The team started",
  done: "The team finished",
  stopped: "The team was stopped",
  paused: "The team paused",
  failed: "The team's lead stopped on an error",
};
const TEAM_REASONS = [TEAM_ASSIGNED, ...Object.values(TEAM_MOVED)];

/**
 * Whether a team thread may still move its task: it is the task's newest attempt (no team thread or run on the task
 * made after it) and no one else moved the task since it started, so a status the person set stands.
 */
async function teamHoldsTask(db: Db | Prisma.TransactionClient, userId: string, taskId: string, thread: { createdAt: Date }): Promise<boolean> {
  const since = { gt: thread.createdAt };
  if (await db.task.count({ where: { userId, forTaskId: taskId, createdAt: since } })) return false;
  if (await db.workspaceJob.count({ where: { userId, taskId, createdAt: since } })) return false;
  return !(await db.taskTransition.count({ where: { userId, taskId, at: since, OR: [{ reason: null }, { reason: { notIn: TEAM_REASONS } }] } }));
}

/** Whether a task is a Code thread a board task's team works in: its turns report to that task, not on their own. */
export async function teamTaskThread(db: Pick<PrismaClient, "task"> | Prisma.TransactionClient, taskId: string): Promise<boolean> {
  return Boolean((await db.task.findUnique({ where: { id: taskId }, select: { forTaskId: true } }))?.forTaskId);
}

/** The lead's turn of an assigned team started: its task goes In progress, as a run's task does when it is claimed. */
export async function teamTaskStarted(prisma: Db, threadId: string): Promise<void> {
  const thread = await prisma.task.findUnique({ where: { id: threadId }, select: { userId: true, forTaskId: true, createdAt: true } });
  if (!thread?.forTaskId) return;
  const task = await prisma.task.findFirst({ where: { id: thread.forTaskId, userId: thread.userId, deletedAt: null }, select: { id: true, status: true } });
  if (!task || !(await teamHoldsTask(prisma, thread.userId, task.id, thread))) return;
  const moved = await prisma.task.updateMany({ where: { id: task.id, owner: "agent", status: { in: ["todo", "proposed", "blocked"] } }, data: { status: "in_progress", completedAt: null } });
  if (!moved.count) return;
  await prisma.taskTransition.create({ data: { userId: thread.userId, taskId: task.id, fromStatus: task.status, toStatus: "in_progress", fromOwner: "agent", toOwner: "agent", actor: "agent", reason: TEAM_MOVED.started } });
  sseHub.publish(thread.userId, { event: "task", data: { id: task.id, action: "agent" } });
}

/** Where an assigned team stands, as the task page shows it. */
export type TeamTaskState = "queued" | "working" | "needs_you" | "paused" | "done" | "failed" | "stopped";

/**
 * Where a team stands from its lead's latest turn and the wake decision (`wakeDecision`): at work while the lead or a
 * role is (needing the person when one of them asks), paused after the wake cap, else settled. A settled team's
 * outcome is its lead's last turn's, unless that turn handed out steps that never reported (the person stopped
 * them): then it stopped.
 */
export function teamTaskState(input: { latest: Pick<WorkspaceJob, "status" | "startedAt">; first: boolean; decision: WakeDecision; delegated: boolean; asking: boolean }): TeamTaskState {
  const { latest, decision } = input;
  if (isLive(latest.status)) {
    if (latest.status === "waiting_approval" || input.asking) return "needs_you";
    // Only the lead's first turn waiting for its computer is the team not started yet; a wake waiting is the team at work.
    return input.first && (latest.status === "queued" || (latest.status === "claimed" && !latest.startedAt)) ? "queued" : "working";
  }
  if (decision.kind === "wait" || decision.kind === "wake") return input.asking ? "needs_you" : "working";
  if (decision.kind === "cap") return "paused";
  if (latest.status === "cancelled" || input.delegated) return "stopped";
  return latest.status === "succeeded" ? "done" : "failed";
}

type Standing = {
  thread: { id: string; title: string; forTaskId: string; createdAt: Date };
  /** The lead's latest turn. */
  latest: WorkspaceJob;
  /** The lead thread's turns and its roles' threads and runs, as the wake's decision reads them (roles/team-run.ts). */
  turnIds: string[];
  childTasks: Array<{ id: string }>;
  runs: Array<{ id: string; taskId: string; status: string; createdAt: Date }>;
  state: TeamTaskState;
  /** Wakes of the lead since the person's last message, for a paused team. */
  wakes: number;
};

/** An assigned team's thread, its turns, its roles' runs and where it stands; null for a thread no task's team works in. */
async function standing(prisma: Db, userId: string, threadId: string, options: { deleted?: boolean } = {}): Promise<Standing | null> {
  const thread = await prisma.task.findFirst({ where: { id: threadId, userId, ...(options.deleted ? {} : { deletedAt: null }) }, select: { id: true, title: true, forTaskId: true, createdAt: true } });
  if (!thread?.forTaskId) return null;
  const { turns, truncated } = await latestTurns(prisma, userId, thread.id);
  const last = turns.at(-1);
  const latest = last ? await prisma.workspaceJob.findUnique({ where: { id: last.id } }) : null;
  if (!latest) return null;
  const { childTasks, runs } = await childRunsOf(prisma, userId, thread.id);
  const decision = wakeDecision({
    turns,
    children: childTasks.map((child) => ({ taskId: child.id, runs: runs.filter((run) => run.taskId === child.id) })),
    stops: await teamStops(prisma, turns.map((turn) => turn.id)),
    since: truncated ? turns[0]!.createdAt : null,
  });
  const live = [latest, ...runs].filter((run) => isLive(run.status)).map((run) => run.id);
  const asking = live.length ? (await prisma.agentDecision.count({ where: { userId, status: "pending", sessionId: { in: live }, expiresAt: { gt: new Date() } } })) > 0 : false;
  // The lead's latest turn handed out steps (`ensemble_delegate`, `ensemble_message_role`): its roles' runs name it.
  const delegated = (await prisma.workspaceJob.count({ where: { userId, parentJobId: latest.id } })) > 0;
  const state = teamTaskState({ latest, first: turns.length === 1 && !truncated, decision, delegated, asking: asking || runs.some((run) => run.status === "waiting_approval") });
  return { thread: { ...thread, forTaskId: thread.forTaskId }, latest, turnIds: turns.map((turn) => turn.id), childTasks, runs, state, wakes: decision.kind === "cap" ? decision.wakes : 0 };
}

/**
 * After a run of an assigned team's thread ended (the lead's or a role's): once the team has settled, its outcome moves
 * the task as a run's end does. Done (or waiting for review when the assignment did not mark it done) when the lead's
 * last turn succeeded, blocked with the reason when it failed or the team paused, back to To do when the person stopped
 * it. Each settle is reported once (the thread keeps the lead's turn it settled on, `teamSettledJobId`, so the run's
 * end and the scheduler's sweep never both move it), and moves the task only while the agent has it, from where the
 * team left it (To do, In progress, or Blocked), when no newer attempt works on it and no one else moved it since the
 * team started (`teamHoldsTask`): a status the person set stands.
 */
export async function reportTeamTask(prisma: Db, userId: string, threadId: string): Promise<void> {
  // A thread deleted with its team at work still settles its task: its runs stopped with it.
  const found = await standing(prisma, userId, threadId, { deleted: true });
  if (!found || ["queued", "working", "needs_you"].includes(found.state)) return;
  const { thread, latest } = found;
  const state = found.state as keyof typeof TEAM_MOVED;
  const first = await prisma.workspaceJob.findFirst({ where: { userId, taskId: thread.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { context: true } });
  const markDone = teamTaskOf(first?.context)?.markDone ?? true;
  const next = state === "done" ? (markDone ? "done" : "waiting_approval") : state === "stopped" ? "todo" : "blocked";
  const question =
    state === "paused"
      ? `The team paused after ${found.wakes} rounds since your last message. Read the roles' reports in the thread, then message the lead to go on.`
      : state === "failed"
        ? (firstLine(latest.error) ?? firstLine(latest.summary) ?? "The lead stopped on an error.").slice(0, 2000)
        : null;
  const task = await prisma.$transaction(async (tx) => {
    // This settle, once: whoever comes second finds it reported.
    const claimed = await tx.task.updateMany({ where: { id: thread.id, userId, OR: [{ teamSettledJobId: null }, { teamSettledJobId: { not: latest.id } }] }, data: { teamSettledJobId: latest.id } });
    if (!claimed.count) return null;
    const task = await tx.task.findFirst({ where: { id: thread.forTaskId, userId, deletedAt: null }, select: { id: true, title: true, status: true, owner: true } });
    if (!task || task.owner !== "agent" || task.status === next || !["todo", "in_progress", "blocked"].includes(task.status)) return null;
    if (!(await teamHoldsTask(tx, userId, task.id, thread))) return null;
    const moved = await tx.task.updateMany({
      where: { id: task.id, owner: "agent", status: task.status },
      data: { status: next, completedAt: next === "done" ? new Date() : null, ...(next === "blocked" ? { blockedQuestion: { question, options: [] } as Prisma.InputJsonValue } : {}) },
    });
    if (!moved.count) return null;
    await tx.taskTransition.create({ data: { userId, taskId: task.id, fromStatus: task.status, toStatus: next, fromOwner: "agent", toOwner: "agent", actor: "agent", reason: TEAM_MOVED[state], runId: latest.runId } });
    return task;
  });
  if (!task) return;
  await appendLedger({ userId, actor: "agent", action: "task.team_settled", taskId: task.id, payload: { threadId: thread.id, jobId: latest.id, state, status: next } });
  // Like a run's end: only work that needs the person notifies. A paused team has said so already (roles/team-run.ts).
  if (next === "waiting_approval") {
    const { noticeReadyForReview } = await import("../workspace/review-notice.js");
    await noticeReadyForReview(prisma, { userId, taskId: task.id, title: task.title, summary: latest.summary, runId: latest.runId }).catch(() => undefined);
  } else if (state === "failed") {
    await prisma.notification.create({ data: { userId, kind: "agent", title: `Agent needs you: ${task.title}`.slice(0, 200), body: (question ?? "").slice(0, 300), url: `/tasks/${task.id}`, subject: `task:${task.id}` } });
  }
  sseHub.publish(userId, { event: "task", data: { id: task.id, action: "agent" } });
  sseHub.publish(userId, { event: "page", data: { taskId: task.id } });
}

/** What the task page shows of the team working on it: its newest thread, how it stands, the lead's latest turn and the links the team made. */
export type TaskTeamView = {
  threadId: string;
  title: string;
  deviceId: string | null;
  folder: string | null;
  state: TeamTaskState;
  roles: { total: number; working: number; needsYou: number; names: string[] };
  /** The lead's latest turn (the route makes it a card). */
  leadJobId: string;
  /** Pull requests, commits and branches the lead and its roles reported, newest first, each once. */
  results: Array<{ kind: string; url: string }>;
  createdAt: string;
};

/** The newest team thread working on a task, or null. */
export async function taskTeam(prisma: Db, userId: string, taskId: string): Promise<TaskTeamView | null> {
  const thread = await prisma.task.findFirst({ where: { userId, forTaskId: taskId, deletedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } });
  if (!thread) return null;
  const found = await standing(prisma, userId, thread.id);
  if (!found) return null;
  const first = await prisma.workspaceJob.findFirst({ where: { userId, taskId: thread.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { deviceId: true, externalRoot: true, context: true } });
  // Each role's thread's newest run: its role, its state, whether it asks the person.
  const newest = new Map<string, string>();
  for (const run of found.runs) newest.set(run.taskId, run.id);
  const lasts = newest.size ? await prisma.workspaceJob.findMany({ where: { userId, id: { in: [...newest.values()] } }, select: { id: true, status: true, context: true } }) : [];
  const asks = lasts.length ? await prisma.agentDecision.findMany({ where: { userId, status: "pending", sessionId: { in: lasts.map((run) => run.id) }, expiresAt: { gt: new Date() } }, select: { sessionId: true } }) : [];
  const asking = new Set(asks.map((row) => row.sessionId));
  const names = [...new Set(lasts.map((run) => childRoleOf(run.context)?.name).filter((name): name is string => Boolean(name)))];
  // The links the lead's turns and its roles' runs reported, newest first.
  const reported = await prisma.workspaceJob.findMany({
    where: { userId, OR: [{ id: { in: found.turnIds } }, { id: { in: found.runs.map((run) => run.id) } }], NOT: { results: { equals: Prisma.DbNull } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: { results: true },
  });
  const seen = new Set<string>();
  const results: Array<{ kind: string; url: string }> = [];
  for (const run of reported) {
    for (const row of Array.isArray(run.results) ? (run.results as Array<{ kind?: unknown; url?: unknown }>) : []) {
      if (typeof row?.url !== "string" || typeof row.kind !== "string" || seen.has(row.url)) continue;
      seen.add(row.url);
      results.push({ kind: row.kind, url: row.url });
    }
  }
  return {
    threadId: found.thread.id,
    title: found.thread.title,
    deviceId: first?.deviceId ?? null,
    folder: first?.deviceId ? (codeTurnOf(first.context)?.codeFolder ?? null) : (first?.externalRoot ?? null),
    state: found.state,
    roles: {
      total: newest.size,
      working: lasts.filter((run) => isLive(run.status) && run.status !== "waiting_approval" && !asking.has(run.id)).length,
      needsYou: lasts.filter((run) => run.status === "waiting_approval" || asking.has(run.id)).length,
      names,
    },
    leadJobId: found.latest.id,
    results: results.slice(0, 20),
    createdAt: found.thread.createdAt.toISOString(),
  };
}
