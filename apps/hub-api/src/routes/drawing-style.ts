import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { STYLE_PROFILE_MAX_BYTES, type StyleProfile, validateStyleProfile } from "@ensemble/drawing";
import { Prisma } from "@prisma/client";
import { accountIdOf } from "../lib/auth.js";
import { declareModule } from "../lib/module-gate.js";

// The drawing style profile (docs/stylus-drawing-build.md D6): one per account, written by Teach my handwriting
// (and later the weekly learning job), read when an agent draws in the person's hand. The routes are `personal` in
// sharing/policy.ts, so in a shared space they act on the signed-in account, never the space's owner.

const putBody = z.object({
  profile: z.unknown(),
  /** The version the client last read: a save over a newer one is refused, so two tabs never undo each other. */
  version: z.number().int().min(0).optional(),
});

type Row = { version: number; profile: Prisma.JsonValue; glyphCount: number; updatedAt: Date };

function view(row: Row | null) {
  if (!row) return { profile: null, version: 0, glyphCount: 0, updatedAt: null };
  return { profile: row.profile as unknown as StyleProfile, version: row.version, glyphCount: row.glyphCount, updatedAt: row.updatedAt.toISOString() };
}

export async function drawingStyleRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "drawings");
  const db = app.prisma;
  const account = (request: FastifyRequest) => accountIdOf(request);
  const select = { version: true, profile: true, glyphCount: true, updatedAt: true } as const;

  app.get("/api/drawings/style", async (request) => view(await db.drawingStyleProfile.findUnique({ where: { userId: account(request) }, select })));

  app.put("/api/drawings/style", { bodyLimit: STYLE_PROFILE_MAX_BYTES + 16 * 1024 }, async (request, reply) => {
    const body = putBody.parse(request.body ?? {});
    const checked = validateStyleProfile(body.profile);
    if (!checked.ok) return reply.code(400).send({ error: checked.reason });
    const userId = account(request);
    const profile = checked.profile as unknown as Prisma.InputJsonValue;
    const glyphCount = Object.keys(checked.profile.glyphs).length;
    const saved = await db.$transaction(async (tx) => {
      const current = await tx.drawingStyleProfile.findUnique({ where: { userId }, select: { version: true } });
      if (body.version !== undefined && body.version !== (current?.version ?? 0)) return null;
      if (!current) return tx.drawingStyleProfile.create({ data: { userId, profile, glyphCount }, select });
      return tx.drawingStyleProfile.update({ where: { userId }, data: { profile, glyphCount, version: { increment: 1 } }, select });
    });
    if (!saved) return reply.code(409).send({ error: "Your handwriting was saved somewhere else since this page opened. Reload to see it." });
    return view(saved);
  });

  app.delete("/api/drawings/style", async (request, reply) => {
    await db.drawingStyleProfile.deleteMany({ where: { userId: account(request) } });
    return reply.code(204).send();
  });
}
