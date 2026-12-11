import { type Placement, type StrokePlace, pointsBounds } from "@ensemble/drawing";
import type { Bounds, Point } from "./element";

export { framePoints, framePolylines, frameBounds, placeCopies, placeStroke, rescaleStroke, samePlace } from "@ensemble/drawing";
export type { Placement, StrokePlace };

/** Box of absolute points, unpadded. */
export function boundsOf(points: readonly Point[]): Bounds {
  const box = pointsBounds(points.map((p) => [p.x, p.y] as const));
  return box;
}

export function unionBounds(list: readonly Bounds[]): Bounds | null {
  if (!list.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of list) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function intersects(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function containsPoint(b: Bounds, x: number, y: number): boolean {
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}

export function padBounds(b: Bounds, pad: number): Bounds {
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
}

/** Even-odd ray test. */
export function pointInPolygon(x: number, y: number, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Share of the stroke's points inside the lasso. */
export function fractionInside(points: readonly (readonly [number, number])[], polygon: readonly Point[]): number {
  if (!points.length || polygon.length < 3) return 0;
  let inside = 0;
  for (const [x, y] of points) if (pointInPolygon(x, y, polygon)) inside += 1;
  return inside / points.length;
}
