import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { anchorElement, anchorOf, blockAnchorFor, elementBox, freeElement, nodeAnchorFor, placeElement } from "./anchor.js";
import { freedraw, rectangle } from "./fixtures.js";
import type { Anchor } from "./types.js";
import { validateElement } from "./validate.js";

const frames = (map: Record<string, { x: number; y: number; w?: number; h?: number }>) => (anchor: Anchor) => map[anchor.id] ?? null;

describe("placeElement", () => {
  it("leaves free ink where it is", () => {
    assert.deepEqual(placeElement(freedraw(), frames({})), { x: 100, y: 200, scaleX: 1, scaleY: 1, anchored: false });
  });

  it("offsets block ink from its block, so text added above moves it without a rewrite", () => {
    const ink = freedraw("i", { x: 12, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "b1" }, at: { x: 52, y: 304 } } } });
    assert.deepEqual(placeElement(ink, frames({ b1: { x: 40, y: 300 } })), { x: 52, y: 304, scaleX: 1, scaleY: 1, anchored: true });
    assert.deepEqual(placeElement(ink, frames({ b1: { x: 40, y: 420 } })), { x: 52, y: 424, scaleX: 1, scaleY: 1, anchored: true });
  });

  it("moves and scales node ink with its node", () => {
    const ink = freedraw("i", { x: 10, y: 5, customData: { ensemble: { anchor: { kind: "node", id: "n1", w: 100, h: 50 } } } });
    assert.deepEqual(placeElement(ink, frames({ n1: { x: 0, y: 0, w: 100, h: 50 } })), { x: 10, y: 5, scaleX: 1, scaleY: 1, anchored: true });
    assert.deepEqual(placeElement(ink, frames({ n1: { x: 300, y: 100, w: 200, h: 25 } })), { x: 320, y: 102.5, scaleX: 2, scaleY: 0.5, anchored: true });
  });

  it("draws ink whose anchor is gone at its last position", () => {
    const withAt = freedraw("i", { x: 12, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "gone" }, at: { x: 52, y: 304 } } } });
    assert.deepEqual(placeElement(withAt, frames({})), { x: 52, y: 304, scaleX: 1, scaleY: 1, anchored: false });
    const withoutAt = freedraw("i", { x: 12, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "gone" } } } });
    assert.deepEqual(placeElement(withoutAt, frames({})), { x: 12, y: 4, scaleX: 1, scaleY: 1, anchored: false });
  });
});

describe("anchorElement and freeElement", () => {
  it("round-trips: anchored ink is placed where it was drawn", () => {
    const drawn = freedraw("i", { x: 250, y: 610, customData: { ensemble: { role: "highlighter" } } });
    const anchored = anchorElement(drawn, { kind: "block", id: "b9" }, { x: 40, y: 600 }, { x: 250, y: 610 });
    assert.equal(anchored.x, 210);
    assert.equal(anchored.y, 10);
    assert.deepEqual(anchorOf(anchored), { kind: "block", id: "b9" });
    assert.deepEqual(anchored.customData?.ensemble, { role: "highlighter", anchor: { kind: "block", id: "b9" }, at: { x: 250, y: 610 } });
    assert.deepEqual(placeElement(anchored, frames({ b9: { x: 40, y: 600 } })), { x: 250, y: 610, scaleX: 1, scaleY: 1, anchored: true });
    assert.ok(validateElement(anchored).ok);
    assert.equal(drawn.x, 250, "the input is not changed");
  });

  it("records a node's size when ink is attached", () => {
    const anchored = anchorElement(freedraw("i"), { kind: "node", id: "n1", w: 1, h: 1 }, { x: 0, y: 0, w: 160, h: 80 }, { x: 20, y: 30 });
    assert.deepEqual(anchorOf(anchored), { kind: "node", id: "n1", w: 160, h: 80 });
  });

  it("frees ink at its last position and keeps its other fields", () => {
    const anchored = freedraw("i", { x: 3, y: 4, customData: { ensemble: { anchor: { kind: "block", id: "b" }, at: { x: 70, y: 80 }, role: "highlighter" } } });
    const freed = freeElement(anchored);
    assert.equal(freed.x, 70);
    assert.equal(freed.y, 80);
    assert.deepEqual(freed.customData, { ensemble: { role: "highlighter" } });
    const plain = freeElement(freedraw("p", { customData: { ensemble: { anchor: { kind: "block", id: "b" } } } }), { x: 1, y: 2 });
    assert.equal("customData" in plain, false);
    assert.deepEqual([plain.x, plain.y], [1, 2]);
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
