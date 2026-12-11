import assert from "node:assert/strict";
import test from "node:test";
import { DIAGRAM_TEMPLATES, STARTER_SOURCE, printDiagram, parseDiagram } from "@ensemble/block-diagrams";
import { defaultStyleProfile } from "@ensemble/drawing";
import { DIAGRAM_LEARNING, factsOf, learnDiagramHabits } from "./diagram-habits.js";

const diagram = (head: string, shapes: string[]) => factsOf(`${head}\n${shapes.map((shape, i) => `node n${i} "Block ${i}" shape ${shape}`).join("\n")}`);
const habits = () => defaultStyleProfile().diagram;

test("layout, edges and shapes are learned from the person's diagrams when they agree", () => {
  // Ten blocks: six rounded, three cylinders, one diamond.
  const diagrams = [diagram("direction right\ncurve elbow", ["rounded", "rounded", "cylinder", "rounded"]), diagram("direction right\ncurve elbow", ["rounded", "cylinder", "rounded", "diamond"]), diagram("direction down\ncurve elbow", ["rounded", "cylinder"])];
  const out = learnDiagramHabits(habits(), { diagrams, notes: [] });
  assert.equal(out.habits.direction, "right", "the two that left down run right");
  assert.equal(out.habits.edge, "elbow");
  assert.deepEqual(out.habits.shapes, ["rounded", "cylinder"], "the shapes covering most blocks");
  assert.equal(out.habits.labels, "typed");
  assert.deepEqual(out.changed.sort(), ["direction", "edge", "labels", "shapes"].sort(), "labels typed, now learned");
  assert.deepEqual(out.habits.learned?.sort(), ["direction", "edge", "labels", "shapes"].sort());
  assert.deepEqual(out.habits.colors, habits().colors, "colours are never learned");
});

test("a habit the person set is never replaced, and too little evidence changes nothing", () => {
  const diagrams = [diagram("direction right", ["rounded"]), diagram("direction right", ["rounded"])];
  const set = { ...habits(), direction: "down" as const, set: ["direction" as const] };
  const out = learnDiagramHabits(set, { diagrams, notes: [] });
  assert.equal(out.habits.direction, "down", "set by the person");
  assert.ok(!out.changed.includes("direction") && !out.habits.learned?.includes("direction"));
  const one = learnDiagramHabits(habits(), { diagrams: [diagrams[0]!], notes: [] });
  assert.deepEqual(one.changed, [], `fewer than ${DIAGRAM_LEARNING.minDiagrams} diagrams`);
  assert.equal(one.habits.learned, undefined);
  // A habit learned before and set by the person since is theirs: learning drops it from what it holds.
  const since = learnDiagramHabits({ ...habits(), direction: "left", set: ["direction"], learned: ["direction", "edge"] }, { diagrams, notes: [] });
  assert.equal(since.habits.direction, "left");
  assert.ok(!since.habits.learned?.includes("direction") && since.habits.learned?.includes("edge"));
  // The same evidence again changes nothing.
  const again = learnDiagramHabits(out.habits, { diagrams, notes: [] });
  assert.deepEqual(again.changed, []);
  const split = learnDiagramHabits(habits(), { diagrams: [diagram("direction right", []), diagram("direction left", [])], notes: [] });
  assert.equal(split.habits.direction, "down", "no direction most of them share");
});

test("labels are handwritten when the person writes notes on blocks in more than one diagram", () => {
  const diagrams = [diagram("direction down", ["rounded", "rounded", "rounded", "rounded"]), diagram("direction down", ["rounded", "rounded", "rounded", "rounded"])];
  const notes = [
    { diagram: "d1", node: "n0" },
    { diagram: "d1", node: "n1" },
    { diagram: "d2", node: "n0" },
  ];
  assert.equal(learnDiagramHabits(habits(), { diagrams, notes }).habits.labels, "handwritten");
  const typed = learnDiagramHabits(habits(), { diagrams, notes: notes.slice(0, 2) });
  assert.equal(typed.habits.labels, "typed", "one diagram is not a habit");
  assert.ok(typed.changed.includes("labels"), "eight labels the person typed");
  const few = learnDiagramHabits(habits(), { diagrams: [diagram("", ["rounded"]), diagram("", ["rounded"])], notes: [] });
  assert.ok(!few.changed.includes("labels"), `fewer than ${DIAGRAM_LEARNING.minNodes} typed labels teach nothing`);
});

test("what the text leaves to the defaults is not a choice: no stated direction or curve, and plain blocks, teach nothing", () => {
  const plain = (n: number) => factsOf(Array.from({ length: n }, (_, i) => `node p${i} "Plain ${i}"`).join("\n"));
  assert.deepEqual(plain(3), { shapes: [], labels: 3 }, "down, straight and rectangles by default");
  const out = learnDiagramHabits(habits(), { diagrams: [plain(5), plain(5), plain(5)], notes: [] });
  assert.ok(!out.changed.includes("direction") && !out.changed.includes("edge") && !out.changed.includes("shapes"), JSON.stringify(out.changed));
  assert.equal(out.habits.learned?.includes("direction") ?? false, false);
  // Two that state right, among many that state nothing: right is what they chose.
  const stated = learnDiagramHabits(habits(), { diagrams: [plain(2), plain(2), plain(2), diagram("direction right", []), diagram("direction right", [])], notes: [] });
  assert.equal(stated.habits.direction, "right");
  // A text that names rectangles chose them.
  const boxes = factsOf('node a "A" shape rectangle\nnode b "B" shape rectangle\nnode c "C"');
  assert.deepEqual(boxes.shapes, ["rectangle", "rectangle"]);
});

test("only what changed from the starting text counts: the starter's and templates' own direction, curve, shapes and labels do not", () => {
  const plus = (text: string, more: string) => `${text.trimEnd()}\n${more}\n`;
  // Two blank diagrams with one block each, and two untouched templates.
  const blank = (n: number) => factsOf(plus(STARTER_SOURCE, `node mine${n} "Mine ${n}" shape rectangle`), "starter");
  const [flow, architecture] = DIAGRAM_TEMPLATES;
  const untouched = [flow!, architecture!].map((template) => factsOf(template.source, `template:${template.id}`));
  for (const facts of untouched) assert.deepEqual(facts, { shapes: [], labels: 0 }, "an untouched template chose nothing");
  assert.deepEqual(blank(1), { shapes: ["rectangle"], labels: 1 });
  const out = learnDiagramHabits(habits(), { diagrams: [blank(1), blank(2), ...untouched], notes: [] });
  assert.deepEqual(out.changed, [], JSON.stringify(out.habits));
  assert.equal(out.habits.learned, undefined);

  // A template built on: its own right and elbow and its blocks' shapes are not the person's; a change is.
  const built = factsOf(plus(architecture!.source, 'node cache "Cache" shape cylinder'), `template:${architecture!.id}`);
  assert.deepEqual(built, { shapes: ["cylinder"], labels: 1 });
  const turned = factsOf(architecture!.source.replace("direction right", "direction down"), `template:${architecture!.id}`);
  assert.equal(turned.direction, "down", "changed from the template's right");

  // Printed whole (a Mermaid import, or the canvas reprinting the text): every block names its shape, so none counts.
  const printed = printDiagram(parseDiagram('node a "A" shape diamond\nnode b "B" shape circle').model);
  assert.deepEqual(factsOf(printed).shapes, []);
  assert.deepEqual(factsOf(printed, "mermaid"), { shapes: [], labels: 0 });

  // Made before the start was recorded: blocks exactly as the starter or a template gives them are not counted.
  assert.deepEqual(factsOf(plus(flow!.source.replace(/^direction down$/m, ""), 'node mine "Mine" shape hexagon')).shapes, ["hexagon"]);
});

test("the frozen start wins: a template changed since, or a copy's original, is compared as it was then", () => {
  // Started from a flowchart template as it was (circles and a diamond, running right); today's template differs.
  const then = 'direction right\nnode a "Go" shape circle\nnode b "Ask" shape diamond\nedge a > b\n';
  const now = `${then}node mine "Mine" shape hexagon\n`;
  assert.deepEqual(factsOf(now, "template:flowchart", then), { shapes: ["hexagon"], labels: 1 }, "only what was added");
  // Against today's flowchart instead, right and the template's own blocks would read as chosen.
  assert.equal(factsOf(now, "template:flowchart").direction, "right");
  // A copy starts from its original's text: the original's choices are not the copy's.
  assert.deepEqual(factsOf(now, null, now), { shapes: [], labels: 0 });
});
