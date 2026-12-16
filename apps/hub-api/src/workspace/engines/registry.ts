/**
 * Live engine runs on this computer, so the hook a coding agent calls can be
 * judged against its run. Each run gets a random secret that the agent's
 * hook sends back; it only lets the hook *ask* (the answer still comes from
 * the run's rules or the person), so a command that reads it gains nothing.
 */
import type { ChildProcess } from "node:child_process";
import { mcpSharedLines } from "@ensemble/shared-types";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { JobContext } from "../tools.js";
import { judgeEngineCall, type EngineAnswer, type EngineCall } from "./judge.js";
import { adoptSession } from "../runner.js";
import { isChatTurn, isCodeAgentTurn } from "../trust.js";
import { isTeamLeadTurn } from "../../roles/orchestration.js";

type Run = { ctx: JobContext; secret: string };

/** The agent could not reopen an earlier chat session (deleted, or from another computer): start a new one. */
export class SessionGoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionGoneError";
  }
}

/**
 * The earlier session is still there, but the agent's own app held it for the whole wait (Codex: the ChatGPT
 * app had the thread open): the run starts a new one all the same, and says why (session-restart.ts).
 */
export class SessionBusyError extends SessionGoneError {
  constructor(message: string) {
    super(message);
    this.name = "SessionBusyError";
  }
}

/**
 * The run MCP server's instructions (its `initialize` answer, scripts/ensemble-ask-mcp.mjs `instructionsFor`): its
 * own first line, then the lines every Ensemble MCP server ends with (@ensemble/shared-types mcp-text). A task run's
 * brief has the work; a chat has the person's board, and a Code tab turn Ensemble's actions as well.
 */
export function runMcpInstructions(kind: "task" | "chat" | "code"): string {
  const lead =
    kind === "task"
      ? "Your brief has the work and what Ensemble knows around it: ensemble_context and ensemble_search find more before you ask the person."
      : "This server is the person's Ensemble.";
  // A Code tab turn's packet already says that records and apps are information (code/05-authority).
  return [lead, ...mcpSharedLines({ changes: kind !== "chat", apps: true, data: kind !== "code", skill: true, webApp: true })].join(" ");
}

/**
 * Environment for the run's ensemble MCP server: chat turns also get the person's board (`ensemble_*`
 * tools), a turn of the Code tab's agent (`context.surface` "code") Ensemble's actions as well, and a
 * turn that leads a team the run tools that hand work to its roles (roles/team-run.ts). Its instructions
 * come with it (`runMcpInstructions`), as the server has no copy of Ensemble's texts.
 */
/** `askSliceMs`: the agent stops waiting for an MCP call on its own, so `ask_person` answers within that (engines/ask-slices.ts). */
export function mcpEnv(credential: string, chat: boolean, context?: unknown, askSliceMs?: number): Record<string, string> {
  return {
    ENSEMBLE_ENGINE_URL: localApiUrl(),
    ENSEMBLE_RUN: credential,
    ENSEMBLE_INSTRUCTIONS: runMcpInstructions(!chat ? "task" : isCodeAgentTurn(context) ? "code" : "chat"),
    ...(chat ? { ENSEMBLE_CHAT: "1" } : {}),
    ...(chat && isCodeAgentTurn(context) ? { ENSEMBLE_CODE_AGENT: "1" } : {}),
    ...(chat && isTeamLeadTurn(context) ? { ENSEMBLE_TEAM: "1" } : {}),
    ...(askSliceMs ? { ENSEMBLE_ASK_SLICE_MS: String(askSliceMs) } : {}),
  };
}
/**
 * A read-only run's environment for its agent: git takes no optional lock (`git status` refreshing the index), so
 * read-only runs side by side in one folder never hold `.git/index.lock` or leave one behind for the next writer.
 */
export function readOnlyEnv(ctx: Pick<JobContext, "accessMode">): Record<string, string> {
  return ctx.accessMode === "review" ? { GIT_OPTIONAL_LOCKS: "0" } : {};
}

/**
 * The engine could not start or carry on for a reason that passes: the system keychain was locked
 * right after a restart, the network or the provider's servers were down. The run waits and tries
 * again (agent.ts) instead of failing with a wrong diagnosis.
 */
export class EngineTransientError extends Error {
  constructor(
    message: string,
    /** What to tell the person if every retry fails. */
    readonly finalMessage = message,
  ) {
    super(message);
    this.name = "EngineTransientError";
  }
}

/** What an engine says when it has no usable sign-in. A bare "auth" in an error (OAuth for an MCP server, say) is not one. */
export const SIGNED_OUT = /authentication required|not (logged|signed) in|please (log|sign) ?in|unauthori[sz]ed|\b401\b|copilot login|no authentication available|missing api key for [a-z]+ provider/i;
/** The network or GitHub's servers, not the person's account. */
export const UNREACHABLE = /ECONN(RESET|REFUSED|ABORTED)|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|fetch failed|socket hang up|network (error|is unreachable)|timed? ?out|\b(502|503|504)\b|service unavailable|rate.?limit|\b429\b/i;
const runs = new Map<string, Run>();
let localPort = 0;

export function setLocalPort(port: number): void {
  localPort = port;
}

export function localApiUrl(): string {
  if (!localPort) throw new Error("The local API port is not known yet.");
  return `http://127.0.0.1:${localPort}`;
}

/**
 * Whether the person trusted this very folder themselves (a saved trust rule naming it, for good
 * or for this task), so the engine treats it as trusted too: Claude Code loads the folder's
 * `.claude/` settings and Codex its `.codex/`, as in the person's own terminal, where trust is per
 * folder too. A folder inside a trusted one, the workspace root and fresh clones are trusted by
 * Ensemble's rules only and stay untrusted for the engine, so a repository's own hooks never run there.
 */
export function engineTrust(ctx: Pick<JobContext, "exactTrust">): boolean {
  return ctx.exactTrust === true;
}

export function registerEngineRun(ctx: JobContext): string {
  const secret = randomBytes(24).toString("hex");
  runs.set(ctx.job.id, { ctx, secret });
  return `${ctx.job.id}.${secret}`;
}

/**
 * Whether a run's end stops what its agent left running: a task's run and a plan step's run (`mission`), which nobody
 * watches. A chat turn's and a node's session run outside a plan are kept (`keepsProcesses` on a paired computer,
 * where the run does not say it is a node's): the person may have asked for a server to look at.
 */
export function stopsLeftovers(context: unknown): boolean {
  if (isChatTurn(context)) return false;
  const value = (typeof context === "object" && context !== null ? context : {}) as { node?: unknown; mission?: unknown; keepsProcesses?: unknown };
  if (value.keepsProcesses === true) return false;
  return !value.node || (typeof value.mission === "object" && value.mission !== null);
}

/**
 * The engine's own program has started, in a session of its own. In a run that `stopsLeftovers`, that session joins
 * the run's commands once the program ends (`adoptSession`), so the run's end stops what its agent left running there,
 * such as a server it started and never stopped.
 */
export function engineStarted(ctx: Pick<JobContext, "job">, child: Pick<ChildProcess, "pid" | "once">): void {
  if (stopsLeftovers(ctx.job.context)) adoptSession(ctx.job.id, child);
}

export function unregisterEngineRun(jobId: string): void {
  runs.delete(jobId);
}

export function engineRunFor(credential: string | undefined): Run | null {
  if (!credential) return null;
  const dot = credential.lastIndexOf(".");
  if (dot <= 0) return null;
  const run = runs.get(credential.slice(0, dot));
  if (!run) return null;
  const given = Buffer.from(credential.slice(dot + 1));
  const expected = Buffer.from(run.secret);
  return given.length === expected.length && timingSafeEqual(given, expected) ? run : null;
}

export async function judge(run: Run, call: EngineCall): Promise<EngineAnswer> {
  await run.ctx.event("engine_tool", { tool: call.tool, ...(typeof call.input.command === "string" ? { command: String(call.input.command).slice(0, 300) } : {}) });
  return judgeEngineCall(run.ctx, call);
}

/** A root `scripts/` file: in the repository, or copied into the packaged sidecar at app/scripts/hooks/. */
export function hookScriptPath(name = "ensemble-hook.mjs"): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [resolve(here, "../../../../../scripts", name), resolve(here, "../../../scripts/hooks", name)];
  return candidates.find((path) => existsSync(path)) ?? candidates[0]!;
}
