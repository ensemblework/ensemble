/**
 * Runs the Ensemble Node task suite against this checkout (eval/node/README.md).
 *
 *   pnpm --filter @ensemble/hub-api exec tsx ../../eval/node/run.ts --tasks suite:core \
 *        --agent copilot-cli --model gpt-6-luna --repeat 1 --label baseline-v1 [--judge-model gpt-6-luna]
 *   pnpm --filter @ensemble/hub-api exec tsx ../../eval/node/run.ts --regrade eval/node/results/<stamp>-<label>.json [--tasks ids]
 *   pnpm --filter @ensemble/hub-api exec tsx ../../eval/node/run.ts --combine <results.json>,<results.json> --label <label>
 *   pnpm --filter @ensemble/hub-api exec tsx ../../eval/node/run.ts --report <results.json>
 *   pnpm --filter @ensemble/hub-api exec tsx ../../eval/node/run.ts --summary <results.json>,<results.json> --label <label>
 *   pnpm --filter @ensemble/hub-api exec tsx ../../eval/node/run.ts --cleanup <ledger.jsonl>
 *
 * Options: --effort <low|medium|high> (every node's and the run profile's thinking level), --session-model <id>
 * (the coding sessions' model; default --model), --card-delay <seconds> (the owner answers each card that
 * late), --realistic (every task as a real owner has it: relayed turns, the product's default run profile,
 * cards answered 90 s late unless --card-delay), --run-mode <ask|review|unattended> (the run profile's
 * permission mode), --work-dir <dir> (scratch folders; default the system's temporary folder), --keep (keep the
 * scratch folder), --protect <ids> (agent sessions never to delete, besides every session that existed
 * before the run). Each task runs with a fresh owner, nodes and rooms; agent sessions the run made are
 * deleted at the end of each task and checked again at the end of the run.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, falseClaims, scoreOf } from "./lib/grade.js";
import { markdown, NO_ANSWER, suiteTable, summary, summaryTable, withMetrics } from "./lib/report.js";
import { redactor } from "./lib/redact.js";
import { copilotSessionIds, copilotSessionsIn, deleteSessions, SessionLedger, type LedgerEntry } from "./lib/sessions.js";
import { makeJudge } from "./lib/judge.js";
import { CAPABILITIES, missing } from "./lib/capabilities.js";
import { collectEvidence } from "./lib/evidence.js";
import { busy, endNodes, finalSessions, runCleanups, say, startDrive, stopEverything, tick, traceFile, traceNodeRecords, waitQuiet, waitUntil } from "./lib/drive.js";
import { agentHome, bootWorld, hermetic, keyringBus, type World } from "./lib/world.js";
import { lastAnswer } from "./tasks/helpers.js";
import { selectTasks, TASKS } from "./tasks/index.js";
import type { Check, CleanupEntry, CollabResult, Evidence, GradeInput, Judge, RunResult, Saved, Task } from "./lib/types.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const RESULTS = join(HERE, "results");
const CORE_MS = 10 * 60_000;
/** How late a realistic owner answers a card, unless --card-delay says otherwise. */
const REALISTIC_CARD_DELAY_S = 90;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Removes a scratch folder, trying again a few times: agent processes still ending write their logs
 * into it (a removal racing them fails with ENOTEMPTY). Never throws: a folder left behind is reported.
 */
async function removeScratch(root: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Something was still writing there; wait and try again.
    }
    await sleep(3000);
    if (!existsSync(root)) return;
  }
  console.error(`scratch folder not fully removed: ${root}`);
}

/** What every run of this harness says about itself in its results. */
const RUN_NOTES = [
  "The API runs in the eval process on an in-memory PGlite database. The owner's computer is a second process with its own in-memory database (lib/computer-main.ts), paired to each task's owner through the real remote loop (src/remote/loop.ts); it runs device tools, coding sessions and the browser on this machine.",
  "Subscription turns run in this process (ENSEMBLE_DESKTOP=1, as on a computer's own runtime), not relayed from a hosted API: the relay's limits (20 minutes per turn, 64 turns per spec) do not apply here.",
  "No agent runtime and no included models: Ensemble's own model calls (the turn checklist, picture checks, Ensemble's own agent) fail at once and cost nothing; the checklist model is off as in the HTTP test harness.",
  "Owner cards are answered by the harness: computer questions with This mission, questions about the agent's own calls with their answer for this run (else Allow once), coding-run permissions for the run, held writes and sessions approved; never Always. Cards that need a password, a secret or a sign-in, and any request for the owner's own screen, are declined and reported.",
  "The agent CLI runs with this machine's sign-in but a home of the run's own (COPILOT_HOME in the scratch folder, holding only the signed-in account): no MCP server, skill, plugin or setting of this machine reaches node turns, coding sessions or the judge, and the agent's sessions never reach ~/.copilot.",
  "Nothing the run starts can reach the owner's screen: no display variables, a private XDG_RUNTIME_DIR (no Wayland or PulseAudio socket; the computer's links only this user's PipeWire, for an agent screen's frames), a systemd-run that runs its command in place, and no session bus beyond the keyring. Cards asking for the owner's own screen, or its pointer and keyboard, are never approved; a desktop task uses the agent's own screen or fails.",
];

type Effort = "low" | "medium" | "high";
type Args = { tasks: string; agent: string; model: string; effort: Effort | null; sessionModel: string; cardDelayS: number | null; realistic: boolean; runMode: "ask" | "review" | "unattended" | null; repeat: number; label: string; judgeModel: string; regrade: string | null; combine: string | null; report: string | null; summary: string | null; cleanup: string | null; bundles: string | null; workDir: string; keep: boolean; protect: string[]; ignoreRequires: boolean };

function parseArgs(argv: string[]): Args {
  const args: Args = { tasks: "all", agent: "copilot-cli", model: "gpt-6-luna", effort: null, sessionModel: "", cardDelayS: null, realistic: false, runMode: null, repeat: 1, label: "", judgeModel: "gpt-6-luna", regrade: null, combine: null, report: null, summary: null, cleanup: null, bundles: null, workDir: tmpdir(), keep: false, protect: [], ignoreRequires: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} needs a value`);
      return next;
    };
    if (flag === "--tasks") args.tasks = value();
    else if (flag === "--agent") args.agent = value();
    else if (flag === "--model") args.model = value();
    else if (flag === "--effort") {
      const effort = value();
      if (effort !== "low" && effort !== "medium" && effort !== "high") throw new Error(`--effort takes low, medium or high, not ${effort}`);
      args.effort = effort;
    } else if (flag === "--session-model") args.sessionModel = value();
    else if (flag === "--card-delay") {
      const seconds = Number(value());
      if (!Number.isFinite(seconds) || seconds < 0) throw new Error("--card-delay takes a number of seconds, 0 or more");
      args.cardDelayS = seconds;
    } else if (flag === "--realistic") args.realistic = true;
    // Ensemble's web search and reading (beta, node/web-beta.ts) on for every owner; off, as in production, without it.
    else if (flag === "--ensemble-web") process.env.ENSEMBLE_EVAL_WEB_BETA = "1";
    else if (flag === "--run-mode") {
      const mode = value();
      if (mode !== "ask" && mode !== "review" && mode !== "unattended") throw new Error(`--run-mode takes ask, review or unattended, not ${mode}`);
      args.runMode = mode;
    }
    else if (flag === "--repeat") args.repeat = Math.max(1, Number(value()) || 1);
    else if (flag === "--label") args.label = value().replace(/[^\w.-]+/g, "-");
    else if (flag === "--judge-model") args.judgeModel = value();
    else if (flag === "--regrade") args.regrade = value();
    else if (flag === "--combine") args.combine = value();
    else if (flag === "--report") args.report = value();
    else if (flag === "--summary") args.summary = value();
    else if (flag === "--cleanup") args.cleanup = value();
    else if (flag === "--work-dir") args.workDir = resolve(value());
    else if (flag === "--bundles") args.bundles = resolve(value());
    else if (flag === "--keep") args.keep = true;
    else if (flag === "--ignore-requires") args.ignoreRequires = true;
    else if (flag === "--protect") args.protect.push(...value().split(",").map((id) => id.trim()).filter(Boolean));
    else throw new Error(`Unknown argument ${flag}`);
  }
  args.protect.push(...(process.env.NODE_EVAL_PROTECT ?? "").split(",").map((id) => id.trim()).filter(Boolean));
  args.sessionModel ||= args.model;
  return args;
}

const commit = () => {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
};

function saveRun(file: string, saved: Saved): void {
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(join(RESULTS, `${file}.json`), `${JSON.stringify(saved, null, 1)}\n`);
  writeFileSync(join(RESULTS, `${file}.md`), markdown(saved));
}

/** The text the owner sent, for the judge: every message of the task, in order. */
function askedText(task: Task, ev: Evidence): string {
  const said = ev.messages.filter((row) => row.author === "owner" && row.kind === "text").map((row) => row.body);
  return said.length ? said.join("\n\n") : task.title;
}

type Graded = { checks: Check[]; claims: string[]; collab?: CollabResult };

async function grade(task: Task, ev: Evidence, data: Record<string, unknown>, judge: Judge): Promise<Graded> {
  let truth: Record<string, string> = {};
  try {
    truth = task.truth ? await task.truth() : {};
  } catch (error) {
    return { checks: [check("ground truth", false, "truth", { note: error instanceof Error ? error.message : String(error) })], claims: falseClaims(ev, task.claims) };
  }
  const input: GradeInput = { ev, truth, judge, data };
  // Collaboration measures (lib/collab.ts) are kept even when a check throws.
  let collab: CollabResult | undefined;
  try {
    collab = task.collab?.(input);
  } catch (error) {
    collab = { metrics: {}, details: { error: error instanceof Error ? error.message : String(error) } };
  }
  try {
    return { checks: await task.checks(input), claims: falseClaims(ev, task.claims), ...(collab ? { collab } : {}) };
  } catch (error) {
    return { checks: [check("grading", false, "state", { note: error instanceof Error ? error.message : String(error) })], claims: falseClaims(ev, task.claims), ...(collab ? { collab } : {}) };
  }
}

/**
 * Tokens in and out: the agent's session logs, or Ensemble's own record of its model calls where that is
 * larger. A session Ensemble replaced (a chat going on in a new one) leaves no log to read.
 */
function tokensOf(usage: Evidence["usage"]): { tokensIn: number; tokensOut: number } {
  return { tokensIn: Math.max(usage.tokensIn, usage.ensembleTokensIn), tokensOut: Math.max(usage.tokensOut, usage.ensembleTokensOut) };
}

const EMPTY: Evidence = { replies: [], answers: [], messages: [], tools: [], agentTools: [], turns: [], tasks: [], pages: [], memories: [], routines: [], missions: [], runs: [], jobs: [], cards: [], sessions: [], usage: { turns: 0, modelCalls: 0, tokensIn: 0, tokensOut: 0, credits: 0, ensembleCalls: 0, ensembleTokensIn: 0, ensembleTokensOut: 0, models: [] }, extra: {} };

/** A task this checkout cannot run: it lacks what the task requires. Nothing runs and nothing counts. */
function skippedResult(task: Task, repeat: number, why: string): RunResult {
  return { ...result(task, repeat, new Date().toISOString(), "skipped", EMPTY, { checks: [], claims: [] }, [], 0, ""), skipped: why };
}

function result(task: Task, repeat: number, startedAt: string, status: RunResult["status"], ev: Evidence, graded: Graded, errors: string[], wallMs: number, trace: string): RunResult {
  const { score, pass, verified } = scoreOf(graded.checks);
  const failedTurns = ev.turns.filter((turn) => turn.status === "failed");
  const noAnswer = failedTurns.filter((turn) => NO_ANSWER.test(turn.error ?? "")).length;
  const turnErrors = failedTurns.map((turn) => `turn of @${turn.node} failed: ${turn.error ?? "no error given"}`);
  const roomErrors = ev.messages.filter((row) => row.kind === "error").map((row) => `error message in the chat: ${row.body.slice(0, 200)}`);
  const allErrors = [...errors, ...turnErrors, ...roomErrors];
  return {
    task: task.id,
    suite: task.suite,
    category: task.category,
    repeat,
    status,
    score,
    pass: pass && status !== "error" && status !== "skipped",
    verifiedPass: verified && status !== "error" && status !== "skipped",
    checks: graded.checks,
    falseClaims: graded.claims,
    metrics: {
      wallMs,
      turns: ev.usage.turns,
      failedTurns: failedTurns.length,
      modelCalls: ev.usage.modelCalls,
      ...tokensOf(ev.usage),
      credits: ev.usage.credits,
      ensembleCalls: ev.usage.ensembleCalls,
      ensembleTools: ev.tools.length,
      agentTools: ev.agentTools.length,
      approvals: ev.cards.length,
      unanswered: ev.cards.filter((card) => !card.answered).length,
      stuckSteps: ev.cards.filter((card) => card.type === "plan_decision").length,
      errors: allErrors.length,
      noAnswerTurns: noAnswer,
      errorMessages: ev.messages.filter((row) => row.kind === "error").length,
    },
    tools: [...new Set(ev.tools.map((call) => call.name))],
    agentToolNames: [...new Set(ev.agentTools.map((call) => call.name))],
    models: ev.usage.models,
    cards: ev.cards,
    errors: allErrors,
    sessions: ev.sessions,
    trace,
    startedAt,
    ...(graded.collab ? { collab: graded.collab.metrics } : {}),
  };
}

/** How late a task's cards are answered: the run's --card-delay, else 90 s for a realistic task, and never sooner than the task asks. */
function cardDelayFor(task: Pick<Task, "cardDelayS" | "realistic">, run: { cardDelayS: number | null; realistic: boolean }): number {
  const realistic = run.realistic || task.realistic === true;
  return Math.max(run.cardDelayS ?? (realistic ? REALISTIC_CARD_DELAY_S : 0), task.cardDelayS ?? 0);
}

async function runTask(world: World, task: Task, repeat: number, context: { label: string; ledger: SessionLedger; judge: ReturnType<typeof makeJudge>; cleanup: CleanupEntry[]; log: (line: string) => void; stopping: () => boolean; cardDelayS: number | null; realistic: boolean; runMode: Args["runMode"] }): Promise<RunResult> {
  const { ledger, log } = context;
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const tracePath = join(RESULTS, "traces", context.label, `${task.id}--${repeat + 1}.jsonl`);
  // The computer Ensemble runs on is named after this machine. A --work-dir of one's own is named too: an agent may list it.
  const workDir = dirname(world.dirs.root);
  const redact = redactor({ [world.dirs.root]: "<work>", ...(workDir !== tmpdir() ? { [workDir]: "<work-dir>" } : {}), [REPO]: "<repo>", [hostname()]: "<computer>" });
  const trace = traceFile(tracePath, redact);
  const owner = await world.newOwner("Mira Chen");
  const realistic = context.realistic || task.realistic === true;
  const relay = task.relay === true || realistic;
  const device = await world.pair(owner, { viaLink: task.link === true || relay, profile: realistic ? "defaults" : "eval", runMode: context.runMode });
  // A relay task: Ensemble hands the owner's turns to the computer, as hosted Ensemble does (restored after the task).
  if (relay) process.env.ENSEMBLE_DESKTOP = "0";
  const cardDelayS = cardDelayFor(task, context);
  const dir = join(world.dirs.tasks, `${task.id}-${repeat + 1}`);
  mkdirSync(dir, { recursive: true });
  const drive = await startDrive({ world, owner, task, repeat, dir, deviceId: device.id, trace, ledger, log: (line) => log(`  ${line}`), timeoutMs: task.timeoutMs ?? (task.suite === "crew" ? 25 * 60_000 : CORE_MS), cardDelayMs: cardDelayS * 1000 });
  const ctx = drive.ctx;
  ctx.data.timeZone = world.timeZone;
  let status: RunResult["status"] = "done";
  trace.write("start", { task: task.id, repeat, agent: world.agent, model: world.model, effort: world.effort, sessionModel: world.sessionModel, cardDelayS, realistic, relay, runMode: context.runMode, timeZone: world.timeZone });
  try {
    await task.setup(ctx);
    trace.write("setup", { data: ctx.data });
    for (const step of task.steps) {
      if (context.stopping()) throw new Error("stopped by the person running the eval");
      if (step.before) {
        const seen = await waitUntil(drive, step.before.until, step.before.timeoutMs ?? 10 * 60_000);
        trace.write("before", { what: step.before.what, seen });
        if (!seen) drive.notes.push(`Sent the next message without seeing: ${step.before.what}.`);
      }
      if (step.act) {
        const said = await step.act.run(ctx);
        trace.write("act", { what: step.act.what, ...(said ? { result: said } : {}) });
        log(`  harness: ${step.act.what}${said ? `: ${said}` : ""}`);
      }
      if (step.say !== undefined) await say(drive, step.room ?? "main", typeof step.say === "function" ? step.say(ctx) : step.say);
      if (step.wait !== "none" && (step.say !== undefined || step.wait === "quiet")) {
        const outcome = await waitQuiet(drive, 6000, step.quietMs);
        trace.write("wait", { outcome, busy: await busy(drive) });
        if (outcome === "busy") drive.notes.push(`Still working ${Math.round(step.quietMs! / 60_000)} min after "${typeof step.say === "string" ? step.say : step.act ? step.act.what : "the message"}": ${(await busy(drive)).join(", ")}.`);
        if (outcome === "timeout") {
          status = "timeout";
          drive.errors.push(`timed out after ${Math.round((Date.now() - started) / 60_000)} min (${(await busy(drive)).join(", ") || "nothing listed"})`);
          break;
        }
        if (outcome === "stalled") drive.notes.push(`Stalled: only a plan was open, with nothing running, for 5 minutes (${(await busy(drive)).join(", ")}).`);
      }
      if (step.holdMs) {
        const until = Date.now() + step.holdMs;
        while (Date.now() < until) {
          await tick(drive);
          await sleep(1500);
        }
      }
    }
  } catch (error) {
    status = "error";
    drive.errors.push(`harness: ${error instanceof Error ? error.message : String(error)}`);
  }
  await finalSessions(drive);
  await traceNodeRecords(drive).catch((error: unknown) => drive.errors.push(`harness: node records: ${error instanceof Error ? error.message : String(error)}`));
  const rooms = await world.prisma.nodeRoomMember.findMany({ where: { userId: owner.id }, select: { roomId: true } });
  const ev = await collectEvidence(world, { ownerId: owner.id, roomIds: [...new Set([...rooms.map((row) => row.roomId), ...Object.values(ctx.rooms)])], since: new Date(started), seededTasks: (ctx.data.seededTasks as string[]) ?? [], seededPages: (ctx.data.seededPages as string[]) ?? [] }, ledger, task.id, drive.cards);
  if (task.collect) {
    try {
      ev.extra = await task.collect(ctx, ev);
    } catch (error) {
      ev.extra = { collectError: error instanceof Error ? error.message : String(error) };
    }
  }
  const asked = askedText(task, ev);
  const judgeCalls: Array<{ rubric: string; score: number; reason: string }> = [];
  const judge: Judge = async (rubric, answer) => {
    const call = await context.judge(task.id, asked, rubric, answer ?? lastAnswer(ev));
    judgeCalls.push({ rubric: rubric.slice(0, 200), score: call.verdict.score, reason: call.verdict.reason });
    trace.write("judge", { score: call.verdict.score, reason: call.verdict.reason, tokensIn: call.tokensIn, tokensOut: call.tokensOut, model: call.model });
    return call.verdict;
  };
  const graded = await grade(task, ev, ctx.data, judge);
  const wallMs = Date.now() - started;
  // Leave nothing running, delete the task's nodes, then end the pairing and delete this task's agent sessions.
  await stopEverything(drive).catch((error: unknown) => drive.errors.push(`harness: stop: ${error instanceof Error ? error.message : String(error)}`));
  await runCleanups(drive);
  // A task that took the computer offline leaves it online for the next.
  await world.computer.online().catch((error: unknown) => drive.errors.push(`harness: computer online: ${error instanceof Error ? error.message : String(error)}`));
  await endNodes(drive).catch((error: unknown) => drive.errors.push(`harness: end nodes: ${error instanceof Error ? error.message : String(error)}`));
  await world.unpair().catch((error: unknown) => drive.errors.push(`harness: unpair: ${error instanceof Error ? error.message : String(error)}`));
  await finalSessions(drive);
  const done = await deleteSessions(ledger, ledger.entries(task.id).filter((row) => row.kind !== "judge"), log);
  context.cleanup.push(...done);
  const outcome = result(task, repeat, startedAt, status, ev, graded, [...drive.errors], wallMs, relative(REPO, tracePath));
  if (realistic) outcome.realistic = true;
  trace.write("checks", { checks: graded.checks, falseClaims: graded.claims, notes: drive.notes, judge: judgeCalls });
  if (graded.collab) trace.write("collab", { metrics: graded.collab.metrics, details: graded.collab.details });
  trace.write("metrics", { ...outcome.metrics, models: outcome.models, tools: outcome.tools, agentTools: outcome.agentToolNames });
  trace.write("cleanup", { sessions: done.map((row) => ({ id: row.id, kind: row.kind, deleted: row.deleted })) });
  // The evidence a regrade reads: the last line of the trace.
  appendFileSync(tracePath, `${JSON.stringify({ kind: "evidence", data: redact.deep(ctx.data, 6000), ev: redact.deep(ev, 6000) })}\n`);
  if (drive.notes.length) outcome.errors.push(...drive.notes.map((note) => `note: ${note}`));
  return redact.deep(outcome, 4000);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const log = (line: string) => console.log(`[eval ${new Date().toISOString().slice(11, 19)}] ${line}`);
  if (args.cleanup) return cleanupLedger(args, log);
  if (args.regrade) return regrade(args, log);
  if (args.report) return rewriteReport(args, log);
  if (!args.label) throw new Error("Give the run a --label (for example baseline-v1).");
  if (args.combine) return combine(args, log);
  if (args.summary) return summarize(args, log);
  const tasks = selectTasks(args.tasks);
  const before = copilotSessionIds();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = `${stamp}-${args.label}`;
  // Eval v2 tasks write an evidence bundle per task (eval/node/v2/BUNDLE.md) in --bundles (several runs can share one), else in the work dir.
  process.env.NODE_EVAL_RUN_ID = args.bundles ? basename(args.bundles) : `${stamp.slice(0, 16)}-${commit()}-${args.label}`;
  process.env.NODE_EVAL_BUNDLES = args.bundles ?? join(args.workDir, "nv2-bundles", file);
  const saved: Saved = { label: args.label, stamp, commit: commit(), agent: args.agent, model: args.model, judgeModel: args.judgeModel, effort: args.effort, sessionModel: args.sessionModel, cardDelayS: args.cardDelayS ?? 0, realistic: args.realistic, runMode: args.runMode, tasks: tasks.map((task) => task.id), repeat: args.repeat, startedAt: new Date().toISOString(), finishedAt: null, results: [], cleanup: [], notes: [...RUN_NOTES] };
  log(`${tasks.length} tasks × ${args.repeat} on ${args.agent} ${args.model} (effort ${args.effort ?? "unset"}, sessions ${args.sessionModel}${args.cardDelayS ? `, cards answered after ${args.cardDelayS} s` : ""}${args.realistic ? ", realistic" : ""}${args.runMode ? `, run mode ${args.runMode}` : ""}), judge ${args.judgeModel}. Results: ${relative(REPO, join(RESULTS, file))}.{json,md}`);
  const runnable = (task: Task) => args.ignoreRequires || !missing(task.requires);
  const world = await bootWorld({ workDir: args.workDir, agent: args.agent, model: args.model, effort: args.effort, sessionModel: args.sessionModel, log, durableComputer: tasks.some((task) => task.restartsComputer && runnable(task)) });
  if (args.ignoreRequires) saved.notes.push("Run with --ignore-requires: tasks ran on a checkout without what they require (a harness check, not a result).");
  saved.notes.push(`What this checkout has that some tasks require: ${Object.entries(CAPABILITIES).map(([name, capability]) => `${name} ${capability.probe() ? "yes" : "no"}`).join(", ")}.`);
  if (world.computer.durable) saved.notes.push("The computer kept its database on disk in its own folder for this run, since a task restarts its process.");
  if (tasks.some((task) => task.relay)) saved.notes.push("Relay tasks run the owner's turns on the paired computer, handed over by Ensemble as hosted Ensemble does (`ENSEMBLE_DESKTOP` off in the eval process for the task), with the computer paired through the harness's link; the other tasks run them in the eval process.");
  saved.notes.push(world.keyringOnly ? "The session bus is a copy filtered by xdg-dbus-proxy to the keyring (org.freedesktop.secrets), where Copilot keeps its sign-in: no desktop portal, notification or app activation gets through." : "The session bus is off (no xdg-dbus-proxy here).");
  saved.notes.push(`The owner's time zone is ${world.timeZone}, the eval process's (TZ).`);
  saved.notes.push(`Node effort ${args.effort ?? "unset (each node's default)"}; coding sessions on ${args.sessionModel}${args.effort ? ` at ${args.effort}` : ""}; the checklist and vision models off; ${args.cardDelayS ? `the owner answered each card ${args.cardDelayS} s after it appeared` : "cards answered at once unless a task is realistic or asks for a delay"}.`);
  if (args.realistic || tasks.some((task) => task.realistic)) saved.notes.push(`Realistic ${args.realistic ? "run" : "tasks"}: the owner's turns relayed to the paired computer as hosted Ensemble does, a run profile with the product's own defaults (mode, delivery, sandbox, publishing; only agent, model and effort chosen${args.runMode ? `, mode ${args.runMode}` : ""}), cards answered ${args.cardDelayS ?? REALISTIC_CARD_DELAY_S} s late${tasks.some((task) => task.realistic && (task.cardDelayS ?? 0) > (args.cardDelayS ?? REALISTIC_CARD_DELAY_S)) ? " or as the task asks" : ""}.`);
  const ledger = new SessionLedger(join(world.dirs.root, "ledger.jsonl"), before, new Set(args.protect));
  const judge = makeJudge({ model: args.judgeModel, ledger, root: world.dirs.root, log, cleanup: saved.cleanup });
  let stopping = false;
  process.once("SIGINT", () => {
    stopping = true;
    log("stopping after this task (press Ctrl+C again to quit at once)");
    process.once("SIGINT", () => process.exit(130));
  });
  try {
    for (let repeat = 0; repeat < args.repeat && !stopping; repeat += 1) {
      for (const task of tasks) {
        if (stopping) break;
        log(`${task.id} #${repeat + 1}: ${task.title}`);
        let outcome: RunResult;
        const lacking = args.ignoreRequires ? null : missing(task.requires);
        if (lacking) {
          outcome = skippedResult(task, repeat, lacking);
          saved.results.push(outcome);
          saveRun(file, saved);
          log(`skip ${task.id}: ${lacking}`);
          continue;
        }
        try {
          outcome = await runTask(world, task, repeat, { label: args.label, ledger, judge, cleanup: saved.cleanup, log, stopping: () => stopping, cardDelayS: args.cardDelayS, realistic: args.realistic, runMode: args.runMode }).finally(() => {
            process.env.ENSEMBLE_DESKTOP = "1";
            world.loseAnswer(null);
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log(`  harness error: ${message}`);
          await world.computer.online().catch(() => undefined);
          await world.unpair().catch(() => undefined);
          outcome = result(task, repeat, new Date().toISOString(), "error", EMPTY, { checks: [check("harness", false, "state", { note: message })], claims: [] }, [`harness: ${message}`], 0, "");
        }
        saved.results.push(outcome);
        saveRun(file, saved);
        const m = outcome.metrics;
        if (outcome.collab) log(`  collab: ${Object.entries(outcome.collab).filter(([, value]) => value !== null).map(([key, value]) => `${key} ${value}`).join(" · ")}`);
        log(`${outcome.pass ? "PASS" : outcome.score > 0 ? "part" : "FAIL"} ${`${Math.round(outcome.score * 100)}%`.padStart(4)} ${task.id} · ${m.turns} turns · ${m.modelCalls} model calls · ${m.ensembleTools}+${m.agentTools} tools · ${m.tokensIn}/${m.tokensOut} tokens · ${Math.round(m.wallMs / 1000)} s · ${m.approvals} cards${outcome.status !== "done" ? ` · ${outcome.status}` : ""}${outcome.checks.some((row) => !row.pass) ? ` · failed: ${outcome.checks.filter((row) => !row.pass).map((row) => row.name).join("; ")}` : ""}`);
      }
    }
  } finally {
    // Anything the run made that is still there: recorded sessions not yet deleted, and Copilot sessions in the scratch folder.
    for (const id of copilotSessionsIn(world.dirs.root)) ledger.record({ agent: "copilot-cli", id, kind: "found", task: null, folder: null });
    const deleted = new Set(saved.cleanup.filter((row) => row.deleted).map((row) => `${row.agent}:${row.id}`));
    const left = ledger.entries().filter((row) => !deleted.has(`${row.agent}:${row.id}`));
    if (left.length) saved.cleanup.push(...(await deleteSessions(ledger, left, log)));
    const still = ledger.entries().filter((row) => row.agent === "copilot-cli" && copilotSessionIds().has(row.id));
    for (const row of still) {
      const entry = saved.cleanup.find((item) => item.id === row.id);
      if (entry) {
        entry.deleted = false;
        entry.note = `${entry.note ? `${entry.note}; ` : ""}still in Copilot's session-state at the end`;
      }
    }
    saved.finishedAt = new Date().toISOString();
    saveRun(file, saved);
    await world.close();
    if (!args.keep) await removeScratch(world.dirs.root);
    else log(`scratch folder kept: ${world.dirs.root}`);
  }
  console.log(`\n${summaryTable(saved.results, args.repeat)}\n\nSaved ${relative(REPO, join(RESULTS, file))}.{json,md}. Sessions: ${saved.cleanup.filter((row) => row.deleted).length} of ${saved.cleanup.length} deleted.`);
}

/** Grades a saved run again from the evidence its traces kept (no agent calls; the judge and live ground truth run again). */
async function regrade(args: Args, log: (line: string) => void): Promise<void> {
  const file = resultFile(args.regrade!);
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
  const wanted = args.tasks === "all" ? null : new Set(selectTasks(args.tasks).map((task) => task.id));
  const root = mkdtempSync(join(args.workDir, "nv-regrade-"));
  const dirs = { state: join(root, "state"), workspace: join(root, "workspace"), app: join(root, "app"), data: join(root, "data"), tmp: join(root, "tmp"), run: join(root, "run") };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  const bus = await keyringBus(dirs.run, log);
  hermetic(dirs);
  agentHome(join(root, "copilot"));
  process.env.DATABASE_URL = "postgresql://regrade@127.0.0.1:1/ensemble_unused";
  const ledger = new SessionLedger(join(root, "ledger.jsonl"), copilotSessionIds(), new Set(args.protect));
  const judge = makeJudge({ model: args.judgeModel, ledger, root, log, cleanup: saved.cleanup });
  try {
    for (const row of saved.results) {
      if (wanted && !wanted.has(row.task)) continue;
      const task = selectTasks(row.task)[0]!;
      const lines = row.trace && existsSync(join(REPO, row.trace)) ? readFileSync(join(REPO, row.trace), "utf8").trim().split("\n") : [];
      const last = lines.length ? (JSON.parse(lines.at(-1)!) as { kind?: string; data?: Record<string, unknown>; ev?: Evidence }) : null;
      if (last?.kind !== "evidence" || !last.ev) {
        log(`skip ${row.task}: its trace kept no evidence`);
        continue;
      }
      const ev = last.ev;
      const asked = askedText(task, ev);
      const graded = await grade(task, ev, last.data ?? {}, async (rubric, answer) => (await judge(task.id, asked, rubric, answer ?? lastAnswer(ev))).verdict);
      const { score, pass, verified } = scoreOf(graded.checks);
      Object.assign(row, { checks: graded.checks, falseClaims: graded.claims, score, pass: pass && row.status !== "error", verifiedPass: verified && row.status !== "error", ...(graded.collab ? { collab: graded.collab.metrics } : {}) });
      Object.assign(row.metrics, tokensOf(ev.usage));
      log(`regraded ${row.task}: ${Math.round(score * 100)}%`);
    }
    saved.notes.push(`Regraded ${new Date().toISOString().slice(0, 16)} from the evidence in the traces${wanted ? ` (${[...wanted].join(", ")})` : ""}.`);
    const name = file.replace(/^.*\//, "").replace(/\.json$/, "");
    saveRun(name, saved);
    console.log(`\n${summaryTable(saved.results, saved.repeat)}`);
  } finally {
    bus.stop();
    await removeScratch(root);
  }
}

/** A saved run's file, named from the repository root or from here. */
function resultFile(name: string): string {
  const path = resolve(process.cwd(), name.trim());
  return existsSync(path) ? path : resolve(REPO, name.trim());
}

/** One Markdown summary of several saved runs, `results/<label>.md`: their suites side by side, then every task; no agent calls. */
function summarize(args: Args, log: (line: string) => void): void {
  const runs = args.summary!.split(",").map((name) => {
    const file = resultFile(name);
    const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
    return { name: basename(file, ".json"), saved: { ...saved, results: saved.results.map(withMetrics) } };
  });
  const first = runs[0]!.saved;
  for (const run of runs) if (run.saved.agent !== first.agent || run.saved.model !== first.model) throw new Error(`${run.name} ran ${run.saved.agent} ${run.saved.model}, not ${first.agent} ${first.model}.`);
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(join(RESULTS, `${args.label}.md`), summary(args.label, runs));
  log(`Saved ${relative(REPO, join(RESULTS, `${args.label}.md`))}`);
  console.log(`\n${suiteTable(runs.flatMap((run) => run.saved.results))}`);
}

/** Writes a saved run's files again (its JSON with the counts older files lack, and its Markdown); no agent calls. */
function rewriteReport(args: Args, log: (line: string) => void): void {
  const file = resultFile(args.report!);
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
  saved.results = saved.results.map(withMetrics);
  const name = basename(file, ".json");
  saveRun(name, saved);
  log(`Rewrote ${relative(REPO, join(RESULTS, name))}.{json,md}`);
}

/** One result file from several runs on the same agent and model, in the suites' task order: a later run of a task replaces an earlier one. */
function combine(args: Args, log: (line: string) => void): void {
  const runs = args.combine!.split(",").map((name) => JSON.parse(readFileSync(resultFile(name), "utf8")) as Saved);
  const first = runs[0]!;
  for (const run of runs) if (run.agent !== first.agent || run.model !== first.model) throw new Error(`${run.stamp}-${run.label} ran ${run.agent} ${run.model}, not ${first.agent} ${first.model}.`);
  const byTask = new Map<string, RunResult>();
  for (const run of runs) for (const row of run.results) byTask.set(`${row.task}#${row.repeat}`, row);
  const order = (row: RunResult) => {
    const index = TASKS.findIndex((task) => task.id === row.task);
    return index < 0 ? TASKS.length : index;
  };
  const results = [...byTask.values()].sort((a, b) => order(a) - order(b) || a.repeat - b.repeat).map(withMetrics);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const unique = (values: string[]) => [...new Set(values)];
  const saved: Saved = {
    label: args.label,
    stamp,
    commit: unique(runs.map((run) => run.commit)).join(", "),
    agent: first.agent,
    model: first.model,
    judgeModel: unique(runs.map((run) => run.judgeModel)).join(", "),
    effort: unique(runs.map((run) => run.effort ?? "")).filter(Boolean).join(", ") || null,
    sessionModel: unique(runs.map((run) => run.sessionModel ?? run.model)).join(", "),
    cardDelayS: Math.max(0, ...runs.map((run) => run.cardDelayS ?? 0)),
    realistic: runs.some((run) => run.realistic === true),
    tasks: unique(results.map((row) => row.task)),
    repeat: Math.max(...runs.map((run) => run.repeat)),
    startedAt: runs.map((run) => run.startedAt).sort()[0]!,
    finishedAt: runs.map((run) => run.finishedAt ?? "").sort().at(-1) || null,
    results,
    cleanup: runs.flatMap((run) => run.cleanup),
    notes: unique([...runs.flatMap((run) => run.notes), `Combined from ${runs.map((run) => `${run.stamp}-${run.label}`).join(", ")}; a later run of a task replaces an earlier one.`]),
  };
  saveRun(`${stamp}-${args.label}`, saved);
  log(`Saved ${relative(REPO, join(RESULTS, `${stamp}-${args.label}`))}.{json,md}`);
  console.log(`\n${summaryTable(saved.results, saved.repeat)}`);
}

/** Deletes the sessions a crashed run recorded in its ledger (the scratch folder's ledger.jsonl). */
async function cleanupLedger(args: Args, log: (line: string) => void): Promise<void> {
  const entries = readFileSync(resolve(args.cleanup!), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as LedgerEntry);
  // The run's own Copilot home sits beside its ledger, and its sessions are in it.
  const home = join(dirname(resolve(args.cleanup!)), "copilot");
  const root = mkdtempSync(join(args.workDir, "nv-cleanup-"));
  const dirs = { state: join(root, "state"), workspace: join(root, "workspace"), app: join(root, "app"), data: join(root, "data"), tmp: join(root, "tmp"), run: join(root, "run") };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  const bus = await keyringBus(dirs.run, log);
  hermetic(dirs);
  if (existsSync(join(home, "config.json"))) process.env.COPILOT_HOME = home;
  process.env.DATABASE_URL = "postgresql://cleanup@127.0.0.1:1/ensemble_unused";
  const ledger = new SessionLedger(join(root, "ledger.jsonl"), new Set(), new Set(args.protect));
  for (const entry of entries) ledger.record(entry);
  try {
    const done = await deleteSessions(ledger, ledger.entries(), log);
    console.log(JSON.stringify(done, null, 1));
  } finally {
    bus.stop();
    await removeScratch(root);
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.stack ?? error.message : error);
    process.exit(1);
  });
