import assert from "node:assert/strict";
import test from "node:test";
import { moveItems, resizeItem } from "./edit.js";
import { labelSpots, layoutDiagram, placeMissing } from "./layout.js";
import { parseDiagram } from "./parse.js";
import { printDiagram } from "./print.js";
import { edgeEnds, edgeRoute, nearestAlong, pointAlong, routeHints } from "./route.js";
import { renderDiagramSvg } from "./svg.js";

const box = (x: number, y: number, w = 160, h = 64) => ({ x, y, w, h });

test("a bent straight line is two straight runs, not an arc", () => {
  const route = edgeRoute({ from: { x: 0, y: 0 }, to: { x: 200, y: 0 }, fromPort: "e", toPort: "w", curve: "straight", bend: 40, arrows: { start: "none", end: "none" } });
  assert.doesNotMatch(route.d, /[QC]/);
  assert.deepEqual(route.points.map((point) => [point.x, point.y]), [[0, 0], [100, 40], [200, 0]]);
  assert.deepEqual(route.handle, { x: 100, y: 40 });
});

test("a label sits where `at` says along the line, and dragging it gives `at` back", () => {
  const route = edgeRoute({ from: { x: 0, y: 0 }, to: { x: 200, y: 0 }, fromPort: "e", toPort: "w", curve: "straight", at: 0.25, arrows: { start: "none", end: "arrow" } });
  assert.deepEqual(route.label, { x: 50, y: 0 });
  assert.equal(nearestAlong(route.points, { x: 150, y: 30 }), 0.75);
  assert.deepEqual(pointAlong(route.points, 1), { x: 200, y: 0 });
  const parsed = parseDiagram(`node a "A"\nnode b "B"\nedge a > b : "go" at 0.3\n`);
  assert.equal(parsed.model.edges.e1!.at, 0.3);
  assert.match(printDiagram(parsed.model), /edge a > b : "go" at 0\.3/);
  assert.equal(parseDiagram(`node a "A"\nnode b "B"\nedge a > b : "go" at 3\n`).model.edges.e1!.at, 1);
});

test("layout never bends a labelled line; its label slides along the line instead", async () => {
  const source = `direction down\nnode a "A"\nnode b "B"\nnode c "C"\nedge a > b\nedge b > c\nedge a > c : "skip"\n`;
  const laid = await layoutDiagram(parseDiagram(source).model);
  assert.equal(laid.edges.e3!.bend, undefined);
  const spots = labelSpots(laid);
  assert.ok(spots.e3! > 0 && spots.e3! < 1);
  const bent = parseDiagram(`${source.replace('"skip"', '"skip" bend -12')}`).model;
  assert.equal((await layoutDiagram(bent)).edges.e3!.bend, -12, "a bend the person set stays");
});

test("a loop is drawn outside its block, and parallel lines get their own lanes", () => {
  const model = parseDiagram(`node a "A"\nnode b "B"\nedge a > a : "retry"\nedge a > b : "ask"\nedge b > a : "answer"\n\nlayout\n  a 0 0 160 64\n  b 300 0 160 64\n`).model;
  const hints = routeHints(model, model.layout);
  assert.equal(hints.e1!.loop, true);
  assert.notEqual(hints.e2!.lane, 0);
  assert.equal(hints.e1!.side, "n", "the loop sits above, where no other line meets the block");
  const ends = edgeEnds({ shape: "rectangle", box: box(0, 0), port: null }, { shape: "rectangle", box: box(0, 0), port: null }, { loop: true });
  assert.deepEqual([ends.fromPort, ends.toPort], ["n", "n"]);
  assert.ok(ends.from.x < ends.to.x && ends.from.y === ends.to.y, "its ends sit either side of the top's middle");
  const loop = edgeRoute({ ...ends, curve: "straight", loop: true, arrows: { start: "none", end: "arrow" } });
  assert.ok(loop.label.y < -18, "the loop's middle is above the block");
  assert.ok(Math.abs(loop.label.x - (ends.from.x + ends.to.x) / 2) < 1, "and centred over its ends");
  const answer = edgeRoute({ ...edgeEnds({ shape: "rectangle", box: model.layout.b!, port: null }, { shape: "rectangle", box: model.layout.a!, port: null }), curve: "straight", lane: hints.e3!.lane, arrows: { start: "none", end: "arrow" } });
  const ask = edgeRoute({ ...edgeEnds({ shape: "rectangle", box: model.layout.a!, port: null }, { shape: "rectangle", box: model.layout.b!, port: null }), curve: "straight", lane: hints.e2!.lane, arrows: { start: "none", end: "arrow" } });
  assert.notEqual(ask.label.y, answer.label.y, "the two lines do not sit on each other");
});

test("a decision's second branch leaves from a side point", () => {
  const model = parseDiagram(`direction down\nnode ask "Valid?" shape diamond\nnode yes "Yes"\nnode no "No"\nedge ask > yes : "yes"\nedge ask > no : "no"\n\nlayout\n  ask 100 0 120 80\n  yes 0 200 160 64\n  no 240 200 160 64\n`).model;
  const hints = routeHints(model, model.layout);
  assert.equal([hints.e1!.spread, hints.e2!.spread].filter(Boolean).length, 1);
  const spread = Object.entries(hints).find(([, hint]) => hint.spread)![0];
  const edge = model.edges[spread]!;
  const ends = edgeEnds({ shape: "diamond", box: model.layout.ask!, port: null }, { shape: "rectangle", box: model.layout[edge.to.node]!, port: null }, { spread: true });
  assert.ok(ends.fromPort === "e" || ends.fromPort === "w");
});

test("a block added without a position is placed, and every saved position stays", async () => {
  const model = parseDiagram(`direction right\nnode a "A"\nnode b "B"\nnode z "Z"\nedge a > b\nedge b > z\n\nlayout\n  a 40 48 160 64\n  b 280 48 160 64\n`).model;
  const placed = await placeMissing(model);
  assert.deepEqual(placed.layout.a, { x: 40, y: 48, w: 160, h: 64 });
  assert.deepEqual(placed.layout.b, { x: 280, y: 48, w: 160, h: 64 });
  assert.ok(placed.layout.z, "z has a position");
  assert.ok(placed.layout.z!.x > 280, "z lands after b, where layout would put it");
});

test("a block with no layout row can be moved and resized", () => {
  const model = parseDiagram(`node a "A"\nnode b "B"\n\nlayout\n  a 0 0 160 64\n`).model;
  const moved = moveItems(model, [{ id: "b", x: 300, y: 20, w: 170, h: 70 }]);
  assert.deepEqual(moved.layout.b, { x: 300, y: 20, w: 170, h: 70 });
  const resized = resizeItem(model, "b", { x: 10, y: 200, w: 220, h: 90 });
  assert.deepEqual(resized.layout.b, { x: 10, y: 200, w: 220, h: 90 });
});

test("the SVG draws line labels over the blocks, wraps long ones and prints no lock tags", () => {
  const model = parseDiagram(`node a "A" locked\nnode b "B"\nedge a > b : "record payment event with a long label"\n\nlayout\n  a 0 0 160 64 locked\n  b 300 0 160 64\n`).model;
  const svg = renderDiagramSvg(model);
  assert.doesNotMatch(svg, /LOCKED/);
  assert.ok(svg.lastIndexOf("record payment") > svg.lastIndexOf(">B<"), "the label comes after the blocks");
  assert.ok((svg.match(/<text[^>]*>[^<]*(record|label)[^<]*<\/text>/g) ?? []).length >= 2, "the long label is on two rows");
});
