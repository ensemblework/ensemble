import type { SkillSource } from "@ensemble/shared-types";
import data from "./catalog.json" with { type: "json" };
import type { AgentRoleInput, Catalog, CatalogCategory, CatalogRole, CatalogSkill } from "./types.js";

/** The curated skills, their categories and the template roles. */
export const CATALOG: Catalog = data as Catalog;
export const CATALOG_CATEGORIES: readonly CatalogCategory[] = CATALOG.categories;

const skills = new Map(CATALOG.skills.map((skill) => [skill.id, skill]));
const roles = new Map(CATALOG.roles.map((role) => [role.id, role]));

export function catalogSkill(id: string): CatalogSkill | undefined {
  return skills.get(id);
}

/**
 * The commit a skill added from the catalog (`source.catalogId`) updates to: the one Ensemble reviewed for its
 * entry, never wherever `ref` has moved since, and only while the skill still holds text the catalog reviewed
 * (that commit, or one the entry was pinned to before). A skill holding any other commit, or whose entry is gone
 * or now names another folder, keeps the commit it holds: no update. Undefined for a skill added by link, which
 * follows the head of its `ref`.
 */
export function reviewedCommit(source: SkillSource | null | undefined): string | undefined {
  if (source?.kind !== "github" || !source.catalogId) return undefined;
  const entry = skills.get(source.catalogId)?.source;
  const same = entry?.commit && entry.repo.toLowerCase() === source.repo.toLowerCase() && entry.path === source.path;
  const reviewedText = same && (source.commit === entry.commit || entry.earlier?.includes(source.commit) === true);
  return reviewedText ? entry.commit : source.commit;
}

export function catalogRole(id: string): CatalogRole | undefined {
  return roles.get(id);
}

export function catalogSkillsIn(category: string): CatalogSkill[] {
  return CATALOG.skills.filter((skill) => skill.category === category);
}

/**
 * A new role's fields from a template, without its skills: the person adds the template's catalog skills
 * to their Library first and passes the ids those skills got there.
 */
export function templateRoleInput(role: CatalogRole): AgentRoleInput {
  return { name: role.name, summary: role.summary, instructions: role.instructions, mode: role.mode, canEdit: role.canEdit, leads: role.leads };
}
