import assert from "node:assert/strict";
import test from "node:test";
import { histogram, kde, logLimits, maxOf, minOf, snappedLimits } from "./index.js";

// 200,000 rows × 12 series: far more values than one call takes as arguments.
const MANY = Float64Array.from({ length: 2_400_000 }, (_, index) => ((index * 7919) % 100_003) - 50_000);
MANY[1_234_567] = 900_000;
MANY[2_000_001] = -60_000;

test("minOf and maxOf give what Math.min and Math.max give, for any number of values", () => {
  assert.throws(() => Math.max(...MANY), RangeError, "spreading this many values is what failed");
  assert.equal(maxOf(MANY), 900_000);
  assert.equal(minOf(MANY), -60_000);
  for (const values of [[], [3], [2, -1, 5], [0, -0], [1, Number.NaN, 2], [Number.POSITIVE_INFINITY, 1]]) {
    assert.equal(Object.is(minOf(values), Math.min(...values)) || (minOf(values) === 0 && Math.min(...values) === 0), true, `min of ${values}`);
    assert.equal(Object.is(maxOf(values), Math.max(...values)) || (maxOf(values) === 0 && Math.max(...values) === 0), true, `max of ${values}`);
  }
});

test("axes, histograms and densities take a very large column", () => {
  const values = Array.from(MANY);
  assert.ok(snappedLimits(values, null, null).max >= 900_000);
  assert.ok(snappedLimits(values, null, null).min <= -60_000);
  assert.ok(logLimits(values, null, null).max >= 900_000);
  const bins = histogram(values, 20);
  assert.equal(bins.reduce((sum, bin) => sum + bin.y, 0), values.length);
  assert.equal(kde(values.slice(0, 300_000), 10).length, 10);
});
