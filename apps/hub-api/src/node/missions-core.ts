/**
 * The pure decision core of missions (ensemble-node docs/design build blocks B1, B2, B4; docs/35 §6.2):
 * given a mission and its steps, what starts, what is held, what is repaired, how a stuck step climbs the
 * escalation ladder (its lead at once, with an unblock turn while other steps still work, or a re-plan turn
 * once nothing else can run, a bounded number of times along the steps that replaced it; then one card for
 * its owner), which results the lead has not seen yet, and when
 * the lead reports. Before any owner card a stuck step is tried once more by Ensemble itself: at once when its
 * worker never reported (no words, a turn that failed, no progress), without a turn of its lead; else when its
 * lead's turn left it as it was and the lead still has a turn for it if that try is stuck too. No database and no clock: callers pass `now` and apply the
 * effects. Every rule here is tested in missions-core.test.ts without a database.
 */
import { candidateKey, CHECKING_KINDS, failureSignature, normalise, verdictOf, type Candidate, type Check, type Provenance, type StepOutcome, type StepReport } from "./report.js";

export type StepStatus = "waiting" | "working" | "done" | "blocked" | "skipped" | "stopped";
/** replanning: the lead's re-plan turn for stuck steps; the mission goes on (running) when it ends. */
export type MissionStatus = "draft" | "running" | "replanning" | "reporting" | "succeeded" | "partially_completed" | "failed" | "stopped";
/**
 * first; repair (a check of it failed); retest (the work it checks was repaired or redone); nudge (asked
 * once to report); amend (what it works from changed: a new packet version); retry (its owner said try again).
 */
export type AttemptReason = "first" | "repair" | "retest" | "nudge" | "amend" | "retry";

/** An artifact whose hash changed after an attempt's packet named it: the attempt is not accepted until it is resolved. */
export type Conflict = { ref: string; label?: string; was: string; now: string; at: string };

/**
 * How a stuck or conflicted attempt was settled, and by whom: its lead in a re-plan, its owner on the card, or Ensemble
 * itself (`auto`), once along a step: `restart` when its worker never reported, `retry` when its lead's turn left it.
 */
export type Decision = { by: "lead" | "owner" | "ensemble"; how: "retry" | "finish_without" | "forward" | "keep" | "replaced"; at: string; note?: string; auto?: "restart" | "retry" };

/** An attempt that ended blocked only because its worker never reported: no words, a turn that failed, no progress. */
export type Infra = "no_report" | "turn_failed" | "no_progress";

/** Why a step climbs the ladder: it cannot go on, a conflict holds its acceptance, or its failure keeps repeating. */
export type Stuck = "stuck" | "conflict" | "same_error";

export type Attempt = {
  n: number;
  reason: AttemptReason;
  outcome: StepOutcome;
  summary: string | null;
  checks?: Check[];
  candidate?: Candidate;
  /** A failed verification's signature (report.ts failureSignature). */
  signature?: string | null;
  /** For a repair: the verification whose failure it answers. */
  forVerify?: string;
  /** On a failed verification: what happened next. scheduled: a repair started; judgement: the lead decides; owner: the owner is asked. */
  repair?: "scheduled" | "judgement" | "owner";
  /** On a finished repair, amendment or retry: whether its checks were scheduled again, or the repair changed nothing. */
  retest?: "scheduled" | "no_progress";
  /** amend: a retest its owner's change caused (the work it checks was redone with it): not counted against `Rules.maxChecks`. */
  cause?: "amend";
  /** A verify's or review's attempt: the work it checked (its `verifies` when it started); a replacement build is new work. */
  work?: string;
  /** Why this attempt needs judgement, in words for its lead. */
  judgement?: string;
  /** From its report: what is left, the one decision only the owner can make, and who did it. */
  remaining?: string[];
  ownerDecision?: string;
  provenance?: Provenance;
  /** When its result was recorded: a second result for the same attempt is refused. */
  reportedAt?: string | null;
  /** The lead's turn that carried this result, and when: the lead's seen list. */
  deliveredTo?: string | null;
  deliveredAt?: string | null;
  /** The task packet this attempt was given (node/packet.ts). */
  packet?: { version: number; hash: string };
  /** Artifacts that changed after its packet named them. */
  conflicts?: Conflict[];
  /**
   * How far up the ladder this attempt's failure went, and when. `unblock`: its lead was to be woken while other
   * steps worked; `unblockTurn`: the lead's turn chain that took it (its first turn's id), from `unblockStarted`
   * until `unblockEnded`. An unblock turn that ran counts as a re-plan turn.
   */
  escalation?: { replan?: string; owner?: string; why?: Stuck; unblock?: string; unblockTurn?: string; unblockStarted?: string; unblockEnded?: string };
  /** How it was settled when it was stuck or in conflict. */
  decision?: Decision;
  /** What the watchdog did when it stopped moving (node/watchdog.ts): asked its worker once, then ended it. */
  stall?: { nudge?: string; block?: string };
  /** It ended blocked only because its worker never reported (`Infra`): Ensemble starts it again once by itself. */
  infra?: Infra;
  /** Its agent runs failed as often as an attempt may (`plans.maxStepFailures`): Ensemble does not try it again by itself. */
  spent?: boolean;
  /**
   * An owner's change that reached this attempt while it worked (`amendSteps`): when; the run that carries it into the
   * attempt's coding session (`steered`, its job id); when the attempt's result took it in (`taken`); and when the step
   * started again with it because the result did not (`redone`, `redoAmended`).
   */
  amended?: { at: string; steered?: string | null; taken?: string | null; redone?: string | null };
  startedAt: string | null;
  endedAt: string | null;
};

export type StepState = {
  id: string;
  position: number;
  nodeId: string;
  handle: string;
  kind: string;
  executor: string;
  brief: string;
  after: string[];
  verifies: string | null;
  requirementIds: string[];
  /** spec: a tester's tests from the spec, as the lead marked it (node/packet.ts `specTests`). */
  tests?: "spec";
  status: StepStatus;
  outcome: StepOutcome;
  attempt: number;
  attempts: Attempt[];
  report: StepReport | null;
  result: string | null;
  progress: string | null;
  nudged: boolean;
  /**
   * Added after the plan started, by a revision: `lead` in a turn its lead took on its own (a re-plan, unblock or report
   * turn), counted against `Rules.maxAddedSteps`; `owner` in a turn its owner's message started. Absent: in the plan as made.
   */
  added?: "lead" | "owner";
  /** A re-plan replaced it with this step: it no longer counts for the plan. */
  supersededBy?: string | null;
  startedAt: string | null;
  endedAt: string | null;
};

/** `ladder`: a stuck step climbs the escalation ladder before the lead reports (plans of contract 3, not a quiet routine's). */
/** `spent`: what the mission spent so far, as observed (node/plans.ts `missionSpent`), for its budget (`Rules.budget`). */
export type MissionState = { id: string; contract: number; status: MissionStatus; reportedAt: string | null; ladder?: boolean; spent?: Spent };

/** What a mission spent: its lead's turns for it, and the Ensemble credits and tokens of its turns and agent runs. */
export type Spent = { leadTurns: number; credits: number; tokens: number };

/** A mission's ceiling on what it spends (node/heuristics.ts `plans`, a crew's `planBudget` over it). */
export type Budget = { leadTurns: number; credits: number; tokens: number };

export type Effect =
  | { kind: "turn"; stepId: string; attempt: number; reason: AttemptReason }
  /** `key`: the outbox operation it is delivered under (a resume for results the lead's turn did not carry). */
  /** `stop`: why the plan stopped before its work was done (its budget, its growth), for an honest partial report. */
  | { kind: "report"; judgement: string[]; key?: string; stop?: string }
  | { kind: "replan"; steps: string[]; judgement: string[]; key?: string }
  | { kind: "decide"; stepId: string; attempt: number; why: Stuck; key?: string }
  /** The lead's turn for a step that ended stuck while other steps still work (node/escalation.ts). */
  | { kind: "unblock"; stepId: string; attempt: number; why: Stuck }
  | { kind: "expire_cards"; steps: string[] | null; why: string };

export type Draft = { mission: MissionState; steps: StepState[]; effects: Effect[]; dirty: Set<string>; missionDirty: boolean };

/**
 * The ladder's settings (node/heuristics.ts `escalation`). `unblock`: a step stuck while others work wakes its lead
 * at once; `unblockTurns`: the lead's turns for one stuck step (unblock and re-plan turns together, counted along the
 * steps that replaced it) before its owner gets the card; `replanTurns`: that count when `unblock` is off;
 * `unblockMinutes`: how long the ladder waits for an unblock turn that started and never ended.
 */
export type Rules = {
  replanTurns: number;
  unblock?: boolean;
  unblockTurns?: number;
  unblockMinutes?: number;
  /** Checks of one kind (verify, review) of one piece of work, its replacements and fresh checks and their retests and retries included. */
  maxChecks?: number;
  /** Steps its lead adds on its own after the plan started (`StepState.added`), before a stuck step goes into the report instead of a card. */
  maxAddedSteps?: number;
  /** The mission's ceiling: past it nothing new starts and its lead reports (`overBudget`). */
  budget?: Budget;
};
export const DEFAULT_RULES: Rules = { replanTurns: 1, unblock: true, unblockTurns: 2, unblockMinutes: 30 };

/** The lead's turns for one stuck step and the steps that replaced it, before its owner's card. */
export function leadTurnBudget(rules: Rules): number {
  return rules.unblock === false ? rules.replanTurns : (rules.unblockTurns ?? DEFAULT_RULES.unblockTurns!);
}

export const ENDED: ReadonlySet<StepStatus> = new Set(["done", "blocked", "skipped", "stopped"]);
/** Outcomes that let dependent steps start. */
const SATISFIED: ReadonlySet<StepOutcome> = new Set(["done", "pass"]);
/** Outcomes that hold dependent steps until a repair or a decision. */
const HOLDING: ReadonlySet<StepOutcome> = new Set(["fail", "blocked", "unverified", "partial", "uncertain", "stopped"]);

export function draftOf(mission: MissionState, steps: StepState[]): Draft {
  return {
    mission: { ...mission },
    steps: steps.map((step) => ({ ...step, after: [...step.after], attempts: step.attempts.map((row) => ({ ...row, ...(row.escalation ? { escalation: { ...row.escalation } } : {}), ...(row.stall ? { stall: { ...row.stall } } : {}), ...(row.amended ? { amended: { ...row.amended } } : {}) })) })),
    effects: [],
    dirty: new Set(),
    missionDirty: false,
  };
}

export function stepById(draft: Pick<Draft, "steps">, id: string | null | undefined): StepState | undefined {
  return id ? draft.steps.find((row) => row.id === id) : undefined;
}

function touch(draft: Draft, step: StepState): void {
  draft.dirty.add(step.id);
}

export function lastAttempt(step: Pick<StepState, "attempts">): Attempt | undefined {
  return step.attempts.at(-1);
}

/** Conflicts that still hold a finished step's acceptance: its latest attempt's, until the lead or owner decides. */
export function openConflicts(step: Pick<StepState, "status" | "attempts">): Conflict[] {
  const last = lastAttempt(step);
  return step.status === "done" && last?.conflicts?.length && !last.decision ? last.conflicts : [];
}

/** A step whose result the steps after it may use: done or passed, with no conflict open. */
export function satisfied(step: Pick<StepState, "status" | "outcome" | "attempts">): boolean {
  return step.status === "done" && SATISFIED.has(step.outcome) && !openConflicts(step).length;
}

/**
 * Why a step cannot go on by itself, or null: it ended blocked (also unverified, partial, uncertain), a
 * conflict holds its acceptance, or its check failed in a way the lead or owner must judge. A step that a
 * re-plan replaced is never stuck.
 */
export function stuck(step: StepState): Stuck | null {
  if (step.supersededBy) return null;
  if (openConflicts(step).length) return "conflict";
  if (step.status === "blocked") return "stuck";
  const last = lastAttempt(step);
  if (step.status === "done" && CHECKING_KINDS.has(step.kind) && step.outcome === "fail" && (last?.repair === "judgement" || last?.repair === "owner")) return "stuck";
  return null;
}

/**
 * Turns a step's lead already had for it (re-plan turns, and unblock turns that ran), the steps it replaced
 * included: a replacement takes over the step's place on the ladder, so its count never starts over.
 */
function replans(draft: Pick<Draft, "steps">, step: StepState, seen: Set<string> = new Set()): number {
  if (seen.has(step.id)) return 0;
  seen.add(step.id);
  const own = step.attempts.filter((row) => row.escalation?.replan || row.escalation?.unblockTurn).length;
  return own + draft.steps.filter((row) => row.supersededBy === step.id).reduce((sum, row) => sum + replans(draft, row, seen), 0);
}

/**
 * Whether a step it comes after lets it start: that step is done or passed, or it is another check (verify or review) of
 * the same finished work that ended without failing it (blocked, not verified, partial or uncertain, with no failing
 * check in its last attempt). A check that
 * could not finish never holds an independent look at work that is done; one that failed sends the work back for repair,
 * and the checks after it wait for the repaired work's check.
 */
function lets(draft: Pick<Draft, "steps">, step: StepState, before: StepState): boolean {
  if (satisfied(before)) return true;
  if (!CHECKING_KINDS.has(step.kind) || !CHECKING_KINDS.has(before.kind) || !step.verifies || before.verifies !== step.verifies || before.supersededBy) return false;
  if (before.status !== "blocked" || before.outcome === "fail" || before.outcome === "stopped") return false;
  // A check of the work that failed in its last attempt holds it, whatever the attempt's outcome says.
  if ((lastAttempt(before)?.checks ?? []).some((check) => check.verdict === "fail")) return false;
  const work = stepById(draft, step.verifies);
  return Boolean(work && satisfied(work));
}

/** Whether every step this one comes after has an outcome that lets it start. */
export function ready(draft: Pick<Draft, "steps">, step: StepState): boolean {
  return step.after.every((id) => {
    const before = stepById(draft, id);
    return !before || lets(draft, step, before);
  });
}

/** The step that holds a waiting one: an earlier step that failed, is blocked or unverified, holds a conflict, or never ran. Null when it may still start. */
export function heldBy(draft: Pick<Draft, "steps">, step: StepState, seen: Set<string> = new Set()): string | null {
  if (step.status !== "waiting" || seen.has(step.id)) return null;
  seen.add(step.id);
  for (const id of step.after) {
    const before = stepById(draft, id);
    if (!before) continue;
    if (lets(draft, step, before)) continue;
    if ((ENDED.has(before.status) && !satisfied(before)) || HOLDING.has(before.outcome)) return before.id;
    const deeper = heldBy(draft, before, seen);
    if (deeper) return deeper;
  }
  return null;
}

/** Starts a step's attempt: working, with a fresh outcome, and a turn for its node. */
export function startAttempt(draft: Draft, step: StepState, reason: AttemptReason, now: string, extra: Partial<Attempt> = {}): void {
  step.attempt = step.attempts.length ? lastAttempt(step)!.n + 1 : 1;
  step.status = "working";
  step.outcome = "unknown";
  step.report = null;
  step.progress = null;
  step.nudged = false;
  step.startedAt = now;
  step.endedAt = null;
  step.attempts.push({ n: step.attempt, reason, outcome: "unknown", summary: null, startedAt: now, endedAt: null, ...(CHECKING_KINDS.has(step.kind) && step.verifies ? { work: step.verifies } : {}), ...extra });
  touch(draft, step);
  draft.effects.push({ kind: "turn", stepId: step.id, attempt: step.attempt, reason });
}

export type Finish = {
  status: "done" | "blocked" | "stopped";
  result: string;
  report?: StepReport | null;
  /** An explicit outcome, when there is no report (a run that ended without one, a decline). */
  outcome?: StepOutcome;
  /** Fencing: only this attempt may end. */
  attempt?: number;
  /** Mandatory acceptance ids for a verification (B6). */
  mandatory?: readonly string[];
  /** Every acceptance id a review judges. */
  judged?: readonly string[];
  /** Acceptance ids the plan's record proves (how the work was made): a check of them never decides the verdict (report.ts `verdictOf`). */
  record?: readonly string[];
  /** Artifacts that changed after this attempt's packet named them (node/packet.ts `conflictsOf`). */
  conflicts?: readonly Conflict[];
  /** A tester's tests from the spec (node/packet.ts `specTests`): its tests failing against the build leave it done (report.ts `verdictOf`). */
  tests?: boolean;
  /** It ends blocked only because its worker never reported (no words, a turn that failed): started again once (`settle`). */
  infra?: Infra;
  /** Its agent runs failed as often as an attempt may (`plans.maxStepFailures`): never tried again by itself. */
  spent?: boolean;
};

/**
 * Ends a step's current attempt, once: its result is recorded with `reportedAt`, and a second result
 * for the same attempt changes nothing. The outcome comes from a report's checks when there is one
 * (report.ts verdictOf); otherwise from `outcome`; otherwise a finished step without a report is
 * unverified (contract 3) or done (contract 1, the old meaning). Returns false when nothing changed.
 */
export function finish(draft: Draft, stepId: string, input: Finish, now: string): boolean {
  const step = stepById(draft, stepId);
  if (!step || ENDED.has(step.status)) return false;
  // A step its lead replaced takes no result but its stop: what it did is no longer the plan's.
  if (step.supersededBy && input.status !== "stopped") return false;
  if (input.attempt !== undefined && input.attempt !== step.attempt) return false;
  const current = lastAttempt(step);
  if (current && current.n === step.attempt && current.reportedAt) return false;
  let outcome: StepOutcome;
  let problem: string | null = null;
  let status: StepStatus = input.status;
  const ends = (value: StepOutcome, otherwise: StepStatus): StepStatus => (value === "stopped" ? "stopped" : value === "blocked" || value === "unverified" ? "blocked" : otherwise);
  if (input.status === "stopped") outcome = step.outcome === "unknown" ? "unknown" : step.outcome;
  else if (input.report) {
    const verdict = verdictOf(step.kind, input.report, input.mandatory ?? [], input.judged ?? [], { tests: input.tests === true, record: input.record ?? [] });
    outcome = verdict.outcome;
    problem = verdict.problem;
    status = ends(outcome, "done");
  } else if (input.outcome) {
    outcome = input.outcome;
    status = ends(outcome, input.status);
  } else if (input.status === "blocked") outcome = "blocked";
  else outcome = draft.mission.contract < 3 ? "done" : "unverified";
  if (status === "done" && !SATISFIED.has(outcome) && outcome !== "fail") status = "blocked";
  step.status = status;
  step.outcome = outcome;
  step.result = input.result.trim() || (input.report?.summary ?? "Finished.");
  // A report whose checks do not support the outcome it gave (a coding agent's report_result is not sent back to fix):
  // its result says why it was not taken as given, so its lead and owner never read a pass on a blocked step.
  if (problem && input.report && input.report.outcome !== outcome) step.result = `${step.result}\nNot taken as ${input.report.outcome}: ${problem}`;
  step.report = input.report ?? null;
  step.progress = null;
  step.endedAt = now;
  const conflicts = input.conflicts?.length ? { conflicts: [...input.conflicts] } : {};
  if (current && current.n === step.attempt) {
    current.outcome = outcome;
    current.summary = step.result;
    current.endedAt = now;
    current.reportedAt = now;
    if (input.report?.checks?.length) current.checks = input.report.checks;
    if (input.report?.subject) current.candidate = input.report.subject;
    if (input.report?.remaining?.length) current.remaining = input.report.remaining;
    if (input.report?.ownerDecision) current.ownerDecision = input.report.ownerDecision;
    if (input.report?.provenance) current.provenance = input.report.provenance;
    if (outcome === "fail" && input.report) current.signature = failureSignature(input.report);
    const infra = input.infra ?? (input.report?.blockedBy === "no_report" || input.report?.blockedBy === "no_progress" ? input.report.blockedBy : undefined);
    if (infra && status === "blocked") current.infra = infra;
    if (input.spent && status === "blocked") current.spent = true;
    Object.assign(current, conflicts);
  } else {
    step.attempts.push({ n: step.attempt, reason: "first", outcome, summary: step.result, startedAt: step.startedAt, endedAt: now, reportedAt: now, ...(input.report?.subject ? { candidate: input.report.subject } : {}), ...conflicts });
  }
  touch(draft, step);
  draft.effects.push({ kind: "expire_cards", steps: [step.id], why: "Its step ended." });
  return true;
}

/** The last earlier attempt of a build that finished with a candidate. */
function previousCandidate(step: StepState): string | null {
  const done = step.attempts.filter((row) => row.n < step.attempt && row.outcome === "done");
  return candidateKey(done.at(-1)?.candidate);
}

/** How many failed attempts of a verification in a row, before the current one, had its current signature. */
function sameFailures(step: StepState): number {
  const current = lastAttempt(step);
  if (!current?.signature) return 0;
  let streak = 0;
  for (const row of step.attempts.slice(0, -1).reverse()) {
    if (row.outcome !== "fail") break;
    if (row.signature !== current.signature) break;
    streak += 1;
  }
  return streak;
}

function judge(draft: Draft, step: StepState, attempt: Attempt, repair: "judgement" | "owner", text: string, judgement: string[]): void {
  attempt.repair = repair;
  attempt.judgement = text;
  touch(draft, step);
  judgement.push(text);
}

/**
 * Applies the rules until nothing changes (B1, B2): failed checks reopen the work they check as a repair;
 * finished repairs, amendments and retries send their checks again; ready steps start. A step that ends stuck
 * while other steps still work wakes its lead at once, once per attempt (`unblockStuck`). When nothing can
 * move, a stuck step climbs the ladder (a plan with `ladder`): its lead gets a re-plan turn for it (unless an
 * unblock turn already ran for that attempt, or the lead's turns along the steps it replaced are spent), then its
 * owner gets a card with the one decision; only when nothing is stuck and undecided does the lead report, once.
 * Contract-1 missions only start ready steps and report.
 */
export function settle(draft: Draft, now: string, rules: Rules = DEFAULT_RULES): void {
  if (draft.mission.status !== "running") return;
  rewireReplaced(draft, now);
  const judgement: string[] = [];
  const ladder = Boolean(draft.mission.ladder) && draft.mission.contract >= 3;
  // At its budget nothing new starts: no repair, retest, retry or step, and no turn of its lead but the report.
  const over = ladder ? overBudget(draft.mission, rules) : null;
  for (let round = 0; round < 50 && !over; round += 1) {
    let moved = false;
    if (draft.mission.contract >= 3) {
      for (const check of draft.steps) {
        if (!CHECKING_KINDS.has(check.kind) || check.supersededBy || check.status !== "done" || check.outcome !== "fail") continue;
        const failed = lastAttempt(check);
        if (!failed || failed.repair) continue;
        const work = stepById(draft, check.verifies);
        if (!work || work.supersededBy || work.status !== "done" || !SATISFIED.has(work.outcome)) {
          judge(draft, check, failed, "judgement", `@${check.handle}'s check failed and there is no finished step to repair.`, judgement);
          continue;
        }
        const streak = sameFailures(check);
        const checked = checkAttempts(draft, check.id);
        const noun = check.kind === "review" ? "review" : "check";
        if (streak >= 2) judge(draft, check, failed, "owner", `@${check.handle}'s check failed the same way ${streak + 1} times. Ask your owner what to do; do not repair it again.`, judgement);
        else if (rules.maxChecks && checked >= rules.maxChecks) judge(draft, check, failed, "judgement", `@${check.handle}'s ${noun} failed again after ${checked} runs on this work, the most one check gets: no more repairs. Report what passed and what failed.`, judgement);
        else if (streak === 1) judge(draft, check, failed, "judgement", `@${check.handle}'s check failed the same way twice after a repair. Decide: change the approach or the agent (a step that replaces it), ask your owner, or defer it.`, judgement);
        else {
          failed.repair = "scheduled";
          touch(draft, check);
          startAttempt(draft, work, "repair", now, { forVerify: check.id });
          moved = true;
        }
      }
      for (const work of draft.steps) {
        const repair = lastAttempt(work);
        if (work.status !== "done" || !SATISFIED.has(work.outcome) || repair?.reason !== "repair" || repair.retest || !repair.forVerify) continue;
        const check = stepById(draft, repair.forVerify);
        if (!check || check.status !== "done") continue;
        const before = previousCandidate(work);
        const after = candidateKey(repair.candidate);
        if (before && after && before === after) {
          repair.retest = "no_progress";
          touch(draft, work);
          const text = `@${work.handle}'s repair changed nothing (still ${after.slice(0, 12)}).`;
          const failed = lastAttempt(check);
          if (failed?.repair === "scheduled") judge(draft, check, failed, "judgement", text, judgement);
          else judgement.push(text);
          continue;
        }
        repair.retest = "scheduled";
        touch(draft, work);
        startAttempt(draft, check, "retest", now, repair.candidate ? { candidate: repair.candidate } : {});
        moved = true;
      }
      for (const work of draft.steps) {
        const redo = lastAttempt(work);
        if (!satisfied(work) || !redo || (redo.reason !== "amend" && redo.reason !== "retry") || redo.retest) continue;
        redo.retest = "scheduled";
        touch(draft, work);
        for (const check of draft.steps) {
          if (!CHECKING_KINDS.has(check.kind) || check.verifies !== work.id || check.supersededBy || (check.status !== "done" && check.status !== "blocked")) continue;
          // An owner's change, or their own "try again", is checked again whatever the count; other redone work only while the check has room.
          const ownerRetry = work.attempts.at(-2)?.decision?.by === "owner";
          if (redo.reason !== "amend" && !ownerRetry && checksFull(draft, check, rules)) continue;
          startAttempt(draft, check, "retest", now, { ...(redo.candidate ? { candidate: redo.candidate } : {}), ...(redo.reason === "amend" ? { cause: "amend" as const } : {}) });
          moved = true;
        }
      }
    }
    for (const step of draft.steps) {
      // A waiting step its lead replaced never starts (the revision claimed it before the rules saw it skipped).
      // A check that already ran as often as one may on its work never starts: it ends skipped, with why, at once.
      if (step.status === "waiting" && !step.supersededBy && ready(draft, step) && checksFull(draft, step, rules)) {
        skipChecked(draft, step, now);
        moved = true;
        continue;
      }
      if (!canStart(draft, step, rules)) continue;
      startAttempt(draft, step, "first", now);
      moved = true;
    }
    if (!moved) break;
  }
  if (ladder && !over) for (const step of draft.steps) tryAgain(draft, step, now, rules);
  const working = draft.steps.some((row) => row.status === "working");
  const startable = draft.steps.some((row) => canStart(draft, row, rules));
  if (over) {
    // What is working finishes its attempt; then its lead reports, once, with the one decision: no card waits on its owner.
    if (working) return;
    const asked = draft.steps.filter((step) => stuck(step) && lastAttempt(step)?.escalation?.owner && !lastAttempt(step)?.decision).map((step) => step.id);
    if (asked.length) draft.effects.push({ kind: "expire_cards", steps: asked, why: "Its plan stopped at its budget; its report asks instead." });
    draft.mission.status = "reporting";
    draft.missionDirty = true;
    const stop = stopReason(draft, rules);
    draft.effects.push({ kind: "report", judgement, ...(stop ? { stop } : {}) });
    return;
  }
  if (working || startable) {
    if (ladder) unblockStuck(draft, now, rules);
    return;
  }
  if (ladder) {
    const open = draft.steps.filter((step) => stuck(step) && !lastAttempt(step)?.decision);
    // The lead's unblock turn for one of them is still going: its end settles the mission again.
    if (open.some((step) => unblocking(lastAttempt(step), now, rules))) return;
    const climbing = open.filter((step) => !lastAttempt(step)?.escalation?.owner);
    // Past the plan's growth its lead could only add: no re-plan turn, what is stuck goes straight into the report.
    const added = leadAdded(draft.steps);
    const grown = rules.maxAddedSteps !== undefined && added >= rules.maxAddedSteps;
    // An attempt the lead already had a turn for (a re-plan, or an unblock turn that ran and left it) is its owner's now.
    const replan = grown ? [] : climbing.filter((step) => {
      const escalation = lastAttempt(step)?.escalation;
      return !escalation?.replan && !escalation?.unblockTurn && lastAttempt(step)?.repair !== "owner" && replans(draft, step) < leadTurnBudget(rules);
    });
    if (replan.length) {
      for (const step of replan) {
        const last = lastAttempt(step)!;
        last.escalation = { ...last.escalation, replan: now, why: stuck(step)! };
        touch(draft, step);
      }
      draft.mission.status = "replanning";
      draft.missionDirty = true;
      draft.effects.push({ kind: "replan", steps: replan.map((step) => step.id), judgement });
      return;
    }
    // Past the plan's growth, or a check that ran as often as one may on its work: the report says so, no card.
    const final = (step: StepState) => grown || checksFull(draft, step, rules);
    for (const step of climbing) if (!final(step)) escalate(draft, step, stuck(step)!, now);
    if (open.some((step) => !final(step))) return;
    // A card already waiting on such a step is withdrawn: the report asks instead.
    const asked = open.filter((step) => lastAttempt(step)?.escalation?.owner).map((step) => step.id);
    if (asked.length) draft.effects.push({ kind: "expire_cards", steps: asked, why: "Its plan reports instead: it reached its bounds." });
  }
  draft.mission.status = "reporting";
  draft.missionDirty = true;
  const stop = ladder ? stopReason(draft, rules) : undefined;
  draft.effects.push({ kind: "report", judgement, ...(stop ? { stop } : {}) });
}

/**
 * Whether a waiting step may start now (`settle`, and node/plans.ts `afterReport` deciding whether a plan goes on): it
 * was not replaced, what it comes after lets it, and it is not a check that already ran as often as one may on its work.
 */
export function canStart(draft: Pick<Draft, "steps">, step: StepState, rules: Rules = DEFAULT_RULES): boolean {
  return step.status === "waiting" && !step.supersededBy && ready(draft, step) && !checksFull(draft, step, rules);
}

/** A waiting check over its allowance ends skipped, with why (`stopReason` gives it to the report). */
function skipChecked(draft: Draft, step: StepState, now: string): void {
  const work = stepById(draft, step.verifies);
  step.status = "skipped";
  step.outcome = "unknown";
  step.result = `Not started: this ${step.kind === "review" ? "review" : "check"} already ran ${checkAttempts(draft, step.id)} times on @${work?.handle ?? "its"}'s work, the most one check gets.`;
  step.endedAt = now;
  touch(draft, step);
}

/**
 * Why a plan reports before its work is done (`settle`, and node/plans.ts `beginPlanTurn` for its report's update): its
 * budget, its lead's additions (`maxAddedSteps`) with a step still stuck, or stuck checks of work checked `maxChecks` times.
 */
export function stopReason(draft: Draft, rules: Rules): string | undefined {
  const open = draft.steps.filter((step) => stuck(step) && !lastAttempt(step)?.decision);
  // Waiting steps nothing holds: only the budget kept them from starting (one held by a stuck or finished-without step is not).
  const waiting = draft.steps.filter((step) => step.status === "waiting" && !step.supersededBy && ready(draft, step));
  const skipped = draft.steps.filter((step) => step.status === "skipped" && !step.supersededBy && checksFull(draft, step, rules));
  // Its budget stopped it only if work was left: a plan whose last step's spend crossed the line reports as usual.
  const over = overBudget(draft.mission, rules);
  if (over && (open.length || waiting.length)) return `The plan stopped at its budget: ${over.words}. Nothing more was started.`;
  const added = leadAdded(draft.steps);
  if (open.length && rules.maxAddedSteps !== undefined && added >= rules.maxAddedSteps) return `Its lead already added ${added} steps since it started, the most a plan takes: what is still stuck goes into this report, not to more work.`;
  if (skipped.length || (open.length && open.every((step) => checksFull(draft, step, rules)))) {
    const times = rules.maxChecks === 2 ? "twice" : `${rules.maxChecks} times`;
    return `Work in it was checked as often as a plan allows (each check runs at most ${times} on one piece of work): what did not pass, and any check that did not run again, goes into this report.`;
  }
  return undefined;
}

/** Steps its lead added on its own after the plan started (`StepState.added`). */
export function leadAdded(steps: ReadonlyArray<Pick<StepState, "added">>): number {
  return steps.filter((step) => step.added === "lead").length;
}

/** A step as the bounds read it: a plan's steps (`StepState`, or node/plans.ts `PlanStep`). */
type Bounded = Pick<StepState, "id" | "kind" | "verifies" | "attempts" | "supersededBy" | "added">;

/** A piece of work and every step along its replacements, both ways: the steps it replaced and those that replaced it. */
export function lineageOf(draft: { steps: readonly Bounded[] }, stepId: string): Set<string> {
  const found = new Set<string>();
  const queue = [stepId];
  while (queue.length) {
    const id = queue.pop()!;
    if (found.has(id)) continue;
    found.add(id);
    const step = draft.steps.find((row) => row.id === id);
    if (step?.supersededBy) queue.push(step.supersededBy);
    for (const row of draft.steps) if (row.supersededBy === id) queue.push(row.id);
  }
  return found;
}

/**
 * How many times a check ran on one piece of work (its `verifies` unless given): every attempt along the check's own
 * replacements (`lineageOf`: the checks it replaced and those that replaced it), retests and retries included, that
 * checked that work (`Attempt.work`). A retest its owner's change caused (`cause: "amend"`) is not counted. Another check
 * of the same work has its own count (a fresh check is an added step, under `maxAddedSteps`), and a replacement build is
 * new work: the checks re-pointed at it start counting again.
 */
export function checkAttempts(draft: { steps: readonly Bounded[] }, checkId: string, workId?: string): number {
  const check = draft.steps.find((row) => row.id === checkId);
  const work = workId ?? check?.verifies;
  if (!check || !work) return 0;
  const chain = lineageOf(draft, checkId);
  return draft.steps
    .filter((row) => chain.has(row.id))
    .reduce((sum, row) => sum + row.attempts.filter((attempt) => (attempt.work ?? row.verifies) === work && attempt.reason !== "amend" && attempt.reason !== "nudge" && attempt.cause !== "amend").length, 0);
}

/** A revision's problem with its plan's bounds: `plan`, the plan takes no more additions; `check`, only that check is refused. */
export type BoundsProblem = { text: string; scope: "plan" | "check" };

/**
 * What a revision may add within its plan's bounds (node/plan-tools.ts `node_plan_revise`, node/plans.ts `revisePlan`):
 * nothing at its budget; no more than `maxAddedSteps` its lead added on its own; no replacement of a check that already
 * ran `maxChecks` times on its work (a fresh check of it is an added step, under the growth cap). `adding`: the new
 * steps, a check with the work it checks (after any replacement) and the step it replaces; `by`: who adds them.
 */
export function boundsProblems(
  plan: { steps: readonly Bounded[]; spent?: Spent },
  adding: ReadonlyArray<{ id: string; kind: string; verifies?: string | null; replaces?: string | null }>,
  by: "lead" | "owner",
  rules: Pick<Rules, "maxChecks" | "maxAddedSteps" | "budget">,
): BoundsProblem[] {
  if (!adding.length) return [];
  const report = "Add none: leave what is stuck and end this turn with (no reply); the plan reports what is done, what failed and why it stopped once nothing else runs.";
  const over = overBudget(plan, rules);
  if (over) return [{ scope: "plan", text: `This plan is at its budget (${over.words}). ${report}` }];
  const problems: BoundsProblem[] = [];
  const added = leadAdded(plan.steps);
  if (by === "lead" && rules.maxAddedSteps !== undefined && added + adding.length > rules.maxAddedSteps) {
    problems.push({ scope: "plan", text: `You already added ${added} step(s) to this plan since it started, and ${adding.length} more would pass the most a plan takes (${rules.maxAddedSteps}). ${report}` });
  }
  for (const step of adding) {
    const old = step.replaces ? plan.steps.find((row) => row.id === step.replaces) : undefined;
    if (!rules.maxChecks || !old || !CHECKING_KINDS.has(old.kind)) continue;
    const work = step.verifies ?? old.verifies;
    const count = work ? checkAttempts(plan, old.id, work) : 0;
    if (count >= rules.maxChecks) {
      problems.push({ scope: "check", text: `Step “${step.id}” replaces “${old.id}”, which already ran ${count} times on “${work}”, the most one check gets: do not replace it. Leave it as it is; the report says what did not pass. Other changes to the plan are fine.` });
    }
  }
  return problems;
}

/** Whether a check already ran as often as one may on its work (`Rules.maxChecks`): it starts no more attempts. */
function checksFull(draft: { steps: readonly Bounded[] }, step: Bounded, rules: Pick<Rules, "maxChecks">): boolean {
  return Boolean(rules.maxChecks && CHECKING_KINDS.has(step.kind) && step.verifies && checkAttempts(draft, step.id) >= rules.maxChecks);
}

const credits = (value: number) => String(Math.round(value * 10) / 10);
const tokens = (value: number) => (value >= 1_000_000 ? `${Math.round(value / 100_000) / 10}M` : `${Math.round(value / 1_000)}K`);

/**
 * Whether a mission reached its budget (`Rules.budget`, against what it spent, `MissionState.spent`): its lead's turns,
 * the Ensemble credits its turns reported, or the tokens of its turns and agent runs. Null when it did not, or either is unknown.
 */
export function overBudget(mission: Pick<MissionState, "spent">, rules: Pick<Rules, "budget">): { what: "lead_turns" | "credits" | "tokens"; words: string } | null {
  const spent = mission.spent;
  const budget = rules.budget;
  if (!spent || !budget) return null;
  if (budget.leadTurns && spent.leadTurns >= budget.leadTurns) return { what: "lead_turns", words: `${spent.leadTurns} of ${budget.leadTurns} lead turns` };
  if (budget.credits && spent.credits >= budget.credits) return { what: "credits", words: `${credits(spent.credits)} of ${credits(budget.credits)} credits` };
  if (budget.tokens && spent.tokens >= budget.tokens) return { what: "tokens", words: `${tokens(spent.tokens)} of ${tokens(budget.tokens)} tokens` };
  return null;
}

/** Blocks only its owner can lift, as its worker reported them (report.ts `BLOCKED_BY`). */
const OWNER_BLOCKS: ReadonlySet<string> = new Set(["needs_owner", "login_required", "missing_access"]);

/** Whether Ensemble already started this step, or a step it replaced, again by itself: it does so once along a step. */
function triedAgain(draft: Pick<Draft, "steps">, step: StepState, seen: Set<string> = new Set()): boolean {
  if (seen.has(step.id)) return false;
  seen.add(step.id);
  if (step.attempts.some((row) => row.decision?.by === "ensemble")) return true;
  return draft.steps.some((row) => row.supersededBy === step.id && triedAgain(draft, row, seen));
}

/**
 * Before any owner card, a step that ended blocked is tried once more by Ensemble (the same member, a fresh attempt whose
 * update says why it was stuck), once along the step and the steps it replaced, and never when its worker said only the
 * owner can unblock it (`OWNER_BLOCKS`, or the owner's decision it named), the owner was asked, the same failure went
 * to the owner, its agent runs already failed as often as an attempt may (`spent`), the mission is at its budget, or it
 * is a check of work checked as often as a plan allows (`Rules.maxChecks`): `restart` at once, with no turn of its lead, when its worker never reported (`Infra`); `retry`
 * when its lead's turn (re-plan or unblock) ended and left it as it was, while the lead still has a turn for it
 * (`escalation.unblockTurns`) should that try be stuck too. Returns what it did.
 */
export function tryAgain(draft: Draft, step: StepState, now: string, rules: Rules = DEFAULT_RULES): "restart" | "retry" | null {
  if (step.status !== "blocked" || step.supersededBy || stuck(step) !== "stuck") return null;
  // Inside the bounds: never at the mission's budget, and never a check of work checked as often as a plan allows.
  if (overBudget(draft.mission, rules) || checksFull(draft, step, rules)) return null;
  const last = lastAttempt(step);
  if (!last || last.decision || last.escalation?.owner || last.repair === "owner" || last.ownerDecision || last.spent) return null;
  if (OWNER_BLOCKS.has(step.report?.blockedBy ?? "") || triedAgain(draft, step)) return null;
  const escalation = last.escalation;
  const leadLeftIt = Boolean(escalation?.replan || escalation?.unblockEnded);
  const auto = last.infra && !escalation?.unblock && !escalation?.replan ? "restart" : leadLeftIt && replans(draft, step) < leadTurnBudget(rules) ? "retry" : null;
  if (!auto) return null;
  const note = auto === "restart" ? "Its worker never reported: started again once, before its lead hears of it." : "Its lead's turn left it stuck: tried once more, with why it was stuck.";
  last.decision = { by: "ensemble", how: "retry", at: now, auto, note };
  touch(draft, step);
  startAttempt(draft, step, "retry", now);
  return auto;
}

/**
 * Steps that ended stuck while others still work (F1: a blocked step must not wait silently behind a long one):
 * each wakes its lead once per attempt with an unblock turn, while the lead has turns left for it
 * (`escalation.unblockTurns`, counted along the steps it replaced, so a replacement or a retry that is stuck again
 * gets a bounded second chance). A check that failed the same way three times, or a step whose lead's turns are
 * spent, is its owner's at once, as the ladder says.
 */
function unblockStuck(draft: Draft, now: string, rules: Rules): void {
  if (rules.unblock === false || overBudget(draft.mission, rules)) return;
  for (const step of draft.steps) {
    const why = stuck(step);
    const last = lastAttempt(step);
    if (!why || !last || last.decision || last.escalation?.unblock || last.escalation?.replan || last.escalation?.owner) continue;
    // The same failure three times, or a step whose lead already had its turns for it (along the steps it replaced):
    // its owner decides now, once, rather than the lead again and again.
    if (last.repair === "owner" || replans(draft, step) >= leadTurnBudget(rules)) {
      escalate(draft, step, why, now);
      continue;
    }
    last.escalation = { ...last.escalation, unblock: now, why };
    touch(draft, step);
    draft.effects.push({ kind: "unblock", stepId: step.id, attempt: step.attempt, why });
  }
}

/** Whether the lead's unblock turn for this attempt started and has not ended (for at most `unblockMinutes`). */
function unblocking(last: Attempt | undefined, now: string, rules: Rules): boolean {
  const escalation = last?.escalation;
  if (!escalation?.unblockTurn || escalation.unblockEnded) return false;
  const since = Date.parse(escalation.unblockStarted ?? escalation.unblock ?? now);
  return Date.parse(now) - since < (rules.unblockMinutes ?? 30) * 60_000;
}

/**
 * The lead's unblock turn starts, in a mission that still runs: it takes every stuck, undecided step whose
 * unblock waits for a turn (or that this turn chain already took: a turn resumed or tried again). `chain`:
 * the chain's first turn id. Returns the steps it took; none: the turn has nothing to do.
 */
export function beginUnblock(draft: Draft, chain: string, now: string): string[] {
  if (draft.mission.status !== "running") return [];
  const taken: string[] = [];
  for (const step of draft.steps) {
    const last = lastAttempt(step);
    const escalation = last?.escalation;
    if (!last || !escalation?.unblock || escalation.unblockEnded || (escalation.unblockTurn && escalation.unblockTurn !== chain)) continue;
    if (last.decision || step.supersededBy || !stuck(step)) continue;
    last.escalation = { ...escalation, unblockTurn: chain, unblockStarted: escalation.unblockStarted ?? now };
    touch(draft, step);
    taken.push(step.id);
  }
  return taken;
}

/**
 * The lead's unblock turn asked its owner the one question only they can answer, in the chat: that is the owner's
 * rung for these steps (one ask per step), so the ladder posts no decision card for them. If nothing moves after,
 * the watchdog's stalled-mission rule posts the card. Returns the steps it marked.
 */
export function ownerAsked(draft: Draft, stepIds: readonly string[], now: string): string[] {
  const marked: string[] = [];
  for (const id of stepIds) {
    const step = stepById(draft, id);
    const last = step && lastAttempt(step);
    const why = step && stuck(step);
    if (!step || !last || !why || last.decision || last.escalation?.owner) continue;
    last.escalation = { ...last.escalation, owner: now, why: last.escalation?.why ?? why };
    touch(draft, step);
    marked.push(id);
  }
  return marked;
}

/** The lead's unblock turn chain ended: the ladder takes the next rung for what it left (true when it held one). */
export function endUnblock(draft: Draft, chain: string, now: string): boolean {
  let ended = false;
  for (const step of draft.steps) {
    const last = lastAttempt(step);
    if (last?.escalation?.unblockTurn !== chain || last.escalation.unblockEnded) continue;
    last.escalation = { ...last.escalation, unblockEnded: now };
    touch(draft, step);
    ended = true;
  }
  return ended;
}

/** The last rung: the owner gets a card with the one decision for this step (once per attempt). */
function escalate(draft: Draft, step: StepState, why: Stuck, now: string): boolean {
  const last = lastAttempt(step);
  if (!last || last.decision || last.escalation?.owner) return false;
  last.escalation = { ...last.escalation, owner: now, why: last.escalation?.why === "conflict" ? "conflict" : why };
  touch(draft, step);
  draft.effects.push({ kind: "decide", stepId: step.id, attempt: step.attempt, why: last.escalation.why! });
  return true;
}

/** Straight to the owner's card: only a stuck, undecided step. */
export function escalateToOwner(draft: Draft, stepId: string, why: Stuck, now: string): boolean {
  const step = stepById(draft, stepId);
  return Boolean(step && stuck(step) && escalate(draft, step, why, now));
}

/**
 * The watchdog's same-error rule, lead first: a stuck step whose lead has not been woken for this attempt yet
 * (no unblock, no re-plan) gets an unblock turn while its mission runs; otherwise its owner gets the card.
 * Null when the step is not stuck, or already decided or with its owner.
 */
export function escalateRepeated(draft: Draft, stepId: string, now: string, rules: Rules = DEFAULT_RULES): "lead" | "owner" | null {
  const step = stepById(draft, stepId);
  const last = step && lastAttempt(step);
  if (!step || !last || !stuck(step) || last.decision || last.escalation?.owner) return null;
  if (rules.unblock !== false && draft.mission.status === "running" && !last.escalation?.unblock && !last.escalation?.replan && replans(draft, step) < leadTurnBudget(rules)) {
    last.escalation = { ...last.escalation, unblock: now, why: "same_error" };
    touch(draft, step);
    draft.effects.push({ kind: "unblock", stepId: step.id, attempt: step.attempt, why: "same_error" });
    return "lead";
  }
  return escalate(draft, step, "same_error", now) ? "owner" : null;
}

/**
 * Settles a stuck or conflicted step, once per attempt: retry starts it again; forward starts it again
 * with what changed (an amendment); keep accepts its result as it is; finish_without leaves it, so the
 * plan ends without it; replaced is a re-plan's replacement step taking its part.
 */
export function decide(draft: Draft, stepId: string, decision: Decision): boolean {
  const step = stepById(draft, stepId);
  const last = step && lastAttempt(step);
  if (!step || !last || last.decision || step.supersededBy || step.status === "working" || step.status === "waiting") return false;
  last.decision = decision;
  touch(draft, step);
  if (decision.how === "retry") startAttempt(draft, step, "retry", decision.at);
  else if (decision.how === "forward") startAttempt(draft, step, "amend", decision.at);
  return true;
}

/**
 * A step a revision claimed for its replacement (`supersededBy`, set in the revision's own transaction) whose
 * replacement was not wired in yet (the process stopped between the two): it ends stopped and its place goes to the
 * replacement, so nothing waits for it. Normally the revision does this itself right after (node/plans.ts).
 */
function rewireReplaced(draft: Draft, now: string): void {
  for (const old of draft.steps) {
    if (!old.supersededBy || !stepById(draft, old.supersededBy)) continue;
    const pending = old.status === "working" || old.status === "waiting" || draft.steps.some((row) => !row.supersededBy && row.id !== old.supersededBy && (row.after.includes(old.id) || row.verifies === old.id));
    if (!pending) continue;
    if (old.status === "working") finish(draft, old.id, { status: "stopped", result: `Replaced by step ${old.supersededBy}.` }, now);
    replaceStep(draft, old.id, old.supersededBy, now);
  }
}

/**
 * A re-plan replaces a step with a new one (another worker, agent, model or brief): the old step no longer
 * counts, the steps after it wait for the new one instead, and a check of it checks the new one, again
 * from the start. Refused while the old step is still working.
 */
export function replaceStep(draft: Draft, oldId: string, newId: string, now: string): boolean {
  const old = stepById(draft, oldId);
  const next = stepById(draft, newId);
  // A revision claims the step it replaces in its own transaction (node/plans.ts revisePlan): that same replacement goes on.
  if (!old || !next || old.id === next.id || (old.supersededBy && old.supersededBy !== next.id) || old.status === "working") return false;
  old.supersededBy = next.id;
  const last = lastAttempt(old);
  if (last && !last.decision) last.decision = { by: "lead", how: "replaced", at: now };
  if (old.status === "waiting") {
    old.status = "skipped";
    old.result = `Replaced by step ${next.id}.`;
    old.endedAt = now;
  }
  touch(draft, old);
  for (const step of draft.steps) {
    if (step.id === old.id || step.id === next.id || step.supersededBy) continue;
    let changed = false;
    if (step.after.includes(old.id)) {
      step.after = [...new Set(step.after.map((id) => (id === old.id ? next.id : id)))];
      changed = true;
    }
    if (step.verifies === old.id) {
      step.verifies = next.id;
      changed = true;
      if (CHECKING_KINDS.has(step.kind) && (step.status === "done" || step.status === "blocked")) {
        const checked = lastAttempt(step);
        if (checked && !checked.decision) checked.decision = { by: "lead", how: "replaced", at: now, note: `The work it checked was replaced by step ${next.id}.` };
        step.status = "waiting";
        step.outcome = "unknown";
        step.progress = null;
        step.endedAt = null;
      }
    }
    if (changed) touch(draft, step);
  }
  return true;
}

/** Adds conflicts to a finished step's latest attempt (an artifact changed after its packet named it). */
export function raiseConflicts(draft: Draft, stepId: string, conflicts: readonly Conflict[]): boolean {
  const step = stepById(draft, stepId);
  const last = step && lastAttempt(step);
  if (!step || !last || step.status !== "done" || last.decision || !conflicts.length) return false;
  const known = new Set((last.conflicts ?? []).map((row) => `${row.ref}:${row.now}`));
  const fresh = conflicts.filter((row) => !known.has(`${row.ref}:${row.now}`));
  if (!fresh.length) return false;
  last.conflicts = [...(last.conflicts ?? []), ...fresh];
  touch(draft, step);
  return true;
}

/** Results the lead has not been given yet: attempts with a recorded result and no turn that carried it. */
export function unseen(steps: readonly Pick<StepState, "id" | "attempts">[]): Array<{ stepId: string; n: number }> {
  return steps.flatMap((step) => step.attempts.filter((row) => row.reportedAt && !row.deliveredAt).map((row) => ({ stepId: step.id, n: row.n })));
}

/** Marks every unseen result as carried by this turn of the lead (in the transaction that starts it). */
export function markDelivered(draft: Draft, turnId: string, now: string): Array<{ stepId: string; n: number }> {
  const carried = unseen(draft.steps);
  for (const { stepId, n } of carried) {
    const step = stepById(draft, stepId)!;
    const attempt = step.attempts.find((row) => row.n === n)!;
    attempt.deliveredAt = now;
    attempt.deliveredTo = turnId;
    touch(draft, step);
  }
  return carried;
}

/**
 * A working step that stopped moving (the watchdog): its worker is asked once to report (a nudge turn),
 * and if it still does not move, the attempt ends blocked, so the ladder takes it on. Each rung once per
 * attempt; null when neither applies.
 */
export function stallStep(draft: Draft, stepId: string, attempt: number, now: string, minutes: number): "nudge" | "block" | null {
  const step = stepById(draft, stepId);
  const last = step && lastAttempt(step);
  if (!step || !last || step.status !== "working" || step.attempt !== attempt || last.n !== attempt) return null;
  if (!step.nudged && !last.stall?.nudge) {
    last.stall = { ...last.stall, nudge: now };
    step.nudged = true;
    touch(draft, step);
    draft.effects.push({ kind: "turn", stepId: step.id, attempt: step.attempt, reason: "nudge" });
    return "nudge";
  }
  if (last.stall?.block) return null;
  last.stall = { ...last.stall, block: now };
  const summary = `No progress for ${minutes} minutes: nothing ran for this step and it was not reported.`;
  finish(draft, stepId, { status: "blocked", result: summary, report: { outcome: "blocked", summary, blockedBy: "no_progress" } }, now);
  return "block";
}

/** A failure's signature for the mission-wide rule: a failed check's, or a blocked result's words without numbers, paths or ids. */
function signatureOf(attempt: Attempt): string | null {
  if (attempt.signature) return attempt.signature;
  if (attempt.outcome === "blocked" || attempt.outcome === "unverified") {
    const words = normalise(attempt.summary ?? "");
    return words ? `blocked=${words}` : null;
  }
  return null;
}

/** Failures seen `min` times or more across a mission's steps, with the newest step that had it. */
export function sameErrors(steps: ReadonlyArray<Pick<StepState, "id" | "attempts">>, min: number): Array<{ signature: string; count: number; stepId: string }> {
  const seen = new Map<string, { count: number; stepId: string; at: string }>();
  for (const step of steps) {
    for (const attempt of step.attempts) {
      const signature = signatureOf(attempt);
      if (!signature) continue;
      const row = seen.get(signature) ?? { count: 0, stepId: step.id, at: "" };
      row.count += 1;
      if ((attempt.endedAt ?? "") >= row.at) {
        row.at = attempt.endedAt ?? "";
        row.stepId = step.id;
      }
      seen.set(signature, row);
    }
  }
  return [...seen.entries()].filter(([, row]) => row.count >= min).map(([signature, row]) => ({ signature, count: row.count, stepId: row.stepId }));
}

/**
 * The lead's report turn ended without adding work: the mission ends. Steps that never started are
 * skipped with what held them; the status says how it went.
 */
export function conclude(draft: Draft, now: string): MissionStatus {
  for (const step of draft.steps) {
    if (step.status === "waiting") {
      const holder = stepById(draft, heldBy(draft, step));
      step.status = "skipped";
      step.result = holder ? `Not started: @${holder.handle}'s step ${holder.outcome === "fail" ? "failed its checks" : "did not finish"}.` : "Not started.";
      step.endedAt = now;
      touch(draft, step);
    }
  }
  draft.mission.status = finalStatus(draft.steps);
  draft.missionDirty = true;
  draft.effects.push({ kind: "expire_cards", steps: null, why: "Its plan ended." });
  return draft.mission.status;
}

/** How a mission ended: a step a re-plan replaced does not count; a conflict left open, or nothing done, is not a success. */
export function finalStatus(steps: readonly StepState[]): MissionStatus {
  const counted = steps.filter((row) => !row.supersededBy);
  if (!counted.length) return "stopped";
  if (counted.every((row) => SATISFIED.has(row.outcome) && !openConflicts(row).length)) return "succeeded";
  if (counted.some((row) => row.outcome === "fail")) return "failed";
  if (counted.every((row) => row.status === "stopped")) return "stopped";
  return "partially_completed";
}

/** Whether a mission's status is final. */
export function missionEnded(status: string): boolean {
  return status === "succeeded" || status === "partially_completed" || status === "failed" || status === "stopped" || status === "done";
}

/** Statuses of a mission that still goes on (its card shows Stop). */
export const LIVE_MISSIONS = ["draft", "running", "replanning", "reporting"] as const;

// ---------------------------------------------------------------------------------------------
// Owner changes (docs/35 §6.4): a change the owner sends while a plan runs reaches the steps it touches

/**
 * An owner's change reaches the steps it names. A working step's current attempt is marked: its coding session
 * is sent the change when it has one (`amendSteered`), and the step is done again with it once the attempt ends
 * unless its result took the change in (`redoAmended`). A finished step (done or blocked) starts again now, as an
 * amendment, so its checks run again after it. A waiting step needs nothing: its first packet carries the change.
 * Stopped, skipped and replaced steps are left alone.
 */
export function amendSteps(draft: Draft, stepIds: readonly string[], at: string): { working: string[]; restarted: string[]; waiting: string[] } {
  const working: string[] = [];
  const restarted: string[] = [];
  const waiting: string[] = [];
  for (const id of new Set(stepIds)) {
    const step = stepById(draft, id);
    if (!step || step.supersededBy || step.status === "stopped" || step.status === "skipped") continue;
    if (step.status === "waiting") {
      waiting.push(step.id);
      continue;
    }
    if (step.status === "working") {
      const current = lastAttempt(step);
      if (!current || current.n !== step.attempt) continue;
      current.amended = { at, steered: null, taken: null, redone: null };
      touch(draft, step);
      working.push(step.id);
      continue;
    }
    startAttempt(draft, step, "amend", at);
    restarted.push(step.id);
  }
  return { working, restarted, waiting };
}

/** The change went into the working attempt's coding session, carried by the run `jobId`. False when the attempt moved on. */
export function amendSteered(draft: Draft, stepId: string, attempt: number, jobId: string): boolean {
  const step = stepById(draft, stepId);
  const current = step && lastAttempt(step);
  if (!step || !current || step.attempt !== attempt || current.n !== attempt || !current.amended || current.amended.taken || current.amended.redone) return false;
  current.amended = { ...current.amended, steered: jobId };
  touch(draft, step);
  return true;
}

/**
 * Whether a result ends an amended attempt with the change in it. Only a session the change was sent into has it:
 * the result came from the run that carried it (`amended.steered`), from a later run in that same session, or from
 * a turn of its node that began after that run ended. Anything else started from the old brief, however late it
 * began (a session started then, a nudge, a run's wake), so the attempt is done again with the change
 * (`redoAmended`). `carrier`: the run that carried it, when there is one.
 */
export function resultTakesChange(
  amended: NonNullable<Attempt["amended"]>,
  source: { jobId?: string | null; sessionId?: string | null; startedAt?: string | null },
  carrier?: { sessionId: string | null; startedAt: string; endedAt: string | null } | null,
): boolean {
  if (!amended.steered) return false;
  if (source.jobId && source.jobId === amended.steered) return true;
  if (!carrier || !source.startedAt) return false;
  if (source.jobId) return Boolean(carrier.sessionId && source.sessionId === carrier.sessionId && source.startedAt >= carrier.startedAt);
  return Boolean(carrier.endedAt && source.startedAt >= carrier.endedAt);
}

/** Records that the attempt's result took the owner's change in, so it is not done again. */
export function amendTaken(draft: Draft, stepId: string, attempt: number, at: string): boolean {
  const step = stepById(draft, stepId);
  const row = step?.attempts.find((item) => item.n === attempt);
  if (!step || !row?.amended || row.amended.taken || row.amended.redone) return false;
  row.amended = { ...row.amended, taken: at };
  touch(draft, step);
  return true;
}

/**
 * A step whose attempt ended (done or blocked) while an owner's change was on its way to it, and whose result did
 * not take it in, starts again as an amendment, once per change: a change never leaves a step ended on the old
 * words, and never blocked because it arrived. Returns the steps that started again.
 */
export function redoAmended(draft: Draft, now: string): string[] {
  const redone: string[] = [];
  for (const step of draft.steps) {
    if (step.supersededBy || (step.status !== "done" && step.status !== "blocked")) continue;
    const last = lastAttempt(step);
    if (!last?.amended || last.amended.taken || last.amended.redone || last.n !== step.attempt) continue;
    last.amended = { ...last.amended, redone: now };
    startAttempt(draft, step, "amend", now);
    redone.push(step.id);
  }
  return redone;
}
