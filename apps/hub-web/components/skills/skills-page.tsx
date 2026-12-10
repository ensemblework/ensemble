"use client";

import { skillKind } from "@ensemble/shared-types";
import { ArrowLeft, Search } from "lucide-react";
import { createContext, useContext, useEffect, useRef } from "react";
import { cx } from "@/components/ui";

/**
 * The Skills page's shell (SPEC §2): tabs Learned, Library and Roles in the address (`?tab=`), one search
 * kept across tabs, and the list beside the open item. Below `lg` the list and the item are two steps.
 */
export type SkillsTab = "learned" | "library" | "roles";

export const SKILLS_TABS: readonly SkillsTab[] = ["learned", "library", "roles"];

/** The address of a tab and, when given, its open item (`skill` for Learned and Library, `role` for Roles). */
export function skillsHref(tab: SkillsTab, id?: string | null, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  if (tab !== "learned") params.set("tab", tab);
  if (id) params.set(tab === "roles" ? "role" : "skill", id);
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
  const query = params.toString();
  return query ? `/skills?${query}` : "/skills";
}

/**
 * The Skills page address of a skill an agent got, by the name a turn's packet record gives it (hub-api
 * `recordLabel` in workspace/run-skills.ts): `owner-<slug>` a Learned skill, `library-<slug>` a Library one.
 * Ensemble's own (`ensemble-<name>`) have no page.
 */
export function skillFolderHref(folder: string, skills: ReadonlyArray<{ id: string; slug: string; provenance: string }>): string | null {
  const match = /^(owner|library)-(.+)$/.exec(folder);
  if (!match) return null;
  const library = match[1] === "library";
  const skill = skills.find((row) => (skillKind(row) === "library") === library && folderSlug(row.slug) === match[2]);
  return skill ? skillsHref(library ? "library" : "learned", skill.id) : null;
}

/** A slug as `recordLabel` writes it. */
const folderSlug = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/, "") || "skill";

export type SkillsPageState = {
  tab: SkillsTab;
  /** The search words the lists match, the same on every tab: they follow the box once typing lets them (`useDeferredValue`). */
  query: string;
  /** The open item of this tab, from the address. */
  selectedId: string | null;
  /** The address that opens an item of this tab. */
  hrefFor: (id: string) => string;
  /** Opens an item of this tab, or the list (`null`), replacing the address. */
  select: (id: string | null) => void;
  /** Opens Add skills, with a link or `owner/repo` to read, or a catalog skill to preview. */
  openAdd: (initial?: { input?: string; catalogId?: string }) => void;
};

const SkillsPageContext = createContext<SkillsPageState | null>(null);

export const SkillsPageProvider = SkillsPageContext.Provider;

export function useSkillsPage(): SkillsPageState {
  const state = useContext(SkillsPageContext);
  if (!state) throw new Error("useSkillsPage is used outside the Skills page.");
  return state;
}

/** The search box's own text: only the box re-renders on each keystroke, the lists follow `query`. */
export type SkillsSearch = { search: string; setSearch: (value: string) => void };

const SkillsSearchContext = createContext<SkillsSearch>({ search: "", setSearch: () => {} });

export const SkillsSearchProvider = SkillsSearchContext.Provider;

/** How a tab's list loaded, without the query object (whose identity changes on every render). */
export type ListStatus = { isLoading: boolean; isSuccess: boolean; error: Error | null; refetch: () => unknown };

/** Wide screens show the list and the open item side by side (`lg`, 1024 px). */
export const WIDE_QUERY = "(min-width: 1024px)";

/** True when the list and the item sit side by side. Without `matchMedia` (tests), wide. */
export function isWide(): boolean {
  return typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia(WIDE_QUERY).matches;
}

/**
 * The item to show. On wide screens the first item opens when none is in the address (and the address
 * follows), so turning one off or a reorder never swaps the pane. Narrow screens start on the list.
 */
export function useOpenFirst(firstId: string | null | undefined): string | null {
  const { selectedId, select } = useSkillsPage();
  useEffect(() => {
    if (!selectedId && firstId && isWide()) select(firstId);
  }, [selectedId, firstId, select]);
  return selectedId ?? (firstId && isWide() ? firstId : null);
}

/** The search box at the top of each tab's list. */
export function ListSearch({ placeholder }: { placeholder: string }) {
  const { search, setSearch } = useContext(SkillsSearchContext);
  return (
    <div className="tile compound-field flex items-center gap-1.5 rounded-md bg-panel px-2 py-1.5">
      <Search size={13} className="text-faint" aria-hidden />
      <input
        value={search}
        aria-label={placeholder}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={`${placeholder}…`}
        className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
      />
    </div>
  );
}

/** The line under the search: how many items, and the tab's own controls on the right. */
export function CountLine({ children, end }: { children: React.ReactNode; end?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-3 flex min-h-6 items-center justify-between gap-2 text-[12.5px] text-muted">
      <span className="shrink-0">{children}</span>
      {/* A long note wraps here, beside the count, instead of squeezing it. */}
      {end ? <span className="flex min-w-0 items-center justify-end gap-1.5 text-right">{end}</span> : null}
    </div>
  );
}

/** "No skills match “x”.": a search with no match, never "no skills". */
export function NoMatch({ noun, search }: { noun: string; search: string }) {
  return (
    <p className="rounded-md border border-dashed border-line px-3 py-3 text-[13px] text-muted" role="status">
      No {noun} match “{search.trim()}”.
    </p>
  );
}

/**
 * The list beside the open item. Below `lg` they are two steps: the list until an item is chosen, then
 * the item with a row back to the list. Focus follows the step, so the change is announced: going back
 * focuses the link in the card marked `data-item-id` with the item that was open.
 */
export function SplitView({ list, detail, backLabel }: { list: React.ReactNode; detail: React.ReactNode; backLabel: string }) {
  const { selectedId, select } = useSkillsPage();
  const back = useRef<HTMLButtonElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const shown = useRef(selectedId);
  useEffect(() => {
    const previous = shown.current;
    shown.current = selectedId;
    if (isWide() || previous === selectedId) return;
    if (selectedId) back.current?.focus();
    else if (previous) [...(listBox.current?.querySelectorAll<HTMLElement>("[data-item-id]") ?? [])].find((card) => card.dataset.itemId === previous)?.querySelector<HTMLElement>("a")?.focus();
  }, [selectedId]);
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div ref={listBox} className={cx("min-w-0", selectedId && "max-lg:hidden")}>{list}</div>
      <div className={cx("min-w-0", !selectedId && "max-lg:hidden")}>
        {selectedId ? (
          <button ref={back} type="button" className="btn-ghost -ml-2 mb-2 lg:hidden" onClick={() => select(null)}>
            <ArrowLeft size={14} aria-hidden /> {backLabel}
          </button>
        ) : null}
        {detail}
      </div>
    </div>
  );
}
