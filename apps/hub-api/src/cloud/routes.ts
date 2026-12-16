/**
 * The web's side of syncing cloud runs (docs/43). A computer lists the cloud runs it started
 * (`GET /api/devices/self/cloud-runs`) whenever it is online, reads each from the agent's own cloud and
 * posts what it read with the run's progress (`cloud` on `/api/devices/self/jobs/:id/progress`), ending
 * it with `/complete` once the vendor says it ended. A run whose lease ran out while its computer was
 * away for days is listed too, so the computer can take it back (`/reattach`) and sync it.
 */
import type { Device } from "@prisma/client";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { cloudModel, cloudRunOf, type UsageWindow } from "@ensemble/shared-types";
import { providerAccessToken } from "../connectors/tokens.js";
import { INTERRUPTED_ERROR, LIVE_DEVICE_STATUSES } from "../devices/constants.js";
import { pairingsOf } from "../devices/earlier.js";
import { appendLedger } from "../lib/ledger.js";
import { copilotCloudLimits } from "./quota.js";
import { agentTaskPullRequest, AgentTasksError, checkAgentTasks, GITHUB_CONNECT, githubLogin, readAgentTask, startAgentTask } from "./agent-tasks.js";
import { cloudRequestOf } from "./request.js";

/** How long after its lease ran out a cloud run can still be taken back by its computer. */
const TAKE_BACK_MS = 30 * 24 * 3600_000;
/** How long a working GitHub connection for Copilot's cloud agent is taken as working. */
const GITHUB_CHECK_MS = 10 * 60_000;

type HeldLease = { ok: false; status: number; message: string } | { ok: true; job: { userId: string; context: unknown; cloud: unknown; model: string | null } };
type Deps = {
  ownDevice: (app: FastifyInstance, request: FastifyRequest, reply: FastifyReply) => Promise<Device | null>;
  holdLease: (app: FastifyInstance, device: Device, jobId: string, leaseToken: string) => Promise<HeldLease>;
};

const REPO = /^[\w.-]+\/[\w.-]+$/;
const CopilotCall = z.discriminatedUnion("op", [
  z.object({ op: z.literal("start"), leaseToken: z.string().min(1).max(200), repo: z.string().max(200).regex(REPO), base: z.string().max(200).nullish(), prompt: z.string().min(1).max(60_000) }),
  z.object({ op: z.literal("read"), leaseToken: z.string().min(1).max(200), repo: z.string().max(200).regex(REPO), task: z.string().min(1).max(200) }),
]);

type GithubCheck = { ready: boolean; account: string | null; problem: string | null; limits?: UsageWindow[] };
const checks = new Map<string, { at: number; result: GithubCheck }>();

/**
 * Whether this person's GitHub connection reaches Copilot's cloud agent: a list of one task, which starts nothing. With
 * it, the account's Actions minutes this month when GitHub shows them to the connection (quota.ts).
 */
async function githubCheck(userId: string): Promise<GithubCheck> {
  const held = checks.get(userId);
  if (held && Date.now() - held.at < GITHUB_CHECK_MS) return held.result;
  const token = await providerAccessToken(userId, "github").catch(() => null);
  let result: GithubCheck;
  if (!token) result = { ready: false, account: null, problem: GITHUB_CONNECT };
  else {
    try {
      await checkAgentTasks(token.token);
      const [account, limits] = await Promise.all([token.account ? Promise.resolve(token.account) : githubLogin(token.token), copilotCloudLimits(token.token)]);
      result = { ready: true, account, problem: null, ...(limits ? { limits } : {}) };
    } catch (error) {
      result = { ready: false, account: token.account, problem: `Your GitHub connection cannot reach Copilot's cloud agent: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  // Only a connection that works is kept: one made or fixed a minute ago counts at the next check.
  if (result.ready) checks.set(userId, { at: Date.now(), result });
  else checks.delete(userId);
  return result;
}

export async function cloudDeviceRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { prisma } = app;

  app.get("/api/devices/self/cloud-runs", async (request, reply) => {
    const device = await deps.ownDevice(app, request, reply);
    if (!device) return;
    const pairings = await pairingsOf(prisma, device);
    const since = new Date(Date.now() - TAKE_BACK_MS);
    const rows = await prisma.workspaceJob.findMany({
      where: {
        deviceId: { in: pairings },
        OR: [{ userId: device.userId }, { runnerAccountId: device.userId }],
        status: { in: [...LIVE_DEVICE_STATUSES, "interrupted"] },
        createdAt: { gte: since },
      },
      orderBy: { sequence: "asc" },
      take: 200,
      select: { id: true, status: true, error: true, context: true, cloud: true, leaseToken: true, deviceId: true, cancelRequestedAt: true, claimedAt: true },
    });
    const runs = [];
    for (const row of rows) {
      const request = cloudRequestOf(row.context);
      if (!request) continue;
      const state = cloudRunOf(row.cloud);
      const live = (LIVE_DEVICE_STATUSES as readonly string[]).includes(row.status);
      // A run cut off by its lease (its computer away for days) comes back only once it had started, and when nothing replaced it.
      if (!live) {
        if (row.error !== INTERRUPTED_ERROR || !state || row.cancelRequestedAt) continue;
        if (await prisma.workspaceJob.findFirst({ where: { continueFromJobId: row.id }, select: { id: true } })) continue;
      }
      runs.push({
        id: row.id,
        status: row.status,
        // The lease it holds; a run of an earlier pairing of this computer, or cut off, is taken back with /reattach first.
        leaseToken: live ? row.leaseToken : null,
        reattach: !live || row.deviceId !== device.id,
        cancelRequested: Boolean(row.cancelRequestedAt),
        claimedAt: row.claimedAt?.toISOString() ?? null,
        request,
        state,
      });
    }
    return { runs };
  });

  // Whether the person's GitHub connection can start Copilot's cloud agent, for a computer without a GitHub sign-in of its own.
  app.get("/api/devices/self/cloud/github", async (request, reply) => {
    const device = await deps.ownDevice(app, request, reply);
    if (!device) return;
    return githubCheck(device.userId);
  });

  /**
   * A Copilot cloud run's GitHub call, made here with the person's GitHub connection for the computer that holds the
   * run (docs/43): start its task once, or read the task it started. The token stays on the web.
   */
  app.post("/api/devices/self/jobs/:id/copilot", async (request, reply) => {
    const device = await deps.ownDevice(app, request, reply);
    if (!device) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const parsed = CopilotCall.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Name the repository (owner/repo) and the task." });
    const body = parsed.data;
    const held = await deps.holdLease(app, device, id, body.leaseToken);
    if (!held.ok) return reply.code(held.status).send({ error: held.message });
    if (cloudRequestOf(held.job.context)?.agent !== "copilot-cli") return reply.code(409).send({ error: "This run is not one in Copilot's cloud agent." });
    const state = cloudRunOf(held.job.cloud);
    if (body.op === "start" && state?.ref) return reply.code(409).send({ error: "This run already started in Copilot's cloud agent." });
    if (body.op === "read" && (!state || state.ref !== body.task || state.repo?.toLowerCase() !== body.repo.toLowerCase())) return reply.code(409).send({ error: "That is not this run's Copilot task." });
    const token = await providerAccessToken(device.userId, "github").catch(() => null);
    if (!token) return reply.code(409).send({ error: GITHUB_CONNECT });
    try {
      if (body.op === "start") {
        // The run's own model (Assign, the Agents tab, a run profile), whichever computer asks.
        const started = await startAgentTask(token.token, body.repo, { prompt: body.prompt, base: body.base ?? null, model: cloudModel(held.job.model) });
        await appendLedger({ userId: held.job.userId, actor: "system", action: "cloud.copilot_start", payload: { jobId: id, deviceId: device.id, repo: body.repo, task: started.task.id, model: started.model, modelSkipped: started.modelSkipped } });
        return started;
      }
      const task = await readAgentTask(token.token, body.repo, body.task);
      return { task, pullRequest: await agentTaskPullRequest(token.token, body.repo, task).catch(() => null) };
    } catch (error) {
      if (error instanceof AgentTasksError) return reply.code(422).send({ error: error.message });
      throw error;
    }
  });
}
