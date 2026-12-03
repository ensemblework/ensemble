"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { CloudOff, RefreshCw, ServerCrash, TriangleAlert } from "lucide-react";
import { describeLoadFailure } from "@/lib/load-failure";
import { EnsembleMark } from "./brand/Logo";
import { Spinner, cx } from "./ui";

/**
 * A screen whose data failed to load: says whether Ensemble is unreachable or its
 * server failed, and offers Retry. Use it instead of leaving skeletons or an empty
 * state up when a query errors.
 */
export function LoadError({
  error,
  onRetry,
  what = "this",
  retrying = false,
  compact = false,
  fullPage = false,
  className,
  children,
}: {
  error: unknown;
  onRetry: () => void;
  /** What failed to load, as it reads after "Couldn't load": "the board", "your files". */
  what?: string;
  /** The retry is in flight: the button waits. */
  retrying?: boolean;
  /** A tile or a panel rather than a whole screen. */
  compact?: boolean;
  /** A centered recovery screen when the workspace has not loaded. */
  fullPage?: boolean;
  className?: string;
  /** Extra actions beside Retry. */
  children?: React.ReactNode;
}) {
  const { kind, title, detail } = describeLoadFailure(error, what);
  const Icon = kind === "offline" ? CloudOff : kind === "server" ? ServerCrash : TriangleAlert;
  return (
    <div
      role="alert"
      data-load-error={kind}
      className={cx(
        "text-[13px]",
        fullPage ? "w-full max-w-[420px] text-center" : "rounded-xl border border-line bg-panel",
        fullPage ? "px-2 py-6" : compact ? "p-3" : "mx-auto my-6 max-w-lg p-5",
        className,
      )}
    >
      <div className={fullPage ? "flex flex-col items-center gap-5" : "flex items-start gap-3"}>
        {fullPage ? <div className="grid size-16 place-items-center rounded-2xl border border-line bg-panel text-accent"><EnsembleMark size={36} title="Ensemble" /></div> : <Icon size={compact ? 16 : 18} className="mt-0.5 shrink-0 text-muted" aria-hidden />}
        <div className="min-w-0 flex-1">
          {fullPage ? <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-ink">{title}</h1> : <p className="font-medium text-ink">{title}</p>}
          <p className={fullPage ? "mt-3 text-[14px] leading-6 text-muted" : "mt-1 text-muted"}>{detail}</p>
          <div className={cx("flex flex-wrap items-center gap-2", fullPage ? "mt-6 justify-center" : "mt-3")}>
            <button type="button" className={fullPage ? "btn-primary px-4" : "btn"} style={fullPage ? { minHeight: 44 } : undefined} onClick={onRetry} disabled={retrying} aria-busy={retrying || undefined}>
              {retrying ? <Spinner /> : <RefreshCw size={14} aria-hidden />}
              {retrying ? "Retrying…" : "Retry"}
            </button>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}


export function FailureScreen({ error, onRetry, retrying = false, what = "this page" }: {
  error: unknown; onRetry: () => void; retrying?: boolean; what?: string;
}) {
  return (
    <main className="grid min-h-dvh place-items-center overflow-y-auto bg-bg px-6 py-12 text-ink">
      <LoadError fullPage error={error} what={what} onRetry={onRetry} retrying={retrying} />
    </main>
  );
}
