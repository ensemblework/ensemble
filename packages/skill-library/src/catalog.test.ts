import assert from "node:assert/strict";
import test from "node:test";
import { AgentRoleInput, ROLE_INSTRUCTIONS_MAX } from "@ensemble/shared-types";
import { CATALOG, CATALOG_CATEGORIES, catalogRole, catalogSkill, catalogSkillsIn, templateRoleInput } from "./catalog.js";

const unique = (values: string[]) => new Set(values).size === values.length;

test("ids are unique", () => {
  assert.ok(unique(CATALOG.categories.map((category) => category.id)), "categories");
  assert.ok(unique(CATALOG.skills.map((skill) => skill.id)), "skills");
  assert.ok(unique(CATALOG.roles.map((role) => role.id)), "roles");
  for (const id of [...CATALOG.categories, ...CATALOG.skills, ...CATALOG.roles].map((item) => item.id)) {
    assert.match(id, /^[a-z0-9][a-z0-9-]*$/, id);
  }
});

test("every skill is in a category, and every category has skills", () => {
  const categories = new Set(CATALOG_CATEGORIES.map((category) => category.id));
  for (const skill of CATALOG.skills) assert.ok(categories.has(skill.category), `${skill.id}: ${skill.category}`);
  for (const category of CATALOG_CATEGORIES) assert.ok(catalogSkillsIn(category.id).length > 0, category.id);
});

test("every role's skills are in the catalog", () => {
  for (const role of CATALOG.roles) {
    assert.ok(role.skills.length > 0, role.id);
    assert.ok(unique(role.skills), role.id);
    for (const id of role.skills) assert.ok(catalogSkill(id), `${role.id}: ${id}`);
  }
});

test("sources name owner/name and a path inside the repository", () => {
  for (const { id, source } of CATALOG.skills) {
    assert.match(source.repo, /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/, id);
    assert.ok(source.ref, id);
    if (source.commit !== undefined) assert.match(source.commit, /^[0-9a-f]{40}$/, id);
    for (const commit of source.earlier ?? []) {
      assert.match(commit, /^[0-9a-f]{40}$/, id);
      assert.notEqual(commit, source.commit, `${id}: an earlier pin is not the current one`);
    }
    const { path } = source;
    assert.ok(path === "." || (!path.startsWith("/") && !path.endsWith("/") && !path.includes("\\")), `${id}: ${path}`);
    assert.ok(path === "." || path.split("/").every((part) => part !== "" && part !== "." && part !== ".."), `${id}: ${path}`);
  }
});

test("every skill is pinned to a reviewed commit, with its file count (scripts/build-skill-catalog.mjs)", () => {
  for (const skill of CATALOG.skills) {
    assert.match(skill.source.commit ?? "", /^[0-9a-f]{40}$/, skill.id);
    assert.ok(Number.isInteger(skill.fileCount) && skill.fileCount! >= 1, skill.id);
  }
  // Both ship scripts beside SKILL.md (scripts/task-start, scripts/sdd-repo…).
  assert.equal(catalogSkill("executing-plans")?.hasScripts, true);
  assert.equal(catalogSkill("subagent-driven-development")?.hasScripts, true);
  assert.equal(catalogSkill("humanizer")?.hasScripts, false, "a root skill's repository tooling is not its scripts");
});

test("each skill states its licence, or null when the source has none", () => {
  for (const skill of CATALOG.skills) {
    assert.ok("license" in skill, skill.id);
    assert.ok(skill.license === null || /^[A-Za-z0-9.+-]+( (AND|OR|WITH) [A-Za-z0-9.+-]+)*$/.test(skill.license), `${skill.id}: ${skill.license}`);
  }
});

test("names, descriptions and summaries are short plain text", () => {
  const texts = [
    ...CATALOG.categories.map((category) => [category.id, category.label] as const),
    ...CATALOG.skills.flatMap((skill) => [[skill.id, skill.name], [skill.id, skill.description]] as const),
    ...CATALOG.roles.flatMap((role) => [[role.id, role.name], [role.id, role.summary]] as const),
  ];
  for (const [id, text] of texts) {
    assert.ok(text.trim() === text && text.length > 0, id);
    assert.doesNotMatch(text, /—|–|--/, `${id}: ${text}`);
    assert.ok(text.length <= 200, `${id}: ${text.length} characters`);
  }
});

test("lookups", () => {
  assert.equal(catalogSkill("systematic-debugging")?.source.repo, "obra/superpowers");
  assert.equal(catalogSkill("missing"), undefined);
  assert.equal(catalogRole("reviewer")?.name, "Reviewer");
  assert.equal(catalogRole("missing"), undefined);
  assert.ok(catalogSkillsIn("testing").every((skill) => skill.category === "testing"));
  assert.deepEqual(catalogSkillsIn("missing"), []);
});

test("every template role makes a valid role", () => {
  assert.equal(CATALOG.roles.length, 11);
  for (const role of CATALOG.roles) {
    const input = templateRoleInput(role);
    assert.deepEqual(AgentRoleInput.parse(input), input, role.id);
    assert.ok(["prefer", "always"].includes(role.mode), role.id);
    assert.equal(typeof role.canEdit, "boolean", role.id);
    assert.ok(["cheap", "standard", "strong"].includes(role.tier), role.id);
  }
});

test("template instructions are plain Markdown within the limit", () => {
  for (const role of CATALOG.roles) {
    const text = role.instructions;
    assert.ok(text.trim() === text && text.length > 200, role.id);
    assert.ok(text.length <= ROLE_INSTRUCTIONS_MAX, `${role.id}: ${text.length} characters`);
    assert.doesNotMatch(text, /—|–|--/, role.id);
    assert.match(text, /^## Report$/m, `${role.id} ends in a report`);
  }
});

test("the roles that report findings rank them and point at the code", () => {
  for (const id of ["reviewer", "bug-triager", "security-auditor"]) {
    const text = catalogRole(id)!.instructions;
    assert.match(text, /ranked Critical, then Important, then Minor/, id);
    assert.match(text, /file:line/, id);
    assert.match(text, /[Ee]vidence/, id);
  }
  assert.match(catalogRole("bug-triager")!.instructions, /^## Severity rubric$/m);
});

test("the orchestrator carries the default pipeline and ends its turn after handing off", () => {
  const text = catalogRole("orchestrator")!.instructions;
  assert.match(text, /^## Default pipeline$/m);
  for (const role of ["Builder", "Reviewer", "Tester", "Bug triage", "Security auditor", "Publisher"]) assert.ok(text.includes(role), role);
  assert.match(text, /After round 5, stop/);
  assert.match(text, /end your turn\. Ensemble wakes you/);
  assert.equal(catalogRole("orchestrator")!.canEdit, false);
  assert.deepEqual(CATALOG.roles.filter((role) => role.leads).map((role) => role.id), ["orchestrator"], "the orchestrator is the one lead role");
});

test("roles the lead hands work to carry no skill that delegates; the rules above their skills are code/15-role's, said once", () => {
  const delegating = ["requesting-code-review", "open-code-review-delegate", "delegate-research", "dispatching-parallel-agents", "subagent-driven-development", "iterate-pr", "finishing-a-development-branch"];
  for (const id of delegating) assert.ok(catalogSkill(id), `${id} stays in the catalog`);
  for (const role of CATALOG.roles.filter((item) => !item.leads)) {
    assert.doesNotMatch(role.instructions, /come before any skill|sub-agents/, role.id);
    for (const id of delegating) assert.ok(!role.skills.includes(id), `${role.id}: ${id}`);
  }
  // The lead delegates with ensemble_delegate: no skill that teaches its agent's own sub-agents.
  const lead = catalogRole("orchestrator")!.skills;
  assert.ok(lead.includes("delegate-research"));
  for (const id of ["dispatching-parallel-agents", "subagent-driven-development"]) assert.ok(!lead.includes(id), id);
});

test("template roles carry one skill per job: one review pair, one TDD loop, one commit and one PR skill; none that fights Ensemble's worktrees", () => {
  const all = CATALOG.roles.flatMap((role) => role.skills.map((id) => [role.id, id] as const));
  const used = new Set(all.map(([, id]) => id));
  for (const [kept, dropped] of [["tdd", "test-driven-development"], ["git-commit", "commit"], ["pr", "pr-writer"]] as const) {
    assert.ok(used.has(kept) && !used.has(dropped), `${kept}, not ${dropped}`);
    assert.ok(catalogSkill(dropped), `${dropped} stays in the catalog`);
  }
  assert.deepEqual(catalogRole("reviewer")!.skills, ["code-review", "code-review-and-quality"], "the two most installed reviews");
  assert.ok(!used.has("using-git-worktrees"), "Ensemble makes the worktrees");
  assert.ok(!catalogRole("builder")!.skills.includes("vercel-react-best-practices"), "the Builder is not React only");
  for (const role of CATALOG.roles) {
    const pick = (category: string) => role.skills.filter((id) => catalogSkill(id)!.category === category);
    assert.ok(pick("code-review").length + pick("pr-review").length <= 2, role.id);
  }
});

test("the orchestrator hands the work off and starts a fresh builder after three rounds", () => {
  const text = catalogRole("orchestrator")!.instructions;
  assert.match(text, /From round 4, start a fresh Builder thread with `ensemble_delegate`/);
  assert.doesNotMatch(text, /stronger model|You do not write the code yourself|clearly quicker/);
  assert.match(text, /only when the person's message asks you to/);
});

test("research papers have their own category and template role", () => {
  assert.ok(catalogSkillsIn("papers").some((skill) => skill.id === "bestpaper-writing"));
  const writer = catalogRole("paper-writer")!;
  assert.ok(writer.canEdit && !writer.leads);
  assert.ok(writer.skills.every((id) => catalogSkill(id)?.category === "papers"), writer.skills.join(", "));
  assert.match(writer.instructions, /Never invent results/);
  assert.match(writer.instructions, /^- Never add a citation, reference or acknowledgement for a tool, skill or library you used unless the person asks; cite only papers you found and checked\.$/m);
  assert.ok(catalogRole("researcher")!.skills.includes("literature-review"));
  assert.match(catalogRole("docs-writer")!.instructions, /do not stop for an outline approval unless the person asked/);
});

test("the publisher never ships without the person's approval", () => {
  const publisher = catalogRole("publisher")!;
  assert.match(publisher.instructions, /Never push, open or update a pull request, merge, tag or release without the person's approval/);
  assert.match(publisher.summary, /approves/);
  assert.equal(publisher.mode, "always");
});
