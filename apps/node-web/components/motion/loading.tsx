"use client";

import { useDelayedFlag } from "@node/lib/use-delayed-flag";
import { MOTION_SHOW_DELAY_MS } from "@node/lib/motion-delay";

/**
 * Ordinary request feedback, as Ensemble's `components/motion/loading.tsx`. Keep branded motion for actual
 * node or agent work (`agent-activity-mark.tsx`). `className` places the slot; `tone="on-dark"` is for a
 * spinner over a picture or video.
 */
export function LocalSpinner({ size = 16, active = true, delay = MOTION_SHOW_DELAY_MS, className, tone }: { size?: number; active?: boolean; delay?: number; className?: string; tone?: "on-dark" }) {
  const shown = useDelayedFlag(active, delay);
  const pixels = Math.max(14, size);
  if (!active) return null;
  return <span className={`m-local-spinner-slot${className ? ` ${className}` : ""}`} style={{ width: pixels, height: pixels }} data-motion-slot="control.spinner" data-visible={shown ? "1" : "0"} data-state={shown ? "running" : "pending"} data-motion-loading={shown ? "1" : "0"} data-tone={tone} aria-hidden><span className="m-local-spinner" /></span>;
}
