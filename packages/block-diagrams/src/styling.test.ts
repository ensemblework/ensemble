import assert from "node:assert/strict";
import test from "node:test";
import { restack, setAlign, setEdgeLook, setShape } from "./edit.js";
import { layoutOverlaps, withoutOverlappingLayout } from "./layout.js";
import { edgeLabelLines } from "./layout.js";
import { lineColor } from "./palette.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram } from "./patch.js";
import { printDiagram } from "./print.js";
import { applyDiagramEdits } from "./refine.js";
import { renderDiagramSvg } from "./svg.js";

const SOURCE = `# Styles\nnode a "Alpha" shape rectangle\nnode b "Beta" shape rectangle\ntext note "Remember"\nedge a > b : "a rather long label on this line"\n\nlayout\n  a 0 0 160 64\n  b 300 0 160 64\n  note 0 120 160 40\n`;

test("alignment, stacking, line colour and label width read, print and read back", () => {
  const source = `node a "A" align left valign top z 2\ntext t "T" align right z -1\nnode b "B"\nedge a > b : "go" color red wrap 240\nedge b > a color #336699\n`;
  const model = parseDiagram(source).model;
  assert.deepEqual([model.nodes.a!.align, model.nodes.a!.valign, model.nodes.a!.z], ["left", "top", 2]);
  assert.deepEqual([model.texts.t!.align, model.texts.t!.z], ["right", -1]);
  assert.deepEqual([model.edges.e1!.color, model.edges.e1!.wrap, model.edges.e2!.color], ["red", 240, "#336699"]);
  const printed = printDiagram(model);
  assert.match(printed, /node a "A" shape rectangle align left valign top z 2/);
  assert.match(printed, /edge a > b : "go" color red wrap 240/);
  assert.deepEqual(parseDiagram(printed).model, model);
  assert.match(parseDiagram(`node a "A"\nnode b "B"\nedge a > b color mauve\n`).diagnostics[0]!.message, /colour “mauve”/);
});

test("the canvas edits write only the lines they touch", () => {
  const edit = (change: (model: ReturnType<typeof parseDiagram>["model"]) => ReturnType<typeof parseDiagram>["model"]) => patchDiagram(SOURCE, change(parseDiagram(SOURCE).model));
  const shaped = edit((model) => setShape(model, ["a"], "circle"));
  assert.match(shaped, /^node a "Alpha" shape circle$/m);
  assert.match(shaped, /^# Styles$/m);
  assert.match(shaped, /^ {2}a 0 0 (\d+) \1$/m, "a circle stays round");
  assert.match(edit((model) => setAlign(model, ["a", "note"], { align: "right", valign: "bottom" })), /^node a "Alpha" shape rectangle align right valign bottom$/m);
  assert.match(edit((model) => setAlign(model, ["note"], { align: "center" })), /^text note "Remember" align center$/m);
  assert.match(edit((model) => restack(model, ["a"], "back")), /^node a "Alpha" shape rectangle z -1$/m);
  assert.match(edit((model) => setEdgeLook(model, ["e1"], { color: "green", wrap: 80 })), /^edge a > b : "a rather long label on this line" color green wrap 80$/m);
});

test("a narrower label wraps onto more rows, and a coloured line is drawn in its colour", () => {
  const label = "a rather long label on this line";
  assert.ok(edgeLabelLines(label, null, 60).length > edgeLabelLines(label, null).length);
  const model = setEdgeLook(parseDiagram(SOURCE).model, ["e1"], { color: "red" });
  assert.ok(renderDiagramSvg(model).includes(`stroke="${lineColor("red", "light")}"`));
  assert.equal(lineColor("#336699", "dark"), "#336699");
});

test("the export draws blocks in their stacking order and labels where they are aligned", () => {
  const model = parseDiagram(`node a "Under" z -1\nnode b "Over" align left\n\nlayout\n  a 0 0 160 64\n  b 40 20 160 64\n`).model;
  const svg = renderDiagramSvg(model);
  assert.ok(svg.indexOf(">Under<") < svg.indexOf(">Over<"));
  assert.match(svg, /text-anchor="start"[^>]*>Over</);
  assert.ok(svg.indexOf(">Under<") < svg.indexOf(">Over<"));
  const front = restack(model, ["a"], "front");
  assert.ok(renderDiagramSvg(front).indexOf(">Under<") > renderDiagramSvg(front).indexOf(">Over<"));
});

test("the assistant can set a block's alignment and a line's colour and label width", () => {
  const edited = applyDiagramEdits(SOURCE, [
    { op: "set_node", id: "a", align: "left" },
    { op: "set_edge", id: "e1", lineColor: "blue", wrap: 120 },
  ]);
  assert.match(edited.source, /^node a "Alpha" shape rectangle align left$/m);
  assert.match(edited.source, /color blue wrap 120$/m);
  assert.throws(() => applyDiagramEdits(SOURCE, [{ op: "set_edge", id: "e1", lineColor: "mauve" }]), /Unknown colour/);
});

test("blocks stacked on purpose keep their layout when an agent writes the diagram", () => {
  const stacked = parseDiagram(`node back "Back"\nnode front "Front" z 1\ntext note "Caption"\n\nlayout\n  back 0 0 160 64\n  front 40 20 160 64\n  note 10 10 120 40\n`).model;
  assert.deepEqual(layoutOverlaps(stacked), []);
  assert.equal(withoutOverlappingLayout(stacked), stacked, "positions stay");
  const accident = parseDiagram(`node a "A"\nnode b "B"\n\nlayout\n  a 0 0 160 64\n  b 40 20 160 64\n`).model;
  assert.equal(layoutOverlaps(accident).length, 1, "blocks on top of each other by accident still count");
  const edited = applyDiagramEdits(`node back "Back"\nnode front "Front" z 1\n\nlayout\n  back 0 0 160 64\n  front 40 20 160 64\n`, [{ op: "rename_node", id: "back", label: "Behind" }]);
  assert.deepEqual(edited.model.layout.front, { x: 40, y: 20, w: 160, h: 64 });
});
