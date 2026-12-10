/**
 * Runs an assistant turn (or a one-off completion) on the person's own AI subscription
 * (docs/30 §8): on this computer when this is the desktop runtime, else on a paired computer
 * that has the agent, through the relay. The caller supplies the tools; this file picks the
 * computer and turns its problems into words.
 */
import type { Device } from "@prisma/client";
import { ASSISTANT_RELAY_API, ASSISTANT_TURN_ALL_WEB, ASSISTANT_TURN_FILES, ASSISTANT_TURN_LAST_MESSAGE, ASSISTANT_TURN_FOLLOW_UPS, ASSISTANT_TURN_MAX_TURNS, ASSISTANT_TURN_NODE_TOOLS, ASSISTANT_TURN_OTHERS, ASSISTANT_TURN_OWN_TOOLS, ASSISTANT_TURN_SESSIONS, ASSISTANT_TURNS_MIN, parseSubscriptionAgents, SUBSCRIPTION_INFO, SUBSCRIPTION_PROVIDERS, type Settings, type SubscriptionAgent, type SubscriptionProvider } from "@ensemble/shared-types";
import { deviceOnline } from "../devices/constants.js";
import { logAi } from "../lib/ai-activity.js";
import { prisma as defaultPrisma } from "../lib/prisma.js";
import { AGENT_EXIT, ComputerOffline, RuntimeError } from "../lib/runtime-error.js";
import { loadSettings as computerSettings } from "../remote/store.js";
import { currentScope, keysFor } from "../sharing/context.js";
import { AgentTurnError, OWN_WEB_AGENTS, PARK_STOP, runAgentTurn, type AgentTurnResult, type AgentTurnSpec } from "./agents.js";
import { OWN_WEB_CALL_AGENTS } from "./own-web.js";
import { runServerPhrase } from "./agent-mcp.js";
import type { OwnAnswer, OwnAsk, OwnToolEvent, ToolAnswer, ToolSpec } from "./bridge.js";
import type { NodeTurnPolicy } from "./node-own-tools.js";
import { PARK_GRACE_MS, runOnComputer } from "./relay.js";
import type { TurnFile } from "./turn-files.js";

type Prismaish = Pick<typeof defaultPrisma, "device">;

/**
 * The computer that runs a turn: this one (desktop runtime) or a paired one, by its Ensemble name; this one's
 * paired device id when it has one. Never the system's host name: records and cards name a computer as Ensemble does.
 */
export type TurnComputer = { local: true; name: string; deviceId: string | null } | { local: false; id: string; name: string; agent: SubscriptionAgent | null; turns: number; relay?: number };

/** This computer as Ensemble knows it: the name it pairs with and its device id once paired (remote/store.ts). */
export function thisComputer(): Extract<TurnComputer, { local: true }> {
  const settings = computerSettings();
  return { local: true, name: settings.deviceName.trim() || "this computer", deviceId: settings.deviceId };
}

const isDesktopRuntime = () => process.env.ENSEMBLE_DESKTOP === "1";

export function computerAgents(device: Pick<Device, "capabilities">): { turns: number; relay: number; agents: SubscriptionAgent[] } {
  const caps = (device.capabilities ?? {}) as { assistantTurns?: unknown; assistantRelay?: unknown; agents?: unknown };
  return {
    turns: typeof caps.assistantTurns === "number" ? caps.assistantTurns : 0,
    relay: typeof caps.assistantRelay === "number" ? caps.assistantRelay : 0,
    agents: parseSubscriptionAgents(caps.agents),
  };
}

/**
 * Whose paired computers a turn may use: the acting person's, never a space owner's when the
 * space was shared with them (that would spend the owner's subscription).
 */
export function deviceOwners(userId: string): string[] {
  const scope = currentScope();
  const owners = [keysFor(userId)];
  if (scope && scope.spaceId === userId && scope.access.kind === "owner" && scope.accountId !== userId) owners.push(scope.accountId);
  return owners;
}

const since = (date: Date | null): string => {
  if (!date) return "never";
  const minutes = Math.round((Date.now() - date.getTime()) / 60_000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `${Math.round(hours / 24)} days ago`;
};

/**
 * Whether the person's agent searches and reads the web itself in a turn (Ensemble's web beta off, node/web-beta.ts):
 * Claude Code, Codex and Copilot always (`OWN_WEB_AGENTS`); Cursor's agent and OpenCode, whose web calls the computer
 * recognises (own-web.ts `OWN_WEB_CALL_AGENTS`), where every online computer of the person's that has the agent checks
 * them (`ASSISTANT_TURN_ALL_WEB`), or on this computer. Any other agent, or an older computer, keeps today's turn, with
 * Ensemble's web tools, so no agent loses web search.
 */
export async function agentSearchesItself(prisma: Prismaish, userId: string, agent: SubscriptionProvider): Promise<boolean> {
  if (OWN_WEB_AGENTS.has(agent)) return true;
  // Only the agents whose web calls the computer recognises (own-web.ts); any other keeps Ensemble's web tools.
  if (!OWN_WEB_CALL_AGENTS.has(agent)) return false;
  if (isDesktopRuntime()) return true;
  const devices = await prisma.device.findMany({ where: { userId: { in: deviceOwners(userId) }, revokedAt: null } });
  const able = devices.filter((device) => deviceOnline(device.lastSeenAt) && computerAgents(device).agents.some((row) => row.id === agent));
  return able.length > 0 && able.every((device) => computerAgents(device).turns >= ASSISTANT_TURN_ALL_WEB);
}

/** The paired computer for this agent: the chosen one when it can, else the most recently seen that can; or why none can. */
export async function pickComputer(prisma: Prismaish, userId: string, agent: SubscriptionProvider, preferred: string | null): Promise<TurnComputer> {
  const label = SUBSCRIPTION_INFO[agent].label;
  if (isDesktopRuntime()) return thisComputer();
  const devices = await prisma.device.findMany({ where: { userId: { in: deviceOwners(userId) }, revokedAt: null }, orderBy: { lastSeenAt: "desc" } });
  if (!devices.length) {
    throw new RuntimeError(
      `${label} runs on your own computer with your ${label} sign-in. Install Ensemble there (the desktop app, or the ensemble CLI) and sign in with this account, then try again. Or pick a model with an API key in Settings → Models.`,
      409,
    );
  }
  const online = devices.filter((device) => deviceOnline(device.lastSeenAt));
  if (!online.length) {
    const last = devices[0]!;
    throw new ComputerOffline(`${label} runs on your computer, and none is online. ${last.name} was last seen ${since(last.lastSeenAt)}. Open Ensemble on it (the desktop app, or \`ensemble\` in a terminal), then try again.`, last.name);
  }
  const ordered = preferred ? [...online.filter((device) => device.id === preferred), ...online.filter((device) => device.id !== preferred)] : online;
  const able = ordered.filter((device) => computerAgents(device).turns >= ASSISTANT_TURNS_MIN);
  if (!able.length) {
    throw new RuntimeError(`Update Ensemble on ${ordered[0]!.name} to use your ${label} subscription from here (the CLI 0.3.10 or the desktop app 0.3.7).`, 409);
  }
  const withAgent = able.map((device) => ({ device, found: computerAgents(device).agents.find((row) => row.id === agent) ?? null })).filter((row) => row.found);
  const ready = withAgent.find((row) => row.found!.signedIn !== false);
  if (ready) return { local: false, id: ready.device.id, name: ready.device.name, agent: ready.found, turns: computerAgents(ready.device).turns, relay: computerAgents(ready.device).relay };
  if (withAgent.length) {
    throw new RuntimeError(`${label} is not signed in on ${withAgent[0]!.device.name}. Open Settings → Models → Your AI subscriptions and press Sign in next to ${label}.`, 409);
  }
  const info = SUBSCRIPTION_INFO[agent];
  throw new RuntimeError(`${able[0]!.name} does not have ${label}. ${info.install.label} there (${info.install.url}) and sign in, or pick another model in Settings → Models.`, 409);
}

/** The thinking level to send: only one the agent says it takes for this model. */
export function effortFor(agent: SubscriptionAgent | null, model: string | null, effort: string | null | undefined): string | null {
  if (!effort || effort === "default") return null;
  if (!agent) return effort;
  const perModel = agent.models.find((row) => row.id === model)?.efforts;
  const allowed = perModel ?? agent.efforts;
  if (!allowed?.length) return null;
  if (!allowed.includes(effort)) throw new RuntimeError(`${model || "This model"} does not take thinking “${effort}”. Choose one of ${allowed.join(", ")} in Settings → Models.`, 409);
  return effort;
}

/** Whether a tier set to this agent and model chose the model's long context window (Settings → Models). */
export function tierContext(settings: Pick<Settings, "models">, agent: SubscriptionProvider, model: string | null): boolean {
  return (["easy", "medium", "high", "max"] as const).some((name) => {
    const tier = settings.models[name];
    return tier.provider === agent && tier.model === (model ?? tier.model) && tier.context === "long_context";
  });
}

export type SubscriptionTurnInput = {
  userId: string;
  settings: Pick<Settings, "models">;
  agent: SubscriptionProvider;
  model: string | null;
  effort?: string | null;
  system: string;
  prompt: string;
  /** The chat so far, for an agent that starts a new session (or on a computer that keeps none). */
  history?: string;
  /** The chat's id: the computer keeps one agent session per chat. Absent for a one-off completion. */
  sessionKey?: string;
  /** How many messages the chat had before this one. */
  position?: number;
  /**
   * Another message of a turn that ran on `computerId` (none: this computer, on the desktop runtime), at that turn's
   * `position`: it goes there or nowhere (`followUpComputer`), and only into the session that took the turn.
   */
  followUp?: { computerId?: string };
  /** An Ensemble Node's project, whose folder its chats share (agents.ts `SessionGroup`), and how long its sessions are kept unused. */
  group?: { id: string; name: string };
  keepDays?: number;
  /** A new session's name in the agent's own app (the chat's title). */
  title?: string;
  /** The agent's own web search and page reading, on the person's plan. */
  ownWeb?: boolean;
  /**
   * ...for Cursor's agent and the ACP agents too, on a computer that checks their fetches (`ASSISTANT_TURN_ALL_WEB`):
   * Ensemble's web beta is off (node/web-beta.ts), so the agent's own web is the node's only one.
   */
  allWeb?: boolean;
  /**
   * All the agent's own tools (its shell, files and web): judged only by Ensemble's hard floor in a chat, Ask
   * Ensemble or a routine; by the node's folder policy in an Ensemble Node's turn (`node`).
   */
  ownTools?: boolean;
  /** An Ensemble Node's turn: how its agent's own calls are judged on the computer (node-own-tools.ts). */
  node?: NodeTurnPolicy;
  /** A turn someone other than the person can steer (agents.ts `others`): none of their own MCP servers on the computer, or no turn. */
  others?: boolean;
  /** False: the AI activity log keeps the answer's length only, not its text (handwriting readings). */
  logOutput?: boolean;
  /** The instructions for a computer too old to keep the agent's own tools (they say it has only Ensemble's). */
  systemWithoutOwnTools?: string;
  tools: ToolSpec[];
  /** The most turns the agent takes (a one-off completion's); absent, no limit where the computer takes none. */
  maxTurns?: number;
  call: (name: string, input: unknown) => Promise<ToolAnswer>;
  /** A node's turn: asks its owner about one of the agent's own calls on `computer` (node/own-tool-asks.ts). */
  ask?: (request: OwnAsk, computer: { id: string; name: string }) => Promise<OwnAnswer>;
  /** A node's turn: each of the agent's own calls as it starts and ends. */
  onOwnTool?: (event: OwnToolEvent) => void;
  /** A node's turn whose ask was not answered in time: parks it once the agent has that answer (its run then stops). */
  onPark?: () => void;
  /** Whether the node's turn parked: stopping its run then keeps the agent's session for the turn the answer wakes. */
  parked?: () => boolean;
  onDelta?: (text: string) => void;
  onStatus?: (text: string) => void;
  signal?: AbortSignal;
  prisma?: Prismaish;
  /**
   * Files attached to the person's message. A computer that takes files gets `list` and reads
   * each with `read`; an older one gets `fallback` (Ensemble's text of them) after the prompt.
   */
  files?: { list: TurnFile[]; read: (id: string) => Promise<Uint8Array | null>; fallback: string };
};

/** What the turn's computer can still read in one prompt (`Spec` in remote/assistant.ts). */
const PROMPT_MAX = 400_000;

/** The prompt and files for this computer: the files themselves where it takes them, else Ensemble's text of them. */
export function turnFiles(computer: TurnComputer, prompt: string, files: SubscriptionTurnInput["files"]): Pick<AgentTurnSpec, "prompt" | "files"> {
  if (!files) return { prompt };
  if (computer.local || computer.turns >= ASSISTANT_TURN_FILES) return files.list.length ? { prompt, files: files.list } : { prompt };
  const fallback = files.fallback.trim();
  if (!fallback) return { prompt };
  const room = PROMPT_MAX - prompt.length - 2;
  const cut = "\n[The rest of the files' text did not fit.]";
  return { prompt: `${prompt}\n\n${fallback.length <= room ? fallback : `${fallback.slice(0, Math.max(0, room - cut.length))}${cut}`}` };
}

/** The message and the chat so far: a session on the computer when it keeps one, else the chat folded in front of the message. */
export function turnSession(computer: TurnComputer, input: Pick<SubscriptionTurnInput, "prompt" | "history" | "sessionKey" | "position" | "group" | "keepDays" | "title" | "followUp">): Pick<AgentTurnSpec, "prompt" | "session"> {
  const history = input.history?.trim() ?? "";
  if (input.sessionKey && (computer.local || computer.turns >= ASSISTANT_TURN_SESSIONS)) {
    return {
      prompt: input.prompt,
      session: {
        key: input.sessionKey,
        // Another message of a turn never starts a session, so it needs no chat so far.
        history: input.followUp ? "" : history,
        ...(input.position === undefined ? {} : { position: input.position }),
        ...(input.group ? { group: input.group } : {}),
        ...(input.keepDays ? { keepDays: input.keepDays } : {}),
        ...(input.title?.trim() ? { title: input.title.trim().slice(0, 200) } : {}),
        ...(input.followUp ? { resume: "only" as const } : {}),
      },
    };
  }
  return { prompt: history ? `${history}\n\n---\n\n${input.prompt}` : input.prompt };
}

/** Another message of a turn cannot go where the turn ran (`followUpComputer`): it is not sent anywhere else. */
export class FollowUpUnavailable extends RuntimeError {
  constructor(name: string) {
    super(`${name} cannot take another message of this turn now.`, 409);
  }
}

/**
 * The computer for another message of a turn: the one that ran it (`computerId`; on the desktop runtime this one,
 * named by its paired device id when it has one), still online, with the agent signed in, and new enough to keep
 * that message in the turn's session (`ASSISTANT_TURN_FOLLOW_UPS`). Never another computer: another one's session
 * of the chat did not take the turn.
 */
export async function followUpComputer(prisma: Prismaish, userId: string, agent: SubscriptionProvider, computerId: string | undefined): Promise<TurnComputer> {
  if (isDesktopRuntime()) {
    const here = thisComputer();
    if (computerId && computerId !== here.deviceId) throw new FollowUpUnavailable(here.name);
    return here;
  }
  if (!computerId) throw new FollowUpUnavailable("The computer that ran this turn");
  const device = await prisma.device.findFirst({ where: { id: computerId, userId: { in: deviceOwners(userId) }, revokedAt: null } });
  if (!device) throw new FollowUpUnavailable("The computer that ran this turn");
  const { turns, relay, agents } = computerAgents(device);
  const found = agents.find((row) => row.id === agent) ?? null;
  if (!deviceOnline(device.lastSeenAt) || turns < ASSISTANT_TURN_FOLLOW_UPS || !found || found.signedIn === false) throw new FollowUpUnavailable(device.name);
  return { local: false, id: device.id, name: device.name, agent: found, turns, relay };
}

/**
 * The first `assistantTurns` whose Ensemble keeps the person's own MCP servers out of a turn someone else can
 * steer on `agent`: Claude Code never loads them, Codex and Copilot leave them out from `ASSISTANT_TURN_FOLLOW_UPS`,
 * Cursor's agent and the ACP agents from `ASSISTANT_TURN_OTHERS`.
 */
function othersTurnsFrom(agent: SubscriptionProvider): number {
  if (agent === "claude-code") return ASSISTANT_TURNS_MIN;
  return agent === "codex" || agent === "copilot-cli" ? ASSISTANT_TURN_FOLLOW_UPS : ASSISTANT_TURN_OTHERS;
}

/**
 * `ownTools`: the computer that ran the turn kept the agent's own tools (one too old for them runs it with Ensemble's only).
 * `resumable`: it ran in the chat's session there and takes another message of the same turn in it (`followUp`, assistant/agent.ts).
 */
/** Agents whose older computers join every message of a turn into its reply (Claude Code and Codex never did). */
const JOINED_REPLIES: ReadonlySet<SubscriptionProvider> = new Set(SUBSCRIPTION_PROVIDERS.filter((id) => id !== "claude-code" && id !== "codex"));

/** Whether this computer sends a turn's reply with every message of the turn joined (before `ASSISTANT_TURN_LAST_MESSAGE`). */
export function joinsMessages(computer: TurnComputer, agent: SubscriptionProvider): boolean {
  return !computer.local && computer.turns < ASSISTANT_TURN_LAST_MESSAGE && JOINED_REPLIES.has(agent);
}

/**
 * `joined`: the reply has every message of the turn in it (an older computer, `joinsMessages`); a node's turn then
 * takes the progress narration before its answer out (node/reply.ts `dropNarration`).
 */
export async function runSubscriptionTurn(input: SubscriptionTurnInput): Promise<AgentTurnResult & { computer: string; computerId?: string; ownTools: boolean; resumable: boolean; joined: boolean }> {
  const label = SUBSCRIPTION_INFO[input.agent].label;
  const prisma = input.prisma ?? defaultPrisma;
  const computer = input.followUp ? await followUpComputer(prisma, input.userId, input.agent, input.followUp.computerId) : await pickComputer(prisma, input.userId, input.agent, input.settings.models.computer ?? null);
  // An older Ensemble there would load the person's own MCP servers in such a turn.
  if (input.others && !computer.local && computer.turns < othersTurnsFrom(input.agent)) {
    throw new RuntimeError(`Update Ensemble on ${computer.name}: the version there would give ${label} your own MCP servers when it answers other people or in rooms they read.`, 409);
  }
  const turn = turnSession(computer, input);
  // A node's turn keeps the agent's own tools only where the computer judges them by the node's policy and asks its owner.
  const capable = computer.local || computer.turns >= ASSISTANT_TURN_NODE_TOOLS;
  const ownTools = input.ownTools === true && (computer.local || computer.turns >= (input.node ? ASSISTANT_TURN_NODE_TOOLS : ASSISTANT_TURN_OWN_TOOLS));
  // No turn limit of Ensemble's own; an older computer takes at most ASSISTANT_TURN_MAX_TURNS.
  const maxTurns = capable ? input.maxTurns : Math.min(input.maxTurns ?? ASSISTANT_TURN_MAX_TURNS, ASSISTANT_TURN_MAX_TURNS);
  const spec: AgentTurnSpec = {
    agent: input.agent,
    model: input.model && input.model !== "default" ? input.model : null,
    effort: effortFor(computer.local ? null : computer.agent, input.model, input.effort),
    system: input.ownTools && !ownTools && input.systemWithoutOwnTools ? input.systemWithoutOwnTools : input.system,
    ...turnFiles(computer, turn.prompt, input.files),
    ...(turn.session ? { session: turn.session } : {}),
    tools: input.tools,
    ...(maxTurns ? { maxTurns } : {}),
    ...(input.ownWeb && (OWN_WEB_AGENTS.has(input.agent) || (input.allWeb === true && OWN_WEB_CALL_AGENTS.has(input.agent) && (computer.local || computer.turns >= ASSISTANT_TURN_ALL_WEB))) ? { ownWeb: true } : {}),
    ...(ownTools ? { ownTools: true } : {}),
    ...(ownTools && input.node ? { node: input.node } : {}),
    ...(input.others ? { others: true } : {}),
    ...(tierContext(input.settings, input.agent, input.model) ? { context: "long_context" as const } : {}),
    // A computer that sends a call again with its id when the answer was lost (subscriptions/relay.ts takes it once).
    ...(!computer.local && (computer.relay ?? 0) >= ASSISTANT_RELAY_API ? { relay: ASSISTANT_RELAY_API } : {}),
  };
  const signal = input.signal ?? new AbortController().signal;
  const onDelta = input.onDelta ?? (() => undefined);
  const where = { id: computer.local ? "local" : computer.id, name: computer.name };
  const asker = input.ask;
  const onPark = input.onPark;
  // Not answered in time, the turn parks once the agent has the answer: here, a moment after the call returns; on
  // another computer, once the answer has reached it (subscriptions/routes.ts).
  const ask = asker
    ? async (request: OwnAsk) => {
        const answer = await asker(request, where);
        if (computer.local && onPark && answer.decision === "deny" && answer.waiting) setTimeout(onPark, PARK_GRACE_MS);
        return answer;
      }
    : null;
  const node = spec.node ? { ...(ask ? { ask } : {}), ...(input.onOwnTool ? { onOwnTool: input.onOwnTool } : {}) } : {};
  input.onStatus?.(`Asking ${label} on ${computer.name}…`);
  // What the turn sent the agent and what it answered, in the person's AI activity (lib/ai-activity.ts).
  // The agent's tool calls are logged where they run: Ensemble's by the caller, its own on the computer.
  const started = Date.now();
  const logged = {
    kind: "model.call" as const,
    userId: input.userId,
    app: input.agent,
    input: { system: spec.system, prompt: spec.prompt, ...(spec.files?.length ? { files: spec.files.map((file) => ({ name: file.name, type: file.mediaType, size: file.size })) } : {}), tools: spec.tools.length, ...(spec.ownTools ? { ownTools: true } : {}) },
    refs: { ...(computer.local ? {} : { device: computer.id }), ...(spec.session ? { session: spec.session.key } : {}) },
  };
  try {
    const result = computer.local
      ? await runHere(spec, { call: input.call, onDelta, signal, ...node, ...(spec.files ? { readFile: input.files!.read } : {}), ...(input.onStatus ? { onStatus: input.onStatus } : {}) }, input.parked)
      : await runOnComputer({
          device: { id: computer.id, name: computer.name },
          spec,
          call: input.call,
          onDelta,
          signal,
          ...node,
          ...(spec.node && onPark ? { onPark } : {}),
          ...(input.parked ? { parked: input.parked } : {}),
          ...(spec.files ? { read: input.files!.read } : {}),
          ...(input.onStatus ? { onStatus: input.onStatus } : {}),
        });
    logAi({
      ...logged,
      model: result.model ?? spec.model,
      ok: true,
      durationMs: Date.now() - started,
      output: input.logOutput === false ? `(answer not kept: ${result.text.length} characters)` : result.text,
      meta: { computer: computer.name, tokensIn: result.tokensIn, tokensOut: result.tokensOut, ...(typeof result.resumed === "boolean" ? { resumed: result.resumed } : {}), ...(result.restart ? { restart: result.restart } : {}) },
    });
    const computerId = computer.local ? computer.deviceId : computer.id;
    return { ...result, computer: computer.name, ...(computerId ? { computerId } : {}), ownTools, resumable: Boolean(turn.session) && (computer.local || computer.turns >= ASSISTANT_TURN_FOLLOW_UPS), joined: joinsMessages(computer, input.agent) };
  } catch (error) {
    logAi({ ...logged, model: spec.model, ok: false, durationMs: Date.now() - started, error, meta: { computer: computer.name } });
    if (error instanceof AgentTurnError) throw new RuntimeError(error.message, error.problem === "limit" ? 429 : error.problem === "failed" || error.problem === "exited" ? 502 : 409, false, error.problem === "exited" ? AGENT_EXIT : null);
    throw error;
  }
}

/**
 * Ensemble's messages for an agent: the instructions (every system message, and how it runs here)
 * as one system prompt, the new message, and the chat before it, which the agent needs only when
 * it starts a new session.
 */
export function agentConversation(messages: ReadonlyArray<Record<string, unknown>>, agent: SubscriptionProvider, how: RunHow = {}): { system: string; prompt: string; history: string } {
  const text = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value));
  const systems: string[] = [];
  const turns: Array<{ role: string; content: string }> = [];
  for (const message of messages) {
    const content = text(message.content).trim();
    if (!content) continue;
    if (message.role === "system") systems.push(content);
    else turns.push({ role: String(message.role), content });
  }
  const last = turns.length && turns[turns.length - 1]!.role === "user" ? turns.pop()!.content : "";
  const earlier = turns.map((turn) => `${turn.role === "user" ? "Person" : "You"}: ${turn.content}`).join("\n\n");
  return {
    system: [...systems, howYouRun(agent, how)].join("\n\n"),
    prompt: last,
    history: earlier ? `This chat so far, oldest first:\n\n${earlier}` : "",
  };
}

/** A turn on this computer's own agent. Stopped because its node's turn parked, it keeps its session (agents.ts PARK_STOP). */
async function runHere(spec: AgentTurnSpec, io: Parameters<typeof runAgentTurn>[1], parked?: () => boolean): Promise<AgentTurnResult> {
  const run = new AbortController();
  const stop = () => run.abort(parked?.() ? PARK_STOP : undefined);
  if (io.signal.aborted) stop();
  else io.signal.addEventListener("abort", stop, { once: true });
  try {
    return await runAgentTurn(spec, { ...io, signal: run.signal });
  } finally {
    io.signal.removeEventListener("abort", stop);
  }
}

/**
 * How the turn runs on the person's agent: with its own web tools (`ownWeb`), with all its own tools
 * (`ownTools`: a chat, Ask Ensemble, a routine, or an Ensemble Node's turn on a computer that judges them
 * by the node's policy), and whether it is an Ensemble Node's turn.
 */
export type RunHow = { ownWeb?: boolean; allWeb?: boolean; ownTools?: boolean; node?: boolean };

/**
 * What differs on the person's own agent: Ensemble's tools, and its own (all of them in a chat, Ask
 * Ensemble or a routine, judged only by Ensemble's hard floor; in a node's turn, by its folder policy,
 * asking its owner where that says so; else just its web tools, when on).
 */
export function howYouRun(agent: SubscriptionProvider, how: RunHow = {}): string {
  const label = SUBSCRIPTION_INFO[agent].label;
  // Said only where the turn really turns them on.
  how = { ...how, ownWeb: ownWebOn(agent, how), ownTools: how.ownTools === true };
  // The one sentence that names Ensemble's server; a turn whose server has another name says that one (agent-mcp.ts).
  const tools = runServerPhrase();
  const goesOn = "This conversation goes on from one message to the next: what you did and found earlier is above, so build on it instead of doing it again.";
  if (how.ownTools && how.node) {
    return [
      // The node's instructions say how and when to use each tool; this says only what differs on the person's own agent.
      `You run on their own ${label} subscription, on their computer, with ${tools} and all your own tools: your shell, files and web, which their plan pays for.`,
      "Your working folder is this node's own folder on their computer unless your owner names another. Some commands and changes ask your owner first, once per folder, on a card in this chat, and the call waits for their answer.",
      "Ensemble's tools add what yours cannot do: their browser (browser_*), screenshots and recordings (capture_*), a file into this chat (node_share_file), administrator commands (computer_sudo), coding-agent sessions (node_session_start / node_session_send) and their Ensemble workspace.",
      "Real coding in one of their repositories can go to a coding-agent session when your owner wants to review it there; otherwise do it yourself.",
      "A tool you need but cannot see: call hub_use_tool with its name and input.",
      goesOn,
    ].join(" ");
  }
  if (how.ownTools) {
    return [
      `You run on their own ${label} subscription, on their computer, with ${tools} and all your own tools: your shell, files and web search, which their plan pays for.`,
      "Most requests here need only Ensemble's tools (their pages, tasks, files, people, mail and calendar are there) and, for facts, docs and articles, your own web search before Ensemble's hub_web_search. When a request does need a command or a file on their computer, use your own tools as you judge best.",
      "Your working folder is this conversation's own scratch folder, removed when the conversation is deleted: put anything they should keep in Ensemble (hub_save_file, or a page) or where they say.",
      "A change to code in one of their repositories usually goes better as a task for a coding agent (hub_assign_to_agent), where they can review it; do it here yourself if they ask you to.",
      "Ensemble refuses only keys and sign-ins, its own data and code, the system's files and privilege programs; if a call is refused, say so in a few words and carry on.",
      "A tool you need but cannot see: call hub_use_tool with its name and input.",
    ].join(" ");
  }
  const lines = [
    how.ownWeb
      ? `You run on their own ${label} subscription, on their computer, with ${tools} and your own web search and page reading, which their plan pays for: use those for facts, docs and articles, before Ensemble's hub_web_search where you have it. You have no shell or files of your own.`
      : `You run on their own ${label} subscription, on their computer, with only ${tools}: no shell, files or web of your own.`,
    "A tool you need but cannot see: call hub_use_tool with its name and input.",
  ];
  if (how.node) {
    lines.push(
      how.ownWeb
        ? "Their computer is reached only through Ensemble's tools: its browser (browser_*: a site that needs clicking, a sign-in or a shop; drive it one step at a time yourself, reading the page after each), its terminal and files (computer_*). Plain reading of public pages: your own web tools."
        : "Their computer is reached only through Ensemble's tools: its browser (browser_*: drive it one step at a time yourself, reading the page after each), its terminal and files (computer_*).",
      "Real coding in a repository goes to a coding-agent session (node_session_start / node_session_send); everything else (looking up, browsing, commands, files, reports) you do yourself in this conversation.",
      goesOn,
    );
  }
  return lines.join(" ");
}

/** Whether the agent's own web search and page reading are on in this turn (`howYouRun` says so only then). */
function ownWebOn(agent: SubscriptionProvider, how: RunHow): boolean {
  return how.ownWeb === true && (OWN_WEB_AGENTS.has(agent) || (how.allWeb === true && OWN_WEB_CALL_AGENTS.has(agent)));
}

/** Whether the agent searches the web itself in this turn: with all its own tools, or its own web tools (as `howYouRun` tells it). */
export function searchesOwnWeb(agent: SubscriptionProvider, how: RunHow): boolean {
  return how.ownTools === true || ownWebOn(agent, how);
}

/** The dispatcher every turn has: any tool of the turn by name, for agents that do not re-list tools. */
export const USE_TOOL: ToolSpec = {
  name: "hub_use_tool",
  description: "Call one of Ensemble's tools by its exact name when it is not in your tool list, for example one a playbook names. Give the tool's input as an object.",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string", description: "The tool's exact name, e.g. hub_create_diagram." }, input: { type: "object", description: "The tool's input." } },
    required: ["name"],
  },
};

/** The first JSON value in a reply (agents may wrap it in prose or a code fence). */
export function jsonFrom(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  for (const candidate of [fenced, text]) {
    if (!candidate) continue;
    const start = candidate.search(/[[{]/);
    if (start < 0) continue;
    // Each closing bracket from the end, a bounded number of tries.
    let end = candidate.length;
    for (let tries = 0; tries < 40; tries += 1) {
      end = Math.max(candidate.lastIndexOf("}", end - 1), candidate.lastIndexOf("]", end - 1));
      if (end <= start) break;
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as unknown;
      } catch {
        // shorter
      }
    }
  }
  return undefined;
}
