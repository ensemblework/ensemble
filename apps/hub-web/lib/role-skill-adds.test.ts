import assert from "node:assert/strict";
import test from "node:test";
import { catalogSkill } from "@ensemble/skill-library";
import { clearPending, joinCatalogSkills, libraryIdFor, pendingSkills } from "./role-skill-adds.js";

const COMMIT = "9c1e7a2b3d4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b";
const github = (id: string, repo: string, path: string, catalogId?: string) => ({
  id,
  provenance: "library",
  source: { kind: "github" as const, repo, ref: "main", commit: COMMIT, path, url: `https://github.com/${repo}`, files: [], ...(catalogId ? { catalogId } : {}) },
});

test("a catalog skill already in the Library is found by its catalog id or its folder, never a Learned skill", () => {
  const debugging = catalogSkill("systematic-debugging")!;
  assert.equal(libraryIdFor(debugging, [github("a", "obra/superpowers", "skills/other"), github("b", "x/y", "z", "systematic-debugging")]), "b");
  assert.equal(libraryIdFor(debugging, [github("c", debugging.source.repo.toUpperCase(), `${debugging.source.path}/SKILL.md`)]), "c", "same repository and folder");
  assert.equal(libraryIdFor(debugging, [{ id: "d", provenance: "declared", source: null }]), null);
  assert.equal(libraryIdFor(debugging, []), null);
});

test("catalog skills are added to the Library first, then join the role; each shows as pending until then", async () => {
  clearPending();
  const plans = catalogSkill("writing-plans")!;
  const tdd = catalogSkill("test-driven-development")!;
  const order: string[] = [];
  let release: () => void = () => undefined;
  const added = new Promise<void>((resolve) => (release = resolve));
  const work = joinCatalogSkills("role-1", [plans, tdd], {
    addToLibrary: async (list) => {
      order.push(`add ${list.map((skill) => skill.id).join(",")}`);
      await added;
      return [{ catalogId: plans.id, skillId: "lib-plans" }, { catalogId: tdd.id, error: "GitHub is busy. Try again in a minute." }];
    },
    currentSkillIds: () => ["kept"],
    saveSkillIds: async (ids) => void order.push(`role ${ids.join(",")}`),
  });
  await Promise.resolve();
  assert.deepEqual(pendingSkills("role-1").map((row) => [row.catalogId, row.state]), [[plans.id, "adding"], [tdd.id, "adding"]]);
  release();
  const result = await work;
  assert.deepEqual(order, [`add ${plans.id},${tdd.id}`, "role kept,lib-plans"], "the role is saved after the Library has the skill");
  assert.deepEqual(result, { added: ["lib-plans"], failed: [tdd.id] });
  assert.deepEqual(pendingSkills("role-1").map((row) => [row.catalogId, row.state, row.error]), [[tdd.id, "failed", "GitHub is busy. Try again in a minute."]], "the failed one stays, to retry");

  // Retry: the failed skill is tried again and joins the role.
  const again = await joinCatalogSkills("role-1", [tdd], {
    addToLibrary: async () => [{ catalogId: tdd.id, skillId: "lib-tdd" }],
    currentSkillIds: () => ["kept", "lib-plans"],
    saveSkillIds: async (ids) => void order.push(`role ${ids.join(",")}`),
  });
  assert.deepEqual(again.added, ["lib-tdd"]);
  assert.equal(order.at(-1), "role kept,lib-plans,lib-tdd");
  assert.deepEqual(pendingSkills("role-1"), []);
});

test("when the role cannot be saved, the skills stay as chips to retry", async () => {
  clearPending();
  const plans = catalogSkill("writing-plans")!;
  const result = await joinCatalogSkills("role-2", [plans], {
    addToLibrary: async () => [{ catalogId: plans.id, skillId: "lib-plans" }],
    currentSkillIds: () => [],
    saveSkillIds: async () => {
      throw new Error("Role not found.");
    },
  });
  assert.deepEqual(result, { added: [], failed: [plans.id] });
  assert.deepEqual(pendingSkills("role-2").map((row) => [row.state, row.error]), [["failed", "Role not found."]]);
  clearPending();
});
