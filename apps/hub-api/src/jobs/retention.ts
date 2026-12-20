import { applyMinedSkills, prepareSkillMining, type MiningPlan } from "./skill-mining.js";
/**
 * Trash purge and completed-work skill mining before tasks enter Trash.
 * The scheduler calls this on the daily slot and again on startup if a day was missed.
 */
import type { complete } from "../lib/runtime.js";
import type { FastifyInstance } from "fastify";
import type { Prisma, PrismaClient } from "@prisma/client";
import { appendLedger } from "../lib/ledger.js";
import { notifySkillsChanged } from "../skills/notify.js";
import { unpinReviewSnapshots } from "../lib/code-commit.js";
import { purgeDeletedStandalonePages } from "../pages/store.js";
import { NOT_THREAD, purgeThreads } from "../workspace/thread-bin.js";
import { AI_ACTIVITY_RETENTION_DAYS, deleteOldAiActivity } from "../lib/ai-activity.js";
import { LOST_INK_DAYS, TOMBSTONE_DAYS, sweepLostInk, sweepTombstones } from "../drawings/store.js";
import { isLearning, learnDrawingStyle, learningDue, queueLearning } from "../drawings/style-learning.js";

type Db = PrismaClient | Prisma.TransactionClient;

export interface RetentionCounts {
  completionRecords: number;
  completedSoftDeleted: number;
  purged: number;
  historyPurged: number;
  logChunksPurged: number;
  aiActivityPurged?: number;
  jobFilesPurged?: number;
  reviewsExpired?: number;
  contextPacksPurged?: number;
  drawingTombstonesSwept?: number;
  lostInkSwept?: number;
}

/** Remote-task log chunks. Fixed, not a per-user setting. See docs/07 §1.1. */
const LOG_CHUNK_RETENTION_DAYS = 30;
const LOG_CHUNK_BATCH = 200;

/**
 * Delete this user's log chunks older than `cutoff`, a batch at a time.
 * The created_at index is what the scan uses. A short batch keeps one
 * daily tick from holding a lock across the whole table.
 */
export async function deleteOldLogChunks(
  prisma: PrismaClient,
  userId: string,
  cutoff: Date,
  batchSize = LOG_CHUNK_BATCH,
): Promise<number> {
  if (batchSize < 1) return 0;
  let deleted = 0;
  for (;;) {
    const rows = await prisma.workspaceLogChunk.findMany({
      where: { createdAt: { lt: cutoff }, job: { userId } },
      orderBy: { createdAt: "asc" },
      select: { id: true },
      take: batchSize,
    });
    if (rows.length === 0) break;
    const result = await prisma.workspaceLogChunk.deleteMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });
    deleted += result.count;
    if (result.count === 0) break;
  }
  return deleted;
}

export function completionSummary(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 500);
}

export async function runRetention(
  app: FastifyInstance,
  userId: string,
  options: { deletedDays: number; completedDays: number; historyDays?: number; logChunkBatchSize?: number; miningRun?: typeof complete; now?: Date; cleanSessions?: boolean },
): Promise<RetentionCounts> {
  const now = options.now ?? new Date();
  const deletedCutoff = new Date(now.getTime() - options.deletedDays * 86_400_000);
  const completedCutoff = new Date(now.getTime() - options.completedDays * 86_400_000);
  const counts: RetentionCounts = { completionRecords: 0, completedSoftDeleted: 0, purged: 0, historyPurged: 0, logChunksPurged: 0 };

  let mining: MiningPlan | null = null;
  try { mining = await prepareSkillMining(app.prisma, userId, options.completedDays, options.miningRun, now); }
  catch (error) { app.log?.warn({ err: error, userId }, "Skill mining failed; completed work is kept"); }
  // Learning the person's handwriting from their notes (drawings/style-learning.ts): a notice, then a pass a day later.
  // Only accounts with a pass to give notice of or to run join the queue (one pass at a time across accounts, so the
  // daily passes never flood the raster worker or the reader), and retention never waits for it.
  try {
    if (!isLearning(userId) && (await learningDue(app.prisma, userId, now))) {
      // The pass's time is when it starts (it may wait its turn), unless a test fixed `now`.
      void queueLearning(userId, () => learnDrawingStyle(app.prisma, userId, { at: options.now ?? new Date() })).catch((error: unknown) =>
        app.log?.warn({ err: error, userId }, "Learning handwriting failed; it tries again tomorrow"),
      );
    }
  } catch (error) { app.log?.warn({ err: error, userId }, "Learning handwriting failed; it tries again tomorrow"); }
  const tasks = await app.prisma.task.findMany({
    where: {
      userId,
      id: { in: mining?.tasks ?? [] },
      deletedAt: null,
      pinned: false,
      completedAt: { lte: completedCutoff },
      status: { in: ["done", "dropped"] },
    },
    include: { project: { select: { name: true } }, repo: { select: { fullName: true } } },
  });
  const deliverables = await app.prisma.deliverable.findMany({
    where: { userId, id: { in: mining?.deliverables ?? [] }, deletedAt: null, pinned: false, status: "completed", completedAt: { lte: completedCutoff } },
    include: { project: { select: { id: true, name: true } } },
  });

  if (tasks.length || deliverables.length) {
    await app.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM tasks WHERE user_id = ${userId} AND id = ANY(${mining?.tasks ?? []}::text[]) FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM deliverables WHERE user_id = ${userId} AND id = ANY(${mining?.deliverables ?? []}::text[]) FOR UPDATE`;
      if (tasks.length !== mining?.tasks.length || deliverables.length !== mining?.deliverables.length) throw new Error("Completed work changed during mining.");
      // A reopen, pin or completion edit while the model runs cancels this batch.
      for (const task of tasks) {
        const current = await tx.task.findFirst({ where: { id: task.id, userId, deletedAt: null, pinned: false, status: task.status, completedAt: task.completedAt } });
        if (!current) throw new Error("Completed work changed during mining; keeping the batch.");
      }
      for (const row of deliverables) {
        if (!await tx.deliverable.findFirst({ where: { id: row.id, userId, deletedAt: null, pinned: false, status: "completed", completedAt: row.completedAt } })) throw new Error("Completed work changed during mining; keeping the batch.");
      }
      if (mining) await applyMinedSkills(tx, userId, mining);
      for (const task of tasks) {
        await tx.completionRecord.create({
          data: {
            userId,
            entityKind: task.status === "proposed" ? "todo" : "task",
            entityId: task.id,
            title: task.title,
            summary: completionSummary(task.description || task.notes),
            skillIds: task.skillIds,
            people: task.people,
            projectId: task.projectId,
            projectName: task.project?.name ?? null,
            repoId: task.repoId,
            repoFullName: task.repo?.fullName ?? null,
            outcome: task.status === "dropped" ? "dropped" : "done",
            completedAt: task.completedAt,
            sourceJson: {
              status: task.status,
              priority: task.priority,
              complexity: task.complexity,
              due: task.due?.toISOString() ?? null,
              notes: task.notes.slice(0, 280),
            },
          },
        });
        await tx.task.update({ where: { id: task.id }, data: { deletedAt: now } });
        counts.completionRecords += 1;
        counts.completedSoftDeleted += 1;
      }
      for (const row of deliverables) {
        await tx.completionRecord.create({
          data: {
            userId,
            entityKind: "deliverable",
            entityId: row.id,
            title: row.title,
            summary: completionSummary(row.notes),
            projectId: row.projectId,
            projectName: row.project?.name ?? null,
            outcome: "completed",
            completedAt: row.completedAt,
            sourceJson: { status: row.status, due: row.due?.toISOString() ?? null },
          },
        });
        await tx.deliverable.update({ where: { id: row.id }, data: { deletedAt: now } });
        counts.completionRecords += 1;
        counts.completedSoftDeleted += 1;
      }
    });
    if (mining?.drafts.length) notifySkillsChanged(userId);
  }

  counts.purged += await hardPurge(app.prisma, userId, deletedCutoff);
  // A deleted thread of the Code tab's agent keeps its own, shorter Bin, and goes once its agent sessions are deleted (workspace/thread-bin.ts).
  counts.purged += await purgeThreads(app.prisma, userId, { now, keepSessions: options.cleanSessions === false, giveUpDays: options.deletedDays });
  // A purged task takes its runs with it; their context packs (workspace/run-context.ts) go too.
  counts.contextPacksPurged = await deleteUnusedContextPacks(app.prisma, userId);
  if (options.historyDays && options.historyDays > 0) {
    const historyCutoff = new Date(now.getTime() - options.historyDays * 86_400_000);
    const [ledger, transitions] = await app.prisma.$transaction([
      app.prisma.auditLedger.deleteMany({ where: { userId, ts: { lt: historyCutoff } } }),
      app.prisma.taskTransition.deleteMany({ where: { userId, at: { lt: historyCutoff } } }),
    ]);
    // How runs chose their agent sessions (workspace/session-choice) is history too, and so are node turns'
    // traces, Node's decisions (node/trace.ts), its tool journal (node/journal.ts) and its steerings
    // (node/steering.ts); a turn itself stays.
    const choices = await app.prisma.sessionChoice.deleteMany({ where: { userId, createdAt: { lt: historyCutoff } } });
    const traces = await app.prisma.nodeTurnTrace.deleteMany({ where: { userId, createdAt: { lt: historyCutoff } } });
    const decisions = await app.prisma.nodeDecision.deleteMany({ where: { userId, createdAt: { lt: historyCutoff } } });
    const journal = await app.prisma.nodeToolJournal.deleteMany({ where: { userId, createdAt: { lt: historyCutoff } } });
    const steers = await app.prisma.nodeSteer.deleteMany({ where: { userId, createdAt: { lt: historyCutoff } } });
    counts.historyPurged = ledger.count + transitions.count + choices.count + traces.count + decisions.count + journal.count + steers.count;
  }
  const logCutoff = new Date(now.getTime() - LOG_CHUNK_RETENTION_DAYS * 86_400_000);
  counts.logChunksPurged = await deleteOldLogChunks(app.prisma, userId, logCutoff, options.logChunkBatchSize);
  // The AI activity log (lib/ai-activity.ts, docs/07 §1.4) keeps 30 days.
  counts.aiActivityPurged = await deleteOldAiActivity(app.prisma, userId, new Date(now.getTime() - AI_ACTIVITY_RETENTION_DAYS * 86_400_000));
  // Ink whose block or node has been gone for 30 days is deleted; deleted drawing elements are kept as
  // tombstones as long as a client's outbox keeps unsent changes.
  counts.lostInkSwept = await sweepLostInk(app.prisma, userId, new Date(now.getTime() - LOST_INK_DAYS * 86_400_000));
  counts.drawingTombstonesSwept = await sweepTombstones(app.prisma, userId, new Date(now.getTime() - TOMBSTONE_DAYS * 86_400_000));
  // The text of files device runs changed (docs/25 §4.6) is kept as long as their logs.
  counts.jobFilesPurged = (await app.prisma.jobFile.deleteMany({ where: { createdAt: { lt: logCutoff }, job: { userId } } })).count;
  // Code reviews past their 14 days: their snapshots are unpinned and they move to "expired" (docs/16 §2).
  const expired = await app.prisma.codeReview.findMany({ where: { userId, expiredAt: null, expiresAt: { lt: now } }, select: { id: true, jobId: true, repoPath: true }, take: 200 });
  for (const review of expired) {
    await unpinReviewSnapshots(review.repoPath, userId, review.jobId).catch(() => undefined);
    await app.prisma.codeReview.update({ where: { id: review.id }, data: { expiredAt: now } });
  }
  counts.reviewsExpired = expired.length;
  await appendLedger({
    userId,
    actor: "system",
    action: "retention.purged",
    payload: { ...counts, deletedDays: options.deletedDays, completedDays: options.completedDays, historyDays: options.historyDays ?? null },
  });
  return counts;
}

/** This account's context packs that no run uses any more. A pack is made with its run, so none is ever waiting for one. */
export async function deleteUnusedContextPacks(db: Db, userId: string): Promise<number> {
  return (await db.contextPack.deleteMany({ where: { userId, runs: { none: {} } } })).count;
}

async function hardPurge(prisma: PrismaClient, userId: string, cutoff: Date): Promise<number> {
  const where = { userId, deletedAt: { lt: cutoff } };
  const pages = await purgeDeletedStandalonePages(prisma, userId, cutoff);
  // A purged file takes its text with it, whatever the text row's own state.
  const files = await prisma.document.findMany({ where, select: { artifactId: true } });
  const fileArtifacts = files.flatMap((file) => (file.artifactId ? [file.artifactId] : []));
  const counts = await prisma.$transaction([
    prisma.completionRecord.deleteMany({ where: { userId, createdAt: { lt: cutoff } } }),
    // Code threads keep their own Bin, whatever Trash's window (purgeThreads).
    prisma.task.deleteMany({ where: { ...where, ...NOT_THREAD } }),
    prisma.project.deleteMany({ where }),
    prisma.person.deleteMany({ where }),
    prisma.skill.deleteMany({ where }),
    prisma.agentRole.deleteMany({ where }),
    prisma.artifact.deleteMany({ where: { userId, id: { in: fileArtifacts } } }),
    prisma.document.deleteMany({ where }),
    prisma.artifact.deleteMany({ where }),
    prisma.repo.deleteMany({ where }),
    prisma.deliverable.deleteMany({ where }),
    prisma.reminder.deleteMany({ where: { userId, OR: [{ deletedAt: { lt: cutoff } }, { dismissedAt: { lt: cutoff } }] } }),
    prisma.pageDiscussion.deleteMany({ where }),
    prisma.agentDecision.deleteMany({ where: { userId, requestedAt: { lt: cutoff }, status: { not: "pending" } } }),
    // An unresolved quiet-work alert stays while its work is quiet (cowork/service.ts), however old: deleting it would bring a new one.
    prisma.notification.deleteMany({ where: { userId, createdAt: { lt: cutoff }, OR: [{ kind: { not: "stale_nudge" } }, { subject: null }, { NOT: { subject: { startsWith: "quiet:" } } }] } }),
    prisma.meetingSession.deleteMany({ where }),
    prisma.blockDiagram.deleteMany({ where }),
  ]);
  return pages + counts.reduce((sum: number, row: { count: number }) => sum + row.count, 0);
}

/** Fire reminders whose nextNotificationAt is due, including ones missed while the process was down. */
export async function dispatchDueReminders(app: FastifyInstance, userId: string): Promise<number> {
  const due = await app.prisma.reminder.findMany({
    where: {
      userId,
      deletedAt: null,
      dismissedAt: null,
      nextNotificationAt: { lte: new Date() },
    },
    take: 50,
  });
  let sent = 0;
  for (const reminder of due) {
    const claimed = await app.prisma.$transaction(async (tx) => {
      const updated = await tx.reminder.updateMany({
        where: { id: reminder.id, nextNotificationAt: reminder.nextNotificationAt },
        data: { lastNotifiedAt: new Date(), nextNotificationAt: null, notificationSequence: { increment: 1 } },
      });
      if (updated.count !== 1) return false;
      await tx.notification.create({
        data: {
          userId,
          kind: "reminder",
          title: reminder.title,
          body: `${reminder.dueDate}${reminder.dueTime ? ` ${reminder.dueTime}` : ""}`,
          url: "/today",
        },
      });
      return true;
    });
    if (!claimed) continue;
    const { sseHub } = await import("../lib/sse.js");
    sseHub.publish(userId, { event: "reminder.due", data: { id: reminder.id, title: reminder.title } });
    sent += 1;
  }
  return sent;
}
