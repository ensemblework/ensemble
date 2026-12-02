import assert from "node:assert/strict";
import test from "node:test";
import { discoverSkills, isScript, manifestPaths, matchesFilter, referencedPaths, skillFiles, skillGroupings, type TreeEntry } from "./discover.js";
import { fixture, repoOf, type Fixture } from "./fixtures.js";

/** The manifests a recorded repository has, as discovery reads them. */
function manifests(repo: Fixture, root = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const path of manifestPaths(repo.tree, root)) {
    const entry = repo.tree.find((row) => row.path === path)!;
    if (repo.files[entry.sha] !== undefined) out[path] = repo.files[entry.sha]!;
  }
  return out;
}

const paths = (repo: Fixture, options: { root?: string; filter?: string[] } = {}) => discoverSkills(repo.tree, { ...options, manifests: manifests(repo, options.root) }).map((skill) => skill.path);

test("superpowers: one flat skills/ folder", () => {
  const repo = fixture("obra/superpowers");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.equal(found.length, 15);
  assert.ok(found.every((skill) => /^skills\/[a-z-]+$/.test(skill.path) && skill.treeSha && !skill.group));
  assert.ok(found.some((skill) => skill.path === "skills/systematic-debugging"));
});

test("mattpocock: skills/<category>/<name>, grouped by category; unfinished ones left out", () => {
  const repo = fixture("mattpocock/skills");
  assert.ok(repo.tree.some((entry) => entry.path.startsWith("skills/in-progress/") && entry.path.endsWith("SKILL.md")), "the fixture has unfinished skills");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.ok(found.length >= 25);
  assert.ok(found.every((skill) => /^skills\/(?:engineering|misc|productivity)\/[a-z0-9-]+$/.test(skill.path)), found.map((skill) => skill.path).join());
  assert.equal(found.find((skill) => skill.path === "skills/engineering/tdd")?.group, "engineering");
  assert.equal(found.find((skill) => skill.path === "skills/engineering/code-review")?.openaiYaml, "skills/engineering/code-review/agents/openai.yaml");
});

test("vercel: folders named otherwise than their skills, grouped by skills.sh.json", () => {
  const repo = fixture("vercel-labs/agent-skills");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.ok(found.some((skill) => skill.path === "skills/react-best-practices"));
  assert.equal(found.find((skill) => skill.path === "skills/web-design-guidelines")?.group, "Design");
  // Grouping names are skill names; a folder named otherwise is grouped once its own name is read.
  assert.ok(skillGroupings(manifests(repo)).size > 0);
});

test("impeccable: the same skill in a score of agent folders comes back once, from .agents/skills", () => {
  const repo = fixture("pbakaus/impeccable");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.equal(found.length, 1);
  assert.equal(found[0]!.path, ".agents/skills/impeccable");
  assert.ok(found[0]!.copies.length >= 15, `${found[0]!.copies.length} copies`);
  assert.ok(found[0]!.copies.includes(".claude/skills/impeccable"));
});

test("humanizer: a SKILL.md at the root is the repository's one skill, with only its own files", () => {
  const repo = fixture("blader/humanizer");
  const [skill, ...rest] = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.equal(rest.length, 0);
  assert.equal(skill!.path, ".");
  assert.equal(skill!.treeSha, undefined, "a root skill has no folder id of its own");
  const files = skillFiles(repo.tree, ".", "Read the patterns, then rewrite.");
  assert.deepEqual(files.map((file) => file.path), ["agents/openai.yaml", "LICENSE", "README.md", "SKILL.md"]);
  assert.equal(files.some((file) => file.exec), false, "repository tooling (scripts/validate-package.py) is not the skill's");
});

test("alibaba: duplicate trees under skills/ and plugins/ keep the skills/ copy", () => {
  const repo = fixture("alibaba/open-code-review");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.deepEqual(found.map((skill) => skill.path).sort(), ["skills/open-code-review", "skills/open-code-review-delegate"]);
  assert.ok(found.every((skill) => skill.copies.length === 1 && skill.copies[0]!.startsWith("plugins/")));
});

test("trailofbits: plugins/<p>/skills/<n>, grouped by plugin; SKILL.md files in test fixtures are not skills", () => {
  const repo = fixture("trailofbits/skills");
  assert.ok(repo.tree.some((entry) => /\/(?:tests?|fixtures)\/.*SKILL\.md$/.test(entry.path)), "the fixture has SKILL.md files in tests");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.ok(found.length >= 30);
  assert.ok(found.every((skill) => /^plugins\/[^/]+\/skills\/[^/]+$/.test(skill.path)), found.map((skill) => skill.path).join());
  assert.equal(found.find((skill) => skill.path === "plugins/differential-review/skills/differential-review")?.group, "differential-review");
});

test("anthropics: marketplace.json plugins name the groups", () => {
  const repo = fixture("anthropics/skills");
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.equal(found.find((skill) => skill.path === "skills/xlsx")?.group, "document-skills");
  assert.equal(found.find((skill) => skill.path === "skills/frontend-design")?.group, "example-skills");
  assert.ok(!found.some((skill) => skill.path.startsWith("template")), "the template folder is not a skill");
});

test("a link's folder: that skill alone, or the skills below it", () => {
  const repo = fixture("obra/superpowers");
  assert.deepEqual(paths(repo, { root: "skills/brainstorming" }), ["skills/brainstorming"]);
  assert.equal(paths(repo, { root: "skills" }).length, 15);
  assert.deepEqual(paths(repo, { root: "docs-that-do-not-exist" }), []);
});

test("a filter keeps skills by folder name: exact, by slug, or a glob", () => {
  const repo = fixture("obra/superpowers");
  assert.deepEqual(paths(repo, { filter: ["Systematic Debugging"] }), ["skills/systematic-debugging"]);
  assert.deepEqual(paths(repo, { filter: ["writing-*"] }).sort(), ["skills/writing-plans", "skills/writing-skills"]);
  assert.ok(matchesFilter("using_git_worktrees", ["using-git-worktrees"]));
  assert.equal(matchesFilter("a", ["b"]), false);
  assert.ok(matchesFilter("anything", []));
});

test("manifests: skills.sh.json paths, plugin.json skills, a nested marketplace pluginRoot", () => {
  const repo = repoOf("acme/kit", {
    "skills.sh.json": JSON.stringify({ paths: ["./catalog"] }),
    "catalog/release/SKILL.md": "---\nname: release\ndescription: d\n---\n",
    ".claude-plugin/plugin.json": JSON.stringify({ name: "kit", skills: ["./extra/one"] }),
    "extra/one/SKILL.md": "---\nname: one\ndescription: d\n---\n",
  });
  const found = discoverSkills(repo.tree, { manifests: manifests(repo) });
  assert.deepEqual(found.map((skill) => skill.path).sort(), ["catalog/release", "extra/one"]);
  assert.ok(found.every((skill) => !skill.group), "a single plugin does not label its skills");
  const market = repoOf("acme/market", {
    ".claude-plugin/marketplace.json": JSON.stringify({ metadata: { pluginRoot: "./pkgs" }, plugins: [{ name: "alpha", source: "./a" }, { name: "beta", source: "./b" }, { name: "remote", source: { source: "github", repo: "x/y" } }] }),
    "pkgs/a/skills/one/SKILL.md": "one",
    "pkgs/b/skills/two/SKILL.md": "two",
  });
  assert.deepEqual(discoverSkills(market.tree, { manifests: manifests(market) }).map((skill) => [skill.path, skill.group]), [
    ["pkgs/a/skills/one", "alpha"],
    ["pkgs/b/skills/two", "beta"],
  ]);
});

test("nothing in the usual places: any SKILL.md to depth 5, never in node_modules, dist, examples or deprecated", () => {
  const repo = repoOf("acme/odd", {
    "tools/agents/docs/helper/SKILL.md": "helper",
    "a/b/c/d/e/f/SKILL.md": "too deep",
    "node_modules/pkg/SKILL.md": "a package's",
    "dist/SKILL.md": "built",
    "examples/demo/SKILL.md": "an example",
    "tools/deprecated/old/SKILL.md": "retired",
  });
  assert.deepEqual(discoverSkills(repo.tree).map((skill) => skill.path), ["tools/agents/docs/helper"]);
});

test("a skill inside another skill's folder belongs to it; skills the repository installed for itself are left out", () => {
  const repo = repoOf("acme/nest", {
    "skills/outer/SKILL.md": "outer",
    "skills/outer/inner/SKILL.md": "inner",
    ".agents/skills/find-skills/SKILL.md": "z",
    "skills-lock.json": JSON.stringify({ version: 2, skills: { "find-skills": { source: "vercel-labs/skills" } } }),
  });
  assert.deepEqual(discoverSkills(repo.tree, { manifests: manifests(repo) }).map((skill) => skill.path), ["skills/outer"]);
  const files = skillFiles(repo.tree, "skills/outer");
  assert.deepEqual(files.map((file) => file.path), ["SKILL.md"], "the nested skill's files are its own");
});

test("files: relative to the folder, scripts marked by mode or extension", () => {
  const repo = repoOf("acme/tools", {
    "skills/a/SKILL.md": "x",
    "skills/a/scripts/run": { text: "#!/bin/sh", mode: "100755" },
    "skills/a/scripts/find.py": "print()",
    "skills/a/references/guide.md": "g",
  });
  assert.deepEqual(skillFiles(repo.tree, "skills/a").map((file) => [file.path, Boolean(file.exec)]), [
    ["references/guide.md", false],
    ["scripts/find.py", true],
    ["scripts/run", true],
    ["SKILL.md", false],
  ]);
  assert.ok(isScript("x.ps1") && !isScript("x.md"));
});

test("a root skill's files: what its text points to, and text beside it, never repository tooling", () => {
  const tree: TreeEntry[] = repoOf("acme/root", {
    "SKILL.md": "x",
    "README.md": "r",
    "AGENTS.md": "a",
    "package.json": "{}",
    "references/patterns.md": "p",
    "references/more/deep.md": "d",
    "scripts/check.py": "c",
    "scripts/validate-package.py": "v",
    ".github/workflows/ci.yml": "w",
  }).tree;
  const body = "Read [the patterns](./references/) first. Run `scripts/check.py` on the draft.";
  assert.deepEqual(skillFiles(tree, ".", body).map((file) => file.path), ["README.md", "references/more/deep.md", "references/patterns.md", "scripts/check.py", "SKILL.md"]);
  assert.deepEqual([...referencedPaths("See [x](https://example.com/a/b), `~/.ssh/key` and ../up/file.md, then docs/guide.md.")], ["docs/guide.md"]);
});

test("a skill's own folder may be named build, spec, templates, examples or archive; the folders above it may not", () => {
  const repo = repoOf("acme/names", {
    "skills/build/SKILL.md": "build",
    "skills/spec/SKILL.md": "spec",
    "skills/templates/SKILL.md": "templates",
    "skills/examples/SKILL.md": "examples",
    "skills/archive/SKILL.md": "archive",
    "skills/x/tests/fixtures/y/SKILL.md": "fixture",
    "template/SKILL.md": "a template to copy",
  });
  assert.deepEqual(discoverSkills(repo.tree).map((skill) => skill.path).sort(), ["skills/archive", "skills/build", "skills/examples", "skills/spec", "skills/templates"]);
  assert.deepEqual(discoverSkills(repo.tree, { filter: ["build"] }).map((skill) => skill.path), ["skills/build"]);
});
