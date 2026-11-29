import type { LayoutBox, PortName } from "./model.js";
import type { Point } from "./shapes.js";

/**
 * Right-angle routes that go around blocks. The grid is made of the lines just outside every
 * block near the two ends (and the middles of the gaps between them), and A* looks for the
 * shortest path along it, with a cost for every turn and for running along a stretch another line
 * already uses, so lines that share an end fan out instead of sitting on each other.
 */

/** How far a line runs straight out of its block before it may turn. */
export const STUB = 16;
/** The clearance kept around every block. */
const CLEAR = 12;
const TURN = 40;
const SHARED = 25;
/** Blocks this far outside the box around the two ends are left out of the grid. */
const NEAR = 160;

const AXIS: Record<PortName, Point> = {
  n: { x: 0, y: -1 },
  s: { x: 0, y: 1 },
  e: { x: 1, y: 0 },
  w: { x: -1, y: 0 },
  ne: { x: 0.7071, y: -0.7071 },
  se: { x: 0.7071, y: 0.7071 },
  sw: { x: -0.7071, y: 0.7071 },
  nw: { x: -0.7071, y: -0.7071 },
};

/** The straight-out direction of a port, on one axis: a corner port goes the way the other end is. */
export function portAxis(port: PortName, from: Point, toward: Point): Point {
  const dir = AXIS[port];
  if (dir.x === 0 || dir.y === 0) return dir;
  return Math.abs(toward.x - from.x) >= Math.abs(toward.y - from.y) ? { x: Math.sign(dir.x), y: 0 } : { x: 0, y: Math.sign(dir.y) };
}

const inside = (box: LayoutBox, x: number, y: number) => x > box.x + 0.5 && x < box.x + box.w - 0.5 && y > box.y + 0.5 && y < box.y + box.h - 0.5;

/** Segment key, the same both ways round. */
function key(a: Point, b: Point): string {
  return a.x < b.x || (a.x === b.x && a.y <= b.y) ? `${a.x},${a.y},${b.x},${b.y}` : `${b.x},${b.y},${a.x},${a.y}`;
}

/** Drop repeated points and the middles of straight runs. */
export function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.5 && Math.abs(last.y - point.y) < 0.5) continue;
    out.push(point);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3) as [Point, Point, Point];
      const straight = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
      if (!straight) break;
      out.splice(out.length - 2, 1);
    }
  }
  return out;
}

class Heap {
  private items: Array<{ cost: number; state: number }> = [];
  get size() {
    return this.items.length;
  }
  push(cost: number, state: number) {
    const items = this.items;
    items.push({ cost, state });
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (items[parent]!.cost <= items[index]!.cost) break;
      [items[parent], items[index]] = [items[index]!, items[parent]!];
      index = parent;
    }
  }
  pop(): { cost: number; state: number } {
    const items = this.items;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && items[left]!.cost < items[smallest]!.cost) smallest = left;
        if (right < items.length && items[right]!.cost < items[smallest]!.cost) smallest = right;
        if (smallest === index) break;
        [items[smallest], items[index]] = [items[index]!, items[smallest]!];
        index = smallest;
      }
    }
    return top;
  }
}

/** Steps of the search that one route, and all the routes of one drawing, may take before giving up. */
export const ROUTE_STEPS = 20_000;
export const DRAWING_STEPS = 120_000;

/** What is left of a drawing's search steps, shared by its routes. */
export type RouteBudget = { left: number };

function search(start: Point, startAxis: 0 | 1, goal: Point, goalAxis: 0 | 1, boxes: LayoutBox[], used: Map<string, number>, budget: RouteBudget): Point[] | null {
  const grown = boxes.map((box) => ({ x: box.x - CLEAR, y: box.y - CLEAR, w: box.w + CLEAR * 2, h: box.h + CLEAR * 2 }));
  const lines = (pick: (box: LayoutBox) => [number, number], ends: number[]) => {
    const edges = grown.flatMap(pick);
    const values = new Set([...ends, ...edges].map((value) => Math.round(value)));
    const sorted = [...values].sort((a, b) => a - b);
    // The middle of each gap between blocks, so a line runs down the middle of a channel.
    for (let index = 1; index < sorted.length; index += 1) {
      if (sorted[index]! - sorted[index - 1]! > CLEAR * 2) values.add(Math.round((sorted[index]! + sorted[index - 1]!) / 2));
    }
    return [...values].sort((a, b) => a - b);
  };
  const xs = lines((box) => [box.x, box.x + box.w], [start.x, goal.x]);
  const ys = lines((box) => [box.y, box.y + box.h], [start.y, goal.y]);
  const blocked = (x: number, y: number) => grown.some((box) => inside(box, x, y));
  const nx = xs.length;
  const ny = ys.length;
  const id = (i: number, j: number, axis: number) => (j * nx + i) * 2 + axis;
  const si = xs.indexOf(Math.round(start.x));
  const sj = ys.indexOf(Math.round(start.y));
  const gi = xs.indexOf(Math.round(goal.x));
  const gj = ys.indexOf(Math.round(goal.y));
  if (si < 0 || sj < 0 || gi < 0 || gj < 0) return null;
  // An end inside a block (blocks on top of each other) has no way out: the search would visit the
  // whole grid to find that out.
  if (blocked(start.x, start.y) || blocked(goal.x, goal.y)) return null;
  const best = new Map<number, number>();
  const from = new Map<number, number>();
  const heap = new Heap();
  const first = id(si, sj, startAxis);
  best.set(first, 0);
  heap.push(Math.abs(goal.x - start.x) + Math.abs(goal.y - start.y), first);
  let found: number | null = null;
  let steps = 0;
  while (heap.size && steps < ROUTE_STEPS && budget.left > 0) {
    steps += 1;
    budget.left -= 1;
    const { state } = heap.pop();
    const cost = best.get(state)!;
    const axis = state % 2;
    const cell = (state - axis) / 2;
    const i = cell % nx;
    const j = (cell - i) / nx;
    if (i === gi && j === gj) {
      found = state;
      break;
    }
    const moves: Array<[number, number, number]> = [
      [i + 1, j, 0],
      [i - 1, j, 0],
      [i, j + 1, 1],
      [i, j - 1, 1],
    ];
    for (const [ni, nj, moveAxis] of moves) {
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const a = { x: xs[i]!, y: ys[j]! };
      const b = { x: xs[ni]!, y: ys[nj]! };
      if (blocked(b.x, b.y) || blocked((a.x + b.x) / 2, (a.y + b.y) / 2)) continue;
      let step = Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + (moveAxis !== axis ? TURN : 0);
      step += (used.get(key(a, b)) ?? 0) * SHARED;
      if (ni === gi && nj === gj && moveAxis !== goalAxis) step += TURN;
      const next = id(ni, nj, moveAxis);
      const total = cost + step;
      if (total >= (best.get(next) ?? Infinity)) continue;
      best.set(next, total);
      from.set(next, state);
      heap.push(total + Math.abs(goal.x - b.x) + Math.abs(goal.y - b.y), next);
    }
  }
  if (found == null) return null;
  const path: Point[] = [];
  for (let state: number | undefined = found; state != null; state = from.get(state)) {
    const cell = (state - (state % 2)) / 2;
    const i = cell % nx;
    path.push({ x: xs[i]!, y: ys[(cell - i) / nx]! });
  }
  return path.reverse();
}

/**
 * A right-angle route from `a` (on its block's `aPort`) to `b` that keeps clear of `boxes`, or null
 * when the grid has no way through. `used` counts the stretches earlier lines took, and is updated.
 */
export function routeAround(a: Point, aPort: PortName, b: Point, bPort: PortName, boxes: LayoutBox[], used: Map<string, number> = new Map(), budget: RouteBudget = { left: ROUTE_STEPS }): Point[] | null {
  const aDir = portAxis(aPort, a, b);
  const bDir = portAxis(bPort, b, a);
  const start = { x: Math.round(a.x + aDir.x * STUB), y: Math.round(a.y + aDir.y * STUB) };
  const goal = { x: Math.round(b.x + bDir.x * STUB), y: Math.round(b.y + bDir.y * STUB) };
  const near = {
    x: Math.min(start.x, goal.x) - NEAR,
    y: Math.min(start.y, goal.y) - NEAR,
    w: Math.abs(goal.x - start.x) + NEAR * 2,
    h: Math.abs(goal.y - start.y) + NEAR * 2,
  };
  const close = boxes.filter((box) => box.x < near.x + near.w && box.x + box.w > near.x && box.y < near.y + near.h && box.y + box.h > near.y);
  const axisOf = (dir: Point): 0 | 1 => (dir.x !== 0 ? 0 : 1);
  const path = search(start, axisOf(aDir), goal, axisOf(bDir), close, used, budget) ?? (close.length < boxes.length && budget.left > 0 ? search(start, axisOf(aDir), goal, axisOf(bDir), boxes, used, budget) : null);
  if (!path) return null;
  const points = simplify([a, ...path, b]);
  for (let index = 1; index < path.length; index += 1) {
    const segment = key(path[index - 1]!, path[index]!);
    used.set(segment, (used.get(segment) ?? 0) + 1);
  }
  return points;
}
