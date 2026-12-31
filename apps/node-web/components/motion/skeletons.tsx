"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useDelayedFlag } from "@node/lib/use-delayed-flag";

/** Ensemble's content placeholders (`components/motion/skeletons.tsx`, `Skeleton` in its `components/ui.tsx`). */
export function Skeleton({ className = "", active = true, index = 0, style }: { className?: string; active?: boolean; index?: number; style?: CSSProperties }) {
  const shown = useDelayedFlag(active);
  return (
    <div
      className={`skeleton ${className}`}
      style={{ ...style, ["--i" as string]: index }}
      data-visible={shown ? "1" : "0"}
      data-motion-loading={shown ? "1" : "0"}
      data-motion-slot="content.skeleton"
      data-state={shown ? "loading" : "ready"}
      aria-hidden
    />
  );
}

export function SkeletonRows({ count = 4, rowClassName = "h-11", className = "space-y-2", label = "Loading content" }: { count?: number; rowClassName?: string; className?: string; label?: string }) {
  return (
    <div className={className} role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} index={index} className={`w-full ${rowClassName}`} />
      ))}
    </div>
  );
}

/** A block CSS reveals after the usual delay, so it shows even before scripts run. */
function Painted({ className }: { className: string }) {
  return <div className={`skeleton ${className}`} data-paint="css" data-motion-slot="content.skeleton" data-state="loading" aria-hidden />;
}

/** A page's content while it opens: Ensemble's general route fallback. */
export function ContentSkeleton({ label = "Opening content" }: { label?: string }) {
  return <div className="mx-auto w-full max-w-[1080px] space-y-6 p-6" data-route-loading role="status" aria-label={label} aria-busy="true">
    <Painted className="h-8 w-40" />
    <Painted className="h-4 w-64 max-w-full" />
    <div className="space-y-3"><Painted className="h-12 w-full" /><Painted className="h-12 w-full" /><Painted className="h-12 w-3/4" /></div>
  </div>;
}

/*
 * Opening is one splash, as the Hub keeps one on screen: the place gate, the shell and Welcome each draw it
 * in turn, and a stage that follows a splash already on screen (or one just gone) carries it on at once instead
 * of waiting its own 250 ms, so a slow open never blinks.
 */
let splashes = 0;
let handOffUntil = 0;
const carriesOn = () => splashes > 0 || (typeof performance !== "undefined" && performance.now() < handOffUntil);

/** The whole window while Node opens. Screen readers hear the label at once; the skeleton shows after the delay. */
export function Splash({ active = true, label = "Opening Ensemble Node…" }: { active?: boolean; label?: string }) {
  const [continued] = useState(carriesOn);
  const delayed = useDelayedFlag(active && !continued);
  const shown = active && (continued || delayed);
  useEffect(() => {
    if (!shown) return;
    splashes += 1;
    return () => { splashes -= 1; handOffUntil = performance.now() + 1000; };
  }, [shown]);
  if (!active) return null;
  return (
    <div className={shown ? "m-splash" : undefined} data-motion-slot="content.opening" data-state="loading" data-motion-loading={shown ? "1" : "0"}>
      <span className="sr-only" role="status">{label}</span>
      {shown ? (
        <div className="m-content-opening" aria-hidden>
          <div className="skeleton h-7 w-40" data-visible="1" />
          <div className="skeleton h-24 w-full" data-visible="1" />
          <div className="skeleton h-16 w-full" data-visible="1" />
        </div>
      ) : null}
    </div>
  );
}
