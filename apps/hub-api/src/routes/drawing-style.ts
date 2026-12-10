import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { STYLE_PROFILE_MAX_BYTES, type StyleProfile, validateStyleProfile } from "@ensemble/drawing";
import { Prisma, type PrismaClient } from "@prisma/client";
import { requireBrowserOrPhone } from "../bridge/auth.js";
import { accountIdOf } from "../lib/auth.js";
import { declareModule } from "../lib/module-gate.js";
import { learnHandwritingStyle, learningView, resetLearning, type LearningResult } from "../drawings/style-learning.js";

// The drawing style profile (docs/stylus-drawing-build.md D6): one per account, written by Teach my handwriting
// and by learning from their notes (drawings/style-learning.ts: the weekly pass, or Learn now here), read when an agent draws in the person's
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

type Db = Pick<PrismaClient, "$queryRaw">;

/** Whether the account lets Ensemble's AI read and learn its handwriting; `hold` keeps the row until commit. */
async function consented(db: Db, userId: string, hold = false): Promise<boolean> {
  const rows = hold
    ? await db.$queryRaw<unknown[]>`SELECT 1 FROM users WHERE id = ${userId} AND handwriting_ai_at IS NOT NULL FOR SHARE`
    : await db.$queryRaw<unknown[]>`SELECT 1 FROM users WHERE id = ${userId} AND handwriting_ai_at IS NOT NULL`;
  return rows.length > 0;
}

function view(row: Row | null) {
  if (!row) return { profile: null, version: 0, glyphCount: 0, updatedAt: null };
  return { profile: row.profile as unknown as StyleProfile, version: row.version, glyphCount: row.glyphCount, updatedAt: row.updatedAt.toISOString() };
}

/** Accounts with a Learn now pass running in this process. */
const learningNow = new Set<string>();

export async function drawingStyleRoutes(app: FastifyInstance): Promise<void> {
  declareModule(app, "drawings");
  const db = app.prisma;
  const account = (request: FastifyRequest) => accountIdOf(request);
  const select = { version: true, profile: true, glyphCount: true, updatedAt: true } as const;

  app.get("/api/drawings/style", async (request) => {
    const userId = account(request);
    const [row, learning] = await Promise.all([db.drawingStyleProfile.findUnique({ where: { userId }, select }), learningView(db, userId)]);
    return { ...view(row), learning };
  });

  // Learn now (Settings › Handwriting): a learning pass at once, from whatever the person wrote since the last.
  app.post("/api/drawings/style/learn", async (request, reply) => {
    requireBrowserOrPhone(request);
    const userId = account(request);
    if (!(await consented(db, userId))) return reply.code(403).send({ error: CONSENT_NEEDED });
    if (learningNow.has(userId)) return reply.code(409).send({ error: "Ensemble is already learning your handwriting. Try again in a minute." });
    learningNow.add(userId);
    let result: LearningResult;
    try {
      result = await learnHandwritingStyle(db, userId, { now: true });
    } finally {
      learningNow.delete(userId);
    }
    if (result.status === "off") return reply.code(403).send({ error: CONSENT_NEEDED });
    if (result.status === "stale") return reply.code(409).send({ error: STALE });
    const [row, state] = await Promise.all([db.drawingStyleProfile.findUnique({ where: { userId }, select }), learningView(db, userId)]);
    return { ...view(row), learning: state, result };
  });

  app.put("/api/drawings/style", { bodyLimit: STYLE_PROFILE_MAX_BYTES + 16 * 1024 }, async (request, reply) => {
    requireBrowserOrPhone(request);
    const body = putBody.parse(request.body ?? {});
    const userId = account(request);
    if (!(await consented(db, userId))) return reply.code(403).send({ error: CONSENT_NEEDED });
    const checked = validateStyleProfile(body.profile);
    if (!checked.ok) return reply.code(400).send({ error: checked.reason });
    const profile = checked.profile as unknown as Prisma.InputJsonValue;
    const glyphCount = Object.keys(checked.profile.glyphs).length;
    try {
      const saved = await db.$transaction(async (tx) => {
        // Consent is checked with the account row held, in the same transaction as the write: turning the
        // setting off (`PATCH /api/auth/me`) updates that row first, so it waits for this save and then deletes
        // what it wrote (drawings/consent.ts), or this save sees the setting off.
        if (!(await consented(tx, userId, true))) return "consent" as const;
        // A first save: two at once both reach the primary key, and the second is told to reload.
        if (body.version === 0) return tx.drawingStyleProfile.create({ data: { userId, profile, glyphCount }, select });
        // The update names the version it replaces, so two saves of one version cannot both land.
        const { count } = await tx.drawingStyleProfile.updateMany({ where: { userId, version: body.version }, data: { profile, glyphCount, version: { increment: 1 } } });
        return count ? tx.drawingStyleProfile.findUnique({ where: { userId }, select }) : ("stale" as const);
      });
      if (saved === "consent") return reply.code(403).send({ error: CONSENT_NEEDED });
      if (saved === "stale" || !saved) return reply.code(409).send({ error: STALE });
      return view(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return reply.code(409).send({ error: STALE });
      throw error;
    }
  });

  app.delete("/api/drawings/style", async (request, reply) => {
    requireBrowserOrPhone(request);
    const userId = account(request);
    await db.$transaction(async (tx) => {
      await tx.drawingStyleProfile.deleteMany({ where: { userId } });
      // What learning read stays read, so deleted handwriting is not learned again from old notes.
      await resetLearning(tx, userId);
    });
    return reply.code(204).send();
  });
}
