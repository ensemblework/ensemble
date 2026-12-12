/**
 * The pointer's look over ink on a desktop (a mouse or trackpad in Draw mode, a desktop pen hovering): what the tool
 * in hand will do, at its real size, instead of a crosshair. A generated SVG cursor, so the system draws it with no
 * lag and no layer of ours following the pointer; it is built again only when the tool, colour or size on screen
 * changes. Touch and pen-only devices (an iPad) get none: they have no pointer to show.
 *
 * - pen: a dot as wide as the line, in its colour, with a thin ring that contrasts with it and a hairline in the
 *   opposite tone outside, so it shows on a white page, a black one and a photo;
 * - highlighter: a translucent upright bar, the chisel tip, in its colour;
 * - eraser: a circle the size of what it erases;
 * - lasso: a small arrow with a dashed loop.
 */
import type { InkTool } from "./theme";

/** Browsers refuse cursor images past 128 px; a bigger dot is drawn at this size. */
const MAX_PX = 120;
const DARK = "#1e1e1e";
const LIGHT = "#ffffff";

export type CursorLook = {
  tool: InkTool;
  /** The ink colour as drawn (`displayColor`), `#rrggbb`. */
  color: string;
  /** The line's width on screen, in CSS pixels (pen and highlighter). */
  size: number;
  /** The eraser's reach on screen, in CSS pixels. */
  eraserRadius: number;
};

function luminance(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return 0;
  const value = Number.parseInt(match[1]!, 16);
  const channel = (shift: number) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/** The ring next to a colour, and the hairline outside it: light on dark ink, dark on light ink. */
export function ringsFor(color: string): { ring: string; outer: string } {
  return luminance(color) > 0.4 ? { ring: DARK, outer: LIGHT } : { ring: LIGHT, outer: DARK };
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** The cursor's SVG and hotspot, in CSS pixels. */
export function cursorImage(look: CursorLook): { svg: string; x: number; y: number } {
  const open = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  if (look.tool === "lasso") {
    const svg =
      `${open(24, 24)}<ellipse cx="15.5" cy="15" rx="6.5" ry="5" fill="none" stroke="${LIGHT}" stroke-width="3"/>` +
      `<ellipse cx="15.5" cy="15" rx="6.5" ry="5" fill="none" stroke="${DARK}" stroke-width="1.25" stroke-dasharray="2.5 2"/>` +
      `<path d="M2 2 L2 14 L5.2 10.9 L7.6 16.2 L9.6 15.3 L7.3 10.1 L11.6 10.1 Z" fill="${DARK}" stroke="${LIGHT}" stroke-width="1.1" stroke-linejoin="round"/></svg>`;
    return { svg, x: 2, y: 2 };
  }
  if (look.tool === "eraser") {
    const r = Math.min(MAX_PX / 2 - 2, Math.max(3, look.eraserRadius));
    const side = Math.ceil(2 * r + 4);
    const c = side / 2;
    const svg =
      `${open(side, side)}<circle cx="${fmt(c)}" cy="${fmt(c)}" r="${fmt(r)}" fill="${DARK}" fill-opacity="0.06" stroke="${LIGHT}" stroke-width="2.5"/>` +
      `<circle cx="${fmt(c)}" cy="${fmt(c)}" r="${fmt(r)}" fill="none" stroke="${DARK}" stroke-width="1.1"/></svg>`;
    return { svg, x: Math.round(c), y: Math.round(c) };
  }
  const { ring, outer } = ringsFor(look.color);
  if (look.tool === "highlighter") {
    const h = Math.min(MAX_PX - 4, Math.max(8, look.size));
    const w = Math.max(4, Math.round(h * 0.38));
    const side = Math.ceil(h + 6);
    const x = (side - w) / 2;
    const y = (side - h) / 2;
    const svg =
      `${open(side, side)}<rect x="${fmt(x - 1)}" y="${fmt(y - 1)}" width="${fmt(w + 2)}" height="${fmt(h + 2)}" rx="${fmt(w / 2 + 1)}" fill="none" stroke="${outer}" stroke-width="1"/>` +
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(w / 2)}" fill="${look.color}" fill-opacity="0.45" stroke="${ring}" stroke-width="1"/></svg>`;
    return { svg, x: Math.round(side / 2), y: Math.round(side / 2) };
  }
  // The pen: never smaller than 3 px across, so a fine pen still shows where it lands.
  const d = Math.min(MAX_PX - 6, Math.max(3, look.size));
  const side = Math.ceil(d + 6);
  const c = side / 2;
  const svg =
    `${open(side, side)}<circle cx="${fmt(c)}" cy="${fmt(c)}" r="${fmt(d / 2 + 1.6)}" fill="${outer}"/>` +
    `<circle cx="${fmt(c)}" cy="${fmt(c)}" r="${fmt(d / 2 + 0.9)}" fill="${ring}"/>` +
    `<circle cx="${fmt(c)}" cy="${fmt(c)}" r="${fmt(d / 2)}" fill="${look.color}"/></svg>`;
  return { svg, x: Math.round(c), y: Math.round(c) };
}

const cache = new Map<string, string>();

/** The CSS `cursor` value for a look, with a crosshair where SVG cursors are not drawn. Sizes go by half pixels. */
export function inkCursor(look: CursorLook): string {
  const size = Math.round(look.size * 2) / 2;
  const key = `${look.tool}|${look.color}|${size}|${look.eraserRadius}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { svg, x, y } = cursorImage({ ...look, size });
  const value = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, crosshair`;
  if (cache.size > 64) cache.clear();
  cache.set(key, value);
  return value;
}

/**
 * Whether a pointer of this type gets an ink cursor: a mouse or trackpad while it draws (Draw mode), or a pen
 * hovering on a desktop (the primary pointer hovers and is fine). Never a finger, never an iPad's Pencil.
 */
export function wantsCursor(pointerType: string, mode: "pen" | "draw" | "off", penDraws: boolean, desktop: boolean): boolean {
  if (pointerType === "mouse") return mode === "draw";
  if (pointerType === "pen") return desktop && penDraws;
  return false;
}
