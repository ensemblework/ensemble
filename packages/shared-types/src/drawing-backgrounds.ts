import { z } from "zod";

/**
 * The paper behind a drawing target's ink: pages, whiteboards and diagrams (docs/stylus-drawing-build.md,
 * "Backgrounds"). Stored on the drawing document, so every device shows the same; files keep their own look.
 */
export const DRAWING_BACKGROUNDS = [
  "none",
  "dots",
  "dots-small",
  "grid-small",
  "grid-large",
  "graph",
  "ruled-narrow",
  "ruled-wide",
  "cornell",
  "isometric",
  "hexagon",
  "staff",
] as const;

export type DrawingBackground = (typeof DRAWING_BACKGROUNDS)[number];

export const DrawingBackgroundSchema = z.enum(DRAWING_BACKGROUNDS);

export const DRAWING_BACKGROUND_LABELS: Record<DrawingBackground, string> = {
  none: "None",
  dots: "Dots",
  "dots-small": "Small dots",
  "grid-small": "Small grid",
  "grid-large": "Large grid",
  graph: "Graph paper",
  "ruled-narrow": "Narrow ruled",
  "ruled-wide": "Wide ruled",
  cornell: "Cornell",
  isometric: "Isometric",
  hexagon: "Hexagon",
  staff: "Music staff",
};

/** A stored value read back: anything unknown (a newer client's pattern) shows as none. */
export function drawingBackground(value: unknown): DrawingBackground {
  return typeof value === "string" && (DRAWING_BACKGROUNDS as readonly string[]).includes(value) ? (value as DrawingBackground) : "none";
}
