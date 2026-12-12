// The whiteboard's pixel eraser (docs/stylus-drawing-feature-plan.md, "Whiteboard"): it cuts pen strokes along
// its path instead of taking whole objects, as Excalidraw's own eraser does. Plain geometry over Excalidraw's
// freedraw element shape, without importing Excalidraw: the adapter (excalidraw-canvas.tsx) runs a gesture
// through `PixelErasure` and writes the result into the scene.

/** The custom tool's `customType` in Excalidraw (`setActiveTool({ type: "custom", customType })`). */
export const PIXEL_ERASER = "pixel-eraser";

/** The eraser's radius on screen, in CSS pixels: its radius in the scene is this over the zoom. */
export const PIXEL_ERASER_RADIUS = 10;

export type Point = { x: number; y: number };

/** The fields of an Excalidraw element the eraser reads and writes. Other fields are carried over as they are. */
export type SceneElement = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  version: number;
  versionNonce: number;
  isDeleted: boolean;
  locked?: boolean;
  index?: string | null;
  [key: string]: unknown;
};

type Freedraw = SceneElement & { type: "freedraw"; points: ReadonlyArray<readonly [number, number]>; pressures: readonly number[] };

/** A run of a stroke the eraser left, in scene coordinates, with a pressure per point when the stroke had them. */
export type Run = { points: Point[]; pressures: number[] | null };

const isFreedraw = (element: SceneElement): element is Freedraw => element.type === "freedraw" && Array.isArray(element.points);

/** Whether the eraser may cut this element: a pen stroke that is on the board and not locked. */
export function erasable(element: SceneElement): element is Freedraw {
  return isFreedraw(element) && !element.isDeleted && !element.locked && element.points.length > 0;
}

/** Where a freedraw element's points are in the scene: Excalidraw turns it about the middle of its points' box. */
export function absolutePoints(element: Freedraw): Point[] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of element.points) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const angle = element.angle || 0;
  if (!angle) return element.points.map(([px, py]) => ({ x: element.x + px, y: element.y + py }));
  const cx = element.x + (minX + maxX) / 2;
  const cy = element.y + (minY + maxY) / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return element.points.map(([px, py]) => {
    const dx = element.x + px - cx;
    const dy = element.y + py - cy;
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  });
}

/** The box of points, grown by `pad`. */
function boxOf(points: readonly Point[], pad = 0) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

/** Distance from `point` to the segment from `a` to `b` (a disc when they are the same point). */
export function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * The part of the stroke segment p→q inside the eraser's capsule (within `radius` of from→to), as [t0, t1] along
 * it, or null. The distance from a point moving along a line to a segment is convex in t, so its smallest value is
 * found by a ternary search and the edges of the inside part by bisection on each side.
 */
function insideSpan(p: Point, q: Point, from: Point, to: Point, radius: number): [number, number] | null {
  const distance = (t: number) => distanceToSegment(lerp(p, q, t), from, to);
  let lo = 0;
  let hi = 1;
  for (let step = 0; step < 40; step += 1) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (distance(m1) <= distance(m2)) hi = m2;
    else lo = m1;
  }
  const best = (lo + hi) / 2;
  if (distance(best) > radius) return null;
  const edge = (outside: number, inside: number) => {
    if (distance(outside) <= radius) return outside;
    let out = outside;
    let ins = inside;
    for (let step = 0; step < 30; step += 1) {
      const mid = (out + ins) / 2;
      if (distance(mid) <= radius) ins = mid;
      else out = mid;
    }
    return ins;
  };
  return [edge(0, best), edge(1, best)];
}

/** Total length of a run, in scene units. */
function lengthOf(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  return total;
}

/**
 * Cuts a stroke along the eraser's move from `from` to `to`: null when the eraser does not reach it, otherwise
 * the runs left (none when it is all gone). Cuts land where the stroke leaves the eraser, between points too, so a
 * fast stroke with far-apart points is cut where the eraser crossed it. Runs shorter than `minLength` (crumbs at
 * a cut) are dropped.
 */
export function cutStroke(element: SceneElement, from: Point, to: Point, radius: number, minLength = 0): Run[] | null {
  if (!erasable(element) || radius <= 0) return null;
  const points = absolutePoints(element);
  const reach = boxOf([from, to], radius);
  const box = boxOf(points);
  if (box.maxX < reach.minX || box.minX > reach.maxX || box.maxY < reach.minY || box.minY > reach.maxY) return null;
  const pressures = element.pressures.length === points.length ? element.pressures : null;
  const pressureAt = (index: number, t: number) => (pressures ? pressures[index]! + (pressures[index + 1]! - pressures[index]!) * t : 0);
  const inside = (point: Point) => distanceToSegment(point, from, to) <= radius;

  if (points.length === 1) return inside(points[0]!) ? [] : null;

  const runs: Run[] = [];
  let current = null as Run | null;
  let touched = false;
  const begin = (point: Point, pressure: number) => {
    current = { points: [point], pressures: pressures ? [pressure] : null };
  };
  const add = (point: Point, pressure: number) => {
    if (!current) return begin(point, pressure);
    current.points.push(point);
    current.pressures?.push(pressure);
  };
  const close = () => {
    if (current && current.points.length >= 2 && lengthOf(current.points) >= minLength) runs.push(current);
    current = null;
  };

  if (inside(points[0]!)) touched = true;
  else begin(points[0]!, pressures ? pressures[0]! : 0);
  for (let i = 0; i + 1 < points.length; i += 1) {
    const p = points[i]!;
    const q = points[i + 1]!;
    let span = insideSpan(p, q, from, to, radius);
    // A graze that cuts nothing visible (the eraser's edge just touching the line) leaves the stroke whole.
    if (span && span[0] > 0 && span[1] < 1 && (span[1] - span[0]) * Math.hypot(q.x - p.x, q.y - p.y) < 0.01) span = null;
    if (!span) {
      add(q, pressures ? pressures[i + 1]! : 0);
      continue;
    }
    touched = true;
    const [t0, t1] = span;
    if (t0 > 0 && current) add(lerp(p, q, t0), pressureAt(i, t0));
    close();
    if (t1 < 1) {
      begin(lerp(p, q, t1), pressureAt(i, t1));
      add(q, pressures ? pressures[i + 1]! : 0);
    }
  }
  close();
  return touched ? runs : null;
}

export type PieceMaker = {
  newId: () => string;
  /** A random 31-bit integer, for `seed` and `versionNonce`. */
  randomInteger: () => number;
  now: () => number;
};

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * A new pen stroke for a run the eraser left: the original's style, group, frame and link, its own id, version 1,
 * not turned (the points are already where the original showed them), placed by its first point as Excalidraw
 * places a stroke. Its z-order index is left for Excalidraw to fill in beside the original's.
 */
export function pieceOf(original: SceneElement, run: Run, make: PieceMaker): SceneElement {
  const first = run.points[0]!;
  const points = run.points.map((point) => [round(point.x - first.x, 2), round(point.y - first.y, 2)] as [number, number]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of points) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const pressures = run.pressures ? run.pressures.map((pressure) => round(Math.min(1, Math.max(0, pressure)), 3)) : [];
  return {
    ...original,
    id: make.newId(),
    x: first.x,
    y: first.y,
    width: maxX - minX,
    height: maxY - minY,
    angle: 0,
    points,
    pressures,
    simulatePressure: pressures.length === 0 ? true : Boolean(original.simulatePressure),
    lastCommittedPoint: null,
    boundElements: null,
    seed: make.randomInteger(),
    version: 1,
    versionNonce: make.randomInteger(),
    isDeleted: false,
    updated: make.now(),
    index: null,
  };
}

/** An element marked erased, one version up with a new nonce, as Excalidraw's own erase writes it. */
export function erasedCopy(element: SceneElement, make: PieceMaker): SceneElement {
  return { ...element, isDeleted: true, version: element.version + 1, versionNonce: make.randomInteger(), updated: make.now() };
}

/**
 * One gesture of the pixel eraser. `erase` cuts what the eraser crosses in the scene as it is now; `compose`
 * gives the scene with the gesture applied (each stroke it touched marked erased and followed by the pieces left
 * of it, in its place in the z-order), and `revert` the scene without it. Strokes the eraser cuts again in the
 * same gesture are pieces it made: they are replaced, never written as erased, so a gesture leaves only the
 * strokes it touched (erased, one version up) and the pieces left at its end (new ids, version 1).
 */
export class PixelErasure {
  /** Strokes on the board before the gesture that it touched, as they were. */
  private readonly before = new Map<string, SceneElement>();
  /** Their erased copies, made once. */
  private readonly erased = new Map<string, SceneElement>();
  /** The pieces left of each touched stroke, in order. */
  private readonly pieces = new Map<string, SceneElement[]>();
  /** Every piece id made in this gesture, to find a piece's stroke and to leave out pieces cut again. */
  private readonly made = new Map<string, string>();

  constructor(
    private readonly make: PieceMaker,
    private readonly minLength = 0.5,
  ) {}

  /** Whether the gesture changed anything yet. */
  get changed(): boolean {
    return this.before.size > 0;
  }

  /** The ids of the strokes on the board before the gesture that it erased. */
  get erasedIds(): string[] {
    return [...this.before.keys()];
  }

  /** Cuts what the eraser's move from `from` to `to` (scene units, within `radius`) crosses. True when something changed. */
  erase(scene: readonly SceneElement[], from: Point, to: Point, radius: number): boolean {
    let changed = false;
    for (const element of scene) {
      if (!erasable(element)) continue;
      const root = this.made.get(element.id);
      // A stroke the gesture already touched is drawn by its pieces now.
      if (root === undefined && this.before.has(element.id)) continue;
      const runs = cutStroke(element, from, to, radius, this.minLength);
      if (!runs) continue;
      changed = true;
      const next = runs.map((run) => pieceOf(element, run, this.make));
      if (root === undefined) {
        this.before.set(element.id, element);
        this.erased.set(element.id, erasedCopy(element, this.make));
        this.pieces.set(element.id, next);
        for (const piece of next) this.made.set(piece.id, element.id);
      } else {
        const list = this.pieces.get(root) ?? [];
        const at = list.findIndex((piece) => piece.id === element.id);
        if (at >= 0) list.splice(at, 1, ...next);
        for (const piece of next) this.made.set(piece.id, root);
      }
    }
    return changed;
  }

  /** The scene with the gesture applied: the order of `scene` kept, pieces right after their stroke. */
  compose(scene: readonly SceneElement[]): SceneElement[] {
    const out: SceneElement[] = [];
    for (const element of scene) {
      if (this.made.has(element.id)) continue;
      const erased = this.erased.get(element.id);
      if (!erased) {
        out.push(element);
        continue;
      }
      out.push(erased);
      out.push(...(this.pieces.get(element.id) ?? []));
    }
    return out;
  }

  /** The scene without the gesture: its pieces gone and the strokes it touched as they were. */
  revert(scene: readonly SceneElement[]): SceneElement[] {
    const out: SceneElement[] = [];
    for (const element of scene) {
      if (this.made.has(element.id)) continue;
      out.push(this.before.get(element.id) ?? element);
    }
    return out;
  }
}

/** A pen's eraser end pressed: `button` 5 as it goes down, or the eraser's bit (32) in `buttons`. */
export function isEraserEnd(event: { pointerType: string; button: number; buttons: number }): boolean {
  return event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
}
