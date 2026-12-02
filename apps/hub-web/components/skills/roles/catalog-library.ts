import type { CatalogSkill } from "@ensemble/skill-library";

/**
 * Adds catalog skills to the Library: this browser reads each one from GitHub, then the API keeps its
 * SKILL.md and source. One answer per skill: the new skill's id, or why it could not be added.
 */
export async function addCatalogSkillsToLibrary(skills: CatalogSkill[]): Promise<Array<{ catalogId: string; skillId?: string; error?: string }>> {
  return skills.map((skill) => ({ catalogId: skill.id, error: "Adding skills to the Library is not available yet." }));
}
