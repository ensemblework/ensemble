/**
 * A node's runs ask in the chat (docs/35 §8.6). When the agent of a run a node started (`node_runs.job_id`)
 * asks a question or a permission, Ensemble's decision for it (`agent_decisions`, the same as Needs me
 * answers) gets one card in the run card's conversation and thread, for the owner only
 * (`data.type: "run_decision"`). It is answered there through `POST /api/decisions/:id/decide`, like any
 * decision; the card follows every answer, from anywhere (the decision bus), its expiry and the run's
 * end. It is in Needs me at once; asked while the owner has that chat open, its alert waits (workspace/ask-timers.ts `placeAsk`).
 * Ensemble's Hub lists the decision itself, named by the session that asks (node/needs-me.ts), and
 * not this card. A plan step's card carries the plan (`plan_id`): it shows inside the plan card and in the chat.
 *
 * A question of fact from a plan step's run (not a permission, and nothing `questionRefusal` keeps for the
 * owner) goes to the plan's lead first (`askLead`): it answers from the owner's words, the plan, the step's
 * brief or the constraints, or takes the agent's own suggestion. Only a question it leaves reaches the owner
 * as a card, once its turn ended (`releaseHeldQuestions`).
 *
 * A decision question (options, not a permission or anything that amounts to consent) nobody answered by the
 * time set in Settings is answered by Ensemble with the agent's own recommended option, as for the Agents tab
 * (workspace/ask-timers.ts): the card says so (`answeredBy: "ensemble"`) and Needs me keeps it under Decided for you.
 */
import type { FastifyInstance } from "fastify";
import type { AgentDecision, NodeMessage, Prisma, PrismaClient } from "@prisma/client";
import { ENGINE_LABELS, isCodeEngine } from "@ensemble/shared-types";
import { closeEndedWork, decisionBus, WORK_ENDED } from "../lib/decisions.js";
import { nodeWebOrigin } from "../lib/node-origin.js";
import { truncateText } from "../lib/text.js";
import { postMessage, updateMessageDataIf } from "./store.js";

/** `data.type` of the card. */
export const RUN_DECISION_CARD = "run_decision";
/** Between answers seen on the bus, a waiting decision is read again this often (an answer from another process, or its run's end). */
const RECHECK_MS = 60_000;

type Log = { warn: (obj: unknown, message?: string) => void };
/** What these need of the app: its database, and somewhere to say what went wrong. With the app itself, a step's question can go to its lead. */
export type RunDecisionContext = { prisma: PrismaClient; log?: Log } | FastifyInstance;

/** A question held for the plan's lead (`agent_decisions.detail.heldForLead`): the lead and the turn that has it. */
export type HeldForLead = { nodeId: string; turnId: string; at: string };

/**
 * Who answered: the owner (on the card or anywhere Ensemble's decide route is used), the node (a question of fact it
 * may answer, node/session-questions.ts), Ensemble when nobody answered a decision in time (workspace/ask-timers.ts,
 * the agent's own recommended option or the choice left to it), or the computer or the tool itself.
 */
export type AnsweredBy = "owner" | "node" | "ensemble" | "elsewhere";

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

const waiting = (decisionId: string): Prisma.NodeMessageWhereInput => ({
  kind: "approval",
  AND: [{ data: { path: ["type"], equals: RUN_DECISION_CARD } }, { data: { path: ["decisionId"], equals: decisionId } }],
});

/** Answers the owner gave through the decide route in this process, until their cards say so (`ownerAnswering`). */
const byOwner = new Set<string>();

/** The decide route is answering this decision for its owner: its card says "owner", whoever updates it first. */
export function ownerAnswering(decisionId: string): () => void {
  byOwner.add(decisionId);
  return () => byOwner.delete(decisionId);
}

/** What a card shows of its decision now. */
function cardState(row: AgentDecision, by?: AnsweredBy): Record<string, unknown> {
  if (row.status === "pending") return { status: "pending" };
  if (row.status === "expired") return { status: row.reason === WORK_ENDED ? "closed" : "expired", answeredAt: null, answeredBy: null };
  const answeredAt = (row.decidedAt ?? new Date()).toISOString();
  // Answered in the tool's own window, before anyone answered here.
  if (row.status !== "decided") return { status: "answered", answer: null, decision: null, answeredAt, answeredBy: "elsewhere" };
  const node = record(row.detail).answeredBy ? "node" : null;
  // Nobody answered in time: Ensemble's pick (`answer`, the agent's recommendation) or the choice left to the agent (`decision: deny`, no answer).
  const ensemble = row.autoDecidedAt ? "ensemble" : null;
  return {
    status: "answered",
    answer: ensemble ? (row.autoChoice ?? null) : (row.reason ?? null),
    decision: row.decision === "allow" ? "allow" : "deny",
    answeredAt,
    answeredBy: ensemble ?? node ?? by ?? (byOwner.has(row.id) ? "owner" : "elsewhere"),
  };
}

/** Where a card opens on Ensemble Node's site, or null without one. */
export function cardUrl(card: Pick<NodeMessage, "id" | "roomId">): string | null {
  const origin = nodeWebOrigin();
  return origin ? `${origin}/r/${card.roomId}#m-${card.id}` : null;
}

/**
 * The card for a new decision of a node's run, in the run card's conversation and thread, for its
 * owner only; the same card again for a decision that has one. Null when no node follows the run (its
 * question stays on Needs me only). The card then follows the decision (`watchRunDecision`).
 */
export async function postRunDecisionCard(ctx: RunDecisionContext, row: AgentDecision): Promise<NodeMessage | null> {
  return (await runDecisionCard(ctx, row)).card;
}

/**
 * The card for a new decision of a node's run, or the plan's lead when it takes the question first (`lead`: no card
 * and no alert for the owner yet).
 */
export async function runDecisionCard(ctx: RunDecisionContext, row: AgentDecision): Promise<{ card: NodeMessage | null; lead: boolean }> {
  if ("server" in ctx && (await askLead(ctx, row).catch((error: unknown) => (ctx.log.warn({ err: error, decisionId: row.id }, "could not give a run's question to its lead"), false)))) return { card: null, lead: true };
  return { card: await postCard(ctx, row), lead: false };
}

async function postCard(ctx: RunDecisionContext, row: AgentDecision): Promise<NodeMessage | null> {
  const { prisma } = ctx;
  if (row.source !== "ensemble" || !row.sessionId) return null;
  const detail = record(row.detail);
  const jobId = text(detail.jobId) ?? row.sessionId;
  const run = await prisma.nodeRun.findUnique({ where: { jobId }, select: { nodeId: true, roomId: true, userId: true, messageId: true, planId: true, planStep: true, settings: true } });
  if (!run || run.userId !== row.userId) return null;
  const existing = await prisma.nodeMessage.findFirst({ where: { roomId: run.roomId, userId: run.userId, ...waiting(row.id) } });
  if (existing) return existing;
  const room = await prisma.nodeRoom.findUnique({ where: { id: run.roomId }, select: { archivedAt: true } });
  if (!room || room.archivedAt) return null;
  const runCard = run.messageId ? await prisma.nodeMessage.findUnique({ where: { id: run.messageId }, select: { body: true, data: true, rootMessageId: true, botDepth: true } }) : null;
  const runTitle = text(runCard?.body) ?? text(detail.taskTitle) ?? "the run";
  const event = row.event === "question" ? "question" : "permission";
  const tier = text(detail.tier);
  // The agent that asks (GitHub Copilot, Claude Code…), as the run settled it (node/settings.ts).
  const engine = text(record(record(run.settings).resolved).agent) ?? text(record(record(run.settings).requested).agent);
  const { message } = await postMessage(prisma, {
    roomId: run.roomId,
    userId: run.userId,
    authorKind: "node",
    authorNodeId: run.nodeId,
    kind: "approval",
    body: truncateText(`${event === "question" ? "The run asks" : "The run asks to"} (${runTitle}): ${row.title}`, 600),
    data: {
      type: RUN_DECISION_CARD,
      status: "pending",
      decisionId: row.id,
      jobId,
      runTitle,
      event,
      title: row.title,
      command: text(detail.command),
      cwd: row.cwd,
      options: strings(detail.options),
      allowCustom: detail.allowCustom === true,
      recommended: text(detail.recommended),
      // The agent itself marked `recommended` (not Ensemble's fallback, the first option): Ensemble picks it when nobody answers in time.
      recommendedByAgent: row.recommendedByAgent === true,
      answer: null,
      decision: null,
      answeredAt: null,
      answeredBy: null,
      // Beyond C3's shape: which computer asks, whether an allow is confirmed first, and whether only that computer may answer it.
      computer: text(detail.deviceName),
      agent: engine && isCodeEngine(engine) ? ENGINE_LABELS[engine] : null,
      confirm: detail.confirm === true,
      computerOnly: tier === "run_branch_push" || tier === "high_risk",
      private: record(runCard?.data).private === true,
      // The step waits for this answer, as for its other cards.
      ...(run.planId && run.planStep ? { plan: { id: run.planId, step: run.planStep } } : {}),
    },
    visibleTo: [run.userId],
    rootMessageId: runCard?.rootMessageId ?? null,
    ...(runCard ? { botDepth: runCard.botDepth } : {}),
    // Inside its plan's card, like the step's run card.
    planId: run.planId && run.planStep ? run.planId : null,
  });
  watchRunDecision(ctx, row.id);
  return message;
}

export function heldForLead(row: Pick<AgentDecision, "detail">): HeldForLead | null {
  const held = record(record(row.detail).heldForLead);
  return typeof held.nodeId === "string" && typeof held.turnId === "string" ? (held as HeldForLead) : null;
}

/**
 * A question of fact from a plan step's run goes to the plan's lead, in a turn of its own in the plan's conversation
 * (bound to the question: never merged, never stopped by a message). False when it stays the owner's: a permission,
 * what `questionRefusal` keeps for them, a run that is no plan step's, a plan that does not run, or a lead that is
 * paused or does not answer questions.
 */
async function askLead(app: FastifyInstance, row: AgentDecision): Promise<boolean> {
  const prisma = app.prisma;
  // Loaded here: the queue reaches the whole node module, which the run and decision routes that load this file must not.
  const [{ queueTurn }, { answersQuestions, questionRefusal }, { questionNote, questionOperation }, { loadPlan }, { crewRulesOf }] = await Promise.all([
    import("./queue.js"),
    import("./session-questions.js"),
    import("./question-tier.js"),
    import("./plans.js"),
    import("./crew-rules.js"),
  ]);
  if (row.source !== "ensemble" || !row.sessionId || row.event !== "question" || row.status !== "pending" || questionRefusal(row) || heldForLead(row)) return false;
  const detail = record(row.detail);
  const run = await prisma.nodeRun.findUnique({ where: { jobId: text(detail.jobId) ?? row.sessionId }, select: { userId: true, planId: true, planStep: true, nodeId: true } });
  if (!run?.planId || !run.planStep || run.userId !== row.userId) return false;
  const mission = await prisma.nodeMission.findUnique({ where: { id: run.planId }, select: { status: true, kind: true, leadNodeId: true, originRoomId: true, originPrivate: true } });
  if (!mission || mission.kind !== "plan" || !["running", "replanning", "reporting"].includes(mission.status)) return false;
  const lead = await prisma.nodeAgent.findUnique({ where: { id: mission.leadNodeId }, select: { status: true, autonomy: true } });
  if (!lead || lead.status !== "active" || !answersQuestions(lead)) return false;
  // The lead's slim question turn (node/question-tier.ts): the question and what it may quote, in a conversation of its own.
  const plan = await loadPlan(prisma, run.planId);
  const step = plan?.data.steps.find((candidate) => candidate.id === run.planStep);
  if (!plan || !step) return false;
  const room = await prisma.nodeRoom.findUnique({ where: { id: plan.message.roomId }, select: { kind: true, settings: true } });
  const note = questionNote({
    data: plan.data,
    step,
    question: { id: row.id, title: row.title, options: strings(detail.options), recommended: text(detail.recommended) },
    rules: room?.kind === "crew" ? crewRulesOf(room) : [],
  });
  const turnId = await queueTurn(app, { nodeId: mission.leadNodeId, roomId: mission.originRoomId, reason: "attention", note, private: mission.originPrivate, operationId: questionOperation(row.id) });
  if (!turnId) return false;
  const held: HeldForLead = { nodeId: mission.leadNodeId, turnId, at: new Date().toISOString() };
  // Only while nobody answered meanwhile; an answer already given needs no card either.
  await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending" }, data: { detail: { ...detail, heldForLead: held } as Prisma.InputJsonValue } });
  return true;
}

/**
 * Questions the lead left: their card goes to the owner now, with the alert it would have had. Those of a lead's turn
 * that ended (`turnId`), or, from the watchdog, any held longer than `olderThanMs` whose turn is no longer queued or
 * running. Returns the cards posted.
 */
export async function releaseHeldQuestions(app: FastifyInstance, where: { turnId: string } | { olderThanMs: number }): Promise<number> {
  const prisma = app.prisma;
  // Only questions held for a lead, oldest first: other people's waiting questions never crowd them out.
  const rows = await prisma.agentDecision.findMany({
    where: {
      source: "ensemble",
      event: "question",
      status: "pending",
      ...("turnId" in where ? { detail: { path: ["heldForLead", "turnId"], equals: where.turnId } } : { detail: { path: ["heldForLead", "turnId"], string_starts_with: "" }, requestedAt: { lt: new Date(Date.now() - where.olderThanMs) } }),
    },
    orderBy: { requestedAt: "asc" },
    take: 100,
  });
  let posted = 0;
  for (const row of rows) {
    const held = heldForLead(row);
    if (!held) continue;
    if (!("turnId" in where)) {
      const going = await prisma.nodeTurn.count({ where: { id: held.turnId, status: { in: ["queued", "running"] } } });
      if (going) continue;
    }
    const existing = await prisma.nodeMessage.findFirst({ where: { userId: row.userId, ...waiting(row.id) }, select: { id: true } });
    const card = existing ? null : await postCard(app, row);
    // It is its owner's now: no longer held for the lead (the sweep never takes it again; anyone may answer it).
    if (existing || card) {
      const { heldForLead: _held, ...detail } = record(row.detail);
      await prisma.agentDecision.updateMany({ where: { id: row.id, status: "pending" }, data: { detail: { ...detail, releasedToOwner: new Date().toISOString() } as Prisma.InputJsonValue } });
    }
    if (!card) continue;
    posted += 1;
    await prisma.notification.create({
      data: { userId: row.userId, kind: "decision", title: `Agent needs you: ${row.title}`.slice(0, 200), body: text(record(row.detail).taskTitle) ?? "", subject: `decision:${row.id}`, urgent: true, url: cardUrl(card) ?? "/needs-me" },
    });
    // It reached its owner now: a decision Ensemble may answer gets its deadline from now (workspace/ask-timers.ts).
    const { startDecideClock } = await import("../workspace/ask-timers.js");
    await startDecideClock(prisma, row.id).catch((error: unknown) => app.log.warn({ err: error, decisionId: row.id }, "could not start a released question's timer"));
  }
  return posted;
}

/** Every waiting card of a decision says how it ended. `by`: who answered, when the caller knows. */
export async function settleRunDecisionCards(ctx: RunDecisionContext, row: AgentDecision, by?: AnsweredBy): Promise<number> {
  if (row.status === "pending") return 0;
  const cards = await ctx.prisma.nodeMessage.findMany({ where: { userId: row.userId, ...waiting(row.id) } });
  let changed = 0;
  for (const card of cards) {
    if (record(card.data).status !== "pending") continue;
    if (await updateMessageDataIf(ctx.prisma, card, { data: { path: ["status"], equals: "pending" } }, cardState(row, by))) changed += 1;
  }
  return changed;
}

/** Resolves when the decision bus says this decision changed, or after `ms`. */
function changed(id: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      decisionBus.off(id, done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref?.();
    decisionBus.once(id, done);
  });
}

const watching = new Set<string>();

/**
 * Follows a waiting decision in this process until it leaves pending (an answer from anywhere, its
 * expiry, its run's end), then its cards say so. A restart picks the waiting ones up again
 * (`recoverRunDecisions`).
 */
export function watchRunDecision(ctx: RunDecisionContext, id: string): void {
  if (watching.has(id)) return;
  watching.add(id);
  void (async () => {
    try {
      for (;;) {
        const row = await ctx.prisma.agentDecision.findUnique({ where: { id } });
        if (!row) return;
        if (row.status !== "pending") {
          await settleRunDecisionCards(ctx, row);
          return;
        }
        const left = row.expiresAt.getTime() - Date.now();
        if (left <= 0) {
          // Nobody answered in time: it closes, as the computer's own wait would close it.
          if ((await ctx.prisma.agentDecision.updateMany({ where: { id, status: "pending" }, data: { status: "expired" } })).count) decisionBus.emit(id);
          continue;
        }
        await changed(id, Math.min(left + 50, RECHECK_MS));
      }
    } catch (error) {
      ctx.log?.warn({ err: error, decisionId: id }, "could not follow a run's question in the chat");
    } finally {
      watching.delete(id);
    }
  })();
}

/** A node run ended: its requests close with it (as the database closes them) and their cards say so. */
export async function closeRunDecisions(ctx: RunDecisionContext, jobId: string): Promise<number> {
  const cards = await ctx.prisma.nodeMessage.findMany({ where: { kind: "approval", AND: [{ data: { path: ["type"], equals: RUN_DECISION_CARD } }, { data: { path: ["jobId"], equals: jobId } }, { data: { path: ["status"], equals: "pending" } }] } });
  if (!cards.length) return 0;
  await closeEndedWork(ctx.prisma, [jobId]);
  let closed = 0;
  for (const card of cards) {
    const decisionId = text(record(card.data).decisionId);
    const row = decisionId ? await ctx.prisma.agentDecision.findUnique({ where: { id: decisionId } }) : null;
    if (row && row.status !== "pending") {
      decisionBus.emit(row.id);
      closed += await settleRunDecisionCards(ctx, row);
      continue;
    }
    // Its decision is gone, or the run's end did not close it: the card closes with the run anyway.
    if (await updateMessageDataIf(ctx.prisma, card, { data: { path: ["status"], equals: "pending" } }, { status: "closed", answeredAt: null, answeredBy: null })) closed += 1;
  }
  return closed;
}

/** After a restart: follow the cards still waiting again, and close the ones whose decision ended meanwhile. */
export async function recoverRunDecisions(ctx: RunDecisionContext): Promise<void> {
  const cards = await ctx.prisma.nodeMessage.findMany({
    where: { kind: "approval", AND: [{ data: { path: ["type"], equals: RUN_DECISION_CARD } }, { data: { path: ["status"], equals: "pending" } }] },
    select: { data: true },
    take: 500,
  });
  for (const card of cards) {
    const decisionId = text(record(card.data).decisionId);
    if (decisionId) watchRunDecision(ctx, decisionId);
  }
}
