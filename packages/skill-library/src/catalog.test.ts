import assert from "node:assert/strict";
import test from "node:test";
import { CATALOG, CATALOG_CATEGORIES, catalogRole, catalogSkill, catalogSkillsIn } from "./catalog.js";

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
