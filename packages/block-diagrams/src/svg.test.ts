import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagram } from "./parse.js";
import { renderDiagramSvg } from "./svg.js";

const viewBox = (svg: string) => /viewBox="([^"]+)"/.exec(svg)![1]!.split(" ").map(Number);

test("an overlay is drawn last, over the blocks, and widens the picture to take its marks in", () => {
  const { model } = parseDiagram(`title Ink
node a "A"
layout a 0 0 120 60`);
  const plain = renderDiagramSvg(model);
  const seen: string[] = [];
  const svg = renderDiagramSvg(model, {
    overlay: (boxes) => {
      seen.push(...Object.keys(boxes));
      return { markup: '<path d="M0 0L1 1" data-ink=""/>', bounds: { minX: -400, minY: -10, maxX: 50, maxY: 900 } };
    },
  });
  assert.deepEqual(seen, ["a"]);
  assert.ok(svg.lastIndexOf('data-ink=""') > svg.lastIndexOf("A</text>"), "the marks sit over the block's label");
  const [x, y, w, h] = viewBox(svg);
  assert.equal(x, -416);
  assert.equal(y, -36);
  assert.equal(x! + w!, 156);
  assert.equal(y! + h!, 916);
  // A block smaller than the smallest picture sits in its middle, not in its top left corner.
  assert.deepEqual(viewBox(plain), [-60, -57, 240, 160]);
});

test("an overlay with no marks leaves the picture as it was", () => {
  const { model } = parseDiagram(`node a "A"
layout a 0 0 120 60`);
  assert.equal(renderDiagramSvg(model, { overlay: () => ({ markup: "", bounds: null }) }), renderDiagramSvg(model));
  assert.equal(renderDiagramSvg(model, { overlay: () => null }), renderDiagramSvg(model));
});

test("blockBoxes marks each block and text box with its id and box, and only then", async () => {
  const { model } = parseDiagram(`node a "A"
text t "Note"
layout
  a 10 20 120 60
  t 200 20 80 30`);
  const marked = renderDiagramSvg(model, { blockBoxes: true });
  assert.match(marked, /<g [^>]*data-block="a" data-box="10 20 120 60">/);
  assert.match(marked, /<text [^>]*data-block="t" data-box="200 20 80 30">/);
  assert.doesNotMatch(renderDiagramSvg(model), /data-block/);
});
