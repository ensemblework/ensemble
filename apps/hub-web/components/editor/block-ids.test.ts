import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { Editor, getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { Slice } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { BLOCK_TYPES, BlockIds } from "./block-ids";
import { editorExtensions } from "./extensions";
import { turnBlockInto } from "./editor-commands";
import { duplicateBlock } from "./block-move";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
// jsdom has no ClipboardEvent; ProseMirror's pasteHTML makes one.
Object.defineProperty(globalThis, "ClipboardEvent", { configurable: true, writable: true, value: window.Event });

type Json = Record<string, unknown>;
const p = (text = "", attrs?: Json): Json => ({ type: "paragraph", ...(attrs ? { attrs } : {}), ...(text ? { content: [{ type: "text", text }] } : {}) });
const make = (...content: Json[]) => new Editor({ extensions: [StarterKit, BlockIds], content: { type: "doc", content } });
const ids = (editor: Editor) => editor.getJSON().content!.map((node) => node.attrs?.blockId ?? null);
const texts = (editor: Editor) => editor.getJSON().content!.map((node) => (node.content ?? []).map((child) => child.text ?? "").join(""));
const press = (editor: Editor, key: string) => editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key, cancelable: true })));

test("every block that can sit at the top of a page has a block id, and only paragraphs a space", () => {
  const schema = getSchema(editorExtensions(() => [], ""));
  const blocks = Object.values(schema.nodes).filter((type) => type.isInGroup("block"));
  assert.deepEqual(blocks.map((type) => type.name).sort(), [...BLOCK_TYPES].sort(), "a new block type joins BLOCK_TYPES");
  for (const type of blocks) assert.ok("blockId" in type.spec.attrs!, `${type.name} has blockId`);
  assert.deepEqual(Object.values(schema.nodes).filter((type) => type.spec.attrs && "space" in type.spec.attrs).map((type) => type.name), ["paragraph"]);
});

test("a page opened without ids stays as it was until something is typed here", () => {
  const editor = make(p("one"), p("two"));
  try {
    assert.deepEqual(ids(editor), [null, null], "opening writes nothing");
    editor.commands.setContent({ type: "doc", content: [p("one"), p("two"), p("three")] }, false);
    assert.deepEqual(ids(editor), [null, null, null], "a document swapped in without saving is left alone");
    editor.view.dispatch(editor.state.tr.insertText("!", 4).setMeta("collab$", { version: 1 }));
    assert.deepEqual(ids(editor), [null, null, null], "steps from the server are left alone");
    editor.commands.insertContentAt(1, "x");
    const made = ids(editor);
    assert.match(String(made[0]), /^[A-Za-z0-9]{12}$/, "the block the change touched gets an id");
    assert.deepEqual(made.slice(1), [null, null], "the others wait for the server, which names them in one pass");
  } finally {
    editor.destroy();
  }
});

test("Enter keeps the id with the words: the first half at the end or middle of a line, the moved words at its start", () => {
  const editor = make(p("Hello world", { blockId: "hello" }), p("Next", { blockId: "next" }));
  try {
    editor.commands.setTextSelection(7);
    press(editor, "Enter");
    assert.deepEqual(texts(editor), ["Hello ", "world", "Next"]);
    assert.equal(ids(editor)[0], "hello", "a split keeps the id on the first half");
    assert.ok(ids(editor)[1] && ids(editor)[1] !== "hello");
    const second = ids(editor)[1];
    // Enter at the start of "world": the empty line comes first, the words keep their id.
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 1);
    press(editor, "Enter");
    assert.deepEqual(texts(editor), ["Hello ", "", "world", "Next"]);
    assert.equal(ids(editor)[2], second);
    assert.notEqual(ids(editor)[1], second);
    // Enter at the end of "Next": the new empty line is the new block.
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    press(editor, "Enter");
    assert.equal(ids(editor)[3], "next");
    assert.equal(new Set(ids(editor)).size, 5);
  } finally {
    editor.destroy();
  }
});

test("a pasted or duplicated copy of a block gets its own id; undo takes the change back whole", () => {
  const editor = new Editor({ extensions: [StarterKit.configure({ history: false }), BlockIds], content: { type: "doc", content: [p("one", { blockId: "one" }), p("two", { blockId: "two" })] } });
  try {
    editor.registerPlugin(history());
    const copy = editor.state.doc.slice(0, editor.state.doc.child(0).nodeSize);
    editor.view.dispatch(editor.state.tr.replace(editor.state.doc.content.size, editor.state.doc.content.size, new Slice(copy.content, 0, 0)));
    assert.deepEqual(ids(editor).slice(0, 2), ["one", "two"]);
    assert.ok(ids(editor)[2] && ids(editor)[2] !== "one", "the later copy is renamed");
    assert.ok(undo(editor.state, editor.view.dispatch));
    assert.deepEqual(ids(editor), ["one", "two"]);
    const tr = duplicateBlock(editor.state, 0);
    assert.ok(tr);
    editor.view.dispatch(tr);
    assert.equal(ids(editor)[0], "one");
    assert.ok(ids(editor)[1] && ids(editor)[1] !== "one");
  } finally {
    editor.destroy();
  }
});

test("ids and spaces go into the page's HTML and come back from it", () => {
  const editor = make(p("text", { blockId: "abc123", space: 0.5 }));
  try {
    const html = editor.getHTML();
    assert.match(html, /data-block-id="abc123"/);
    assert.match(html, /data-space="0.5"/);
    editor.commands.setContent(html, false);
    assert.deepEqual({ ...editor.getJSON().content![0]!.attrs }, { blockId: "abc123", space: 0.5 });
  } finally {
    editor.destroy();
  }
});

test("naming is not an undo step: Undo takes back the typing and leaves the ids", () => {
  const editor = new Editor({ extensions: [StarterKit, BlockIds], content: { type: "doc", content: [p("One"), p("Two")] } });
  try {
    editor.commands.setTextSelection(4);
    editor.commands.insertContent("!");
    const named = ids(editor)[0];
    assert.ok(named);
    assert.ok(editor.commands.undo());
    assert.deepEqual(texts(editor), ["One", "Two"]);
    assert.equal(ids(editor)[0], named, "the id stays");
    assert.ok(!editor.can().undo(), "and naming left nothing to undo");
  } finally {
    editor.destroy();
  }
});

test("a pasted copy of a block on the page gets its own id; the original keeps its id and its ink", () => {
  const editor = make(p("Original", { blockId: "orig" }), p("", { blockId: "gap" }), p("End", { blockId: "end" }));
  try {
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 1);
    // Copied from this page and pasted below the original: the HTML carries the original's id.
    editor.view.pasteHTML('<p data-block-id="orig">Original</p><p data-block-id="elsewhere">From another page</p>');
    const named = ids(editor);
    assert.deepEqual(texts(editor).slice(0, 3), ["Original", "Original", "From another page"]);
    assert.equal(named[0], "orig", "the original keeps its id");
    assert.notEqual(named[1], "orig", "the copy gets its own");
    assert.ok(named.includes("elsewhere"), "an id this page does not have (a cut, a move) is kept");
    assert.equal(new Set(named).size, named.length);
  } finally {
    editor.destroy();
  }
});

test("Enter at the start of a line, then Undo: the line keeps its id, and a space its room", () => {
  for (const attrs of [{ blockId: "words" }, { blockId: "words", space: 0.5 }]) {
    const editor = make(p("Before", { blockId: "before" }), p("Hand notes", attrs), p("After", { blockId: "after" }));
    try {
      const start = editor.state.doc.child(0).nodeSize + 1;
      editor.commands.setTextSelection(start);
      press(editor, "Enter");
      assert.deepEqual(texts(editor), ["Before", "", "Hand notes", "After"]);
      assert.equal(ids(editor)[2], "words", "the words keep their id");
      const fresh = ids(editor)[1];
      assert.ok(fresh && fresh !== "words");
      assert.ok(editor.commands.undo());
      assert.deepEqual(texts(editor), ["Before", "Hand notes", "After"]);
      assert.deepEqual(editor.getJSON().content!.map((node) => [node.attrs?.blockId, node.attrs?.space ?? null]), [["before", null], ["words", attrs.space ?? null], ["after", null]]);
      assert.ok(editor.commands.redo());
      assert.deepEqual(ids(editor), ["before", fresh, "words", "after"], "Redo brings back the same ids");
      assert.ok(editor.commands.undo());
      assert.deepEqual(ids(editor), ["before", "words", "after"]);
    } finally {
      editor.destroy();
    }
  }
});

test("Enter in the middle of a line, then Undo: the joined line keeps its id; naming in the same change stays", () => {
  const editor = make(p("Hello world", { blockId: "hello" }), p("Unnamed"));
  try {
    // One change splits a named line and types into an unnamed one: the rename goes with the change, the
    // naming stays when Undo takes the change back.
    const tr = editor.state.tr.split(7);
    tr.insertText("!", tr.doc.content.size - 1);
    editor.view.dispatch(tr);
    assert.deepEqual(texts(editor), ["Hello ", "world", "Unnamed!"]);
    const named = ids(editor)[2];
    assert.ok(named && new Set(ids(editor)).size === 3);
    assert.ok(editor.commands.undo());
    assert.deepEqual(texts(editor), ["Hello world", "Unnamed"]);
    assert.deepEqual(ids(editor), ["hello", named]);
    assert.ok(!editor.can().undo(), "nothing else to undo");
  } finally {
    editor.destroy();
  }
});

test("a writing space split in the middle stays one space: the second half is an ordinary line", () => {
  const editor = make(p("Hand notes", { blockId: "room", space: 0.5 }));
  try {
    editor.commands.setTextSelection(5);
    press(editor, "Enter");
    const attrs = editor.getJSON().content!.map((node) => ({ id: node.attrs?.blockId, space: node.attrs?.space }));
    assert.equal(attrs[0]!.id, "room");
    assert.equal(attrs[0]!.space, 0.5);
    assert.ok(attrs[1]!.id && attrs[1]!.id !== "room");
    assert.equal(attrs[1]!.space, null);
  } finally {
    editor.destroy();
  }
});

test("words copied from inside a quote to past it, pasted into an empty quote line, join that quote as before ids", () => {
  const quote = (id: string, ...content: Json[]): Json => ({ type: "blockquote", attrs: { blockId: id }, content });
  const editor = make(quote("q1", p("Quoted words here")), p("After the quote", { blockId: "after" }), quote("q2", p("")));
  try {
    const doc = editor.state.doc;
    const from = 2 + "Quoted ".length;
    const to = doc.child(0).nodeSize + 1 + "After the quote".length;
    const slice = doc.slice(from, to);
    assert.equal(slice.openStart, 2, "a quote and its line, open");
    editor.commands.setTextSelection(doc.child(0).nodeSize + doc.child(1).nodeSize + 2);
    const pasted = editor.view.someProp("transformPasted", (transform) => transform(slice, editor.view, false)) ?? slice;
    editor.view.dispatch(editor.state.tr.replaceSelection(pasted));
    const content = editor.getJSON().content!;
    assert.deepEqual(content.map((node) => node.type), ["blockquote", "paragraph", "blockquote", "paragraph"], "no quote inside the quote");
    assert.equal(content[2]!.attrs!.blockId, "q2", "the quote line's own quote takes the words");
    assert.deepEqual((content[2]!.content ?? []).map((node) => node.type), ["paragraph"]);
    const blocks: string[] = [];
    editor.state.doc.forEach((node) => blocks.push(node.textContent));
    assert.deepEqual(blocks, ["Quoted words here", "After the quote", "words here", "After the quote"]);
    assert.equal(new Set(ids(editor)).size, 4, "the pasted line gets an id of its own");
  } finally {
    editor.destroy();
  }
});

/** The page editor itself (Markdown shortcuts, task lists, toggles), as a page opens it. */
const page = (...content: Json[]) => new Editor({ extensions: editorExtensions(() => [], ""), content: { type: "doc", content } });
/** Typed as a keyboard types: each character through the input rules first. */
function type(editor: Editor, text: string) {
  for (const character of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, character, () => editor.state.tr.insertText(character, from, to)));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(character, from, to));
  }
}

test("Backspace right after a Markdown shortcut gives the characters back, as before ids", () => {
  for (const shortcut of ["# ", "> ", "- ", "1. ", "[] "]) {
    const editor = page(p("Intro", { blockId: "intro" }), p("", { blockId: "line" }));
    try {
      editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 1);
      type(editor, shortcut);
      assert.notEqual(editor.state.doc.child(1).type.name === "paragraph" && editor.state.doc.child(1).textContent === shortcut, true, `${shortcut}: the shortcut applied`);
      press(editor, "Backspace");
      assert.equal(editor.state.doc.child(1).type.name, "paragraph", `${shortcut}: back to a line`);
      assert.equal(editor.state.doc.child(1).textContent, shortcut, `${shortcut}: with its characters`);
      assert.equal(editor.state.doc.childCount, 2);
    } finally {
      editor.destroy();
    }
  }
});

test("Enter at the end of a bold or italic line goes on in that style", () => {
  for (const mark of ["bold", "italic"]) {
    for (const attrs of [{ blockId: "styled" }, undefined]) {
      const editor = page({ type: "paragraph", ...(attrs ? { attrs } : {}), content: [{ type: "text", text: "Styled", marks: [{ type: mark }] }] });
      try {
        editor.commands.setTextSelection(editor.state.doc.content.size - 1);
        press(editor, "Enter");
        assert.deepEqual((editor.state.storedMarks ?? []).map((item) => item.type.name), [mark], `${mark}, ${attrs ? "named" : "unnamed"} line`);
        type(editor, "x");
        assert.ok(editor.state.doc.child(1).firstChild?.marks.some((item) => item.type.name === mark), "the next word is in it");
      } finally {
        editor.destroy();
      }
    }
  }
});

test("Ctrl+Alt+0 over several blocks turns them into lines that keep their ids; lines in a list leave it, as before", () => {
  const heading = (text: string, id: string): Json => ({ type: "heading", attrs: { level: 2, blockId: id }, content: [{ type: "text", text }] });
  const editor = page(heading("Title", "head"), p("Body", { blockId: "body" }), { type: "codeBlock", attrs: { blockId: "code" }, content: [{ type: "text", text: "x = 1" }] });
  try {
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    assert.ok(editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key: "0", code: "Digit0", ctrlKey: true, altKey: true, cancelable: true }))));
    assert.deepEqual(editor.getJSON().content!.map((node) => [node.type, node.attrs?.blockId]), [["paragraph", "head"], ["paragraph", "body"], ["paragraph", "code"]]);
    // Lines that are paragraphs already, in a list: they leave the list (clearNodes).
    editor.commands.setContent({ type: "doc", content: [{ type: "bulletList", attrs: { blockId: "list" }, content: [{ type: "listItem", content: [p("one")] }, { type: "listItem", content: [p("two")] }] }] });
    editor.commands.setTextSelection({ from: 3, to: editor.state.doc.content.size - 3 });
    assert.ok(editor.commands.setParagraph());
    assert.deepEqual(editor.getJSON().content!.map((node) => node.type), ["paragraph", "paragraph"]);
  } finally {
    editor.destroy();
  }
});

test("Turn into keeps the block's id, and a space's room while it stays a line", () => {
  const editor = page(p("Words", { blockId: "words" }), p("Room", { blockId: "room", space: 0.5 }));
  try {
    assert.ok(turnBlockInto(editor, 0, "h1"));
    assert.deepEqual([editor.state.doc.child(0).type.name, editor.state.doc.child(0).attrs.blockId], ["heading", "words"]);
    assert.ok(turnBlockInto(editor, 0, "text"));
    assert.deepEqual([editor.state.doc.child(0).type.name, editor.state.doc.child(0).attrs.blockId], ["paragraph", "words"]);
    const at = editor.state.doc.child(0).nodeSize;
    assert.ok(turnBlockInto(editor, at, "code"));
    assert.deepEqual([editor.state.doc.child(1).type.name, editor.state.doc.child(1).attrs.blockId], ["codeBlock", "room"]);
  } finally {
    editor.destroy();
  }
});

test("a rule lifted out of a list with its line gets an id like every top-level block", () => {
  const editor = make({ type: "bulletList", attrs: { blockId: "list" }, content: [{ type: "listItem", content: [p("one"), { type: "horizontalRule" }] }] });
  try {
    editor.commands.setTextSelection(3);
    assert.ok(editor.commands.liftListItem("listItem"));
    const tops = editor.getJSON().content!;
    assert.deepEqual(tops.map((node) => node.type), ["paragraph", "horizontalRule"]);
    assert.ok(tops.every((node) => typeof node.attrs?.blockId === "string"), JSON.stringify(tops.map((node) => node.attrs?.blockId)));
  } finally {
    editor.destroy();
  }
});

test("a block made anew from another keeps its id: Turn into and back, Ctrl+Alt+0 over a list, Markdown shortcuts", () => {
  const topIds = (editor: Editor) => editor.getJSON().content!.map((node) => node.attrs?.blockId ?? null);
  const nestedIds = (editor: Editor) => {
    const found: string[] = [];
    editor.state.doc.descendants((node, _pos, parent) => {
      if (parent !== editor.state.doc && typeof node.attrs.blockId === "string") found.push(node.attrs.blockId);
      return true;
    });
    return found;
  };
  const editor = page(p("Line", { blockId: "line" }), p("Other", { blockId: "other" }));
  try {
    for (const kind of ["bullet-list", "text", "list", "text", "check-list", "text", "quote", "text", "toggle", "text", "h1", "code", "text"] as const) {
      // A list's handle is its item's.
      const at = ["bulletList", "orderedList", "taskList"].includes(editor.state.doc.child(0).type.name) ? 1 : 0;
      assert.ok(turnBlockInto(editor, at, kind), kind);
      assert.deepEqual([kind, topIds(editor)], [kind, ["line", "other"]], `${kind}: the block keeps its id`);
      assert.deepEqual(nestedIds(editor), [], `${kind}: no copy inside`);
    }
    // Ctrl+Alt+0 over lines that are a list's already: they leave it, the first line with the list's id.
    assert.ok(turnBlockInto(editor, 0, "bullet-list"));
    editor.commands.setTextSelection({ from: 3, to: 7 });
    assert.ok(editor.commands.setParagraph());
    assert.deepEqual(topIds(editor), ["line", "other"]);
    // Markdown shortcuts at the start of a line keep its id; Backspace gives the characters back, with it.
    for (const shortcut of ["# ", "> ", "- ", "[] "]) {
      editor.commands.setContent({ type: "doc", content: [p("", { blockId: "line" }), p("Other", { blockId: "other" })] });
      editor.commands.setTextSelection(1);
      type(editor, shortcut);
      assert.deepEqual([shortcut, topIds(editor)], [shortcut, ["line", "other"]]);
      assert.deepEqual(nestedIds(editor), []);
      press(editor, "Backspace");
      assert.deepEqual([shortcut, editor.state.doc.child(0).type.name, editor.state.doc.child(0).attrs.blockId], [shortcut, "paragraph", "line"]);
    }
  } finally {
    editor.destroy();
  }
});

test("a deleted block's id does not pass to the block that takes its place with other words", () => {
  const editor = make(p("Gone words", { blockId: "gone" }), p("Kept", { blockId: "kept" }));
  try {
    const first = editor.state.doc.child(0);
    editor.view.dispatch(editor.state.tr.replaceWith(0, first.nodeSize, editor.schema.nodes.paragraph!.create(null, editor.schema.text("Something else"))));
    assert.notEqual(ids(editor)[0], "gone", "the new line gets an id of its own");
    assert.ok(ids(editor)[0]);
    // An empty line in its place does not take it either.
    editor.commands.setContent({ type: "doc", content: [p("Gone words", { blockId: "gone" }), p("Kept", { blockId: "kept" })] });
    editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.child(0).nodeSize, editor.schema.nodes.paragraph!.create()));
    assert.notEqual(ids(editor)[0], "gone");
  } finally {
    editor.destroy();
  }
});

test("deleted blocks' ids do not pass to an unnamed line below: several lines at once, or a block picked and deleted", () => {
  const two = make(p("One", { blockId: "one" }), p("Two", { blockId: "two" }), p("Alpha beta gamma"));
  try {
    two.view.dispatch(two.state.tr.delete(0, two.state.doc.child(0).nodeSize + two.state.doc.child(1).nodeSize));
    const [left] = ids(two);
    assert.deepEqual(texts(two), ["Alpha beta gamma"]);
    assert.ok(left && left !== "one" && left !== "two", `the line gets an id of its own, not ${left}`);
  } finally {
    two.destroy();
  }
  const picked = make(p("Picked", { blockId: "picked" }), p("Unnamed line"));
  try {
    picked.view.dispatch(picked.state.tr.setSelection(NodeSelection.create(picked.state.doc, 0)));
    picked.commands.deleteSelection();
    const [next] = ids(picked);
    assert.deepEqual(texts(picked), ["Unnamed line"]);
    assert.ok(next && next !== "picked", `the line gets an id of its own, not ${next}`);
  } finally {
    picked.destroy();
  }
});

test("a deleted block's id does not pass to an unnamed line below it, whatever that line says", () => {
  // An unnamed line is one from a page saved before ids, or a phone's that has not been named yet.
  const cases: Array<[string, string]> = [
    ["Yes, ship it", "Yes"],
    ["Budget", "Budget review on Friday"],
    ["", ""],
  ];
  for (const [gone, next] of cases) {
    const editor = make(p(gone, { blockId: "gone" }), p(next), p("Kept", { blockId: "kept" }));
    try {
      editor.view.dispatch(editor.state.tr.delete(0, editor.state.doc.child(0).nodeSize));
      assert.deepEqual(texts(editor), [next, "Kept"], `${JSON.stringify(gone)} deleted`);
      const [id] = ids(editor);
      assert.ok(id && id !== "gone", `${JSON.stringify(gone)} deleted: ${JSON.stringify(next)} gets an id of its own, not ${id}`);
    } finally {
      editor.destroy();
    }
  }
});
