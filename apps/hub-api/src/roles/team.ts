/**
 * A team: the agent roles (`/api/roles`, docs/04 §8) a Code thread or an assigned run works with, kept on
 * each turn's job (`context.team`), as a project's default (`settings.code.projects[].team`) and on a run
 * profile (`RunProfile.team`). `resolveTeam` reads the chosen roles as the lead sees them: its own lead
 * role, if one is chosen, and the roles it hands work to.
 */
import type { PrismaClient } from "@prisma/client";
import { ENGINE_LABELS, skillKind, TeamChoice, type AgentRoleMode, type CodeEngine, type SkillKind } from "@ensemble/shared-types";

/** A role's backup: the agent (never "same as the lead"), model and effort a step runs on when the role's agent is out of usage. */
export type RoleBackup = { agent: string; model: string | null; effort: string | null };

export type ResolvedRole = {
  id: string;
  slug: string;
  name: string;
  summary: string;
  instructions: string;
  mode: AgentRoleMode;
  canEdit: boolean;
  /** Engine id, model and effort; null: the same as the lead's. */
  agent: string | null;
  model: string | null;
  effort: string | null;
  /** The person's backup for when the role's agent is out of its plan's usage on that computer; null: none. */
  backup: RoleBackup | null;
  skills: Array<{ id: string; slug: string; name: string; kind: SkillKind }>;
};

/** The team a job's context carries (`context.team`, set by Assign), or null when it carries none. */
export function jobTeam(jobContext: unknown): TeamChoice | null {
  const value = jobContext && typeof jobContext === "object" ? (jobContext as { team?: unknown }).team : undefined;
  const parsed = TeamChoice.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A choice as it is kept: each role once, in the order chosen. */
export function keptTeam(choice: TeamChoice): TeamChoice {
  return { on: choice.on, roleIds: [...new Set(choice.roleIds)] };
}

export type ResolvedTeam = {
  /**
   * The lead's own role: the thread's agent plans with its instructions and skills. Its agent, model and effort are what
   * a team's lead runs on when the person names none (roles/team-assign.ts `withLeadAgent`); its mode and file access do not apply.
   */
  lead: ResolvedRole | null;
  /** The roles the lead hands work to. */
  roles: ResolvedRole[];
};

/**
 * The roles of a team that is on, each with its enabled skills, in the order the person keeps their roles
 * (position). Roles in Trash or of another space, and skills that are off, deleted or of another space,
 * are left out. A team that is off has no roles.
 */
export async function resolveTeam(prisma: Pick<PrismaClient, "agentRole" | "skill">, spaceId: string, choice: TeamChoice | null | undefined): Promise<ResolvedTeam> {
  if (!choice?.on || !choice.roleIds.length) return { lead: null, roles: [] };
  const rows = await prisma.agentRole.findMany({
    where: { userId: spaceId, id: { in: [...new Set(choice.roleIds)] }, deletedAt: null },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const skillIds = [...new Set(rows.flatMap((row) => row.skillIds))];
  const skills = skillIds.length
    ? await prisma.skill.findMany({ where: { userId: spaceId, id: { in: skillIds }, deletedAt: null, enabled: true }, select: { id: true, slug: true, name: true, provenance: true } })
    : [];
  const byId = new Map(skills.map((skill) => [skill.id, { id: skill.id, slug: skill.slug, name: skill.name, kind: skillKind(skill.provenance) }]));
  const resolved = (row: (typeof rows)[number]): ResolvedRole => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    summary: row.summary,
    instructions: row.instructions,
    mode: row.mode === "always" ? "always" : "prefer",
    canEdit: row.canEdit,
    agent: row.agent,
    model: row.agent ? row.model : null,
    effort: row.agent ? row.effort : null,
    backup: row.backupAgent ? { agent: row.backupAgent, model: row.backupModel, effort: row.backupEffort } : null,
    skills: [...new Set(row.skillIds)].flatMap((id) => byId.get(id) ?? []),
  });
  const lead = rows.find((row) => row.leads);
  return { lead: lead ? resolved(lead) : null, roles: rows.filter((row) => !row.leads).map(resolved) };
}

/** Where a role runs, for the lead: "same as you", or the agent, model and effort it is set to. */
export function roleRunsOn(role: Pick<ResolvedRole, "agent" | "model" | "effort">): string {
  if (!role.agent) return "same as you";
  const agent = ENGINE_LABELS[role.agent as CodeEngine] ?? role.agent;
  const model = role.model ? (role.model.split("::").pop() || role.model) : "its default model";
  return [agent, model, ...(role.effort && role.effort !== "default" ? [`${role.effort} effort`] : [])].join(" · ");
}

/**
 * One line per role the lead hands work to, for its prompt: name and slug, what it does, where it runs (and its backup), its
 * mode, file access and skills.
 */
export function teamCatalogLines(roles: readonly ResolvedRole[]): string[] {
  return roles.map((role) => {
    const summary = role.summary.trim();
    const parts = [
      `- ${role.name} (\`${role.slug}\`): ${summary ? (/[.!?]$/.test(summary) ? summary : `${summary}.`) : "No summary."}`,
      `Runs on: ${roleRunsOn(role)}.`,
      ...(role.backup ? [`Backup when that agent is out of usage: ${roleRunsOn(role.backup)}.`] : []),
      `Mode: ${role.mode}.`,
      ...(role.canEdit ? [] : ["Read only."]),
      `Skills: ${role.skills.length ? role.skills.map((skill) => skill.name).join(", ") : "none"}.`,
    ];
    return parts.join(" ");
  });
}
