/**
 * Agent roles (docs/04 §8) and the team a Code thread or a run works with (`TeamChoice`): what the Roles
 * tab, the Team chip in the Agents composer and Assign's Team row show and change. The lead's role (the
 * Orchestrator template's, `leads`) can be in a team but is never counted among the roles the lead hands
 * work to.
 */
import type { AgentRoleRecord, TeamChoice } from "@ensemble/shared-types";
import { plural } from "./format";

export type RoleRecord = AgentRoleRecord;

export const TEAM_OFF: TeamChoice = { on: false, roleIds: [] };

/** Roles whose name, one line, instructions or skill names have every search word. */
export function matchRoles(roles: readonly RoleRecord[], search: string): RoleRecord[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...roles];
  return roles.filter((role) => {
    const text = [role.name, role.summary, role.instructions, ...role.skills.map((skill) => skill.name)].join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The roles a choice names that still exist, in the person's role order. */
export function chosenRoles(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): RoleRecord[] {
  if (!choice) return [];
  const ids = new Set(choice.roleIds);
  return roles.filter((role) => ids.has(role.id));
}

/** The roles the lead hands work to: chosen, on, and not the lead's own. */
export function teamMembers(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): RoleRecord[] {
  if (!choice?.on) return [];
  return chosenRoles(choice, roles).filter((role) => !role.leads);
}

/** A team works only with at least one role to hand work to; with none it is off. */
export function teamIsOn(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): boolean {
  return teamMembers(choice, roles).length > 0;
}

/** The lead's own role in a team that is on (the Orchestrator template's, `leads`), or null. */
export function teamLead(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): RoleRecord | null {
  if (!teamIsOn(choice, roles)) return null;
  return chosenRoles(choice, roles).find((role) => role.leads) ?? null;
}

/**
 * What a team's lead runs on when the person names no agent (docs/04 §8): its lead role's agent, model and thinking, as
 * the agent picker holds a choice; null when the team is off or its lead role names no agent.
 */
export function leadChoice(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): { provider: string; model: string; effort: string } | null {
  const lead = teamLead(choice, roles);
  return lead?.agent ? { provider: lead.agent, model: lead.model ?? "", effort: lead.effort ?? "default" } : null;
}

/** The choice as it goes on a turn or a run: roles that still exist, and off when none is left to hand work to. */
export function teamToSend(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): TeamChoice {
  const roleIds = chosenRoles(choice, roles).map((role) => role.id);
  return { on: Boolean(choice?.on) && teamIsOn({ on: true, roleIds }, roles), roleIds };
}

/** The "Work as a team" switch. Turning it on with no role chosen turns every role on. */
export function switchTeam(choice: TeamChoice | null | undefined, on: boolean, roles: readonly RoleRecord[]): TeamChoice {
  const kept = chosenRoles(choice, roles).map((role) => role.id);
  if (!on) return { on: false, roleIds: kept };
  return { on: true, roleIds: kept.some((id) => !roles.find((role) => role.id === id)?.leads) ? kept : roles.map((role) => role.id) };
}

/** One role on or off, the rest as they are, in role order. */
export function setTeamRole(choice: TeamChoice | null | undefined, id: string, on: boolean, roles: readonly RoleRecord[]): TeamChoice {
  const ids = new Set(chosenRoles(choice, roles).map((role) => role.id));
  if (on) ids.add(id);
  else ids.delete(id);
  return { on: Boolean(choice?.on), roleIds: roles.filter((role) => ids.has(role.id)).map((role) => role.id) };
}

/** Assign's Team field: "Off", or "4 roles" and their names. */
export function teamLabel(choice: TeamChoice | null | undefined, roles: readonly RoleRecord[]): { text: string; names: string } {
  const members = teamMembers(choice, roles);
  if (!members.length) return { text: "Off", names: "" };
  return { text: plural(members.length, "role"), names: members.map((role) => role.name).join(", ") };
}

/**
 * A role's child thread, which works for its lead's team and has none of its own: its thread says so with
 * `parent` and `role`, its row in the sessions list with `parentId`. Read from any shape, so a thread
 * without these fields is never one.
 */
export function isChildThread(thread: unknown): boolean {
  if (!thread || typeof thread !== "object") return false;
  const row = thread as { parent?: unknown; parentId?: unknown; role?: unknown };
  return Boolean(row.parent || row.parentId || row.role);
}

/** A project's default team as the Agents settings keep it (`settings.code.projects[].team`). */
export function projectTeam(projects: ReadonlyArray<{ id: string; team?: TeamChoice }> | undefined, projectId: string | null | undefined): TeamChoice | null {
  if (!projectId) return null;
  return projects?.find((row) => row.id === projectId)?.team ?? null;
}

/** Whether two choices say the same: on or off, and the same roles in any order. */
export function sameTeam(a: TeamChoice | null | undefined, b: TeamChoice | null | undefined): boolean {
  const left = a ?? TEAM_OFF;
  const right = b ?? TEAM_OFF;
  if (left.on !== right.on || left.roleIds.length !== right.roleIds.length) return false;
  const ids = new Set(left.roleIds);
  return right.roleIds.every((id) => ids.has(id));
}
