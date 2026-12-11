import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { anchorBlock, anchorElement, anchorIds, anchorOf, blockAnchorFor, elementBox, findLineIndex, findLineMatch, freeElement, nodeAnchorFor, placeElement } from "./anchor.js";
import { freedraw, rectangle } from "./fixtures.js";
import type { Anchor } from "./types.js";
import { validateElement } from "./validate.js";

const frames = (map: Record<string, { x: number; y: number; w?: number; h?: number; line?: number }>) => (anchor: Anchor) => map[anchor.kind === "text" ? anchor.block : anchor.id] ?? null;

const words = { kind: "text", block: "b1", quote: "revenue", prefix: "Q3 ", suffix: " grew", start: 3, end: 10, lines: 1, w: 70, h: 20 } as const;

describe("placeElement", () => {
  it("leaves free ink where it is", () => {
    assert.deepEqual(placeElement(freedraw(), frames({})), { x: 100, y: 200, scaleX: 1, scaleY: 1, state: "free" });
  });

  it("offsets block ink from its block, so text added above moves it without a rewrite", () => {
    const ink = freedraw("i", { x: 12, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "b1" }, w: 700, at: { x: 52, y: 304 } } } });
    assert.deepEqual(placeElement(ink, frames({ b1: { x: 40, y: 300, w: 700 } })), { x: 52, y: 304, scaleX: 1, scaleY: 1, state: "anchored" });
    assert.deepEqual(placeElement(ink, frames({ b1: { x: 40, y: 420, w: 700 } })), { x: 52, y: 424, scaleX: 1, scaleY: 1, state: "anchored" });
  });

  it("scales block ink uniformly with the column width", () => {
    const ink = freedraw("i", { x: 100, y: 40, customData: { ensemble: { anchor: { kind: "block", id: "b1" }, w: 800 } } });
    assert.deepEqual(placeElement(ink, frames({ b1: { x: 0, y: 1000, w: 400 } })), { x: 50, y: 1020, scaleX: 0.5, scaleY: 0.5, state: "anchored" });
    const unknownWidth = freedraw("j", { x: 100, y: 40, customData: { ensemble: { anchor: { kind: "block", id: "b1" } } } });
    assert.equal(placeElement(unknownWidth, frames({ b1: { x: 0, y: 0, w: 400 } })).scaleX, 1);
  });

  it("moves and scales node ink with its node", () => {
    const ink = freedraw("i", { x: 10, y: 5, customData: { ensemble: { anchor: { kind: "node", id: "n1", w: 100, h: 50 } } } });
    assert.deepEqual(placeElement(ink, frames({ n1: { x: 0, y: 0, w: 100, h: 50 } })), { x: 10, y: 5, scaleX: 1, scaleY: 1, state: "anchored" });
    assert.deepEqual(placeElement(ink, frames({ n1: { x: 300, y: 100, w: 200, h: 25 } })), { x: 320, y: 102.5, scaleX: 2, scaleY: 0.5, state: "anchored" });
  });

  it("fits a text mark to the box the words are in now", () => {
    const mark = freedraw("m", { x: -4, y: -3, customData: { ensemble: { anchor: words, role: "highlighter" } } });
    assert.deepEqual(placeElement(mark, frames({ b1: { x: 200, y: 80, w: 140, h: 20 } })), { x: 192, y: 77, scaleX: 2, scaleY: 1, state: "anchored" });
  });

  it("reports ink whose anchor is gone as lost, at its last position, without moving it", () => {
    const withAt = freedraw("i", { x: 12, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "gone" }, at: { x: 52, y: 304 } } } });
    assert.deepEqual(placeElement(withAt, frames({})), { x: 52, y: 304, scaleX: 1, scaleY: 1, state: "lost" });
    const withoutAt = freedraw("i", { x: 12, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "gone" } } } });
    assert.deepEqual(placeElement(withoutAt, frames({})), { x: 12, y: 4, scaleX: 1, scaleY: 1, state: "lost" });
    assert.equal(anchorOf(withAt)?.kind, "block", "a lost element keeps its anchor, so its block coming back restores it");
  });
});

describe("anchorElement and freeElement", () => {
  it("round-trips: anchored ink is placed where it was drawn", () => {
    const drawn = freedraw("i", { x: 250, y: 610, customData: { ensemble: { role: "highlighter" } } });
    const anchored = anchorElement(drawn, { kind: "block", id: "b9" }, { x: 40, y: 600, w: 680 }, { x: 250, y: 610 });
    assert.equal(anchored.x, 210);
    assert.equal(anchored.y, 10);
    assert.deepEqual(anchorOf(anchored), { kind: "block", id: "b9" });
    assert.deepEqual(anchored.customData?.ensemble, { role: "highlighter", w: 680, anchor: { kind: "block", id: "b9" }, at: { x: 250, y: 610 } });
    assert.deepEqual(placeElement(anchored, frames({ b9: { x: 40, y: 600, w: 680 } })), { x: 250, y: 610, scaleX: 1, scaleY: 1, state: "anchored" });
    assert.ok(validateElement(anchored).ok);
    assert.equal(drawn.x, 250, "the input is not changed");
  });

  it("keeps the line a block anchor sits beside, measured from the block's top, and stays valid", () => {
    const line = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 28 };
    const anchored = anchorElement(freedraw("i"), { kind: "block", id: "list1", line }, { x: 40, y: 192, w: 680 }, { x: 760, y: 224 });
    assert.deepEqual(anchorOf(anchored), { kind: "block", id: "list1", line });
    assert.deepEqual([anchored.x, anchored.y], [720, 32], "from the block's top-left, as a client without lines reads it");
    assert.ok(validateElement(anchored).ok);
  });

  it("places ink beside a line from that line's top now, and from the block's top when the line is not found", () => {
    const line = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 28 };
    const ink = freedraw("i", { x: 720, y: 32, customData: { ensemble: { anchor: { kind: "block", id: "list1", line }, w: 680, at: { x: 760, y: 224 } } } });
    // Drawn: the line 28 below the block's top.
    assert.deepEqual(placeElement(ink, frames({ list1: { x: 40, y: 192, w: 680, line: 220 } })), { x: 760, y: 224, scaleX: 1, scaleY: 1, state: "anchored" });
    // An item added above: the line is 30 lower in the block, and the ink goes with it.
    assert.deepEqual(placeElement(ink, frames({ list1: { x: 40, y: 192, w: 680, line: 250 } })), { x: 760, y: 254, scaleX: 1, scaleY: 1, state: "anchored" });
    // A column half as wide: the distance from the line scales with the ink.
    assert.deepEqual(placeElement(ink, frames({ list1: { x: 20, y: 100, w: 340, line: 120 } })), { x: 380, y: 120 - 14 + 16, scaleX: 0.5, scaleY: 0.5, state: "anchored" });
    // The line not found: where it was drawn in the block, as a client that does not know lines places it.
    assert.deepEqual(placeElement(ink, frames({ list1: { x: 40, y: 192, w: 680 } })), { x: 760, y: 224, scaleX: 1, scaleY: 1, state: "anchored" });
  });

  it("records a node's size when ink is attached", () => {
    const anchored = anchorElement(freedraw("i"), { kind: "node", id: "n1", w: 1, h: 1 }, { x: 0, y: 0, w: 160, h: 80 }, { x: 20, y: 30 });
    assert.deepEqual(anchorOf(anchored), { kind: "node", id: "n1", w: 160, h: 80 });
    assert.equal(anchored.customData?.ensemble?.w, undefined);
  });

  it("keeps a text anchor as measured", () => {
    const anchored = anchorElement(freedraw("i"), words, { x: 200, y: 80, w: 70, h: 20 }, { x: 196, y: 77 });
    assert.deepEqual(anchorOf(anchored), words);
    assert.deepEqual([anchored.x, anchored.y], [-4, -3]);
    assert.ok(validateElement(anchored).ok);
  });

  it("frees ink at its last position and keeps its other fields", () => {
    const anchored = freedraw("i", { x: 3, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "b" }, w: 700, at: { x: 70, y: 80 }, role: "highlighter" } } });
    const freed = freeElement(anchored);
    assert.equal(freed.x, 70);
    assert.equal(freed.y, 80);
    assert.deepEqual(freed.customData, { ensemble: { role: "highlighter" } });
    const plain = freeElement(freedraw("p", { customData: { ensemble: { anchor: { kind: "block", id: "b" } } } }), { x: 1, y: 2 });
    assert.equal("customData" in plain, false);
    assert.deepEqual([plain.x, plain.y], [1, 2]);
  });

  it("names the block or node an element depends on", () => {
    assert.deepEqual(anchorIds(freedraw("a", { customData: { ensemble: { anchor: words } } })), { block: "b1" });
    assert.deepEqual(anchorIds(freedraw("b", { customData: { ensemble: { anchor: { kind: "block", id: "b2" } } } })), { block: "b2" });
    assert.deepEqual(anchorIds(freedraw("c", { customData: { ensemble: { anchor: { kind: "node", id: "n", w: 1, h: 1 } } } })), { node: "n" });
    assert.deepEqual(anchorIds(freedraw("d")), {});
    assert.equal(anchorBlock({ kind: "node", id: "n", w: 1, h: 1 }), null);
  });
});

describe("elementBox", () => {
  it("uses the points of a stroke and the box of a shape", () => {
    const ink = freedraw("i", {
      x: 10,
      y: 20,
      points: [
        [0, 0],
        [-5, 8],
        [30, 2],
      ],
      pressures: [],
    });
    assert.deepEqual(elementBox(ink), { x: 5, y: 20, w: 35, h: 8 });
    assert.deepEqual(elementBox(rectangle()), { x: 100, y: 200, w: 80, h: 40 });
  });
});

describe("blockAnchorFor", () => {
  const blocks = [
    { id: "title", x: 0, y: 0, w: 700, h: 40 },
    { id: "para", x: 0, y: 60, w: 700, h: 120 },
    { id: "list", x: 0, y: 200, w: 700, h: 80 },
  ];

  it("picks the block the stroke overlaps most", () => {
    assert.equal(blockAnchorFor({ x: 10, y: 30, w: 200, h: 60 }, blocks), "para");
    assert.equal(blockAnchorFor({ x: 10, y: 5, w: 200, h: 30 }, blocks), "title");
  });

  it("anchors margin ink to the block at that height", () => {
    assert.equal(blockAnchorFor({ x: 720, y: 220, w: 30, h: 20 }, blocks), "list");
  });

  it("anchors ink in a gap to the nearest block", () => {
    assert.equal(blockAnchorFor({ x: 10, y: 194, w: 40, h: 4 }, blocks), "list");
    assert.equal(blockAnchorFor({ x: 10, y: 44, w: 40, h: 4 }, blocks), "title");
  });

  it("anchors ink below the last block to the last block", () => {
    assert.equal(blockAnchorFor({ x: 10, y: 900, w: 40, h: 40 }, blocks), "list");
  });

  it("has nothing to anchor to on an empty page", () => {
    assert.equal(blockAnchorFor({ x: 0, y: 0, w: 1, h: 1 }, []), null);
  });
});

describe("nodeAnchorFor", () => {
  const nodes = [
    { id: "group", x: 0, y: 0, w: 400, h: 300 },
    { id: "box", x: 50, y: 50, w: 100, h: 60 },
  ];

  it("anchors ink inside a node to the smallest node that holds it", () => {
    assert.equal(nodeAnchorFor({ x: 60, y: 60, w: 30, h: 10 }, nodes)?.id, "box");
    assert.equal(nodeAnchorFor({ x: 200, y: 200, w: 30, h: 10 }, nodes)?.id, "group");
  });

  it("leaves ink that crosses a node's edge free", () => {
    assert.equal(nodeAnchorFor({ x: 380, y: 10, w: 40, h: 10 }, nodes), null);
  });
});

describe("findLineIndex", () => {
  const lines = (...words: string[]) => {
    let start = 0;
    return words.map((text) => {
      const line = { text, start };
      start += text.length;
      return line;
    });
  };
  it("finds a line by its words and a neighbour, or by both neighbours when its words were edited", () => {
    const kept = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16 };
    assert.equal(findLineIndex(lines("Draft the agenda", "Send the invites", "Book the venue", "Order food"), kept), 2);
    assert.equal(findLineIndex(lines("Send the invites", "Book a bigger venue", "Order food"), kept), 1);
    assert.equal(findLineIndex(lines("Send the invites", "Book a bigger venue", "Order lunch"), kept), -1);
    // The last line left in its block: its words, with nothing beside it as when it was the only side kept.
    assert.equal(findLineIndex(lines("Book the venue"), { ...kept, prefix: "", suffix: "" }), 0);
    assert.equal(findLineIndex(lines("Book the venue", "Pay the band"), kept), 0, "neither neighbour agrees, but its words are the block's only such line, and more than one word");
  });

  it("says how sure it is, and accepts lone words only when they are two or more and unique", () => {
    const kept = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16 };
    assert.deepEqual(findLineMatch(lines("Send the invites", "Book the venue", "Order food"), kept), { index: 1, rank: 4 });
    assert.deepEqual(findLineMatch(lines("Draft the agenda", "Book the venue", "Order food"), kept), { index: 1, rank: 3 });
    assert.deepEqual(findLineMatch(lines("Send the invites", "Book a bigger venue", "Order food"), kept), { index: 1, rank: 1 });
    assert.deepEqual(findLineMatch(lines("Pay the band", "Book the venue", "Call the caterer"), kept), { index: 1, rank: 0 });
    assert.equal(findLineMatch(lines("Book the venue", "Call", "Book the venue"), kept), null, "the same words twice, neither with its neighbours");
    const yes = { quote: "Yes", prefix: "Ship it?", suffix: "Next week", start: 8 };
    assert.equal(findLineMatch(lines("Maybe?", "Yes", "Done"), yes), null, "one word is not enough on its own");
  });
});
