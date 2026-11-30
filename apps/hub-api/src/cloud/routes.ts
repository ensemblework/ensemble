/**
 * The web's side of syncing cloud runs (docs/43). A computer lists the cloud runs it started
 * (`GET /api/devices/self/cloud-runs`) whenever it is online, reads each from the agent's own cloud and
 * posts what it read with the run's progress (`cloud` on `/api/devices/self/jobs/:id/progress`), ending
 * it with `/complete` once the vendor says it ended. A run whose lease ran out while its computer was
 * away for days is listed too, so the computer can take it back (`/reattach`) and sync it.
 */
import type { Device } from "@prisma/client";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { cloudRunOf } from "@ensemble/shared-types";
import { INTERRUPTED_ERROR, LIVE_DEVICE_STATUSES } from "../devices/constants.js";
import { pairingsOf } from "../devices/earlier.js";
import { cloudRequestOf } from "./request.js";

/** How long after its lease ran out a cloud run can still be taken back by its computer. */
const TAKE_BACK_MS = 30 * 24 * 3600_000;

type Deps = { ownDevice: (app: FastifyInstance, request: FastifyRequest, reply: FastifyReply) => Promise<Device | null> };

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
}
