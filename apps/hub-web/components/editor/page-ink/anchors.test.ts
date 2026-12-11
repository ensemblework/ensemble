import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isStorableString, type TextAnchor } from "@ensemble/drawing";
import { blockText, describeLine, findLine, findQuote, lineAt, lineBoxes, linesOf, sharedLine, textAnchorFor, textPlace, wordsNear, type PageBlock } from "./anchors";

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
    const made = textAnchorFor(words, [1, 2], blocks, origin);
    assert.deepEqual(made, { kind: "text", block: "a", quote: "quick brown", prefix: "The ", suffix: " fox jumps", start: 4, end: 15, lines: 1, w: 110, h: LINE });
    assert.equal(wordsNear(blocks, origin, { minY: 500, maxY: 520 }).length, 0, "blocks far from the stroke are not measured");
  });

  it("names a block of a page saved before ids by its place, for the host to name when a mark needs it", () => {
    const blocks = page({ id: "a", text: "Named" }, { id: "", text: "Not yet named" }).map((block) => (block.id ? block : { ...block, id: null }));
    const words = wordsNear(blocks, origin, { minY: 0, maxY: 60 });
    assert.deepEqual([...new Set(words.map((word) => word.block))], ["a", "#1"]);
    const made = textAnchorFor(words, [2], blocks, origin);
    assert.equal(made?.block, "#1");
    assert.equal(made?.quote, "yet");
  });

  it("counts the lines its words take as their range does, so a word broken across lines gets no second mark", () => {
    // "Spreadsheet" breaks after "Spread" at this width: two lines when drawn, one mark over both.
    const blocks = page({ id: "a", text: "Spreadsheet", wrap: 6 });
    const made = textAnchorFor(wordsNear(blocks, origin, { minY: 0, maxY: 40 }), [0], blocks, origin)!;
    assert.deepEqual([made.lines, made.w, made.h], [2, 60, 2 * LINE]);
    assert.deepEqual(textPlace(blocks, made, null, origin).frame, { x: 0, y: 0, w: 60, h: 2 * LINE });
    // A copy of a wrapped mark moved by the person: anchored to the words' first line, drawn again on the next.
    const perLine = textAnchorFor(wordsNear(blocks, origin, { minY: 0, maxY: 40 }), [0], blocks, origin, { perLine: true })!;
    assert.deepEqual([perLine.lines, perLine.w, perLine.h], [1, 60, LINE]);
    assert.equal((textPlace(blocks, perLine, null, origin).frame as unknown[]).length, 2);
  });

  it("cuts its words and their context on whole characters", () => {
    // The 32 units before "Book" begin with the second half of the party popper.
    const blocks = page({ id: "a", text: `\u{1F389}${"y".repeat(30)} Book` });
    const words = wordsNear(blocks, origin, { minY: 0, maxY: 20 });
    const made = textAnchorFor(words, [words.length - 1], blocks, origin)!;
    assert.equal(made.quote, "Book");
    assert.ok(isStorableString(made.prefix!), "no half character");
    assert.equal(made.prefix, `${"y".repeat(30)} `);
  });
});

describe("a range's lines", () => {
  const range = (...rects: DOMRect[]) => ({ getClientRects: () => rects }) as unknown as Range;

  it("keeps a tall inline item on its line rather than making a line of its own", () => {
    // A line of text with an inline picture three lines tall: the text after it is still on its line.
    assert.deepEqual(lineBoxes(range(rect(0, 0, 100, LINE), rect(100, 0, 40, 3 * LINE), rect(140, 0, 60, LINE)), origin), [{ x: 0, y: 0, w: 200, h: 3 * LINE }]);
    // Two real lines stay two.
    assert.equal(lineBoxes(range(rect(0, 0, 100, LINE), rect(0, LINE + 4, 80, LINE)), origin).length, 2);
  });

  it("orders right-to-left text's lines top to bottom, each line its runs' union", () => {
    const rtl = range(rect(300, 0, 100, LINE), rect(450, LINE, 150, LINE), rect(120, 0, 120, LINE), rect(380, LINE, 60, LINE));
    assert.deepEqual(lineBoxes(rtl, origin), [{ x: 120, y: 0, w: 280, h: LINE }, { x: 380, y: LINE, w: 220, h: LINE }]);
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
  const found = (block: HTMLElement, line: Parameters<typeof findLine>[1]) => {
    const lines = linesOf(block);
    return lines[findLine(lines, line)] ?? null;
  };

  it("lists a block's lines with where each starts in its text; a line is kept only in a block of more than one", () => {
    const lines = linesOf(list("Send the invites", "Book the venue", "Order food"));
    assert.deepEqual(lines.map((line) => [line.text, line.start]), [["Send the invites", 0], ["Book the venue", 16], ["Order food", 30]]);
    assert.deepEqual(linesOf(page({ id: "a", text: "One paragraph" })[0]!.dom).map((line) => line.text), ["One paragraph"]);
    assert.equal(lineAt(list("Only item"), 5, origin), null, "one line: the ink hangs on the block");
    // But the last line left in a list is still found: a note beside it keeps following it.
    const kept = lineAt(list("Send the invites", "Book the venue"), 2, origin)!;
    assert.equal(found(list("Send the invites"), kept)?.dom.textContent, "Send the invites");
  });

  it("keeps the line nearest a stroke: its words, the lines beside it, and how far below the block's top it is", () => {
    assert.deepEqual(lineAt(list("Send the invites", "Book the venue", "Order food"), 25, origin), { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: LINE });
    // The first and last lines have no line on one side.
    assert.deepEqual(lineAt(list("Send the invites", "Book the venue"), 2, origin), { quote: "Send the invites", prefix: "", suffix: "Book the venue", start: 0, dy: 0 });
    // A long line beside it is cut to its end, on whole characters.
    const long = `\u{1F389}${"x".repeat(31)}`;
    const kept = describeLine(linesOf(list(long, "Book the venue", "Order food")), 1, 0)!;
    assert.equal(kept.prefix, "x".repeat(31));
    assert.ok(isStorableString(kept.prefix!));
  });

  it("finds the line again after lines above it come and go, and only that line", () => {
    const kept = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: LINE };
    const moved = found(list("Draft the agenda", "Send the invites", "Book the venue", "Order food"), kept);
    assert.equal(moved?.dom.textContent, "Book the venue");
    assert.equal(moved?.start, 32);
    // Part of a longer line, with a neighbour gone, is not the line: the ink stays where it was drawn in the block.
    assert.equal(found(list("Send the invites", "Book the venue and the band"), kept), null);
  });

  it("finds the line when its own words were edited and both lines beside it are as they were", () => {
    const kept = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: LINE };
    assert.equal(found(list("Send the invites", "Book a bigger venue", "Order food"), kept)?.dom.textContent, "Book a bigger venue");
    assert.equal(found(list("Draft the agenda", "Send the invites", "Book the venue and the band", "Order food"), kept)?.start, 32);
    // Edited and a neighbour changed too: not found, rather than guessed.
    assert.equal(found(list("Send the invites", "Book a bigger venue", "Order lunch"), kept), null);
    // The first line edited, with nothing above it as when drawn.
    const first = { quote: "Send the invites", prefix: "", suffix: "Book the venue", start: 0, dy: 0 };
    assert.equal(found(list("Send the invites today", "Book the venue", "Order food"), first)?.start, 0);
  });

  it("goes by the lines right beside it, so edits further along a list of short items leave it found", () => {
    const kept = { quote: "Tea", prefix: "Rice", suffix: "Eggs", start: 13, dy: 3 * LINE };
    const edited = list("Milk and oats", "Bread", "Rice", "Tea", "Eggs", "Salt", "Jam and honey");
    assert.equal(found(edited, kept)?.dom.textContent, "Tea");
    assert.equal(found(list("Oat milk", "Rye bread", "Rice", "Tea", "Eggs", "Sea salt"), kept)?.dom.textContent, "Tea");
  });

  it("does not move onto another line with the same words unless the lines beside it say which", () => {
    const yes = { quote: "Yes", prefix: "Ship it?", suffix: "Next week", start: 8, dy: LINE };
    assert.equal(found(list("Ship it?", "Yes", "Next week", "Maybe?", "Yes"), yes)?.start, 8, "the copy between its neighbours");
    // Its own line deleted: the other "Yes" has none of its neighbours, so the ink stays where it was drawn.
    assert.equal(found(list("Ship it?", "Next week", "Maybe?", "Yes", "Later", "Yes"), yes), null);
    assert.equal(found(list("Maybe?", "Yes", "Done"), yes), null);
    // One side is enough with its own words: a line added below it.
    assert.equal(found(list("Ship it?", "Yes", "Add a date"), yes)?.start, 8);
  });

  it("finds lines in a table's cells and in a toggle's body", () => {
    document.body.innerHTML = "";
    const table = document.createElement("table");
    table.setAttribute("data-y", "0");
    table.innerHTML = '<tr><td><p data-y="0">Name</p></td><td><p data-y="0">Due</p></td></tr><tr><td><p data-y="20">Venue</p></td><td><p data-y="20">Friday</p></td></tr>';
    document.body.append(table);
    assert.deepEqual(linesOf(table).map((line) => line.text), ["Name", "Due", "Venue", "Friday"]);
    const venue = lineAt(table, 25, origin)!;
    assert.equal(venue.quote, "Venue");
    assert.equal(findLine(linesOf(table), venue), 2);
    document.body.innerHTML = "";
    const toggle = document.createElement("div");
    toggle.setAttribute("data-y", "0");
    toggle.innerHTML = '<button contenteditable="false">▾</button><div class="toggle-block-content"><p data-y="0">Later</p><p data-y="20">Water the beans on Friday.</p></div>';
    document.body.append(toggle);
    const body = lineAt(toggle, 28, origin)!;
    assert.deepEqual([body.quote, body.prefix, body.suffix, body.dy], ["Water the beans on Friday.", "Later", "", LINE]);
    assert.equal(findLine(linesOf(toggle), body), 1);
  });

  it("keeps a stroke of the same burst of writing on its note's line, so one note over two lines stays one", () => {
    // The note's first line (two strokes) is beside line 1; its second line of writing, 6 px below, is beside line 2.
    const first = { box: { minX: 700, minY: 22, maxX: 760, maxY: 38 }, line: 1, recent: true, strokes: 2 };
    assert.equal(sharedLine({ minX: 702, minY: 44, maxX: 750, maxY: 58 }, [first], 12), 1, "written in one go: the note's line");
    assert.equal(sharedLine({ minX: 702, minY: 64, maxX: 750, maxY: 78 }, [first], 12), undefined, "further: a note of its own");
    assert.equal(sharedLine({ minX: 702, minY: 44, maxX: 750, maxY: 58 }, [{ ...first, recent: false }], 12), undefined, "written apart: its own line");
    // The nearer of two notes, and a note that hangs on the block itself.
    assert.equal(sharedLine({ minX: 702, minY: 44, maxX: 750, maxY: 58 }, [first, { box: { minX: 700, minY: 60, maxX: 760, maxY: 70 }, line: null, recent: true, strokes: 2 }], 12), null);
    // A burst of one stroke so far (a tick) is not yet a note to join.
    assert.equal(sharedLine({ minX: 702, minY: 44, maxX: 750, maxY: 58 }, [{ ...first, strokes: 1 }], 12), undefined);
  });

  it("keeps notes beside neighbouring list items apart: items 26.4 px apart, as the page sets them", () => {
    const pitch = 26.4;
    // Notes from an item's top to its bottom (about 19 px), written one after another.
    const note = (item: number, recent = false) => ({ box: { minX: 700, minY: item * pitch + 4, maxX: 710, maxY: item * pitch + 23 }, line: item, recent });
    const second = note(1).box;
    assert.equal(sharedLine(second, [note(0)], 18.4), undefined, "a note written later beside the next item has its own line");
    // Ticks 12 px tall down a checklist, quickly: still each item's own.
    const tick = (item: number) => ({ box: { minX: 700, minY: item * pitch + 7, maxX: 712, maxY: item * pitch + 19 }, line: item, recent: true });
    assert.equal(sharedLine(tick(1).box, [tick(0)], 12), undefined);
    assert.equal(sharedLine(tick(2).box, [tick(0), tick(1)], 12), undefined, "no chain down the list");
    // Quick taller ticks (19 px), one stroke each: none joins the one before.
    const tall = (item: number) => ({ ...note(item, true), strokes: 1 });
    assert.equal(sharedLine(tall(1).box, [tall(0)], 18.4), undefined);
    // A stroke over a note written earlier (crossing a t, a dot): that note's line.
    assert.equal(sharedLine({ minX: 702, minY: pitch + 12, maxX: 712, maxY: pitch + 12 }, [note(1)], 12), 1);
    // But not a tick in the left gutter at the height of a brace in the right margin, however it overlaps.
    const brace = { box: { minX: 700, minY: 4, maxX: 716, maxY: 3 * pitch }, line: 2 };
    assert.equal(sharedLine({ minX: -30, minY: 6, maxX: -18, maxY: 18 }, [brace], 12), undefined);
  });
});
