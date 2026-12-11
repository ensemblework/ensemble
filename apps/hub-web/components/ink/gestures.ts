import { type FreedrawElement, type Point, bump, createFreedraw, indexAbove, isFreedraw } from "./element";
import { boundsOf, containsPoint, fractionInside, intersects, padBounds, placeCopies } from "./geometry";
import type { InkFrameHost, InkStore } from "./store";
import { polylineWithin, strokeRadius, strokeSvgPath } from "@ensemble/drawing";
import { type DrawingTool, HIGHLIGHTER_OPACITY, HIGHLIGHTER_PRESSURE, type ToolStyle, displayColor } from "./theme";

/**
 * Gestures run outside React. Pointer events feed `move`; the surface calls `render` once per animation
 * frame; `end` writes the result to the store in one commit (one undo step).
 */

export type Sample = { clientX: number; clientY: number; pressure: number };

/** Points per stroke the store accepts; a longer stroke goes on as a new one from where it reached. */
export const MAX_POINTS = 10_000;

export interface Gesture {
  readonly frameId: string;
  move(samples: readonly Sample[], predicted: readonly Sample[]): void;
  render(): void;
  end(last: Sample | null): void;
  cancel(): void;
}

/** Eraser reach on screen, whatever the zoom. */
export const ERASER_RADIUS_PX = 10;
/** A lasso selects a stroke when at least this share of its points is inside. */
export const LASSO_SHARE = 0.5;

type Input = "pen" | "pointer";

/**
 * The frame's client-to-frame mapping, sampled once when a gesture starts and held for the gesture. A
 * layout shift mid-stroke (the tool row appearing, a paragraph arriving from another tab) then moves the
 * whole stroke with the content instead of putting a kink in it. Hosts have no rotation, so three samples
 * fix the affine map.
 */
export function frozenMapping(host: InkFrameHost, x: number, y: number): (clientX: number, clientY: number) => Point {
  const o = host.toFrame(x, y);
  const ex = host.toFrame(x + 100, y);
  const ey = host.toFrame(x, y + 100);
  const a = (ex.x - o.x) / 100;
  const b = (ex.y - o.y) / 100;
  const c = (ey.x - o.x) / 100;
  const d = (ey.y - o.y) / 100;
  return (clientX, clientY) => {
    const dx = clientX - x;
    const dy = clientY - y;
    return { x: o.x + a * dx + c * dy, y: o.y + b * dx + d * dy };
  };
}

/** Screen pixels per frame unit around a client point. */
export function pixelsPerUnit(host: InkFrameHost, x: number, y: number): number {
  const a = host.toFrame(x, y);
  const b = host.toFrame(x + 100, y);
  const units = Math.hypot(b.x - a.x, b.y - a.y);
  return units > 0 ? 100 / units : 1;
}

function same(a: Point | undefined, b: Point): boolean {
  return !!a && a.x === b.x && a.y === b.y;
}

export class StrokeGesture implements Gesture {
  private readonly points: Point[] = [];
  private readonly pressures: number[] = [];
  private predicted: Point[] = [];
  private readonly simulate: boolean;
  private readonly highlighter: boolean;
  private readonly map: (clientX: number, clientY: number) => Point;
  /** The stroke's width in frame units: the tool's, scaled at pen-down where the host chooses it on screen. */
  private readonly width: number;
  private dirty = true;

  constructor(
    private readonly store: InkStore,
    readonly frameId: string,
    private readonly host: InkFrameHost,
    private readonly tool: DrawingTool,
    private readonly style: ToolStyle,
    private readonly input: Input,
    first: Sample,
  ) {
    this.map = frozenMapping(host, first.clientX, first.clientY);
    this.width = style.width * (host.widthScale?.(first.clientX, first.clientY) ?? 1);
    this.highlighter = tool === "highlighter";
    // Excalidraw simulates pressure when the first pressure is exactly 0.5, the value a browser sends for
    // a pointer without pressure. A mouse or finger has none worth reading.
    this.simulate = !this.highlighter && (input !== "pen" || first.pressure === 0.5);
    this.add(first);
    const live = host.livePath();
    if (live) {
      delete live.dataset.pending;
      live.setAttribute("fill", displayColor(style.color, host.scheme(), this.highlighter));
      if (this.highlighter) live.setAttribute("fill-opacity", String(HIGHLIGHTER_OPACITY / 100));
      else live.removeAttribute("fill-opacity");
    }
  }

  private pressureOf(sample: Sample): number {
    return this.highlighter ? HIGHLIGHTER_PRESSURE : sample.pressure;
  }

  private add(sample: Sample): void {
    const point = this.map(sample.clientX, sample.clientY);
    // Excalidraw drops a point identical to the previous one.
    if (same(this.points[this.points.length - 1], point)) return;
    // Leave room for the pointer-up point.
    if (this.points.length >= MAX_POINTS - 1) this.split();
    this.points.push(point);
    this.pressures.push(this.pressureOf(sample));
    this.dirty = true;
  }

  /** Commits the stroke so far and carries on with a new one from its last point. */
  private split(): void {
    const lastPoint = this.points[this.points.length - 1]!;
    const lastPressure = this.pressures[this.pressures.length - 1]!;
    this.commitStroke();
    // The live path goes on drawing the continuation; the frame must not clear it.
    const live = this.host.livePath();
    if (live) delete live.dataset.pending;
    this.points.length = 0;
    this.pressures.length = 0;
    this.points.push(lastPoint);
    this.pressures.push(lastPressure);
  }

  private commitStroke(): void {
    const element = createFreedraw({
      points: this.points,
      pressures: this.pressures,
      simulatePressure: this.simulate,
      strokeColor: this.style.color,
      strokeWidth: this.width,
      opacity: this.highlighter ? HIGHLIGHTER_OPACITY : 100,
      role: this.highlighter ? "highlighter" : undefined,
      index: indexAbove(this.store.elements(this.frameId)),
    });
    const anchored = this.store.anchored(this.host, element, { x: element.x, y: element.y, scaleX: 1, scaleY: 1 });
    const live = this.host.livePath();
    // The frame clears the live path once it has drawn the committed stroke, so nothing flickers.
    if (live) live.dataset.pending = anchored.id;
    this.store.commit(this.frameId, [anchored], { input: this.input });
  }

  move(samples: readonly Sample[], predicted: readonly Sample[]): void {
    for (const sample of samples) this.add(sample);
    this.predicted = predicted.map((sample) => this.map(sample.clientX, sample.clientY));
    this.dirty = true;
  }

  private relative(points: readonly Point[]): Array<readonly [number, number]> {
    const origin = this.points[0]!;
    return points.map((p) => [p.x - origin.x, p.y - origin.y] as const);
  }

  render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const live = this.host.livePath();
    if (!live) return;
    const origin = this.points[0]!;
    const predicted = this.predicted;
    const points = this.relative(predicted.length ? [...this.points, ...predicted] : this.points);
    const pressures = predicted.length ? [...this.pressures, ...predicted.map(() => this.pressures[this.pressures.length - 1] ?? 0.5)] : this.pressures;
    const d = strokeSvgPath({ points, pressures, simulatePressure: this.simulate, strokeWidth: this.width }, false);
    live.setAttribute("transform", `translate(${origin.x} ${origin.y})`);
    live.setAttribute("d", d);
  }

  end(last: Sample | null): void {
    if (last) {
      // Excalidraw appends the pointer-up position, and nudges a tap so a dot has two points.
      const point = this.map(last.clientX, last.clientY);
      const first = this.points[0]!;
      if (this.points.length === 1 && same(first, point)) {
        point.x += 1e-4;
        point.y += 1e-4;
      }
      this.points.push(point);
      this.pressures.push(this.pressureOf(last));
    }
    if (this.points.length < 2) {
      this.cancel();
      return;
    }
    this.commitStroke();
  }

  cancel(): void {
    const live = this.host.livePath();
    if (live) {
      live.removeAttribute("d");
      delete live.dataset.pending;
    }
  }
}

export class EraseGesture implements Gesture {
  private readonly hits = new Set<string>();
  private readonly radius: number;
  private readonly map: (clientX: number, clientY: number) => Point;
  private last: Point;
  private dirty = true;

  constructor(
    private readonly store: InkStore,
    readonly frameId: string,
    private readonly host: InkFrameHost,
    private readonly input: Input,
    first: Sample,
  ) {
    this.map = frozenMapping(host, first.clientX, first.clientY);
    this.radius = ERASER_RADIUS_PX / pixelsPerUnit(host, first.clientX, first.clientY);
    this.last = this.map(first.clientX, first.clientY);
    this.test(this.last);
  }

  private test(point: Point): void {
    const before = this.hits.size;
    for (const element of this.store.elements(this.frameId)) {
      if (!isFreedraw(element) || this.hits.has(element.id)) continue;
      const bounds = this.store.bounds(this.frameId, element);
      const placement = this.store.placement(this.frameId, element);
      if (!bounds || !placement || !containsPoint(padBounds(bounds, this.radius), point.x, point.y)) continue;
      // A mark drawn once per line of its words is erased by touching any copy, each as thick as it is drawn.
      const lines = this.store.polylines(this.frameId, element);
      const copies = placeCopies(placement);
      const reach = (index: number) => {
        const copy = copies[index] ?? placement;
        return this.radius + strokeRadius(element.strokeWidth) * 0.6 * Math.max(Math.abs(copy.scaleX), Math.abs(copy.scaleY));
      };
      if (lines?.some((points, index) => polylineWithin(points, point.x, point.y, reach(index)))) this.hits.add(element.id);
    }
    if (this.hits.size !== before) this.store.hide(this.frameId, this.hits);
  }

  move(samples: readonly Sample[]): void {
    for (const sample of samples) {
      const point = this.map(sample.clientX, sample.clientY);
      // Sweep the gap between samples so a fast eraser does not skip a thin stroke.
      const steps = Math.ceil(Math.hypot(point.x - this.last.x, point.y - this.last.y) / (this.radius / 2));
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        this.test({ x: this.last.x + (point.x - this.last.x) * t, y: this.last.y + (point.y - this.last.y) * t });
      }
      if (!steps) this.test(point);
      this.last = point;
    }
    this.dirty = true;
  }

  render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const guide = this.host.guidePath();
    if (!guide) return;
    const { x, y } = this.last;
    const r = this.radius;
    guide.dataset.kind = "eraser";
    guide.removeAttribute("transform");
    guide.setAttribute("d", `M ${x - r} ${y} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`);
  }

  end(): void {
    this.clearGuide();
    const erased = [...this.hits]
      .map((id) => this.store.element(this.frameId, id))
      .filter((element): element is FreedrawElement => !!element && isFreedraw(element) && !element.isDeleted)
      .map((element) => bump(element, { isDeleted: true }));
    this.store.hide(this.frameId, new Set());
    this.store.commit(this.frameId, erased, { input: this.input });
  }

  cancel(): void {
    this.clearGuide();
    this.store.hide(this.frameId, new Set());
  }

  private clearGuide(): void {
    const guide = this.host.guidePath();
    guide?.removeAttribute("d");
    if (guide) delete guide.dataset.kind;
  }
}

export class LassoGesture implements Gesture {
  private readonly polygon: Point[] = [];
  private readonly map: (clientX: number, clientY: number) => Point;
  private dirty = true;

  constructor(
    private readonly store: InkStore,
    readonly frameId: string,
    private readonly host: InkFrameHost,
    first: Sample,
  ) {
    this.map = frozenMapping(host, first.clientX, first.clientY);
    store.clearSelection();
    this.polygon.push(this.map(first.clientX, first.clientY));
  }

  move(samples: readonly Sample[]): void {
    for (const sample of samples) {
      const point = this.map(sample.clientX, sample.clientY);
      if (!same(this.polygon[this.polygon.length - 1], point)) this.polygon.push(point);
    }
    this.dirty = true;
  }

  render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const guide = this.host.guidePath();
    if (!guide || this.polygon.length < 2) return;
    guide.dataset.kind = "lasso";
    guide.removeAttribute("transform");
    guide.setAttribute("d", `M ${this.polygon.map((p) => `${p.x} ${p.y}`).join(" L ")} Z`);
  }

  end(last: Sample | null): void {
    if (last) this.move([last]);
    this.cancel();
    if (this.polygon.length < 3) return;
    const area = boundsOf(this.polygon);
    const ids: string[] = [];
    for (const element of this.store.elements(this.frameId)) {
      if (!isFreedraw(element)) continue;
      const bounds = this.store.bounds(this.frameId, element);
      if (!bounds || !intersects(bounds, area)) continue;
      // Any copy of a mark drawn once per line of its words, enough inside the lasso, takes it.
      const lines = this.store.polylines(this.frameId, element);
      if (lines?.some((points) => fractionInside(points, this.polygon) >= LASSO_SHARE)) ids.push(element.id);
    }
    this.store.select(this.frameId, ids);
  }

  cancel(): void {
    const guide = this.host.guidePath();
    guide?.removeAttribute("d");
    if (guide) delete guide.dataset.kind;
  }
}

export class MoveGesture implements Gesture {
  private readonly start: Point;
  private readonly map: (clientX: number, clientY: number) => Point;
  private offset: Point = { x: 0, y: 0 };
  private dirty = false;

  constructor(
    private readonly store: InkStore,
    readonly frameId: string,
    private readonly host: InkFrameHost,
    private readonly input: Input,
    first: Sample,
  ) {
    this.map = frozenMapping(host, first.clientX, first.clientY);
    this.start = this.map(first.clientX, first.clientY);
  }

  move(samples: readonly Sample[]): void {
    const last = samples[samples.length - 1];
    if (!last) return;
    const point = this.map(last.clientX, last.clientY);
    this.offset = { x: point.x - this.start.x, y: point.y - this.start.y };
    this.dirty = true;
  }

  render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.store.setDrag(this.offset);
  }

  end(last: Sample | null): void {
    if (last) this.move([last]);
    this.store.setDrag(this.offset);
    this.store.commitDrag(this.input);
  }

  cancel(): void {
    this.store.setDrag(null);
  }
}

/** The selection's box in frame units, padded, with any drag offset applied. */
export function selectionBounds(store: InkStore): { frameId: string; minX: number; minY: number; maxX: number; maxY: number } | null {
  const selection = store.ui().selection;
  if (!selection) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const element of store.selectedElements()) {
    const bounds = store.bounds(selection.frameId, element);
    if (!bounds) continue;
    if (bounds.minX < minX) minX = bounds.minX;
    if (bounds.minY < minY) minY = bounds.minY;
    if (bounds.maxX > maxX) maxX = bounds.maxX;
    if (bounds.maxY > maxY) maxY = bounds.maxY;
  }
  if (minX === Infinity) return null;
  return { frameId: selection.frameId, minX, minY, maxX, maxY };
}

