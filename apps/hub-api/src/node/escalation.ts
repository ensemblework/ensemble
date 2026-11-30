/**
 * The lead's unblock turn (docs/35 §6.2, F1: nothing stalls silently). A step that ends blocked, or failed
 * beyond the automatic repair, while other steps of its plan still work wakes its lead at once, once per
 * attempt (missions-core.ts `settle` writes an `unblock` effect; node/outbox.ts queues the turn). The lead
 * retries, replaces or reassigns the step, or asks its owner the one question only they can answer; what it
 * writes otherwise goes on the plan card as a note (node/budget.ts). A turn chain takes its steps when it
 * starts (`beginUnblockTurn`) and gives them back when it ends (`endUnblockTurn`, from node/queue.ts): the
 * ladder waits for it meanwhile. An unblock turn that ran is one of the lead's turns for that step and the steps that
 * replaced it (`escalation.unblockTurns`): a step it leaves is tried once more by Ensemble (missions-core.ts `tryAgain`)
 * while the lead has a turn left for it, and a replacement or retry stuck again gets the lead's next turn until they
 * are spent; then its owner's card, once nothing else can run.
 */
import type { FastifyInstance } from "fastify";
import { truncateText } from "../lib/text.js";
import { NO_REPLY } from "./reply.js";
import { mutateMission, type PlanData, type PlanStep } from "./plans.js";
import { beginUnblock, endUnblock, lastAttempt, openConflicts } from "./missions-core.js";

/** `node_turns.reason` of the lead's unblock turn: a plan's bookkeeping, never merged with another kind of turn. */
export const UNBLOCK_REASON = "unblock";

const oneLine = (text: string | null | undefined, max: number) => truncateText((text ?? "").replace(/\s+/g, " ").trim(), max);

function stepLine(step: PlanStep): string {
  const outcome = step.outcome !== "unknown" && step.outcome !== step.status ? `, ${step.outcome}` : "";
  return `- step ${step.id}: @${step.handle} (${step.kind}, ${step.status}${outcome}): ${oneLine(step.result ?? step.progress ?? "no report", 800) || "no report"}`;
}

function whyLines(step: PlanStep): string[] {
  const last = step.attempts.at(-1);
  if (!last) return [];
  const lines: string[] = [];
  for (const conflict of openConflicts(step)) lines.push(`  What it worked from changed: ${conflict.label ?? conflict.ref} was ${conflict.was.slice(0, 12)}, is now ${conflict.now.slice(0, 12)}.`);
  if (last.escalation?.why === "same_error") lines.push("  It failed the same way as other steps of this plan.");
  if (last.judgement) lines.push(`  ${last.judgement}`);
  for (const check of (last.checks ?? []).slice(0, 8)) lines.push(`  - ${check.verdict.toUpperCase()} ${check.name}${check.detail ? `: ${oneLine(check.detail, 300)}` : ""}`);
  if (last.remaining?.length) lines.push(`  Left to do: ${last.remaining.map((item) => oneLine(item, 200)).join("; ")}`);
  if (last.ownerDecision) lines.push(`  It says your owner must decide: ${oneLine(last.ownerDecision, 300)}`);
  return lines;
}

/** What the lead is told in its unblock turn: the stuck steps with why, what still works, and what it may do. */
export function unblockNote(data: PlanData, stepIds: readonly string[]): string {
  const stuck = data.steps.filter((step) => stepIds.includes(step.id));
  const going = data.steps.filter((step) => !stepIds.includes(step.id) && !step.supersededBy && (step.status === "working" || step.status === "waiting"));
  return [
    `${stuck.length === 1 ? "A step" : "Steps"} of your plan ended stuck while other steps still work (@${data.leadHandle}'s plan, revision ${data.revision}):`,
    ...stuck.flatMap((step) => [stepLine(step), ...whyLines(step)]),
    "",
    "Still going:",
    ...(going.length ? going.map((step) => `- @${step.handle} (${step.kind}, ${step.status}${step.held ? ", held" : ""})${step.progress ? `: ${oneLine(step.progress, 200)}` : ""}`) : ["- (nothing else)"]),
    "",
    `For each stuck step, choose one now:`,
    "- Try it again, or give it to someone else: node_plan_revise with a step that has replaces (the stuck step's id): the same member to try again, another member, agent or model, or a brief that fixes what went wrong.",
    `- Stuck on another member's part (their files or their step): add a step for that member that fixes it, and try the stuck step again after it (a step with replaces: the stuck step's id, the same member, after: [the fix]). The stuck step stays its member's.`,
    "- A conflict: node_plan_revise resolve [{step, how: forward}] redoes it with the new version; how: keep accepts its result as it is.",
    "- Only your owner can decide it (a sign-in, money, a secret, a matter of taste, something that cannot be undone): ask them that one question in your reply, in a line or two, ending with a question mark. Answer anything else yourself, from their words, the plan or a sensible default.",
    "- Leave it: the rest goes on, and Ensemble tries it once more as it is, telling its member why it was stuck (unless its report says only your owner can unblock it); if that is stuck too you hear of it again, and then your owner gets a card.",
    `Your reply reaches your owner only when it asks them that question; anything else becomes one line on the plan card. With nothing to add, reply exactly ${NO_REPLY}.`,
  ].join("\n");
}

/**
 * The unblock turn starts: it takes the stuck steps waiting for one (or those its own chain took before it was
 * resumed or tried again). Null when there are none (the steps moved on, or the mission no longer runs: its
 * re-plan or report turn carries them).
 */
export async function beginUnblockTurn(app: FastifyInstance, planId: string, chain: string): Promise<{ note: string; steps: string[] } | null> {
  let taken: string[] = [];
  const result = await mutateMission(
    { prisma: app.prisma, app },
    planId,
    (draft) => {
      taken = beginUnblock(draft, chain, new Date().toISOString());
      return taken.length ? undefined : false;
    },
    { settle: false },
  );
  if (!result || !taken.length) return null;
  return { note: unblockNote(result.data, taken), steps: taken };
}

/** The unblock turn chain ended, however: the ladder takes the next rung for what it left. */
export async function endUnblockTurn(app: FastifyInstance, planId: string, chain: string): Promise<void> {
  await mutateMission({ prisma: app.prisma, app }, planId, (draft) => (endUnblock(draft, chain, new Date().toISOString()) ? undefined : false));
}

/**
 * The watchdog's guard: an unblock turn chain that took steps and never said it ended (its process died with no
 * resume) and has no turn queued or running any more. Its steps are given back, so the ladder goes on.
 */
export async function overdueUnblocks(app: FastifyInstance, mission: { id: string; steps: ReadonlyArray<{ attempts: unknown }> }, minutes: number, now: number): Promise<number> {
  const chains = new Set<string>();
  for (const step of mission.steps) {
    const last = lastAttempt({ attempts: Array.isArray(step.attempts) ? (step.attempts as never[]) : [] });
    const escalation = last?.escalation;
    if (!escalation?.unblockTurn || escalation.unblockEnded) continue;
    if (now - Date.parse(escalation.unblockStarted ?? escalation.unblock ?? new Date(now).toISOString()) < minutes * 60_000) continue;
    chains.add(escalation.unblockTurn);
  }
  if (!chains.size) return 0;
  const going = await app.prisma.nodeTurn.count({ where: { planId: mission.id, planStep: null, reason: UNBLOCK_REASON, status: { in: ["queued", "running"] } } });
  if (going) return 0;
  for (const chain of chains) await endUnblockTurn(app, mission.id, chain);
  return chains.size;
}
