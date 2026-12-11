import assert from "node:assert/strict";
import test from "node:test";
import { getStroke } from "perfect-freehand";
import { anchorElement } from "./anchor.js";
import { newFreedraw } from "./factory.js";
import {
  classifyStroke,
  distanceToSegment,
  frameBounds,
  framePoints,
  framePolylines,
  darkInk,
  inkColor,
  inkOnNodes,
  inkToSvg,
  markFit,
  placeStroke,
  polylineWithin,
  rescaleStroke,
  samePlace,
  strokeGroupGap,
  strokeOptions,
  strokeRadius,
  strokeShape,
  strokeSvgPath,
  strokeTransform,
} from "./stroke.js";

/**
 * Excalidraw 0.18.1's freedraw path, copied from the published package
 * (`dist/dev/chunk-*.js`, `getFreeDrawSvgPath` and `getSvgPathFromStroke`, MIT). The ink layer must
 * produce the same `d` for the same element, so a stroke looks identical in both engines.
 */
function excalidrawFreeDrawSvgPath(element: {
  simulatePressure: boolean;
  points: (readonly [number, number])[];
  pressures: number[];
  strokeWidth: number;
  lastCommittedPoint: readonly [number, number] | null;
}): string {
  const inputPoints = element.simulatePressure
    ? element.points
    : element.points.length
      ? element.points.map(([x, y], i) => [x, y, element.pressures[i]])
      : [[0, 0, 0.5]];
  const options = {
    simulatePressure: element.simulatePressure,
    size: element.strokeWidth * 4.25,
    thinning: 0.6,
    smoothing: 0.5,
    streamline: 0.5,
    easing: (t: number) => Math.sin((t * Math.PI) / 2),
    last: !!element.lastCommittedPoint,
  };
  return getSvgPathFromStroke(getStroke(inputPoints as number[][], options));
}
function med(A: number[], B: number[]) {
  return [(A[0]! + B[0]!) / 2, (A[1]! + B[1]!) / 2];
}
const TO_FIXED_PRECISION = /(\s?[A-Z]?,?-?[0-9]*\.[0-9]{0,2})(([0-9]|e|-)*)/g;
function getSvgPathFromStroke(points: number[][]): string {
  if (!points.length) return "";
  const max = points.length - 1;
  return points
    .reduce(
      (acc: unknown[], point, i, arr) => {
        if (i === max) acc.push(point, med(point, arr[0]!), "L", arr[0], "Z");
        else acc.push(point, med(point, arr[i + 1]!));
        return acc;
      },
      ["M", points[0], "Q"],
    )
    .join(" ")
    .replace(TO_FIXED_PRECISION, "$1");
}

function wave(count: number, pressure: (i: number) => number) {
  const points: (readonly [number, number])[] = [];
  const pressures: number[] = [];
  for (let i = 0; i < count; i += 1) {
    points.push([i * 3.7, Math.sin(i / 3) * 14 + i * 0.4]);
    pressures.push(pressure(i));
  }
  return { points, pressures };
}

test("a stroke's path is byte for byte Excalidraw 0.18.1's", () => {
  const cases = [
    { ...wave(40, (i) => 0.2 + (i % 7) / 10), simulatePressure: false, strokeWidth: 0.5, lastCommittedPoint: null },
    { ...wave(40, () => 0.5), simulatePressure: true, strokeWidth: 2, lastCommittedPoint: null },
    { ...wave(25, (i) => 0.6 - i / 60), simulatePressure: false, strokeWidth: 0.9, lastCommittedPoint: [10, 10] as const },
    { ...wave(60, () => 0.5), simulatePressure: false, strokeWidth: 4, lastCommittedPoint: null },
    { points: [[0, 0] as const, [1e-4, 1e-4] as const], pressures: [0.4, 0], simulatePressure: false, strokeWidth: 0.5, lastCommittedPoint: null },
    { points: [], pressures: [], simulatePressure: false, strokeWidth: 1, lastCommittedPoint: null },
  ];
  for (const element of cases) {
    const ours = strokeSvgPath(element);
    assert.ok(ours.length > 0);
    assert.equal(ours, excalidrawFreeDrawSvgPath(element));
  }
  // Random strokes: negative and tiny coordinates, every width the tool row offers, both pressure modes.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let k = 0; k < 300; k += 1) {
    const count = 1 + Math.floor(random() * 80);
    const points: (readonly [number, number])[] = [];
    const pressures: number[] = [];
    for (let i = 0; i < count; i += 1) {
      points.push([(random() - 0.5) * (k % 5 === 0 ? 0.001 : 600), (random() - 0.5) * 400]);
      pressures.push(random());
    }
    const element = { points, pressures, simulatePressure: k % 3 === 0, strokeWidth: [0.3, 0.5, 0.9, 2.5, 4, 1, 2][k % 7]!, lastCommittedPoint: k % 4 === 0 ? ([1, 1] as const) : null };
    assert.equal(strokeSvgPath(element), excalidrawFreeDrawSvgPath(element), `random stroke ${k}`);
  }
});

test("the options are Excalidraw's: size is strokeWidth × 4.25 and easing is ease-out sine", () => {
  const options = strokeOptions({ strokeWidth: 2, simulatePressure: true, lastCommittedPoint: null });
  assert.equal(options.size, 8.5);
  assert.equal(options.thinning, 0.6);
  assert.equal(options.smoothing, 0.5);
  assert.equal(options.streamline, 0.5);
  assert.equal(options.simulatePressure, true);
  assert.equal(options.last, false);
  assert.equal(options.easing?.(1), 1);
  assert.ok(Math.abs(options.easing!(0.5) - Math.SQRT1_2) < 1e-12);
  assert.equal(strokeOptions({ strokeWidth: 1, simulatePressure: false, lastCommittedPoint: [1, 1] }).last, true);
});

test("the element transform translates to x/y and rotates about the points' centre, as Excalidraw's SVG export does", () => {
  assert.equal(strokeTransform({ x: 5, y: 7, angle: 0, points: [[0, 0], [10, 4]] }), "translate(5 7)");
  assert.equal(strokeTransform({ x: 0, y: 0, angle: Math.PI / 2, points: [[-10, 0], [10, 20]] }), "translate(0 0) rotate(90 0 10)");
});

test("hit geometry: segment distance, and a circle touching a stroke's centre line", () => {
  assert.equal(distanceToSegment(5, 3, 0, 0, 10, 0), 3);
  assert.equal(distanceToSegment(-4, 3, 0, 0, 10, 0), 5);
  const line = [[0, 0], [100, 0]] as const;
  assert.equal(polylineWithin(line, 50, 4, 5), true);
  assert.equal(polylineWithin(line, 50, 9, 5), false);
  assert.equal(polylineWithin([[3, 4]], 0, 0, 5), true);
  assert.ok(strokeRadius(1) > 3.5 && strokeRadius(1) < 4.25);
});

// ---------------------------------------------------------------- classifyStroke, markFit, inkToSvg

const WORDS = [
  { x: 0, y: 0, w: 60, h: 20, line: 0 },
  { x: 70, y: 0, w: 50, h: 20, line: 0 },
  { x: 130, y: 0, w: 80, h: 20, line: 0 },
  { x: 0, y: 30, w: 70, h: 20, line: 1 },
  { x: 80, y: 30, w: 40, h: 20, line: 1 },
];

function oval(cx: number, cy: number, rx: number, ry: number, turn = 1.05, n = 40) {
  return Array.from({ length: n }, (_, i) => {
    const t = -Math.PI / 2 + (i / (n - 1)) * Math.PI * 2 * turn;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
}
const straight = (x0: number, y0: number, x1: number, y1: number, n = 12) =>
  Array.from({ length: n }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / (n - 1), y: y0 + ((y1 - y0) * i) / (n - 1) }));

test("a loop around words marks them; a gap that still closes with an overshoot counts", () => {
  assert.deepEqual(classifyStroke({ points: oval(95, 10, 35, 16), highlighter: false }, WORDS), { kind: "mark", shape: "loop", words: [1] });
  assert.deepEqual(classifyStroke({ points: oval(65, 10, 75, 18, 0.93), highlighter: false }, WORDS), { kind: "mark", shape: "loop", words: [0, 1] });
});

test("an underline or strike-through along one line marks that line's words", () => {
  assert.deepEqual(classifyStroke({ points: straight(-2, 23, 122, 22), highlighter: false }, WORDS), { kind: "mark", shape: "line", words: [0, 1] });
  assert.deepEqual(classifyStroke({ points: straight(2, 41, 118, 40), highlighter: false }, WORDS), { kind: "mark", shape: "line", words: [3, 4] }, "a strike-through on the second line");
});

test("any highlighter stroke over words marks them", () => {
  assert.deepEqual(classifyStroke({ points: straight(5, 12, 200, 9), highlighter: true }, WORDS), { kind: "mark", shape: "highlight", words: [0, 1, 2] });
  assert.deepEqual(classifyStroke({ points: straight(5, 200, 200, 200), highlighter: true }, WORDS), { kind: "ink" });
});

test("handwriting, arrows, a small o, and marks away from words are ink", () => {
  const zigzag = Array.from({ length: 30 }, (_, i) => ({ x: 10 + i * 4, y: 8 + (i % 2 ? 10 : 0) }));
  assert.deepEqual(classifyStroke({ points: zigzag, highlighter: false }, WORDS), { kind: "ink" }, "writing over text");
  const arrow = [...straight(0, 60, 100, 25), ...straight(100, 25, 85, 24, 4), ...straight(85, 24, 100, 25, 4), ...straight(100, 25, 95, 38, 4)];
  assert.deepEqual(classifyStroke({ points: arrow, highlighter: false }, WORDS), { kind: "ink" }, "an arrow");
  assert.deepEqual(classifyStroke({ points: oval(95, 10, 5, 5), highlighter: false }, WORDS), { kind: "ink" }, "a handwritten o over a word");
  assert.deepEqual(classifyStroke({ points: oval(400, 200, 30, 20), highlighter: false }, WORDS), { kind: "ink" }, "a loop around nothing");
  assert.deepEqual(classifyStroke({ points: straight(0, 120, 120, 121), highlighter: false }, WORDS), { kind: "ink" }, "a line far below the words");
  assert.deepEqual(classifyStroke({ points: straight(0, 0, 60, 60), highlighter: false }, WORDS), { kind: "ink" }, "a diagonal");
});

test("a loop mark keeps its proportions when its words move; a line or highlight stretches", () => {
  const loop = { points: oval(0, 0, 30, 12).map((p) => [p.x, p.y] as const) };
  assert.equal(markFit(loop), "keep");
  assert.equal(markFit({ points: straight(0, 0, 100, 2).map((p) => [p.x, p.y] as const) }), "stretch");
  assert.equal(markFit({ ...loop, customData: { ensemble: { role: "highlighter" } } }), "stretch");
});

test("inkToSvg draws strokes exactly as the layer does, placed by `at` when there is no layout", () => {
  const element = { ...newFreedraw({ x: 10, y: 20, points: [[0, 0], [30, 4], [60, 2]], pressures: [0.4, 0.6, 0.3], strokeColor: "#1971c2", strokeWidth: 0.5 }), opacity: 40 };
  const anchored = anchorElement({ ...element, id: "anchored" }, { kind: "block", id: "b1" }, { x: 100, y: 200, w: 600 }, { x: 104, y: 206 });
  const deleted = { ...element, id: "gone", isDeleted: true };
  const { svg, bounds } = inkToSvg([element, anchored, deleted, { id: "t", type: "freedraw", version: 2, versionNonce: 1, index: null, isDeleted: true }], { padding: 4 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="/);
  assert.equal((svg.match(/<path /g) ?? []).length, 2, "deleted strokes and tombstones are left out");
  assert.ok(svg.includes(`d="${strokeSvgPath(element)}"`));
  assert.ok(svg.includes('transform="translate(10 20)"'));
  assert.ok(svg.includes('transform="translate(104 206)"'), "anchored ink drawn at `at`");
  assert.ok(svg.includes('fill="#1971c2" fill-opacity="0.4"'));
  assert.ok(bounds && bounds.minX < 10 && bounds.maxY > 206);
  const dark = inkToSvg([element], { color: () => "#d3d3d3", background: "#121212" }).svg;
  assert.ok(dark.includes('fill="#d3d3d3"') && dark.includes("<rect"));
  const evil = inkToSvg([{ ...element, strokeColor: '"/><script>' }]).svg;
  assert.ok(!evil.includes("<script>"), "colours are checked before they reach the markup");
  assert.equal(inkToSvg([]).bounds, null);
  const placed = inkToSvg([anchored], { placement: () => ({ x: 50, y: 60, scaleX: 2, scaleY: 2 }) }).svg;
  assert.ok(placed.includes('transform="translate(50 60) scale(2 2)"'), "a host with a layout places the ink itself");
});

test("inkToSvg with frameFor: node ink moves and scales with its node, ink on a gone node is left out", () => {
  const stroke = newFreedraw({ x: 0, y: 0, points: [[0, 0], [20, 10]], pressures: [], strokeWidth: 0.5 });
  const onNode = anchorElement({ ...stroke, id: "on" }, { kind: "node", id: "n1", w: 100, h: 50 }, { x: 200, y: 100, w: 100, h: 50 }, { x: 210, y: 110 });
  const orphan = anchorElement({ ...stroke, id: "orphan" }, { kind: "node", id: "gone", w: 100, h: 50 }, { x: 0, y: 0, w: 100, h: 50 }, { x: 5, y: 5 });
  const free = { ...stroke, id: "free", x: 400, y: 300 };
  const boxes: Record<string, { x: number; y: number; w: number; h: number }> = { n1: { x: 500, y: 600, w: 200, h: 50 } };
  const { markup, bounds } = inkToSvg([onNode, orphan, free], { frameFor: (anchor) => (anchor.kind === "node" ? boxes[anchor.id] : null) });
  assert.equal((markup.match(/<path /g) ?? []).length, 2, "the stroke on a deleted node is hidden, as on the canvas");
  assert.ok(markup.includes('transform="translate(520 610) scale(2 1)"'), "moved with the node and stretched to its new width");
  assert.ok(markup.includes('transform="translate(400 300)"'), "free ink stays in diagram coordinates");
  assert.ok(bounds && bounds.minX < 400 && bounds.maxX > 520);
  const dark = inkOnNodes([{ ...onNode, strokeColor: "#1e1e1e" }], boxes, "dark").markup;
  assert.ok(dark.includes('fill="#d3d3d3"') && dark.includes("scale(2 1)"), "a diagram picture places node ink and colours it for the theme");
  const proto = anchorElement({ ...stroke, id: "proto" }, { kind: "node", id: "constructor", w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }, { x: 1, y: 1 });
  assert.equal(inkOnNodes([proto], {}, "light").markup, "", "an id that names an Object member is no block");
  const asked: string[] = [];
  inkOnNodes([free], boxes, "light", { path: (element) => (asked.push(element.id), "M0 0Z") });
  assert.deepEqual(asked, ["free"], "a caller can supply cached paths");
});

test("inkColor: pens take Excalidraw's dark-theme colour, highlighters keep theirs", () => {
  assert.equal(darkInk("#1e1e1e"), "#d3d3d3");
  assert.equal(darkInk("#ffffff"), "#121212");
  assert.equal(darkInk("rgb(1, 2, 3)"), "rgb(1, 2, 3)");
  const pen = newFreedraw({ x: 0, y: 0, points: [[0, 0]], pressures: [], strokeColor: "#1e1e1e" });
  const marker = { ...pen, strokeColor: "#ffec99", customData: { ensemble: { role: "highlighter" as const } } };
  assert.equal(inkColor(pen, "light"), "#1e1e1e");
  assert.equal(inkColor(pen, "dark"), "#d3d3d3");
  assert.equal(inkColor(marker, "dark"), "#ffec99");
});

test("placeStroke: a circle around words keeps its proportions, an underline stretches, lost ink goes to `at`", () => {
  const words = { x: 100, y: 40, w: 80, h: 20 };
  const anchor = { kind: "text" as const, block: "b1", quote: "two words", start: 0, end: 9, lines: 1, w: 80, h: 20 };
  const ring = anchorElement(newFreedraw({ x: 95, y: 35, points: oval(45, 15, 45, 14).map((p) => [p.x, p.y] as const), pressures: [] }), anchor, words, { x: 95, y: 35 });
  const line = anchorElement(newFreedraw({ x: 100, y: 62, points: straight(0, 0, 80, 1).map((p) => [p.x, p.y] as const), pressures: [] }), anchor, words, { x: 100, y: 62 });
  const wider = { x: 100, y: 40, w: 160, h: 20 };
  const ringed = placeStroke(ring, () => wider);
  assert.equal(ringed.scaleX, ringed.scaleY, "a loop scales evenly");
  assert.equal(ringed.scaleX, 1, "by the smaller ratio");
  assert.equal(ringed.x, 100 + (160 - 80) / 2 - 5, "centred in the words' box");
  const stretched = placeStroke(line, () => wider);
  assert.equal(stretched.scaleX, 2);
  assert.equal(stretched.scaleY, 1);
  const lost = placeStroke(line, () => null);
  assert.equal(lost.state, "lost");
  assert.deepEqual([lost.x, lost.y], [100, 62]);
  assert.equal(placeStroke(newFreedraw({ x: 3, y: 4, points: [[0, 0], [1, 1]] }), () => null).state, "free");
});

test("a mark whose words now wrap is drawn once per line, each copy fitted to its line", () => {
  const words = { x: 100, y: 40, w: 80, h: 20 };
  const anchor = { kind: "text" as const, block: "b1", quote: "two words", start: 0, end: 9, lines: 1, w: 80, h: 20 };
  const ring = anchorElement(newFreedraw({ x: 95, y: 35, points: oval(45, 15, 45, 14).map((p) => [p.x, p.y] as const), pressures: [] }), anchor, words, { x: 95, y: 35 });
  const line = anchorElement(newFreedraw({ x: 100, y: 62, points: straight(0, 0, 80, 1).map((p) => [p.x, p.y] as const), pressures: [] }), anchor, words, { x: 100, y: 62 });
  // "two" ends the first line, "words" starts the next.
  const lines = [{ x: 400, y: 40, w: 30, h: 20 }, { x: 0, y: 70, w: 50, h: 20 }];
  const underlined = placeStroke(line, () => lines);
  assert.equal(underlined.state, "anchored");
  assert.deepEqual([underlined.x, underlined.scaleX], [400, 30 / 80], "the first copy fits the first line");
  assert.deepEqual(underlined.copies, [{ x: 0, y: 70 + 22, scaleX: 50 / 80, scaleY: 1 }], "and one more on the next line, fitted to it");
  const ringed = placeStroke(ring, () => lines);
  assert.equal(ringed.copies?.length, 1);
  for (const copy of [ringed, ...(ringed.copies ?? [])]) assert.equal(copy.scaleX, copy.scaleY, "each loop keeps its proportions");
  // Its box takes in every copy, and the eraser and lasso see every copy's centre line.
  const box = frameBounds(line, underlined);
  assert.ok(box.minX < 1 && box.maxX > 429 && box.minY < 63 && box.maxY > 91);
  const polylines = framePolylines(line, underlined);
  assert.equal(polylines.length, 2);
  assert.ok(polylineWithin(polylines[1]!, 25, 92, 2), "the second copy is where the second line is");
  assert.ok(!samePlace(underlined, { ...underlined, copies: [] }), "copies are part of where a mark is");
  // An SVG export draws each copy.
  const svg = inkToSvg([line], { frameFor: () => lines }).markup;
  assert.equal(svg.match(/<path /g)?.length, 2);
  // One frame: one copy, as before.
  assert.equal(placeStroke(line, () => words).copies, undefined);
});

test("a mark drawn on one line or two is drawn on each of three, and a loop keeps its proportions on lines of other heights", () => {
  const oneLine = { kind: "text" as const, block: "b1", quote: "three short words", start: 0, end: 17, lines: 1, w: 120, h: 20 };
  const underline = anchorElement(newFreedraw({ x: 100, y: 62, points: straight(0, 0, 120, 1).map((p) => [p.x, p.y] as const), pressures: [] }), oneLine, { x: 100, y: 40, w: 120, h: 20 }, { x: 100, y: 62 });
  const three = [{ x: 500, y: 40, w: 40, h: 20 }, { x: 0, y: 70, w: 60, h: 20 }, { x: 0, y: 100, w: 30, h: 20 }];
  const placed = placeStroke(underline, () => three);
  assert.equal(placed.copies?.length, 2, "from one line to three: two more copies");
  assert.deepEqual([placed, ...placed.copies!].map((copy) => [copy.x, copy.y, copy.scaleX]), [[500, 62, 40 / 120], [0, 92, 60 / 120], [0, 122, 30 / 120]]);
  // Drawn over two lines: on two it is one mark over their union; on three it is drawn on each.
  const twoLines = { ...oneLine, lines: 2, w: 200, h: 50 };
  const across = anchorElement(newFreedraw({ x: 0, y: 0, points: straight(0, 0, 200, 50).map((p) => [p.x, p.y] as const), pressures: [] }), twoLines, { x: 0, y: 40, w: 200, h: 50 }, { x: 0, y: 40 });
  assert.equal(placeStroke(across, () => ({ x: 0, y: 40, w: 200, h: 50 })).copies, undefined);
  assert.equal(placeStroke(across, () => three).copies?.length, 2);
  // A loop on a short line and on a tall one (a heading's): each copy keeps its proportions in its own box.
  const ring = anchorElement(newFreedraw({ x: 95, y: 35, points: oval(65, 15, 65, 14).map((p) => [p.x, p.y] as const), pressures: [] }), oneLine, { x: 100, y: 40, w: 120, h: 20 }, { x: 95, y: 35 });
  const mixed = [{ x: 300, y: 40, w: 60, h: 20 }, { x: 0, y: 70, w: 90, h: 44 }];
  const ringed = placeStroke(ring, () => mixed);
  const copies = [ringed, ...(ringed.copies ?? [])];
  assert.equal(copies.length, 2);
  for (const copy of copies) assert.equal(copy.scaleX, copy.scaleY, "even scale");
  assert.deepEqual(copies.map((copy) => copy.scaleX), [Math.min(60 / 120, 20 / 20), Math.min(90 / 120, 44 / 20)], "each by its own line's box");
});

test("the gap that joins strokes into one piece of handwriting: most of a typical stroke's height, at least 12", () => {
  assert.equal(strokeGroupGap([]), 12);
  assert.equal(strokeGroupGap([4, 6, 8]), 12);
  assert.equal(strokeGroupGap([20, 30, 40]), 24, "0.8 of the middle height");
  assert.equal(strokeGroupGap([40, 20, 30]), 24, "in any order");
});

test("rescaleStroke keeps a stroke's on-screen size when it is re-anchored at scale 1", () => {
  const stroke = newFreedraw({ x: 0, y: 0, points: [[0, 0], [10, 20]] });
  const half = rescaleStroke(stroke, 0.5, 0.5);
  assert.deepEqual(half.points, [[0, 0], [5, 10]]);
  assert.equal(half.height, 10);
  assert.equal(half.strokeWidth, stroke.strokeWidth * 0.5, "the line keeps the weight it had on screen");
  assert.equal(rescaleStroke(stroke, 2, 0.5).strokeWidth, stroke.strokeWidth, "an uneven stretch keeps its weight");
  assert.deepEqual(framePoints(stroke, { x: 7, y: 8, scaleX: 0.5, scaleY: 0.5 }), framePoints(half, { x: 7, y: 8, scaleX: 1, scaleY: 1 }));
  assert.equal(rescaleStroke(stroke, 1, 1), stroke);
});

test("strokeShape tells a loop, an underline-like line, and other ink apart without words", () => {
  assert.equal(strokeShape(oval(50, 50, 40, 15)), "loop");
  assert.equal(strokeShape(straight(0, 10, 120, 12)), "line");
  assert.equal(strokeShape(Array.from({ length: 30 }, (_, i) => ({ x: i * 4, y: i % 2 ? 10 : 0 }))), "other", "writing");
  assert.equal(strokeShape(straight(0, 0, 60, 60)), "other", "a diagonal");
  assert.equal(strokeShape([{ x: 1, y: 1 }]), "other");
});
