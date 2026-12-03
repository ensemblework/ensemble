"use client";

/**
 * The Team picker (docs/16 §9, docs/04 §8): whether a Code thread or a run works as a team, and with which
 * of the person's agent roles. The same choices open from the Agents composer's Team chip and from Assign's
 * Team row. It changes a `TeamChoice` only; where it is kept is the caller's.
 */
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, UsersRound } from "lucide-react";
import Link from "next/link";
import { ENGINE_LABELS, type CodeEngine, type TeamChoice } from "@ensemble/shared-types";
import { InfoTip, Popover, Spinner, Toggle, cx } from "@/components/ui";
import { useSpaceAccess } from "@/lib/access";
import { api } from "@/lib/api";
import { plural } from "@/lib/format";
import { chosenRoles, setTeamRole, switchTeam, teamIsOn, teamLabel, teamMembers, type RoleRecord } from "@/lib/roles";
import { useModuleOn } from "@/lib/use-module";
import type { TeamBlock } from "@/lib/team-assign";
import type { PickerAgent } from "./agent-picker";
import { RoleMark, roleRunsOn } from "./role-agents";

export type TeamScope = "thread" | "run" | "profile";

const TIP: Record<TeamScope, string> = {
  thread: "The lead plans the work and hands steps to these roles, each in its own thread on this computer, and loops review findings back to the builder until they settle. Kept with this thread; new threads in this project start with the same team.",
  run: "The lead plans the work and hands steps to these roles, each in its own thread on the same computer, and loops review findings back to the builder until they settle. Only this run; Save to keeps it in the profile.",
  profile: "The lead plans the task and hands steps to these roles, each in its own thread on the same computer, and loops review findings back to the builder until they settle. Runs with this profile, Quick assign included, start with this team.",
};

export const ROLES_KEY = ["roles"] as const;

/** The space's agent roles, in their order (the lead's first). Off without the Skills module. */
export function useRoles(enabled = true) {
  const on = useModuleOn("skills");
  return useQuery({ queryKey: ROLES_KEY, queryFn: () => api.roles(), enabled: enabled && on, staleTime: 30_000 });
}

const NO_ROLES: RoleRecord[] = [];

/**
 * The roles a team can be made of here. A team is the space owner's own: in a space shared with you the
 * server leaves a team out, so there is none to choose (no Team chip, no Assign row, no Edit roles).
 */
export function useTeamRoles(enabled = true): RoleRecord[] {
  const access = useSpaceAccess();
  const owner = access.ready && !access.guest;
  const roles = useRoles(enabled && owner);
  return owner ? (roles.data?.roles ?? NO_ROLES) : NO_ROLES;
}

/** Whether the roles a team is made of are still on their way (`useTeamRoles` gives none until then). */
export function useTeamRolesLoading(enabled = true): boolean {
  const access = useSpaceAccess();
  const owner = access.ready && !access.guest;
  return useRoles(enabled && owner).isLoading || (enabled && !access.ready);
}

export function TeamPicker({
  value,
  onChange,
  scope,
  variant,
  roles,
  agents,
  computer,
  onClose,
  blocked,
  loading,
}: {
  value: TeamChoice;
  onChange: (next: TeamChoice) => void;
  scope: TeamScope;
  /** chip: the Agents composer; field: a form row (Assign). */
  variant: "chip" | "field";
  roles: readonly RoleRecord[];
  /** The agents on the computer the work runs on: a role whose agent is not signed in there says so. */
  agents?: PickerAgent[];
  computer?: string | null;
  /** The picker closed: where a choice is kept for later, it is saved then rather than on every switch. */
  onClose?: () => void;
  /** Why the team cannot work on this run as chosen (lib/team-assign.ts): the field is off, with the reason under it. */
  blocked?: TeamBlock | null;
  /** What decides whether the team works here is still loading: the field waits, and says so. */
  loading?: boolean;
}) {
  const access = useSpaceAccess();
  const members = teamMembers(value, roles);
  const on = teamIsOn(value, roles);
  const label = teamLabel(value, roles);
  if (access.guest) return null;
  if (loading && variant === "field") {
    return (
      <div data-testid="team-picker-loading">
        <button type="button" disabled aria-disabled="true" aria-busy="true" className="field flex h-9 w-full cursor-wait items-center gap-2 px-2.5 text-left text-[13px] text-muted" aria-label="Team, loading">
          <Spinner size={13} />
          <span className="min-w-0 flex-1 truncate">Loading the team…</span>
          <ChevronDown size={13} className="shrink-0 text-faint" aria-hidden />
        </button>
      </div>
    );
  }
  if (blocked && variant === "field") {
    return (
      <div data-testid="team-picker-blocked">
        <button type="button" disabled aria-disabled="true" aria-describedby="team-blocked-reason" className="field flex h-9 w-full cursor-not-allowed items-center gap-2 px-2.5 text-left text-[13px] opacity-50" aria-label="Team, off">
          <UsersRound size={13} className="shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 flex-1 truncate">Off</span>
          <ChevronDown size={13} className="shrink-0 text-faint" aria-hidden />
        </button>
        <p id="team-blocked-reason" className="mt-1.5 flex items-center gap-1 text-[12px] leading-[18px] text-muted" role="status">
          <span className="min-w-0">{blocked.line}</span>
          <InfoTip text={blocked.tip} label="Why the team is off" />
        </p>
      </div>
    );
  }
  return (
    <Popover
      width={340}
      maxHeight={460}
      align="left"
      scrollInside
      onClose={onClose}
      fill={variant === "field"}
      trigger={(open, toggle) => {
        const shared = { type: "button" as const, onClick: toggle, "aria-haspopup": "dialog" as const, "aria-expanded": open, "data-testid": "team-picker" };
        if (variant === "chip") {
          return (
            <button {...shared} className="agent-chip" aria-label={on ? `Team, ${plural(members.length, "role")}` : "Team, off"} title="Work as a team">
              <UsersRound size={13} className={cx("shrink-0", on && "text-accent")} aria-hidden />
              <span className="max-md:hidden">Team</span>
              {on ? <span className="tools-count">{members.length}</span> : null}
            </button>
          );
        }
        return (
          <button {...shared} className="field flex h-9 w-full items-center gap-2 px-2.5 text-left text-[13px]" aria-label={on ? `Team, ${label.text}: ${label.names}` : "Team, off"}>
            <UsersRound size={13} className="shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {label.text}
              {label.names ? <span className="text-faint"> · {label.names}</span> : null}
            </span>
            <ChevronDown size={13} className="shrink-0 text-faint" aria-hidden />
          </button>
        );
      }}
    >
      {() => <TeamChoices value={value} onChange={onChange} scope={scope} roles={roles} agents={agents} computer={computer} />}
    </Popover>
  );
}

/** The popover's body: the switch, a toggle per role, and where roles are edited. */
export function TeamChoices({
  value,
  onChange,
  scope,
  roles,
  agents,
  computer,
}: {
  value: TeamChoice;
  onChange: (next: TeamChoice) => void;
  scope: TeamScope;
  roles: readonly RoleRecord[];
  agents?: PickerAgent[];
  computer?: string | null;
}) {
  const on = value.on;
  const chosen = new Set(value.roleIds);
  // Chosen, whether or not the switch is on; the lead's own role is not one the lead hands work to.
  const count = chosenRoles(value, roles).filter((role) => !role.leads).length;
  return (
    <div className="-m-1 flex min-h-0 flex-1 flex-col" role="dialog" aria-label="Team" data-testid="team-choices">
      <div className="flex shrink-0 items-center gap-2 pb-1 pl-3 pr-2.5 pt-2">
        <span className="min-w-0 flex-1 text-[12.5px] font-medium text-ink">Work as a team</span>
        <InfoTip text={TIP[scope]} label="About teams" />
        <span className="inline-flex" data-autofocus>
          <Toggle checked={on && roles.length > 0} disabled={!roles.length} onChange={(next) => onChange(switchTeam(value, next, roles))} label="Work as a team" />
        </span>
      </div>
      <p className="shrink-0 px-3 pb-2 text-[11.5px] text-faint">The lead hands steps to the roles that are on.</p>
      <div role="list" aria-label="Roles" aria-disabled={!on || undefined} className={cx("min-h-0 flex-1 overflow-y-auto border-t border-line py-1", !on && "opacity-50")} data-testid="team-roles">
        {roles.length ? (
          roles.map((role) => {
            const agent = role.agent && !role.leads && agents ? agents.find((row) => row.id === role.agent) : undefined;
            const missing = agents && role.agent && !role.leads && !agent?.ready ? `${agent?.label ?? ENGINE_LABELS[role.agent as CodeEngine] ?? role.agent} is not signed in on ${computer ?? "this computer"}` : null;
            return (
              <div key={role.id} role="listitem" className="flex items-center gap-2.5 py-1.5 pl-3 pr-2.5 hover:bg-hover [@media(pointer:coarse)]:min-h-10">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-ink">{role.name}</span>
                  <span className={cx("mt-px flex min-w-0 items-center gap-1.5 text-[11px]", missing ? "text-warn" : "text-faint")}>
                    {missing ? null : <RoleMark role={role} size={11} />}
                    <span className="truncate">{missing ?? roleRunsOn(role, agents ?? [], scope === "run" ? "Leads: this run's own agent" : "Leads: this thread's own agent")}</span>
                    {role.mode === "always" && !role.leads && !missing ? <span className="shrink-0">· Always</span> : null}
                  </span>
                </span>
                <Toggle small checked={chosen.has(role.id)} disabled={!on} onChange={(next) => onChange(setTeamRole(value, role.id, next, roles))} label={role.name} />
              </div>
            );
          })
        ) : (
          <p className="px-3 py-1.5 text-[12.5px] text-muted">
            No roles yet. <Link href="/skills?tab=roles" className="text-accent hover:underline">Add roles</Link>
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-line px-3 py-2 text-[12px]">
        <span className="flex-1 text-faint">{plural(count, "role")}</span>
        <Link href="/skills?tab=roles" className="inline-flex items-center gap-0.5 text-muted hover:text-ink hover:underline">
          Edit roles <ArrowUpRight size={12} aria-hidden />
        </Link>
      </div>
    </div>
  );
}
