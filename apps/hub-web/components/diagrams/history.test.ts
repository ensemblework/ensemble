import assert from "node:assert/strict";
import test from "node:test";
import { EditHistory, MERGE_MS, afterSave, retryDelay } from "./history";

test("typing, the title and arrow-key nudges each make one undo step per run", () => {
  const history = new EditHistory();
  history.record("a", "nudge", 0);
  history.record("b", "nudge", 100);
  history.record("c", "nudge", 200);
  history.record("d", null, 300);
  assert.equal(history.undo("e"), "d");
  assert.equal(history.undo("d"), "a", "three nudges are one step");
  assert.equal(history.undo("a"), null);
  assert.equal(history.redo("a"), "d");
});

test("a pause or another kind of change starts a new step, and a new change clears redo", () => {
  const history = new EditHistory();
  history.record("a", "typing", 0);
  history.record("b", "typing", MERGE_MS + 10);
  history.record("c", "title", MERGE_MS + 20);
  assert.equal(history.undo("d"), "c");
  assert.equal(history.undo("c"), "b");
  history.record("b", null, 5_000);
  assert.equal(history.redo("x"), null);
});

test("failed saves back off from 2 s to at most 30 s", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(retryDelay), [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
});

test("one edit causes exactly one save", () => {
  // The editor's autosave: save while dirty; each save sends the text and the version it has.
  const editor = { text: "a", version: 1, dirty: false };
  let server = 1;
  let saves = 0;
  editor.text = "a b";
  editor.dirty = true;
  for (let round = 0; round < 5 && editor.dirty; round += 1) {
    const sent = { source: editor.text, sentVersion: editor.version };
    saves += 1;
    server += 1;
    const settled = afterSave(editor, { ...sent, version: server });
    editor.version = settled.version;
    if (settled.caughtUp) editor.dirty = false;
  }
  assert.equal(saves, 1);
  assert.equal(editor.version, 2);
  assert.equal(editor.dirty, false);
});

test("an edit made while a save is in flight is saved next", () => {
  const settled = afterSave({ text: "typed more", version: 1 }, { source: "typed", sentVersion: 1, version: 2 });
  assert.deepEqual(settled, { version: 2, caughtUp: false });
});

test("ink steps take their turn among text steps, and a step the ink layer lost is passed over", () => {
  const history = new EditHistory();
  const ink = { done: [] as string[], undone: [] as string[], live: 2 };
  const undoInk = () => {
    if (ink.live === 0) return false;
    ink.live -= 1;
    ink.done.push("undo");
    return true;
  };
  const redoInk = () => {
    ink.live += 1;
    ink.undone.push("redo");
    return true;
  };
  history.record("a", null, 0);
  history.recordInk();
  history.record("b", "typing", 100);
  history.recordInk();
  history.recordInk();
  assert.equal(history.undo("c", undoInk), null, "the last stroke goes first");
  assert.deepEqual(ink.done, ["undo"]);
  assert.equal(history.undo("c", undoInk), null);
  assert.equal(history.undo("c", undoInk), "b", "then the typing");
  assert.equal(ink.live, 0);
  assert.equal(history.undo("b", undoInk), "a", "the stroke the layer no longer has is passed over");
  assert.equal(history.canUndo, false);
  assert.equal(history.redo("a", redoInk), "b");
  assert.equal(history.redo("b", redoInk), "c", "the lost ink step is gone from redo too");
  assert.equal(history.redo("c", redoInk), null, "then the two strokes, in order");
  assert.equal(history.redo("c", redoInk), null);
  assert.deepEqual(ink.undone, ["redo", "redo"]);
  assert.equal(history.canRedo, false);
  history.recordInk();
  history.record("c", "typing", 200);
  assert.equal(history.undo("d", undoInk), "c", "typing after a stroke is its own step");
});

test("an ink step the layer refuses stops undo: it and the text it goes with wait", () => {
  const history = new EditHistory();
  const taken: string[] = [];
  const undoInk = () => {
    taken.push("undo");
    return true;
  };
  history.record("a", null, 0);
  // Two ink steps a canvas edit carried along (free ink inside a dragged group's frame) join its step.
  history.joinInk();
  history.recordInk();
  history.joinInk();
  history.recordInk();
  assert.equal(history.undo("b", () => "refused"), null, "refused: nothing undone");
  assert.equal(history.canRedo, false);
  let calls = 0;
  assert.equal(history.undo("b", () => (calls++ === 0 ? undoInk() : "refused")), null, "one ink step goes, the other waits with the text");
  assert.deepEqual(taken, ["undo"]);
  assert.equal(history.canRedo, true);
  assert.equal(history.undo("b", undoInk), "a", "then the rest: the ink, and the text");
  assert.deepEqual(taken, ["undo", "undo"]);
  assert.equal(history.canUndo, false);
});

test("a no-op ink step is passed over in order, never by undoing an older ink step below a text step", () => {
  const history = new EditHistory();
  // Stroke A, a block move, stroke B; another tab erases B. The layer's single-step undo says B changes nothing.
  const layer = ["A", "B"];
  const erased = new Set(["B"]);
  const undone: string[] = [];
  const undoOne = () => {
    const step = layer.pop();
    if (!step) return false;
    if (erased.has(step)) return false;
    undone.push(step);
    return true;
  };
  history.recordInk();
  history.record("before move", null, 0);
  history.recordInk();
  assert.equal(history.undo("after move", undoOne), "before move", "B is passed over; the block move is undone next");
  assert.deepEqual(undone, [], "stroke A is untouched");
  assert.equal(history.undo("before move", undoOne), null);
  assert.deepEqual(undone, ["A"]);
});

test("ink carried by a canvas edit is one step with it", () => {
  const history = new EditHistory();
  const ink = { undo: 0, redo: 0 };
  history.record("before drag", null, 0);
  history.joinInk();
  history.recordInk();
  assert.equal(history.undo("after drag", () => (ink.undo += 1) > 0), "before drag");
  assert.equal(ink.undo, 1, "the frame's ink went back with the frame");
  assert.equal(history.canUndo, false);
  assert.equal(history.redo("before drag", () => (ink.redo += 1) > 0), "after drag");
  assert.equal(ink.redo, 1);
  history.recordInk();
  history.joinInk();
  history.record("x", null, 10);
  history.recordInk();
  assert.equal(history.undo("y", () => true), null, "a join is only for the step it was asked for");
});
