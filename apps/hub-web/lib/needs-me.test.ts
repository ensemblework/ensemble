import test from "node:test";
import assert from "node:assert/strict";
import { inputFields, leftLabel, needsMeCount, toolVerb } from "./needs-me";

test("one Needs me count for every surface: the API's total, or its parts from an older API", () => {
  assert.equal(needsMeCount({ needsMe: 3, approvals: 1, decisions: 1 }), 3, "waiting tasks are in the total");
  assert.equal(needsMeCount({ approvals: 1, decisions: 2, nodeApprovals: 1 }), 4);
  assert.equal(needsMeCount(undefined), 0);
});

test("a request's tool reads as a plain verb, never its developer name", () => {
  assert.equal(toolVerb("outside-read"), "read a folder outside its own");
  assert.equal(toolVerb("outside"), "work in a folder outside its own");
  assert.equal(toolVerb("gh"), "use GitHub");
  assert.equal(toolVerb("git push"), "push its changes");
  assert.equal(toolVerb("Bash"), "run a command");
  assert.equal(toolVerb("Bash (outside the sandbox)"), "run a command outside the sandbox");
  assert.equal(toolVerb("program:brew"), "run brew");
  assert.equal(toolVerb("mcp__github__create_pull_request"), "create pull request in GitHub");
  assert.equal(toolVerb("MCP: create_issue"), "create issue");
  assert.equal(toolVerb("WebFetch"), "open a web page");
  assert.equal(toolVerb("someNewTool"), "use some new tool");
  assert.equal(toolVerb(""), "use a tool");
  for (const name of ["outside-read", "gh", "mcp__github__create_pull_request", "Bash (outside the sandbox)"]) assert.doesNotMatch(toolVerb(name), /__|-read|\(/);
});

test("a tool's input reads as labelled lines, not JSON", () => {
  assert.deepEqual(inputFields({ repo: "fieldnote/relay", head: "ensemble/x", base: "main", draft: false, labels: ["bug", "relay"], empty: "" }), [
    { label: "Repository", value: "fieldnote/relay" },
    { label: "Head", value: "ensemble/x" },
    { label: "Base", value: "main" },
    { label: "Draft", value: "No" },
    { label: "Labels", value: "bug, relay" },
  ]);
  assert.deepEqual(inputFields({ file_path: "/src/a.ts", maxResults: 5, options: { recursive: true, deep: { no: 1 } } }), [
    { label: "File", value: "/src/a.ts" },
    { label: "Max results", value: "5" },
    { label: "Options", value: "Recursive: Yes" },
  ]);
  assert.deepEqual(inputFields(undefined), []);
});

test("the time left is short enough for a phone", () => {
  assert.equal(leftLabel(23 * 3600 + 20 * 60), "23 h left");
  assert.equal(leftLabel(3 * 86400), "3 d left");
  assert.equal(leftLabel(30 * 60), "30 min left");
  assert.equal(leftLabel(20), "Less than a minute left");
  for (const seconds of [86400, 7200, 600]) assert.ok(leftLabel(seconds).length <= 12, leftLabel(seconds));
});
