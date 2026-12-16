"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CATALOG, catalogSkill, type CatalogRole, type CatalogSkill } from "@ensemble/skill-library";
import { ChevronDown, Plus } from "lucide-react";
import { useCallback, useSyncExternalStore } from "react";
import { ROLES_KEY } from "@/components/agent/team-picker";
import { useToast } from "@/components/toast";
import { Popover, Spinner, cx } from "@/components/ui";
import { api, type SkillSummary } from "@/lib/api";
import { plural } from "@/lib/format";
import { joinCatalogSkills, libraryIdFor, pendingSkills } from "@/lib/role-skill-adds";
import type { RoleRecord } from "@/lib/roles";
import { SKILL_LIST_KEY, addSkillRows } from "../skill-data";
import { useSkillsPage } from "../skills-page";
import { addCatalogSkillsToLibrary } from "./catalog-library";
import { moveInMenu } from "./menu-keys";
import { focusNameOf } from "./role-focus";

/** `name`, or "name 2", "name 3"… when a role has it. */
export function freeName(name: string, roles: readonly Pick<RoleRecord, "name">[]): string {
  const taken = new Set(roles.map((role) => role.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n += 1) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

/**
 * What is being made now ("blank", a template's id, `copy:<id>`), one thing at a time for the whole page:
 * the header's New role and the empty tab's cards share it, so one click cannot make a role twice.
 */
let makingNow: string | null = null;
const makingListeners = new Set<() => void>();
function setMakingNow(next: string | null) {
  makingNow = next;
  for (const listener of makingListeners) listener();
}
function useMakingNow(): string | null {
  return useSyncExternalStore(
    (listener) => {
      makingListeners.add(listener);
      return () => makingListeners.delete(listener);
    },
    () => makingNow,
    () => null,
  );
}

/**
 * Making roles: a blank one, one from a template, a copy, and catalog skills joining a role. A template's
 * role is made at once with the skills already in the Library; the rest are added to the Library by this
 * browser and join the role as each is saved (SPEC §6.4).
 */
export function useRoleMaking() {
  const client = useQueryClient();
  const toast = useToast();
  const { select } = useSkillsPage();
  const making = useMakingNow();

  const roles = () => client.getQueryData<{ roles: RoleRecord[] }>(ROLES_KEY)?.roles ?? [];
  const library = async (): Promise<SkillSummary[]> => {
    const cached = client.getQueryData<{ skills: SkillSummary[] }>(SKILL_LIST_KEY);
    if (cached) return cached.skills;
    const loaded = await client.fetchQuery({ queryKey: SKILL_LIST_KEY, queryFn: () => api.skillList() });
    return loaded?.skills ?? [];
  };
  const keep = (role: RoleRecord) => client.setQueryData<{ roles: RoleRecord[] }>(ROLES_KEY, (current) => (current ? { roles: [...current.roles.filter((row) => row.id !== role.id), role] } : { roles: [role] }));

  /** Catalog skills into the Library, then into the role. */
  const join = useCallback(
    (role: RoleRecord, skills: CatalogSkill[]) =>
      joinCatalogSkills(role.id, skills, {
        addToLibrary: (list) => addCatalogSkillsToLibrary(list, (rows) => addSkillRows(client, rows)),
        currentSkillIds: () => client.getQueryData<{ roles: RoleRecord[] }>(ROLES_KEY)?.roles.find((row) => row.id === role.id)?.skillIds ?? role.skillIds,
        saveSkillIds: async (ids) => {
          const { role: saved } = await api.patchRole(role.id, { skillIds: ids });
          keep(saved);
        },
      }),
    // `keep` only writes the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client],
  );

  const run = async (key: string, work: () => Promise<void>) => {
    if (makingNow) return;
    setMakingNow(key);
    try {
      await work();
    } catch (error) {
      toast((error as Error).message, { tone: "error" });
    } finally {
      setMakingNow(null);
    }
  };

  const blank = () =>
    run("blank", async () => {
      const { role } = await api.createRole({ name: freeName("New role", roles()) });
      keep(role);
      focusNameOf(role.id);
      select(role.id);
    });

  const fromTemplate = (template: CatalogRole) =>
    run(template.id, async () => {
      const have = await library();
      const skills = template.skills.map((id) => catalogSkill(id)).filter((skill): skill is CatalogSkill => Boolean(skill));
      const reused = skills.map((skill) => libraryIdFor(skill, have)).filter((id): id is string => Boolean(id));
      const missing = skills.filter((skill) => !libraryIdFor(skill, have));
      const { role } = await api.createRole({ templateId: template.id, skillIds: reused });
      keep(role);
      select(role.id);
      void join(role, missing).then(({ added }) => {
        if (added.length) toast(`Added ${role.name} and ${plural(added.length, "skill")} to your library.`);
      });
    });

  const duplicate = (role: RoleRecord) =>
    run(`copy:${role.id}`, async () => {
      const { role: copy } = await api.createRole({
        name: freeName(`${role.name} copy`, roles()),
        summary: role.summary,
        instructions: role.instructions,
        skillIds: role.skillIds,
        agent: role.agent,
        model: role.model,
        effort: role.effort,
        backupAgent: role.backupAgent ?? null,
        backupModel: role.backupModel ?? null,
        backupEffort: role.backupEffort ?? null,
        mode: role.mode,
        canEdit: role.canEdit,
        leads: false,
        ...(role.templateId ? { templateId: role.templateId } : {}),
      });
      keep(copy);
      select(copy.id);
    });

  /** A catalog skill picked in a role's skills, or a failed one tried again. */
  const addCatalog = (role: RoleRecord, skill: CatalogSkill) => void join(role, [skill]);
  const retry = (role: RoleRecord, catalogId: string) => {
    const skill = catalogSkill(catalogId);
    if (skill && pendingSkills(role.id).some((row) => row.catalogId === catalogId && row.state === "failed")) void join(role, [skill]);
  };

  return { making, blank, fromTemplate, duplicate, addCatalog, retry };
}

/** The templates, and whether a role from each one exists. */
export function templateRows(roles: readonly RoleRecord[]): Array<{ template: CatalogRole; added: boolean }> {
  const made = new Set(roles.map((role) => role.templateId).filter(Boolean));
  return CATALOG.roles.map((template) => ({ template, added: made.has(template.id) }));
}

/** The header's "New role": a blank role first, then the templates (SPEC §6.4), all eleven in view without scrolling. */
export function NewRoleMenu({ roles }: { roles: readonly RoleRecord[] }) {
  const { making, blank, fromTemplate } = useRoleMaking();
  return (
    <Popover
      align="right"
      width={340}
      maxHeight={600}
      trigger={(open, toggle) => (
        <button type="button" className="btn-primary" aria-haspopup="menu" aria-expanded={open} onClick={toggle} disabled={Boolean(making)}>
          {making ? <Spinner size={14} /> : <Plus size={14} aria-hidden />} New role <ChevronDown size={13} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div role="menu" aria-label="New role" data-testid="new-role-menu" onKeyDown={moveInMenu}>
          <button type="button" role="menuitem" className="row-tile flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]" onClick={() => { close(); void blank(); }}>
            <Plus size={14} aria-hidden /> Blank role
          </button>
          <div className="my-1 h-px bg-line" role="separator" />
          <div className="px-2 pb-0.5 pt-1.5 text-[11.5px] font-medium text-faint" aria-hidden>From a template</div>
          {templateRows(roles).map(({ template, added }) => (
            <button key={template.id} type="button" role="menuitem" className="row-tile flex w-full items-start gap-2 rounded-md px-2 py-1 text-left" onClick={() => { close(); void fromTemplate(template); }}>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium leading-[18px]">{template.name}</span>
                <span className="block truncate text-[11.5px] leading-4 text-faint">{template.summary}</span>
              </span>
              <span className={cx("mt-0.5 shrink-0 text-[11px] text-faint")}>{added ? "Added" : plural(template.skills.length, "skill")}</span>
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
