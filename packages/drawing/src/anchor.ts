import type { Anchor, DrawingElement, EnsembleData, NodeAnchor, Point, StoredElement } from "./types.js";

// Anchored ink stores coordinates relative to what it is anchored to, so adding a paragraph above or
// dragging a block rewrites no stroke. These helpers turn stored coordinates into the host's and back.

/** Where an anchor is now, in the host's coordinates. `w`, `h` are needed for node anchors. */
export interface AnchorFrame {
  x: number;
  y: number;
  w?: number;
  h?: number;
}

/** Where to draw an element: its origin in host coordinates and the scale for its points and size. */
export interface Placement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  /** False for free ink, and for anchored ink whose anchor is gone (drawn at its last position). */
  anchored: boolean;
}

/** An axis-aligned box in one coordinate space. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Rect extends Box {
  id: string;
}

export function ensembleData(element: StoredElement): EnsembleData | undefined {
  return "customData" in element ? element.customData?.ensemble : undefined;
}

export function anchorOf(element: StoredElement): Anchor | undefined {
  return ensembleData(element)?.anchor;
}

/**
 * Places an element in the host's coordinates. `frameFor` returns where the anchor is now, or nothing
 * when it no longer exists; ink whose anchor is gone is drawn where it last was (`customData.ensemble.at`)
 * instead of vanishing. Node ink scales with the node: offsets and points are multiplied by the node's
 * current size over its size when the ink was attached.
 */
export function placeElement(
  element: Pick<DrawingElement, "x" | "y" | "customData">,
  frameFor: (anchor: Anchor) => AnchorFrame | null | undefined,
): Placement {
  const data = element.customData?.ensemble;
  const anchor = data?.anchor;
  if (!anchor) return { x: element.x, y: element.y, scaleX: 1, scaleY: 1, anchored: false };
  const frame = frameFor(anchor);
  if (!frame) {
    const at = data?.at ?? { x: element.x, y: element.y };
    return { x: at.x, y: at.y, scaleX: 1, scaleY: 1, anchored: false };
  }
  if (anchor.kind === "block") return { x: frame.x + element.x, y: frame.y + element.y, scaleX: 1, scaleY: 1, anchored: true };
  const scaleX = nodeScale(frame.w, anchor.w);
  const scaleY = nodeScale(frame.h, anchor.h);
  return { x: frame.x + element.x * scaleX, y: frame.y + element.y * scaleY, scaleX, scaleY, anchored: true };
}

function nodeScale(now: number | undefined, then: number): number {
  if (now === undefined || !Number.isFinite(now) || now <= 0 || then <= 0) return 1;
  return now / then;
}

function withEnsemble<T extends DrawingElement>(element: T, data: EnsembleData | undefined): T {
  const rest = { ...(element.customData ?? {}) };
  if (data && Object.keys(data).length > 0) rest.ensemble = data;
  else delete rest.ensemble;
  const next = { ...element } as T;
  if (Object.keys(rest).length > 0) next.customData = rest;
  else delete next.customData;
  return next;
}

/**
 * Anchors an element that is at `absolute` (host coordinates) to `anchor`, which is at `frame` now.
 * Returns a copy with relative `x`, `y` and `customData.ensemble.anchor` and `at` set. The caller bumps
 * the version (see `touch`).
 */
export function anchorElement<T extends DrawingElement>(element: T, anchor: Anchor, frame: AnchorFrame, absolute: { x: number; y: number }): T {
  const stored: Anchor = anchor.kind === "node" ? ({ kind: "node", id: anchor.id, w: frame.w ?? anchor.w, h: frame.h ?? anchor.h } satisfies NodeAnchor) : { kind: "block", id: anchor.id };
  const next = withEnsemble(element, { ...element.customData?.ensemble, anchor: stored, at: { x: absolute.x, y: absolute.y } });
  next.x = absolute.x - frame.x;
  next.y = absolute.y - frame.y;
  return next;
}

/**
 * Makes an element free ink at `absolute`, or at its last known position when `absolute` is not given.
 * Used when its block or node is deleted. Points are left as they are: a node's scale at the moment of
 * detaching is the caller's to apply.
 */
export function freeElement<T extends DrawingElement>(element: T, absolute?: { x: number; y: number }): T {
  const data = element.customData?.ensemble;
  const position = absolute ?? data?.at ?? { x: element.x, y: element.y };
  const { anchor: _anchor, at: _at, ...rest } = data ?? {};
  const next = withEnsemble(element, rest);
  next.x = position.x;
  next.y = position.y;
  return next;
}

function pointsBox(x: number, y: number, points: readonly Point[]): Box {
  if (points.length === 0) return { x, y, w: 0, h: 0 };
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
  return { x: x + minX, y: y + minY, w: maxX - minX, h: maxY - minY };
}

/** The element's box in its own stored coordinates, ignoring rotation. Strokes and lines use their points. */
export function elementBox(element: DrawingElement): Box {
  if (element.type === "freedraw" || element.type === "line" || element.type === "arrow") return pointsBox(element.x, element.y, element.points);
  return { x: element.x, y: element.y, w: element.width, h: element.height };
}

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/**
 * The page block a stroke anchors to (build decision D2): the block its box overlaps most in height;
 * a stroke in a margin or a gap goes to the nearest block at that height; ink below the last block goes
 * to the last block. `blocks` are top-level blocks in page coordinates, in any order. Null when the page
 * has no blocks.
 */
export function blockAnchorFor(box: Box, blocks: readonly Rect[]): string | null {
  if (blocks.length === 0) return null;
  let best: Rect | null = null;
  let bestOverlap = 0;
  for (const block of blocks) {
    const amount = overlap(box.y, box.y + box.h, block.y, block.y + block.h);
    if (amount > bestOverlap) {
      best = block;
      bestOverlap = amount;
    }
  }
  if (best) return best.id;
  const last = blocks.reduce((low, block) => (block.y + block.h > low.y + low.h ? block : low));
  if (box.y >= last.y + last.h) return last.id;
  const middle = box.y + box.h / 2;
  let nearest = blocks[0]!;
  let distance = Infinity;
  for (const block of blocks) {
    const gap = middle < block.y ? block.y - middle : middle > block.y + block.h ? middle - (block.y + block.h) : 0;
    if (gap < distance) {
      nearest = block;
      distance = gap;
    }
  }
  return nearest.id;
}

/**
 * The diagram node a stroke anchors to (build decision D3): a node whose box holds the stroke's whole
 * box, the smallest when nodes nest. Null for ink outside every node, which stays free.
 */
export function nodeAnchorFor(box: Box, nodes: readonly Rect[]): Rect | null {
  let best: Rect | null = null;
  for (const node of nodes) {
    const inside = box.x >= node.x && box.y >= node.y && box.x + box.w <= node.x + node.w && box.y + box.h <= node.y + node.h;
    if (inside && (!best || node.w * node.h < best.w * best.h)) best = node;
  }
  return best;
}
