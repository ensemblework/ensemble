import type { PrismaClient } from "@prisma/client";

// The account's consent to have its handwriting read (docs/stylus-drawing-build.md, D6 "Consent"): off by
// default, kept on the account row (`users.handwriting_ai_at`), never on a space, so it is the writer's own
// choice wherever their ink is.

/**
 * Turning the setting off: every reading of the account's handwriting goes, in every space, and so does every
 * reading of a group with a stroke the account last edited (a reading needs every editor's consent too). The
 * account's style profile goes as well, taught glyphs included: it exists only with the setting on (D6), and so does
 * what learning kept about which notes it read.
 */
/**
 * The learning pass's state (drawings/style-learning.ts): which notes it read, which glyphs it added, and when. Kept
 * here, with what turning the setting off deletes, so this file needs nothing from the learning pass (which reads ink
 * through view.ts, which needs this file).
 */
export const STYLE_LEARNING_STATE = "hub.style-learning";

export async function forgetHandwriting(db: PrismaClient, account: string): Promise<number> {
  await db.drawingStyleProfile.deleteMany({ where: { userId: account } });
  await db.preference.deleteMany({ where: { userId: account, key: STYLE_LEARNING_STATE } });
  const written = (await db.drawingTranscription.deleteMany({ where: { authorId: account } })).count;
  const edited = await db.$executeRaw`
    DELETE FROM drawing_transcriptions t
    WHERE EXISTS (SELECT 1 FROM drawing_elements e WHERE e.page_id = t.page_id AND e.element_id = ANY(t.element_ids) AND e.updated_by = ${account})`;
  return written + edited;
}

/** Accounts among `ids` that let Ensemble's AI read their handwriting. */
export async function handwritingAllowed(db: PrismaClient, ids: Iterable<string | null | undefined>): Promise<Set<string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Set();
  const rows = await db.user.findMany({ where: { id: { in: wanted }, handwritingAiAt: { not: null } }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}
