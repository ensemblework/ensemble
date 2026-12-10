import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PageDocument, PageNode } from "./domain.js";
import { blockAttrChanges, blockIdsOf, insertWritingSpaces, isBlockId, newBlockId, normalizeBlocks, sameBlockIds, spaceHeight, withoutEmptyInk, SPACE_MAX, SPACE_MIN, type BlockNode } from "./page-blocks.js";

const p = (text: string, attrs?: Record<string, unknown>): PageNode => ({ type: "paragraph", ...(attrs ? { attrs } : {}), ...(text ? { content: [{ type: "text", text }] } : {}) });
const h = (text: string, attrs?: Record<string, unknown>): PageNode => ({ type: "heading", attrs: { level: 2, ...attrs }, content: [{ type: "text", text }] });
const doc = (...content: PageNode[]): PageDocument => ({ type: "doc", content });
const counter = () => {
  let n = 0;
  return () => `new${++n}`;
};
const ids = (value: PageDocument) => (value.content ?? []).map((node) => (node as PageNode).attrs?.blockId ?? null);

describe("block ids", () => {
  it("makes random ids of twelve letters and digits", () => {
    const made = new Set(Array.from({ length: 500 }, newBlockId));
    assert.equal(made.size, 500);
    for (const id of made) assert.match(id, /^[A-Za-z0-9]{12}$/);
    assert.ok(isBlockId("abc_-9"));
    assert.ok(!isBlockId(""));
    assert.ok(!isBlockId("a b"));
    assert.ok(!isBlockId("x".repeat(65)));
    assert.ok(!isBlockId(42));
  });

  it("gives every top-level block an id and leaves a page that has them alone", () => {
    const input = doc(p("one"), p(""), { type: "horizontalRule" });
    const first = normalizeBlocks(input, { newId: counter() });
    assert.equal(first.changed, true);
    assert.deepEqual(ids(first.doc), ["new1", "new2", "new3"]);
    assert.deepEqual(input.content?.map((node) => (node as PageNode).attrs), [undefined, undefined, undefined], "the input is not changed");
    const again = normalizeBlocks(first.doc, { newId: counter() });
    assert.equal(again.changed, false);
    assert.equal(again.doc, first.doc);
    assert.deepEqual(again.ids, ["new1", "new2", "new3"]);
  });

  it("renames a later duplicate at the top level and drops one below it", () => {
    const input = doc(
      p("first", { blockId: "aaa" }),
      p("second half", { blockId: "aaa" }),
      { type: "bulletList", attrs: { blockId: "list" }, content: [{ type: "listItem", content: [p("kept", { blockId: "inner" }), p("copy", { blockId: "aaa" })] }] },
      p("bad", { blockId: "not an id" }),
    );
    const result = normalizeBlocks(input, { newId: counter() });
    assert.deepEqual(ids(result.doc), ["aaa", "new1", "list", "new2"]);
    const item = (result.doc.content![2] as PageNode).content![0]!;
    assert.equal(item.content![0]!.attrs?.blockId, "inner", "a nested block keeps an id it already has");
    assert.equal(item.content![1]!.attrs?.blockId, undefined, "a nested duplicate loses its id");
    assert.deepEqual(result.ids, ["aaa", "new1", "list", "inner", "new2"]);
  });

  it("never makes an id the document already holds", () => {
    const made = ["dup", "dup", "fresh"];
    const result = normalizeBlocks(doc(p("a", { blockId: "dup" }), p("b")), { newId: () => made.shift()! });
    assert.notEqual(ids(result.doc)[1], "dup");
    assert.ok(isBlockId(ids(result.doc)[1]));
  });

  it("keeps writing spaces to paragraphs with a valid height", () => {
    const result = normalizeBlocks(
      doc(p("", { blockId: "s1", space: 0.4 }), p("", { blockId: "s2", space: 99 }), p("", { blockId: "s3", space: -1 }), h("t", { blockId: "h1", space: 1 }), p("", { blockId: "s4", space: null })),
    );
    const spaces = (result.doc.content as PageNode[]).map((node) => node.attrs?.space);
    assert.deepEqual(spaces, [0.4, SPACE_MAX, undefined, undefined, undefined], "an empty or bad space is not stored");
    assert.equal(spaceHeight(0.001), SPACE_MIN);
    assert.equal(spaceHeight(0.123456), 0.1235);
    assert.equal(spaceHeight("1"), null);
    assert.equal(spaceHeight(Number.NaN), null);
  });
});

describe("carrying ink attributes over to a whole-document write", () => {
  const stored = doc(
    p("Intro", { blockId: "intro" }),
    p("", { blockId: "space1", space: 0.6 }),
    p("", { blockId: "empty" }),
    h("Plan", { blockId: "plan" }),
    p("Old words", { blockId: "words" }),
    { type: "bulletList", attrs: { blockId: "list" }, content: [{ type: "listItem", content: [p("item", { blockId: "wrapped" })] }] },
    p("End", { blockId: "end" }),
  );
  const strip = (value: PageDocument): PageDocument => JSON.parse(JSON.stringify(value, (name, item) => (name === "blockId" || name === "space" ? undefined : item)));

  it("gives an unchanged page written without them its ids and spaces back, nested ones too", () => {
    const result = normalizeBlocks(strip(stored), { previous: stored, newId: counter() });
    assert.deepEqual(result.doc, stored);
  });

  it("pairs blocks in order, so empty paragraphs and spaces keep their own ids", () => {
    const incoming = strip(stored);
    // A new empty paragraph at the top, and the edited paragraph's words changed.
    incoming.content = [p(""), ...incoming.content!];
    (incoming.content![5] as PageNode).content = [{ type: "text", text: "New words" }];
    const result = normalizeBlocks(incoming, { previous: stored, newId: counter() });
    assert.deepEqual(ids(result.doc), ["new1", "intro", "space1", "empty", "plan", "words", "list", "end"]);
    assert.equal((result.doc.content![2] as PageNode).attrs?.space, 0.6);
  });

  it("keeps the id on the half of a split with more of the words, as diffSteps pairs blocks, and on a paragraph turned into a heading", () => {
    const split = (first: string, second: string) => {
      const incoming = strip(stored);
      const words = incoming.content!.findIndex((node) => (node as PageNode).content?.[0]?.text === "Old words");
      incoming.content!.splice(words, 1, p(first), p(second));
      incoming.content![0] = h("Intro");
      return ids(normalizeBlocks(incoming, { previous: stored, newId: counter() }).doc);
    };
    assert.deepEqual(split("Old wor", "ds"), ["intro", "space1", "empty", "plan", "words", "new1", "list", "end"]);
    assert.deepEqual(split("O", "ld words"), ["intro", "space1", "empty", "plan", "new1", "words", "list", "end"]);
  });

  it("does not take an id from a block of another kind, and keeps what the writer set", () => {
    const incoming = strip(stored);
    incoming.content![4] = { type: "codeBlock", content: [{ type: "text", text: "Old words" }] };
    (incoming.content![6] as PageNode).attrs = { blockId: "mine" };
    const space = incoming.content![1] as PageNode;
    space.attrs = { space: null };
    const result = normalizeBlocks(incoming, { previous: stored, newId: counter() });
    assert.deepEqual(ids(result.doc), ["intro", "space1", "empty", "plan", "new1", "list", "mine"]);
    assert.equal((result.doc.content![1] as PageNode).attrs?.space, undefined, "an explicit null removes the space, and is not stored");
  });

  it("lists ids and compares id sets", () => {
    assert.deepEqual(blockIdsOf(stored), ["intro", "space1", "empty", "plan", "words", "list", "wrapped", "end"]);
    assert.deepEqual(blockIdsOf(null), []);
    assert.ok(sameBlockIds(["a", "b"], ["b", "a"]));
    assert.ok(!sameBlockIds(["a", "b"], ["a", "c"]));
    assert.ok(!sameBlockIds(["a", "a"], ["a", "b"]));
  });
});

/** A ProseMirror-like view of page JSON: every block type has `blockId`, paragraphs have `space`. */
function pm(node: PageNode): BlockNode & { size: number } {
  const children = (node.content ?? []).map(pm);
  const leaf = node.type === "text" || node.type === "horizontalRule";
  const attrs: Record<string, unknown> = node.type === "text" || node.type === "listItem" ? {} : { blockId: null, ...(node.type === "paragraph" ? { space: null } : {}), ...node.attrs };
  const size = node.type === "text" ? (node.text ?? "").length : leaf ? 1 : 2 + children.reduce((sum, child) => sum + child.size, 0);
  return {
    attrs,
    type: { name: node.type },
    isLeaf: leaf,
    childCount: children.length,
    size,
    forEach(callback) {
      let offset = 0;
      children.forEach((child, index) => {
        callback(child, offset, index);
        offset += child.size;
      });
    },
  };
}

describe("attribute changes for a ProseMirror document", () => {
  it("matches the JSON normaliser, as positions", () => {
    const input = doc(
      p("one", { blockId: "a1" }),
      p("", { blockId: "dup" }),
      p("text after Enter", { blockId: "dup" }),
      p("copy", { blockId: "a1" }),
      { type: "bulletList", content: [{ type: "listItem", content: [p("x", { blockId: "a1" })] }] },
      p("", { blockId: "sp", space: 50 }),
    );
    const changes = blockAttrChanges(pm({ type: "doc", content: input.content as PageNode[] }), { newId: counter() });
    // Positions: "one" 0..5, "" 5..7, "text after Enter" 7..25, "copy" 25..31, list 31..38 (its paragraph at 33), space 38.
    assert.deepEqual(changes, [
      { pos: 5, attr: "blockId", value: "new1" },
      { pos: 25, attr: "blockId", value: "new2" },
      { pos: 31, attr: "blockId", value: "new3" },
      { pos: 33, attr: "blockId", value: null },
      { pos: 38, attr: "space", value: SPACE_MAX },
    ]);
    const json = normalizeBlocks(input, { newId: counter() });
    assert.deepEqual(ids(json.doc), ["a1", "new1", "dup", "new2", "new3", "sp"], "the same rules on JSON");
    assert.deepEqual(blockAttrChanges(pm({ type: "doc", content: json.doc.content as PageNode[] })), [], "a normalised document needs no change");
  });

  it("keeps the first copy when the empty line comes second, and leaves a schema without the attribute alone", () => {
    const changes = blockAttrChanges(pm({ type: "doc", content: [p("words", { blockId: "x" }), p("", { blockId: "x" })] }), { newId: counter() });
    assert.deepEqual(changes, [{ pos: 7, attr: "blockId", value: "new1" }]);
    const bare: BlockNode = { attrs: {}, type: { name: "doc" }, isLeaf: false, childCount: 1, forEach: (callback) => callback({ attrs: {}, type: { name: "paragraph" }, isLeaf: false, childCount: 0, forEach: () => undefined }, 0, 0) };
    assert.deepEqual(blockAttrChanges(bare), []);
  });
});

describe("pairing inside a changed stretch", () => {
  it("gives an edited paragraph its own id, not the empty writing space before it", () => {
    const stored = doc(p("Goal", { blockId: "goal" }), p("", { blockId: "space", space: 1 }), p("Steps", { blockId: "steps" }));
    const result = normalizeBlocks(doc(p("Goal"), p("Steps, revised")), { previous: stored, newId: counter() });
    assert.deepEqual(ids(result.doc), ["goal", "steps"]);
    const kept = normalizeBlocks(doc(p("Goal"), p(""), p("Steps, revised")), { previous: stored, newId: counter() });
    assert.deepEqual(ids(kept.doc), ["goal", "space", "steps"]);
    assert.equal((kept.doc.content![1] as PageNode).attrs?.space, 1);
  });
});

describe("review of #518", () => {
  it("never moves an id to a block that shares no text with it, unless both are empty", () => {
    const stored = doc(p("Alpha plan", { blockId: "alpha" }), p("", { blockId: "gap" }), p("Shared ending here", { blockId: "end" }));
    const result = normalizeBlocks(doc(p("Something unrelated"), p(""), p("Other words, shared ending here")), { previous: stored, newId: counter() });
    assert.deepEqual(ids(result.doc), ["new1", "gap", "end"]);
  });

  it("keeps one writing space when a space is split in the middle", () => {
    const split = doc(p("Notes", { blockId: "sp", space: 0.5 }), p("below", { blockId: "sp", space: 0.5 }));
    const json = normalizeBlocks(split, { newId: counter() });
    assert.deepEqual((json.doc.content as PageNode[]).map((node) => node.attrs), [{ blockId: "sp", space: 0.5 }, { blockId: "new1" }]);
    const changes = blockAttrChanges(pm({ type: "doc", content: split.content as PageNode[] }), { newId: counter() });
    assert.deepEqual(changes, [{ pos: 7, attr: "blockId", value: "new1" }, { pos: 7, attr: "space", value: null }]);
    // Enter at the start of a space with text: the words keep the id and the room; the empty line above has neither.
    const atStart = normalizeBlocks(doc(p("", { blockId: "sp", space: 0.5 }), p("Notes", { blockId: "sp", space: 0.5 })), { newId: counter() });
    assert.deepEqual((atStart.doc.content as PageNode[]).map((node) => node.attrs), [{ blockId: "new1" }, { blockId: "sp", space: 0.5 }]);
  });

  it("names only the blocks it is asked to, but always renames copies", () => {
    const page = pm({ type: "doc", content: [p("a"), p("b", { blockId: "x" }), p("c", { blockId: "x" }), p("d")] });
    assert.deepEqual(blockAttrChanges(page, { newId: counter(), name: (index) => index === 3 }), [
      { pos: 6, attr: "blockId", value: "new1" },
      { pos: 9, attr: "blockId", value: "new2" },
    ]);
  });

  it("stores no empty ink attributes", () => {
    const stored = withoutEmptyInk(doc(p("a", { blockId: "a", space: null }), { type: "bulletList", attrs: { blockId: "l" }, content: [{ type: "listItem", content: [p("i", { blockId: null, space: null })] }] }));
    assert.deepEqual(stored, doc(p("a", { blockId: "a" }), { type: "bulletList", attrs: { blockId: "l" }, content: [{ type: "listItem", content: [p("i")] }] }));
    const normalized = normalizeBlocks(doc(p("a", { blockId: "a", space: null }), { type: "bulletList", attrs: { blockId: "l" }, content: [{ type: "listItem", content: [p("i", { blockId: null, space: null })] }] }));
    assert.deepEqual(normalized.doc, stored);
  });
});

describe("re-review of #518: carry-over by shared words", () => {
  const edit = (before: string, after: string) => {
    const stored = doc(p("Above", { blockId: "above" }), p(before, { blockId: "it" }), p("Below", { blockId: "below" }));
    return ids(normalizeBlocks(doc(p("Above"), after.startsWith("# ") ? h(after.slice(2)) : p(after), p("Below")), { previous: stored, newId: counter() }).doc)[1];
  };
  it("keeps the id through ordinary edits, even at both ends of a sentence", () => {
    assert.equal(edit("the meeting went well", "The meeting went well."), "it");
    assert.equal(edit("the meeting went well", '"the meeting went well"'), "it");
    assert.equal(edit("notes from the call", "Short notes from the call today"), "it");
    assert.equal(edit("the meetnig went well", "the meeting went well"), "it");
    assert.equal(edit("results by region", "# Results By Region"), "it");
    assert.equal(edit("", "typed into an empty line"), "it");
  });
  it("gives a rewrite a new id", () => {
    assert.equal(edit("the meeting went well", "Budget is due on Friday"), "new1");
    assert.equal(edit("one two three four five", "one two and more besides"), "new1", "fewer than half the stored words kept");
  });
});

describe("round 4 of #518", () => {
  it("takes ids from the live page first, then from the stored copy for blocks the live page changed since", () => {
    const stored = doc(p("Intro line here", { blockId: "a" }), p("Short note", { blockId: "b" }));
    const live = doc(p("Intro line here", { blockId: "a" }), p("Short note, and a long paste of other words entirely about something else", { blockId: "b" }));
    // A writer that drops ids rewrites from the stored copy (block b as it was stored).
    const result = normalizeBlocks(doc(p("Intro line here, edited"), p("Short note")), { previous: [live, stored], newId: counter() });
    assert.deepEqual(ids(result.doc), ["a", "b"]);
  });

  it("pairs an empty stored line with text only one to one, and never an empty space with text", () => {
    const stored = doc(p("Keep", { blockId: "k" }), p("", { blockId: "e1", space: 0.5 }), p("", { blockId: "e2" }), p("End", { blockId: "z" }));
    const rewritten = normalizeBlocks(doc(p("Keep"), p("A rewritten paragraph"), p("Another new one"), p("End")), { previous: stored, newId: counter() });
    assert.deepEqual(ids(rewritten.doc), ["k", "new1", "new2", "z"]);
    // The untouched empty line lines up with its twin, which leaves the typed line one to one with the space:
    // text never takes a space, so it gets an id of its own.
    const typed = normalizeBlocks(doc(p("Keep"), p("Typed into the space"), p(""), p("End")), { previous: stored, newId: counter() });
    assert.deepEqual((typed.doc.content![1] as PageNode).attrs, { blockId: "new1" });
    assert.equal((typed.doc.content![2] as PageNode).attrs?.blockId, "e2");
    const line = normalizeBlocks(doc(p("Keep"), p("Typed into the line"), p("End")), { previous: doc(p("Keep", { blockId: "k" }), p("", { blockId: "e1" }), p("End", { blockId: "z" })), newId: counter() });
    assert.deepEqual((line.doc.content![1] as PageNode).attrs, { blockId: "e1" }, "an ordinary empty line one to one keeps its id");
  });

  it("keeps the id through a typo in a one-word line and through edits in writing without spaces", () => {
    const one = (before: string, after: string) => ids(normalizeBlocks(doc(p("Top"), p(after)), { previous: doc(p("Top", { blockId: "t" }), p(before, { blockId: "it" })), newId: counter() }).doc)[1];
    assert.equal(one("Budget", "Budgte"), "it");
    assert.equal(one("会议进行得很顺利", "会议进行得非常顺利。"), "it");
    assert.equal(one("会议进行得很顺利", "预算周五到期"), "new1");
    assert.equal(one("Budget", "Agenda"), "new1");
  });
});

describe("an empty writing space and text", () => {
  it("never pair, even one to one: the text gets an id of its own and the space's ink is lost, not moved", () => {
    const stored = doc(p("", { blockId: "roomxxxxxxxx", space: 0.5 }));
    const result = normalizeBlocks(doc(p("Typed on an old phone")), { previous: stored, newId: counter() });
    const node = result.doc.content![0] as PageNode;
    assert.notEqual(node.attrs?.blockId, "roomxxxxxxxx");
    assert.equal(node.attrs?.space, undefined);
    // An empty ordinary line still pairs with the one line typed into it.
    const line = normalizeBlocks(doc(p("Typed")), { previous: doc(p("", { blockId: "linexxxxxxxx" })), newId: counter() });
    assert.equal((line.doc.content![0] as PageNode).attrs?.blockId, "linexxxxxxxx");
  });
});

describe("a space is only a top-level paragraph", () => {
  it("clears a space below the top level, on the server and in the editor's rules", () => {
    const nested = doc({ type: "bulletList", attrs: { blockId: "listxxxxxxxx" }, content: [{ type: "listItem", content: [p("", { space: 0.5 })] }] } as PageNode, p("", { blockId: "roomxxxxxxxx", space: 0.5 }));
    const result = normalizeBlocks(nested, { newId: counter() });
    assert.equal(JSON.stringify(result.doc.content![0]).includes("space"), false, "the list's line is no space");
    assert.equal((result.doc.content![1] as PageNode).attrs?.space, 0.5, "the top-level space stays");
    const changes = blockAttrChanges(pm(nested), { newId: counter() });
    assert.deepEqual(changes.filter((change) => change.attr === "space"), [{ pos: 2, attr: "space", value: null }]);
    assert.deepEqual(blockAttrChanges(pm(result.doc)), [], "and then the rules hold");
  });
});

describe("insertWritingSpaces", () => {
  const para = (id: string, text = "x"): PageNode => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
  const doc: PageDocument = {
    type: "doc",
    content: [para("b1"), { type: "bulletList", attrs: { blockId: "l1" }, content: [{ type: "listItem", content: [para("inner")] }] }, para("b2")],
  };
  const ids = (out: PageDocument | null) => out?.content?.map((node) => `${node.attrs?.blockId}${node.attrs?.space ? `:${node.attrs.space}` : ""}`);

  it("adds each space after its block, a chain in order, and a block inside a list after the list", () => {
    const out = insertWritingSpaces(doc, [
      { after: "b1", id: "s1", space: 2 },
      { after: "s1", id: "s2", space: 10 },
      { after: "inner", id: "s3", space: 0.5 },
      { after: "b1", id: "s4", space: 1 },
    ]);
    assert.deepEqual(ids(out), ["b1", "s1:2", "s2:10", "s4:1", "l1", "s3:0.5", "b2"]);
    assert.deepEqual(out!.content![1], { type: "paragraph", attrs: { blockId: "s1", space: 2 } });
    assert.equal(doc.content!.length, 3, "the page given is unchanged");
  });

  it("never changes the page it is given, and adds nothing for no spaces", () => {
    const before = structuredClone(doc);
    insertWritingSpaces(doc, [{ after: "b1", id: "s1", space: 2 }, { after: "inner", id: "s2", space: 1 }]);
    assert.deepEqual(doc, before);
    assert.deepEqual(insertWritingSpaces(doc, []), before);
  });

  it("adds nothing when a block is missing, an id is taken or bad, or a height is not a space's", () => {
    assert.equal(insertWritingSpaces(doc, [{ after: "nope", id: "s1", space: 1 }]), null);
    assert.equal(insertWritingSpaces(doc, [{ after: "b1", id: "b2", space: 1 }]), null);
    assert.equal(insertWritingSpaces(doc, [{ after: "b1", id: "s1", space: 1 }, { after: "b2", id: "s1", space: 1 }]), null);
    assert.equal(insertWritingSpaces(doc, [{ after: "b1", id: "not ok", space: 1 }]), null);
    assert.equal(insertWritingSpaces(doc, [{ after: "b1", id: "s1", space: 0 }]), null);
    // An id only a block inside a list has is taken; a chain may not name a space added after it.
    assert.equal(insertWritingSpaces(doc, [{ after: "b1", id: "inner", space: 1 }]), null);
    assert.equal(insertWritingSpaces(doc, [{ after: "s2", id: "s1", space: 1 }, { after: "b1", id: "s2", space: 1 }]), null);
    // A height past the page schema's bounds is kept within them, as every stored space is.
    assert.deepEqual(ids(insertWritingSpaces(doc, [{ after: "b2", id: "s1", space: 30 }])), ["b1", "l1", "b2", "s1:10"]);
  });
});
