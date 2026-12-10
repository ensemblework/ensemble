import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { inkToSvg, type FreedrawElement, type StoredElement, type StrokePlace } from "@ensemble/drawing";

// Pictures of ink made on the server (docs/stylus-drawing-build.md, D6 "Reading"): `inkToSvg` draws the strokes as
// the ink layer does, and resvg, compiled to WebAssembly, turns the SVG into a PNG. No native code and no browser,
// so it runs the same in hosted hub-api and in the desktop and CLI API on PGlite. Sizes are capped: a picture is
// for a model to read, not an export.

/** The longest side of a picture, in pixels. */
export const PICTURE_SIDE_MAX = 2048;
/** Pixels in one picture. */
export const PICTURE_PIXELS_MAX = 2_500_000;
/** Below this zoom the ink is too spread out to read in one picture: it is not drawn. */
export const PICTURE_ZOOM_MIN = 0.05;
/** Strokes, points and SVG characters one picture may hold, checked before resvg runs. */
export const PICTURE_STROKES_MAX = 2_000;
export const PICTURE_POINTS_MAX = 200_000;
export const PICTURE_SVG_MAX = 8 * 1024 * 1024;
/** How many pixels a unit of ink is drawn at, before the caps: page units are roughly CSS pixels. */
const DRAW_SCALE = 2;

type Resvg = typeof import("@resvg/resvg-wasm");
let loading: Promise<Resvg> | null = null;

/** resvg's WebAssembly, loaded once per process. A failed load is tried again next time. */
function resvg(): Promise<Resvg> {
  loading ??= (async () => {
    const module = await import("@resvg/resvg-wasm");
    const wasm = await readFile(createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm"));
    await module.initWasm(wasm);
    return module;
  })().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

export type InkPicture = { png: Uint8Array; width: number; height: number };

/**
 * The zoom that draws a `width` × `height` box at DRAW_SCALE, shrunk to fit the side and pixel caps. There is no
 * floor: a box too big for the caps gets a zoom below PICTURE_ZOOM_MIN, and the picture is not drawn.
 */
export function pictureZoom(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  const side = PICTURE_SIDE_MAX / Math.max(width, height);
  const area = Math.sqrt(PICTURE_PIXELS_MAX / (width * height));
  return Math.min(DRAW_SCALE, side, area);
}

/** A PNG of an SVG at `zoom`, on white. */
export async function svgToPng(svg: string, zoom: number): Promise<InkPicture> {
  const { Resvg } = await resvg();
  const renderer = new Resvg(svg, { fitTo: { mode: "zoom", value: zoom }, background: "#ffffff", font: { loadSystemFonts: false } });
  try {
    const image = renderer.render();
    try {
      return { png: image.asPng(), width: image.width, height: image.height };
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}

export type PictureOptions = {
  /**
   * Where each stroke sits. Default: in its own coordinates (strokes of one anchor share a frame). `stored`:
   * free ink as stored and anchored ink at its last absolute position, for a whole page with no layout.
   */
  placement?: ((element: FreedrawElement) => StrokePlace | null) | "stored";
  /** Draw every stroke in near-black, for reading: a yellow pen on white is hard to read. Default true. */
  ink?: boolean;
};

const OWN_PLACE = (element: FreedrawElement): StrokePlace => ({ x: element.x, y: element.y, scaleX: 1, scaleY: 1 });

/** Why these strokes are not drawn in one picture (too many, or too spread out), or null. */
export function pictureProblem(strokes: readonly FreedrawElement[]): string | null {
  if (strokes.length > PICTURE_STROKES_MAX) return `more than ${PICTURE_STROKES_MAX.toLocaleString("en")} strokes`;
  let points = 0;
  for (const stroke of strokes) points += stroke.points.length;
  if (points > PICTURE_POINTS_MAX) return "too many points to draw";
  return null;
}

/**
 * A PNG of the freedraw strokes among `elements`; null when there are none, or `{ skipped }` when they are not
 * drawn: too many strokes or points, too spread out for the size caps, or an SVG past PICTURE_SVG_MAX. Every
 * cap is checked before resvg runs, so one stroke with two far-apart points cannot make a huge picture.
 */
export async function inkPicture(elements: readonly StoredElement[], options: PictureOptions = {}): Promise<InkPicture | { skipped: string } | null> {
  const strokes = elements.filter((element): element is FreedrawElement => !element.isDeleted && element.type === "freedraw" && "points" in element);
  if (!strokes.length) return null;
  const problem = pictureProblem(strokes);
  if (problem) return { skipped: problem };
  const dark = options.ink ?? true;
  const { svg, bounds } = inkToSvg(strokes, {
    ...(options.placement === "stored" ? {} : { placement: options.placement ?? OWN_PLACE }),
    padding: 12,
    background: "#ffffff",
    ...(dark ? { color: () => "#1e1e1e" } : {}),
  });
  if (!bounds) return null;
  if (svg.length > PICTURE_SVG_MAX) return { skipped: "too much ink to draw" };
  const zoom = pictureZoom(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  if (zoom < PICTURE_ZOOM_MIN) return { skipped: "too spread out to read" };
  return svgToPng(svg, zoom);
}
