"use client";

import { updateAvailable } from "@ensemble/skill-library/upstream";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Link as LinkIcon } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { useToast } from "@/components/toast";
import { QueryError, SkeletonRows, Tag, Toggle, cx } from "@/components/ui";
import { api, type SkillSummary } from "@/lib/api";
import { plural } from "@/lib/format";
import { cardDescription, groupLibrary, isManualOnly, libraryName, type LibrarySource } from "./library";
import { applySkill } from "./skill-data";
import { CountLine, NoMatch, useSkillsPage, type ListStatus } from "./skills-page";

/** Library skills grouped by source (`matched`: those the search kept), with the update check on the count line (`end`). */
export function LibraryList({ query, skills, matched, selectedId, search, end }: { query: Pick<ListStatus, "error" | "isLoading" | "refetch">; skills: SkillSummary[]; matched: SkillSummary[]; selectedId: string | null; search: string; end?: React.ReactNode }) {
  const client = useQueryClient();
  const toast = useToast();
  const list = matched;
  const groups = useMemo(() => groupLibrary(list), [list]);
  const toggle = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) => api.patchSkill(input.id, { enabled: input.enabled }),
    onSuccess: (result) => applySkill(client, result.skill),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const sources = useMemo(() => groupLibrary(skills).length, [skills]);
  return (
    <div>
      <CountLine end={end}>{search.trim() ? `${list.length} of ${plural(skills.length, "skill")}` : `${plural(skills.length, "skill")} · ${plural(sources, "source")}`}</CountLine>
      {query.error ? (
        <QueryError error={query.error} retry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <SkeletonRows count={6} />
      ) : !list.length ? (
        <NoMatch noun="skills" search={search} />
      ) : (
        <div>
        {groups.map((group) => (
          <section key={group.source.key} aria-label={group.source.label} className="mt-4 first:mt-0">
            <h3 className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[12px] font-medium text-muted">
              <SourceMark source={group.source} />
              <span className="min-w-0 truncate">{group.source.label}</span>
              <span className="ml-auto font-normal text-faint">{group.skills.length}</span>
            </h3>
            <div className="space-y-2">
              {group.skills.map((skill) => (
                <LibraryCard key={skill.id} skill={skill} active={skill.id === selectedId}
                  pending={toggle.isPending && toggle.variables?.id === skill.id ? toggle.variables.enabled : undefined}
                  onToggle={(enabled) => toggle.mutate({ id: skill.id, enabled })} />
              ))}
            </div>
          </section>
        ))}
        </div>
      )}
    </div>
  );
}

export function SourceMark({ source, size = 13 }: { source: Pick<LibrarySource, "kind">; size?: number }) {
  if (source.kind === "github") return <ProviderLogo id="github" size={size} />;
  const Icon = source.kind === "url" ? LinkIcon : FileText;
  return <Icon size={size} className="shrink-0" aria-hidden />;
}

function LibraryCard({ skill, active, pending, onToggle }: { skill: SkillSummary; active: boolean; pending: boolean | undefined; onToggle: (enabled: boolean) => void }) {
  const { hrefFor } = useSkillsPage();
  const name = libraryName(skill);
  const description = cardDescription(skill.description);
  const update = updateAvailable(skill.source, skill.upstream);
  const manual = isManualOnly(skill);
  const off = !(pending ?? skill.enabled);
  return (
    <div className={cx("tile relative rounded-md px-3 py-2.5", active ? "bg-accent-soft" : "bg-panel")} data-active={active || undefined} data-item-id={skill.id}>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <Link href={hrefFor(skill.id)} replace scroll={false} className="min-w-0 flex-1 break-words text-[13.5px] font-semibold after:absolute after:inset-0" aria-current={active ? "true" : undefined}>{name}</Link>
        <span className="relative z-10 shrink-0">
          <Toggle label={`Enable ${name}`} checked={!off} disabled={pending !== undefined} onChange={onToggle} />
        </span>
      </div>
      {description ? <div className="mt-0.5 truncate text-[12.5px] text-muted" title={description}>{description}</div> : null}
      {update || skill.edited || manual || off ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
          {update ? <Tag tone="blue">Update available</Tag> : null}
          {skill.edited ? <Tag tone="gray">Edited</Tag> : null}
          {manual ? <Tag tone="gray">Run by hand</Tag> : null}
          {off ? <span className="text-faint">Off</span> : null}
        </div>
      ) : null}
    </div>
  );
}
