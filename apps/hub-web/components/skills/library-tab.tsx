"use client";

import { updateAvailable } from "@ensemble/skill-library/upstream";
import { RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { QueryError, Spinner } from "@/components/ui";
import type { SkillSummary } from "@/lib/api";
import { plural, relative } from "@/lib/format";
import { groupLibrary, libraryName, matchLibrary } from "./library";
import { LibraryDetail } from "./library-detail";
import { LibraryList } from "./library-list";
import { skillGone, useSkill, useTextMatches, useWhileShown } from "./skill-data";
import { DetailLoading, useSkillOrder } from "./learned-skills";
import { ListSearch, SplitView, useOpenFirst, useSkillsPage, type ListStatus } from "./skills-page";
import { useUpdateCheck, type UpdateCheck } from "./update-check";

const UpdateReviewDialog = dynamic(() => import("./update-review").then((module) => module.UpdateReviewDialog), { ssr: false });
// The catalog loads with the empty Library (or Add skills), never with the list.
const EmptyLibrary = dynamic(() => import("./empty-library").then((module) => module.EmptyLibrary), { ssr: false });

/** Skills added from GitHub, skills.sh, a link or a file: the list by source and the open skill. */
export const LibraryTab = memo(function LibraryTab({ status, skills }: { status: ListStatus; skills: SkillSummary[] | undefined }) {
  const { query, selectedId, select } = useSkillsPage();
  const ordered = useSkillOrder(skills);
  const groups = useMemo(() => groupLibrary(ordered), [ordered]);
  const openId = useOpenFirst(groups[0]?.skills[0]?.id);
  const row = ordered.find((skill) => skill.id === openId) ?? null;
  const detail = useSkill(row?.id ?? null);
  const open = row && detail.data?.skill.id === row.id ? detail.data.skill : null;
  const textMatches = useTextMatches(query, open);
  const matched = useMemo(() => matchLibrary(ordered, query, textMatches), [ordered, query, textMatches]);
  const updates = useUpdateCheck(skills);
  const updateCount = useMemo(() => ordered.filter((skill) => updateAvailable(skill.source, skill.upstream)).length, [ordered]);
  const [reviewing, setReviewing] = useState<string | null>(null);
  // After a removal the next skill in the list opens (or the one before the last).
  const shown = useRef<SkillSummary[]>([]);
  shown.current = groupLibrary(matched).flatMap((group) => group.skills);
  const removed = useCallback((id: string) => {
    const list = shown.current;
    const at = list.findIndex((skill) => skill.id === id);
    select((list[at + 1] ?? list[at - 1])?.id ?? null);
  }, [select]);
  const restored = useWhileShown(select);
  if (status.isSuccess && skills && !skills.length) return <EmptyLibrary />;
  return (
    <>
      <SplitView
        backLabel="All skills"
        list={
          <>
            <ListSearch placeholder="Search library" />
            <LibraryList query={status} skills={ordered} matched={matched} selectedId={openId} search={query} end={<CheckControls check={updates} count={updateCount} />} />
          </>
        }
        detail={
          row ? (
            open ? <LibraryDetail key={open.id} skill={open} name={libraryName(row)} unreachable={updates.unreachable(open.id)} onReview={setReviewing} onRemoved={removed} onRestored={restored} />
              : skillGone(detail.error) ? <Gone />
                : detail.error ? <QueryError error={detail.error} retry={() => void detail.refetch()} />
                  : <DetailLoading />
          ) : status.isSuccess && selectedId ? <Gone /> : null
        }
      />
      {open && row && reviewing === open.id ? <UpdateReviewDialog skill={open} name={libraryName(row)} open onClose={() => setReviewing(null)} /> : null}
    </>
  );
});

/** "2 updates" and the check button; "Up to date" after a check the person asked for found nothing. */
function CheckControls({ check, count }: { check: UpdateCheck; count: number }) {
  return (
    <>
      {check.note ? <span role="status" className="text-faint">{check.note}</span> : count ? <span className="text-faint">{plural(count, "update")}</span> : null}
      {check.checking ? (
        <span className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center" role="status" aria-label="Checking for updates"><Spinner size={14} /></span>
      ) : (
        <button type="button" className="icon-btn h-[26px] w-[26px] shrink-0" aria-label="Check for updates" title={check.lastAt ? `Checked for updates ${relative(new Date(check.lastAt).toISOString())}` : "Check for updates"} onClick={check.check}>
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
