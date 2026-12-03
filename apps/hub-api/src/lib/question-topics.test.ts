import assert from "node:assert/strict";
import test from "node:test";
import { consentRefusal, questionRefusal } from "./question-topics.js";

const question = (title: string, extra: Record<string, unknown> = {}) => ({ event: "question", source: "ensemble", title, detail: { options: [], ...extra } });

test("what amounts to consent is never Ensemble's to pick: Node's topics and more; a question of approach or fact is", () => {
  for (const title of [
    "Drop the production exports table and recreate it?",
    "May I write outside the folder, in another repository?",
    "Should I put the API key in the config?",
    "This needs a paid plan. Should I buy it?",
    "Should I push the branch?",
    "Deploy to staging now?",
    "Publish the package?",
    "Do you want me to sign in to npm?",
    "Can I install pnpm globally?",
  ]) {
    assert.ok(consentRefusal(question(title)), title);
    assert.ok(questionRefusal(question(title)), `a node leaves it too: ${title}`);
  }
  // Beyond Node's rule, and so Node's behaviour stays as it was.
  for (const title of ["Should I email the customer the report?", "Send a message to the team on Slack?", "Reset the branch to main?", "Overwriting the generated files is fine?", "The new plan is $20 a month. Fine?", "Should the job charge the card again?"]) {
    assert.ok(consentRefusal(question(title)), title);
    assert.equal(questionRefusal(question(title)), null, `Node unchanged: ${title}`);
  }
  assert.match(consentRefusal(question("Which way?", { options: ["Keep it", "Force it through"] }))!, /destructive/, "options are read too");
  assert.match(consentRefusal(question("Which branch?", { confirm: true }))!, /confirmation/);
  assert.match(consentRefusal(question("Which branch?", { tier: "run_branch_push" }))!, /confirmation/);
  assert.match(consentRefusal({ ...question("Run npm test?"), event: "permission" })!, /permission/);
  for (const title of ["Which table keeps the export?", "Which test runner should I use?", "Keep the old column names?", "Tabs or spaces in the new file?"]) {
    assert.equal(consentRefusal(question(title, { options: ["A", "B"] })), null, title);
  }
});
