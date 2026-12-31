import assert from "node:assert/strict";
import test from "node:test";
import { roleHint, roleNamed } from "./roles";
import type { NodeRole } from "./types";

const role = (name: string, summary = ""): NodeRole => ({ id: name, name, summary, leads: false, templateId: null, instructions: "", agent: null, model: null, effort: null, skillCount: 0 });

test("a role field names one of my Ensemble roles in any case, or says a new one is made", () => {
  const roles = [role("Builder", "Implements a planned step."), role("Reviewer")];
  assert.equal(roleNamed(roles, "  builder ")?.id, "Builder");
  assert.equal(roleNamed(roles, "Tester"), null);
  assert.equal(roleHint(roles, "builder"), "One of your roles in Ensemble: Implements a planned step.");
  assert.equal(roleHint(roles, "Reviewer"), "One of your roles in Ensemble.");
  assert.match(roleHint(roles, "Tester"), /^A new role: it joins your roles in Ensemble/);
  assert.match(roleHint(roles, " "), /^Pick one of your roles/);
  assert.equal(roleHint(undefined, "Tester"), "What it is in your team.", "an older Ensemble lists no roles");
});
