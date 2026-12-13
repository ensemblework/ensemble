/**
 * One assistant turn run by the person's own agent on this computer, signed in with their own
 * subscription (docs/30 §8). The agent is told it is the Ensemble assistant (the system prompt
 * Ensemble built for the turn) and gets Ensemble's tools. A chat, Ask Ensemble or a routine
 * (`spec.ownTools`) keeps the agent's own tools too (its shell, files and web), each call judged
 * only by Ensemble's hard floor (own-tools.ts); an Ensemble Node's turn keeps them as well, each
 * call judged by the node's folder policy and asked of its owner where that says so (`spec.node`,
 * node-own-tools.ts). A one-off completion, and a node's turn on a computer too old for that, gets
 * Ensemble's tools alone, as below. Ensemble's tool calls go through the bridge (bridge.ts) to
 * wherever the turn's data is; writes there wait for Apply exactly as with a model key. Files
 * attached to the person's message are downloaded into the turn's folder and given to the agent in
 * its own input form (turn-files.ts).
 *
 * A chat is one session of the agent (`spec.session`, turn-sessions.ts): the first turn starts it
 * with the instructions and the chat so far, later turns resume it with just the new message. A
 * turn without a session (a one-off completion) leaves nothing saved.
 *
 * Claude Code: `claude -p` with `--system-prompt-file`, `--tools ""`, only Ensemble's MCP server,
 * the person's own settings (how their Claude Code signs in); `--session-id`, then `--resume`.
 * Codex: `codex app-server`, a thread with Ensemble's instructions as its base instructions, a
 * read-only sandbox, no environment, every approval declined; `thread/resume` for the next turn.
 * A chat that keeps the agent's own tools (not a node's turn) keeps its own system prompt too: Ensemble's
 * instructions are added to it (`appendsInstructions`): Claude Code's `--append-system-prompt-file` where its
 * help lists it (an older Claude Code gets them in place of its own, as above), Codex's developer instructions.
 * Cursor's agent and the ACP agents: every permission refused except Ensemble's own tools;
 * `session/load` (Antigravity: `session/resume`) when the agent offers it. In a turn someone else
 * can steer (`spec.others`) none of the person's own MCP servers load on any agent, through a switch
 * or a folder of Ensemble's (agent-mcp.ts), and an agent that cannot leave them out refuses the turn.
 * Copilot CLI: `copilot -p`, shell, file writes and URL fetches denied, no built-in MCP servers;
 * `--session-id` starts and resumes the chat's session.
 * With `ownTools`: Claude Code with its own tools and a hook on each; Codex without its sandbox and
 * with its environment, every approval judged; Copilot with all tools, paths and URLs and the hook
 * as a per-turn plugin; Cursor without its sandbox; every permission request judged.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { checkEffort, claudeLaunch, SUBSCRIPTION_INFO, type AcpEngine, type SubscriptionProvider } from "@ensemble/shared-types";
import { acpCalls, ACP_AGENTS, configChoices, type ConfigOption, optionValues, pickOption } from "../workspace/engines/acp.js";
import { antigravityAuthLink } from "./antigravity.js";
import { announce, answerOwnWeb, type Announced } from "./own-web.js";
import { RpcConnection } from "../workspace/engines/rpc.js";
import { hookScriptPath, localApiUrl } from "../workspace/engines/registry.js";
import { openBridge, type OwnAnswer, type OwnAsk, type OwnJudge, type OwnToolEvent, type ToolAnswer, type ToolSpec } from "./bridge.js";
import { codexMcpServers, codexRunServerName, copilotMcpServers, cursorMcpServerNames, cursorWithoutOwnMcp, isEnsembleTool, opencodeRunServerName, othersHome, RUN_SERVER, runServerName, withRunServerName, type AgentMcpServer } from "./agent-mcp.js";
import { agentBinary, agentEnv, codexEnv, refreshAgent } from "./detect.js";
import { copilotEnv, copilotHasSession } from "./copilot.js";
import { acpReply } from "./acp-output.js";
import { copilotOutput } from "./copilot-output.js";
import { acpPrompt, acpPromptCaps, claudeUserMessage, codexInput, copilotFiles, filesNote, saveTurnFiles, type SavedTurnFile, type TurnFile } from "./turn-files.js";
import { answerAcpOwnTools, answerCodexOwnTools, chatHookCommand, claudeChatSettings, floorJudge, logAcpTool, OwnToolLog, OwnVerdicts, writeCopilotFloorPlugin } from "./own-tools.js";
import type { NodeTurnPolicy } from "./node-own-tools.js";
import { sessionPrompts } from "./session-touch.js";
import { acpPrompts, acpTurns, codexTurns, MAX_REPLAYED, OUTSIDE_APPS, outsideOf, readOutside, type Outside, type OutsideTurn } from "./outside.js";
import { promptsOf, withPrompts } from "../workspace/outside-runs.js";
import { addClaudeDesktopSession, codexProject, codexProjectThreads, copilotSessionName, fileCodexAppProject, helpHas, nameCodexThread, sessionTitle, titledPrompt } from "../workspace/engines/app-sessions.js";
import { chatFolder, dropOneOff, forgetSession, instructionsUpdate, lookSession, notePrompts, saveSession, SESSION_KEY, sessionFolder, takeSession, untakeSession, type SessionHome, type SessionUsage } from "./turn-sessions.js";
import { BUSY_STATUS, BUSY_WAIT, CodexThreadBusy, provenGone, resumeCodexThread, restartOf, type Restart } from "../workspace/engines/session-restart.js";
import { addClaudeResult, claudeFromSubAgent, otherCodexThread, withClaudeSubAgentLimits, type ClaudeSpend } from "../workspace/engines/sub-agents.js";

export type AgentTurnSpec = {
  agent: SubscriptionProvider;
  /** Null or "default": the agent's own default for the plan. */
  model: string | null;
  effort: string | null;
  system: string;
  prompt: string;
  tools: ToolSpec[];
  /** The most turns the agent takes (Claude Code's `--max-turns`): a one-off completion's; absent, no limit. */
  maxTurns?: number;
  /** A model's long context window where the agent offers one (GitHub Copilot's `--context long_context`). */
  context?: "default" | "long_context" | null;
  /** Files attached to the person's message, fetched with `AgentTurnIO.readFile`. */
  files?: TurnFile[];
  /**
   * The chat this turn belongs to (`assistantTurns` 3): `key` names its session on this computer,
   * `history` is the chat so far, sent only when the turn starts a new session, and `position` how
   * many messages the chat had before this one (a session resumes only where it left the chat).
   * `title` names a new session in the agent's own app (app-sessions.ts); older computers ignore it.
   * `resume: "only"` (`assistantTurns` 6): another message of the turn at `position`, which goes on in the
   * session that took that turn or fails; it never starts a session.
   */
  session?: { key: string; history: string; position?: number; group?: SessionGroup; keepDays?: number; title?: string; resume?: "only" } | null;
  /**
   * The agent's own web search and page reading (Claude Code's WebSearch and WebFetch, Codex's live
   * web_search, Copilot's web_search and web_fetch; from `assistantTurns` 9 Cursor's agent's and OpenCode's
   * web calls, each checked by own-web.ts): on the person's plan, so a node reads the web
   * without Ensemble's search. Never a shell, files or writes. Older computers ignore it.
   */
  ownWeb?: boolean;
  /**
   * The agent keeps all its own tools (its shell, files and web), each call judged by Ensemble in the
   * turn's folder (own-tools.ts): by the hard floor alone in a chat, Ask Ensemble or a routine, by the
   * node's folder policy in an Ensemble Node's turn (`node`). Older computers ignore it and the agent has
   * only Ensemble's tools.
   */
  ownTools?: boolean;
  /** An Ensemble Node's turn with the agent's own tools (`assistantTurns` 5): how they are judged here (node-own-tools.ts). */
  node?: NodeTurnPolicy;
  /**
   * A turn someone other than the person can steer (`assistantTurns` 7): another person's message, a room others read,
   * a room-bound turn or a draft of an answer to someone else (an Ensemble Node's, node/brain.ts). It has Ensemble's tools
   * only and runs with none of the person's own MCP servers on any agent (agent-mcp.ts), or not at all.
   */
  others?: boolean;
  /**
   * The web takes this turn's tool calls with their own ids (`ASSISTANT_RELAY_API`): a call sent again with its id never
   * runs twice, so the computer sends one again when its answer was lost. Older servers omit it.
   */
  relay?: number;
};

/**
 * Where a chat's session works when it belongs to more than one chat: an Ensemble Node's project
 * folder (`<workspace>/projects/<name>`, agent-projects.ts), so the agent's app lists the node's
 * conversations, and its coding sessions without a folder of their own, as one project.
 */
export type SessionGroup = { id: string; name: string };

export type AgentTurnResult = {
  text: string;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  /** The turn went on in the chat's earlier session. */
  resumed?: boolean;
  /** Why the turn started a new session in place of the chat's earlier one (session-restart.ts). */
  restart?: Restart;
  /** What the person added in the agent's own app since Ensemble's last turn, brought in before this one (outside.ts). */
  outside?: Outside;
};

export type AgentTurnIO = {
  call: (name: string, input: unknown) => Promise<ToolAnswer>;
  onDelta: (text: string) => void;
  signal: AbortSignal;
  /** The bytes of one of `spec.files`; null when it cannot be had. */
  readFile?: (id: string) => Promise<Uint8Array | null>;
  /** A line for the chat while the turn waits on something (the ChatGPT app holding the chat's thread). */
  onStatus?: (text: string) => void;
  /** Asks the node's owner about one of the agent's own calls (a node's turn: node-own-tools.ts). */
  ask?: (request: OwnAsk) => Promise<OwnAnswer>;
  /** Each of the agent's own calls as it starts and ends (`OwnToolLog`). */
  onOwnTool?: (event: OwnToolEvent) => void;
};

/** `exited`: the agent's process ended with nothing said, or was killed (a crash): a node's turn tries again once (node/brain.ts). */
export type AgentTurnProblem = "not_installed" | "signed_out" | "limit" | "failed" | "exited";

export class AgentTurnError extends Error {
  constructor(
    readonly problem: AgentTurnProblem,
    message: string,
  ) {
    super(message);
    this.name = "AgentTurnError";
  }
}

type McpServer = { command: string; args: string[]; env: Record<string, string> };

/**
 * `session`: the agent session to resume (`resume`), or the id to start one with, for agents that
 * take one (Claude Code, Copilot); null for a turn that saves no session.
 */
/** `usage`: the resumed session's totals as last reported, for an agent that reports the session's (Copilot). */
/** `since`: how many prompts the session held after Ensemble's last turn, for a driver that reads the rest as it reopens it (outside.ts). */
type TurnSession = { id: string; resume: boolean; usage?: SessionUsage; since?: number } | null;
/** `folder`: where the agent works; `own`: the chat's own folder, for the turn's settings files (the same unless the folder is shared). */
/**
 * `oneOff`: the session an agent saved for a turn that keeps none, to delete from the agent afterwards.
 * `totals`: the session's token totals now, when the agent reports the session's rather than the turn's.
 */
/** `prompts`: how many prompts the session holds after this turn, from a driver that counted them as it reopened it. */
type DriverResult = AgentTurnResult & { session?: string | null; oneOff?: string | null; totals?: SessionUsage | null; prompts?: number | null };
/**
 * `judge`: how the agent's own calls are answered, when it keeps its own tools (`spec.ownTools`). `servers`: the
 * MCP servers the agent loads by itself here (Copilot's and Codex's, agent-mcp.ts), for the driver to turn off.
 * `listed`: whether the agent started the turn's MCP server (it lists the turn's tools as it starts).
 * `took`: a new session's id, as soon as an agent that names its own sessions says it, before it has the message
 * (`takeSession`).
 */
type Driver = (input: { spec: AgentTurnSpec; io: AgentTurnIO; bin: string; folder: string; own?: string; mcp: McpServer; files: SavedTurnFile[]; session: TurnSession; judge?: OwnJudge; servers?: AgentMcpServer[]; server?: string; verdicts?: OwnVerdicts; listed?: () => boolean; took?: (id: string) => Promise<void> }) => Promise<DriverResult>;

/**
 * The chat's earlier session could not be reopened (deleted, or the agent lost it): the turn starts a new one.
 * `proven`: the agent said it no longer has it; otherwise it is kept to be deleted with the chat.
 */
class SessionGone extends Error {
  readonly proven = provenGone(this.message);
  /** What the person added in the agent's app, read before the session failed to reopen: brought in all the same. */
  outside: Outside | null = null;
}
/** The agent's own app held the chat's session for the whole wait (the ChatGPT app, a Codex thread): a new one, the old one kept. */
class SessionBusy extends Error {
  outside: Outside | null = null;
}
/** This version of the agent cannot keep a session: the turn runs without one. */
class SessionUnsupported extends Error {}

/** Why another message of a turn was not sent (`resume: "only"`): the session that took the turn cannot go on here. */
const NOT_KEPT = "The session that took this turn is not on this computer any more, so this message was not sent.";

/** The first message of a session: Ensemble's instructions, for agents that have no system prompt, then the message. */
const opening = (spec: AgentTurnSpec, session: TurnSession) => (session?.resume ? spec.prompt : `${spec.system}\n\n---\n\n${spec.prompt}`);

/** The same for an agent that takes no name for a new chat session and names it after this message: the chat's title leads. */
const titledOpening = (spec: AgentTurnSpec, session: TurnSession) => (session && !session.resume ? titledPrompt(sessionTitle(spec.session?.title), opening(spec, session)) : opening(spec, session));

const chosen = (value: string | null | undefined): string | null => (value && value !== "default" ? value : null);

/** How long the agent waits for one of Ensemble's tools: a browser task or a slow connected app takes minutes. */
export const TOOL_TIMEOUT_MS = 600_000;

/** Words for a failed turn: the agent's own message, read for sign-in and plan limits. */
export function agentProblem(agent: SubscriptionProvider, detail: string): AgentTurnError {
  const label = SUBSCRIPTION_INFO[agent].label;
  const text = detail.replace(/\s+/g, " ").trim().slice(0, 500);
  if (/not\s+(logged|signed)\s+in|please run \/login|run `?\/?login|invalid api key|oauth token|unauthori[sz]ed|authentication (required|failed)|\b401\b|copilot login|agent login|codex login/i.test(text)) {
    return new AgentTurnError("signed_out", `${label} is not signed in on this computer. In Ensemble, open Settings → Models → Your AI subscriptions and press Sign in next to ${label}.`);
  }
  if (/usage limit|rate limit|limit reached|hit your limit|out of (credits|usage)|quota|too many requests|\b429\b/i.test(text)) {
    return new AgentTurnError("limit", `${label} says your plan's limit is reached${text ? `: ${text}` : "."}`);
  }
  return new AgentTurnError("failed", `${label} stopped${text ? `: ${text}` : "."}`);
}

/** Why an agent's process ended without its reply: what it said, else `exited` (nothing said, or killed by a signal). */
export function exitProblem(agent: SubscriptionProvider, stderr: string, code: number, signal: NodeJS.Signals | null = null): AgentTurnError {
  const said = stderr.trim().split("\n").slice(-6).join(" ");
  const problem = agentProblem(agent, said || (signal ? `killed by ${signal}` : `exit ${code}`));
  return problem.problem === "failed" && (!said || signal) ? new AgentTurnError("exited", problem.message) : problem;
}

/**
 * Why a turn someone else can steer (`others`) does not run on this agent here: it would load the person's own MCP
 * servers. `cause`: what the agent would need, when it is something the person can fix.
 */
export function othersRefused(agent: SubscriptionProvider, cause?: string): AgentTurnError {
  const label = SUBSCRIPTION_INFO[agent].label;
  return new AgentTurnError("failed", `${cause ?? `${label} on this computer cannot leave out your own MCP servers`}, so it does not answer other people or in rooms they read. ${cause ? "Fix that" : `Update ${label}`}, or give this node another agent.`);
}

function stopChild(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

function aborted(): Error {
  return new DOMException("Stopped", "AbortError");
}

/**
 * Why a turn's run is stopped when its Ensemble Node parks on its owner's answer (the web's `assistant.stop`
 * with `park`): the chat's session is kept as after a turn that ended, so the turn their answer wakes goes on in it.
 */
export const PARK_STOP = "park";

/**
 * Whether the turn adds Ensemble's instructions to the agent's own system prompt instead of replacing it: a chat, Ask
 * Ensemble or a routine that keeps the agent's own tools, where it works as itself with Ensemble's tools besides. A node's
 * turn, and a turn with Ensemble's tools alone, keep Ensemble's instructions as the whole system prompt.
 */
export const appendsInstructions = (spec: Pick<AgentTurnSpec, "ownTools" | "node">): boolean => spec.ownTools === true && !spec.node;

/**
 * How this Claude Code adds Ensemble's instructions to its own system prompt: from a file (`--append-system-prompt-file`;
 * its help may write it `--append-system-prompt[-file]`), and whether it moves the per-machine sections of its own prompt
 * to the first message (`--exclude-dynamic-system-prompt-sections`, which helps its prompt cache). Null when it cannot add
 * them. Its help is read once.
 */
async function claudeAppends(bin: string): Promise<{ excludeDynamic: boolean } | null> {
  const env = agentEnv({});
  const file = (await helpHas(bin, ["--help"], "--append-system-prompt-file", env)) || (await helpHas(bin, ["--help"], "--append-system-prompt[-file]", env));
  return file ? { excludeDynamic: await helpHas(bin, ["--help"], "--exclude-dynamic-system-prompt-sections", env) } : null;
}

/**
 * The arguments for Claude Code (exported for tests). `append`: Ensemble's instructions are added to Claude Code's own
 * system prompt, with its per-machine sections moved to the first message where it can (`excludeDynamic`).
 */
export function claudeArgs(input: { systemFile: string; mcpFile: string; maxTurns?: number | null; model: string | null; effort: string | null; context?: "default" | "long_context" | null; files?: boolean; session?: TurnSession; web?: boolean; ownTools?: boolean; hookCommand?: string; name?: string | null; append?: { excludeDynamic: boolean } | null }): string[] {
  // The model's own thinking levels and its 1M window (`[1m]`), as the Claude tile listed them.
  const launch = claudeLaunch({ model: chosen(input.model) ? input.model : null, effort: chosen(input.effort) ? input.effort : null, context: input.context ?? null });
  return [
    "-p",
    // With files the message is one JSON line on stdin, so pictures and documents go as content blocks.
    ...(input.files ? ["--input-format", "stream-json"] : []),
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    input.append ? "--append-system-prompt-file" : "--system-prompt-file",
    input.systemFile,
    ...(input.append?.excludeDynamic ? ["--exclude-dynamic-system-prompt-sections"] : []),
    // All of Claude Code's own tools, each judged by Ensemble's hard floor through a hook (own-tools.ts);
    // otherwise none of them but its web search and page reading when asked. Ensemble's tools come from its MCP server.
    ...(input.ownTools && input.hookCommand ? ["--settings", JSON.stringify(claudeChatSettings(input.hookCommand))] : ["--tools", input.web ? "WebSearch,WebFetch" : ""]),
    "--strict-mcp-config",
    "--mcp-config",
    input.mcpFile,
    "--allowedTools",
    !input.ownTools && input.web ? "mcp__ensemble,WebSearch,WebFetch" : "mcp__ensemble",
    "--permission-mode",
    "default",
    // The person's own settings, where their Claude Code keeps how it signs in; never a folder's.
    // Their MCP servers stay out (--strict-mcp-config), and Ensemble's own hook steps aside (ENSEMBLE_RUN).
    "--setting-sources",
    "user",
    ...(input.session ? (input.session.resume ? ["--resume", input.session.id] : ["--session-id", input.session.id]) : ["--no-session-persistence"]),
    // A new session's name in Claude's own lists, in place of its first message (Ensemble's instructions).
    ...(input.session && !input.session.resume && input.name ? ["--name", input.name] : []),
    ...(input.maxTurns ? ["--max-turns", String(input.maxTurns)] : []),
    ...(launch.model ? ["--model", launch.model] : []),
    ...(launch.effort ? ["--effort", launch.effort] : []),
  ];
}

const runClaude: Driver = async ({ spec, io, bin, folder, own, mcp, files, session, verdicts }) => {
  const systemFile = join(own ?? folder, "system.md");
  const mcpFile = join(own ?? folder, "mcp.json");
  await writeFile(systemFile, spec.system, "utf8");
  await writeFile(mcpFile, JSON.stringify({ mcpServers: { ensemble: { type: "stdio", ...mcp } } }), "utf8");
  const title = sessionTitle(spec.session?.title);
  const name = session && !session.resume && title && (await helpHas(bin, ["--help"], "--name", agentEnv({}))) ? title : null;
  const append = appendsInstructions(spec) ? await claudeAppends(bin) : null;
  const child = spawn(bin, claudeArgs({ systemFile, mcpFile, maxTurns: spec.maxTurns ?? null, model: spec.model, effort: spec.effort, context: spec.context ?? null, files: files.length > 0, session, web: spec.ownWeb === true, ownTools: spec.ownTools === true, hookCommand: chatHookCommand("claude"), name, append }), {
    cwd: folder,
    // A tool call may wait on a slow connected app; Claude Code must not give up first.
    env: withClaudeSubAgentLimits(agentEnv({ ...mcp.env, MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS), ENSEMBLE_RUN: "assistant-turn" })),
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  child.stdin!.on("error", () => undefined);
  child.stdin!.end(files.length ? claudeUserMessage(spec.prompt, files) : spec.prompt);
  const stop = () => stopChild(child);
  io.signal.addEventListener("abort", stop, { once: true });
  let stderr = "";
  child.stderr!.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  const result: AgentTurnResult = { text: "", model: null, tokensIn: null, tokensOut: null, costUsd: null };
  let failure: string | null = null;
  let finished = false;
  // A turn whose background sub-agents finish after its answer answers again: tokens and cost over every result,
  // and a later answer set apart from the earlier one as it streams.
  let spend: ClaudeSpend | null = null;
  let answered = false;
  const tools = new OwnToolLog("claude-code", io.onOwnTool, verdicts);
  try {
    for await (const line of createInterface({ input: child.stdout! })) {
      if (!line.trim()) continue;
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (message.type === "system" && message.subtype === "init") {
        result.model = typeof message.model === "string" ? message.model : null;
      } else if (message.type === "assistant" || message.type === "user") {
        // Its own tool calls as they start (assistant) and what each returned (user), for the AI activity log.
        const content = ((message.message ?? {}) as { content?: unknown }).content;
        for (const part of Array.isArray(content) ? (content as Array<Record<string, unknown>>) : []) {
          if (part.type === "tool_use") tools.start(String(part.id ?? ""), String(part.name ?? "tool"), part.input ?? {});
          else if (part.type === "tool_result") {
            const output = Array.isArray(part.content) ? (part.content as Array<Record<string, unknown>>).map((piece) => (typeof piece.text === "string" ? piece.text : piece.type === "image" ? "[image]" : "")).join("\n") : part.content;
            tools.end(String(part.tool_use_id ?? ""), output, part.is_error !== true);
          }
        }
      } else if (message.type === "stream_event") {
        // A sub-agent's own words (Agent tool) are not the reply.
        if (claudeFromSubAgent(message)) continue;
        const event = (message.event ?? {}) as { type?: string; delta?: { type?: string; text?: string } };
        if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
          if (answered) io.onDelta("\n\n");
          answered = false;
          io.onDelta(event.delta.text);
        }
      } else if (message.type === "result") {
        finished = true;
        answered = true;
        // The last result is the reply: an earlier one only said it was waiting on its sub-agents.
        result.text = typeof message.result === "string" ? message.result.trim() : "";
        spend = addClaudeResult(spend, message);
        result.costUsd = spend.costUsd;
        result.tokensIn = spend.tokensIn || null;
        result.tokensOut = spend.tokensOut || null;
        failure =
          message.is_error === true || (typeof message.subtype === "string" && message.subtype !== "success")
            ? message.subtype === "error_max_turns"
              ? `it used all ${spec.maxTurns ?? "its"} steps without a final answer`
              : result.text || String(message.subtype ?? "an error")
            : null;
      }
    }
    const code = await new Promise<number>((done) => (child.exitCode !== null ? done(child.exitCode) : child.once("close", (value) => done(value ?? 1))));
    if (io.signal.aborted) throw aborted();
    const said = `${failure ?? ""} ${stderr}`;
    if (session?.resume && /no conversation found|session.{0,40}not found/i.test(said)) throw new SessionGone(said.trim());
    if (session && /unknown option.{0,20}(--session-id|--resume)/i.test(said)) throw new SessionUnsupported(said.trim());
    if (failure) throw agentProblem(spec.agent, failure);
    if (code !== 0 || !finished) throw exitProblem(spec.agent, stderr, code);
    // A new chat session is listed in the Claude app's Code tab too (app-sessions.ts).
    if (session && !session.resume) await addClaudeDesktopSession({ cliSessionId: session.id, cwd: folder, title, model: result.model });
    return { ...result, session: session?.id ?? null };
  } finally {
    tools.close();
    io.signal.removeEventListener("abort", stop);
    stop();
  }
};

/** Codex's own requests during an assistant turn: nothing of its own may run; only Ensemble's server (`server`, its name in the turn) may ask. */
export async function answerCodexTurn(method: string, params: Record<string, unknown>, server = "ensemble"): Promise<unknown> {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { decision: "decline" };
    case "execCommandApproval":
    case "applyPatchApproval":
      return { decision: { denied: { rejection: "The Ensemble assistant has only Ensemble's tools." } } };
    case "item/permissions/requestApproval":
      return { permissions: {}, scope: "turn" };
    case "item/tool/requestUserInput":
      return { answers: {} };
    case "mcpServer/elicitation/request":
      return { action: params.serverName === server ? "accept" : "decline", content: null, _meta: null };
    default:
      throw new Error(`${method} is not handled by Ensemble.`);
  }
}

const runCodex: Driver = async ({ spec, io, bin, folder, mcp, files, session, judge, servers, server: ours = RUN_SERVER, verdicts, took }) => {
  const child = spawn(bin, ["app-server"], { cwd: folder, env: codexEnv(mcp.env), stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
  child.stdin.on("error", () => undefined);
  const server = new RpcConnection((line) => {
    if (child.stdin.writable) child.stdin.write(line);
  });
  const result: AgentTurnResult = { text: "", model: null, tokensIn: null, tokensOut: null, costUsd: null };
  let stderr = "";
  let lastError = "";
  let threadId: string | null = null;
  let turnId: string | null = null;
  let finished: (status: { status: string; error?: string }) => void = () => {};
  const turnDone = new Promise<{ status: string; error?: string }>((resolve) => (finished = resolve));
  // With its own tools, the paths each file change touches, for its approval (own-tools.ts).
  const changes = new Map<string, string[]>();
  const tools = new OwnToolLog("codex", io.onOwnTool, verdicts, ours);
  server.onRequest = (method, params) => (judge ? answerCodexOwnTools(judge, method, params, changes, ours) : answerCodexTurn(method, params, ours));
  server.onNotification = (method, params) => {
    if (method === "item/started" || method === "item/completed") {
      const item = (params.item ?? {}) as { type?: string; id?: string; changes?: Array<{ path: string }>; command?: string; server?: string; tool?: string; arguments?: unknown; query?: string; aggregatedOutput?: string | null; exitCode?: number | null; status?: string; result?: unknown; error?: unknown };
      if (item.type === "fileChange" && item.id) changes.set(item.id, (item.changes ?? []).map((change) => change.path));
      // Its own calls for the AI activity log; Ensemble's MCP tools are logged where they run.
      const own = item.type === "commandExecution" || item.type === "fileChange" || item.type === "webSearch" || (item.type === "mcpToolCall" && item.server !== ours);
      if (own && item.id && method === "item/started") {
        const input = item.type === "commandExecution" ? { command: item.command } : item.type === "fileChange" ? { files: (item.changes ?? []).map((change) => change.path) } : item.type === "webSearch" ? { query: item.query } : { server: item.server, tool: item.tool, arguments: item.arguments };
        tools.start(item.id, item.type === "mcpToolCall" ? `${item.server}/${item.tool}` : item.type!, input);
      } else if (own && item.id) {
        const failed = item.status === "failed" || item.status === "declined" || (typeof item.exitCode === "number" && item.exitCode !== 0);
        tools.end(item.id, item.aggregatedOutput ?? item.result ?? item.error ?? (typeof item.exitCode === "number" ? `exit ${item.exitCode}` : item.status ?? ""), !failed);
      }
    }
    // A sub-agent's thread (Codex's `spawn_agent`) reports here too, and often finishes first: only this thread's
    // turn is the reply, its tokens the turn's, its end the turn's end. The sub-agent's calls above are logged.
    if (otherCodexThread(params, threadId)) return;
    if (method === "item/agentMessage/delta" && typeof params.delta === "string") io.onDelta(params.delta);
    else if (method === "item/completed") {
      const item = (params.item ?? {}) as { type?: string; text?: string; phase?: string | null };
      if (item.type === "agentMessage" && item.text?.trim() && (item.phase === "final_answer" || item.phase === null || item.phase === undefined)) result.text = item.text.trim();
    } else if (method === "thread/tokenUsage/updated") {
      const total = ((params.tokenUsage ?? {}) as { total?: { inputTokens?: number; outputTokens?: number } }).total ?? {};
      result.tokensIn = total.inputTokens ?? result.tokensIn;
      result.tokensOut = total.outputTokens ?? result.tokensOut;
    } else if (method === "error") {
      const error = (params.error ?? {}) as { message?: string };
      if (error.message) lastError = error.message;
    } else if (method === "turn/completed") {
      const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string } | null };
      finished({ status: turn.status ?? "completed", error: turn.error?.message });
    }
  };
  createInterface({ input: child.stdout }).on("line", (line) => void server.receive(line));
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  child.once("close", () => {
    server.close("Codex stopped.");
    finished({ status: "failed", error: lastError || stderr.trim().split("\n").slice(-3).join(" ") || "Codex stopped." });
  });
  const stop = () => {
    if (threadId && turnId) void server.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
    setTimeout(() => stopChild(child), 2000).unref();
  };
  io.signal.addEventListener("abort", stop, { once: true });
  /** The thread's turns as read before it was reopened; null for a new thread, or when Codex could not read it. */
  let history: OutsideTurn[] | null = null;
  /** The turn this sent to Codex, which the thread holds however the turn then ends. */
  let sent = 0;
  // How many turns (its prompts) the thread holds: those read before it was reopened and this one. Unknown when it could not be read.
  const held = () => (!session ? null : session.resume ? (history ? history.length + sent : null) : sent);
  try {
    await server.request("initialize", { clientInfo: { name: "ensemble", title: "Ensemble", version: "1" }, capabilities: { experimentalApi: true, requestAttestation: false } });
    server.notify("initialized");
    const account = (await server.request("account/read", {})) as { account?: unknown; requiresOpenaiAuth?: boolean };
    if (account.requiresOpenaiAuth && !account.account) throw agentProblem("codex", "not signed in");
    const model = chosen(spec.model);
    const appends = appendsInstructions(spec);
    const settings = {
      cwd: folder,
      // Codex asks before every command it does not consider safe; with its own tools each is judged (own-tools.ts).
      approvalPolicy: "untrusted",
      approvalsReviewer: "user",
      sandbox: spec.ownTools ? "danger-full-access" : "read-only",
      // A chat that keeps Codex's own tools keeps its own instructions too; Ensemble's come as developer instructions.
      ...(appends ? { developerInstructions: spec.system } : { baseInstructions: spec.system }),
      // A chat's thread is kept for its next turn; a one-off turn's is not.
      ephemeral: !session,
      serviceName: "ensemble",
      ...(model ? { model } : {}),
      config: {
        projects: { [folder]: { trust_level: "untrusted" } },
        // The person's own servers stay off (`enabled: false` merges into their config; with the transport Codex listed, so
        // a plugin's server, which has no entry there, is a valid one): Codex calls their tools without an approval Ensemble
        // could judge. Only a chat with all of its own tools keeps them (runTurn passes none).
        mcp_servers: {
          ...Object.fromEntries((servers ?? []).filter((server) => server.name !== ours).map((server) => [server.name, { ...server.transport, enabled: false }])),
          // `enabled`: on, even merged into a switched-off entry of the person's with its name (agent-mcp.ts codexRunServerName).
          [ours]: { command: mcp.command, args: mcp.args, env: mcp.env, tool_timeout_sec: TOOL_TIMEOUT_MS / 1000, enabled: true },
        },
        // Codex's own web search runs at OpenAI, not in the sandbox: the person's plan reads the web.
        ...(spec.ownWeb || spec.ownTools ? { web_search: "live" } : {}),
      },
    };
    const { serviceName: _serviceName, ephemeral: _ephemeral, ...resumeSettings } = settings;
    // An Ensemble Node's chats share its project folder: in the Codex app they are that project's (app-sessions.ts).
    const group = !session?.resume && session && spec.session?.group ? spec.session.group : null;
    const projectId = group ? await codexProject(server, { id: group.id, name: group.name, folder }) : null;
    let inProject = projectId !== null;
    const start = (params: typeof settings & { projectId?: string }) =>
      server.request("thread/start", spec.ownTools ? params : { ...params, environments: [] }).catch((error: Error) => {
        if (/environments|unknown field/i.test(error.message)) return server.request("thread/start", params);
        throw error;
      });
    // What the person added in Codex (the ChatGPT app or a terminal) since Ensemble's last turn, read before the
    // thread is reopened (outside.ts); a Codex without `thread/read` brings nothing in.
    history = session?.resume ? await server.request("thread/read", { threadId: session.id, includeTurns: true }).then((read) => codexTurns((read as { thread?: Parameters<typeof codexTurns>[0] }).thread), () => null) : null;
    const outside = history ? outsideOf(OUTSIDE_APPS.codex!, history, session?.since) : null;
    // While the ChatGPT app has the thread open it cannot be resumed here: the turn waits a little for it.
    let told = false;
    // No environment: Codex's own shell and file tools are not there at all. A resumed thread does not
    // keep that, so every turn asks for it again (turn/start below).
    const resumeWait = {
      signal: io.signal,
      ...BUSY_WAIT.chat,
      waiting: () => {
        if (told) return;
        told = true;
        io.onStatus?.(BUSY_STATUS);
      },
    };
    const resume = (params: typeof resumeSettings & { threadId: string }) => resumeCodexThread((method, body) => server.request(method, body), params, resumeWait);
    const thread = (
      session?.resume
        ? await resume({ threadId: session.id, ...resumeSettings }).catch((error: Error) => {
            if (io.signal.aborted) throw error;
            throw Object.assign(error instanceof CodexThreadBusy ? new SessionBusy(error.message) : new SessionGone(error.message), { outside });
          })
        : await start(projectId ? { ...settings, projectId } : settings).catch((error: Error) => {
            // A project removed in the Codex app since: the thread starts outside any project.
            if (projectId && /project/i.test(error.message)) {
              inProject = false;
              return start(settings);
            }
            throw error;
          })
    ) as { thread?: { id?: string }; model?: string };
    threadId = thread.thread?.id ?? null;
    if (!threadId) throw agentProblem("codex", "it did not start a conversation");
    await took?.(threadId);
    // Named after the chat in the Codex app, not after its first message (Ensemble's instructions).
    if (session && !session.resume) await nameCodexThread(server, threadId, sessionTitle(spec.session?.title));
    // The node's project, with this chat, in the ChatGPT app's sidebar: now, or once the app is closed.
    if (group && projectId && inProject) await fileCodexAppProject({ id: projectId, name: group.name, folder, thread: threadId }, { earlier: () => codexProjectThreads(server, projectId) }).catch(() => undefined);
    result.model = thread.model ?? model;
    const effort = chosen(spec.effort);
    const turnParams = { threadId, input: codexInput(spec.prompt, files), sandboxPolicy: spec.ownTools ? { type: "dangerFullAccess" } : { type: "readOnly", networkAccess: false }, ...(effort ? { effort } : {}) };
    sent = 1;
    const turn = (await server.request("turn/start", spec.ownTools ? turnParams : { ...turnParams, environments: [] }).catch((error: Error) => {
      // Refused by a Codex that is still running: the thread has no such turn. (Codex gone: whether it has is not known.)
      if (child.exitCode === null && child.signalCode === null) sent = 0;
      if (!/environments|unknown field/i.test(error.message)) throw error;
      // A Codex that cannot drop its environment per turn may only run a thread started without one.
      if (session?.resume) throw new SessionUnsupported(error.message);
      sent = 1;
      return server.request("turn/start", turnParams);
    })) as { turn?: { id?: string } };
    turnId = turn.turn?.id ?? null;
    const done = await turnDone;
    if (io.signal.aborted || done.status === "interrupted") throw aborted();
    if (done.status === "failed") throw agentProblem("codex", done.error ?? "the turn failed");
    // A thread's turns, Ensemble's and the person's, are its prompts.
    return { ...result, session: session ? threadId : null, prompts: held(), ...(outside ? { outside } : {}) };
  } catch (error) {
    const thrown = io.signal.aborted ? aborted() : error instanceof AgentTurnError || error instanceof SessionGone || error instanceof SessionBusy || error instanceof SessionUnsupported ? error : agentProblem("codex", error instanceof Error ? error.message : String(error));
    // A message sent before the turn failed or was stopped is in the thread all the same: the count goes with what is thrown (`notePromptsAfter`).
    throw sent ? withPrompts(thrown, threadId, held()) : thrown;
  } finally {
    tools.close();
    io.signal.removeEventListener("abort", stop);
    stopChild(child);
  }
};

/** Whether an ACP agent can reopen a session (`agentCapabilities.loadSession`). */
function loadsSessions(init: Record<string, unknown>): boolean {
  return (init.agentCapabilities as { loadSession?: unknown } | undefined)?.loadSession === true;
}

/**
 * What a reopened ACP session's replay says (outside.ts): how many prompts the session holds with the ones this turn
 * sent (`sent`), counted as the agent's next replay will show them (`acpPrompts`: a prompt the agent left unanswered
 * and the next one come back as one exchange), and what the person added in the agent's app since Ensemble's last
 * turn. `replayed` is null when the agent replayed nothing (`session/resume`) or too much to read.
 */
function fromReplay(agent: SubscriptionProvider, session: TurnSession, replayed: Array<Record<string, unknown>> | null, sent = 1): { prompts: number | null; outside?: Outside } {
  if (!session) return { prompts: null };
  if (!session.resume) return { prompts: sent };
  if (!replayed) return { prompts: null };
  const history = acpTurns(replayed);
  const outside = outsideOf(OUTSIDE_APPS[agent] ?? SUBSCRIPTION_INFO[agent].label, history, session.since);
  return { prompts: acpPrompts(history, sent), ...(outside ? { outside } : {}) };
}

/** Reopens an ACP session, its replayed history kept apart from the turn's reply; one the agent cannot find is gone. */
async function reopen(rpc: RpcConnection, method: "session/load" | "session/resume", id: string, cwd: string, mcpServers: unknown[], replaying: (on: boolean) => void): Promise<Record<string, unknown>> {
  replaying(true);
  try {
    const loaded = (await rpc.request(method, { sessionId: id, cwd, mcpServers })) as Record<string, unknown>;
    return { ...loaded, sessionId: id };
  } catch (error) {
    throw new SessionGone(error instanceof Error ? error.message : String(error));
  } finally {
    replaying(false);
  }
}

/**
 * The agents whose own web search and page reading a turn turns on (`ownWeb`): Claude Code (WebSearch,
 * WebFetch), Codex (`web_search`), Copilot (`web_search`, `web_fetch`). Cursor's agent and the ACP agents
 * get every tool of their own refused in a turn, so they read the web through Ensemble's tools; in a node's
 * turn while Ensemble's web beta is off (subscriptions/turn.ts `allWeb`), Cursor's and OpenCode's own web calls are
 * allowed, each checked (own-web.ts `OWN_WEB_CALL_AGENTS`).
 */
export const OWN_WEB_AGENTS: ReadonlySet<SubscriptionProvider> = new Set(["claude-code", "codex", "copilot-cli"]);

/**
 * The agents that keep their sessions in the home folder a turn someone else can steer moves to Ensemble's (acp.ts
 * `othersHome`): a chat's session goes on only in the home it was made in (turn-sessions.ts `home`). OpenCode keeps
 * its sessions with the person's data folder in both, and the other agents' homes do not move.
 */
const SESSIONS_IN_HOME: ReadonlySet<SubscriptionProvider> = new Set(["grok-cli", "kimi-code", "mistral-vibe"]);

/** Cursor's own requests during an assistant turn: only the tools of Ensemble's server, by its name in the turn (`server`), may run. */
export function answerCursorTurn(method: string, params: Record<string, unknown>, server = "ensemble"): unknown {
  if (method === "session/request_permission") {
    const options = (Array.isArray(params.options) ? params.options : []) as Array<{ optionId: string; kind?: string }>;
    const title = String((params.toolCall as { title?: string } | undefined)?.title ?? "");
    // MCP tools are titled "<server>: <tool>": Ensemble's only with a plain tool name, so a server of the person's called
    // `<server>: x` is not one of them (agent-mcp.ts isEnsembleTool).
    const ours = isEnsembleTool(title, server);
    const wanted = ours ? "allow_once" : "reject_once";
    const option = options.find((item) => item.kind === wanted) ?? options.find((item) => item.optionId === (ours ? "allow-once" : "reject-once"));
    return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } };
  }
  if (method === "cursor/ask_question") return { outcome: { outcome: "skipped", reason: "Ask the person in your reply instead." } };
  throw Object.assign(new Error(`${method} is not handled by Ensemble.`), { code: -32601 });
}

const runCursor: Driver = async ({ spec, io, bin, folder, mcp, files, session, judge, verdicts, listed, took, server: named = RUN_SERVER }) => {
  const model = chosen(spec.model);
  const env = agentEnv(mcp.env);
  // A turn someone else can steer: Cursor's data folder is Ensemble's, with each of the person's own MCP servers off there
  // (an `ensemble` of theirs too), and Ensemble's server has a name of this turn's own, the only one whose tools may run.
  // Otherwise the name the turn chose: `ensemble`, unless a server of the person's Cursor has it (runTurn).
  const server = spec.others ? `ensemble-${randomBytes(4).toString("hex")}` : named;
  if (spec.others) {
    const off = await cursorWithoutOwnMcp(folder);
    if (!off) throw othersRefused("cursor-agent", "Cursor's agent could not read your ~/.cursor/mcp.json");
    delete env.CURSOR_PRIVATE_INFERENCE_CONFIG;
    Object.assign(env, off);
  }
  const child = spawn(bin, ["--sandbox", spec.ownTools ? "disabled" : "enabled", "--workspace", folder, ...(model ? ["--model", model] : []), "acp"], {
    cwd: folder,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  child.stdin.on("error", () => undefined);
  const rpc = new RpcConnection(
    (line) => {
      if (child.stdin.writable) child.stdin.write(line);
    },
    { jsonrpc: true },
  );
  // The reply is the agent's last message; what it wrote before a tool call is commentary (acp-output.ts).
  const reply = acpReply();
  let stderr = "";
  let sessionId: string | null = null;
  // A reopened session replays its history first: that is not this turn's reply, but it shows what the
  // person added in the agent's app since Ensemble's last turn (outside.ts).
  let replaying = false;
  const replayed: Array<Record<string, unknown>> = [];
  let overflow = false;
  /** The message this turn sent to the agent, which the session holds however the turn then ends. */
  let sent = 0;
  const tools = new OwnToolLog("cursor-agent", io.onOwnTool, verdicts, server);
  // Its own web search and page reading, when the turn turns them on, each call checked (own-web.ts); every other tool of its own is refused.
  const announced: Announced = new Map();
  rpc.onRequest = async (method, params) => (judge ? answerAcpOwnTools(judge, method, params, server) : ((spec.ownWeb ? await answerOwnWeb("cursor-agent", method, params, announced) : null) ?? answerCursorTurn(method, params, server)));
  rpc.onNotification = (method, params) => {
    if (method !== "session/update") return;
    if (replaying) {
      if (replayed.length < MAX_REPLAYED) replayed.push(params);
      else overflow = true;
      return;
    }
    const update = (params.update ?? {}) as { sessionUpdate?: string; content?: { type?: string; text?: string } };
    if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && update.content.text) {
      if (reply.chunk(update.content.text)) io.onDelta("\n\n");
      io.onDelta(update.content.text);
    } else {
      if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") reply.tool(update as { sessionUpdate?: string; status?: unknown });
      announce(announced, update as Record<string, unknown>);
      logAcpTool(tools, update as Record<string, unknown>);
    }
  };
  createInterface({ input: child.stdout }).on("line", (line) => void rpc.receive(line));
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  child.once("close", () => rpc.close(`Cursor's agent stopped. ${stderr.split("\n").filter((line) => line.trim() && !/certificate/i.test(line)).slice(-3).join(" ")}`.trim()));
  const stop = () => {
    if (sessionId) rpc.notify("session/cancel", { sessionId });
    setTimeout(() => stopChild(child), 2000).unref();
  };
  io.signal.addEventListener("abort", stop, { once: true });
  try {
    const init = await rpc.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    const caps = acpPromptCaps(init);
    await rpc.request("authenticate", { methodId: "cursor_login" }).catch(() => undefined);
    const mcpServers = [{ name: server, command: mcp.command, args: mcp.args, env: Object.entries(mcp.env).map(([name, value]) => ({ name, value })) }];
    if (session && !loadsSessions(init)) throw new SessionUnsupported("Cursor's agent cannot reopen a session");
    const started = session?.resume ? await reopen(rpc, "session/load", session.id, folder, mcpServers, (on) => (replaying = on)) : await rpc.request("session/new", { cwd: folder, mcpServers });
    sessionId = typeof started.sessionId === "string" ? started.sessionId : null;
    if (!sessionId) throw agentProblem("cursor-agent", "it did not start a session");
    // Cursor goes on without a server it could not start, saying nothing (a team's MCP policy, its sandbox, a timeout).
    if (spec.others && !listed?.()) throw othersRefused("cursor-agent", "Cursor's agent did not start Ensemble's server for this turn (a team MCP policy, its sandbox or a timeout can stop it)");
    await took?.(sessionId);
    // ACP has no system prompt: Ensemble's instructions lead a session's first message, after the chat's title.
    sent = 1;
    const done = (await rpc.request("session/prompt", { sessionId, prompt: acpPrompt(titledOpening(spec, session), files, caps, "Cursor's agent") })) as { stopReason?: string; usage?: { inputTokens?: number; outputTokens?: number } };
    if (io.signal.aborted || done.stopReason === "cancelled") throw aborted();
    if (done.stopReason === "refusal") throw agentProblem("cursor-agent", "it refused the request");
    return { text: reply.text(), model, tokensIn: done.usage?.inputTokens ?? null, tokensOut: done.usage?.outputTokens ?? null, costUsd: null, session: session ? sessionId : null, oneOff: session ? null : sessionId, ...fromReplay("cursor-agent", session, overflow ? null : replayed) };
  } catch (error) {
    const thrown = io.signal.aborted ? aborted() : error instanceof AgentTurnError || error instanceof SessionGone || error instanceof SessionUnsupported ? error : agentProblem("cursor-agent", error instanceof Error ? error.message : String(error));
    // A message sent before the turn failed or was stopped is in the session all the same: the count goes with what is thrown (`notePromptsAfter`).
    throw sent ? withPrompts(thrown, sessionId, fromReplay("cursor-agent", session, overflow ? null : replayed, sent).prompts) : thrown;
  } finally {
    tools.close();
    io.signal.removeEventListener("abort", stop);
    stopChild(child);
  }
};

/**
 * How long Copilot CLI's prompt may be. On the command line (`-p`), Windows caps it near 32,000 characters,
 * which cut a node's instructions; piped on stdin (Copilot 1.0.78 and later) nothing does.
 */
const copilotLimit = (platform: NodeJS.Platform = process.platform, stdin = false) => (stdin ? 2_000_000 : platform === "win32" ? 28_000 : 200_000);

/** The first Copilot CLI that reads its prompt piped on stdin (its changelog: prompt mode "-p or piped stdin"). */
export const COPILOT_STDIN_FROM = [1, 0, 78] as const;
/** The first Copilot CLI known to write `--usage-output-file` (1.0.81 added per-agent metrics to it). */
export const COPILOT_USAGE_FILE_FROM = [1, 0, 81] as const;

/** Whether a Copilot CLI of this version (`copilot --version`'s output) is at least `from` (exported for tests). */
export function copilotAtLeast(versionText: string | null, from: readonly number[]): boolean {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(versionText ?? "");
  if (!found) return false;
  const parts = found.slice(1, 4).map(Number);
  for (const [index, part] of parts.entries()) {
    if (part !== from[index]) return part > from[index]!;
  }
  return true;
}

/** Whether a Copilot CLI of this version reads its prompt from stdin (exported for tests). */
export const copilotReadsStdin = (versionText: string | null): boolean => copilotAtLeast(versionText, COPILOT_STDIN_FROM);

const pluginSupport = new Map<string, Promise<boolean>>();
/** Whether this Copilot CLI loads a plugin for one run (`--plugin-dir` in its help), asked once per program. */
function copilotTakesPlugins(bin: string): Promise<boolean> {
  let known = pluginSupport.get(bin);
  if (!known) {
    known = new Promise<boolean>((done) => {
      const probe = spawn(bin, ["help"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env: copilotEnv({}) });
      let out = "";
      const timer = setTimeout(() => probe.kill(), 15_000);
      probe.stdout.on("data", (chunk: Buffer) => void (out += chunk.toString("utf8")));
      probe.once("error", () => done(false));
      probe.once("close", () => {
        clearTimeout(timer);
        done(out.includes("--plugin-dir"));
      });
    });
    pluginSupport.set(bin, known);
  }
  return known;
}

const copilotVersions = new Map<string, Promise<string | null>>();
/** `copilot --version`, asked once per Copilot program for this process's life. */
function copilotVersion(bin: string): Promise<string | null> {
  let known = copilotVersions.get(bin);
  if (!known) {
    known = new Promise<string | null>((done) => {
      const probe = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env: copilotEnv({}) });
      let out = "";
      const timer = setTimeout(() => probe.kill(), 15_000);
      probe.stdout.on("data", (chunk: Buffer) => void (out += chunk.toString("utf8")));
      probe.once("error", () => done(null));
      probe.once("close", () => {
        clearTimeout(timer);
        done(out || null);
      });
    });
    copilotVersions.set(bin, known);
  }
  return known;
}

/** The prompt with the attached files' text after it, the text cut to the room the command line has (exported for tests). */
export function copilotPrompt(head: string, sections: string[], platform?: NodeJS.Platform, stdin = false): string {
  if (!sections.length) return head;
  const text = sections.join("\n\n");
  const room = copilotLimit(platform, stdin) - head.length - 2;
  if (text.length <= room) return `${head}\n\n${text}`;
  const cut = "\n[The rest of the attached files' text did not fit in the command line.]";
  return room > cut.length ? `${head}\n\n${text.slice(0, room - cut.length)}${cut}` : `${head}${cut}`;
}

/** The arguments for Copilot CLI (exported for tests). */
/**
 * `serversOff`: the person's own MCP servers (every source Copilot reads), each turned off where the turn has
 * Ensemble's tools only, with `--disable-mcp-server` (`disableFlag`: its help lists it) or else a `--deny-tool`
 * rule for the whole server, which wins over `--allow-all-tools`.
 */
export function copilotArgs(input: { prompt: string; mcpFile: string; model: string | null; effort: string | null; context?: string | null; platform?: NodeJS.Platform; attachments?: string[]; sessionId?: string | null; web?: boolean; stdin?: boolean; usageFile?: string | null; pluginDir?: string | null; name?: string | null; serversOff?: string[]; disableFlag?: boolean }): string[] {
  const limit = copilotLimit(input.platform);
  const prompt = input.prompt.length > limit ? input.prompt.slice(input.prompt.length - limit) : input.prompt;
  return [
    // Piped on stdin the prompt has no length limit; on the command line it is cut to fit, oldest text first.
    ...(input.stdin ? [] : ["-p", prompt]),
    "--stream",
    "on",
    "--output-format",
    "json",
    // Prompt mode needs tools allowed up front. With its own tools (`pluginDir`: Ensemble's hard floor as a
    // per-turn plugin's hook, own-tools.ts) every tool, path and URL; else the denials win over it.
    "--allow-all-tools",
    ...(input.pluginDir
      ? ["--allow-all-paths", "--allow-all-urls", "--plugin-dir", input.pluginDir]
      : [
          "--deny-tool",
          "shell",
          "--deny-tool",
          "write",
          // Copilot's web_fetch asks for url(); its web_search does not. Without own web both stay closed.
          ...(input.web ? [] : ["--deny-tool", "url", "--excluded-tools", "web_search"]),
          "--disable-builtin-mcps",
          ...(input.serversOff ?? []).flatMap((name) => (input.disableFlag ? ["--disable-mcp-server", name] : ["--deny-tool", name])),
        ]),
    // Nobody can answer Copilot's own question prompt here; Ensemble's tools carry the conversation.
    "--no-ask-user",
    "--no-auto-update",
    "--additional-mcp-config",
    `@${input.mcpFile}`,
    // The chat's session: started with this id on the first turn, resumed by it after.
    ...(input.sessionId ? ["--session-id", input.sessionId] : []),
    // A new session's name in Copilot's lists (VS Code's sessions too), in place of Ensemble's instructions.
    ...(input.name ? ["--name", input.name] : []),
    ...(input.attachments ?? []).flatMap((path) => ["--attachment", path]),
    ...(chosen(input.model) ? ["--model", input.model!] : []),
    ...(chosen(input.effort) ? ["--reasoning-effort", input.effort!] : []),
    ...(input.context === "long_context" ? ["--context", "long_context"] : []),
    ...(input.usageFile ? ["--usage-output-file", input.usageFile] : []),
  ];
}

const runCopilot: Driver = async ({ spec, io, bin, folder, own, mcp, files, session, servers, verdicts }) => {
  // `--session-id` would quietly start a new, empty session under the id of one deleted in Copilot.
  if (session?.resume && (await copilotHasSession(session.id)) === false) throw new SessionGone(`Copilot no longer has session ${session.id}`);
  const mcpFile = join(own ?? folder, "mcp.json");
  // A tool call may take minutes (a browser task, a slow connected app); Copilot's own MCP timeout is shorter.
  await writeFile(mcpFile, JSON.stringify({ mcpServers: { ensemble: { type: "local", ...mcp, tools: ["*"], timeout: TOOL_TIMEOUT_MS } } }), "utf8");
  const { attachments, sections } = copilotFiles(files);
  const version = await copilotVersion(bin);
  const stdin = copilotReadsStdin(version);
  const usageFile = copilotAtLeast(version, COPILOT_USAGE_FILE_FROM) ? join(own ?? folder, `usage-${randomUUID()}.json`) : null;
  const title = sessionTitle(spec.session?.title);
  const name = session && !session.resume && title && (await helpHas(bin, ["help"], "--name", copilotEnv({}))) ? copilotSessionName(title) : null;
  // A Copilot without --name names the session after its first message: the chat's title leads it.
  const prompt = copilotPrompt(name ? opening(spec, session) : titledOpening(spec, session), sections, process.platform, stdin);
  // Copilot saves every run as a session: a one-off turn names its own, to delete it afterwards (from 1.0.78, which takes --session-id).
  const oneOff = !session && stdin ? randomUUID() : null;
  // Its own tools need a Copilot that loads a plugin for one run; an older one has only Ensemble's.
  const pluginDir = spec.ownTools && (await copilotTakesPlugins(bin)) ? await writeCopilotFloorPlugin(join(own ?? folder, "copilot-floor"), chatHookCommand("copilot-cli")) : null;
  // With Ensemble's tools only, none of the person's own MCP servers (the built-in ones go with --disable-builtin-mcps).
  const serversOff = pluginDir ? [] : (servers ?? []).filter((server) => server.name !== "ensemble" && server.source !== "builtin").map((server) => server.name);
  const disableFlag = serversOff.length > 0 && (await helpHas(bin, ["--help"], "--disable-mcp-server", copilotEnv({})));
  const child = spawn(bin, copilotArgs({ prompt, mcpFile, model: spec.model, effort: spec.effort, context: spec.context ?? null, attachments, sessionId: session?.id ?? oneOff, web: spec.ownWeb === true, stdin, usageFile, pluginDir, name, serversOff, disableFlag }), {
    cwd: folder,
    // A hook of the person's own Ensemble connection (`ensemble hooks connect`) stays out of the turn.
    env: copilotEnv({ ...mcp.env, ENSEMBLE_RUN: "assistant-turn" }),
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  child.stdin.on("error", () => undefined);
  // On the command line, stdin closes empty at once.
  child.stdin.end(stdin ? prompt : undefined, "utf8");
  const stop = () => stopChild(child);
  io.signal.addEventListener("abort", stop, { once: true });
  const tools = new OwnToolLog("copilot-cli", io.onOwnTool, verdicts);
  const output = copilotOutput(chosen(spec.model), io.onDelta, tools);
  let stderr = "";
  createInterface({ input: child.stdout }).on("line", line => output.line(line));
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  try {
    let killed: NodeJS.Signals | null = null;
    const code = await new Promise<number>((done) =>
      child.once("close", (value, signal) => {
        killed = signal;
        done(value ?? 1);
      }),
    );
    if (io.signal.aborted) throw aborted();
    if (code !== 0 && session && /unknown option.{0,20}--session-id/i.test(stderr)) throw new SessionUnsupported(stderr.trim());
    if (code !== 0) throw exitProblem("copilot-cli", stderr, code, killed);
    const read = usageFile ? output.usageFile(await readFile(usageFile, "utf8").catch(() => null)) : null;
    const done = output.finish();
    // Copilot's usage file holds the whole session's tokens: this turn's are what it added since the last one.
    const totals = read?.totals ?? null;
    const base = session?.resume ? session.usage : undefined;
    const turn = read?.applied && totals && base && totals.in >= base.in && totals.out >= base.out ? { tokensIn: totals.in - base.in, tokensOut: totals.out - base.out } : {};
    return { ...done, ...turn, session: session?.id ?? null, oneOff, totals };
  } finally {
    tools.close();
    io.signal.removeEventListener("abort", stop);
    stop();
    if (usageFile) await rm(usageFile, { force: true }).catch(() => undefined);
  }
};

/** An ACP agent's own requests during an assistant turn: only Ensemble's tools may run. */
export function answerAcpTurn(method: string, params: Record<string, unknown>, server: string = RUN_SERVER): unknown {
  if (method === "session/request_permission") {
    const options = (Array.isArray(params.options) ? params.options : []) as Array<{ optionId: string; kind?: string }>;
    // Ensemble's only with a plain tool name: a server of the person's called ensemble__x is not (agent-mcp.ts isEnsembleTool).
    const ours = acpCalls((params.toolCall ?? {}) as Parameters<typeof acpCalls>[0], null, server).every((call) => isEnsembleTool(call.tool, server));
    const optionId = pickOption(options, ours);
    return optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } };
  }
  throw Object.assign(new Error(`${method} is not handled by Ensemble.`), { code: -32601 });
}

/** Grok Build, OpenCode, Gemini CLI or Antigravity for one assistant turn, in an empty folder with only Ensemble's tools. */
const runAcpTurn =
  (id: AcpEngine): Driver =>
  async ({ spec, io, folder, mcp, files, session, judge, verdicts, took, server = RUN_SERVER }) => {
    const model = chosen(spec.model);
    // A turn someone else can steer runs with none of the person's own MCP servers (acp.ts), or not at all.
    const home = spec.others ? othersHome(id) : null;
    if (home) await mkdir(home, { recursive: true, mode: 0o700 });
    const launch = await ACP_AGENTS[id].launch({ root: folder, sandboxed: false, trusted: false, model, extraEnv: mcp.env, ensembleMcpOnly: !spec.ownTools || Boolean(spec.node), ...(home ? { othersHome: home } : {}) });
    if (!launch) throw new AgentTurnError("not_installed", `${SUBSCRIPTION_INFO[id].label} is not on this computer.`);
    if (home && !launch.ownMcpOff) throw othersRefused(id);
    const child = spawn(launch.program, launch.args, { cwd: folder, env: launch.env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    child.stdin.on("error", () => undefined);
    const rpc = new RpcConnection((line) => child.stdin.writable && void child.stdin.write(line), { jsonrpc: true });
    const reply = acpReply();
    let stderr = "";
    let sessionId: string | null = null;
    let replaying = false;
    // A reopened session's replayed history: what the person added in the agent's app (outside.ts).
    const replayed: Array<Record<string, unknown>> = [];
    let overflow = false;
    /** The message this turn sent to the agent, which the session holds however the turn then ends. */
    let sent = 0;
    const tools = new OwnToolLog(id, io.onOwnTool, verdicts, server);
    // Its own web search and page reading, when the turn turns them on, each call checked (own-web.ts); every other tool of its own is refused.
    const announced: Announced = new Map();
    rpc.onRequest = async (method, params) => (judge ? answerAcpOwnTools(judge, method, params, server) : ((spec.ownWeb ? await answerOwnWeb(id, method, params, announced) : null) ?? answerAcpTurn(method, params, server)));
    rpc.onNotification = (method, params) => {
      if (method !== "session/update") return;
      if (replaying) {
        if (replayed.length < MAX_REPLAYED) replayed.push(params);
        else overflow = true;
        return;
      }
      const update = (params.update ?? {}) as { sessionUpdate?: string; content?: { type?: string; text?: string } };
      if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && update.content.text) {
        if (reply.chunk(update.content.text)) io.onDelta("\n\n");
        io.onDelta(update.content.text);
      } else {
        if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") reply.tool(update as { sessionUpdate?: string; status?: unknown });
        announce(announced, update as Record<string, unknown>);
        logAcpTool(tools, update as Record<string, unknown>);
      }
    };
    createInterface({ input: child.stdout }).on("line", (line) => (antigravityAuthLink(line) ? rpc.close("not signed in") : void rpc.receive(line)));
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4000);
    });
    child.once("close", () => rpc.close(`${SUBSCRIPTION_INFO[id].label} stopped. ${stderr.split("\n").filter((line) => line.trim()).slice(-3).join(" ")}`.trim()));
    const stop = () => {
      if (sessionId) rpc.notify("session/cancel", { sessionId });
      setTimeout(() => stopChild(child), 2000).unref();
    };
    io.signal.addEventListener("abort", stop, { once: true });
    try {
      const init = await rpc.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "ensemble", version: "1" }, ...(launch.initializeMeta ? { _meta: launch.initializeMeta } : {}) });
      const caps = acpPromptCaps(init);
      if (launch.authMethod) await rpc.request("authenticate", { methodId: launch.authMethod });
      const mcpServers = [{ name: server, command: mcp.command, args: mcp.args, env: Object.entries(mcp.env).map(([name, value]) => ({ name, value })) }];
      if (session && launch.resume === "session/load" && !loadsSessions(init)) throw new SessionUnsupported(`${SUBSCRIPTION_INFO[id].label} cannot reopen a session`);
      const started = session?.resume ? await reopen(rpc, launch.resume, session.id, folder, mcpServers, (on) => (replaying = on)) : await rpc.request("session/new", { cwd: folder, mcpServers });
      sessionId = typeof started.sessionId === "string" ? started.sessionId : null;
      if (!sessionId) throw agentProblem(id, "it did not start a session");
      await took?.(sessionId);
      // An agent that can start in a mode acting without asking (Antigravity, Mistral Vibe's accept-edits) goes to
      // the one that asks, so every tool of its own reaches answerAcpTurn and is refused.
      const modes = (started.modes ?? {}) as { currentModeId?: string; availableModes?: Array<{ id?: string }> };
      if (launch.askingMode && modes.currentModeId && modes.currentModeId !== launch.askingMode) {
        if (!(modes.availableModes ?? []).some((mode) => mode.id === launch.askingMode)) throw agentProblem(id, "it cannot be set to ask before it acts");
        await rpc.request("session/set_mode", { sessionId, modeId: launch.askingMode });
      }
      const config = Array.isArray(started.configOptions) ? (started.configOptions as ConfigOption[]) : [];
      const { model: modelOption, thought } = configChoices(config);
      if (model && modelOption && optionValues(modelOption).includes(model) && modelOption.currentValue !== model) await rpc.request("session/set_config_option", { sessionId, configId: modelOption.id, value: model });
      if (spec.effort && thought && optionValues(thought).includes(spec.effort)) await rpc.request("session/set_config_option", { sessionId, configId: thought.id, value: spec.effort });
      // ACP has no system prompt: Ensemble's instructions lead a session's first message, after the chat's title.
      sent = 1;
      const done = (await rpc.request("session/prompt", { sessionId, prompt: acpPrompt(titledOpening(spec, session), files, caps, SUBSCRIPTION_INFO[id].label) })) as { stopReason?: string; usage?: { inputTokens?: number; outputTokens?: number } };
      if (io.signal.aborted || done.stopReason === "cancelled") throw aborted();
      if (done.stopReason === "refusal") throw agentProblem(id, "it refused the request");
      return { text: reply.text(), model: model ?? modelOption?.currentValue ?? null, tokensIn: done.usage?.inputTokens ?? null, tokensOut: done.usage?.outputTokens ?? null, costUsd: null, session: session ? sessionId : null, oneOff: session ? null : sessionId, ...fromReplay(id, session, launch.resume === "session/load" && !overflow ? replayed : null) };
    } catch (error) {
      const thrown = io.signal.aborted ? aborted() : error instanceof AgentTurnError || error instanceof SessionGone || error instanceof SessionUnsupported ? error : agentProblem(id, error instanceof Error ? error.message : String(error));
      // A message sent before the turn failed or was stopped is in the session all the same: the count goes with what is thrown (`notePromptsAfter`).
      throw sent ? withPrompts(thrown, sessionId, fromReplay(id, session, launch.resume === "session/load" && !overflow ? replayed : null, sent).prompts) : thrown;
    } finally {
      tools.close();
      io.signal.removeEventListener("abort", stop);
      stopChild(child);
    }
  };

const DRIVERS: Record<SubscriptionProvider, Driver> = {
  "claude-code": runClaude,
  codex: runCodex,
  "cursor-agent": runCursor,
  "copilot-cli": runCopilot,
  "grok-cli": runAcpTurn("grok-cli"),
  opencode: runAcpTurn("opencode"),
  "gemini-cli": runAcpTurn("gemini-cli"),
  antigravity: runAcpTurn("antigravity"),
  "mistral-vibe": runAcpTurn("mistral-vibe"),
  "qwen-code": runAcpTurn("qwen-code"),
  "kimi-code": runAcpTurn("kimi-code"),
};

/** Turns of one chat, one at a time: they share its session and its folder. */
const chats = new Map<string, Promise<unknown>>();

/** Resolves once the chat's turn in progress here (if any) has ended, so its session is not saved again after it is deleted. */
export async function chatSettled(key: string): Promise<void> {
  while (chats.has(key)) await chats.get(key)!.catch(() => undefined);
}

/** A node's project folder in the Ensemble workspace (agent-projects.ts); null when there is none here. */
async function groupFolder(group: SessionGroup): Promise<string | null> {
  try {
    // Loaded only for a node's turn: the workspace's guard reads the runtime's settings.
    const [{ projectFolder }, { workspaceRoot }] = await Promise.all([import("../workspace/agent-projects.js"), import("../workspace/guard.js")]);
    return await projectFolder(await workspaceRoot(), group);
  } catch {
    return null;
  }
}

/** Runs the turn with the agent's own sign-in; the tools are called through `io.call`. */
export async function runAgentTurn(spec: AgentTurnSpec, io: AgentTurnIO): Promise<AgentTurnResult> {
  const key = spec.session && SESSION_KEY.test(spec.session.key) ? spec.session.key : null;
  if (!key) return runTurn(spec, io, null);
  const before = chats.get(key) ?? Promise.resolve();
  // A turn that failed or was stopped notes its session's prompts after its error has gone back (`notePromptsAfter`):
  // the chat's next turn starts once that note is written.
  let noting: Promise<void> | null = null;
  const later = (note: Promise<void>) => void (noting = note);
  const turn = before.then(() => runTurn(spec, io, key, later), () => runTurn(spec, io, key, later));
  const settled = turn.then(() => undefined, () => noting).catch(() => undefined);
  chats.set(key, settled);
  void settled.then(() => {
    if (chats.get(key) === settled) chats.delete(key);
  });
  return turn;
}

/**
 * Notes how many prompts the chat's session holds after a turn there failed or was stopped (turn-sessions.ts
 * `notePrompts`): a message the agent took before then is in the session all the same, and the next turn would
 * otherwise bring it in as something the person said in the agent's app. Codex, Cursor's agent and the ACP agents
 * count their prompts as they go and carry the count on what they throw (`withPrompts`); Claude Code's and Copilot's
 * transcripts are read. A turn whose message never went out (nothing carried, or the count the session had as the
 * turn began, `began`) leaves the count as it was, so what the person said in the agent's app before it still comes
 * in with the next turn. `next`: a stopped turn's place in the chat, which the session takes too. Never fails.
 */
async function notePromptsAfter(input: { key: string; agent: SubscriptionProvider; session: string; folder: string; error: unknown; began: number | null; next?: number }): Promise<void> {
  let prompts: number | null;
  if (input.agent === "claude-code" || input.agent === "copilot-cli") {
    prompts = await sessionPrompts(input.agent, input.session, input.folder).catch(() => null);
    if (prompts !== null && prompts === input.began) return;
  } else {
    const counted = promptsOf(input.error);
    if (!counted) return;
    prompts = counted.session === input.session ? counted.prompts : null;
  }
  await notePrompts(input.key, input.session, prompts, input.next).catch(() => undefined);
}

/** `later`: takes the note a turn that failed or was stopped in the chat's session starts (`notePromptsAfter`). */
async function runTurn(spec: AgentTurnSpec, io: AgentTurnIO, key: string | null, later?: (note: Promise<void>) => void): Promise<AgentTurnResult> {
  const found_ = await agentBinary(spec.agent);
  const info = SUBSCRIPTION_INFO[spec.agent];
  if (!found_) throw new AgentTurnError("not_installed", `${info.label} is not on this computer. ${info.install.label} (${info.install.url}), sign in, and try again.`);
  if (io.signal.aborted) throw aborted();
  const agent = await refreshAgent(spec.agent);
  if (io.signal.aborted) throw aborted();
  if (agent?.signedIn === false) throw new AgentTurnError("signed_out", agent.problem || `${info.label} is not signed in with a subscription on this computer. Sign in from Settings → Models.`);
  // Always validate against this computer's fresh capabilities, including relayed turns.
  const levels = agent?.models.find((row) => row.id === spec.model)?.efforts ?? agent?.efforts ?? [];
  const thinking = checkEffort(spec.agent, spec.model ?? "default", spec.effort, { efforts: levels });
  if (!thinking.ok) throw new AgentTurnError("failed", thinking.message);
  // A turn someone else can steer never keeps the agent's own tools, whatever else it carries.
  spec = { ...spec, effort: thinking.send, ...(spec.others ? { ownTools: false, node: undefined } : {}) };
  // A chat keeps one folder for its session (Claude Code finds a session by the folder it began in), named after
  // the chat (turn-sessions.ts chatFolder); a node's chats share its project's folder, where its apps list them together.
  const group = key && spec.session?.group ? await groupFolder(spec.session.group) : null;
  const named = key && !group ? await chatFolder(key, { agent: spec.agent, title: spec.session?.title, keepDays: spec.session?.keepDays }) : null;
  const folder = group ?? named?.folder ?? (await mkdtemp(join(tmpdir(), "ensemble-turn-")));
  if (key) await mkdir(folder, { recursive: true });
  // The turn's own files and settings stay out of a shared folder: one folder per chat beside it.
  const own = group ? sessionFolder(key!) : folder;
  if (group) await mkdir(own, { recursive: true });
  // The MCP servers the agent loads by itself here: turned off where the turn has Ensemble's tools only (on a Copilot
  // too old to load a plugin, too), and on Codex in a node's turn as well; in a node's own turn on Copilot they stay and
  // its judge knows their tools by name. A chat with all of its own tools keeps them as the person set them up.
  const restricted = !spec.ownTools || Boolean(spec.node);
  // Codex's are listed in every turn: Ensemble's server must not take the name of one of them (agent-mcp.ts runServerName).
  const listing =
    spec.agent === "copilot-cli" && (restricted || !(await copilotTakesPlugins(found_.path)))
      ? await copilotMcpServers(found_.path, folder, copilotEnv({}), { retryFailed: Boolean(spec.others) })
      : spec.agent === "codex"
        ? await codexMcpServers(found_.path, folder, codexEnv({}), { retryFailed: Boolean(spec.others) })
        : null;
  // Read from a settings file the list can miss servers (a plugin's, a folder's): a turn someone else can steer needs the agent's own
  // (where they are turned off; a chat with all of Codex's own tools lists them only for the name).
  if (spec.others && listing && !listing.listed && (spec.agent !== "codex" || restricted)) {
    if (!key) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
    const [name, program] = spec.agent === "codex" ? ["Codex", "codex"] : ["GitHub Copilot", "copilot"];
    throw othersRefused(spec.agent, `${name} did not list its MCP servers here (\`${program} mcp list --json\` failed or took longer than 15 seconds)`);
  }
  // Turned off only where the turn has Ensemble's tools only, or is a node's: a chat with all of Codex's own tools keeps them.
  const servers = spec.agent === "codex" && !restricted ? [] : (listing?.servers ?? []);
  // What Ensemble's server is called in the turn: `ensemble`, unless a server of the person's own for this agent has that
  // name and the two cannot share it (agent-mcp.ts: on Codex a `url` entry, on Cursor's agent any), and on OpenCode always
  // one of the turn's own, as OpenCode names a server's tools `<server>_<tool>`. The instructions then name that one, and so
  // does a resumed session's update.
  const runServer =
    spec.agent === "codex"
      ? codexRunServerName(listing)
      : spec.agent === "cursor-agent" && !spec.others
        ? runServerName(await cursorMcpServerNames(folder))
        : spec.agent === "opencode"
          ? opencodeRunServerName()
          : RUN_SERVER;
  if (runServer !== RUN_SERVER) spec = { ...spec, system: withRunServerName(spec.system, runServer) };
  // With its own tools, each of the agent's calls is judged from the turn's folder: by the hard floor, or a node's folder
  // policy (loaded only for a node's turn: it reads this computer's own settings and rules).
  // A node's turn keeps how each of the agent's own calls was answered, for its trace.
  const verdicts = spec.ownTools && spec.node ? new OwnVerdicts() : undefined;
  const judge = !spec.ownTools ? undefined : spec.node ? (await import("./node-own-tools.js")).nodeOwnJudge({ folder, node: spec.node, app: spec.agent, mcpServers: servers, ...(io.ask ? { ask: io.ask } : {}), ...(verdicts ? { onVerdict: verdicts.note } : {}) }) : floorJudge(folder, spec.agent);
  const bridge = openBridge(spec.tools, io.call, judge ? { judge } : {});
  let handedOff = false;
  const mcp: McpServer = {
    command: process.execPath,
    args: [hookScriptPath("ensemble-ask-mcp.mjs")],
    env: { ENSEMBLE_ENGINE_URL: localApiUrl(), ENSEMBLE_ASSISTANT_TURN: bridge.credential },
  };
  try {
    let files: SavedTurnFile[] = [];
    if (spec.files?.length) {
      const fetched = await saveTurnFiles(spec.files, io.readFile, join(own, "files"), io.signal);
      files = fetched.saved;
      spec = { ...spec, prompt: spec.prompt + filesNote(fetched) };
    }
    const history = spec.session?.history.trim() ?? "";
    // A new session gets the chat so far before the message; a resumed one already has it.
    // Claude Code and Codex take the instructions with every turn; the others only in a session's first message. Codex
    // keeps a thread's developer instructions from its start (a resume does not replace them): in a chat where they are
    // added to its own (`appendsInstructions`) it hears what changed, as the others do.
    const perTurn = spec.agent === "claude-code" || (spec.agent === "codex" && !appendsInstructions(spec));
    const position = spec.session?.position;
    // Another message of a turn goes on in the session that took that turn, or is not sent: never in a new one.
    const only = spec.session?.resume === "only";
    // The home the agent keeps this turn's session in, where a turn someone else can steer moves it (acp.ts `othersHome`).
    const home: SessionHome | undefined = SESSIONS_IN_HOME.has(spec.agent) ? (spec.others ? "others" : "own") : undefined;
    const look = key ? await lookSession(key, spec.agent, spec.system, perTurn, position, only, home) : null;
    const kept = look?.found ?? null;
    // The chat's session in the other home: kept with its retired sessions, to be deleted with the chat.
    const retire = look?.retire;
    // Why the chat's earlier session, when it has one, does not go on: recorded with the turn (session-restart.ts).
    let restart: Restart | null = look?.declined ? restartOf(look.declined) : null;
    // What the person added in the agent's own app since Ensemble's last turn is brought into the chat before this
    // message, and the session goes on (outside.ts). Claude Code's and Copilot's transcripts are read here; Codex
    // and the ACP agents read theirs as they reopen the session (`since`).
    const read = kept && kept.prompts !== undefined ? await readOutside(spec.agent, kept.id, folder, kept.prompts).catch(() => null) : null;
    let outside: Outside | null = read;
    // How many prompts Claude Code's or Copilot's session held as the turn began: Ensemble's count and what the person added since.
    const began = kept?.prompts !== undefined ? kept.prompts + (read ? read.turns.length + read.earlier : 0) : null;
    const found = kept;
    // A resumed session whose instructions changed hears only what changed; most of them changed: a new session.
    const update = found?.text !== null && found?.text !== undefined ? instructionsUpdate(found.text, spec.system) : "";
    if (found && update === null) restart = restartOf("instructions");
    const earlier = found && update !== null ? found.id : null;
    if (only && !earlier) throw new AgentTurnError("failed", NOT_KEPT);
    // Claude Code and Copilot run in the session they are given; the others say theirs as they start it.
    const given = spec.agent === "claude-code" || spec.agent === "copilot-cli";
    // Stopped because the node's turn parked: the chat keeps this session, now holding the message and the wait for the
    // owner, as after a turn that ended.
    const keepParked = async (session: TurnSession, error: unknown): Promise<void> => {
      if (!key || io.signal.reason !== PARK_STOP) return;
      const native = given ? session?.id : promptsOf(error)?.session;
      if (!native) return;
      await saveSession(key, spec.agent, native, spec.system, {
        ...(position === undefined ? {} : { next: position + 2 }),
        ...(group ? { folder: group } : {}),
        ...(named ? { dir: named.dir } : {}),
        ...(spec.session?.keepDays ? { keepDays: spec.session.keepDays } : {}),
        ...(home ? { home } : {}),
        ...(retire ? { retire } : {}),
        perTurn,
        usage: session?.resume ? (found?.usage ?? null) : null,
        prompts: given ? await sessionPrompts(spec.agent, native, folder).catch(() => null) : (promptsOf(error)?.prompts ?? null),
      }).catch(() => undefined);
    };
    // The session that takes the message, noted before the agent has it (turn-sessions.ts `takeSession`): when this
    // computer restarts mid-turn nothing after is saved, and the turn's continuation goes on in that session.
    let taken = null as string | null;
    const take = async (id: string): Promise<void> => {
      taken = id;
      await takeSession(key!, spec.agent, id, spec.system, { ...(position === undefined ? {} : { position }), perTurn, ...(group ? { folder: group } : {}), ...(spec.session?.keepDays ? { keepDays: spec.session.keepDays } : {}), ...(home ? { home } : {}) }).catch(() => undefined);
    };
    const run = async (session: TurnSession): Promise<DriverResult> => {
      if (key && session && (session.resume || given)) await take(session.id);
      try {
        return await DRIVERS[spec.agent]({
          spec: { ...spec, prompt: session?.resume ? (update ? `${update}\n\n---\n\n${spec.prompt}` : spec.prompt) : history ? `${history}\n\n---\n\n${spec.prompt}` : spec.prompt },
          io,
          bin: found_.path,
          folder,
          files,
          mcp,
          session,
          own,
          servers,
          server: runServer,
          listed: bridge.listed,
          ...(judge ? { judge } : {}),
          ...(verdicts ? { verdicts } : {}),
          ...(key && session && !session.resume && !given ? { took: take } : {}),
        });
      } catch (error) {
        await keepParked(session, error);
        throw error;
      }
    };
    let result: DriverResult;
    let resumed = Boolean(earlier);
    try {
      try {
        result = await run(key ? (earlier ? { id: earlier, resume: true, ...(found?.usage ? { usage: found.usage } : {}), ...(found?.prompts !== undefined ? { since: found.prompts } : {}) } : { id: randomUUID(), resume: false }) : null);
      } catch (error) {
        // The chat's session went on but the turn failed or was stopped: its prompts are noted for the next turn, once
        // this error has gone back. A session the agent could not reopen, or an agent that keeps none, leaves nothing to note.
        if (key && earlier && !(error instanceof SessionGone || error instanceof SessionBusy || error instanceof SessionUnsupported)) {
          // A stopped turn stays in the chat with its "Stopped.": the session's place in the chat moves with it (a failed turn's does not).
          const next = io.signal.aborted && position !== undefined ? { next: position + 2 } : {};
          later?.(notePromptsAfter({ key, agent: spec.agent, session: earlier, folder, error, began, ...next }).catch(() => undefined));
        }
        if (io.signal.aborted || !key) throw error;
        if (only) throw error instanceof SessionGone || error instanceof SessionBusy || error instanceof SessionUnsupported ? new AgentTurnError("failed", NOT_KEPT) : error;
        if (error instanceof SessionGone || error instanceof SessionBusy) {
          restart = restartOf(error instanceof SessionBusy ? "busy" : "gone", error);
          // What the person added there before it could not be reopened still comes in.
          outside ??= error.outside;
          // Kept to be deleted with the chat, unless the agent said it no longer has it: never on its word in a home the
          // session may not have been made in (an entry from before homes were kept).
          await forgetSession(key, { gone: error instanceof SessionGone && error.proven && (!home || found?.home === home) });
          resumed = false;
          result = await run({ id: randomUUID(), resume: false });
        } else if (error instanceof SessionUnsupported) {
          resumed = false;
          result = await run(null);
        } else throw error;
      }
    } catch (error) {
      // The turn ended here without its session saved: the chat's session stays as it was.
      if (key && taken) await untakeSession(key, taken).catch(() => undefined);
      throw error;
    }
    // The chat will have this message and its reply: the next turn resumes only from there.
    if (key && result.session) {
      await saveSession(key, spec.agent, result.session, spec.system, {
        ...(position === undefined ? {} : { next: position + 2 }),
        ...(group ? { folder: group } : {}),
        ...(named ? { dir: named.dir } : {}),
        ...(spec.session?.keepDays ? { keepDays: spec.session.keepDays } : {}),
        ...(home ? { home } : {}),
        ...(retire ? { retire } : {}),
        perTurn,
        usage: result.totals ?? null,
        // How many prompts the session holds now, to read only what comes after next time (outside.ts).
        prompts: result.prompts !== undefined ? result.prompts : await sessionPrompts(spec.agent, result.session, folder).catch(() => null),
      });
    } else if (key && taken) await untakeSession(key, taken).catch(() => undefined);
    // A turn that keeps no session leaves none in the agent either, deleted in the folder it ran in, which goes after.
    if (result.oneOff) {
      dropOneOff(spec.agent, result.oneOff, key ? undefined : folder);
      handedOff = !key;
    }
    if (restart && !resumed) console.warn(`[ensemble] A ${info.label} chat went on in a new session: ${restart.reason}${restart.error ? ` (${restart.error})` : ""}`);
    outside ??= result.outside ?? null;
    const { session: _session, oneOff: _oneOff, totals: _totals, prompts: _prompts, outside: _outside, ...answer } = result;
    return { ...answer, resumed, ...(restart && !resumed ? { restart } : {}), ...(outside?.turns.length ? { outside } : {}) };
  } finally {
    bridge.close();
    // A chat's folder stays for its next turn; the files of this turn do not. A one-off's folder is dropOneOff's.
    if (!handedOff) await rm(key ? join(own, "files") : folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
