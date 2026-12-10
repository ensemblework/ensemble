/**
 * A cloud run of this computer's own Hub (docs/43): the CLI's `/run` or the desktop app with a run profile that
 * runs in the agent's cloud, on a runtime with `ENSEMBLE_DESKTOP=1`. The job is made here already taken
 * (`leaseOwner` "cloud", a lease for days), started at once, and followed by the same sync as a run from the
 * web, with this computer's own database as the sink. The local queue never runs it, and a restart of this
 * runtime leaves it running.
 */
import type { FastifyInstance } from "fastify";
import type { Prisma, PrismaClient } from "@prisma/client";
import { cloudModel, cloudRunOf, cloudStatusLabel, cloudEnded } from "@ensemble/shared-types";
import { CLOUD_LEASE_MS, LEASE_REJECTED, LIVE_DEVICE_STATUSES } from "../../devices/constants.js";
import { finishDeviceJob } from "../../devices/finish.js";
import { redactText } from "../../lib/redact.js";
import { sseHub } from "../../lib/sse.js";
import { pageAgentText } from "../../pages/agent-context.js";
import { RemoteError } from "../../remote/client.js";
import { timing } from "../../remote/contract.js";
import { cloudRequestOf, cloudSkills, LOCAL_CLOUD_OWNER } from "../request.js";
import { contextTierOf, fastOf } from "../../workspace/trust.js";
import { startCloudRun, syncCloudRuns, type CloudSink } from "./run.js";
import { useCopilotWebCheck, type CopilotWeb } from "./copilot.js";
import { env } from "../../config.js";
import { providerAccessToken } from "../../connectors/tokens.js";
import { agentTaskPullRequest, checkAgentTasks, GITHUB_CONNECT, readAgentTask, startAgentTask } from "../agent-tasks.js";

export function isLocalCloudJob(job: { deviceId: string | null; leaseOwner: string | null }): boolean {
  return !job.deviceId && job.leaseOwner === LOCAL_CLOUD_OWNER;
}

const live = (status: string) => (LIVE_DEVICE_STATUSES as readonly string[]).includes(status);

/** Copilot's cloud agent with the GitHub connection in this computer's own Hub, for a run of that Hub, with the run's model. */
function localCopilot(prisma: PrismaClient): CopilotWeb {
  const token = async () => {
    const found = await providerAccessToken(env.ENSEMBLE_DEV_USER_ID, "github").catch(() => null);
    if (!found) throw new Error(GITHUB_CONNECT);
    return found.token;
  };
  return {
    check: async () => {
      const found = await providerAccessToken(env.ENSEMBLE_DEV_USER_ID, "github").catch(() => null);
      if (!found) return { ready: false, account: null, problem: GITHUB_CONNECT };
      await checkAgentTasks(found.token);
      return { ready: true, account: found.account };
    },
    start: async (id, _lease, input) => {
      const job = await prisma.workspaceJob.findUnique({ where: { id }, select: { model: true } });
      return startAgentTask(await token(), input.repo, { prompt: input.prompt, base: input.base, model: cloudModel(job?.model) });
    },
    read: async (_id, _lease, input) => {
      const key = await token();
      const task = await readAgentTask(key, input.repo, input.task);
      return { task, pullRequest: await agentTaskPullRequest(key, input.repo, task).catch(() => null) };
    },
  };
}

/** This computer's own database as the place a cloud run's state goes. */
export function localCloudSink(prisma: PrismaClient): CloudSink {
  return {
    journal: "local",
    copilot: localCopilot(prisma),
    async progress(id, leaseToken, body) {
      const job = await prisma.workspaceJob.findFirst({ where: { id, deviceId: null, leaseOwner: LOCAL_CLOUD_OWNER, leaseToken } });
      if (!job || !live(job.status)) throw new RemoteError(409, LEASE_REJECTED);
      const now = new Date();
      const before = cloudRunOf(job.cloud);
      await prisma.workspaceJob.update({
        where: { id },
        data: {
          status: "running",
          progress: redactText(body.progress).slice(0, 200),
          lastProgressAt: now,
          leaseUntil: new Date(now.getTime() + CLOUD_LEASE_MS),
          ...(job.startedAt ? {} : { startedAt: now }),
          ...(body.cloud ? { cloud: body.cloud as unknown as Prisma.InputJsonValue } : {}),
        },
      });
      if (!job.runId) {
        const run = await prisma.run.create({ data: { taskId: job.taskId, userId: job.userId, worker: "workspace", requestedModel: job.model, assignmentInstructions: job.instructions || null } });
        await prisma.workspaceJob.update({ where: { id }, data: { runId: run.id } });
      }
      if (body.cloud && (before?.status !== body.cloud.status || before?.ref !== body.cloud.ref)) {
        await prisma.workspaceEvent.create({ data: { jobId: id, kind: "cloud", data: { status: body.cloud.status, label: cloudStatusLabel(body.cloud), url: body.cloud.url, ended: cloudEnded(body.cloud.status) } } });
      }
      if (body.logs) {
        const text = redactText(body.logs.text);
        await prisma.workspaceLogChunk
          .create({ data: { jobId: id, seqFrom: body.logs.seqFrom, seqTo: Math.max(body.logs.seqFrom, body.logs.seqTo), text, bytes: Buffer.byteLength(text) } })
          .catch(() => undefined);
      }
      sseHub.publish(job.userId, { event: "workspace", data: { id } });
    },
    async complete(id, leaseToken, body) {
      const job = await prisma.workspaceJob.findFirst({
        where: { id, deviceId: null, leaseOwner: LOCAL_CLOUD_OWNER, leaseToken },
        include: { task: { select: { id: true, title: true, status: true, owner: true } } },
      });
      if (!job) throw new RemoteError(409, LEASE_REJECTED);
      const ok = await finishDeviceJob(prisma, job, { outcome: body.outcome, summary: body.summary, results: body.results, totals: body.totals });
      if (!ok) throw new RemoteError(409, LEASE_REJECTED);
    },
    async cloudRuns() {
      const rows = await prisma.workspaceJob.findMany({
        where: { deviceId: null, leaseOwner: LOCAL_CLOUD_OWNER, status: { in: [...LIVE_DEVICE_STATUSES] } },
        orderBy: { sequence: "asc" },
        take: 200,
        select: { id: true, status: true, context: true, cloud: true, leaseToken: true, cancelRequestedAt: true, claimedAt: true },
      });
      return rows.flatMap((row) => {
        const request = cloudRequestOf(row.context);
        if (!request) return [];
        return [{ id: row.id, status: row.status, leaseToken: row.leaseToken, reattach: false, cancelRequested: Boolean(row.cancelRequestedAt), claimedAt: row.claimedAt?.toISOString() ?? null, request, state: cloudRunOf(row.cloud) }];
      });
    },
  };
}

/** Starts a cloud run this computer's own Hub just made. Never throws: one that cannot start ends with why. */
export async function startLocalCloudRun(prisma: PrismaClient, jobId: string, log: (message: string, error?: unknown) => void = () => {}): Promise<void> {
  const job = await prisma.workspaceJob.findUnique({ where: { id: jobId }, include: { task: { select: { title: true, description: true, notes: true, page: { select: { content: true } } } } } });
  const request = job ? cloudRequestOf(job.context) : null;
  if (!job || !request || !job.leaseToken) return;
  const page = await pageAgentText(prisma, job.userId, job.task.page?.content ?? null, job.task.notes, 6000, 9500).catch(() => job.task.notes ?? "");
  const skills = await cloudSkills(prisma, job).catch(() => []);
  await startCloudRun(
    localCloudSink(prisma),
    {
      id: job.id,
      leaseToken: job.leaseToken,
      title: job.task.title,
      task: { title: job.task.title, description: job.task.description ?? "", page },
      instructions: job.instructions,
      attachments: [],
      repoUrl: job.repoUrl,
      folderLabel: null,
      folder: job.externalRoot,
      model: job.model,
      reasoningEffort: job.reasoningEffort,
      contextTier: contextTierOf(job.context),
      fast: fastOf(job.context),
    },
    skills.length ? { ...request, skills } : request,
    log,
  );
}

/** Follows this computer's own cloud runs: at start (they went on while it was off), then every minute. */
export function startLocalCloudSync(app: FastifyInstance): () => void {
  const sink = localCloudSink(app.prisma);
  if (sink.copilot) useCopilotWebCheck(sink.copilot.check);
  const log = (message: string, error?: unknown) => app.log.warn({ err: error }, message);
  const tick = () => void syncCloudRuns(sink, log).catch((error: unknown) => log("could not sync this computer's cloud runs", error));
  const first = setTimeout(tick, 5_000);
  const timer = setInterval(tick, timing().cloudSyncMs);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Syncs this computer's own cloud runs now (a stop the person just asked for). */
export function syncLocalCloudRuns(prisma: PrismaClient): Promise<void> {
  return syncCloudRuns(localCloudSink(prisma));
}
