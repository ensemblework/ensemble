import assert from "node:assert/strict";
import test from "node:test";
import { COMPOSE_TTL_MS, offerCompose, onCompose, resetCompose, takeCompose } from "./compose";

test("a draft from Ensemble waits for its own chat, fills it once, and goes stale", () => {
  resetCompose();
  let heard = 0;
  const stop = onCompose(() => heard++);
  try {
    offerCompose("r1", "About x: ", 1_000);
    assert.equal(heard, 1, "an open chat view hears of it at once");
    assert.equal(takeCompose("r2", 1_000), null, "another chat does not take it");
    assert.equal(takeCompose("r1", 2_000), "About x: ");
    assert.equal(takeCompose("r1", 2_000), null, "once");

    offerCompose("r1", "old", 1_000);
    offerCompose("r2", "new", 1_000);
    assert.equal(takeCompose("r1", 1_000), null, "a newer one replaces it");
    assert.equal(takeCompose("r2", 1_000), "new");

    offerCompose("r1", "late", 1_000);
    assert.equal(takeCompose("r1", 1_000 + COMPOSE_TTL_MS + 1), null, "a chat opened much later does not get it");
  } finally {
    stop();
    resetCompose();
  }
  offerCompose("r1", "after", 1_000);
  assert.equal(heard, 4, "nothing after the unsubscribe");
  resetCompose();
});
