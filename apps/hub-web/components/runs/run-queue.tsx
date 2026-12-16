"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OctagonX, Play, Settings2, UsersRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AssignDialog } from "@/components/agent/assign-dialog";
import { JobCard } from "@/components/agent/job-card";
import { useToast } from "@/components/toast";
import { Held } from "@/components/motion/held";
import { InfoTip, PageToolbar, QueryError, Skeleton, cx } from "@/components/ui";
import { ApiError, api, type AgentJob, type WorkspaceBoard } from "@/lib/api";
import { plural } from "@/lib/format";
import { useSpaceAccess } from "@/lib/access";
import { laneTeams } from "@/lib/run-tree";
import { useModuleOn } from "@/lib/use-module";
import { usePeek } from "@/components/shell/peek";
import { ShareButton } from "@/components/sharing/share-dialog";

/** Up next shows this many cards until the person asks for the rest. */
export const UP_NEXT_SHOWN = 3;

/**
 * Lanes come in order of urgency (Needs you, Working now, Up next): so they stack, sit two to a row and
 * are read by keyboard and screen reader. Where all three fit (xl) they show in the queue's own order.
 */
const LANE_ORDER = { next: "xl:order-1", working: "xl:order-2", needs: "xl:order-3" } as const;

function Lane({ title, count, action, order, empty, children }: { title: string; count: number; action?: React.ReactNode; order: string; empty: string; children: React.ReactNode }) {
  return (
    <section className={cx("min-w-0", order)} aria-label={title}>
      <div className="mb-2 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        <span className="shrink-0 text-[12px] text-muted">{count}</span>
        {action ? <span className="ml-auto">{action}</span> : null}
      </div>
      <div className="space-y-2">{count ? children : <div className="rounded-md border border-dashed border-line px-3 py-2.5 text-[12.5px] text-muted">{empty}</div>}</div>
    </section>
  );
}

/** How the lead stands, beside its *Started by* line, when its turn is live in another lane. */
const LEAD_STATE: Record<string, string> = { waiting_approval: "Lead needs you", running: "Lead working", claimed: "Lead working", stopping: "Lead stopping", queued: "Lead queued" };

/**
 * A lane's cards, with a team's role steps nested under their lead (`laneTeams`): under the lead's card when it
 * is in this lane, else under a *Started by* line that opens the lead's thread (and its run's trace).
 */
function LaneCards({ jobs }: { jobs: AgentJob[] }) {
  const peek = usePeek();
  const historyOn = useModuleOn("runs");
  return (
    <>
      {laneTeams(jobs).map((item) => (
        <div key={item.key} className="space-y-2">
          {item.job ? <JobCard job={item.job} /> : null}
          {item.parent ? (
            <div className="flex min-w-0 items-center gap-1.5 px-1 text-[12px] text-muted" data-testid="lane-lead">
              <UsersRound size={12} className="shrink-0" aria-hidden />
              <span className="shrink-0">Started by</span>
              <button type="button" className="min-w-0 truncate font-medium text-ink hover:underline" title="Open the lead's task" onClick={() => peek.open(item.parent!.taskId)}>
                {item.parent.title}
              </button>
              {LEAD_STATE[item.parent.status] ? <span className="shrink-0">· {LEAD_STATE[item.parent.status]}</span> : null}
              {item.parent.runId && historyOn ? (
                <Link href={`/runs?run=${item.parent.runId}`} scroll={false} className="ml-auto shrink-0 text-accent hover:underline" title="The lead's run: every step and tool call">
                  Trace
                </Link>
              ) : null}
            </div>
          ) : null}
          {item.steps.length ? (
            <div role="group" aria-label={`Roles of ${item.job?.title ?? item.parent?.title ?? "the team"}`} className="ml-3 space-y-2 border-l border-[var(--line-strong)] pl-3" data-testid="lane-steps">
              {item.steps.map((step) => <JobCard key={step.id} job={step} />)}
            </div>
          ) : null}
        </div>
      ))}
    </>
  );
}

/** Polls quickly only while something is queued, running or waiting; live updates (components/live.tsx) cover the rest. */
export function boardPollMs(data: WorkspaceBoard | undefined, error: unknown): number | false {
  if (error instanceof ApiError && error.status === 403) return false;
  if (!data) return 30_000;
  return data.queued.length + data.running.length + data.waiting.length > 0 ? 5_000 : 30_000;
}

/** The board's one line about capacity: slots in use, and the git limit when every code job shares it. */
export function boardSummary(data: Pick<WorkspaceBoard, "running" | "waiting" | "queued" | "maxConcurrent">): string {
  const used = data.running.length + data.waiting.length;
  const code = [...data.running, ...data.waiting, ...data.queued].filter((job) => job.kind === "code");
  const local = code.length > 0 && code.every((job) => job.delivery === "local");
  return `${used} of ${plural(data.maxConcurrent, "slot")} in use${local ? " · Local only" : ""}`;
}

export function RunQueue() {
  const client = useQueryClient();
  const toast = useToast();
  const board = useQuery({ queryKey: ["workspace"], queryFn: api.workspace, refetchInterval: (query) => boardPollMs(query.state.data, query.state.error) });
  const [assigning, setAssigning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [allQueued, setAllQueued] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const data = board.data;
  const access = useSpaceAccess();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["workspace"] });
    void client.invalidateQueries({ queryKey: ["agent-state"] });
    void client.invalidateQueries({ queryKey: ["runs"] });
  };
  // Stop everything is the top bar's control (components/shell/activity-panel.tsx): it stops running and waiting work and holds the queue.
  const halt = useMutation({
    mutationFn: () => (data?.paused ? api.resumeAgent() : api.pauseAgent()),
    onSuccess: () => {
      setConfirming(false);
      refresh();
    },
    onError: (error) => toast(error.message, { tone: "error" }),
  });
  const [cancelling, setCancelling] = useState(false);
  const cancelQueued = useMutation({
    mutationFn: api.cancelQueued,
    onSuccess: () => {
      setCancelling(false);
      refresh();
    },
    onError: (error) => toast(error.message, { tone: "error" }),
  });
  const stoppable = data ? [...data.running, ...data.waiting].filter((job) => job.yours !== false).length : 0;
  // Cancel queued cancels the person's own queue only: a job queued on someone else's computer is theirs.
  const cancellable = data ? data.queued.filter((job) => job.yours !== false).length : 0;
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (confirming && !stoppable) setConfirming(false);
  }, [confirming, stoppable]);
  const needs = data ? data.waiting.length : 0;
  const empty = data && !data.queued.length && !data.running.length && !needs;
  const queued = data ? (allQueued ? data.queued : data.queued.slice(0, UP_NEXT_SHOWN)) : [];
  return (
    <section aria-label="Live work">
      <PageToolbar
        title="Runs"
        actions={
          <>
            {shell.data?.space ? <ShareButton target={{ kind: "workspace", resourceId: shell.data.space.id, title: "Agent queue" }} /> : null}
            {access.guest ? null : (
              <>
                <Link href="/settings#orchestration" className="icon-btn" title="Task limits" aria-label="Task limits">
                  <Settings2 size={15} />
                </Link>
                {data?.paused ? (
                  <button type="button" className="btn border-warn text-warn" onClick={() => halt.mutate()} disabled={halt.isPending}>
                    <Play size={13} /> Resume
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn text-danger"
                    onClick={() => setConfirming(!confirming)}
                    disabled={!data || !stoppable || halt.isPending}
                    aria-expanded={confirming}
                    title={stoppable ? undefined : "Nothing is running or waiting"}
                  >
                    <OctagonX size={13} /> Stop everything
                  </button>
                )}
              </>
            )}
            <button type="button" className="btn-primary" onClick={() => setAssigning(true)}>
              Assign task
            </button>
          </>
        }
      />
      {confirming && data && !data.paused ? (
        <div role="group" aria-label="Stop everything" className="mb-5 rounded-md border border-line bg-panel px-3 py-2.5 text-[13px]">
          <p>Stop {plural(stoppable, "task")} now? Nothing new starts until you resume.</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button ref={confirmRef} type="button" className="btn text-danger" disabled={halt.isPending} onClick={() => halt.mutate()}>
              Stop {plural(stoppable, "task")}
            </button>
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              Keep running
            </button>
          </div>
        </div>
      ) : null}
      {data?.paused ? (
        <div className="mb-5 rounded-md border border-warn/40 bg-[var(--tag-yellow-bg)] px-3 py-2 text-[13px] text-[var(--tag-yellow-fg)]">
          The agent is paused. Nothing new starts and no model is called until you resume. Queued tasks keep their place.
        </div>
      ) : null}
      {board.error ? (
        <QueryError error={board.error} retry={() => void board.refetch()}>
          {board.error instanceof ApiError && board.error.status === 403 ? <Link href="/settings#devices" className="text-accent underline">Set up a paired computer</Link> : null}
        </QueryError>
      ) : <Held pending={board.isLoading || !data} fallback={<BoardSkeleton />}>
        {data ? (
          empty ? (
            <p className="rounded-md border border-dashed border-line px-3 py-2.5 text-[13px] text-muted" data-run-queue data-empty>
              Nothing running or queued.
            </p>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-1 text-[12.5px] text-muted" data-board-summary>
                {boardSummary(data)}
                <InfoTip label="About run slots" text="Running and waiting tasks each hold a slot. After a question or approval waits an hour, one extra task may start. That slot is not refilled until active tasks drop below your limit. Local only: agents keep their changes on the computer, with no commits or pushes." />
              </div>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3" data-run-queue>
                <Lane title="Needs you" count={needs} order={LANE_ORDER.needs} empty="Nothing waiting.">
                  <LaneCards jobs={data.waiting} />
                </Lane>
                <Lane title="Working now" count={data.running.length} order={LANE_ORDER.working} empty="Nothing is running.">
                  <LaneCards jobs={data.running} />
                </Lane>
                <Lane
                  title="Up next"
                  count={data.queued.length}
                  order={LANE_ORDER.next}
                  empty="Nothing queued."
                  action={cancellable > 1 && !access.guest ? (
                    <button type="button" className="btn-ghost px-1.5 py-0 text-[12px] text-muted" aria-expanded={cancelling} disabled={cancelQueued.isPending} onClick={() => setCancelling(!cancelling)}>
                      Cancel queued ({cancellable})
                    </button>
                  ) : null}
                >
                  {cancelling && cancellable > 1 ? (
                    <div role="group" aria-label="Cancel queued" className="rounded-md border border-line bg-panel px-3 py-2.5 text-[13px]">
                      <p>Cancel {plural(cancellable, "queued task")}? Running work keeps going.</p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button type="button" className="btn text-danger" disabled={cancelQueued.isPending} onClick={() => cancelQueued.mutate()}>
                          Cancel {plural(cancellable, "task")}
                        </button>
                        <button type="button" className="btn" onClick={() => setCancelling(false)}>
                          Keep them
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <LaneCards jobs={queued} />
                  {data.queued.length > UP_NEXT_SHOWN ? (
                    <button type="button" className="btn-ghost w-full justify-center py-1 text-[12.5px] text-muted" aria-expanded={allQueued} onClick={() => setAllQueued(!allQueued)}>
                      {allQueued ? "Show fewer" : `Show ${data.queued.length - UP_NEXT_SHOWN} more`}
                    </button>
                  ) : null}
                </Lane>
              </div>
            </>
          )
        ) : null}
      </Held>}
      <AssignDialog open={assigning} onClose={() => setAssigning(false)} />
    </section>
  );
}

/** The board while it loads: the summary line and the lanes, laid out as the board is. */
function BoardSkeleton() {
  return (
    <div role="status" aria-label="Loading the queue">
      <Skeleton index={0} className="mb-3 h-4 w-40" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
        {[LANE_ORDER.needs, LANE_ORDER.working, LANE_ORDER.next].map((order, lane) => (
          <div key={order} className={cx("space-y-2", order)}>
            <Skeleton index={lane} className="h-5 w-24" />
            <Skeleton index={lane + 1} className="h-24 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
