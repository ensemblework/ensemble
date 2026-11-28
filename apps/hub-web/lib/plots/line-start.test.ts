import assert from "node:assert/strict";
import test from "node:test";
import { lineStart } from "./line-start";

test("a new line starts halfway up the drawn values and at the middle X", () => {
  assert.deepEqual(lineStart([{ points: [{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: null }] }]), { y: 2, x: 1 });
  assert.equal(lineStart([{ points: [] }]), null);
});

test("a table larger than a function call can take does not crash the editor", () => {
  const points = Array.from({ length: 400_000 }, (_, index) => ({ x: index, y: index % 1000 }));
  assert.deepEqual(lineStart([{ points }, { points }]), { y: 500, x: 200_000 });
});
