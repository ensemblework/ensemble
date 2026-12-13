/**
 * The Agents tab's sessions as a tree (docs/16 §9 The sessions): a role's thread under its lead, a fork under the thread
 * it came from, and the sub-agents a thread's turns started under that thread, as the Claude app nests side sessions.
 * Nesting comes before grouping (`groupThreads`), so a child goes wherever its parent is.
 */
import type { CodeSubAgent, CodeThread } from "./api";
import { isLive, placeKey } from "./code-agent";

/** How a nested thread relates to the thread above it. */
export type ChildRelation = "role" | "fork";

/** A thread nested under another, at `depth` (1 directly under the top thread) below it. */
export type NestedThread = { thread: CodeThread; relation: ChildRelation; parent: CodeThread; depth: number };

/** How deep nested threads indent; deeper ones line up with the last level. */
export const MAX_DEPTH = 3;

/**
 * The thread a thread nests under, when that one is listed: a role's thread under its lead; a fork under the thread it
 * came from, while both are in the same project and folder and the fork is not pinned (one the person moved or pinned
 * stands on its own).
 */
function parentOf(thread: CodeThread, byId: ReadonlyMap<string, CodeThread>, pinned: ReadonlySet<string>): { parent: CodeThread; relation: ChildRelation } | null {
  if (thread.parentId) {
    const lead = byId.get(thread.parentId);
    return lead ? { parent: lead, relation: "role" } : null;
  }
  if (!thread.forkOf || pinned.has(thread.id)) return null;
  const source = byId.get(thread.forkOf);
  if (!source || source.id === thread.id) return null;
  if ((source.project?.id ?? null) !== (thread.project?.id ?? null) || placeKey(source.place) !== placeKey(thread.place)) return null;
  return { parent: source, relation: "fork" };
}

/**
 * The listed threads as a tree: the threads that nest under none (`top`), and under each of them every thread below
 * it at any depth, each followed by its own children, oldest first. A loop or a parent not listed leaves the thread on
 * its own.
 */
export function nestThreads(threads: readonly CodeThread[], pinned: ReadonlySet<string> = new Set()): { top: CodeThread[]; children: Map<string, NestedThread[]> } {
  const byId = new Map(threads.map((row) => [row.id, row]));
  const direct = new Map<string, Array<{ thread: CodeThread; relation: ChildRelation }>>();
  const nestsUnder = new Map<string, CodeThread>();
  for (const thread of threads) {
    const found = parentOf(thread, byId, pinned);
    if (!found) continue;
    // A loop (two forks of each other) nests neither: walk up from the parent and give up on meeting this thread.
    let up: CodeThread | undefined = found.parent;
    let loop = false;
    for (let step = 0; up && step < 50; step += 1) {
      if (up.id === thread.id) {
        loop = true;
        break;
      }
      up = parentOf(up, byId, pinned)?.parent;
    }
    if (loop) continue;
    nestsUnder.set(thread.id, found.parent);
    direct.set(found.parent.id, [...(direct.get(found.parent.id) ?? []), { thread, relation: found.relation }]);
  }
  for (const [id, rows] of direct) direct.set(id, [...rows].sort((a, b) => a.thread.createdAt.localeCompare(b.thread.createdAt)));
  const top = threads.filter((row) => !nestsUnder.has(row.id));
  const children = new Map<string, NestedThread[]>();
  for (const root of top) {
    const below: NestedThread[] = [];
    const walk = (parent: CodeThread, depth: number) => {
      for (const row of direct.get(parent.id) ?? []) {
        below.push({ thread: row.thread, relation: row.relation, parent, depth });
        walk(row.thread, depth + 1);
      }
    };
    walk(root, 1);
    if (below.length) children.set(root.id, below);
  }
  return { top, children };
}

/**
 * The title a nested thread shows under its parent: a role's as it is ("Builder · Retry wrapper", the role first), a
 * fork's without its parent's title ("parent › task" shows "task", "Fork: parent" shows "Fork"). A title the person
 * renamed shows as they wrote it.
 */
export function nestedTitle(row: Pick<NestedThread, "thread" | "relation" | "parent">): string {
  const { thread, parent } = row;
  if (row.relation === "role") return thread.title;
  const prefix = `${parent.title} › `;
  if (thread.title.startsWith(prefix) && thread.title.length > prefix.length) return thread.title.slice(prefix.length);
  if (thread.title === `Fork: ${parent.title}`) return "Fork";
  return thread.title;
}

/** "parent title › child task": a nested thread's or sub-agent's whole name, for its tooltip and accessible name. */
export const treeTitle = (parent: string, child: string): string => `${parent} › ${child}`;

/** A sub-agent's title, or what it is when its agent gave none. */
export function subAgentTitle(sub: Pick<CodeSubAgent, "title" | "kind">): string {
  return sub.title?.trim() || (sub.kind === "thread" ? "Sub-agent thread" : sub.kind === "chat" ? "Sub-agent chat" : "Sub-agent");
}

/** Whether a sub-agent may still be at work: its turn is the thread's latest and still running. */
export function subAgentRunning(sub: Pick<CodeSubAgent, "jobId">, owner: Pick<CodeThread, "last">): boolean {
  return Boolean(owner.last && owner.last.id === sub.jobId && isLive(owner.last.status));
}

/** How many sub-agents a thread lists before "Show N more". */
export const SUB_AGENTS_SHOWN = 3;

/** A row under a top thread: a nested thread, or a sub-agent of the thread above it. */
export type TreeRow =
  | { kind: "thread"; key: string; row: NestedThread }
  | { kind: "sub"; key: string; sub: CodeSubAgent; owner: CodeThread; depth: number }
  | { kind: "more"; key: string; owner: CodeThread; depth: number; hidden: number };

/**
 * The rows under a top thread, in order: its sub-agents (the newest `SUB_AGENTS_SHOWN`, then "Show N more" unless
 * `expanded` has the thread), then each nested thread followed by its own sub-agents.
 */
export function treeRows(root: CodeThread, children: readonly NestedThread[], expanded: ReadonlySet<string> = new Set()): TreeRow[] {
  const rows: TreeRow[] = [];
  const subs = (owner: CodeThread, depth: number) => {
    const list = owner.subAgents ?? [];
    const shown = expanded.has(owner.id) ? list : list.slice(0, SUB_AGENTS_SHOWN);
    for (const sub of shown) rows.push({ kind: "sub", key: `sub:${owner.id}:${sub.engine}:${sub.id}`, sub, owner, depth });
    if (shown.length < list.length) rows.push({ kind: "more", key: `more:${owner.id}`, owner, depth, hidden: list.length - shown.length });
  };
  subs(root, 1);
  for (const row of children) {
    rows.push({ kind: "thread", key: `thread:${row.thread.id}`, row });
    subs(row.thread, row.depth + 1);
  }
  return rows;
}

/** "2 forks, 3 sub-agents": what folds under a thread, for its chevron. */
export function treeSummary(root: Pick<CodeThread, "subAgents">, children: readonly Pick<NestedThread, "relation">[]): string {
  const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const roles = children.filter((row) => row.relation === "role").length;
  const forks = children.filter((row) => row.relation === "fork").length;
  return [...count(roles, "role", "roles"), ...count(forks, "fork", "forks"), ...count(root.subAgents?.length ?? 0, "sub-agent", "sub-agents")].join(", ");
}
