"use client";

import { catalogSkill, type SkillCandidate, type SourceRead } from "@ensemble/skill-library";
import { ArrowLeft, Check, TriangleAlert } from "lucide-react";
import { useId } from "react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Spinner, Tag } from "@/components/ui";
import type { SkillSummary } from "@/lib/api";
import { plural } from "@/lib/format";
import { freeSlug, inLibrary, nameTaken, tooLong } from "./add-skills";
import { humanSkillName, shortCommit, skillFiles } from "./library";
import { ROW_LABEL } from "./update-diff";
import { lineFlags } from "./skill-flags";

/** The name a candidate shows: the catalog's when it is a catalog skill, else its own in words. */
export function candidateName(candidate: SkillCandidate): string {
  const catalogId = candidate.source.kind === "github" ? candidate.source.catalogId : undefined;
  return (catalogId && catalogSkill(catalogId)?.name) || humanSkillName(candidate.name);
}

/** Lines with a flag, and the kinds, for the pick list's count. */
function flaggedLines(candidate: SkillCandidate): { count: number; kinds: string } {
  const found = lineFlags(candidate.flags);
  const lines = new Set(found.flatMap((flag) => flag.matches.map((match) => match.line)));
  return { count: lines.size, kinds: found.map((flag) => ROW_LABEL[flag.kind]).join(", ") };
}

export const VIEW_SCROLL = "min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3";
export const VIEW_FOOTER = "flex shrink-0 items-center gap-2 border-t border-line px-4 py-3";

/** A source with two or more skills: choose which to add. Skills already in the library are listed apart. */
export function SourcePick({ read, library, skills, selected, adding, headingRef, onToggle, onSelectAll, onPreview, onOpen, onBack, onAdd }: {
  read: SourceRead;
  library: SkillSummary[];
  /** Every skill (Learned and Library), for names already in use. */
  skills: SkillSummary[];
  selected: ReadonlySet<string>;
  adding: boolean;
  headingRef?: React.Ref<HTMLHeadingElement>;
  onToggle: (path: string, on: boolean) => void;
  onSelectAll: (on: boolean) => void;
  onPreview: (candidate: SkillCandidate) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  onAdd: () => void;
}) {
  const held = new Map(read.candidates.map((candidate) => [candidate.path, inLibrary(library, candidate.source)]));
  const open = read.candidates.filter((candidate) => !held.get(candidate.path)).sort((a, b) => Number(tooLong(a)) - Number(tooLong(b)));
  const have = read.candidates.filter((candidate) => held.get(candidate.path));
  const choosable = open.filter((candidate) => !tooLong(candidate));
  const all = choosable.length > 0 && choosable.every((candidate) => selected.has(candidate.path));
  const licence = read.candidates.find((candidate) => candidate.license)?.license;
  const count = selected.size;
  return (
    <>
      <div className={VIEW_SCROLL}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
          <button type="button" className="icon-btn" aria-label="Back to the catalog" onClick={onBack}><ArrowLeft size={15} aria-hidden /></button>
          {read.kind === "github" ? <ProviderLogo id="github" size={15} /> : null}
          <h3 ref={headingRef} tabIndex={-1} className="min-w-0 truncate text-[14px] font-semibold outline-none">{read.label}</h3>
          {read.commit ? <span className="font-mono text-[11.5px] text-faint">{shortCommit(read.commit)}</span> : null}
          {licence ? <span className="text-[12.5px] text-faint">· {licence}</span> : null}
          <span className="flex-1" />
          <span className="text-[12.5px] text-muted">{plural(read.candidates.length + read.more, "skill")} found</span>
          {choosable.length ? <button type="button" className="btn-ghost text-[12.5px]" onClick={() => onSelectAll(!all)}>{all ? "Clear" : "Select all"}</button> : null}
        </div>
        {open.length ? (
          <div role="group" aria-label="Skills to add" className="mt-3 divide-y divide-[var(--line)] overflow-hidden rounded-lg border border-line">
            {open.map((candidate) => {
              const long = tooLong(candidate);
              const taken = long ? undefined : nameTaken(skills, candidate.slug);
              return (
                <PickRow key={candidate.path} candidate={candidate} disabled={long} checked={selected.has(candidate.path)} onToggle={(on) => onToggle(candidate.path, on)}
                  note={long ? <span className="text-muted">Over 100,000 characters: too long to add.</span>
                    : taken ? <span className="text-warn">Adds as {freeSlug(skills, candidate.slug)}: you have a skill with this name.</span>
                      : null}
                  end={long ? null : <button type="button" className="btn-ghost px-1.5 py-px text-[12px]" onClick={() => onPreview(candidate)}>Preview</button>}
                />
              );
            })}
          </div>
        ) : null}
        {read.more ? <p className="mt-2 px-0.5 text-[12px] text-faint">{plural(read.more, "more skill")} in this repository. Paste a folder link to read them.</p> : null}
        {have.length ? (
          <>
            <h4 className="mb-2 mt-4 flex items-baseline gap-1.5 px-0.5 text-[12px] font-medium text-muted">Already in your library<span className="font-normal text-faint">{have.length}</span></h4>
            <div role="group" aria-label="Already in your library" className="divide-y divide-[var(--line)] overflow-hidden rounded-lg border border-line">
              {have.map((candidate) => (
                <PickRow key={candidate.path} candidate={candidate} added
                  end={<button type="button" className="btn-ghost px-1.5 py-px text-[12px]" onClick={() => onOpen(held.get(candidate.path)!.id)}>Open</button>} />
              ))}
            </div>
          </>
        ) : null}
      </div>
      <div className={VIEW_FOOTER}>
        <span className="text-[12.5px] text-muted" role="status">{count} selected</span>
        <span className="flex-1" />
        <button type="button" className="btn-ghost" onClick={onBack}>Back</button>
        <button type="button" className="btn-primary" disabled={!count || adding} onClick={onAdd}>
          {adding ? <><Spinner size={12} /> Adding…</> : `Add ${plural(count, "skill")}`}
        </button>
      </div>
    </>
  );
}

function PickRow({ candidate, checked = false, disabled = false, added = false, note, end, onToggle }: {
  candidate: SkillCandidate;
  checked?: boolean;
  disabled?: boolean;
  added?: boolean;
  note?: React.ReactNode;
  end?: React.ReactNode;
  onToggle?: (on: boolean) => void;
}) {
  const id = useId();
  const flagged = added ? { count: 0, kinds: "" } : flaggedLines(candidate);
  const scripts = !added && skillFiles(candidate.source).scripts.length > 0;
  const row = (
    <>
      <span className="flex w-[15px] shrink-0 justify-center">
        {added ? <Check size={14} className="text-ok" aria-label="In your library" />
          : <input type="checkbox" className="m-0 h-[15px] w-[15px]" style={{ accentColor: "var(--accent)" }} checked={checked} disabled={disabled} aria-labelledby={`${id}-name`} aria-describedby={`${id}-note`} onChange={(event) => onToggle?.(event.target.checked)} />}
      </span>
      <span className="min-w-0 flex-1">
        <span id={`${id}-name`} className={disabled ? "block text-[13px] font-medium text-muted" : "block text-[13px] font-medium"}>{candidateName(candidate)}</span>
        <span id={`${id}-note`} className="block truncate text-[12px] text-muted">{note ?? candidate.shortDescription ?? candidate.description}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2 text-[11.5px] text-faint">
        {flagged.count ? <span className="inline-flex items-center gap-[3px] text-warn" title={flagged.kinds} aria-label={`${plural(flagged.count, "flagged line")}: ${flagged.kinds}`}><TriangleAlert size={12} aria-hidden />{flagged.count}</span> : null}
        {scripts ? <Tag tone="gray">Scripts</Tag> : null}
        {end}
      </span>
    </>
  );
  return added
    ? <div className="flex min-h-12 items-center gap-2.5 px-3 py-2 opacity-[0.72]" data-pick-path={candidate.path}>{row}</div>
    : <label className="flex min-h-12 cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-hover" data-pick-path={candidate.path}>{row}</label>;
}
