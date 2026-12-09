import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagram } from "@ensemble/block-diagrams";
import { anchorElement, newFreedraw } from "@ensemble/drawing";
import { diagramSvg, exportScale } from "./export-image";

test("exports draw the diagram's ink over it: on its block's box as drawn, left out when the block is gone", () => {
  const { model } = parseDiagram(`node a "Alpha"
layout
  a 300 200 320 64
`);
  const stroke = newFreedraw({ x: 0, y: 0, points: [[0, 0], [30, 6]], pressures: [], strokeColor: "#1e1e1e", strokeWidth: 0.5 });
  // Drawn when block a was 160 wide at (40, 48); it has since moved and doubled in width.
  const onA = anchorElement({ ...stroke, id: "on-a" }, { kind: "node", id: "a", w: 160, h: 64 }, { x: 40, y: 48, w: 160, h: 64 }, { x: 50, y: 58 });
  const onGone = anchorElement({ ...stroke, id: "on-gone" }, { kind: "node", id: "gone", w: 160, h: 64 }, { x: 0, y: 0, w: 160, h: 64 }, { x: 5, y: 5 });
  const free = { ...stroke, id: "free", x: -200, y: -100 };

  const light = diagramSvg(model, "light", [onA, onGone, free]);
  const ink = /<g>(<path [^]*?)<\/g><\/svg>/.exec(light)?.[1] ?? "";
  assert.equal((ink.match(/<path /g) ?? []).length, 2);
  assert.ok(ink.includes('transform="translate(320 210) scale(2 1)"'), "ink follows its block and stretches with it");
  assert.ok(ink.includes('fill="#1e1e1e"'));
  const [x, y] = /viewBox="([^"]+)"/.exec(light)![1]!.split(" ").map(Number);
  assert.ok(x! < -200 && y! < -100, "the picture takes in ink beyond the blocks");
  assert.ok(diagramSvg(model, "dark", [onA]).includes('fill="#d3d3d3"'), "pens take the dark theme's colour");
  assert.equal(diagramSvg(model, "light", []), diagramSvg(model, "light"), "no ink, the same picture as before");
});

test("a picture widened by far-away ink stays inside the browser's canvas limits", () => {
  assert.equal(exportScale(800, 600), 2);
  const wide = exportScale(40_000, 600);
  assert.ok(wide * 40_000 <= 16_384 && wide > 0, "no side past 16,384 px");
  const big = exportScale(6_000, 6_000);
  assert.ok(big * big * 36_000_000 <= 16_000_001, "no more than about 16 M pixels");
});
