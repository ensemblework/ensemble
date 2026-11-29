import assert from "node:assert/strict";
import test from "node:test";
import { routeAround } from "./avoid.js";
import { moveItems, reconnectEdge, setEdgeLook } from "./edit.js";
import { layoutDiagram } from "./layout.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram } from "./patch.js";
import { printDiagram } from "./print.js";
import { applyDiagramEdits } from "./refine.js";
import { currentPorts, drawLine, edgeRoute, moveRun, orthoThrough, routeAll } from "./route.js";
import { renderDiagramSvg } from "./svg.js";

const orthogonal = (points: Array<{ x: number; y: number }>) =>
  points.slice(1).every((point, index) => Math.abs(point.x - points[index]!.x) < 0.5 || Math.abs(point.y - points[index]!.y) < 0.5);

test("waypoints and dotted lines read, print and read back", () => {
  const source = `node a "A"\nnode b "B"\nedge a.e > b.n : "go" dotted via 120 40, 120 200\n`;
  const edge = parseDiagram(source).model.edges.e1!;
  assert.equal(edge.line, "dotted");
  assert.deepEqual(edge.via, [{ x: 120, y: 40 }, { x: 120, y: 200 }]);
  const printed = printDiagram(parseDiagram(source).model);
  assert.match(printed, /edge a\.e > b\.n : "go" dotted via 120 40, 120 200/);
  assert.deepEqual(parseDiagram(printed).model.edges.e1, edge);
  assert.equal(parseDiagram(`node a "A"\nnode b "B"\nnode c "C"\nedge a > b, c via 10 20\n`).model.edges.e2!.via!.length, 1, "a fan with waypoints still has both targets");
});

test("a straight line turns at each waypoint, an elbow line keeps right angles through them", () => {
  const straight = edgeRoute({ from: { x: 0, y: 0 }, to: { x: 300, y: 0 }, fromPort: "e", toPort: "w", curve: "straight", via: [{ x: 100, y: 80 }, { x: 200, y: 80 }], arrows: { start: "none", end: "arrow" } });
  assert.deepEqual(straight.points.map((point) => [point.x, point.y]), [[0, 0], [100, 80], [200, 80], [300, 0]]);
  const elbow = orthoThrough({ x: 0, y: 0 }, "e", [{ x: 150, y: 120 }], { x: 300, y: 40 }, "w");
  assert.ok(orthogonal(elbow));
  assert.ok(elbow.some((point) => point.x === 150 && point.y === 120), "it passes through the waypoint");
  // A waypoint behind the port: the line still leaves its block straight, through a stub.
  const behind = orthoThrough({ x: 0, y: 0 }, "e", [{ x: -100, y: 100 }], { x: 300, y: 0 }, "w");
  assert.ok(orthogonal(behind));
  assert.deepEqual(behind[1], { x: 16, y: 0 });
});

test("dragging a run of an elbow line moves it sideways, with a stub where it meets a block", () => {
  // An L: out of the right side, into the top.
  const l = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 150 }];
  const via = moveRun(l, 0, { x: 100, y: 60 });
  const points = [l[0]!, ...via, l[2]!];
  assert.ok(orthogonal(points));
  assert.deepEqual(points[1], { x: 16, y: 0 }, "the line still leaves its block straight");
  assert.ok(points.some((point) => point.y === 60), "the run moved to where it was dropped");
  const z = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }];
  assert.deepEqual(moveRun(z, 1, { x: 140, y: 50 }), [{ x: 140, y: 0 }, { x: 140, y: 100 }]);
});

test("an elbow line goes around a block in its way", () => {
  const blocker = { x: 120, y: -40, w: 80, h: 80 };
  const path = routeAround({ x: 0, y: 0 }, "e", { x: 320, y: 0 }, "w", [{ x: -100, y: -30, w: 100, h: 60 }, blocker, { x: 320, y: -30, w: 100, h: 60 }])!;
  assert.ok(path, "a route was found");
  assert.ok(orthogonal(path));
  const through = path.slice(1).some((point, index) => {
    const a = path[index]!;
    const midX = (a.x + point.x) / 2;
    const midY = (a.y + point.y) / 2;
    return midX > blocker.x && midX < blocker.x + blocker.w && midY > blocker.y && midY < blocker.y + blocker.h;
  });
  assert.equal(through, false, "no run crosses the block");
});

test("routes for a large diagram stay quick, and the same drawing routes once", () => {
  const lines = ["curve elbow"];
  for (let i = 0; i < 60; i += 1) lines.push(`node n${i} "Block ${i}"`);
  for (let i = 0; i < 80; i += 1) lines.push(`edge n${i % 60} > n${(i * 7 + 3) % 60}`);
  lines.push("", "layout");
  for (let i = 0; i < 60; i += 1) lines.push(`  n${i} ${(i % 10) * 220} ${Math.floor(i / 10) * 140} 160 64`);
  const model = parseDiagram(lines.join("\n")).model;
  const started = performance.now();
  const paths = routeAll(model, model.layout);
  const took = performance.now() - started;
  assert.ok(Object.keys(paths).length > 40, "most lines found a route");
  assert.ok(took < 900, `routing took ${Math.round(took)} ms`);
  const again = performance.now();
  assert.equal(routeAll(model, model.layout), paths, "a second drawing of the same blocks reuses the routes");
  assert.ok(performance.now() - again < 50);
});

test("an end inside another block gives up at once, and a crowded drawing stays within its budget", () => {
  const blocks = [{ x: 0, y: 0, w: 200, h: 100 }, { x: 40, y: 20, w: 200, h: 100 }];
  const started = performance.now();
  assert.equal(routeAround({ x: 200, y: 50 }, "e", { x: 600, y: 50 }, "w", [...blocks, { x: 600, y: 0, w: 100, h: 100 }]), null);
  assert.ok(performance.now() - started < 50, "no search of the whole grid");
  // 300 blocks packed edge to edge, every line boxed in: the budget ends it, the lines fall back to plain elbows.
  const lines = ["curve elbow"];
  for (let i = 0; i < 300; i += 1) lines.push(`node n${i} "B${i}"`);
  for (let i = 0; i < 300; i += 1) lines.push(`edge n${i} > n${(i * 37 + 11) % 300}`);
  lines.push("", "layout");
  for (let i = 0; i < 300; i += 1) lines.push(`  n${i} ${(i % 20) * 70} ${Math.floor(i / 20) * 40} 60 30`);
  const crowded = parseDiagram(lines.join("\n")).model;
  const crowdedStart = performance.now();
  routeAll(crowded, crowded.layout);
  const took = performance.now() - crowdedStart;
  assert.ok(took < 2500, `a crowded drawing routed in ${Math.round(took)} ms`);
});

test("a line's end moves to another block or side, and Auto lets both ends pick again", () => {
  const model = parseDiagram(`node a "A"\nnode b "B"\nnode c "C"\nedge a.e > b.w\n\nlayout\n  a 0 0 160 64\n  b 300 0 160 64\n  c 300 200 160 64\n`).model;
  const moved = reconnectEdge(model, "e1", "to", { node: "c", port: "n" });
  assert.deepEqual(moved.edges.e1!.to, { node: "c", port: "n" });
  const auto = setEdgeLook(model, ["e1"], { ports: { from: null, to: null } });
  assert.match(patchDiagram(printDiagram(model), auto), /^edge a > b$/m);
  assert.deepEqual(currentPorts(auto, "e1"), { from: "e", to: "w" });
});

test("waypoints move with a line whose blocks move together, and Reorganize drops them", async () => {
  const model = parseDiagram(`node a "A"\nnode b "B"\nnode c "C"\nedge a > b via 200 100\n\nlayout\n  a 0 0 160 64\n  b 300 0 160 64\n  c 0 300 160 64\n`).model;
  assert.deepEqual(moveItems(model, [{ id: "a", x: 10, y: 20 }, { id: "b", x: 310, y: 20 }]).edges.e1!.via, [{ x: 210, y: 120 }]);
  assert.deepEqual(moveItems(model, [{ id: "a", x: 10, y: 20 }]).edges.e1!.via, [{ x: 200, y: 100 }], "one block moving leaves them where they are");
  assert.equal((await layoutDiagram(model)).edges.e1!.via, undefined);
});

test("a line with waypoints leaves towards the first one", () => {
  const edge = parseDiagram(`node a "A"\nnode b "B"\nedge a > b via 80 -200\n`).model.edges.e1!;
  const { ends } = drawLine(edge, { shape: "rectangle", box: { x: 0, y: 0, w: 160, h: 64 } }, { shape: "rectangle", box: { x: 400, y: 0, w: 160, h: 64 } }, undefined);
  assert.equal(ends.fromPort, "n");
});

test("dotted lines are drawn as dots, and the assistant can set line style, sides and waypoints", () => {
  const model = parseDiagram(`node a "A"\nnode b "B"\nedge a > b dotted\n\nlayout\n  a 0 0 160 64\n  b 300 0 160 64\n`).model;
  assert.match(renderDiagramSvg(model), /stroke-dasharray="0\.01 /);
  const edited = applyDiagramEdits(`node a "A"\nnode b "B"\nedge a.e > b.w\n`, [{ op: "set_edge", id: "e1", line: "dotted", autoSides: true, via: [{ x: 10, y: 10 }] }]);
  assert.match(edited.source, /^edge a > b dotted via 10 10$/m);
});
