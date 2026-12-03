/**
 * Where the person is on the Code tab (docs/16 §9): which of its agent's threads they have open now, and
 * whether the tab itself is in front of them. An open thread says so every few seconds
 * (`POST /api/agent/threads/:id/watch`), the tab every 20 s (`POST /api/agent/code-presence`). A thread's
 * question or permission asked while they are there waits in the thread before it goes to Needs me
 * (workspace/ask-timers.ts); the tab also quiets a finished turn's notice (workspace/review-notice.ts).
 */
import type { PrismaClient } from "@prisma/client";
import { CODE_THREAD_PREFIX } from "./node-tasks.js";
import { redis } from "./redis.js";

/** How long an open thread's mark lasts without being renewed. The web renews it every 15 s. */
export const WATCH_TTL_SECONDS = 40;

const key = (userId: string, threadId: string) => `code:watch:${userId}:${threadId}`;

/** Marks the thread open for another while. True when it was not open before. */
export async function watchThread(userId: string, threadId: string): Promise<boolean> {
  const before = await redis.get(key(userId, threadId));
  await redis.set(key(userId, threadId), "1", "EX", WATCH_TTL_SECONDS);
  return !before;
}

const presentKey = (userId: string) => `code:present:${userId}`;

/**
 * The person has the Code tab in front of them (any thread, or its Welcome): the web says so every 20 s while
 * the tab is visible (`POST /api/agent/code-presence`). While it lasts, a thread's finished turn does not
 * notify (workspace/review-notice.ts): the thread list shows it.
 */
export async function markCodePresent(userId: string, present: boolean): Promise<void> {
  if (present) await redis.set(presentKey(userId), "1", "EX", WATCH_TTL_SECONDS + 5);
  else await redis.del(presentKey(userId));
}

/** Whether the person is on the Code tab now. Never throws: without Redis they are not. */
export async function onCodeTab(userId: string): Promise<boolean> {
  try {
    return Boolean(await redis.get(presentKey(userId)));
  } catch {
    return false;
  }
}

/** The thread is closed. True when it was open. */
export async function unwatchThread(userId: string, threadId: string): Promise<boolean> {
  return (await redis.del(key(userId, threadId))) > 0;
}

/** The task a run's request belongs to, as its detail names it. */
export function decisionTaskId(row: { detail?: unknown }): string | null {
  const detail = row.detail && typeof row.detail === "object" ? (row.detail as { taskId?: unknown }) : null;
  return typeof detail?.taskId === "string" ? detail.taskId : null;
}

/** True while the thread is open on a screen. Never throws: without Redis nothing is watched. */
export async function isWatched(userId: string, threadId: string | null | undefined): Promise<boolean> {
  if (!threadId) return false;
  try {
    return Boolean(await redis.get(key(userId, threadId)));
  } catch {
    return false;
  }
}

/**
 * The link that opens a Code tab thread, when the run's task is one; for a role's thread of a team, its lead's thread,
 * where the person answers the team's asks (docs/16 §9). Null for other runs.
 */
export async function threadUrl(prisma: Pick<PrismaClient, "task">, userId: string, taskId: string | null | undefined): Promise<string | null> {
  if (!taskId) return null;
  const task = await prisma.task.findFirst({ where: { id: taskId, userId }, select: { sourceRef: true, parentTaskId: true } }).catch(() => null);
  if (!task?.sourceRef.startsWith(CODE_THREAD_PREFIX)) return null;
  return `/code?view=agent&thread=${encodeURIComponent(task.parentTaskId ?? taskId)}`;
}
