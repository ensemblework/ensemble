import assert from "node:assert/strict";
import test from "node:test";
import { cursorImage, inkCursor, ringsFor, wantsCursor } from "./cursor";

const look = { tool: "pen" as const, color: "#1971c2", size: 6, eraserRadius: 10 };

test("only a mouse in Draw mode, or a desktop pen that draws, gets the ink cursor", () => {
  assert.equal(wantsCursor("mouse", "draw", true, true), true);
  assert.equal(wantsCursor("mouse", "pen", true, true), false, "a mouse does not draw in pen mode");
  assert.equal(wantsCursor("pen", "pen", true, true), true, "a Wacom on a desktop");
  assert.equal(wantsCursor("pen", "pen", true, false), false, "an iPad's Pencil: no pointer to show");
  assert.equal(wantsCursor("pen", "pen", false, true), false, "the pen types or the layer is off");
  assert.equal(wantsCursor("touch", "draw", true, true), false);
});

test("the pen's dot is its width and colour, ringed to show on any background", () => {
  const { svg, x, y } = cursorImage(look);
  assert.match(svg, /r="3"/, "a 6 px line is a 6 px dot");
  assert.match(svg, /fill="#1971c2"/);
  assert.equal(x, y, "the hotspot is the dot's centre");
  assert.deepEqual(ringsFor("#1e1e1e"), { ring: "#ffffff", outer: "#1e1e1e" }, "dark ink: a light ring");
  assert.deepEqual(ringsFor("#ffd43b"), { ring: "#1e1e1e", outer: "#ffffff" }, "light ink: a dark ring");
  assert.match(cursorImage({ ...look, size: 0.4 }).svg, /r="1.5"/, "a fine pen still shows as 3 px");
  const huge = cursorImage({ ...look, size: 500 });
  assert.ok(Number(/width="(\d+)"/.exec(huge.svg)![1]) <= 128, "browsers refuse cursors past 128 px");
});

test("highlighter, eraser and lasso have their own looks", () => {
  const bar = cursorImage({ ...look, tool: "highlighter", color: "#ffd43b", size: 17 }).svg;
  assert.match(bar, /<rect[^>]*fill="#ffd43b" fill-opacity="0.45"/, "a translucent bar");
  const eraser = cursorImage({ ...look, tool: "eraser" });
  assert.match(eraser.svg, /r="10"/, "a circle the eraser's size");
  const lasso = cursorImage({ ...look, tool: "lasso" });
  assert.match(lasso.svg, /stroke-dasharray/);
  assert.deepEqual([lasso.x, lasso.y], [2, 2], "the arrow's tip is the hotspot");
});

test("the CSS value falls back to a crosshair and is reused for the same look", () => {
  const value = inkCursor(look);
  assert.match(value, /^url\("data:image\/svg\+xml,%3Csvg.*"\) \d+ \d+, crosshair$/);
  assert.equal(inkCursor({ ...look, size: 6.1 }), value, "half-pixel steps");
});
