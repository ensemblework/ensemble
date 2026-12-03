"use client";

import type { SkillCandidate } from "@ensemble/skill-library";
import { ArrowLeft } from "lucide-react";
import { MarkdownText } from "@/components/markdown-text";
import { SkeletonRows } from "@/components/ui";
import { skillPreview } from "@/lib/skill-preview";
import { SkillFacts } from "./skill-facts";
import { SkillFlags } from "./skill-flags";
import { VIEW_FOOTER, VIEW_SCROLL } from "./source-pick";

/**
 * One skill before it is added: its flags with their lines, its text rendered, and its facts and files.
 * The preview is the review (DESIGN D5). `candidate` is null while the skill is being read.
 */
export function SkillPreview({ candidate, name, source, headingRef, onBack, footer }: {
  candidate: SkillCandidate | null;
  name: string;
  source: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
  onBack: () => void;
  footer: React.ReactNode;
}) {
  return (
    <>
      <div className={VIEW_SCROLL}>
        <div className="mb-3 flex items-center gap-2 border-b border-line pb-3">
          <button type="button" className="icon-btn" aria-label="Back" onClick={onBack}><ArrowLeft size={15} aria-hidden /></button>
          <h3 ref={headingRef} tabIndex={-1} className="min-w-0 truncate text-[14px] font-semibold outline-none">{name}</h3>
          <span className="min-w-0 truncate text-[12.5px] text-faint">{source}</span>
        </div>
        {candidate ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_236px]">
            <div className="min-w-0">
              <SkillFlags flags={candidate.flags} text={candidate.body} />
              <div className="rounded-md border border-line bg-bg" data-testid="add-preview-body">
                <article className="code-preview-markdown !px-5 !py-4">
                  <MarkdownText text={skillPreview(candidate.body).text} className="space-y-3 text-[13.5px] leading-[1.65]" />
                </article>
              </div>
            </div>
            <SkillFacts candidate={candidate} />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_236px]">
            <SkeletonRows count={8} rowClassName="h-6" />
            <SkeletonRows count={4} rowClassName="h-4" className="space-y-2 max-md:hidden" />
          </div>
        )}
      </div>
      <div className={VIEW_FOOTER}>{footer}</div>
    </>
  );
}
