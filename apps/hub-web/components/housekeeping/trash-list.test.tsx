import "../ui-test-dom.js";
import test from "node:test";
import assert from "node:assert/strict";
import { restoredAll } from "./trash-list";

test("Restore all says what came back and how many roles stayed in Trash, and why", () => {
  assert.equal(restoredAll({ restored: 3 }), "Restored 3 items.");
  assert.equal(restoredAll({ restored: 0 }), "Nothing was restored.");
  assert.equal(restoredAll({ restored: 4, rolesLeft: 2 }), "Restored 4 items. 2 roles stayed in Trash: a space can have up to 100 roles. Delete some to make room.");
  assert.equal(restoredAll({ restored: 0, rolesLeft: 1 }), "Nothing was restored. 1 role stayed in Trash: a space can have up to 100 roles. Delete some to make room.");
});
