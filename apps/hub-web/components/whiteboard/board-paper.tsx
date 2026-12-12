"use client";

import { useSyncExternalStore } from "react";
import type { DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import { paperStyle } from "@/lib/draw/paper";
import type { CanvasViewport } from "./canvas-types";

/** The canvas's scroll and zoom as `excalidraw-canvas.tsx` keeps them for its overlays. */
type Viewport = { get: () => CanvasViewport; subscribe: (listener: () => void) => () => void };

/**
 * A whiteboard's background pattern (docs/stylus-drawing-build.md, "Backgrounds") under Excalidraw's canvas, which
 * is transparent while a pattern shows. It draws the board's colour (under the dark theme's filter, as Excalidraw
 * draws it on its canvas) and the pattern in the theme's line colour, placed by the scene's scroll and zoom so the
 * paper moves with the drawing. Only this layer renders as the board pans.
 */
export function BoardPaper({ kind, colour, theme, view }: { kind: DrawingBackground; colour: string; theme: "light" | "dark"; view: Viewport }) {
  const { scrollX, scrollY, zoom } = useSyncExternalStore(view.subscribe, view.get, view.get);
  const style = paperStyle(kind, { theme, zoom, x: scrollX * zoom, y: scrollY * zoom });
  return (
    <div className="wb-paper" data-paper={kind} aria-hidden="true">
      <div className="wb-paper-colour" data-dark={theme === "dark" || undefined} style={{ backgroundColor: colour }} />
      {style ? <div className="wb-paper-pattern" style={style} /> : null}
    </div>
  );
}
