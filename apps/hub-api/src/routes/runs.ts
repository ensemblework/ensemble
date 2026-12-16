import { z } from "zod";
import { basename } from "node:path";
import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { CLOUD_OFFERS, cloudModel, cloudRunOf, ENGINE_LABELS, isCodeEngine, MODULE_DENIED, moduleForPath, hasModule, runPlanUsageOf, usageChanges, type CloudAgent, type CloudStatus, type SubscriptionProvider, type UsageChange } from "@ensemble/shared-types";
import { appendLedger } from "../lib/ledger.js";
import { billingOf, hasPrice, providerFor, shownCost, type Billing } from "../lib/pricing.js";
import { cloudRequestOf } from "../cloud/request.js";
import { mergeObserved, observedFromEvents, type ObservedSettings } from "../workspace/engines/observed.js";
import { contextTierOf, fastOf } from "../workspace/trust.js";
import { loadSettings } from "../lib/settings.js";
import { sseHub } from "../lib/sse.js";
import { isHosted } from "../lib/hosted-access.js";
import { createJob, Assign } from "../workspace/assign.js";
import { repeatAssignment } from "../workspace/repeat.js";
import { runnerRefusal } from "./agents.js";
import { isPaused } from "../lib/activity.js";
import { actorFor } from "../sharing/context.js";
import { repairErasedUsage } from "../lib/workspace-data.js";
import { parseCompletion, verifiedOf } from "../workspace/completion.js";
import { childRoleOf, teamSnapshotOf } from "../roles/orchestration.js";
import { pendingApprovalsWhere } from "../lib/needs-me.js";
import { calendarDays, usageDays } from "../lib/usage-days.js";
import { accountIdOf } from "../lib/auth.js";
import { nodeJobs, type NodeJob } from "../node/shelf.js";


const JOB_FACTS = {
  context: true,
  id: true,
  kind: true,
  status: true,
  userId: true,
  runnerAccountId: true,
  provider: true,
  model: true,
  reasoningEffort: true,
  executionMode: true,
  networkAccess: true,
  delivery: true,
  accessMode: true,
  unattended: true,
  folderLabel: true,
  repoPath: true,
  externalRoot: true,
  // The newest of each: where the run's folder was prepared, what the engine said it started with, the window it used.
  events: { where: { kind: { in: ["prepared", "engine", "engine_context"] as string[] } }, orderBy: { sequence: "desc" }, distinct: "kind", select: { kind: true, data: true } },
  observedSettings: true,
  cloud: true,
  repoUrl: true,
  branch: true,
  turns: true,
  toolCalls: true,
  tokensIn: true,
  tokensOut: true,
  maxTurns: true,
  maxToolCalls: true,
  maxMinutes: true,
  evidence: true,
  results: true,
  deviceId: true,
  device: { select: { name: true } },
  parentJobId: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
} as const;

export type JobFactsRow = {
  context: unknown;
  id: string;
  kind: string;
  status: string;
  userId: string;
  runnerAccountId: string | null;
  provider: string | null;
  model: string;
  reasoningEffort: string | null;
  executionMode: string;
  networkAccess: boolean;
  delivery: string;
  accessMode: string;
  unattended: boolean;
  folderLabel: string | null;
  repoPath: string;
  externalRoot: string | null;
  events: Array<{ kind: string; data: unknown }>;
  /** What a paired computer reported its engine ran with (workspace/engines/observed.ts). */
  observedSettings?: unknown;
  /** A cloud run's state as its computer last read it (`CloudRunState`). */
  cloud?: unknown;
  repoUrl: string | null;
  branch: string;
  turns: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  /** The owner's limits; null: none. */
  maxTurns: number | null;
  maxToolCalls: number;
  maxMinutes: number | null;
  evidence: unknown;
  results: unknown;
  deviceId: string | null;
  device: { name: string } | null;
  parentJobId: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
};

/** A run's task, with where Runs can group it: its Ensemble project and the repository it is linked to. */
const TASK_PLACE = {
  id: true,
  title: true,
  project: { select: { id: true, name: true, deletedAt: true } },
  repo: { select: { fullName: true, deletedAt: true } },
} as const;

/** A row of Recent runs: its task, its steps' figures and its job. */
const RUN_LIST_INCLUDE = {
  task: { select: TASK_PLACE },
  steps: { select: { model: true, credits: true, status: true, tokensIn: true, tokensOut: true } },
  workspaceJob: { select: JOB_FACTS },
} satisfies Prisma.RunInclude;

type TaskPlace = { project: { id: string; name: string; deletedAt: Date | null } | null; repo: { fullName: string; deletedAt: Date | null } | null };

/**
 * The repository a run worked in, as a short name for Runs' groups: the task's linked repository, else the
 * run's remote (`owner/name`), its cloud run's repository, or the last part of its folder. Null: none known.
 */
export function repoName(input: { taskRepo?: string | null; repoUrl?: string | null; cloudRepo?: string | null; folder?: string | null }): string | null {
  if (input.taskRepo) return input.taskRepo;
  for (const remote of [input.repoUrl, input.cloudRepo]) {
    const name = remoteName(remote);
    if (name) return name;
  }
  const parts = (input.folder ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.at(-1) ?? null;
}

function remoteName(remote: string | null | undefined): string | null {
  const text = remote?.trim();
  if (!text) return null;
  // git@host:owner/name.git, https://host/owner/name(.git), or owner/name as a cloud reports it.
  const path = text.replace(/^[a-z+]+:\/\/[^/]+\//i, "").replace(/^[^@/]+@[^:/]+:/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  // Azure DevOps puts `_git` between the project and the repository.
  const parts = path.split("/").filter((part) => part && part !== "_git");
  return parts.length >= 2 ? parts.slice(-2).join("/") : (parts[0] ?? null);
}

/** Where Runs groups a run: its task's project (none once in Trash) and its repository. */
function placeOf(task: TaskPlace, job: { repoUrl: string | null; cloud: { repo: string | null } | null; folder: string | null } | null): { project: { id: string; name: string } | null; repo: string | null } {
  return {
    project: task.project && !task.project.deletedAt ? { id: task.project.id, name: task.project.name } : null,
    repo: repoName({ taskRepo: task.repo && !task.repo.deletedAt ? task.repo.fullName : null, repoUrl: job?.repoUrl, cloudRepo: job?.cloud?.repo, folder: job?.folder }),
  };
}

/** What a run asked its agent for: null where it left the choice to the agent (its default). */
export type RunRequested = { model: string | null; effort: string | null; context: "long_context" | null; fast: boolean };

/** What the agent itself reported it ran with: null for anything it did not report. */
export type RunReported = { model: string | null; effort: string | null; context: "default" | "long_context" | null; contextTokens: number | null; fast: boolean | null };

/** A run in an agent's own cloud: which one, how it stands, and the model the vendor took or skipped. */
export type RunCloud = {
  agent: CloudAgent;
  /** The vendor's name for it ("Codex cloud", "Copilot cloud"). */
  name: string;
  /** Null until its computer has started it there. */
  status: CloudStatus | null;
  url: string | null;
  repo: string | null;
  branch: string | null;
  pullRequest: string | null;
  /** The model the vendor took; null: the cloud's own choice, or not started yet. */
  model: string | null;
  /** The model picked in Ensemble that the cloud did not offer, so it ran its own choice. */
  modelSkipped: string | null;
};

/**
 * Where a run's usage figures come from. Tokens are null when nothing reported them (never 0 for
 * "unknown"); `tokensFrom` says who counted them. `billing` is who pays (lib/pricing.ts `billingOf`), and
 * `costFrom` whether `costUsd` is the agent's own figure or Ensemble's estimate from list prices.
 */
export type RunUsage = {
  tokensIn: number | null;
  tokensOut: number | null;
  tokensFrom: "agent" | "model" | null;
  billing: Billing;
  costFrom: "agent" | "estimate" | null;
};

const text = (value: unknown, max = 200): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

/** What the run asked for, from the job's own fields: the model and thinking level sent, the context window and fast mode chosen. */
export function requestedOf(job: Pick<JobFactsRow, "model" | "reasoningEffort" | "context">): RunRequested {
  const effort = text(job.reasoningEffort, 40);
  return { model: cloudModel(job.model), effort: effort && effort !== "default" ? effort : null, context: contextTierOf(job.context), fast: fastOf(job.context) };
}

/**
 * What the agent reported it ran with: a paired computer's report on the job first, then the run's own
 * `engine` and `engine_context` events, and for a cloud run the model its vendor says it took. Nothing
 * comes from what was asked.
 */
export function reportedOf(job: Pick<JobFactsRow, "events" | "observedSettings">, cloud: RunCloud | null): RunReported {
  const found: ObservedSettings = mergeObserved(job.observedSettings as ObservedSettings | null, observedFromEvents(job.events), cloud?.model ? { model: cloud.model } : null);
  return { model: found.model ?? null, effort: found.effort ?? null, context: found.context ?? null, contextTokens: found.contextTokens ?? null, fast: typeof found.fast === "boolean" ? found.fast : null };
}

/** The cloud a run went to, from the state its computer read, else from what the assignment asked for. */
export function cloudOf(job: Pick<JobFactsRow, "cloud" | "context">): RunCloud | null {
  const state = cloudRunOf(job.cloud);
  if (state) {
    return { agent: state.agent, name: CLOUD_OFFERS[state.agent].name, status: state.status, url: state.url, repo: state.repo ?? null, branch: state.branch ?? null, pullRequest: state.pullRequest ?? null, model: state.model ?? null, modelSkipped: state.modelSkipped ?? null };
  }
  const request = cloudRequestOf(job.context);
  if (!request) return null;
  return { agent: request.agent, name: CLOUD_OFFERS[request.agent].name, status: null, url: null, repo: null, branch: null, pullRequest: null, model: null, modelSkipped: null };
}

/**
 * Whether the run's token counts are a reading. The run says so (`evidence.tokensReported`); a cloud
 * run's vendor reports none; an older run that does not say counts zero as no reading, because its
 * agent added nothing when it sent no usage.
 */
function tokensRead(job: Pick<JobFactsRow, "tokensIn" | "tokensOut">, evidence: Record<string, unknown>, cloud: RunCloud | null): boolean {
  if (typeof evidence.tokensReported === "boolean") return evidence.tokensReported;
  if (cloud) return false;
  return job.tokensIn + job.tokensOut > 0;
}

/** How many of the period's calls Metrics lists under Most recent calls. */
const RECENT_CALLS = 40;

/**
 * The agent job behind a run, as the run page shows it: which harness ran it, the model asked for and
 * the one that answered, where it ran and under what limits, and what it cost. No paths on this server.
 */
export function jobFacts(job: JobFactsRow) {
  const evidence = (job.evidence && typeof job.evidence === "object" && !Array.isArray(job.evidence) ? job.evidence : {}) as Record<string, unknown>;
  const engine = job.kind === "code" && isCodeEngine(job.provider) ? job.provider : "ensemble";
  const mine = (job.runnerAccountId ?? null) === actorFor(job.userId);
  const prepared = job.events.find((event) => event.kind === "prepared")?.data;
  const cloud = cloudOf(job);
  const reported = reportedOf(job, cloud);
  // A coding agent that started says what it runs on its `engine` event: the job's own model is only what was asked.
  const engineStarted = job.events.some((event) => event.kind === "engine");
  const evidenceModel = typeof evidence.model === "string" && evidence.model ? evidence.model : null;
  const tokens = tokensRead(job, evidence, cloud);
  const billing = billingOf(engine === "ensemble" ? job.provider : engine);
  const costUsd = typeof evidence.costUsd === "number" && Number.isFinite(evidence.costUsd) ? evidence.costUsd : null;
  const reportedRoot = typeof prepared === "object" && prepared !== null && "root" in prepared && typeof prepared.root === "string" ? prepared.root : null;
  const root = job.externalRoot || job.repoPath || reportedRoot;
  const folder = root && mine ? (job.deviceId || !isHosted() ? root : basename(root.replace(/\\/g, "/"))) : null;
  return {
    sourceRunId: typeof (job.context as Record<string, unknown> | null)?.feedbackOnRun === "string" ? (job.context as Record<string, unknown>).feedbackOnRun as string : null,
    id: job.id,
    kind: job.kind,
    status: job.status,
    engine,
    engineName: engine === "ensemble" ? "Ensemble agent" : ENGINE_LABELS[engine],
    provider: engine === "ensemble" ? job.provider : null,
    model: job.model,
    modelUsed: reported.model ?? (engine !== "ensemble" && (engineStarted || cloud) ? null : evidenceModel),
    reasoningEffort: job.reasoningEffort,
    requested: requestedOf(job),
    reported,
    cloud,
    where: job.deviceId ? "device" : isHosted() ? "server" : "local",
    deviceName: job.deviceId && mine ? (job.device?.name ?? null) : null,
    runnerAccountId: job.runnerAccountId,
    sandbox: job.executionMode === "sandbox",
    networkAccess: job.networkAccess,
    delivery: job.delivery,
    accessMode: job.accessMode,
    unattended: job.unattended,
    folder: job.folderLabel ?? folder,
    repoUrl: job.repoUrl,
    branch: job.branch || null,
    turns: job.turns,
    toolCalls: job.toolCalls,
    tokensIn: job.tokensIn,
    tokensOut: job.tokensOut,
    limits: { turns: job.maxTurns, toolCalls: job.maxToolCalls, minutes: job.maxMinutes },
    costUsd,
    usage: {
      tokensIn: tokens ? job.tokensIn : null,
      tokensOut: tokens ? job.tokensOut : null,
      tokensFrom: tokens ? (engine === "ensemble" ? "model" : "agent") : null,
      billing,
      costFrom: costUsd == null ? null : engine === "ensemble" ? "estimate" : "agent",
    } satisfies RunUsage,
    files: (Array.isArray(evidence.files) ? evidence.files : []).slice(0, 200) as Array<{ path: string; added: number; removed: number }>,
    results: Array.isArray(job.results) ? job.results : [],
    planUsage: runPlanUsage(evidence.planUsage),
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

/** What a coding agent's run used of the person's plan: each window's change between its readings (docs/30 §8.1). */
function runPlanUsage(value: unknown): { agent: SubscriptionProvider; changes: UsageChange[]; startedAt: string; endedAt: string } | null {
  const usage = runPlanUsageOf(value);
  if (!usage) return null;
  const changes = usageChanges(usage);
  return changes.length ? { agent: usage.agent, changes, startedAt: usage.startedAt, endedAt: usage.endedAt } : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The run sheet lists at most this many runs a run started; the count says how many there are. */
const CHILD_RUNS_SHOWN = 50;
/** Recent runs as a tree (`tree=1`): how deep, and how many runs at most, under one page's runs. */
const RUN_DESCENT = 6;
const STARTED_SHOWN = 500;

/** A job still on the board: its run cannot be deleted, and Run again waits for it to end. */
const LIVE_JOB = ["queued", "claimed", "running", "stopping", "waiting_approval"];
/** A run with no job that has not ended is Ensemble's own run at work, unless it started this long ago (left open by a restart). */
const ABANDONED_MS = 24 * 60 * 60 * 1000;

/** Still going: its job is live, or, with no job, it has not ended and is not abandoned. */
function runGoing(run: { startedAt: Date; endedAt: Date | null; workspaceJob: { status: string } | null }): boolean {
  if (run.workspaceJob) return LIVE_JOB.includes(run.workspaceJob.status);
  return !run.endedAt && Date.now() - run.startedAt.getTime() < ABANDONED_MS;
}

/** A stopped job Run again can start again (`POST /api/agent/jobs/:id/retry`). */
const RETRYABLE = ["interrupted", "failed", "cancelled", "blocked"];

/**
 * A run's cost as Metrics shows it (`shownCost`): credits the steps reported, only for a provider that
 * counts them, and dollars only for a provider billed per token.
 */
function runCost(input: { provider: string | null; model: string | null; tokensIn: number | null; tokensOut: number | null; plannerCredits: number | null; steps: Array<{ credits: number | null }>; reportedUsd: number | null }): { costUsd: number | null; credits: number | null } {
  // A coding agent's steps carry its own units (Copilot's requests), never Ensemble credits: only the planner's count there.
  const engineRun = isCodeEngine(input.provider);
  // plannerCredits is 0 when the planner reported none.
  const reported = [input.plannerCredits || null, ...(engineRun ? [] : input.steps.map((step) => step.credits))].filter((value): value is number => value != null);
  const credits = reported.length ? reported.reduce((sum, value) => sum + value, 0) : null;
  const provider = credits != null && !engineRun ? "ensemble" : providerFor(input.model, input.provider);
  // No tokens reported is no estimate, not a cost of $0.
  const reportedTokens = (input.tokensIn ?? 0) + (input.tokensOut ?? 0) > 0;
  const cost = shownCost({ provider, model: input.model ?? "", tokensIn: reportedTokens ? input.tokensIn : null, tokensOut: reportedTokens ? input.tokensOut : null, credits, reportedUsd: input.reportedUsd });
  // The planner's credits are Ensemble's whoever ran the rest.
  return { costUsd: cost.estimatedUsd, credits: engineRun ? (credits ?? null) : cost.credits };
}

function sum<K extends string>(rows: Array<Partial<Record<K, number | null>>>, key: K): number {
  return rows.reduce((total, row) => total + (row[key] ?? 0), 0);
}

export async function runRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  app.addHook("preHandler", async (request, reply) => {
    const needed = moduleForPath(request.routeOptions.url ?? "");
    if (needed && !hasModule(request.modules, needed)) return reply.code(404).send({ error: MODULE_DENIED });
  });

  // ── runs ────────────────────────────────────────────────────────────────

  /**
   * Run history, newest first, a page at a time (`skip`, `take` up to 200). With `tree=1` (Runs › Recent runs) a page is
   * of runs nothing listed started, each with every run it started (a team's role steps, theirs), so a step is never
   * a row of its own while its lead is on a later page: `total` and `tops` count those runs alone.
   */
  app.get("/api/runs", async (request) => {
    const { take, skip, tree } = z
      .object({ take: z.coerce.number().int().min(0).default(20), skip: z.coerce.number().int().min(0).default(0), tree: z.enum(["0", "1"]).optional() })
      .parse(request.query);
    const userId = request.userId;
    const include = RUN_LIST_INCLUDE;
    const limit = Math.min(take, 200);
    let runs;
    let total: number;
    let tops: number | undefined;
    if (tree === "1") {
      const page = await topRuns(userId, skip, limit);
      const listed = page.ids.length ? await prisma.run.findMany({ where: { id: { in: page.ids }, userId, deletedAt: null }, include }) : [];
      const order = new Map(page.ids.map((id, index) => [id, index]));
      listed.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      runs = [...listed, ...(await startedBy(userId, listed.flatMap((run) => (run.workspaceJob ? [run.workspaceJob.id] : []))))];
      total = page.total;
      tops = listed.length;
    } else {
      runs = await prisma.run.findMany({ where: { userId, deletedAt: null }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], skip, take: limit, include });
      total = await prisma.run.count({ where: { userId, deletedAt: null } });
    }
    const jobIds = runs.flatMap((run) => (run.workspaceJob ? [run.workspaceJob.id] : []));
    const [latest, family, started] = await Promise.all([
      latestJobs(runs.map((run) => run.taskId), userId),
      runFamily(userId, runs.map((run) => run.workspaceJob?.parentJobId ?? null), jobIds),
      // The node that started a run (its own session or a crew step's): its face, and the chat it opens in the Nodes tab.
      nodeJobs(prisma, accountIdOf(request), jobIds).catch(() => new Map<string, NodeJob>()),
    ]);
    return {
      total,
      ...(tops === undefined ? {} : { tops }),
      runs: runs.map((run) => {
        const job = run.workspaceJob ? jobFacts(run.workspaceJob) : null;
        const model = job?.modelUsed ?? run.requestedModel ?? run.plannerModel ?? run.steps.find((step) => step.model)?.model ?? null;
        return {
          sourceRunId: job?.sourceRunId ?? null,
          id: run.id,
          taskId: run.taskId,
          title: run.task.title,
          worker: run.worker,
          outcome: run.outcome,
          error: run.error,
          model,
          ...runCost({ provider: run.workspaceJob?.provider ?? null, model, tokensIn: job ? job.usage.tokensIn : sum(run.steps, "tokensIn"), tokensOut: job ? job.usage.tokensOut : sum(run.steps, "tokensOut"), plannerCredits: run.plannerCredits, steps: run.steps, reportedUsd: job?.costUsd ?? null }),
          engineName: job?.engineName ?? null,
          where: job?.where ?? null,
          deviceName: job?.deviceName ?? null,
          jobId: job?.id ?? null,
          jobStatus: job?.status ?? null,
          node: (job ? started.get(job.id) : null) ?? null,
          parentRunId: family.parentOf(run.workspaceJob?.parentJobId)?.id ?? null,
          // The parent's title, so a run whose parent is on a later page still links to it.
          parent: family.parentOf(run.workspaceJob?.parentJobId),
          childCount: run.workspaceJob ? (family.children.get(run.workspaceJob.id) ?? 0) : 0,
          ...placeOf(run.task, job),
          // A role's step names its role; a lead's turn says it led a team.
          role: childRoleOf(run.workspaceJob?.context)?.name ?? null,
          team: Boolean(teamSnapshotOf(run.workspaceJob?.context) && !childRoleOf(run.workspaceJob?.context)),
          ...runActions(run, latest),
          // What Ensemble's runs of its checks showed (workspace/completion.ts): a finished run is not done work.
          verified: verifiedOf(parseCompletion(run.completion)?.checks),
          toolCalls: job?.toolCalls ?? null,
          // Null when nothing reported tokens: no reading is not zero.
          tokens: job ? (job.usage.tokensIn == null ? null : job.usage.tokensIn + (job.usage.tokensOut ?? 0)) : null,
          startedAt: run.startedAt.toISOString(),
          endedAt: run.endedAt?.toISOString() ?? null,
          stepCount: run.steps.length,
        };
      }),
    };
  });

  /**
   * A page of the person's runs that no run of theirs still listed started (no lead, or the lead's run deleted or
   * someone else's), newest first, and how many there are.
   */
  async function topRuns(userId: string, skip: number, take: number): Promise<{ ids: string[]; total: number }> {
    const top = Prisma.sql`
      FROM runs r
      LEFT JOIN workspace_jobs j ON j.run_id = r.id
      WHERE r.user_id = ${userId} AND r.deleted_at IS NULL
        AND (j.parent_job_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM workspace_jobs p JOIN runs pr ON pr.id = p.run_id
          WHERE p.id = j.parent_job_id AND p.user_id = ${userId} AND pr.deleted_at IS NULL
        ))`;
    const [rows, counted] = await Promise.all([
      take ? prisma.$queryRaw<Array<{ id: string }>>`SELECT r.id ${top} ORDER BY r.started_at DESC, r.id DESC OFFSET ${skip} LIMIT ${take}` : Promise.resolve([]),
      prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count ${top}`,
    ]);
    return { ids: rows.map((row) => row.id), total: Number(counted[0]?.count ?? 0) };
  }

  /** Every run the given jobs started, and the runs those started, down to `RUN_DESCENT` levels and `STARTED_SHOWN` runs. */
  async function startedBy(userId: string, jobIds: string[]) {
    const found: Array<Prisma.RunGetPayload<{ include: typeof RUN_LIST_INCLUDE }>> = [];
    let frontier = jobIds;
    for (let level = 0; level < RUN_DESCENT && frontier.length && found.length < STARTED_SHOWN; level += 1) {
      const rows = await prisma.run.findMany({
        where: { userId, deletedAt: null, workspaceJob: { is: { parentJobId: { in: frontier } } } },
        orderBy: [{ startedAt: "asc" }, { id: "asc" }],
        take: STARTED_SHOWN - found.length,
        include: RUN_LIST_INCLUDE,
      });
      found.push(...rows);
      frontier = rows.flatMap((row) => (row.workspaceJob ? [row.workspaceJob.id] : []));
    }
    return found;
  }

  /**
   * Which run started which (`parentJobId`: a team's role under the lead's turn that handed it out,
   * roles/team-run.ts): each parent's run and title, and how many runs each of `jobIds` started. A parent
   * whose run was deleted is none.
   */
  async function runFamily(userId: string, parentJobIds: Array<string | null>, jobIds: string[]): Promise<{ parentOf: (jobId: string | null | undefined) => { id: string; title: string } | null; children: Map<string, number> }> {
    const wanted = [...new Set(parentJobIds.filter((id): id is string => Boolean(id)))];
    const [parents, counts] = await Promise.all([
      wanted.length ? prisma.workspaceJob.findMany({ where: { userId, id: { in: wanted } }, select: { id: true, run: { select: { id: true, deletedAt: true, task: { select: { title: true } } } } } }) : Promise.resolve([]),
      jobIds.length ? prisma.workspaceJob.groupBy({ by: ["parentJobId"], where: { userId, parentJobId: { in: jobIds }, run: { is: { deletedAt: null } } }, _count: { _all: true } }) : Promise.resolve([]),
    ]);
    const parentRun = new Map(parents.flatMap((row) => (row.run && !row.run.deletedAt ? [[row.id, { id: row.run.id, title: row.run.task.title }] as const] : [])));
    return {
      parentOf: (jobId) => (jobId ? (parentRun.get(jobId) ?? null) : null),
      children: new Map(counts.flatMap((row) => (row.parentJobId ? [[row.parentJobId, row._count._all] as const] : []))),
    };
  }

  /** The runs a job started, oldest first: what the run sheet lists under *Runs it started*. */
  async function childRuns(userId: string, jobId: string): Promise<Array<{ id: string; title: string; role: string | null; outcome: string | null; startedAt: string; endedAt: string | null }>> {
    const rows = await prisma.workspaceJob.findMany({
      where: { userId, parentJobId: jobId, run: { is: { deletedAt: null } } },
      orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
      take: CHILD_RUNS_SHOWN,
      select: { context: true, run: { select: { id: true, outcome: true, startedAt: true, endedAt: true, task: { select: { title: true } } } } },
    });
    return rows.flatMap((row) => (row.run ? [{ id: row.run.id, title: row.run.task.title, role: childRoleOf(row.context)?.name ?? null, outcome: row.run.outcome, startedAt: row.run.startedAt.toISOString(), endedAt: row.run.endedAt?.toISOString() ?? null }] : []));
  }

  /** The newest job of each task: only that one offers Run again, so an older stopped run never starts a second copy. */
  async function latestJobs(taskIds: string[], userId: string): Promise<Map<string, string>> {
    if (!taskIds.length) return new Map();
    const rows = await prisma.workspaceJob.findMany({
      where: { userId, taskId: { in: [...new Set(taskIds)] } },
      orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
      distinct: ["taskId"],
      select: { id: true, taskId: true },
    });
    return new Map(rows.map((row) => [row.taskId, row.id]));
  }

  /**
   * What a history row and the run sheet offer: Run again for the task's newest job once it stopped
   * (and it is the caller's to run), and Delete, which is the space owner's (`DELETE /api/runs/:id` is
   * owner-only), unless the run is still going or waits for an approval.
   */
  // An Approval-table row no longer holds a run back: nothing answers it (docs/02 §3.3).
  function runActions(run: { taskId: string; userId: string; startedAt: Date; endedAt: Date | null; workspaceJob: { id: string; status: string; userId: string; runnerAccountId: string | null } | null }, latest: Map<string, string>): { canRetry: boolean; deletable: boolean } {
    const job = run.workspaceJob;
    const mine = job ? (job.runnerAccountId ?? null) === actorFor(job.userId) : false;
    return {
      canRetry: Boolean(job && mine && RETRYABLE.includes(job.status) && latest.get(run.taskId) === job.id),
      deletable: !actorFor(run.userId) && !runGoing(run),
    };
  }

  app.get("/api/runs/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = await prisma.run.findFirst({
      where: { id, userId: request.userId, deletedAt: null },
      include: {
        task: { select: { id: true, title: true } },
        steps: { orderBy: { index: "asc" } },
        approvals: { orderBy: { requestedAt: "asc" } },
        workspaceJob: { select: JOB_FACTS },
      },
    });
    if (!run) return reply.code(404).send({ error: "Run not found." });
    const { workspaceJob, ...rest } = run;
    const facts = workspaceJob ? jobFacts(workspaceJob) : null;
    const job = facts?.planUsage ? { ...facts, planUsage: { ...facts.planUsage, otherRuns: await otherRunsDuring(request.userId, facts.id, facts.planUsage) } } : facts;
    const model = job?.model ?? run.requestedModel ?? run.plannerModel ?? run.steps.find((step) => step.model)?.model ?? null;
    const actions = runActions(run, await latestJobs([run.taskId], request.userId));
    const [started, family, children] = await Promise.all([
      workspaceJob ? nodeJobs(prisma, accountIdOf(request), [workspaceJob.id]).catch(() => new Map<string, NodeJob>()) : Promise.resolve(new Map<string, NodeJob>()),
      runFamily(request.userId, [workspaceJob?.parentJobId ?? null], workspaceJob ? [workspaceJob.id] : []),
      workspaceJob ? childRuns(request.userId, workspaceJob.id) : Promise.resolve([]),
    ]);
    return {
      run: {
        ...rest,
        // The run that started this one, and the runs it started, to go between them.
        parent: family.parentOf(workspaceJob?.parentJobId),
        children,
        childCount: workspaceJob ? (family.children.get(workspaceJob.id) ?? 0) : 0,
        node: (workspaceJob ? started.get(workspaceJob.id) : null) ?? null,
        sourceRunId: job?.sourceRunId ?? null,
        verified: verifiedOf(parseCompletion(run.completion)?.checks),
        cost: runCost({ provider: workspaceJob?.provider ?? null, model: job?.modelUsed ?? model, tokensIn: job ? job.usage.tokensIn : sum(run.steps, "tokensIn"), tokensOut: job ? job.usage.tokensOut : sum(run.steps, "tokensOut"), plannerCredits: run.plannerCredits, steps: run.steps, reportedUsd: job?.costUsd ?? null }),
        ...actions,
      },
      job,
    };
  });

  /**
   * The space's other runs of the same agent between the plan's two readings: the plan is the account's,
   * so its change includes theirs. Use of the agent outside Ensemble cannot be counted.
   */
  async function otherRunsDuring(userId: string, jobId: string, usage: { agent: SubscriptionProvider; startedAt: string; endedAt: string }): Promise<number> {
    const start = new Date(usage.startedAt);
    const end = new Date(usage.endedAt);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return 0;
    return prisma.workspaceJob.count({ where: { userId, id: { not: jobId }, provider: usage.agent, startedAt: { lt: end }, OR: [{ finishedAt: null }, { finishedAt: { gt: start } }] } }).catch(() => 0);
  }

  app.post("/api/runs/:id/feedback", async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const body = z.object({ id: z.string().uuid(), text: z.string().trim().min(1).max(4000), start: z.boolean() }).strict().parse(request.body);
    const run = await prisma.run.findFirst({ where: { id, userId: request.userId, deletedAt: null }, include: { task: true, workspaceJob: true } });
    if (!run) return reply.code(404).send({ error: "Run not found." });
    if (!run.endedAt && (!run.workspaceJob || ["queued", "claimed", "running", "waiting_approval", "stopping"].includes(run.workspaceJob.status))) return reply.code(409).send({ error: "Wait for this run to finish before leaving feedback." });
    const claim = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM runs WHERE id = ${run.id} FOR UPDATE`;
      const current = await tx.run.findUniqueOrThrow({ where: { id: run.id }, select: { feedback: true } });
      const rows = (Array.isArray(current.feedback) ? current.feedback : []) as Array<{ id: string; text: string; at: string; authorId: string; jobId: string | null }>;
      const existing = rows.find(row => row.id === body.id);
      if (existing) return { feedback: existing, created: false };
      if (rows.length >= 100) throw Object.assign(new Error("This run already has 100 feedback tags."), { statusCode: 409 });
      const feedback = { id: body.id, text: body.text, at: new Date().toISOString(), authorId: actorFor(request.userId) ?? request.userId, jobId: null as string | null };
      await tx.run.update({ where: { id: run.id }, data: { feedback: [...rows, feedback] } });
      return { feedback, created: true };
    });
    if (!claim.created) return { feedback: claim.feedback, jobId: claim.feedback.jobId };
    let jobId: string | null = null;
    if (body.start) {
      if (!hasModule(request.modules, "workspace")) return reply.code(404).send({ error: MODULE_DENIED });
      if (run.workspaceJob) {
        const refusal = await runnerRefusal(app, run.workspaceJob);
        if (refusal) return reply.code(403).send({ error: refusal });
      }
      if (await isPaused(app.redis, request.userId)) return reply.code(409).send({ error: "Resume the agent before starting another run." });
      const original = run.workspaceJob ? repeatAssignment(run.workspaceJob) : Assign.parse({ taskId: run.taskId, kind: "research", instructions: run.assignmentInstructions ?? run.task.description });
      const instructions = `${original.instructions ?? run.task.description}\n\nOriginal task: ${run.task.title}\n\nFeedback on the earlier result:\n${body.text}`;
      const created = await createJob(prisma, request.userId, Assign.parse({ ...original, instructions }), { context: { feedbackOnRun: run.id, feedbackId: body.id } });
      if (!created) return reply.code(404).send({ error: "The original task is no longer available." });
      jobId = created.jobId;
    }
    const feedback = { ...claim.feedback, jobId };
    if (jobId) await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM runs WHERE id = ${run.id} FOR UPDATE`;
      const current = await tx.run.findUniqueOrThrow({ where: { id: run.id }, select: { feedback: true } });
      const rows = Array.isArray(current.feedback) ? current.feedback : [];
      await tx.run.update({ where: { id: run.id }, data: { feedback: rows.map(row => row && typeof row === "object" && !Array.isArray(row) && row.id === body.id ? feedback : row) } });
    });
    return { feedback, jobId };
  });

  /** Hides a run from history; `POST /api/runs/:id/restore` brings it back (the Undo). A run still going stays. */
  app.delete("/api/runs/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = await prisma.run.findFirst({ where: { id, userId: request.userId, deletedAt: null }, select: { id: true, startedAt: true, endedAt: true, workspaceJob: { select: { status: true } } } });
    if (!run) return reply.code(404).send({ error: "Run not found." });
    if (runGoing(run)) return reply.code(409).send({ error: "Stop this run before deleting it." });
    await prisma.run.updateMany({ where: { id, userId: request.userId, deletedAt: null }, data: { deletedAt: new Date() } });
    return reply.code(204).send();
  });

  app.post("/api/runs/:id/restore", async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await prisma.run.updateMany({ where: { id, userId: request.userId, deletedAt: { not: null } }, data: { deletedAt: null } });
    if (!result.count) return reply.code(404).send({ error: "Run not found." });
    return reply.code(204).send();
  });

  // ── metrics ─────────────────────────────────────────────────────────────

  app.get("/api/metrics/summary", async (request) => {
    const userId = request.userId;
    await repairErasedUsage(prisma, userId);
    const query = z.object({ days: z.coerce.number().int().min(1).max(90).default(14), provider: z.string().max(100).optional(), tz: z.string().max(64).optional() }).parse(request.query);
    // Days are the person's own calendar days, in the zone their computer is in. A caller that sends
    // no zone (the assistant) gets the account's, which follows the browser.
    const dayOf = usageDays(query.tz ?? (await loadSettings(prisma, userId)).timezone);
    const dayKeys = calendarDays(dayOf(new Date()), query.days);
    // The first day starts at most 14 hours before its UTC midnight (UTC+14).
    const since = new Date(Date.parse(`${dayKeys[0]}T00:00:00Z`) - 14 * 3_600_000);
    const [steps, notes, usageEvents, baselines, events, approvals, runs, ledgerCount, waiting] = await Promise.all([
      prisma.runStep.findMany({
        where: { run: { userId }, startedAt: { gte: since } },
        select: { title: true, model: true, credits: true, tokensIn: true, tokensOut: true, startedAt: true, run: { select: { id: true, task: { select: { title: true } }, workspaceJob: { select: { provider: true } } } } },
        orderBy: { startedAt: "desc" },
        take: 5000,
      }),
      prisma.meetingNote.findMany({
        where: { userId, extractedAt: { gte: since } },
        select: { extractionModel: true, extractedAt: true, title: true, extraction: true },
        take: 5000,
      }),
      prisma.metricEvent.findMany({
        where: { userId, kind: "model.call", ts: { gte: since } },
        select: { ts: true, payload: true, runId: true },
        orderBy: { ts: "desc" },
        take: 5000,
      }),
      prisma.metricBaseline.findMany({ where: { userId } }),
      prisma.metricEvent.groupBy({
        by: ["kind"],
        where: { userId, ts: { gte: since } },
        _count: true,
        _avg: { seconds: true },
      }),
      prisma.approval.groupBy({ by: ["decision"], where: { userId }, _count: true }),
      prisma.run.findMany({
        where: { userId, startedAt: { gte: since } },
        select: { startedAt: true, endedAt: true, outcome: true },
        orderBy: { startedAt: "desc" },
        take: 5000,
      }),
      prisma.auditLedger.count({ where: { userId } }),
      prisma.approval.count({ where: pendingApprovalsWhere(userId) }),
    ]);

    type Call = {
      title: string;
      purpose: string;
      provider: string;
      model: string;
      tokensIn: number | null;
      tokensOut: number | null;
      estimatedUsd: number | null;
      /** Credits the call used, for a provider that counts them (`countsCredits`); null for every other call. */
      credits: number | null;
      at: Date;
    };
    const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
    const text = (value: unknown, fallback: string): string => (typeof value === "string" && value ? value : fallback);
    const fromEvent = (payload: unknown, at: Date): Call => {
      const row = (payload ?? {}) as Record<string, unknown>;
      const model = text(row.model, "unknown");
      const tokensIn = num(row.tokensIn);
      const tokensOut = num(row.tokensOut);
      const provider = providerFor(model, typeof row.provider === "string" ? row.provider : null);
      return {
        title: text(row.title, "Model call"),
        purpose: text(row.purpose, "Other"),
        provider,
        model,
        tokensIn,
        tokensOut,
        ...shownCost({ provider, model, tokensIn, tokensOut, credits: num(row.credits), reportedUsd: num(row.estimatedUsd) }),
        at,
      };
    };
    const recorded = usageEvents.map((event) => fromEvent(event.payload, event.ts));
    const coveredKeys = new Set<string>();
    for (const call of recorded) {
      const bucket = Math.floor(call.at.getTime() / 20_000);
      coveredKeys.add(`${call.purpose}:${bucket - 1}`);
      coveredKeys.add(`${call.purpose}:${bucket}`);
      coveredKeys.add(`${call.purpose}:${bucket + 1}`);
    }
    const covered = (at: Date, purpose: string) => coveredKeys.has(`${purpose}:${Math.floor(at.getTime() / 20_000)}`);
    // An agent turn records its call with its run, and the run's steps repeat it: those steps are not counted again.
    const runsWithCalls = new Set(usageEvents.flatMap((event) => (event.runId ? [event.runId] : [])));
    // A meeting's suggestion pass records its call as "Meeting tasks" just before it writes `extraction.ai`.
    // Each recorded call stands for one note, and a note's pass is placed at `ai.at`: a later sync of the
    // meeting moves `extractedAt` without a new call, so it is not counted again.
    const passAt = (note: { extractedAt: Date | null; extraction: unknown }) => {
      const ai = ((note.extraction ?? {}) as { ai?: { at?: unknown } }).ai;
      const at = typeof ai?.at === "string" ? new Date(ai.at) : null;
      return at && Number.isFinite(at.getTime()) ? at : (note.extractedAt ?? new Date(0));
    };
    // Passes in the order they ran, each taking the earliest recorded call not yet taken in its window.
    const meetingCalls = recorded.filter((call) => call.purpose === "Meeting tasks").map((call) => call.at.getTime()).sort((a, b) => a - b);
    const taken = new Set<number>();
    const passRecorded = new Set<(typeof notes)[number]>();
    for (const note of [...notes].sort((a, b) => passAt(a).getTime() - passAt(b).getTime())) {
      if (covered(passAt(note), "Meeting extraction")) continue;
      const at = passAt(note).getTime();
      const index = meetingCalls.findIndex((time, i) => !taken.has(i) && time <= at + 120_000 && time >= at - 600_000);
      if (index < 0) continue;
      taken.add(index);
      passRecorded.add(note);
    }
    const priced = (model: string, tokensIn: number | null, tokensOut: number | null, at: Date, title: string, purpose: string, givenProvider?: string | null, credits?: number | null): Call | null => {
      if (!model) return null;
      const provider = providerFor(model, credits != null ? "ensemble" : givenProvider);
      return { title, purpose, provider, model, tokensIn, tokensOut, ...shownCost({ provider, model, tokensIn, tokensOut, credits }), at };
    };
    const allCalls: Call[] = [
      ...recorded,
      ...steps
        // External-engine Result carries the whole run; intermediate Message snapshots overlap it.
        .filter(step => !isCodeEngine(step.run.workspaceJob?.provider) || step.title === "Result")
        .filter((step) => !runsWithCalls.has(step.run.id) && !covered(step.startedAt ?? new Date(0), "Delegated tasks"))
        .map((step) => priced(step.model ?? "", step.tokensIn, step.tokensOut, step.startedAt ?? new Date(0), step.run.task.title, "Delegated tasks", step.run.workspaceJob?.provider, step.credits)),
      ...notes
        .filter((note) => !covered(passAt(note), "Meeting extraction") && !passRecorded.has(note))
        .map((note) => {
          const extraction = (note.extraction ?? {}) as Record<string, unknown>;
          return priced(
            note.extractionModel ?? "",
            num(extraction.tokensIn),
            num(extraction.tokensOut),
            passAt(note),
            note.title,
            "Meeting extraction",
          );
        }),
    ]
      .filter((call): call is Call => call != null)
      .sort((a, b) => b.at.getTime() - a.at.getTime());

    const inWindow = allCalls.filter((call) => dayOf(call.at) >= dayKeys[0]!);
    const providers = [...new Set(inWindow.map(call => call.provider))].sort();
    const calls = inWindow.filter(call => !query.provider || query.provider === "all" || call.provider === query.provider);
    const days: Array<{ day: string; calls: number; tokensIn: number; tokensOut: number; estimatedUsd: number | null; credits: number | null; unpriced: number; unreported: number }> = dayKeys.map((day) => ({ day, calls: 0, tokensIn: 0, tokensOut: 0, estimatedUsd: null, credits: null, unpriced: 0, unreported: 0 }));
    // A call billed to an API key with no dollar figure, left out of its row's total: its model has no
    // list price (`unpriced`), or it has one and the provider sent no token counts (`unreported`).
    const noDollars = (call: Call) => call.estimatedUsd == null && billingOf(call.provider) === "api";
    const unpriced = (call: Call) => (noDollars(call) && !hasPrice(call.model) ? 1 : 0);
    const unreported = (call: Call) => (noDollars(call) && hasPrice(call.model) ? 1 : 0);
    // Keyed by provider too: the same model on an included deployment and on the person's own key are two rows.
    const byModel = new Map<string, { model: string; provider: string; calls: number; tokensIn: number; tokensOut: number; estimatedUsd: number | null; credits: number | null; unpriced: number; unreported: number }>();
    const byPurpose = new Map<string, { calls: number; tokensIn: number; tokensOut: number; estimatedUsd: number | null; credits: number | null; unpriced: number; unreported: number }>();
    const addUsd = (current: number | null, next: number | null) => (next == null ? current : (current ?? 0) + next);
    for (const call of calls) {
      const day = days.find((row) => row.day === dayOf(call.at));
      if (day) {
        day.calls += 1;
        day.tokensIn += call.tokensIn ?? 0;
        day.tokensOut += call.tokensOut ?? 0;
        day.estimatedUsd = addUsd(day.estimatedUsd, call.estimatedUsd);
        day.credits = addUsd(day.credits, call.credits);
        day.unpriced += unpriced(call);
        day.unreported += unreported(call);
      }
      const modelKey = `${call.provider}:${call.model}`;
      const model = byModel.get(modelKey) ?? { model: call.model, provider: call.provider, calls: 0, tokensIn: 0, tokensOut: 0, estimatedUsd: null, credits: null, unpriced: 0, unreported: 0 };
      model.calls += 1;
      model.unpriced += unpriced(call);
      model.unreported += unreported(call);
      model.tokensIn += call.tokensIn ?? 0;
      model.tokensOut += call.tokensOut ?? 0;
      model.estimatedUsd = addUsd(model.estimatedUsd, call.estimatedUsd);
      model.credits = addUsd(model.credits, call.credits);
      if (call.provider !== "unknown") model.provider = call.provider;
      byModel.set(modelKey, model);
      const purpose = byPurpose.get(call.purpose) ?? { calls: 0, tokensIn: 0, tokensOut: 0, estimatedUsd: null, credits: null, unpriced: 0, unreported: 0 };
      purpose.calls += 1;
      purpose.unpriced += unpriced(call);
      purpose.unreported += unreported(call);
      purpose.tokensIn += call.tokensIn ?? 0;
      purpose.tokensOut += call.tokensOut ?? 0;
      purpose.estimatedUsd = addUsd(purpose.estimatedUsd, call.estimatedUsd);
      purpose.credits = addUsd(purpose.credits, call.credits);
      byPurpose.set(call.purpose, purpose);
    }

    const durations = runs
      .filter((run) => run.endedAt)
      .map((run) => (run.endedAt!.getTime() - run.startedAt.getTime()) / 60000);
    const decided = Object.fromEntries(approvals.map((row) => [row.decision ?? "pending", row._count]));

    return {
      days,
      byModel: [...byModel.values()].sort((a, b) => b.calls - a.calls),
      byPurpose: [...byPurpose.entries()].map(([purpose, row]) => ({ purpose, ...row })),
      recent: calls.slice(0, RECENT_CALLS).map((call) => ({ ...call, unpriced: unpriced(call), unreported: unreported(call), at: call.at.toISOString() })),
      /** Every call in the period; `recent` holds the latest `RECENT_CALLS` of them. */
      recentTotal: calls.length,
      providers,
      windowDays: query.days,
      truncated: steps.length === 5000 || notes.length === 5000 || usageEvents.length === 5000,
      reporting: { calls: calls.length, withInput: calls.filter(call => call.tokensIn != null).length, withOutput: calls.filter(call => call.tokensOut != null).length },
      baselines: baselines.map((row) => {
        const current = events.find((event) => event.kind === row.kind);
        return {
          kind: row.kind,
          baselineSeconds: row.seconds,
          sampleSize: row.sampleSize,
          note: row.note,
          currentSeconds: current?._avg.seconds ?? null,
          observations: current?._count ?? 0,
        };
      }),
      events: events.map((event) => ({ kind: event.kind, count: event._count, avgSeconds: event._avg.seconds })),
      throughput: {
        completed: runs.filter((run) => run.outcome === "success").length,
        failed: runs.filter((run) => run.outcome === "failed").length,
        medianMinutes: median(durations),
        waitingOnYou: waiting,
      },
      trust: {
        approved: decided.approved ?? 0,
        edited: decided.edited ?? 0,
        rejected: decided.rejected ?? 0,
      },
      governance: { ledgerEntries: ledgerCount },
    };
  });

  app.post("/api/ledger/verify", async (request) => {
    const rows = await prisma.auditLedger.findMany({
      where: { userId: request.userId },
      orderBy: { ts: "asc" },
      select: { id: true, hash: true, prevHash: true, ts: true },
    });
    let previous: string | null = null;
    for (const row of rows) {
      if ((row.prevHash ?? null) !== previous) {
        return { ok: false, checked: rows.length, brokenAt: row.id, at: row.ts.toISOString() };
      }
      previous = row.hash;
    }
    return { ok: true, checked: rows.length };
  });
}
