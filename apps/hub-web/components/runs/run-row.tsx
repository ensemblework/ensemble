"use client";

import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, CircleMinus, CirclePause, CircleX, Clock3, RotateCcw, SquareArrowOutUpRight, Trash2, UsersRound, Wrench, type LucideIcon } from "lucide-react";
import { ModelLogo } from "@/components/connectors/provider-logo";
import { NodeByline } from "@/components/nodes/node-byline";
import { usePeek } from "@/components/shell/peek";
import { useToast } from "@/components/toast";
import { Tag } from "@/components/ui";
import { api, type RunSummary } from "@/lib/api";
import { friendlyDateTime, plural } from "@/lib/format";
import { duration } from "@/lib/run-trace";
import { runCostLabel, runPresentation } from "@/lib/run-status";
import { foldLabel } from "@/lib/run-tree";
import { RunWhere } from "./run-preview";

/** The run's state at a glance, in the row's first column. */
const OUTCOME_GLYPH: Record<string, { icon: LucideIcon; className: string }> = {
  green: { icon: CircleCheck, className: "text-ok" },
  red: { icon: CircleX, className: "text-danger" },
  orange: { icon: CircleAlert, className: "text-warn" },
  yellow: { icon: CirclePause, className: "text-warn" },
  blue: { icon: CircleDot, className: "text-accent" },
  gray: { icon: CircleMinus, className: "text-faint" },
};

/** The fold of a run's children in Recent runs: how many it started, and whether they are hidden. */
export type RunFold = { count: number; folded: boolean; onToggle: () => void };

/**
 * One run in Runs › Recent runs: opens its sheet; Run again, Open task and Delete beside it. `fold` shows or
 * hides the runs it started; `showParent` links to the run that started it when that run is not listed above it.
 */
export function RunRow({ run, onOpen, fold, showParent = false }: { run: RunSummary; onOpen: () => void; fold?: RunFold; showParent?: boolean }) {
  const peek = usePeek();
  const client = useQueryClient();
  const toast = useToast();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["runs"] });
    void client.invalidateQueries({ queryKey: ["workspace"] });
  };
  const remove = useMutation({
    mutationFn: () => api.deleteRun(run.id),
    onSuccess: () => {
      refresh();
      // The row is gone by the time Undo is pressed, so the restore does not live in it.
      toast("Run deleted.", { action: { label: "Undo", run: () => void api.restoreRun(run.id).then(refresh, (error: Error) => toast(error.message, { tone: "error" })) } });
    },
    onError: (error) => toast(error.message, { tone: "error" }),
  });
  const retry = useMutation({ mutationFn: () => api.retryJob(run.jobId!), onSuccess: refresh, onError: (error) => toast(error.message, { tone: "error" }) });
  const outcome = runPresentation(run);
  const took = run.endedAt ? duration(Date.parse(run.endedAt) - Date.parse(run.startedAt)) : "";
  const cost = runCostLabel(run);
  return (
    <div className="border-b border-line">
      <div
        className="row-tile group grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 rounded-md px-2 py-2.5 sm:flex"
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpen();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={`Preview the run of ${run.title}`}
      >
        {(() => {
          const glyph = OUTCOME_GLYPH[outcome.tone] ?? OUTCOME_GLYPH.gray!;
          const Icon = glyph.icon;
          return <Icon size={15} aria-hidden className={`hidden shrink-0 sm:block ${glyph.className}`} />;
        })()}
        <div className="col-span-3 min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className="text-[14.5px] font-semibold sm:truncate">{run.title}</div>
          {run.sourceRunId && <Link href={`/runs?run=${run.sourceRunId}`} onClick={event=>event.stopPropagation()} className="mt-1 block text-[12px] text-accent hover:underline">From feedback on an earlier run</Link>}
          {showParent && run.parent ? (
            <Link href={`/runs?run=${run.parent.id}`} onClick={(event) => event.stopPropagation()} className="mt-1 block truncate text-[12px] text-accent hover:underline" data-testid="run-started-by">
              Started by {run.parent.title}
            </Link>
          ) : null}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-muted">
            <span className="inline-flex items-center gap-1">
              <Clock3 size={12} /> {friendlyDateTime(run.startedAt)}
              {took ? ` · ${took}` : ""}
            </span>
            {fold ? (
              <>
                <button
                  type="button"
                  className="-mx-1 inline-flex items-center gap-0.5 rounded px-1 text-muted hover:text-ink"
                  aria-expanded={!fold.folded}
                  aria-label={foldLabel(fold.count, fold.folded)}
                  title={foldLabel(fold.count, fold.folded)}
                  onClick={(event) => {
                    event.stopPropagation();
                    fold.onToggle();
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                  data-testid="run-fold"
                >
                  {fold.folded ? <ChevronRight size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />} {plural(fold.count, "run")}
                </button>
                <span>·</span>
              </>
            ) : null}
            {run.team ? (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1" title="The lead of a team">
                  <UsersRound size={12} aria-hidden /> Team
                </span>
              </>
            ) : null}
            {run.node ? (
              <>
                <span>·</span>
                <span title={`Started by ${run.node.node.name}, one of your nodes`} data-testid="run-node">
                  <NodeByline entry={run.node} size={13} className="text-ink" />
                </span>
              </>
            ) : null}
            {run.engineName ? (
              <>
                <span>·</span>
                <span>{run.engineName}</span>
              </>
            ) : null}
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <ModelLogo model={run.model} /> {run.model ?? "model unknown"}
            </span>
            {run.where ? (
              <>
                <span>·</span>
                <RunWhere where={run.where} deviceName={run.deviceName} />
              </>
            ) : null}
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <Wrench size={12} /> {run.toolCalls != null ? plural(run.toolCalls, "tool call") : plural(run.stepCount, "step")}
            </span>
            {cost ? (
              <>
                <span>·</span>
                <span>{cost}</span>
              </>
            ) : null}
          </div>
        </div>
        <Tag tone={outcome.tone} className="justify-self-start">{outcome.label}</Tag>
        <div className="col-span-2 flex items-center justify-end gap-1 sm:col-span-1" onClick={(event) => event.stopPropagation()}>
          {run.canRetry && run.jobId ? (
            <button type="button" className="btn-ghost shrink-0 gap-1 px-1.5 py-0.5 text-[12px]" disabled={retry.isPending || retry.isSuccess} onClick={() => retry.mutate()}>
              <RotateCcw size={12} /> {retry.isSuccess ? "Queued" : "Run again"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-ghost shrink-0 gap-1 px-1.5 py-0.5 text-[12px] text-muted opacity-70 hover:text-ink group-hover:opacity-100"
            title="Open the task"
            onClick={() => peek.open(run.taskId)}
          >
            <SquareArrowOutUpRight size={12} /> Open task
          </button>
          {run.deletable !== false ? (
            <button
              type="button"
              className="icon-btn group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0"
              title="Delete run"
              aria-label="Delete run"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              <Trash2 size={13} />
            </button>
          ) : (
            // Keeps Open task in the same column on every row.
            <span className="icon-btn invisible" aria-hidden />
          )}
        </div>
      </div>
    </div>
  );
}

