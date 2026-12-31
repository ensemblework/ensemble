import assert from "node:assert/strict";
import test from "node:test";
import { setSkillAdded, setSkillOn, setSuggest, skillIsAdded, skillIsOn, skillsLabel } from "./thread-skills.js";

test("a choice back at the defaults is none, so the turn sends nothing", () => {
  const off = setSkillOn(null, "diagrams", false);
  assert.deepEqual(off, { off: ["diagrams"] });
  assert.equal(setSkillOn(off, "diagrams", true), null);
  assert.equal(setSuggest(setSuggest(null, false), true), null);
  assert.equal(skillsLabel(null), "As Ensemble picks them");
});

test("adding one of the owner's skills switches it back on, and switching it off takes it off the added list", () => {
  const added = setSkillAdded(setSkillOn(null, "s1", false), "s1", true);
  assert.deepEqual(added, { add: ["s1"] });
  assert.equal(skillIsAdded(added, "s1"), true);
  const off = setSkillOn(added, "s1", false);
  assert.deepEqual(off, { off: ["s1"] });
  assert.equal(skillIsOn(off, "s1"), false);
  assert.equal(skillsLabel({ add: ["a"], off: ["b", "c"], suggest: false }), "1 added, 2 off, no suggestions");
});

test("a run profile's skills choice counts as a change, in any order", async () => {
  const { quickRunProfile } = await import("@ensemble/shared-types");
  const { differs, profileFields } = await import("./run-profiles.js");
  const profile = { ...quickRunProfile(), id: "p1", name: "Default", skills: { off: ["a", "b"] } };
  const fields = profileFields(profile);
  assert.equal(differs(profile, { ...fields, skills: { off: ["b", "a"] } }), false);
  assert.equal(differs(profile, { ...fields, skills: undefined }), true);
  assert.equal(differs({ ...profile, skills: { suggest: true } }, { ...fields, skills: undefined }), false, "a choice that changes nothing is none");
});
