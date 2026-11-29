"use client";

import { X } from "lucide-react";

/**
 * A filter that came with a link (today's people, a project list, a search): shown as a chip with
 * a clear button, so the list never looks complete when it is not.
 */
export function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <div className="mb-3 flex" data-context-filter>
      <span className="chip inline-flex max-w-full items-center gap-1.5 text-[12.5px]" style={{ ["--chip" as string]: "var(--accent)" }}>
        <span className="min-w-0 truncate">{label}</span>
        <button type="button" className="shrink-0 rounded-full p-0.5 hover:bg-hover" aria-label={`Clear filter: ${label}`} title="Clear filter" onClick={onClear}>
          <X size={12} aria-hidden />
        </button>
      </span>
    </div>
  );
}

/** Up to three names, then how many more. */
export function namesLabel(names: string[]): string {
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}
