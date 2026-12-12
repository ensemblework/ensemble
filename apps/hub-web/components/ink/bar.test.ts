import "../ui-test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { COLUMN_MIN_HEIGHT, DEFAULT_BAR, loadBar, nearestDock, saveBar, standsInColumn, visibleRect } from "./bar";

test("the tools snap to the edge of the area nearest where they are let go", () => {
  const rect = { left: 0, top: 0, right: 1000, bottom: 800 };
  assert.equal(nearestDock(500, 20, rect), "top");
  assert.equal(nearestDock(500, 790, rect), "bottom");
  assert.equal(nearestDock(15, 400, rect), "left");
  assert.equal(nearestDock(980, 400, rect), "right");
  assert.deepEqual(visibleRect({ left: -50, top: -400, right: 900, bottom: 3000 }, { width: 800, height: 600 }), { left: 0, top: 0, right: 800, bottom: 600 });
});

test("a side stands the tools in a column only with room for it", () => {
  assert.equal(standsInColumn("left", COLUMN_MIN_HEIGHT), true);
  assert.equal(standsInColumn("right", COLUMN_MIN_HEIGHT - 1), false);
  assert.equal(standsInColumn("bottom", 2000), false);
});

test("where the tools sit is kept per context on this device, and the default takes no storage", () => {
  const globals = globalThis as { localStorage?: Storage };
  const had = "localStorage" in globals;
  globals.localStorage ??= window.localStorage;
  try {
    saveBar("page", { dock: "left", collapsed: true });
    assert.deepEqual(loadBar("page"), { dock: "left", collapsed: true });
    assert.deepEqual(loadBar("diagram"), DEFAULT_BAR, "another context keeps its own");
    saveBar("page", DEFAULT_BAR);
    assert.equal(localStorage.getItem("ensemble.ink.bar.page"), null);
    localStorage.setItem("ensemble.ink.bar.page", '{"dock":"sideways","collapsed":"yes"}');
    assert.deepEqual(loadBar("page"), DEFAULT_BAR, "anything else reads as the default");
  } finally {
    localStorage.removeItem("ensemble.ink.bar.page");
    if (!had) delete globals.localStorage;
  }
});
