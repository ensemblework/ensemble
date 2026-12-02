import assert from "node:assert/strict";
import test from "node:test";
import type { CodeThread, TeamChild } from "./api";
import { bareTitle, worktreeLine, childLine, childStateOf, findingCounts, findingPlace, nestTeams, rankFindings, reportState, stripSummary, teamRound, teamToolLine, teamWorking } from "./code-team";

const at = (minute: number) => `2026-12-03T10:${String(minute).padStart(2, "0")}:00.000Z`;
const PLACE = { deviceId: "d1", deviceName: "Studio", folder: "/work/app", workdir: "/work/app" };
function thread(id: string, title: string, over: Partial<CodeThread> = {}): CodeThread {
  return { id, title, createdAt: at(0), updatedAt: at(0), turns: 1, last: null, place: PLACE, ...over };
}
function child(over: Partial<TeamChild>): TeamChild {
  return { id: "c1", title: "Retry wrapper", role: { id: "r-builder", name: "Builder" }, agent: "codex", model: "gpt-6.1-terra", state: "running", lastLine: null, needsYou: false, question: null, round: 1, isolation: "shared", branch: null, worktree: null, report: null, jobId: "j1", updatedAt: at(1), ...over };
}

test("a lead's roles' threads go under it, oldest first; one whose lead is not listed stays on its own", () => {
  const lead = thread("lead", "Add retries to the API client");
  const tester = thread("t", "Tester · Tests for retries", { parentId: "lead", role: { id: "r3", name: "Tester" }, createdAt: at(5) });
  const builder = thread("b", "Builder · Retry wrapper", { parentId: "lead", role: { id: "r1", name: "Builder" }, createdAt: at(2) });
  const orphan = thread("o", "Reviewer · Review", { parentId: "gone", role: { id: "r2", name: "Reviewer" } });
  const other = thread("x", "Fix the flaky board test");
  const { top, children } = nestTeams([tester, lead, orphan, builder, other]);
  assert.deepEqual(top.map((row) => row.id), ["lead", "o", "x"]);
  assert.deepEqual(children.get("lead")?.map((row) => row.id), ["b", "t"]);
  assert.equal(bareTitle("Builder", builder.title), "Retry wrapper");
  assert.equal(bareTitle("Builder", "Something else"), "Something else");
});

test("a child's state in the sessions comes from its latest run as the lead's team reads it", () => {
  const last = (status: NonNullable<CodeThread["last"]>["status"]) => ({ last: { id: "j", status, engine: "codex", model: "gpt-6.1-terra" } });
  assert.equal(childStateOf({ last: null }), "queued");
  assert.equal(childStateOf(last("claimed")), "queued");
  assert.equal(childStateOf(last("running")), "running");
  assert.equal(childStateOf(last("waiting_approval")), "needs_you");
  assert.equal(childStateOf(last("succeeded")), "done");
  assert.equal(childStateOf(last("cancelled")), "stopped");
  assert.equal(childStateOf(last("interrupted")), "failed");
  assert.equal(teamWorking([{ state: "done" }, { state: "needs_you" }]), true);
  assert.equal(teamWorking([{ state: "done" }, { state: "stopped" }, { state: "failed" }]), false);
});

test("the strip's summary says the round, who works and who needs you, leaving out a part with none", () => {
  const round = teamRound({ count: 1, max: 30 }, true);
  assert.deepEqual(round, { round: 2, max: 30 }, "after one wake the roles work on round 2");
  assert.deepEqual(teamRound({ count: 1, max: 30 }, false), { round: 1, max: 30 }, "with none at work, the last round");
  assert.deepEqual(teamRound({ count: 0, max: 30 }, false), { round: 1, max: 30 });
  assert.equal(teamRound(undefined, true), null);
  const team = [child({ state: "running" }), child({ id: "c2", state: "done" }), child({ id: "c3", state: "needs_you" }), child({ id: "c4", state: "queued" })];
  assert.deepEqual(stripSummary(team, round), [{ kind: "round", text: "Round 2 of 30" }, { kind: "working", text: "1 working" }, { kind: "needs", text: "1 needs you" }]);
  assert.deepEqual(stripSummary([child({ state: "queued" })], round), [{ kind: "round", text: "Round 2 of 30" }]);
});

test("each child's line: its step, its question, a finished round with what it found, or why it stopped", () => {
  const reports = [{ jobId: "j2", findings: [{ severity: "critical" as const, text: "Retries on a 401" }, { severity: "important" as const, text: "No jitter" }, { severity: "minor" as const, text: "Name" }] }];
  assert.equal(childLine(child({ state: "running", lastLine: "Fixing 2 findings from round 1 in lib/api.ts" }), reports), "Fixing 2 findings from round 1 in lib/api.ts");
  assert.equal(childLine(child({ state: "running", lastLine: null }), reports), "Working");
  assert.equal(childLine(child({ state: "done", jobId: "j2", round: 1 }), reports), "Round 1 done · 1 critical, 1 important");
  assert.equal(childLine(child({ state: "done", jobId: "j9" }), reports), "Done");
  assert.equal(childLine(child({ state: "needs_you", lastLine: "Asks: may it start the dev server on port 3000?" }), reports), "Asks: may it start the dev server on port 3000?");
  assert.equal(childLine(child({ state: "queued", lastLine: "Queued" }), reports), "Queued");
  assert.equal(childLine(child({ state: "failed", lastLine: "Failed: Codex is not signed in on this computer" }), reports), "Failed: Codex is not signed in on this computer");
  assert.equal(childLine(child({ state: "stopped" }), reports), "Stopped");
});

test("findings rank Critical, Important, Minor and name their place", () => {
  const ranked = rankFindings([
    { severity: "minor", text: "a" },
    { severity: "critical", text: "b", file: "lib/api.ts", line: 88 },
    { severity: "important", text: "c" },
    { severity: "critical", text: "d" },
  ]);
  assert.deepEqual(ranked.map((row) => row.text), ["b", "d", "c", "a"]);
  assert.deepEqual(findingCounts(ranked), { critical: 2, important: 1, minor: 1 });
  assert.equal(findingPlace({ file: "lib/api.ts", line: 88 }), "lib/api.ts:88");
  assert.equal(findingPlace({ file: "lib/api.ts" }), "lib/api.ts");
  assert.equal(findingPlace({}), null);
  assert.equal(reportState({ outcome: "done" }), "done");
  assert.equal(reportState({ outcome: "stopped" }), "stopped");
  assert.equal(reportState({ outcome: "failed" }), "failed");
  const tree = { name: "team-x", branch: "team/builder-1a2b" };
  assert.equal(worktreeLine(null), null);
  assert.equal(worktreeLine({ ...tree, state: "active", reason: null }), "Works in its own worktree on team/builder-1a2b");
  assert.equal(worktreeLine({ ...tree, state: "removed", reason: null }), "Merged from team/builder-1a2b; its worktree is removed");
  assert.equal(worktreeLine({ ...tree, state: "kept", reason: "It has changes that are not committed." }), "Worktree kept on team/builder-1a2b: It has changes that are not committed");
});

test("a lead's hand-offs read as plain lines, whatever prefix its agent puts on the tool", () => {
  const roleOf = (id: string) => (id === "c1" ? "Builder" : null);
  assert.deepEqual(teamToolLine("mcp__ensemble__ensemble_delegate", JSON.stringify({ role: "builder", task: "Add a retry wrapper.\nWith backoff.", title: "Retry wrapper" }), JSON.stringify({ id: "c1", role: "Builder", status: "queued" }), roleOf), { label: "Handed to Builder", detail: "Retry wrapper", failed: false });
  assert.deepEqual(teamToolLine("ensemble_delegate", JSON.stringify({ role: "tester", task: "Write tests for the retries.\nCover a 401." }), "", roleOf), { label: "Handed to Tester", detail: "Write tests for the retries.", failed: false });
  assert.deepEqual(teamToolLine("ensemble_delegate", JSON.stringify({ role: "codexer", task: "x" }), JSON.stringify({ error: "Codexer runs on Codex, which is not signed in on Studio. Sign in there, or change the role's agent." }), roleOf), {
    label: "Could not hand a step to Codexer",
    detail: "Codexer runs on Codex, which is not signed in on Studio. Sign in there, or change the role's agent.",
    failed: true,
  });
  assert.deepEqual(teamToolLine("ensemble-ensemble_message_role", JSON.stringify({ id: "c1", message: "Fix the 401 retry.\nThen run the tests." }), "{}", roleOf), { label: "Sent to Builder", detail: "Fix the 401 retry.", failed: false });
  assert.deepEqual(teamToolLine("ensemble_team", JSON.stringify({ plan: [{ title: "a" }, { title: "b" }] }), "{}", roleOf), { label: "Updated the team's plan", detail: "2 steps", failed: false });
  assert.deepEqual(teamToolLine("ensemble_team", "{}", "{}", roleOf), { label: "Checked on the team", detail: null, failed: false });
  assert.equal(teamToolLine("mcp__ensemble__ensemble_search", "{}", "", roleOf), null);
  assert.equal(teamToolLine("Bash", "{}", "", roleOf), null);
});
