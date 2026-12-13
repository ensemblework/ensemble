import assert from "node:assert/strict";
import test from "node:test";
import type { CodeSubAgent, CodeThread } from "./api";
import { nestThreads, nestedTitle, subAgentRunning, subAgentTitle, treeRows, treeSummary, treeTitle } from "./code-tree";

const at = (minute: number) => `2026-12-13T10:${String(minute).padStart(2, "0")}:00.000Z`;
const PLACE = { deviceId: "d1", deviceName: "Studio", folder: "/work/app", workdir: "/work/app" };
function thread(id: string, title: string, over: Partial<CodeThread> = {}): CodeThread {
  return { id, title, createdAt: at(0), updatedAt: at(0), turns: 1, last: null, place: PLACE, ...over };
}
function sub(id: string, jobId: string, over: Partial<CodeSubAgent> = {}): CodeSubAgent {
  return { id, kind: "inside", engine: "claude-code", title: `Look into ${id}`, model: null, jobId, at: at(1), ...over };
}

test("roles and forks nest under the thread they came from, at any depth, each followed by its own children", () => {
  const lead = thread("lead", "Add retries");
  const builder = thread("b", "Builder · Retry wrapper", { parentId: "lead", role: { id: "r1", name: "Builder" }, createdAt: at(3) });
  const fork = thread("f", "Add retries › Try exponential backoff", { forkOf: "lead", createdAt: at(2) });
  const forkOfFork = thread("ff", "Add retries › Try exponential backoff › Cap at 5", { forkOf: "f", createdAt: at(4) });
  const other = thread("x", "Fix the flaky board test");
  const { top, children } = nestThreads([forkOfFork, builder, lead, other, fork]);
  assert.deepEqual(top.map((row) => row.id), ["lead", "x"]);
  assert.deepEqual(children.get("lead")?.map((row) => [row.thread.id, row.relation, row.depth, row.parent.id]), [
    ["f", "fork", 1, "lead"],
    ["ff", "fork", 2, "f"],
    ["b", "role", 1, "lead"],
  ]);
  assert.equal(children.has("x"), false);
});

test("a fork the person moved or pinned stands on its own; so does one whose thread is not listed, and a loop", () => {
  const source = thread("s", "Plan the checkout", { project: { id: "p1", name: "Billing" } });
  const moved = thread("m", "Plan the checkout › Stripe", { forkOf: "s", project: { id: "p2", name: "Docs" } });
  const elsewhere = thread("e", "Plan the checkout › Elsewhere", { forkOf: "s", project: { id: "p1", name: "Billing" }, place: { ...PLACE, folder: "/work/other" } });
  const pinned = thread("p", "Plan the checkout › Pinned", { forkOf: "s", project: { id: "p1", name: "Billing" } });
  const orphan = thread("o", "Gone › Orphan", { forkOf: "gone" });
  const a = thread("a", "A", { forkOf: "c" });
  const c = thread("c", "C", { forkOf: "a" });
  const { top, children } = nestThreads([source, moved, elsewhere, pinned, orphan, a, c], new Set(["p"]));
  assert.deepEqual(top.map((row) => row.id), ["s", "m", "e", "p", "o", "a", "c"]);
  assert.equal(children.size, 0);
});

test("a nested fork shows its own task; a role keeps its role; a renamed child shows its name", () => {
  const parent = thread("lead", "Add retries");
  const fork = thread("f", "Add retries › Try backoff", { forkOf: "lead" });
  const old = thread("o", "Fork: Add retries", { forkOf: "lead" });
  const renamed = thread("r", "My own experiment", { forkOf: "lead" });
  const role = thread("b", "Builder · Retry wrapper", { parentId: "lead", role: { id: "r1", name: "Builder" } });
  assert.equal(nestedTitle({ thread: fork, relation: "fork", parent }), "Try backoff");
  assert.equal(nestedTitle({ thread: old, relation: "fork", parent }), "Fork");
  assert.equal(nestedTitle({ thread: renamed, relation: "fork", parent }), "My own experiment");
  assert.equal(nestedTitle({ thread: role, relation: "role", parent }), "Builder · Retry wrapper");
  assert.equal(treeTitle(parent.title, "Try backoff"), "Add retries › Try backoff");
});

test("sub-agents list under their thread, newest first, three before Show more, and run while their turn does", () => {
  const live = { id: "j2", status: "running" as const, engine: "claude-code", model: "opus" };
  const root = thread("lead", "Add retries", { last: live, subAgents: [sub("s4", "j2"), sub("s3", "j2"), sub("s2", "j1"), sub("s1", "j1")] });
  const fork = thread("f", "Add retries › Backoff", { forkOf: "lead", subAgents: [sub("k1", "j9", { kind: "thread", engine: "codex", title: null })] });
  const { children } = nestThreads([root, fork]);
  const below = children.get("lead") ?? [];
  const rows = treeRows(root, below);
  assert.deepEqual(rows.map((row) => row.kind === "thread" ? `thread:${row.row.thread.id}` : row.kind === "sub" ? `sub:${row.sub.id}@${row.depth}` : `more:${row.hidden}`), ["sub:s4@1", "sub:s3@1", "sub:s2@1", "more:1", "thread:f", "sub:k1@2"]);
  assert.equal(treeRows(root, below, new Set(["lead"])).filter((row) => row.kind === "sub").length, 5);
  assert.equal(subAgentRunning(sub("s4", "j2"), root), true);
  assert.equal(subAgentRunning(sub("s1", "j1"), root), false);
  assert.equal(subAgentRunning(sub("s4", "j2"), { last: { ...live, status: "succeeded" } }), false);
  assert.equal(subAgentTitle({ title: null, kind: "thread" }), "Sub-agent thread");
  assert.equal(subAgentTitle({ title: " Find the retry code ", kind: "inside" }), "Find the retry code");
  assert.equal(treeSummary(root, below), "1 fork, 4 sub-agents");
  assert.equal(treeSummary(thread("x", "X"), [{ relation: "role" }, { relation: "role" }]), "2 roles");
});
