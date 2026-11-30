/**
 * The crew's posting budget (node/budget.ts, docs/35 §6.2 "Who sees what"): pure rules, no database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { asksForChange, asksOwner, noteLine, normaliseText, postVerdict, type PostInput } from "./budget.js";

const base: PostInput = { crew: true, lead: true, planLive: false, turn: "answer", changedPlan: false, text: "The two easiest are #12 and #31.", since: [], limits: { streak: 2 } };
const verdict = (over: Partial<PostInput>) => postVerdict({ ...base, ...over });

test("outside a crew every reply posts", () => {
  assert.deepEqual(verdict({ crew: false, planLive: true, turn: "replan", changedPlan: true, since: ["a", "b", "c"] }), { action: "post" });
});

test("while a plan runs, a lead turn that changed the plan, re-planned or unblocked says so on the card", () => {
  assert.deepEqual(verdict({ planLive: true, changedPlan: true }), { action: "note", why: "plan_changed" }, "even when the owner's message started it");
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

test("at most two node texts in a row without the owner: the next folds into a live plan's card, and posts when there is none", () => {
  assert.deepEqual(verdict({ turn: "other", since: ["Started the session."] }), { action: "post" });
  assert.deepEqual(verdict({ turn: "other", since: ["Started the session.", "It finished."] }), { action: "post" }, "no plan to fold into: it posts");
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

test("the owner always gets what they need: another node's same words, an answer to their question, and a lone node's streak", () => {
  // (a) Duplicates are one node's own: @bob's "Done." for another request is not @alice's repeat.
  assert.deepEqual(verdict({ text: "Done.", since: ["Done."], mine: [] }), { action: "post" });
  assert.deepEqual(verdict({ text: "Done.", since: ["Done."], mine: ["Done."] }), { action: "drop", why: "duplicate" });
  // (b) The owner asked a question and the lead also changed the plan: the answer posts (the change gets the card's note too).
  assert.deepEqual(verdict({ planLive: true, changedPlan: true, turn: "answer", asked: true, text: "About ten minutes; I also moved the docs after the tests." }), { action: "post" });
  assert.deepEqual(verdict({ planLive: true, changedPlan: true, turn: "answer", asked: false }), { action: "note", why: "plan_changed" }, "a change they asked for is taken in on the card");
  // (c) With no plan to fold into, the streak never drops a node's words.
  assert.deepEqual(verdict({ turn: "other", since: ["Started the session.", "It finished."] }), { action: "post" });
  // A report turn that went on with the plan is not the final report: its words go on the card.
  assert.deepEqual(verdict({ turn: "report", planLive: true, changedPlan: true }), { action: "note", why: "plan_changed" });
});

test("a status question is not a change of plan; a change is, even asked as a question", async () => {
  const { asksSomething, statusQuestion } = await import("./budget.js");
  for (const text of ["@manager how's it going?", "how long will it take?", "any update?", "What's the status?", "is it done yet?"]) {
    assert.equal(statusQuestion(text), true, text);
    assert.equal(asksSomething(text), true, text);
  }
  for (const text of ["@manager change of plan: titles may contain backslashes", "Can you also add a CLI?", "use monthly prices", "How is it going? Also switch to ascending order."]) assert.equal(statusQuestion(text), false, text);
  assert.equal(asksSomething("use monthly prices"), false);
});

test("only a message that is nothing but a status question is one: a change after it is still a change", async () => {
  const { statusQuestion } = await import("./budget.js");
  for (const text of ["any update on the build?", "how's it going so far?", "@manager how long will it take? any update?"]) assert.equal(statusQuestion(text), true, text);
  for (const text of ["any update? we need dark mode too", "how's it going? put the tests in jest", "how's it going and can you use jest", "is it done? if not, skip the docs"]) assert.equal(statusQuestion(text), false, text);
});

test("one voice: in a crew a member speaks to the owner only when their message named it alone; its other words go on its step's line or nowhere", () => {
  // crew-day (finding 13): the coder's watchdog note, after its plan step's run ended, answered the owner's "status?" in the chat.
  const member = { lead: false, member: true, text: "Implementation is queued, and the tester is working. Verification and review are still waiting." } as const;
  assert.deepEqual(verdict({ ...member, turn: "other", addressed: false }), { action: "drop", why: "member" }, "a watchdog note, a routed question: nothing for the owner");
  assert.deepEqual(verdict({ ...member, turn: "other", addressed: false, memberStep: true }), { action: "note", why: "member" }, "its working step's line takes them, for its lead");
  assert.deepEqual(verdict({ ...member, turn: "answer", addressed: false, since: [] }), { action: "drop", why: "member" }, "even an answer, when the owner's message was not to it");
  assert.deepEqual(verdict({ ...member, turn: "answer", addressed: false, asked: true }), { action: "drop", why: "member" });
  // The owner named it alone (or answered its own card): its answer posts, as any answer does.
  assert.deepEqual(verdict({ ...member, turn: "answer", addressed: true }), { action: "post" });
  assert.deepEqual(verdict({ ...member, turn: "answer", addressed: true, planLive: true, since: ["one", "two", "three"] }), { action: "post" });
  // The lead is the crew's voice: the rule is the members'.
  assert.deepEqual(verdict({ lead: true, member: false, turn: "answer", addressed: false }), { action: "post" });
});

test("an owner's message asks for a change unless it is only a question about how the work goes (the amendment rule): steps added in such a turn are the owner's", () => {
  assert.equal(asksForChange("Also add a --json flag."), true);
  assert.equal(asksForChange("how's it going?"), false, "a status question adds nothing of theirs");
  assert.equal(asksForChange("status?"), false);
  assert.equal(asksForChange(""), false);
  assert.equal(asksForChange(null), false);
});
