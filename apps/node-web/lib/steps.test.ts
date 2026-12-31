import assert from "node:assert/strict";
import test from "node:test";
import { activityText, durationWords, stepKind, stepsLabel, stepWords } from "./steps";

test("a tool call's kind, whichever agent made it", () => {
  assert.equal(stepKind("read_file"), "read");
  assert.equal(stepKind("mcp__github__list_issues"), "other");
  assert.equal(stepKind("Bash"), "command");
  assert.equal(stepKind("hub_web_search"), "web");
  assert.equal(stepKind("apply_patch"), "edit");
  assert.equal(stepKind("grep"), "search");
  assert.equal(stepKind("node_web_task"), "fetch");
});

test("the activity line says what the node does now, in plain words", () => {
  assert.equal(activityText(null), "Thinking…");
  assert.equal(activityText({ name: "read_file", summary: "apps/web/auth.ts" }), "Reading auth.ts…");
  assert.equal(activityText({ name: "edit", summary: "Edited `src/app.tsx` (3 lines)" }), "Editing app.tsx…");
  assert.equal(activityText({ name: "bash", summary: "pnpm test" }), "Running a command…");
  assert.equal(activityText({ name: "web_fetch", summary: "https://www.example.com/pricing?x=1" }), "Reading example.com…");
  assert.equal(activityText({ name: "gmail_search" }, "Gmail"), "Using Gmail…");
  assert.equal(activityText({ name: "Deep research" }), "Deep research…");
  assert.equal(activityText({ name: "hub_list_tasks" }), "List tasks…");
});

test("a reply's steps fold to one line", () => {
  assert.deepEqual(stepsLabel([{ name: "read_file" }, { name: "read_file" }, { name: "read_file" }]), { text: "Read 3 files", failed: 0 });
  assert.deepEqual(stepsLabel([{ name: "read_file" }, { name: "bash", state: "failed" }]), { text: "Read a file and ran a command", failed: 1 });
  assert.equal(stepsLabel([{ name: "read_file" }, { name: "bash" }, { name: "web_search" }]).text, "3 steps", "three kinds: just how many");
  assert.equal(stepsLabel([{ name: "Search papers" }, { name: "Search papers" }]).text, "Searched papers 2 times");
  assert.equal(stepsLabel([{ name: "read_file" }], 158_000).text, "Worked for 2m 38s · 1 step");
  assert.equal(stepsLabel([]).text, "0 steps");
  assert.deepEqual(stepWords({ name: "read_file", summary: "auth.ts" }), { verb: "Read", target: "auth.ts" });
  assert.deepEqual(stepWords({ name: "hub_create_task", summary: null }), { verb: "Create task", target: null });
  assert.deepEqual([500, 12_000, 185_000, 3_840_000].map(durationWords), ["1s", "12s", "3m 5s", "1h 4m"]);
});
