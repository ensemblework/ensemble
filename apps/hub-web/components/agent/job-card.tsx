"use client";

import { ModelLogo } from "../connectors/provider-logo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, Code2, FileText, GitBranch, GitPullRequest, Lock, Monitor, RotateCcw, ShieldAlert, ShieldCheck, Square, UsersRound } from "lucide-react";
import { useRunnerName } from "@/lib/runner";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type AgentJob, type JobEvent, type TaskTeam, type TaskTeamState } from "@/lib/api";
import { interruptedLabel, pullRequestNumber, rerunAssignInput } from "@/lib/device-copy";
import { runPullRequest, runPullRequestLabel } from "@/lib/pull-request";
import { plural, relative } from "@/lib/format";
import { usePeek } from "../shell/peek";
import { useToast } from "../toast";
import { AgentActivityMark } from "../motion/agent-activity-mark";
import { useDelayedFlag } from "@/lib/motion/use-delayed-flag";
import { useModuleOn } from "@/lib/use-module";
import { PriorityTag, Tag, cx } from "../ui";
import { MarkdownText } from "../markdown-text";
import { LinkifiedText } from "../linkified-text";
import { sameModel, usd } from "@/lib/run-trace";
import { CLOUD_OFFERS, ENGINE_LABELS, isCodeEngine } from "@ensemble/shared-types";
import { cloudJobTone } from "@/lib/cloud-runs";
import { CloudRunLine } from "./cloud-run";

/** A coding agent's name, for a run's provider. */
const agentName = (provider: string | null) => (isCodeEngine(provider) ? ENGINE_LABELS[provider] : "the agent");

export const JOB_STATE: Record<AgentJob["status"], { label: string; tone: "green" | "red" | "yellow" | "gray" | "blue" | "orange" }> = {
  queued: { label: "Queued", tone: "gray" },
  claimed: { label: "Starting", tone: "blue" },
  running: { label: "Working", tone: "blue" },
  stopping: { label: "Stopping", tone: "yellow" },
  waiting_approval: { label: "Needs you", tone: "orange" },
  blocked: { label: "Stopped at a limit", tone: "yellow" },
  failed: { label: "Failed", tone: "red" },
  cancelled: { label: "Stopped", tone: "gray" },
  succeeded: { label: "Done", tone: "green" },
  interrupted: { label: "Interrupted", tone: "yellow" },
};

const RETRYABLE = new Set<AgentJob["status"]>(["interrupted", "failed", "cancelled", "blocked"]);

export function jobTone(job: Pick<AgentJob, "status" | "deviceId" | "deviceName" | "deviceOnline" | "deviceRevoked"> & Partial<Pick<AgentJob, "cloud" | "cloudAgent">>): { label: string; tone: "green" | "red" | "yellow" | "gray" | "blue" | "orange" } {
  // A run in the agent's own cloud goes on while its computer is away: its state is the cloud's (docs/43).
  const cloud = cloudJobTone(job);
  if (cloud) return cloud;
  const name = job.deviceName || "your computer";
  if (job.status === "running" && job.deviceId && (job.deviceOnline === false || job.deviceRevoked)) return { label: `Waiting for ${name}`, tone: "gray" };
  if (job.status === "claimed") return { label: `Starting on ${name}`, tone: "blue" };
  if (job.status === "interrupted" && job.deviceId) return { label: interruptedLabel(job.deviceName, job.deviceRevoked), tone: "orange" };
  if (job.status === "queued" && job.deviceId && job.deviceOnline === false) return { label: `Waiting for ${name}`, tone: "gray" };
  if (job.status === "queued" && job.deviceId) return { label: `Queued for ${name}`, tone: "gray" };
  if (job.status === "running" && job.deviceId) return { label: `Working on ${name}`, tone: "blue" };
  return JOB_STATE[job.status];
}

const RESULT_LABEL: Record<string, string> = { pr: "Pull request", commit: "Commit", branch: "Branch" };

function resultLabel(kind: string, url: string, sha?: string): string {
  const number = pullRequestNumber(url);
  if (number) return `Pull request #${number}`;
  if (kind === "commit") return `Commit ${(sha || url).slice(0, 7)}`;
  if (kind === "pr") return "Link";
  return RESULT_LABEL[kind] ?? kind;
}

const DELIVERY: Record<AgentJob["delivery"], string> = { local: "local only", commit: "may commit", push: "no git limits" };

/** Time since `since` while running; once it ended, the time it took (`until`), not the time since it began. */
export function useElapsed(since: string | null, running: boolean, until?: string | null): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!since) return "";
  const end = running ? now : until ? new Date(until).getTime() : null;
  if (end == null) return "";
  const seconds = Math.max(0, Math.round((end - new Date(since).getTime()) / 1000));
  return seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function StopButton({ job, compact }: { job: AgentJob; compact?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  // A cloud Ensemble cannot stop from outside goes on there: Stop only ends Ensemble's following of it.
  const unstoppable = Boolean(job.cloud && job.status !== "queued" && !CLOUD_OFFERS[job.cloud.agent].stops);
  const stop = useMutation({
    mutationFn: () => api.stopJob(job.id),
    onSuccess: () => {
      if (job.status !== "queued" && !unstoppable) toast(job.deviceId ? `Asked ${job.deviceName || "your computer"} to stop.` : "Stopping. Its commands were killed.");
      void client.invalidateQueries({ queryKey: ["workspace"] });
      void client.invalidateQueries({ queryKey: ["agent-state"] });
      void client.invalidateQueries({ queryKey: ["task-jobs"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <button
      type="button"
      className={cx("btn-ghost text-[12px]", compact ? "px-1.5 py-0" : "py-0.5")}
      onClick={(event) => {
        event.stopPropagation();
        stop.mutate();
      }}
      disabled={stop.isPending || job.status === "stopping"}
      title={job.status === "queued" ? "Remove from the queue" : unstoppable ? `${CLOUD_OFFERS[job.cloud!.agent].name} cannot be stopped from Ensemble: it may still finish there` : "Stop now"}
    >
      <Square size={11} /> {job.status === "queued" ? "Cancel" : unstoppable ? "Stop following" : "Stop"}
    </button>
  );
}

/** A new job with the same settings. Never automatic: an interrupted job waits for this click. */
function RunAgainButton({ job, compact }: { job: AgentJob; compact?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const retry = useMutation({
    mutationFn: () => api.retryJob(job.id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["workspace"] });
      void client.invalidateQueries({ queryKey: ["agent-state"] });
      void client.invalidateQueries({ queryKey: ["task-jobs"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <button
      type="button"
      className={cx(compact ? "btn-ghost px-1.5 py-0 text-[12px]" : "btn py-0.5 text-[12px]")}
      onClick={(event) => {
        event.stopPropagation();
        retry.mutate();
      }}
      disabled={retry.isPending}
    >
      <RotateCcw size={11} /> Run again
    </button>
  );
}

/** A run on someone else's computer in a shared space: who runs it, never which computer. */
function RunnerTag({ job }: { job: AgentJob }) {
  const nameOf = useRunnerName();
  if (job.yours !== false) return job.runnerAccountId && job.yours ? <Tag tone="blue"><Monitor size={11} /> Your computer</Tag> : null;
  return (
    <Tag tone="gray">
      <Monitor size={11} /> {nameOf(job.runnerAccountId)}'s computer
    </Tag>
  );
}

/** Stop and Run again belong to the person whose computer runs the job. */
function RunnerLock({ job, compact }: { job: AgentJob; compact?: boolean }) {
  const nameOf = useRunnerName();
  const name = nameOf(job.runnerAccountId);
  return (
    <span className={cx("inline-flex items-center gap-1 text-faint", compact ? "text-[11px]" : "text-[12px]")} title={`Only ${name} can stop or rerun this. It runs on their computer.`}>
      <Lock size={11} /> {name}'s run
    </span>
  );
}

/** The card's focus edge: the title is the card's button, and the whole card shows its focus. */
const CARD_FOCUS = "has-[[data-job-open]:focus-visible]:border-[rgb(var(--accent-rgb))] has-[[data-job-open]:focus-visible]:shadow-[0_0_0_1px_rgb(var(--accent-rgb))]";

/** Opens the task: the card's title, a real button for the keyboard; a click anywhere on the card does the same. */
function CardTitle({ taskId, title, kind }: { taskId: string; title: string; kind: "code" | "research" }) {
  const peek = usePeek();
  const Icon = kind === "code" ? Code2 : FileText;
  return (
    <button
      type="button"
      data-job-open
      className="flex min-w-0 flex-1 items-start gap-1.5 text-left outline-none focus-visible:outline-none"
      onClick={(event) => {
        event.stopPropagation();
        peek.open(taskId);
      }}
    >
      <Icon size={13} className="mt-0.5 shrink-0 text-faint" aria-hidden />
      <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-5">{title}</span>
    </button>
  );
}

/** What a waiting card offers: the request in Needs me, and the run's trace (`/runs?run=`) when run history is on. */
function RequestActions({ runId, children }: { runId: string | null; children?: React.ReactNode }) {
  const historyOn = useModuleOn("runs");
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5" onClick={(event) => event.stopPropagation()}>
      <Link href="/needs-me" className="btn py-0.5 text-[12px]" title="Answer in Needs me">
        Answer <ArrowUpRight size={12} aria-hidden />
      </Link>
      {runId && historyOn ? (
        <Link href={`/runs?run=${runId}`} scroll={false} className="btn-ghost px-1.5 py-0.5 text-[12px]" title="Every step and tool call so far">
          Trace
        </Link>
      ) : null}
      <div className="flex-1" />
      {children}
    </div>
  );
}

export function JobCard({ job }: { job: AgentJob }) {
  const peek = usePeek();
  const historyOn = useModuleOn("runs");
  const live = job.status === "claimed" || job.status === "running" || job.status === "stopping" || job.status === "waiting_approval";
  const waiting = job.status === "waiting_approval";
  const showProgress = useDelayedFlag(Boolean(live && job.progress));
  const elapsed = useElapsed(job.startedAt, live, job.finishedAt);
  const state = jobTone(job);
  const question = waiting ? (job.request?.text ?? job.progress) : null;
  const control = job.yours === false ? <RunnerLock job={job} compact /> : job.status === "queued" || live ? <StopButton job={job} compact /> : !job.deviceId && RETRYABLE.has(job.status) ? <RunAgainButton job={job} compact /> : null;
  return (
    <div
      onClick={() => peek.open(job.taskId)}
      data-active={peek.peekId === job.taskId || undefined}
      data-job-card={job.id}
      className={cx("tile min-w-0 cursor-pointer space-y-1.5 rounded-md bg-panel px-3 py-2.5 text-[12.5px] [overflow-wrap:anywhere]", CARD_FOCUS, job.status === "failed" && "m-tool")}
      data-motion-slot={waiting ? "needs.waiting" : job.status === "failed" ? "state.error" : job.status === "running" || job.status === "queued" ? "run.progress" : undefined}
      data-state={waiting ? "waiting" : job.status === "failed" ? "error" : job.status === "queued" ? "queued" : job.status === "running" ? "running" : "done"}
    >
      <div className="flex items-start gap-1.5">
        <CardTitle taskId={job.taskId} title={job.title} kind={job.kind} />
        {job.position ? <span className="shrink-0 rounded bg-raised px-1.5 text-[11px] text-muted" title="Place in the queue">#{job.position}</span> : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Tag tone={state.tone} className="min-w-0 max-w-full shrink truncate">{state.label}</Tag>
        {job.deviceName && !state.label.includes(job.deviceName) ? <span className="min-w-0 max-w-[12rem] truncate text-[11.5px] text-muted">{job.deviceName}</span> : null}
        <RunnerTag job={job} />
        {job.resume ? <span title={`Carried on by itself: ${job.resume.reason}`}><Tag tone="orange">{`resumed ${job.resume.attempt}/${job.resume.of}`}</Tag></span> : null}
        <PriorityTag priority={job.priority} />
        {job.kind === "code" && !job.cloudAgent ? (
          <>
            <span title={job.deviceId ? (job.executionMode === "sandbox" ? "macOS sandbox" : `Runs unconfined on ${job.deviceName || "this computer"}`) : job.executionMode === "sandbox" ? "Sandboxed where this computer has an OS sandbox (macOS)" : "Runs unconfined on this computer"}>
              {job.executionMode === "sandbox" ? <ShieldCheck size={13} className="text-ok" /> : <ShieldAlert size={13} className="text-warn" />}
            </span>
            {job.delivery !== "local" ? <span className="text-muted">{DELIVERY[job.delivery]}</span> : null}
            {job.useCredentials ? <Lock size={12} className="text-warn" /> : null}
          </>
        ) : null}
      </div>
      {question ? (
        <div className="line-clamp-2 text-[12.5px] leading-[18px] text-ink" title={question} data-testid="job-question">
          {question}
        </div>
      ) : showProgress && job.progress ? (
        <div className="flex items-center gap-1.5 text-muted">
          <span className="min-w-0 flex-1 truncate">{job.progress}</span>
        </div>
      ) : null}
      {job.status === "queued" && (job.waitingBrief || job.waitingFor) ? (
        <div className="truncate text-[12px] leading-[17px] text-muted" title={job.waitingFor ?? undefined} data-testid="job-waiting-for">
          {job.waitingBrief ?? job.waitingFor}
        </div>
      ) : null}
      {job.error ? <div className="line-clamp-2 text-danger" title={job.error}>{job.error}</div> : null}
      <CloudRunLine job={job} compact />
      <JobResults job={job} />
      {job.status === "interrupted" && job.deviceId && !job.deviceRevoked && job.yours !== false ? <RunAgain job={job} /> : null}
      {waiting ? <RequestActions runId={job.runId ?? null}>{control}</RequestActions> : null}
      <div className="flex items-center justify-between gap-2 pt-0.5 text-[11.5px] text-faint">
        <span className="min-w-0 truncate">
          <ModelLogo model={job.model} /> {job.model}
          {job.turns ? ` · ${plural(job.turns, "turn")} · ${plural(job.toolCalls, "tool")}` : ""}
          {live && elapsed ? ` · ${elapsed}` : job.finishedAt ? ` · ${relative(job.finishedAt)}` : ""}
        </span>
        {waiting ? null : (
          <span className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
            {live && job.runId && historyOn ? (
              <Link href={`/runs?run=${job.runId}`} scroll={false} className="btn-ghost px-1.5 py-0 text-[12px]" title="Every step and tool call so far">
                Trace
              </Link>
            ) : null}
            {control}
          </span>
        )}
      </div>
    </div>
  );
}

/** The latest agent attempt for a task, live, on the task page. */
export function TaskAgentPanel({ taskId }: { taskId: string }) {
  const workspaceOn = useModuleOn("workspace");
  const historyOn = useModuleOn("runs");
  const jobs = useQuery({
    queryKey: ["task-jobs", taskId],
    queryFn: () => api.taskJobs(taskId),
    enabled: workspaceOn,
    refetchInterval: (query) => (query.state.data?.jobs.some((job) => ["queued", "claimed", "running", "stopping", "waiting_approval"].includes(job.status)) || TEAM_AT_WORK.has(query.state.data?.team?.state ?? "") ? 3000 : false),
  });
  const job = jobs.data?.jobs[0];
  // The task went to a team after its latest run alone: the team's panel instead (roles/team-assign.ts in hub-api).
  const team = jobs.data?.team && (!job || jobs.data.team.createdAt >= job.createdAt) ? jobs.data.team : null;
  const live = job && !team ? ["claimed", "running", "stopping", "waiting_approval"].includes(job.status) : false;
  const detail = useQuery({ queryKey: ["job", job?.id], queryFn: () => api.job(job!.id), enabled: live && Boolean(job), refetchInterval: job && live ? 2000 : false });
  const showProgress = useDelayedFlag(Boolean(live && job?.progress));
  const elapsed = useElapsed(job?.startedAt ?? null, live, job?.finishedAt ?? null);
  if (team) return <TaskTeamPanel team={team} />;
  if (!job) return null;
  const state = jobTone(job);
  const answeredBy = job.modelUsed && !sameModel(job.model, job.modelUsed) ? job.modelUsed : null;
  return (
    <div className={cx("mt-4 rounded-lg border px-3 py-2.5 text-[12.5px]", live ? "border-[rgb(var(--accent-rgb)/0.45)] bg-[var(--accent-soft)]" : "border-line bg-raised")}>
      <div className="flex flex-wrap items-center gap-2">
        <AgentActivityMark key={job.id} kind={job.status === "running" && !job.finishedAt && (job.cloud ? job.cloud.status === "running" : job.deviceOnline !== false && !job.deviceRevoked) ? "weave" : null} />
        <Tag tone={state.tone}>{state.label}</Tag>
        {job.origin === "web" ? <Tag tone="blue">from web</Tag> : null}
        {job.resume ? <span title={`Carried on by itself: ${job.resume.reason}`}><Tag tone="orange">{`resumed ${job.resume.attempt}/${job.resume.of}`}</Tag></span> : null}
        {job.position ? <span className="text-muted">#{job.position} in the queue</span> : null}
        <span className="text-muted">{job.kind === "code" ? "Code" : "Research"} · <ModelLogo model={job.model} /> {job.model}</span>
        {answeredBy ? <span className="text-warn" title="The model the provider reported for this run">answered by {answeredBy}</span> : null}
        {job.turns ? <span className="text-faint">{job.turns} turns · {job.toolCalls} tools · {(job.tokensIn + job.tokensOut).toLocaleString()} tokens</span> : null}
        {elapsed ? <span className="text-faint">{live ? elapsed : `took ${elapsed}`}</span> : null}
        {job.costUsd != null ? <span className="text-faint">{usd(job.costUsd)}</span> : null}
        <div className="flex-1" />
        {job.reviewId ? (
          <Link href={`/code/review?review=${job.reviewId}`} className="text-accent hover:underline">
            Review changes
          </Link>
        ) : job.deviceId && job.deviceReviewId && job.yours !== false ? (
          <Link href={`/code/review?device=${encodeURIComponent(job.deviceId)}&review=${encodeURIComponent(job.deviceReviewId)}`} className="text-accent hover:underline" title={`Accept, reject and edit on ${job.deviceName ?? "your computer"}`}>
            Review changes
          </Link>
        ) : null}
        {job.yours === false ? <RunnerLock job={job} /> : job.status === "queued" || live ? <StopButton job={job} /> : !job.deviceId && RETRYABLE.has(job.status) ? <RunAgainButton job={job} /> : null}
      </div>
      {showProgress && job.progress ? (
        <div className="mt-1.5 flex items-center gap-1.5 text-muted">
          {job.status === "waiting_approval" ? (
            <Link href="/needs-me" className="text-accent hover:underline">
              {job.progress} →
            </Link>
          ) : (
            <span className="truncate">{job.progress}</span>
          )}
        </div>
      ) : null}
      {job.sessionRestart ? (
        <div className="mt-1.5 text-[12px] leading-[17px] text-muted" data-testid="job-session-restart">
          {job.sessionRestart === "gone"
            ? `The earlier task's session no longer exists in ${agentName(job.provider)} (deleted or expired there), so this run started a new session in the same folder, with the earlier task's summary.`
            : job.sessionRestart === "busy"
              ? "The ChatGPT app kept the earlier task's conversation open for the whole wait, so this run started a new session in the same folder, with the earlier task's summary. Before continuing a task, switch to another chat in the app or quit it."
              : "The earlier task's agent session was deleted in Ensemble, so this run started a new session in the same folder, with the earlier task's summary."}
        </div>
      ) : null}
      {job.sessionChoice ? (
        <div className="mt-1.5 text-[12px] leading-[17px] text-muted" data-testid="job-session-choice">
          Continued the agent's session{job.sessionChoice.why ? `: ${job.sessionChoice.why}` : job.sessionChoice.title ? ` from “${job.sessionChoice.title}”` : ""}. To start fresh, assign it again with “Always start a new agent session”.
        </div>
      ) : null}
      {job.cloud ? <div className="mt-1.5"><CloudRunLine job={job} /></div> : null}
      {!live && job.error ? <div className="mt-1.5 break-words text-muted"><LinkifiedText text={job.error} /></div> : null}
      {!live && job.summary && job.summary !== job.error ? <AgentOutput key={job.id} job={job} /> : null}
      {live && detail.data?.log ? (
        <pre data-testid="job-live-log" className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded border border-line bg-panel p-2 font-mono text-[11px] leading-4 text-muted">
          <LinkifiedText text={detail.data.log.slice(-4000)} plain />
        </pre>
      ) : null}
      <JobResults job={job} events={detail.data?.events} />
      {job.status === "interrupted" && job.deviceId && !job.deviceRevoked ? <RunAgain job={job} /> : null}
      {job.runId && historyOn ? (
        <Link href={`/runs?run=${job.runId}`} className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink" title="Every step and tool call, with timings" data-job-trace>
          What it did <ArrowUpRight size={12} />
        </Link>
      ) : null}
    </div>
  );
}

const TEAM_AT_WORK = new Set<string>(["queued", "working", "needs_you"]);

const TEAM_STATE: Record<TaskTeamState, { label: string; tone: "green" | "red" | "yellow" | "gray" | "blue" | "orange" }> = {
  queued: { label: "Queued", tone: "gray" },
  working: { label: "Working", tone: "blue" },
  needs_you: { label: "Needs you", tone: "orange" },
  paused: { label: "Paused", tone: "yellow" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  stopped: { label: "Stopped", tone: "gray" },
};

/**
 * A task its team works on, on the task page (docs/06 §3): how the team stands, its roles, the lead's agent and
 * model, the lead's thread in Agents, Stop, the lead's latest reply once the team settled, and the links its runs made.
 */
export function TaskTeamPanel({ team }: { team: TaskTeam }) {
  const client = useQueryClient();
  const toast = useToast();
  const historyOn = useModuleOn("runs");
  const lead = team.lead;
  const atWork = TEAM_AT_WORK.has(team.state);
  const leadLive = ["queued", "claimed", "running", "stopping", "waiting_approval"].includes(lead.status);
  // A team waiting for its computer says so, as a run does.
  const state = team.state === "queued" ? jobTone(lead) : TEAM_STATE[team.state];
  const stop = useMutation({
    // The lead's turn at work stops with its team; with only its roles at work, Stop team.
    mutationFn: () => (leadLive ? api.stopJob(lead.id) : api.stopCodeTeam(team.threadId)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["task-jobs"] });
      void client.invalidateQueries({ queryKey: ["workspace"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const parts = [team.roles.working ? `${team.roles.working} working` : null].filter(Boolean);
  return (
    <div className={cx("mt-4 rounded-lg border px-3 py-2.5 text-[12.5px]", atWork ? "border-[rgb(var(--accent-rgb)/0.45)] bg-[var(--accent-soft)]" : "border-line bg-raised")} data-testid="task-team">
      <div className="flex flex-wrap items-center gap-2">
        <AgentActivityMark key={team.threadId} kind={team.state === "working" ? "weave" : null} />
        <Tag tone={state.tone}>{state.label}</Tag>
        <span className="inline-flex min-w-0 items-center gap-1 text-muted">
          <UsersRound size={12} aria-hidden /> Team{team.roles.names.length ? ` · ${team.roles.names.join(", ")}` : ""}
        </span>
        <span className="text-muted">
          <ModelLogo model={lead.model} /> {agentName(lead.provider)} leads{lead.model && lead.model !== "default" ? ` · ${lead.model}` : ""}
        </span>
        <div className="flex-1" />
        <Link href={`/code?view=agent&thread=${encodeURIComponent(team.threadId)}`} className="inline-flex items-center gap-0.5 text-accent hover:underline" title="The lead's thread in Agents, with its roles' threads">
          Open the thread <ArrowUpRight size={12} aria-hidden />
        </Link>
        {lead.yours === false ? <RunnerLock job={lead} /> : atWork ? (
          <button type="button" className="btn-ghost py-0.5 text-[12px]" disabled={stop.isPending || lead.status === "stopping"} onClick={() => stop.mutate()} title={lead.status === "queued" ? "Remove the lead's turn from the queue" : "Stop the lead and its roles"}>
            <Square size={11} /> {lead.status === "queued" && !team.roles.total ? "Cancel" : "Stop"}
          </button>
        ) : null}
      </div>
      {parts.length || team.roles.needsYou ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-muted" role="status">
          {parts.join(" · ")}
          {team.roles.needsYou ? (
            <>
              {parts.length ? <span>·</span> : null}
              <Link href="/needs-me" className="text-warn hover:underline">{team.roles.needsYou} needs you</Link>
            </>
          ) : null}
        </div>
      ) : null}
      {leadLive && lead.progress && lead.status !== "queued" ? <div className="mt-1.5 truncate text-muted">{lead.progress}</div> : null}
      {team.state === "paused" ? <div className="mt-1.5 text-muted">The team paused. Read the roles' reports in the thread, then message the lead to go on.</div> : null}
      {!atWork && lead.error && team.state === "failed" ? <div className="mt-1.5 break-words text-muted"><LinkifiedText text={lead.error} /></div> : null}
      {!atWork && lead.summary && lead.summary !== lead.error ? <AgentOutput key={lead.id} job={lead} /> : null}
      <div className="mt-1.5">
        <JobResults job={{ ...lead, results: team.results as AgentJob["results"] }} />
      </div>
      {lead.runId && historyOn && !atWork ? (
        <Link href={`/runs?run=${lead.runId}`} className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink" title="The lead's last turn, every step and tool call">
          What the lead did <ArrowUpRight size={12} />
        </Link>
      ) : null}
    </div>
  );
}

/** What the agent wrote at the end, on the task page: its answer or report, formatted, and the files it changed. */
function AgentOutput({ job }: { job: AgentJob }) {
  const [open, setOpen] = useState(true);
  const [full, setFull] = useState(false);
  const files = job.files ?? [];
  const long = (job.summary ?? "").length > 1800;
  return (
    <div className="mt-2 rounded-md border border-line bg-panel">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12.5px] font-medium" aria-expanded={open}>
        <ChevronRight size={12} className={cx("shrink-0 text-faint transition-transform", open && "rotate-90")} />
        Agent output
        {files.length ? <span className="font-normal text-faint">· {plural(files.length, "file")} changed</span> : null}
      </button>
      {open ? (
        <div className="border-t border-line px-3 py-2.5">
          <div className={cx("relative", long && !full && "max-h-[420px] overflow-hidden")}>
            <MarkdownText text={job.summary ?? ""} className="space-y-2 text-[13px] leading-[1.6]" />
            {long && !full ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-panel to-transparent" /> : null}
          </div>
          {long ? (
            <button type="button" className="mt-1 text-[12px] text-accent hover:underline" onClick={() => setFull(!full)}>
              {full ? "Show less" : "Show all"}
            </button>
          ) : null}
          {files.length ? (
            <div className="mt-2.5 border-t border-line pt-2">
              {files.slice(0, 12).map((file) => (
                <div key={file.path} className="flex items-center gap-2 font-mono text-[11.5px]">
                  {job.deviceId ? (
                    <Link href={`/code?job=${job.id}&file=${encodeURIComponent(file.path)}`} className="min-w-0 flex-1 truncate text-muted hover:text-accent hover:underline">
                      {file.path}
                    </Link>
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-muted">{file.path}</span>
                  )}
                  <span className="text-ok">+{file.added}</span>
                  <span className="text-danger">−{file.removed}</span>
                </div>
              ))}
              {files.length > 12 ? <div className="text-[11.5px] text-faint">and {files.length - 12} more</div> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Links to what the run made: the pull request Ensemble opened (merged or open), commits, branches. */
function JobResults({ job, events }: { job: AgentJob; events?: JobEvent[] }) {
  const pr = job.kind === "code" ? runPullRequest({ summary: job.summary, events }) : null;
  const results = (job.results ?? []).filter((result) => !pr || result.url.replace(/\/$/, "") !== pr.url.replace(/\/$/, ""));
  if (!results.length && !pr) return null;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {pr ? (
        <a href={pr.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline" data-testid="job-pull-request" onClick={(event) => event.stopPropagation()}>
          <GitPullRequest size={12} aria-hidden /> {runPullRequestLabel(pr)}
        </a>
      ) : null}
      {results.map((result) => (
        result.url.startsWith("https://") ? (
          <a key={`${result.kind}:${result.url}`} href={result.url} target="_blank" rel="noreferrer" className="text-accent hover:underline" onClick={(event) => event.stopPropagation()}>
            {resultLabel(result.kind, result.url, result.sha)}
          </a>
        ) : (
          <span key={`${result.kind}:${result.url}`}>{resultLabel(result.kind, result.url, result.sha)}</span>
        )
      ))}
    </div>
  );
}

function RunAgain({ job }: { job: AgentJob }) {
  const client = useQueryClient();
  const toast = useToast();
  const pushed = job.delivery === "push" || (job.results ?? []).length > 0;
  const again = useMutation({
    mutationFn: () => api.assign(rerunAssignInput(job)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["workspace"] });
      void client.invalidateQueries({ queryKey: ["task-jobs"] });
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  return (
    <div className="space-y-1">
      {pushed ? <div className="text-[12px] text-muted">The branch might already exist on the remote.</div> : null}
      <button
        type="button"
        className="btn py-0.5 text-[12px]"
        disabled={again.isPending}
        onClick={(event) => {
          event.stopPropagation();
          again.mutate();
        }}
      >
        Run again
      </button>
    </div>
  );
}
