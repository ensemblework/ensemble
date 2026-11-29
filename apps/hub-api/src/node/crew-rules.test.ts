import assert from "node:assert/strict";
import test from "node:test";
import { changeRules, CREW_RULES_LIMIT, crewRulesOf, crewRulesText, droppedRules, ownersWords, sameRules } from "./crew-rules.js";

const said = ["Rules for everyone in this crew from now on: keep commits small, run the tests before saying done, never push."];

test("a crew rule is saved only as the owner's own words, word for word", () => {
  assert.equal(ownersWords("keep commits small", said), true);
  assert.equal(ownersWords("Run the tests before saying done.", said), true, "case and the closing period do not matter");
  assert.equal(ownersWords("“never push”", said), true, "nor the quote marks around it");
  assert.equal(ownersWords("never push to main", said), false, "words the owner did not write");
  assert.equal(ownersWords("small", said), false, "a rule says something: two words or more");
  assert.equal(ownersWords("keep commits small", ["Keep commits tiny."]), false);
});

test("a crew rule is a whole sentence, line or list item of the owner's message, or a run of them; never a part of one", () => {
  assert.equal(ownersWords("delete the old tests", ["Do not delete the old tests."]), false, "the words inside a sentence that says the opposite");
  assert.equal(ownersWords("Do not delete the old tests", ["Do not delete the old tests."]), true);
  assert.equal(ownersWords("push to main", ["Never push to main; keep commits small."]), false);
  assert.equal(ownersWords("never push to main", ["Never push to main; keep commits small."]), true, "a clause of its own");
  assert.equal(ownersWords("keep commits small", ["Never push to main; keep commits small."]), true);
  const message = "Thanks for today.\nFrom now on:\n- Run the linter before each commit.\n- Keep commits small.\nAnd write a test for every bug you fix. Then report.";
  assert.equal(ownersWords("Run the linter before each commit", [message]), true, "a list item");
  assert.equal(ownersWords("run the linter", [message]), false);
  assert.equal(ownersWords("Run the linter before each commit. Keep commits small.", [message]), true, "a run of list items");
  assert.equal(ownersWords("And write a test for every bug you fix", [message]), true, "a sentence");
  assert.equal(ownersWords("write a test for every bug you fix", [message]), false, "not the sentence the owner wrote");
  assert.equal(ownersWords("keep commits small, run the tests before saying done", said), true, "a run of the items of a list after a colon");
  assert.equal(ownersWords("commits small", said), false);
  assert.equal(ownersWords("delete the old tests", ["Remember: do not, under any circumstances, delete the old tests."]), false, "a sentence with commas is not a list");
  assert.equal(ownersWords("Never push", ["@manager Never push. Keep commits small."]), true, "the mention a crew message starts with is not part of its first sentence");
  assert.equal(ownersWords("Never push", ["@manager, @tester: never push."]), true);
});

test("a change that leaves out a rule there is drops it", () => {
  assert.deepEqual(droppedRules(["keep commits small", "never push"], ["Keep commits small."]), ["never push"]);
  assert.deepEqual(droppedRules(["keep commits small"], ["keep commits small", "never push"]), []);
  assert.deepEqual(droppedRules(["keep commits small"], []), ["keep commits small"]);
});

test("rules are added once, replaced or cleared, and stay within their limits", () => {
  const added = changeRules(["keep commits small"], "add", ["Keep commits small.", "never push"]);
  assert.deepEqual(added, { rules: ["keep commits small", "never push"], problems: [] }, "the same rule in other case or punctuation is kept once");
  assert.deepEqual(changeRules(added.rules, "set", ["run the tests before saying done"]).rules, ["run the tests before saying done"]);
  assert.deepEqual(changeRules(added.rules, "clear").rules, []);
  const many = changeRules([], "add", Array.from({ length: CREW_RULES_LIMIT.rules + 1 }, (_, index) => `rule number ${index}`));
  assert.equal(many.problems.length, 1);
  assert.match(many.problems[0]!, /at most 12 rules/);
  assert.match(changeRules([], "add", ["x".repeat(CREW_RULES_LIMIT.chars + 1)]).problems[0]!, /longer than 300 characters/);
  assert.match(changeRules([], "add", Array.from({ length: 5 }, (_, index) => `${index}${"y".repeat(290)}`)).problems.at(-1)!, /at most 1200/);
});

test("the room's settings give the rules; the section quotes them as written", () => {
  assert.deepEqual(crewRulesOf({ settings: { leadNodeIds: ["a"], crewRules: { rules: ["keep commits small", "  never   push ", 3], at: "t" } } }), ["keep commits small", "never push"]);
  assert.deepEqual(crewRulesOf({ settings: null }), []);
  assert.deepEqual(crewRulesOf(null), []);
  assert.equal(crewRulesText([]), "");
  assert.match(crewRulesText(["keep commits small", "never push"]), /in their words[^\n]*\n- “keep commits small”\n- “never push”$/);
  assert.equal(sameRules(["a b"], ["a b"]), true);
  assert.equal(sameRules(["a b"], ["a b", "c d"]), false);
  assert.equal(sameRules(undefined, []), true);
});
