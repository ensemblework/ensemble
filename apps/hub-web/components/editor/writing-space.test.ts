import "../ui-test-dom.js";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { SPACE_DEFAULT } from "@ensemble/shared-types/page-blocks";
import { BlockIds } from "./block-ids";
import { BlockSelection } from "./block-selection";
import { applyBlock } from "./editor-commands";
import { editorExtensions } from "./extensions";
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

const keyDown = (editor: Editor, key: string, init: KeyboardEventInit = {}) =>
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key, cancelable: true, ...init })));
const selectedSpacePos = (editor: Editor) => (editor.state.selection instanceof BlockSelection ? editor.state.selection.anchorBlock : null);

test("a second press on a selected space keeps its text, as Remove space does", () => {
  const editor = make([p("Above", { blockId: "a" }), space("Hand notes"), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(at + 1);
    press(editor, "Backspace");
    assert.equal(selectedSpacePos(editor), at);
    press(editor, "Backspace");
    assert.deepEqual(texts(editor), ["Above", "Hand notes", "Below"], "the text stays");
    assert.deepEqual(spaces(editor), [null, null, null], "as an ordinary line");
    assert.equal(editor.getJSON().content![1]!.attrs!.blockId, "sp");
  } finally {
    editor.destroy();
  }
});

test("in the page editor (block selection and all), a selected space keeps its text on the second press", () => {
  const editor = new Editor({ extensions: editorExtensions(() => [], "", undefined, undefined, undefined, undefined, { allowed: () => true }), content: { type: "doc", content: [p("Above", { blockId: "a" }), space("Room text"), p("Below", { blockId: "c" })] } });
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(at + 1);
    press(editor, "Backspace");
    assert.equal(selectedSpacePos(editor), at);
    press(editor, "Backspace");
    assert.deepEqual(texts(editor), ["Above", "Room text", "Below"]);
    assert.deepEqual(spaces(editor), [null, null, null]);
    // Block selection's own keys still work on other blocks: two blocks selected go whole.
    editor.view.dispatch(editor.state.tr.setSelection(BlockSelection.create(editor.state.doc, 0, at)!));
    press(editor, "Delete");
    assert.deepEqual(texts(editor), ["Below"]);
  } finally {
    editor.destroy();
  }
});

test("every key that deletes, and each way a deletion reaches a space, selects the space first", () => {
  const editor = make([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
  const reset = (content: Json[]) => editor.commands.setContent({ type: "doc", content });
  try {
    const at = editor.state.doc.child(0).nodeSize;
    for (const init of [{}, { ctrlKey: true }, { shiftKey: true }] as KeyboardEventInit[]) {
      reset([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
      editor.commands.setTextSelection(at + 1);
      keyDown(editor, "Backspace", init);
      assert.equal(selectedSpacePos(editor), at, `Backspace ${JSON.stringify(init)}`);
      if (init.shiftKey) continue;
      reset([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
      editor.commands.setTextSelection(at - 1);
      keyDown(editor, "Delete", init);
      assert.equal(selectedSpacePos(editor), at, `Delete ${JSON.stringify(init)}`);
    }
    // Delete inside an empty space would take it whole.
    reset([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
    editor.commands.setTextSelection(at + 1);
    press(editor, "Delete");
    assert.equal(selectedSpacePos(editor), at, "Delete inside an empty space");
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
    // Delete at the end of a list, a quote or a toggle above a space would pull the space into it.
    for (const wrapper of [
      { type: "bulletList", attrs: { blockId: "l" }, content: [{ type: "listItem", content: [p("one")] }, { type: "listItem", content: [p("two")] }] },
      { type: "blockquote", attrs: { blockId: "q" }, content: [p("quoted")] },
    ]) {
      reset([wrapper, space("Room", "sp")]);
      const end = editor.state.doc.child(0).nodeSize;
      editor.commands.setTextSelection(end - (wrapper.type === "bulletList" ? 3 : 2));
      press(editor, "Delete");
      assert.equal(selectedSpacePos(editor), end, `Delete at the end of a ${wrapper.type}`);
      assert.deepEqual(spaces(editor), [null, 0.5]);
    }
  } finally {
    editor.destroy();
  }
});

test("Backspace at the very start of the block after an empty space selects the space; a blank caret line goes instead", async () => {
  const editor = make([space(), p("After", { blockId: "a" })]);
  const region = () => document.querySelector('[role="status"][aria-live="polite"]');
  try {
    assert.ok(region(), "the live region is there from the editor's mount");
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(at + 1);
    press(editor, "Backspace");
    assert.equal(selectedSpacePos(editor), 0);
    assert.deepEqual(spaces(editor), [0.5, null]);
    await new Promise((resolve) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(resolve) : setTimeout(resolve, 0)));
    assert.match(region()?.textContent ?? "", /Writing space selected/);
    // A blank caret line after an empty space goes; the caret lands in the space.
    editor.commands.setContent({ type: "doc", content: [space(), p("", { blockId: "blank" }), p("End", { blockId: "e" })] });
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 1);
    press(editor, "Backspace");
    assert.deepEqual(texts(editor), ["", "End"]);
    assert.deepEqual(spaces(editor), [0.5, null]);
    assert.equal(editor.state.selection.from, 1, "the caret is in the space");
    // The first line of a list right after an empty space.
    editor.commands.setContent({ type: "doc", content: [space(), { type: "bulletList", attrs: { blockId: "l" }, content: [{ type: "listItem", content: [p("one")] }] }] });
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 3);
    press(editor, "Backspace");
    assert.equal(selectedSpacePos(editor), 0);
  } finally {
    editor.destroy();
  }
  assert.equal(region(), null, "and gone with the last editor");
});

test("a selection from the line above into a space's text, taken out with a key, leaves the space and its room", () => {
  for (const key of ["Backspace", "Delete"]) {
    const editor = make([p("Above the room", { blockId: "a" }), space("Room text"), p("Below", { blockId: "c" })]);
    try {
      const at = editor.state.doc.child(0).nodeSize;
      editor.commands.setTextSelection({ from: 1 + "Above ".length, to: at + 1 + "Room ".length });
      press(editor, key);
      assert.deepEqual(texts(editor), ["Above ", "text", "Below"], key);
      assert.deepEqual(spaces(editor), [null, 0.5, null]);
      assert.equal(editor.state.selection.from, 1 + "Above ".length);
    } finally {
      editor.destroy();
    }
  }
});

test("any Backspace or Delete while a space is selected alone removes it as Remove space does", () => {
  const editor = new Editor({ extensions: editorExtensions(() => [], "", undefined, undefined, undefined, undefined, { allowed: () => true }), content: { type: "doc", content: [p("Above", { blockId: "a" }), space("Kept"), p("Below", { blockId: "c" })] } });
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.view.dispatch(editor.state.tr.setSelection(BlockSelection.create(editor.state.doc, at, at)!));
    keyDown(editor, "Backspace", { altKey: true, shiftKey: true, ctrlKey: true });
    assert.deepEqual(texts(editor), ["Above", "Kept", "Below"]);
    assert.deepEqual(spaces(editor), [null, null, null]);
  } finally {
    editor.destroy();
  }
});

test("a blank line beside a space goes before the space does", () => {
  const editor = make([p("Above", { blockId: "a" }), p("", { blockId: "blank" }), space("Notes"), p("", { blockId: "after" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize;
    editor.commands.setTextSelection(at + 1);
    press(editor, "Backspace");
    assert.deepEqual(texts(editor), ["Above", "Notes", ""], "Backspace at the space's start takes the blank line above");
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
    assert.equal(editor.state.selection.from, editor.state.doc.child(0).nodeSize + 1, "the caret stays at the space's start");
    // Delete on a blank line before a space takes the blank line.
    editor.commands.setContent({ type: "doc", content: [p("Above", { blockId: "a" }), p("", { blockId: "blank" }), space()] });
    const blank = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(blank + 1);
    press(editor, "Delete");
    assert.deepEqual(spaces(editor), [null, 0.5]);
    assert.equal(editor.state.doc.childCount, 2);
  } finally {
    editor.destroy();
  }
});

test("the browser's own deletion into a space (a key the editor did not see the caret for) selects it instead", () => {
  const editor = make([p("Above", { blockId: "a" }), space("Notes"), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    // Home then Backspace before the editor saw the caret move: the browser would delete from the end of
    // "Above" to the start of the space's text.
    const from = editor.view.domAtPos(at - 1);
    const to = editor.view.domAtPos(at + 1);
    let prevented = false;
    const event = { inputType: "deleteContentBackward", getTargetRanges: () => [{ startContainer: from.node, startOffset: from.offset, endContainer: to.node, endOffset: to.offset }], preventDefault: () => (prevented = true) };
    const handled = editor.view.someProp("handleDOMEvents", (handlers) => handlers.beforeinput?.(editor.view, event as unknown as InputEvent));
    assert.ok(handled && prevented, "the browser's deletion is stopped");
    assert.equal(selectedSpacePos(editor), at);
    assert.deepEqual(texts(editor), ["Above", "Notes", "Below"]);
    // A deletion inside the space's text is left to the browser.
    const inside = editor.view.domAtPos(at + 3);
    const plain = { ...event, getTargetRanges: () => [{ startContainer: inside.node, startOffset: inside.offset - 1, endContainer: inside.node, endOffset: inside.offset }] };
    assert.ok(!editor.view.someProp("handleDOMEvents", (handlers) => handlers.beforeinput?.(editor.view, plain as unknown as InputEvent)));
  } finally {
    editor.destroy();
  }
});

test("/space on a space keeps its height; a space turned into a list is a space no more, and Undo brings it back", () => {
  // Turn into (the block menu) or the "- " shortcut wraps the line in a list.
  const editor = make([p("Intro", { blockId: "a" }), p("", { blockId: "room", space: 1.5 })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(at + 1);
    assert.ok(editor.commands.insertWritingSpace());
    assert.deepEqual(spaces(editor), [null, 1.5]);
    assert.ok(editor.commands.toggleBulletList());
    const list = editor.getJSON().content![1]!;
    assert.equal(list.type, "bulletList");
    assert.equal(JSON.stringify(list).includes('"space":1.5'), false, "no space inside the list");
    assert.ok(editor.commands.undo());
    assert.deepEqual(spaces(editor), [null, 1.5]);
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

test("cut over a selection from above into a space's text puts it on the clipboard and leaves the space and its room", () => {
  const editor = make([p("Above the room", { blockId: "a" }), space("Room text"), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection({ from: 1 + "Above ".length, to: at + 1 + "Room ".length });
    const data: Record<string, string> = {};
    let prevented = false;
    const event = { type: "cut", clipboardData: { clearData: () => undefined, setData: (type: string, value: string) => (data[type] = value) }, preventDefault: () => (prevented = true) };
    const handled = editor.view.someProp("handleDOMEvents", (handlers) => handlers.cut?.(editor.view, event as unknown as ClipboardEvent));
    assert.ok(handled && prevented, "the cut is the guard's");
    assert.match(data["text/plain"] ?? "", /the room[\s\S]*Room/, "what was selected is on the clipboard");
    assert.deepEqual(texts(editor), ["Above ", "text", "Below"]);
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
  } finally {
    editor.destroy();
  }
});

test("the browser's deletion of a blank line below an empty space leaves the caret in the space, whatever caret the editor last saw", () => {
  const editor = make([p("Above", { blockId: "a" }), space(), p("", { blockId: "blank" }), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    // The editor still thinks the caret is in the first line (Android, or a key before it saw the caret move).
    editor.commands.setTextSelection(2);
    const from = editor.view.domAtPos(at + 1);
    const to = editor.view.domAtPos(at + editor.state.doc.child(1).nodeSize + 1);
    const event = { inputType: "deleteContentBackward", getTargetRanges: () => [{ startContainer: from.node, startOffset: from.offset, endContainer: to.node, endOffset: to.offset }], preventDefault: () => undefined };
    assert.ok(editor.view.someProp("handleDOMEvents", (handlers) => handlers.beforeinput?.(editor.view, event as unknown as InputEvent)));
    assert.deepEqual(texts(editor), ["Above", "", "Below"]);
    assert.deepEqual(spaces(editor), [null, 0.5, null], "the blank line went, the space stayed");
    assert.equal(editor.state.selection.from, at + 1, "the caret is in the space");
  } finally {
    editor.destroy();
  }
});

test("a held deleting key never removes a selected space: the person lets go and presses again", () => {
  const editor = make([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    // Held Backspace from the line below: the first press selects the space, the repeats do nothing more.
    editor.commands.setTextSelection(at + editor.state.doc.child(1).nodeSize + 1);
    keyDown(editor, "Backspace");
    assert.equal(selectedSpacePos(editor), at);
    for (let i = 0; i < 3; i += 1) assert.equal(keyDown(editor, "Backspace", { repeat: true }), true, "a repeat is swallowed");
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
    assert.deepEqual(texts(editor), ["Above", "", "Below"], "and nothing above it goes either");
    // In the page editor too, before block selection's own Delete.
    keyDown(editor, "Delete", { repeat: true });
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
    // Let go and press again: it goes.
    keyDown(editor, "Backspace");
    assert.deepEqual(texts(editor), ["Above", "Below"]);
  } finally {
    editor.destroy();
  }
});

test("on a Mac keyboard, Option+D, Ctrl-d and Ctrl-h are guarded as Delete and Backspace are", () => {
  // The guard and the page editor loaded afresh on a Mac (the guard reads its keys once, as it loads); TipTap's Mac
  // keymap, read as an editor is made, binds Alt-d, Ctrl-d and Ctrl-h.
  const load = createRequire(__filename);
  const paths = [load.resolve("./writing-space"), load.resolve("./extensions")];
  const saved = paths.map((path) => load.cache[path]);
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  for (const path of paths) delete load.cache[path];
  const made: Editor[] = [];
  try {
    const { editorExtensions: macExtensions } = load("./extensions") as typeof import("./extensions");
    const { WritingSpace: MacSpace } = load("./writing-space") as typeof import("./writing-space");
    const content = (text = "") => ({ type: "doc", content: [p("Above", { blockId: "a" }), space(text), p("Below", { blockId: "c" })] });
    const editor = new Editor({ extensions: [StarterKit, BlockIds, MacSpace.configure({ allowed: () => true })], content: content() });
    made.push(editor);
    const at = editor.state.doc.child(0).nodeSize;
    // Option+D: "∂" with Alt and the D key's code, which the keymap reads as Alt-d (delete forward).
    const optionD = (on: Editor, repeat = false) => {
      const event = new KeyboardEvent("keydown", { key: "∂", altKey: true, keyCode: 68, repeat, cancelable: true });
      if (event.keyCode !== 68) Object.defineProperty(event, "keyCode", { value: 68 });
      return on.view.someProp("handleKeyDown", (handle) => handle(on.view, event));
    };

    // At the end of the line above, Option+D would join the space into it: it selects the space instead.
    editor.commands.setTextSelection(at - 1);
    assert.equal(optionD(editor), true);
    assert.equal(selectedSpacePos(editor), at);
    assert.deepEqual([spaces(editor), texts(editor)], [[null, 0.5, null], ["Above", "", "Below"]]);
    // Held, it does nothing more; pressed again, the selected space goes as Delete takes it.
    assert.equal(optionD(editor, true), true);
    assert.deepEqual(spaces(editor), [null, 0.5, null]);
    assert.equal(optionD(editor), true);
    assert.deepEqual(texts(editor), ["Above", "Below"]);

    // Ctrl-d from the line above and Ctrl-h from the line below select it; Ctrl-h held never removes it.
    editor.commands.setContent(content());
    editor.commands.setTextSelection(at - 1);
    assert.equal(keyDown(editor, "d", { ctrlKey: true, keyCode: 68 }), true);
    assert.equal(selectedSpacePos(editor), at);
    editor.commands.setContent(content());
    editor.commands.setTextSelection(at + editor.state.doc.child(1).nodeSize + 1);
    assert.equal(keyDown(editor, "h", { ctrlKey: true, keyCode: 72 }), true);
    assert.equal(selectedSpacePos(editor), at);
    for (let i = 0; i < 3; i += 1) assert.equal(keyDown(editor, "h", { ctrlKey: true, keyCode: 72, repeat: true }), true);
    assert.deepEqual([spaces(editor), texts(editor)], [[null, 0.5, null], ["Above", "", "Below"]]);

    // In the page editor, a selected space with writing in it: Option+D keeps the text, as Remove space does, before
    // the core's Alt-d would delete the selected block whole.
    const page = new Editor({ extensions: macExtensions(() => [], "", undefined, undefined, undefined, undefined, { allowed: () => true }), content: content("Room text") });
    made.push(page);
    page.commands.setTextSelection(at + 1);
    keyDown(page, "Backspace");
    assert.equal(selectedSpacePos(page), at);
    assert.equal(optionD(page), true);
    assert.deepEqual([spaces(page), texts(page)], [[null, null, null], ["Above", "Room text", "Below"]]);
  } finally {
    for (const editor of made) editor.destroy();
    delete (navigator as unknown as Record<string, unknown>).platform;
    paths.forEach((path, index) => {
      if (saved[index]) load.cache[path] = saved[index];
      else delete load.cache[path];
    });
  }
});

test("an IME's composition is never guarded: its own deletions are the keyboard's", () => {
  const editor = make([p("Above", { blockId: "a" }), space(), p("Below", { blockId: "c" })]);
  try {
    const at = editor.state.doc.child(0).nodeSize;
    const from = editor.view.domAtPos(at - 1);
    const to = editor.view.domAtPos(at + 1);
    let prevented = false;
    const event = { inputType: "deleteCompositionText", isComposing: true, getTargetRanges: () => [{ startContainer: from.node, startOffset: from.offset, endContainer: to.node, endOffset: to.offset }], preventDefault: () => (prevented = true) };
    const handled = editor.view.someProp("handleDOMEvents", (handlers) => handlers.beforeinput?.(editor.view, event as unknown as InputEvent));
    assert.ok(!handled && !prevented, "left to the keyboard");
    assert.equal(selectedSpacePos(editor), null);
    // The same deletion outside a composition is guarded.
    const plain = { ...event, inputType: "deleteContentBackward", isComposing: false };
    assert.ok(editor.view.someProp("handleDOMEvents", (handlers) => handlers.beforeinput?.(editor.view, plain as unknown as InputEvent)));
    assert.equal(selectedSpacePos(editor), at);
  } finally {
    editor.destroy();
  }
});
