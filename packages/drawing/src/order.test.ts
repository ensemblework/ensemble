import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compareIndex, isIndexKey, keyBetween, keysBetween, orderElements } from "./order.js";

describe("compareIndex", () => {
  it("compares byte by byte, not by locale", () => {
    const keys = ["a0", "Zz", "a1", "a0V", "b00", "A00000000000000000000000001"];
    assert.deepEqual([...keys].sort(compareIndex), ["A00000000000000000000000001", "Zz", "a0", "a0V", "a1", "b00"]);
    // A locale collation would put a0 before Zz, which is exactly the order to avoid.
    assert.equal("a0".localeCompare("Zz", "en-US") < 0, true);
    assert.equal(compareIndex("a0", "Zz") > 0, true);
  });

  it("puts null keys last, and treats null and undefined alike", () => {
    assert.equal(compareIndex(undefined, null), 0);
    assert.equal(compareIndex(null, undefined), 0);
    assert.equal(compareIndex(null, "a0"), 1);
    assert.equal(compareIndex("a0", null), -1);
    assert.equal(compareIndex(null, null), 0);
  });
});

describe("orderElements", () => {
  it("orders by index, then by id, without changing the input", () => {
    const input = [
      { id: "c", index: "a1" },
      { id: "b", index: "a0" },
      { id: "a", index: "a1" },
      { id: "n", index: null },
      { id: "z", index: "Zz" },
    ];
    assert.deepEqual(
      orderElements(input).map((element) => element.id),
      ["z", "b", "a", "c", "n"],
    );
    assert.equal(input[0]?.id, "c");
  });
});

describe("fractional keys", () => {
  it("makes keys strictly between two keys, and on top", () => {
    const middle = keyBetween("a0", "a1");
    assert.ok(compareIndex("a0", middle) < 0 && compareIndex(middle, "a1") < 0);
    const top = keyBetween("a5", null);
    assert.ok(compareIndex("a5", top) < 0);
    assert.equal(keyBetween(null, null), "a0");
  });

  it("makes several ascending keys", () => {
    const keys = keysBetween("a0", "a1", 5);
    assert.equal(keys.length, 5);
    for (let i = 1; i < keys.length; i += 1) assert.ok(compareIndex(keys[i - 1], keys[i]) < 0);
  });

  it("stays ordered after many inserts at one spot", () => {
    let low = "a0";
    const high = "a1";
    for (let i = 0; i < 500; i += 1) {
      const key = keyBetween(low, high);
      assert.ok(compareIndex(low, key) < 0 && compareIndex(key, high) < 0);
      low = key;
    }
    assert.ok(low.length < 200);
  });

  it("recognises well-formed keys", () => {
    assert.equal(isIndexKey("a0"), true);
    assert.equal(isIndexKey("Zz"), true);
    assert.equal(isIndexKey("a0V"), true);
    assert.equal(isIndexKey("a00"), false);
    assert.equal(isIndexKey("a-1"), false);
    assert.equal(isIndexKey(""), false);
  });
});
