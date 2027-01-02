import { type FreedrawElement, type Point, bump, createFreedraw, ensembleData, indexAbove, isFreedraw, isHighlighter } from "./element";
import { boundsOf, containsPoint, fractionInside, intersects, padBounds, placeCopies } from "./geometry";
import type { InkFrameHost, InkStore } from "./store";
import {
  type Placement,
  type StrokePlace,
  anchorElement,
  framesOf,
  keysBetween,
  markFit,
  newFreedraw,
  placeStroke,
  polylineWithin,
  rescaleStroke,
  strokeRadius,
  strokeSvgPath,
  strokeTransform,
} from "@ensemble/drawing";
import { type DenseStroke, type Piece, cutAlong, densify, piecesOf } from "./cut";
import { type DrawingTool, type EraseMode, HIGHLIGHTER_OPACITY, HIGHLIGHTER_PRESSURE, type ToolStyle, displayColor } from "./theme";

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

/** Eraser reach on screen, whatever the zoom, at its default size (`ERASER_SIZES` in theme.ts has the others). */
export const ERASER_RADIUS_PX = 10;

/** The eraser's circle on a frame's guide path, `r` frame units about `x`, `y` (while it erases, or under a hovering pen). */
export function drawEraserGuide(guide: SVGPathElement, x: number, y: number, r: number): void {
  guide.dataset.kind = "eraser";
  guide.removeAttribute("transform");
  guide.setAttribute("d", `M ${x - r} ${y} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`);
}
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
      const fill = displayColor(style.color, host.scheme(), this.highlighter);
      const changed = live.getAttribute("fill") !== fill;
      live.setAttribute("fill", fill);
      if (this.highlighter) live.setAttribute("fill-opacity", String(HIGHLIGHTER_OPACITY / 100));
      else live.removeAttribute("fill-opacity");
      // A new colour: the path goes back in at its own place, so the browser draws it afresh. iPad's web view could
      // otherwise paint the stroke in progress in the colour before until the pen lifted. It holds no points yet.
      if (changed && live.parentNode) live.parentNode.insertBefore(live, live.nextSibling);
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

/** Ensemble's own marks on agent ink: a piece of it keeps them, which the server checks (`cutFrom`). */
const AGENT_MARKS = ["by", "change", "text", "restyled"] as const;

function hasAgentMarks(element: FreedrawElement): boolean {
  const data = ensembleData(element) as Record<string, unknown> | undefined;
  return AGENT_MARKS.some((key) => data?.[key] !== undefined);
}

type Cutting = { element: FreedrawElement; placement: Placement; dense: DenseStroke; reach: number; pieces: Piece[]; dirty: boolean };

/**
 * The eraser. `stroke` mode (default) takes whole strokes it touches. `parts` mode cuts pens and highlighters along
 * its path (`cut.ts`): each cut stroke is deleted and what is left of it comes back as new strokes with new ids, in
 * one undo step, keeping its anchor; a crumb too small is dropped. A stroke it cannot cut in place is taken whole:
 * a mark drawn once per line of its words, a rotated stroke, and a piece of agent ink that would have to be stored
 * at another scale (the server checks agent ink's pieces against the stroke they came from).
 */
export class EraseGesture implements Gesture {
  private readonly hits = new Set<string>();
  private readonly cutting = new Map<string, Cutting>();
  private readonly radius: number;
  private readonly map: (clientX: number, clientY: number) => Point;
  private last: Point;
  private dirty = true;
  private hiddenSize = 0;
  /** Each cut stroke's live pieces, in the frame's cut group. */
  private readonly holders = new Map<string, SVGGElement>();

  constructor(
    private readonly store: InkStore,
    readonly frameId: string,
    private readonly host: InkFrameHost,
    private readonly input: Input,
    first: Sample,
    private readonly mode: EraseMode = "stroke",
    /** Its reach on screen, in CSS pixels (the eraser's size). */
    radiusPx: number = ERASER_RADIUS_PX,
  ) {
    this.map = frozenMapping(host, first.clientX, first.clientY);
    this.radius = radiusPx / pixelsPerUnit(host, first.clientX, first.clientY);
    this.last = this.map(first.clientX, first.clientY);
    this.sweep(this.last, this.last);
  }

  /** The stroke's reach at a copy: the eraser's radius and most of the stroke's half width, as it is drawn. */
  private reachOf(element: FreedrawElement, copy: { scaleX: number; scaleY: number }): number {
    return this.radius + strokeRadius(element.strokeWidth) * 0.6 * Math.max(Math.abs(copy.scaleX), Math.abs(copy.scaleY));
  }

  /** Whether a stroke is cut in place (parts mode), or taken whole. */
  private cuttable(element: FreedrawElement, placement: Placement): boolean {
    return this.mode === "parts" && !placement.copies?.length && element.angle === 0 && element.points.length >= 2;
  }

  /** The eraser moved from `a` to `b` (frame units). */
  private sweep(a: Point, b: Point): void {
    const before = this.hits.size;
    let cut = false;
    const box = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
    for (const element of this.store.elements(this.frameId)) {
      if (!isFreedraw(element) || this.hits.has(element.id)) continue;
      const bounds = this.store.bounds(this.frameId, element);
      const placement = this.store.placement(this.frameId, element);
      if (!bounds || !placement || !intersects(padBounds(bounds, this.radius), box)) continue;
      if (this.cuttable(element, placement)) {
        let entry = this.cutting.get(element.id);
        if (!entry) {
          const [line] = this.store.polylines(this.frameId, element) ?? [];
          if (!line) continue;
          entry = { element, placement, dense: densify(line, this.radius / 3), reach: this.reachOf(element, placement), pieces: [], dirty: false };
          this.cutting.set(element.id, entry);
        }
        if (cutAlong(entry.dense, a.x, a.y, b.x, b.y, entry.reach)) {
          entry.dirty = true;
          cut = true;
        }
        continue;
      }
      // Whole strokes: tested along the move, so a fast eraser does not skip a thin stroke.
      const lines = this.store.polylines(this.frameId, element);
      const copies = placeCopies(placement);
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (this.radius / 2)));
      for (let i = 0; i <= steps && !this.hits.has(element.id); i += 1) {
        const t = i / steps;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        if (lines?.some((points, index) => polylineWithin(points, x, y, this.reachOf(element, copies[index] ?? placement)))) this.hits.add(element.id);
      }
    }
    const hidden = this.hits.size + [...this.cutting.values()].filter((entry) => entry.dense.cuts > 0).length;
    if (this.hits.size !== before || hidden !== this.hiddenSize) {
      this.hiddenSize = hidden;
      this.store.hide(this.frameId, this.hiddenIds());
    }
    if (cut) this.dirty = true;
  }

  private hiddenIds(): Set<string> {
    const ids = new Set(this.hits);
    for (const [id, entry] of this.cutting) if (entry.dense.cuts > 0) ids.add(id);
    return ids;
  }

  move(samples: readonly Sample[]): void {
    for (const sample of samples) {
      const point = this.map(sample.clientX, sample.clientY);
      this.sweep(this.last, point);
      this.last = point;
    }
    this.dirty = true;
  }

  /** Pieces drawn smaller than this (frame units) are dropped. */
  private minLength(element: FreedrawElement, placement: Placement): number {
    return Math.max(this.radius / 2, strokeRadius(element.strokeWidth) * Math.max(Math.abs(placement.scaleX), Math.abs(placement.scaleY)));
  }

  render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const guide = this.host.guidePath();
    if (guide) {
      const { x, y } = this.last;
      const r = this.radius;
      drawEraserGuide(guide, x, y, r);
    }
    // What is left of each cut stroke, drawn live over the frame while its original is hidden.
    const group = this.host.cutGroup?.();
    for (const [id, entry] of this.settle()) {
      if (!group) continue;
      let holder = this.holders.get(id);
      if (!holder) {
        const made = group.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "g");
        made.setAttribute("data-cut", id);
        group.appendChild(made);
        this.holders.set(id, made);
        holder = made;
      }
      const { element, placement } = entry;
      const fill = displayColor(element.strokeColor, this.host.scheme(), isHighlighter(element));
      holder.replaceChildren(
        ...entry.pieces.map((piece) => {
          const path = group.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", strokeSvgPath({ points: piece.points, pressures: piece.pressures, simulatePressure: element.simulatePressure, strokeWidth: element.strokeWidth }, true));
          path.setAttribute("transform", strokeTransform(element, placement));
          path.setAttribute("fill", fill);
          if (element.opacity < 100) path.setAttribute("fill-opacity", String(element.opacity / 100));
          return path;
        }),
      );
    }
  }

  /** The pieces of each stroke cut since last asked. */
  private settle(): Array<[string, Cutting]> {
    const settled: Array<[string, Cutting]> = [];
    for (const [id, entry] of this.cutting) {
      if (!entry.dirty) continue;
      entry.dirty = false;
      entry.pieces = piecesOf(entry.dense, entry.element.points, entry.element.pressures, this.minLength(entry.element, entry.placement));
      settled.push([id, entry]);
    }
    return settled;
  }

  /**
   * A piece as a new stroke: a new id, the original's pen and anchor, placed in the original's stored coordinates
   * so it sits exactly where it was. A loop mark kept in proportion (`markFit`) would be stretched as a piece once
   * its words' box changed shape: it is stored again at today's box instead. Null when it cannot be kept (agent ink
   * that would have to be stored at another scale): the stroke is then taken whole.
   */
  private pieceElement(entry: Cutting, piece: Piece, index: string): FreedrawElement | null {
    const { element, placement } = entry;
    const [dx, dy] = piece.points[0]!;
    const data = ensembleData(element);
    const marked = hasAgentMarks(element);
    const made = newFreedraw({
      x: element.x + dx,
      y: element.y + dy,
      points: piece.points.map(([x, y]) => [Math.round((x - dx) * 100) / 100, Math.round((y - dy) * 100) / 100] as const),
      pressures: element.simulatePressure ? [] : piece.pressures,
      strokeColor: element.strokeColor,
      strokeWidth: element.strokeWidth,
      opacity: element.opacity,
      roughness: element.roughness,
      index,
    });
    const at: StrokePlace = { x: placement.x + dx * placement.scaleX, y: placement.y + dy * placement.scaleY, scaleX: placement.scaleX, scaleY: placement.scaleY };
    const ensemble = data ? { ...data, ...(data.anchor ? { at: { x: at.x, y: at.y } } : {}), ...(marked ? { cutFrom: element.id } : {}) } : undefined;
    const next: FreedrawElement = ensemble ? { ...made, customData: { ensemble } } : made;
    const anchor = data?.anchor;
    if (anchor?.kind !== "text" || markFit(element) !== "keep") return next;
    // A loop's piece is no loop: placed as a stretch, it must land where the loop's part was.
    const found = this.host.frameFor?.(anchor, next);
    const frames = found && found !== "hidden" ? framesOf(found) : [];
    const own = placeStroke(next, () => (frames.length ? frames : null));
    if (!frames.length || (Math.abs(own.x - at.x) < 0.01 && Math.abs(own.y - at.y) < 0.01 && Math.abs(own.scaleX - at.scaleX) < 1e-6 && Math.abs(own.scaleY - at.scaleY) < 1e-6)) return next;
    if (marked) return null;
    const frame = frames[0]!;
    const sized = rescaleStroke(next, at.scaleX, at.scaleY);
    return anchorElement(sized, { ...anchor, w: frame.w ?? anchor.w, h: frame.h ?? anchor.h }, frame, { x: at.x, y: at.y });
  }

  end(): void {
    this.settle();
    this.clearGuide();
    const changed: FreedrawElement[] = [];
    const live = this.store.elements(this.frameId);
    for (const [id, entry] of this.cutting) {
      if (entry.dense.cuts === 0 || this.hits.has(id)) continue;
      const position = live.findIndex((element) => element.id === id);
      const above = position >= 0 ? live[position + 1] : undefined;
      const keys = entry.pieces.length ? keysBetween(entry.element.index, above?.index ?? null, entry.pieces.length) : [];
      const pieces = entry.pieces.map((piece, i) => this.pieceElement(entry, piece, keys[i]!));
      if (pieces.some((piece) => piece === null)) {
        this.hits.add(id);
        continue;
      }
      changed.push(...(pieces as FreedrawElement[]));
    }
    const erased = [...this.hits, ...[...this.cutting.entries()].filter(([id, entry]) => entry.dense.cuts > 0 && !this.hits.has(id)).map(([id]) => id)]
      .map((id) => this.store.element(this.frameId, id))
      .filter((element): element is FreedrawElement => !!element && isFreedraw(element) && !element.isDeleted)
      .map((element) => bump(element, { isDeleted: true }));
    this.store.hide(this.frameId, new Set());
    // The live pieces stay until the frame draws the committed ones (`InkFrame` clears a pending cut group).
    const group = this.host.cutGroup?.();
    if (group) group.dataset.pending = "";
    this.store.commit(this.frameId, [...erased, ...changed], { input: this.input });
    if (group && !changed.length && !erased.length) this.clearCuts();
  }

  cancel(): void {
    this.clearGuide();
    this.clearCuts();
    this.store.hide(this.frameId, new Set());
  }

  private clearCuts(): void {
    this.holders.clear();
    const group = this.host.cutGroup?.();
    if (!group) return;
    group.replaceChildren();
    delete group.dataset.pending;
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

