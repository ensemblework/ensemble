import type { DiagramNode, LayoutBox } from "./model.js";
import { PALETTE, paintFor, type DiagramTheme, type Paint } from "./palette.js";

/**
 * The accent a `focal` block wears: Ensemble's Satin Gold (docs/BRAND.md), as a soft fill with a
 * stronger border, the same in every diagram so the one thing that matters stands out.
 */
export const FOCAL_PAINT: Record<DiagramTheme, Paint> = {
  light: { fill: "#f7eedb", stroke: "#876324", text: "#5b4215" },
  dark: { fill: "#3a3021", stroke: "#d7b56f", text: "#f8ecc8" },
};

/** The dash an `external` block's outline is drawn with. */
export const EXTERNAL_DASH = "5 4";

/** A block's fill, border and text, and its dash, with its role applied. */
export function blockLook(node: Pick<DiagramNode, "shape" | "color" | "role">, theme: DiagramTheme): Paint & { dash?: string } {
  if (node.role === "focal") return FOCAL_PAINT[theme];
  if (node.role === "external") {
    const base = node.color ? paintFor(node.shape, node.color, theme) : PALETTE[theme].slate;
    return { ...base, fill: theme === "dark" ? "#1d1a17" : "#fbf9f5", dash: EXTERNAL_DASH };
  }
  return paintFor(node.shape, node.color, theme);
}

/** A pain point's tag: red, on the block's top right corner, sticking out a little. */
export const FLAG_PAINT: Record<DiagramTheme, Paint> = {
  light: { fill: "#e15b52", stroke: "#c4443b", text: "#ffffff" },
  dark: { fill: "#c9524a", stroke: "#f0a39c", text: "#ffffff" },
};

const FLAG_CHARS = 32;

/** The words a flag shows: long ones are cut with an ellipsis. */
export function flagText(flag: string): string {
  const text = flag.trim();
  return text.length > FLAG_CHARS ? `${text.slice(0, FLAG_CHARS - 1).trimEnd()}…` : text;
}

/** Where a block's flag sits, in diagram coordinates. */
export function flagBox(box: LayoutBox, flag: string): LayoutBox {
  const w = Math.round(flagText(flag).length * 6 + 22);
  const h = 18;
  return { x: Math.round(box.x + box.w - w + 10), y: Math.round(box.y - h / 2 - 2), w, h };
}

/** A small "!" in a circle, drawn at the flag's left end. */
export function flagMark(box: LayoutBox): { cx: number; cy: number; r: number } {
  return { cx: box.x + 9, cy: box.y + box.h / 2, r: 5 };
}

export const FOOTER_GAP = 24;
export const FOOTER_HEIGHT = 32;

/** The footer bar: as wide as everything drawn, under it. */
export function footerBox(boxes: Iterable<LayoutBox>): LayoutBox | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    maxX = Math.max(maxX, box.x + box.w);
    maxY = Math.max(maxY, box.y + box.h);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 320, h: FOOTER_HEIGHT };
  return { x: minX, y: maxY + FOOTER_GAP, w: Math.max(160, maxX - minX), h: FOOTER_HEIGHT };
}
