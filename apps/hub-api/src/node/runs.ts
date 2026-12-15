/**
 * Follows the computer jobs nodes started (docs/35 §8). Ensemble's job queue does the work and
 * keeps the record; this only mirrors its status onto the run card and, when the job ends, wakes
 * the node to report the result, unless a newer call of the node took the run over (`quiet`).
 *
 * A worker that reported a structured result (the run's report_result tool, or .ensemble/result.json:
 * WorkspaceJob.report) ends its plan step directly with it: no node turn paraphrases it (B7, B8). What
 * the harness observed (agent, model asked, sent and reported, computer, session) goes into the report's
 * provenance over the worker's own claims. A run from an earlier attempt of its step changes nothing (B1
 * fencing).
 *
 * A run's end is taken once: its `reportedAt` is set in the same transaction as what the end causes (the
 * step's result, or the outbox row that wakes its node), so a crash or a second watcher never loses or
 * repeats it.
 */
import type { FastifyInstance } from "fastify";
import type { NodeRun, Prisma } from "@prisma/client";
import { truncateText } from "../lib/text.js";
import { closeEndedWork, decisionBus } from "../lib/decisions.js";
import { sseHub } from "../lib/sse.js";
import { abortAllTurns, recoverTurns, type TurnRequest } from "./queue.js";
import { updateMessageData, updateMessageDataIf } from "./store.js";
import { LOGIN_CARD, loginCardClosed } from "./logins.js";
import { sweepHelpers } from "./helpers.js";
import { finishStep, kickMissions, loadPlan, runIsStale, stepPending, stepRow } from "./plans.js";
import { askForReport } from "./dispatch.js";
import { sessionRestartOf } from "../workspace/session-continuity.js";
import { evidenceOf } from "../evidence/store.js";
import { startOutbox, stopOutbox } from "./outbox.js";
import { parseReport, type Provenance, type StepReport } from "./report.js";
import { startRoutines } from "./routines.js";
import { refreshRunCard, settingsLine, storedSettings } from "./settings.js";
import { startWatchdog, stopWatchdog } from "./watchdog.js";
import { pollWatches } from "./agents-tab.js";
import { closeRunDecisions } from "./run-decisions.js";
import { sessionDeletionOf } from "../workspace/sessions.js";
import { parseCompletion, verifiedOf, verifiedReport, type Completion, type Verified } from "../workspace/completion.js";

export const RUN_ENDED = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
/** How often run states are mirrored: a run's end reaches its node within this time. */
const EVERY_MS = Number(process.env.ENSEMBLE_NODE_RUN_POLL_MS ?? 3_000) || 3_000;

let timer: ReturnType<typeof setInterval> | null = null;
let polling = false;

type JobView = {
  id: string;
  runId: string | null;
  status: string;
  progress: string | null;
  summary: string | null;
  error: string | null;
  report: Prisma.JsonValue | null;
  context: Prisma.JsonValue;
  task: { title: string; status: string } | null;
  device: { name: string } | null;
};

export async function pollRuns(app: FastifyInstance): Promise<void> {
  if (polling) return;
  polling = true;
  const prisma = app.prisma;
  try {
    const runs = await prisma.nodeRun.findMany({ where: { reportedAt: null }, orderBy: { createdAt: "asc" }, take: 200 });
    if (!runs.length) return;
    const jobs = await prisma.workspaceJob.findMany({
      where: { id: { in: runs.map((row) => row.jobId) } },
      select: { id: true, runId: true, status: true, progress: true, summary: true, error: true, report: true, context: true, task: { select: { title: true, status: true } }, device: { select: { name: true } } },
    });
    const byId = new Map(jobs.map((row) => [row.id, row as JobView]));
    const cardIds = runs.map((row) => row.messageId).filter((id): id is string => Boolean(id));
    const cards = new Map((await prisma.nodeMessage.findMany({ where: { id: { in: cardIds } } })).map((row) => [row.id, row]));
    for (const run of runs) {
      await followRun(app, run, byId.get(run.jobId) ?? null, run.messageId ? cards.get(run.messageId) ?? null : null).catch((error: unknown) =>
        app.log.error({ err: error, runId: run.id }, "Could not follow a node run"),
      );
    }
  } finally {
    polling = false;
  }
}

const RAN: Record<string, string> = { pass: "passed", fail: "failed", not_run: "not run", uncertain: "uncertain" };

/** What Ensemble's runs of a run's checks showed, for its node, and why its task was not marked done when it was not. */
function checksNote(completion: Completion | null, verified: Verified | null, taskStatus: string | null): string {
  if (!verified || !completion) return "";
  const runs = completion.checks.runs.slice(0, 8).map((run) => `${RAN[run.verdict]} ${run.id ? `${run.id} ` : ""}${truncateText(run.command, 200)}${run.verdict !== "pass" && run.reason ? ` (${truncateText(run.reason, 300)})` : ""}`);
  // The owner's own done stands (workspace/completion.ts settleTask): say what the checks showed without contradicting it.
  const ownersDone = taskStatus === "done" && verified !== "passed";
  return [
    `Ensemble ran its checks again: ${runs.join("; ")}.`,
    ownersDone ? `Its owner marked the task done; it stays done, though its checks ${verified === "failed" ? "failed" : "could not be confirmed"}. Say so${verified === "failed" ? ", with the failure" : ""}.` : "",
    !ownersDone && verified === "failed" ? "The task was not marked done: its checks failed. Say so, with the failure, then fix the work or say what is next: never change the check, its files or what it keeps between runs (a marker or log it writes) to get a pass." : "",
    !ownersDone && verified === "not_verified" ? "The task was not marked done: it is finished, not verified, until its checks are confirmed. Say so; never call it done." : "",
  ].filter(Boolean).join("\n");
}

async function followRun(app: FastifyInstance, run: NodeRun, job: JobView | null, card: Awaited<ReturnType<FastifyInstance["prisma"]["nodeMessage"]["findUnique"]>>): Promise<void> {
  const prisma = app.prisma;
  const status = job?.status ?? "cancelled";
  const shown = (card?.data ?? {}) as Record<string, unknown>;
  const progress = job?.progress ?? null;
  const report = parseReport(job?.report ?? null);
  // What Ensemble's runs of its checks showed (workspace/completion.ts): its card and its node say the same.
  const completion = RUN_ENDED.has(status) && job?.runId ? parseCompletion((await prisma.run.findUnique({ where: { id: job.runId }, select: { completion: true } }))?.completion) : null;
  const verified = status === "succeeded" ? verifiedOf(completion?.checks) : null;
  if (card && (shown.status !== status || shown.progress !== progress || (RUN_ENDED.has(status) && (shown.summary !== (job?.summary ?? null) || (report && !shown.report) || (verified && shown.verified !== verified))))) {
    // Read again just before writing, with the evidence rows, so an upload meanwhile is never dropped.
    const fresh = (await prisma.nodeMessage.findUnique({ where: { id: card.id } })) ?? card;
    await updateMessageData(prisma, fresh, {
      evidence: await evidenceOf(prisma, run.jobId, run.userId),
      status,
      progress,
      summary: job?.summary ?? null,
      error: job?.error ? truncateText(job.error, 500) : null,
      computer: job?.device?.name ?? (shown.computer as string | null) ?? null,
      ...(report ? { report } : {}),
      ...(verified ? { verified } : {}),
    });
  }
  const ended = RUN_ENDED.has(status);
  if (status !== run.status) await prisma.nodeRun.update({ where: { id: run.id }, data: { status } });
  // Its questions in the chat close with it (node/run-decisions.ts), and so do its sign-ins; Needs me hears it.
  if (ended) await closeRunDecisions(app, run.jobId).catch((error: unknown) => app.log.warn({ err: error, runId: run.id }, "Could not close a run's questions in the chat"));
  if (ended) await closeRunRequests(app, run).catch((error: unknown) => app.log.warn({ err: error, runId: run.id }, "Could not close a run's requests"));
  // The card's settings (as asked, sent and reported by the agent) and its session's queue follow the job.
  if (status !== run.status || ended || shown.progress !== progress) await refreshRunCard(prisma, run).catch((error: unknown) => app.log.warn({ err: error, runId: run.id }, "Could not refresh a run card"));
  if (!ended) return;
  const taken = () => prisma.nodeRun.updateMany({ where: { id: run.id, reportedAt: null }, data: { reportedAt: new Date() } });
  if (sessionDeletionOf(job?.context)) {
    if (run.planId && run.planStep) {
      const step = await stepRow(prisma, run.planId, run.planStep);
      if (step?.status === "working") await finishStep(app, run.planId, run.planStep, { status: "blocked", outcome: "blocked", result: "Your owner requested deletion of this agent session. Its work was stopped; project files were kept.", attempt: step.attempt }, { claimRun: run.id });
    }
    await taken();
    return;
  }
  // A newer call took this run over (steer, replace, stop, pause): the node already knows.
  if (typeof shown.quiet === "string" || (await runIsStale(prisma, run))) {
    // A run from an earlier attempt of its step: the step has moved on.
    await taken();
    return;
  }
  const step = run.planId && run.planStep ? { planId: run.planId, planStep: run.planStep } : null;
  const observed = report ? await provenanceOf(prisma, run, job) : null;
  const worker: StepReport | null = report && observed ? { ...report, provenance: { ...report.provenance, ...observed } } : report;
  // A step ends with Ensemble's own runs of its checks, not the worker's word.
  const reported = worker ? verifiedReport(worker, completion) : null;

  // The worker reported its result: the step ends with it, unless the run's session still has queued work.
  if (step && reported && reported.outcome !== "blocked" && status === "succeeded") {
    const row = await stepRow(prisma, step.planId, step.planStep);
    if (row && row.status === "working" && !(await stepPending(prisma, step.planId, step.planStep, { except: run.id }))) {
      await finishStep(app, step.planId, step.planStep, { status: "done", result: reported.summary, report: reported, attempt: row.attempt }, { claimRun: run.id });
      await taken();
      return;
    }
  }

  // Handed straight from its packet and ended without its result: the same session is asked once before its node judges (B8).
  if (step && !report && status === "succeeded" && typeof shown.told === "string" && !shown.reportAsked) {
    const row = await stepRow(prisma, step.planId, step.planStep);
    if (row?.status === "working" && !(await stepPending(prisma, step.planId, step.planStep, { except: run.id })) && (await askForReport(app, run, card?.body ?? null))) {
      await taken();
      return;
    }
  }
  // A step its node has not seen yet (it went straight to the agent): the node is told what the step is.
  const plan = step && typeof shown.told === "string" ? await loadPlan(prisma, step.planId) : null;
  const planStep = plan?.data.steps.find((row) => row.id === step?.planStep);

  const title = job?.task?.title ?? card?.body ?? "the task";
  const words =
    status === "succeeded"
      ? verified === "passed"
        ? "finished, and its checks passed when Ensemble ran them again"
        : verified === "failed"
          ? "finished, but its checks failed when Ensemble ran them again"
          : verified === "not_verified"
            ? "finished, not verified: Ensemble could not confirm its checks"
            : "finished"
      : status === "failed"
        ? "failed"
        : status === "interrupted"
          ? "was interrupted"
          : "was cancelled";
  const queued = run.sessionId
    ? await prisma.nodeRun.findMany({ where: { sessionId: run.sessionId, nodeId: run.nodeId, reportedAt: null, id: { not: run.id } }, orderBy: { createdAt: "asc" }, select: { jobId: true } })
    : [];
  const next = queued.length
    ? await prisma.workspaceJob.findMany({ where: { id: { in: queued.map((row) => row.jobId) }, status: { in: ["queued", "claimed", "running", "waiting_approval"] } }, select: { task: { select: { title: true } } } })
    : [];
  const named = run.direct ? `“${title.replace(/[“”]/g, "")}”` : `[${title.replace(/[[\]]/g, "")}](ensemble://task/${run.taskId})`;
  // The session it was sent to no longer existed (deleted in the agent's app, or in Ensemble): the agent did not remember it.
  const ranJob = await prisma.workspaceJob.findUnique({ where: { id: run.jobId }, select: { id: true, kind: true, provider: true, continueFromJobId: true, context: true } });
  const restart = ranJob ? await sessionRestartOf(prisma, ranJob).catch(() => null) : null;
  // A crew member's step with a coding session goes on in that session, or ends with a report (node/member-tier.ts).
  const crewStep = Boolean(step && run.sessionId && (await prisma.nodeRoom.findUnique({ where: { id: run.roomId }, select: { kind: true } }))?.kind === "crew");
  const request: TurnRequest = {
    nodeId: run.nodeId,
    roomId: run.roomId,
    reason: "run",
    triggerMessageId: null,
    note: [
      `The ${run.sessionId ? "session" : "computer"} run for ${named} ${words}.${run.sessionId ? ` (Its session's id, for your tools only: ${run.sessionId}.)` : ""}`,
      restart
        ? `Its agent's earlier conversation ${restart === "gone" ? "no longer existed in the agent (deleted or expired there)" : restart === "busy" ? "was held open in the agent's own app (the ChatGPT app) the whole time it waited" : "had been deleted"}, so it worked in a new conversation from the task's brief and the earlier task's summary: it did not remember what was said before. Say so if it matters.`
        : "",
      report ? `The agent reported: ${report.outcome}. ${truncateText(report.summary, 1500)}${report.checks?.length ? `\nChecks: ${report.checks.map((check) => `${check.verdict} ${check.name}`).join("; ")}` : ""}` : "",
      checksNote(completion, verified, job?.task?.status ?? null),
      job?.summary ? `Its summary: ${truncateText(job.summary, 3000)}` : "",
      await evidenceLine(prisma, run),
      job?.error ? `Error: ${truncateText(job.error, 800)}` : "",
      run.settings ? `Run settings: ${settingsLine(storedSettings((await prisma.nodeRun.findUnique({ where: { id: run.id }, select: { settings: true } }))?.settings ?? run.settings))}.` : "",
      next.length ? `Still queued in this session: ${next.map((row) => `“${row.task.title}”`).join(", ")}; it goes on by itself.` : "",
      // A fix's report names what was wrong, so the owner learns the cause, not only that it works now.
      status === "succeeded" && !step ? "When this was a fix, your reply names what was wrong (the cause) in one line." : "",
      planStep ? `Your step (${planStep.kind}), which Ensemble handed straight to the agent: ${truncateText(planStep.brief.replace(/\s+/g, " "), 800)}` : "",
      crewStep
        ? "This run was for your plan step. Go on in its coding session, never on the computer yourself: if it finished the step, report it with node_step_report (outcome, summary, commit, checks); if it did not say what it did, or work is left, send its session the next message (node_session_send: “Report your result with report_result”, or the remaining work) and reply (no reply); if the step cannot be done, report it blocked with why, for your lead (blockedBy no_report when its session ended without saying what it did: the step then starts again once by itself)."
        : step
        ? "This run was for your plan step. If the step is finished, report it with node_step_report (outcome, summary, commit, checks). If it needs one more change, send your session the next message (node_session_send) and reply (no reply). If it cannot be done, report it blocked."
        : "Tell whoever asked in one short message (mention them if it was another node): the outcome first, then what is next only if something is. No recap; with nothing new for them, reply exactly (no reply).",
    ].filter(Boolean).join("\n"),
    private: (shown as Prisma.JsonObject).private === true,
    ...(step ?? {}),
  };
  // Its node's turn goes through the outbox, written with the run's reportedAt: the end wakes it once.
  // A node paused or removed meanwhile cannot take it: its step then ends with what the run reported (node/outbox.ts).
  const operationId = `run:${run.id}:end`;
  const woke = await prisma.$transaction(async (tx) => {
    const claimed = await tx.nodeRun.updateMany({ where: { id: run.id, reportedAt: null }, data: { reportedAt: new Date() } });
    if (claimed.count !== 1) return false;
    const payload = { request, status, summary: job?.summary ?? job?.error ?? null, ...(reported ? { report: reported } : {}) };
    await tx.nodeOutbox.upsert({ where: { operationId }, create: { operationId, missionId: step?.planId ?? null, kind: "wake", payload: payload as unknown as Prisma.InputJsonValue }, update: {} });
    return true;
  });
  if (woke) kickMissions(app);
}

/** What the harness saw of a run: its agent, the model asked for, sent and reported by the engine, its computer and session. */
async function provenanceOf(prisma: FastifyInstance["prisma"], run: Pick<NodeRun, "id" | "sessionId" | "settings">, job: JobView | null): Promise<Provenance> {
  const fresh = await prisma.nodeRun.findUnique({ where: { id: run.id }, select: { settings: true } });
  const settings = storedSettings(fresh?.settings ?? run.settings);
  const cut = (value: unknown, max: number) => (typeof value === "string" && value.trim() && value !== "not_reported" && value !== "default" ? value.trim().slice(0, max) : undefined);
  const provenance: Provenance = {
    agent: cut(settings.resolved?.agent ?? settings.requested?.agent ?? settings.observed?.agent, 80),
    modelRequested: cut(settings.requested?.model, 120),
    modelSent: cut(settings.resolved?.model, 120),
    modelReported: cut(settings.observed?.model, 120),
    computer: cut(job?.device?.name, 120),
    session: cut(run.sessionId, 120),
  };
  return Object.fromEntries(Object.entries(provenance).filter(([, value]) => value !== undefined)) as Provenance;
}

/**
 * A node run ended: what it asked for ends with it. Its questions and permissions closed with the job
 * (the database trigger, `closeEndedWork` for older ones), and its sign-in cards close here; the owner's
 * Needs me hears each at once, wherever it is open.
 */
async function closeRunRequests(app: FastifyInstance, run: Pick<NodeRun, "jobId" | "userId" | "roomId">): Promise<void> {
  const prisma = app.prisma;
  await closeEndedWork(prisma, [run.jobId]);
  const closed = await prisma.agentDecision.findMany({ where: { sessionId: run.jobId, userId: run.userId, source: "ensemble", status: "expired" }, select: { id: true }, take: 100 });
  for (const row of closed) {
    decisionBus.emit(row.id);
    sseHub.publish(run.userId, { event: "decision", data: { id: row.id, status: "expired" } });
  }
  // A sign-in waits on its owner while `pending`, or `needs_code` when its site asks for a code.
  const waiting = ["pending", "needs_code"];
  const cards = await prisma.nodeMessage.findMany({
    where: { roomId: run.roomId, userId: run.userId, kind: "approval", AND: [{ data: { path: ["type"], equals: LOGIN_CARD } }, { data: { path: ["jobId"], equals: run.jobId } }, { OR: waiting.map((status) => ({ data: { path: ["status"], equals: status } })) }] },
  });
  for (const card of cards) {
    const status = String((card.data as { status?: unknown }).status);
    if (!waiting.includes(status)) continue;
    const ended = await updateMessageDataIf(prisma, card, { data: { path: ["status"], equals: status } }, { status: "ended", working: null, codeHint: null, note: "The work that needed this sign-in ended.", resolvedAt: new Date().toISOString() });
    if (ended) void loginCardClosed(app, ended).catch(() => undefined);
  }
}

/** The files the run's worker attached, by id, so the node can show them (node_show). */
async function evidenceLine(prisma: FastifyInstance["prisma"], run: Pick<NodeRun, "jobId" | "userId">): Promise<string> {
  const all = await evidenceOf(prisma, run.jobId, run.userId);
  const files = all.filter((row) => !row.local);
  const held = all.filter((row) => row.held);
  const lines = [
    files.length ? `Files it attached (node_show shows them to your owner): ${files.slice(0, 12).map((row) => `${row.kind} “${row.name}”${row.caption ? ` (${truncateText(row.caption, 80)})` : ""} [${row.id}]`).join("; ")}` : "",
    held.length ? `Held on the computer for your owner to preview first (they release or discard them; you cannot show them until then): ${held.slice(0, 12).map((row) => `${row.kind} “${row.name}” [${row.id}]`).join("; ")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

export function startNodeRuns(app: FastifyInstance, everyMs = EVERY_MS): void {
  if (timer) return;
  timer = setInterval(() => {
    void pollRuns(app).catch((error: unknown) => app.log.error({ err: error }, "Node run watcher failed"));
    // Agents-tab turns a node was asked to watch (node/agents-tab.ts).
    void pollWatches(app).catch((error: unknown) => app.log.error({ err: error }, "Node watch follower failed"));
  }, everyMs);
  timer.unref?.();
}

export function stopNodeRuns(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Ensemble Node's background work on the hosted server: waiting turns after a restart, the mission outbox, and run reports. */
export function startNode(app: FastifyInstance): () => void {
  void recoverTurns(app).catch((error: unknown) => app.log.error({ err: error }, "Could not resume node turns"));
  startOutbox(app);
  startNodeRuns(app);
  const stopRoutines = startRoutines(app);
  startWatchdog(app);
  // Helpers whose task room went quiet (node/helpers.ts).
  const sweep = setInterval(() => {
    void sweepHelpers(app).catch((error: unknown) => app.log.error({ err: error }, "Could not remove idle node helpers"));
  }, 10 * 60_000);
  sweep.unref?.();
  return () => {
    clearInterval(sweep);
    stopRoutines();
    stopWatchdog();
    stopNodeRuns();
    stopOutbox();
    abortAllTurns();
  };
}
