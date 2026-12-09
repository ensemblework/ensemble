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
