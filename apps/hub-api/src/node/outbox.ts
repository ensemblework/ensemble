/**
 * The mission outbox (ensemble-node docs/design B4, plan §9.1): effects of committed mission changes,
 * delivered at least once. A delivery is applied once by its consumer: a turn carries the effect's
 * operation id under a unique constraint, so a redelivered row finds that turn and adds nothing; a card
 * carries it as its client id.
 *
 * Kinds: turn (a step's attempt starts: straight to a coding agent, or a turn of its node), report (the
 * lead's report turn), replan (the lead's re-plan turn for stuck steps), unblock (the lead's turn for a
 * step that ended stuck while others still work, node/escalation.ts), decide (the owner's card for a stuck
 * step), expire_cards, and wake (an agent run ended: its node's turn, written with the run's
 * reportedAt so the end is taken once).
 *
 * A change kicks the dispatcher right after its commit; a sweep every few seconds picks up rows a
 * crash or a failed delivery left, so a restart resumes coordination from committed state.
 */
import type { FastifyInstance } from "fastify";
import type { NodeOutbox } from "@prisma/client";
import { enqueueTurn, inBackground, type TurnRequest } from "./queue.js";
import { endPlan, finishStep, loadPlan, missionEnded, onMissionEffects, PLAN_DECISION_CARD, replanNote, replanSkipped, reportNote, stepNote, type PlanData, type PlanStep } from "./plans.js";
import { postMessage, updateMessageData } from "./store.js";
import { loginCardClosed } from "./logins.js";
import { closeComputerQuestion } from "./device-tool-decisions.js";
import type { AttemptReason, Stuck } from "./missions-core.js";
import { dispatchStep, packetWho, stepPacket } from "./dispatch.js";
import { helperRoomOf } from "./helpers.js";
import { UNBLOCK_REASON, unblockNote } from "./escalation.js";
import { parseReport } from "./report.js";

const CLAIM_MS = 60_000;
const SWEEP_MS = Number(process.env.ENSEMBLE_NODE_OUTBOX_SWEEP_MS ?? 5_000) || 5_000;
const BACKOFF_MS = [2_000, 10_000, 30_000, 120_000, 600_000];

let running = false;
let again = false;
let timer: ReturnType<typeof setInterval> | null = null;

/** Delivers due rows now (and again if more arrived meanwhile). */
export async function dispatchOutbox(app: FastifyInstance): Promise<number> {
  if (running) {
    again = true;
    return 0;
  }
  running = true;
  let delivered = 0;
  try {
    do {
      again = false;
      const now = new Date();
      const rows = await app.prisma.nodeOutbox.findMany({
        where: { deliveredAt: null, availableAt: { lte: now }, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      for (const row of rows) {
        const claimed = await app.prisma.nodeOutbox.updateMany({
          where: { id: row.id, deliveredAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date() } }] },
          data: { claimedUntil: new Date(Date.now() + CLAIM_MS), attempts: { increment: 1 } },
        });
        if (claimed.count !== 1) continue;
        try {
          await deliver(app, row);
          await app.prisma.nodeOutbox.update({ where: { id: row.id }, data: { deliveredAt: new Date(), claimedUntil: null, error: null } });
          delivered += 1;
        } catch (error) {
          app.log.error({ err: error, operationId: row.operationId }, "Node outbox delivery failed");
          const wait = BACKOFF_MS[Math.min(row.attempts, BACKOFF_MS.length - 1)]!;
          await app.prisma.nodeOutbox
            .update({ where: { id: row.id }, data: { claimedUntil: null, availableAt: new Date(Date.now() + wait), error: error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500) } })
            .catch(() => undefined);
        }
      }
      if (rows.length === 50) again = true;
    } while (again);
  } finally {
    running = false;
  }
  return delivered;
}

async function deliver(app: FastifyInstance, row: NodeOutbox): Promise<void> {
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  if (row.kind === "wake") return deliverWake(app, row, payload);
  const planId = row.missionId;
  if (!planId) return;
  const plan = await loadPlan(app.prisma, planId);
  if (!plan) return;
  if (row.kind === "turn") return deliverTurn(app, row, plan.data, plan.message.roomId, payload);
  if (row.kind === "report") return deliverReport(app, row, plan.data, payload);
  if (row.kind === "replan") return deliverReplan(app, row, plan.data);
  if (row.kind === "unblock") return deliverUnblock(app, row, plan.data, payload);
  if (row.kind === "decide") return deliverDecide(app, row, plan.data, payload);
  if (row.kind === "expire_cards") await expireCards(app, planId, Array.isArray(payload.steps) ? (payload.steps as string[]) : null, String(payload.why ?? "Its work ended."));
}

/**
 * An agent run ended and its node is told (node/runs.ts writes this row with the run's reportedAt, in one
 * transaction). The turn carries the row's operation id, so a redelivery adds nothing. A node that is
 * paused or gone cannot take it: a plan step it was for ends with what the run reported.
 */
async function deliverWake(app: FastifyInstance, row: NodeOutbox, payload: Record<string, unknown>): Promise<void> {
  const request = payload.request as TurnRequest | undefined;
  if (!request?.nodeId || !request.roomId) return;
  const queued = await enqueueTurn(app, { ...request, operationId: row.operationId });
  if (queued || !request.planId || !request.planStep) return;
  const report = parseReport(payload.report);
  const ended = String(payload.status ?? "succeeded");
  await finishStep(
    app,
    request.planId,
    request.planStep,
    report ? { status: "done", result: report.summary, report } : { status: ended === "succeeded" ? "done" : "stopped", result: String(payload.summary ?? `The run ${ended}.`) },
  );
}

async function deliverTurn(app: FastifyInstance, row: NodeOutbox, data: PlanData, planRoomId: string, payload: Record<string, unknown>): Promise<void> {
  const stepId = String(payload.stepId ?? "");
  const attempt = Number(payload.attempt ?? 1);
  const reason = String(payload.reason ?? "first") as AttemptReason;
  const step = data.steps.find((candidate) => candidate.id === stepId);
  // The attempt it was for is over (stopped, ended, superseded): nothing to deliver.
  if (!step || step.status !== "working" || step.attempt !== attempt) return;
  if (data.status !== "running" && data.status !== "replanning" && data.status !== "reporting") return;
  // Work in files goes straight to a coding agent from its packet (B8); the node takes a turn otherwise.
  const dispatched = await dispatchStep(app, data, step, reason, planRoomId);
  if (dispatched?.done) return;
  // Its node's turn: the attempt's packet is stored all the same (its version, what it works from), and the update says what changed.
  const header = reason === "nudge" ? null : await nodePacket(app, data, step, reason);
  const note = dispatched
    ? `${stepNote(data, step, reason, header)}\n\nEnsemble could not hand this step straight to a coding agent: ${dispatched.why}\nDecide where it runs (node_session_start, or node_session_send to your session), or report it blocked with why.`
    : stepNote(data, step, reason, header);
  // A helper works in its own thread (node/helpers.ts), the only room it is in.
  const roomId = step.executor === "helper" ? ((await helperRoomOf(app.prisma, step.nodeId))?.id ?? planRoomId) : planRoomId;
  const queued = await enqueueTurn(app, {
    nodeId: step.nodeId,
    roomId,
    reason: "plan",
    note,
    planId: data.missionId,
    planStep: step.id,
    operationId: row.operationId,
  });
  if (!queued) await finishStep(app, data.missionId, step.id, { status: "blocked", result: `@${step.handle} is paused or gone, so it could not start.`, outcome: "blocked", attempt });
}

async function nodePacket(app: FastifyInstance, data: PlanData, step: PlanStep, reason: AttemptReason) {
  const who = await packetWho(app.prisma, data, step);
  return who ? ((await stepPacket(app.prisma, data, step, reason, who))?.header ?? null) : null;
}

async function deliverReport(app: FastifyInstance, row: NodeOutbox, data: PlanData, payload: Record<string, unknown>): Promise<void> {
  if (data.status !== "reporting") return;
  // A routine that reports nothing: its run is listed with the routine, and nobody is told.
  if (data.routine?.notify === "never") return endPlan(app, data.missionId);
  const judgement = Array.isArray(payload.judgement) ? payload.judgement.map(String) : [];
  const reported = await enqueueTurn(app, {
    nodeId: data.leadNodeId,
    roomId: data.originRoomId,
    reason: "plan",
    note: reportNote(data, judgement, typeof payload.stop === "string" ? payload.stop : undefined),
    planId: data.missionId,
    private: data.originPrivate,
    operationId: row.operationId,
  });
  if (!reported) await endPlan(app, data.missionId);
}

/** The lead's re-plan turn for stuck steps. A lead that cannot take it (paused or gone) skips the rung: its owner is asked. */
async function deliverReplan(app: FastifyInstance, row: NodeOutbox, data: PlanData): Promise<void> {
  if (data.status !== "replanning") return;
  const queued = await enqueueTurn(app, {
    nodeId: data.leadNodeId,
    roomId: data.originRoomId,
    reason: "plan",
    note: replanNote(data),
    planId: data.missionId,
    private: data.originPrivate,
    operationId: row.operationId,
  });
  if (!queued) await replanSkipped(app, data.missionId);
}

/**
 * The lead's turn for a step that ended stuck while other steps still work (missions-core.ts `settle`). It is a
 * plan's turn: never merged with a conversation, never stopped by a new message. Nothing to do once the step moved
 * on or the mission stopped running (its re-plan or report turn carries the step then). A lead that cannot take it
 * (paused or gone) leaves the step to the ladder: its owner is asked once nothing else can run.
 */
async function deliverUnblock(app: FastifyInstance, row: NodeOutbox, data: PlanData, payload: Record<string, unknown>): Promise<void> {
  const stepId = String(payload.stepId ?? "");
  const attempt = Number(payload.attempt ?? 0);
  const step = data.steps.find((candidate) => candidate.id === stepId);
  const last = step?.attempts.at(-1);
  if (!step || !last || last.n !== attempt || last.decision || step.supersededBy || data.status !== "running") return;
  await enqueueTurn(app, {
    nodeId: data.leadNodeId,
    roomId: data.originRoomId,
    reason: UNBLOCK_REASON,
    note: unblockNote(data, [step.id]),
    planId: data.missionId,
    private: data.originPrivate,
    operationId: row.operationId,
  });
}

/** What the owner's card for a stuck step asks, and what each answer does. */
export function decisionQuestion(data: PlanData, step: PlanStep, why: Stuck): { question: string; approve: string; discard: string } {
  const last = step.attempts.at(-1);
  const result = (step.result ?? last?.summary ?? "").replace(/\s+/g, " ").trim();
  const said = result ? ` ${result.length > 300 ? `${result.slice(0, 299)}…` : result}` : "";
  if (why === "conflict") {
    const conflict = last?.conflicts?.[0];
    const what = conflict ? `${conflict.label ?? conflict.ref} changed (${conflict.was.slice(0, 12)} is now ${conflict.now.slice(0, 12)})` : "What it worked from changed";
    return { question: `@${step.handle}'s step in @${data.leadHandle}'s plan: ${what} after it worked from it. Redo it with the new version, or keep its result as it is?`, approve: "Redo with the new version", discard: "Keep the result" };
  }
  const how = why === "same_error" ? "keeps failing the same way" : step.outcome === "fail" ? "failed its checks again" : "is stuck";
  return {
    question: `@${step.handle}'s step in @${data.leadHandle}'s plan ${how}.${said}${last?.ownerDecision ? ` It needs you to decide: ${last.ownerDecision}` : ""} Try it again, or finish the plan without it?`,
    approve: "Try again",
    discard: "Finish without it",
  };
}

/**
 * The last rung of the ladder: a card for the owner in the conversation the plan came from, with the one
 * decision the stuck step needs. One press settles it (node/approvals.ts, plans.ts answerPlanDecision).
 */
async function deliverDecide(app: FastifyInstance, row: NodeOutbox, data: PlanData, payload: Record<string, unknown>): Promise<void> {
  const stepId = String(payload.stepId ?? "");
  const attempt = Number(payload.attempt ?? 0);
  const step = data.steps.find((candidate) => candidate.id === stepId);
  const last = step?.attempts.at(-1);
  if (!step || !last || last.n !== attempt || last.decision || step.supersededBy || missionEnded(data.status)) return;
  const mission = await app.prisma.nodeMission.findUnique({ where: { id: data.missionId }, select: { userId: true } });
  if (!mission) return;
  const why: Stuck = payload.why === "conflict" || payload.why === "same_error" ? payload.why : "stuck";
  const asked = decisionQuestion(data, step, why);
  await postMessage(app.prisma, {
    roomId: data.originRoomId,
    userId: mission.userId,
    authorKind: "node",
    authorNodeId: data.leadNodeId,
    kind: "approval",
    body: asked.question,
    data: {
      type: PLAN_DECISION_CARD,
      status: "pending",
      plan: { id: data.missionId, step: step.id },
      attempt,
      why,
      question: asked.question,
      approveLabel: asked.approve,
      discardLabel: asked.discard,
      calls: [{ callId: `${step.id}:${attempt}`, name: "node_plan_decision", summary: `${asked.approve} or ${asked.discard.toLowerCase()}` }],
    },
    visibleTo: [mission.userId],
    clientId: row.operationId,
  });
}

/** Cards of ended work still waiting on the owner close: an answer now would act for work that is over. */
export async function expireCards(app: FastifyInstance, planId: string, steps: string[] | null, why: string): Promise<number> {
  const cards = await app.prisma.nodeMessage.findMany({
    where: { kind: "approval", AND: [{ data: { path: ["plan", "id"], equals: planId } }, { data: { path: ["status"], equals: "pending" } }] },
  });
  let expired = 0;
  for (const card of cards) {
    const step = (card.data as { plan?: { step?: unknown } }).plan?.step;
    if (steps && !(typeof step === "string" && steps.includes(step))) continue;
    // A step's current attempt may still use a card made for it after this ended attempt; only cards from before the end close.
    if (steps && typeof step === "string") {
      const row = await app.prisma.nodeStep.findUnique({ where: { missionId_id: { missionId: planId, id: step } }, select: { status: true, startedAt: true } });
      if (row && (row.status === "working" || row.status === "waiting") && !(row.startedAt && card.createdAt < row.startedAt)) continue;
    }
    const closed = await updateMessageData(app.prisma, card, { status: "expired", expiredReason: why });
    // A sign-in card's computer frees its tab (node/logins.ts); a computer card's question closes with it.
    if ((card.data as { type?: unknown }).type === "login") void loginCardClosed(app, closed).catch(() => undefined);
    await closeComputerQuestion(app, closed);
    expired += 1;
  }
  return expired;
}

/** Runs the dispatcher in the background after a commit (tests and shutdown wait for it). */
export function kickOutbox(app: FastifyInstance): void {
  inBackground(app, () => dispatchOutbox(app));
}

/** Starts delivering: right after each change, and in a sweep for rows a restart or a failure left. */
export function startOutbox(app: FastifyInstance): void {
  onMissionEffects(kickOutbox);
  if (timer) return;
  timer = setInterval(() => void dispatchOutbox(app).catch((error: unknown) => app.log.error({ err: error }, "Node outbox sweep failed")), SWEEP_MS);
  timer.unref?.();
  kickOutbox(app);
}

export function stopOutbox(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Registers delivery without the sweep (tests drive the dispatcher themselves). */
export function registerOutbox(): void {
  onMissionEffects(kickOutbox);
}
