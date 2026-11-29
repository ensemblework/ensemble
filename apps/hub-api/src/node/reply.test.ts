/**
 * How a node's answer becomes a room message (node/reply.ts): the server's own guard against progress
 * narration that a computer with an older Ensemble joins into the reply of a turn on its owner's AI plan.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { cleanReply, dropNarration, isNarration } from "./reply.js";

test("leading progress narration goes; the answer stays whole", () => {
  // The shapes measured in production replies (audit §3.4), as an older CLI joined them.
  assert.equal(
    dropNarration("Reading the pages of the likeliest coding candidates to judge clarity.\n\nThe two easiest:\n- #12 fix the footer\n- #31 rename the setting"),
    "The two easiest:\n- #12 fix the footer\n- #31 rename the setting",
  );
  assert.equal(dropNarration("Loading the plan tools and reading the build page…\n\nLet me check the board.\n\nPlan's set: @swe-1 builds, @swe-2 reviews."), "Plan's set: @swe-1 builds, @swe-2 reviews.");
  // Glued without a space: set apart, then dropped.
  assert.equal(dropNarration("Checking the price compare.Pulling the latest quotes now.\n\nThe cheapest is $41 at Fieldnote."), "The cheapest is $41 at Fieldnote.");
});

test("an answer that merely starts like narration is kept", () => {
  // Nothing but narration: kept as it is, so a reply never disappears.
  assert.equal(dropNarration("Checking the plan now."), "Checking the plan now.");
  // A question, a list, a heading, or a noun that ends in -ing is not narration.
  assert.equal(isNarration("Should I go ahead with the cheaper one?"), false);
  assert.equal(isNarration("- Reading list updated"), false);
  assert.equal(isNarration("Nothing changed since this morning."), false);
  assert.equal(isNarration("Pending: your answer on the card."), false);
  assert.equal(dropNarration("Nothing changed since this morning.\n\nThe build is still green."), "Nothing changed since this morning.\n\nThe build is still green.");
  // A long first paragraph is content, whatever its first word.
  const long = `Running the suite showed ${"three failures in the parser and one in the CLI, ".repeat(6)}all fixed.`;
  assert.equal(dropNarration(`${long}\n\nDone.`), `${long}\n\nDone.`);
  // Kept apart from cleanReply: outcome lines still go only where cards show them.
  assert.equal(cleanReply("Done: Created task “Ship”.\n\nShipped.", true), "Shipped.");
});

test("only short progress lines go: a finding, a request to the owner or a line with numbers is the answer", () => {
  assert.equal(dropNarration("Checking the logs showed the disk is full.\n\nI cleared /tmp and the build passes now."), "Checking the logs showed the disk is full.\n\nI cleared /tmp and the build passes now.");
  assert.equal(dropNarration("I'll need your GitHub token to push the branch.\n\nEverything else is ready."), "I'll need your GitHub token to push the branch.\n\nEverything else is ready.");
  assert.equal(dropNarration("Running the tests: 3 of 40 failed, all in the parser.\n\nThe fix is in parse.ts."), "Running the tests: 3 of 40 failed, all in the parser.\n\nThe fix is in parse.ts.");
  assert.equal(isNarration("Checking the logs showed the disk is full."), false);
  assert.equal(isNarration("I'll need your GitHub token to push the branch."), false);
  assert.equal(isNarration("Running the tests: 3 of 40 failed."), false);
  // Long lines are content too.
  assert.equal(isNarration("Reading through every page of the project wiki and the issue tracker to find which of the two settings is used"), false);
});
