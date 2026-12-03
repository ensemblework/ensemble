/**
 * When a run's question or permission reaches the person, and when Ensemble answers a question nobody
 * answered (docs/16 §9, docs/02 §3.3). Both runs' asks (`askPerson` in workspace/tools.ts) and a paired
 * computer's (`POST /api/devices/self/jobs/:id/ask`) come through `placeAsk`.
 *
 * - **Agents tab first.** An ask of a Code tab thread made while the person has that thread (or, for a role's
 *   thread of a team, its lead's) open or is on the Agents tab waits there for `AGENTS_TAB_HOLD_MS`
 *   (`holdUntil`): no alert, not in Needs me. Still unanswered then, or at once when the person is elsewhere,
 *   it goes to Needs me with an urgent alert (`surfacedAt`) that opens the thread, a role's its lead's.
 *   `watchingAsk` is the one check of where the person is.
 * - **Decide timer.** A question of the agent's with options gets `decideAt` when it reaches Needs me:
 *   Settings › Agents' wait (`orchestration.decisionWaitMinutes`), and at the latest
 *   `DECIDE_BEFORE_EXPIRY_MS` before the card expires (the agents wait as long as the card lives).
 *   Nobody answered by then: Ensemble answers through `applyAnswer` with scope `auto`, picking the
 *   option the agent itself recommended or, when the recommendation is only Ensemble's fallback (the
 *   first option), telling the agent to choose and say which. The answer stays on the row for Needs me's
 *   Decided for you. Permissions, sign-ins and Ensemble's own questions are never answered.
 *
 * A timer per ask keeps both on time; the scheduler's minute sweep (`sweepAskTimers`) covers a restart.
 * Ensemble Node's runs keep their own path: never held, never answered. A run a computer took from the
 * web is answered on the web, which tells the computer as for any other answer (remote/loop.ts).
 */
import type { AgentDecision, PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { decisionTaskId, isWatched, onCodeTab, threadUrl } from "../lib/code-watch.js";
import { canAnswerDecision } from "../lib/decisions.js";
import { CODE_THREAD_PREFIX } from "../lib/node-tasks.js";
import { loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { jobOrigin } from "../remote/origin.js";
import { outsideScope } from "../sharing/context.js";

/** How long an ask waits in its thread while the person is there, before Needs me and an alert. */
export const AGENTS_TAB_HOLD_MS = 2 * 60_000;
/** Ensemble answers a question at least this long before its card expires and the agent stops waiting. */
export const DECIDE_BEFORE_EXPIRY_MS = 2 * 60_000;
/** The agent's own question tools: Ensemble's `ask_user` ("Question") and the engines' questions ("question"). */
const DECISION_TOOLS = new Set(["question", "Question"]);

type Db = PrismaClient;
type Row = Pick<AgentDecision, "id" | "userId" | "source" | "event" | "toolName" | "title" | "detail" | "sessionId" | "expiresAt">;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export function optionsOf(row: Pick<AgentDecision, "detail">): string[] {
  const options = record(row.detail).options;
  return Array.isArray(options) ? options.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

/** The option the card marks as recommended, when it is one of the options. */
export function recommendedOf(row: Pick<AgentDecision, "detail">): string | null {
  const recommended = text(record(row.detail).recommended);
  return recommended && optionsOf(row).includes(recommended) ? recommended : null;
}

const jobOf = (row: Pick<AgentDecision, "detail" | "sessionId">) => text(record(row.detail).jobId) ?? row.sessionId;

/** An Ensemble Node run: its asks keep Node's own path (node/run-decisions.ts). */
const nodeRun = async (prisma: Db, jobId: string) => Boolean(await prisma.nodeRun.findUnique({ where: { jobId }, select: { id: true } }));

/**
 * Whether the person is where a Code tab thread's ask shows: that thread open on a screen now, its lead's thread for a
 * role's thread of a team (the lead's thread shows its roles' asks), or the Agents tab. The one check that holds an ask.
 */
export async function watchingAsk(prisma: Pick<Db, "task">, userId: string, threadId: string): Promise<boolean> {
  if ((await onCodeTab(userId)) || (await isWatched(userId, threadId))) return true;
  const thread = await prisma.task.findFirst({ where: { id: threadId, userId }, select: { parentTaskId: true } }).catch(() => null);
  return isWatched(userId, thread?.parentTaskId);
}

/** Whether Ensemble may answer this ask once its time is up: a question of the agent's, with options. */
export function decidable(row: Pick<AgentDecision, "source" | "event" | "toolName" | "detail">): boolean {
  return row.source === "ensemble" && row.event === "question" && DECISION_TOOLS.has(row.toolName) && optionsOf(row).length > 0;
}

/** `from` plus the wait, but at the latest `DECIDE_BEFORE_EXPIRY_MS` before the card expires. Null when that is already past. */
export function decideTime(from: Date, minutes: number, expiresAt: Date): Date | null {
  const at = Math.min(from.getTime() + minutes * 60_000, expiresAt.getTime() - DECIDE_BEFORE_EXPIRY_MS);
  return at > from.getTime() ? new Date(at) : null;
}

/**
 * When Ensemble answers this ask, counted from when it reached Needs me. Null: it waits for the person
 * (a permission, a node's run, a run the web answers for this computer, or the setting is Always wait).
 */
export async function decideAtFor(prisma: Db, row: Row, from: Date): Promise<Date | null> {
  if (!decidable(row)) return null;
  const jobId = jobOf(row);
  if (jobId) {
    if (await nodeRun(prisma, jobId)) return null;
    const job = await prisma.workspaceJob.findUnique({ where: { id: jobId }, select: { context: true } });
    if (jobOrigin(job?.context) === "web") return null;
  }
  // The person whose computer runs it chooses, in a space shared with them; else the space's own setting.
  const settings = await loadSettings(prisma, text(record(row.detail).runnerAccountId) ?? row.userId).catch(() => null);
  const minutes = settings?.orchestration.decisionWaitMinutes ?? null;
  return minutes === null ? null : decideTime(from, minutes, row.expiresAt);
}

// ── timers ──────────────────────────────────────────────────────────────

/** The longest a Node timer can wait (about 24 days). */
const MAX_TIMER = 2 ** 31 - 1;
const timers = new Map<string, NodeJS.Timeout>();
let answering: FastifyInstance | null = null;

/** The app whose timers answer due questions (routes/decisions.ts registers it); its close stops them. */
export function startAskTimers(app: FastifyInstance): void {
  answering = app;
  app.addHook("onClose", async () => {
    if (answering === app) answering = null;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  });
}

function arm(key: string, at: Date, work: () => Promise<unknown>): void {
  const delay = Math.max(0, at.getTime() - Date.now());
  if (delay > MAX_TIMER) return;
  clearTimeout(timers.get(key));
  const timer = outsideScope(() =>
    setTimeout(() => {
      timers.delete(key);
      void work().catch((error: unknown) => answering?.log.warn({ err: error, key }, "an ask's timer failed; the scheduler's sweep tries again"));
    }, delay + 50),
  );
  timer.unref();
  timers.set(key, timer);
}

/** Answered or closed: its timers have nothing left to do. */
export function forgetAsk(id: string): void {
  for (const key of [`hold:${id}`, `decide:${id}`]) {
    clearTimeout(timers.get(key));
    timers.delete(key);
  }
}

function armDecide(id: string, at: Date): void {
  arm(`decide:${id}`, at, async () => (answering ? autoDecide(answering, id) : null));
}

// ── placing an ask ─────────────────────────────────────────────────────

export type AskAlert = { userId: string; body: string; url: string };

function publish(row: Row, status: "held" | "pending"): void {
  sseHub.publish(row.userId, { event: "decision", data: { id: row.id, status, title: row.title, source: row.source, runnerAccountId: text(record(row.detail).runnerAccountId) } });
}

async function alert(prisma: Db, row: Row, to: AskAlert): Promise<void> {
  await prisma.notification.create({
    data: { userId: to.userId, kind: "decision", title: `Agent needs you: ${row.title}`.slice(0, 200), body: to.body, subject: `decision:${row.id}`, urgent: true, url: to.url },
  });
}

/**
 * Puts a new ask where the person is. A Code tab thread's ask waits in its thread while they are there;
 * any other goes to Needs me at once with the alert `alertFor` makes from the thread's link (null: none,
 * as for a question a plan's lead takes first). `ownSpace: false`: asked in a space shared with the person
 * whose computer runs it, which is never held. The live stream says `held` or `pending`.
 */
export async function placeAsk(
  prisma: Db,
  row: Row,
  input: { alertFor: (threadUrl: string | null) => AskAlert | null; ownSpace?: boolean },
): Promise<"held" | "surfaced"> {
  const taskId = decisionTaskId(row);
  const thread = input.ownSpace === false ? null : await threadUrl(prisma, row.userId, taskId);
  if (thread && taskId && (await watchingAsk(prisma, row.userId, taskId))) {
    const holdUntil = new Date(Date.now() + AGENTS_TAB_HOLD_MS);
    await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending" }, data: { holdUntil } });
    arm(`hold:${row.id}`, holdUntil, () => surfaceAsk(prisma, row.id));
    publish(row, "held");
    return "held";
  }
  const now = new Date();
  const decideAt = await decideAtFor(prisma, row, now);
  await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending" }, data: { surfacedAt: now, decideAt } });
  const to = input.alertFor(thread);
  if (to) await alert(prisma, row, to);
  publish(row, "pending");
  if (decideAt) armDecide(row.id, decideAt);
  return "surfaced";
}

/**
 * A held ask whose hold ended unanswered goes to Needs me with its alert, whether or not the person is
 * still on the thread. Once: a compare-and-set on `surfacedAt`. True when this call surfaced it.
 */
export async function surfaceAsk(prisma: Db, id: string): Promise<boolean> {
  const row = await prisma.agentDecision.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || row.surfacedAt || !row.holdUntil) return false;
  if (row.holdUntil.getTime() > Date.now()) {
    arm(`hold:${id}`, row.holdUntil, () => surfaceAsk(prisma, id));
    return false;
  }
  const now = new Date();
  const decideAt = await decideAtFor(prisma, row, now);
  const won = await prisma.agentDecision.updateMany({ where: { id, status: "pending", surfacedAt: null }, data: { surfacedAt: now, decideAt } });
  if (won.count !== 1) return false;
  const thread = await threadUrl(prisma, row.userId, decisionTaskId(row));
  await alert(prisma, row, { userId: row.userId, body: text(record(row.detail).taskTitle) ?? "", url: thread ?? "/needs-me" });
  publish(row, "pending");
  if (decideAt) armDecide(id, decideAt);
  return true;
}

/**
 * Answers a question nobody answered by its `decideAt`: the agent's own recommended option, or (when
 * the recommendation is only Ensemble's fallback) no option, so the agent chooses and says which. Through
 * `applyAnswer`, so a computer applies it as any answer; its compare-and-set makes it one answer and one
 * record, whoever runs it first. Null when there was nothing to answer.
 */
export async function autoDecide(app: FastifyInstance, id: string): Promise<AgentDecision | null> {
  const row = await app.prisma.agentDecision.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || !row.decideAt || row.autoDecidedAt || !decidable(row)) return null;
  if (row.decideAt.getTime() > Date.now()) {
    armDecide(id, row.decideAt);
    return null;
  }
  const jobId = jobOf(row);
  if (jobId && (await nodeRun(app.prisma, jobId))) return null;
  const recommended = recommendedOf(row);
  const pick = row.recommendedByAgent === true ? recommended : null;
  const { applyAnswer } = await import("../routes/decisions.js");
  try {
    return await applyAnswer(app, row.userId, id, pick ? { decision: "allow", scope: "auto", reason: pick } : { decision: "deny", scope: "auto" }, "system");
  } catch (error) {
    // Answered, withdrawn or ended meanwhile: nothing to do.
    if ((error as { statusCode?: number }).statusCode === 409 || (error as { statusCode?: number }).statusCode === 404) return null;
    throw error;
  }
}

/**
 * The scheduler's minute (jobs/scheduler.ts): held asks whose hold ended and questions past their
 * deadline that the per-ask timers missed, say after a restart.
 */
export async function sweepAskTimers(app: FastifyInstance): Promise<{ surfaced: number; decided: number }> {
  const now = new Date();
  let surfaced = 0;
  let decided = 0;
  const held = await app.prisma.agentDecision.findMany({ where: { status: "pending", surfacedAt: null, holdUntil: { lte: now } }, select: { id: true }, orderBy: { holdUntil: "asc" }, take: 200 });
  for (const row of held) if (await surfaceAsk(app.prisma, row.id).catch((error: unknown) => (app.log.warn({ err: error, decisionId: row.id }, "could not move a held ask to Needs me"), false))) surfaced += 1;
  const due = await app.prisma.agentDecision.findMany({ where: { status: "pending", decideAt: { lte: now }, autoDecidedAt: null }, select: { id: true }, orderBy: { decideAt: "asc" }, take: 200 });
  for (const row of due) if (await autoDecide(app, row.id).catch((error: unknown) => (app.log.warn({ err: error, decisionId: row.id }, "could not answer a question nobody answered"), null))) decided += 1;
  return { surfaced, decided };
}

// ── Decided for you ──────────────────────────────────────────────────────

/** How long a question Ensemble answered stays in Needs me's Decided for you unless dismissed. */
export const DECIDED_FOR_YOU_DAYS = 7;

/**
 * Needs me's Decided for you: the questions Ensemble answered for this person in the last
 * `DECIDED_FOR_YOU_DAYS` that they have not dismissed, newest first, each with a `link` to its Code tab
 * thread, else its run, else its task. Not counted in Needs me: nothing waits on the person.
 */
export async function decidedForYou(prisma: Db, userId: string): Promise<Array<AgentDecision & { link: string | null }>> {
  const rows = (
    await prisma.agentDecision.findMany({
      where: { userId, source: "ensemble", autoDecidedAt: { gte: new Date(Date.now() - DECIDED_FOR_YOU_DAYS * 86_400_000) }, autoDismissedAt: null },
      orderBy: { autoDecidedAt: "desc" },
      take: 50,
    })
  ).filter(canAnswerDecision);
  const taskIds = [...new Set(rows.map(decisionTaskId).filter((id): id is string => Boolean(id)))];
  const jobIds = [...new Set(rows.map(jobOf).filter((id): id is string => Boolean(id)))];
  const [tasks, jobs] = await Promise.all([
    taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds }, userId }, select: { id: true, sourceRef: true, deletedAt: true } }) : [],
    jobIds.length ? prisma.workspaceJob.findMany({ where: { id: { in: jobIds }, userId }, select: { id: true, runId: true } }) : [],
  ]);
  return rows.map((row) => {
    const task = tasks.find((item) => item.id === decisionTaskId(row));
    const runId = jobs.find((job) => job.id === jobOf(row))?.runId ?? null;
    const link = task && !task.deletedAt && task.sourceRef.startsWith(CODE_THREAD_PREFIX)
      ? `/code?view=agent&thread=${encodeURIComponent(task.id)}`
      : runId
        ? `/runs?run=${encodeURIComponent(runId)}`
        : task && !task.deletedAt
          ? `/tasks/${task.id}`
          : null;
    return { ...row, link };
  });
}
