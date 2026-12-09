import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { SPACE_DEFAULT } from "@ensemble/shared-types/page-blocks";
import { BlockIds } from "./block-ids";
import { BlockSelection } from "./block-selection";
import { applyBlock } from "./editor-commands";
import { WritingSpace, insertSpaceAfter, isSpace, removeSpace, spacesAllowed } from "./writing-space";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });

type Json = Record<string, unknown>;
const p = (text = "", attrs: Json = {}): Json => ({ type: "paragraph", attrs, ...(text ? { content: [{ type: "text", text }] } : {}) });
const space = (text = "", id = "sp"): Json => p(text, { blockId: id, space: 0.5 });
function make(content: Json[], allowed = true) {
  return new Editor({ extensions: [StarterKit, BlockIds, WritingSpace.configure({ allowed: () => allowed })], content: { type: "doc", content } });
}
const press = (editor: Editor, key: string) => editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key, cancelable: true })));
const spaces = (editor: Editor) => editor.getJSON().content!.map((node) => node.attrs?.space ?? null);
const texts = (editor: Editor) => editor.getJSON().content!.map((node) => (node.content ?? []).map((child) => child.text ?? "").join(""));

test("/space makes an empty line a writing space, or adds one after a line with text or a list", () => {
  const editor = make([p("Intro", { blockId: "a" }), p("", { blockId: "b" }), { type: "bulletList", attrs: { blockId: "l" }, content: [{ type: "listItem", content: [p("item")] }] }]);
  try {
    editor.commands.setTextSelection(8);
    editor.commands.insertContent("/space");
    applyBlock(editor, { from: 8, to: 14 }, "space");
    assert.deepEqual(spaces(editor), [null, SPACE_DEFAULT, null], "the empty line itself becomes the space");
    assert.equal(editor.getJSON().content![1]!.attrs!.blockId, "b", "and keeps its id");
    editor.commands.setTextSelection(3);
    editor.commands.insertWritingSpace();
    assert.deepEqual(spaces(editor), [null, SPACE_DEFAULT, SPACE_DEFAULT, null]);
    assert.deepEqual(texts(editor), ["Intro", "", "", ""]);
    assert.equal(editor.state.selection.$from.parent, editor.state.doc.child(1), "the caret is in the new space");
    const inItem = editor.state.doc.content.size - 3;
    const tr = insertSpaceAfter(editor.state, inItem)!;
    editor.view.dispatch(tr);
    assert.equal(editor.state.doc.lastChild!.attrs.space, SPACE_DEFAULT, "a list item's space goes after the whole list");
    assert.equal(editor.state.doc.child(editor.state.doc.childCount - 2).type.name, "bulletList");
  } finally {
    editor.destroy();
  }
});

test("typing into a space keeps it a space; Enter at its end starts an ordinary line", () => {
  const editor = make([p("Above", { blockId: "a" }), space()]);
  try {
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent("Handwritten title");
    assert.deepEqual(spaces(editor), [null, 0.5]);
    press(editor, "Enter");
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
    assert.deepEqual(texts(editor), ["Above", "Handwritten title", ""]);
  } finally {
    editor.destroy();
  }
});

test("Backspace or Delete next to a space selects it first; a second press removes it", () => {
  const editor = make([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(at + 1);
    press(editor, "Backspace");
    assert.ok(editor.state.selection instanceof BlockSelection, "the space is selected whole");
    assert.deepEqual(spaces(editor), [null, 0.5, null], "and still there");
    press(editor, "Backspace");
    assert.deepEqual(texts(editor), ["Above", "Below"]);
    // From the end of the line above.
    editor.commands.setContent({ type: "doc", content: [p("Above", { blockId: "a" }), space("Notes")] });
    editor.commands.setTextSelection(6);
    press(editor, "Delete");
    assert.ok(editor.state.selection instanceof BlockSelection);
    assert.deepEqual(texts(editor), ["Above", "Notes"], "the space's text is not pulled up");
  } finally {
    editor.destroy();
  }
});

test("Remove space: an empty space goes, one with text becomes an ordinary line, the only line stays", () => {
  const editor = make([p("Above", { blockId: "a" }), space(), space("Kept text", "sq")]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.view.dispatch(removeSpace(editor.state, at)!);
    assert.deepEqual(texts(editor), ["Above", "Kept text"]);
    editor.view.dispatch(removeSpace(editor.state, at)!);
    assert.deepEqual(spaces(editor), [null, null]);
    assert.equal(editor.getJSON().content![1]!.attrs!.blockId, "sq", "the line keeps its id");
    assert.equal(removeSpace(editor.state, 0), null, "a line that is not a space has nothing to remove");
    editor.commands.setContent({ type: "doc", content: [space()] });
    editor.view.dispatch(removeSpace(editor.state, 0)!);
    assert.deepEqual(spaces(editor), [null]);
    assert.equal(editor.state.doc.childCount, 1);
  } finally {
    editor.destroy();
  }
});

test("Insert space is offered only while drawings is on; a space shows its room either way", () => {
  const off = make([space("x")], false);
  const on = make([p("x")], true);
  try {
    assert.equal(spacesAllowed(off), false);
    assert.equal(spacesAllowed(on), true);
    assert.ok(isSpace(off.state.doc.firstChild));
    const room = off.view.dom.querySelector<HTMLElement>("p[data-space]")!;
    assert.equal(room.getAttribute("data-space"), "0.5");
    assert.match(room.getAttribute("style") ?? "", /--space: 0.5/);
    on.setEditable(false);
    assert.equal(spacesAllowed(on), false, "never on a page that cannot be edited");
  } finally {
    off.destroy();
    on.destroy();
  }
});

test("the space the caret is in is marked, so it shows its outline", () => {
  const editor = make([p("Above", { blockId: "a" }), space()]);
  try {
    editor.commands.setTextSelection(2);
    assert.equal(editor.view.dom.querySelector(".is-current-space"), null);
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    assert.ok(editor.view.dom.querySelector("p[data-space].is-current-space"));
  } finally {
    editor.destroy();
  }
});

test("Undo after removing a space with Backspace brings back the space and nothing else changes", () => {
  const editor = new Editor({
    extensions: [StarterKit, BlockIds, WritingSpace.configure({ allowed: () => true })],
    content: { type: "doc", content: [p("Intro", { blockId: "a" }), space(), p("Totals", { blockId: "t", space: 0.25 }), p("Next line", { blockId: "n" })] },
  });
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(at + 1);
    press(editor, "Backspace");
    press(editor, "Backspace");
    assert.deepEqual(texts(editor), ["Intro", "Totals", "Next line"]);
    assert.ok(editor.commands.undo());
    assert.deepEqual(texts(editor), ["Intro", "", "Totals", "Next line"]);
    assert.deepEqual(spaces(editor), [null, 0.5, 0.25, null]);
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    press(editor, "Enter");
    editor.commands.insertContent("/space");
    assert.deepEqual(texts(editor), ["Intro", "", "Totals", "Next line", "/space"]);
  } finally {
    editor.destroy();
  }
});
