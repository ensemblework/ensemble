/**
 * Where the person is on the Code tab (docs/16 §9): which of its agent's threads they have open now, and
 * whether the tab itself is in front of them. An open thread says so every few seconds, per screen
 * (`POST /api/agent/threads/:id/watch`, `client`), each browser tab of Code every 20 s (`POST /api/agent/code-presence`).
 * A thread's question or permission asked while they have that thread open or are on the Agents tab holds its
 * urgent alert there (it is in Needs me at once, workspace/ask-timers.ts); any Code tab also quiets a finished turn's
 * notice (workspace/review-notice.ts).
 */
import type { PrismaClient } from "@prisma/client";
import { CODE_THREAD_PREFIX } from "./node-tasks.js";
import { redis } from "./redis.js";

/** How long an open thread's mark lasts without being renewed. The web renews it every 15 s. */
export const WATCH_TTL_SECONDS = 40;

/**
 * A screen that says what it has open: a random id per browser window or per app launch. Clients from before it
 * send none and share `DEFAULT_CLIENT`.
 */
export const CLIENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const DEFAULT_CLIENT = "default";

/** One screen's mark of a place (`mark(client)`), and the set of the screens that marked it (`clients`). */
export type PlaceMarks = { mark: (client: string) => string; clients: string };

/** The set of a place's screens lasts this long after the last mark, so ids of closed screens do not pile up. */
const CLIENTS_TTL_SECONDS = 120;

/**
 * A screen has the place open (`open`) for another `WATCH_TTL_SECONDS`, or no longer: only its own mark changes, so
 * one screen closing never clears another's. True when the place was not open on any screen before (`open`), or
 * when this screen's mark was there (closing).
 */
export async function markPlace(marks: PlaceMarks, client: string, open: boolean): Promise<boolean> {
  if (open) {
    const before = await placeOpen(marks);
    await redis.set(marks.mark(client), "1", "EX", WATCH_TTL_SECONDS);
    await redis.sadd(marks.clients, client);
    await redis.expire(marks.clients, CLIENTS_TTL_SECONDS);
    return !before;
  }
  const removed = await redis.del(marks.mark(client));
  await redis.srem(marks.clients, client);
  return removed > 0;
}

/** True while any screen's mark of the place lasts; marks that ran out are let go. Never throws: without Redis nothing is open. */
export async function placeOpen(marks: PlaceMarks): Promise<boolean> {
  try {
    const clients = await redis.smembers(marks.clients);
    if (!clients.length) return false;
    const found = await redis.mget(...clients.map((client) => marks.mark(client)));
    const gone = clients.filter((_, index) => !found[index]);
    if (gone.length) await redis.srem(marks.clients, ...gone);
    return found.some(Boolean);
  } catch {
    return false;
  }
}

const threadMarks = (userId: string, threadId: string): PlaceMarks => ({ mark: (client) => `code:watch:${userId}:${threadId}:${client}`, clients: `code:watch-clients:${userId}:${threadId}` });

/** Marks the thread open on this screen for another while. True when it was not open on any screen before. */
export async function watchThread(userId: string, threadId: string, client = DEFAULT_CLIENT): Promise<boolean> {
  return markPlace(threadMarks(userId, threadId), client, true);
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

/** The thread is closed on this screen; other screens' marks stay. True when this screen had it open. */
export async function unwatchThread(userId: string, threadId: string, client = DEFAULT_CLIENT): Promise<boolean> {
  return markPlace(threadMarks(userId, threadId), client, false);
}

/** The task a run's request belongs to, as its detail names it. */
export function decisionTaskId(row: { detail?: unknown }): string | null {
  const detail = row.detail && typeof row.detail === "object" ? (row.detail as { taskId?: unknown }) : null;
  return typeof detail?.taskId === "string" ? detail.taskId : null;
}

/** True while the thread is open on any screen. Never throws: without Redis nothing is watched. */
export async function isWatched(userId: string, threadId: string | null | undefined): Promise<boolean> {
  if (!threadId) return false;
  return placeOpen(threadMarks(userId, threadId));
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
