import { ENSEMBLE_VERSION } from "@ensemble/shared-types";
import { releaseInfo, desktopUpdate } from "../lib/release-info.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config.js";
import { schedulerSnapshot } from "../jobs/scheduler-clock.js";
import { deployedCommit, healthTimeoutMs, probeAgent, probeRedis, readDeepHealth, schedulerStaleMs } from "../lib/health.js";
import { useInProcessRuntime } from "../runtime/mode.js";
import { prisma } from "../lib/prisma.js";
import { redis } from "../lib/redis.js";
import { sseHandler, type Listener } from "../lib/sse.js";
import { CLIENT_ID } from "../lib/code-watch.js";
import { redoLast, undoLast } from "../lib/undo.js";
import { pendingApprovalsWhere } from "../lib/needs-me.js";

const HistoryBody = z.object({ entryId: z.string().min(1).optional() });


async function ready(reply: FastifyReply) {
  const timeoutMs = healthTimeoutMs();
  const body = await readDeepHealth({
    postgres: () => prisma.$queryRaw`SELECT 1`,
    redis: () => probeRedis(redis),
    agent: () => (useInProcessRuntime() ? Promise.resolve() : probeAgent(env.AGENT_RUNTIME_URL, timeoutMs)),
    scheduler: schedulerSnapshot(),
    timeoutMs,
    staleMs: schedulerStaleMs(),
  });
  return reply.code(body.ok ? 200 : 503).send(body);
}

export async function miscRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/desktop/update/:target/:arch/:current", async (request, reply) => {
    const { target, arch, current } = z.object({ target: z.enum(["darwin", "windows", "linux"]), arch: z.enum(["aarch64", "x86_64"]), current: z.string().regex(/^\d+\.\d+\.\d+$/) }).parse(request.params);
    try { const update = await desktopUpdate(target, arch, current); return update ?? reply.code(204).send(); }
    catch { return reply.code(503).send({ error: "Updates are unavailable right now. Try again later." }); }
  });
  app.get("/api/version", async request => { const query = z.object({ updates: z.literal("1").optional() }).parse(request.query); return releaseInfo(query.updates === "1"); });
  app.get("/health", async (request, reply) => {
    const deep = (request.query as { deep?: string }).deep;
    if (deep === "1" || deep === "true") return ready(reply);
    const commit = deployedCommit();
    return { ok: true, service: "hub-api", version: ENSEMBLE_VERSION, ...(commit ? { commit } : {}) };
  });

  app.get("/health/ready", async (_request, reply) => ready(reply));

  /**
   * The stream connects to 127.0.0.1 so it never competes with API calls for
   * localhost's six connections, and the session cookie does not travel there.
   * A one-use ticket fetched over localhost carries the identity across.
   */
  const tickets = new Map<string, { userId: string; listener: Listener; expires: number }>();
  const stillListening = async (spaceId: string, listener: Listener): Promise<boolean> => {
    if (listener.owner !== false || !listener.accountId) return true;
    if (listener.share?.linkId) return Boolean(await prisma.publicLink.findUnique({ where: { id: listener.share.linkId }, select: { id: true } }));
    if (listener.share?.shareId) return Boolean(await prisma.share.findFirst({ where: { id: listener.share.shareId, recipientId: listener.accountId }, select: { id: true } }));
    return Boolean(await prisma.spaceMember.findUnique({ where: { spaceId_accountId: { spaceId, accountId: listener.accountId } }, select: { id: true } }));
  };
  const listenerOf = (request: FastifyRequest, client?: string): Listener => {
    const access = request.access ?? { kind: "owner" as const };
    return {
      ...(client ? { client } : {}),
      accountId: request.accountId ?? request.userId,
      owner: access.kind === "owner",
      ...(access.kind === "share" ? { share: { kind: access.resource, resourceId: access.resourceId, shareId: access.shareId } } : {}),
      ...(access.kind === "link" ? { share: { kind: access.resource, resourceId: access.resourceId, linkId: access.linkId } } : {}),
    };
  };

  app.post("/api/events/ticket", async (request) => {
    for (const [key, value] of tickets) if (value.expires < Date.now()) tickets.delete(key);
    while (tickets.size > 200) {
      const oldest = tickets.keys().next().value;
      if (oldest === undefined) break;
      tickets.delete(oldest);
    }
    // The screen this stream is for (a whiteboard names it when it watches), so frames for watchers find it.
    const { client } = z.object({ client: z.string().regex(CLIENT_ID).optional() }).parse(request.body ?? {});
    const ticket = randomBytes(18).toString("base64url");
    tickets.set(ticket, { userId: request.userId, listener: listenerOf(request, client), expires: Date.now() + 60_000 });
    return { ticket };
  });

  app.get("/api/events", async (request, reply) => {
    const { ticket, client: named } = request.query as { ticket?: string; client?: string };
    const entry = ticket ? tickets.get(ticket) : undefined;
    if (ticket) tickets.delete(ticket);
    const live = entry && entry.expires > Date.now() ? entry : null;
    const userId = live ? live.userId : request.userId;
    if (!userId) return reply.code(401).send({ error: "Sign in to Ensemble first." });
    // A ticket made before someone lost access must not open the stream after.
    if (live && !(await stillListening(userId, live.listener))) return reply.code(404).send({ error: "This space is not shared with you anymore." });
    // A stream opened with the session or a key (the phone app) may name its screen too, for a whiteboard's frames.
    const client = typeof named === "string" && CLIENT_ID.test(named) ? named : undefined;
    await sseHandler(request, reply, userId, live ? live.listener : listenerOf(request, client));
  });

  app.get("/api/approvals", async (request) => {
    const approvals = await prisma.approval.findMany({
      where: pendingApprovalsWhere(request.userId),
      orderBy: { requestedAt: "asc" },
    });
    return {
      approvals: approvals.map((a) => ({
        id: a.id,
        runId: a.runId,
        taskId: a.taskId,
        kind: a.kind,
        title: a.title,
        preview: a.preview,
        decision: a.decision,
        requestedAt: a.requestedAt.toISOString(),
      })),
    };
  });

  app.post("/api/undo", async (request, reply) => {
    const body = HistoryBody.parse(request.body ?? {});
    try {
      return await undoLast(prisma, request.userId, body.entryId);
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 204) return reply.code(204).send();
      throw error;
    }
  });

  app.post("/api/redo", async (request, reply) => {
    const body = HistoryBody.parse(request.body ?? {});
    try {
      return await redoLast(prisma, request.userId, body.entryId);
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 204) return reply.code(204).send();
      throw error;
    }
  });
}
