/**
 * Runs › Recent runs as a tree and in groups: each run under the run that started it (a team's role steps
 * under the lead's turn that handed them out, `parentRunId`), and the trees grouped by their top run's
 * Ensemble project or repository.
 */

/** Runs nest this deep; a run started further down sits at this depth, under its nearest shown ancestor. */
export const MAX_RUN_DEPTH = 3;

/** How Recent runs groups the trees, kept in this browser under `RUN_GROUPING_KEY`. */
export const RUN_GROUPINGS = ["newest", "project", "repo"] as const;
export type RunGrouping = (typeof RUN_GROUPINGS)[number];
export const RUN_GROUPING_KEY = "ensemble.runs.groupBy";
/** Runs whose children are folded away, kept in this browser. */
export const RUN_FOLDED_KEY = "ensemble.runs.folded";

export const RUN_GROUPING_LABELS: Record<RunGrouping, string> = { newest: "Newest", project: "Project", repo: "Repository" };

type TreeRow = { id: string; parentRunId?: string | null; startedAt: string };

export type RunNode<T> = { run: T; depth: number; children: Array<RunNode<T>> };

/**
 * The rows as trees: a run whose parent is in the list sits under it, children in the order they started;
 * a run whose parent is not in the list (deleted, or on a page not loaded yet) is a top run. Top runs keep
 * the list's order (newest first). Deeper than `MAX_RUN_DEPTH`, a run joins its ancestor at that depth.
 */
export function runTree<T extends TreeRow>(rows: readonly T[]): Array<RunNode<T>> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  // A run's shown parent: its own, when that is in the list and does not lead back to it.
  const parentOf = (row: T): T | null => {
    const parent = row.parentRunId && row.parentRunId !== row.id ? byId.get(row.parentRunId) : undefined;
    if (!parent) return null;
    for (let seen = new Set([row.id]), at: T | undefined = parent; at; at = at.parentRunId ? byId.get(at.parentRunId) : undefined) {
      if (seen.has(at.id)) return null;
      seen.add(at.id);
    }
    return parent;
  };
  const children = new Map<string, T[]>();
  const tops: T[] = [];
  for (const row of rows) {
    const parent = parentOf(row);
    if (parent) children.set(parent.id, [...(children.get(parent.id) ?? []), row]);
    else tops.push(row);
  }
  const build = (run: T, depth: number): RunNode<T> => {
    const below = [...(children.get(run.id) ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    if (depth < MAX_RUN_DEPTH) return { run, depth, children: below.map((child) => build(child, depth + 1)) };
    // At the deepest level, everything under this run is listed beside its own children, in start order.
    const all: T[] = [];
    const collect = (items: T[]) => {
      for (const item of items) {
        all.push(item);
        collect(children.get(item.id) ?? []);
      }
    };
    collect(below);
    return { run, depth, children: all.sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map((child) => ({ run: child, depth: depth + 1, children: [] })) };
  };
  return tops.map((run) => build(run, 0));
}

/** Every run in a tree, the top run first. */
export function treeRuns<T>(node: RunNode<T>): T[] {
  return [node.run, ...node.children.flatMap(treeRuns)];
}

type GroupRow = TreeRow & { project?: { id: string; name: string } | null; repo?: string | null };

export type RunGroup<T> = { key: string; label: string; trees: Array<RunNode<T>> };

/**
 * The trees in groups, by the top run's project or repository (a run started by another stays with it).
 * Groups come in the order of their newest top run; runs with no project or repository come last.
 * `newest` is one group of everything, as the list came.
 */
export function groupRuns<T extends GroupRow>(trees: Array<RunNode<T>>, by: RunGrouping): Array<RunGroup<T>> {
  if (by === "newest") return trees.length ? [{ key: "all", label: "", trees }] : [];
  const none = by === "project" ? "No project" : "No repository";
  const groups = new Map<string, RunGroup<T>>();
  let rest: RunGroup<T> | null = null;
  for (const tree of trees) {
    const place = by === "project" ? (tree.run.project ? { key: `project:${tree.run.project.id}`, label: tree.run.project.name } : null) : tree.run.repo ? { key: `repo:${tree.run.repo}`, label: tree.run.repo } : null;
    if (!place) {
      rest ??= { key: "none", label: none, trees: [] };
      rest.trees.push(tree);
      continue;
    }
    const group = groups.get(place.key) ?? { key: place.key, label: place.label, trees: [] };
    group.trees.push(tree);
    groups.set(place.key, group);
  }
  return [...groups.values(), ...(rest ? [rest] : [])];
}

/** The label of a parent's fold toggle: what it hides or shows. */
export function foldLabel(count: number, folded: boolean): string {
  return `${folded ? "Show" : "Hide"} ${count} ${count === 1 ? "run" : "runs"} it started`;
}

type LaneRow = { id: string; taskId: string; parent?: { taskId: string } | null };

/** A lane's card, and under it its team's role steps; `job` is null when the lead's turn is not in this lane. */
export type LaneItem<T extends LaneRow> = { key: string; job: T | null; parent: NonNullable<T["parent"]> | null; steps: T[] };

/**
 * One live lane (Needs you, Working now, Up next) with each team's role steps nested under their lead: under the
 * lead's own card when its thread has a job in the same lane, otherwise under one *Started by* line for that lead.
 * Steps of one team gather whichever of the lead's turns handed them out. An item sits where its first card was.
 */
export function laneTeams<T extends LaneRow>(jobs: readonly T[]): Array<LaneItem<T>> {
  const leads = new Map<string, T>();
  for (const job of jobs) if (!job.parent && !leads.has(job.taskId)) leads.set(job.taskId, job);
  const items: Array<LaneItem<T>> = [];
  const byKey = new Map<string, LaneItem<T>>();
  const itemFor = (key: string, make: () => LaneItem<T>) => {
    let item = byKey.get(key);
    if (!item) {
      item = make();
      byKey.set(key, item);
      items.push(item);
    }
    return item;
  };
  for (const job of jobs) {
    const team = job.parent ? job.parent.taskId : leads.get(job.taskId) === job ? job.taskId : null;
    if (!team) {
      items.push({ key: job.id, job, parent: null, steps: [] });
      continue;
    }
    const lead = leads.get(team) ?? null;
    const item = itemFor(`team:${team}`, () => ({ key: `team:${team}`, job: lead, parent: lead ? null : (job.parent as NonNullable<T["parent"]>), steps: [] }));
    if (job !== lead) item.steps.push(job);
  }
  return items;
}
