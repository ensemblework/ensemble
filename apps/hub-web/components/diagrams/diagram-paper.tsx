"use client";

import { Background, BackgroundVariant, useStore } from "@xyflow/react";
import type { DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import { useDrawingBackground } from "@/lib/draw/background";
import { PAPER_SPACING, paperStyle } from "@/lib/draw/paper";
import { usePaperTheme } from "@/lib/draw/paper-theme";
import { GRID } from "./grid";

/** Patterns React Flow's own `Background` draws: its dots (`size` is their radius) and lines, at the paper's spacing. */
const VARIANTS: Partial<Record<DrawingBackground, { variant: BackgroundVariant; gap: number; size: number }>> = {
  dots: { variant: BackgroundVariant.Dots, gap: PAPER_SPACING.dots, size: 1.25 },
  "dots-small": { variant: BackgroundVariant.Dots, gap: PAPER_SPACING["dots-small"], size: 0.9 },
  "grid-small": { variant: BackgroundVariant.Lines, gap: PAPER_SPACING["grid-small"], size: 1 },
  "grid-large": { variant: BackgroundVariant.Lines, gap: PAPER_SPACING["grid-large"], size: 1 },
};

/**
 * A diagram's background (docs/stylus-drawing-build.md, "Backgrounds"), under its blocks, ink and arrows, moving
 * with React Flow's pan and zoom. None keeps the canvas's own snap dots; dots and grids are React Flow's
 * `Background`; the rest are the paper's own tiles placed by the flow's transform.
 */
export function DiagramPaper({ diagramId, grid }: { diagramId: string | null; grid: boolean }) {
  const kind = useDrawingBackground(diagramId ? { kind: "diagram", id: diagramId } : null);
  if (kind === "none") return <Background variant={BackgroundVariant.Dots} gap={GRID} size={grid ? 1.6 : 1.15} color="var(--diagram-dot)" />;
  const variant = VARIANTS[kind];
  if (variant) {
    return (
      <Background
        variant={variant.variant}
        gap={variant.gap}
        size={variant.variant === BackgroundVariant.Dots ? variant.size : undefined}
        lineWidth={variant.variant === BackgroundVariant.Lines ? variant.size : undefined}
        color={variant.variant === BackgroundVariant.Dots ? "var(--paper-dot)" : "var(--paper-line)"}
      />
    );
  }
  return <PaperTiles kind={kind} />;
}

function PaperTiles({ kind }: { kind: DrawingBackground }) {
  const [x, y, zoom] = useStore((state) => state.transform);
  const theme = usePaperTheme();
  const style = paperStyle(kind, { theme, x, y, zoom });
  return <div className="react-flow__background diagram-paper" data-paper={kind} style={{ position: "absolute", inset: 0, ...style }} />;
}
