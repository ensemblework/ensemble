/**
 * When a run's question or permission reaches the person, and when Ensemble answers a question nobody
 * answered (docs/16 §9, docs/35 §8.6, docs/02 §3.3). Both runs' asks (`askPerson` in workspace/tools.ts) and a
 * paired computer's (`POST /api/devices/self/jobs/:id/ask`) come through `placeAsk`, as do a node's questions
 * about its computer tools (node/device-tool-decisions.ts `noticeAsked`); a node's other cards for its owner
 * alone through `placeCard` when they are posted (node/store.ts).
 *
 * - **In the chat and in Needs me at once.** Every ask shows in its chat until answered, and is listed in Needs me
 *   (the Hub, Node, the phone) from the moment it is asked, whether or not the person is in that chat. Only its
 *   urgent alert waits: while the person is where it shows, `ASK_HOLD_MS` (`holdUntil`, a card's
 *   `data.holdUntil`; the live stream says `held`). Where it shows: a Code tab thread (for a role's thread of a
 *   team, its lead's) open on a screen or the Agents tab (`watchingAsk`), or the Ensemble Node room where its card
 *   is, open on a screen (lib/node-watch.ts). Still unanswered then, at once when the person is elsewhere, or soon
 *   after they leave (`leftAskPlace`), it alerts them (`surfacedAt`, a card's `data.surfacedAt`; the stream says
 *   `pending`) with a link to the thread, a role's its lead's, or the card in its Node chat. Answered while its
 *   alert waits, there is no alert. An answer anywhere settles it once, everywhere. The same rule for Agents'
 *   threads and Ensemble Node's chats.
 * - **Decide timer.** A question of the agent's with options gets `decideAt` when it alerts the person:
 *   Settings › Agents' wait (`orchestration.decisionWaitMinutes`), and at the latest
 *   `DECIDE_BEFORE_EXPIRY_MS` before the card expires (the agents wait as long as the card lives).
 *   Nobody answered by then: Ensemble reads the setting again (`currentDeadline`) and answers through
 *   `applyAnswer` with scope `auto`, picking the option the agent itself recommended or, when the
 *   recommendation is only Ensemble's fallback (the first option) or not known, leaving the choice to the
 *   agent. The agent is told it was not the person's answer (`autoPickNote`), and the answer stays on the
 *   row for Needs me's Decided for you. Permissions, sign-ins, Ensemble's own questions and questions that
 *   amount to consent (`consentRefusal`, lib/question-topics.ts) are never answered.
 * - **Ensemble Node's runs too** (docs/35 §8.6). A node's run asks in its Node chat (node/run-decisions.ts) under
 *   the same setting, read for the run's owner, and the timer's answer settles its card there as Ensemble's
 *   (`answeredBy: "ensemble"`). A plan step's question its lead takes first (`detail.heldForLead`) has no deadline
 *   while the lead has it; one the lead leaves gets its deadline when it reaches the owner (`startDecideClock`).
 *
 * A timer per ask keeps both on time; the scheduler's minute sweep (`sweepAskTimers`) covers a restart.
 * A run a computer took from the web is answered on the web, which tells the computer as for any other
 * answer (remote/loop.ts).
 */
import { Prisma, type AgentDecision, type NodeMessage, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { hasModule } from "@ensemble/shared-types";
import { decisionTaskId, isWatched, onAgentsTab, threadUrl } from "../lib/code-watch.js";
import { decisionCards, nodeCardUrl, watchingRoom } from "../lib/node-watch.js";
import { truncateText } from "../lib/text.js";
import { updateMessageDataIf } from "../node/store.js";
import { canAnswerDecision } from "../lib/decisions.js";
import { CODE_THREAD_PREFIX } from "../lib/node-tasks.js";
import { consentRefusal } from "../lib/question-topics.js";
import { loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { jobOrigin } from "../remote/origin.js";
import { outsideScope } from "../sharing/context.js";

/** How long an ask's urgent alert waits while the person is in its chat (a Code tab thread, a Node room). It is in Needs me at once all the same. */
export const ASK_HOLD_MS = 60_000;
/** Ensemble answers a question at least this long before its card expires and the agent stops waiting. */
export const DECIDE_BEFORE_EXPIRY_MS = 2 * 60_000;
/** How long after the person leaves a thread, the Agents tab or a Node room its held asks alert them: a page moving between views is back by then. */
export const LEFT_GRACE_MS = 5_000;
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

/** A plan step's question its lead has first (node/run-decisions.ts `askLead`): no deadline until it reaches the owner. */
const heldForLead = (row: Pick<AgentDecision, "detail">) => Object.keys(record(record(row.detail).heldForLead)).length > 0;

/**
 * Whether the person is where a Code tab thread's ask shows: that thread open on a screen now (on the Agents tab or
 * in a folder's editor window), its lead's thread for a role's thread of a team (the lead's thread shows its roles'
 * asks), or the Agents tab itself. The one check that holds a thread's ask.
 */
export async function watchingAsk(prisma: Pick<Db, "task">, userId: string, threadId: string): Promise<boolean> {
  if ((await onAgentsTab(userId)) || (await isWatched(userId, threadId))) return true;
  const thread = await prisma.task.findFirst({ where: { id: threadId, userId }, select: { parentTaskId: true } }).catch(() => null);
  return isWatched(userId, thread?.parentTaskId);
}

/**
 * Whether the person is still where a held ask shows: its Code tab thread (`watchingAsk`), or else a Node room
 * with one of its waiting cards open on a screen (lib/node-watch.ts).
 */
async function stillWatched(prisma: Db, row: Pick<AgentDecision, "id" | "userId" | "detail">): Promise<boolean> {
  const threadId = decisionTaskId(row);
  if (threadId && (await threadUrl(prisma, row.userId, threadId))) return watchingAsk(prisma, row.userId, threadId);
  for (const card of await decisionCards(prisma, row)) if (await watchingRoom(row.userId, card.roomId)) return true;
  return false;
}

/**
 * Whether Ensemble may answer this ask once its time is up: a question of the agent's, with options, that
 * does not amount to consent. A question about permissions, the scope, security, cost, something
 * destructive or something that leaves the computer, or one marked for the person's own confirmation
 * (`consentRefusal`), waits for the person like a permission.
 */
export function decidable(row: Pick<AgentDecision, "source" | "event" | "toolName" | "title" | "detail">): boolean {
  return row.source === "ensemble" && row.event === "question" && DECISION_TOOLS.has(row.toolName) && optionsOf(row).length > 0 && consentRefusal(row) === null;
}

/**
 * What the agent is told with Ensemble's pick, in one line, wherever its question tool takes a note
 * (`askPerson` in workspace/tools.ts): the pick is its own recommendation, not the person's approval.
 */
export function autoPickNote(option: string): string {
  return `Nobody answered in time, so Ensemble picked your own recommended option ("${option}"). It is not the person's approval: treat it as your own decision and list it in your summary.`;
}

/** An answer Ensemble picked, as the agent reads it where the answer is the only text (Claude Code's `AskUserQuestion`): never as the person's. */
export function autoPickAnswer(option: string): string {
  return `${option} (picked by Ensemble: nobody answered)`;
}

/** `from` plus the wait, but at the latest `DECIDE_BEFORE_EXPIRY_MS` before the card expires. Null when that is already past. */
export function decideTime(from: Date, minutes: number, expiresAt: Date): Date | null {
  const at = Math.min(from.getTime() + minutes * 60_000, expiresAt.getTime() - DECIDE_BEFORE_EXPIRY_MS);
  return at > from.getTime() ? new Date(at) : null;
}

/**
 * When Ensemble answers this ask, counted from when it alerted the person. Null: it waits for the person
 * (a permission, a question a plan's lead has first, a run the web answers for this computer, or the setting
 * is Always wait). A node's run counts as any other run.
 */
export async function decideAtFor(prisma: Db, row: Row, from: Date): Promise<Date | null> {
  if (!decidable(row) || heldForLead(row)) return null;
  const jobId = jobOf(row);
  if (jobId) {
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

function forget(key: string): void {
  clearTimeout(timers.get(key));
  timers.delete(key);
}

/** Answered or closed: its timers have nothing left to do. */
export function forgetAsk(id: string): void {
  forget(`hold:${id}`);
  forget(`decide:${id}`);
}

function armDecide(id: string, at: Date): void {
  arm(`decide:${id}`, at, async () => (answering ? autoDecide(answering, id) : null));
}

// ── placing an ask ─────────────────────────────────────────────────────

/** An ask's alert: to whom, its words (`title`, else "Agent needs you: " and the ask's title) and the link it opens. */
export type AskAlert = { userId: string; title?: string; body: string; url: string };

function publish(row: Row, status: "held" | "pending"): void {
  sseHub.publish(row.userId, { event: "decision", data: { id: row.id, status, title: row.title, source: row.source, runnerAccountId: text(record(row.detail).runnerAccountId) } });
}

async function alert(prisma: Db, row: Row, to: AskAlert): Promise<void> {
  await prisma.notification.create({
    data: { userId: to.userId, kind: "decision", title: (to.title ?? `Agent needs you: ${row.title}`).slice(0, 200), body: to.body, subject: `decision:${row.id}`, urgent: true, url: to.url },
  });
}

/** A node's question about its computer tools (node/device-tool-decisions.ts): its alert says what the node wants. */
const nodeToolOf = (row: Pick<AgentDecision, "detail">): Record<string, unknown> | null => {
  const tool = record(record(row.detail).nodeTool);
  return Object.keys(tool).length ? tool : null;
};

/** The alert of an ask that waited in its chat: it opens the thread (a role's, its lead's), else its card in the Node chat, else Needs me. */
async function heldAlert(prisma: Db, row: AgentDecision): Promise<AskAlert> {
  const thread = await threadUrl(prisma, row.userId, decisionTaskId(row));
  const card = thread ? null : ((await decisionCards(prisma, row))[0] ?? null);
  const url = thread ?? (card && nodeCardUrl(card)) ?? "/needs-me";
  const tool = nodeToolOf(row);
  return tool ? { userId: row.userId, title: row.title, body: text(tool.label) ?? "", url } : { userId: row.userId, body: text(record(row.detail).taskTitle) ?? "", url };
}

/**
 * Puts a new ask in Needs me (it is listed from now on) and alerts the person unless they are where it shows: a Code
 * tab thread's ask in its thread, an ask with a card in a Node chat (`card`) in that room. There its alert waits
 * `ASK_HOLD_MS` (`held`); anywhere else it alerts at once with the alert `alertFor` makes from the thread's link
 * (null: none, as for a question a plan's lead takes first). `ownSpace: false`: asked in a space shared with the
 * person whose computer runs it, whose alert never waits. The live stream says `held` or `pending`; either way
 * every open Needs me reads its list again.
 */
export async function placeAsk(
  prisma: Db,
  row: Row,
  input: {
    alertFor: (threadUrl: string | null) => AskAlert | null;
    ownSpace?: boolean;
    card?: Pick<NodeMessage, "id" | "roomId"> | null;
    /** A plan's lead has the question first (node/run-decisions.ts): no deadline until the lead leaves it to the owner (`startDecideClock`). */
    lead?: boolean;
  },
): Promise<"held" | "surfaced"> {
  const taskId = decisionTaskId(row);
  const own = input.ownSpace !== false;
  const thread = own ? await threadUrl(prisma, row.userId, taskId) : null;
  const inThread = Boolean(thread && taskId && (await watchingAsk(prisma, row.userId, taskId)));
  const inRoom = !inThread && own && input.card ? await watchingRoom(row.userId, input.card.roomId) : false;
  if (inThread || inRoom) {
    const holdUntil = new Date(Date.now() + ASK_HOLD_MS);
    await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending" }, data: { holdUntil } });
    arm(`hold:${row.id}`, holdUntil, () => surfaceAsk(prisma, row.id));
    publish(row, "held");
    return "held";
  }
  const now = new Date();
  const decideAt = input.lead ? null : await decideAtFor(prisma, row, now);
  await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending" }, data: { surfacedAt: now, decideAt } });
  const to = input.alertFor(thread);
  if (to) await alert(prisma, row, to);
  publish(row, "pending");
  if (decideAt) armDecide(row.id, decideAt);
  return "surfaced";
}

/**
 * A held ask whose hold ended unanswered alerts the person, whether or not they are still in its chat (it has been in
 * Needs me all along); `early`: before its hold ends, as the person left (`releaseHeldAsks`). Once: a compare-and-set
 * on `surfacedAt`. True when this call surfaced it.
 */
export async function surfaceAsk(prisma: Db, id: string, options: { early?: boolean } = {}): Promise<boolean> {
  const row = await prisma.agentDecision.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || row.surfacedAt || !row.holdUntil) return false;
  if (!options.early && row.holdUntil.getTime() > Date.now()) {
    arm(`hold:${id}`, row.holdUntil, () => surfaceAsk(prisma, id));
    return false;
  }
  forget(`hold:${id}`);
  const now = new Date();
  const decideAt = await decideAtFor(prisma, row, now);
  // Early (the person left), its hold ends now: `holdUntil` and `surfacedAt` agree on when it alerted.
  const won = await prisma.agentDecision.updateMany({ where: { id, status: "pending", surfacedAt: null }, data: { surfacedAt: now, decideAt, ...(options.early ? { holdUntil: now } : {}) } });
  if (won.count !== 1) return false;
  await alert(prisma, row, await heldAlert(prisma, row));
  publish(row, "pending");
  if (decideAt) armDecide(id, decideAt);
  return true;
}

/**
 * A plan step's question its lead left reached the owner now (node/run-decisions.ts `releaseHeldQuestions`, with
 * its card and alert): it is counted as alerted from now, and a question Ensemble may answer gets its deadline
 * from now, as any other. Once: only while nobody answered and it has no deadline. The deadline, or null.
 */
export async function startDecideClock(prisma: Db, id: string): Promise<Date | null> {
  const row = await prisma.agentDecision.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || row.decideAt || row.autoDecidedAt) return null;
  const now = new Date();
  const decideAt = await decideAtFor(prisma, row, now);
  const won = await prisma.agentDecision.updateMany({ where: { id, status: "pending", decideAt: null }, data: { surfacedAt: now, decideAt } });
  if (won.count !== 1) return null;
  forget(`hold:${id}`);
  publish(row, "pending");
  if (decideAt) armDecide(id, decideAt);
  return decideAt;
}

/**
 * The person left a thread, the Agents tab or a Node room (`POST /api/agent/threads/:id/watch` or
 * `POST /api/node/rooms/:id/watch` with `open: false`, `POST /api/agent/code-presence` with `present: false`).
 * After `LEFT_GRACE_MS`, each of their asks and cards still held where they no longer are alerts them, without
 * waiting for the rest of its hold.
 */
export function leftAskPlace(prisma: Db, userId: string): void {
  arm(`left:${userId}`, new Date(Date.now() + LEFT_GRACE_MS), () => releaseHeldAsks(prisma, userId));
}

/** Alerts the person now about their held asks and Node cards that they are no longer watching. How many it alerted. */
export async function releaseHeldAsks(prisma: Db, userId: string): Promise<number> {
  const held = await prisma.agentDecision.findMany({ where: { userId, status: "pending", surfacedAt: null, holdUntil: { gt: new Date() } }, select: { id: true, userId: true, detail: true }, take: 200 });
  let surfaced = 0;
  for (const row of held) {
    if (await stillWatched(prisma, row)) continue;
    if (await surfaceAsk(prisma, row.id, { early: true })) surfaced += 1;
  }
  for (const card of await heldCards(prisma, { userId, until: "later" })) {
    if (await watchingRoom(card.userId, card.roomId)) continue;
    if (await surfaceCard(prisma, card.id, { early: true })) surfaced += 1;
  }
  return surfaced;
}

// ── Ensemble Node's cards ────────────────────────────────────────────────

type CardInput = { kind?: string; userId: string; roomId: string; visibleTo?: readonly string[]; data?: Record<string, unknown> };

/** A card's statuses that wait on its owner: when its hold ends it alerts them. */
const ASKING = new Set(["pending", "needs_code"]);
/** Ensemble or the computer acts on the owner's answer: the hold neither ends nor stops; a failed attempt asks again. */
const ACTING = new Set(["applying", "working", "saving"]);

/**
 * Whether a new Node card waits on its owner like an ask: a pending approval card for its owner alone. A card with a
 * decision of its own (`decisionId`: a computer card, a run's question card) waits through that decision.
 */
export function holdableCard(card: CardInput): boolean {
  const data = record(card.data);
  return card.kind === "approval" && card.visibleTo?.length === 1 && card.visibleTo[0] === card.userId && data.status === "pending" && !data.decisionId && !data.holdUntil && !data.surfacedAt;
}

/**
 * When a new Node card alerts its owner, as node/store.ts `postMessage` writes it: at `holdUntil` (ISO) while its
 * owner has that room open, else at once (`surfacedAt`). Either way it is in Needs me at once. Null: not an ask.
 */
export async function placeCard(card: CardInput): Promise<{ holdUntil: string } | { surfacedAt: string } | null> {
  if (!holdableCard(card)) return null;
  return (await watchingRoom(card.userId, card.roomId)) ? { holdUntil: new Date(Date.now() + ASK_HOLD_MS).toISOString() } : { surfacedAt: new Date().toISOString() };
}

/** A card `placeCard` placed is posted: a held one's timer starts, any other alerts its owner. */
export async function cardPosted(prisma: Db, card: NodeMessage): Promise<void> {
  if (record(card.data).surfacedAt) await alertCard(prisma, card);
  else armCardHold(prisma, card);
}

/** A held card's timer: at the end of its hold it alerts its owner unless answered. A hold already over ends at once. */
export function armCardHold(prisma: Db, card: Pick<NodeMessage, "id" | "data">): void {
  const until = text(record(card.data).holdUntil);
  if (until) arm(`card:${card.id}`, new Date(until), () => surfaceCard(prisma, card.id));
}

/**
 * A held card's status changed (node/store.ts): answered or closed, its timer stops, so it never alerts late;
 * asking again after a failed attempt, its timer is back (at once when its hold is over).
 */
export function heldCardChanged(prisma: Db, card: Pick<NodeMessage, "id" | "data">): void {
  const data = record(card.data);
  if (!text(data.holdUntil) || data.surfacedAt) return;
  const status = String(data.status ?? "");
  if (ASKING.has(status)) armCardHold(prisma, card);
  else if (!ACTING.has(status)) forget(`card:${card.id}`);
}

/** How far back the minute sweep looks for a held card whose hold ended unseen (a restart): a hold lasts `ASK_HOLD_MS`. */
const SWEEP_WINDOW_MS = 86_400_000;

/**
 * Held Node cards that still ask: a person's still in their hold (`later`, to release when they leave), or anyone's
 * whose hold ended in the last `SWEEP_WINDOW_MS` (`ended`, the sweep). Read by recent time through the index on
 * (`kind`, `created_at`), so the minute sweep reads only the last day's cards, never every message.
 */
async function heldCards(prisma: Db, where: { userId?: string; until: "later" | "ended" }): Promise<Array<Pick<NodeMessage, "id" | "userId" | "roomId">>> {
  const now = Date.now();
  const since = new Date(now - ASK_HOLD_MS - (where.until === "ended" ? SWEEP_WINDOW_MS : 60_000));
  const rows = await prisma.$queryRaw<Array<{ id: string; user_id: string; room_id: string; hold_until: string }>>`
    SELECT "id", "user_id", "room_id", "data"->>'holdUntil' AS "hold_until" FROM "node_messages"
    WHERE "kind" = 'approval' AND "created_at" >= ${since}
      AND ("data"->>'holdUntil') IS NOT NULL AND ("data"->>'surfacedAt') IS NULL AND ("data"->>'status') IN ('pending', 'needs_code')
      ${where.userId ? Prisma.sql`AND "user_id" = ${where.userId}` : Prisma.empty}
    ORDER BY "created_at" ASC LIMIT 500`;
  return rows
    .filter((row) => {
      const until = Date.parse(row.hold_until);
      return Number.isFinite(until) && (where.until === "later" ? until > now : until <= now);
    })
    .map((row) => ({ id: row.id, userId: row.user_id, roomId: row.room_id }));
}

/** A card's urgent alert, opening it in its Node chat: the node's own words, named by it. */
async function alertCard(prisma: Db, card: NodeMessage): Promise<void> {
  const [node, room] = await Promise.all([
    card.authorNodeId ? prisma.nodeAgent.findUnique({ where: { id: card.authorNodeId }, select: { slug: true } }) : null,
    prisma.nodeRoom.findUnique({ where: { id: card.roomId }, select: { title: true } }),
  ]);
  const said = (card.body.split("\n").find((line) => line.trim()) ?? "").trim() || "A request waits for your answer";
  const title = said.startsWith("@") ? said : `${node ? `@${node.slug}` : "Your node"} needs you: ${said}`;
  await prisma.notification.create({ data: { userId: card.userId, kind: "decision", title: truncateText(title, 200), body: room?.title ?? "", subject: `node-card:${card.id}`, urgent: true, url: nodeCardUrl(card) ?? "/needs-me" } });
}

/**
 * A held Node card whose hold ended while it still asks alerts its owner: `data.surfacedAt`, an urgent alert that
 * opens it in its Node chat, and `approval` on the person's stream. `early`: before its hold ends, as the person left.
 * Once: a compare-and-set on the card. True when this call surfaced it.
 */
export async function surfaceCard(prisma: Db, id: string, options: { early?: boolean } = {}): Promise<boolean> {
  for (let tries = 0; tries < 5; tries += 1) {
    const card = await prisma.nodeMessage.findUnique({ where: { id } });
    const data = record(card?.data);
    const until = Date.parse(text(data.holdUntil) ?? "");
    const status = String(data.status ?? "");
    // While Ensemble acts on an answer the card waits; it asks again only after a failed attempt (`heldCardChanged`).
    if (card && ACTING.has(status)) return false;
    if (!card || card.kind !== "approval" || !ASKING.has(status) || data.surfacedAt || !Number.isFinite(until)) {
      forget(`card:${id}`);
      return false;
    }
    if (!options.early && until > Date.now()) {
      arm(`card:${id}`, new Date(until), () => surfaceCard(prisma, id));
      return false;
    }
    const now = new Date().toISOString();
    // Early, its hold ends now.
    const next = await updateMessageDataIf(prisma, card, { data: { equals: card.data as Prisma.InputJsonValue } }, { surfacedAt: now, ...(options.early ? { holdUntil: now } : {}) });
    if (!next) continue;
    forget(`card:${id}`);
    await alertCard(prisma, card);
    sseHub.publish(card.userId, { event: "approval", data: { source: "node", id } });
    return true;
  }
  return false;
}

// ── the deadline ─────────────────────────────────────────────────────────

/**
 * The deadline a waiting question has under the setting now, which may have changed since its deadline
 * was set: Always wait (or a question no longer Ensemble's to answer) has none, a longer wait moves it to
 * that wait from when the question alerted the person, and a shorter wait keeps it, so nothing is answered
 * before the time its card shows. Null: it waits for the person.
 */
export async function currentDeadline(prisma: Db, row: AgentDecision): Promise<Date | null> {
  if (!row.decideAt) return null;
  const now = await decideAtFor(prisma, row, row.surfacedAt ?? row.requestedAt);
  if (!now) return null;
  return now.getTime() > row.decideAt.getTime() ? now : row.decideAt;
}

/** Stores a question's new deadline (null: none) if it is still the one read, re-arms its timer and tells open pages. True when it changed. */
async function moveDeadline(prisma: Db, row: AgentDecision, next: Date | null): Promise<boolean> {
  if ((next?.getTime() ?? null) === (row.decideAt?.getTime() ?? null)) return false;
  const moved = await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending", decideAt: row.decideAt }, data: { decideAt: next } });
  if (moved.count !== 1) return false;
  forget(`decide:${row.id}`);
  if (next) armDecide(row.id, next);
  publish(row, "pending");
  return true;
}

/**
 * The person changed Settings › Agents' wait: the questions already waiting follow it at once
 * (`currentDeadline`), so their cards show the right time. A question asked under Always wait keeps
 * waiting. `accountId`: whose settings changed; the rows read are theirs and those run on their computer.
 */
export async function retimeAsks(prisma: Db, accountId: string): Promise<number> {
  const rows = await prisma.agentDecision.findMany({
    where: { status: "pending", decideAt: { not: null }, OR: [{ userId: accountId }, { detail: { path: ["runnerAccountId"], equals: accountId } }] },
    take: 500,
  });
  let moved = 0;
  for (const row of rows) if (await moveDeadline(prisma, row, await currentDeadline(prisma, row))) moved += 1;
  return moved;
}

/**
 * Answers a question nobody answered by its deadline, as the setting says now (`currentDeadline`): the
 * agent's own recommended option, or (when the recommendation is only Ensemble's fallback, or not known)
 * no option, so the agent chooses. Through `applyAnswer`, so a computer applies it as any answer; its
 * compare-and-set makes it one answer and one record, whoever runs it first. Null when there was nothing
 * to answer, or the deadline moved.
 */
export async function autoDecide(app: FastifyInstance, id: string): Promise<AgentDecision | null> {
  const row = await app.prisma.agentDecision.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || !row.decideAt || row.autoDecidedAt) return null;
  if (row.decideAt.getTime() > Date.now()) {
    armDecide(id, row.decideAt);
    return null;
  }
  const due = await currentDeadline(app.prisma, row);
  if (!due || due.getTime() > Date.now()) {
    await moveDeadline(app.prisma, row, due);
    return null;
  }
  const pick = row.recommendedByAgent === true ? recommendedOf(row) : null;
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
 * The scheduler's minute (jobs/scheduler.ts): held asks and Node cards whose hold ended and questions past
 * their deadline that the per-ask timers missed, say after a restart.
 */
export async function sweepAskTimers(app: FastifyInstance): Promise<{ surfaced: number; decided: number }> {
  const now = new Date();
  let surfaced = 0;
  let decided = 0;
  const held = await app.prisma.agentDecision.findMany({ where: { status: "pending", surfacedAt: null, holdUntil: { lte: now } }, select: { id: true }, orderBy: { holdUntil: "asc" }, take: 200 });
  for (const row of held) if (await surfaceAsk(app.prisma, row.id).catch((error: unknown) => (app.log.warn({ err: error, decisionId: row.id }, "could not alert about a held ask"), false))) surfaced += 1;
  for (const card of await heldCards(app.prisma, { until: "ended" })) if (await surfaceCard(app.prisma, card.id).catch((error: unknown) => (app.log.warn({ err: error, messageId: card.id }, "could not alert about a held Node card"), false))) surfaced += 1;
  const due = await app.prisma.agentDecision.findMany({ where: { status: "pending", decideAt: { lte: now }, autoDecidedAt: null }, select: { id: true }, orderBy: { decideAt: "asc" }, take: 200 });
  for (const row of due) if (await autoDecide(app, row.id).catch((error: unknown) => (app.log.warn({ err: error, decisionId: row.id }, "could not answer a question nobody answered"), null))) decided += 1;
  return { surfaced, decided };
}

// ── Decided for you ──────────────────────────────────────────────────────

/** How long a question Ensemble answered stays in Needs me's Decided for you unless dismissed. */
export const DECIDED_FOR_YOU_DAYS = 7;

/**
 * When the newest question in Decided for you was answered (the rows `decidedForYou` lists), or null when it
 * holds none: the shell sends it, and the sidebar shows an unread dot until the person opens the section.
 */
export async function newestDecidedForYou(prisma: Db, userId: string): Promise<Date | null> {
  const rows = await prisma.agentDecision.findMany({
    where: { userId, source: "ensemble", autoDecidedAt: { gte: new Date(Date.now() - DECIDED_FOR_YOU_DAYS * 86_400_000) }, autoDismissedAt: null },
    orderBy: { autoDecidedAt: "desc" },
    take: 50,
    select: { userId: true, detail: true, autoDecidedAt: true },
  });
  return rows.find(canAnswerDecision)?.autoDecidedAt ?? null;
}

/**
 * Needs me's Decided for you: the questions Ensemble answered for this person in the last
 * `DECIDED_FOR_YOU_DAYS` that they have not dismissed, newest first, each with a `link` to its card in its
 * Ensemble Node chat for a node's run (on Node's site, when there is one), else its Code tab thread, else its
 * run, else its task, only to a screen the person has (`modules`: Code for a thread, Runs for a run). Not
 * counted in Needs me: nothing waits on the person.
 */
export async function decidedForYou(prisma: Db, userId: string, modules: string | null | undefined): Promise<Array<AgentDecision & { link: string | null }>> {
  const codeOn = hasModule(modules, "code");
  const runsOn = hasModule(modules, "runs");
  const rows = (
    await prisma.agentDecision.findMany({
      where: { userId, source: "ensemble", autoDecidedAt: { gte: new Date(Date.now() - DECIDED_FOR_YOU_DAYS * 86_400_000) }, autoDismissedAt: null },
      orderBy: { autoDecidedAt: "desc" },
      take: 50,
    })
  ).filter(canAnswerDecision);
  const taskIds = [...new Set(rows.map(decisionTaskId).filter((id): id is string => Boolean(id)))];
  const jobIds = [...new Set(rows.map(jobOf).filter((id): id is string => Boolean(id)))];
  const [tasks, jobs, cards] = await Promise.all([
    taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds }, userId }, select: { id: true, sourceRef: true, deletedAt: true } }) : [],
    jobIds.length ? prisma.workspaceJob.findMany({ where: { id: { in: jobIds }, userId }, select: { id: true, runId: true } }) : [],
    nodeRunCards(prisma, userId, rows),
  ]);
  return rows.map((row) => {
    const card = cards.get(row.id);
    const nodeLink = card ? nodeCardUrl(card) : null;
    if (nodeLink) return { ...row, link: nodeLink };
    const found = tasks.find((item) => item.id === decisionTaskId(row));
    const task = found && !found.deletedAt ? found : null;
    const thread = Boolean(task?.sourceRef.startsWith(CODE_THREAD_PREFIX));
    const runId = runsOn ? (jobs.find((job) => job.id === jobOf(row))?.runId ?? null) : null;
    // A thread is no board task: without Code its run is the place, or nothing.
    const link = thread && codeOn
      ? `/code?view=agent&thread=${encodeURIComponent(task!.id)}`
      : runId
        ? `/runs?run=${encodeURIComponent(runId)}`
        : task && !thread
          ? `/tasks/${task.id}`
          : null;
    return { ...row, link };
  });
}

/** The `run_decision` card of each of these questions in its owner's Ensemble Node chat, whatever it says now (node/run-decisions.ts). */
async function nodeRunCards(prisma: Db, userId: string, rows: Array<Pick<AgentDecision, "id">>): Promise<Map<string, Pick<NodeMessage, "id" | "roomId">>> {
  if (!rows.length) return new Map();
  const found = await prisma.nodeMessage.findMany({
    where: { userId, kind: "approval", AND: [{ data: { path: ["type"], equals: "run_decision" } }, { OR: rows.map((row) => ({ data: { path: ["decisionId"], equals: row.id } })) }] },
    select: { id: true, roomId: true, data: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  const cards = new Map<string, Pick<NodeMessage, "id" | "roomId">>();
  for (const card of found) {
    const decisionId = text(record(card.data).decisionId);
    if (decisionId && !cards.has(decisionId)) cards.set(decisionId, { id: card.id, roomId: card.roomId });
  }
  return cards;
}
