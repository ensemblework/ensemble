"use client";

import { renderDiagramSvg, type DiagramModel } from "@ensemble/block-diagrams";
import { useMemo, type ReactNode } from "react";
import { useDiagramTheme } from "./glyph";

/**
 * A chart kind (a sequence diagram, for one) has its own fixed layout and no blocks to drag: the editor shows
 * its drawing, the same SVG as exports and cards, and the text is where it changes. It is an <img>, so nothing
 * inside the SVG runs.
 */
export function ChartPreview({ model, overlay }: { model: DiagramModel; overlay?: ReactNode }) {
  const theme = useDiagramTheme();
  const src = useMemo(() => {
    try {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderDiagramSvg(model, { theme }))}`;
    } catch {
      return null;
    }
  }, [model, theme]);
  return (
    <div className="dg-chart-preview" data-chart={model.chart?.kind}>
      {src ? <img src={src} alt={model.meta.title || "Diagram"} draggable={false} /> : <p className="text-muted">This diagram could not be drawn.</p>}
      {overlay}
    </div>
  );
}
