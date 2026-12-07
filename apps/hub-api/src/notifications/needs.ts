/**
 * "Needs you" notifications (the bell's Needs me) last only while what they are about still waits:
 * a run's question or permission or a node's computer-tool question (`decision:<id>`), a node's card for its
 * owner (`node-card:<message id>`), or a board task a run left blocked (`task:<id>`), the same things the Needs
 * me page lists. A node's requests leave it when the account keeps them on Node (`node.needsInEnsemble` off).
 * Answered anywhere (here, Ensemble Node, the CLI, a phone), expired, cancelled, retried, done or
 * deleted, they leave the bell at once and are marked read. Notifications saved before they named their
 * subject are matched by their title (a decision) or their link (`/tasks/<id>`).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { isNodeTask } from "../lib/node-tasks.js";
import { cardWaits, nodeNeedsInEnsemble, nodeRunJobs, nodeToolQuestion } from "../node/needs-me.js";
import { waitingTaskIds } from "../lib/needs-me.js";
import { closeStaleRunDecisions } from "../lib/decisions.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** The bell's Needs me kinds. */
export const NEEDS_KINDS = new Set(["decision", "agent"]);

export type NeedsRow = { id: string; kind: string; title: string; url: string | null; subject: string | null; createdAt: Date };

const subjectId = (subject: string | null, kind: string): string | null => (subject?.startsWith(`${kind}:`) ? subject.slice(kind.length + 1) : null);
const taskFromUrl = (url: string | null): string | null => /^\/tasks\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(url ?? "")?.[1] ?? null;

/** Which of these notifications no longer need the person. */
export async function staleNeeds(db: Db, userId: string, rows: NeedsRow[]): Promise<Set<string>> {
  const stale = new Set<string>();
  const needs = rows.filter((row) => NEEDS_KINDS.has(row.kind));
  if (!needs.length) return stale;
  const now = new Date();
  const cardRows = needs.filter((row) => row.kind === "decision" && subjectId(row.subject, "node-card"));
  const decisionRows = needs.filter((row) => row.kind === "decision" && !subjectId(row.subject, "node-card"));
  const taskRows = needs.filter((row) => row.kind === "agent");

  if (cardRows.length) {
    const ids = cardRows.map((row) => subjectId(row.subject, "node-card")!);
    const shown = await nodeNeedsInEnsemble(db as PrismaClient, userId);
    const cards = shown ? await db.nodeMessage.findMany({ where: { id: { in: ids }, userId, kind: "approval" }, select: { id: true, data: true } }) : [];
    // While Needs me lists it: a sign-in at work or asking for a code keeps its alert.
    const waiting = new Set(cards.filter((card) => cardWaits(card.data)).map((card) => card.id));
    for (const row of cardRows) if (!waiting.has(subjectId(row.subject, "node-card")!)) stale.add(row.id);
  }

  if (decisionRows.length) {
    await closeStaleRunDecisions(db, userId);
    const select = { id: true, title: true, status: true, expiresAt: true, source: true, toolName: true, sessionId: true } as const;
    const ids = decisionRows.map((row) => subjectId(row.subject, "decision")).filter((id): id is string => Boolean(id));
    const named = ids.length ? await db.agentDecision.findMany({ where: { id: { in: ids }, userId }, select }) : [];
    // Older notifications name no subject: they still wait only while a pending request with their title does.
    const legacy = decisionRows.some((row) => !subjectId(row.subject, "decision"));
    const pending = legacy ? await db.agentDecision.findMany({ where: { userId, status: "pending", expiresAt: { gt: now } }, select, take: 200 }) : [];
    const all = [...named, ...pending];
    const hideNode = !(await nodeNeedsInEnsemble(db as PrismaClient, userId));
    const nodeJobs = hideNode ? await nodeRunJobs(db as PrismaClient, all.map((row) => row.sessionId)) : new Set<string>();
    const waits = (row: (typeof all)[number]) =>
      row.status === "pending" &&
      row.expiresAt > now &&
      // The account keeps its nodes' requests (their runs' and their computer-tool questions) in the Node chat.
      !(hideNode && nodeToolQuestion(row)) &&
      !(row.sessionId && nodeJobs.has(row.sessionId));
    const byId = new Map(named.map((row) => [row.id, row]));
    for (const row of decisionRows) {
      const id = subjectId(row.subject, "decision");
      if (id) {
        const decision = byId.get(id);
        if (!decision || !waits(decision)) stale.add(row.id);
        continue;
      }
      const open = pending.some((decision) => waits(decision) && decision.title.trim().length > 0 && row.title.includes(decision.title.trim().slice(0, 120)));
      if (!open) stale.add(row.id);
    }
  }

  if (taskRows.length) {
    const ids = [...new Set(taskRows.map((row) => subjectId(row.subject, "task") ?? taskFromUrl(row.url)).filter((id): id is string => Boolean(id)))];
    const tasks = ids.length ? await db.task.findMany({ where: { id: { in: ids }, userId }, select: { id: true, status: true, deletedAt: true, sourceRef: true, updatedAt: true } }) : [];
    const waiting = await waitingTaskIds(db, userId, tasks);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    // A run started again after the notification (retried, reassigned) supersedes it.
    const jobs = ids.length ? await db.workspaceJob.findMany({ where: { taskId: { in: ids } }, select: { taskId: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 500 }) : [];
    const latestJob = new Map<string, number>();
    for (const job of jobs) if (!latestJob.has(job.taskId)) latestJob.set(job.taskId, job.createdAt.getTime());
    for (const row of taskRows) {
      const id = subjectId(row.subject, "task") ?? taskFromUrl(row.url);
      const task = id ? byId.get(id) : undefined;
      const retried = id ? (latestJob.get(id) ?? 0) > row.createdAt.getTime() : false;
      if (!task || task.deletedAt || !waiting.has(task.id) || isNodeTask(task) || retried) stale.add(row.id);
    }
  }
  return stale;
}
