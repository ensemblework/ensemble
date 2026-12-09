import "../components/ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { claimBodyUndo, editingText, undoBelongsElsewhere, undoButtonLabel } from "./undo-ui.js";

test("the top bar says what Undo and Redo will do", () => {
  assert.equal(undoButtonLabel("Undo", "Deleted “Roadmap”"), "Undo: Deleted “Roadmap”");
  assert.equal(undoButtonLabel("Redo", null), "Redo");
  assert.equal(undoButtonLabel("Undo", "x".repeat(200)).length, "Undo: ".length + 80);
});

test("Ctrl/Cmd+Z in a field or editor is left to that editor", () => {
  document.body.innerHTML = `<input id="field"><div contenteditable="true"><p id="para">Hi</p></div><div contenteditable="false"><span id="locked">x</span></div><button id="button">Go</button><div class="cm-editor"><span id="code">x</span></div>`;
  for (const id of ["field", "para", "code"]) assert.equal(editingText(document.getElementById(id)), true, id);
  for (const id of ["locked", "button"]) assert.equal(editingText(document.getElementById(id)), false, id);
  assert.equal(editingText(null), false);
  document.body.innerHTML = "";
});

test("Ctrl/Cmd+Z in the ink layer, or on the page right after drawing, is the ink's", () => {
  document.body.innerHTML = `<div data-ink-keys=""><button id="pen">Pen</button></div><button id="other">Go</button>`;
  assert.equal(editingText(document.getElementById("pen")), true, "focus in the ink tool row");
  assert.equal(undoBelongsElsewhere(document.body), false, "nobody claimed the page: the app's undo");
  let steps = 1;
  claimBodyUndo(() => steps > 0);
  assert.equal(undoBelongsElsewhere(document.body), true, "ink used last, with a step: ink's undo");
  assert.equal(undoBelongsElsewhere(document.getElementById("other")), false, "focus on another control: the app's");
  steps = 0;
  assert.equal(undoBelongsElsewhere(document.body), false, "ink has nothing left: the app's undo");
  claimBodyUndo(null);
  document.body.innerHTML = "";
});
