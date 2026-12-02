"use client";

import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader, Tabs } from "@/components/ui";
import { api } from "@/lib/api";
import { LearnedTab } from "@/components/skills/learned-tab";
import { LibraryTab } from "@/components/skills/library-tab";
import { NewSkillButton } from "@/components/skills/skill-library";
import { RolesAction, RolesTab, useRolesTab } from "@/components/skills/roles/roles-tab";
import { SkillsPageProvider, skillsHref, type SkillsPageState, type SkillsTab } from "@/components/skills/skills-page";

const loadAddSkills = () => import("@/components/skills/add-skills-dialog");
const AddSkillsDialog = dynamic(() => loadAddSkills().then((module) => module.AddSkillsDialog), { ssr: false });

const TAB_LABELS: Record<SkillsTab, string> = { learned: "Learned", library: "Library", roles: "Roles" };

type AddRequest = { input?: string; catalogId?: string };

export default function SkillsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const roles = useRolesTab();
  const [search, setSearch] = useState("");
  const [add, setAdd] = useState<AddRequest | null>(null);

  const all = skills.data?.skills;
  const learned = useMemo(() => all?.filter((skill) => skill.provenance !== "library"), [all]);
  const library = useMemo(() => all?.filter((skill) => skill.provenance === "library"), [all]);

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

  // The Library's main action opens Add skills: its code (with the catalog) loads while the tab is open.
  useEffect(() => {
    if (tab === "library") void loadAddSkills();
  }, [tab]);

  // `?add` opens Add skills; `?add=<link or owner/repo>` opens it reading that.
  const addParam = params.get("add");
  useEffect(() => {
    if (addParam === null) return;
    setAdd({ input: addParam || undefined });
    go(skillsHref("library", tab === "library" ? selectedId : null));
  }, [addParam, go, tab, selectedId]);

  const state = useMemo<SkillsPageState>(() => ({ tab, search, setSearch, selectedId, hrefFor, select, openAdd }), [tab, search, selectedId, hrefFor, select, openAdd]);
  const tabs = (["learned", "library", "roles"] as const)
    .filter((id) => id !== "roles" || roles.shown)
    .map((id) => ({ id, label: TAB_LABELS[id], badge: id === "learned" ? learned?.length : id === "library" ? library?.length : roles.count }));

  return (
    <SkillsPageProvider value={state}>
      <div className="mx-auto max-w-[1180px] px-4 pb-24 pt-8 sm:px-10">
        <PageHeader
          title="Skills"
          keepActions
          actions={
            tab === "learned" ? <NewSkillButton />
              : tab === "library" ? (
                <button type="button" className="btn-primary" onClick={() => openAdd()}>
                  <Plus size={14} aria-hidden /> Add skills
                </button>
              ) : <RolesAction />
          }
        />
        <Tabs label="Skills" stretch tabs={tabs} value={tab} onChange={(next) => go(skillsHref(next, opened.current[next]))} panelId="skills-panel" />
        <div id="skills-panel" role="tabpanel" aria-label={TAB_LABELS[tab]}>
          {tab === "learned" ? <LearnedTab query={skills} skills={learned} />
            : tab === "library" ? <LibraryTab query={skills} skills={library} />
              : <RolesTab />}
        </div>
      </div>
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
        />
      ) : null}
    </SkillsPageProvider>
  );
}
