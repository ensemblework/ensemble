/**
 * A node's role: one of the owner's Roles in Ensemble (Skills › Roles), the one set nodes, crews and Ensemble's
 * teams share. A name that is not one of them yet becomes a new role there when the node is saved.
 */
import type { NodeRole } from "./types";

export const ROLE_NAME_MAX = 80;

/** The role of mine with this name, in any case. */
export function roleNamed(roles: readonly NodeRole[] | undefined, name: string): NodeRole | null {
  const wanted = name.trim().toLowerCase();
  return wanted ? (roles ?? []).find((role) => role.name.trim().toLowerCase() === wanted) ?? null : null;
}

/** What the role field says under it: which role it is, or that a new one is made. */
export function roleHint(roles: readonly NodeRole[] | undefined, name: string): string {
  if (!roles) return "What it is in your team.";
  if (!name.trim()) return "Pick one of your roles in Ensemble, or name a new one.";
  const role = roleNamed(roles, name);
  if (!role) return "A new role: it joins your roles in Ensemble (Skills › Roles) when you save.";
  return role.summary.trim() ? `One of your roles in Ensemble: ${role.summary.trim()}` : "One of your roles in Ensemble.";
}
