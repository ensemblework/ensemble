import assert from "node:assert/strict";
import test from "node:test";
import { defaultStyleProfile } from "@ensemble/drawing";
import { DIAGRAM_LEARNING, factsOf, learnDiagramHabits } from "./diagram-habits.js";

const diagram = (head: string, shapes: string[]) => factsOf(`${head}\n${shapes.map((shape, i) => `node n${i} "Block ${i}" shape ${shape}`).join("\n")}`);
const habits = () => defaultStyleProfile().diagram;

test("layout, edges and shapes are learned from the person's diagrams when they agree", () => {
  // Ten blocks: six rounded, three cylinders, one diamond.
  const diagrams = [diagram("direction right\ncurve elbow", ["rounded", "rounded", "cylinder", "rounded"]), diagram("direction right\ncurve elbow", ["rounded", "cylinder", "rounded", "diamond"]), diagram("direction down\ncurve elbow", ["rounded", "cylinder"])];
  const out = learnDiagramHabits(habits(), { diagrams, notes: [] });
  assert.equal(out.habits.direction, "right", "2 of 3 run right");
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
  const diagrams = [diagram("direction down", ["rounded"]), diagram("direction down", ["rounded"])];
  const notes = [
    { diagram: "d1", node: "n0" },
    { diagram: "d1", node: "n1" },
    { diagram: "d2", node: "n0" },
  ];
  assert.equal(learnDiagramHabits(habits(), { diagrams, notes }).habits.labels, "handwritten");
  assert.equal(learnDiagramHabits(habits(), { diagrams, notes: notes.slice(0, 2) }).habits.labels, "typed", "one diagram is not a habit");
});

test("what the text leaves to the defaults is not a choice: no stated direction or curve, and plain blocks, teach nothing", () => {
  const plain = (n: number) => factsOf(Array.from({ length: n }, (_, i) => `node p${i} "Plain ${i}"`).join("\n"));
  assert.deepEqual(plain(3), { shapes: [] }, "down, straight and rectangles by default");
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
