import test from "node:test";
import assert from "node:assert/strict";
import { decidedSeenKey, decidedUnread, inputFields, leftLabel, needsMeCount, toolVerb } from "./needs-me";

test("one Needs me count for every surface: the API's total, or its parts from an older API", () => {
  assert.equal(needsMeCount({ needsMe: 3, approvals: 1, decisions: 1 }), 3, "waiting tasks are in the total");
  assert.equal(needsMeCount({ approvals: 1, decisions: 2, nodeApprovals: 1 }), 4);
  assert.equal(needsMeCount(undefined), 0);
});

test("Decided for you is unread when a question was answered after the person last opened it", () => {
  const at = "2026-12-13T09:00:00.000Z";
  assert.equal(decidedUnread(null, null), false, "nothing there, no dot");
  assert.equal(decidedUnread(at, null), true, "never opened");
  assert.equal(decidedUnread(at, "2026-12-13T08:59:59.000Z"), true, "a newer answer since");
  assert.equal(decidedUnread(at, at), false, "seen");
  assert.equal(decidedUnread(at, "2026-12-13T10:00:00.000Z"), false);
  assert.equal(decidedUnread("not a date", null), false);
  assert.equal(decidedUnread(at, "garbage"), true, "an unreadable mark counts as never opened");
  assert.notEqual(decidedSeenKey("a"), decidedSeenKey("b"), "each space keeps its own");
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
  assert.deepEqual(inputFields({ file_path: "/src/a.ts", maxResults: 5, options: { recursive: true, depth: 2 } }), [
    { label: "File", value: "/src/a.ts" },
    { label: "Max results", value: "5" },
    { label: "Options", value: "Recursive: Yes · Depth: 2" },
  ]);
  assert.deepEqual(inputFields(undefined), []);
});

test("nothing a request would write is hidden: a value nested deeper shows as compact JSON", () => {
  // A Notion page: what the person allows includes the title inside the properties.
  const notion = { parent: { database_id: "db-1" }, properties: { Name: { title: [{ text: { content: "Q3 plan" } }] } }, children: [{ paragraph: { text: "Draft" } }] };
  assert.deepEqual(inputFields(notion), [
    { label: "Parent", value: "Database id: db-1" },
    { label: "Properties", value: '{"Name":{"title":[{"text":{"content":"Q3 plan"}}]}}' },
    { label: "Children", value: '[{"paragraph":{"text":"Draft"}}]' },
  ]);
  assert.deepEqual(inputFields({ mixed: { flag: true, inner: { keep: "me" } }, list: [1, { two: 2 }] }), [
    { label: "Mixed", value: '{"flag":true,"inner":{"keep":"me"}}' },
    { label: "List", value: '[1,{"two":2}]' },
  ]);
  for (const field of inputFields(notion)) assert.ok(field.value.length > 0);
});

test("the time left is short enough for a phone", () => {
  assert.equal(leftLabel(23 * 3600 + 20 * 60), "23 h left");
  assert.equal(leftLabel(3 * 86400), "3 d left");
  assert.equal(leftLabel(30 * 60), "30 min left");
  assert.equal(leftLabel(20), "Less than a minute left");
  for (const seconds of [86400, 7200, 600]) assert.ok(leftLabel(seconds).length <= 12, leftLabel(seconds));
});

test("an ask's timer in words: held in the thread, Ensemble's pick, left to the agent, a form cancelled, or nothing", async () => {
  const { askTimerNote } = await import("./needs-me");
  const now = Date.parse("2026-12-03T10:00:00Z");
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const base = { status: "pending" as const, holdUntil: null, surfacedAt: at(-1), decideAt: at(45), recommendedByAgent: true, detail: { recommended: "exports" } };
  assert.equal(askTimerNote({ ...base, holdUntil: at(1), surfacedAt: null, decideAt: null }, now), "Goes to Needs me in 60s if you don't answer here", "an ask waits in its thread for 1 minute");
  assert.equal(askTimerNote(base, now), "Ensemble picks the recommended option in 45 min if nobody answers");
  assert.equal(askTimerNote({ ...base, decideAt: at(120) }, now), "Ensemble picks the recommended option in about 2 h if nobody answers");
  assert.equal(askTimerNote({ ...base, recommendedByAgent: false }, now), "Ensemble leaves it to the agent in 45 min if nobody answers");
  assert.equal(askTimerNote({ ...base, recommendedByAgent: null }, now), "Ensemble leaves it to the agent in 45 min if nobody answers", "an older computer: not known");
  assert.equal(askTimerNote({ ...base, recommendedByAgent: false, detail: { recommended: "exports", form: true } }, now), "Ensemble cancels the form in 45 min if nobody answers");
  assert.equal(askTimerNote({ ...base, decideAt: null }, now), null, "a permission, or Always wait: it waits for you");
  assert.equal(askTimerNote({ ...base, status: "decided" }, now), null);
});
