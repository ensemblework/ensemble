import assert from "node:assert/strict";
import test from "node:test";
import { branchPrefixProblem } from "./sections";

test("the branch prefix must be something git accepts at the start of a branch name", () => {
  for (const good of ["agent/", "ens-", "work/agent-", "a"]) assert.equal(branchPrefixProblem(good), null, good);
  for (const bad of ["", "  ", "my branch/", "-x", "/x", "a..b", "x~", "x:", "a//b", "x.", "@{x"]) assert.ok(branchPrefixProblem(bad), JSON.stringify(bad));
});
