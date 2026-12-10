import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { bodyUndoClaim, claimBodyUndo } from "@/lib/undo-ui";
import { InkUndo, lowerInkUndoBase, releaseInkUndo, setInkUndo } from "./ink-undo";

const press = (editor: Editor, key: string, shiftKey = false) =>
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey, cancelable: true })));

/** A page editor and a stand-in for its ink layer: `depth` is ink's history, `calls` what ⌘Z gave ink. */
function page() {
  const editor = new Editor({ extensions: [StarterKit, InkUndo], content: "<p>Ask about the venue.</p>" });
  const ink = { depth: 0, calls: [] as string[] };
  setInkUndo(editor, {
    depth: () => ink.depth,
    undo: (redo) => {
      ink.calls.push(redo ? "redo" : "undo");
      ink.depth += redo ? 1 : -1;
    },
  });
  // Ink was used last and wants the key while it has a step that way (components/ink/root.tsx).
  const stroke = () => {
    ink.depth += 1;
    claimBodyUndo((redo) => (redo ? true : ink.depth > 0));
  };
  const type = (text: string) => {
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, text);
    releaseInkUndo(editor);
  };
  return { editor, ink, stroke, type, text: () => editor.state.doc.textContent };
}

test("type, write, ⌘Z takes the writing back, and the next ⌘Z the typing", () => {
  const { editor, ink, stroke, type, text } = page();
  try {
    stroke();
    type(" Noted");
    assert.equal(bodyUndoClaim(), null, "typing lets ink's claim go");
    stroke();
    assert.equal(press(editor, "z"), true);
    assert.deepEqual(ink.calls, ["undo"], "the stroke made after the typing is ink's");
    assert.match(text(), /Noted/, "the typing stays");
    press(editor, "z");
    assert.deepEqual(ink.calls, ["undo"], "the stroke made before the typing is not taken back now");
    assert.doesNotMatch(text(), /Noted/, "the editor took the typing back");
  } finally {
    editor.destroy();
    claimBodyUndo(null);
  }
});

test("⇧⌘Z gives the stroke back while ink still claims the key", () => {
  const { editor, ink, stroke } = page();
  try {
    stroke();
    press(editor, "z");
    assert.equal(press(editor, "z", true), true);
    assert.deepEqual(ink.calls, ["undo", "redo"]);
  } finally {
    editor.destroy();
    claimBodyUndo(null);
  }
});

test("ink's history getting shorter without an Undo still lets the next stroke be taken back", () => {
  const { editor, ink, stroke } = page();
  try {
    ink.depth = 3;
    releaseInkUndo(editor);
    // Lost ink deleted: two steps leave ink's history.
    ink.depth = 1;
    lowerInkUndoBase(editor, 1);
    stroke();
    press(editor, "z");
    assert.deepEqual(ink.calls, ["undo"]);
  } finally {
    editor.destroy();
    claimBodyUndo(null);
  }
});
