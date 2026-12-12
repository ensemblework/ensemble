/**
 * Pixel erase: cutting freedraw strokes along the eraser's path. Pure geometry, tested without a browser.
 *
 * A stroke is densified (its centre line in frame units, with points every `step` along each segment), the dense
 * points inside the eraser's swept path (a capsule per eraser segment, widened by the stroke's half width) are cut,
 * and each run of uncut points becomes a piece. A piece keeps the stroke's own points where it was not cut, plus a
 * point on the segment where each cut begins and ends, all in the stroke's stored coordinates: so its anchor (block,
 * node, words) places it exactly where it was, and every point lies on the original line (the server checks that
 * for agent ink, `cutFrom`).
 */

export type DenseStroke = {
  /** Frame positions of the dense points. */
  fx: Float64Array;
  fy: Float64Array;
  /** The stored segment each dense point is on (from point `seg` towards `seg + 1`) and how far along it (0..1). */
  seg: Int32Array;
  t: Float64Array;
  /** 1 where the eraser took the point. */
  cut: Uint8Array;
  /** How many dense points are cut. */
  cuts: number;
};

/** A stroke's centre line as placed in the frame (`framePoints`, index for index with its stored points), densified. */
export function densify(placed: ReadonlyArray<readonly [number, number]>, step: number): DenseStroke {
  const fx: number[] = [];
  const fy: number[] = [];
  const seg: number[] = [];
  const t: number[] = [];
  const n = placed.length;
  for (let i = 0; i < n; i += 1) {
    const [ax, ay] = placed[i]!;
    fx.push(ax);
    fy.push(ay);
    seg.push(i);
    t.push(0);
    if (i === n - 1) break;
    const [bx, by] = placed[i + 1]!;
    const parts = Math.min(512, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(step, 1e-6)));
    for (let k = 1; k < parts; k += 1) {
      const f = k / parts;
      fx.push(ax + (bx - ax) * f);
      fy.push(ay + (by - ay) * f);
      seg.push(i);
      t.push(f);
    }
  }
  return { fx: Float64Array.from(fx), fy: Float64Array.from(fy), seg: Int32Array.from(seg), t: Float64Array.from(t), cut: new Uint8Array(fx.length), cuts: 0 };
}

/** Cuts the dense points within `reach` of the segment a→b (the eraser moving). True when any point was newly cut. */
export function cutAlong(stroke: DenseStroke, ax: number, ay: number, bx: number, by: number, reach: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const reach2 = reach * reach;
  const minX = Math.min(ax, bx) - reach;
  const maxX = Math.max(ax, bx) + reach;
  const minY = Math.min(ay, by) - reach;
  const maxY = Math.max(ay, by) + reach;
  let changed = false;
  for (let i = 0; i < stroke.fx.length; i += 1) {
    if (stroke.cut[i]) continue;
    const px = stroke.fx[i]!;
    const py = stroke.fy[i]!;
    if (px < minX || px > maxX || py < minY || py > maxY) continue;
    let u = length2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / length2 : 0;
    u = Math.max(0, Math.min(1, u));
    const qx = ax + dx * u - px;
    const qy = ay + dy * u - py;
    if (qx * qx + qy * qy <= reach2) {
      stroke.cut[i] = 1;
      stroke.cuts += 1;
      changed = true;
    }
  }
  return changed;
}

export type Piece = {
  /** Stored points (relative to the original's x, y) and their pressures (empty when pressure is simulated). */
  points: Array<[number, number]>;
  pressures: number[];
};

const round = (value: number, per: number) => Math.round(value * per) / per;

/**
 * The runs of uncut points as pieces, longer than `minLength` in frame units (a crumb left between two passes of
 * the eraser goes). `stored` and `pressures` are the original's; a piece's end where a cut began is a point on that
 * segment, its pressure between its neighbours'.
 */
export function piecesOf(stroke: DenseStroke, stored: ReadonlyArray<readonly [number, number]>, pressures: readonly number[], minLength: number): Piece[] {
  const pieces: Piece[] = [];
  const n = stroke.fx.length;
  let start = -1;
  const close = (end: number) => {
    if (start < 0) return;
    const from = start;
    start = -1;
    if (end <= from) return;
    let length = 0;
    for (let i = from + 1; i <= end; i += 1) length += Math.hypot(stroke.fx[i]! - stroke.fx[i - 1]!, stroke.fy[i]! - stroke.fy[i - 1]!);
    if (length < minLength) return;
    const points: Array<[number, number]> = [];
    const kept: number[] = [];
    for (let i = from; i <= end; i += 1) {
      // The stroke's own points, and the dense points where the piece begins and ends.
      if (stroke.t[i] !== 0 && i !== from && i !== end) continue;
      const s = stroke.seg[i]!;
      const f = stroke.t[i]!;
      const [ax, ay] = stored[s]!;
      const [bx, by] = stored[Math.min(s + 1, stored.length - 1)]!;
      points.push([round(ax + (bx - ax) * f, 100), round(ay + (by - ay) * f, 100)]);
      if (pressures.length) {
        const pa = pressures[s] ?? 0.5;
        const pb = pressures[Math.min(s + 1, pressures.length - 1)] ?? pa;
        kept.push(round(pa + (pb - pa) * f, 1000));
      }
    }
    // Two equal points (a piece across one rounded step) still draw a dot, as Excalidraw's tap does.
    if (points.length < 2) return;
    pieces.push({ points, pressures: kept });
  };
  for (let i = 0; i < n; i += 1) {
    if (stroke.cut[i]) close(i - 1);
    else if (start < 0) start = i;
  }
  close(n - 1);
  return pieces;
}
