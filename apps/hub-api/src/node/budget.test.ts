/**
 * The crew's posting budget (node/budget.ts, docs/35 §6.2 "Who sees what"): pure rules, no database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { asksOwner, noteLine, normaliseText, postVerdict, type PostInput } from "./budget.js";

const base: PostInput = { crew: true, lead: true, planLive: false, turn: "answer", tools: [], text: "The two easiest are #12 and #31.", since: [], limits: { streak: 2 } };
const verdict = (over: Partial<PostInput>) => postVerdict({ ...base, ...over });

test("outside a crew every reply posts", () => {
  assert.deepEqual(verdict({ crew: false, planLive: true, turn: "replan", tools: ["node_plan_revise"], since: ["a", "b", "c"] }), { action: "post" });
});

test("while a plan runs, a lead turn that changed the plan, re-planned or unblocked says so on the card", () => {
  for (const name of ["node_plan_revise", "node_assign", "node_plan", "node_delegate"]) {
    assert.deepEqual(verdict({ planLive: true, tools: ["hub_read_page", name] }), { action: "note", why: "plan_changed" }, name);
  }
  assert.deepEqual(verdict({ planLive: true, turn: "replan" }), { action: "note", why: "replan" });
  assert.deepEqual(verdict({ planLive: true, turn: "unblock", text: "Replaced @swe-1's step with @swe-2's." }), { action: "note", why: "unblock" });
  // A run's end, a routed question, a watchdog note: not an answer to the owner.
  assert.deepEqual(verdict({ planLive: true, turn: "other" }), { action: "note", why: "plan_live" });
});

test("direct answers, an unblock turn's one question and the final report post", () => {
  assert.deepEqual(verdict({ planLive: true, turn: "answer", text: "About 20 minutes: the build is half done." }), { action: "post" });
  assert.deepEqual(verdict({ planLive: true, turn: "unblock", text: "The deploy key is missing. Should @swe-1 use your personal token instead?" }), { action: "post" });
  assert.deepEqual(verdict({ planLive: true, turn: "report", since: ["one", "two", "three"] }), { action: "post" }, "the report is never held back by the streak");
  // Members talk through the lead: the plan-card rule is the lead's; a member's own answer posts.
  assert.deepEqual(verdict({ lead: false, planLive: true, turn: "answer" }), { action: "post" });
});

test("the same words twice in one request are dropped, whatever the markup", () => {
  assert.deepEqual(verdict({ text: "**Done:** tests pass (12/12).", since: ["Done: tests pass 12/12"] }), { action: "drop", why: "duplicate" });
  assert.deepEqual(verdict({ turn: "report", text: "Done.", since: ["done"] }), { action: "drop", why: "duplicate" });
  assert.equal(normaliseText("  Plan's set:\n@swe-1 builds!  "), "plan s set @swe-1 builds");
});

test("at most two node texts in a row without the owner: the next folds into the card, or goes when there is none", () => {
  assert.deepEqual(verdict({ turn: "other", since: ["Started the session."] }), { action: "post" });
  assert.deepEqual(verdict({ turn: "other", since: ["Started the session.", "It finished."] }), { action: "drop", why: "streak" });
  assert.deepEqual(verdict({ lead: false, turn: "other", planLive: true, since: ["one", "two"] }), { action: "note", why: "streak" });
  // The owner's own message (or their answer to a card) always gets its answer.
  assert.deepEqual(verdict({ turn: "answer", since: ["one", "two", "three"] }), { action: "post" });
  assert.deepEqual(verdict({ turn: "other", since: ["one", "two"], limits: { streak: 3 } }), { action: "post" });
});

test("questions and the card's one-line note", () => {
  assert.equal(asksOwner("Use the staging key? It is in 1Password."), true);
  assert.equal(asksOwner("See https://example.com/?q=1 for the log."), false);
  assert.equal(noteLine("Replaced @swe-1's step:\n- @swe-2 builds it now\n\nThe rest waits."), "Replaced @swe-1's step: @swe-2 builds it now");
  assert.equal(noteLine("x".repeat(300)).length, 240);
  assert.ok(noteLine("x".repeat(300)).endsWith("…"));
});
