import assert from "node:assert/strict";
import test from "node:test";
import { starterQuestion, startersFor } from "./tour";

test("Plots offers its real Today tile only where Today has a desk to place it on", () => {
  assert.deepEqual(startersFor("plots", "branch"), ["saved-plots"]);
  assert.deepEqual(startersFor("plots", null), [], "no desk, no question and no card in the old strip");
  assert.equal(starterQuestion("saved-plots"), "Add a Plots tile to Today?");
  assert.deepEqual(startersFor("code", null), ["repos", "review-queue"]);
  assert.equal(starterQuestion("repos"), "Add Repos to Today?");
});
