import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { STYLE_PROFILE_MAX_BYTES, type StyleProfile, validateStyleProfile } from "@ensemble/drawing";
import { Prisma } from "@prisma/client";
import { requireBrowserOrPhone } from "../bridge/auth.js";
import { accountIdOf } from "../lib/auth.js";
import { declareModule } from "../lib/module-gate.js";

// The drawing style profile (docs/stylus-drawing-build.md D6): one per account, written by Teach my handwriting
// (and later the weekly learning job, through a function, not this route), read when an agent draws in the person's
// hand. The routes are `personal` in sharing/policy.ts, so in a shared space they act on the signed-in account,
// never the space's owner. Saving needs the account's consent ("Let Ensemble's AI read and learn my handwriting",
// `users.handwriting_ai_at`); turning it off deletes the profile (drawings/consent.ts). Handwriting good enough to
// forge someone's writing is changed only from a signed-in page or the person's phone, never by another key.

export const CONSENT_NEEDED = "Turn on “Let Ensemble's AI read and learn my handwriting” to save your handwriting.";
const STALE = "Your handwriting was saved somewhere else since this page opened. Reload to see it.";

const putBody = z.object({
  profile: z.unknown(),
  /** The version the client last read (0: none saved yet): a save over another version is refused with 409. */
  version: z.number().int().min(0),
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
    requireBrowserOrPhone(request);
    const body = putBody.parse(request.body ?? {});
    const userId = account(request);
    const user = await db.user.findUnique({ where: { id: userId }, select: { handwritingAiAt: true } });
    if (!user?.handwritingAiAt) return reply.code(403).send({ error: CONSENT_NEEDED });
    const checked = validateStyleProfile(body.profile);
    if (!checked.ok) return reply.code(400).send({ error: checked.reason });
    const profile = checked.profile as unknown as Prisma.InputJsonValue;
    const glyphCount = Object.keys(checked.profile.glyphs).length;
    if (body.version === 0) {
      // A first save: two at once both reach the primary key, and the second is told to reload.
      try {
        return view(await db.drawingStyleProfile.create({ data: { userId, profile, glyphCount }, select }));
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return reply.code(409).send({ error: STALE });
        throw error;
      }
    }
    // The update names the version it replaces, so two saves of one version cannot both land.
    const { count } = await db.drawingStyleProfile.updateMany({ where: { userId, version: body.version }, data: { profile, glyphCount, version: { increment: 1 } } });
    if (!count) return reply.code(409).send({ error: STALE });
    return view(await db.drawingStyleProfile.findUnique({ where: { userId }, select }));
  });

  app.delete("/api/drawings/style", async (request, reply) => {
    requireBrowserOrPhone(request);
    await db.drawingStyleProfile.deleteMany({ where: { userId: account(request) } });
    return reply.code(204).send();
  });
}
