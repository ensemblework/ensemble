import type { CatalogSkill } from "@ensemble/skill-library";
import { api, type LibrarySkillInput, type SkillSummary } from "@/lib/api";
import { githubFetch } from "../library";

type Answer = { catalogId: string; skillId?: string; error?: string };

/**
 * Adds catalog skills to the Library: this browser reads each one from GitHub at the commit the catalog
 * pins (`readSkillSource`), then the API keeps its SKILL.md and source (`POST /api/skills/library`). One
 * answer per skill: its Library id (a skill already there from the same source is reused), or why not.
 * Skills of one repository share its tree listing (`readCache`), so a template costs one GitHub API request
 * per repository, not per skill.
 */
export async function addCatalogSkillsToLibrary(skills: CatalogSkill[], onAdded?: (rows: SkillSummary[]) => void): Promise<Answer[]> {
  // The readers load when a skill is added, not with the Roles tab.
  const { catalogInput, readCache, readSkillSource } = await import("@ensemble/skill-library/import");
  const cache = readCache();
  const reads = await Promise.all(
    skills.map(async (skill): Promise<{ skill: CatalogSkill; item?: LibrarySkillInput; error?: string }> => {
      try {
        const read = await readSkillSource(catalogInput(skill), { fetch: githubFetch, catalogId: skill.id, cache });
        const candidate = read.candidates.find((row) => row.path === skill.source.path) ?? read.candidates[0];
        return candidate ? { skill, item: { body: candidate.body, source: candidate.source, license: candidate.license } } : { skill, error: "No SKILL.md found at this link." };
      } catch (error) {
        return { skill, error: (error as Error).message };
      }
    }),
  );
  const answers = new Map<string, Answer>(reads.filter((row) => row.error).map((row) => [row.skill.id, { catalogId: row.skill.id, error: row.error }]));
  const ready = reads.filter((row): row is { skill: CatalogSkill; item: LibrarySkillInput } => Boolean(row.item));
  if (ready.length) {
    try {
      const result = await api.addLibrarySkills(ready.map((row) => row.item));
      if (result.added.length) onAdded?.(result.added);
      for (const added of result.added) {
        const catalogId = added.source?.kind === "github" ? added.source.catalogId : undefined;
        if (catalogId) answers.set(catalogId, { catalogId, skillId: added.id });
      }
      for (const row of result.already) answers.set(ready[row.index]!.skill.id, { catalogId: ready[row.index]!.skill.id, skillId: row.id });
      for (const row of result.errors) answers.set(ready[row.index]!.skill.id, { catalogId: ready[row.index]!.skill.id, error: row.error });
    } catch (error) {
      for (const row of ready) answers.set(row.skill.id, { catalogId: row.skill.id, error: (error as Error).message });
    }
  }
  return skills.map((skill) => answers.get(skill.id) ?? { catalogId: skill.id, error: "This skill could not be added to your library." });
}
