/**
 * The decision router: permission prompts from other agents (Cursor, Claude
 * Code, VS Code Copilot) land on Needs me, and the answer goes back to the
 * exact tool call that asked. The hook process holds the tool call open while
 * it long-polls here; nothing is guessed if nobody answers — the hook falls
 * back to the tool's own prompt.
 */
import { EventEmitter } from "node:events";
import type { AgentDecision, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./prisma.js";
import { sseHub } from "./sse.js";
import { actorFor } from "../sharing/context.js";

export const decisionBus = new EventEmitter();
decisionBus.setMaxListeners(0);

/**
 * The reason a request closes with when the run that asked it ends. The database sets it in the same
 * transaction as the run's end (trigger `workspace_jobs_close_decisions`, migration 20261102120000).
 */
export const WORK_ENDED = "Its work ended.";
/** What a late answer to a request whose work ended is told. Nothing changes. */
export const ENDED_WITH_WORK = "This request ended with its work.";

/** A run that ended: its requests can no longer be answered. */
export const JOB_ENDED = ["succeeded", "failed", "cancelled", "interrupted", "blocked"] as const;

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Why a request that is no longer pending cannot be answered, in words for the person. One Ensemble
 * answered because nobody did (workspace/ask-timers.ts) says what it picked.
 */
export function closedRefusal(row: Pick<AgentDecision, "status" | "reason"> & Partial<Pick<AgentDecision, "scope" | "autoChoice">>): string {
  if (row.status === "expired") return row.reason === WORK_ENDED ? ENDED_WITH_WORK : "The tool stopped waiting. It showed its own prompt instead.";
  if (row.status === "settled") return row.reason ?? "Already answered in the tool.";
  if (row.scope === "auto") return row.autoChoice ? `Ensemble already answered: ${row.autoChoice.replace(/\s*\(recommended\)$/i, "")} (the agent's recommendation).` : "Ensemble already answered: the agent chooses.";
  return "Already answered.";
}

/**
 * Closes requests whose job ended or disappeared, or whose task or run was removed.
 * Returns how many closed, without approving or denying a tool call.
 */
export async function closeEndedWork(db: Db, jobIds: string[]): Promise<number> {
  if (!jobIds.length) return 0;
  const live = await db.workspaceJob.findMany({
    where: { id: { in: jobIds }, status: { notIn: [...JOB_ENDED] }, task: { deletedAt: null, status: { notIn: ["done", "dropped"] } }, OR: [{ run: null }, { run: { deletedAt: null } }] },
    select: { id: true },
  });
  const liveIds = new Set(live.map(job => job.id));
  const ended = jobIds.filter(id => !liveIds.has(id));
  if (!ended.length) return 0;
  const closed = await db.agentDecision.updateMany({
    where: { sessionId: { in: ended }, source: "ensemble", status: "pending" },
    data: { status: "expired", reason: WORK_ENDED, decidedAt: new Date() },
  });
  return closed.count;
}

export async function closeStaleRunDecisions(db: Db, userId: string): Promise<void> {
  const pending = await db.agentDecision.findMany({ where: { userId, source: "ensemble", status: "pending", sessionId: { not: null } }, select: { sessionId: true }, take: 500 });
  const closed = await closeEndedWork(db, pending.flatMap(row => row.sessionId ? [row.sessionId] : []));
  if (closed) sseHub.publish(userId, { event: "decision", data: { status: "expired" } });
}

/**
 * Settles a pending request once. Every surface (the web, a phone, the CLI, a node) answers through a
 * compare-and-set on `pending`, so the first valid answer wins and a later one changes nothing. Null
 * when it was no longer pending.
 */
export async function decideOnce(db: Db, id: string, data: Prisma.AgentDecisionUpdateManyMutationInput): Promise<AgentDecision | null> {
  const won = await db.agentDecision.updateMany({ where: { id, status: "pending" }, data });
  if (won.count !== 1) return null;
  return db.agentDecision.findUnique({ where: { id } });
}

export type Source = "cursor" | "claude" | "copilot" | "codex" | "other";

export interface Normalized {
  source: Source;
  event: string;
  toolName: string;
  title: string;
  command: string | null;
  sessionId: string | null;
  cwd: string | null;
  detail: Record<string, unknown>;
}

const str = (value: unknown): string | null => (typeof value === "string" && value.length ? value : null);

function toolInput(payload: Record<string, unknown>): Record<string, unknown> {
  const raw = payload.tool_input ?? payload.toolInput ?? payload.toolArgs ?? payload.input ?? {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { value: raw };
    }
  }
  return (raw ?? {}) as Record<string, unknown>;
}

const MCP_SERVERS: Record<string, string> = { github: "GitHub", gitlab: "GitLab", linear: "Linear", notion: "Notion", slack: "Slack", jira: "Jira", figma: "Figma", gmail: "Gmail" };

/** An MCP server's tool in words: `mcp__github__create_pull_request` reads "Create pull request in GitHub". */
export function mcpTitle(toolName: string): string {
  const [first = "", ...rest] = toolName.replace(/^MCP:\s*/i, "").replace(/^mcp__/, "").split("__");
  const words = (text: string) => text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  const tool = words(rest.length ? rest.join(" ") : first);
  const text = rest.length ? `${tool} in ${MCP_SERVERS[first.toLowerCase()] ?? words(first)}` : tool;
  return text ? text[0]!.toUpperCase() + text.slice(1) : "Use a tool";
}

function titleFor(toolName: string, command: string | null, input: Record<string, unknown>): string {
  if (command) return `Run \`${command.length > 140 ? `${command.slice(0, 140)}…` : command}\``;
  const path = str(input.file_path) ?? str(input.path) ?? str(input.filePath) ?? str(input.target_file);
  if (path) return `${toolName} ${path}`;
  if (toolName.startsWith("MCP") || toolName.startsWith("mcp__")) return mcpTitle(toolName);
  const url = str(input.url);
  if (url) return `${toolName} ${url}`;
  return `Use ${toolName}`;
}

export function normalize(source: Source, event: string, payload: Record<string, unknown>): Normalized {
  const input = toolInput(payload);
  let toolName = str(payload.tool_name) ?? str(payload.toolName) ?? "tool";
  let command: string | null = null;
  if (event === "beforeShellExecution") {
    toolName = "Shell";
    command = str(payload.command);
  } else if (event === "beforeMCPExecution") {
    toolName = `MCP: ${str(payload.tool_name) ?? "tool"}`;
  } else {
    command = str(input.command) ?? str(input.cmd) ?? (["Shell", "Bash", "run_in_terminal", "runInTerminal"].includes(toolName) ? str(input.value) : null);
  }
  const question = str(payload.question) ?? str(payload.prompt);
  const options = (Array.isArray(payload.options) ? payload.options.filter((item): item is string => typeof item === "string") : []).slice(0, 12);
  // Claude Code's AskUserQuestion: each option's description, multi-select, and a typed "Other" answer.
  const optionDetails = Array.isArray(payload.option_details)
    ? payload.option_details
        .filter((item): item is { label: string; description?: unknown } => Boolean(item) && typeof (item as { label?: unknown }).label === "string")
        .slice(0, 12)
        .map((item) => ({ label: item.label.slice(0, 200), description: typeof item.description === "string" ? item.description.slice(0, 500) : "" }))
    : [];
  const cwd = str(payload.cwd) ?? (Array.isArray(payload.workspace_roots) ? str(payload.workspace_roots[0]) : null);
  const sessionId = str(payload.session_id) ?? str(payload.sessionId) ?? str(payload.conversation_id) ?? null;
  return {
    source,
    event,
    toolName,
    command,
    title: question ?? titleFor(toolName, command, input),
    sessionId,
    cwd,
    detail: {
      input,
      server: str(payload.url) ?? str(payload.command_line) ?? (event === "beforeMCPExecution" ? str(payload.command) : null),
      suggestions: payload.permission_suggestions ?? null,
      transcript: str(payload.transcript_path),
      model: str(payload.model),
      options,
      ...(event === "question"
        ? { optionDetails, multiSelect: payload.multi_select === true, allowCustom: payload.allow_custom !== false, header: str(payload.header) }
        : {}),
    },
  };
}

export async function matchingRule(userId: string, call: Normalized) {
  const rules = await prisma.decisionRule.findMany({
    where: { userId, toolName: call.toolName, source: { in: [call.source, "*"] } },
    orderBy: { createdAt: "desc" },
  });
  return (
    rules.find(
      (rule) =>
        (rule.pattern === "*" || (call.command !== null && rule.pattern === call.command)) &&
        (!rule.sessionId || rule.sessionId === call.sessionId),
    ) ?? null
  );
}

/** The account whose computer runs a shared space's run, when a request names one. */
function runnerOf(row: Pick<AgentDecision, "detail">): string | null {
  const detail = row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? (row.detail as Record<string, unknown>) : null;
  return typeof detail?.runnerAccountId === "string" && detail.runnerAccountId ? detail.runnerAccountId : null;
}

/**
 * Whether the person asking may answer this request: the person whose computer runs it, or the
 * space's owner for everything else. Needs me counts only these; the others show who can answer.
 */
export function canAnswerDecision(row: Pick<AgentDecision, "userId" | "detail">): boolean {
  const runner = runnerOf(row);
  const me = actorFor(row.userId);
  return runner ? me === runner : me === null;
}

/**
 * In a shared space everyone sees a run's questions, but only the person whose computer runs
 * it (or the owner, for everything else) may answer, and only they see which computer it is.
 */
export function publicDecision(row: AgentDecision) {
  const detail = row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? (row.detail as Record<string, unknown>) : null;
  const runner = runnerOf(row);
  const canAnswer = canAnswerDecision(row);
  const shown = canAnswer || !detail ? row.detail : { ...detail, deviceName: null, deviceId: null };
  return {
    id: row.id,
    source: row.source,
    event: row.event,
    toolName: row.toolName,
    title: row.title,
    detail: shown,
    sessionId: row.sessionId,
    cwd: canAnswer ? row.cwd : null,
    canAnswer,
    runnerAccountId: runner,
    status: row.status,
    decision: row.decision,
    scope: row.scope,
    reason: row.reason,
    requestedAt: row.requestedAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
    // Where it waits and when Ensemble answers it (workspace/ask-timers.ts).
    holdUntil: row.holdUntil?.toISOString() ?? null,
    surfacedAt: row.surfacedAt?.toISOString() ?? null,
    decideAt: row.decideAt?.toISOString() ?? null,
    recommendedByAgent: row.recommendedByAgent,
    autoDecidedAt: row.autoDecidedAt?.toISOString() ?? null,
    autoChoice: row.autoChoice,
  };
}

/**
 * What a paired computer reads of its question's answer (`GET /api/devices/self/decisions/:id`).
 * Ensemble's own answer goes as a one-time answer, which every computer's Ensemble applies
 * (remote/policy.ts `judgeAnswer`), with `auto: true`.
 */
export function deviceDecision(row: AgentDecision) {
  const shown = publicDecision(row);
  // `auto` tells a computer's Ensemble that nobody answered, so its agent hears the pick is not the person's; an older one ignores it.
  return shown.scope === "auto" ? { ...shown, scope: "once", auto: true } : shown;
}

/** Resolves when the decision leaves pending, or after timeoutMs with the current row. */
export async function waitFor(id: string, timeoutMs: number): Promise<AgentDecision | null> {
  const current = await prisma.agentDecision.findUnique({ where: { id } });
  if (!current || current.status !== "pending") return current;
  return new Promise((resolve) => {
    const finish = async () => {
      clearTimeout(timer);
      clearInterval(poll);
      decisionBus.off(id, finish);
      resolve(await prisma.agentDecision.findUnique({ where: { id } }));
    };
    const timer = setTimeout(finish, timeoutMs);
    // A second hub-api process would not share the bus; the poll covers it.
    const poll = setInterval(async () => {
      const row = await prisma.agentDecision.findUnique({ where: { id }, select: { status: true } });
      if (row?.status !== "pending") void finish();
    }, 3000);
    decisionBus.once(id, finish);
  });
}

/** Closes pending requests whose time ran out, and tells each person's open Needs me so the cards leave. */
export async function expireStale(userId?: string): Promise<number> {
  const where = { status: "pending", expiresAt: { lt: new Date() }, ...(userId ? { userId } : {}) };
  const stale = await prisma.agentDecision.findMany({ where, select: { id: true, userId: true }, take: 500 });
  if (!stale.length) return 0;
  const result = await prisma.agentDecision.updateMany({ where: { ...where, id: { in: stale.map((row) => row.id) } }, data: { status: "expired" } });
  for (const row of stale) {
    decisionBus.emit(row.id);
    sseHub.publish(row.userId, { event: "decision", data: { id: row.id, status: "expired" } });
  }
  return result.count;
}
