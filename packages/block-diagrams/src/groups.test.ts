import assert from "node:assert/strict";
import test from "node:test";
import { createGroup, groupAt, sameSize, setGroup, setSpacing } from "./edit.js";
import { layoutDiagram } from "./layout.js";
import { parseDiagram } from "./parse.js";
import { patchDiagram, sameDiagram } from "./patch.js";
import { printDiagram } from "./print.js";

const SOURCE = `title Checkout
direction right

# the edge of the system
node web "Web" shape rounded
node api "API" shape server
node db "Orders" shape cylinder

group data "Data" {
  node cache "Cache" shape cylinder
}

edge web > api
edge api > db
edge api > cache

layout
  web 0 0 160 64
  api 240 0 160 64
  db 480 0 160 64
  cache 480 160 160 64
`;

function edit(change: (model: ReturnType<typeof parseDiagram>["model"]) => ReturnType<typeof parseDiagram>["model"]): string {
  const next = change(parseDiagram(SOURCE).model);
  const text = patchDiagram(SOURCE, next);
  assert.ok(sameDiagram(parseDiagram(text).model, next), "the patched text draws the edited diagram");
  assert.match(text, /^# the edge of the system$/m, "comments stay");
  return text;
}

test("spacing reads, prints, patches and spreads the layout", async () => {
  const model = parseDiagram(`spacing 80 120\nnode a "A"\nnode b "B"\nnode c "C"\nedge a > b\nedge a > c\n`).model;
  assert.deepEqual(model.meta.spacing, { node: 80, layer: 120 });
  assert.match(printDiagram(model), /^spacing 80 120$/m);
  assert.match(edit((current) => setSpacing(current, { node: 56, layer: 72 })), /^direction right\nspacing 56 72$/m);
  const tight = await layoutDiagram(setSpacing(model, { node: 16, layer: 24 }));
  const roomy = await layoutDiagram(model);
  const gap = (laid: typeof model) => laid.layout.b!.y - (laid.layout.a!.y + laid.layout.a!.h);
  assert.ok(gap(roomy) > gap(tight), "more room between rows");
  assert.match(parseDiagram(`spacing 2 900\n`).diagnostics[0]!.message, /Spacing goes from/);
});

test("grouping the selection writes a group where its first block was", () => {
  const grouped = createGroup(parseDiagram(SOURCE).model, ["api", "db"], "Backend");
  assert.ok(grouped.id);
  const text = edit(() => grouped.model);
  assert.match(text, /^group group "Backend" \{\n {2}node api "API" shape server\n {2}node db "Orders" shape cylinder\n\}$/m);
  assert.ok(text.indexOf('node web "Web"') < text.indexOf('group group "Backend"'), "the order stays");
});

test("moving a block out of its group drops the empty group; into one puts it inside", () => {
  const out = edit((model) => setGroup(model, ["cache"], null));
  assert.doesNotMatch(out, /group data/);
  assert.match(out, /^node cache "Cache" shape cylinder$/m);
  const into = edit((model) => setGroup(model, ["db"], "data"));
  assert.match(into, /^group data "Data" \{\n {2}node cache "Cache" shape cylinder\n {2}node db "Orders" shape cylinder\n\}$/m);
});

test("a block dropped inside a group's frame belongs to that group", () => {
  const model = parseDiagram(SOURCE).model;
  assert.equal(groupAt(model, { x: 560, y: 190 }, null), "data");
  assert.equal(groupAt(model, { x: 80, y: 30 }, null), null);
  // A little way inside its own frame it stays; well outside, it leaves.
  assert.equal(groupAt(model, { x: 470, y: 150 }, "data"), "data");
  assert.equal(groupAt(model, { x: 80, y: 330 }, "data"), null);
});

test("same width and same height follow the first block, never below what the text needs", () => {
  const model = parseDiagram(SOURCE).model;
  const wide = sameSize({ ...model, layout: { ...model.layout, web: { x: 0, y: 0, w: 260, h: 90 } } }, ["web", "api", "db"], "width");
  assert.equal(wide.layout.api!.w, 260);
  assert.equal(wide.layout.db!.w, 260);
  assert.equal(wide.layout.api!.h, 64);
  const tiny = sameSize({ ...model, layout: { ...model.layout, web: { x: 0, y: 0, w: 20, h: 20 } } }, ["web", "api"], "height");
  assert.ok(tiny.layout.api!.h > 20);
});

test("an id that starts with spacing is still an id", () => {
  const parsed = parseDiagram(`node spacing-svc "Spacing service"\nnode db "DB"\nspacing-svc > db\nspacing 40\n`);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.model.edges.e1!.from.node, "spacing-svc");
  assert.deepEqual(parsed.model.meta.spacing, { node: 40, layer: 40 });
});

test("the editor's id for a second Spacing block is an id, not spacing", () => {
  const parsed = parseDiagram(`node spacing "Spacing"\nnode spacing-2 "Spacing"\nnode db "DB"\nspacing-2 > db\nspacing: 32 40\n`);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.model.edges.e1!.from.node, "spacing-2");
  assert.deepEqual(parsed.model.meta.spacing, { node: 32, layer: 40 });
});

test("spacing written after a layout section ends its rows, unless a block is named spacing", () => {
  const text = `node a "A"\nnode b "B"\nlayout\na 40 80\nb 240 80\nspacing 56 72\n`;
  const parsed = parseDiagram(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(parsed.model.meta.spacing, { node: 56, layer: 72 });
  assert.deepEqual(Object.keys(parsed.model.layout), ["a", "b"]);
  // What the editor prints keeps reading the same: spacing above the layout, a Spacing block's row inside it.
  const named = parseDiagram(`node spacing "Spacing"\nnode b "B"\nlayout\nspacing 40 80\nb 240 80\n`);
  assert.deepEqual(named.diagnostics, []);
  assert.deepEqual(named.model.layout.spacing, { x: 40, y: 80, w: 160, h: 64 });
  assert.equal(named.model.meta.spacing, undefined);
  assert.ok(sameDiagram(parseDiagram(printDiagram(parsed.model)).model, parsed.model), "prints and reads back the same");
  // Inside braces every line is a row.
  assert.match(parseDiagram(`node a "A"\nlayout {\na 40 80\nspacing 56 72\n}\n`).diagnostics[0]!.message, /no block named “spacing”/);
});
