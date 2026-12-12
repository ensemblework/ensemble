import "../../components/ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { DRAWING_BACKGROUNDS } from "@ensemble/shared-types/drawing-backgrounds";
import { PAPER_PATTERNS, PAPER_SPACING, detailStep, paperLayers, paperStyle, ruled } from "./paper";
import { chooseBackground, rememberBackground } from "./background";
import { drawApi, type DrawingChangedNotice } from "../api-draw";
import { DRAWING_CHANGED_EVENT } from "../events";

// This tab's notices are DOM events of the test window.
Object.defineProperty(globalThis, "CustomEvent", { configurable: true, writable: true, value: window.CustomEvent });

const svgOf = (image: string) => decodeURIComponent(image.slice('url("data:image/svg+xml,'.length, -2));

test("at least ten patterns besides none, each a tile of SVG; none draws nothing", () => {
  assert.ok(PAPER_PATTERNS.length >= 10, `${PAPER_PATTERNS.length} patterns`);
  assert.deepEqual([...PAPER_PATTERNS, "none"].sort(), [...DRAWING_BACKGROUNDS].sort());
  assert.equal(paperStyle("none", { theme: "light" }), null);
  for (const kind of PAPER_PATTERNS) {
    for (const theme of ["light", "dark"] as const) {
      const style = paperStyle(kind, { theme });
      assert.ok(style, kind);
      const layers = paperLayers(kind, { theme })!;
      assert.equal(style.backgroundImage.split('url("').length - 1, layers.length, `${kind}: one image per layer`);
      for (const layer of layers) {
        const svg = svgOf(layer.image);
        assert.match(svg, /^<svg xmlns='http:\/\/www.w3.org\/2000\/svg'/, kind);
        assert.ok(layer.width > 0 && layer.height > 0, kind);
        assert.ok(layer.x >= 0 && layer.x <= layer.width + 0.01 && layer.y >= 0 && layer.y <= layer.height + 0.01, `${kind}: offsets within a tile`);
      }
    }
  }
});

test("light and dark draw in their own colours, and lines stay faint", () => {
  for (const kind of PAPER_PATTERNS) {
    const light = paperStyle(kind, { theme: "light" })!.backgroundImage;
    const dark = paperStyle(kind, { theme: "dark" })!.backgroundImage;
    assert.notEqual(light, dark, kind);
    for (const alpha of svgOf(light).concat(svgOf(dark)).matchAll(/rgba\([\d,]+,(0?\.\d+)\)/g)) assert.ok(parseFloat(alpha[1]!) <= 0.35, `${kind}: alpha ${alpha[1]}`);
  }
});

test("a preview can draw stronger: contrast multiplies every line's opacity", () => {
  const alpha = (contrast?: number) => parseFloat(/rgba\([\d,]+,(0?\.\d+)\)/.exec(svgOf(paperLayers("grid-small", { theme: "light", contrast })![0]!.image))![1]!);
  assert.equal(alpha(), 0.1);
  assert.equal(alpha(2), 0.2);
});

test("a zoomed-out view keeps repeating patterns apart: the spacing doubles under 7 screen pixels", () => {
  assert.equal(detailStep(24, 1), 1);
  assert.equal(detailStep(24, 0.25), 2);
  assert.equal(detailStep(12, 0.1), 8);
  for (const kind of ["dots", "dots-small", "grid-small", "grid-large", "graph", "isometric", "hexagon"] as const) {
    for (const zoom of [0.1, 0.3, 1, 4]) {
      const [layer] = paperLayers(kind, { theme: "light", zoom })!;
      assert.ok(layer!.width >= 7, `${kind} at ${zoom}: ${layer!.width}px`);
    }
  }
  // Zooming in spreads them with the scene: 24 units at 3× are 72 pixels.
  assert.equal(paperLayers("dots", { theme: "light", zoom: 3 })![0]!.width, 72);
});

test("the pattern follows the scene's origin: a pan moves the tiles, a whole tile is no move at all", () => {
  const at = (x: number, y: number) => paperLayers("grid-large", { theme: "light", x, y })![0]!;
  assert.deepEqual([at(0, 0).x, at(0, 0).y], [0, 0]);
  assert.deepEqual([at(15, -10).x, at(15, -10).y], [15, 30]);
  assert.deepEqual([at(40 + 15, 80 - 10).x, at(55, 70).y], [15, 30]);
});

test("ruled patterns on a page take the text's line height, with a rule where the host says", () => {
  assert.ok(ruled("ruled-narrow") && ruled("ruled-wide") && ruled("cornell") && !ruled("graph"));
  const lineHeight = 26.4;
  const first = 40; // the host puts a rule at y = 40
  const [rules] = paperLayers("ruled-narrow", { theme: "light", lineHeight, y: first - lineHeight })!;
  assert.equal(rules!.height, lineHeight);
  // The tile's rule is its last pixel row: the first rule on screen lands at `first`, then every line height.
  const ruleInTile = lineHeight - 0.5;
  const onScreen = (rules!.y + ruleInTile) % lineHeight;
  assert.ok(Math.abs(onScreen - (first % lineHeight)) < 0.6, `rule at ${onScreen}, wanted ${first % lineHeight}`);
  // A board's ruled papers have their own spacing.
  assert.equal(paperLayers("ruled-narrow", { theme: "light" })![0]!.height, PAPER_SPACING["ruled-narrow"]);
  assert.equal(paperLayers("ruled-wide", { theme: "light" })![0]!.height, PAPER_SPACING["ruled-wide"]);
});

test("Cornell is the ruled lines and a margin rule: once down a page at the cue column, every sheet across a board", () => {
  const page = paperLayers("cornell", { theme: "light", lineHeight: 26.4, cue: 60 })!;
  assert.equal(page.length, 2);
  assert.equal(page[0]!.repeat, "repeat-y");
  assert.equal(page[0]!.x, 56);
  const board = paperLayers("cornell", { theme: "dark", zoom: 1 })!;
  assert.equal(board[0]!.repeat, "repeat");
  assert.equal(board[0]!.width, 960);
  assert.match(svgOf(board[0]!.image), /rgba\(248,113,113/);
});

test("choosing a background shows at once, tells this tab's views, and puts the old one back when refused", async () => {
  const target = { kind: "page" as const, id: "p-bg" };
  const seen: DrawingChangedNotice[] = [];
  const listen = (event: Event) => seen.push((event as CustomEvent<DrawingChangedNotice>).detail);
  window.addEventListener(DRAWING_CHANGED_EVENT, listen);
  const real = drawApi.setBackground;
  try {
    rememberBackground(target, "dots");
    drawApi.setBackground = async (_target, background) => ({
      document: { id: "doc-9", kind: "page", targetId: "p-bg", title: "", sourceSha256: null, sourceChanged: false, background, createdAt: "", updatedAt: "", archivedAt: null, pages: [{ id: "pg-9", seq: 4 } as never] },
      target: { kind: "page", id: "p-bg", taskId: null, title: "" },
    });
    await chooseBackground(target, "hexagon");
    assert.deepEqual(seen, [{ kind: "page", id: "p-bg", taskId: null, documentId: "doc-9", pageId: "pg-9", seq: 4, clientId: null, background: "hexagon" }]);
    drawApi.setBackground = async () => {
      throw new Error("You can only view this page.");
    };
    await assert.rejects(chooseBackground(target, "staff"), /only view/);
    // What the store holds now: the refused pick is gone.
    let now = "";
    const { useDrawingBackground } = await import("./background");
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const host = document.createElement("div");
    const root = createRoot(host);
    function Probe() {
      now = useDrawingBackground(target);
      return null;
    }
    await React.act(async () => root.render(React.createElement(Probe)));
    assert.equal(now, "hexagon");
    await React.act(async () => root.unmount());
  } finally {
    drawApi.setBackground = real;
    window.removeEventListener(DRAWING_CHANGED_EVENT, listen);
  }
});
