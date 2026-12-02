"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { PageToolbar } from "@/components/ui";
import { api } from "@/lib/api";
import { SkillList, SkillPane, useSkillOrder } from "@/components/skills/skill-library";

export default function SkillsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const ordered = useSkillOrder(skills.data?.skills);
  const requested = params.get("skill");
  // The open skill is in the address from the start, so turning it off or a reorder never swaps the pane.
  useEffect(() => {
    if (!requested && ordered[0]) router.replace(`/skills?skill=${ordered[0].id}`, { scroll: false });
  }, [requested, ordered, router]);
  const selectedId = requested ?? ordered[0]?.id ?? null;

  return (
    <div className="mx-auto max-w-[1180px] px-4 pb-24 pt-5 sm:px-10">
      <PageToolbar title="Skill library" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <SkillList query={skills} skills={ordered} selectedId={selectedId} onCreated={(id) => router.replace(`/skills?skill=${id}`, { scroll: false })} onDeleted={(id) => id === selectedId && router.replace("/skills", { scroll: false })} />
        <SkillPane loaded={skills.isSuccess} skill={skills.data?.skills.find((skill) => skill.id === selectedId) ?? null} requested={requested} />
      </div>
    </div>
  );
}
