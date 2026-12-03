/**
 * Where the person is on the Code tab (docs/16 §9): which of its agent's threads they have open now, and
 * whether the tab itself is in front of them. An open thread says so every few seconds
 * (`POST /api/agent/threads/:id/watch`), each browser tab of Code every 20 s (`POST /api/agent/code-presence`).
 * A thread's question or permission asked while they have that thread open or are on the Agents tab waits in
 * the thread before it goes to Needs me (workspace/ask-timers.ts); any Code tab also quiets a finished turn's
 * notice (workspace/review-notice.ts).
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

/** Where on Code a browser tab is: the Agents tab (`/code`, its threads and sessions) or a folder's editor window. */
export type CodeSurface = "agents" | "editor";

/** The set of a person's tab ids lasts this long after the last mark, so ids of closed tabs do not pile up. */
const TABS_TTL_SECONDS = 120;
const tabsKey = (userId: string) => `code:present-tabs:${userId}`;
const tabKey = (userId: string, tab: string) => `code:present:${userId}:${tab}`;

/**
 * One browser tab of Code is in front of the person (`present`), or no longer. Each tab says so every 20 s
 * while visible (`POST /api/agent/code-presence`), under its own id, so one tab closing leaves another's
 * mark. While any mark lasts, a thread's finished turn does not notify (workspace/review-notice.ts): the
 * thread list shows it. Only the Agents tab holds a thread's ask there first (`onAgentsTab`).
 */
export async function markCodePresent(userId: string, present: boolean, tab = "page", surface: CodeSurface = "agents"): Promise<void> {
  if (present) {
    await redis.set(tabKey(userId, tab), surface, "EX", WATCH_TTL_SECONDS + 5);
    await redis.sadd(tabsKey(userId), tab);
    await redis.expire(tabsKey(userId), TABS_TTL_SECONDS);
  } else {
    await redis.del(tabKey(userId, tab));
    await redis.srem(tabsKey(userId), tab);
  }
}

/** Where the person's Code tabs are now, one entry per tab whose mark lasts; marks that ran out are let go. */
async function presentSurfaces(userId: string): Promise<string[]> {
  try {
    const tabs = await redis.smembers(tabsKey(userId));
    if (!tabs.length) return [];
    const surfaces = await redis.mget(...tabs.map((tab) => tabKey(userId, tab)));
    const gone = tabs.filter((_, index) => !surfaces[index]);
    if (gone.length) await redis.srem(tabsKey(userId), ...gone);
    return surfaces.filter((surface): surface is string => Boolean(surface));
  } catch {
    return [];
  }
}

/** Whether the person has Code in front of them now, in any tab. Never throws: without Redis they do not. */
export async function onCodeTab(userId: string): Promise<boolean> {
  return (await presentSurfaces(userId)).length > 0;
}

/** Whether a tab of the person's is on the Agents tab now (not only a folder's editor window). Never throws. */
export async function onAgentsTab(userId: string): Promise<boolean> {
  return (await presentSurfaces(userId)).includes("agents");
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
