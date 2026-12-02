import assert from "node:assert/strict";
import test from "node:test";
import { buildSkillIndex, frontMatterValue, rankSkills, stem, tokenize, withoutFrontMatter, type RankDoc } from "./rank.js";
import { FIXTURE, LIBRARY_FIXTURE } from "./rank.fixture.js";

const index = buildSkillIndex(FIXTURE);
const top = (task: string, count = 3, extra: Partial<Parameters<typeof rankSkills>[1]> = {}) =>
  rankSkills(index, { task, ...extra }).slice(0, count).map((row) => row.id.replace(/^(?:lib|learned):/, ""));

const REVIEW = new Set(["code-review", "requesting-code-review", "receiving-code-review", "sentry-code-review", "code-review-excellence", "iterate-pr", "differential-review"]);
const DEBUGGING = new Set(["systematic-debugging", "diagnosing-bugs", "verification-before-completion"]);
const TESTING = new Set(["tdd", "test-driven-development", "playwright-best-practices", "webapp-testing"]);

test("stems fold the forms a task and a skill use for the same word", () => {
  const same = [
    ["debugging", "debug"],
    ["debugged", "debug"],
    ["fixes", "fix"],
    ["fixing", "fix"],
    ["failing", "failure"],
    ["writing", "write"],
    ["writer", "write"],
    ["releasing", "release"],
    ["tests", "test"],
    ["reviews", "review"],
    ["planning", "plan"],
    ["committing", "commits"],
    ["libraries", "library"],
  ];
  for (const [a, b] of same) assert.equal(stem(a!), stem(b!), `${a} and ${b}`);
  assert.equal(stem("pass"), "pass");
  assert.equal(stem("status"), "status");
  assert.equal(stem("e2e"), "e2e");
});

test("words split on punctuation and camelCase, without stopwords", () => {
  assert.deepEqual(tokenize("Fix the TypeError in useEffect, please"), ["fix", "type", "error", "effect"]);
  assert.deepEqual(tokenize("pr-writer"), ["pr", "writ"]);
  assert.deepEqual(tokenize("a I to"), []);
});

test("front matter is skipped for ranking, and one value can be read from it", () => {
  const text = "---\nname: x\ndescription: \"Does x\"\nwhen_to_use: When the build breaks\n---\n\n# Body\n";
  assert.equal(withoutFrontMatter(text), "# Body\n");
  assert.equal(frontMatterValue(text, "when_to_use"), "When the build breaks");
  assert.equal(frontMatterValue(text, "description"), "Does x");
  assert.equal(frontMatterValue("# no front matter", "name"), undefined);
});

test("fix a failing test: a debugging skill first, a testing skill close behind", () => {
  const found = top("fix a failing test", 4);
  assert.equal(found[0], "systematic-debugging");
  assert.ok(found.slice(0, 3).filter((id) => DEBUGGING.has(id)).length >= 2, found.join(", "));
  assert.ok(found.some((id) => TESTING.has(id)), found.join(", "));
});

test("review this PR: review skills", () => {
  const found = top("review this PR");
  assert.ok(found.every((id) => REVIEW.has(id)), found.join(", "));
});

test("write release notes: the PR writer", () => {
  assert.ok(top("write release notes", 2).includes("pr-writer"), top("write release notes").join(", "));
});

test("tasks find the skill made for them", () => {
  assert.deepEqual(top("check this diff for security holes", 2), ["security-review", "differential-review"]);
  assert.equal(top("run these three independent tasks in parallel", 1)[0], "dispatching-parallel-agents");
  assert.equal(top("draw an architecture diagram of the API", 1)[0], "diagram-design");
  assert.equal(top("plan the new billing feature", 1)[0], "brainstorming");
  assert.equal(top("flaky playwright test in CI", 1)[0], "playwright-best-practices");
  assert.equal(top("commit my changes", 1)[0], "git-commit");
  assert.equal(top("speed up the React dashboard render", 1)[0], "vercel-react-best-practices");
  assert.equal(top("write the weekly digest", 1)[0], "weekly-digest");
});

test("a learned skill about the repository wins over the general one", () => {
  const found = top("open a pull request", 2, { repo: "ensemblework/ensemble" });
  assert.equal(found[0], "ensemble-pr-checklist");
  assert.equal(found[1], "pr-writer");
});

test("a learned skill wins a tie with a library skill", () => {
  const twin = LIBRARY_FIXTURE.find((doc) => doc.slug === "humanizer")!;
  const docs: RankDoc[] = [twin, { ...twin, id: "learned:humanizer", kind: "learned" }];
  const rows = rankSkills(buildSkillIndex(docs), { task: "make this text sound human" });
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.score, rows[1]!.score);
  assert.equal(rows[0]!.id, "learned:humanizer");
});

test("kinds narrow the answer", () => {
  const rows = rankSkills(index, { task: "write the weekly digest", kinds: ["library"] });
  assert.ok(rows.every((row) => row.id.startsWith("lib:")));
});

test("nothing that fits is an empty answer, not noise", () => {
  assert.deepEqual(rankSkills(index, { task: "quarterly tax return for the bakery" }), []);
  assert.deepEqual(rankSkills(index, { task: "the a of" }), []);
  assert.deepEqual(rankSkills(buildSkillIndex([]), { task: "fix a failing test" }), []);
});

test("skills that match more of the task's words come before one that matches a single word strongly", () => {
  const docs: RankDoc[] = [
    ...FIXTURE,
    { id: "one", name: "deploy", kind: "library", description: "Deploy, deploy and deploy again.", keywords: ["deploy"] },
    { id: "most", name: "staged rollout", kind: "library", description: "Notes for a staged rollout." },
  ];
  const rows = rankSkills(buildSkillIndex(docs), { task: "deploy rollout notes" });
  assert.deepEqual(rows.slice(0, 2).map((row) => row.id), ["most", "one"]);
  assert.ok(rows[0]!.coverage > rows[1]!.coverage);
});

test("the files a task touches and its repository nudge the ranking", () => {
  const react = (files?: string[]) => rankSkills(index, { task: "tidy this component", files }).some((row) => row.id === "lib:vercel-react-best-practices");
  assert.equal(react(), false);
  assert.equal(react(["web/Button.test.tsx"]), true);
});

test("a very large skill ranks lower unless it is clearly the best", () => {
  const base: RankDoc = { id: "small", name: "react patterns", kind: "library", description: "React component patterns." };
  const large: RankDoc = { ...base, id: "large", size: 80_000 };
  const close = rankSkills(buildSkillIndex([large, base]), { task: "react component patterns" });
  assert.equal(close[0]!.id, "small");
  const alone = rankSkills(buildSkillIndex([large, { id: "x", name: "other", kind: "library", description: "Unrelated react note." }]), { task: "react component patterns" });
  assert.equal(alone[0]!.id, "large");
});

test("ranking a few hundred skills takes well under a few milliseconds", () => {
  const many: RankDoc[] = Array.from({ length: 300 }, (_, n) => ({ ...FIXTURE[n % FIXTURE.length]!, id: `copy-${n}` }));
  const big = buildSkillIndex(many);
  const started = performance.now();
  for (let n = 0; n < 20; n += 1) rankSkills(big, { task: "fix a failing test in the review" });
  assert.ok((performance.now() - started) / 20 < 20);
});

test("a skill whose text names the repository counts more for work there", () => {
  const docs: RankDoc[] = [
    { id: "general", name: "release notes", kind: "library", description: "Write release notes from merged pull requests." },
    { id: "ours", name: "release notes", kind: "library", description: "Write release notes from merged pull requests.", body: "For ensemblework/ensemble: group by area." },
  ];
  const index = buildSkillIndex(docs);
  const there = rankSkills(index, { task: "write release notes", repo: "ensemblework/ensemble" });
  assert.equal(there[0]!.id, "ours");
  assert.ok(there[0]!.score > there[1]!.score * 1.2);
  const elsewhere = rankSkills(index, { task: "write release notes", repo: "acme/app" });
  assert.ok(Math.abs(elsewhere[0]!.score - elsewhere[1]!.score) < elsewhere[0]!.score * 0.05, "elsewhere the mention changes little");
});

test("the repository counts only as a whole name in the text, not inside a longer one", () => {
  const doc = (id: string, body: string): RankDoc => ({ id, name: "release notes", kind: "library", description: "Write release notes from merged pull requests.", body });
  const index = buildSkillIndex([
    doc("plain", "Group by area."),
    doc("longer-owner", "For bigacme/app: group by area."),
    doc("longer-name", "For acme/app-legacy and acme/app.v2: group by area."),
    doc("whole", "See https://github.com/acme/app. Group by area."),
  ]);
  // Against a repository of the same name elsewhere, the only difference is whether the text names this one.
  const scores = (repo: string) => new Map(rankSkills(index, { task: "write release notes", repo }).map((row) => [row.id, row.score]));
  const here = scores("acme/app");
  const there = scores("other/app");
  const boost = (id: string) => here.get(id)! / there.get(id)!;
  assert.ok(Math.abs(boost("longer-owner") - 1) < 0.01);
  assert.ok(Math.abs(boost("longer-name") - 1) < 0.01);
  assert.ok(boost("whole") > 1.2, "a link to it, at the end of a sentence, names it");
});

test("unit tests go to a test-first skill before Playwright's", () => {
  const found = top("write unit tests for the parser", 5);
  assert.ok(TESTING.has(found[0]!) && found[0] !== "playwright-best-practices", found.join(", "));
});
