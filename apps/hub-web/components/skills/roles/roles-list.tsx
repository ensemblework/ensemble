"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import Link from "next/link";
import { QueryError, SkeletonRows, Tag, cx } from "@/components/ui";
import { RoleMark, roleRunsOn } from "@/components/agent/role-agents";
import type { PickerAgent } from "@/components/agent/agent-picker";
import { plural } from "@/lib/format";
import { matchRoles, type RoleRecord } from "@/lib/roles";
import { CountLine, ListSearch, NoMatch, useSkillsPage } from "../skills-page";

/** The roles, in the person's order with the lead's first, as cards that open the editor (SPEC §6.1). */
export function RolesList({ query, roles, selectedId, agents }: { query: UseQueryResult<unknown>; roles: RoleRecord[]; selectedId: string | null; agents: PickerAgent[] }) {
  const { query: search, hrefFor } = useSkillsPage();
  const list = matchRoles(roles, search);
  return (
    <>
      <ListSearch placeholder="Search roles" />
      <CountLine>{search.trim() ? `${list.length} of ${plural(roles.length, "role")}` : plural(roles.length, "role")}</CountLine>
      {query.error ? (
        <QueryError error={query.error} retry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <SkeletonRows count={6} />
      ) : !list.length && roles.length ? (
        <NoMatch noun="roles" search={search} />
      ) : (
        <div className="space-y-2" data-testid="roles-list">
          {list.map((role) => {
            const selected = role.id === selectedId;
            const runsOn = roleRunsOn(role, agents);
            return (
              <div key={role.id} data-item-id={role.id} className={cx("tile relative rounded-md px-3 py-2.5", selected ? "bg-accent-soft" : "bg-panel")} data-active={selected || undefined}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <Link href={hrefFor(role.id)} replace scroll={false} className="min-w-0 flex-1 break-words text-[13.5px] font-semibold after:absolute after:inset-0" aria-current={selected ? "true" : undefined}>
                    {role.name}
                  </Link>
                  {role.mode === "always" && !role.leads ? <Tag tone="gray" className="shrink-0">Always</Tag> : null}
                </div>
                {role.summary ? <p className="mt-0.5 truncate text-[12.5px] text-muted" title={role.summary}>{role.summary}</p> : null}
                <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted">
                  <RoleMark role={role} size={12} />
                  <span className="min-w-0 truncate" title={runsOn}>{runsOn}</span>
                  <span className="shrink-0 text-faint" aria-hidden>·</span>
                  <span className="shrink-0">{plural(role.skills.length, "skill")}</span>
                </div>
                {role.threadsThisWeek !== undefined ? (
                  <p className="mt-0.5 text-[12px] text-muted" data-testid="role-threads-week">
                    {role.threadsThisWeek ? `Used by ${plural(role.threadsThisWeek, "thread")} this week` : "Not used this week"}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
