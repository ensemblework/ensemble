import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Step } from "@tiptap/pm/transform";
import { Plugin } from "@tiptap/pm/state";
import { collab, getVersion, receiveTransaction, sendableSteps } from "@tiptap/pm/collab";
import { closeHistory, redoDepth, undoDepth } from "@tiptap/pm/history";
import { BlockIds } from "./block-ids";
import { SoftHistory, SoftHistoryInput, dropEvent } from "./soft-history";

/** Two editors on one page with a network-free server: `sync` sends what is unconfirmed, then takes the rest. */
function pair(withSoftHistory: boolean) {
  const steps: unknown[] = [];
  const ids: string[] = [];
  const content = { type: "doc", content: Array.from({ length: 6 }, (_, i) => ({ type: "paragraph", attrs: { blockId: `line${i}aaaaaaa` }, content: [{ type: "text", text: `Line ${i}` }] })) };
  const make = (id: string) =>
    new Editor({ extensions: [StarterKit, BlockIds, ...(withSoftHistory ? [SoftHistory, SoftHistoryInput] : []), Extension.create({ name: `collab${id}`, addProseMirrorPlugins: () => [collab({ version: 0, clientID: id })] })], content });
  const editors = { A: make("A"), B: make("B") };
  const sync = (editor: Editor) => {
    const send = sendableSteps(editor.state);
    if (send && send.version === steps.length) for (const step of send.steps) (steps.push(step.toJSON()), ids.push(String(send.clientID)));
    const version = getVersion(editor.state);
    if (version < steps.length) editor.view.dispatch(receiveTransaction(editor.state, steps.slice(version).map((json) => Step.fromJSON(editor.schema, json)), ids.slice(version), { mapSelectionBackward: true }));
  };
  const press = (editor: Editor, key: string) => editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key, cancelable: true })));
  const lineStart = (editor: Editor, n: number) => {
    let pos = 0;
    for (let i = 0; i < n; i += 1) pos += editor.state.doc.child(i).nodeSize;
    return pos + 1;
  };
  /** One operation, each its own undo event. */
  const run = (op: string) => {
    const [name, what, arg] = op.split(" ") as ["A" | "B", string, string | undefined];
    const editor = editors[name];
    const n = Number(arg ?? 0);
    if (what === "enter@start") (editor.commands.setTextSelection(lineStart(editor, n)), press(editor, "Enter"));
    else if (what === "enter@end") (editor.commands.setTextSelection(lineStart(editor, n) + editor.state.doc.child(n).content.size), press(editor, "Enter"));
    else if (what === "backspace") (editor.commands.setTextSelection(lineStart(editor, n)), press(editor, "Backspace"));
    else if (what === "undo") editor.commands.undo();
    else if (what === "redo") return editor.commands.redo();
    else sync(editor);
    editor.view.dispatch(closeHistory(editor.state.tr));
    return true;
  };
  return { editors, run, sync, destroy: () => (editors.A.destroy(), editors.B.destroy()) };
}

// Found by a two-editor fuzz and cut down: prosemirror-history pairs B's Redo item with the wrong rebased step,
// and with renames in the history that step is an attribute step on a text node.
const SEQUENCE = ["B enter@start 2", "A enter@start 4", "B undo", "B backspace 2", "B enter@end 1", "A sync", "B undo", "B sync"];

test("Redo after collaboration that ProseMirror's history cannot apply does nothing, and the next one goes on", () => {
  const plain = pair(false);
  try {
    for (const op of SEQUENCE) plain.run(op);
    assert.throws(() => plain.run("B redo"), /can't construct text nodes/, "without it, Redo throws");
  } finally {
    plain.destroy();
  }
  const soft = pair(true);
  try {
    for (const op of SEQUENCE) soft.run(op);
    const b = soft.editors.B;
    const before = b.getJSON();
    const depth = redoDepth(b.state);
    assert.ok(depth >= 1);
    assert.doesNotThrow(() => soft.run("B redo"));
    assert.deepEqual(b.getJSON(), before, "the page is as it was");
    assert.equal(redoDepth(b.state), depth - 1, "the stale event is gone");
    // Undo, Redo and syncing go on as usual, and the two editors agree.
    for (let n = 0; n < 4 && undoDepth(b.state); n += 1) soft.run("B undo");
    while (redoDepth(b.state)) soft.run("B redo");
    for (let round = 0; round < 3; round += 1) (soft.sync(soft.editors.A), soft.sync(b));
    assert.deepEqual(soft.editors.A.getJSON(), b.getJSON());
  } finally {
    soft.destroy();
  }
});

test("the browser's own Undo (Edit menu, an iPad keyboard's Undo key) goes the soft way too", () => {
  const soft = pair(true);
  try {
    for (const op of SEQUENCE) soft.run(op);
    const b = soft.editors.B;
    const before = b.getJSON();
    // B's Redo is the stale one; the browser asks for it with beforeinput historyRedo.
    let prevented = false;
    const event = { inputType: "historyRedo", preventDefault: () => (prevented = true) } as unknown as InputEvent;
    const handled = b.view.someProp("handleDOMEvents", (handlers) => handlers.beforeinput?.(b.view, event));
    assert.ok(handled && prevented, "taken, not left to the history plugin");
    assert.deepEqual(b.getJSON(), before, "the page is as it was");
  } finally {
    soft.destroy();
  }
});

test("a dropped event keeps its change mapped with collaboration; without it the event goes with its maps", () => {
  // historyPreserveItems: what prosemirror-collab sets, and the page editor always has.
  const Preserve = Extension.create({ name: "preserve", addProseMirrorPlugins: () => [new Plugin({ historyPreserveItems: true } as never)] });
  for (const collaborating of [true, false]) {
    const editor = new Editor({ extensions: [StarterKit, BlockIds, SoftHistory, ...(collaborating ? [Preserve] : [])], content: { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "lineaaaaaaaa" }, content: [{ type: "text", text: "ab" }] }] } });
    try {
      editor.commands.setTextSelection(3);
      editor.commands.insertContent("X");
      editor.view.dispatch(closeHistory(editor.state.tr));
      editor.commands.setTextSelection(1);
      editor.commands.insertContent("Y");
      editor.view.dispatch(dropEvent(editor.state, false)!);
      assert.equal(editor.state.doc.textContent, "YabX", "dropping changes nothing on the page");
      assert.equal(undoDepth(editor.state), 1);
      if (collaborating) {
        // Y stays in the page, so Undo takes X out where it now is.
        assert.ok(editor.commands.undo());
        assert.equal(editor.state.doc.textContent, "Yab");
      }
    } finally {
      editor.destroy();
    }
  }
});
