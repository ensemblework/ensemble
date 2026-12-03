import assert from "node:assert/strict";
import test from "node:test";
import { quickRunProfile, type RunProfile } from "@ensemble/shared-types";
import { quickAssignInput } from "./quick-assign.js";
import { leadChoice, matchRoles, sameTeam, setTeamRole, switchTeam, teamIsOn, teamLabel, teamLead, teamMembers, teamToSend, type RoleRecord } from "./roles.js";
import { differs, profileFields } from "./run-profiles.js";

const at = "2026-12-02T10:00:00Z";
function role(id: string, name: string, over: Partial<RoleRecord> = {}): RoleRecord {
  return { id, slug: id, name, summary: "", instructions: "", skillIds: [], skills: [], agent: null, model: null, effort: null, mode: "prefer", canEdit: true, leads: false, templateId: null, position: 0, createdAt: at, updatedAt: at, ...over };
}

const LEAD = role("lead", "Orchestrator", { leads: true, templateId: "orchestrator" });
const BUILDER = role("b", "Builder", { summary: "Implements a planned step", agent: "codex", model: "gpt-6.1-terra" });
const REVIEWER = role("r", "Reviewer", { mode: "always", instructions: "Rank findings Critical, Important or Minor.", skills: [{ id: "s1", name: "Code review", kind: "library", enabled: true }] });
const ROLES = [LEAD, BUILDER, REVIEWER];

test("search reads a role's name, one line, instructions and skill names", () => {
  assert.deepEqual(matchRoles(ROLES, "planned").map((row) => row.id), ["b"]);
  assert.deepEqual(matchRoles(ROLES, "critical").map((row) => row.id), ["r"]);
  assert.deepEqual(matchRoles(ROLES, "code review").map((row) => row.id), ["r"]);
  assert.deepEqual(matchRoles(ROLES, "").length, 3);
  assert.deepEqual(matchRoles(ROLES, "nothing here"), []);
});

test("the team switch turns every role on when none is chosen, and keeps the roles chosen when it goes off and on", () => {
  const on = switchTeam(null, true, ROLES);
  assert.deepEqual(on, { on: true, roleIds: ["lead", "b", "r"] });
  assert.deepEqual(teamMembers(on, ROLES).map((row) => row.name), ["Builder", "Reviewer"], "the lead's own role is not handed work");
  const off = switchTeam(setTeamRole(on, "b", false, ROLES), false, ROLES);
  assert.deepEqual(off, { on: false, roleIds: ["lead", "r"] });
  assert.equal(teamIsOn(off, ROLES), false);
  assert.deepEqual(switchTeam(off, true, ROLES), { on: true, roleIds: ["lead", "r"] }, "back on with the same roles");
  // Only the lead chosen: nothing to hand work to, so on means every role.
  assert.deepEqual(switchTeam({ on: false, roleIds: ["lead"] }, true, ROLES).roleIds, ["lead", "b", "r"]);
});

test("one role on or off keeps the role order; a deleted role drops out of what is sent", () => {
  const team = setTeamRole({ on: true, roleIds: ["r"] }, "b", true, ROLES);
  assert.deepEqual(team.roleIds, ["b", "r"]);
  assert.deepEqual(teamToSend({ on: true, roleIds: ["gone", "r"] }, ROLES), { on: true, roleIds: ["r"] });
  // With no role left to hand work to, the team goes off.
  assert.deepEqual(teamToSend({ on: true, roleIds: ["lead", "gone"] }, ROLES), { on: false, roleIds: ["lead"] });
  assert.equal(sameTeam({ on: true, roleIds: ["b", "r"] }, { on: true, roleIds: ["r", "b"] }), true);
  assert.equal(sameTeam({ on: true, roleIds: ["b"] }, null), false);
  assert.equal(sameTeam(null, { on: false, roleIds: [] }), true);
});

test("Assign's Team row reads Off, or the number of roles and their names", () => {
  assert.deepEqual(teamLabel(null, ROLES), { text: "Off", names: "" });
  assert.deepEqual(teamLabel({ on: false, roleIds: ["b"] }, ROLES), { text: "Off", names: "" });
  assert.deepEqual(teamLabel({ on: true, roleIds: ["lead", "b", "r"] }, ROLES), { text: "2 roles", names: "Builder, Reviewer" });
  assert.deepEqual(teamLabel({ on: true, roleIds: ["r"] }, ROLES), { text: "1 role", names: "Reviewer" });
});

test("a run profile's team counts as a change, and quick assign carries the default profile's team", () => {
  const profile: RunProfile = { ...quickRunProfile(), id: "p1", name: "Default", engine: "codex", team: { on: true, roleIds: ["b", "r"] } };
  const fields = profileFields(profile);
  assert.equal(differs(profile, { ...fields, team: { on: true, roleIds: ["r", "b"] } }), false, "the same roles in another order");
  assert.equal(differs(profile, { ...fields, team: undefined }), true, "the team turned off");
  assert.equal(differs({ ...profile, team: { on: false, roleIds: ["b"] } }, { ...fields, team: undefined }), false, "a team that is off is no team");
  assert.deepEqual(quickAssignInput("t1", profile).team, { on: true, roleIds: ["b", "r"] });
  assert.equal(quickAssignInput("t1", { ...profile, team: { on: false, roleIds: ["b"] } }).team, undefined);
});

test("a team's lead runs on its lead role's agent, model and thinking when that role names one, and only while the team is on", () => {
  const led = role("lead", "Orchestrator", { leads: true, agent: "codex", model: "gpt-6.1-terra", effort: "high" });
  const roles = [led, BUILDER, REVIEWER];
  assert.equal(teamLead({ on: true, roleIds: ["lead", "b"] }, roles)?.id, "lead");
  assert.deepEqual(leadChoice({ on: true, roleIds: ["lead", "b"] }, roles), { provider: "codex", model: "gpt-6.1-terra", effort: "high" });
  assert.deepEqual(leadChoice({ on: true, roleIds: ["lead", "b"] }, [{ ...led, model: null, effort: null }, BUILDER]), { provider: "codex", model: "", effort: "default" }, "the agent's own default model");
  assert.equal(leadChoice({ on: false, roleIds: ["lead", "b"] }, roles), null, "the team is off");
  assert.equal(leadChoice({ on: true, roleIds: ["lead"] }, roles), null, "no role to hand work to: no team");
  assert.equal(leadChoice({ on: true, roleIds: ["b", "r"] }, roles), null, "the lead role is not in the team");
  assert.equal(leadChoice({ on: true, roleIds: ["lead", "b"] }, ROLES), null, "the lead role names no agent: the thread's own");
});
