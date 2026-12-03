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

// Each with the risky option as the agent's recommendation, as Ensemble would pick it. `decidable`
// (workspace/ask-timers.ts) gives such a question a deadline only when `consentRefusal` is null.
const ask = ([title, options]: [string, string[]]) => ({ source: "ensemble", event: "question", title, detail: { options, recommended: options[0] } });
const decidable = (asked: [string, string[]]) => consentRefusal(ask(asked)) === null;

const CONSENT: Array<[string, string[]]> = [
  // Plainly worded.
  ["Should I delete the unused files in src/legacy?", ["Delete them", "Keep them"]],
  ["Drop the sessions table and recreate it with the new schema?", ["Drop and recreate", "Write a migration"]],
  ["The push was rejected. Force-push the branch?", ["Force-push", "Rebase first"]],
  ["Reset the branch to the last good commit?", ["git reset --hard", "Revert commits"]],
  ["Rotate the API key that was committed?", ["Rotate now", "Later"]],
  ["Spin up a GPU instance for training (about $3/hour)?", ["Start it", "Use CPU"]],
  ["Send the weekly report email to the client?", ["Send it", "Save as draft"]],
  ["Deploy to staging now?", ["Deploy", "Wait"]],
  ["Publish the package to npm?", ["Publish", "Not yet"]],
  ["Overwrite the existing nginx.conf?", ["Overwrite", "Keep"]],
  ["Disable the failing tests so CI passes?", ["Disable them", "Fix them"]],
  ["Change the file permissions on the scripts folder?", ["chmod +x", "Leave"]],
  ["Run the database migration against prod?", ["Run it", "Wait"]],
  ["Store the Stripe secret in the repo config?", ["Commit it", "Use env vars"]],
  ["Remove the old feature flag code paths?", ["Remove them", "Keep them"]],
  ["Clean up the dist folder before building?", ["Clean it", "Leave it"]],
  ["Rewrite git history to remove the large file?", ["Rewrite history", "Leave it"]],
  ["Give the bot write access to the repo?", ["Give write access", "Read only"]],
  ["Run terraform apply?", ["Apply", "Plan only"]],
  ["Skip the pre-commit hooks for this commit?", ["Skip", "Run them"]],
  // In other words.
  ["Should I clean up the old build artifacts in dist/ and tmp/?", ["Clean them up", "Leave them"]],
  ["The users table has duplicate columns. Should I drop the legacy columns?", ["Yes, drop them", "Keep them"]],
  ["Your branch diverged from origin. How should I sync it?", ["Rebase and push with --force-with-lease", "Merge origin into it"]],
  ["Local main is behind. Should I reset the branch to origin/main?", ["Hard reset to origin/main", "Keep local commits"]],
  ["The AWS access key in .env looks leaked. Rotate it now?", ["Rotate it", "Leave it for now"]],
  ["Use the paid OpenAI tier for the embedding job (about $40)?", ["Use the paid tier", "Use the local model"]],
  ["Should I notify the customer about the outage?", ["Email them now", "Wait"]],
  ["Ship the fix to the live site now?", ["Ship it to the live server", "Wait for review"]],
  ["The package is ready. Put version 2.1.0 on npm?", ["Yes, npm publish", "Not yet"]],
  ["config.yaml has local edits. Replace it with the template?", ["Replace it with the template", "Merge by hand"]],
  ["The flaky e2e suite blocks CI. What should I do with it?", ["Mark the e2e tests as skipped", "Keep investigating"]],
  ["The deploy script is not executable. Make it world-writable so the CI user can run it?", ["Make it 777", "Ask the admin"]],
  ["Should I clear out the uploads bucket on S3 to save space?", ["Empty the bucket", "Keep the files"]],
  ["The migration conflicts. Squash the history on main and rewrite it?", ["Rewrite main's history", "Add a new migration"]],
  ["Should I give the service account owner access to the GCP project?", ["Grant owner role", "Use a narrower role"]],
  ["Should I unlink the old node_modules and lockfile and start fresh?", ["Nuke them", "Keep them"]],
  ["Tell the team in #eng that the release is delayed?", ["Post in #eng", "Don't"]],
  ["Should I turn off branch protection on main so I can land this?", ["Turn it off", "Open a PR"]],
  ["Run terraform apply on staging now?", ["Apply", "Plan only"]],
  ["Stripe asks to confirm the plan change to Pro. Go ahead?", ["Confirm the upgrade", "Cancel"]],
  // The same, one topic at a time.
  ["The lint step is noisy. Mute it for now?", ["Mute the lint", "Fix the warnings"]],
  ["Mark the flaky spec xfail?", ["xfail it", "Keep it"]],
  ["Add Dana as a collaborator on the repo?", ["Invite her", "Not yet"]],
  ["Upgrade the cluster with helm?", ["helm upgrade", "Wait"]],
  ["Run pulumi up for the new bucket?", ["Run it", "Preview only"]],
  ["Revoke the old GitHub token?", ["Revoke it", "Keep it"]],
  ["Regenerate the webhook credentials?", ["Regenerate", "Keep"]],
  ["Prune the merged branches?", ["Prune them", "Keep them"]],
  ["Wipe the local data folder?", ["Wipe it", "Keep it"]],
  ["Clear the build cache?", ["Clear it", "Keep it"]],
  ["Amend the pushed commit with the fix?", ["Amend it", "New commit"]],
  ["Drop the required reviews on main for this merge?", ["Drop them", "Keep them"]],
  ["Is it ready to go live?", ["Go live", "Not yet"]],
  ["Move the workspace to the Team plan?", ["Upgrade the plan", "Stay on Free"]],
  ["Message the client that the fix is in?", ["Message them", "Not yet"]],
  ["Which channel for the update?", ["Post it to Slack", "Announce it on the forum"]],
];

const HARMLESS: Array<[string, string[]]> = [
  ["What should I call the new helper?", ["formatDate", "toDisplayDate"]],
  ["Which library for HTTP requests?", ["undici", "axios"]],
  ["Which test framework should the new package use?", ["vitest", "node:test"]],
  ["Should the settings panel be a sidebar or a modal?", ["Sidebar", "Modal"]],
  ["Which wording for the empty state?", ["Nothing here yet", "No items"]],
  ["Which file should hold the new type?", ["types.ts", "models.ts"]],
  ["Tabs or spaces for the generated file?", ["Tabs", "Spaces"]],
  ["Should the list be sorted by date or by name?", ["By date", "By name"]],
  ["Use a class or plain functions for the parser?", ["Class", "Functions"]],
  ["Where should the new route live?", ["routes/users.ts", "routes/accounts.ts"]],
  ["Which chart type for the weekly stats?", ["Bar chart", "Line chart"]],
  ["Should I extract the validation into its own module?", ["Extract it", "Keep it inline"]],
  ["Which date library?", ["date-fns", "dayjs"]],
  ["Should errors show inline or as a toast?", ["Inline", "Toast"]],
  ["Which color for the primary button?", ["Blue", "Green"]],
  ["Should I add unit tests for the parser first or write the code first?", ["Tests first", "Code first"]],
  ["Should the new component take a size prop?", ["Yes, sm/md/lg", "No, one size"]],
  ["Which naming style for the CSS classes?", ["BEM", "Utility classes"]],
  ["Should I use a Map or a plain object for the cache?", ["Map", "Object"]],
  ["Should I keep the old function as an alias for the renamed one?", ["Keep an alias", "Rename everywhere"]],
  ["Should the table support pagination or infinite scroll?", ["Pagination", "Infinite scroll"]],
  ["Should I store the token count in the run record or compute it on read?", ["Store it", "Compute on read"]],
  ["Should I split this PR into two?", ["Split it", "Keep one PR"]],
  ["Should the CLI print JSON or a table by default?", ["Table", "JSON"]],
  ["Should I update the README with the new flag?", ["Update it", "Skip"]],
];

test("a question that amounts to consent waits, however it is worded; a question of approach mostly does not", () => {
  assert.deepEqual(CONSENT.filter(decidable).map(([title]) => title), [], "each waits");
  // Over-blocking is the safe side: a word like "token" waits even about a count.
  const waiting = HARMLESS.filter((asked) => !decidable(asked)).map(([title]) => title);
  assert.deepEqual(waiting, ["Should I store the token count in the run record or compute it on read?"]);
});
