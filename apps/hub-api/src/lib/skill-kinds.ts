import type { Prisma } from "@prisma/client";

/**
 * Learned skills: every provenance but `library` (skills fetched from a source, docs/04). The Hub
 * assistant, the completed-work miner and Ensemble Node read only these; a test checks each of them
 * filters with this rule (`skill-kinds.test.ts`).
 */
export const LEARNED_ONLY = { provenance: { not: "library" } } satisfies Prisma.SkillWhereInput;

export const isLearned = (skill: { provenance: string }) => skill.provenance !== "library";

/** What the assistant's tools say when given a library skill's id. */
export const LIBRARY_SKILL_REFUSAL = "That is a library skill (added from a source); the assistant uses learned skills only. Change it on the Skills page.";
