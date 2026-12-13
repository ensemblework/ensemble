import assert from "node:assert/strict";
import test from "node:test";
import { darkInk, newFreedraw, validateElement } from "@ensemble/drawing";
import { PIXEL_ERASER, PixelErasure, absolutePoints, cutStroke, distanceToSegment, erasable, isEraserEnd, pieceOf, type SceneElement } from "./pixel-eraser.js";
import { OBJECT_ERASER_RADIUS, dotSize, toolCursor } from "./tool-cursor.js";

let next = 0;
const make = { newId: () => `piece${(next += 1)}`, randomInteger: () => 4242, now: () => 1_700_000_000_000 };

/** A pen stroke along `points` (scene units, first point at x, y), as Excalidraw stores one. */
function stroke(id: string, points: Array<[number, number]>, options: { x?: number; y?: number; pressures?: number[]; angle?: number; index?: string } = {}): SceneElement {
  return {
    ...newFreedraw({ id, x: options.x ?? 0, y: options.y ?? 0, index: options.index ?? "a0", points, pressures: options.pressures, strokeColor: "#1971c2", strokeWidth: 2, angle: options.angle ?? 0 }),
    version: 3,
    versionNonce: 77,
  } as unknown as SceneElement;
}

const line = (from: number, to: number, step: number): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  for (let x = from; x <= to; x += step) out.push([x, 0]);
  return out;
};
const xs = (run: { points: Array<{ x: number }> }) => run.points.map((point) => Math.round(point.x * 100) / 100);

test("the eraser's reach is a capsule around its move", () => {
  assert.equal(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
  assert.equal(distanceToSegment({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
  assert.equal(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }), 5, "a press with no move is a disc");
});

test("a stroke the eraser does not reach is left alone", () => {
  assert.equal(cutStroke(stroke("s", line(0, 100, 10)), { x: 50, y: 30 }, { x: 60, y: 30 }, 5), null);
});

test("a stroke is cut where the eraser crosses it, with pressures kept in step", () => {
  const pressures = line(0, 100, 10).map((_, index) => index / 10);
  const runs = cutStroke(stroke("s", line(0, 100, 10), { pressures }), { x: 50, y: -20 }, { x: 50, y: 20 }, 5);
  assert.ok(runs);
  assert.equal(runs.length, 2);
  assert.deepEqual(xs(runs[0]!), [0, 10, 20, 30, 40, 45]);
  assert.deepEqual(xs(runs[1]!), [55, 60, 70, 80, 90, 100]);
  assert.equal(runs[0]!.pressures!.length, runs[0]!.points.length);
  assert.ok(Math.abs(runs[0]!.pressures!.at(-1)! - 0.45) < 1e-6, "the pressure at a cut is the one along the line there");
  assert.ok(Math.abs(runs[1]!.pressures![0]! - 0.55) < 1e-6);
});

test("a fast stroke with far-apart points is cut between them, where the eraser crossed", () => {
  const runs = cutStroke(stroke("s", [[0, 0], [100, 0]]), { x: 50, y: -20 }, { x: 50, y: 20 }, 4);
  assert.ok(runs);
  assert.deepEqual(runs.map(xs), [[0, 46], [54, 100]]);
});

test("the ends and the whole of a stroke", () => {
  const start = cutStroke(stroke("s", line(0, 100, 10)), { x: 0, y: 0 }, { x: 0, y: 0 }, 15);
  assert.deepEqual(start?.map(xs), [[15, 20, 30, 40, 50, 60, 70, 80, 90, 100]], "the start rubbed off");
  assert.deepEqual(cutStroke(stroke("s", line(0, 20, 10)), { x: -10, y: 0 }, { x: 30, y: 0 }, 5), [], "all of it rubbed out");
  assert.deepEqual(cutStroke(stroke("dot", [[0, 0]], { x: 40, y: 40 }), { x: 41, y: 40 }, { x: 41, y: 40 }, 3), [], "a dot goes when touched");
  const crumbs = cutStroke(stroke("s", line(0, 100, 10)), { x: 3, y: -10 }, { x: 3, y: 10 }, 2.5, 1);
  assert.deepEqual(crumbs?.map(xs), [[5.5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]], "a piece shorter than the least length is dropped");
});

test("only pen strokes on the board are cut: not locked ones, shapes, or erased ones", () => {
  const base = stroke("s", line(0, 100, 10));
  assert.equal(erasable(base), true);
  for (const element of [{ ...base, locked: true }, { ...base, isDeleted: true }, { ...base, type: "rectangle" }]) {
    assert.equal(cutStroke(element, { x: 50, y: -20 }, { x: 50, y: 20 }, 5), null, JSON.stringify({ locked: element.locked, isDeleted: element.isDeleted, type: element.type }));
  }
});

test("a turned stroke is cut where it shows", () => {
  // A horizontal line turned a quarter round its middle shows vertical, through (50, -50) to (50, 50).
  const turned = stroke("s", line(0, 100, 10), { angle: Math.PI / 2 });
  const shown = absolutePoints(turned as never);
  assert.ok(Math.abs(shown[0]!.x - 50) < 1e-9 && Math.abs(shown[0]!.y + 50) < 1e-9);
  const runs = cutStroke(turned, { x: 30, y: 0 }, { x: 70, y: 0 }, 5);
  assert.equal(runs?.length, 2);
  assert.ok(runs!.every((run) => run.points.every((point) => Math.abs(point.x - 50) < 1e-9)));
});

test("a piece is a new stroke with the original's look, placed by its first point, and valid to save", () => {
  next = 0;
  const original = { ...stroke("s", line(0, 100, 10), { x: 200, y: 300, pressures: line(0, 100, 10).map(() => 0.5) }), groupIds: ["g1"], link: "https://example.com" };
  const [left] = cutStroke(original, { x: 250, y: 280 }, { x: 250, y: 320 }, 5)!;
  const piece = pieceOf(original, left!, make);
  assert.equal(piece.id, "piece1");
  assert.deepEqual([piece.x, piece.y, piece.width, piece.height, piece.angle, piece.version, piece.isDeleted, piece.index], [200, 300, 45, 0, 0, 1, false, null]);
  assert.deepEqual(piece.points, [[0, 0], [10, 0], [20, 0], [30, 0], [40, 0], [45, 0]]);
  assert.equal((piece.pressures as number[]).length, 6);
  assert.deepEqual([piece.strokeColor, piece.strokeWidth, piece.groupIds, piece.link], ["#1971c2", 2, ["g1"], "https://example.com"]);
  assert.equal(piece.boundElements, null);
  assert.doesNotThrow(() => validateElement({ ...piece, index: "a0V" }));
});

test("a gesture erases the strokes it touched once and leaves only its last pieces", () => {
  next = 0;
  const a = stroke("a", line(0, 100, 10), { index: "a0" });
  const b = stroke("b", line(0, 100, 10), { y: 200, index: "a1" });
  const scene: SceneElement[] = [a, b];
  const erasure = new PixelErasure(make);
  assert.equal(erasure.erase(scene, { x: 50, y: -20 }, { x: 50, y: 20 }, 5), true);
  let shown = erasure.compose(scene);
  assert.deepEqual(shown.map((element) => [element.id, element.isDeleted]), [["a", true], ["piece1", false], ["piece2", false], ["b", false]], "pieces sit where their stroke was");
  // The same gesture cuts its own piece again: the piece is replaced, never written as erased.
  assert.equal(erasure.erase(shown, { x: 20, y: -20 }, { x: 20, y: 20 }, 5), true);
  shown = erasure.compose(shown);
  assert.deepEqual(shown.map((element) => element.id), ["a", "piece3", "piece4", "piece2", "b"]);
  assert.equal(erasure.erase(shown, { x: 500, y: 500 }, { x: 510, y: 500 }, 5), false, "a move that reaches nothing changes nothing");
  const erased = shown[0]!;
  assert.deepEqual([erased.version, erased.isDeleted, erased.versionNonce], [4, true, 4242], "the original one version up, as an erase");
  assert.deepEqual(erasure.erasedIds, ["a"]);
  // Composing again, on a scene that already shows the gesture, changes nothing.
  assert.deepEqual(erasure.compose(shown).map((element) => element.id), shown.map((element) => element.id));
  const before = erasure.revert(shown);
  assert.deepEqual(before.map((element) => [element.id, element.version, element.isDeleted]), [["a", 3, false], ["b", 3, false]], "revert puts the scene back as it was");
});

test("a gesture keeps what arrived from elsewhere while it ran", () => {
  next = 0;
  const a = stroke("a", line(0, 100, 10));
  const erasure = new PixelErasure(make);
  erasure.erase([a], { x: 50, y: -20 }, { x: 50, y: 20 }, 5);
  const remote = stroke("theirs", line(0, 50, 10), { y: 500, index: "a5" });
  const scene = [...erasure.compose([a]), remote];
  assert.deepEqual(erasure.revert(scene).map((element) => element.id), ["a", "theirs"]);
  assert.deepEqual(erasure.compose(erasure.revert(scene)).map((element) => element.id), ["a", "piece1", "piece2", "theirs"]);
});

test("the desktop pointer: a dot as wide as the pen's line in its colour, circles for the erasers", () => {
  assert.equal(dotSize(1, 1), 1 * 4.25 * Math.SQRT2);
  assert.equal(dotSize(0.1, 0.1), 4, "never smaller than can be seen");
  assert.equal(dotSize(4, 30), 72, "never larger than a browser shows");
  const pen = toolCursor({ tool: { type: "freedraw" }, strokeColor: "#e03131", strokeWidth: 2, zoom: 1, theme: "light" });
  assert.ok(pen && decodeURIComponent(pen).includes('fill="#e03131"'));
  assert.match(pen!, /^url\("data:image\/svg\+xml,.+"\) \d+ \d+, crosshair$/);
  const dark = toolCursor({ tool: { type: "freedraw" }, strokeColor: "#1e1e1e", strokeWidth: 2, zoom: 1, theme: "dark" });
  assert.ok(decodeURIComponent(dark!).includes(`fill="${darkInk("#1e1e1e")}"`), "in the colour the dark board shows");
  const object = decodeURIComponent(toolCursor({ tool: { type: "eraser" }, strokeColor: "#000", strokeWidth: 1, zoom: 1, theme: "light" })!);
  assert.ok(object.includes(`r="${OBJECT_ERASER_RADIUS}"`));
  const pixel = decodeURIComponent(toolCursor({ tool: { type: "custom", customType: PIXEL_ERASER }, strokeColor: "#000", strokeWidth: 1, zoom: 3, theme: "light" })!);
  assert.ok(pixel.includes('r="10"'), "the pixel eraser's circle keeps its size on screen at any zoom");
  for (const type of ["selection", "hand", "rectangle", "text"]) assert.equal(toolCursor({ tool: { type }, strokeColor: "#000", strokeWidth: 1, zoom: 1, theme: "light" }), null, type);
});

test("a pen's eraser end is button 5 going down, or the eraser bit while it moves; never a mouse or the tip", () => {
  assert.equal(isEraserEnd({ pointerType: "pen", button: 5, buttons: 32 }), true);
  assert.equal(isEraserEnd({ pointerType: "pen", button: -1, buttons: 32 }), true);
  assert.equal(isEraserEnd({ pointerType: "pen", button: 0, buttons: 1 }), false);
  assert.equal(isEraserEnd({ pointerType: "pen", button: 2, buttons: 2 }), false);
  assert.equal(isEraserEnd({ pointerType: "mouse", button: 5, buttons: 32 }), false);
});
