"use client";

import type { ReactNode } from "react";

/** Shared writing surface for standalone pages, task pages and meeting notes. */
export function PageContent({ status, error = false, actions, before, children, onBlur }: {
  status: ReactNode; error?: boolean; actions?: ReactNode; before?: ReactNode; children: ReactNode; onBlur?: () => void;
}) {
  return <>
    <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[12px] text-muted">
      <span className="font-medium">Page content</span>
      {/* The save state, which the page's ink tool row keeps clear of (`data-page-save`, page-ink-layer.tsx). */}
      <span data-page-save="" className="flex flex-wrap items-center gap-2">
        <span role="status" className={error ? "text-danger" : undefined}>{status}</span>
        {actions}
      </span>
    </div>
    {before}
    <div className="mt-4" data-focus-keep onBlur={onBlur}>{children}</div>
  </>;
}
