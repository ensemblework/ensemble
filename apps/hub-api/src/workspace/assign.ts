/**
 * Creating an agent job. Assign, Run again, and a task claimed from Ensemble on
 * the web all come through here, so trust, folder, unattended and platform
 * checks are the same for every front door.
 */
import { hasAttached, withMentionedContent } from "./mentioned.js";
import { stat } from "node:fs/promises";
import { z } from "zod";
import type { Actor, Prisma, PrismaClient } from "@prisma/client";
import { CLOUD_OFFERS, CloudPlace, cloudQuotaBlock, CODE_ENGINES, ContextTier, ENGINE_LABELS, isCloudAgent, isCodeEngine, mergeToolsOff, PullRequestPlan, pullRequestHeadRefusal, runLimits, RunPlace, runPlaceProblem, TeamChoice, ThreadSkills, ToolsOff, keptThreadSkills, type CodeEngine, type ModelTier } from "@ensemble/shared-types";
import { cloudComputer, cloudRefusal, cloudRequestFor, LOCAL_CLOUD_OWNER, threadSoFar } from "../cloud/request.js";
import { deviceAssignment } from "../devices/assign.js";
import { CLOUD_LEASE_MS, deviceOnline, serverRunnerEnabled, serverRunsOwnCode } from "../devices/constants.js";
import { folderLabels } from "../devices/labels.js";
import { publishBrowserDevice, publishDevice } from "../devices/publish.js";
import { appendLedger } from "../lib/ledger.js";
import { requireHostAccess, requireVerifiedUser } from "../lib/hosted-access.js";
import { createCappedJob } from "../lib/hosted-limits.js";
import { ModelChoiceError, providerForModel } from "../lib/model-choice.js";
import { loadSettings } from "../lib/settings.js";
import { ensembleWebOn } from "../node/web-beta.js";
import { sseHub } from "../lib/sse.js";
import { GuardError, resolveWorkFolder, sandboxAvailable, sandboxRefusal, within, workspaceRoot } from "./guard.js";
import { PATH_RULE_SOURCE, PATH_RULE_TOOL, storedMode, type RunMode } from "./trust.js";
import { trustChanged } from "./trust-share.js";
import { resolveSession } from "./sessions.js";
import { chooseSession, type Choice } from "./session-choice/choose.js";
import { activeConfig, type SessionChoiceConfig } from "./session-choice/config.js";
import { factsOf, LOCAL_SPACE, type TaskFacts } from "./session-choice/related.js";
import { jobOrigin } from "../remote/origin.js";
import { agentProjectOf, nodeProjectBrief, projectBrief, projectFolder, type AgentProject } from "./agent-projects.js";
import { currentDevice } from "../devices/successor.js";
import { kick } from "./worker.js";
import { actorFor, keysFor } from "../sharing/context.js";
import { actingAccount, assigneeOf, taskAssignmentChanged } from "../services/task-assignee.js";
import { keptTeam, resolveTeam } from "../roles/team.js";
import { isCodeThreadTask, isNodeTask } from "../lib/node-tasks.js";
import { childRoleOf, teamSnapshotOf } from "../roles/orchestration.js";

export const Assign = z.object({
  taskId: z.string().uuid(),
  /** Unset: decided from who does the work and where (`autoKind`). */
  kind: z.enum(["research", "code"]).optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  instructions: z.string().max(8000).default(""),
  repoUrl: z.string().max(500).optional(),
  folder: z.string().max(1000).optional(),
  continueFromJobId: z.string().uuid().optional(),
  branchMode: z.enum(["as-is", "existing", "new"]).default("as-is"),
  branch: z.string().max(200).optional(),
  /** `push`: no limits on git (commit, push any branch, pull requests). `local` and `commit` are limits the person picks. */
  delivery: z.enum(["local", "commit", "push"]).default("push"),
  askBeforePublish: z.boolean().default(false),
  useCredentials: z.boolean().default(false),
  /**
   * The OS sandbox, off by default. Left out: Settings → Agents → Sandbox by default, off unless the person
   * turned it on; on a server whose own runner runs code, on (`sandboxFor`, docs/24 §1).
   */
  sandbox: z.boolean().optional(),
  network: z.boolean().optional(),
  markDone: z.boolean().default(true),
  unattended: z.boolean().default(false),
  /** Ask, Review only (commands run without asking, only decisions are asked) or Run unattended. Wins over `unattended`. */
  mode: z.enum(["ask", "review", "unattended"]).optional(),
  /** `review` is the read-only grant (no writes, no network), for a folder shared read-only. */
  accessMode: z.enum(["review", "read-write"]).optional(),
  /** always saves a device path rule. task trusts only this job. none: the folder is not trusted (Ask asks there). */
  trust: z.enum(["always", "task", "none"]).optional(),
  maxMinutes: z.number().int().min(1).max(480).optional(),
  maxToolCalls: z.number().int().min(5).max(500).optional(),
  maxTurns: z.number().int().min(3).max(200).optional(),
  deviceId: z.string().uuid().optional(),
  folderLabel: z.string().max(200).optional(),
  /** A profile's place. Explicit folder, repository or continuation fields win over it. */
  place: RunPlace.optional(),
  /**
   * Who does the work: Ensemble's own agent (a model API with your key), or the person's own
   * Claude Code, Codex, Cursor agent or GitHub Copilot on their computer with their own sign-in.
   */
  engine: z.enum(["ensemble", ...CODE_ENGINES]).default("ensemble"),
  /** The model's context window where it offers more than one (GitHub Copilot's long_context). */
  contextTier: ContextTier.optional(),
  /** The model's fast mode (Claude Code, Codex): faster output, more of the plan's usage. */
  fast: z.boolean().optional(),
  /**
   * End the run in a pull request Ensemble opens into `base`, any branch (empty: the repository's
   * default branch). `branch`, when given, names the run's branch. docs/24 §5.1.
   */
  pullRequest: PullRequestPlan.optional(),
  /** In a sandboxed run, outside the work folder: read only, read and write, or nothing. Default: Settings. */
  outsideAccess: z.enum(["none", "read", "read-write"]).optional(),
  /**
   * A turn of Chat with the person's own agent: the instructions are their message, and with
   * `continueFromJobId` the agent's own session continues. Claude Code, Codex or Cursor only.
   */
  chat: z.boolean().optional(),
  /**
   * `code`: a chat turn of the Code tab's agent (docs/16 §9). Its run's ensemble MCP server also has
   * Ensemble's actions (pages, boards, diagrams, plots, tasks) in the job's space, and on a paired
   * computer `folder` is a path the computer checks against the folders Code may use there.
   */
  surface: z.literal("code").optional(),
  /**
   * A Code tab turn: the owner's run profile instructions, sent to the agent with the turn packet
   * (code-turn.ts), not shown as part of the message.
   */
  profileInstructions: z.string().max(4000).optional(),
  /**
   * A Code tab turn that forks `continueFromJobId`: a new agent session in the same folder, seeded with
   * a handoff record of the session up to that run (docs/41 §2), instead of continuing it.
   */
  fork: z.boolean().optional(),
  /**
   * An agent session (workspace/sessions.ts) to do the task in: its agent, computer and folder, and
   * the agent's own conversation, continued from the session's latest run.
   */
  session: z.string().uuid().optional(),
  /**
   * A new agent session even when one of this computer's sessions fits the task (session-choice):
   * without it, the computer that runs it may continue that session.
   */
  newSession: z.boolean().optional(),
  /**
   * The saved secrets this run may have (their names), from its run profile: the run gets only those
   * on the computer. Left out: the computer's mode decides (`ensemble secrets mode`, docs/35 §8.7).
   */
  secrets: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/)).max(100).optional(),
  /**
   * Connected-app tools this run may not use (assistant/tool-policy.ts): its profile's, a one-off choice
   * in Assign, or a Code thread's. Kept on the job, so a later profile edit leaves this run as it was.
   */
  toolsOff: ToolsOff.optional(),
  /**
   * A Code thread's skills choice (thread-skills.ts): Ensemble's switched off, the owner's added, suggestions off.
   * Kept on the job (`context.threadSkills`), so the next turn and a reopened thread take the latest.
   */
  threadSkills: ThreadSkills.optional(),
  /**
   * The agent roles (`/api/roles`) this run works with as a team, such as a Code thread's choice. Kept on
   * the job (`context.team`), so the next turn and a reopened thread take the latest.
   */
  team: TeamChoice.optional(),
  /**
   * `cloud`: run it in the coding agent's own cloud on the person's plan (Codex cloud, Copilot cloud agent,
   * Cursor cloud agents, Claude Code on the web), started from `deviceId`, where the agent is signed in
   * (cloud/request.ts, docs/43). Unset or `computer`: on the computer.
   */
  target: z.enum(["computer", "cloud"]).optional(),
  /** A cloud run's Codex environment, starting branch and pull request choice. */
  cloud: CloudPlace.optional(),
});

const ENGINE_NAME: Record<"ensemble" | CodeEngine, string> = { ensemble: "Ensemble's agent", ...ENGINE_LABELS, "cursor-agent": "Cursor's agent" };

/** A context naming the saved secrets the run may have; a scope already there (an Ensemble Node run's) wins. */
function withToolsOff(context: Prisma.InputJsonValue | undefined, toolsOff: readonly string[] | undefined): Prisma.InputJsonValue | undefined {
  if (!toolsOff?.length) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return { ...base, toolsOff: mergeToolsOff(toolsOff) } as Prisma.InputJsonValue;
}

/** A context with a Code thread's skills choice in it; none when it changes nothing. */
function withThreadSkills(context: Prisma.InputJsonValue | undefined, choice: ThreadSkills | undefined): Prisma.InputJsonValue | undefined {
  const kept = keptThreadSkills(choice);
  if (!kept) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return { ...base, threadSkills: kept } as Prisma.InputJsonValue;
}

/** A context with the run's team choice in it, kept even when the team is off so a thread remembers it. */
function withTeam(context: Prisma.InputJsonValue | undefined, team: TeamChoice | undefined): Prisma.InputJsonValue | undefined {
  if (!team) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return { ...base, team: keptTeam(team) } as Prisma.InputJsonValue;
}

function withSecrets(context: Prisma.InputJsonValue | undefined, secrets: readonly string[] | undefined): Prisma.InputJsonValue | undefined {
  if (!secrets?.length) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  if (Array.isArray(base.secrets)) return context;
  return { ...base, secrets: [...new Set(secrets)] } as Prisma.InputJsonValue;
}

/**
 * A chat turn as the job keeps it: `surface` for the Code tab's agent, and `codeFolder`, the path a
 * paired computer checks against its own Code folders (a job for this computer keeps its folder itself).
 */
export type ChatTurn = { surface?: "code"; codeFolder?: string };

/** The job's context with the run's outside-folder choice in it (a JSON column, so no migration). */
function contextWith(context: Prisma.InputJsonValue | undefined, outsideAccess: string, chat: ChatTurn | null = null, contextTier?: string | null, pullRequest?: PullRequestPlan | null, fast = false): Prisma.InputJsonValue {
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  const turn = chat ? { chat: true, ...(chat.surface ? { surface: chat.surface } : {}), ...(chat.codeFolder ? { codeFolder: chat.codeFolder } : {}) } : {};
  return { ...base, outsideAccess, ...turn, ...(contextTier === "long_context" ? { contextTier } : {}), ...(pullRequest ? { pullRequest } : {}), ...(fast ? { fast: true } : {}) } as Prisma.InputJsonValue;
}

/** A folder named by its path for a paired computer: never relative, never a name made of `..`. The computer checks the rest. */
function codeFolderPath(value: string | undefined): string {
  const path = value?.trim() ?? "";
  if (path.length > 1000 || /[\0\n\r]/.test(path) || !(path.startsWith("/") || path.startsWith("~") || /^[A-Za-z]:[\\/]/.test(path)) || path.split(/[\\/]/).includes("..")) {
    throw new GuardError("That folder is not one Code can use on that computer.");
  }
  return path;
}

/** A Code tab turn's run profile instructions and fork, kept on its job's context (code-turn.ts). */
function withCodeTurn(context: Prisma.InputJsonValue | undefined, body: Pick<AssignInput, "chat" | "surface" | "profileInstructions" | "fork" | "continueFromJobId">): Prisma.InputJsonValue | undefined {
  if (!body.chat || body.surface !== "code") return context;
  const profile = body.profileInstructions?.trim();
  const fork = body.fork === true && body.continueFromJobId ? { from: body.continueFromJobId } : null;
  if (!profile && !fork) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return { ...base, ...(profile ? { profileInstructions: profile } : {}), ...(fork ? { fork } : {}) } as Prisma.InputJsonValue;
}

function withNewSession(context: Prisma.InputJsonValue | undefined): Prisma.InputJsonValue {
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return { ...base, newSession: true } as Prisma.InputJsonValue;
}

/** A request that ends in a pull request, made consistent: a code task with commits, pushes and the internet. */
export function withPullRequest<T extends AssignInput>(body: T): T {
  const plan = body.pullRequest;
  if (!plan) return body;
  if (body.kind !== "code") throw new GuardError("A pull request comes from a code task.");
  if (body.chat) throw new GuardError("A chat message does not end in a pull request. Assign a task instead.");
  if (body.branchMode === "existing") throw new GuardError("A pull request starts its branch from the base. Name a new branch, or leave it to Ensemble.");
  if (body.accessMode === "review") throw new GuardError("A read-only run makes no commits, so it cannot open a pull request.");
  const named = body.branch?.trim() ?? "";
  const head = named ? pullRequestHeadRefusal(named, plan.base) : null;
  if (head) throw new GuardError(head);
  return { ...body, branchMode: named ? "new" : "as-is", branch: named || undefined, delivery: "push", network: true };
}
export type AssignInput = z.infer<typeof Assign>;

/** Resolve a saved place before choosing sessions or creating a job, never on a different computer. */
export async function withRunPlace(prisma: PrismaClient, userId: string, input: AssignInput): Promise<AssignInput> {
  if (input.place?.kind !== "folder") return input;
  if (input.folder?.trim() || input.folderLabel?.trim() || input.repoUrl?.trim() || input.continueFromJobId || input.session) return { ...input, place: undefined };
  const place = input.place;
  const device = input.deviceId ? await prisma.device.findFirst({ where: { id: input.deviceId, userId: actorFor(userId) ?? userId, revokedAt: null } }) : null;
  const problem = runPlaceProblem(place, input.deviceId ?? null, device ? { name: device.name, online: deviceOnline(device.lastSeenAt), folders: folderLabels(device.capabilities) } : null);
  if (problem) throw new GuardError(problem);
  return { ...input, ...(input.deviceId ? { folderLabel: place.label } : { folder: place.path! }) };
}

/**
 * How a run in an agent session takes one of its settings: keep the session's (`inherit`), the
 * agent's own default (`provider_default`), or a value named for this run (`explicit`). Kept apart so
 * leaving a setting out never resets it by accident, and naming the default never keeps the old one.
 */
export type SettingChoice<T> = { state: "inherit" } | { state: "provider_default" } | { state: "explicit"; value: T };

export type SessionChoices = {
  model: SettingChoice<string>;
  effort: SettingChoice<string>;
  context: SettingChoice<"long_context">;
  fast: SettingChoice<true>;
};

/** The settings a session's runs go with: its latest run's. */
export type SessionTuning = { model: string | null; effort: string | null; contextTier: "long_context" | null; fast: boolean };

const isDefault = (value: string) => value.trim().toLowerCase() === "default";

/**
 * A request's settings as choices: left out keeps the session's; `"default"` (and `fast: false`) is
 * the agent's own default; anything else is that value. A model counts only when the request is for
 * the session's own agent (a request made for Ensemble's agent keeps the session's model).
 */
export function sessionChoices(body: Pick<AssignInput, "model" | "reasoningEffort" | "contextTier" | "fast" | "engine">, agent: string): SessionChoices {
  const text = (value: string | undefined): SettingChoice<string> => {
    const trimmed = value?.trim();
    if (!trimmed) return { state: "inherit" };
    return isDefault(trimmed) ? { state: "provider_default" } : { state: "explicit", value: trimmed };
  };
  return {
    model: body.engine === agent ? text(body.model) : { state: "inherit" },
    effort: text(body.reasoningEffort),
    context: body.contextTier === undefined ? { state: "inherit" } : body.contextTier === "long_context" ? { state: "explicit", value: "long_context" } : { state: "provider_default" },
    fast: body.fast === undefined ? { state: "inherit" } : body.fast ? { state: "explicit", value: true } : { state: "provider_default" },
  };
}

/** The settings a run in the session goes with: each one kept, reset to the agent's default, or as named. */
export function resolveSessionTuning(session: SessionTuning, choices: SessionChoices): { model?: string; reasoningEffort?: string; contextTier?: "long_context"; fast?: true } {
  const pick = <T>(choice: SettingChoice<T>, kept: T | null): T | undefined => (choice.state === "explicit" ? choice.value : choice.state === "inherit" ? (kept ?? undefined) : undefined);
  const model = pick(choices.model, session.model && !isDefault(session.model) ? session.model : null);
  const reasoningEffort = pick(choices.effort, session.effort && !isDefault(session.effort) ? session.effort : null);
  const contextTier = pick(choices.context, session.contextTier);
  const fast = pick(choices.fast, session.fast ? (true as const) : null);
  return { ...(model ? { model } : {}), ...(reasoningEffort ? { reasoningEffort } : {}), ...(contextTier ? { contextTier } : {}), ...(fast ? { fast } : {}) };
}

/**
 * A request into an agent session: the session's agent, its model, thinking level, context window and
 * fast mode (each kept unless the request names it, `sessionChoices`), its computer under the current
 * pairing, and a continuation of its latest run, so the work happens in that folder and the agent's own
 * conversation goes on.
 */
export async function inSession(prisma: PrismaClient, userId: string, body: AssignInput): Promise<AssignInput> {
  const session = await resolveSession(prisma, { space: userId, runner: actorFor(userId) }, body.session!);
  if (!session) throw new GuardError("That agent session is not one of yours, or it no longer exists. List the sessions and pick another.");
  if (body.engine !== "ensemble" && body.engine !== session.agent) {
    throw new GuardError(`That session is ${session.agentName}'s. Leave the agent out to continue it, or start a new session with ${ENGINE_NAME[body.engine]}.`);
  }
  let deviceId: string | undefined;
  if (session.deviceId) {
    const ranOn = await prisma.device.findUnique({ where: { id: session.deviceId } });
    deviceId = (ranOn ? await currentDevice(prisma, ranOn) : null)?.id;
    if (!deviceId) throw new GuardError(`The computer that session ran on (${session.computer ?? "a paired computer"}) is no longer paired.`);
    if (body.deviceId && body.deviceId !== deviceId) throw new GuardError(`That session runs on ${session.computer ?? "another computer"}. Leave the computer out to continue it there.`);
  }
  const tuning = resolveSessionTuning(session, sessionChoices(body, session.agent));
  const { model: _model, reasoningEffort: _effort, contextTier: _context, fast: _fast, ...rest } = body;
  return {
    ...rest,
    ...tuning,
    kind: "code",
    engine: session.agent,
    continueFromJobId: session.lastJobId,
    deviceId,
    folder: undefined,
    folderLabel: undefined,
    repoUrl: undefined,
  };
}

/** A request with its kind and its sandbox decided. */
export type ResolvedAssign = AssignInput & { kind: "research" | "code"; sandbox: boolean };

/**
 * The kind of run when the request does not say. Work by a coding agent, on a paired computer, in a
 * folder, or on a server that runs code happens in a folder (`code`: the agent can research too);
 * otherwise Ensemble's agent researches and writes on the server.
 */
export function autoKind(body: Pick<AssignInput, "kind" | "engine" | "deviceId" | "folder" | "folderLabel" | "place" | "repoUrl" | "continueFromJobId" | "pullRequest" | "chat">, serverRunsCode: boolean): "research" | "code" {
  if (body.kind) return body.kind;
  const somewhere = Boolean(body.deviceId || body.folder?.trim() || body.folderLabel?.trim() || body.place?.kind === "folder" || body.repoUrl?.trim() || body.continueFromJobId || body.pullRequest || body.chat);
  return body.engine !== "ensemble" || somewhere || serverRunsCode ? "code" : "research";
}

/**
 * A request that leaves the model to the task's tier, when that tier (Settings → Models) names one of
 * the person's own coding agents: the run uses that agent, with the tier's model, thinking level and
 * context window.
 */
/**
 * Whether a task done with Auto (no agent, model or place to run named) runs in the tier's agent's own cloud: the tier
 * says so (Settings → Models, `cloud`), its agent has a cloud, and the computer it goes to starts that cloud now.
 * Anything else keeps it on the computer, as before: the tier's choice never blocks a run.
 */
export async function tierRunsInCloud(
  prisma: PrismaClient,
  userId: string,
  asked: Pick<AssignInput, "engine" | "model" | "target">,
  body: AssignInput,
  tier: Pick<ModelTier, "provider" | "cloud">,
): Promise<boolean> {
  if (!tier.cloud || asked.engine !== "ensemble" || asked.model?.trim() || asked.target) return false;
  if (body.engine !== tier.provider || !isCloudAgent(body.engine) || !body.deviceId || body.kind !== "code") return false;
  if (cloudRefusal(body)) return false;
  return cloudComputer(prisma, actorFor(userId) ?? userId, body.deviceId, body.engine).then(
    () => true,
    () => false,
  );
}

export function withTierAgent(body: AssignInput, tier: Pick<ModelTier, "provider" | "model" | "effort" | "context">): AssignInput {
  if (body.engine !== "ensemble" || body.model?.trim() || !isCodeEngine(tier.provider)) return body;
  return {
    ...body,
    engine: tier.provider,
    model: tier.model && tier.model !== "default" ? tier.model : undefined,
    ...(body.reasoningEffort || tier.effort === "default" ? {} : { reasoningEffort: tier.effort }),
    ...(body.contextTier || tier.context !== "long_context" ? {} : { contextTier: "long_context" as const }),
  };
}

/** The stored mode for a request: `mode` when given, else the older `unattended` flag; a read-only grant stays read-only. */
export function requestedMode(body: Pick<AssignInput, "kind" | "mode" | "unattended" | "accessMode">): { accessMode: "review" | "read-write" | "auto"; unattended: boolean } {
  if (body.kind !== "code") return { accessMode: "read-write", unattended: false };
  const mode: RunMode = body.mode ?? (body.unattended ? "unattended" : "ask");
  const stored = storedMode(mode);
  return body.accessMode === "review" ? { accessMode: "review", unattended: stored.unattended } : stored;
}

/**
 * Whether a run is sandboxed: as the request says, else Sandbox by default (Settings → Agents; the OS
 * sandbox is off unless the person turned it on). A run on a server whose own runner runs
 * code keeps the sandbox unless the request turns it off (docs/24 §1).
 */
export function sandboxFor(body: Pick<AssignInput, "sandbox" | "deviceId">, orchestration: { defaultExecution: string }, ownCode = serverRunsOwnCode()): boolean {
  if (body.sandbox !== undefined) return body.sandbox;
  return (!body.deviceId && ownCode) || orchestration.defaultExecution === "sandbox";
}

const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;

export interface CreateJobOptions {
  operationId?: string;
  retryOf?: string;
  /** Stored on `WorkspaceJob.context`. A job claimed from the web carries its hosted id here. */
  context?: Prisma.InputJsonValue;
  actor?: Actor;
  /**
   * The request's model, thinking level, context window and fast mode are final (a run in an agent
   * session, already resolved by `inSession`): the task's model tier adds none of its own.
   */
  keepSettings?: boolean;
  /**
   * A job claimed from the web (remote/accept.ts): the task's facts as the web knows them, the config the
   * web decides with (its setting included), and whether the person asked for a new agent session.
   */
  sessionChoice?: { facts: TaskFacts | null; config: SessionChoiceConfig | null; newSession: boolean };
  /** The job that started this one: a team lead's turn that delegated it (roles/team-run.ts). */
  parentJobId?: string;
}

/**
 * A Code tab turn's team as its job keeps it (roles/orchestration.ts): a turn working as a team gets its roles
 * resolved now (`context.teamRoles`), so an edit to a role later leaves this round as it was; a wake keeps the
 * snapshot its lead had; a turn in a role's child thread keeps its role and never leads a team, however it was sent
 * (one level only); a fork starts a thread of its own, without the role. A member's run in a space shared with them
 * leads no team (the team's threads are the space owner's). A job claimed from the web carries the web's (remote/accept.ts).
 */
async function withTeamRoles(prisma: PrismaClient, userId: string, task: { parentTaskId: string | null }, body: AssignInput, options: CreateJobOptions): Promise<CreateJobOptions> {
  if (body.chat !== true || body.surface !== "code" || body.target === "cloud" || jobOrigin(options.context) === "web") return options;
  const base = typeof options.context === "object" && options.context !== null && !Array.isArray(options.context) ? (options.context as Record<string, unknown>) : {};
  if (childRoleOf(base) || teamSnapshotOf(base)) return options;
  const previous = body.continueFromJobId && !body.fork ? await prisma.workspaceJob.findFirst({ where: { id: body.continueFromJobId, userId }, select: { context: true } }) : null;
  const role = childRoleOf(previous?.context);
  if (role) return { ...options, context: { ...base, role } as Prisma.InputJsonValue };
  if (!body.team?.on || task.parentTaskId || actorFor(userId)) return options;
  const team = await resolveTeam(prisma, userId, body.team);
  if (!team.roles.length) return options;
  return { ...options, context: { ...base, teamRoles: team } as Prisma.InputJsonValue };
}

type AssignTask = NonNullable<Awaited<ReturnType<PrismaClient["task"]["findFirst"]>>>;

/**
 * Who has the task once a run is made for it: the agent. A node's own run on a task with a node or crew
 * keeps it with them (docs/35 §6.6); anyone else's run takes it from them, and the node hears so.
 */
export async function handOver(prisma: PrismaClient, userId: string, task: AssignTask, status: AssignTask["status"], options: CreateJobOptions): Promise<AssignTask["owner"]> {
  const byNode = (options.context as { node?: { nodeId?: unknown } } | undefined)?.node?.nodeId;
  const keep = task.owner === "node" && typeof byNode === "string";
  const updated = await prisma.task.update({
    where: { id: task.id },
    data: { owner: keep ? "node" : "agent", status, completedAt: null, blockedQuestion: undefined, ...(keep ? {} : { assigneeNodeId: null, assigneeRoomId: null }) },
  });
  if (task.owner === "node" && !keep) {
    taskAssignmentChanged({ taskId: task.id, spaceId: userId, at: updated.updatedAt, before: assigneeOf(task), after: assigneeOf(updated), byAccountId: await actingAccount(prisma, userId), byNodeId: null });
  }
  return updated.owner;
}

/**
 * A run in its own git worktree of a shared folder (an Ensemble Node build, `context.mission.worktree`)
 * waits only for runs in that worktree, not for the folder's other runs: it never changes the folder itself.
 */
export function worktreeKeys(keys: string[], context: unknown): string[] {
  // A role's child thread in its own worktree of the lead's folder (roles/orchestration.ts ChildRole) leaves the folder to the others too.
  const role = childRoleOf(context)?.worktree;
  if (role) return [...keys.filter((key) => !key.startsWith("label:") && !key.startsWith("dir:")), `worktree:${role.name}`];
  const tree = (context as { mission?: { worktree?: { name?: unknown } | null } | null } | null | undefined)?.mission?.worktree;
  if (!tree || typeof tree.name !== "string" || !tree.name) return keys;
  return [...keys.filter((key) => !key.startsWith("label:")), `worktree:${tree.name}`];
}

/**
 * A run that only reads (its access mode `review` as made: a role that may not change files, a folder shared read only)
 * and works in no worktree of its own holds its folder as a reader: `read:<folder>` (`read-label:<label>`) in place of
 * `dir:` (`label:`). Readers of one folder run side by side; a run that changes it waits for them and they for it, and a
 * reader lets an older queued change go first (queue-policy.ts `sameResource`, `olderChange`).
 */
export function readOnlyKeys(keys: string[], accessMode: string, context: unknown): string[] {
  const mission = (context as { mission?: { worktree?: unknown } | null } | null | undefined)?.mission?.worktree;
  if (accessMode !== "review" || childRoleOf(context)?.worktree || mission) return keys;
  return keys.map((key) => (key.startsWith("dir:") ? `read:${key.slice(4)}` : key.startsWith("label:") ? `read-label:${key.slice(6)}` : key));
}

/**
 * A job for a paired computer. The server stores the request and does not run it.
 * Trust, unattended, and the sandbox stay on that computer.
 */
async function createDeviceJob(
  prisma: PrismaClient,
  userId: string,
  task: AssignTask,
  body: ResolvedAssign,
  provider: string,
  model: string,
  tierEffort: string | null,
  orchestration: { sandboxNetwork: boolean; maxMinutes: number | null; maxTurns: number | null; ownLimits?: readonly string[]; outsideAccess: string },
  options: CreateJobOptions,
): Promise<{ jobId: string }> {
  if (body.kind === "code" && body.branchMode !== "as-is" && (!body.branch || !BRANCH.test(body.branch))) {
    throw new GuardError("Give a valid branch name.");
  }
  // In a space shared with you, the job runs on your computer and counts against you.
  const runner = actorFor(userId);
  const owner = runner ?? userId;
  // A cloud run (docs/43): the computer only starts it and follows it, so it holds no folder and takes no turn with other runs.
  const cloudAgent = body.target === "cloud" && isCloudAgent(body.engine) ? body.engine : null;
  // A turn of the Code tab's agent names the folder it works in there by its path, or none: a new folder in that computer's workspace.
  const codeTurn = body.chat === true && body.surface === "code";
  if (cloudAgent) await cloudComputer(prisma, owner, body.deviceId!, cloudAgent, codeTurn);
  const codeFolder = codeTurn && body.folder?.trim() ? codeFolderPath(body.folder) : undefined;
  // In its cloud, a thread's next message starts a new session there with the thread so far; nothing continues on the computer.
  const continueFromJobId = cloudAgent ? undefined : body.continueFromJobId;
  const thread = cloudAgent && codeTurn ? await threadSoFar(prisma, userId, task.id) : "";
  const assigned = await deviceAssignment(prisma, owner, {
    deviceId: body.deviceId!,
    kind: body.kind,
    folder: codeTurn ? undefined : body.folder,
    folderLabel: codeTurn ? undefined : body.folderLabel,
    ...(codeFolder ? { codeFolder } : {}),
    repoUrl: body.repoUrl,
    continueFromJobId,
    engine: body.engine,
    pullRequest: Boolean(body.pullRequest),
    fork: codeTurn && body.fork === true && !cloudAgent,
    team: codeTurn && Boolean(teamSnapshotOf(options.context) || childRoleOf(options.context)),
  }, { space: userId, runner });
  // Trust is checked on that computer, where the folder is; Review only and unattended wait there for it.
  const mode = requestedMode(body);
  const baseContext = contextWith(withWebOff(withCodeTurn(withTeam(withThreadSkills(withToolsOff(withSecrets(body.newSession ? withNewSession(options.context) : options.context, body.secrets), body.toolsOff), body.threadSkills), body.team), cloudAgent ? { ...body, fork: false } : body), await nodeWebOff(prisma, options.context)), body.outsideAccess ?? orchestration.outsideAccess, codeTurn ? { surface: "code", ...(codeFolder ? { codeFolder } : {}) } : null, body.contextTier, body.pullRequest, body.fast === true);
  const job = await createCappedJob(prisma, owner, {
    data: {
      ...(options.operationId ? { operationId: options.operationId } : {}),
      userId,
      runnerAccountId: runner,
      taskId: task.id,
      kind: body.kind,
      executionMode: body.kind === "code" && !body.sandbox ? "native" : "sandbox",
      delivery: body.kind === "code" && mode.accessMode !== "review" ? body.delivery : "local",
      askBeforePublish: body.askBeforePublish && !mode.unattended,
      useCredentials: body.kind === "code" && body.useCredentials,
      // A hand-off to Claude Code on the web ends when the session starts there: its work is not done yet.
      markDone: cloudAgent === "claude-code" ? false : body.markDone,
      unattended: mode.unattended,
      accessMode: mode.accessMode,
      networkAccess: body.network ?? orchestration.sandboxNetwork,
      externalRoot: null,
      folderLabel: assigned.folderLabel,
      deviceId: assigned.deviceId,
      repoUrl: assigned.repoUrl,
      continueFromJobId: assigned.continueFrom,
      branchMode: body.branchMode,
      branch: body.branchMode === "as-is" ? "" : body.branch ?? "",
      createBranch: body.branchMode === "new",
      provider,
      model,
      reasoningEffort: body.reasoningEffort ?? (body.model ? null : tierEffort),
      instructions: body.instructions,
      resourceKeys: cloudAgent ? [] : readOnlyKeys(worktreeKeys(assigned.resourceKeys, options.context), mode.accessMode, options.context),
      maxMinutes: body.maxMinutes ?? runLimits(orchestration).maxMinutes,
      maxTurns: body.maxTurns ?? runLimits(orchestration).maxTurns,
      maxToolCalls: body.maxToolCalls ?? 80,
      ...(options.parentJobId ? { parentJobId: options.parentJobId } : {}),
      // The computer decides the session when it takes the job; the person's "new session" goes with it.
      context: cloudAgent ? ({ ...(baseContext as Record<string, unknown>), cloudRun: cloudRequestFor(cloudAgent, body.cloud, thread) } as Prisma.InputJsonValue) : baseContext,
    },
  });
  const nextStatus = ["proposed", "done", "dropped", "blocked", "waiting_approval"].includes(task.status) ? "todo" : task.status;
  const holder = await handOver(prisma, userId, task, nextStatus, options);
  if (task.owner !== holder || task.status !== nextStatus) {
    await prisma.taskTransition.create({
      data: { userId, taskId: task.id, fromStatus: task.status, toStatus: nextStatus, fromOwner: task.owner, toOwner: holder, actor: options.actor ?? "me", reason: `Assigned to the agent (${body.kind})` },
    });
  }
  await appendLedger({
    userId,
    actor: options.actor ?? "me",
    action: "task.assign_agent",
    taskId: task.id,
    payload: {
      jobId: job.id,
      kind: body.kind,
      model,
      provider,
      sandbox: job.executionMode === "sandbox",
      delivery: job.delivery,
      useCredentials: job.useCredentials,
      folder: null,
      folderLabel: assigned.folderLabel,
      repoUrl: assigned.repoUrl,
      continueFrom: assigned.continueFrom,
      deviceId: assigned.deviceId,
      retryOf: options.retryOf ?? null,
      ...(cloudAgent ? { cloud: cloudAgent } : {}),
    },
  });
  sseHub.publish(userId, { event: "task", data: { id: task.id, action: "assign" } });
  sseHub.publish(userId, { event: "workspace", data: { id: job.id } });
  publishDevice(assigned.deviceId, "job.queued", job.id);
  publishBrowserDevice(owner, assigned.deviceId);
  return { jobId: job.id };
}

/**
 * A cloud run made on the person's own computer (docs/43): no queue and no folder of its own. It is taken at once
 * by this runtime (`leaseOwner` "cloud", a lease for days) and started in the agent's cloud; a folder named by path
 * gives its repository and branch.
 */
async function createLocalCloudJob(prisma: PrismaClient, userId: string, task: AssignTask, body: ResolvedAssign, provider: string, model: string, options: CreateJobOptions): Promise<{ jobId: string }> {
  const agent = body.engine as Extract<CodeEngine, "codex" | "copilot-cli" | "cursor-agent" | "claude-code">;
  const folder = body.folder?.trim() ? await resolveWorkFolder(body.folder) : null;
  if (CLOUD_OFFERS[agent].where === "folder" && !folder) throw new GuardError(`${CLOUD_OFFERS[agent].name} starts from a folder whose branch is on GitHub. Open the app in that folder, or name it.`);
  // A cloud allowance this computer's last check reported as used up (docs/43).
  const { cachedCloudAgents } = await import("../cloud/computer/detect.js");
  const quota = cloudQuotaBlock(agent, cachedCloudAgents()?.find((row) => row.id === agent));
  if (quota) throw new GuardError(quota);
  const now = new Date();
  const { randomBytes } = await import("node:crypto");
  const job = await createCappedJob(prisma, userId, {
    data: {
      ...(options.operationId ? { operationId: options.operationId } : {}),
      userId,
      taskId: task.id,
      kind: "code",
      status: "claimed",
      leaseOwner: LOCAL_CLOUD_OWNER,
      leaseToken: randomBytes(24).toString("base64url"),
      leaseUntil: new Date(now.getTime() + CLOUD_LEASE_MS),
      claimedAt: now,
      progress: `Starting in ${CLOUD_OFFERS[agent].name}`,
      executionMode: "native",
      delivery: "push",
      askBeforePublish: false,
      markDone: agent === "claude-code" ? false : body.markDone,
      unattended: false,
      accessMode: "read-write",
      networkAccess: true,
      externalRoot: folder,
      repoUrl: body.repoUrl?.trim() || null,
      provider,
      model,
      reasoningEffort: body.reasoningEffort ?? null,
      instructions: body.instructions,
      resourceKeys: [],
      context: {
        ...((options.context as Record<string, unknown> | undefined) ?? {}),
        // The context window and fast mode picked, read as a computer's run reads them (trust.ts).
        ...(body.contextTier === "long_context" ? { contextTier: "long_context" } : {}),
        ...(body.fast === true ? { fast: true } : {}),
        cloudRun: cloudRequestFor(agent, body.cloud, body.chat === true && body.surface === "code" ? await threadSoFar(prisma, userId, task.id) : ""),
      } as Prisma.InputJsonValue,
    },
  });
  const holder = await handOver(prisma, userId, task, "in_progress", options);
  if (task.owner !== holder || task.status !== "in_progress") {
    await prisma.taskTransition.create({ data: { userId, taskId: task.id, fromStatus: task.status, toStatus: "in_progress", fromOwner: task.owner, toOwner: holder, actor: options.actor ?? "me", reason: `Assigned to ${CLOUD_OFFERS[agent].name}` } });
  }
  await appendLedger({ userId, actor: options.actor ?? "me", action: "task.assign_agent", taskId: task.id, payload: { jobId: job.id, kind: "code", model, provider, cloud: agent, folder, repoUrl: job.repoUrl, retryOf: options.retryOf ?? null } });
  sseHub.publish(userId, { event: "task", data: { id: task.id, action: "assign" } });
  sseHub.publish(userId, { event: "workspace", data: { id: job.id } });
  const { startLocalCloudRun } = await import("../cloud/computer/local.js");
  void startLocalCloudRun(prisma, job.id).catch(() => undefined);
  return { jobId: job.id };
}

/** A node's run: its id, or null for a plan's run (a mission's, with its own places); undefined when not a node's. */
function nodeOf(context: unknown): string | null | undefined {
  const value = typeof context === "object" && context !== null ? (context as { node?: { nodeId?: unknown }; mission?: unknown }) : {};
  if (!value.node && !value.mission) return undefined;
  if (value.mission) return null;
  return typeof value.node?.nodeId === "string" ? value.node.nodeId : null;
}

/**
 * A node's run made here whose owner has Ensemble's web search and reading off (node/web-beta.ts): its tools leave the
 * computer's web_search, web_read and web_map out (routes/engine.ts), and Ensemble's own agent its web_search and
 * fetch_url (workspace/tools.ts). The owner is the node's. A run a paired computer took from the web gets this from the
 * claim instead (remote/accept.ts), never from this computer's own settings.
 */
async function nodeWebOff(prisma: PrismaClient, context: unknown): Promise<boolean> {
  if (!nodeRun(context) || jobOrigin(context) === "web") return false;
  const nodeId = (context as { node?: { nodeId?: unknown } }).node?.nodeId;
  const owner = typeof nodeId === "string" ? (await prisma.nodeAgent.findUnique({ where: { id: nodeId }, select: { userId: true } }))?.userId : null;
  return owner ? !ensembleWebOn(await loadSettings(prisma, owner)) : false;
}

function withWebOff(context: Prisma.InputJsonValue | undefined, off: boolean): Prisma.InputJsonValue | undefined {
  if (!off) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return { ...base, webOff: true } as Prisma.InputJsonValue;
}

/** A run Ensemble Node plans (its own sessions and folders), not one a person or the assistant assigns. */
function nodeRun(context: unknown): boolean {
  const value = typeof context === "object" && context !== null ? (context as { node?: unknown; mission?: unknown }) : {};
  return Boolean(value.node || value.mission);
}

/**
 * Whether a new run may continue a session it was not told to (session-choice/choose.ts): a run by the
 * person's own agent on this computer that would otherwise start a new session in a new folder. Decided
 * where the run happens, so never for a job made here for a paired computer: that computer decides when it
 * takes the job.
 */
function mayChoose(input: AssignInput, options: CreateJobOptions): boolean {
  if (input.deviceId || process.env.ENSEMBLE_DESKTOP !== "1") return false;
  if (input.session || input.continueFromJobId || input.chat || input.pullRequest || input.kind === "research") return false;
  return !(input.folder?.trim() || input.folderLabel?.trim() || input.repoUrl?.trim() || nodeRun(options.context) || options.retryOf);
}

/** The session choice for a new run here, or null when none is made (not eligible, turned off, a failure). */
async function chooseFor(prisma: PrismaClient, userId: string, task: AssignTask, input: AssignInput, tier: ModelTier, options: CreateJobOptions, linkedSessions: boolean): Promise<Choice | null> {
  if (!mayChoose(input, options)) return null;
  const engine = withTierAgent(input, tier).engine;
  if (!isCodeEngine(engine)) return null;
  const claimed = options.sessionChoice;
  const config = claimed?.config ?? (await activeConfig());
  // A claim carries the web's setting in its config; a run of this computer's own follows its settings.
  if (!config.enabled || (!claimed && !linkedSessions)) return null;
  // A claim's facts are the web's (this computer has no copy of the account's records); without them, no choice.
  const facts = claimed ? claimed.facts : jobOrigin(options.context) === "web" ? null : await factsOf(prisma, userId, task.id, input.instructions, { space: LOCAL_SPACE, runner: null });
  if (!facts) return null;
  return chooseSession(prisma, { space: userId, runner: actorFor(userId) }, {
    task: { facts, title: task.title, description: task.description, notes: task.notes, instructions: input.instructions },
    engine,
    config,
    newSession: Boolean(input.newSession || claimed?.newSession),
  }).catch(() => null);
}

/** The earlier work a new session gets when the session it would continue is too full to (session-choice). */
function withHandover(instructions: string, handover: NonNullable<Choice["handover"]>): string {
  const note = `(Related earlier work, “${handover.title.slice(0, 120)}”, done in another session: ${handover.summary.slice(0, 1500)})`;
  return [instructions.trim(), note].filter(Boolean).join("\n\n").slice(0, 8000);
}

/**
 * The project brief a run by the person's own agent brings to its project's folder (agent-projects.ts):
 * the one a claim from the web carries, else this database's, when the task is in a project.
 */
async function projectFor(prisma: PrismaClient, userId: string, task: AssignTask, options: CreateJobOptions, enabled: boolean, fresh = true): Promise<Omit<AgentProject, "folder"> | null> {
  // A node's run that gets a new folder works in the node's project folder (nodeProjectBrief); a plan's runs keep their places.
  const node = nodeOf(options.context);
  if (node !== undefined) {
    if (!node || !fresh || !enabled) return null;
    const claimedNode = agentProjectOf(options.context);
    if (claimedNode) return claimedNode.id === node ? { id: claimedNode.id, name: claimedNode.name, brief: claimedNode.brief, hash: claimedNode.hash } : null;
    return jobOrigin(options.context) === "web" ? null : nodeProjectBrief(prisma, node).catch(() => null);
  }
  const claimed = agentProjectOf(options.context);
  if (claimed) return { id: claimed.id, name: claimed.name, brief: claimed.brief, hash: claimed.hash };
  return enabled && task.projectId ? projectBrief(prisma, userId, task.projectId).catch(() => null) : null;
}

/** The job's context with what was decided for it here: how it chose its session, its project. */
function withDecided(context: Prisma.InputJsonValue | undefined, choice: Choice | null, project: AgentProject | null): Prisma.InputJsonValue | undefined {
  if (!choice && !project) return context;
  const base = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
  return {
    ...base,
    ...(choice ? { sessionChoice: { decision: choice.decision, band: choice.band, sessionId: choice.session?.id ?? null, title: choice.title, why: choice.why, note: choice.note } } : {}),
    ...(project ? { agentProject: project } : {}),
  } as Prisma.InputJsonValue;
}

/**
 * A board task assigned with its team on (not a turn of a thread, not Ensemble Node's): its team's lead thread
 * starts instead of a run alone (roles/team-assign.ts).
 */
export function assignsTeam(input: Pick<AssignInput, "team" | "chat">, task: { sourceRef: string }, options: CreateJobOptions): boolean {
  if (!input.team?.on || !input.team.roleIds.length || input.chat) return false;
  return !isCodeThreadTask(task) && !isNodeTask(task) && !nodeRun(options.context) && jobOrigin(options.context) !== "web";
}

export async function createJob(prisma: PrismaClient, userId: string, input: AssignInput, options: CreateJobOptions = {}): Promise<{ jobId: string; threadId?: string } | null> {
  await requireVerifiedUser(keysFor(userId));
  const task = await prisma.task.findFirst({ where: { id: input.taskId, userId, deletedAt: null } });
  if (!task) return null;
  const settings = await loadSettings(prisma, userId);
  if (assignsTeam(input, task, options)) {
    const { startTeam } = await import("../roles/team-assign.js");
    // Null: no role left to hand work to, so the run goes ahead alone.
    const started = await startTeam(prisma, userId, task, input, settings, options);
    if (started) return started;
  }
  input = await withRunPlace(prisma, userId, input);
  // A Code tab message working as a team that names no agent: the lead role's agent, checked on that computer (roles/team-assign.ts).
  if (input.chat === true && input.surface === "code" && input.team?.on && input.target !== "cloud" && !task.parentTaskId && !actorFor(userId) && jobOrigin(options.context) !== "web") {
    const { withLeadAgent } = await import("../roles/team-assign.js");
    input = await withLeadAgent(prisma, userId, input);
  }
  const tier = settings.models[task.complexity];
  const choice = await chooseFor(prisma, userId, task, input, tier, options, settings.orchestration.linkedSessions !== false);
  let requested: AssignInput = input;
  if (choice?.decision === "continue" && choice.session) {
    // A session that can no longer take the run leaves it to start a new one.
    requested = await inSession(prisma, userId, { ...input, session: choice.session.id }).catch(() => input);
    if (requested === input) {
      choice.decision = "new";
      choice.session = null;
      choice.title = null;
      choice.note = "unavailable";
      choice.record = { ...choice.record, decision: "new", continuedJobId: null, note: "unavailable" };
    }
  }
  const continuesLink = requested !== input;
  if (choice?.handover) requested = { ...requested, instructions: withHandover(requested.instructions, choice.handover) };
  if (choice) options = { ...options, context: withDecided(options.context, choice, null) };
  if (choice && continuesLink) {
    await appendLedger({ userId, actor: options.actor ?? "me", action: "task.session_linked", taskId: task.id, payload: { sessionId: choice.session!.id, band: choice.band, why: choice.why } });
  }
  options = await withTeamRoles(prisma, userId, task, input, options);
  const tiered = withTierAgent(input.session ? await inSession(prisma, userId, input) : requested, tier);
  const kinded = withPullRequest({ ...tiered, kind: autoKind(tiered, serverRunnerEnabled() && !actorFor(userId)) });
  const body: ResolvedAssign = { ...kinded, sandbox: sandboxFor(kinded, settings.orchestration) };
  // The tier's agent in its own cloud (Settings → Models), for a task done with Auto: only when the computer can start it.
  if (await tierRunsInCloud(prisma, userId, input, body, tier)) body.target = "cloud";
  const claudeCode = body.engine !== "ensemble";
  const engineName = ENGINE_NAME[body.engine];
  if (claudeCode && body.kind !== "code") throw new GuardError(`${engineName} works on code tasks. Pick Ensemble's agent for research.`);
  if (body.surface === "code" && !body.chat) throw new GuardError("The Code tab's agent works one message at a time: send it as a chat turn.");
  // A Code tab message carries what it @mentions, read in full where the records are (workspace/mentioned.ts). One
  // from the web comes with what the web read, which this computer has no copy of, and goes to the agent as it came.
  if (body.surface === "code" && !(jobOrigin(options.context) === "web" && hasAttached(body.instructions))) {
    body.instructions = await withMentionedContent(prisma, userId, body.instructions);
  }
  if (body.chat && !claudeCode) throw new GuardError("Chat runs with your own coding agent (Claude Code, Codex, Cursor, GitHub Copilot, Grok Build, OpenCode, Gemini CLI, Antigravity, Mistral Vibe, Qwen Code or Kimi Code) on your own sign-in. Ensemble's agent chats in Ensemble Code with a model key.");
  if (body.target === "cloud") {
    const refusal = cloudRefusal(body);
    if (refusal) throw new GuardError(refusal);
  }
  // The engine is stored as the run's provider; its model is the engine's own name for one, or its default.
  // A model named here keeps its own provider (never the tier's): see lib/model-choice.ts.
  let provider: string;
  try {
    provider = claudeCode ? body.engine : body.model ? providerForModel(settings, body.model, body.provider) : tier.provider;
  } catch (error) {
    if (error instanceof ModelChoiceError) throw new GuardError(error.message);
    throw error;
  }
  const model = claudeCode ? body.model?.trim() || "default" : body.model || tier.model;
  // A run in an agent session keeps the session's settings (or the ones named): the tier adds none.
  const sessionRun = Boolean(input.session) || continuesLink || options.keepSettings === true;
  // A job on the tier's own model takes the tier's context window as it takes its thinking level (Settings → Models).
  if (!sessionRun && !body.contextTier && !body.model && provider === tier.provider && model === tier.model && tier.context === "long_context") body.contextTier = "long_context";
  // The tier's thinking level belongs to its own provider: another engine or model family does not take it.
  const tierEffort = provider === tier.provider && !sessionRun ? tier.effort : null;
  if (body.deviceId) return createDeviceJob(prisma, userId, task, body, provider, model, tierEffort, settings.orchestration, options);
  // This server's runner belongs to the space's owner. Someone it is shared with runs on their own computer.
  if (actorFor(userId)) throw new GuardError("In a shared space, the agent runs on your own computer. Pick one of your paired computers.");
  await requireHostAccess(userId, "Host workspace execution");
  // A cloud run of this computer's own Hub (the CLI's /run, the desktop app): started here at once, in the agent's cloud.
  if (body.target === "cloud" && isCloudAgent(body.engine)) return createLocalCloudJob(prisma, userId, task, body, provider, model, options);

  if (provider === "cursor") throw new GuardError("Cursor cannot run tasks on this computer. Pick a chat model for the agent.");
  if (claudeCode && process.env.ENSEMBLE_DESKTOP !== "1") {
    throw new GuardError(`${engineName} runs on your own computer with your own sign-in. Pick one of your paired computers.`);
  }
  if (body.kind === "code" && !serverRunnerEnabled()) throw new GuardError("This Ensemble runs code on your computer. Pick a paired computer.");
  // A sandboxed run needs this computer's OS sandbox. Without one it is refused with the reason and the fix,
  // never run unsandboxed behind the person's back.
  if (body.kind === "code" && body.sandbox && !sandboxAvailable()) throw new GuardError(sandboxRefusal());

  let externalRoot: string | null = null;
  let repoUrl: string | null = null;
  let continueFrom: string | null = null;
  const resourceKeys: string[] = [];
  if (body.kind === "code") {
    if (body.continueFromJobId) {
      const previous = await prisma.workspaceJob.findFirst({ where: { id: body.continueFromJobId, userId }, select: { id: true, kind: true, continueFromJobId: true, externalRoot: true, repoPath: true } });
      if (!previous || previous.kind !== "code") throw new GuardError("Pick an earlier code task to continue from.");
      // A role's thread in its own worktree: made again from its branch when the team's clean-up removed it. A claim from
      // the web had it made as this computer took it, from a folder checked there (remote/accept.ts `teamWorktree`).
      const role = childRoleOf(options.context);
      if (role?.worktree && jobOrigin(options.context) !== "web") {
        const { ensureRoleWorktree } = await import("../roles/team-worktrees.js");
        await ensureRoleWorktree(userId, role, role.worktree.source).catch((error: unknown) => {
          throw new GuardError(`${error instanceof Error ? error.message : String(error)}`.slice(0, 600));
        });
      }
      continueFrom = previous.id;
      let rootId = previous.id;
      let parent = previous.continueFromJobId;
      for (let hops = 0; parent && hops < 50; hops += 1) {
        rootId = parent;
        parent = (await prisma.workspaceJob.findUnique({ where: { id: parent }, select: { continueFromJobId: true } }))?.continueFromJobId ?? null;
      }
      resourceKeys.push(previous.externalRoot ? `dir:${previous.externalRoot}` : `chain:${rootId}`);
      // Its folder too, so it waits while another run is changing that folder (folder-claims.ts).
      if (!previous.externalRoot && previous.repoPath) resourceKeys.push(`dir:${previous.repoPath}`);
    } else if (body.folder?.trim()) {
      externalRoot = await resolveWorkFolder(body.folder);
      resourceKeys.push(`dir:${externalRoot}`);
    } else if (body.repoUrl?.trim()) {
      const value = body.repoUrl.trim();
      if (value.startsWith("/")) {
        const real = await resolveWorkFolder(value).catch(async (error) => {
          const base = await workspaceRoot();
          if (within(base, value)) return value;
          throw error;
        });
        await stat(`${real}/.git`).catch(() => {
          throw new GuardError("That folder is not a git repository.");
        });
        repoUrl = real;
      } else if (/^(https:\/\/|git@)[\w.@:/~-]+$/.test(value) || /^[\w.-]+\/[\w.-]+$/.test(value)) {
        repoUrl = /^[\w.-]+\/[\w.-]+$/.test(value) ? `https://github.com/${value}.git` : value;
      } else {
        throw new GuardError("Give a repository URL (https://github.com/owner/repo) or owner/repo.");
      }
    }
    if (body.branchMode !== "as-is") {
      if (!body.branch || !BRANCH.test(body.branch)) throw new GuardError("Give a valid branch name.");
    }
  }

  // A project's task by the person's own agent works in the project's folder when it would get a new one,
  // and brings the project's brief to whichever folder it works in (agent-projects.ts).
  let project: AgentProject | null = null;
  if (body.kind === "code" && isCodeEngine(body.engine) && !body.chat) {
    const fresh = !continueFrom && !externalRoot && !repoUrl;
    const brief = await projectFor(prisma, userId, task, options, settings.orchestration.projectFolders !== false, fresh);
    if (brief) {
      project = { ...brief, ...(fresh ? { folder: await projectFolder(await workspaceRoot(), brief) } : {}) };
      // Runs in one project's folder take turns, as runs continuing one session do.
      if (project.folder) resourceKeys.push(`dir:${project.folder}`);
    }
  }

  const { accessMode, unattended } = requestedMode(body);
  const review = accessMode === "review";

  const job = await createCappedJob(prisma, userId, {
    data: {
      ...(options.operationId ? { operationId: options.operationId } : {}),
      userId,
      taskId: task.id,
      kind: body.kind,
      executionMode: body.kind === "code" && !body.sandbox ? "native" : "sandbox",
      delivery: body.kind === "code" && !review ? body.delivery : "local",
      askBeforePublish: body.askBeforePublish && !unattended,
      useCredentials: body.kind === "code" && body.useCredentials && !review,
      markDone: body.markDone,
      unattended,
      accessMode,
      networkAccess: review ? false : (body.network ?? settings.orchestration.sandboxNetwork),
      externalRoot,
      repoUrl,
      continueFromJobId: continueFrom,
      branchMode: body.branchMode,
      branch: body.branchMode === "as-is" ? "" : body.branch ?? "",
      createBranch: body.branchMode === "new",
      provider,
      model,
      reasoningEffort: body.reasoningEffort ?? (body.model ? null : tierEffort),
      instructions: body.instructions,
      resourceKeys: readOnlyKeys(resourceKeys, accessMode, options.context),
      maxMinutes: body.maxMinutes ?? runLimits(settings.orchestration).maxMinutes,
      maxTurns: body.maxTurns ?? runLimits(settings.orchestration).maxTurns,
      maxToolCalls: body.maxToolCalls ?? 80,
      ...(options.parentJobId ? { parentJobId: options.parentJobId } : {}),
      context: contextWith(withWebOff(withCodeTurn(withTeam(withThreadSkills(withToolsOff(withDecided(withSecrets(options.context, body.secrets), null, project), body.toolsOff), body.threadSkills), body.team), body), await nodeWebOff(prisma, options.context)), body.outsideAccess ?? settings.orchestration.outsideAccess, body.chat === true ? (body.surface === "code" ? { surface: "code" } : {}) : null, body.contextTier, body.pullRequest, body.fast === true),
    },
  });
  // The decision and every candidate's signals, kept to calibrate the weights (session-choice/config.ts).
  if (choice) await prisma.sessionChoice.create({ data: { ...choice.record, userId, jobId: job.id } }).catch(() => undefined);
  if (externalRoot && body.trust === "always") {
    await prisma.decisionRule.create({
      data: { userId, source: PATH_RULE_SOURCE, toolName: PATH_RULE_TOOL, pattern: externalRoot, decision: "allow", sessionId: null },
    });
    trustChanged(prisma);
  } else if (externalRoot && body.trust === "task") {
    await prisma.decisionRule.create({
      data: { userId, source: PATH_RULE_SOURCE, toolName: PATH_RULE_TOOL, pattern: externalRoot, decision: "allow", sessionId: job.id },
    });
  }
  const nextStatus = ["proposed", "done", "dropped", "blocked", "waiting_approval"].includes(task.status) ? "todo" : task.status;
  const holder = await handOver(prisma, userId, task, nextStatus, options);
  if (task.owner !== holder || task.status !== nextStatus) {
    await prisma.taskTransition.create({
      data: { userId, taskId: task.id, fromStatus: task.status, toStatus: nextStatus, fromOwner: task.owner, toOwner: holder, actor: options.actor ?? "me", reason: `Assigned to the agent (${body.kind})` },
    });
  }
  await appendLedger({
    userId,
    actor: options.actor ?? "me",
    action: "task.assign_agent",
    taskId: task.id,
    payload: {
      jobId: job.id,
      kind: body.kind,
      model,
      provider,
      sandbox: job.executionMode === "sandbox",
      delivery: job.delivery,
      useCredentials: job.useCredentials,
      folder: externalRoot,
      repoUrl,
      continueFrom,
      retryOf: options.retryOf ?? null,
      sandboxed: job.executionMode === "sandbox" && sandboxAvailable(),
      ...(options.context === undefined ? {} : { context: options.context }),
    },
  });
  sseHub.publish(userId, { event: "task", data: { id: task.id, action: "assign" } });
  sseHub.publish(userId, { event: "workspace", data: { id: job.id } });
  kick();
  return { jobId: job.id };
}
