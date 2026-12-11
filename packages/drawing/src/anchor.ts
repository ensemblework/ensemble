import { QUOTE_MAX } from "./limits.js";
import type { Anchor, AnchorLine, BlockAnchor, DrawingElement, EnsembleData, NodeAnchor, Point, StoredElement, TextAnchor } from "./types.js";
import { storableSlice } from "./validate.js";

// Anchored ink stores geometry relative to what it is anchored to, so adding a paragraph above or dragging
// a block rewrites no stroke. These helpers turn stored geometry into the host's coordinates and back.

/**
 * Where an anchor is now, in the host's coordinates:
 * - block: the block's top-left, and `w` the column width now; `line`, the top of the line a block anchor
 *   keeps (`BlockAnchor.line`), when the host found it;
 * - node: the node's position and size;
 * - text: the box the host fits the mark to (the marked words' union box when they span as many lines as
 *   when drawn; otherwise one box per line, and the mark is drawn once on each).
 */
export interface AnchorFrame {
  x: number;
  y: number;
  w?: number;
  h?: number;
  line?: number;
}

/** What a host answers for an anchor: one frame, or one per line for a mark whose words now wrap otherwise. */
export type AnchorFrames = AnchorFrame | readonly AnchorFrame[];

/** The frames in an answer, first first; none for no answer. */
export function framesOf(found: AnchorFrames | null | undefined): readonly AnchorFrame[] {
  if (!found) return [];
  return Array.isArray(found) ? (found as readonly AnchorFrame[]) : [found as AnchorFrame];
}

/** Where one copy of an element is drawn: its origin in host coordinates and the scale for its points and size. */
export interface PlaceCopy {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

export type PlacementState = "free" | "anchored" | "lost";

/**
 * Where to draw an element: its origin in host coordinates and the scale for its points and size.
 * `lost` ink (its block, node or words are gone) is hidden by the host; its position is its last absolute
 * one (`customData.ensemble.at`), for exports, AI views, and Show.
 */
export interface Placement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  state: PlacementState;
  /** A mark whose words now wrap otherwise than when drawn: the same stroke again on each further line. */
  copies?: readonly PlaceCopy[];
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

/** The block a page anchor sits in: a block anchor's id or a text anchor's block. Null for node anchors. */
export function anchorBlock(anchor: Anchor): string | null {
  if (anchor.kind === "block") return anchor.id;
  if (anchor.kind === "text") return anchor.block;
  return null;
}

function ratio(now: number | undefined, then: number | undefined): number {
  if (now === undefined || then === undefined || !Number.isFinite(now) || !Number.isFinite(then) || now <= 0 || then <= 0) return 1;
  return now / then;
}

/**
 * Places an element in the host's coordinates. `frameFor` returns where the anchor is now, or nothing when
 * it is gone. Block ink scales uniformly with the column (`frame.w` over the width it was drawn at); node ink
 * scales with the node; a text mark stretches to the box the host found the words in (a host that wants a
 * circle to keep its proportions takes the smaller of the two scales). Given one frame per line (a mark whose
 * words now wrap otherwise), the element is placed on the first and drawn again on each other (`copies`).
 * Block ink beside a line (`line` on the anchor and on the frame) is measured from `line.dy` above the line's
 * top now; without the frame's `line` it is measured from the block's top, where it was drawn.
 */
export function placeElement(
  element: Pick<DrawingElement, "x" | "y" | "customData">,
  frameFor: (anchor: Anchor) => AnchorFrames | null | undefined,
): Placement {
  const data = element.customData?.ensemble;
  const anchor = data?.anchor;
  if (!anchor) return { x: element.x, y: element.y, scaleX: 1, scaleY: 1, state: "free" };
  const frames = framesOf(frameFor(anchor));
  if (!frames.length) {
    const at = data?.at ?? { x: element.x, y: element.y };
    return { x: at.x, y: at.y, scaleX: 1, scaleY: 1, state: "lost" };
  }
  const place = (frame: AnchorFrame): PlaceCopy => {
    let scaleX: number;
    let scaleY: number;
    let top = frame.y;
    if (anchor.kind === "block") {
      scaleX = scaleY = ratio(frame.w, data?.w);
      // Beside a line the host found: the ink keeps its distance from that line, wherever the line is now.
      if (anchor.line && frame.line !== undefined && Number.isFinite(anchor.line.dy)) top = frame.line - anchor.line.dy * scaleY;
    } else {
      scaleX = ratio(frame.w, anchor.w);
      scaleY = ratio(frame.h, anchor.h);
    }
    return { x: frame.x + element.x * scaleX, y: top + element.y * scaleY, scaleX, scaleY };
  };
  const [first, ...rest] = frames.map(place);
  return { ...first!, state: "anchored", ...(rest.length ? { copies: rest } : {}) };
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
 * Anchors an element drawn at `absolute` (host coordinates) to `anchor`, which is at `frame` now. Returns a
 * copy with geometry relative to the frame and `customData.ensemble.anchor` and `at` set; a block anchor also
 * records the column width (`frame.w`) as `w`, and a node anchor the node's size; its x and y are measured from
 * the block's top-left (`frame.x`, `frame.y`) even when it keeps a line, whose `dy` the caller measured now. A
 * text anchor is stored as given: its `w`, `h` are the words' box the caller measured. The caller bumps the
 * version (see `touch`).
 */
export function anchorElement<T extends DrawingElement>(element: T, anchor: Anchor, frame: AnchorFrame, absolute: { x: number; y: number }): T {
  const { anchor: _old, w: _width, ...rest } = element.customData?.ensemble ?? {};
  let stored: Anchor;
  const extra: Pick<EnsembleData, "w"> = {};
  if (anchor.kind === "node") stored = { kind: "node", id: anchor.id, w: frame.w ?? anchor.w, h: frame.h ?? anchor.h } satisfies NodeAnchor;
  else if (anchor.kind === "block") {
    // A block anchor keeps the line it sits beside, when it has one.
    stored = { kind: "block", id: anchor.id, ...(anchor.line ? { line: { ...anchor.line } } : {}) } satisfies BlockAnchor;
    if (frame.w !== undefined && frame.w > 0) extra.w = frame.w;
  } else stored = { ...anchor } satisfies TextAnchor;
  const next = withEnsemble(element, { ...rest, ...extra, anchor: stored, at: { x: absolute.x, y: absolute.y } });
  next.x = absolute.x - frame.x;
  next.y = absolute.y - frame.y;
  return next;
}

/**
 * Makes an element free ink at `absolute`, or at its last absolute position (`at`) when not given: Show on a
 * lost mark, a deleted writing space's ink. Points keep their scale; a caller that wants the size the ink had
 * on screen applies the placement's scale first.
 */
export function freeElement<T extends DrawingElement>(element: T, absolute?: { x: number; y: number }): T {
  const data = element.customData?.ensemble;
  const position = absolute ?? data?.at ?? { x: element.x, y: element.y };
  const { anchor: _anchor, at: _at, w: _width, ...rest } = data ?? {};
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
 * The page block that ink which is not a text mark anchors to (build decision D1): the block its box overlaps
 * most in height; margin or gap ink goes to the nearest block at that height; ink below the last block goes
 * to the last block. `blocks` are top-level blocks in page coordinates, in any order. Null when the page has
 * no blocks.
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
 * The diagram node a stroke anchors to (build decision D3): a node whose box holds the stroke's whole box,
 * the smallest when nodes nest. Null for ink outside every node, which stays free.
 */
export function nodeAnchorFor(box: Box, nodes: readonly Rect[]): Rect | null {
  let best: Rect | null = null;
  for (const node of nodes) {
    const inside = box.x >= node.x && box.y >= node.y && box.x + box.w <= node.x + node.w && box.y + box.h <= node.y + node.h;
    if (inside && (!best || node.w * node.h < best.w * best.h)) best = node;
  }
  return best;
}

/** A line of a block as a host reads it: its words, and where they begin in the block's text. */
export interface BlockLineText {
  text: string;
  start: number;
}

/** A kept line found again: its index among the block's lines, and how sure (`findLineMatch`). */
export interface LineMatch {
  index: number;
  /** 4: its words and both neighbours; 3: its words and one; 1: words edited between both neighbours; 0: its words, unique and two or more, with neither neighbour. */
  rank: number;
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * The line a block anchor keeps (`BlockAnchor.line`), found again among a block's `lines`, top to bottom, and how
 * sure it is; null when no line is it. The page and the server's reader both use it. A side agrees when the line
 * beside it still reads as kept (the line before ends with `prefix`, the line after starts with `suffix`; no line
 * there for ""). A line with the kept words and a side that agrees is it, the more sides the better; failing that, a
 * line whose words were edited is it when both sides agree, since the line between the same two lines is that line;
 * failing that, the only line with the kept words when they are two words or more ("Yes" twice in a list is not
 * enough to tell). Among equals, the nearest to where it began. Otherwise null: the ink stays where it was drawn in
 * the block rather than move onto another line that only has the same words.
 */
export function findLineMatch(lines: readonly BlockLineText[], line: Pick<AnchorLine, "quote" | "prefix" | "suffix" | "start">): LineMatch | null {
  const agrees = (kept: string | undefined, beside: BlockLineText | undefined, side: "before" | "after") => {
    if (kept === undefined) return false;
    if (!beside) return kept === "";
    return kept !== "" && (side === "before" ? beside.text.endsWith(kept) : beside.text.startsWith(kept));
  };
  let best = -1;
  let bestRank = 0;
  const same: number[] = [];
  lines.forEach((candidate, index) => {
    const sides = Number(agrees(line.prefix, lines[index - 1], "before")) + Number(agrees(line.suffix, lines[index + 1], "after"));
    const words = storableSlice(candidate.text, 0, QUOTE_MAX) === line.quote;
    if (words) same.push(index);
    const rank = words ? (sides ? 2 + sides : 0) : sides === 2 ? 1 : 0;
    if (!rank) return;
    if (rank > bestRank || (rank === bestRank && Math.abs(candidate.start - line.start) < Math.abs(lines[best]!.start - line.start))) {
      best = index;
      bestRank = rank;
    }
  });
  if (best >= 0) return { index: best, rank: bestRank };
  if (same.length === 1 && wordCount(line.quote) >= 2) return { index: same[0]!, rank: 0 };
  return null;
}

/** The index of a kept line found again (`findLineMatch`), or -1. */
export function findLineIndex(lines: readonly BlockLineText[], line: Pick<AnchorLine, "quote" | "prefix" | "suffix" | "start">): number {
  return findLineMatch(lines, line)?.index ?? -1;
}

/**
 * Anchor ids an element depends on, for the server's lost-ink sweep: a page's block ids, or a diagram's
 * node ids. Empty for free ink.
 */
export function anchorIds(element: StoredElement): { block?: string; node?: string } {
  const anchor = anchorOf(element);
  if (!anchor) return {};
  if (anchor.kind === "node") return { node: anchor.id };
  return { block: anchorBlock(anchor)! };
}
