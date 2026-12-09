import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { newFreedraw, randomId, touch } from "./factory.js";
import { freedraw, rectangle, text } from "./fixtures.js";
import { pageText, toExcalidrawFile } from "./file.js";
import { toTombstone, wins } from "./merge.js";
import { validateElement } from "./validate.js";

describe("toExcalidrawFile", () => {
  it("writes an Excalidraw v2 file of the live elements in z-order", () => {
    const file = toExcalidrawFile([rectangle("r", { index: "a2" }), text("t", { index: "a1" }), toTombstone(rectangle("gone"))], {
      settings: { viewBackgroundColor: "#fafafa", gridSize: 20 },
    });
    assert.equal(file.type, "excalidraw");
    assert.equal(file.version, 2);
    assert.equal(file.source, "https://app.ensemblework.com");
    assert.deepEqual(
      file.elements.map((element) => element.id),
      ["t", "r"],
    );
    assert.deepEqual(file.appState, { viewBackgroundColor: "#fafafa", gridSize: 20 });
    assert.deepEqual(file.files, {});
    assert.deepEqual(toExcalidrawFile([]).appState, { viewBackgroundColor: "#ffffff", gridSize: null });
  });

  it("puts anchored ink at absolute coordinates", () => {
    const ink = freedraw("i", {
      x: 10,
      y: 5,
      customData: { ensemble: { anchor: { kind: "node", id: "n1", w: 100, h: 50 }, at: { x: 510, y: 105 } } },
    });
    const atLastPosition = toExcalidrawFile([ink]).elements[0]!;
    assert.deepEqual([atLastPosition.x, atLastPosition.y], [510, 105]);
    assert.deepEqual(atLastPosition.customData, { ensemble: { at: { x: 510, y: 105 } } }, "the anchor goes; `at` stays");
    const scaled = toExcalidrawFile([ink], { frameFor: () => ({ x: 0, y: 0, w: 200, h: 100 }) }).elements[0]!;
    assert.equal(scaled.customData?.ensemble?.anchor, undefined);
    assert.deepEqual([scaled.x, scaled.y, scaled.width, scaled.height], [20, 10, 160, 80]);
    assert.deepEqual((scaled as typeof ink).points[2], [20, 24]);
    assert.equal(ink.x, 10, "the input is not changed");
  });
});

describe("pageText", () => {
  it("lists typed text in reading order and skips ink, deleted and empty text", () => {
    const elements = [
      text("b", { x: 300, y: 10, text: "right", originalText: "right" }),
      text("a", { x: 10, y: 10, text: "left", originalText: "left" }),
      text("c", { x: 10, y: 400, text: "below", originalText: "below" }),
      text("blank", { x: 10, y: 500, text: "  ", originalText: "  " }),
      toTombstone(text("deleted")),
      freedraw(),
    ];
    assert.equal(pageText(elements), "left\nright\nbelow");
  });
});

describe("factory", () => {
  it("makes freedraw strokes the store accepts", () => {
    const pen = newFreedraw({
      x: 5,
      y: 6,
      points: [
        [0, 0],
        [4, -3],
        [9, 2],
      ],
      pressures: [0.3, 0.5, 0.4],
      index: "a3",
    });
    assert.ok(validateElement(pen).ok);
    assert.equal(pen.simulatePressure, false);
    assert.deepEqual([pen.width, pen.height], [9, 5]);
    assert.deepEqual(
      [newFreedraw({ points: [[5, 5], [10, 10]] }).width, newFreedraw({ points: [[5, 5], [10, 10]] }).height],
      [5, 5],
      "the box is the points' own, not from the origin",
    );
    const mouse = newFreedraw({ points: [[0, 0]] });
    assert.equal(mouse.simulatePressure, true);
    assert.ok(validateElement(mouse).ok);
    assert.match(randomId(), /^[A-Za-z0-9_-]{21}$/);
    assert.notEqual(randomId(), randomId());
  });

  it("touch makes an edit that wins over the copy it came from", () => {
    const before = freedraw();
    const after = touch(before, { strokeColor: "#e03131" });
    assert.equal(after.version, before.version + 1);
    assert.equal(after.strokeColor, "#e03131");
    assert.ok(wins(after, before));
    assert.ok(validateElement(after).ok);
  });
});
