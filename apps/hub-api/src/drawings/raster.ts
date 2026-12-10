import { Worker } from "node:worker_threads";
import type { FreedrawElement, StoredElement } from "@ensemble/drawing";
import { zoomFor, type RenderJob, type RenderReply } from "./raster-worker.js";

// Pictures of ink made on the server (docs/stylus-drawing-build.md, D6 "Reading"): the strokes are drawn as the
// ink layer draws them and turned into a PNG by resvg, compiled to WebAssembly. No native code and no browser, so
// it runs the same in hosted hub-api and in the desktop and CLI API on PGlite. All of it (the SVG and the
// raster) runs in one worker thread with a memory cap, one picture at a time, and a picture that takes longer
// than RENDER_TIMEOUT_MS ends the worker (its WebAssembly memory goes with it): a picture never blocks the API.
// Sizes are capped: a picture is for a model to read, not an export.

/** The longest side of a picture, in pixels. */
export const PICTURE_SIDE_MAX = 2048;
/** Pixels in one picture. */
export const PICTURE_PIXELS_MAX = 2_500_000;
/** Below this zoom the ink is too spread out to read in one picture: it is not drawn. */
export const PICTURE_ZOOM_MIN = 0.05;
/** Strokes and points one picture may hold, checked before the worker is asked. */
export const PICTURE_STROKES_MAX = 1_000;
export const PICTURE_POINTS_MAX = 50_000;
/** SVG characters one picture may grow to: the worker stops building it past this. */
export const PICTURE_SVG_MAX = 4 * 1024 * 1024;
/** How long one picture may take, from when the worker is ready, before the worker is ended. */
export const RENDER_TIMEOUT_MS = 4_000;
/** How long a new worker may take to load resvg before it is given up. */
export const WORKER_START_MS = 15_000;
/** Pictures that may wait for the worker, and for how long; past either the reading says the server is busy. */
export const QUEUE_MAX = 16;
export const QUEUE_WAIT_MS = 15_000;
export const BUSY = "the server is busy drawing other pictures; ask again in a moment";
/** How many units a stroke is drawn at, before the caps: page units are roughly CSS pixels. */
const DRAW_SCALE = 2;
const WORKER_HEAP_MB = 512;
/** A worker draws this many pictures, or sits idle this long, and is ended: its WebAssembly memory never shrinks. */
const WORKER_RENDERS = 40;
const WORKER_IDLE_MS = 20_000;

export type InkPicture = { png: Uint8Array; width: number; height: number };
export type Rendered = InkPicture | { skipped: string } | null;

/** The zoom that draws a `width` × `height` box at DRAW_SCALE, shrunk to fit the side and pixel caps; no floor. */
export function pictureZoom(width: number, height: number): number {
  return zoomFor(width, height, { sideMax: PICTURE_SIDE_MAX, pixelsMax: PICTURE_PIXELS_MAX, drawScale: DRAW_SCALE });
}

/** Why these strokes are not drawn in one picture (too many strokes or points), or null. */
export function pictureProblem(strokes: readonly FreedrawElement[]): string | null {
  if (strokes.length > PICTURE_STROKES_MAX) return `more than ${PICTURE_STROKES_MAX.toLocaleString("en")} strokes`;
  let points = 0;
  for (const stroke of strokes) points += stroke.points.length;
  if (points > PICTURE_POINTS_MAX) return "too many points";
  return null;
}

const workerUrl = new URL(import.meta.url.endsWith(".ts") ? "./raster-worker.ts" : "./raster-worker.js", import.meta.url);

type Pending = { job: RenderJob; resolve: (rendered: Rendered) => void; on?: Worker; waiting?: NodeJS.Timeout };
let worker: Worker | null = null;
let renders = 0;
let idle: NodeJS.Timeout | null = null;
let current: Pending | null = null;
let timer: NodeJS.Timeout | null = null;
const queue: Pending[] = [];
let nextId = 1;
/** Workers that have loaded resvg. */
const ready = new WeakSet<Worker>();

/** The current picture's clock: `ms` from now, it is given up and the worker ended (which frees its memory). */
function startClock(ms: number, why: string): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    endWorker();
    settle({ skipped: why });
  }, ms);
  timer.unref();
}

function endWorker(): void {
  if (idle) clearTimeout(idle);
  idle = null;
  const ending = worker;
  worker = null;
  renders = 0;
  if (ending) void ending.terminate();
}

function settle(rendered: Rendered): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const done = current;
  current = null;
  // Only a picture in flight keeps the process up for the worker.
  done?.on?.unref();
  done?.resolve(rendered);
  pump();
}

function startWorker(): Worker {
  const made = new Worker(workerUrl, { resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB, maxYoungGenerationSizeMb: 32 }, stdout: true, stderr: true });
  made.stdout.resume();
  made.stderr.resume();
  made.unref();
  made.on("message", (reply: RenderReply) => {
    if (reply.ready !== undefined) {
      if (!reply.ready) {
        void made.terminate();
        return lost("could not be drawn");
      }
      ready.add(made);
      // A picture waiting for this worker's start-up gets its full drawing time from now.
      if (current?.on === made) startClock(RENDER_TIMEOUT_MS, "took too long to draw");
      return;
    }
    if (!current || reply.id !== current.job.id) return;
    if (reply.png) settle({ png: reply.png, width: reply.width!, height: reply.height! });
    else if (reply.skipped) settle({ skipped: reply.skipped });
    else if (reply.empty) settle(null);
    else settle({ skipped: "could not be drawn" });
  });
  // A worker that stops (out of memory, crashed, or ended on a timeout) settles only its own picture.
  const lost = (why: string) => {
    if (worker === made) worker = null;
    if (current?.on === made) settle({ skipped: why });
  };
  made.on("error", (error: Error & { code?: string }) => lost(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? "too much ink to draw in one picture" : "could not be drawn"));
  made.on("exit", () => lost("could not be drawn"));
  return made;
}

function pump(): void {
  if (current || !queue.length) {
    if (!current && worker && !idle) {
      idle = setTimeout(endWorker, WORKER_IDLE_MS);
      idle.unref();
    }
    return;
  }
  if (idle) clearTimeout(idle);
  idle = null;
  if (worker && renders >= WORKER_RENDERS) endWorker();
  worker ??= startWorker();
  renders += 1;
  current = queue.shift()!;
  if (current.waiting) clearTimeout(current.waiting);
  current.on = worker;
  worker.ref();
  // Ending the worker frees what it held; the next picture gets a new one. A worker still loading resvg gets its
  // own start-up time first: the picture's clock starts when it says it is ready.
  if (ready.has(worker)) startClock(RENDER_TIMEOUT_MS, "took too long to draw");
  else startClock(WORKER_START_MS, "could not be drawn");
  worker.postMessage(current.job);
}

export type PictureOptions = {
  /** `own` (default): each stroke in its own coordinates (strokes of one anchor share a frame); `stored`: free ink as stored and anchored ink at its last absolute position, for a whole page with no layout. */
  placement?: "own" | "stored";
  /** Draw every stroke in near-black, for reading: a yellow pen on white is hard to read. Default true. */
  ink?: boolean;
};

/**
 * A PNG of the freedraw strokes among `elements`, drawn in the worker; null when there are none, or `{ skipped }`
 * when they are not drawn: too many strokes or points (checked here first), an SVG past PICTURE_SVG_MAX, too
 * spread out for the size caps, past RENDER_TIMEOUT_MS, or out of the worker's memory.
 */
export async function inkPicture(elements: readonly StoredElement[], options: PictureOptions = {}): Promise<Rendered> {
  const strokes = elements.filter((element): element is FreedrawElement => !element.isDeleted && element.type === "freedraw" && "points" in element);
  if (!strokes.length) return null;
  const problem = pictureProblem(strokes);
  if (problem) return { skipped: problem };
  const job: RenderJob = {
    id: nextId++,
    strokes,
    placement: options.placement ?? "own",
    dark: options.ink ?? true,
    svgMax: PICTURE_SVG_MAX,
    sideMax: PICTURE_SIDE_MAX,
    pixelsMax: PICTURE_PIXELS_MAX,
    zoomMin: PICTURE_ZOOM_MIN,
    drawScale: DRAW_SCALE,
  };
  // A long queue answers at once rather than holding the reading; a picture that waits too long gives up.
  if (queue.length >= QUEUE_MAX) return { skipped: BUSY };
  return new Promise<Rendered>((resolve) => {
    const pending: Pending = { job, resolve };
    pending.waiting = setTimeout(() => {
      const at = queue.indexOf(pending);
      if (at < 0) return;
      queue.splice(at, 1);
      resolve({ skipped: BUSY });
    }, QUEUE_WAIT_MS);
    pending.waiting.unref();
    queue.push(pending);
    pump();
  });
}
