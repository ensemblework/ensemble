"use client";

import { updateAvailable } from "@ensemble/skill-library";
import { catalogSkill, type CatalogSkill } from "@ensemble/skill-library";
import type { UseQueryResult } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Empty, Spinner } from "@/components/ui";
import type { SkillRecord } from "@/lib/api";
import { plural, relative } from "@/lib/format";
import { CatalogCard } from "./catalog-card";
import { groupLibrary, matchLibrary } from "./library";
import { LibraryDetail } from "./library-detail";
import { LibraryList } from "./library-list";
import { useSkillOrder } from "./skill-library";
import { ListSearch, SplitView, useOpenFirst, useSkillsPage } from "./skills-page";
import { useUpdateCheck, type UpdateCheck } from "./update-check";

const UpdateReviewDialog = dynamic(() => import("./update-review").then((module) => module.UpdateReviewDialog), { ssr: false });

/** The catalog skills the empty Library suggests. */
const STARTERS = ["systematic-debugging", "test-driven-development", "frontend-design", "code-review", "security-review", "pr-writer"];

/** Skills added from GitHub, skills.sh, a link or a file: the list by source and the open skill. */
export function LibraryTab({ query, skills }: { query: UseQueryResult<unknown>; skills: SkillRecord[] | undefined }) {
  const { search, selectedId, select } = useSkillsPage();
  const ordered = useSkillOrder(skills);
  const openId = useOpenFirst(groupLibrary(ordered)[0]?.skills[0]?.id);
  const updates = useUpdateCheck(skills);
  const [reviewing, setReviewing] = useState<string | null>(null);
  if (query.isSuccess && skills && !skills.length) return <EmptyLibrary />;
  const open = ordered.find((skill) => skill.id === openId) ?? null;
  const review = reviewing ? ordered.find((skill) => skill.id === reviewing) ?? null : null;
  // After a removal the next skill in the list opens (or the one before the last).
  const removed = (id: string) => {
    const shown = groupLibrary(matchLibrary(ordered, search)).flatMap((group) => group.skills);
    const at = shown.findIndex((skill) => skill.id === id);
    select((shown[at + 1] ?? shown[at - 1])?.id ?? null);
  };
  return (
    <>
      <SplitView
        backLabel="All skills"
        list={
          <>
            <ListSearch placeholder="Search library" />
            <LibraryList query={query} skills={ordered} selectedId={openId} search={search} end={<CheckControls check={updates} count={ordered.filter((skill) => updateAvailable(skill.source, skill.upstream)).length} />} />
          </>
        }
        detail={
          open ? <LibraryDetail key={open.id} skill={open} unreachable={updates.unreachable(open.id)} onReview={() => setReviewing(open.id)} onRemoved={removed} />
            : query.isSuccess && selectedId ? <Gone /> : null
        }
      />
      {review ? <UpdateReviewDialog skill={review} open onClose={() => setReviewing(null)} /> : null}
    </>
  );
}

/** "2 updates" and the check button; "Up to date" after a check the person asked for found nothing. */
function CheckControls({ check, count }: { check: UpdateCheck; count: number }) {
  return (
    <>
      {check.note ? <span role="status" className="text-faint">{check.note}</span> : count ? <span className="text-faint">{plural(count, "update")}</span> : null}
      {check.checking ? (
        <span className="inline-flex h-[26px] w-[26px] items-center justify-center" role="status" aria-label="Checking for updates"><Spinner size={14} /></span>
      ) : (
        <button type="button" className="icon-btn h-[26px] w-[26px]" aria-label="Check for updates" title={check.lastAt ? `Checked for updates ${relative(new Date(check.lastAt).toISOString())}` : "Check for updates"} onClick={check.check}>
          <RefreshCw size={13} aria-hidden />
        </button>
      )}
    </>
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
