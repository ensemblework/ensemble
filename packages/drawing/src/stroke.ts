import { getStroke, type StrokeOptions } from "perfect-freehand";

import { type AnchorFrame, type AnchorFrames, type PlaceCopy, type Placement, framesOf, placeElement } from "./anchor.js";
import type { Anchor, FreedrawElement, StoredElement } from "./types.js";

/**
 * Freedraw stroke geometry for the ink layer, the server's pictures, and exports. The outline is the same as
 * Excalidraw 0.18.1's `getFreeDrawSvgPath` (renderer/renderElement), so one element looks identical in the
 * ink layer and in Excalidraw. Pure: no DOM, no React.
 *
 * Excalidraw passes `perfect-freehand@1.2.0`:
 *   size = strokeWidth * 4.25, thinning 0.6, smoothing 0.5, streamline 0.5,
 *   easing = easeOutSine, simulatePressure = element.simulatePressure, last = !!element.lastCommittedPoint
 * and joins the outline into quadratic curves with two-decimal coordinates.
 */

export type StrokeInput = {
  points: readonly (readonly [number, number])[];
  pressures: readonly number[];
  simulatePressure: boolean;
  strokeWidth: number;
  lastCommittedPoint?: readonly [number, number] | null;
};

export const SIZE_PER_STROKE_WIDTH = 4.25;
export const THINNING = 0.6;
const easeOutSine = (t: number) => Math.sin((t * Math.PI) / 2);

export function strokeOptions(stroke: Pick<StrokeInput, "strokeWidth" | "simulatePressure" | "lastCommittedPoint">, last = !!stroke.lastCommittedPoint): StrokeOptions {
  return {
    simulatePressure: stroke.simulatePressure,
    size: stroke.strokeWidth * SIZE_PER_STROKE_WIDTH,
    thinning: THINNING,
    smoothing: 0.5,
    streamline: 0.5,
    easing: easeOutSine,
    last,
  };
}

/** Excalidraw's input points: pressures ride along unless pressure is simulated; an empty stroke is one dot. */
export function strokeInputPoints(stroke: Pick<StrokeInput, "points" | "pressures" | "simulatePressure">): number[][] {
  if (stroke.simulatePressure) return stroke.points.map(([x, y]) => [x, y]);
  if (!stroke.points.length) return [[0, 0, 0.5]];
  return stroke.points.map(([x, y], i) => [x, y, stroke.pressures[i] as number]);
}

export function strokeOutline(stroke: StrokeInput, last?: boolean): number[][] {
  return getStroke(strokeInputPoints(stroke), strokeOptions(stroke, last));
}

/**
 * Excalidraw formats with `.join(" ").replace(/(\s?[A-Z]?,?-?[0-9]*\.[0-9]{0,2})(([0-9]|e|-)*)/g, "$1")`:
 * every number written with a decimal point is cut (not rounded) to two decimals, and any further digits or
 * exponent are dropped. This does the same per number, without building and rescanning a long string.
 */
function cut(n: number): string {
  const s = String(n);
  const dot = s.indexOf(".");
  if (dot < 0) return s;
  let end = dot + 1;
  const stop = Math.min(s.length, dot + 3);
  while (end < stop) {
    const c = s.charCodeAt(end);
    if (c < 48 || c > 57) break;
    end += 1;
  }
  return s.slice(0, end);
}

/** Excalidraw's `getSvgPathFromStroke`: quadratic curves through outline midpoints, two decimals. */
export function svgPathFromOutline(points: number[][]): string {
  if (!points.length) return "";
  const first = points[0]!;
  const start = `${cut(first[0]!)},${cut(first[1]!)}`;
  // Joined from parts, not built with `+=`: V8 keeps a string built piece by piece as a rope of the pieces until
  // something flattens it, about 10 bytes a character against 1, and the path caches keep thousands of these.
  const parts = [`M ${start} Q`];
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i]!;
    const next = i === points.length - 1 ? first : points[i + 1]!;
    parts.push(`${cut(point[0]!)},${cut(point[1]!)} ${cut((point[0]! + next[0]!) / 2)},${cut((point[1]! + next[1]!) / 2)}`);
  }
  parts.push(`L ${start} Z`);
  return parts.join(" ");
}

/** The element's path in its own coordinates (relative to its `x`/`y`), exactly as Excalidraw draws it. */
export function strokeSvgPath(stroke: StrokeInput, last?: boolean): string {
  return svgPathFromOutline(strokeOutline(stroke, last));
}

/** The widest a stroke can be on either side of its centre line, in its own units. */
export function strokeRadius(strokeWidth: number): number {
  return strokeWidth * SIZE_PER_STROKE_WIDTH * easeOutSine(0.5 + THINNING * 0.5);
}

/** A box as its edges, in one coordinate space. */
export type Extent = { minX: number; minY: number; maxX: number; maxY: number };

/** Bounds of the centre line in the element's own coordinates (Excalidraw's `getBoundsFromPoints`). */
export function pointsBounds(points: readonly (readonly [number, number])[]): Extent {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (minX === Infinity) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/**
 * How near two strokes' boxes come to be one piece of handwriting (build doc D6, "stroke groups"): most of a
 * typical stroke's height (0.8 of the middle one of `heights`), at least 12 units. The reader groups by it, and a
 * page keeps a stroke written within it of a note on that note's line.
 */
export function strokeGroupGap(heights: readonly number[]): number {
  const sorted = [...heights].sort((a, b) => a - b);
  return Math.max(12, 0.8 * (sorted[Math.floor(sorted.length / 2)] ?? 0));
}

/** Where a stroke is drawn: its origin and scale in the host's coordinates (a `Placement` from `placeStroke`). */
export type StrokePlace = Pick<Placement, "x" | "y" | "scaleX" | "scaleY" | "copies">;

function centre(points: readonly (readonly [number, number])[]): [number, number] {
  const box = pointsBounds(points);
  return [(box.maxX + box.minX) / 2, (box.maxY + box.minY) / 2];
}

/**
 * The SVG transform for a freedraw element: to its origin (`place`, or its own `x`/`y`), scaled, then rotated
 * about the centre of its points' box as Excalidraw's SVG export does.
 */
export function strokeTransform(element: { x: number; y: number; angle: number; points: readonly (readonly [number, number])[] }, place?: StrokePlace): string {
  const x = place ? place.x : element.x;
  const y = place ? place.y : element.y;
  let transform = `translate(${x} ${y})`;
  if (place && (place.scaleX !== 1 || place.scaleY !== 1)) transform += ` scale(${place.scaleX} ${place.scaleY})`;
  const degree = (180 * element.angle) / Math.PI;
  if (degree) {
    const [cx, cy] = centre(element.points);
    transform += ` rotate(${degree} ${cx} ${cy})`;
  }
  return transform;
}

export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  let t = length ? ((px - ax) * dx + (py - ay) * dy) / length : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

/** True when a circle (centre and radius in the same units as `points`) touches the stroke's centre line. */
export function polylineWithin(points: readonly (readonly [number, number])[], cx: number, cy: number, radius: number): boolean {
  if (points.length === 1) return Math.hypot(points[0]![0] - cx, points[0]![1] - cy) <= radius;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (distanceToSegment(cx, cy, a[0], a[1], b[0], b[1]) <= radius) return true;
  }
  return false;
}

// ---------------------------------------------------------------- placement

/**
 * `placeElement` for strokes: a mark on words that is a closed loop (a circle or box around them) keeps its
 * proportions, taking the smaller of the two scales and centred in the words' box; an underline, a
 * strike-through, or a highlight stretches with the words. Lost ink is placed at its last absolute position.
 */
export function placeStroke(element: FreedrawElement, frameFor: (anchor: Anchor) => AnchorFrames | null | undefined): Placement {
  const placement = placeElement(element, frameFor);
  const anchor = element.customData?.ensemble?.anchor;
  if (placement.state !== "anchored" || anchor?.kind !== "text" || markFit(element) !== "keep") return placement;
  const frames = framesOf(frameFor(anchor));
  // Each copy of a loop keeps its proportions in its own line's box.
  const keep = (frame: AnchorFrame, place: PlaceCopy): PlaceCopy => {
    if (place.scaleX === place.scaleY) return place;
    const scale = Math.min(place.scaleX, place.scaleY);
    const w = frame.w ?? anchor.w;
    const h = frame.h ?? anchor.h;
    return { scaleX: scale, scaleY: scale, x: frame.x + (w - anchor.w * scale) / 2 + element.x * scale, y: frame.y + (h - anchor.h * scale) / 2 + element.y * scale };
  };
  const places = [placement, ...(placement.copies ?? [])];
  if (!frames.length || frames.length !== places.length) return placement;
  const [first, ...rest] = frames.map((frame, index) => keep(frame, places[index]!));
  return { ...first!, state: placement.state, ...(rest.length ? { copies: rest } : {}) };
}

function sameCopy(a: PlaceCopy, b: PlaceCopy): boolean {
  return a.x === b.x && a.y === b.y && a.scaleX === b.scaleX && a.scaleY === b.scaleY;
}

export function samePlace(a: StrokePlace | null | undefined, b: StrokePlace | null | undefined): boolean {
  if (!a || !b) return a === b;
  const copiesA = a.copies ?? [];
  const copiesB = b.copies ?? [];
  return sameCopy(a, b) && copiesA.length === copiesB.length && copiesA.every((copy, index) => sameCopy(copy, copiesB[index]!));
}

/** Every copy of a placement, the first first: one for most strokes, one per line for a mark whose words wrap. */
export function placeCopies(place: StrokePlace): readonly PlaceCopy[] {
  return place.copies?.length ? [place, ...place.copies] : [place];
}

/** The stroke's centre line at each of its copies (`framePoints` per copy): the eraser and lasso test them all. */
export function framePolylines(element: Pick<FreedrawElement, "x" | "y" | "angle" | "points">, place: StrokePlace): Array<Array<[number, number]>> {
  return placeCopies(place).map((copy) => framePoints(element, copy));
}

/** The stroke's centre line in the host's coordinates: rotated, scaled, and moved to `place`. */
export function framePoints(element: Pick<FreedrawElement, "x" | "y" | "angle" | "points">, place?: StrokePlace): Array<[number, number]> {
  const origin = place ?? { x: element.x, y: element.y, scaleX: 1, scaleY: 1 };
  const [cx, cy] = centre(element.points);
  const cos = Math.cos(element.angle);
  const sin = Math.sin(element.angle);
  const rotated = element.angle !== 0;
  return element.points.map(([px, py]) => {
    let x = px;
    let y = py;
    if (rotated) {
      const dx = px - cx;
      const dy = py - cy;
      x = cx + dx * cos - dy * sin;
      y = cy + dx * sin + dy * cos;
    }
    return [origin.x + x * origin.scaleX, origin.y + y * origin.scaleY];
  });
}

/** Box of the inked area in the host's coordinates (all its copies), padded by the widest the stroke can draw. */
export function frameBounds(element: Pick<FreedrawElement, "x" | "y" | "angle" | "points" | "strokeWidth">, place?: StrokePlace): Extent {
  const copies = place ? placeCopies(place) : [undefined];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const copy of copies) {
    const box = pointsBounds(framePoints(element, copy));
    const pad = strokeRadius(element.strokeWidth) * Math.max(Math.abs(copy?.scaleX ?? 1), Math.abs(copy?.scaleY ?? 1));
    minX = Math.min(minX, box.minX - pad);
    minY = Math.min(minY, box.minY - pad);
    maxX = Math.max(maxX, box.maxX + pad);
    maxY = Math.max(maxY, box.maxY + pad);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * The stroke with its points and width scaled, so that drawn at scale 1 it looks as it did on screen.
 * Moving or re-anchoring ink starts from this, then `anchorElement` or `freeElement` records the new
 * position. The width takes the geometric mean of the two scales, so an uneven stretch keeps its weight.
 */
export function rescaleStroke<T extends FreedrawElement>(element: T, scaleX: number, scaleY: number): T {
  if (scaleX === 1 && scaleY === 1) return element;
  return {
    ...element,
    points: element.points.map(([x, y]) => [x * scaleX, y * scaleY] as const),
    width: element.width * Math.abs(scaleX),
    height: element.height * Math.abs(scaleY),
    strokeWidth: element.strokeWidth * Math.sqrt(Math.abs(scaleX * scaleY)),
  };
}

// ---------------------------------------------------------------- classifyStroke

type XY = { x: number; y: number };

/** A typed word's box in frame units. `line` groups words on one visual line when the host knows it. */
export type WordBox = { x: number; y: number; w: number; h: number; line?: number };

export type StrokeClass =
  /** A mark on typed words: `words` are indices into the boxes the host passed. */
  | { kind: "mark"; shape: "loop" | "line" | "highlight"; words: number[] }
  /** Handwriting, an arrow, a drawing: anchored to its block, not to words. */
  | { kind: "ink" };

function boxOf(points: readonly XY[]): Extent {
  return pointsBounds(points.map((p) => [p.x, p.y] as const));
}

function pathLength(points: readonly XY[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  return length;
}

function inside(x: number, y: number, polygon: readonly XY[]): boolean {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}

/** A closed loop: the ends meet, or the pen ran past its start (a circle drawn with an overshoot). */
function isClosed(points: readonly XY[], size: number): boolean {
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (Math.hypot(last.x - first.x, last.y - first.y) <= 0.35 * size) return true;
  for (let i = Math.floor(points.length * 0.6); i < points.length; i += 1) {
    if (Math.hypot(points[i]!.x - first.x, points[i]!.y - first.y) <= 0.2 * size) return true;
  }
  return false;
}

/** Groups words into visual lines: the host's `line`, else words whose boxes share most of their height. */
function lineOf(words: readonly WordBox[]): number[] {
  if (words.every((word) => word.line !== undefined)) return words.map((word) => word.line!);
  const lines: number[] = [];
  const centres: number[] = [];
  words.forEach((word, i) => {
    const cy = word.y + word.h / 2;
    let found = centres.findIndex((c) => Math.abs(c - cy) <= word.h * 0.5);
    if (found < 0) {
      found = centres.length;
      centres.push(cy);
    }
    lines[i] = found;
  });
  return lines;
}

/**
 * The stroke's shape without looking at any words: a closed `loop` (a circle or box), a nearly straight
 * mostly horizontal `line` (an underline or strike-through), or `other` (writing, arrows, drawings). Hosts
 * without word boxes (a diagram) can choose an anchor from this alone.
 */
export function strokeShape(points: readonly XY[]): "loop" | "line" | "other" {
  if (points.length < 2) return "other";
  const box = boxOf(points);
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const size = Math.max(width, height);
  if (points.length >= 8 && size >= 8 && isClosed(points, size)) return "loop";
  if (width >= 8 && height <= 0.2 * width + 2 && pathLength(points) <= 1.3 * width) return "line";
  return "other";
}

/**
 * Decides whether a finished stroke marks typed words (build doc D1, "Which strokes are marks"): a closed
 * loop around words, a mostly horizontal line along or through one line of words, or any highlighter stroke
 * over words. Handwriting over text, arrows, and everything else is `ink` and gets a block anchor.
 */
export function classifyStroke(stroke: { points: readonly XY[]; highlighter: boolean }, words: readonly WordBox[]): StrokeClass {
  const points = stroke.points;
  if (points.length < 2 || !words.length) return { kind: "ink" };
  const box = boxOf(points);
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;

  if (stroke.highlighter) {
    const hit: number[] = [];
    words.forEach((word, i) => {
      const cy = word.y + word.h / 2;
      if (points.some((p) => p.x >= word.x && p.x <= word.x + word.w && Math.abs(p.y - cy) <= word.h * 0.75)) hit.push(i);
    });
    return hit.length ? { kind: "mark", shape: "highlight", words: hit } : { kind: "ink" };
  }

  const shape = strokeShape(points);
  if (shape === "loop") {
    const enclosed: number[] = [];
    words.forEach((word, i) => {
      if (inside(word.x + word.w / 2, word.y + word.h / 2, points)) enclosed.push(i);
    });
    if (enclosed.length) {
      const marked = boxOf(enclosed.flatMap((i) => [{ x: words[i]!.x, y: words[i]!.y }, { x: words[i]!.x + words[i]!.w, y: words[i]!.y + words[i]!.h }]));
      // A small loop (a handwritten "o") over a word is writing, not a circle around it.
      if (width >= 0.6 * (marked.maxX - marked.minX) && height >= 0.6 * (marked.maxY - marked.minY)) return { kind: "mark", shape: "loop", words: enclosed };
    }
    return { kind: "ink" };
  }

  // Mostly horizontal and nearly straight: an arrow's head or a slanted line is drawing, not an underline.
  if (shape === "line") {
    const meanY = points.reduce((sum, p) => sum + p.y, 0) / points.length;
    const lines = lineOf(words);
    const near = words
      .map((word, i) => ({ word, i }))
      .filter(({ word }) => {
        const overlap = Math.min(box.maxX, word.x + word.w) - Math.max(box.minX, word.x);
        return overlap >= 0.5 * word.w && meanY >= word.y + 0.2 * word.h && meanY <= word.y + 1.6 * word.h;
      });
    if (!near.length) return { kind: "ink" };
    // One line of words: the line whose words sit nearest the stroke.
    const best = near.reduce((a, b) => (Math.abs(b.word.y + b.word.h * 0.75 - meanY) < Math.abs(a.word.y + a.word.h * 0.75 - meanY) ? b : a));
    const line = lines[best.i];
    return { kind: "mark", shape: "line", words: near.filter(({ i }) => lines[i] === line).map(({ i }) => i) };
  }
  return { kind: "ink" };
}

/**
 * How a `text` mark follows its words when they move or reflow: a loop keeps its proportions, an
 * underline, strike-through, or highlight stretches with the words.
 */
export function markFit(element: Pick<FreedrawElement, "points" | "customData">): "keep" | "stretch" {
  if (element.customData?.ensemble?.role === "highlighter") return "stretch";
  const points = element.points.map(([x, y]) => ({ x, y }));
  const box = boxOf(points);
  const size = Math.max(box.maxX - box.minX, box.maxY - box.minY);
  return points.length >= 8 && size >= 8 && isClosed(points, size) ? "keep" : "stretch";
}

// ---------------------------------------------------------------- inkToSvg

export type InkSvgOptions = {
  /**
   * Where each stroke sits, or null to leave it out. Default: `frameFor` when given, otherwise free ink as
   * stored and anchored ink at its last absolute position (`at`), for a server with no layout.
   */
  placement?: (element: FreedrawElement) => StrokePlace | null;
  /**
   * Where each anchor is now (a diagram's node boxes, say): anchored ink is placed on it with `placeStroke`,
   * and ink whose anchor is gone is left out, as the ink layer hides it.
   */
  frameFor?: (anchor: Anchor) => AnchorFrames | null | undefined;
  /** Space around the strokes, in the strokes' units. Default 8. */
  padding?: number;
  /** Shown colour for a stroke colour (a dark theme maps it). Default: the stored colour. */
  color?: (color: string, element: FreedrawElement) => string;
  /** A background fill, or none. */
  background?: string;
  /** Each stroke's path data, for a caller that caches it (a server keys it by id and version). Default `strokeSvgPath`. */
  path?: (element: FreedrawElement) => string;
};

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;

function safeColor(color: string): string {
  return SAFE_COLOR.test(color) ? color : "#1e1e1e";
}

function round(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * An SVG document of the freedraw strokes among `elements` (other types and tombstones are skipped), drawn
 * exactly as the ink layer and Excalidraw draw them. Plain strings: hub-api uses it for server pictures
 * (transcription, snapshots) and diagram exports.
 */
export function inkToSvg(elements: readonly StoredElement[], options: InkSvgOptions = {}): { svg: string; markup: string; bounds: Extent | null } {
  const padding = options.padding ?? 8;
  const paths: string[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const element of elements) {
    if (element.isDeleted || element.type !== "freedraw" || !("points" in element)) continue;
    const place = options.placement ? options.placement(element) : framed(element, options.frameFor);
    if (!place) continue;
    const box = frameBounds(element, place);
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
    const color = safeColor(options.color ? options.color(element.strokeColor, element) : element.strokeColor);
    const opacity = Number.isFinite(element.opacity) && element.opacity < 100 ? ` fill-opacity="${round(Math.max(0, element.opacity) / 100)}"` : "";
    const d = options.path ? options.path(element) : strokeSvgPath(element);
    for (const copy of placeCopies(place)) {
      const transform = strokeTransform(element, { x: Number(round(copy.x)), y: Number(round(copy.y)), scaleX: Number(round(copy.scaleX)), scaleY: Number(round(copy.scaleY)) });
      paths.push(`<path d="${d}" transform="${transform}" fill="${color}"${opacity}/>`);
    }
  }
  if (!paths.length) return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"/>', markup: "", bounds: null };
  const bounds = { minX: minX - padding, minY: minY - padding, maxX: maxX + padding, maxY: maxY + padding };
  const w = bounds.maxX - bounds.minX;
  const h = bounds.maxY - bounds.minY;
  const background = options.background ? `<rect x="${round(bounds.minX)}" y="${round(bounds.minY)}" width="${round(w)}" height="${round(h)}" fill="${safeColor(options.background)}"/>` : "";
  const markup = paths.join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${round(bounds.minX)} ${round(bounds.minY)} ${round(w)} ${round(h)}" width="${round(w)}" height="${round(h)}">${background}${markup}</svg>`;
  return { svg, markup, bounds };
}

/**
 * A diagram's ink for its picture (`renderDiagramSvg`'s overlay): ink on a node is placed and scaled on the
 * node's box as drawn, ink on a node that is gone is left out, and pens take the theme's colour.
 */
export function inkOnNodes(
  elements: readonly StoredElement[],
  boxes: Readonly<Record<string, AnchorFrame>>,
  theme: "light" | "dark",
  options: Pick<InkSvgOptions, "path"> = {},
): { markup: string; bounds: Extent | null } {
  const { markup, bounds } = inkToSvg(elements, {
    // Own keys only: an id such as `constructor` is not a block.
    frameFor: (anchor) => (anchor.kind === "node" && Object.hasOwn(boxes, anchor.id) ? boxes[anchor.id] : null),
    color: (_color, element) => inkColor(element, theme),
    path: options.path,
  });
  return { markup, bounds };
}

function framed(element: FreedrawElement, frameFor: InkSvgOptions["frameFor"]): StrokePlace | null {
  const place = placeStroke(element, frameFor ?? (() => null));
  return frameFor && place.state === "lost" ? null : place;
}

function hexChannels(color: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/**
 * The colour Excalidraw shows in its dark theme, which filters the canvas with
 * `invert(93%) hue-rotate(180deg)`. Computed per stroke, so a dark picture or a dark page needs no CSS filter.
 * Colour syntax other than hex is kept.
 */
export function darkInk(color: string): string {
  const rgb = hexChannels(color);
  if (!rgb) return color;
  const [r, g, b] = rgb.map((c) => 0.93 - 0.86 * c) as [number, number, number];
  // hue-rotate(180deg): the CSS Filter Effects matrix with cos = -1, sin = 0.
  const channels = [-0.574 * r + 1.43 * g + 0.144 * b, 0.426 * r + 0.43 * g + 0.144 * b, 0.426 * r + 1.43 * g - 0.856 * b];
  return `#${channels.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A stroke's shown colour in a light or dark picture: pens take Excalidraw's dark colour, a highlighter keeps
 * its own (inverted, a light highlight turns dark and vanishes).
 */
export function inkColor(element: Pick<FreedrawElement, "strokeColor" | "customData">, theme: "light" | "dark"): string {
  if (theme === "light" || element.customData?.ensemble?.role === "highlighter") return element.strokeColor;
  return darkInk(element.strokeColor);
}
