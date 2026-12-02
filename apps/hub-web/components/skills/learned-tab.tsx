"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { SkillRecord } from "@/lib/api";
import { SkillList, SkillPane, useSkillOrder } from "./skill-library";
import { ListSearch, SplitView, useOpenFirst, useSkillsPage } from "./skills-page";

/** Skills written by the person or learned from their work: the list and the open skill. */
export function LearnedTab({ query, skills }: { query: UseQueryResult<unknown>; skills: SkillRecord[] | undefined }) {
  const { search, selectedId, select } = useSkillsPage();
  const ordered = useSkillOrder(skills);
  const openId = useOpenFirst(ordered[0]?.id);
  return (
    <SplitView
      backLabel="All skills"
      list={
        <>
          <ListSearch placeholder="Search skills" />
          <SkillList query={query} skills={ordered} selectedId={openId} search={search} onDeleted={(id) => id === selectedId && select(null)} />
        </>
      }
      detail={<SkillPane loaded={query.isSuccess} skill={ordered.find((skill) => skill.id === openId) ?? null} requested={selectedId} />}
    />
  );
}
