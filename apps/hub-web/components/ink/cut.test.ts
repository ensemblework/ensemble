import assert from "node:assert/strict";
import test from "node:test";
import { cutAlong, densify, piecesOf } from "./cut";

const line = (n: number, step = 10) => Array.from({ length: n }, (_, i) => [i * step, 0] as [number, number]);

test("densify keeps every point of the line and fills the segments in steps", () => {
  const dense = densify(line(3), 2.5);
  assert.equal(dense.fx.length, 9, "two segments of 10 in steps of 2.5, and the last point");
  assert.deepEqual([...dense.seg], [0, 0, 0, 0, 1, 1, 1, 1, 2]);
  assert.deepEqual([...dense.t].map((t) => Math.round(t * 100) / 100), [0, 0.25, 0.5, 0.75, 0, 0.25, 0.5, 0.75, 0]);
});

test("an eraser across the middle leaves two pieces, each ending on the line where the cut begins", () => {
  const stored = line(11);
  const dense = densify(stored, 2);
  assert.equal(cutAlong(dense, 50, -20, 50, 20, 6), true);
  assert.equal(cutAlong(dense, 50, -20, 50, 20, 6), false, "nothing new");
  const pieces = piecesOf(dense, stored, stored.map(() => 0.5), 1);
  assert.equal(pieces.length, 2);
  const [left, right] = pieces;
  assert.deepEqual(left!.points.at(0), [0, 0]);
  // Within one step (2) of the eraser's edge (50 ± 6).
  assert.ok(left!.points.at(-1)![0] >= 42 && left!.points.at(-1)![0] < 44, `cut at the eraser's edge (${left!.points.at(-1)})`);
  assert.ok(right!.points.at(0)![0] > 56 && right!.points.at(0)![0] <= 58, `and again past it (${right!.points.at(0)})`);
  assert.deepEqual(right!.points.at(-1), [100, 0]);
  // Only the stroke's own points between the cut ends.
  assert.ok(left!.points.slice(1, -1).every(([x]) => x % 10 === 0));
  assert.equal(left!.pressures.length, left!.points.length);
});

test("a crumb shorter than the least length is dropped; a stroke cut away whole leaves nothing", () => {
  const stored = line(11);
  const dense = densify(stored, 1);
  cutAlong(dense, 20, 0, 20, 0, 4);
  cutAlong(dense, 30, 0, 30, 0, 4);
  // Between the two passes: 24..26, a 2-unit crumb.
  const pieces = piecesOf(dense, stored, [], 5);
  assert.equal(pieces.length, 2, "the crumb goes");
  assert.deepEqual(pieces[0]!.pressures, [], "simulated pressure stays simulated");
  const gone = densify(stored, 1);
  cutAlong(gone, -10, 0, 110, 0, 5);
  assert.deepEqual(piecesOf(gone, stored, [], 1), []);
});
