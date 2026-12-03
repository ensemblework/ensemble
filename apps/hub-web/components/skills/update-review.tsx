"use client";

import { diffLines, readLatest } from "@ensemble/skill-library/import";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, PenLine, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef } from "react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { useToast } from "@/components/toast";
import { Dialog, SkeletonRows, Spinner, cx } from "@/components/ui";
import { api, type SkillRecord } from "@/lib/api";
import { plural } from "@/lib/format";
import { githubFetch, shortCommit } from "./library";
import { applySkill } from "./skill-data";
import { ROW_LABEL, addedFlagCounts, diffHunks, fileChanges, flagsByLine, newLinesNote } from "./update-diff";

/**
 * The review of a Library skill's new version: the browser reads it from GitHub, shows a line diff of
 * SKILL.md with the flags on added lines, and Update replaces the text (the old one stays in history).
 */
export function UpdateReviewDialog({ skill, name, open, onClose }: { skill: SkillRecord; name: string; open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const source = skill.source?.kind === "github" ? skill.source : null;
  const latest = useQuery({
    queryKey: ["skill-latest", skill.id, skill.upstream?.commit ?? null],
    queryFn: ({ signal }) => readLatest(source!, { fetch: githubFetch, signal }),
    enabled: open && Boolean(source),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const review = useMemo(() => {
    if (!latest.data) return null;
    const diff = diffLines(skill.body, latest.data.body);
    const flags = flagsByLine(latest.data.body);
    return { diff, flags, hunks: diffHunks(diff.lines), counts: addedFlagCounts(diff.lines, flags), files: fileChanges(source?.files ?? [], latest.data.files) };
  }, [latest.data, skill.body, source?.files]);
  const update = useMutation({
    mutationFn: () => api.updateLibrarySkill(skill.id, { body: latest.data!.body, source: latest.data!.source, license: latest.data!.license, expectedVersion: skill.version }),
    onSuccess: (result) => {
      applySkill(client, result.skill);
      onClose();
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (review) region.current?.focus();
  }, [review]);
  if (!source) return null;
  const newCommit = latest.data?.source.kind === "github" ? latest.data.source.commit : skill.upstream?.commit;
  return (
    <Dialog open={open} onClose={onClose} title={`Update ${name}`} width={760} bodyClassName="grid gap-3">
      <div className="flex flex-wrap items-center gap-y-0.5 text-[12.5px] text-muted">
        <ProviderLogo id="github" size={13} className="mr-1.5" />
        <span className="text-ink">{source.repo}</span>
        <Sep />
        <span className="font-mono text-[11.5px]">{shortCommit(source.commit)}{newCommit ? ` → ${shortCommit(newCommit)}` : ""}</span>
        {review ? (
          <>
            <Sep />
            <LineCounts added={review.diff.added} removed={review.diff.removed} />
            <Sep />
            <span>{review.files.changed ? `${plural(review.files.changed, "file")} changed` : "Files unchanged"}</span>
          </>
        ) : null}
        {newCommit ? (
          <a href={`https://github.com/${source.repo}/compare/${source.commit}...${newCommit}`} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-[3px] pl-3 font-medium text-accent hover:underline" aria-label="Compare on GitHub (opens in a new tab)">
            Compare on GitHub <ArrowUpRight size={12} aria-hidden />
          </a>
        ) : null}
      </div>
      {review?.counts.map(([kind, count]) => <Warning key={kind}>{newLinesNote(kind, count)}</Warning>)}
      {review?.files.newScripts.map((path) => <Warning key={path}>New script the agent may run: <span className="font-mono text-[12px]">{path}</span></Warning>)}
      {latest.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-bg px-3 py-3 text-[13px]">
          <span className="flex-1">Could not read the new version from GitHub. Try again.</span>
          <button type="button" className="btn" onClick={() => void latest.refetch()}>Try again</button>
        </div>
      ) : review ? (
        <div
          ref={region}
          role="region"
          aria-label="Changes in SKILL.md"
          tabIndex={0}
          className="max-h-[300px] overflow-auto rounded-md border border-line bg-bg font-mono text-[11.5px] leading-[19px]"
        >
          {review.hunks.length ? review.hunks.map((hunk, at) => (
            <Fragment key={at}>
              <div className="bg-hover px-2.5 py-[3px] font-sans text-[11.5px] text-faint">{hunk.label}</div>
              {hunk.lines.map((line, index) => {
                const flag = line.kind === "add" && line.new !== undefined ? review.flags.get(line.new)?.[0] : undefined;
                return (
                  <div
                    key={index}
                    data-kind={line.kind}
                    data-flag={flag}
                    className={cx("grid grid-cols-[30px_30px_14px_minmax(0,1fr)_auto] border-l-2 pr-2.5", flag ? "border-warn" : "border-transparent")}
                    style={line.kind === "add" ? { background: "rgb(var(--ok-rgb) / 0.14)" } : line.kind === "remove" ? { background: "rgb(var(--danger-rgb) / 0.16)" } : undefined}
                  >
                    <span className="select-none pr-1.5 text-right text-faint">{line.old ?? ""}</span>
                    <span className="select-none pr-1.5 text-right text-faint">{line.new ?? ""}</span>
                    <span className={cx("select-none text-center", line.kind === "add" ? "text-ok" : line.kind === "remove" ? "text-danger" : "text-faint")} aria-label={line.kind === "add" ? "Added" : line.kind === "remove" ? "Removed" : undefined}>{line.kind === "add" ? "+" : line.kind === "remove" ? "−" : ""}</span>
                    <span className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{line.text}</span>
                    {flag ? (
                      <span className="ml-2 self-center whitespace-nowrap rounded border px-[5px] font-sans text-[10.5px] leading-[15px] text-warn" style={{ borderColor: "color-mix(in srgb, var(--warn) 45%, transparent)" }}>{ROW_LABEL[flag]}</span>
                    ) : <span />}
                  </div>
                );
              })}
            </Fragment>
          )) : <p className="px-3 py-2 font-sans text-[12.5px] text-muted">SKILL.md is the same; only other files changed.</p>}
        </div>
      ) : (
        <SkeletonRows count={5} rowClassName="h-6" />
      )}
      {skill.edited ? (
        <div className="flex items-start gap-2 rounded-md border px-2.5 py-2 text-[12.5px]" style={{ borderColor: "color-mix(in srgb, var(--warn) 30%, transparent)", background: "color-mix(in srgb, var(--warn) 9%, transparent)" }}>
          <PenLine size={14} className="mt-px shrink-0 text-warn" aria-hidden />
          <span>You edited this skill. Your edits are replaced; your version stays in history.</span>
        </div>
      ) : null}
      <div className="-mx-4 -mb-4 mt-1 flex items-center gap-2 border-t border-line px-4 py-3">
        {!skill.edited ? <span className="text-[12.5px] text-muted max-sm:hidden">Your current text stays in version history.</span> : null}
        <span className="flex-1" />
        <button type="button" className="btn-ghost" onClick={onClose}>Not now</button>
        <button type="button" className="btn-primary" disabled={!review || update.isPending} onClick={() => update.mutate()}>
          {update.isPending ? <Spinner size={12} /> : null} Update
        </button>
      </div>
    </Dialog>
  );
}

const Sep = () => <span className="mx-1.5 text-faint" aria-hidden>·</span>;

/** "+5 −1 lines in SKILL.md"; a side that is zero is left out ("+7 lines in SKILL.md"). */
export function LineCounts({ added, removed }: { added: number; removed: number }) {
  if (!added && !removed) return <span>SKILL.md unchanged</span>;
  return (
    <span>
      {added ? <span className="text-ok">+{added}</span> : null}
      {added && removed ? " " : null}
      {removed ? <span className="text-danger">−{removed}</span> : null}
      {" "}{added + removed === 1 ? "line" : "lines"} in SKILL.md
    </span>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-[12.5px]">
      <TriangleAlert size={14} className="shrink-0 text-warn" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
