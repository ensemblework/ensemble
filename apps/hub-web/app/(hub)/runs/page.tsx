"use client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useState } from "react";
import { Held } from "@/components/motion/held";
import { RunsSkeleton } from "@/components/motion/skeletons";
import { RunPreview } from "@/components/runs/run-preview";
import { RunRow } from "@/components/runs/run-row";
import { RunQueue } from "@/components/runs/run-queue";
import { Empty, PageToolbar, QueryError } from "@/components/ui";
import { api } from "@/lib/api";
import { nestRuns } from "@/lib/run-status";
import { useModuleOn } from "@/lib/use-module";

const LIVE_JOB = new Set(["queued", "claimed", "running", "stopping", "waiting_approval"]);
/** Run history: the first page loads with the page (lib/prefetch.ts warms it); Show more adds pages of this size. */
const FIRST_PAGE = 10;
const PAGE = 25;

export default function RunsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const queueOn = useModuleOn("workspace");
  const historyOn = useModuleOn("runs");
  const [more, setMore] = useState(0);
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
  // A run that started since the first page loaded shifts the pages by one; a row is shown once.
  const rows = [...(runs.data?.runs ?? []), ...pages.flatMap((page) => page.data?.runs ?? [])].filter((run, index, all) => all.findIndex((other) => other.id === run.id) === index);
  const total = runs.data?.total ?? 0;
  const loadingMore = pages.some((page) => page.isLoading);
  const openId = params.get("run");
  const open = (id: string) => router.replace(`/runs?run=${id}`, { scroll: false });
  const close = () => router.replace("/runs", { scroll: false });
  return (
    <div className="mx-auto max-w-[1240px] px-4 pb-24 pt-5 sm:px-10">
      {queueOn ? <RunQueue /> : <PageToolbar title="Runs" />}
      {historyOn ? (
        <section className={queueOn ? "mt-10 border-t border-line pt-6" : ""} aria-label="Recent runs">
          <h2 className="mb-3 text-[16px] font-semibold">Recent runs</h2>
          {runs.error ? <QueryError error={runs.error} retry={() => void runs.refetch()} /> : <Held pending={runs.isLoading} fallback={<RunsSkeleton />}>
            {rows.length === 0 ? (
              <Empty>No runs yet. Hand a task to the agent from its page or from Today.</Empty>
            ) : (
              <>
                {nestRuns(rows).map(({ run, steps }) => (
                  <Fragment key={run.id}>
                    <RunRow run={run} onOpen={() => open(run.id)} />
                    {steps.length ? (
                      // A team's steps under the lead's turn that handed them out.
                      <div role="group" aria-label={`Steps the lead handed out in ${run.title}`} className="ml-3 border-l border-[var(--line-strong)] pl-3 sm:ml-[9px] sm:pl-4" data-testid="run-steps">
                        {steps.map((step) => (
                          <RunRow key={step.id} run={step} onOpen={() => open(step.id)} />
                        ))}
                      </div>
                    ) : null}
                  </Fragment>
                ))}
                <div className="mt-4 text-[13px]">
                  {total > rows.length ? (
                    <button type="button" className="text-accent underline-offset-2 hover:underline disabled:opacity-60" disabled={loadingMore} onClick={() => setMore(more + 1)}>
                      {loadingMore ? "Loading…" : `Show ${Math.min(PAGE, total - rows.length)} more`}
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
