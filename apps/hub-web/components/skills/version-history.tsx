"use client";

import { ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { MarkdownText } from "@/components/markdown-text";
import { Tag, cx } from "@/components/ui";
import type { SkillRecord } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { skillPreview } from "@/lib/skill-preview";

/** A skill's versions: each is read before it is restored. Used by Learned and Library skills. */
export function VersionHistory({ skill, restoring, onRestore }: { skill: SkillRecord; restoring: boolean; onRestore: (version: number) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const shown = viewing === null ? null : skill.versions.find((row) => row.version === viewing) ?? null;
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-3 flex items-center gap-1 text-[13px] font-medium">
        <ChevronRight size={13} className={cx("transition-transform", open && "rotate-90")} />
        Version history
      </button>
      {open ? (
        <div className="mt-2 space-y-1">
          {skill.versions.map((version) => (
            <div key={version.id} className={cx("row-tile flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[12.5px]", viewing === version.version && "bg-hover")}>
              <span className="min-w-0">
                v{version.version} · {version.note ?? "edit"} · <span className="text-muted">{dateTime(version.createdAt)}</span>
              </span>
              {version.version === skill.version ? (
                <Tag tone="green">current</Tag>
              ) : (
                <button type="button" className="btn-ghost py-0 text-[12px]" aria-pressed={viewing === version.version} onClick={() => setViewing(viewing === version.version ? null : version.version)}>
                  View
                </button>
              )}
            </div>
          ))}
          {shown ? (
            <section className="mt-2 rounded-md border border-line bg-bg" aria-label={`Version ${shown.version}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[12.5px]">
                <span className="font-medium">v{shown.version} · {shown.note ?? "edit"}</span>
                <span className="flex items-center gap-1">
                  <button type="button" className="btn py-0.5 text-[12px]" disabled={restoring} onClick={() => void onRestore(shown.version).then(() => setViewing(null), () => undefined)}>
                    Restore v{shown.version}
                  </button>
                  <button type="button" className="icon-btn" aria-label="Close version" onClick={() => setViewing(null)}>
                    <X size={13} />
                  </button>
                </span>
              </div>
              <article className="code-preview-markdown max-h-[360px] overflow-auto !px-5 !py-4" data-testid="skill-version-body">
                <MarkdownText text={skillPreview(shown.body).text} className="space-y-3 text-[13.5px] leading-[1.65]" />
              </article>
            </section>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
