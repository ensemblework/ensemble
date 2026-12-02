"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { ROLES_KEY, useRoles } from "@/components/agent/team-picker";
import { useRoleAgents } from "@/components/agent/role-agents";
import { useToast } from "@/components/toast";
import { Empty, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { plural } from "@/lib/format";
import { forgetRole } from "@/lib/role-skill-adds";
import type { RoleRecord } from "@/lib/roles";
import { useModuleOn } from "@/lib/use-module";
import { SplitView, useOpenFirst, useSkillsPage } from "../skills-page";
import { NewRoleMenu, templateRows, useRoleMaking } from "./new-role-menu";
import { RoleEditor } from "./role-editor";
import { RolesList } from "./roles-list";

/**
 * The Roles tab of the Skills page (SPEC §6): agent roles, a kind of work the lead hands off with its own
 * skills, agent and model. The page mounts `useRolesTab()` (whether the tab shows, and its count),
 * `RolesAction` (the header's New role) and `RolesTab` (the list and the editor).
 */
export function useRolesTab(): { shown: boolean; count: number | undefined } {
  const on = useModuleOn("skills");
  const roles = useRoles();
  return { shown: on, count: roles.data?.roles.length };
}

export function RolesAction() {
  const roles = useRoles();
  return <NewRoleMenu roles={roles.data?.roles ?? []} />;
}

export function RolesTab() {
  const query = useRoles();
  const agents = useRoleAgents();
  const { selectedId, select } = useSkillsPage();
  const client = useQueryClient();
  const toast = useToast();
  const making = useRoleMaking();
  const roles = query.data?.roles;
  const openId = useOpenFirst(roles?.[0]?.id);
  const open = roles?.find((role) => role.id === openId) ?? null;

  const remove = async (role: RoleRecord) => {
    const list = client.getQueryData<{ roles: RoleRecord[] }>(ROLES_KEY)?.roles ?? [];
    const at = list.findIndex((row) => row.id === role.id);
    const next = list[at + 1] ?? list[at - 1] ?? null;
    // Out of the list first: the editor that closes then drops its waiting text, and skills on their way stop.
    client.setQueryData<{ roles: RoleRecord[] }>(ROLES_KEY, (current) => (current ? { roles: current.roles.filter((row) => row.id !== role.id) } : current));
    forgetRole(role.id);
    select(next?.id ?? null);
    try {
      const { undoEntryId } = await api.deleteRole(role.id);
      toast(`Deleted ${role.name}.`, {
        action: {
          label: "Undo",
          run: () =>
            void api.undo(undoEntryId ?? undefined).then(
              () => client.invalidateQueries({ queryKey: ROLES_KEY }).then(() => select(role.id)),
              (error: Error) => toast(error.message, { tone: "error" }),
            ),
        },
      });
    } catch (error) {
      toast((error as Error).message, { tone: "error" });
    } finally {
      void client.invalidateQueries({ queryKey: ROLES_KEY });
    }
  };

  if (query.isSuccess && roles && !roles.length) return <RolesEmpty making={making} />;
  return (
    <SplitView
      backLabel="All roles"
      list={<RolesList query={query} roles={roles ?? []} selectedId={openId} agents={agents} />}
      detail={
        open ? (
          <RoleEditor
            key={open.id}
            role={open}
            agents={agents}
            onDuplicate={() => void making.duplicate(open)}
            onDelete={() => void remove(open)}
            onAddCatalog={(skill) => making.addCatalog(open, skill)}
            onRetry={(catalogId) => making.retry(open, catalogId)}
          />
        ) : query.isSuccess && selectedId ? (
          <div className="tile rounded-lg bg-panel p-5 text-[13.5px] text-muted" role="status">
            This role was deleted.
          </div>
        ) : null
      }
    />
  );
}

/** No roles yet: a blank one, or one of the ten templates in one click (SPEC §6.6). */
function RolesEmpty({ making }: { making: ReturnType<typeof useRoleMaking> }) {
  return (
    <div className="max-w-[760px]" data-testid="roles-empty">
      <Empty title="No roles yet">
        A role is a kind of work the lead can hand off, with its own skills and model.
        <div className="mt-3">
          <button type="button" className="btn" onClick={() => void making.blank()} disabled={Boolean(making.making)}>
            {making.making === "blank" ? <Spinner size={14} /> : <Plus size={14} aria-hidden />} Blank role
          </button>
        </div>
      </Empty>
      <h2 className="mb-2 mt-6 px-0.5 text-[12px] font-medium text-muted">Start from a template</h2>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
        {templateRows([]).map(({ template }) => (
          <button key={template.id} type="button" className="tile flex min-w-0 flex-col rounded-md bg-panel px-3 py-2.5 text-left disabled:opacity-60" disabled={Boolean(making.making)} onClick={() => void making.fromTemplate(template)} data-template-id={template.id}>
            <span className="text-[13px] font-semibold">{template.name}</span>
            <span className="mt-0.5 line-clamp-2 min-h-[34px] text-[12.5px] leading-[17px] text-muted">{template.summary}</span>
            <span className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-faint">
              {making.making === template.id ? <Spinner size={12} /> : null}
              {plural(template.skills.length, "skill")}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
