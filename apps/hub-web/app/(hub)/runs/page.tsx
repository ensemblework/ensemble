"use client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Held } from "@/components/motion/held";
import { RunsSkeleton } from "@/components/motion/skeletons";
import { RunPreview } from "@/components/runs/run-preview";
import { RunRow } from "@/components/runs/run-row";
import { RunQueue } from "@/components/runs/run-queue";
import { Empty, PageToolbar, QueryError, Segmented } from "@/components/ui";
import { api, type RunSummary } from "@/lib/api";
import { plural } from "@/lib/format";
import { usePersistentState, useStoredChoice } from "@/lib/prefs";
import { groupRuns, RUN_FOLDED_KEY, RUN_GROUPING_KEY, RUN_GROUPING_LABELS, RUN_GROUPINGS, runTree, treeRuns, type RunGrouping, type RunNode } from "@/lib/run-tree";
import { useModuleOn } from "@/lib/use-module";

const LIVE_JOB = new Set(["queued", "claimed", "running", "stopping", "waiting_approval"]);
/** Run history: the first page loads with the page (lib/prefetch.ts warms it); Show more adds pages of this size, counted in runs nothing listed started. */
const FIRST_PAGE = 10;
const PAGE = 25;

export default function RunsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const queueOn = useModuleOn("workspace");
  const historyOn = useModuleOn("runs");
  const [more, setMore] = useState(0);
  const [grouping, setGrouping] = useStoredChoice<RunGrouping>(RUN_GROUPING_KEY, "newest", RUN_GROUPINGS);
  const [folded, setFolded] = usePersistentState<string[]>(RUN_FOLDED_KEY, []);
  const toggleFold = (id: string) => setFolded((prev) => (prev.includes(id) ? prev.filter((other) => other !== id) : [...prev, id].slice(-200)));
  const runs = useQuery({
    queryKey: ["runs", false],
    queryFn: () => api.runs(FIRST_PAGE),
    enabled: historyOn,
    refetchInterval: (query) => (query.state.data?.runs.some((run) => !run.endedAt && (!run.jobStatus || LIVE_JOB.has(run.jobStatus))) ? 5000 : false),
  });
  const pages = useQueries({
    queries: Array.from({ length: more }, (_, index) => {
      const skip = FIRST_PAGE + index * PAGE;
      return { queryKey: ["runs", "page", skip], queryFn: () => api.runs(PAGE, skip), enabled: historyOn };
    }),
  });
  // A run that started since the first page loaded shifts the pages by one; a row is shown once. A page holds runs
  // nothing listed started, each with the runs it started, so a team's steps come with their lead whenever they started.
  const rows = [...(runs.data?.runs ?? []), ...pages.flatMap((page) => page.data?.runs ?? [])].filter((run, index, all) => all.findIndex((other) => other.id === run.id) === index);
  const total = runs.data?.total ?? 0;
  const shown = (runs.data?.tops ?? 0) + pages.reduce((count, page) => count + (page.data?.tops ?? 0), 0);
  const loadingMore = pages.some((page) => page.isLoading);
  const openId = params.get("run");
  const open = (id: string) => router.replace(`/runs?run=${id}`, { scroll: false });
  const close = () => router.replace("/runs", { scroll: false });
  return (
    <div className="mx-auto max-w-[1240px] px-4 pb-24 pt-5 sm:px-10">
      {queueOn ? <RunQueue /> : <PageToolbar title="Runs" />}
      {historyOn ? (
        <section className={queueOn ? "mt-10 border-t border-line pt-6" : ""} aria-label="Recent runs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold">Recent runs</h2>
            {rows.length ? <Segmented<RunGrouping> label="Group runs by" value={grouping} options={RUN_GROUPINGS.map((id) => ({ id, label: RUN_GROUPING_LABELS[id] }))} onChange={setGrouping} /> : null}
          </div>
          {runs.error ? <QueryError error={runs.error} retry={() => void runs.refetch()} /> : <Held pending={runs.isLoading} fallback={<RunsSkeleton />}>
            {rows.length === 0 ? (
              <Empty>No runs yet. Hand a task to the agent from its page or from Today.</Empty>
            ) : (
              <>
                {groupRuns(runTree(rows), grouping).map((group) => (
                  <section key={group.key} aria-label={group.label || undefined} className={group.label ? "mb-5" : undefined} data-testid="run-group">
                    {group.label ? (
                      <h3 className="mb-1 flex items-baseline gap-2 px-2 text-[13px] font-semibold">
                        <span className="min-w-0 truncate">{group.label}</span>
                        <span className="shrink-0 text-[12px] font-normal text-muted">{plural(group.trees.reduce((count, tree) => count + treeRuns(tree).length, 0), "run")}</span>
                      </h3>
                    ) : null}
                    {group.trees.map((tree) => (
                      <RunTreeRows key={tree.run.id} node={tree} folded={folded} onToggle={toggleFold} onOpen={open} />
                    ))}
                  </section>
                ))}
                <div className="mt-4 text-[13px]">
                  {total > shown ? (
                    <button type="button" className="text-accent underline-offset-2 hover:underline disabled:opacity-60" disabled={loadingMore} onClick={() => setMore(more + 1)}>
                      {loadingMore ? "Loading…" : `Show ${Math.min(PAGE, total - shown)} more`}
                    </button>
                  ) : (
                    <span className="text-muted">That is every run.</span>
                  )}
                </div>
              </>
            )}
          </Held>}
        </section>
      ) : null}
      {historyOn && openId ? <RunPreview key={openId} runId={openId} onClose={close} /> : null}
    </div>
  );
}

const isLive = (run: RunSummary) => !run.endedAt && (!run.jobStatus || LIVE_JOB.has(run.jobStatus));

/**
 * A run and, under it, the runs it started. Its fold hides them, kept in this browser; they show anyway while
 * one of them works. A top run that another run started links to that run.
 */
function RunTreeRows({ node, folded, onToggle, onOpen }: { node: RunNode<RunSummary>; folded: string[]; onToggle: (id: string) => void; onOpen: (id: string) => void }) {
  const { run, children } = node;
  const working = children.some((child) => treeRuns(child).some(isLive));
  const hidden = folded.includes(run.id) && !working;
  return (
    <>
      <RunRow run={run} onOpen={() => onOpen(run.id)} showParent={node.depth === 0} fold={children.length ? { count: children.length, folded: hidden, onToggle: () => onToggle(run.id) } : undefined} />
      {children.length && !hidden ? (
        <div role="group" aria-label={`Runs ${run.title} started`} className="ml-3 border-l border-[var(--line-strong)] pl-3 sm:ml-[9px] sm:pl-4" data-testid="run-steps">
          {children.map((child) => (
            <RunTreeRows key={child.run.id} node={child} folded={folded} onToggle={onToggle} onOpen={onOpen} />
          ))}
        </div>
      ) : null}
    </>
  );
}
