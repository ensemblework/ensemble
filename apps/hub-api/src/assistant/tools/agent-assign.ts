/**
 * Putting a task in an agent's hands from the chat: the same request the Assign dialog and Quick
 * assign send (`createJob`, workspace/assign.ts), under the person's run profile. A run on a paired
 * computer is queued for that computer, which checks it again against its own folders and rules
 * (docs/25). The assistant never runs commands itself.
 */
import { z } from "zod";
import { CLOUD_OFFERS, CODE_ENGINES, isCloudAgent, isCodeEngine, parseCloudAgents, pickRunProfile, runPlaceLabel, runPlaceProblem, type RunPlace, type RunProfile } from "@ensemble/shared-types";
import { cloudRefusal } from "../../cloud/request.js";
import { deviceOnline, serverRunnerEnabled } from "../../devices/constants.js";
import { deviceEngines, deviceOpensPullRequests, folderLabels, repositoryLabels } from "../../devices/labels.js";
import { repoAddress, repoBranch } from "../../devices/assign.js";
import { isPaused } from "../../lib/activity.js";
import { actorFor } from "../../sharing/context.js";
import { Assign, autoKind, createJob, tierRunsInCloud, withTierAgent } from "../../workspace/assign.js";
import { loadSettings } from "../../lib/settings.js";
import { listSessions, resolveSession, type AgentSession } from "../../workspace/sessions.js";
import { defineTool, toolOk, ToolBlockedError, type ToolContext } from "../types.js";
import { makerProblem } from "../../lib/agent-fit.js";
import { computerAgents } from "../../subscriptions/turn.js";
import { engineName, profileLine } from "./code.js";

const Engine = z.enum(["ensemble", ...CODE_ENGINES]);
const PAIR_A_COMPUTER = "Pair a computer first: Settings → Connected computers (/settings?tab=connections#devices), or install the desktop app or the CLI and sign in.";

export type Computer = { id: string; name: string; platform: string; online: boolean; folders: string[]; repositories: string[]; engines: string[]; pullRequests: boolean; clouds: string[] };

/** The person's paired computers, most recently seen first. In a shared space, their own ones. */
export async function pairedComputers(ctx: ToolContext): Promise<Computer[]> {
  const owner = actorFor(ctx.userId) ?? ctx.userId;
  const rows = await ctx.prisma.device.findMany({
    where: { userId: owner, revokedAt: null },
    orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
    select: { id: true, name: true, platform: true, lastSeenAt: true, capabilities: true },
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    platform: row.platform,
    online: deviceOnline(row.lastSeenAt),
    folders: folderLabels(row.capabilities),
    repositories: repositoryLabels(row.capabilities),
    engines: deviceEngines(row.capabilities),
    pullRequests: deviceOpensPullRequests(row.capabilities),
    // The agents' own clouds it can start a run in now (docs/43).
    clouds: parseCloudAgents(row.capabilities).filter((cloud) => cloud.ready).map((cloud) => CLOUD_OFFERS[cloud.id].name),
  }));
}

function savedProfiles(ctx: ToolContext): { list: RunProfile[]; fallback: RunProfile } {
  return { list: ctx.settings.runProfiles, fallback: pickRunProfile(ctx.settings) };
}

/** A profile the person named (id, exact name, then a name containing the words), else their default. */
export function chooseProfile(ctx: ToolContext, wanted?: string): RunProfile {
  const { list, fallback } = savedProfiles(ctx);
  const key = wanted?.trim().toLowerCase().replace(/\s+profile$/, "");
  if (!key || key === "default") return fallback;
  const found =
    list.find((profile) => profile.id.toLowerCase() === key || profile.name.toLowerCase() === key) ??
    list.find((profile) => profile.name.toLowerCase().includes(key) || key.includes(profile.name.toLowerCase()));
  if (found) return found;
  if (key === "quick" && !list.length) return fallback;
  throw new ToolBlockedError(
    list.length ? `There is no run profile called “${wanted}”. Their profiles: ${list.map((profile) => `“${profile.name}”`).join(", ")}.` : `There are no saved run profiles yet, so “${wanted}” does not exist; the built-in Quick settings are used.`,
    "Ask which profile to use, or leave profile out for their default.",
  );
}

export type Where = { deviceId?: string; computer?: Computer };

/** The profile's saved folder, when this assignment uses it: it names no folder, repository or session, and does not ask for its own checkout. */
export function savedFolderOf(profile: RunProfile, input: { folder?: string; repoUrl?: string; place?: "checkout"; session?: unknown }): Extract<RunPlace, { kind: "folder" }> | undefined {
  if (profile.place?.kind !== "folder" || input.session || input.folder?.trim() || input.repoUrl?.trim() || input.place === "checkout") return undefined;
  return profile.place;
}

const UNPAIRED = "This profile's computer is no longer paired. Choose another computer in Settings → Run profiles.";

/**
 * Where the run happens: the computer named, the profile's computer, this server when it can, else a paired
 * computer. With `savedFolder` (the run works in the profile's saved folder) only the profile's computer will
 * do, so an unpaired one is refused instead of replaced; whether it is online is checked once the place is known.
 */
export async function chooseComputer(ctx: ToolContext, profile: RunProfile, engine: z.infer<typeof Engine>, wanted?: string, savedFolder = false): Promise<Where> {
  const computers = await pairedComputers(ctx);
  const named = wanted?.trim();
  if (named && named.toLowerCase() !== "any") {
    const key = named.toLowerCase();
    const found = computers.find((row) => row.id === named || row.name.toLowerCase() === key) ?? computers.find((row) => row.name.toLowerCase().includes(key));
    if (!found) {
      if (savedFolder && named === profile.deviceId) throw new ToolBlockedError(UNPAIRED);
      throw new ToolBlockedError(
        computers.length ? `No paired computer is called “${named}”. Paired: ${computers.map((row) => `“${row.name}”`).join(", ")}.` : `No computer is paired. ${PAIR_A_COMPUTER}`,
        "Ask which computer, or use \"any\" for their usual one.",
      );
    }
    return { deviceId: found.id, computer: found };
  }
  const profiled = profile.deviceId ? computers.find((row) => row.id === profile.deviceId) : undefined;
  if (profiled) return { deviceId: profiled.id, computer: profiled };
  if (savedFolder && profile.deviceId) throw new ToolBlockedError(UNPAIRED);
  // A saved folder without a computer is a path on this server.
  if (savedFolder && !named) return {};
  // Ensemble's agent with no computer to go to researches and writes on the server.
  if (!named && engine === "ensemble" && (serverRunnerEnabled() || !computers.length)) return {};
  const picked = computers.find((row) => row.online) ?? computers[0];
  if (!picked) throw new ToolBlockedError(`No computer is paired, so there is nowhere to run ${engineName(engine)}. ${PAIR_A_COMPUTER}`);
  return { deviceId: picked.id, computer: picked };
}

export const AssignInput = z
  .object({
    taskId: z.string().uuid().describe("The task: from an @task mention, the open task, or hub_list_tasks."),
    profile: z.string().min(1).max(60).optional().describe("A run profile's name or id when the person names one. Leave out for their default profile."),
    computer: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("A paired computer's name or id when the person names one; \"any\" when they say to run it on their computer, laptop or machine without naming it. Leave out to follow the profile."),
    agent: Engine.optional().describe("Only when the person names who should do the work: ensemble (Ensemble's agent), claude-code, codex, cursor-agent or copilot-cli (GitHub Copilot). Leave out to follow the profile."),
    mode: z.enum(["ask", "review", "unattended"]).optional().describe("Only when the person says: ask (asks before commands), review (asks only for decisions), unattended."),
    repoUrl: z.string().max(500).optional().describe("A repository to clone and work in (https URL or owner/repo), e.g. from the task's page."),
    folder: z.string().max(200).optional().describe("One of the computer's shared folder names (hub_list_agent_options). Never a path. Leave folder and repoUrl out to use the profile's saved place."),
    place: z.literal("checkout").optional().describe("Only when the person asks for its own checkout instead of the profile's saved folder. A named folder, repository or session still wins."),
    instructions: z.string().max(6000).optional().describe("What to do, how to check it, what done looks like. The profile's own instructions are added."),
    model: z.string().max(120).optional().describe("Only when the person names a model for the agent (e.g. gpt-5.6-luna for GitHub Copilot). Leave out to follow the profile."),
    effort: z.string().max(20).optional().describe("Only when the person names a thinking level (low, medium, high, xhigh, max). Leave out to follow the profile."),
    context: z.enum(["default", "long_context"]).optional().describe("long_context when the person asks for the long (1M) context window, for Claude Code or GitHub Copilot models that have one."),
    branch: z.string().max(200).optional().describe("Only when the person names the branch to work on: a new branch with exactly that name (made from the pull request's base when there is one)."),
    session: z
      .string()
      .uuid()
      .optional()
      .describe("An agent session's id from hub_list_agent_sessions, when the person wants the work done in that session (“continue in the session where Claude fixed the login”, “give it to that Copilot session”). The task then goes to that session's agent, computer and folder, and the agent continues its own conversation; leave agent, computer and folder out."),
    newSession: z.boolean().optional().describe("true only when the person asks for a fresh session. Without it, a task that mentions or depends on another task the same agent worked on (in the same project) continues that task's session."),
    pullRequest: z
      .object({
        base: z.string().max(200).default("").describe("The branch the pull request goes into, as the person says (any branch, e.g. testing or main). Empty: the repository's default branch."),
        merge: z.enum(["ask", "auto", "never"]).default("ask").describe("ask: open it, then ask the person on Needs me before merging; auto: merge when its checks pass (only when the person says to merge it); never: leave it open."),
      })
      .optional()
      .describe("When the person wants the work to end in a pull request Ensemble opens (and merges if they say so) after the agent finishes. Without it the agent can still push, open and merge pull requests itself when the instructions ask (git choice No limits)."),
    where: z
      .enum(["computer", "cloud"])
      .optional()
      .describe("cloud when the person asks to run it in the agent's own cloud on their plan (“run it in Codex cloud”, “give it to Copilot's cloud agent”, “on Cursor's cloud”, “Claude Code on the web”, “run it in the cloud”): it starts from their computer and keeps going when that computer is off, which suits long work. Only Codex, GitHub Copilot, Cursor and Claude Code have one; the computers list says which clouds each can start now. computer when they ask for their computer. Leave out to follow the profile, and with Auto the task's tier (Settings → Models may send a tier's tasks to its agent's cloud)."),
  })
  .strict();
export type AssignInput = z.infer<typeof AssignInput>;

export type Plan = {
  title: string;
  profile: RunProfile;
  engine: z.infer<typeof Engine>;
  where: Where;
  body: z.infer<typeof Assign>;
  session: AgentSession | null;
  /** With Auto: the cloud the task's tier sends it to (Settings → Models, workspace/assign.ts `tierRunsInCloud`). */
  tierCloud?: string | null;
};

/** The request hub_assign_to_agent sends, under the person's run profile; Ensemble Node's session tools use it too (node/sessions.ts). */
export async function plan(ctx: ToolContext, input: AssignInput): Promise<Plan> {
  const task = await ctx.prisma.task.findFirst({ where: { id: input.taskId, userId: ctx.userId, deletedAt: null }, select: { id: true, title: true, complexity: true } });
  if (!task) throw new ToolBlockedError("That task is not on the board. Use the @task mention's id or hub_list_tasks.");
  const profile = chooseProfile(ctx, input.profile);
  const session = input.session ? await resolveSession(ctx.prisma, { space: ctx.userId, runner: actorFor(ctx.userId) }, input.session) : null;
  if (input.session && !session) throw new ToolBlockedError("That agent session is not one of theirs, or no longer exists.", "List them again with hub_list_agent_sessions.");
  const engine = session?.agent ?? input.agent ?? profile.engine;
  // The agent's own cloud (docs/43): asked for, or the profile's, for the profile's own agent.
  const inCloud = !session && (input.where === "cloud" || (input.where === undefined && profile.target === "cloud" && engine === profile.engine));
  // The place first: a named folder, repository or session wins over the profile's saved folder.
  const saved = savedFolderOf(profile, { ...input, session });
  const place = saved ?? (!session && !input.folder?.trim() && !input.repoUrl?.trim() && input.place === "checkout" ? { kind: "checkout" as const } : undefined);
  const where: Where = session
    ? session.deviceId
      ? await chooseComputer(ctx, profile, engine, session.deviceId).catch(() => {
          throw new ToolBlockedError(`The computer that session ran on (${session.computer ?? "a paired computer"}) is no longer paired, so the session cannot go on.`, "Assign the task without a session to start a new one.");
        })
      : {}
    : await chooseComputer(ctx, profile, engine, input.computer, Boolean(saved));
  if (place?.kind === "folder") {
    if (profile.deviceId !== (where.deviceId ?? null)) throw new ToolBlockedError("This profile's folder belongs to another computer. Choose a folder on the computer you named.");
    const problem = runPlaceProblem(place, where.deviceId ?? null, where.computer ?? null);
    if (problem) throw new ToolBlockedError(problem);
  }
  const kind = autoKind({ engine, deviceId: where.deviceId, place, folder: input.folder, repoUrl: input.repoUrl, pullRequest: input.pullRequest }, serverRunnerEnabled() && !actorFor(ctx.userId));
  if (input.folder && where.computer && !where.computer.folders.includes(input.folder.trim())) {
    throw new ToolBlockedError(
      `“${where.computer.name}” has no shared folder called “${input.folder}”.${where.computer.folders.length ? ` Its folders: ${where.computer.folders.map((name) => `“${name}”`).join(", ")}.` : " It has not shared any folders."}`,
      "Pass repoUrl to work in a fresh clone, or leave folder out for a fresh empty folder.",
    );
  }
  // A session keeps its own model and tuning: only what the person names here changes them.
  const fromProfile = !session && engine === profile.engine;
  const model = profile.model.trim();
  const [provider, modelId] = model.includes("::") ? model.split("::", 2) : [undefined, model];
  const body = Assign.parse({
    taskId: task.id,
    kind,
    engine,
    ...(place ? { place } : {}),
    ...(session ? { session: session.id } : {}),
    ...(input.newSession ? { newSession: true } : {}),
    ...(model && fromProfile ? (engine === "ensemble" ? { ...(provider ? { provider } : {}), model: modelId } : { model }) : {}),
    ...(profile.effort !== "default" && fromProfile ? { reasoningEffort: profile.effort } : {}),
    ...(engine !== "ensemble" && fromProfile && profile.context ? { contextTier: profile.context } : {}),
    ...(engine !== "ensemble" && fromProfile && profile.fast ? { fast: true } : {}),
    instructions: [profile.instructions, input.instructions].filter((part) => part?.trim()).join("\n\n"),
    markDone: profile.markDone,
    network: profile.network,
    ...(profile.maxMinutes ? { maxMinutes: profile.maxMinutes } : {}),
    ...(profile.maxToolCalls ? { maxToolCalls: profile.maxToolCalls } : {}),
    ...(profile.maxTurns ? { maxTurns: profile.maxTurns } : {}),
    ...(kind === "code"
      ? {
          branchMode: profile.branchMode,
          ...(profile.branchMode === "new" ? { branch: `ensemble/task-${task.id.slice(0, 8)}-${Date.now().toString(36)}` } : {}),
          delivery: profile.delivery,
          askBeforePublish: profile.askBeforePublish,
          mode: input.mode ?? profile.mode,
          sandbox: profile.sandbox,
          useCredentials: profile.useCredentials,
          // The saved secrets the profile names: the run gets only those on the computer (docs/35 §8.7).
          ...(profile.secrets?.length ? { secrets: profile.secrets } : {}),
          ...(profile.toolsOff?.length ? { toolsOff: profile.toolsOff } : {}),
        }
      : {}),
    ...(where.deviceId ? { deviceId: where.deviceId } : {}),
    ...(input.repoUrl?.trim() ? { repoUrl: repoAddress(input.repoUrl) } : {}),
    ...(input.folder?.trim() ? (where.deviceId ? { folderLabel: input.folder.trim() } : { folder: input.folder.trim() }) : {}),
    // What the person named in this request wins over the profile.
    ...(input.model?.trim() && engine !== "ensemble" ? { model: input.model.trim() } : {}),
    ...(input.effort?.trim() && input.effort !== "default" ? { reasoningEffort: input.effort.trim() } : {}),
    ...(input.context && engine !== "ensemble" ? { contextTier: input.context } : {}),
    ...(kind === "code" && (input.pullRequest ?? profile.pullRequest) ? { pullRequest: input.pullRequest ?? profile.pullRequest! } : {}),
    ...(kind === "code" && input.branch?.trim() ? { branchMode: "new" as const, branch: input.branch.trim() } : {}),
    // A link to a branch (`…/tree/testing`) is that branch, checked out as it is, unless a branch or a pull request was named.
    ...(kind === "code" && !input.branch?.trim() && !(input.pullRequest ?? profile.pullRequest) && input.repoUrl && repoBranch(input.repoUrl) ? { branchMode: "existing" as const, branch: repoBranch(input.repoUrl)! } : {}),
    // A cloud run delivers its own way (a branch, a pull request or a diff there): no pull request of Ensemble's.
    // Asked for the computer: a tier set to run in its agent's cloud does not move it there.
    ...(input.where === "computer" && !session ? { target: "computer" as const } : {}),
    ...(inCloud ? { target: "cloud" as const, pullRequest: undefined, cloud: { ...(engine === profile.engine ? profile.cloud : {}), ...(input.repoUrl && repoBranch(input.repoUrl) ? { base: repoBranch(input.repoUrl)! } : {}) } } : {}),
  });
  if (inCloud) {
    const refusal = cloudRefusal(body);
    if (refusal) throw new ToolBlockedError(refusal);
  }
  // Another maker's model in an agent that runs one maker's (GPT-6.1 Sol in Claude Code) is refused before a run is made.
  if (isCodeEngine(engine) && body.model) {
    const device = where.deviceId ? await ctx.prisma.device.findUnique({ where: { id: where.deviceId }, select: { capabilities: true } }) : null;
    const agents = device ? computerAgents(device).agents : [];
    const wrongMaker = makerProblem(engine, body.model, agents.find((agent) => agent.id === engine), agents);
    if (wrongMaker) throw new ToolBlockedError(wrongMaker.message, wrongMaker.remedy);
  }
  // Auto: the task's tier may send it to its agent's cloud, as createJob decides it; said in the preview and the reply.
  let tierCloud: string | null = null;
  if (engine === "ensemble" && !session && !inCloud) {
    const tier = (await loadSettings(ctx.prisma, ctx.userId)).models[task.complexity];
    const tiered = tier ? withTierAgent(body, tier) : body;
    if (tier && (await tierRunsInCloud(ctx.prisma, ctx.userId, body, { ...tiered, kind: "code" }, tier)) && isCloudAgent(tier.provider)) tierCloud = CLOUD_OFFERS[tier.provider].name;
  }
  return { title: task.title, profile, engine, where, body, session, tierCloud };
}

/** The agent's cloud the plan runs in: asked for, the profile's, or the task's tier's under Auto; null on a computer. */
function cloudOf(found: Plan): string | null {
  if (found.body.target === "cloud" && isCloudAgent(found.engine)) return CLOUD_OFFERS[found.engine].name;
  return found.tierCloud ?? null;
}

export function describePlan(found: Plan): string {
  const place = found.where.computer ? `on ${found.where.computer.name}${found.where.computer.online ? "" : " (offline now: it starts when that computer is back)"}` : "on Ensemble's server";
  const work = found.session
    ? `, in its session “${found.session.title}” (${found.session.folder})`
    : found.body.repoUrl
      ? `, in a fresh clone of ${found.body.repoUrl}`
      : found.body.folderLabel || found.body.place?.kind === "folder"
        ? `, in its “${found.body.folderLabel ?? (found.body.place?.kind === "folder" ? found.body.place.label : "")}” folder`
        : "";
  const mode = found.body.mode && found.body.mode !== found.profile.mode ? ` (mode: ${found.body.mode === "unattended" ? "Run unattended" : found.body.mode === "review" ? "Review only" : "Ask"})` : "";
  const pull = found.body.pullRequest
    ? ` · then a pull request${found.body.branch ? ` from ${found.body.branch}` : ""} into ${found.body.pullRequest.base || "the default branch"}, ${found.body.pullRequest.merge === "auto" ? "merged when its checks pass" : found.body.pullRequest.merge === "ask" ? "merged if you approve on Needs me" : "left open"}`
    : "";
  const cloudName = cloudOf(found);
  if (cloudName) {
    const from = found.where.computer ? `, started from ${found.where.computer.name}${found.where.computer.online ? "" : " (offline now: it starts when that computer is back)"}` : "";
    return `Run “${found.title}” in ${cloudName}${from}${work} · profile ${profileLine(found.profile)}${found.tierCloud ? " · the task's tier runs there (Settings, Models)" : ""}`;
  }
  return `Assign “${found.title}” to ${engineName(found.engine)} ${place}${work} · profile ${profileLine(found.profile)}${mode}${pull}`;
}

export const agentAssignTools = [
  defineTool({
    name: "hub_list_agent_sessions",
    area: "tasks",
    description:
      "The person's coding-agent sessions, most recently active first: each is one conversation with their own Claude Code, Codex, Cursor, GitHub Copilot or other agent on a computer, carried across the tasks continued in it. Each has an id, the agent and model, computer, folder, the first and latest task, a one or two line summary of what it did or is doing, and whether it is working, waiting for them, queued or idle. Use it when they ask what their agents are doing or have done, or name a session to continue (“the session where Claude fixed the login”); then hub_assign_to_agent with session.",
    input: z
      .object({
        taskId: z.string().uuid().optional().describe("Only sessions that worked on this task."),
        query: z.string().max(200).optional().describe("Words to match in the tasks, summary, folder, agent or computer."),
        limit: z.number().int().min(1).max(50).default(12),
      })
      .strict(),
    isWrite: false,
    risk: "low",
    async run(ctx, input) {
      const sessions = await listSessions(ctx.prisma, { space: ctx.userId, runner: actorFor(ctx.userId) }, { taskId: input.taskId, query: input.query, limit: input.limit });
      return toolOk(
        sessions.length ? `${sessions.length} agent session(s).` : "No agent sessions yet: a session starts when their own coding agent runs a task.",
        {
          sessions: sessions.map((session) => ({
            id: session.id,
            agent: session.agentName,
            model: session.model === "default" ? null : session.model,
            computer: session.computer ?? (session.deviceId ? "a paired computer" : "this computer"),
            folder: session.folder,
            firstTask: session.title,
            latestTask: session.latestTask,
            summary: session.summary,
            status: session.status,
            lastActive: session.lastActiveAt,
            tasks: session.tasks,
            runs: session.runs,
          })),
        },
      );
    },
  }),
  defineTool({
    name: "hub_list_agent_options",
    area: "tasks",
    description:
      "Before assigning a task to an agent: the person's run profiles (which one is the default, and what each allows) and their paired computers (online or not, the folder names each one shares, which of those are shared as repositories, the coding agents it can run, the branches it opens pull requests into, and the agents' own clouds it can start a run in). Read this when they name a profile or computer, or ask what is available.",
    input: z.object({}).strict(),
    isWrite: false,
    risk: "low",
    async run(ctx) {
      const { list, fallback } = savedProfiles(ctx);
      const computers = await pairedComputers(ctx);
      const profiles = (list.length ? list : [fallback]).map((profile) => ({
        id: profile.id,
        name: profile.name,
        default: profile.id === fallback.id,
        agent: engineName(profile.kind === "research" ? "ensemble" : profile.engine),
        computer: profile.deviceId ? (computers.find((row) => row.id === profile.deviceId)?.name ?? "a computer no longer paired") : null,
        place: profile.place ?? { kind: "checkout" },
        placeSummary: runPlaceLabel(profile.place, computers.find((row) => row.id === profile.deviceId)?.name),
        problem: runPlaceProblem(profile.place, profile.deviceId, computers.find((row) => row.id === profile.deviceId) ?? null),
        summary: profileLine(profile),
      }));
      return toolOk(`${profiles.length} run profile(s), ${computers.length} paired computer(s).`, {
        profiles,
        computers: computers.map(({ id, name, platform, online, folders, repositories, engines, pullRequests, clouds }) => ({ id, name, platform, online, folders, repositories, engines, pullRequests, clouds })),
        serverRuns: serverRunnerEnabled(),
      });
    },
  }),
  defineTool({
    name: "hub_assign_to_agent",
    area: "tasks",
    description:
      "Assign a task to an agent so it does the work: Ensemble's agent, or the person's own Claude Code, Codex, Cursor agent or GitHub Copilot on their paired computer (“do this on my machine”, “have an agent do it”, “assign it to Copilot”). Uses their default run profile unless they name one (profile), and that profile's computer unless they name one (computer; \"any\" for “my computer/laptop/machine”). Pass repoUrl when the work is in a repository named on the task, or folder when it is one the computer shares as a repository. When the person wants a pull request (“make branch A, open a PR against testing, merge it”), pass branch and pullRequest {base, merge}: Ensemble pushes the branch, opens the pull request into any branch they name and merges it (merge: auto when they say to merge it; ask to confirm on Needs me first; never to leave it open). With the profile's git choice No limits the agent itself may also commit, push any branch and open or merge pull requests; its questions reach the person. Pass session (an id from hub_list_agent_sessions) to do the task in that agent session: same agent, computer and folder, and the agent continues its own conversation. Pass where: cloud to run it in the agent's own cloud on their plan (Codex cloud, Copilot cloud agent, Cursor cloud agents, Claude Code on the web) when they ask. Always waits for Apply.",
    input: AssignInput,
    isWrite: true,
    risk: "medium",
    outsideTransaction: true,
    alwaysHold: true,
    async prepare(ctx, input) {
      // The preview names one computer and profile; Apply must use those, not whatever is first by then.
      const found = await plan(ctx, input);
      return { ...input, profile: found.profile.id, ...(found.where.deviceId ? { computer: found.where.deviceId } : {}) };
    },
    async preview(ctx, input) {
      return describePlan(await plan(ctx, input));
    },
    async run(ctx, input) {
      const found = await plan(ctx, input);
      if (found.body.deviceId && ctx.app.redis && (await isPaused(ctx.app.redis, ctx.userId))) {
        throw new ToolBlockedError("The agent is paused. Resume it before assigning work to a computer.");
      }
      let created;
      try {
        created = await createJob(ctx.prisma, ctx.userId, found.body, { actor: "agent" });
      } catch (error) {
        // Trust, sandbox, engine and folder refusals are the person's to resolve; say exactly what.
        throw new ToolBlockedError(error instanceof Error ? error.message : String(error));
      }
      if (!created) throw new ToolBlockedError("That task is not on the board.");
      const place = found.where.computer ? ` on ${found.where.computer.name}` : "";
      const cloudName = cloudOf(found);
      const offline = found.where.computer && !found.where.computer.online ? " That computer is offline; the run starts when it is back." : "";
      return toolOk(
        cloudName
          ? `Sent “${found.title}” to ${cloudName}, started from ${found.where.computer?.name ?? "this computer"} with the “${found.profile.name}” profile. It keeps going there when that computer is off.${offline}`
          : `Assigned “${found.title}” to ${engineName(found.engine)}${place} with the “${found.profile.name}” profile.${offline}`,
        { jobId: created.jobId, taskId: found.body.taskId, agent: engineName(found.engine), computer: found.where.computer?.name ?? null, profile: found.profile.name },
        { href: `/tasks/${found.body.taskId}`, invalidate: ["tasks", "workspace"] },
      );
    },
  }),
];
