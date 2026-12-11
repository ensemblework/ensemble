"use client";

import { skillKind } from "@ensemble/shared-types";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { PageToolbar, Tabs } from "@/components/ui";
import { LearnedTab } from "@/components/skills/learned-tab";
import { LibraryTab } from "@/components/skills/library-tab";
import { useSkillList } from "@/components/skills/skill-data";
import { NewSkillButton } from "@/components/skills/learned-skills";
import { RolesAction, RolesTab, useRolesTab } from "@/components/skills/roles/roles-tab";
import { SkillsPageProvider, SkillsSearchProvider, skillsHref, type ListStatus, type SkillsPageState, type SkillsTab } from "@/components/skills/skills-page";

const loadAddSkills = () => import("@/components/skills/add-skills-dialog");
const AddSkillsDialog = dynamic(() => loadAddSkills().then((module) => module.AddSkillsDialog), { ssr: false });

const TAB_LABELS: Record<SkillsTab, string> = { learned: "Learned", library: "Library", roles: "Roles" };

type AddRequest = { input?: string; catalogId?: string };

export default function SkillsPage() {
  const params = useSearchParams();
  const router = useRouter();
  // Lists and counts read skills without their texts; the open skill reads its own (`useSkill`).
  const list = useSkillList();
  const roles = useRolesTab();
  const [search, setSearch] = useState("");
  // The box shows each keystroke at once; the lists follow when React has time.
  const query = useDeferredValue(search);
  const [add, setAdd] = useState<AddRequest | null>(null);

  const all = list.data?.skills;
  const learned = useMemo(() => all?.filter((skill) => skillKind(skill) === "learned"), [all]);
  const library = useMemo(() => all?.filter((skill) => skillKind(skill) === "library"), [all]);
  const { isLoading, isSuccess, error, refetch } = list;
  const status = useMemo<ListStatus>(() => ({ isLoading, isSuccess, error, refetch }), [isLoading, isSuccess, error, refetch]);

  const asked = params.get("tab");
  const skillId = params.get("skill");
  // A link with only `?skill=` (a run's skills, the Agents tab) opens the tab the skill is on.
  const tab: SkillsTab =
    asked === "library" || (asked === "roles" && roles.shown) ? asked
      : !asked && skillId && library?.some((skill) => skill.id === skillId) ? "library"
        : "learned";
  const selectedId = tab === "roles" ? params.get("role") : skillId;

  // Each tab keeps the item it had open, so switching back returns to it.
  const opened = useRef<Partial<Record<SkillsTab, string>>>({});
  if (selectedId) opened.current[tab] = selectedId;

  const go = useCallback((href: string) => router.replace(href, { scroll: false }), [router]);
  const select = useCallback((id: string | null) => {
    if (!id) delete opened.current[tab];
    go(skillsHref(tab, id));
  }, [go, tab]);
  const hrefFor = useCallback((id: string) => skillsHref(tab, id), [tab]);
  const openAdd = useCallback((initial?: AddRequest) => setAdd(initial ?? {}), []);

  // `?add` opens Add skills; `?add=<link or owner/repo>` opens it with that text.
  const addParam = params.get("add");
  useEffect(() => {
    if (addParam === null) return;
    setAdd({ input: addParam || undefined });
    go(skillsHref("library", tab === "library" ? selectedId : null));
  }, [addParam, go, tab, selectedId]);

  // An add that lands after Add skills closed opens its skill, while the Library is still on screen.
  const onLibrary = useRef(false);
  onLibrary.current = tab === "library";
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const added = useCallback((id: string) => { if (mounted.current && onLibrary.current) go(skillsHref("library", id)); }, [go]);

  const state = useMemo<SkillsPageState>(() => ({ tab, query, selectedId, hrefFor, select, openAdd }), [tab, query, selectedId, hrefFor, select, openAdd]);
  const searchBox = useMemo(() => ({ search, setSearch }), [search]);
  const tabs = (["learned", "library", "roles"] as const)
    .filter((id) => id !== "roles" || roles.shown)
    .map((id) => ({ id, label: TAB_LABELS[id], badge: id === "learned" ? learned?.length : id === "library" ? library?.length : roles.count }));

  return (
    <SkillsPageProvider value={state}>
      <SkillsSearchProvider value={searchBox}>
        <div className="mx-auto max-w-[1180px] px-4 pb-24 pt-5 sm:px-10">
          <PageToolbar
            title="Skills"
            actions={
              tab === "learned" ? <NewSkillButton />
                : tab === "library" ? (
                  // Add skills' code (with the catalog) loads when the person heads for the button, not with the page.
                  <button type="button" className="btn-primary" onPointerEnter={() => void loadAddSkills()} onFocus={() => void loadAddSkills()} onClick={() => openAdd()}>
                    <Plus size={14} aria-hidden /> Add skills
                  </button>
                ) : <RolesAction />
            }
          />
          <Tabs label="Skills" stretch tabs={tabs} value={tab} onChange={(next) => go(skillsHref(next, opened.current[next]))} panelId="skills-panel" />
          <div id="skills-panel" role="tabpanel" aria-label={TAB_LABELS[tab]}>
            {tab === "learned" ? <LearnedTab status={status} skills={learned} />
              : tab === "library" ? <LibraryTab status={status} skills={library} />
                : <RolesTab />}
          </div>
        </div>
      </SkillsSearchProvider>
      {add ? (
        <AddSkillsDialog
          open
          initial={add}
          library={library ?? []}
          skills={all ?? []}
          onClose={(addedId) => {
            setAdd(null);
            if (addedId) go(skillsHref("library", addedId));
          }}
          onAdded={added}
        />
      ) : null}
    </SkillsPageProvider>
  );
}
