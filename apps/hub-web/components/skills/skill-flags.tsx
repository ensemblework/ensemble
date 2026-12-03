"use client";

import type { SkillFlag } from "@ensemble/skill-library";
import { ChevronDown, CircleCheck, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { cx } from "@/components/ui";
import { plural } from "@/lib/format";
import { LINE_FLAGS, type LineFlag } from "./update-diff";

/** Flags the preview lists line by line: the line flags, then front matter keys Ensemble drops. */
type PreviewFlag = LineFlag | "leftOut";

const PREVIEW_FLAGS: readonly PreviewFlag[] = [...LINE_FLAGS, "leftOut"];

/** What each flag says in the preview. */
export const FLAG_TITLES: Record<PreviewFlag, string> = {
  loadCommands: "Runs commands when the skill loads",
  commands: "Asks the agent to run commands",
  network: "Fetches or posts to web addresses",
  secrets: "Reads keys, tokens or files outside the project",
  approvals: "Tells the agent to skip confirmations",
  leftOut: "Has settings Ensemble leaves out",
};

type LineMatch = { line: number; text: string };

function flagsOf<K extends PreviewFlag>(flags: SkillFlag[], kinds: readonly K[]): Array<{ kind: K; matches: LineMatch[] }> {
  return kinds.flatMap((kind) => {
    const flag = flags.find((one) => one.kind === kind);
    const matches = (flag?.matches ?? []).filter((match): match is LineMatch => "line" in match);
    return matches.length ? [{ kind, matches }] : [];
  });
}

/** The line flags of a skill, each with the lines that matched, in `LINE_FLAGS` order. */
export const lineFlags = (flags: SkillFlag[]) => flagsOf(flags, LINE_FLAGS);

/** A front matter key Ensemble drops (`hooks`, `model`…): the flag's text names it and ends so. */
const LEFT_OUT = /; Ensemble leaves this out$/;

/** One line of the skill with the matched words marked; a key Ensemble drops says so after it. */
function MarkedLine({ line, match }: { line: string; match: string }) {
  if (LEFT_OUT.test(match)) {
    return (
      <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]" title={match.replace(LEFT_OUT, ".")}>
        {line}
        <span className="ml-2 whitespace-nowrap rounded border px-[5px] font-sans text-[10.5px] leading-[15px] text-warn" style={{ borderColor: "color-mix(in srgb, var(--warn) 45%, transparent)" }}>Ensemble leaves this out</span>
      </span>
    );
  }
  const at = match ? line.indexOf(match) : -1;
  if (at < 0) return <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{line}</span>;
  return (
    <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
      {line.slice(0, at)}
      <mark className="rounded-sm px-px text-ink" style={{ background: "color-mix(in srgb, var(--warn) 24%, transparent)" }}>{line.slice(at, at + match.length)}</mark>
      {line.slice(at + match.length)}
    </span>
  );
}

/** The flags a person reads before adding a skill: one disclosure per kind, the first open, each listing its lines. */
export function SkillFlags({ flags, text }: { flags: SkillFlag[]; text: string }) {
  const found = flagsOf(flags, PREVIEW_FLAGS);
  const [open, setOpen] = useState<PreviewFlag | null>(found[0]?.kind ?? null);
  const id = useId();
  if (!found.length) {
    return (
      <p className="mb-2.5 flex items-center gap-2 text-[12.5px] text-muted">
        <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden />
        Nothing flagged: no commands, web addresses, keys or skipped confirmations.
      </p>
    );
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return (
    <div className="mb-2.5 grid gap-1">
      {found.map(({ kind, matches }) => {
        const expanded = open === kind;
        return (
          <div key={kind} className="rounded-md border border-line bg-panel">
            <button type="button" className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px]" aria-expanded={expanded} aria-controls={`${id}-${kind}`} onClick={() => setOpen(expanded ? null : kind)}>
              <TriangleAlert size={13} className="shrink-0 text-warn" aria-hidden />
              <span className="min-w-0 flex-1">{FLAG_TITLES[kind]}</span>
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] text-faint">
                {plural(matches.length, "line")}
                <ChevronDown size={12} className={cx("transition-transform", expanded && "rotate-180")} aria-hidden />
              </span>
            </button>
            {expanded ? (
              <div id={`${id}-${kind}`} className="border-t border-line py-1 font-mono text-[11.5px] leading-[18px]">
                {matches.map((match) => (
                  <div key={match.line} className="flex gap-2.5 px-2.5 py-px">
                    <span className="w-[26px] shrink-0 text-right text-faint">{match.line}</span>
                    <MarkedLine line={lines[match.line - 1] ?? match.text} match={match.text} />
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
