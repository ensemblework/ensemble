import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TextAnchor } from "@ensemble/drawing";
import { blockText, findQuote, textAnchorFor, textPlace, wordsNear, type PageBlock } from "./anchors";

/*
 * jsdom has no layout. A stub one: each block is a line 20px tall at its `data-y`, and each character is
 * 10px wide. A block marked `data-shut` has no layout, as a closed toggle's body.
 */
Object.defineProperty(globalThis, "NodeFilter", { configurable: true, value: window.NodeFilter });
const LINE = 20;
const CHAR = 10;
function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}
function offsetIn(block: Element, node: Node, offset: number): number {
  let at = 0;
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (text === node) return at + offset;
    at += (text as Text).data.length;
  }
  return at;
}
const blockOf = (node: Node) => (node.nodeType === 1 ? (node as Element) : node.parentElement)!.closest("[data-y]")!;
Object.defineProperty(window.Range.prototype, "getClientRects", {
  configurable: true,
  value(this: Range) {
    const block = blockOf(this.startContainer);
    if (block.hasAttribute("data-shut")) return [];
    const start = offsetIn(block, this.startContainer, this.startOffset);
    const end = offsetIn(block, this.endContainer, this.endOffset);
    return [rect(start * CHAR, Number(block.getAttribute("data-y")), (end - start) * CHAR, LINE)];
  },
});
Object.defineProperty(window.Element.prototype, "getClientRects", {
  configurable: true,
  value(this: Element) {
    const block = this.closest("[data-y]");
    if (!block || block.hasAttribute("data-shut")) return [];
    return [rect(0, Number(block.getAttribute("data-y")), 600, LINE)];
  },
});
const origin = rect(0, 0, 600, 1000);

function page(...rows: Array<{ id: string; text: string; html?: string; shut?: boolean }>): PageBlock[] {
  document.body.innerHTML = "";
  return rows.map((row, index) => {
    const dom = document.createElement("p");
    dom.setAttribute("data-y", String(index * 30));
    if (row.shut) dom.setAttribute("data-shut", "");
    if (row.html) dom.innerHTML = row.html;
    else dom.textContent = row.text;
    document.body.append(dom);
    const node = { nodeSize: row.text.length + 2, isTextblock: true, textContent: row.text } as unknown as PageBlock["node"];
    return { id: row.id, pos: index * 100, node, dom, index };
  });
}
const anchor = (fields: Partial<TextAnchor>): TextAnchor => ({ kind: "text", block: "a", quote: "world", prefix: "Hello ", suffix: " again", start: 6, end: 11, lines: 1, w: 50, h: LINE, ...fields });

describe("finding a mark's words again", () => {
  it("prefers the words at their offsets, then after their prefix, before their suffix, then the nearest", () => {
    assert.equal(findQuote("Hello world again", anchor({})), 6);
    assert.equal(findQuote("Oh. Hello world again", anchor({})), 10, "after the prefix");
    assert.equal(findQuote("world, world again", anchor({ prefix: "" })), 7, "before the suffix");
    assert.equal(findQuote("a world b world", anchor({ prefix: "", suffix: "", start: 12 })), 10, "the nearest to where it was");
    assert.equal(findQuote("nothing here", anchor({})), -1);
    assert.equal(findQuote("x", anchor({ quote: "" })), -1);
  });

  it("reads a block's text with mentions and without the editor's widgets", () => {
    const [block] = page({ id: "a", text: "", html: 'Ask <a class="mention" contenteditable="false">@Mira</a> now<button contenteditable="false">Copy</button>' });
    assert.equal(blockText(block!.dom).text, "Ask @Mira now");
  });
});

describe("where a mark is now", () => {
  it("is the words' box in its block, or the first line's when they span other lines", () => {
    const blocks = page({ id: "a", text: "Hello world again" }, { id: "b", text: "Next" });
    assert.deepEqual(textPlace(blocks, anchor({}), null, origin), { frame: { x: 60, y: 0, w: 50, h: LINE }, moved: undefined });
  });

  it("follows the words into the next block after a split, and says so to re-anchor", () => {
    const blocks = page({ id: "a", text: "Hello " }, { id: "c", text: "world again" });
    const place = textPlace(blocks, anchor({}), null, origin);
    assert.deepEqual(place.moved, { block: "c", start: 0, end: 5 });
    assert.deepEqual(place.frame, { x: 0, y: 30, w: 50, h: LINE });
  });

  it("finds words whose block was joined into the one above by where the mark last was", () => {
    const blocks = page({ id: "a", text: "Before" }, { id: "x", text: "Text then Hello world again" });
    const place = textPlace(blocks, anchor({ block: "gone", start: 0 }), { y: 35 }, origin);
    assert.equal(place.moved?.block, "x");
    assert.equal(textPlace(blocks, anchor({ block: "gone" }), null, origin).frame, null, "without a last place it is lost");
  });

  it("is hidden while its words are shut in a closed toggle, and lost when they are gone", () => {
    assert.equal(textPlace(page({ id: "a", text: "Hello world again", shut: true }), anchor({}), null, origin).frame, "hidden");
    assert.equal(textPlace(page({ id: "a", text: "Hello there" }), anchor({}), null, origin).frame, null);
  });
});

describe("a new mark", () => {
  it("anchors to the words it covers in the first word's block, with context to find them again", () => {
    const blocks = page({ id: "a", text: "The quick brown fox jumps" }, { id: "b", text: "Far away" });
    const words = wordsNear(blocks, origin, { minY: 0, maxY: 20 });
    assert.deepEqual(words.map((word) => word.block), ["a", "a", "a", "a", "a", "b", "b"]);
    const verdict = { kind: "mark" as const, shape: "loop" as const, words: [1, 2] };
    const made = textAnchorFor(words, verdict, blocks);
    assert.deepEqual(made, { kind: "text", block: "a", quote: "quick brown", prefix: "The ", suffix: " fox jumps", start: 4, end: 15, lines: 1, w: 110, h: LINE });
    assert.equal(wordsNear(blocks, origin, { minY: 500, maxY: 520 }).length, 0, "blocks far from the stroke are not measured");
  });

  it("names a block of a page saved before ids by its place, for the host to name when a mark needs it", () => {
    const blocks = page({ id: "a", text: "Named" }, { id: "", text: "Not yet named" }).map((block) => (block.id ? block : { ...block, id: null }));
    const words = wordsNear(blocks, origin, { minY: 0, maxY: 60 });
    assert.deepEqual([...new Set(words.map((word) => word.block))], ["a", "#1"]);
    const made = textAnchorFor(words, { kind: "mark", shape: "loop", words: [2] }, blocks);
    assert.equal(made?.block, "#1");
    assert.equal(made?.quote, "yet");
  });
});
