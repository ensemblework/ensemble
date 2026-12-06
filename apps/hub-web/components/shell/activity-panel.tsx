"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { AgentIcon as Orbit } from "@/components/agent-icon";
import { ArrowUpRight, CircleStop, Code2, FileText, MessageSquare, OctagonX, Play, RefreshCw } from "lucide-react";
import Link from "next/link";
import { hasModule } from "@ensemble/shared-types/modules";
import { activityPollInterval } from "@/lib/activity-poll";
import { activityStatus } from "@/lib/activity-status";
import { api, type ActivityNode, type AgentCall, type AgentJob } from "@/lib/api";
import { NodeFace } from "@/components/task/node-face";
import { useNodeDestination, useOpenInOwnSpace, type NodeDestination } from "@/components/nodes/node-link";
import { useElapsed } from "../agent/job-card";
import { usePeek } from "./peek";
import { useToast } from "../toast";
import { TrayDot } from "@/components/motion/slot";
import { InfoTip, Spinner, cx, useClickOutside } from "../ui";

const CALL_ICON: Record<string, typeof Orbit> = { assistant: MessageSquare, model: Orbit, fetch: RefreshCw, run: Orbit, workspace: Orbit };
const CALL_LABEL: Record<string, string> = { assistant: "Assistant", model: "AI", fetch: "Fetch", run: "Agent run", workspace: "Agent task" };

function Row({ icon: Icon, face, title, detail, since, live, tone, link, onOpen, action }: { icon: typeof Orbit; face?: ActivityNode; title: string; detail?: string | null; since?: string | null; live?: boolean; tone?: "needs"; link?: NodeDestination | null; onOpen?: (event: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => void; action?: React.ReactNode }) {
  const elapsed = useElapsed(since ?? null, Boolean(live));
  const body = (
    <>
      {/* A node's work shows its face, as Node draws it. */}
      <span className="activity-row-icon" data-tone={tone} aria-hidden>{face ? <NodeFace look={face.avatar} paused={face.paused} size={18} /> : <Icon size={14} />}</span>
      <span className="activity-row-text">
        <span className="activity-row-title">{title}</span>
        {detail ? <span className="activity-row-detail">{detail}</span> : null}
      </span>
      {elapsed ? <span className="activity-row-time">{elapsed}</span> : null}
    </>
  );
  return (
    <div className="activity-row">
      {link?.mode === "tab" ? <Link href={link.href} className="activity-row-main" onClick={onOpen}>{body}</Link>
        : link ? <a href={link.href} className="activity-row-main" onClick={onOpen} {...(link.mode === "site" ? { target: "_blank", rel: "noreferrer" } : {})}>{body}</a>
        : onOpen ? <button type="button" className="activity-row-main" onClick={onOpen}>{body}</button> : <div className="activity-row-main">{body}</div>}
      {action}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <section className="activity-section">
      <h3>{title}<span className="activity-section-count">{count}</span></h3>
      {children}
    </section>
  );
}

function StopButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" title={label} aria-label={label} className="activity-stop" onClick={onClick}>
      <CircleStop size={14} />
    </button>
  );
}

export function ActivityControls({ connected = true, serverError = false }: { connected?: boolean; serverError?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const peek = usePeek();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const sync = () => setHidden(document.visibilityState === "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  const ref = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    // Escape (handled by useClickOutside) hands focus back to the pill when it was in the panel.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && ref.current?.contains(document.activeElement)) pill.current?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const state = useQuery({
    queryKey: ["agent-state"],
    queryFn: api.agentState,
    staleTime: 15_000,
    refetchInterval: (query) => {
      const body = query.state.data;
      const idle = body != null && !body.paused && body.calls.length + body.running.length + body.waiting.length + body.queued.length === 0;
      return activityPollInterval({ hidden, open, idle });
    },
  });
  const data = state.data;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["agent-state"] });
    void client.invalidateQueries({ queryKey: ["workspace"] });
    void client.invalidateQueries({ queryKey: ["task-jobs"] });
  };
  const stop = useMutation({ mutationFn: (id: string) => api.stopActivity(id), onSuccess: refresh });
  const stopJob = useMutation({ mutationFn: (id: string) => api.stopJob(id), onSuccess: refresh });
  /**
   * Stop everything: stops running work and model calls and holds new runs (`/api/agent/pause`); queued
   * work keeps its place. The pill then reads Paused, and the same button resumes.
   */
  const halt = useMutation({
    mutationFn: () => (data?.paused ? api.resumeAgent() : api.pauseAgent()),
    onSuccess: (result) => {
      const stopped = (result as { stopped?: number } | undefined)?.stopped;
      if (!data?.paused && stopped) toast(`Stopped ${stopped} running task${stopped === 1 ? "" : "s"}.`);
      refresh();
    },
    onError: (error) => toast(error.message, { tone: "error" }),
  });

  const calls: AgentCall[] = data?.calls ?? [];
  const running: AgentJob[] = data?.running ?? [];
  const waiting: AgentJob[] = data?.waiting ?? [];
  const queued: AgentJob[] = data?.queued ?? [];
  const { busy, starting, stopping, paused, label, tone, word, count, attention, summary, heading } = activityStatus({ data, connected, serverError, failed: state.isError });
  const anything = busy + starting + stopping + waiting.length + queued.length > 0;

  // A node's turn or run opens its chat: in the Nodes tab, in your own space from one shared with you, or on Node's site.
  const destination = useNodeDestination();
  const ownSpace = useOpenInOwnSpace();
  const openNode = (link: NodeDestination, event: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
    setOpen(false);
    if (link.mode === "own-space") ownSpace(link, event as React.MouseEvent<HTMLAnchorElement>);
  };
  const jobRow = (job: AgentJob, needs?: boolean) => {
    const detail = job.status === "queued" ? `#${job.position} · ${job.waitingFor ?? job.model}` : job.progress ?? job.model;
    const jobLink = destination(job.href);
    return (
      <Row
        key={job.id}
        icon={job.kind === "code" ? Code2 : FileText}
        face={job.node}
        title={job.title}
        detail={job.node ? `${job.node.name} · ${detail}` : detail}
        since={job.status === "queued" ? null : job.startedAt}
        live={job.status !== "queued"}
        tone={needs ? "needs" : undefined}
        // A node's run opens its chat in the Nodes tab; any other its task.
        link={jobLink}
        onOpen={jobLink ? (event) => openNode(jobLink, event) : () => (peek.open(job.taskId), setOpen(false))}
        action={<StopButton label={job.status === "queued" ? "Remove from the queue" : "Stop this task now"} onClick={() => stopJob.mutate(job.id)} />}
      />
    );
  };
  const nodeCalls = calls.filter((call) => call.node);
  const modelCalls = calls.filter((call) => !call.node);

  return (
    <div ref={ref} className="relative flex items-center gap-1">
      <button
        ref={pill}
        type="button"
        onClick={() => setOpen(!open)}
        className="activity-pill"
        data-tone={tone}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={connected ? "Live updates. What the AI is doing right now." : serverError ? "Ensemble's server is answering with errors. Retrying…" : "Reconnecting to the Hub…"}
        aria-label={connected ? `Activity: ${label}${attention && tone !== "needs" ? `, ${waiting.length} waiting for you` : ""}` : serverError ? "Ensemble's server is answering with errors" : "Reconnecting to the Hub"}
      >
        <span className="activity-pill-mark">
          <TrayDot state={tone === "queued" || tone === "unknown" || tone === "starting" || tone === "stopping" ? "idle" : tone} />
          {attention || tone === "paused" || tone === "offline" ? <span className="activity-pill-dot" data-tone={attention ? "needs" : tone} aria-hidden /> : null}
        </span>
        <span className="activity-pill-label">{word}</span>
        {count ? <span className="activity-pill-count">{count}</span> : null}
        {!paused && busy && queued.length ? <span className="activity-pill-more" title={`${queued.length} queued`}>+{queued.length}</span> : null}
      </button>
      {open ? (
        <div data-activity-panel data-tauri-drag-region="false" role="dialog" aria-label="Activity" className="activity-panel pop-in fixed inset-x-3 top-12 z-50 lg:absolute lg:inset-x-auto lg:right-0 lg:top-full lg:mt-2 lg:w-[380px]">
          <header className="activity-head">
            <div className="min-w-0 flex-1">
              <h2>{heading}</h2>
              <p>{summary}</p>
            </div>
            {hasModule(shell.data?.modules, "runs") || hasModule(shell.data?.modules, "workspace") ? <Link href="/runs" onClick={() => setOpen(false)} className="activity-runs">
              Runs <ArrowUpRight size={13} aria-hidden />
            </Link> : null}
          </header>
          {state.isError ? <div className="px-4 pb-3"><button type="button" className="btn" disabled={state.isFetching} onClick={() => void state.refetch()}>{state.isFetching ? "Checking…" : "Try again"}</button></div> : null}
          {anything ? (
            <div className="activity-feed">
              <Section title="Waiting for you" count={waiting.length}>
                {waiting.map((job) => jobRow(job, true))}
              </Section>
              <Section title="Nodes" count={nodeCalls.length}>
                {nodeCalls.map((call) => {
                  const link = destination(call.href);
                  return (
                    <Row
                      key={call.id}
                      icon={Orbit}
                      face={call.node}
                      title={call.label}
                      detail={call.detail}
                      since={call.startedAt}
                      live
                      link={link}
                      onOpen={link ? (event) => openNode(link, event) : undefined}
                      action={<StopButton label={`Stop ${call.node!.name}`} onClick={() => stop.mutate(call.id)} />}
                    />
                  );
                })}
              </Section>
              <Section title="Model calls" count={modelCalls.length}>
                {modelCalls.map((call) => (
                  <Row
                    key={call.id}
                    icon={CALL_ICON[call.kind] ?? Orbit}
                    title={`${CALL_LABEL[call.kind] ?? call.kind}: ${call.label}`}
                    detail={[call.model, call.detail].filter(Boolean).join(" · ")}
                    since={call.startedAt}
                    live
                    action={<StopButton label="Stop this call" onClick={() => stop.mutate(call.id)} />}
                  />
                ))}
              </Section>
              <Section title="Agent tasks" count={running.length}>
                {running.map((job) => jobRow(job))}
              </Section>
              <Section title="Queued" count={queued.length}>
                {queued.map((job) => jobRow(job))}
              </Section>
            </div>
          ) : null}
          {shell.data?.space?.shared ? (
            <p className="activity-note">
              Stop everything here is {shell.data.space.shared.owner.name}'s. Stop your own runs from their cards; they run on your computer.
            </p>
          ) : (
            <div className="activity-foot">
              <button type="button" className={cx("btn flex-1 justify-center", paused ? "border-ok text-ok" : "text-danger")} disabled={halt.isPending || !data} onClick={() => halt.mutate()}>
                {halt.isPending ? <Spinner size={13} /> : paused ? <Play size={13} /> : <OctagonX size={13} />} {paused ? "Resume" : "Stop everything"}
              </button>
              <InfoTip label="About stopping" text="Stops running work at once and starts nothing new until you resume. A provider may still bill a request it already received." />
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
