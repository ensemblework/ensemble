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
