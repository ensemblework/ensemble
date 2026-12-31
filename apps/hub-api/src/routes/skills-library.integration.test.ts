import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const user = await h.asUser();
const { NEW_SKILL_BODY } = await import("./skills.js");
const { ownerSkills, packetSource } = await import("../workspace/turn-packet.js");
const { keepRunContext } = await import("../workspace/run-context.js");
after(() => h.close());

const create = async (name: string) => {
  const response = await user.inject({ method: "POST", url: "/api/skills", payload: { name } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().skill as { id: string; slug: string; body: string; version: number };
};
const edit = async (id: string, body: string) => {
  const response = await user.inject({ method: "PATCH", url: `/api/skills/${id}`, payload: { body } });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().skill as { version: number };
};

test("a new skill starts with the two plain headings: no front matter and no rule the person never wrote", async () => {
  const skill = await create("Release notes");
  assert.equal(skill.body, NEW_SKILL_BODY);
  assert.doesNotMatch(skill.body, /^---|max-words|provenance/);
  assert.match(skill.body, /^## When to use\n/);
});

test("names that share a slug each get a skill: the second and third are numbered", async () => {
  const first = await create("Weekly digest");
  const second = await create("weekly digest!");
  const third = await create("Weekly  Digest");
  assert.deepEqual([first.slug, second.slug, third.slug], ["weekly-digest", "weekly-digest-2", "weekly-digest-3"]);
  const japanese = [await create("週報"), await create("議事録")];
  assert.notEqual(japanese[0]!.slug, japanese[1]!.slug, "names in other scripts do not collide");
});

test("a long name is cut to fit its number, so the second and third skill with it are numbered too", async () => {
  const name = "Weekly partner digest for the design partners with every open question listed";
  const slugs = [(await create(name)).slug, (await create(name)).slug, (await create(name)).slug];
  assert.equal(slugs[0]!.length, 60);
  assert.match(slugs[1]!, /-2$/);
  assert.match(slugs[2]!, /-3$/);
  assert.ok(slugs.every((slug) => slug.length <= 60));
  assert.equal(new Set(slugs).size, 3);
});

test("restore publishes a kept version under the edit lock, refuses a stale screen, keeps three versions and is in the ledger", async () => {
  const skill = await create("Incident note");
  await edit(skill.id, "Second body");
  const third = await edit(skill.id, "Third body");
  assert.equal(third.version, 3);
  const stale = await user.inject({ method: "POST", url: `/api/skills/${skill.id}/restore`, payload: { version: 1, expectedVersion: 2 } });
  assert.equal(stale.statusCode, 409, "a restore from a screen showing an older version is refused");
  const restored = await user.inject({ method: "POST", url: `/api/skills/${skill.id}/restore`, payload: { version: 1, expectedVersion: 3 } });
  assert.equal(restored.statusCode, 200, restored.body);
  const body = restored.json().skill;
  assert.equal(body.version, 4);
  assert.equal(body.body, NEW_SKILL_BODY);
  assert.deepEqual(body.versions.map((row: { version: number }) => row.version), [4, 3, 2], "three versions are kept, as after an edit");
  assert.equal(body.versions[0].note, "restored v1");
  const ledger = await h.prisma.auditLedger.findFirst({ where: { userId: user.id, action: "skill.restore" } });
  assert.ok(ledger, "the restore is recorded");
  const missing = await user.inject({ method: "POST", url: `/api/skills/${skill.id}/restore`, payload: { version: 1 } });
  assert.equal(missing.statusCode, 404, "a version no longer kept is not found");
});

test("the owner's edits are recorded as edited, not as edited by you", async () => {
  const skill = await create("Status update");
  await edit(skill.id, "Short and plain.");
  const versions = await h.prisma.skillVersion.findMany({ where: { skillId: skill.id }, orderBy: { version: "desc" } });
  assert.equal(versions[0]!.note, "edited");
});

test("a skill turned off is not given to a task's runs; a run marks the skills it was given as used", async () => {
  const on = await create("Review checklist");
  const off = await create("Old checklist");
  await h.prisma.skill.update({ where: { id: off.id }, data: { enabled: false } });
  const given = await ownerSkills(h.prisma, user.id, [on.id, off.id], { refs: false, take: 6 });
  assert.deepEqual(given.map((row) => row.id), [on.id]);

  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Ship it", createdBy: "me" } });
  const run = await h.prisma.run.create({ data: { userId: user.id, taskId: task.id, worker: "workspace" } });
  await keepRunContext(h.prisma, run.id, {
    schema: "ensemble.run-context/1",
    promptVersion: "a".repeat(12),
    skills: [{ id: on.id, name: "Review checklist", source: "owner", sha256: "b".repeat(64) }],
    parts: [],
  });
  const used = await h.prisma.skill.findUniqueOrThrow({ where: { id: on.id } });
  assert.ok(used.lastUsedAt, "Last used is written");
  assert.equal((await h.prisma.skill.findUniqueOrThrow({ where: { id: off.id } })).lastUsedAt, null);
});

test("Ensemble's own skills for agents are listed read-only, and none written for nodes", async () => {
  const response = await user.inject({ method: "GET", url: "/api/skills/ensemble" });
  assert.equal(response.statusCode, 200, response.body);
  const skills = response.json().skills as Array<{ name: string; description: string; license: string; body: string; references: string[] }>;
  const names = skills.map((skill) => skill.name);
  assert.ok(names.includes("ensemble"), "the ensemble skill is there");
  assert.ok(!names.includes("debugging"), "a skill written for nodes is not");
  assert.ok(skills.every((skill) => skill.body.trim() && skill.description && skill.license));
});

test("a thread's added skills come with its turns without an @mention, its own space's only", async () => {
  const added = await create("Changelog style");
  const other = await h.asUser();
  const theirs = await other.inject({ method: "POST", url: "/api/skills", payload: { name: "Their style" } });
  assert.equal(theirs.statusCode, 201, theirs.body);
  const thread = await h.prisma.task.create({ data: { userId: user.id, title: "Release", owner: "agent", status: "todo", sourceKind: "other", sourceRef: "code:local:release", createdBy: "me" } });
  const none = await packetSource(h.prisma, user.id, { taskId: thread.id, instructions: "Write the notes." });
  assert.deepEqual(none.skills, []);
  const source = await packetSource(h.prisma, user.id, { taskId: thread.id, instructions: "Write the notes.", context: { threadSkills: { add: [added.id, theirs.json().skill.id] } } });
  assert.deepEqual(source.skills.map((skill) => skill.id), [added.id], "another space's skill is never added");
});

test("the migration removes exactly the old generated block and leaves an edited one alone", async () => {
  const sql = readFileSync(fileURLToPath(new URL("../../prisma/migrations/20261208120000_skill_plain_bodies/migration.sql", import.meta.url)), "utf8");
  const generated = ["---", "id: digest.declared", "name: Digest", "version: 1", "provenance: declared", "scope:", "  taskTypes: []", "rules:", "  - max-words: 250", "---", "", "## When to use", "", "Mondays.", ""].join("\n");
  const edited = generated.replace("max-words: 250", "max-words: 400");
  const old = await h.prisma.skill.create({ data: { userId: user.id, slug: "old-digest", name: "Digest", body: generated, provenance: "declared", versions: { create: { version: 1, body: generated } } } });
  const kept = await h.prisma.skill.create({ data: { userId: user.id, slug: "edited-digest", name: "Edited digest", body: edited, provenance: "declared" } });
  for (const statement of sql.split(/;\s*\n/).map((part) => part.replace(/^--.*$/gm, "").trim()).filter(Boolean)) await h.prisma.$executeRawUnsafe(statement);
  assert.equal((await h.prisma.skill.findUniqueOrThrow({ where: { id: old.id } })).body, "## When to use\n\nMondays.\n");
  assert.equal((await h.prisma.skillVersion.findFirstOrThrow({ where: { skillId: old.id } })).body, "## When to use\n\nMondays.\n");
  assert.equal((await h.prisma.skill.findUniqueOrThrow({ where: { id: kept.id } })).body, edited, "a block the person changed stays");
});
