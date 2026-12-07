/**
 * What of Ensemble Node the Hub's Needs me shows (docs/35 §8.6, docs/02 §3.3). The rule: every ask waiting on
 * the owner is in its Node chat, and in Needs me too once it is no longer held there (workspace/ask-timers.ts:
 * an ask made while the owner has that chat open waits there `ASK_HOLD_MS` first). Answered anywhere, it
 * leaves both. The Hub lists:
 *
 * - **Decisions** (`GET /api/decisions?surface=hub`): the questions and permissions of a node run's agent
 *   (`agent_decisions` of the run's job), named by the agent that asks (GitHub Copilot, Claude Code…), its
 *   folder and computer, with the node it works for; and a node's questions about its computer tools
 *   (`NODE_TOOL_DECISION`), named by the node and the computer. Each `origin.node.url` opens its card.
 * - **Cards** (`GET /api/node/approvals`): every other pending card for the owner alone (Ensemble writes, posts
 *   and drafts, sessions, proposals, secrets, administrator commands, sign-ins and captures, room cards), each
 *   with a `url` to it in its chat. A computer card and a run's own card in the chat (`run_decision`) are not
 *   listed, as their decision is.
 *
 * Node's setting `node.needsInEnsemble` off keeps all of these in the Node chat only. Only the account's owner,
 * in their own space, sees a node's cards and computer-tool questions. `GET /api/shell` counts exactly the rows
 * these lists return.
 */
import type { AgentDecision, Prisma, PrismaClient } from "@prisma/client";
import { ENGINE_LABELS, isCodeEngine } from "@ensemble/shared-types";
import { nodeWebOrigin } from "../lib/node-origin.js";
import { loadSettings } from "../lib/settings.js";
import { COMPUTER_CARD, NODE_TOOL_DECISION } from "./device-tool-decisions.js";
import { RUN_DECISION_CARD } from "./run-decisions.js";
import { heldCard } from "../workspace/ask-timers.js";
import { canAnswerDecision, closeStaleRunDecisions } from "../lib/decisions.js";
import { waitingTaskIds } from "../lib/needs-me.js";
import { ON_BOARD } from "../lib/node-tasks.js";
import { isGuestIn } from "../sharing/context.js";

/** Card types a run raises for its agent (node/logins.ts `LOGIN_CARD`, evidence/held.ts `MEDIA_PREVIEW_CARD`). */
const SESSION_CARD_TYPES = new Set(["login", "media_preview"]);
/** Cards the Hub does not list: their decision is listed instead (node/device-tool-decisions.ts, node/run-decisions.ts). */
const DECISION_CARD_TYPES = new Set([COMPUTER_CARD, RUN_DECISION_CARD]);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Whether a node's approval card is raised for one of its runs: a run's sign-in or held captures, which carry the
 * run's `jobId`, so the Hub names the run's session as its origin. The node's own sign-in or captures carry an
 * `operation` instead.
 */
export function sessionCard(data: unknown): boolean {
  const row = record(data);
  return SESSION_CARD_TYPES.has(String(row.type ?? "")) && Boolean(text(row.jobId));
}

/**
 * Whether the Hub lists one of the owner's pending Node cards: not a card whose decision is listed instead, and
 * not one still held in its chat (`heldCard`, workspace/ask-timers.ts).
 */
export function hubListsCard(data: unknown, now = Date.now()): boolean {
  return !DECISION_CARD_TYPES.has(String(record(data).type ?? "")) && !heldCard(data, now);
}

/** A node's question about its computer tools (node/device-tool-decisions.ts). */
export const nodeToolQuestion = (row: { source?: string | null; toolName?: string | null }): boolean => row.source === "ensemble" && row.toolName === NODE_TOOL_DECISION;

/**
 * Whether the Hub shows what this account's nodes' sessions ask (Node's setting `node.needsInEnsemble`,
 * on unless turned off). Off: those requests are answered in the Node chat only.
 */
export async function nodeNeedsInEnsemble(prisma: PrismaClient, userId: string): Promise<boolean> {
  const settings = await loadSettings(prisma, userId).catch(() => null);
  return settings?.node?.needsInEnsemble !== false;
}

/** Of these runs (job ids), the ones a node started. */
export async function nodeRunJobs(prisma: PrismaClient, jobIds: Array<string | null | undefined>): Promise<Set<string>> {
  const ids = [...new Set(jobIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Set();
  const rows = await prisma.nodeRun.findMany({ where: { jobId: { in: ids } }, select: { jobId: true } });
  return new Set(rows.map((row) => row.jobId));
}

/** The Hub's requests without those of nodes (their runs' and their computer-tool questions), when the account keeps them on Node. */
export async function withoutHiddenNodeRequests<T extends { sessionId: string | null; source?: string | null; toolName?: string | null }>(prisma: PrismaClient, userId: string, rows: T[]): Promise<T[]> {
  if (!rows.length || (await nodeNeedsInEnsemble(prisma, userId))) return rows;
  const node = await nodeRunJobs(prisma, rows.map((row) => row.sessionId));
  return rows.filter((row) => !nodeToolQuestion(row) && (!row.sessionId || !node.has(row.sessionId)));
}

/**
 * The Hub's Needs me in space `spaceId`: a node's computer-tool questions are its owner's alone (Node is personal),
 * so someone the space is shared with never sees them.
 */
export function hubDecisionsWhere(spaceId: string): Prisma.AgentDecisionWhereInput {
  return isGuestIn(spaceId) ? { NOT: { source: "ensemble", toolName: NODE_TOOL_DECISION } } : {};
}

/** The agent's name for a run's engine, or null for anything else. */
export function agentLabel(engine: string | null | undefined): string | null {
  return isCodeEngine(engine) ? ENGINE_LABELS[engine] : null;
}

/**
 * Where a request comes from: the session's agent, folder and computer, and the node it works for; for a role's thread
 * of a team (docs/16 §9), the role and its lead's thread, where the person answers the team's asks.
 */
export type SessionOrigin = {
  agent: string | null;
  folder: string | null;
  computer: string | null;
  task: { id: string; title: string } | null;
  node: { slug: string; name: string; roomId: string; room: string | null; url: string | null } | null;
  role?: string | null;
  lead?: { id: string; title: string } | null;
};

/** The last part of a repository's address, as a folder name. */
function repoName(url: string | null): string | null {
  if (!url) return null;
  const last = url.replace(/[?#].*$/, "").replace(/\/+$/, "").split(/[/:]/).at(-1) ?? "";
  return last.replace(/\.git$/, "") || null;
}

/** Each job's origin, by job id: the space's runs, and the node that follows each one, if any. */
export async function sessionOrigins(prisma: PrismaClient, spaceId: string, jobIds: readonly string[]): Promise<Map<string, SessionOrigin>> {
  const ids = [...new Set(jobIds.filter(Boolean))];
  const out = new Map<string, SessionOrigin>();
  if (!ids.length) return out;
  const [jobs, runs] = await Promise.all([
    prisma.workspaceJob.findMany({
      where: { id: { in: ids }, userId: spaceId },
      select: { id: true, provider: true, folderLabel: true, repoUrl: true, taskId: true, task: { select: { title: true, parentTaskId: true } }, device: { select: { name: true } } },
    }),
    prisma.nodeRun.findMany({ where: { jobId: { in: ids }, userId: spaceId }, select: { jobId: true, nodeId: true, roomId: true, messageId: true, settings: true } }),
  ]);
  const [nodes, rooms] = runs.length
    ? await Promise.all([
        prisma.nodeAgent.findMany({ where: { id: { in: runs.map((row) => row.nodeId) } }, select: { id: true, slug: true, name: true } }),
        prisma.nodeRoom.findMany({ where: { id: { in: runs.map((row) => row.roomId) } }, select: { id: true, title: true } }),
      ])
    : [[], []];
  // A role's thread of a team: its role, from its run, and its lead's thread.
  const children = jobs.filter((job) => job.task.parentTaskId);
  const [roles, leads] = children.length
    ? await Promise.all([
        prisma.workspaceJob.findMany({ where: { id: { in: children.map((job) => job.id) } }, select: { id: true, context: true } }),
        prisma.task.findMany({ where: { id: { in: [...new Set(children.map((job) => job.task.parentTaskId!))] }, userId: spaceId, deletedAt: null }, select: { id: true, title: true } }),
      ])
    : [[], []];
  const site = nodeWebOrigin();
  for (const job of jobs) {
    const run = runs.find((row) => row.jobId === job.id);
    const node = run ? nodes.find((row) => row.id === run.nodeId) : undefined;
    // The agent as the node's run settled it (node/settings.ts), else the job's engine.
    const settings = record(run?.settings);
    const agent = agentLabel(text(record(settings.resolved).agent) ?? text(record(settings.requested).agent)) ?? agentLabel(job.provider);
    out.set(job.id, {
      agent,
      folder: text(job.folderLabel) ?? repoName(job.repoUrl),
      computer: text(job.device?.name),
      task: { id: job.taskId, title: job.task.title },
      ...(job.task.parentTaskId
        ? { role: text(record(record(roles.find((row) => row.id === job.id)?.context).role).name), lead: leads.find((row) => row.id === job.task.parentTaskId) ?? null }
        : {}),
      node:
        run && node
          ? {
              slug: node.slug,
              name: node.name,
              roomId: run.roomId,
              room: rooms.find((row) => row.id === run.roomId)?.title ?? null,
              url: site ? `${site}/r/${run.roomId}${run.messageId ? `#m-${run.messageId}` : ""}` : null,
            }
          : null,
    });
  }
  return out;
}

/**
 * Origins of a run's requests and a node's computer-tool questions in a list of decisions, by decision id. A
 * request with its own card in the Node chat (node/run-decisions.ts, node/device-tool-decisions.ts) links to that
 * card, else to its run's card.
 */
export async function decisionOrigins(prisma: PrismaClient, spaceId: string, rows: readonly Pick<AgentDecision, "id" | "source" | "toolName" | "sessionId" | "detail">[]): Promise<Map<string, SessionOrigin>> {
  const jobOf = (row: (typeof rows)[number]) => (row.source === "ensemble" ? (text(record(row.detail).jobId) ?? row.sessionId) : null);
  const origins = await sessionOrigins(prisma, spaceId, rows.map(jobOf).filter((id): id is string => Boolean(id)));
  const site = nodeWebOrigin();
  const asked = rows.filter((row) => origins.get(jobOf(row) ?? "")?.node);
  const cards = site && asked.length
    ? await prisma.nodeMessage.findMany({
        where: { userId: spaceId, kind: "approval", AND: [{ data: { path: ["type"], equals: RUN_DECISION_CARD } }, { OR: asked.map((row) => ({ data: { path: ["decisionId"], equals: row.id } })) }] },
        select: { id: true, roomId: true, data: true },
      })
    : [];
  const out = new Map<string, SessionOrigin>();
  for (const row of rows) {
    const origin = origins.get(jobOf(row) ?? "");
    if (!origin) continue;
    const card = cards.find((item) => record(item.data).decisionId === row.id);
    out.set(row.id, card && origin.node ? { ...origin, node: { ...origin.node, url: `${site}/r/${card.roomId}#m-${card.id}` } } : origin);
  }
  for (const [id, origin] of await nodeToolOrigins(prisma, spaceId, rows.filter(nodeToolQuestion))) out.set(id, origin);
  return out;
}

/**
 * Origins of a node's questions about its computer tools, by decision id: the node and the chat it asks in, with a
 * link to its card there (the one in the room it asked in, else its first), the computer, and the folder it is about.
 */
async function nodeToolOrigins(prisma: PrismaClient, spaceId: string, rows: readonly Pick<AgentDecision, "id" | "detail">[]): Promise<Map<string, SessionOrigin>> {
  const out = new Map<string, SessionOrigin>();
  const asked = rows.map((row) => ({ id: row.id, tool: record(record(row.detail).nodeTool) })).filter((row) => text(row.tool.nodeId) && text(row.tool.roomId));
  if (!asked.length) return out;
  const [nodes, cards] = await Promise.all([
    prisma.nodeAgent.findMany({ where: { id: { in: [...new Set(asked.map((row) => String(row.tool.nodeId)))] }, userId: spaceId }, select: { id: true, slug: true, name: true } }),
    prisma.nodeMessage.findMany({
      where: { userId: spaceId, kind: "approval", AND: [{ data: { path: ["type"], equals: COMPUTER_CARD } }, { OR: asked.map((row) => ({ data: { path: ["decisionId"], equals: row.id } })) }] },
      select: { id: true, roomId: true, data: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const rooms = await prisma.nodeRoom.findMany({ where: { id: { in: [...new Set([...asked.map((row) => String(row.tool.roomId)), ...cards.map((card) => card.roomId)])] } }, select: { id: true, title: true } });
  const site = nodeWebOrigin();
  for (const { id, tool } of asked) {
    const node = nodes.find((row) => row.id === tool.nodeId);
    if (!node) continue;
    const mine = cards.filter((card) => record(card.data).decisionId === id);
    const card = mine.find((row) => row.roomId === tool.roomId) ?? mine[0];
    const roomId = card?.roomId ?? String(tool.roomId);
    const target = text(tool.target) ?? "";
    out.set(id, {
      agent: null,
      folder: tool.scope === "folder" && !/^(?:program|tool|unnamed|publish):/.test(target) ? text(tool.label) : null,
      computer: text(tool.deviceName),
      task: null,
      node: { slug: node.slug, name: node.name, roomId, room: rooms.find((row) => row.id === roomId)?.title ?? null, url: site ? `${site}/r/${roomId}${card ? `#m-${card.id}` : ""}` : null },
    });
  }
  return out;
}

/** The most requests the Hub's Needs me reads at once: its list and its count read the same rows. */
export const HUB_DECISION_LIMIT = 500;

/**
 * Requests the Hub's Needs me lists (`GET /api/decisions?surface=hub`), oldest first: someone a space is shared
 * with sees its runs' questions, not the owner's own editors' prompts nor a node's computer-tool questions, and an
 * ask still held in its chat (a Code tab thread, a Node room) waits there (workspace/ask-timers.ts).
 */
export async function hubDecisionRows(prisma: PrismaClient, userId: string): Promise<AgentDecision[]> {
  await closeStaleRunDecisions(prisma, userId);
  const now = new Date();
  // A request past its time is closed on the next sweep: it no longer waits.
  const rows = await prisma.agentDecision.findMany({
    where: { userId, status: "pending", expiresAt: { gt: now }, OR: [{ holdUntil: null }, { holdUntil: { lte: now } }], ...hubDecisionsWhere(userId), ...(isGuestIn(userId) ? { source: "ensemble" } : {}) },
    orderBy: { requestedAt: "asc" },
    take: HUB_DECISION_LIMIT,
  });
  return withoutHiddenNodeRequests(prisma, userId, rows);
}

/** How many of those requests wait for this person: the ones only someone else can answer show, but do not count. */
export async function hubDecisionCount(prisma: PrismaClient, userId: string): Promise<number> {
  return (await hubDecisionRows(prisma, userId)).filter(canAnswerDecision).length;
}

/**
 * What the Hub's Needs me holds, by its own rules: open requests you can answer, waiting tasks and, in the
 * account's own space, Ensemble Node's cards. One count for the sidebar badge, Today's "need you", the bell's
 * Needs me tab and the weekly recap; a part that cannot be read counts 0. Rows of the Approval table are not
 * in it: answering one moved no work, so Needs me no longer lists them (docs/02).
 */
export async function needsMeCounts(db: PrismaClient, userId: string, accountId = userId): Promise<{ decisions: number; nodeApprovals: number; waitingTasks: number; total: number }> {
  const safe = (work: Promise<number>) => work.catch(() => 0);
  const blocked = await db.task.findMany({ where: { userId, deletedAt: null, status: "blocked", ...ON_BOARD }, select: { id: true, status: true, updatedAt: true }, take: 500 }).catch(() => []);
  const [decisions, waitingTasks, nodeApprovals] = await Promise.all([
    safe(hubDecisionCount(db, userId)),
    safe(waitingTaskIds(db, userId, blocked).then((ids) => ids.size)),
    // Loaded when used: the Node routes load this module.
    accountId === userId ? safe(import("./routes.js").then(({ hubApprovalCount }) => hubApprovalCount(db, accountId))) : Promise.resolve(0),
  ]);
  return { decisions, nodeApprovals, waitingTasks, total: decisions + nodeApprovals + waitingTasks };
}
