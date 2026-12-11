"use client";

import { memo, useCallback } from "react";
import type { SkillSummary } from "@/lib/api";
import { useSkill, useTextMatches, useWhileShown } from "./skill-data";
import { SkillList, SkillPane, useSkillOrder } from "./learned-skills";
import { ListSearch, SplitView, useOpenFirst, useSkillsPage, type ListStatus } from "./skills-page";

/** Skills written by the person or learned from their work: the list and the open skill. */
export const LearnedTab = memo(function LearnedTab({ status, skills }: { status: ListStatus; skills: SkillSummary[] | undefined }) {
  const { query, selectedId, select } = useSkillsPage();
  const ordered = useSkillOrder(skills);
  const openId = useOpenFirst(ordered[0]?.id);
  const listedId = ordered.some((skill) => skill.id === openId) ? openId : null;
  const open = useSkill(listedId).data?.skill;
  const textMatches = useTextMatches(query, open);
  const deleted = useCallback((id: string) => { if (id === selectedId) select(null); }, [selectedId, select]);
  const restored = useWhileShown((id: string) => select(id));
  return (
    <SplitView
      backLabel="All skills"
      list={
        <>
          <ListSearch placeholder="Search skills" />
          <SkillList query={status} skills={ordered} selectedId={openId} search={query} textMatches={textMatches} onDeleted={deleted} onRestored={restored} />
        </>
      }
      detail={<SkillPane loaded={status.isSuccess} id={listedId} requested={selectedId} />}
    />
  );
});
