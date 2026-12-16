import assert from "node:assert/strict";
import test from "node:test";
import { foldLabel, groupRuns, laneTeams, MAX_RUN_DEPTH, runTree, treeRuns, type RunNode } from "./run-tree.js";

type Row = { id: string; startedAt: string; parentRunId?: string | null; project?: { id: string; name: string } | null; repo?: string | null };
const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 10, minute)).toISOString();
const row = (id: string, minute: number, parentRunId: string | null = null, place: Partial<Row> = {}): Row => ({ id, startedAt: at(minute), parentRunId, ...place });
const shape = (nodes: Array<RunNode<Row>>): unknown => nodes.map((node) => (node.children.length ? [node.run.id, shape(node.children)] : node.run.id));

test("runs sit under the run that started them, at any depth, children in the order they started", () => {
  // Newest first, as Runs lists them.
  const rows = [row("review", 9, "lead"), row("fix", 8, "build"), row("build", 2, "lead"), row("lead", 1), row("other", 0)];
  assert.deepEqual(shape(runTree(rows)), [["lead", [["build", ["fix"]], "review"]], "other"]);
  assert.deepEqual(runTree(rows)[0]!.children.map((child) => child.depth), [1, 1]);
});

test("a run whose parent is not listed is a top run, and a loop of parents never hangs", () => {
  assert.deepEqual(shape(runTree([row("orphan", 3, "on-a-later-page"), row("self", 2, "self")])), ["orphan", "self"]);
  assert.deepEqual(shape(runTree([row("a", 2, "b"), row("b", 1, "a"), row("c", 0, "a")])), ["a", "b", "c"]);
});

test(`nesting stops at depth ${MAX_RUN_DEPTH}: deeper runs join their ancestor there, in start order`, () => {
  const rows = [row("d5", 6, "d4"), row("d4", 5, "d3"), row("d3b", 7, "d2"), row("d3", 4, "d2"), row("d2", 3, "d1"), row("d1", 2, "top"), row("top", 1)];
  const [top] = runTree(rows);
  assert.deepEqual(shape([top!]), [["top", [["d1", [["d2", [["d3", ["d4", "d5"]], "d3b"]]]]]]]);
  const d3 = top!.children[0]!.children[0]!.children[0]!;
  assert.equal(d3.depth, MAX_RUN_DEPTH);
  assert.deepEqual(d3.children.map((child) => [child.run.id, child.depth, child.children.length]), [["d4", MAX_RUN_DEPTH + 1, 0], ["d5", MAX_RUN_DEPTH + 1, 0]]);
  assert.deepEqual(treeRuns(top!).map((run) => run.id), ["top", "d1", "d2", "d3", "d4", "d5", "d3b"]);
});

test("groups by the top run's project or repository, newest group first, the rest last; a child stays with its parent", () => {
  const app = { id: "p-app", name: "App" };
  const site = { id: "p-site", name: "Website" };
  const rows = [
    row("loose", 9),
    row("site-run", 8, null, { project: site, repo: "acme/site" }),
    row("child", 7, "lead", { project: null, repo: null }),
    row("lead", 6, null, { project: app, repo: "acme/app" }),
    row("app-old", 1, null, { project: app, repo: "acme/app" }),
  ];
  const trees = runTree(rows);
  const byProject = groupRuns(trees, "project");
  assert.deepEqual(byProject.map((group) => [group.label, group.trees.map((tree) => tree.run.id)]), [["Website", ["site-run"]], ["App", ["lead", "app-old"]], ["No project", ["loose"]]]);
  assert.deepEqual(byProject[1]!.trees[0]!.children.map((child) => child.run.id), ["child"], "the child keeps its place under its lead");
  assert.deepEqual(groupRuns(trees, "repo").map((group) => group.label), ["acme/site", "acme/app", "No repository"]);
  assert.deepEqual(groupRuns(trees, "newest").map((group) => [group.key, group.trees.length]), [["all", 4]]);
  assert.deepEqual(groupRuns([], "project"), []);
});

test("the fold says what it hides or shows", () => {
  assert.equal(foldLabel(1, false), "Hide 1 run it started");
  assert.equal(foldLabel(3, true), "Show 3 runs it started");
});

type Card = { id: string; taskId: string; parent?: { taskId: string; title: string } | null };
const card = (id: string, taskId: string, lead?: string): Card => ({ id, taskId, parent: lead ? { taskId: lead, title: `Lead ${lead}` } : null });
const lanes = (jobs: Card[]) => laneTeams(jobs).map((item) => [item.job?.id ?? `by ${item.parent?.taskId}`, item.steps.map((step) => step.id)]);

test("a live lane nests a team's role steps under the lead's card when it is in the lane, else under one line for the lead", () => {
  // The lead's card leads its team, wherever its steps came in the lane.
  assert.deepEqual(lanes([card("review", "t-review", "lead"), card("other", "t-other"), card("lead-turn", "lead"), card("build", "t-build", "lead")]), [
    ["lead-turn", ["review", "build"]],
    ["other", []],
  ]);
  // The lead's turn is not in this lane: one Started by item per lead, steps of two leads apart.
  const items = laneTeams([card("a", "t-a", "lead-1"), card("x", "t-x"), card("b", "t-b", "lead-2"), card("c", "t-c", "lead-1")]);
  assert.deepEqual(items.map((item) => [item.job?.id ?? `by ${item.parent?.taskId}`, item.steps.map((step) => step.id)]), [
    ["by lead-1", ["a", "c"]],
    ["x", []],
    ["by lead-2", ["b"]],
  ]);
  assert.equal(items[0]!.parent?.title, "Lead lead-1");
  assert.deepEqual(lanes([]), []);
});
