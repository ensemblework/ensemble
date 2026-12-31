/**
 * A conversation's work as a tree for the chat list and the work panel (ORCA's sidebar, Ensemble's
 * Agents tab): my plans with their steps, my agent sessions outside a plan, and the questions waiting
 * for me. Built only from messages already loaded; it asks the server for nothing.
 */
import { waitsOnOwner } from "./checkpoints";
import { cardRunSettings } from "./work-log";
import { isWorkCard, missionView, planProgress, stepBadges } from "./plan";
import { sessionStatus } from "./session";
import { runEnded } from "./work-log";
import type { Message, PlanData, PlanStep } from "./types";

/** How a row reads at a glance: a spinner, a "needs you" dot, a tick, a cross or a quiet circle. */
export type WorkState = "working" | "needs-you" | "waiting" | "done" | "failed" | "stopped";

export type WorkStepRow = {
  id: string;
  nodeId: string;
  handle: string;
  title: string;
  state: WorkState;
  label: string;
  /** The coding agent the step's session uses ("copilot-cli"), when it runs in one. */
  agent: string | null;
  /** The step's newest run card, which the panel opens; null before its run starts. */
  runMessageId: string | null;
};

export type WorkPlanRow = {
  kind: "plan" | "work";
  id: string;
  messageId: string;
  title: string;
  done: number;
  total: number;
  state: WorkState;
  label: string;
  live: boolean;
  steps: WorkStepRow[];
  /** A routine's run: its card is not in the timeline (`planId` is the routine's id). */
  routineId: string | null;
};

export type WorkSessionRow = { id: string; messageId: string; nodeId: string | null; title: string; state: WorkState; label: string; agent: string | null; queued: number };

export type RoomWork = { plans: WorkPlanRow[]; sessions: WorkSessionRow[]; asks: string[] };

export const EMPTY_WORK: RoomWork = { plans: [], sessions: [], asks: [] };

const line = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const sentence = (text: string | null | undefined) => line(text).split(/(?<=[.!?])\s/)[0] ?? "";
const LIVE_RUN: ReadonlySet<string> = new Set(["running", "claimed", "waiting_approval", "stopping"]);
/** Owner cards that show something rather than ask: they stay cards in the chat, never in the questions strip. */
export const SHOWN: ReadonlySet<string> = new Set(["live", "device_code"]);

/** Whether a card is a waiting question, as Ensemble's Needs me counts it: in full in the chat, and in the strip above the composer (not a live view). */
export const isAsk = (message: Pick<Message, "kind" | "data">): boolean => message.kind === "approval" && waitsOnOwner(message.data) && !SHOWN.has(String(message.data?.type));

/** A run card's state: live, waiting on me, or how it ended. */
export function runState(status: string | null | undefined, asking = false): WorkState {
  const value = status ?? "";
  if (asking || value === "waiting_approval") return "needs-you";
  if (value === "failed" || value === "errored") return "failed";
  if (value === "cancelled" || value === "stopped") return "stopped";
  if (runEnded(value)) return "done";
  // Queued, starting and stopping stay still, as in Ensemble: only a run at work reads as working.
  if (value === "queued" || value === "claimed" || value === "stopping") return "waiting";
  return "working";
}

/** A step's state from its status and outcome, and whether one of its questions waits for me. */
export function stepState(step: PlanStep, steps: readonly PlanStep[], asking: boolean): { state: WorkState; label: string } {
  const badges = stepBadges(step, steps);
  if (asking) return { state: "needs-you", label: "Needs you" };
  if (step.status === "working") return { state: "working", label: step.progress ? line(step.progress) : badges.status.label };
  if (badges.held) return { state: "waiting", label: badges.status.label };
  if (step.status === "done") return badges.outcome?.tone === "danger" || badges.outcome?.tone === "warn" ? { state: "failed", label: badges.outcome.label } : { state: "done", label: badges.outcome?.label ?? "Done" };
  if (step.status === "blocked") return { state: "failed", label: badges.status.label };
  if (step.status === "stopped" || step.status === "skipped") return { state: "stopped", label: badges.status.label };
  return { state: "waiting", label: badges.status.label };
}

/**
 * The tree for one conversation. `ownerOf` names the account a node belongs to: only my own nodes' plans
 * and sessions are mine to follow. A plan's steps keep their order; plans and sessions are newest first.
 * Live plans show; an ended one shows only while nothing else is going on, so its result stays in view.
 * `keep` drops a card the node's permission mode already answered, so it does not read as waiting.
 */
export function roomWork(messages: readonly Message[], meId: string, ownerOf: (nodeId: string | null) => string | null | undefined, keep: (message: Message) => boolean = () => true): RoomWork {
  // A live session or a device code is shown, not asked: it stays a card in the chat.
  const asks = messages.filter((row) => isAsk(row) && keep(row)).sort((a, b) => a.seq - b.seq);
  const askingJobs = new Set(asks.map((row) => (typeof row.data?.jobId === "string" ? row.data.jobId : null)).filter(Boolean));
  const askingSteps = new Set(asks.map((row) => (typeof row.data?.plan?.step === "string" && typeof row.data?.plan?.id === "string" ? `${row.data.plan.id}:${row.data.plan.step}` : null)).filter(Boolean));
  const runsByStep = new Map<string, Message>();
  for (const row of messages) {
    if (row.kind !== "run" || typeof row.data?.plan?.id !== "string" || typeof row.data?.plan?.step !== "string") continue;
    const key = `${row.data.plan.id}:${row.data.plan.step}`;
    const known = runsByStep.get(key);
    if (!known || known.seq < row.seq) runsByStep.set(key, row);
  }
  const plans: Array<WorkPlanRow & { seq: number }> = [];
  const sessions = new Map<string, Message[]>();
  for (const message of messages) {
    if (message.kind === "plan" && message.authorAccountId === meId) {
      const plan = message.data as PlanData;
      if (!Array.isArray(plan?.steps)) continue;
      const mission = missionView(plan.status);
      const work = isWorkCard(plan);
      const progress = planProgress(plan);
      const opening = message.body && message.body !== "Plan" && message.body !== "Work" ? sentence(message.body) : "";
      const steps = plan.steps.map((step): WorkStepRow => {
        const key = `${message.id}:${step.id}`;
        const run = runsByStep.get(key) ?? null;
        const asking = askingSteps.has(key) || Boolean(run && typeof run.data?.jobId === "string" && askingJobs.has(run.data.jobId));
        const { state, label } = stepState(step, plan.steps, asking);
        const agent = step.run?.agent ?? (run ? cardRunSettings(run.data).engine : null) ?? null;
        return { id: step.id, nodeId: step.nodeId, handle: step.handle, title: line(step.brief) || `Step ${step.id}`, state, label, agent, runMessageId: run?.id ?? null };
      });
      const asking = steps.some((step) => step.state === "needs-you");
      const state: WorkState = asking ? "needs-you" : mission.live ? "working" : mission.tone === "danger" ? "failed" : mission.status === "stopped" ? "stopped" : mission.tone === "warn" ? "failed" : "done";
      plans.push({
        kind: work ? "work" : "plan",
        id: message.id,
        messageId: message.id,
        seq: message.seq,
        title: line(plan.goal) || (work ? sentence(plan.steps[0]?.brief) : opening) || `Plan by @${plan.leadHandle}`,
        done: progress.done,
        total: progress.total,
        state,
        label: asking ? "Needs you" : mission.label,
        live: mission.live,
        steps,
        routineId: typeof plan.routine?.id === "string" ? plan.routine.id : message.planId && message.planId !== message.id ? message.planId : null,
      });
    } else if (message.kind === "run" && !message.planId && ownerOf(message.authorNodeId) === meId && typeof message.data?.quiet !== "string") {
      const key = typeof message.data?.session?.id === "string" ? message.data.session.id : typeof message.data?.jobId === "string" ? message.data.jobId : message.id;
      sessions.set(key, [...(sessions.get(key) ?? []), message]);
    }
  }
  const sessionRows: Array<WorkSessionRow & { seq: number }> = [];
  for (const [key, cards] of sessions) {
    const newest = [...cards].sort((a, b) => b.seq - a.seq);
    const current = newest.find((card) => LIVE_RUN.has(String(card.data?.status))) ?? newest[0]!;
    const status = String(current.data?.status ?? "queued");
    if (runEnded(status)) continue;
    const asking = typeof current.data?.jobId === "string" && askingJobs.has(current.data.jobId);
    const queued = Array.isArray(current.data?.session?.queue) ? current.data.session.queue.length : cards.filter((card) => card.data?.status === "queued").length;
    const state = runState(status, asking);
    const nodeId = typeof current.data?.session?.nodeId === "string" ? current.data.session.nodeId : current.authorNodeId;
    sessionRows.push({ id: key, messageId: current.id, seq: newest[0]!.seq, nodeId, title: line(current.body) || "Agent run", state, label: state === "needs-you" ? "Needs you" : sessionStatus(status).label, agent: cardRunSettings(current.data).engine, queued: status === "queued" ? 0 : queued });
  }
  const live = plans.filter((plan) => plan.live);
  const shown = live.length || sessionRows.length ? live : plans.sort((a, b) => b.seq - a.seq).slice(0, 1);
  const strip = <T extends { seq: number }>({ seq: _seq, ...row }: T) => row;
  return {
    plans: shown.sort((a, b) => b.seq - a.seq).map(strip),
    sessions: sessionRows.sort((a, b) => b.seq - a.seq).map(strip),
    asks: asks.map((row) => row.id),
  };
}

/** How many things in the tree are going on, and how many wait for me: the work button's count. */
export function workCounts(work: RoomWork): { live: number; asks: number } {
  const live = work.plans.filter((plan) => plan.live).length + work.sessions.length;
  return { live, asks: work.asks.length };
}
