import { darkInk } from "@ensemble/drawing";

/**
 * Ink colours, widths, and how ink is shown on a dark page. Colours are Excalidraw's own palette
 * (open-color shades), so the whiteboard's colour picker recognises them.
 */

export type InkTool = "pen" | "highlighter" | "eraser" | "lasso";
export type DrawingTool = "pen" | "highlighter";
/** The eraser's two ways: whole strokes it touches, or the parts of strokes under it (pixel erase). */
export type EraseMode = "stroke" | "parts";
/** The eraser's sizes: how far it reaches on screen, whatever the zoom. */
export type EraserSize = "small" | "medium" | "large" | "huge";

export type Swatch = { color: string; name: string };

export const PEN_COLORS: readonly Swatch[] = [
  { color: "#1e1e1e", name: "Black" },
  { color: "#1971c2", name: "Blue" },
  { color: "#e03131", name: "Red" },
  { color: "#2f9e44", name: "Green" },
  { color: "#f08c00", name: "Orange" },
];

/**
 * Every pen colour on offer: the five above first, then more of Excalidraw's open-color shades (and its brown), in
 * the palette a tool row opens. A stroke may have any of them; the five stay the row's quick choices.
 */
export const PEN_PALETTE: readonly Swatch[] = [
  ...PEN_COLORS,
  { color: "#846358", name: "Brown" },
  { color: "#e8590c", name: "Deep orange" },
  { color: "#c2255c", name: "Pink" },
  { color: "#9c36b5", name: "Grape" },
  { color: "#6741d9", name: "Violet" },
  { color: "#0c8599", name: "Cyan" },
  { color: "#099268", name: "Teal" },
  { color: "#66a80f", name: "Lime" },
  { color: "#868e96", name: "Grey" },
];

export const HIGHLIGHTER_COLORS: readonly Swatch[] = [
  { color: "#ffd43b", name: "Yellow" },
  { color: "#69db7c", name: "Green" },
  { color: "#f783ac", name: "Pink" },
  { color: "#74c0fc", name: "Blue" },
  { color: "#ffa94d", name: "Orange" },
];

/** Every highlighter colour on offer: the five above first, then more light open-color shades. */
export const HIGHLIGHTER_PALETTE: readonly Swatch[] = [
  ...HIGHLIGHTER_COLORS,
  { color: "#b197fc", name: "Violet" },
  { color: "#ff8787", name: "Red" },
  { color: "#63e6be", name: "Teal" },
  { color: "#d8f5a2", name: "Lime" },
  { color: "#ced4da", name: "Grey" },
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

/** Every pen width on offer, in the palette a tool row opens: the three above with a finer and a heavier one. */
export const PEN_WIDTHS_ALL: readonly WidthChoice[] = [{ width: 0.2, name: "Extra fine" }, ...PEN_WIDTHS, { width: 1.6, name: "Heavy" }];

/** Every highlighter width on offer: the two above with an extra wide one. */
export const HIGHLIGHTER_WIDTHS_ALL: readonly WidthChoice[] = [...HIGHLIGHTER_WIDTHS, { width: 6, name: "Extra wide" }];

/** The eraser's reach on screen (its radius, in CSS pixels) for each size. Medium is the reach it always had. */
export const ERASER_SIZES: ReadonlyArray<{ size: EraserSize; radius: number; name: string }> = [
  { size: "small", radius: 5, name: "Small" },
  { size: "medium", radius: 10, name: "Medium" },
  { size: "large", radius: 20, name: "Large" },
  { size: "huge", radius: 36, name: "Extra large" },
];

export const DEFAULT_ERASER_SIZE: EraserSize = "medium";

/** Whether a value is one of the eraser's sizes (a stored preference, a host's prop). */
export function isEraserSize(value: unknown): value is EraserSize {
  return ERASER_SIZES.some((choice) => choice.size === value);
}

/** The eraser's reach on screen, in CSS pixels. */
export function eraserRadius(size: EraserSize): number {
  return (ERASER_SIZES.find((choice) => choice.size === size) ?? ERASER_SIZES[1]!).radius;
}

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

/** Every colour on offer for a tool (the palette), the quick ones first. */
export function paletteFor(tool: DrawingTool): readonly Swatch[] {
  return tool === "highlighter" ? HIGHLIGHTER_PALETTE : PEN_PALETTE;
}

/** Every width on offer for a tool (the palette), finest first. */
export function allWidthsFor(tool: DrawingTool): readonly WidthChoice[] {
  return tool === "highlighter" ? HIGHLIGHTER_WIDTHS_ALL : PEN_WIDTHS_ALL;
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
