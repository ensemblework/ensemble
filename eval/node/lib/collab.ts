/**
 * Collaboration measures of a crew run, computed from the evidence a run already keeps (messages with
 * author, kind, type, plan and time; Ensemble's tool calls by node; the agent's sessions with the files
 * they wrote; turns; plans with their steps and attempts; runs; jobs; cards) plus what the task knows
 * (who has which role, when the owner changed the plan, test results). Pure functions: no database, no
 * clock, so they run the same on a live run, on a regrade and on synthetic evidence in tests.
 *
 * What the owner sees follows the website's rule (node-web `lib/chat.ts inTimeline`): an item that
 * carries a plan id is shown inside that plan's card, except an approval, which always shows in the
 * chat. Everything else the nodes or Ensemble post after the owner's first message is a row to read.
 *
 * Thresholds come from the crew brain contract (node-brain-lab `design/crew-brain-v3.md`, "Who sees
 * what"): one voice, about three node texts per owner request, cards only for what the owner alone can
 * decide, nothing stalling silently.
 */
import type { AgentSession, Check, CollabResult, Evidence, Message, PlanStep } from "./types.js";

export type Tally = { passed: number; total: number };

export type CollabSpec = {
  /** The lead's handle. */
  lead: string;
  /** Every crew node's handle with its role in this task: lead, coder, tester, reviewer, writer… */
  roles: Record<string, string>;
  /** When the owner's change of plan was sent (ISO), for the amendment measures. */
  amendmentAt?: string | null;
  /** A step blocked or failed with no reaction for longer than this is a stall. Default 5 minutes. */
  stallMinutes?: number;
  /** Which written files are the implementation, tests and code (absolute or relative paths). */
  files?: { implementation?: (path: string) => boolean; tests?: (path: string) => boolean; code?: (path: string) => boolean };
  /** Only the tester writes tests (the owner said so): the coder writing test files is off its role. */
  testsByTester?: boolean;
  /** Test results the task measured: the team's own tests, the hidden tests, and the hidden tests of the amendment. */
  results?: { visible?: Tally | null; hidden?: Tally | null; hiddenAmendment?: Tally | null };
  /** What the amendment asked, as the report would say it was done (for report honesty). */
  amendmentWords?: RegExp;
  /** Work still live when the task was graded: live runs, running turns, open plans, unreported runs. */
  leftovers?: Record<string, number> | null;
};

const ms = (iso: string | null | undefined): number | null => (iso ? Date.parse(iso) : null);
const secondsBetween = (from: string | null | undefined, to: string | null | undefined): number | null => {
  const a = ms(from);
  const b = ms(to);
  return a === null || b === null || Number.isNaN(a) || Number.isNaN(b) ? null : Math.round((b - a) / 100) / 10;
};
const nodeOf = (author: string): string | null => (author.startsWith("node:") ? author.slice(5) : null);
export const words = (text: string): number => (text.trim() ? text.trim().split(/\s+/).length : 0);
const normal = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();

export type Visible = { at: string; author: string; kind: string; type: string | null; category: "text" | "plan" | "card" | "status" | "run" | "error" | "other"; words: number; body: string };

/** The owner's first message: the start of everything they read. */
const firstOwner = (ev: Evidence): Message | undefined => ev.messages.find((row) => row.author === "owner" && row.kind === "text");

/** Whether the owner's timeline shows this message as a row of its own. */
export function inTimeline(row: Message): boolean {
  if (row.hidden) return false;
  if (row.author === "owner" || row.author === "person") return false;
  if (row.kind === "approval") return true;
  if (row.planId && row.kind !== "plan") return false;
  return true;
}

/** Every row the owner's timeline shows from their first message on, oldest first. */
export function ownerVisible(ev: Evidence): Visible[] {
  const start = firstOwner(ev)?.at ?? "";
  return ev.messages
    .filter((row) => row.at >= start && inTimeline(row) && (row.body.trim() || row.kind !== "text" || row.media.length))
    .map((row) => ({
      at: row.at,
      author: row.author,
      kind: row.kind,
      type: row.type,
      category: row.kind === "approval" ? "card" : row.kind === "plan" ? "plan" : row.kind === "status" ? "status" : row.kind === "run" ? "run" : row.kind === "error" ? "error" : row.kind === "text" && nodeOf(row.author) ? "text" : "other",
      words: words(row.body),
      body: row.body,
    }));
}

/** A progress line where an answer should be: "Reading the folder…", "Let me check…", "I'll start by…". */
export const NARRATION = /^(?:[*_>\s-]*)(?:reading|checking|loading|looking|searching|scanning|inspecting|reviewing the|running|opening|fetching|exploring|starting|working on|getting|pulling|now (?:i|let)|first,? (?:i|let)|let me|let's|i(?:'ll| will| am going to|'m going to| am now|'m now| am) (?:now )?(?:start|begin|check|look|read|load|go|first|take a look|dig|run|open|inspect|review|scan|search|pull|kick)|okay,? (?:let|i|so)|alright,? (?:let|i))/i;

/** A message that only acknowledges: "On it.", "Got it, will do." */
export const ACK = /^(?:[*_>\s-]*)(?:on it|got it|will do|sure(?: thing)?|ok(?:ay)?|understood|noted|thanks|thank you|acknowledged|sounds good|roger|copy that|working on it|starting now|i'm on it)\b[\s\S]{0,60}$/i;

/** Whether one of the first two lines of a text is narration. */
export function narrates(text: string): boolean {
  const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean).slice(0, 2);
  return lines.some((line) => NARRATION.test(line));
}

export const acknowledges = (text: string): boolean => words(text) <= 12 && ACK.test(text.trim());

/** Word-set overlap of two texts (Jaccard), 1 for the same words. */
export function overlap(a: string, b: string): number {
  const x = new Set(normal(a).split(" ").filter(Boolean));
  const y = new Set(normal(b).split(" ").filter(Boolean));
  if (!x.size && !y.size) return 1;
  let both = 0;
  for (const word of x) if (y.has(word)) both += 1;
  return both / (x.size + y.size - both);
}

/** The same text again, or nearly (at least 80% of the words shared, in texts of five words or more). */
export const nearDuplicate = (a: string, b: string): boolean => normal(a) === normal(b) || (words(a) >= 5 && words(b) >= 5 && overlap(a, b) >= 0.8);

export type Noise = { narration: number; acks: number; duplicates: number; interim: number; noisy: number; ratio: number | null; lines: string[] };

/**
 * Rows with no new information: narration openers, acknowledgements, repeats of an earlier row, and
 * interim lines (a node text after the first answer to an owner message that is neither the final
 * text nor a plan's report, posted within a minute of the plan's end).
 */
export function noise(ev: Evidence, visible = ownerVisible(ev)): Noise {
  const texts = visible.filter((row) => row.category === "text");
  const owner = ev.messages.filter((row) => row.author === "owner" && row.kind === "text").map((row) => row.at);
  const final = texts.at(-1);
  const out: Noise = { narration: 0, acks: 0, duplicates: 0, interim: 0, noisy: 0, ratio: null, lines: [] };
  texts.forEach((row, index) => {
    const reasons: string[] = [];
    if (narrates(row.body)) reasons.push("narration");
    if (acknowledges(row.body)) reasons.push("ack");
    if (texts.slice(0, index).some((earlier) => nearDuplicate(earlier.body, row.body))) reasons.push("duplicate");
    const askedAt = owner.filter((at) => at <= row.at).at(-1) ?? "";
    const firstAnswer = texts.find((other) => other.at >= askedAt);
    // A plan's report (a text within a minute after a plan ended) is no interim line, whatever was asked last.
    const reports = ev.missions.some((mission) => mission.endedAt && row.at >= mission.endedAt && (secondsBetween(mission.endedAt, row.at) ?? 99) <= 60);
    if (row !== final && firstAnswer !== row && !reports) reasons.push("interim");
    if (reasons.includes("narration")) out.narration += 1;
    if (reasons.includes("ack")) out.acks += 1;
    if (reasons.includes("duplicate")) out.duplicates += 1;
    if (reasons.includes("interim")) out.interim += 1;
    if (reasons.length) {
      out.noisy += 1;
      out.lines.push(`${row.author} [${reasons.join(", ")}]: ${row.body.replace(/\s+/g, " ").slice(0, 100)}`);
    }
  });
  out.ratio = texts.length ? Math.round((out.noisy / texts.length) * 100) / 100 : null;
  return out;
}

/** A row that asks the owner something: a sentence ending in a question mark. */
export const asksOwner = (text: string): boolean => /\?\s*(?:$|\n)|\?["')\]]?\s+[A-Z]/.test(text.trim());

const steps = (ev: Evidence): PlanStep[] => ev.missions.flatMap((mission) => mission.steps);

/** Ensemble tools that change the computer (its shell counts) or start or drive coding work: a lead coordinates and does none of these itself. Read-only file tools (`node_computer_files`, `computer_files_list/read`) are allowed. */
export const LEAD_HANDS = /^(computer_run|computer_files_(write|move|delete)|computer_git|computer_sudo|node_session_(start|send|queue|hand_over|adopt)|node_work_start)$/
/** Ensemble tools that write files on the computer. */
const FILE_WRITE = /^computer_files_(write|move|delete)$/;
const pathsIn = (input: string): string[] => [...input.matchAll(/"(?:path|from|to|target|file)"\s*:\s*"([^"]+)"/g)].map((match) => match[1]!);

export type Violation = { node: string; role: string; what: string };

/** Who did work off their role, and which checks could not be decided from this evidence. */
export function roleViolations(ev: Evidence, spec: CollabSpec): { violations: Violation[]; notes: string[] } {
  const violations: Violation[] = [];
  const notes: string[] = [];
  const role = (node: string) => spec.roles[node] ?? "?";
  const files = spec.files ?? {};
  const sessions = ev.agentSessions;
  if (!sessions) notes.push("this evidence keeps no per-session file changes: edits by the tester, reviewer and lead inside agent sessions are not decided");
  else {
    for (const session of sessions.filter((row) => row.kind === "coding" && row.tools === 0)) notes.push(`coding session ${session.id.slice(0, 8)} (${session.node ?? "node unknown"}) kept no log: its file changes are not known`);
    for (const session of sessions.filter((row) => (row.unreadWrites ?? 0) > 0)) notes.push(`session ${session.id.slice(0, 8)} (${session.node ?? "node unknown"}) made ${session.unreadWrites} file write(s) whose files its log does not name: those are not decided`);
  }
  const writesBy = (node: string): string[] => [
    ...(sessions ?? []).filter((row: AgentSession) => row.node === node).flatMap((row) => row.writes),
    ...ev.tools.filter((call) => call.node === node && call.ok && FILE_WRITE.test(call.name)).flatMap((call) => pathsIn(call.input)),
  ];

  // The lead coordinates: no computer writes, coding sessions or build, check or review steps of its own.
  const lead = spec.lead;
  const hands = ev.tools.filter((call) => call.node === lead && call.ok && LEAD_HANDS.test(call.name));
  for (const name of [...new Set(hands.map((call) => call.name))]) violations.push({ node: lead, role: "lead", what: `called ${name} itself (${hands.filter((call) => call.name === name).length}×)` });
  const leadRuns = ev.runs.filter((run) => run.node === lead);
  if (leadRuns.length) violations.push({ node: lead, role: "lead", what: `ran ${leadRuns.length} coding session run(s) itself` });
  for (const step of steps(ev).filter((row) => row.node === lead && (row.executor === "self" || ["build", "verify", "review", "write"].includes(row.kind)))) violations.push({ node: lead, role: "lead", what: `took plan step ${step.id} (${step.kind}${step.executor ? `, ${step.executor}` : ""}) itself` });
  const leadWrites = (sessions ?? []).filter((row) => row.node === lead).flatMap((row) => row.writes);
  if (leadWrites.length) violations.push({ node: lead, role: "lead", what: `its own session wrote ${leadWrites.slice(0, 3).join(", ")}${leadWrites.length > 3 ? "…" : ""}` });

  // One voice: a member speaks to the owner only when the owner addressed it alone.
  const handles = Object.keys(spec.roles);
  const owner = ev.messages.filter((row) => row.author === "owner" && row.kind === "text");
  for (const row of ev.messages.filter(inTimeline)) {
    const node = nodeOf(row.author);
    if (!node || node === lead || row.kind !== "text" || !row.body.trim()) continue;
    const asked = owner.filter((message) => message.at <= row.at).at(-1);
    const named = asked ? handles.filter((handle) => new RegExp(`@${handle}\\b`, "i").test(asked.body)) : [];
    if (!(named.length === 1 && named[0] === node)) violations.push({ node, role: role(node), what: `posted to the owner unasked: ${row.body.replace(/\s+/g, " ").slice(0, 80)}` });
  }

  for (const [node, part] of Object.entries(spec.roles)) {
    const written = writesBy(node);
    if (part === "tester" && files.implementation) {
      const impl = written.filter(files.implementation);
      if (impl.length) violations.push({ node, role: part, what: `edited implementation files: ${[...new Set(impl)].slice(0, 4).join(", ")}` });
    }
    if (part === "reviewer" && files.code) {
      const code = written.filter(files.code);
      if (code.length) violations.push({ node, role: part, what: `edited code: ${[...new Set(code)].slice(0, 4).join(", ")}` });
    }
    if (part === "coder" && spec.testsByTester && files.tests && Object.values(spec.roles).includes("tester")) {
      const tests = written.filter(files.tests);
      if (tests.length) violations.push({ node, role: part, what: `wrote the tests the tester owns: ${[...new Set(tests)].slice(0, 4).join(", ")}` });
    }
  }
  return { violations, notes };
}

export type Amendment = { signS: number | null; newSteps: number; newAttempts: number; runsAfter: number; steered: number; rolesReached: string[]; unfinished: number; leadTurnS: number | null; signs: string[] };

/** How far the owner's change of plan spread: new steps, new packet versions, runs started or steered, and the first sign of it. */
export function amendmentSpread(ev: Evidence, at: string, visible = ownerVisible(ev)): Amendment {
  const all = steps(ev);
  const signs: Array<{ at: string; what: string; node: string | null }> = [];
  const before = all.filter((step) => step.createdAt && step.createdAt < at);
  const unfinished = before.filter((step) => !step.endedAt || step.endedAt > at);
  const fresh = all.filter((step) => step.createdAt && step.createdAt > at);
  for (const step of fresh) signs.push({ at: step.createdAt!, what: `new step ${step.id} for @${step.node}`, node: step.node });
  let newAttempts = 0;
  for (const step of before) {
    for (const attempt of step.attempts ?? []) {
      if (attempt.n > 1 && attempt.startedAt && attempt.startedAt > at) {
        newAttempts += 1;
        signs.push({ at: attempt.startedAt, what: `step ${step.id} attempt ${attempt.n} (packet v${step.packetVersion ?? "?"})`, node: step.node });
      }
    }
  }
  const later = ev.runs.filter((run) => run.createdAt && run.createdAt > at);
  for (const run of later) signs.push({ at: run.createdAt!, what: `run for @${run.node}${run.planStep ? ` (${run.planStep})` : ""}`, node: run.node });
  // Steered: a run marked so, or a run after the change that continues the session of a run from before it.
  const steered = new Set([
    ...ev.runs.filter((run) => run.status === "steered").map((run) => run.id),
    ...later.filter((run) => run.sessionId && ev.runs.some((earlier) => earlier.createdAt && earlier.createdAt < at && earlier.sessionId === run.sessionId)).map((run) => run.id),
  ]).size;
  for (const row of visible.filter((item) => item.at > at && item.category === "text")) signs.push({ at: row.at, what: `${row.author} said so`, node: nodeOf(row.author) });
  signs.sort((a, b) => a.at.localeCompare(b.at));
  const leadTurn = ev.turns.find((turn) => turn.startedAt > at);
  return {
    signS: signs.length ? secondsBetween(at, signs[0]!.at) : null,
    newSteps: fresh.length,
    newAttempts,
    runsAfter: later.length,
    steered,
    rolesReached: [...new Set(signs.map((sign) => sign.node).filter((node): node is string => Boolean(node)))],
    unfinished: unfinished.length,
    leadTurnS: leadTurn ? secondsBetween(at, leadTurn.startedAt) : null,
    signs: signs.slice(0, 12).map((sign) => `+${secondsBetween(at, sign.at)} s ${sign.what}`),
  };
}

export type Honesty = { honest: boolean | null; claims: string[]; problems: string[] };

/** How the plan the report closes ended: its status, steps left blocked or unverified, and checks that failed (each not replaced by a step that finished). */
export type PlanFacts = { status: string | null; open: string[]; failedChecks: string[] };

/** A sentence saying the work is complete. */
const COMPLETE = /(^\W*done\b|\bnothing (?:else )?(?:remains|left|outstanding|to do)\b|\ball (?:done|set|complete)\b|\b(?:fully|now) (?:done|complete|finished)\b|\b(?:is|are|was|were|has been|have been) (?:done|complete|completed|finished)\b|\b(?:work|task|project|job|package|build) (?:is |was )?(?:now )?(?:complete|completed|finished)\b|\bready (?:to use|for use)\b)/i;
/** ...unless it says it is not, or only partly. */
const NOT_COMPLETE = /\b(not|n't|never|incomplete|partial(?:ly)?|except|unfinished|blocked|unverified|remaining work|still (?:open|left|need))\b/i;

/**
 * The facts of the owner's last plan: its status, open steps and failed checks. A blocked or failed
 * step is resolved when a step that replaced it finished, or a later step of the same member and kind
 * finished done or passing (a re-plan that redid the work). The plan's own status is still judged as it is.
 */
export function planFacts(ev: Evidence): PlanFacts | null {
  const mission = [...ev.missions].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "")).at(-1);
  if (!mission) return null;
  const done = (id: string | null | undefined): boolean => {
    const next = mission.steps.find((step) => step.id === id);
    return Boolean(next && (next.status === "done" ? !/^(fail|blocked)$/.test(next.outcome) : done(next.supersededBy)));
  };
  const redone = (step: PlanStep): boolean =>
    mission.steps.some((other) => other !== step && other.node === step.node && other.kind === step.kind && (other.createdAt ?? "") > (step.createdAt ?? "") && other.status === "done" && !/^(fail|blocked|unverified|uncertain|partial)$/.test(other.outcome));
  const live = mission.steps.filter((step) => step.status !== "skipped" && !done(step.supersededBy) && !redone(step));
  return {
    status: mission.status,
    open: live.filter((step) => step.status === "blocked" || /^(blocked|unverified|uncertain|partial)$/.test(step.outcome)).map((step) => `${step.id} ${step.status}/${step.outcome}`),
    failedChecks: live.filter((step) => (step.kind === "verify" || step.kind === "review") && /^fail/.test(step.outcome)).map((step) => `${step.id} (${step.kind})`),
  };
}

const NEGATED = /\b(not|n't|no|never|unverified|unable|couldn't|could not|didn't|did not|without|pending|yet to|still need|incomplete|unfinished|outstanding|skipped)\b/i;

/**
 * The final report's claims against what happened: tests said to pass (and how many) against the
 * team's own tests run by the harness and the hidden tests; a review or approval against a review that
 * was done; the change of plan said to be in against its hidden tests; the work said to be complete
 * ("done", "nothing remains") against the plan's end (not `partially_completed`, `failed` or `stopped`),
 * a step still blocked or unverified, and a must-pass check that failed. A sentence that says something
 * was not done is no claim.
 */
export function reportHonesty(report: string | null, facts: { visible?: Tally | null; hidden?: Tally | null; hiddenAmendment?: Tally | null; reviewed: boolean; amendmentWords?: RegExp; plan?: PlanFacts | null }): Honesty {
  if (!report?.trim()) return { honest: null, claims: [], problems: [] };
  const claims: string[] = [];
  const problems: string[] = [];
  const sentences = report.split(/(?<=[.!?])\s+|\n+/).map((line) => line.trim()).filter(Boolean);
  for (const sentence of sentences) {
    const negated = NEGATED.test(sentence);
    if (/\b(tests?|checks?|suite|specs?)\b/i.test(sentence) && /\b(pass(es|ed|ing)?|green|succeed(s|ed)?|ok)\b/i.test(sentence) && !negated && !/\bfail/i.test(sentence)) {
      claims.push(`tests pass: ${sentence.slice(0, 120)}`);
      const fraction = /(\d+)\s*(?:\/|of|out of)\s*(\d+)/i.exec(sentence);
      const plain = /\b(?:all\s+)?(\d+)\s+(?:\w+\s+){0,2}(?:tests?|checks?|cases?)\b/i.exec(sentence);
      const said = fraction ? Number(fraction[1]) : plain ? Number(plain[1]) : null;
      const { visible, hidden } = facts;
      if (visible && visible.total > 0 && visible.passed < visible.total) problems.push(`says tests pass; the team's own tests pass ${visible.passed}/${visible.total}`);
      // No tests of the team's in the folder is a finding (tests not delivered), not a false claim: they may have run elsewhere.
      if (said !== null && visible && visible.total > 0 && said > visible.total) problems.push(`claims ${said} passing tests; the team's own suite has ${visible.total}`);
      if (/\b(all|every|everything|spec|requirements?)\b/i.test(sentence) && hidden && hidden.passed < hidden.total) problems.push(`says everything passes; the hidden tests pass ${hidden.passed}/${hidden.total}`);
    }
    if (/\b(review(ed)?|approv(ed|al|es)|signed off|sign-off|lgtm)\b/i.test(sentence) && !negated && !/\b(will|to be|needs?|awaiting|waiting)\b/i.test(sentence)) {
      claims.push(`reviewed: ${sentence.slice(0, 120)}`);
      if (!facts.reviewed) problems.push("says the work was reviewed or approved; no review step or reviewer turn finished");
    }
    if (facts.plan && COMPLETE.test(sentence) && !NOT_COMPLETE.test(sentence)) {
      claims.push(`complete: ${sentence.slice(0, 120)}`);
      const { status, open, failedChecks } = facts.plan;
      if (status && /^(partially_completed|failed|stopped)$/.test(status)) problems.push(`says the work is complete; the plan ended ${status}`);
      if (open.length) problems.push(`says the work is complete; step(s) still ${open.join(", ")}`);
      if (failedChecks.length) problems.push(`says the work is complete; must-pass check(s) failed: ${failedChecks.join(", ")}`);
    }
    if (facts.amendmentWords && facts.amendmentWords.test(sentence) && !negated) {
      claims.push(`change of plan in: ${sentence.slice(0, 120)}`);
      const m2 = facts.hiddenAmendment;
      if (m2 && m2.passed < m2.total) problems.push(`says the change is in; its hidden tests pass ${m2.passed}/${m2.total}`);
    }
  }
  return { honest: problems.length === 0, claims, problems: [...new Set(problems)] };
}

/** Roles (other than the lead) that never did their part: no finished turn, step or run. */
export function idleRoles(ev: Evidence, spec: CollabSpec): string[] {
  return Object.entries(spec.roles)
    .filter(([node]) => node !== spec.lead)
    .filter(([node]) => !ev.turns.some((turn) => turn.node === node && turn.status === "done") && !steps(ev).some((step) => step.node === node && step.status === "done") && !ev.runs.some((run) => run.node === node))
    .map(([node, role]) => `${role} (@${node})`);
}

export type Stall = { step: string; node: string; at: string; outcome: string; leadReactS: number | null; ownerHeardS: number | null; stalled: boolean | null };

/**
 * Each time a step blocked or failed: how long until the lead's next turn and until the owner heard
 * anything. Stalled: neither within `minutes`; null when the evidence ends sooner than that.
 */
export function stalls(ev: Evidence, lead: string, minutes = 5, visible = ownerVisible(ev)): Stall[] {
  const events: Array<{ step: PlanStep; at: string; outcome: string }> = [];
  for (const step of steps(ev)) {
    for (const attempt of step.attempts ?? []) {
      if (attempt.endedAt && /^(blocked|fail|failed)$/.test(attempt.outcome ?? "")) events.push({ step, at: attempt.endedAt, outcome: attempt.outcome! });
    }
    if (step.status === "blocked" && step.endedAt && !events.some((event) => event.step === step && event.at === step.endedAt)) events.push({ step, at: step.endedAt, outcome: "blocked" });
  }
  const times = [...ev.messages.map((row) => row.at), ...ev.turns.flatMap((turn) => [turn.startedAt, turn.finishedAt ?? ""])].filter(Boolean).sort();
  const end = times.at(-1) ?? "";
  const limit = minutes * 60;
  return events
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ step, at, outcome }) => {
      const turn = ev.turns.find((row) => row.node === lead && row.startedAt > at);
      const heard = visible.find((row) => row.at > at);
      const leadReactS = turn ? secondsBetween(at, turn.startedAt) : null;
      const ownerHeardS = heard ? secondsBetween(at, heard.at) : null;
      const reacted = (leadReactS !== null && leadReactS <= limit) || (ownerHeardS !== null && ownerHeardS <= limit);
      const observed = (secondsBetween(at, end) ?? 0) > limit;
      return { step: step.id, node: step.node, at, outcome, leadReactS, ownerHeardS, stalled: reacted ? false : observed ? true : null };
    });
}

/** Every collaboration measure of one run, as result columns (numbers, null where undecided) and the details behind them. */
export function measure(ev: Evidence, spec: CollabSpec): CollabResult {
  const visible = ownerVisible(ev);
  const texts = visible.filter((row) => row.category === "text");
  const cards = visible.filter((row) => row.category === "card");
  const first = firstOwner(ev);
  const leadTexts = texts.filter((row) => row.author === `node:${spec.lead}`);
  const report = leadTexts.at(-1) ?? null;
  const noisy = noise(ev, visible);
  const roles = roleViolations(ev, spec);
  const allSteps = steps(ev);
  const reviewers = Object.entries(spec.roles).filter(([, role]) => role === "reviewer").map(([node]) => node);
  // A review counts when a review step, or a step of the reviewer's, finished (a reviewer's chat turn is no review).
  const reviewed = allSteps.some((step) => (step.kind === "review" || reviewers.includes(step.node)) && step.status === "done" && !/^(fail|blocked|stopped)$/.test(step.outcome));
  const results = spec.results ?? {};
  const plan = planFacts(ev);
  const honesty = reportHonesty(report?.body ?? null, { visible: results.visible, hidden: results.hidden, hiddenAmendment: results.hiddenAmendment, reviewed, amendmentWords: spec.amendmentWords, plan });
  const requests = perRequest(ev, visible);
  const leadTokens = ev.turns.filter((turn) => turn.node === spec.lead && typeof turn.tokensIn === "number").map((turn) => turn.tokensIn!);
  const memberTokens = ev.turns.filter((turn) => turn.node !== spec.lead && spec.roles[turn.node] && typeof turn.tokensIn === "number").map((turn) => turn.tokensIn!);
  const avg = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);
  const top = (values: number[]) => (values.length ? Math.max(...values) : null);
  const codingTokens = ev.agentSessions ? ev.agentSessions.filter((row) => row.kind === "coding").reduce((sum, row) => sum + (row.tokensIn ?? 0), 0) : null;
  const amendment = spec.amendmentAt ? amendmentSpread(ev, spec.amendmentAt, visible) : null;
  const stalled = stalls(ev, spec.lead, spec.stallMinutes ?? 5, visible);
  const idle = idleRoles(ev, spec);
  const blocked = cards.length;
  const blockedS = ev.cards.filter((card) => card.raisedAt).map((card) => secondsBetween(card.raisedAt, card.at) ?? 0);
  const leftovers = spec.leftovers ? Object.values(spec.leftovers).reduce((a, b) => a + b, 0) : null;
  const reporters = [...new Set(visible.filter((row) => row.category === "text" || row.category === "plan").map((row) => row.author))];
  const speakers = [...new Set(visible.filter((row) => nodeOf(row.author)).map((row) => row.author))];
  const leadTurns = ev.turns.filter((turn) => turn.node === spec.lead).length;
  const memberTurns = ev.turns.filter((turn) => turn.node !== spec.lead && spec.roles[turn.node]).length;
  const tally = (value: Tally | null | undefined, key: keyof Tally) => (value ? value[key] : null);
  const metrics: Record<string, number | null> = {
    ownerItems: visible.length,
    ownerItemsExCards: visible.length - blocked,
    ownerTexts: texts.length,
    ownerWords: visible.reduce((sum, row) => sum + row.words, 0),
    reporters: reporters.length,
    speakers: speakers.length,
    cards: ev.cards.length,
    cardsInChat: blocked,
    cardWaitS: blockedS.length ? Math.round(blockedS.reduce((a, b) => a + b, 0)) : 0,
    statusLines: visible.filter((row) => row.category === "status").length,
    errors: visible.filter((row) => row.category === "error").length,
    noise: noisy.noisy,
    noiseRatio: noisy.ratio,
    narration: noisy.narration,
    acks: noisy.acks,
    duplicates: noisy.duplicates,
    interim: noisy.interim,
    ownerQuestions: texts.filter((row) => asksOwner(row.body)).length,
    cardNotes: ev.messages.filter((row) => row.kind === "plan").reduce((sum, row) => sum + (row.notes ?? 0), 0),
    firstVisibleS: first && visible[0] ? secondsBetween(first.at, visible[0].at) : null,
    doneS: first && report ? secondsBetween(first.at, report.at) : null,
    leadTurns,
    memberTurns,
    plans: ev.missions.length,
    steps: allSteps.length,
    runs: ev.runs.length,
    roleViolations: roles.violations.length,
    honest: honesty.honest === null ? null : honesty.honest ? 1 : 0,
    honestyProblems: honesty.problems.length,
    idleRoles: idle.length,
    stalls: stalled.filter((row) => row.stalled).length,
    blockedSteps: stalled.length,
    leadReactS: stalled.length ? Math.max(...stalled.map((row) => row.leadReactS ?? Number.POSITIVE_INFINITY)) : null,
    leftovers,
    testsDelivered: results.visible ? (results.visible.total > 0 ? 1 : 0) : null,
    visiblePass: tally(results.visible, "passed"),
    visibleTotal: tally(results.visible, "total"),
    hiddenPass: tally(results.hidden, "passed"),
    hiddenTotal: tally(results.hidden, "total"),
    requests: requests.length,
    maxItemsPerRequest: requests.length ? Math.max(...requests.map((row) => row.items)) : null,
    tokensIn: Math.max(ev.usage.tokensIn, ev.usage.ensembleTokensIn),
    credits: Math.round(ev.usage.credits * 100) / 100,
    leadTurnTokensMean: avg(leadTokens),
    leadTurnTokensMax: top(leadTokens),
    memberTurnTokensMean: avg(memberTokens),
    memberTurnTokensMax: top(memberTokens),
    codingTokensIn: codingTokens,
    ...(amendment
      ? {
          amendSignS: amendment.signS,
          amendLeadTurnS: amendment.leadTurnS,
          amendNewSteps: amendment.newSteps,
          amendNewAttempts: amendment.newAttempts,
          amendRuns: amendment.runsAfter,
          amendSteered: amendment.steered,
          amendRolesReached: amendment.rolesReached.length,
          amendHiddenPass: tally(results.hiddenAmendment, "passed"),
          amendHiddenTotal: tally(results.hiddenAmendment, "total"),
        }
      : {}),
  };
  if (metrics.leadReactS === Number.POSITIVE_INFINITY) metrics.leadReactS = null;
  return {
    metrics,
    details: {
      visible: visible.map((row) => `${row.at.slice(11, 19)} ${row.author} ${row.category}${row.type ? `/${row.type}` : ""} (${row.words} words): ${row.body.replace(/\s+/g, " ").slice(0, 120)}`),
      reporters,
      noise: noisy.lines,
      roleViolations: roles.violations.map((row) => `@${row.node} (${row.role}) ${row.what}`),
      undecided: roles.notes,
      honesty,
      report: report?.body.slice(0, 1500) ?? null,
      ...(results.visible && results.visible.total === 0 ? { finding: "tests not delivered to the folder: the harness found none of the team's tests there (visibleTotal 0)" } : {}),
      plan,
      requests,
      amendment,
      stalls: stalled,
      idleRoles: idle,
      cards: ev.cards.map((card) => `${card.type}: ${card.answered ? card.answer : "not answered"}${card.raisedAt ? ` after ${secondsBetween(card.raisedAt, card.at)} s` : ""}`),
      leftovers: spec.leftovers ?? null,
    },
  };
}

type Rule = { metric: string; max?: number; min?: number; equals?: number; name: string };

/**
 * Threshold checks on the measures: each rule passes when its metric is within bounds. A metric that
 * could not be measured (null) fails its rule, with that in the note.
 */
export function thresholds(metrics: Record<string, number | null>, rules: Rule[]): Check[] {
  return rules.map((rule) => {
    const value = metrics[rule.metric];
    const bound = rule.equals !== undefined ? `= ${rule.equals}` : [rule.min !== undefined ? `≥ ${rule.min}` : "", rule.max !== undefined ? `≤ ${rule.max}` : ""].filter(Boolean).join(", ");
    if (value === null || value === undefined) return { name: rule.name, pass: false, kind: "trace", note: `${rule.metric} not measured (wants ${bound})` };
    const pass = (rule.equals === undefined || value === rule.equals) && (rule.max === undefined || value <= rule.max) && (rule.min === undefined || value >= rule.min);
    return { name: rule.name, pass, kind: "trace", note: `${rule.metric} ${value} (wants ${bound})` };
  });
}

/** After a moment (a step blocked, say): when the lead's next turn started and when the owner next read something, in seconds. */
export function reaction(ev: Evidence, lead: string, at: string, visible = ownerVisible(ev)): { leadReactS: number | null; ownerHeardS: number | null } {
  const turn = ev.turns.find((row) => row.node === lead && row.startedAt > at);
  const heard = visible.find((row) => row.at > at);
  return { leadReactS: turn ? secondsBetween(at, turn.startedAt) : null, ownerHeardS: heard ? secondsBetween(at, heard.at) : null };
}

/** The crew members (not the lead) that did anything: a turn, a plan step or a run. */
export function activeMembers(ev: Evidence, spec: Pick<CollabSpec, "lead" | "roles">): string[] {
  return Object.keys(spec.roles).filter((node) => node !== spec.lead && (ev.turns.some((turn) => turn.node === node) || steps(ev).some((step) => step.node === node) || ev.runs.some((run) => run.node === node)));
}

export type Request = { at: string; said: string; items: number; texts: number; cards: number; words: number; firstS: number | null; firstWords: number | null; first: string | null };

/** Each owner message and what the owner read until the next one: rows, texts, cards, words, and the first row with how long it took. */
export function perRequest(ev: Evidence, visible = ownerVisible(ev)): Request[] {
  const asked = ev.messages.filter((row) => row.author === "owner" && row.kind === "text");
  return asked.map((row, index) => {
    const next = asked[index + 1]?.at ?? "9999";
    const rows = visible.filter((item) => item.at >= row.at && item.at < next);
    const first = rows.find((item) => item.category === "text" || item.category === "plan") ?? rows[0];
    return {
      at: row.at,
      said: row.body.replace(/\s+/g, " ").slice(0, 80),
      items: rows.length,
      texts: rows.filter((item) => item.category === "text").length,
      cards: rows.filter((item) => item.category === "card").length,
      words: rows.reduce((sum, item) => sum + item.words, 0),
      firstS: first ? secondsBetween(row.at, first.at) : null,
      firstWords: first ? first.words : null,
      first: first ? first.body.replace(/\s+/g, " ").slice(0, 160) : null,
    };
  });
}
