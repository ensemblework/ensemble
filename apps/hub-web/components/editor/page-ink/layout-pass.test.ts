import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Transaction } from "@tiptap/pm/state";
import { LayoutPasses, touched } from "./layout-pass";

/** Two paragraphs, as top-level blocks with their positions now. */
function page() {
  const editor = new Editor({ extensions: [StarterKit], content: "<p>Ship the beans on Friday.</p><p>Hiring stays flat.</p>" });
  const transactions: Transaction[] = [];
  editor.on("transaction", ({ transaction }) => transactions.push(transaction));
  const blocks = () => {
    const list: Array<{ pos: number; node: { nodeSize: number } }> = [];
    editor.state.doc.forEach((node, pos) => list.push({ pos, node }));
    return list;
  };
  return { editor, transactions, blocks };
}
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

test("an edit, then a stroke ending in the same frame, then the frame's pass: the edited block's marks are looked for again", async () => {
  const { editor, transactions, blocks } = page();
  try {
    const passes = new LayoutPasses((dirty) => ({ dirty }));
    passes.take();
    await nextTask();

    // A line edit: words typed at the start of the second paragraph.
    editor.commands.insertContentAt(blocks()[1]!.pos + 1, "Note: ");
    passes.note(transactions.at(-1)!);
    // In the same frame a stroke ends: anchoring it places one element in a pass of its own.
    const stroke = passes.read()!;
    assert.equal(touched(stroke.dirty, blocks()[1]!), true, "the stroke's pass sees the edit");
    await nextTask();

    // The frame's pass still has the edit: marks in that paragraph are found again, not moved with its box.
    const frame = passes.take()!;
    assert.equal(touched(frame.dirty, blocks()[1]!), true);
    assert.equal(touched(frame.dirty, blocks()[0]!), false, "the other paragraph's marks move with it");
    await nextTask();
    assert.equal(touched(passes.take()!.dirty, blocks()[1]!), false, "and the next frame starts afresh");
  } finally {
    editor.destroy();
  }
});

test("passes are shared within a task, and the frame's own pass replaces one that only read", async () => {
  const passes = new LayoutPasses((dirty) => ({ dirty, made: Symbol("pass") }));
  const first = passes.read();
  assert.equal(passes.read(), first, "one pass per task");
  const own = passes.take();
  assert.notEqual(own, first, "the frame's pass takes what changed even after a read in the same task");
  assert.equal(passes.read(), own);
  assert.equal(passes.take(), own);
  await nextTask();
  assert.notEqual(passes.read(), own, "a new task, a new pass");
});

test("a resize or an attribute step touches every block", async () => {
  const editor = new Editor({ extensions: [StarterKit], content: "<h2>Plan</h2><p>Hiring stays flat.</p>" });
  const transactions: Transaction[] = [];
  editor.on("transaction", ({ transaction }) => transactions.push(transaction));
  try {
    const passes = new LayoutPasses((dirty) => ({ dirty }));
    passes.take();
    await nextTask();
    // Turning the heading into another level maps nothing.
    editor.view.dispatch(editor.state.tr.setNodeAttribute(0, "level", 3));
    passes.note(transactions.at(-1)!);
    assert.equal(passes.peek().full, true);
    await nextTask();
    passes.take();
    await nextTask();
    passes.noteResize();
    assert.equal(touched(passes.take()!.dirty, { pos: 9, node: { nodeSize: 20 } }), true);
  } finally {
    editor.destroy();
  }
});
