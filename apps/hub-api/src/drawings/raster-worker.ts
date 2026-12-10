import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";
import { frameBounds, placeStroke, strokeSvgPath, strokeTransform, type FreedrawElement, type StrokePlace } from "@ensemble/drawing";

// The raster worker (drawings/raster.ts): builds the SVG of a picture's strokes and draws it with resvg's
// WebAssembly, off the API's main thread, in a worker with a memory cap that the caller ends on a timeout. The
// SVG is built stroke by stroke and given up once it passes its size cap, so a sharp zigzag cannot run the outline
// work past it; the zoom and pixel caps are applied before resvg draws anything.

export type RenderJob = {
  id: number;
  strokes: FreedrawElement[];
  /** `own`: each stroke in its own coordinates (one anchor's strokes share a frame); `stored`: as `inkToSvg` places them with no layout. */
  placement: "own" | "stored";
  /** Every stroke near-black, for reading. */
  dark: boolean;
  svgMax: number;
  sideMax: number;
  pixelsMax: number;
  zoomMin: number;
  drawScale: number;
};
/** A picture's answer; `ready` (id 0) says the worker has loaded resvg and its clock may start. */
export type RenderReply = { id: number; png?: Uint8Array; width?: number; height?: number; skipped?: string; empty?: true; error?: string; ready?: boolean };

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;
const round = (n: number) => String(Math.round(n * 100) / 100);

type Resvg = typeof import("@resvg/resvg-wasm");
let loading: Promise<Resvg> | null = null;
function resvg(): Promise<Resvg> {
  loading ??= (async () => {
    const module = await import("@resvg/resvg-wasm");
    const wasm = await readFile(createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm"));
    await module.initWasm(wasm);
    return module;
  })();
  return loading;
}

/** The zoom that draws a `width` × `height` box at `drawScale`, shrunk to fit the side and pixel caps (no floor). */
export function zoomFor(width: number, height: number, job: Pick<RenderJob, "sideMax" | "pixelsMax" | "drawScale">): number {
  if (!(width > 0) || !(height > 0)) return 1;
  return Math.min(job.drawScale, job.sideMax / Math.max(width, height), Math.sqrt(job.pixelsMax / (width * height)));
}

/** The SVG of the strokes, or why it is not drawn. Stops as soon as the paths pass `svgMax` characters. */
export function boundedSvg(job: RenderJob): { svg: string; width: number; height: number } | { skipped: string } | null {
  const paths: string[] = [];
  let chars = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of job.strokes) {
    const place: StrokePlace | null = job.placement === "stored" ? placeStroke(stroke, () => null) : { x: stroke.x, y: stroke.y, scaleX: 1, scaleY: 1 };
    if (!place) continue;
    const d = strokeSvgPath(stroke);
    chars += d.length + 120;
    if (chars > job.svgMax) return { skipped: "too much ink to draw in one picture" };
    const box = frameBounds(stroke, place);
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
    const color = job.dark ? "#1e1e1e" : SAFE_COLOR.test(stroke.strokeColor) ? stroke.strokeColor : "#1e1e1e";
    const opacity = Number.isFinite(stroke.opacity) && stroke.opacity < 100 ? ` fill-opacity="${round(Math.max(0, stroke.opacity) / 100)}"` : "";
    const transform = strokeTransform(stroke, { x: Number(round(place.x)), y: Number(round(place.y)), scaleX: Number(round(place.scaleX)), scaleY: Number(round(place.scaleY)) });
    paths.push(`<path d="${d}" transform="${transform}" fill="${color}"${opacity}/>`);
  }
  if (!paths.length) return null;
  const pad = 12;
  const x = minX - pad;
  const y = minY - pad;
  const width = maxX - minX + pad * 2;
  const height = maxY - minY + pad * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${round(x)} ${round(y)} ${round(width)} ${round(height)}" width="${round(width)}" height="${round(height)}"><rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}" fill="#ffffff"/>${paths.join("")}</svg>`;
  return { svg, width, height };
}

async function render(job: RenderJob): Promise<RenderReply> {
  const built = boundedSvg(job);
  if (!built) return { id: job.id, empty: true };
  if ("skipped" in built) return { id: job.id, skipped: built.skipped };
  const zoom = zoomFor(built.width, built.height, job);
  if (zoom < job.zoomMin) return { id: job.id, skipped: "too spread out to read" };
  const { Resvg } = await resvg();
  const renderer = new Resvg(built.svg, { fitTo: { mode: "zoom", value: zoom }, background: "#ffffff", font: { loadSystemFonts: false } });
  try {
    const image = renderer.render();
    try {
      return { id: job.id, png: image.asPng(), width: image.width, height: image.height };
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}

// Loading resvg's WebAssembly is the worker's start-up, not a picture's time: the parent starts a picture's clock on this.
if (parentPort) {
  void resvg().then(
    () => parentPort!.postMessage({ id: 0, ready: true } satisfies RenderReply),
    (error: unknown) => parentPort!.postMessage({ id: 0, ready: false, error: error instanceof Error ? error.message.slice(0, 200) : "resvg did not load" } satisfies RenderReply),
  );
}

parentPort?.on("message", (job: RenderJob) => {
  void render(job).then(
    (reply) => parentPort!.postMessage(reply, reply.png ? [reply.png.buffer as ArrayBuffer] : []),
    (error: unknown) => parentPort!.postMessage({ id: job.id, error: error instanceof Error ? error.message.slice(0, 200) : "the picture could not be drawn" } satisfies RenderReply),
  );
});
