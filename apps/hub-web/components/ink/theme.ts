import { darkInk } from "@ensemble/drawing";

/**
 * Ink colours, widths, and how ink is shown on a dark page. Colours are Excalidraw's own palette
 * (open-color shades), so the whiteboard's colour picker recognises them.
 */

export type InkTool = "pen" | "highlighter" | "eraser" | "lasso";
export type DrawingTool = "pen" | "highlighter";
/** The eraser's two ways: whole strokes it touches, or the parts of strokes under it (pixel erase). */
export type EraseMode = "stroke" | "parts";

export type Swatch = { color: string; name: string };

export const PEN_COLORS: readonly Swatch[] = [
  { color: "#1e1e1e", name: "Black" },
  { color: "#1971c2", name: "Blue" },
  { color: "#e03131", name: "Red" },
  { color: "#2f9e44", name: "Green" },
  { color: "#f08c00", name: "Orange" },
];

export const HIGHLIGHTER_COLORS: readonly Swatch[] = [
  { color: "#ffd43b", name: "Yellow" },
  { color: "#69db7c", name: "Green" },
  { color: "#f783ac", name: "Pink" },
  { color: "#74c0fc", name: "Blue" },
  { color: "#ffa94d", name: "Orange" },
];

export type WidthChoice = { width: number; name: string };

/**
 * Excalidraw draws a freedraw stroke `strokeWidth * 4.25` across at mid pressure, so its own widths
 * (1, 2, 4) are 6 to 24 px lines. Note-taking widths are fractions of that.
 */
export const PEN_WIDTHS: readonly WidthChoice[] = [
  { width: 0.3, name: "Fine" },
  { width: 0.5, name: "Medium" },
  { width: 0.9, name: "Bold" },
];

export const HIGHLIGHTER_WIDTHS: readonly WidthChoice[] = [
  { width: 2.5, name: "Narrow" },
  { width: 4, name: "Wide" },
];

export const HIGHLIGHTER_OPACITY = 40;
/** Highlighter strokes have no pressure: every point is mid pressure, so the line is even. */
export const HIGHLIGHTER_PRESSURE = 0.5;

export type ToolStyle = { color: string; width: number };

export const DEFAULT_STYLES: Record<DrawingTool, ToolStyle> = {
  pen: { color: PEN_COLORS[0]!.color, width: PEN_WIDTHS[1]!.width },
  highlighter: { color: HIGHLIGHTER_COLORS[0]!.color, width: HIGHLIGHTER_WIDTHS[0]!.width },
};

export function colorsFor(tool: DrawingTool): readonly Swatch[] {
  return tool === "highlighter" ? HIGHLIGHTER_COLORS : PEN_COLORS;
}

export function widthsFor(tool: DrawingTool): readonly WidthChoice[] {
  return tool === "highlighter" ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS;
}

/** Excalidraw's dark-theme colour for a stroke colour (`invert(93%) hue-rotate(180deg)`), from `@ensemble/drawing`. */
export { darkInk };

function parseHex(color: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as [number, number, number];
}

export type InkScheme = "light" | "dark";

/**
 * How a stroke is coloured on screen. On a dark page pens use Excalidraw's dark colour. A highlighter
 * keeps its colour: inverted, a light highlight turns dark and vanishes on a dark page.
 */
export function displayColor(color: string, scheme: InkScheme, highlighter: boolean): string {
  if (scheme === "light" || highlighter) return color;
  return darkInk(color);
}

function luminance(color: string): number | null {
  const rgb = parseHex(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Too close to the tool row's own background to see on its own (black ink for a PDF page in a dark app, a
 * pale highlighter in a light one). The row follows the app's theme, whatever scheme its swatches show.
 */
export function faintOn(color: string, row: InkScheme): boolean {
  const l = luminance(color);
  if (l === null) return false;
  const background = row === "dark" ? 0.015 : 0.9;
  return (Math.max(l, background) + 0.05) / (Math.min(l, background) + 0.05) < 2.2;
}
