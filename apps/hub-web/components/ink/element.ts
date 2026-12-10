import {
  type Anchor,
  type DrawingElement,
  type EnsembleData,
  type FreedrawElement,
  type StoredElement,
  isTombstone,
  keyBetween,
  newFreedraw,
  orderElements,
  touch,
  wins,
} from "@ensemble/drawing";

/**
 * The ink layer's view of `@ensemble/drawing`: the stored element types, and the few helpers the layer
 * builds on them. Geometry in the layer is in frame units, as `{ x, y }` points and edge boxes.
 */

export type { Anchor, DrawingElement, EnsembleData, FreedrawElement };
/** An element as the store holds it: live, or a tombstone after it was deleted. */
export type InkElement = StoredElement;
export type InkAnchor = Anchor;

export type Point = { x: number; y: number };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export function isFreedraw(element: InkElement): element is FreedrawElement {
  return element.type === "freedraw" && !isTombstone(element) && Array.isArray((element as FreedrawElement).points);
}

export function ensembleData(element: InkElement): EnsembleData | undefined {
  return isTombstone(element) ? undefined : element.customData?.ensemble;
}

export function isHighlighter(element: InkElement): boolean {
  return ensembleData(element)?.role === "highlighter";
}

/** One change: `patch` applied, `version` one up, a new nonce. Version fields in `patch` are ignored. */
export function bump<T extends InkElement>(current: T, patch: Partial<T> = {}): T {
  const { version: _version, versionNonce: _nonce, ...rest } = patch;
  return touch(current, rest as Partial<T>);
}

/** Excalidraw's reconcile rule, as the server applies it. */
export function incomingWins(local: InkElement | undefined, incoming: InkElement): boolean {
  return wins(incoming, local);
}

/** Live elements in z-order. */
export function ordered(elements: Iterable<InkElement>): InkElement[] {
  const live: InkElement[] = [];
  for (const element of elements) if (!element.isDeleted) live.push(element);
  return orderElements(live);
}

/** The z-order key for an element placed above every element in `list` (in z-order). */
export function indexAbove(list: readonly InkElement[]): string {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const index = list[i]!.index;
    if (index === null) continue;
    try {
      return keyBetween(index, null);
    } catch {
      break;
    }
  }
  return keyBetween(null, null);
}

function round(value: number, scale: number): number {
  return Math.round(value * scale) / scale;
}

export type NewStroke = {
  /** Absolute frame coordinates. */
  points: readonly Point[];
  pressures: readonly number[];
  simulatePressure: boolean;
  strokeColor: string;
  strokeWidth: number;
  opacity: number;
  role?: "highlighter";
  index: string;
};

/**
 * A freedraw element from absolute points: `x`/`y` are the first point and `points` are relative to it, as
 * Excalidraw builds a stroke from pointer-down.
 */
export function createFreedraw(stroke: NewStroke): FreedrawElement {
  const first = stroke.points[0] ?? { x: 0, y: 0 };
  // Hundredths of a unit and thousandths of pressure: invisible at any zoom, and half the stored size.
  const points = stroke.points.map((p) => [round(p.x - first.x, 100), round(p.y - first.y, 100)] as const);
  // A tap is a dot: keep its two points apart, as Excalidraw's nudge does, so it draws the same.
  if (points.length > 1 && points.every(([x, y]) => x === 0 && y === 0)) points[points.length - 1] = [0.01, 0.01];
  return newFreedraw({
    x: first.x,
    y: first.y,
    points,
    // An empty list is how `newFreedraw` and Excalidraw mark simulated pressure.
    pressures: stroke.simulatePressure ? [] : stroke.pressures.slice(0, points.length).map((pressure) => round(pressure, 1000)),
    strokeColor: stroke.strokeColor,
    strokeWidth: stroke.strokeWidth,
    opacity: stroke.opacity,
    roughness: 0,
    index: stroke.index,
    ...(stroke.role ? { customData: { ensemble: { role: stroke.role } } } : {}),
  });
}

/** Merges `patch` into `customData.ensemble`, dropping keys set to `undefined`. */
export function withEnsemble<T extends DrawingElement>(element: T, patch: { [K in keyof EnsembleData]?: EnsembleData[K] | undefined }): T {
  const next: Record<string, unknown> = { ...(element.customData?.ensemble ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  const out = { ...element };
  if (Object.keys(next).length) out.customData = { ...(element.customData ?? {}), ensemble: next as EnsembleData };
  else delete out.customData;
  return out;
}
