"use client";

import type { CatalogSkill } from "@ensemble/skill-library";
import { Check } from "lucide-react";
import { cx } from "@/components/ui";
import { cardDescription } from "./library";

/** "280k installs", "1.3M installs". */
export function installs(count: number): string {
  const short = count >= 1e6 ? `${(count / 1e6).toFixed(1).replace(/\.0$/, "")}M` : count >= 1e3 ? `${Math.round(count / 1e3)}k` : String(count);
  return `${short} installs`;
}

export const catalogManualOnly = (skill: Pick<CatalogSkill, "description">) => /Run by hand\.$/.test(skill.description);

/** A catalog skill as a card that opens its preview. Without `footer` (empty Library) it shows no installs line. */
export function CatalogCard({ skill, added = false, footer = true, onOpen, className }: { skill: CatalogSkill; added?: boolean; footer?: boolean; onOpen: () => void; className?: string }) {
  const manual = catalogManualOnly(skill);
  return (
    <button type="button" className={cx("tile flex min-w-0 flex-col rounded-md bg-panel px-3 py-2.5 text-left", className)} onClick={onOpen} data-catalog-id={skill.id}>
      <span className="text-[13px] font-semibold">{skill.name}</span>
      <span className="text-[11.5px] text-faint">{skill.source.repo}</span>
      <span className="mt-1 line-clamp-2 min-h-[34px] text-[12.5px] leading-[17px] text-muted">{cardDescription(skill.description)}</span>
      {footer ? (
        <span className="mt-1.5 flex w-full items-center gap-1.5 text-[11.5px] text-faint">
          {skill.popularity ? <span>{installs(skill.popularity.installs)}</span> : null}
          {manual ? <span>· Run by hand</span> : null}
          {added ? <span className="ml-auto inline-flex items-center gap-[3px] font-medium text-ok"><Check size={12} aria-hidden />Added</span> : null}
        </span>
      ) : null}
    </button>
  );
}
