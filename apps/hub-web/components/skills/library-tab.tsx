"use client";

import { catalogSkill, type CatalogSkill } from "@ensemble/skill-library";
import type { UseQueryResult } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Empty } from "@/components/ui";
import type { SkillRecord } from "@/lib/api";
import { CatalogCard } from "./catalog-card";
import { LibraryList } from "./library-list";
import { useSkillOrder } from "./skill-library";
import { ListSearch, SplitView, useOpenFirst, useSkillsPage } from "./skills-page";

/** The catalog skills the empty Library suggests. */
const STARTERS = ["systematic-debugging", "test-driven-development", "frontend-design", "code-review", "security-review", "pr-writer"];

/** Skills added from GitHub, skills.sh, a link or a file: the list by source and the open skill. */
export function LibraryTab({ query, skills }: { query: UseQueryResult<unknown>; skills: SkillRecord[] | undefined }) {
  const { search, selectedId } = useSkillsPage();
  const ordered = useSkillOrder(skills);
  const openId = useOpenFirst(ordered[0]?.id);
  if (query.isSuccess && skills && !skills.length) return <EmptyLibrary />;
  return (
    <SplitView
      backLabel="All skills"
      list={
        <>
          <ListSearch placeholder="Search library" />
          <LibraryList query={query} skills={ordered} selectedId={openId} search={search} />
        </>
      }
      detail={query.isSuccess && selectedId && !ordered.some((skill) => skill.id === openId) ? <Gone /> : null}
    />
  );
}

function Gone() {
  return (
    <div className="tile rounded-lg bg-panel p-5 text-[13.5px] text-muted" role="status">
      This skill was removed from your library.
    </div>
  );
}

function EmptyLibrary() {
  const { openAdd } = useSkillsPage();
  const starters = STARTERS.map((id) => catalogSkill(id)).filter((skill): skill is CatalogSkill => Boolean(skill));
  return (
    <div className="max-w-[760px]">
      <Empty title="Nothing in your library yet">
        Skills you add from GitHub, skills.sh or the catalog. Ensemble fetches them and never rewrites them.
        <div className="mt-3">
          <button type="button" className="btn" onClick={() => openAdd()}>
            <Plus size={14} aria-hidden /> Add skills
          </button>
        </div>
      </Empty>
      <h2 className="mb-2 mt-6 px-0.5 text-[12px] font-medium text-muted">Popular to start with</h2>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
        {starters.map((skill) => <CatalogCard key={skill.id} skill={skill} footer={false} onOpen={() => openAdd({ catalogId: skill.id })} />)}
      </div>
    </div>
  );
}
