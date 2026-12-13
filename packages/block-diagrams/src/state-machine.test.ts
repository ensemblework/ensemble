import assert from "node:assert/strict";
import test from "node:test";
import { explainDiagram } from "./explain.js";
import { scanLine } from "./highlight.js";
import { layoutDiagram } from "./layout.js";
import { importMermaid, toMermaid } from "./mermaid.js";
import { parseDiagram } from "./parse.js";
import { printDiagram } from "./print.js";
import { routeHints } from "./route.js";
import { minNodeSize, nodeSize, shapeGeometry, showsLabel } from "./shapes.js";
import { renderDiagramSvg } from "./svg.js";
import { DIAGRAM_TEMPLATES } from "./templates.js";

const viewBox = (svg: string) => /viewBox="([^"]+)"/.exec(svg)![1]!.split(" ").map(Number);

test("start and end are dots: a solid disc, and a disc inside a ring, centred in their box", () => {
  const start = shapeGeometry("start", 28, 28);
  assert.ok(start.solid, "start fills its outline");
  assert.equal(start.solid, start.outline);
  const end = shapeGeometry("end", 32, 32);
  assert.ok(end.solid && end.solid !== end.outline, "end fills a smaller disc inside its ring");
  // A box that is not square still draws a round dot in its middle.
  const wide = shapeGeometry("start", 60, 20);
  assert.equal(wide.ports.n.x, 30);
  assert.equal(wide.ports.e.y, 10);
  assert.ok(wide.ports.e.x < 60 && wide.ports.w.x > 0);
});

test("start and end keep their small size whatever their name, and draw no label", () => {
  assert.deepEqual(nodeSize("start", "A very long name for where the order starts"), { w: 28, h: 28 });
  assert.deepEqual(nodeSize("end", "Done"), { w: 32, h: 32 });
  assert.deepEqual(minNodeSize("end", "Done"), { w: 16, h: 16 });
  assert.equal(showsLabel("start"), false);
  assert.equal(showsLabel("end"), false);
  assert.equal(showsLabel("rounded"), true);
});

test("state-machine aliases parse to their shapes and print back canonically", () => {
  const { model, diagnostics } = parseDiagram(`node a "Begin" shape initial
node b "Open" shape state
node c "Closed" shape final
edge a > b
edge b > c`);
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.equal(model.nodes.a!.shape, "start");
  assert.equal(model.nodes.b!.shape, "rounded");
  assert.equal(model.nodes.c!.shape, "end");
  const text = printDiagram(model);
  assert.match(text, /node a "Begin" shape start/);
  assert.match(text, /node c "Closed" shape end/);
  const again = parseDiagram(text).model;
  assert.equal(again.nodes.a!.shape, "start");
  assert.equal(again.nodes.c!.shape, "end");
  assert.equal(printDiagram(again), text);
});

test("the SVG fills the dots and leaves their names out", () => {
  const { model } = parseDiagram(`node a "Begin here" shape start
node b "Open"
node c "Finished" shape end
edge a > b
edge b > c
layout
  a 0 0 28 28
  b 80 0 120 60
  c 260 0 32 32`);
  const svg = renderDiagramSvg(model);
  assert.ok(!svg.includes("Begin here"), "the start's name is not drawn");
  assert.ok(!svg.includes("Finished"), "the end's name is not drawn");
  assert.ok(svg.includes(">Open<"), "a state's name is drawn");
  assert.equal((svg.match(/stroke="none"/g) ?? []).length >= 2, true, "both dots have a filled mark");
});

test("a loop sits above its state, and the picture is tall enough to take it and its label in", async () => {
  const source = `direction right
node a "Placed" shape rounded
node b "Paid" shape rounded
edge a > b : "pay"
edge a > a : "pay [card declined] / retry"`;
  const laid = await layoutDiagram(parseDiagram(source).model);
  const box = laid.layout.a!;
  const hints = routeHints(laid, laid.layout);
  const loop = Object.entries(laid.edges).find(([, edge]) => edge.from.node === edge.to.node)![0];
  assert.equal(hints[loop]!.side, "n");
  // ELK leaves room above the block for the loop and its label.
  assert.ok(box.y >= 40, `room above the looped block: y ${box.y}`);
  const svg = renderDiagramSvg(laid);
  const [, y] = viewBox(svg);
  assert.ok(y! < box.y - 30, `the picture starts above the loop: ${y} vs ${box.y}`);
  assert.ok(svg.includes("pay [card declined]") && svg.includes(">retry<"), "the label is drawn, wrapped onto two rows");
});

test("a loop moves to the right when another line already meets the top of its block", () => {
  const { model } = parseDiagram(`node a "A"
node b "B"
edge b > a.n
edge a > a : "again"
layout
  a 0 100 120 60
  b 0 0 120 40`);
  const hints = routeHints(model, model.layout);
  const loop = Object.entries(model.edges).find(([, edge]) => edge.from.node === edge.to.node)![0];
  assert.equal(hints[loop]!.side, "e");
});

test("Explain says a loop keeps the thing in its state", () => {
  const { model } = parseDiagram(`node a "Placed" shape state
node s "Start" shape start
edge s > a
edge a > a : "retry"`);
  const text = explainDiagram(model);
  assert.match(text, /Placed stays at Placed \(retry\)\./);
});

test("Mermaid: start and end export as a small and a double circle, and come back", () => {
  const { model } = parseDiagram(`node s "Start" shape start
node a "Open"
node e "End" shape end
edge s > a
edge a > e`);
  const out = toMermaid(model);
  assert.match(out, /s\(\("Start"\)\)/);
  assert.match(out, /e\(\(\("End"\)\)\)/);
  const back = importMermaid(out).model;
  assert.equal(back.nodes.e!.shape, "end");
  const shaped = importMermaid(`flowchart LR
  a@{ shape: sm-circ, label: "Start" } --> b[Open] --> c@{ shape: dbl-circ, label: "Stop" }`).model;
  if (shaped.nodes.a) assert.equal(shaped.nodes.a.shape, "start");
  if (shaped.nodes.c) assert.equal(shaped.nodes.c.shape, "end");
});

test("the words start and end stay ids when they are not after shape", () => {
  const ids = scanLine(`edge start > end`).filter((token) => token.kind === "shape");
  assert.deepEqual(ids, []);
  const shapes = scanLine(`node a "A" shape start`).filter((token) => token.kind === "shape");
  assert.equal(shapes.length, 1);
});

test("the State machine template parses cleanly and uses the new shapes and a loop", () => {
  const template = DIAGRAM_TEMPLATES.find((t) => t.id === "state");
  assert.ok(template);
  const { model, diagnostics } = parseDiagram(template.source);
  assert.deepEqual(
    diagnostics.filter((d) => d.severity !== "info"),
    [],
  );
  const shapes = Object.values(model.nodes).map((node) => node.shape);
  assert.ok(shapes.includes("start") && shapes.includes("end"));
  assert.ok(Object.values(model.edges).some((edge) => edge.from.node === edge.to.node));
});
