import assert from "node:assert/strict";
import test from "node:test";
import { GRID, nextGridLine, toGrid } from "./grid";

test("snapping rounds to the 18 px grid and a nudge steps to the next line", () => {
  assert.equal(GRID, 18);
  assert.equal(toGrid(26), 18);
  assert.equal(toGrid(28), 36);
  assert.equal(nextGridLine(20, 5), 36);
  assert.equal(nextGridLine(36, 5), 54);
  assert.equal(nextGridLine(36, -5), 18);
  assert.equal(nextGridLine(40, -5), 36);
  assert.equal(nextGridLine(40, 0), 40);
});
