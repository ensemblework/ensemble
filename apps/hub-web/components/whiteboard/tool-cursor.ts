// The whiteboard's pointer on a desktop (a mouse or trackpad): the pen shows a dot as wide as the line it draws,
// in its colour, and the erasers show the circle they erase with, instead of Excalidraw's crosshair and small
// eraser dot. Built from the canvas's state (excalidraw-canvas.tsx sets it as a CSS variable; whiteboard.css
// applies it only where the pointer is fine and hovers, so touch screens keep Excalidraw's own behaviour).

import { darkInk } from "@ensemble/drawing";
import { PIXEL_ERASER, PIXEL_ERASER_RADIUS } from "./pixel-eraser";

export type CursorTool = { type: string; customType?: string | null };

export type CursorInput = {
  tool: CursorTool;
  strokeColor: string;
  strokeWidth: number;
  zoom: number;
  theme: "light" | "dark";
};

/**
 * Excalidraw draws a freedraw line `strokeWidth × 4.25` as perfect-freehand's size with a sine easing, so at
 * middle pressure the line is about six times `strokeWidth` wide on screen at 100%.
 */
export const FREEDRAW_WIDTH_PER_STROKE = 4.25 * Math.SQRT2;

/** Browsers ignore cursor pictures past 128 px; the dot stays well inside that, and big enough to see. */
const DOT_MIN = 4;
const DOT_MAX = 72;
/** The object eraser's circle, on screen: about the reach of Excalidraw's eraser trail. */
export const OBJECT_ERASER_RADIUS = 7;

const svgCursor = (size: number, body: string, hotspot = size / 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`)}") ${Math.round(hotspot)} ${Math.round(hotspot)}, crosshair`;

/** A colour as the canvas shows it: Excalidraw draws the dark theme through an inverting filter. */
function shown(color: string, theme: "light" | "dark"): string {
  if (!/^#[0-9a-fA-F]{3,8}$/.test(color)) return color === "transparent" ? "none" : color;
  return theme === "dark" ? darkInk(color) : color;
}

/** The halo that keeps a light dot visible on a light board and a dark one on a dark board. */
const halo = (theme: "light" | "dark") => (theme === "dark" ? "rgba(255,255,255,0.55)" : "rgba(0,0,0,0.38)");
const edge = (theme: "light" | "dark") => (theme === "dark" ? "#e8e8e8" : "#1b1b1f");

/** The dot's diameter on screen for a line `strokeWidth` wide at this zoom. */
export function dotSize(strokeWidth: number, zoom: number): number {
  const width = (Number.isFinite(strokeWidth) && strokeWidth > 0 ? strokeWidth : 1) * FREEDRAW_WIDTH_PER_STROKE * (zoom > 0 ? zoom : 1);
  return Math.min(DOT_MAX, Math.max(DOT_MIN, width));
}

/** A circle outline of `radius` CSS pixels, its centre the hotspot; `fill` shades what it covers. */
function ring(radius: number, theme: "light" | "dark", fill: boolean): string {
  const size = Math.ceil(radius * 2 + 6);
  const c = size / 2;
  const inside = fill ? (theme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)") : "none";
  return svgCursor(
    size,
    `<circle cx="${c}" cy="${c}" r="${radius + 0.75}" fill="none" stroke="${theme === "dark" ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.85)"}" stroke-width="1.5"/>` +
      `<circle cx="${c}" cy="${c}" r="${radius}" fill="${inside}" stroke="${edge(theme)}" stroke-width="1.25"/>`,
    c,
  );
}

/**
 * The CSS `cursor` for the tool in hand, or null to leave Excalidraw's own (every other tool, and the selection
 * and hand tools, whose pointers say what a press will do).
 */
export function toolCursor(input: CursorInput): string | null {
  const { tool, theme } = input;
  if (tool.type === "freedraw") {
    const diameter = dotSize(input.strokeWidth, input.zoom);
    const size = Math.ceil(diameter + 6);
    const c = size / 2;
    const color = shown(input.strokeColor, theme);
    const r = Math.round((diameter / 2) * 100) / 100;
    return svgCursor(
      size,
      `<circle cx="${c}" cy="${c}" r="${r + 0.75}" fill="none" stroke="${halo(theme)}" stroke-width="1"/>` + `<circle cx="${c}" cy="${c}" r="${r}" fill="${color}"/>`,
      c,
    );
  }
  if (tool.type === "eraser") return ring(OBJECT_ERASER_RADIUS, theme, false);
  if (tool.type === "custom" && tool.customType === PIXEL_ERASER) return ring(PIXEL_ERASER_RADIUS, theme, true);
  return null;
}
