"use client";

import { useQuery } from "@tanstack/react-query";
import { CATALOG, type CatalogSkill } from "@ensemble/skill-library";
import { Check, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Popover, SkeletonRows, cx } from "@/components/ui";
import { api, type SkillSummary } from "@/lib/api";
import { libraryIdFor, type PendingSkill } from "@/lib/role-skill-adds";
import { libraryName, librarySource } from "../library";
import { moveInMenu } from "./menu-keys";

type Row = { key: string; name: string; hint: string; on: boolean; pick: () => void };

/** The skills without their bodies (`GET /api/skills?view=list`): what roles need to name and match them. */
export const SKILL_LIST_KEY = ["skills", "list"] as const;

export function useSkillList() {
  return useQuery({ queryKey: SKILL_LIST_KEY, queryFn: api.skillList, staleTime: 30_000 });
}

/** Library skills turned on first, then the rest, each group A to Z. */
function libraryOrder(a: SkillSummary, b: SkillSummary): number {
  return Number(b.enabled) - Number(a.enabled) || libraryName(a).localeCompare(libraryName(b));
}

/**
 * The skills a role can use (SPEC §6.5): the Library's, the Learned ones, and catalog skills not added yet,
 * which join the Library when picked. Picking toggles and keeps the list open.
 */
export function RoleSkillsPicker({
  value,
  onChange,
  pending,
  onCatalog,
  trigger,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  /** Catalog skills on their way into the role. */
  pending: readonly PendingSkill[];
  onCatalog: (skill: CatalogSkill) => void;
  trigger: (open: boolean, toggle: () => void) => React.ReactNode;
}) {
  return (
    <Popover width={340} maxHeight={440} align="left" trigger={trigger}>
      {() => <SkillChoices value={value} onChange={onChange} pending={pending} onCatalog={onCatalog} />}
    </Popover>
  );
}

function SkillChoices({ value, onChange, pending, onCatalog }: { value: string[]; onChange: (next: string[]) => void; pending: readonly PendingSkill[]; onCatalog: (skill: CatalogSkill) => void }) {
  const skills = useSkillList();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const chosen = new Set(value);
  const toggle = (id: string) => onChange(chosen.has(id) ? value.filter((row) => row !== id) : [...value, id]);
  const all = skills.data?.skills;
  const sections = useMemo(() => {
    const list = all ?? [];
    const matches = (...texts: string[]) => !needle || texts.some((text) => text.toLowerCase().includes(needle));
    const library = list.filter((skill) => skill.provenance === "library").sort(libraryOrder);
    const learned = list.filter((skill) => skill.provenance !== "library").sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
    const waiting = new Set(pending.filter((row) => row.state === "adding").map((row) => row.catalogId));
    const catalog = CATALOG.skills.filter((skill) => !libraryIdFor(skill, list));
    return {
      library: library.filter((skill) => matches(libraryName(skill), skill.name, skill.description, librarySource(skill).label)).map((skill): Row => {
        const source = librarySource(skill);
        return { key: skill.id, name: libraryName(skill), hint: source.kind === "text" ? "From a file" : source.label, on: chosen.has(skill.id), pick: () => toggle(skill.id) };
      }),
      learned: learned.filter((skill) => matches(skill.name, skill.description)).map((skill): Row => ({ key: skill.id, name: skill.name, hint: skill.enabled ? "" : "Off", on: chosen.has(skill.id), pick: () => toggle(skill.id) })),
      catalog: catalog.filter((skill) => matches(skill.name, skill.description, skill.source.repo)).map((skill): Row => ({ key: `catalog:${skill.id}`, name: skill.name, hint: waiting.has(skill.id) ? "Adding…" : "Adds it to your library", on: waiting.has(skill.id), pick: () => (waiting.has(skill.id) ? undefined : onCatalog(skill)) })),
    };
    // `toggle` reads `value`, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, needle, value, pending, onCatalog]);
  const groups: Array<[string, Row[]]> = [["Library", sections.library], ["Learned", sections.learned], ["Catalog", sections.catalog]];
  const shown = groups.filter(([, rows]) => rows.length);

  return (
    <div role="dialog" aria-label="Add a skill" className="flex flex-col" onKeyDown={(event) => (event.key === "Home" || event.key === "End") && event.target instanceof HTMLInputElement ? undefined : moveInMenu(event, 'input, [role="menuitemcheckbox"]')} data-testid="role-skills-picker">
      <label className="compound-field mx-1 mb-1.5 mt-1 flex h-8 items-center gap-1.5 rounded-md border border-line bg-panel px-2">
        <Search size={13} className="shrink-0 text-faint" aria-hidden />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a skill" aria-label="Find a skill" className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint" />
      </label>
      {skills.isLoading ? <div className="px-2 py-1"><SkeletonRows count={4} rowClassName="h-7" /></div> : null}
      {skills.data && !shown.length ? <p className="px-2 py-2 text-[12.5px] text-muted">Nothing matches.</p> : null}
      {shown.length ? (
        <div role="menu" aria-label="Skills">
          {shown.map(([label, rows]) => (
            <div key={label} role="group" aria-label={label}>
              <div className="px-2 pb-0.5 pt-1.5 text-[11.5px] font-medium text-faint" aria-hidden>{label}</div>
              {rows.map((row) => (
                <button key={row.key} type="button" role="menuitemcheckbox" aria-checked={row.on} onClick={row.pick} className="row-tile flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] [@media(pointer:coarse)]:min-h-10">
                  <span className="inline-flex w-3.5 shrink-0">{row.on ? <Check size={13} className="text-accent" aria-hidden /> : null}</span>
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  {row.hint ? <span className={cx("ml-auto max-w-[45%] shrink-0 truncate text-[11px] text-faint")}>{row.hint}</span> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
