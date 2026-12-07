"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CheckCheck, CircleHelp, X } from "lucide-react";
import { AgentIcon } from "@/components/agent-icon";
import { useSpaceAccess } from "@/lib/access";
import { DecidedForYou } from "@/components/needs-me/decided-for-you";
import { EditorDecisions, usePendingDecisions } from "@/components/needs-me/editor-decisions";
import { NodeRequests, useNodeApprovals } from "@/components/needs-me/node-approvals";
import { usePeek } from "@/components/shell/peek";
import { useToast } from "@/components/toast";
import { PageToolbar, SkeletonRows } from "@/components/ui";
import { api, ApiError, type TaskRecord } from "@/lib/api";
import { relative } from "@/lib/format";
import { isComputerAsk } from "@/lib/node-asks";
import { useWarmEditors, warmTask } from "@/lib/warm";

function WaitingTask({ task }: { task: TaskRecord }) {
  const client = useQueryClient();
  const toast = useToast();
  const peek = usePeek();
  const access = useSpaceAccess();
  const key = `desk.needs-me.dismissed.${task.id}`;
  const undoDismiss = useMutation({
    mutationFn: () => api.deletePreference(key),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["tasks", "needs-me"] });
      // The bell's notice about the task comes back with it (hub-api lib/needs-me.ts).
      void client.invalidateQueries({ queryKey: ["notifications"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const dismiss = useMutation({
    mutationFn: () => api.putPreference(key, task.updatedAt),
    onSuccess: () => {
      client.setQueryData<{ tasks: TaskRecord[] }>(["tasks", "needs-me"], current => current ? { tasks: current.tasks.filter(row => row.id !== task.id) } : current);
      void client.invalidateQueries({ queryKey: ["tasks", "needs-me"] });
      void client.invalidateQueries({ queryKey: ["notifications"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
      toast("Removed from Needs me. The task stays on your board.", { action: { label: "Undo", run: () => undoDismiss.mutate() } });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return <div className="relative">
    <button type="button" onMouseEnter={() => warmTask(client, task.id)} onFocus={() => warmTask(client, task.id)} onClick={() => peek.open(task.id)} className="waiting-card h-full w-full" data-motion-slot="needs.waiting" data-state="waiting">
      <span className="waiting-status pr-8" data-blocked>Blocked</span>
      <strong>{task.title}</strong>
      <span className="waiting-meta">{relative(task.updatedAt)}<ArrowUpRight size={14} /></span>
    </button>
    {access.guest ? null : <button type="button" className="icon-btn absolute right-3 top-3" aria-label={`Remove ${task.title} from Needs me`} title="Remove from Needs me" disabled={!access.ready || dismiss.isPending} onClick={() => dismiss.mutate()}><X size={14} aria-hidden /></button>}
  </div>;
}

export default function NeedsMePage() {
  const tasks = useQuery({ queryKey: ["tasks", "needs-me"], queryFn: api.waitingTasks, refetchInterval: 30_000 });
  const decisions = usePendingDecisions();
  // What Ensemble Node's chats wait on you for, once it is here; where there is no Node (Ensemble on a computer) the list is empty.
  const nodes = useNodeApprovals();
  const nodeCards = nodes.data?.approvals ?? [];
  // No Ensemble Node here (403, 404): nothing to list. Any other failure is a failure, not an empty list.
  const nodesFailed = nodes.isError && !(nodes.error instanceof ApiError && (nodes.error.status === 403 || nodes.error.status === 404));
  useWarmEditors("peek");
  const blocked = [...(tasks.data?.tasks ?? [])].sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
  const requests = decisions.decisions;
  // A node's questions about the computer are listed with its cards, not with the agents' requests.
  const nodeAsks = requests.filter(isComputerAsk);
  const nodeCount = nodeAsks.length + nodeCards.length;
  const ready = tasks.isSuccess && decisions.isSuccess && !nodes.isPending;
  const failed = tasks.isError || decisions.isError || nodesFailed;
  const clear = ready && !failed && !blocked.length && !requests.length && !nodeCards.length;
  return <div className="page-read review-page mx-auto w-full max-w-[1200px] px-4 pb-24 pt-5 sm:px-6 lg:px-8">
    <PageToolbar title="Needs me" />
    {failed && <div className="work-load-error" role="alert">Some of your review queue could not load.<button className="btn" type="button" onClick={() => { void decisions.refetch(); void tasks.refetch(); void nodes.refetch(); }}>Try again</button></div>}
    {clear ? <div className="work-clear-state"><span><CheckCheck size={30} /></span><h2>All caught up</h2></div> : <>
      {(requests.length > nodeAsks.length || decisions.isPending) && <div className="review-requests"><EditorDecisions hideEmpty /></div>}
      {nodeCount > 0 && <section className="review-section"><header><span><AgentIcon size={16} />From your nodes</span><small>{nodeCount}</small></header><NodeRequests asks={nodeAsks} cards={nodeCards} nodeUrl={nodes.data?.nodeUrl ?? null} /></section>}
      {(blocked.length > 0 || tasks.isPending) && <section className="review-section"><header><span><CircleHelp size={16} />Waiting tasks</span><small>{blocked.length || ""}</small></header>{tasks.isPending ? <SkeletonRows count={2} /> : <div className="waiting-grid">{blocked.map((task) => <WaitingTask key={task.id} task={task} />)}</div>}</section>}
    </>}
    {/* Answered for you while nobody did: nothing waits, so it shows under "All caught up" too and is not counted. */}
    <div className={clear ? "mt-8" : undefined}><DecidedForYou /></div>
  </div>;
}
