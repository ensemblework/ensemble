import assert from "node:assert/strict";
import test from "node:test";
import { retryDelay, STREAM_QUIET_MS, STREAM_RESUME_MS, streamHealth, streamStale } from "./stream";

test("a closed stream is opened again quickly at first, then every 30 seconds", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(retryDelay), [1000, 2000, 5000, 10_000, 30_000, 30_000]);
  assert.equal(retryDelay(-1), 1000);
});

test("an open stream is dead once quieter than the API's pings allow; a page coming back checks sooner", () => {
  const now = 1_000_000;
  assert.equal(streamStale(now - 25_000, now, false), false, "one ping apart");
  assert.equal(streamStale(now - STREAM_QUIET_MS - 1, now, false), true);
  assert.equal(streamStale(now - STREAM_RESUME_MS - 1, now, true), true, "shown again after a sleep");
  assert.equal(streamStale(now - STREAM_RESUME_MS - 1, now, false), false);
});

test("the stream says it is down once, and up again", () => {
  streamHealth.reset();
  streamHealth.down(5);
  streamHealth.down(9);
  assert.equal(streamHealth.since(), 5, "the first moment it went down");
  streamHealth.up();
  assert.equal(streamHealth.since(), null);
});
