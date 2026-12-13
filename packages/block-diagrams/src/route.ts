import { ARROW_HEAD, LINE_WIDTH, type Curve, type DiagramEdge, type DiagramModel, type LayoutBox, type PortName, type ShapeId } from "./model.js";
import { DRAWING_STEPS, STUB, routeAround, simplify, type RouteBudget } from "./avoid.js";
import { closestPorts, edgeLabelSize, outlineSize, shapeGeometry, type Point } from "./shapes.js";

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
  /** Points the line passes through (`via`). */
  via?: Point[] | null;
  /** A route already found around the blocks (`routeAll`), ends included. Elbow lines only. */
  path?: Point[] | null;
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

/**
 * A right-angle path from `a` through every waypoint to `b`. It leaves `a` and enters `b` straight
 * along their ports (with a short stub when the next point is behind the port), and turns once
 * between two points that are not in line.
 */
export function orthoThrough(a: Point, aPort: PortName, via: Point[], b: Point, bPort: PortName): Point[] {
  const out: Point[] = [a];
  const ahead = (from: Point, port: PortName, point: Point) => (point.x - from.x) * DIRECTION[port].x + (point.y - from.y) * DIRECTION[port].y > 4;
  const first = via[0] ?? b;
  let cur = a;
  let axis: "h" | "v" = horizontalAt(aPort, a, first) ? "h" : "v";
  if (!ahead(a, aPort, first)) {
    cur = add(a, scale(DIRECTION[aPort], STUB));
    out.push(cur);
    axis = axis === "h" ? "v" : "h";
  }
  const reach = (point: Point) => {
    const sameX = Math.abs(point.x - cur.x) < 0.5;
    const sameY = Math.abs(point.y - cur.y) < 0.5;
    if (sameX || sameY) axis = sameX ? "h" : "v";
    else out.push(axis === "h" ? { x: point.x, y: cur.y } : { x: cur.x, y: point.y });
    out.push(point);
    cur = point;
  };
  for (const point of via) reach(point);
  // Into `b` along its port: the last run lies on the port's axis, the one before it across it.
  const endAxis: "h" | "v" = horizontalAt(bPort, b, cur) ? "h" : "v";
  if (ahead(b, bPort, cur)) {
    const off = endAxis === "h" ? Math.abs(cur.y - b.y) : Math.abs(cur.x - b.x);
    if (off >= 0.5) {
      if (axis !== endAxis) out.push(endAxis === "h" ? { x: cur.x, y: b.y } : { x: b.x, y: cur.y });
      else {
        // Leaving along the same axis as the way in: a step half way across.
        const mid = endAxis === "h" ? (cur.x + b.x) / 2 : (cur.y + b.y) / 2;
        out.push(endAxis === "h" ? { x: mid, y: cur.y } : { x: cur.x, y: mid }, endAxis === "h" ? { x: mid, y: b.y } : { x: b.x, y: mid });
      }
    }
  } else {
    // Behind the port: round to a stub in front of it, so the line never runs through the block.
    const stub = add(b, scale(DIRECTION[bPort], STUB));
    if (axis !== endAxis) {
      const mid = endAxis === "h" ? { x: cur.x, y: (cur.y + stub.y) / 2 } : { x: (cur.x + stub.x) / 2, y: cur.y };
      out.push(mid);
      cur = mid;
      axis = endAxis;
    }
    reach(stub);
  }
  out.push(b);
  return simplify(out);
}

/**
 * Move one run of a right-angle line sideways to `to`, as a person drags it. A run attached to an
 * end gets a short stub first, so the end still leaves its block straight. Returns the new corners
 * (the `via` to save), the ends left out.
 */
export function moveRun(points: Point[], index: number, to: Point): Point[] {
  const next = points.map((point) => ({ ...point }));
  let at = index;
  const stub = (from: Point, toward: Point) => add(from, scale(unit(sub(toward, from)), Math.min(STUB, length(sub(toward, from)) / 2)));
  if (at === next.length - 2) {
    const end = stub(next[at + 1]!, next[at]!);
    next.splice(at + 1, 0, { ...end }, end);
  }
  if (at === 0) {
    const start = stub(next[0]!, next[1]!);
    next.splice(1, 0, start, { ...start });
    at = 2;
  }
  const a = next[at]!;
  const b = next[at + 1]!;
  if (Math.abs(a.y - b.y) < 0.5) {
    a.y = Math.round(to.y);
    b.y = Math.round(to.y);
  } else {
    a.x = Math.round(to.x);
    b.x = Math.round(to.x);
  }
  return simplify(next).slice(1, -1).map((point) => ({ x: r2(point.x), y: r2(point.y) }));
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

  /** A curve through every point, leaving and entering along the ports. */
  const smooth = (points: Point[]) => {
    const segments: Array<[Point, Point, Point, Point]> = [];
    for (let index = 0; index < points.length - 1; index += 1) {
      const p1 = points[index]!;
      const p2 = points[index + 1]!;
      const reach = length(sub(p2, p1)) / 3;
      const c1 = index === 0 ? add(p1, scale(DIRECTION[input.fromPort], reach)) : add(p1, scale(sub(p2, points[index - 1]!), 1 / 6));
      const c2 = index === points.length - 2 ? add(p2, scale(DIRECTION[input.toPort], reach)) : sub(p2, scale(sub(points[index + 2]!, p1), 1 / 6));
      segments.push([p1, c1, c2, p2]);
    }
    const first = unit(sub(segments[0]![1], a), unit(sub(b, a)));
    const last = unit(sub(b, segments[segments.length - 1]![2]), unit(sub(b, a)));
    if (startArrow) heads.push(arrowhead(a, scale(first, -1), head, width));
    if (endArrow) heads.push(arrowhead(b, last, head, width));
    const start = startArrow ? add(a, scale(first, pull)) : a;
    const end = endArrow ? add(b, scale(last, -pull)) : b;
    const d = `M ${pt(start)} ${segments.map(([, c1, c2, p2], index) => `C ${pt(c1)} ${pt(c2)} ${pt(index === segments.length - 1 ? end : p2)}`).join(" ")}`;
    const sampled = segments.flatMap((segment, index) => sampleCubic(...segment, 12).slice(index ? 1 : 0));
    return finish(d, sampled, points[1] ?? pointAlong(sampled, 0.5), true);
  };
  const via = !input.loop && input.via?.length ? input.via : null;

  if (input.loop && input.fromPort === input.toPort) {
    // Both ends on one side (above the block unless that side is taken): out on one side of the
    // port, round, and back in on the other, flaring out so it reads as a loop and not a hairpin.
    const out = DIRECTION[input.fromPort];
    const across = unit(sub(b, a), { x: -out.y, y: out.x });
    const reach = 30 + Math.abs(lane) * 1.6;
    const c1 = add(a, add(scale(out, reach), scale(across, -reach * 0.55)));
    const c2 = add(b, add(scale(out, reach), scale(across, reach * 0.55)));
    return cubic(c1, c2, cubicAt(a, c1, c2, b, 0.5));
  }

  if (input.loop) {
    // Out of one port and back into the other, around the outside of the block.
    const reach = 34 + Math.abs(lane) * 1.6 + Math.max(0, length(sub(b, a)) * 0.25);
    const c1 = add(a, scale(DIRECTION[input.fromPort], reach));
    const c2 = add(b, scale(DIRECTION[input.toPort], reach));
    return cubic(c1, c2, cubicAt(a, c1, c2, b, 0.5));
  }

  if (input.curve === "elbow") {
    if (via) {
      const points = orthoThrough(a, input.fromPort, via, b, input.toPort);
      return polyline(points, 8, pointAlong(points, 0.5), true);
    }
    if (input.path && input.path.length >= 2) return polyline(input.path, 8, pointAlong(input.path, 0.5), true);
    const route = elbowPoints({ ...input, from: a, to: b }, bend);
    return polyline(route.points, 8, route.label, route.bendable);
  }
  if (via) return input.curve === "curved" ? smooth([a, ...via, b]) : polyline([a, ...via, b], 0, via[0]!, true);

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

/** The ports clockwise round a block, so a loop's two ends sit either side of one port. */
const CLOCKWISE: PortName[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];

/** How far either side of its port a loop's ends sit, in px, at most. */
const LOOP_GAP = 14;

/** A loop's two ends on one side: just before `port` (going clockwise) and just after it. */
function loopEnds(shape: ShapeId, box: LayoutBox, port: PortName): { from: Point; to: Point } {
  const index = CLOCKWISE.indexOf(port);
  const at = portPoint(shape, box, port);
  const before = portPoint(shape, box, CLOCKWISE[(index + 7) % 8]!);
  const after = portPoint(shape, box, CLOCKWISE[(index + 1) % 8]!);
  const toward = (other: Point) => {
    const span = length(sub(other, at));
    const t = span < 1e-6 ? 0 : Math.min(0.6, LOOP_GAP / span);
    return { x: r2(at.x + (other.x - at.x) * t), y: r2(at.y + (other.y - at.y) * t) };
  };
  return { from: toward(before), to: toward(after) };
}

/**
 * Both ends of a line: the ports it names, or the facing sides of the two blocks. A loop (a line
 * from a block back to itself) sits on one side, `loopSide` (above unless said otherwise), with
 * its ends either side of that port; one named port puts it on that side, and two different named
 * ports run it from one to the other. `spread` sends a line out of the side next to the facing
 * one (a decision's second branch).
 */
export function edgeEnds(
  from: { shape: ShapeId; box: LayoutBox; port: PortName | null },
  to: { shape: ShapeId; box: LayoutBox; port: PortName | null },
  options: { loop?: boolean; loopSide?: PortName; spread?: boolean; toward?: { from: Point; to: Point } } = {},
): { from: Point; to: Point; fromPort: PortName; toPort: PortName } {
  if (options.loop) {
    const side = from.port ?? to.port ?? options.loopSide ?? "n";
    const fromPort = from.port ?? side;
    const toPort = to.port ?? side;
    if (fromPort === toPort) return { ...loopEnds(from.shape, from.box, fromPort), fromPort, toPort };
    return { from: portPoint(from.shape, from.box, fromPort), to: portPoint(to.shape, to.box, toPort), fromPort, toPort };
  }
  const picked = closestPorts({ shape: from.shape, ...from.box }, { shape: to.shape, ...to.box });
  // A line with waypoints leaves towards its first one and arrives from its last one.
  const auto = options.toward ? facing(from.box, options.toward.from) : options.spread ? sideways(picked.from, from.box, to.box) : picked.from;
  const fromPort = from.port ?? auto;
  const toPort = to.port ?? (options.toward ? facing(to.box, options.toward.to) : picked.to);
  return { from: portPoint(from.shape, from.box, fromPort), to: portPoint(to.shape, to.box, toPort), fromPort, toPort };
}

/** The side of a box that faces a point. */
function facing(box: LayoutBox, point: Point): PortName {
  const dx = point.x - (box.x + box.w / 2);
  const dy = point.y - (box.y + box.h / 2);
  if (Math.abs(dy) / Math.max(1, box.h) >= Math.abs(dx) / Math.max(1, box.w)) return dy >= 0 ? "s" : "n";
  return dx >= 0 ? "e" : "w";
}

/** How far a loop's label reaches back over the loop's far end, in px. */
export const LOOP_LABEL_OVERLAP = 12;

/** Room between two lines that join the same two blocks. */
export const LANE = 14;

export interface RouteHint {
  /** Px to the side of the straight path, so lines between the same blocks never sit on each other. */
  lane: number;
  loop: boolean;
  /** A decision's second branch out of the same side leaves from the side next to it. */
  spread: boolean;
  /** A loop's side: above the block, or the first of right, left and below that no other line uses. */
  side?: PortName;
}

/** Where a loop goes, in order of preference: above, then right, left, below. */
const LOOP_SIDES: PortName[] = ["n", "e", "w", "s"];

/** The main sides a port touches: a corner touches two. */
function sidesOf(port: PortName): PortName[] {
  return port.length === 1 ? [port] : [port[0] as PortName, port[1] as PortName];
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
  // A loop goes above its block unless another line meets the block there.
  const looped = new Set(ids.filter((id) => hints[id]!.loop).map((id) => model.edges[id]!.from.node));
  for (const nodeId of looped) {
    const node = model.nodes[nodeId];
    const box = boxes[nodeId];
    if (!node || !box) continue;
    const used = new Set<PortName>();
    for (const id of ids) {
      const edge = model.edges[id]!;
      if (hints[id]!.loop) continue;
      const mine = edge.from.node === nodeId ? edge.from : edge.to.node === nodeId ? edge.to : null;
      const otherId = edge.from.node === nodeId ? edge.to.node : edge.from.node;
      const other = model.nodes[otherId];
      const otherBox = boxes[otherId];
      if (!mine) continue;
      const port = mine.port ?? (other && otherBox ? closestPorts({ shape: node.shape, ...box }, { shape: other.shape, ...otherBox }).from : null);
      if (port) for (const side of sidesOf(port)) used.add(side);
    }
    const side = LOOP_SIDES.find((candidate) => !used.has(candidate)) ?? "n";
    for (const id of ids) if (hints[id]!.loop && model.edges[id]!.from.node === nodeId) hints[id]!.side = side;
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

type Placed = { shape: ShapeId; box: LayoutBox };

/**
 * One line as it is drawn: its ends (the ports it names, or picked) and its route, from the line,
 * the two blocks and its hint. `extra` overrides what is being dragged (a bend, a label spot,
 * waypoints) and passes a route found around the blocks.
 */
export function drawLine(
  edge: DiagramEdge,
  from: Placed,
  to: Placed,
  hint: RouteHint | undefined,
  extra: { path?: Point[] | null; at?: number | null; bend?: number; via?: Point[] | null } = {},
): { ends: ReturnType<typeof edgeEnds>; route: EdgeRoute } {
  const via = extra.via !== undefined ? extra.via : edge.via ?? null;
  const loop = hint?.loop ?? edge.from.node === edge.to.node;
  const toward = via?.length && !loop ? { from: via[0]!, to: via[via.length - 1]! } : undefined;
  const ends = edgeEnds({ shape: from.shape, box: from.box, port: edge.from.port }, { shape: to.shape, box: to.box, port: edge.to.port }, { loop, loopSide: hint?.side, spread: hint?.spread, toward });
  const at = extra.at !== undefined ? extra.at : edge.at;
  const route = edgeRoute({
    ...ends,
    curve: edge.curve,
    bend: extra.bend ?? edge.bend,
    width: edge.width,
    head: edge.head,
    arrows: edge.arrow,
    at,
    lane: hint?.lane,
    loop,
    via,
    path: extra.path,
  });
  // A loop's label at its far end: centred on it above or below the block, and pushed out past it
  // on the left or right, so a wide label never covers the block.
  if (loop && ends.fromPort === ends.toPort && edge.label.trim() && (at ?? 0.5) === 0.5) {
    const pill = edgeLabelSize(edge.label, edge.font, edge.wrap);
    const out = DIRECTION[ends.fromPort];
    const push = Math.max(0, Math.abs(out.x) * pill.w / 2 + Math.abs(out.y) * pill.h / 2 - LOOP_LABEL_OVERLAP);
    route.label = { x: r2(route.label.x + out.x * push), y: r2(route.label.y + out.y * push) };
  }
  return { ends, route };
}

/** The ports a line's ends are on now: the ones it names, or the ones picked for it. */
export function currentPorts(model: DiagramModel, id: string): { from: PortName; to: PortName } | null {
  const edge = model.edges[id];
  const from = edge && model.nodes[edge.from.node];
  const to = edge && model.nodes[edge.to.node];
  const fromBox = edge && model.layout[edge.from.node];
  const toBox = edge && model.layout[edge.to.node];
  if (!edge || !from || !to || !fromBox || !toBox) return null;
  const { ends } = drawLine(edge, { shape: from.shape, box: fromBox }, { shape: to.shape, box: toBox }, routeHints(model, model.layout)[id]);
  return { from: ends.fromPort, to: ends.toPort };
}

/**
 * Routes around the blocks for elbow lines that have no waypoints or bend of their own, one after
 * another, so later lines keep off stretches earlier ones took. Lines a person shaped, straight
 * and curved lines, and loops are drawn as they are.
 */
export function routeAll(model: DiagramModel, boxes: Record<string, LayoutBox>, hints: Record<string, RouteHint> = routeHints(model, boxes)): Record<string, Point[]> {
  const obstacles = [...Object.keys(model.nodes), ...Object.keys(model.texts)].flatMap((id) => (boxes[id] ? [boxes[id]!] : []));
  const jobs: Array<{ id: string; a: Point; aPort: PortName; b: Point; bPort: PortName }> = [];
  const ids = Object.keys(model.edges).sort((a, b) => edgeRank(a) - edgeRank(b) || a.localeCompare(b));
  for (const id of ids) {
    const edge = model.edges[id]!;
    const hint = hints[id];
    if (edge.curve !== "elbow" || edge.via?.length || edge.bend || hint?.loop) continue;
    const from = model.nodes[edge.from.node];
    const to = model.nodes[edge.to.node];
    const fromBox = boxes[edge.from.node];
    const toBox = boxes[edge.to.node];
    if (!from || !to || !fromBox || !toBox) continue;
    const ends = edgeEnds({ shape: from.shape, box: fromBox, port: edge.from.port }, { shape: to.shape, box: toBox, port: edge.to.port }, { spread: hint?.spread });
    const lane = hint?.lane ?? 0;
    const a = lane ? add(ends.from, laneShift(ends.fromPort, lane, "from")) : ends.from;
    const b = lane ? add(ends.to, laneShift(ends.toPort, lane, "to")) : ends.to;
    jobs.push({ id, a, aPort: ends.fromPort, b, bPort: ends.toPort });
  }
  if (!jobs.length) return {};
  // The same blocks in the same places give the same routes: a rename, a colour or a label edit
  // does not route again.
  const key = JSON.stringify([obstacles.map((box) => [r2(box.x), r2(box.y), r2(box.w), r2(box.h)]), jobs.map((job) => [job.id, r2(job.a.x), r2(job.a.y), job.aPort, r2(job.b.x), r2(job.b.y), job.bPort])]);
  const cached = ROUTES.get(key);
  if (cached) {
    ROUTES.delete(key);
    ROUTES.set(key, cached);
    return cached;
  }
  const used = new Map<string, number>();
  // One budget for the whole drawing: a crowded diagram falls back to plain elbows instead of stalling.
  const budget: RouteBudget = { left: DRAWING_STEPS };
  const paths: Record<string, Point[]> = {};
  for (const job of jobs) {
    if (budget.left <= 0) break;
    const path = routeAround(job.a, job.aPort, job.b, job.bPort, obstacles, used, budget);
    if (path) paths[job.id] = path;
  }
  ROUTES.set(key, paths);
  if (ROUTES.size > 24) ROUTES.delete(ROUTES.keys().next().value!);
  return paths;
}

/** Recent drawings' routes, by their blocks' positions and their lines' ends. */
const ROUTES = new Map<string, Record<string, Point[]>>();
