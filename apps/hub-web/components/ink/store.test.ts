import assert from "node:assert/strict";
import test from "node:test";
import { type DrawingElement, type FreedrawElement, type InkAnchor, type InkElement, bump, createFreedraw, ensembleData, incomingWins, indexAbove } from "./element";
import { sanitizeForSave, toTombstone, validateElement } from "@ensemble/drawing";
import { fractionInside, framePoints, pointInPolygon } from "./geometry";
import { EraseGesture, MAX_POINTS, StrokeGesture } from "./gestures";
import { type InkAnchorFrame, type InkChangeMeta, type InkFrameHost, type InkStrokeShape, InkStore } from "./store";
import { eraserRadius } from "./theme";
import { EditHistory } from "../diagrams/history";

/** Where a freshly drawn stroke is: its own position, unscaled. */
const own = (element: FreedrawElement) => ({ x: element.x, y: element.y, scaleX: 1, scaleY: 1 });
const live = (element: InkElement | undefined) => element as DrawingElement;

type Emitted = { changed: InkElement[]; meta: InkChangeMeta };

function host(
  options: { anchorFor?: (stroke: InkStrokeShape) => InkAnchor | null; frameFor?: (anchor: InkAnchor, element: FreedrawElement) => InkAnchorFrame; out?: Emitted[] } = {},
): InkFrameHost {
  return {
    hitArea: () => null,
    toFrame: (x, y) => ({ x, y }),
    anchorFor: options.anchorFor,
    frameFor: options.frameFor,
    onChange: (changed, meta) => options.out?.push({ changed, meta }),
    scheme: () => "light",
    livePath: () => null,
    guidePath: () => null,
    selectionBox: () => null,
  };
}

function stroke(points: Array<[number, number]>, index = "a0"): FreedrawElement {
  return createFreedraw({
    points: points.map(([x, y]) => ({ x, y })),
    pressures: points.map(() => 0.5),
    simulatePressure: false,
    strokeColor: "#1e1e1e",
    strokeWidth: 0.5,
    opacity: 100,
    index,
  });
}

test("a new stroke is a whole Excalidraw freedraw element, relative to its first point", () => {
  const element = stroke([[10, 20], [14, 26], [30, 22]]);
  assert.equal(element.type, "freedraw");
  assert.equal(element.x, 10);
  assert.equal(element.y, 20);
  assert.deepEqual(element.points, [[0, 0], [4, 6], [20, 2]]);
  assert.equal(element.width, 20);
  assert.equal(element.height, 6);
  assert.equal(element.version, 1);
  assert.equal(element.lastCommittedPoint, null);
  assert.equal(element.pressures.length, 3);
  assert.equal(element.id.length, 21);
  const simulated = createFreedraw({ points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], pressures: [0.5, 0.5], simulatePressure: true, strokeColor: "#000000", strokeWidth: 1, opacity: 100, index: "a0" });
  assert.deepEqual(simulated.pressures, [], "Excalidraw keeps no pressures when it simulates them");
});

test("z-order indices rise for each new stroke", () => {
  const a = stroke([[0, 0], [1, 1]], indexAbove([]));
  const b = stroke([[0, 0], [1, 1]], indexAbove([a]));
  const c = stroke([[0, 0], [1, 1]], indexAbove([a, b]));
  assert.ok(a.index! < b.index! && b.index! < c.index!);
});

test("merge: a higher version wins, a tie goes to the lower nonce, older copies are ignored", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const base = stroke([[0, 0], [10, 0]]);
  store.sync("p", [base]);
  const newer = { ...bump(base, { strokeColor: "#e03131" }) };
  store.sync("p", [newer, base]);
  assert.equal(live(store.element("p", base.id)).strokeColor, "#e03131");
  const tie = { ...newer, strokeColor: "#2f9e44", versionNonce: newer.versionNonce - 1 };
  assert.equal(incomingWins(newer, tie), true);
  store.sync("p", [tie]);
  assert.equal(live(store.element("p", base.id)).strokeColor, "#2f9e44");
  assert.equal(out.length, 0, "applying the host's copy emits nothing");
});

test("undo and redo write the old content back as new versions, and remote edits never enter history", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const remote = stroke([[0, 0], [5, 5]]);
  store.sync("p", [remote]);
  const mine = stroke([[0, 0], [10, 10]], "a1");
  store.commit("p", [mine], { input: "pen" });
  assert.deepEqual(out[0]!.meta, { input: "pen" });
  assert.equal(store.ui().canUndo, true);

  assert.equal(store.undo(), true);
  assert.deepEqual(out[1]!.meta, { input: "pointer", source: "undo" }, "the host learns the change was a step undone");
  const undone = out[1]!.changed[0]!;
  assert.equal(undone.id, mine.id);
  assert.equal(undone.isDeleted, true);
  assert.equal(undone.version, mine.version + 1);
  assert.equal(store.elements("p").length, 1);
  assert.equal(store.ui().canRedo, true);

  assert.equal(store.redo(), true);
  assert.equal(out[2]!.meta.source, "redo");
  const redone = out[2]!.changed[0]!;
  assert.equal(redone.isDeleted, false);
  assert.equal(redone.version, mine.version + 2);
  assert.equal(store.elements("p").length, 2);

  assert.equal(store.undo(), true);
  assert.equal(store.undo(), false, "the remote stroke is not mine to undo");
});

test("an erase is one undo step that brings every erased stroke back", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const a = stroke([[0, 0], [5, 5]], "a0");
  const b = stroke([[0, 0], [8, 8]], "a1");
  store.sync("p", [a, b]);
  store.commit("p", [bump(a, { isDeleted: true }), bump(b, { isDeleted: true })], { input: "pen" });
  assert.equal(store.elements("p").length, 0);
  store.undo();
  assert.equal(store.elements("p").length, 2);
  assert.ok(out[1]!.changed.every((element) => !element.isDeleted && element.version === 3));
});

test("block ink is stored relative to its block, scales with the column, follows it, and hides when the block is gone", () => {
  const blocks = new Map([["b1", { x: 0, y: 100 }], ["b2", { x: 0, y: 300 }]]);
  let column = 600;
  const store = new InkStore();
  const out: Emitted[] = [];
  const anchorHost = host({
    out,
    anchorFor: ({ bounds }) => ({ kind: "block", id: bounds.minY >= 300 ? "b2" : "b1" }),
    frameFor: (anchor) => {
      const block = anchor.kind === "block" ? blocks.get(anchor.id) : undefined;
      return block ? { ...block, w: column } : null;
    },
  });
  store.attach("p", anchorHost);
  const drawn = stroke([[40, 320], [80, 330]]);
  const anchored = store.anchored(anchorHost, drawn, own(drawn));
  assert.deepEqual(ensembleData(anchored)?.anchor, { kind: "block", id: "b2" });
  assert.equal(ensembleData(anchored)?.w, 600, "the column width the ink is drawn at");
  assert.equal(anchored.x, 40);
  assert.equal(anchored.y, 20, "offset from the block's top-left");
  assert.deepEqual(ensembleData(anchored)?.at, { x: 40, y: 320 });
  store.commit("p", [anchored], { input: "pen" });

  const before = store.placement("p", anchored)!;
  assert.equal(before.y, 320);
  blocks.set("b2", { x: 0, y: 360 });
  store.relayout("p");
  const after = store.placement("p", anchored)!;
  assert.notEqual(before, after);
  assert.equal(after.y, 380, "a paragraph added above moves the ink with its block");

  blocks.set("b1", { x: 0, y: 100 });
  store.relayout("p");
  assert.equal(store.placement("p", anchored), after, "an unchanged anchor keeps its placement object, so strokes do not re-render");

  column = 300;
  store.relayout("p");
  const half = store.placement("p", anchored)!;
  assert.equal(half.scaleX, 0.5, "a narrower column scales the ink with it, evenly");
  assert.equal(half.scaleY, 0.5);
  assert.deepEqual(framePoints(anchored, half)[0], [20, 370]);

  column = 600;
  blocks.delete("b2");
  store.relayout("p");
  assert.equal(store.placement("p", anchored), null, "the block is gone: the ink is hidden, not moved");
  assert.equal(store.bounds("p", anchored), null);
  assert.deepEqual(store.lostElements("p").map((element) => element.id), [anchored.id]);
  assert.equal(store.element("p", anchored.id)?.isDeleted, false, "nor deleted");

  blocks.set("b2", { x: 0, y: 360 });
  store.relayout("p");
  assert.equal(store.lostElements("p").length, 0, "undo of the block delete brings the ink back with it");

  blocks.delete("b2");
  store.relayout("p");
  store.releaseLost("p");
  const shown = store.element("p", anchored.id) as FreedrawElement;
  assert.equal(ensembleData(shown)?.anchor, undefined, "Show turns lost ink into free ink");
  assert.deepEqual(framePoints(shown, store.placement("p", shown)!)[0], [40, 320], "where it last was");
  assert.equal(store.lostElements("p").length, 0);
  store.undo();
  assert.equal(store.lostElements("p").length, 1, "Show is one undo step");
});

test("reflow asks the host once per stroke and re-renders the frame only when a stroke moved", () => {
  const blocks = new Map([["b1", { x: 0, y: 100 }]]);
  let asked = 0;
  const reflowHost = host({
    anchorFor: () => ({ kind: "block", id: "b1" }),
    frameFor: (anchor) => {
      asked += 1;
      const block = anchor.kind === "block" ? blocks.get(anchor.id) : undefined;
      return block ? { ...block, w: 600 } : null;
    },
  });
  const store = new InkStore();
  store.attach("p", reflowHost);
  const drawn = [stroke([[40, 120], [80, 130]]), stroke([[40, 140], [90, 150]], "a1")];
  const anchored = drawn.map((element) => store.anchored(reflowHost, element, own(element)));
  store.commit("p", anchored, { input: "pen" });
  const placed = anchored.map((element) => store.placement("p", element));
  let renders = 0;
  store.subscribeFrame("p", () => (renders += 1));

  asked = 0;
  store.reflow("p");
  assert.equal(renders, 0, "nothing moved: the frame is not told");
  assert.equal(asked, 2, "one question per stroke");
  assert.deepEqual(anchored.map((element) => store.placement("p", element)), placed, "the same placements");
  assert.equal(asked, 2, "and none again when the frame reads them");

  blocks.set("b1", { x: 0, y: 140 });
  store.reflow("p");
  assert.equal(renders, 1, "a moved block: the frame draws once");
  assert.equal(store.placement("p", anchored[0]!)!.y, 160);

  blocks.delete("b1");
  store.reflow("p");
  assert.equal(renders, 2, "gone: told, and the ink is lost");
  assert.equal(store.lostElements("p").length, 2);
});

test("reflow with `only` asks the host about the strokes that may have moved and keeps the others' places", () => {
  const blocks = new Map([["b1", { x: 0, y: 100 }], ["b2", { x: 0, y: 300 }]]);
  const asked: string[] = [];
  const twoBlocks = host({
    anchorFor: ({ bounds }) => ({ kind: "block", id: bounds.minY >= 300 ? "b2" : "b1" }),
    frameFor: (anchor) => {
      if (anchor.kind !== "block") return null;
      asked.push(anchor.id);
      const block = blocks.get(anchor.id);
      return block ? { ...block, w: 600 } : null;
    },
  });
  const store = new InkStore();
  store.attach("p", twoBlocks);
  const drawn = [stroke([[40, 120], [80, 130]]), stroke([[40, 320], [90, 330]], "a1")];
  const anchored = drawn.map((element) => store.anchored(twoBlocks, element, own(element)));
  store.commit("p", anchored, { input: "pen" });
  const [first, second] = anchored.map((element) => store.placement("p", element)!);
  let renders = 0;
  store.subscribeFrame("p", () => (renders += 1));

  // The second block moved down; the host says only its strokes may have moved.
  blocks.set("b2", { x: 0, y: 340 });
  asked.length = 0;
  store.reflow("p", (anchor) => anchor.kind === "block" && anchor.id === "b2");
  assert.deepEqual(asked, ["b2"], "only the stroke on the moved block is asked about");
  assert.equal(renders, 1);
  assert.equal(store.placement("p", anchored[0]!), first, "the other keeps its place");
  assert.equal(store.placement("p", anchored[1]!)!.y, second!.y + 40);
  assert.deepEqual(asked, ["b2"], "and the frame's render asks nothing more");
});

test("a mark whose words now wrap is placed once per line, and its box and centre lines take in every copy", () => {
  const words = { x: 100, y: 40, w: 80, h: 20 };
  let wrapped = false;
  const textHost = host({
    anchorFor: () => ({ kind: "text", block: "b1", quote: "two words", start: 0, end: 9, lines: 1, w: 80, h: 20 }),
    frameFor: () => (wrapped ? [{ x: 400, y: 40, w: 30, h: 20 }, { x: 0, y: 70, w: 50, h: 20 }] : words),
  });
  const store = new InkStore();
  store.attach("p", textHost);
  const drawn = stroke([[100, 62], [180, 62]]);
  const mark = store.anchored(textHost, drawn, own(drawn));
  store.commit("p", [mark], { input: "pen" });
  assert.equal(store.placement("p", mark)!.copies, undefined, "on one line: one copy");
  wrapped = true;
  store.reflow("p");
  const placement = store.placement("p", mark)!;
  assert.equal(placement.copies?.length, 1, "wrapped: one more on the next line");
  assert.equal(store.polylines("p", mark)?.length, 2, "the eraser and lasso see both");
  const bounds = store.bounds("p", mark)!;
  assert.ok(bounds.minX < 5 && bounds.maxX > 425, "its box spans both lines' copies");
});

/** A text host whose mark's words are on one line until `wrap()`, then on two. */
function wrappingHost(lines: Array<{ x: number; y: number; w: number; h: number }>, seen: InkStrokeShape[] = []) {
  const anchor = { kind: "text", block: "b1", quote: "two words", start: 0, end: 9, lines: 1, w: 80, h: 20 } as const;
  let wrapped = false;
  const textHost = host({
    anchorFor: (shape) => {
      seen.push(shape);
      return anchor;
    },
    frameFor: () => (wrapped ? lines : { x: 100, y: 40, w: 80, h: 20 }),
  });
  return { anchor, textHost, wrap: () => (wrapped = true) };
}

test("ink beside a line follows the line when only the line moves inside its block", () => {
  const line = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 20 };
  const frame = { x: 0, y: 100, w: 600, line: 120 };
  const listHost = host({ anchorFor: () => ({ kind: "block", id: "list", line }), frameFor: () => ({ ...frame }) });
  const store = new InkStore();
  store.attach("p", listHost);
  const drawn = stroke([[640, 122], [640, 138]]);
  const note = store.anchored(listHost, drawn, own(drawn));
  store.commit("p", [note], { input: "pen" });
  assert.equal(store.placement("p", note)!.y, 122);
  // An item added above it: the list's box is where it was, its line 30 lower.
  frame.line = 150;
  store.reflow("p");
  assert.equal(store.placement("p", note)!.y, 152, "the note goes down with its line");
});

test("undo and redo of a mark drawn while its words wrap bring every copy back", () => {
  const { textHost, wrap } = wrappingHost([{ x: 400, y: 40, w: 40, h: 20 }, { x: 0, y: 70, w: 50, h: 20 }]);
  const store = new InkStore();
  store.attach("p", textHost);
  const drawn = stroke([[100, 62], [180, 62]]);
  const mark = store.anchored(textHost, drawn, own(drawn));
  wrap();
  store.commit("p", [mark], { input: "pen" });
  assert.equal(store.placement("p", mark)!.copies?.length, 1);
  store.undo();
  assert.equal(store.elements("p").length, 0);
  store.redo();
  const back = store.elements("p")[0] as FreedrawElement;
  assert.equal(store.placement("p", back)!.copies?.length, 1, "drawn on both lines again");
});

test("a wrapped mark moved by the arrow keys keeps every copy: the host sees them all, and the same words keep its anchor", () => {
  const seen: InkStrokeShape[] = [];
  const { anchor, textHost, wrap } = wrappingHost([{ x: 400, y: 40, w: 40, h: 20 }, { x: 0, y: 70, w: 50, h: 20 }], seen);
  const store = new InkStore();
  store.attach("p", textHost);
  const drawn = stroke([[100, 62], [180, 62]]);
  const mark = store.anchored(textHost, drawn, own(drawn));
  store.commit("p", [mark], { input: "pen" });
  wrap();
  store.reflow("p");
  const before = store.placement("p", mark)!;
  assert.equal(before.copies?.length, 1);
  store.select("p", [mark.id]);
  store.nudgeSelection(0, 2);
  assert.equal(seen.at(-1)?.copies?.length, 1, "the host is shown the copy on the next line too");
  const moved = store.element("p", mark.id) as FreedrawElement;
  assert.deepEqual(ensembleData(moved)?.anchor, anchor, "over the same words: the anchor as drawn");
  const after = store.placement("p", moved)!;
  assert.equal(after.copies?.length, 1, "still drawn on both lines");
  assert.deepEqual([after.x, after.y, after.copies![0]!.x, after.copies![0]!.y], [before.x, before.y + 2, before.copies![0]!.x, before.copies![0]!.y + 2]);
});

test("a mark moved onto the same words elsewhere in its block takes them, not its old words with an offset", () => {
  // "the cat and the dog": the first "the" at 0, the second at 120.
  const first = { kind: "text", block: "b1", quote: "the", prefix: "", suffix: " cat and the dog", start: 0, end: 3, lines: 1, w: 30, h: 20 } as const;
  const second = { kind: "text", block: "b1", quote: "the", prefix: "the cat and ", suffix: " dog", start: 12, end: 15, lines: 1, w: 30, h: 20 } as const;
  const textHost = host({
    anchorFor: ({ bounds }) => (bounds.minX < 100 ? first : second),
    frameFor: (anchor) => (anchor.kind === "text" && anchor.start === 12 ? { x: 120, y: 40, w: 30, h: 20 } : { x: 0, y: 40, w: 30, h: 20 }),
  });
  const store = new InkStore();
  store.attach("p", textHost);
  const drawn = stroke([[0, 62], [30, 62]]);
  const mark = store.anchored(textHost, drawn, own(drawn));
  store.commit("p", [mark], { input: "pen" });
  store.select("p", [mark.id]);
  // A nudge over the same "the": the anchor as drawn.
  store.nudgeSelection(0, 1);
  assert.equal((ensembleData(store.element("p", mark.id)!)?.anchor as { start: number }).start, 0);
  // Dragged onto the second "the": anchored to it, at no offset from it.
  store.setDrag({ x: 120, y: 0 });
  store.commitDrag("pen");
  const moved = store.element("p", mark.id) as FreedrawElement;
  assert.equal((ensembleData(moved)?.anchor as { start: number }).start, 12);
  assert.equal(moved.x, 0, "measured from the second \"the\"");
  assert.deepEqual(framePoints(moved, store.placement("p", moved)!)[0], [120, 63]);
});

test("a host is told which strokes are being anchored in the same step", () => {
  const seen: InkStrokeShape[] = [];
  const blockHost = host({ anchorFor: (shape) => (seen.push(shape), { kind: "block", id: "b1" }), frameFor: () => ({ x: 0, y: 0, w: 600 }) });
  const store = new InkStore();
  store.attach("p", blockHost);
  const a = stroke([[10, 10], [20, 20]], "a0");
  const b = stroke([[10, 40], [20, 50]], "a1");
  store.commit("p", [store.anchored(blockHost, a, own(a)), store.anchored(blockHost, b, own(b))], { input: "pen" });
  assert.deepEqual(seen.map((shape) => shape.moving), [[a.id], [b.id]], "a new stroke: itself");
  store.select("p", [a.id, b.id]);
  store.nudgeSelection(0, 5);
  assert.deepEqual(seen.slice(2).map((shape) => [...(shape.moving ?? [])].sort()), [[a.id, b.id].sort(), [a.id, b.id].sort()], "a move: every stroke it carries");
});

test("the eraser reaches each copy of a mark as thick as that copy is drawn", () => {
  // The second line is eight times the words' width when drawn: its copy is stretched eight times.
  const { textHost, wrap } = wrappingHost([{ x: 400, y: 40, w: 40, h: 20 }, { x: 0, y: 70, w: 640, h: 20 }]);
  const store = new InkStore();
  store.attach("p", textHost);
  const drawn = { ...stroke([[100, 62], [180, 62]]), strokeWidth: 2 };
  const mark = store.anchored(textHost, drawn, own(drawn));
  store.commit("p", [mark], { input: "pen" });
  wrap();
  store.reflow("p");
  const second = store.placement("p", mark)!.copies![0]!;
  // Past the eraser's own radius plus the first copy's thickness, within the second copy's.
  const below = second.y + 16;
  new EraseGesture(store, "p", textHost, "pen", { clientX: 300, clientY: below, pressure: 0.5 });
  assert.ok(store.frameSnapshot("p").hidden.has(mark.id), "erased by touching the thick copy's edge");
});

test("node ink scales with the node, and moving it keeps its on-screen size", () => {
  const node = { x: 100, y: 50, w: 200, h: 80 };
  const store = new InkStore();
  const nodeHost = host({ anchorFor: () => ({ kind: "node", id: "n1", w: node.w, h: node.h }), frameFor: () => ({ ...node }) });
  store.attach("d", nodeHost);
  const drawn = stroke([[110, 60], [130, 70]]);
  const anchored = store.anchored(nodeHost, drawn, own(drawn));
  assert.deepEqual(ensembleData(anchored)?.anchor, { kind: "node", id: "n1", w: 200, h: 80 });
  store.commit("d", [anchored], { input: "pen" });
  node.w = 400;
  store.relayout("d");
  const wide = store.placement("d", anchored)!;
  assert.deepEqual([wide.scaleX, wide.scaleY], [2, 1]);
  assert.deepEqual(framePoints(anchored, wide), [[120, 60], [160, 70]]);
  store.select("d", [anchored.id]);
  store.nudgeSelection(0, 5);
  const moved = store.element("d", anchored.id) as FreedrawElement;
  assert.deepEqual(framePoints(moved, store.placement("d", moved)!), [[120, 65], [160, 75]], "re-anchored at the node's new size");
  assert.equal((ensembleData(moved)?.anchor as { w: number }).w, 400);
});

test("lasso: select, move (re-anchoring on drop), recolour, delete", () => {
  const out: Emitted[] = [];
  const blocks = new Map([["top", 0], ["low", 200]]);
  const lassoHost = host({
    out,
    anchorFor: ({ bounds }) => ({ kind: "block", id: bounds.minY >= 200 ? "low" : "top" }),
    frameFor: (anchor) => (anchor.kind === "block" && blocks.has(anchor.id) ? { x: 0, y: blocks.get(anchor.id)!, w: 600 } : null),
  });
  const store = new InkStore();
  store.attach("p", lassoHost);
  const first = stroke([[10, 10], [30, 20]], "a0");
  const second = stroke([[300, 10], [320, 20]], "a1");
  const a = store.anchored(lassoHost, first, own(first));
  const b = store.anchored(lassoHost, second, own(second));
  store.sync("p", [a, b]);

  const lasso = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }];
  assert.equal(pointInPolygon(20, 20, lasso), true);
  assert.equal(fractionInside(store.points("p", a)!, lasso), 1);
  assert.equal(fractionInside(store.points("p", b)!, lasso), 0);
  store.select("p", [a.id]);
  assert.deepEqual(store.frameSnapshot("p").selected, new Set([a.id]));

  store.setDrag({ x: 5, y: 210 });
  assert.deepEqual(store.frameSnapshot("p").drag, { x: 5, y: 210 });
  store.commitDrag("pen");
  const moved = store.element("p", a.id) as FreedrawElement;
  assert.deepEqual(ensembleData(moved)?.anchor, { kind: "block", id: "low" }, "dropped into another block, re-anchored there");
  assert.deepEqual(framePoints(moved, store.placement("p", moved)!)[0], [15, 220]);
  assert.deepEqual(ensembleData(moved)?.at, { x: 15, y: 220 });

  store.nudgeSelection(10, 0);
  assert.deepEqual(framePoints(store.element("p", a.id) as FreedrawElement, store.placement("p", store.element("p", a.id)!)!)[0], [25, 220], "arrow keys nudge the selection");

  store.recolourSelection("#1971c2");
  assert.equal(live(store.element("p", a.id)).strokeColor, "#1971c2");
  store.deleteSelection();
  assert.equal(store.element("p", a.id)?.isDeleted, true);
  assert.equal(store.ui().selection, null);
  assert.deepEqual(
    out.map((entry) => entry.changed.length),
    [1, 1, 1, 1],
  );
});

test("the tool row's choices persist and the pen is remembered for the session", () => {
  const store = new InkStore();
  assert.equal(store.ui().penSeen, false);
  store.markPenSeen();
  assert.equal(store.ui().penSeen, true);
  store.setStyle("pen", { color: "#e03131" });
  assert.equal(store.ui().styles.pen.color, "#e03131");
  store.setTool("lasso");
  assert.equal(store.ui().tool, "lasso");
});

test("a stroke longer than the store's point limit goes on as a new stroke from where it reached", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  const frame = host({ out });
  store.attach("p", frame);
  const samples = Array.from({ length: MAX_POINTS + 500 }, (_, i) => ({ clientX: i * 0.5, clientY: Math.sin(i / 50) * 20, pressure: 0.4 }));
  const gesture = new StrokeGesture(store, "p", frame, "pen", { color: "#1e1e1e", width: 0.5 }, "pen", samples[0]!);
  gesture.move(samples.slice(1), []);
  gesture.end({ clientX: samples.at(-1)!.clientX, clientY: 0, pressure: 0 });
  const strokes = store.elements("p") as FreedrawElement[];
  assert.equal(strokes.length, 2);
  assert.ok(strokes.every((element) => element.points.length <= MAX_POINTS && element.pressures.length === element.points.length));
  const [first, second] = strokes;
  const [sx, sy] = framePoints(second!)[0]!;
  const [ex, ey] = framePoints(first!).at(-1)!;
  assert.ok(Math.abs(sx - ex) <= 0.01 && Math.abs(sy - ey) <= 0.01, "the second stroke starts where the first ended");
  assert.ok(second!.index! > first!.index!);
});

test("ink in a closed toggle is hidden but not lost; anchorFor learns the stroke's shape", () => {
  let open = true;
  const seen: InkStrokeShape[] = [];
  const store = new InkStore();
  const frame = host({
    anchorFor: (stroke) => {
      seen.push(stroke);
      return { kind: "block", id: "toggle" };
    },
    frameFor: () => (open ? { x: 0, y: 100, w: 600 } : "hidden"),
  });
  store.attach("p", frame);
  const line = stroke([[0, 120], [100, 121], [200, 122]]);
  const anchored = store.anchored(frame, line, own(line));
  assert.equal(seen[0]!.shape, "line");
  assert.equal(seen[0]!.highlighter, false);
  store.commit("p", [anchored], { input: "pen" });
  open = false;
  store.relayout("p");
  assert.equal(store.placement("p", anchored), null, "not drawn while the toggle is closed");
  assert.equal(store.lostElements("p").length, 0, "and not counted as lost");
  open = true;
  store.relayout("p");
  assert.ok(store.placement("p", anchored));
});

test("undo after a collaborator's edit: their erase stays, their colour stays, only my fields go back", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const base = stroke([[0, 0], [40, 0]]);
  store.sync("p", [base]);

  store.commit("p", [bump(base, { strokeColor: "#1971c2" })], { input: "pen" });
  const theirs = bump(store.element("p", base.id) as FreedrawElement, { isDeleted: true });
  store.sync("p", [theirs]);
  assert.equal(store.undo(), false, "a step that changes nothing visible is passed over");
  assert.equal(store.element("p", base.id)?.isDeleted, true, "ink a collaborator erased does not come back");
  assert.equal(out.length, 1, "nothing is written");
  assert.equal(store.ui().canRedo, false, "and it never reaches redo");

  const other = stroke([[0, 50], [40, 50]], "a1");
  store.sync("p", [other]);
  store.commit("p", [bump(other, { x: other.x + 30, y: other.y + 10 })], { input: "pen" });
  store.sync("p", [bump(store.element("p", other.id) as FreedrawElement, { strokeColor: "#e03131" })]);
  store.undo();
  const back = store.element("p", other.id) as FreedrawElement;
  assert.deepEqual([back.x, back.y], [other.x, other.y], "my move is undone");
  assert.equal(back.strokeColor, "#e03131", "their colour stays");
  store.redo();
  const again = store.element("p", other.id) as FreedrawElement;
  assert.deepEqual([again.x, again.y, again.strokeColor], [other.x + 30, other.y + 10, "#e03131"]);
});

test("undoing an erase brings the stroke back even after the server answered with a tombstone", () => {
  const store = new InkStore();
  store.attach("p", host());
  const drawn = stroke([[0, 0], [20, 20]]);
  store.sync("p", [drawn]);
  const erased = bump(drawn, { isDeleted: true });
  store.commit("p", [erased], { input: "pen" });
  store.sync("p", [{ ...toTombstone(erased), version: erased.version + 1 }]);
  store.undo();
  const back = store.element("p", drawn.id) as FreedrawElement;
  assert.equal(back.isDeleted, false);
  assert.deepEqual(back.points, drawn.points, "rebuilt from the step's copy");
  assert.ok(back.version > erased.version + 1);
});

test("a held arrow key's nudges collect into one write", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const a = stroke([[0, 0], [10, 0]]);
  store.sync("p", [a]);
  store.select("p", [a.id]);
  store.setDrag({ x: 1, y: 0 });
  store.setDrag({ x: 2, y: 0 });
  store.setDrag({ x: 3, y: 0 });
  assert.equal(out.length, 0, "nothing is written while the key is held");
  store.commitDrag("pointer");
  assert.equal(out.length, 1);
  assert.equal((store.element("p", a.id) as FreedrawElement).x, a.x + 3);
  store.undo();
  assert.equal((store.element("p", a.id) as FreedrawElement).x, a.x, "one undo step");
});

test("every element the layer writes passes the store's own validation", () => {
  const out: Emitted[] = [];
  const blocks = new Map([["b1", { x: 0, y: 0 }]]);
  const store = new InkStore();
  const page = host({
    out,
    anchorFor: ({ shape }) =>
      shape === "line" ? { kind: "text", block: "b1", quote: "two words", prefix: "Some ", suffix: " here", start: 5, end: 14, lines: 1, w: 80, h: 20 } : { kind: "block", id: "b1" },
    frameFor: (anchor) => (anchor.kind === "text" ? { x: 10, y: 0, w: 80, h: 20 } : blocks.has(anchor.kind === "block" ? anchor.id : "") ? { x: 0, y: 0, w: 600 } : null),
  });
  store.attach("p", page);
  const pen = stroke([[0, 40], [30, 52], [60, 41]]);
  const underline = stroke([[10, 24], [50, 25], [90, 24]]);
  const marker = createFreedraw({ points: [{ x: 0, y: 10 }, { x: 80, y: 10 }], pressures: [0.5, 0.5], simulatePressure: false, strokeColor: "#ffd43b", strokeWidth: 2.5, opacity: 40, role: "highlighter", index: "a2" });
  const dot = createFreedraw({ points: [{ x: 5, y: 5 }, { x: 5, y: 5 }], pressures: [0.4, 0], simulatePressure: false, strokeColor: "#1e1e1e", strokeWidth: 0.5, opacity: 100, index: "a3" });
  const written = [pen, underline, marker, dot].map((element) => store.anchored(page, element, { x: element.x, y: element.y, scaleX: 1, scaleY: 1 }));
  store.commit("p", written, { input: "pen" });
  store.select("p", [written[0]!.id]);
  store.nudgeSelection(3, 4);
  store.recolourSelection("#e03131");
  store.deleteSelection();
  store.undo();
  const all = out.flatMap((entry) => entry.changed);
  assert.ok(all.length >= 7);
  for (const element of all) {
    const checked = validateElement(element);
    assert.ok(checked.ok, checked.ok ? "" : `${element.id}: ${checked.code} ${checked.reason}`);
    assert.ok(sanitizeForSave(element).ok);
  }
});

test("the sync contract: onRemote copies replace by id even when older, onRefused drops never-stored ink, onReset replaces whole", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const kept = stroke([[0, 0], [30, 0]]);
  store.sync("p", [kept]);
  store.commit("p", [bump(kept, { strokeColor: "#e03131", points: [[0, 0], [300, 0]] })], { input: "pen" });
  // The server refused the edit (the page's byte budget) and sync hands back the stored copy, older than ours.
  store.replace("p", [kept]);
  const shown = store.element("p", kept.id) as FreedrawElement;
  assert.equal(shown.version, kept.version, "the stored copy is shown, not this tab's refused edit");
  assert.equal(shown.strokeColor, kept.strokeColor);
  assert.equal(shown.isDeleted, false, "reverted, never deleted");

  const fresh = stroke([[0, 50], [30, 50]], "a1");
  store.commit("p", [fresh], { input: "pen" });
  store.drop("p", [fresh.id]);
  assert.equal(store.element("p", fresh.id), undefined, "a never-stored stroke leaves the canvas");
  const before = out.length;
  store.undo();
  assert.equal(store.element("p", fresh.id), undefined, "and undo does not write it back");
  assert.ok(out.slice(before).every((entry) => entry.changed.every((element) => element.id !== fresh.id)));

  const other = stroke([[0, 90], [30, 90]], "a2");
  store.reset("p", [other]);
  assert.deepEqual(store.elements("p").map((element) => element.id), [other.id]);
  assert.equal(store.ui().canUndo, false, "a page read again whole starts a fresh undo history");
});

test("I draw, they erase, I undo: nothing is written, and redo cannot bring their erase back", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const kept = stroke([[0, 90], [40, 90]], "a0");
  store.commit("p", [kept], { input: "pen" });
  const mine = stroke([[0, 0], [40, 0]], "a1");
  store.commit("p", [mine], { input: "pen" });
  store.sync("p", [bump(store.element("p", mine.id) as FreedrawElement, { isDeleted: true })]);
  const writes = out.length;
  assert.equal(store.undo(), true, "the stroke they erased is passed over; the one before it is undone");
  assert.equal(store.element("p", kept.id)?.isDeleted, true);
  assert.equal(out.length, writes + 1, "one write: the earlier stroke, no redundant tombstone");
  assert.equal(store.redo(), true);
  assert.equal(store.element("p", kept.id)?.isDeleted, false);
  assert.equal(store.redo(), false, "nothing more to redo");
  assert.equal(store.element("p", mine.id)?.isDeleted, true, "their erase stays");
});

test("a lasso of pens and highlighters restyles only the pens with the pen palette", () => {
  const store = new InkStore();
  store.attach("p", host());
  const pen = stroke([[0, 0], [40, 0]], "a0");
  const marker = { ...stroke([[0, 20], [40, 20]], "a1"), strokeColor: "#ffec99", strokeWidth: 2.5, opacity: 40, customData: { ensemble: { role: "highlighter" as const } } };
  store.sync("p", [pen, marker]);
  store.select("p", [pen.id, marker.id]);
  store.restyleSelection({ strokeColor: "#e03131", strokeWidth: 0.9 }, "pen");
  const [nextPen, nextMarker] = [store.element("p", pen.id) as FreedrawElement, store.element("p", marker.id) as FreedrawElement];
  assert.deepEqual([nextPen.strokeColor, nextPen.strokeWidth], ["#e03131", 0.9]);
  assert.deepEqual([nextMarker.strokeColor, nextMarker.strokeWidth], ["#ffec99", 2.5], "the highlighter keeps its style");
});

test("the tool row's swatches follow the frame drawn on, or the scheme every frame shares", () => {
  const store = new InkStore();
  const page = { ...host(), scheme: () => "dark" as const };
  const pdf = { ...host(), scheme: () => "light" as const };
  store.attach("pdf-1", pdf);
  assert.equal(store.toolScheme("dark"), "light", "only light pages on screen: light swatches in a dark app");
  store.attach("page", page);
  assert.equal(store.toolScheme("dark"), "dark", "frames disagree and none was used: the app's scheme");
  store.setActiveFrame("pdf-1");
  assert.equal(store.ui().activeFrame, "pdf-1");
  assert.equal(store.toolScheme("dark"), "light", "the page drawn on decides");
  store.detach("pdf-1", pdf);
  assert.equal(store.ui().activeFrame, null);
  assert.equal(store.toolScheme("light"), "dark", "the one frame left");
});

test("a frame nobody shows, watches, or can undo into is dropped from memory; one with undo steps is kept", () => {
  const store = new InkStore();
  const page1 = host();
  const seen = stroke([[0, 0], [40, 0]]);
  store.attach("page-1", page1);
  const unsubscribe = store.subscribeFrame("page-1", () => undefined);
  store.sync("page-1", [seen]);
  store.detach("page-1", page1);
  assert.ok(store.element("page-1", seen.id), "still watched: kept");
  unsubscribe();
  assert.equal(store.element("page-1", seen.id), undefined, "scrolled past and unwatched: dropped");

  const page2 = host();
  store.attach("page-2", page2);
  const mine = stroke([[0, 0], [40, 0]], "a1");
  store.commit("page-2", [mine], { input: "pen" });
  store.detach("page-2", page2);
  assert.ok(store.element("page-2", mine.id), "undo still mentions it: kept");
});

test("a frame the sync changes while nobody shows it is dropped once it is idle", () => {
  const store = new InkStore();
  const scrolledPast = stroke([[0, 0], [40, 0]]);
  // A collaborator's stroke on a page that was scrolled past, a page read again, a refused stroke: no Frame shows them.
  store.replace("page-7", [scrolledPast]);
  assert.equal(store.element("page-7", scrolledPast.id), undefined, "replace keeps nothing nobody needs");
  store.reset("page-8", [scrolledPast]);
  assert.equal(store.element("page-8", scrolledPast.id), undefined, "nor does reset");
  store.drop("page-9", [scrolledPast.id]);
  assert.equal(store.frameSnapshot("page-9").ordered.length, 0);

  // Watched (a lost-ink notice), the record stays until the watcher goes.
  const unsubscribe = store.subscribeFrame("page-7", () => undefined);
  store.replace("page-7", [scrolledPast]);
  assert.ok(store.element("page-7", scrolledPast.id), "watched: kept");
  unsubscribe();
  assert.equal(store.element("page-7", scrolledPast.id), undefined, "unwatched: dropped");

  // A frame undo still mentions keeps its record through the sync's changes; once reset forgets its steps, it goes.
  const page = host();
  store.attach("page-1", page);
  const mine = stroke([[0, 10], [40, 10]], "a1");
  store.commit("page-1", [mine], { input: "pen" });
  store.detach("page-1", page);
  store.replace("page-1", [bump(mine, { strokeColor: "#e03131" })]);
  assert.equal(live(store.element("page-1", mine.id)).strokeColor, "#e03131", "undo mentions it: kept");
  store.drop("page-1", ["someone-else"]);
  assert.ok(store.element("page-1", mine.id), "a drop of other ids leaves its step: kept");
  store.reset("page-1", [mine]);
  assert.equal(store.element("page-1", mine.id), undefined, "its steps forgotten: dropped");
});

test("a frame kept only by undo is let go when its last step leaves the history", () => {
  const store = new InkStore();
  const first = host();
  store.attach("page-1", first);
  const old = stroke([[0, 0], [40, 0]]);
  store.commit("page-1", [old], { input: "pen" });
  store.detach("page-1", first);
  const second = host();
  store.attach("page-2", second);
  for (let index = 0; index < 199; index += 1) store.commit("page-2", [stroke([[0, index], [40, index]], `b${index}`)], { input: "pen" });
  assert.ok(store.element("page-1", old.id), "its step is still the oldest of 200: kept");
  store.commit("page-2", [stroke([[0, 300], [40, 300]], "c0")], { input: "pen" });
  assert.equal(store.element("page-1", old.id), undefined, "its step fell off the history: dropped");
  assert.equal(store.ui().undoDepth, 200);

  // A redo step goes too when a new step clears redo.
  const third = host();
  store.attach("page-3", third);
  const undone = stroke([[0, 0], [40, 0]], "d0");
  store.commit("page-3", [undone], { input: "pen" });
  assert.equal(store.undo(), true);
  store.detach("page-3", third);
  assert.ok(store.element("page-3", undone.id), "redo mentions it: kept");
  store.commit("page-2", [stroke([[0, 400], [40, 400]], "e0")], { input: "pen" });
  assert.equal(store.element("page-3", undone.id), undefined, "a new step cleared redo: dropped");

  // So does a step dropped because it changes nothing now.
  const fourth = host();
  store.attach("page-4", fourth);
  const theirs = stroke([[0, 0], [40, 0]], "f0");
  store.commit("page-4", [theirs], { input: "pen" });
  store.sync("page-4", [bump(store.element("page-4", theirs.id)!, { isDeleted: true })]);
  store.connect("page-4", () => undefined);
  store.detach("page-4", fourth);
  assert.ok(store.element("page-4", theirs.id), "undo mentions it: kept");
  store.undo();
  assert.equal(store.element("page-4", theirs.id), undefined, "its only step changed nothing and was forgotten: dropped");
});

test("on a long page, an undo or redo with the page's Frame unmounted is sent through its sync, or refused and kept", () => {
  // A page's one frame, keyed as its canvas is; the ink beside a block follows the block.
  const frameId = "page:p1:0";
  const block = { x: 0, y: 2400, w: 600 };
  const sent: Emitted[] = [];
  const page = host({ anchorFor: () => ({ kind: "block", id: "b40" }), frameFor: () => ({ ...block }), out: sent });
  {
    const store = new InkStore();
    store.attach(frameId, page);
    const note = store.anchored(page, stroke([[620, 2410], [660, 2440]]), own(stroke([[620, 2410], [660, 2440]])));
    store.commit(frameId, [note], { input: "pen" });
    assert.equal(sent.length, 1);
    // The page's Frame unmounts (the editor body is replaced), while the page's sync stays with the page.
    store.detach(frameId, page);
    const synced: Emitted[] = [];
    const disconnect = store.connect(frameId, (changed, meta) => synced.push({ changed, meta }));
    assert.equal(store.undo(), true);
    assert.equal(synced.length, 1, "the undo is sent through the page's sync");
    assert.equal(synced[0]!.changed[0]!.isDeleted, true);
    assert.equal(synced[0]!.meta.source, "undo");
    assert.equal(store.redo(), true);
    assert.equal(synced[1]!.changed[0]!.isDeleted, false);
    assert.equal(synced[1]!.meta.source, "redo");
    assert.equal(sent.length, 1, "nothing went to the unmounted Frame's host");

    // With no sync either, the undo is refused: nothing changes, and the step waits on top.
    disconnect();
    const before = store.element(frameId, note.id);
    assert.equal(store.undo(), false);
    assert.equal(store.element(frameId, note.id), before, "the store did not change");
    assert.equal(synced.length, 2, "and nothing was sent");
    assert.equal(store.ui().canUndo, true, "the step is still there");
    assert.equal(store.ui().undoDepth, 1);
    assert.ok(store.element(frameId, note.id), "and keeps the frame's record");

    // An older step on another frame is not undone past it.
    const other = host();
    store.attach("page:p2:0", other);
    store.commit("page:p2:0", [stroke([[0, 0], [10, 0]], "z0")], { input: "pen" });
    assert.equal(store.undo(), true, "the newest step, on the page on screen, undoes");
    assert.equal(store.undo(), false, "the next is the unmounted page's: refused");
    assert.equal(store.ui().undoDepth, 1);
    assert.equal(store.redo(), true, "redo is untouched by the refusal");
    assert.equal(store.undo(), true);

    // Back on screen, the same step undoes and goes to the Frame's host.
    store.attach(frameId, page);
    assert.equal(store.undo(), true);
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.changed[0]!.isDeleted, true);
    assert.equal(sent[1]!.meta.source, "undo");
  }
});

test("on a diagram, ink's undo with the canvas's Frame unmounted goes through the diagram's sync, or is refused and the shared history waits", () => {
  const frameId = "diagram:d1";
  const node = { x: 100, y: 50, w: 200, h: 80 };
  const sent: Emitted[] = [];
  const canvas = host({ anchorFor: () => ({ kind: "node", id: "n1", w: node.w, h: node.h }), frameFor: () => ({ ...node }), out: sent });
  const store = new InkStore();
  const history = new EditHistory();
  store.onRecord = () => history.recordInk();
  store.attach(frameId, canvas);
  history.record("a", null, 0);
  const drawn = stroke([[110, 60], [130, 70]]);
  store.commit(frameId, [store.anchored(canvas, drawn, own(drawn))], { input: "pen" });
  store.detach(frameId, canvas);

  // No Frame and no sync: the ink step is refused, and the text step under it is not undone past it.
  assert.equal(history.undo("b", () => store.undoOne()), null);
  assert.equal(store.element(frameId, drawn.id)?.isDeleted, false, "the stroke is untouched");
  assert.equal(history.undo("b", () => store.undoOne()), null, "still refused: the typing under it stays");
  assert.equal(store.ui().undoDepth, 1);
  assert.equal(sent.length, 1);

  // The diagram's sync outlives the canvas: connected, the same undo is sent through it.
  const synced: Emitted[] = [];
  store.connect(frameId, (changed, meta) => synced.push({ changed, meta }));
  assert.equal(history.undo("b", () => store.undoOne()), null, "ink's step first");
  assert.equal(synced.length, 1);
  assert.equal(synced[0]!.changed[0]!.isDeleted, true);
  assert.equal(synced[0]!.meta.source, "undo");
  assert.equal(history.undo("b", () => store.undoOne()), "a", "then the typing");
  assert.equal(history.redo("a", () => store.redoOne()), "b");
  assert.equal(history.redo("b", () => store.redoOne()), null);
  assert.equal(synced[1]!.changed[0]!.isDeleted, false);
  assert.equal(synced[1]!.meta.source, "redo");
  assert.equal(sent.length, 1, "nothing went to the unmounted Frame's host");
});

test("tapping the tool in hand goes back to the one before it; the pen's buttons hold the eraser without changing the pick", () => {
  const store = new InkStore("pen");
  store.toggleTool();
  assert.equal(store.ui().tool, "eraser", "nothing before: the eraser");
  store.toggleTool();
  assert.equal(store.ui().tool, "pen", "and back to the pen");
  store.setTool("highlighter");
  store.setTool("eraser");
  store.toggleTool();
  assert.equal(store.ui().tool, "highlighter", "the last two tools");
  store.toggleTool();
  assert.equal(store.ui().tool, "eraser");
  store.setTool("eraser");
  assert.equal(store.ui().previousTool, "highlighter", "picking the same tool keeps what came before");

  store.setTool("pen");
  store.setHeldTool("eraser");
  assert.equal(store.ui().heldTool, "eraser");
  assert.equal(store.ui().tool, "pen", "the barrel holds the eraser for now");
  const before = store.ui();
  store.setHeldTool("eraser");
  assert.equal(store.ui(), before, "no change, no new state");
  store.setHeldTool(null);
  assert.equal(store.ui().heldTool, null);
  assert.equal(store.ui().tool, "pen", "let go: the pen again");
});

test("pixel erase cuts a stroke into new strokes in one undo step, keeping its anchor and pen; agent ink's pieces name it", () => {
  const blocks = new Map([["b1", { x: 0, y: 100, w: 600 }]]);
  const store = new InkStore();
  const out: Emitted[] = [];
  const anchorHost = host({
    out,
    anchorFor: () => ({ kind: "block", id: "b1" }),
    frameFor: (anchor) => (anchor.kind === "block" ? (blocks.get(anchor.id) ?? null) : null),
  });
  store.attach("p", anchorHost);
  const drawn = stroke(Array.from({ length: 11 }, (_, i) => [i * 10, 120] as [number, number]));
  const original = store.anchored(anchorHost, drawn, own(drawn));
  const marked = { ...original, customData: { ensemble: { ...ensembleData(original), by: "agent" as const, change: "chg_1" } } };
  store.commit("p", [marked], { input: "pen" });
  out.length = 0;

  const erase = new EraseGesture(store, "p", anchorHost, "pen", { clientX: 50, clientY: 100, pressure: 0.5 }, "parts");
  erase.move([{ clientX: 50, clientY: 140, pressure: 0.5 }]);
  erase.end();
  assert.equal(out.length, 1, "one change");
  const changed = out[0]!.changed;
  const gone = changed.find((element) => element.id === marked.id)!;
  assert.equal(gone.isDeleted, true, "the cut stroke is deleted");
  const pieces = changed.filter((element) => element.id !== marked.id) as FreedrawElement[];
  assert.equal(pieces.length, 2, "what is left on each side");
  for (const piece of pieces) {
    assert.notEqual(piece.id, marked.id);
    assert.equal(piece.version, 1, "a new stroke");
    assert.equal(piece.strokeColor, marked.strokeColor);
    assert.deepEqual(ensembleData(piece)?.anchor, { kind: "block", id: "b1" }, "the anchor is kept");
    assert.equal(ensembleData(piece)?.cutFrom, marked.id, "agent ink's piece names its stroke for the server");
    assert.equal(ensembleData(piece)?.change, "chg_1");
    // Placed exactly where that part of the stroke was.
    const placed = store.points("p", piece)!;
    assert.ok(placed.every(([, y]) => Math.abs(y - 120) < 0.02), "on the stroke's line");
    assert.ok(placed.every(([x]) => x <= 44 || x >= 56), "nothing under the eraser");
    assert.ok(piece.index! > marked.index!, "in the stroke's place in z-order");
  }
  store.undo();
  assert.deepEqual(
    store.elements("p").map((element) => element.id),
    [marked.id],
    "one undo puts the stroke back and takes the pieces away",
  );
});

test("pixel erase takes a mark drawn once per line whole, and whole-stroke mode never cuts", () => {
  const store = new InkStore();
  const out: Emitted[] = [];
  store.attach("p", host({ out }));
  const a = stroke(Array.from({ length: 11 }, (_, i) => [i * 10, 0] as [number, number]));
  store.commit("p", [a], { input: "pen" });
  out.length = 0;
  const whole = new EraseGesture(store, "p", host({ out }), "pen", { clientX: 50, clientY: -10, pressure: 0.5 });
  whole.move([{ clientX: 50, clientY: 10, pressure: 0.5 }]);
  whole.end();
  assert.deepEqual(
    out[0]!.changed.map((element) => [element.id, element.isDeleted]),
    [[a.id, true]],
    "whole strokes: the stroke goes, no pieces",
  );
});

test("the eraser's size is the device's choice, and the eraser reaches as far as its size", () => {
  const store = new InkStore();
  assert.equal(store.ui().eraserSize, "medium", "the reach it always had, by default");
  store.setEraserSize("huge");
  assert.equal(store.ui().eraserSize, "huge");
  store.setEraserSize("nonsense" as never);
  assert.equal(store.ui().eraserSize, "huge", "an unknown size changes nothing");

  const sized = (radiusPx: number) => {
    const inkStore = new InkStore();
    inkStore.attach("p", host());
    const drawn = stroke([[0, 0], [100, 0]]);
    inkStore.commit("p", [inkStore.anchored(host(), drawn, own(drawn))], { input: "pen" });
    // 18 px below the line: past a small eraser's reach, inside an extra large one's.
    new EraseGesture(inkStore, "p", host(), "pen", { clientX: 50, clientY: 18, pressure: 0.5 }, "stroke", radiusPx);
    return inkStore.frameSnapshot("p").hidden.has(drawn.id);
  };
  assert.equal(sized(eraserRadius("small")), false);
  assert.equal(sized(eraserRadius("huge")), true);
});

test("a stroke in a new colour puts the live path back in its place, so the web view paints it afresh", () => {
  const attributes = new Map<string, string>([["fill", "#1e1e1e"]]);
  const moves: unknown[] = [];
  const path = {
    dataset: {} as Record<string, string>,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    nextSibling: null,
    parentNode: { insertBefore: (node: unknown, before: unknown) => void moves.push([node, before]) },
  };
  const liveHost = { ...host(), livePath: () => path as unknown as SVGPathElement };
  const store = new InkStore();
  store.attach("p", liveHost);
  new StrokeGesture(store, "p", liveHost, "pen", { color: "#1e1e1e", width: 0.5 }, "pen", { clientX: 1, clientY: 1, pressure: 0.5 });
  assert.equal(moves.length, 0, "the same colour: nothing to repaint");
  new StrokeGesture(store, "p", liveHost, "pen", { color: "#e03131", width: 0.5 }, "pen", { clientX: 1, clientY: 1, pressure: 0.5 });
  assert.equal(attributes.get("fill"), "#e03131");
  assert.equal(moves.length, 1, "a new colour: the path goes back in at its own place");
});
