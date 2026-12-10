import { Prisma, type PrismaClient } from "@prisma/client";

/**
 * Learned skills: every provenance but `library` (skills fetched from a source, docs/04). The Hub
 * assistant, the completed-work miner and Ensemble Node read only these; a test checks each of them
 * filters with this rule (`skill-kinds.test.ts`).
 */
export const LEARNED_ONLY = { provenance: { not: "library" } } satisfies Prisma.SkillWhereInput;

/** `LEARNED_ONLY` in a raw read of `skills` (one that reads only the start of a body). */
export const LEARNED_ONLY_SQL = Prisma.sql`provenance <> 'library'`;

export const isLearned = (skill: { provenance: string }) => skill.provenance !== "library";

/** What the assistant's tools say when given a library skill's id. */
export const LIBRARY_SKILL_REFUSAL = "That is a library skill (added from a source); the assistant uses learned skills only. Change it on the Skills page.";

/** Throws `LIBRARY_SKILL_REFUSAL` when `id` is a library skill of the space (deleted ones included), for tools that take any record's id. */
export async function refuseLibrarySkill(db: Pick<PrismaClient, "skill">, userId: string, id: string): Promise<void> {
  const row = await db.skill.findFirst({ where: { id, userId }, select: { provenance: true } });
  if (row && !isLearned(row)) throw new Error(LIBRARY_SKILL_REFUSAL);
}
