import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TextAnchor } from "@ensemble/drawing";
import { blockText, findLine, findQuote, lineAt, linesOf, textAnchorFor, textPlace, wordsNear, type PageBlock } from "./anchors";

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
    const top = Number(block.getAttribute("data-y"));
    // A block with `data-wrap` breaks its lines every that many characters.
    const wrap = Number(block.getAttribute("data-wrap") ?? 0);
    if (!wrap) return [rect(start * CHAR, top, (end - start) * CHAR, LINE)];
    const rects: DOMRect[] = [];
    for (let from = start; from < end; from = (Math.floor(from / wrap) + 1) * wrap) {
      const to = Math.min(end, (Math.floor(from / wrap) + 1) * wrap);
      rects.push(rect((from % wrap) * CHAR, top + Math.floor(from / wrap) * LINE, (to - from) * CHAR, LINE));
    }
    return rects;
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

function page(...rows: Array<{ id: string; text: string; html?: string; shut?: boolean; wrap?: number }>): PageBlock[] {
  document.body.innerHTML = "";
  return rows.map((row, index) => {
    const dom = document.createElement("p");
    dom.setAttribute("data-y", String(index * 30));
    if (row.shut) dom.setAttribute("data-shut", "");
    if (row.wrap) dom.setAttribute("data-wrap", String(row.wrap));
    if (row.html) dom.innerHTML = row.html;
    else dom.textContent = row.text;
    document.body.append(dom);
    const node = { nodeSize: row.text.length + 2, isTextblock: true, textContent: row.text } as unknown as PageBlock["node"];
    return { id: row.id, pos: index * 100, node, dom, index };
  });
}
const anchor = (fields: Partial<TextAnchor>): TextAnchor => ({ kind: "text", block: "a", quote: "world", prefix: "Hello ", suffix: " again", start: 6, end: 11, lines: 1, w: 50, h: LINE, ...fields });

describe("finding a mark's words again", () => {
  it("prefers the words with both sides of their context, then one side, then the nearest bare words", () => {
    assert.equal(findQuote("Hello world again", anchor({})), 6);
    assert.equal(findQuote("Oh. Hello world again", anchor({})), 10, "after the prefix");
    assert.equal(findQuote("world, world again", anchor({ prefix: "" })), 7, "before the suffix");
    assert.equal(findQuote("a world b world", anchor({ prefix: "", suffix: "", start: 12 })), 10, "the nearest to where it was");
    assert.equal(findQuote("a world b", anchor({}), false), -1, "bare words only when asked for");
    assert.equal(findQuote("nothing here", anchor({})), -1);
    assert.equal(findQuote("x", anchor({ quote: "" })), -1);
  });

  it("reads a block's text with mentions and without the editor's widgets", () => {
    const [block] = page({ id: "a", text: "", html: 'Ask <a class="mention" contenteditable="false">@Mira</a> now<button contenteditable="false">Copy</button>' });
    assert.equal(blockText(block!.dom).text, "Ask @Mira now");
  });
});

describe("where a mark is now", () => {
  it("is the words' box in its block, or one box per line when they span other lines than when drawn", () => {
    const blocks = page({ id: "a", text: "Hello world again" }, { id: "b", text: "Next" });
    assert.deepEqual(textPlace(blocks, anchor({}), null, origin), { frame: { x: 60, y: 0, w: 50, h: LINE }, moved: undefined });
    // "world again", drawn on one line, now wraps after "world ": the mark is drawn on each line.
    const wrapped = page({ id: "a", text: "Hello world again", wrap: 12 });
    const two = anchor({ quote: "world again", suffix: "", start: 6, end: 17, w: 110 });
    assert.deepEqual(textPlace(wrapped, two, null, origin).frame, [{ x: 60, y: 0, w: 60, h: LINE }, { x: 0, y: LINE, w: 50, h: LINE }]);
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

  it("waits hidden in a closed toggle rather than taking the same word in the paragraph below", () => {
    const [toggle, below] = page({ id: "t", text: "Notes" }, { id: "b", text: "Say world now" });
    const body = document.createElement("p");
    body.setAttribute("data-y", "0");
    body.setAttribute("data-shut", "");
    body.textContent = "Hello world again";
    toggle!.dom.append(body);
    const inside: PageBlock = { id: "a", pos: 1, node: { nodeSize: 19, isTextblock: true, textContent: body.textContent } as unknown as PageBlock["node"], dom: body, index: -1 };
    assert.deepEqual(textPlace([toggle!, inside, below!], anchor({}), null, origin), { frame: "hidden" });
  });

  it("is lost when its words were edited away, not moved to the same word in the block beside it", () => {
    const blocks = page({ id: "a", text: "Hello again" }, { id: "b", text: "The world is round" });
    assert.deepEqual(textPlace(blocks, anchor({}), null, origin), { frame: null });
  });

  it("follows a split to the right one of a word repeated in the new block", () => {
    // "Look, the cat sat on the cat" with its second "the" marked, then Enter after "Look, ".
    const blocks = page({ id: "a", text: "Look, " }, { id: "c", text: "the cat sat on the cat" });
    const place = textPlace(blocks, anchor({ quote: "the", prefix: "Look, the cat sat on ", suffix: " cat", start: 21, end: 24, w: 30 }), null, origin);
    assert.deepEqual(place.moved, { block: "c", start: 15, end: 18 });
    assert.deepEqual(place.frame, { x: 150, y: 30, w: 30, h: LINE });
  });

  it("follows a split to the copy of a repeated word with its context, though a copy stays in its own block", () => {
    // "I went to the store and the park." with its second "the" marked, then Enter before "and".
    const marked = anchor({ quote: "the", prefix: "I went to the store and ", suffix: " park.", start: 24, end: 27, w: 30 });
    const store = textPlace(page({ id: "a", text: "I went to the store " }, { id: "c", text: "and the park." }), marked, null, origin);
    assert.deepEqual(store.moved, { block: "c", start: 4, end: 7 });
    assert.deepEqual(store.frame, { x: 40, y: 30, w: 30, h: LINE });
    // "Feed the cat and the dog", the same.
    const feed = anchor({ quote: "the", prefix: "Feed the cat and ", suffix: " dog", start: 17, end: 20, w: 30 });
    assert.deepEqual(textPlace(page({ id: "a", text: "Feed the cat " }, { id: "c", text: "and the dog" }), feed, null, origin).moved, { block: "c", start: 4, end: 7 });
    // With no context anywhere else, its own block's bare copy still holds it.
    assert.deepEqual(textPlace(page({ id: "a", text: "Feed the cat " }, { id: "c", text: "and then" }), feed, null, origin), { frame: { x: 50, y: 0, w: 30, h: LINE }, moved: undefined });
  });

  it("stays in its own line while its words there keep some context, though a copy of the line nearby keeps more", () => {
    // "Ship the beta, Friday" with "beta" marked, a copy of the line below, then the original's end edited.
    const beta = anchor({ quote: "beta", prefix: "Ship the ", suffix: ", Friday", start: 9, end: 13, w: 40 });
    const place = textPlace(page({ id: "a", text: "Ship the beta, Monday" }, { id: "b", text: "Ship the beta, Friday" }), beta, null, origin);
    assert.deepEqual(place, { frame: { x: 90, y: 0, w: 40, h: LINE }, moved: undefined });
    // Its words bare in its own line: the copy with context wins (a split leaves a bare copy behind).
    const bare = textPlace(page({ id: "a", text: "Our beta" }, { id: "b", text: "Ship the beta, Friday" }), beta, null, origin);
    assert.deepEqual(bare.moved, { block: "b", start: 9, end: 13 });
  });

  it("does not hop to the start or end of the next line when its words, which began or ended their block, are edited away", () => {
    // "Budget review" edited to "Cost review", with "Budget is tight" below.
    const budget = anchor({ quote: "Budget", prefix: "", suffix: " review", start: 0, end: 6, w: 60 });
    assert.deepEqual(textPlace(page({ id: "a", text: "Cost review" }, { id: "b", text: "Budget is tight" }), budget, null, origin), { frame: null });
    // "Ship on Friday" edited to "Ship on Monday", with "Review is Friday" below.
    const friday = anchor({ quote: "Friday", prefix: "Ship on ", suffix: "", start: 8, end: 14, w: 60 });
    assert.deepEqual(textPlace(page({ id: "a", text: "Ship on Monday" }, { id: "b", text: "Review is Friday" }), friday, null, origin), { frame: null });
    // A line "Risks" deleted, with "Risks for the launch" where it was.
    const risks = anchor({ block: "gone", quote: "Risks", prefix: "", suffix: "", start: 0, end: 5, w: 50 });
    assert.deepEqual(textPlace(page({ id: "a", text: "Plan" }, { id: "x", text: "Risks for the launch" }), risks, { y: 35 }, origin), { frame: null });
    // In its own block an empty side still agrees at the block's edge.
    assert.deepEqual(textPlace(page({ id: "a", text: "Budget review now" }), budget, null, origin).frame, { x: 0, y: 0, w: 60, h: LINE });
  });

  it("is not taken in by its word inside a word typed before it", () => {
    // "Read the book" with "the" marked, then "then " typed before "the": a "the" is still at the old offset.
    const midway = textPlace(page({ id: "a", text: "Read then the book" }), anchor({ quote: "the", prefix: "Read ", suffix: " book", start: 5, end: 8, w: 30 }), null, origin);
    assert.deepEqual(midway, { frame: { x: 100, y: 0, w: 30, h: LINE }, moved: undefined });
    // The same at the start of a block, where the empty prefix agrees with the "the" in "then".
    const first = textPlace(page({ id: "a", text: "then the book" }), anchor({ quote: "the", prefix: "", suffix: " book", start: 0, end: 3, w: 30 }), null, origin);
    assert.deepEqual(first, { frame: { x: 50, y: 0, w: 30, h: LINE }, moved: undefined });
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

describe("ink beside a line inside a block", () => {
  /** A list block, each item a line 20 px tall. */
  function list(...items: string[]): HTMLElement {
    document.body.innerHTML = "";
    const ul = document.createElement("ul");
    ul.setAttribute("data-y", "0");
    items.forEach((text, index) => {
      const li = document.createElement("li");
      const p = document.createElement("p");
      p.setAttribute("data-y", String(index * LINE));
      p.textContent = text;
      li.append(p);
      ul.append(li);
    });
    document.body.append(ul);
    return ul;
  }

  it("lists a block's lines with where each starts in its text; a block of one line has none", () => {
    const lines = linesOf(list("Send the invites", "Book the venue", "Order food"));
    assert.deepEqual(lines.map((line) => [line.text, line.start]), [["Send the invites", 0], ["Book the venue", 16], ["Order food", 30]]);
    assert.deepEqual(linesOf(page({ id: "a", text: "One paragraph" })[0]!.dom), []);
    assert.deepEqual(linesOf(list("Only item")), [], "one line: the ink hangs on the block");
  });

  it("keeps the line nearest a stroke, with the words around it", () => {
    assert.deepEqual(lineAt(list("Send the invites", "Book the venue", "Order food"), 25, origin), { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16 });
  });

  it("finds the line again after lines above it come and go, and only that line", () => {
    const kept = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16 };
    const moved = findLine(list("Draft the agenda", "Send the invites", "Book the venue", "Order food"), kept);
    assert.equal(moved?.dom.textContent, "Book the venue");
    assert.equal(moved?.start, 32);
    // Its words edited: no line is it, and the ink stays at the block's top-left.
    assert.equal(findLine(list("Send the invites", "Book a bigger venue", "Order food"), kept), null);
    // Part of a longer line is not the line.
    assert.equal(findLine(list("Send the invites", "Book the venue and the band", "Order food"), kept), null);
  });

  it("does not move onto another line with the same words unless its context says which", () => {
    const yes = { quote: "Yes", prefix: "Ship it?", suffix: "Next week", start: 8 };
    const both = list("Ship it?", "Yes", "Next week", "Maybe?", "Yes");
    assert.equal(findLine(both, yes)?.start, 8, "the copy with its context");
    // Its own line deleted: the other "Yes" has none of its context, so the ink stays at the block's top-left.
    assert.equal(findLine(list("Ship it?", "Next week", "Maybe?", "Yes", "Later", "Yes"), yes), null);
    // Even the only other line with those words, with none of its context, is another line.
    assert.equal(findLine(list("Maybe?", "Yes", "Done"), yes), null);
    // One side of its context is enough: a line added below it.
    assert.equal(findLine(list("Ship it?", "Yes", "Add a date"), yes)?.start, 8);
  });
});
