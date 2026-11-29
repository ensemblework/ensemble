import { ARROW_HEAD, LINE_WIDTH, type Curve, type DiagramModel, type LayoutBox, type PortName, type ShapeId } from "./model.js";
import { closestPorts, outlineSize, shapeGeometry, type Point } from "./shapes.js";

/**
 * How a line is drawn between two ports: its path, where its label and bend handle sit, and its
 * arrowheads. The canvas and the SVG export both draw from this, so a bent or thick line looks
 * the same in both. The stroke stops under each arrowhead so a thick line never pokes past the tip.
 */
export interface RouteInput {
  from: Point;
  to: Point;
  fromPort: PortName;
  toPort: PortName;
  curve: Curve;
  bend?: number;
  width?: number | null;
  head?: number | null;
  arrows: { start: "none" | "arrow"; end: "none" | "arrow" };
  /** Where the label sits along the line, 0 to 1. Default the middle. */
  at?: number | null;
  /** A line between two blocks that also have other lines between them: its own lane, this many px to the side. */
  lane?: number;
  /** A line from a block back to itself: a loop outside the block, between its two ports. */
  loop?: boolean;
}

export interface EdgeRoute {
  /** The stroke. */
  d: string;
  /** Where the label sits (`at` along the line). */
  label: Point;
  /** The middle of the line, where the bend handle sits. */
  handle: Point;
  /** The line as a polyline, curves sampled, for placing and dragging the label along it. */
  points: Point[];
  /** Filled arrowheads, as closed paths. */
  heads: string[];
  /** An elbow from a side to a top or bottom has one corner and no middle run to move. */
  bendable: boolean;
  width: number;
  head: number;
}

const DIAGONAL = Math.SQRT1_2;
const DIRECTION: Record<PortName, Point> = {
  n: { x: 0, y: -1 },
  s: { x: 0, y: 1 },
  e: { x: 1, y: 0 },
  w: { x: -1, y: 0 },
  ne: { x: DIAGONAL, y: -DIAGONAL },
  se: { x: DIAGONAL, y: DIAGONAL },
  sw: { x: -DIAGONAL, y: DIAGONAL },
  nw: { x: -DIAGONAL, y: -DIAGONAL },
};

/** Within this many px of straight, a bend snaps back to 0. */
export const BEND_SNAP = 6;

const r2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const scale = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const length = (a: Point) => Math.hypot(a.x, a.y);
const unit = (a: Point, fallback: Point = { x: 1, y: 0 }): Point => {
  const size = length(a);
  return size < 1e-6 ? fallback : { x: a.x / size, y: a.y / size };
};
const pt = (a: Point) => `${r2(a.x)} ${r2(a.y)}`;

/** Unit vector to the left of a → b; a positive bend pulls the line's middle that way. */
function normal(a: Point, b: Point): Point {
  const d = unit(sub(b, a));
  return { x: -d.y, y: d.x };
}

function cubicAt(a: Point, c1: Point, c2: Point, b: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  };
}

/** Which way an elbow leaves a port: sideways for e/w, up or down for n/s, the longer way for a corner. */
function horizontalAt(port: PortName, a: Point, b: Point): boolean {
  if (port === "e" || port === "w") return true;
  if (port === "n" || port === "s") return false;
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
}

function elbowPoints(input: RouteInput, bend: number): { points: Point[]; label: Point; bendable: boolean } {
  const { from: a, to: b } = input;
  const fromH = horizontalAt(input.fromPort, a, b);
  const toH = horizontalAt(input.toPort, b, a);
  if (fromH && toH) {
    const mx = (a.x + b.x) / 2 + bend;
    return { points: [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b], label: { x: mx, y: (a.y + b.y) / 2 }, bendable: true };
  }
  if (!fromH && !toH) {
    const my = (a.y + b.y) / 2 + bend;
    return { points: [a, { x: a.x, y: my }, { x: b.x, y: my }, b], label: { x: (a.x + b.x) / 2, y: my }, bendable: true };
  }
  const corner = fromH ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  return { points: [a, corner, b], label: corner, bendable: false };
}

function dedupe(points: Point[]): Point[] {
  return points.filter((point, index) => index === 0 || length(sub(point, points[index - 1]!)) > 0.5);
}

/** A polyline with its corners rounded. */
function roundedPolyline(points: Point[], radius: number): string {
  if (points.length < 3) return `M ${pt(points[0]!)} L ${pt(points[points.length - 1]!)}`;
  const parts = [`M ${pt(points[0]!)}`];
  for (let index = 1; index < points.length - 1; index += 1) {
    const prev = points[index - 1]!;
    const corner = points[index]!;
    const next = points[index + 1]!;
    const r = Math.min(radius, length(sub(corner, prev)) / 2, length(sub(next, corner)) / 2);
    const enter = add(corner, scale(unit(sub(prev, corner)), r));
    const leave = add(corner, scale(unit(sub(next, corner)), r));
    parts.push(`L ${pt(enter)}`, `Q ${pt(corner)} ${pt(leave)}`);
  }
  parts.push(`L ${pt(points[points.length - 1]!)}`);
  return parts.join(" ");
}

function arrowhead(tip: Point, direction: Point, head: number, width: number): string {
  const back = add(tip, scale(direction, -head));
  const side = { x: -direction.y, y: direction.x };
  const half = head * 0.42 + width * 0.35;
  return `M ${pt(tip)} L ${pt(add(back, scale(side, half)))} L ${pt(add(back, scale(side, -half)))} Z`;
}

/** Lengths of a polyline's segments and their total. */
function measure(points: Point[]): { lengths: number[]; total: number } {
  const lengths = points.slice(1).map((point, index) => length(sub(point, points[index]!)));
  return { lengths, total: lengths.reduce((sum, item) => sum + item, 0) };
}

/** The point `t` (0 to 1) of the way along a polyline. */
export function pointAlong(points: Point[], t: number): Point {
  if (points.length < 2) return points[0] ?? { x: 0, y: 0 };
  const { lengths, total } = measure(points);
  let left = clamp(t, 0, 1) * total;
  for (let index = 0; index < lengths.length; index += 1) {
    const span = lengths[index]!;
    if (left <= span || index === lengths.length - 1) {
      const k = span < 1e-6 ? 0 : clamp(left / span, 0, 1);
      const a = points[index]!;
      const b = points[index + 1]!;
      return { x: r2(a.x + (b.x - a.x) * k), y: r2(a.y + (b.y - a.y) * k) };
    }
    left -= span;
  }
  return points[points.length - 1]!;
}

/** How far along a polyline (0 to 1) the point nearest to `point` is. */
export function nearestAlong(points: Point[], point: Point): number {
  const { lengths, total } = measure(points);
  if (total < 1e-6) return 0.5;
  let best = { distance: Infinity, at: 0.5 };
  let walked = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const span = lengths[index]!;
    const k = span < 1e-6 ? 0 : clamp(((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (span * span), 0, 1);
    const at = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    const distance = length(sub(point, at));
    if (distance < best.distance) best = { distance, at: (walked + span * k) / total };
    walked += span;
  }
  return Math.round(best.at * 100) / 100;
}

function sampleCubic(a: Point, c1: Point, c2: Point, b: Point, steps = 24): Point[] {
  return Array.from({ length: steps + 1 }, (_, index) => cubicAt(a, c1, c2, b, index / steps));
}

/** Along the side a port is on, turning the same way at both ends, so two lanes never cross. */
function laneShift(port: PortName, lane: number, end: "from" | "to"): Point {
  const out = DIRECTION[port];
  const along = { x: -out.y, y: out.x };
  return scale(along, end === "from" ? lane : -lane);
}

export function edgeRoute(input: RouteInput): EdgeRoute {
  const width = clamp(input.width ?? LINE_WIDTH.default, LINE_WIDTH.min, LINE_WIDTH.max);
  const head = clamp(input.head ?? ARROW_HEAD.default, ARROW_HEAD.min, ARROW_HEAD.max);
  const bend = input.bend ?? 0;
  const lane = input.lane ?? 0;
  const a = lane && !input.loop ? add(input.from, laneShift(input.fromPort, lane, "from")) : input.from;
  const b = lane && !input.loop ? add(input.to, laneShift(input.toPort, lane, "to")) : input.to;
  const pull = head * 0.8;
  const heads: string[] = [];
  const startArrow = input.arrows.start === "arrow";
  const endArrow = input.arrows.end === "arrow";
  const at = input.at ?? 0.5;
  const finish = (d: string, points: Point[], handle: Point, bendable: boolean): EdgeRoute => ({
    d,
    label: pointAlong(points, at),
    handle: { x: r2(handle.x), y: r2(handle.y) },
    points,
    heads,
    bendable,
    width,
    head,
  });
  /** A polyline with arrowheads, the stroke stopping under each head. */
  const polyline = (raw: Point[], radius: number, handle: Point, bendable: boolean) => {
    const points = dedupe(raw);
    if (points.length < 2) points.push(b);
    const first = unit(sub(points[1]!, points[0]!), DIRECTION[input.fromPort]);
    const last = unit(sub(points[points.length - 1]!, points[points.length - 2]!), scale(DIRECTION[input.toPort], -1));
    if (startArrow) heads.push(arrowhead(points[0]!, scale(first, -1), head, width));
    if (endArrow) heads.push(arrowhead(points[points.length - 1]!, last, head, width));
    const drawn = points.map((point) => ({ ...point }));
    if (startArrow) drawn[0] = add(points[0]!, scale(first, Math.max(0, Math.min(pull, length(sub(points[1]!, points[0]!)) - 0.5))));
    if (endArrow) drawn[drawn.length - 1] = add(points[points.length - 1]!, scale(last, -Math.max(0, Math.min(pull, length(sub(points[points.length - 1]!, points[points.length - 2]!)) - 0.5))));
    const d = radius > 0 ? roundedPolyline(drawn, radius) : `M ${drawn.map(pt).join(" L ")}`;
    return finish(d, points, handle, bendable);
  };
  /** A cubic with arrowheads. */
  const cubic = (c1: Point, c2: Point, handle: Point) => {
    const first = unit(sub(c1, a), unit(sub(b, a)));
    const last = unit(sub(b, c2), unit(sub(b, a)));
    if (startArrow) heads.push(arrowhead(a, scale(first, -1), head, width));
    if (endArrow) heads.push(arrowhead(b, last, head, width));
    const start = startArrow ? add(a, scale(first, pull)) : a;
    const end = endArrow ? add(b, scale(last, -pull)) : b;
    return finish(`M ${pt(start)} C ${pt(c1)} ${pt(c2)} ${pt(end)}`, sampleCubic(a, c1, c2, b), handle, !input.loop);
  };

  if (input.loop) {
    // Out of one port and back into the other, around the outside of the block.
    const reach = 34 + Math.abs(lane) * 1.6 + Math.max(0, length(sub(b, a)) * 0.25);
    const c1 = add(a, scale(DIRECTION[input.fromPort], reach));
    const c2 = add(b, scale(DIRECTION[input.toPort], reach));
    return cubic(c1, c2, cubicAt(a, c1, c2, b, 0.5));
  }

  if (input.curve === "elbow") {
    const route = elbowPoints({ ...input, from: a, to: b }, bend);
    return polyline(route.points, 8, route.label, route.bendable);
  }

  const n = normal(a, b);
  const middle = scale(add(a, b), 0.5);
  if (input.curve === "curved") {
    const reach = clamp(length(sub(b, a)) * 0.42, 24, 220);
    const shift = scale(n, (bend * 4) / 3);
    const c1 = add(add(a, scale(DIRECTION[input.fromPort], reach)), shift);
    const c2 = add(add(b, scale(DIRECTION[input.toPort], reach)), shift);
    return cubic(c1, c2, cubicAt(a, c1, c2, b, 0.5));
  }

  // Straight stays straight: a bent straight line turns once, at the point its middle was pulled to.
  if (Math.abs(bend) < 0.5) return polyline([a, b], 0, middle, true);
  const corner = add(middle, scale(n, bend));
  return polyline([a, corner, b], 0, corner, true);
}

/** The bend that puts a line's middle at `point` (where the handle was dragged to). */
export function bendFromPoint(input: Omit<RouteInput, "bend" | "arrows" | "width" | "head">, point: Point): number {
  const { from: a, to: b } = input;
  let bend = 0;
  if (input.curve === "elbow") {
    const fromH = horizontalAt(input.fromPort, a, b);
    const toH = horizontalAt(input.toPort, b, a);
    if (fromH && toH) bend = point.x - (a.x + b.x) / 2;
    else if (!fromH && !toH) bend = point.y - (a.y + b.y) / 2;
  } else {
    const n = normal(a, b);
    const middle = scale(add(a, b), 0.5);
    bend = (point.x - middle.x) * n.x + (point.y - middle.y) * n.y;
  }
  return Math.abs(bend) < BEND_SNAP ? 0 : Math.round(bend);
}

/** Where a port sits on a placed block. A person's ports are on the figure, not the label under it. */
export function portPoint(shape: ShapeId, box: LayoutBox, port: PortName): Point {
  const drawn = outlineSize(shape, box.w, box.h);
  const at = shapeGeometry(shape, drawn.w, drawn.h).ports[port];
  return { x: box.x + at.x, y: box.y + at.y };
}

/** The port at a right angle to `port`, on the side facing `toward`. */
function sideways(port: PortName, from: LayoutBox, toward: LayoutBox): PortName {
  const dx = toward.x + toward.w / 2 - (from.x + from.w / 2);
  const dy = toward.y + toward.h / 2 - (from.y + from.h / 2);
  if (port === "n" || port === "s") return dx >= 0 ? "e" : "w";
  return dy >= 0 ? "s" : "n";
}

/**
 * Both ends of a line: the ports it names, or the facing sides of the two blocks. A loop leaves
 * the top and comes back into the right side unless it names its ports. `spread` sends a line out
 * of the side next to the facing one (a decision's second branch).
 */
export function edgeEnds(
  from: { shape: ShapeId; box: LayoutBox; port: PortName | null },
  to: { shape: ShapeId; box: LayoutBox; port: PortName | null },
  options: { loop?: boolean; spread?: boolean } = {},
): { from: Point; to: Point; fromPort: PortName; toPort: PortName } {
  const picked = options.loop ? { from: "n" as PortName, to: "e" as PortName } : closestPorts({ shape: from.shape, ...from.box }, { shape: to.shape, ...to.box });
  const auto = options.spread && !options.loop ? sideways(picked.from, from.box, to.box) : picked.from;
  const fromPort = from.port ?? auto;
  const toPort = to.port ?? picked.to;
  return { from: portPoint(from.shape, from.box, fromPort), to: portPoint(to.shape, to.box, toPort), fromPort, toPort };
}

/** Room between two lines that join the same two blocks. */
export const LANE = 14;

export interface RouteHint {
  /** Px to the side of the straight path, so lines between the same blocks never sit on each other. */
  lane: number;
  loop: boolean;
  /** A decision's second branch out of the same side leaves from the side next to it. */
  spread: boolean;
}

/**
 * What a line needs to know about the others before it is drawn: its lane among lines between
 * the same two blocks (or loops on one block), and whether it is a second branch out of the same
 * point of a diamond. `boxes` are where the blocks are drawn.
 */
export function routeHints(model: DiagramModel, boxes: Record<string, LayoutBox>): Record<string, RouteHint> {
  const hints: Record<string, RouteHint> = {};
  const pairs = new Map<string, string[]>();
  const ids = Object.keys(model.edges).sort((a, b) => edgeRank(a) - edgeRank(b) || a.localeCompare(b));
  for (const id of ids) {
    const edge = model.edges[id]!;
    const loop = edge.from.node === edge.to.node;
    hints[id] = { lane: 0, loop, spread: false };
    const key = [edge.from.node, edge.to.node].sort().join("\u0000");
    pairs.set(key, [...(pairs.get(key) ?? []), id]);
  }
  for (const members of pairs.values()) {
    if (members.length < 2) continue;
    members.forEach((id, index) => {
      const edge = model.edges[id]!;
      if (hints[id]!.loop) {
        hints[id]!.lane = index * LANE;
        return;
      }
      const offset = (index - (members.length - 1) / 2) * LANE;
      // The same side for both ways round: measured from the block that sorts first.
      hints[id]!.lane = edge.from.node <= edge.to.node ? offset : -offset;
    });
  }
  for (const [nodeId, node] of Object.entries(model.nodes)) {
    const box = boxes[nodeId];
    if (node.shape !== "diamond" || !box) continue;
    const sides = new Map<PortName, Array<{ id: string; off: number }>>();
    for (const id of ids) {
      const edge = model.edges[id]!;
      const other = boxes[edge.to.node];
      const target = model.nodes[edge.to.node];
      if (edge.from.node !== nodeId || edge.from.port || hints[id]!.loop || !other || !target) continue;
      const port = closestPorts({ shape: node.shape, ...box }, { shape: target.shape, ...other }).from;
      const dx = other.x + other.w / 2 - (box.x + box.w / 2);
      const dy = other.y + other.h / 2 - (box.y + box.h / 2);
      sides.set(port, [...(sides.get(port) ?? []), { id, off: Math.abs(port === "n" || port === "s" ? dx : dy) }]);
    }
    for (const branches of sides.values()) {
      if (branches.length < 2) continue;
      branches.sort((a, b) => a.off - b.off);
      for (const branch of branches.slice(1)) hints[branch.id]!.spread = true;
    }
  }
  return hints;
}

function edgeRank(id: string): number {
  const match = /^e(\d+)$/.exec(id);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}
