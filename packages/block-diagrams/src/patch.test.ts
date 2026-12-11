import assert from "node:assert/strict";
import test from "node:test";
import { addBlock, connectBlocks, moveItems, removeItems, renameItem, setColor, setEdgeLook, setShape } from "./edit.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram, sameDiagram } from "./patch.js";

const SOURCE = `# Checkout, drafted by the assistant
title Checkout
direction right

# todo: ask Jonah about the retry budget
start "Start" (circle)
node pay "Pay" shape rectangle
node done "Done" shape rounded

start > pay : "go"
// the happy path
edge pay > done

layout
  start 40 40 80 80
  pay 200 48 160 64
  done 420 48 160 64
`;

function edit(source: string, change: (model: ReturnType<typeof parseDiagram>["model"]) => ReturnType<typeof parseDiagram>["model"]): string {
  const next = change(parseDiagram(source).model);
  const text = patchDiagram(source, next);
  assert.ok(sameDiagram(parseDiagram(text).model, next), "the patched text draws the edited diagram");
  return text;
}

test("moving a block rewrites only its layout row and keeps comments and short forms", () => {
  const text = edit(SOURCE, (model) => moveItems(model, [{ id: "pay", x: 240, y: 60 }]));
  assert.equal(text, SOURCE.replace("  pay 200 48 160 64", "  pay 240 60 160 64"));
});

test("renaming a block rewrites its own line only", () => {
  const text = edit(SOURCE, (model) => renameItem(model, "start", "Begin"));
  assert.match(text, /^# todo: ask Jonah about the retry budget$/m);
  assert.match(text, /^node start "Begin" shape circle$/m);
  assert.match(text, /^start > pay : "go"$/m);
  assert.match(text, /^\/\/ the happy path$/m);
});

test("a new block and a new line go after their kind, and a layout row is added", () => {
  const text = edit(SOURCE, (model) => {
    const added = addBlock(model, "diamond", { x: 600, y: 40 }, "Check");
    return connectBlocks(added, { node: "done", port: null }, { node: "diamond", port: null })!;
  });
  const lines = text.split("\n");
  assert.equal(lines.indexOf('node diamond "Check" shape diamond'), lines.indexOf('node done "Done" shape rounded') + 1);
  assert.equal(lines.indexOf("edge done > diamond"), lines.indexOf("edge pay > done") + 1);
  assert.match(text, /^ {2}diamond \d+ \d+ \d+ \d+$/m);
  assert.match(text, /^# Checkout, drafted by the assistant$/m);
});

test("deleting a block removes its line, its lines and its row", () => {
  const text = edit(SOURCE, (model) => removeItems(model, ["done"]));
  assert.doesNotMatch(text, /done/);
  assert.match(text, /^\/\/ the happy path$/m);
});

test("styling a line rewrites that line in place", () => {
  const model = parseDiagram(SOURCE).model;
  const id = Object.entries(model.edges).find(([, edge]) => edge.to.node === "done")![0];
  const text = edit(SOURCE, (current) => setEdgeLook(current, [id], { width: 3, line: "dashed" }));
  assert.match(text, /^edge pay --> done width 3$/m);
  assert.match(text, /^start > pay : "go"$/m);
});

test("a chain is split into one line per hop only when one of its hops changes", () => {
  const source = "node a \"A\" shape rectangle\nnode b \"B\" shape rectangle\nnode c \"C\" shape rectangle\n\nedge a > b > c\n";
  const same = edit(source, (model) => setColor(model, ["a"], "red"));
  assert.match(same, /^edge a > b > c$/m);
  const split = edit(source, (model) => setEdgeLook(model, ["e2"], { label: "then" }));
  assert.match(split, /^edge a > b\nedge b > c : "then"$/m);
});

test("blocks in an indented group stay in it, and a removed group keeps its members", () => {
  const source = "group back \"Backend\"\n  # the public API\n  node api \"API\" shape server\n  node db \"DB\" shape cylinder\n\nnode web \"Web\" shape rounded\nedge web > api\n";
  const renamed = edit(source, (model) => renameItem(model, "db", "Orders"));
  assert.match(renamed, /^ {2}node db "Orders" shape cylinder$/m);
  const ungrouped = edit(source, (model) => removeItems(model, ["back"]));
  assert.match(ungrouped, /^# the public API\nnode api "API" shape server$/m);
  assert.doesNotMatch(ungrouped, /group/);
});

test("changing the diagram's curve keeps lines that already said their own", () => {
  const source = "node a \"A\" shape rectangle\nnode b \"B\" shape rectangle\nnode c \"C\" shape rectangle\nedge a > b\nedge b > c curve elbow\n";
  const text = edit(source, (model) => ({ ...model, meta: { ...model.meta, curve: "curved" } }));
  assert.match(text, /^curve curved$/m);
  assert.match(text, /^edge a > b curve straight$/m);
  assert.match(text, /^edge b > c curve elbow$/m);
});

test("a line that names a block by its label still reads after the block is renamed", () => {
  const source = "node login \"Login page\" shape rounded\nnode db \"DB\" shape cylinder\nedge \"Login page\" > db\n";
  const text = edit(source, (model) => renameItem(model, "login", "Sign in"));
  assert.match(text, /^edge login > db$/m);
});

test("Mermaid text is printed as Ensemble text", () => {
  const text = patchDiagram("flowchart LR\n  a --> b\n", parseDiagram("flowchart LR\n  a --> b\n").model);
  assert.match(text, /^edge a > b$/m);
});

test("a block the canvas adds as `block` keeps its layout row inside the layout section", () => {
  const text = edit(SOURCE, (model) => addBlock(model, "rectangle", { x: 600, y: 200 }));
  assert.match(text, /^ {2}block \d+ \d+ \d+ \d+$/m);
  assert.deepEqual(parseDiagram(text).diagnostics, []);
  assert.match(text, /^# todo: ask Jonah about the retry budget$/m);
});

test("a canvas edit keeps plain blocks plain, and names the shape of a block added there", () => {
  const plain = `node a "Alpha"\nnode b "Beta" shape rectangle\nnode c "Gamma" shape rounded\n\nedge a > b\n`;
  // A new rectangle (picked on the canvas, so named), a renamed plain block, and a recoloured named one.
  const added = edit(plain, (model) => addBlock(model, "rectangle", { x: 300, y: 40 }, "Delta"));
  assert.match(added, /^node block "Delta" shape rectangle$/m, "a block added on the canvas names its shape, rectangle too");
  const renamed = edit(plain, (model) => renameItem(model, "a", "First"));
  assert.match(renamed, /^node a "First"$/m);
  const coloured = edit(plain, (model) => setColor(model, ["b"], "blue"));
  assert.match(coloured, /^node b "Beta" shape rectangle color blue$/m, "a line that named rectangle keeps it");
  // Choosing a shape writes it; a new block of another shape names it.
  assert.match(edit(plain, (model) => setShape(model, ["a"], "diamond")), /^node a "Alpha" shape diamond$/m);
  assert.match(edit(plain, (model) => addBlock(model, "cylinder", { x: 300, y: 40 }, "Store")), /shape cylinder$/m);
});
