import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DIAGRAM_TEMPLATES, STARTER_SOURCE } from "@ensemble/block-diagrams";
import { contentKey, startOf, startedFromOf, startingText } from "./started-from.js";

test("the starter and the templates are pinned: diagrams made before started_with are read against them", () => {
  // A diagram made before `started_with` was recorded is compared with today's starter or template of its name
  // (`startingText`). Changing one changes what those diagrams count as the person's: record their start first (a
  // migration filling `started_with` for `started_from` of that name), then update this pin.
  const all = [["starter", STARTER_SOURCE], ...DIAGRAM_TEMPLATES.map((template) => [template.id, template.source])];
  assert.equal(createHash("sha256").update(JSON.stringify(all)).digest("hex"), "0b2550b4d6ad84f8d04867fe412035a39deb5c9740d7dcd29baa292553982e86");
});

test("content is the same whatever the title, layout, or order of its lines", () => {
  const text = 'title "Plan"\ndirection right\nnode a "A" shape rounded\nnode b "B"\nnode c "C"\nedge a > b\nedge b > c : "then"\n';
  const shuffled = 'title "Other"\ndirection right\nnode c "C"\nnode b "B"\nnode a "A" shape rounded\nedge b > c : "then"\nedge a > b\n\nlayout\n  a 0 0 160 60\n';
  assert.equal(contentKey(shuffled), contentKey(text));
  assert.notEqual(contentKey(text.replace('"then"', '"after"')), contentKey(text), "a changed label is other content");
});

test("a template is recognised however its lines are ordered; the start is frozen as it was given", () => {
  const flow = DIAGRAM_TEMPLATES[0]!;
  const lines = flow.source.trim().split("\n");
  const nodes = lines.filter((line) => line.startsWith("node ")).reverse();
  const reordered = [...lines.filter((line) => !line.startsWith("node ") && !line.startsWith("edge ")), ...nodes, ...lines.filter((line) => line.startsWith("edge ")).reverse()].join("\n");
  assert.equal(startedFromOf(reordered), `template:${flow.id}`);
  assert.deepEqual(startOf(undefined, STARTER_SOURCE), { startedFrom: "starter", startedWith: STARTER_SOURCE });
  assert.deepEqual(startOf('node mine "Mine"', 'node mine "Mine"\n'), { startedFrom: null, startedWith: null }, "the maker's own text gives nothing");
  assert.equal(startingText(`template:${flow.id}`, "frozen"), "frozen", "the frozen text wins over today's template");
  assert.equal(startingText(`template:${flow.id}`), flow.source);
  assert.equal(startingText("mermaid"), null);
});
