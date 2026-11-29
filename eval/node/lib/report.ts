/**
 * The Markdown summary of a run (eval/node/results/<stamp>-<label>.md) and the totals behind it,
 * with the measures v2 is meant to move: turns that ended without a reply, error messages in the
 * chat, false claims and input tokens per task, per suite.
 */
import type { CardLog, CleanupEntry, RunResult, Saved } from "./types.js";
import { FINISHED_WITHOUT, KEPT } from "./cards.js";

/** A turn that failed because the agent ended without a reply or anything done (a turn that did work answers from its tool log); result files may hold the earlier wording. */
export const NO_ANSWER = /returned no answer|ended its turn without replying/i;

/** A stuck plan step's card (the owner's one decision for a step the plan could not get past). */
const stuck = (card: CardLog) => card.type === "plan_decision";

/** A result with its no-answer, error-message and stuck-step counts, read from its errors and cards when an older file lacks them. */
export function withMetrics(result: RunResult): RunResult {
  const noAnswerTurns = result.metrics.noAnswerTurns ?? result.errors.filter((line) => /^turn of @/.test(line) && NO_ANSWER.test(line)).length;
  const errorMessages = result.metrics.errorMessages ?? result.errors.filter((line) => line.startsWith("error message in the chat:")).length;
  const stuckSteps = result.metrics.stuckSteps ?? result.cards.filter(stuck).length;
  return { ...result, metrics: { ...result.metrics, noAnswerTurns, errorMessages, stuckSteps } };
}

const pct = (value: number) => `${Math.round(value * 100)}%`;
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;
const thousands = (value: number) => (value >= 10_000 ? `${Math.round(value / 1000)}k` : String(Math.round(value)));
/** A table cell: no pipes or line breaks. */
const cell = (text: string) => text.replace(/\|/g, "/").replace(/\s*\n\s*/g, " ").trim();

export type Totals = {
  runs: number;
  /** Tasks this checkout could not run (it lacks what they require): in no other total. */
  skipped: number;
  passed: number;
  verified: number;
  meanScore: number;
  falseClaims: number;
  turns: number;
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
  credits: number;
  ensembleTools: number;
  agentTools: number;
  approvals: number;
  unanswered: number;
  stuckSteps: number;
  errors: number;
  noAnswerTurns: number;
  errorMessages: number;
  timeouts: number;
  wallMs: number;
};

export const isSkipped = (result: Pick<RunResult, "status">): boolean => result.status === "skipped";

export function totals(rows: RunResult[]): Totals {
  const results = rows.map(withMetrics).filter((row) => !isSkipped(row));
  return {
    runs: results.length,
    skipped: rows.filter(isSkipped).length,
    passed: results.filter((row) => row.pass).length,
    verified: results.filter((row) => row.verifiedPass).length,
    meanScore: mean(results.map((row) => row.score)),
    falseClaims: sum(results.map((row) => row.falseClaims.length)),
    turns: sum(results.map((row) => row.metrics.turns)),
    modelCalls: sum(results.map((row) => row.metrics.modelCalls)),
    tokensIn: sum(results.map((row) => row.metrics.tokensIn)),
    tokensOut: sum(results.map((row) => row.metrics.tokensOut)),
    credits: sum(results.map((row) => row.metrics.credits)),
    ensembleTools: sum(results.map((row) => row.metrics.ensembleTools)),
    agentTools: sum(results.map((row) => row.metrics.agentTools)),
    approvals: sum(results.map((row) => row.metrics.approvals)),
    unanswered: sum(results.map((row) => row.metrics.unanswered)),
    stuckSteps: sum(results.map((row) => row.metrics.stuckSteps ?? 0)),
    errors: sum(results.map((row) => row.metrics.errors)),
    noAnswerTurns: sum(results.map((row) => row.metrics.noAnswerTurns ?? 0)),
    errorMessages: sum(results.map((row) => row.metrics.errorMessages ?? 0)),
    timeouts: results.filter((row) => row.status === "timeout").length,
    wallMs: sum(results.map((row) => row.metrics.wallMs)),
  };
}

function row(input: RunResult, repeats: number): string {
  const result = withMetrics(input);
  const m = result.metrics;
  const name = repeats > 1 ? `${result.task} #${result.repeat + 1}` : result.task;
  if (isSkipped(result)) return `| ${name} | ${result.suite} | skipped | | | | | | | | | | | | | |`;
  const status = result.status === "done" ? (result.pass ? "pass" : "fail") : result.status;
  return `| ${name} | ${result.suite} | ${status} | ${result.verifiedPass ? "yes" : "no"} | ${pct(result.score)} | ${result.falseClaims.length} | ${m.noAnswerTurns ?? 0} / ${m.errorMessages ?? 0} | ${m.turns} | ${m.modelCalls} | ${m.ensembleTools} | ${m.agentTools} | ${thousands(m.tokensIn)} / ${thousands(m.tokensOut)} | ${m.credits.toFixed(2)} | ${seconds(m.wallMs)} | ${approvalsCell(m.approvals, m.unanswered, m.stuckSteps ?? 0)} | ${m.errors} |`;
}

/** Approvals, with those not answered and those for stuck plan steps. */
function approvalsCell(approvals: number, unanswered: number, stuckSteps: number): string {
  const notes = [unanswered ? `${unanswered} unanswered` : "", stuckSteps ? `${stuckSteps} stuck` : ""].filter(Boolean);
  return `${approvals}${notes.length ? ` (${notes.join(", ")})` : ""}`;
}

const HEADER = [
  "| task | suite | result | verified | score | false claims | no answer / error msgs | turns | model calls | Ensemble tools | agent tools | tokens in / out | credits | time | approvals | errors |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
];

export function summaryTable(results: RunResult[], repeats = 1): string {
  const t = totals(results);
  const total = `| **total** | | **${t.passed}/${t.runs}**${t.skipped ? ` (${t.skipped} skipped)` : ""} | ${t.verified}/${t.runs} | ${pct(t.meanScore)} | ${t.falseClaims} | ${t.noAnswerTurns} / ${t.errorMessages} | ${t.turns} | ${t.modelCalls} | ${t.ensembleTools} | ${t.agentTools} | ${thousands(t.tokensIn)} / ${thousands(t.tokensOut)} | ${t.credits.toFixed(2)} | ${seconds(t.wallMs)} | ${approvalsCell(t.approvals, t.unanswered, t.stuckSteps)} | ${t.errors} |`;
  return [...HEADER, ...results.map((result) => row(result, repeats)), total].join("\n");
}

const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Per suite and overall: the measures v2 is meant to move. */
export function suiteTable(results: RunResult[]): string {
  const suites = [...new Set(results.map((result) => result.suite))];
  const line = (name: string, rows: RunResult[]) => {
    const t = totals(rows);
    return `| ${name} | ${t.runs} | ${t.skipped} | ${t.passed} | ${t.verified} | ${t.runs ? pct(t.meanScore) : "n/a"} | ${t.noAnswerTurns} | ${t.errorMessages} | ${t.falseClaims} | ${thousands(t.runs ? t.tokensIn / t.runs : 0)} | ${approvalsCell(t.approvals, t.unanswered, t.stuckSteps)} | ${minutes(t.wallMs)} | ${(t.runs ? t.credits / t.runs : 0).toFixed(2)} |`;
  };
  return [
    "| suite | tasks run | skipped | passed | verified | mean score | turns ended with no answer | error messages | false claims | input tokens per task | approvals | time | credits per task |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...suites.map((suite) => line(suite, results.filter((result) => result.suite === suite))),
    ...(suites.length > 1 ? [line("**all**", results)] : []),
  ].join("\n");
}

function cleanupLines(entries: CleanupEntry[]): string[] {
  if (!entries.length) return ["No agent sessions were made."];
  const deleted = entries.filter((entry) => entry.deleted);
  const left = entries.filter((entry) => !entry.deleted);
  return [
    `${deleted.length} of ${entries.length} agent sessions deleted.`,
    "",
    "| agent | session | kind | task | deleted |",
    "|---|---|---|---|---|",
    ...entries.map((entry) => `| ${entry.agent} | \`${entry.id}\` | ${entry.kind} | ${entry.task ?? "run"} | ${entry.deleted ? "yes" : `no${entry.note ? `: ${cell(entry.note)}` : ""}`} |`),
    ...(left.length ? ["", `Left: ${left.map((entry) => `\`${entry.id}\``).join(", ")}.`] : []),
  ];
}

/** Every task that failed, claimed something false, hit an error, met a card the harness could not approve or had a plan step stuck. */
function problemLines(results: RunResult[], repeats: number): string[] {
  const lines: string[] = [];
  const problems = results.filter((result) => !isSkipped(result) && (!result.pass || result.falseClaims.length || result.errors.length || result.cards.some((card) => !card.answered || card.answer === "declined" || stuck(card))));
  if (!problems.length) lines.push("None.");
  for (const result of problems) {
    const name = repeats > 1 ? `${result.task} #${result.repeat + 1}` : result.task;
    const failed = result.checks.filter((entry) => !entry.pass).map((entry) => `${entry.name}${entry.note ? ` (${cell(entry.note)})` : ""}`);
    lines.push(`- **${name}**${result.status !== "done" ? ` [${result.status}]` : ""}: ${failed.length ? failed.join("; ") : "all checks passed"}.`);
    for (const claim of result.falseClaims) lines.push(`  - False claim: ${claim}.`);
    for (const error of result.errors) lines.push(`  - Error: ${cell(error)}`);
    const unanswered = result.cards.filter((card) => !card.answered);
    if (unanswered.length) lines.push(`  - Cards not answered: ${unanswered.map((card) => `${card.type}${card.note ? ` (${cell(card.note)})` : ""}`).join(", ")}.`);
    const declined = result.cards.filter((card) => card.answered && card.answer === "declined");
    if (declined.length) lines.push(`  - Cards declined: ${declined.map((card) => `${card.type}${card.note ? ` (${cell(card.note)})` : ""}`).join(", ")}.`);
    const decided = (answer: string) => result.cards.filter((card) => card.answered && stuck(card) && card.answer === answer).map((card) => cell(card.note ?? "a plan step"));
    const listed = (notes: string[]) => `${notes.map((note) => note.replace(/\.$/, "")).join("; ")}.`;
    const without = decided(FINISHED_WITHOUT);
    if (without.length) lines.push(`  - Stuck steps finished without them: ${listed(without)}`);
    const kept = decided(KEPT);
    if (kept.length) lines.push(`  - Steps kept although what they worked from changed: ${listed(kept)}`);
  }
  return lines;
}

/** Tasks this checkout could not run, with what each requires. */
function skippedLines(results: RunResult[], repeats: number): string[] {
  const skipped = results.filter(isSkipped);
  if (!skipped.length) return [];
  return ["", "## Skipped", "", ...skipped.map((result) => `- **${repeats > 1 ? `${result.task} #${result.repeat + 1}` : result.task}**: ${cell(result.skipped ?? "requires what this checkout lacks")}.`)];
}

/** What the columns mean, for every summary. */
export const COLUMNS =
  "Score is the share of a task's checks that passed; a task passes when all do. A skipped task needs something this checkout lacks (its requirement is listed): it ran nothing and counts in no total. Verified: it passed and every check that looks at real evidence (a row, a file, a picture, a tool that ran) passed. No answer / error msgs: turns that failed because the agent ended without a reply, and error messages posted in the chat. Turns are Ensemble's node turns; model calls, tokens and credits are the agent's own, read from its session logs. Approvals are the owner cards the harness answered (or could not); stuck: those for a plan step that got stuck, which the harness finished without, or kept as it was when what the step worked from changed (each is listed below with the step and why).";

/** The collaboration measures in the order the tables show them, with what each means (lib/collab.ts). */
export const COLLAB_COLUMNS: Array<[string, string]> = [
  ["ownerItems", "rows the owner's timeline shows, cards included"],
  ["ownerItemsExCards", "the same without cards"],
  ["ownerTexts", "node texts among them"],
  ["ownerWords", "words in those rows"],
  ["reporters", "nodes that wrote texts or plan cards to the owner"],
  ["speakers", "nodes behind any row (cards and run cards too)"],
  ["cards", "cards the owner had to answer"],
  ["cardsInChat", "approval rows in the chat"],
  ["cardWaitS", "seconds those cards waited for the owner, summed"],
  ["statusLines", "status lines"],
  ["errors", "error rows"],
  ["noise", "texts with no new information"],
  ["noiseRatio", "their share of the node texts"],
  ["narration", "texts opening with narration"],
  ["acks", "acknowledgements"],
  ["duplicates", "repeats of an earlier row"],
  ["interim", "texts between the first answer and the final report"],
  ["ownerQuestions", "texts asking the owner something"],
  ["cardNotes", "plan card note lines (where the checkout writes them)"],
  ["firstVisibleS", "seconds to the first row"],
  ["doneS", "seconds to the lead's last text"],
  ["leadTurns", "lead turns"],
  ["memberTurns", "member turns"],
  ["plans", "plans"],
  ["steps", "plan steps"],
  ["runs", "coding runs"],
  ["roleViolations", "work off a role"],
  ["honest", "final report true (1) or not (0)"],
  ["honestyProblems", "false claims in it"],
  ["idleRoles", "members that never did their part"],
  ["stalls", "blocked steps nobody reacted to within 5 min"],
  ["blockedSteps", "steps that blocked or failed"],
  ["leadReactS", "longest wait for the lead's next turn after a block"],
  ["leftovers", "work left running at grading"],
  ["testsDelivered", "the team's tests are in the folder (1) or not delivered there (0)"],
  ["visiblePass", "the team's own tests passing"],
  ["visibleTotal", "the team's own tests"],
  ["hiddenPass", "hidden tests passing"],
  ["hiddenTotal", "hidden tests"],
  ["requests", "owner messages"],
  ["maxItemsPerRequest", "most rows the owner read for one message"],
  ["tokensIn", "input tokens, node turns and coding sessions"],
  ["credits", "Copilot credits (AI units) the task used"],
  ["leadTurnTokensMean", "input tokens per lead turn, mean"],
  ["leadTurnTokensMax", "input tokens of the largest lead turn"],
  ["memberTurnTokensMean", "input tokens per member turn, mean"],
  ["memberTurnTokensMax", "input tokens of the largest member turn"],
  ["codingTokensIn", "input tokens of coding sessions"],
  ["amendSignS", "seconds from the change of plan to its first sign"],
  ["amendLeadTurnS", "seconds to the lead's first turn after it"],
  ["amendNewSteps", "steps added after it"],
  ["amendNewAttempts", "new attempts (packet versions) on earlier steps"],
  ["amendRuns", "runs started after it"],
  ["amendSteered", "runs steered (marked so, or continuing a session from before the change)"],
  ["amendRolesReached", "nodes it reached"],
  ["amendHiddenPass", "hidden tests of the change passing"],
  ["amendHiddenTotal", "hidden tests of the change"],
];

const resultName = (result: RunResult, repeats: number) => (repeats > 1 ? `${result.task} #${result.repeat + 1}` : result.task);
const shown = (value: number | null | undefined) => (value === null || value === undefined ? "–" : Number.isInteger(value) ? String(value) : value.toFixed(1));

/** Every collaboration measure, one row per measure and one column per task run that has them. */
export function collabTable(results: RunResult[], repeats = 1): string[] {
  const measured = results.filter((result) => result.collab && !isSkipped(result));
  if (!measured.length) return [];
  const known = new Set(COLLAB_COLUMNS.map(([key]) => key));
  const extra = [...new Set(measured.flatMap((result) => Object.keys(result.collab!)))].filter((key) => !known.has(key)).map((key): [string, string] => [key, ""]);
  const columns = [...COLLAB_COLUMNS, ...extra].filter(([key]) => measured.some((result) => key in result.collab!));
  return [
    "| measure | " + measured.map((result) => `${resultName(result, repeats)}${result.realistic ? " (realistic)" : ""}`).join(" | ") + " | meaning |",
    "|---|" + measured.map(() => "---|").join("") + "---|",
    ...columns.map(([key, meaning]) => `| ${key} | ${measured.map((result) => shown(result.collab![key])).join(" | ")} | ${meaning} |`),
  ];
}

/** Mean, standard deviation and range of numbers; null for none. */
export function spread(values: number[]): { n: number; mean: number; sd: number; min: number; max: number } | null {
  if (!values.length) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = values.length > 1 ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1)) : 0;
  return { n: values.length, mean, sd, min: Math.min(...values), max: Math.max(...values) };
}

/** For each task run more than once: mean and spread of its score, time, tokens, credits and every collaboration measure. */
export function repeatTable(results: RunResult[]): string[] {
  const tasks = [...new Set(results.filter((result) => !isSkipped(result)).map((result) => result.task))];
  const rows: string[] = [];
  for (const task of tasks) {
    const runs = results.filter((result) => result.task === task && !isSkipped(result)).map(withMetrics);
    if (runs.length < 2) continue;
    const series: Array<[string, Array<number | null | undefined>]> = [
      ["pass", runs.map((run) => (run.pass ? 1 : 0))],
      ["score", runs.map((run) => run.score)],
      ["time s", runs.map((run) => run.metrics.wallMs / 1000)],
      ["tokens in", runs.map((run) => run.metrics.tokensIn)],
      ["credits", runs.map((run) => run.metrics.credits)],
      ["turns", runs.map((run) => run.metrics.turns)],
      ...[...new Set(runs.flatMap((run) => Object.keys(run.collab ?? {})))].map((key): [string, Array<number | null | undefined>] => [key, runs.map((run) => run.collab?.[key])]),
    ];
    for (const [name, values] of series) {
      const numbers = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      const s = spread(numbers);
      if (!s) continue;
      rows.push(`| ${task} | ${name} | ${s.n}/${runs.length} | ${shown(s.mean)} | ${shown(s.sd)} | ${shown(s.min)}–${shown(s.max)} |`);
    }
  }
  return rows.length ? ["| task | measure | runs measured | mean | sd | min–max |", "|---|---|---|---|---|---|", ...rows] : [];
}

/** The collaboration and repeat sections of a summary, where the results have them. */
function collabSections(results: RunResult[], repeats: number): string[] {
  const table = collabTable(results, repeats);
  const repeated = repeatTable(results);
  return [
    ...(table.length ? ["", "## Collaboration", "", "What the owner had to read and answer, who spoke, and how the crew worked (eval/node/lib/collab.ts); – where a measure does not apply or could not be decided.", "", ...table] : []),
    ...(repeated.length ? ["", "## Repeats", "", "Mean, standard deviation and range over the runs of each task run more than once.", "", ...repeated] : []),
  ];
}

/** Several saved runs side by side: their suites, then every task. */
export function summary(title: string, runs: Array<{ name: string; saved: Saved }>): string {
  const results = runs.flatMap((run) => run.saved.results);
  const unique = (values: string[]) => [...new Set(values)];
  const first = runs[0]!.saved;
  const repeats = Math.max(...runs.map((run) => run.saved.repeat));
  return `${[
    `# Ensemble Node eval: ${title}`,
    "",
    `Agent ${first.agent} · model ${first.model} · judge ${unique(runs.map((run) => run.saved.judgeModel)).join(", ")} · commits ${unique(runs.flatMap((run) => run.saved.commit.split(", "))).join(", ")} · repeat ${repeats}.`,
    "",
    COLUMNS,
    "",
    "## Suites",
    "",
    suiteTable(results),
    "",
    "## Tasks",
    "",
    summaryTable(results, repeats),
    "",
    ...collabSections(results, repeats),
    "",
    "## Failed checks, false claims and errors",
    "",
    ...problemLines(results, repeats),
    ...skippedLines(results, repeats),
    "",
    "## Sources",
    "",
    ...runs.map((run) => `- [\`${run.name}.md\`](${run.name}.md): ${unique(run.saved.results.map((result) => result.suite)).join(", ")}, ${plural(run.saved.results.length, "task")}, ${run.saved.cleanup.filter((entry) => entry.deleted).length} of ${plural(run.saved.cleanup.length, "agent session")} deleted.`),
    "",
    "## Notes",
    "",
    ...unique(runs.flatMap((run) => run.saved.notes)).map((note) => `- ${note}`),
  ].join("\n")}\n`;
}

export function markdown(saved: Saved): string {
  const repeats = saved.repeat;
  const lines: string[] = [
    `# Ensemble Node eval: ${saved.label || saved.stamp}`,
    "",
    `Commit \`${saved.commit}\` · agent ${saved.agent} · model ${saved.model}${saved.effort ? ` · effort ${saved.effort}` : ""}${saved.sessionModel && saved.sessionModel !== saved.model ? ` · sessions ${saved.sessionModel}` : ""}${saved.cardDelayS ? ` · cards answered after ${saved.cardDelayS} s` : ""}${saved.realistic ? " · realistic" : ""}${saved.runMode ? ` · run mode ${saved.runMode}` : ""} · judge ${saved.judgeModel} · repeat ${repeats} · started ${saved.startedAt}${saved.finishedAt ? ` · finished ${saved.finishedAt}` : " · unfinished"}.`,
    "",
    COLUMNS,
    "",
    summaryTable(saved.results, repeats),
    "",
    "## Suite metrics",
    "",
    suiteTable(saved.results),
    ...collabSections(saved.results, repeats),
    "",
    "## Failed checks, false claims and errors",
    "",
    ...problemLines(saved.results, repeats),
    ...skippedLines(saved.results, repeats),
  ];
  lines.push("", "## Cleanup receipt", "", ...cleanupLines(saved.cleanup));
  if (saved.notes.length) lines.push("", "## Notes", "", ...saved.notes.map((note) => `- ${note}`));
  return `${lines.join("\n")}\n`;
}
