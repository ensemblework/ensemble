"use client";

import { PenLine } from "lucide-react";
import { currentLink, inItemView } from "@/lib/api";
import { useOpenModuleState } from "@/lib/module-flag";
import { drawKey, setDrawMode, useDrawMode } from "./draw-mode";

/**
 * The page's quiet Draw control (docs/stylus-drawing-build.md, D2 "Without a pen"): on, a mouse or a finger
 * draws on the page and the ink tool row shows; its Done or this button turns it off. A pen draws without it.
 * Shown while drawings is on, on a page that can be edited; never on a public link, whose ink is read only.
 */
export function DrawButton({ page, editable = true }: { page: { kind: string; id: string }; editable?: boolean }) {
  // A shared item cannot read the owner's modules; its ink says so if drawings is off there.
  const drawings = useOpenModuleState("drawings") === true || (inItemView() && !currentLink());
  const key = drawKey(page);
  const on = useDrawMode(key);
  if (!drawings || !editable || currentLink()) return null;
  return (
    <button
      type="button"
      className="icon-btn"
      aria-pressed={on}
      aria-label="Draw"
      title={on ? "Stop drawing" : "Draw with a mouse or finger"}
      data-active={on ? "" : undefined}
      data-page-draw=""
      onClick={() => setDrawMode(key, !on)}
    >
      <PenLine size={14} aria-hidden />
    </button>
  );
}
