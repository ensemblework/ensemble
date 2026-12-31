"use client";

/**
 * A coding run inside a conversation, and the session card of the agent session it belongs to. A
 * status line (engine, model, thinking level, computer, live time, Stop) with the settings asked for,
 * sent and reported, the latest progress, what the run asks you (answered right here), the session
 * (one line until opened: status, what it does now, its queue and controls: components/chat/session.tsx),
 * the live view of its browser tab while it works (owner only), "Show the work" (the structured report
 * and the work log, read from the job's run while it is open), the evidence, the files it changed and
 * its summary.
 *
 * The status line and live timer are adapted from T3 Code's ThreadStatusLine, AgentElapsed and
 * WorkingTimer, the changed-file counts from its DiffStatLabel, and the inline approvals from its
 * ComposerPendingApprovalPanel (MIT License, Copyright (c) 2026 T3 Tools Inc.).
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronRight, ExternalLink, Square, Wrench } from "lucide-react";
import { FileChangesCard } from "./file-changes";
import { pageAddress, takeoverReady } from "@node/lib/captures";
import { ENSEMBLE_LINKS } from "@node/lib/config";
import { approvalCheckpoint, decisionCheckpoint, type Checkpoint } from "@node/lib/checkpoints";
import { answeredForJob, approvalsForRun, decisionsForJob } from "@node/lib/decisions";
import { previewText } from "@node/lib/ensemble";
import { blockedReason, checkTally, outcomeBadge } from "@node/lib/plan";
import { evidenceItems } from "@node/lib/evidence";
import { useAnsweredApprovals, useApprovals, useDecisions, useDevices, useJob, useRecentDecisions, useRunSteps, useStopJob } from "@node/lib/hooks";
import { sessionAgent } from "@node/lib/session";
import { RUN_LABEL } from "@node/lib/text";
import { toast, toastError } from "@node/lib/toast";
import type { AgentDecision, ApprovalRecord, Message, NodePublic, RunSession, RunSettings, StepReport } from "@node/lib/types";
import { cardRunSettings, elapsedSeconds, formatElapsed, runEnded, runFacts, runStatus, workLog } from "@node/lib/work-log";
import { ApprovalActions, DecisionActions } from "../decision-answer";
import { External, Pill, Spinner } from "../ui";
import { AgentActivityMark } from "../motion/agent-activity-mark";
import { EvidenceGallery, type RequirementLink } from "./evidence";
import { LiveView } from "./live-view";
import { CheckpointChip } from "./owner-card";
import type { MessageContext } from "./message";
import { ReportView } from "./report";
import { RichText } from "./rich-text";
import { SessionFooter, SessionPanel, sessionPanelShows, SettingsView, ToldDisclosure } from "./session";
import { WorkLogView } from "./work-log";
import { ModelLogo } from "../model-logo";
import { TakeoverView } from "../takeover-view";
import { useFileWorkspace } from "../files/workspace";

const RUN_TONE: Record<string, "ok" | "warn" | "danger" | "accent" | "muted"> = {
  succeeded: "ok",
  failed: "danger",
  interrupted: "warn",
  cancelled: "muted",
  waiting_approval: "warn",
  blocked: "warn",
  running: "accent",
  claimed: "accent",
  stopping: "accent",
  queued: "muted",
};

/** A run its node took over with a newer call in the same session (Ensemble's node/sessions.ts). */
const QUIET: Record<string, { label: string; note: string }> = {
  steered: { label: "Updated", note: "You changed this work: it goes on with your update in the run below." },
  replaced: { label: "Replaced", note: "Replaced by newer work in the same session." },
  stopped: { label: "Stopped", note: "Stopped. What it changed so far stays." },
  paused: { label: "Stopped", note: "Stopped when you paused the node. What it changed so far stays." },
};

/** True while the element is on screen (or near it). */
function useOnScreen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), { rootMargin: "200px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return visible;
}

/** Time since `since`, ticking each second without re-rendering the card. */
function Elapsed({ since }: { since: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const tick = () => {
      const text = formatElapsed(elapsedSeconds(since, null) ?? 0);
      if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <span ref={ref} className="whitespace-nowrap tabular-nums">
      {formatElapsed(elapsedSeconds(since, null) ?? 0)}
    </span>
  );
}

/** The files the run changed (spec §6.4): each opens its original beside the chat. */
function ChangedFiles({ files, jobId, deviceId, deviceName }: { files: Array<{ path: string; added: number; removed: number }>; jobId: string; deviceId?: string | null; deviceName?: string | null }) {
  const workspace = useFileWorkspace();
  return (
    <FileChangesCard
      files={files.map((file) => ({ key: file.path, path: file.path, added: file.added || 0, removed: file.removed || 0 }))}
      where={deviceName}
      onOpen={(file) => workspace.open({ source: { kind: "job", id: jobId, path: file.path }, deviceId })}
    />
  );
}

/** What the run asks, one card at a time, answered here. */
function NeedsYou({ decisions, approvals, jobId, runId }: { decisions: AgentDecision[]; approvals: ApprovalRecord[]; jobId: string; runId: string | null }) {
  const total = decisions.length + approvals.length;
  const decision = decisions[0];
  const approval = decision ? undefined : approvals[0];
  const label = decision ? (decision.event === "question" ? "Question" : decision.detail?.command ? "Command approval" : "Permission") : "Approval";
  return (
    <section className="mt-3 rounded-xl bg-warn/[.08] p-3" role="group" aria-label={`Waiting for you: ${label}`}>
      <div className="flex items-center gap-2 text-[11px]">
        <span className="h-1.5 w-1.5 rounded-full bg-warn motion-safe:animate-pulse" aria-hidden />
        <span className="font-medium text-warn">Waiting for you · {label}</span>
        {total > 1 ? <span className="ml-auto tabular-nums text-muted">1 of {total}</span> : null}
      </div>
      {decision ? (
        <>
          <p className="mt-1 break-words text-sm font-medium">
            {decision.detail?.header ? `${decision.detail.header}: ` : ""}
            {decision.title}
          </p>
          {decision.detail?.command ? (
            <pre className="scroll-thin mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-ink/[.05] p-2 font-mono text-xs" tabIndex={0} aria-label="Command">
              {decision.detail.command}
            </pre>
          ) : null}
          <div className="mt-2.5">
            <DecisionActions key={decision.id} decision={decision} size="sm" />
          </div>
        </>
      ) : approval ? (
        <>
          <p className="mt-1 break-words text-sm font-medium">{approval.title}</p>
          {previewText(approval.preview) ? (
            <pre className="scroll-thin mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-ink/[.05] p-2 font-mono text-xs" tabIndex={0} aria-label="What it would do">
              {previewText(approval.preview)}
            </pre>
          ) : null}
          <div className="mt-2.5">
            <ApprovalActions key={approval.id} approval={approval} jobId={jobId} runId={runId ?? undefined} size="sm" />
          </div>
        </>
      ) : null}
    </section>
  );
}

type Answered = { id: string; at: number; point: Checkpoint; title: string; command: string | null };

/** One answered question or approval of the run: its checkpoint, which opens to what was asked. */
function AnsweredItem({ row }: { row: Answered }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="max-w-full">
      <CheckpointChip point={row.point} expanded={open} onToggle={() => setOpen(!open)} controls={id} />
      {open ? (
        <div id={id} className="mt-1 rounded-lg bg-ink/[.035] px-2.5 py-1.5 text-xs">
          <p className="break-words text-ink/90">{row.title}</p>
          {row.command ? <pre className="scroll-thin mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted">{row.command}</pre> : null}
        </div>
      ) : null}
    </li>
  );
}

/** What the run asked that is no longer waiting: answered here or anywhere, or gone unanswered. The newest three, then the rest on request. */
function AnsweredList({ rows }: { rows: Answered[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(-3);
  return (
    <div className="mt-2" role="group" aria-label="What it asked you">
      {rows.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className="mb-1 text-xs text-muted hover:text-ink">
          Show {rows.length - shown.length} earlier
        </button>
      ) : null}
      <ul className="flex flex-col items-start gap-1">
        {shown.map((row) => (
          <AnsweredItem key={row.id} row={row} />
        ))}
      </ul>
    </div>
  );
}

/** A run's agent session (`data.session`), when Ensemble sends one with an id. */
function sessionOf(value: unknown): RunSession | null {
  const raw = value as Partial<RunSession> | null | undefined;
  return raw && typeof raw.id === "string" ? { ...raw, id: raw.id, status: typeof raw.status === "string" ? raw.status : "", queue: Array.isArray(raw.queue) ? raw.queue : [] } : null;
}

/** A report in a few words for the "Show the work" line: its outcome and its checks. */
function reportLine(report: StepReport): string {
  const line = [outcomeBadge(report.outcome)?.label ?? null, checkTally(report.checks)].filter(Boolean).join(", ");
  return line ? `Report: ${line}` : "Report";
}

/** A run's structured report (`data.report`), when it is one. */
function reportOf(value: unknown): StepReport | null {
  const raw = value as Partial<StepReport> | null | undefined;
  return raw && typeof raw.outcome === "string" && typeof raw.summary === "string" ? (raw as StepReport) : null;
}

export function RunCard({ message, ctx, node, requirementOf, inStep = false }: { message: Message; ctx: MessageContext; node?: NodePublic; requirementOf?: (id: string) => RequirementLink | null; inStep?: boolean }) {
  const data = message.data;
  const jobId = typeof data.jobId === "string" ? data.jobId : "";
  const box = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(box);
  const [open, setOpen] = useState(false);
  // Taking over the tab its live view shows (B21): which tab, and what to call it in the view.
  const [takeover, setTakeover] = useState<{ tab: string | null; site: string } | null>(null);
  const job = useJob(jobId, { enabled: Boolean(jobId) && (onScreen || open), poll: !runEnded(data.status) && (onScreen || open) });
  const detail = job.data?.job;
  const status = runStatus(data.status, detail?.status);
  const ended = runEnded(status);
  const steps = useRunSteps(jobId, detail?.runId, open, !ended && open && onScreen);
  const events = job.data?.events;
  const log = useMemo(() => (steps.data ? workLog(steps.data, events ?? []) : null), [steps.data, events]);
  const decisions = useDecisions();
  const approvals = useApprovals();
  // A question with its own card in the chat is answered there (and keeps its checkpoint there); an older Ensemble posts none.
  const cardOf = ctx.decisionCardOf;
  const hasCard = useMemo(() => (cardOf ? (decisionId: string) => Boolean(cardOf(decisionId)) : undefined), [cardOf]);
  const asks = decisionsForJob(decisions.data, jobId, hasCard);
  const carded = cardOf && jobId ? decisionsForJob(decisions.data, jobId).filter((row) => cardOf(row.id)) : [];
  const runApprovals = approvalsForRun(approvals.data, detail?.runId, jobId);
  const owner = node?.ownerId === ctx.meId;
  // What it asked that no longer waits: Ensemble's recent answers, and approvals answered in this tab.
  const recent = useRecentDecisions(owner && Boolean(jobId) && (onScreen || open));
  const answeredHere = useAnsweredApprovals();
  const answered = useMemo<Answered[]>(() => {
    const runId = detail?.runId ?? null;
    return [
      ...answeredForJob(recent.data, jobId, hasCard).map((row) => ({ id: row.id, at: Date.parse(row.decidedAt ?? row.requestedAt) || 0, point: decisionCheckpoint(row), title: `${row.detail?.header ? `${row.detail.header}: ` : ""}${row.title}`, command: row.detail?.command ?? null })),
      ...answeredHere.filter((row) => (runId && row.runId === runId) || (jobId && row.jobId === jobId)).map((row) => ({ id: row.id, at: Date.parse(row.at) || 0, point: approvalCheckpoint(row), title: row.title, command: null })),
    ].sort((a, b) => a.at - b.at);
  }, [recent.data, answeredHere, jobId, detail?.runId, hasCard]);
  const stop = useStopJob();
  const session = sessionOf(data.session);
  const agent = sessionAgent(session);
  const report = reportOf(data.report);
  const evidence = useMemo(() => evidenceItems(data.evidence), [data.evidence]);
  // The packet Ensemble compiled for the agent (a plan step sent straight to it), or its one request for a result.
  const told = typeof data.told === "string" && data.told.trim() ? data.told : null;
  const reportAsked = data.reportAsked === true;

  const progress = (detail?.progress ?? data.progress ?? "").trim();
  const summary = (detail?.summary ?? data.summary ?? log?.result ?? "").trim();
  // What it did, in its own words: the report's summary when it reported (the rest of the report is behind "Show the work").
  const reply = ended ? (report && jobId ? report.summary.trim() || summary : report ? "" : summary) : "";
  const error = (detail?.error ?? data.error ?? "").trim();
  const computer = detail?.deviceName ?? data.computer ?? null;
  // The engine, model, thinking and context: the job's once read, the card's own settings until then and for what the job leaves out.
  const cardSettings = cardRunSettings(data);
  const facts = runFacts(detail ?? null, { ...cardSettings, engine: cardSettings.engine ?? agent.id ?? agent.name ?? null });
  const took = ended ? elapsedSeconds(detail?.startedAt, detail?.finishedAt) : null;
  const toolCalls = detail?.toolCalls ?? 0;
  const quiet = typeof data.quiet === "string" ? QUIET[data.quiet] : undefined;
  // A run in a session stops from its session (keeping or dropping the queue); others from here.
  const canStop = !session && !ended && status !== "stopping" && !quiet && owner && detail?.yours !== false;
  const pill = quiet && (ended || status === "stopping") ? { label: quiet.label, tone: "muted" as const } : { label: RUN_LABEL[status] ?? status, tone: RUN_TONE[status] ?? "muted" };
  const queuedNote = status === "queued" && data.delivery === "queue" ? "Queued in the session: it starts when the run before it ends." : null;
  const waiting = status === "waiting_approval";
  const attempt = typeof data.attempt === "number" && data.attempt > 1 ? data.attempt : null;
  const sessionPanel = Boolean(session && !quiet && sessionPanelShows(status));
  const working = !ended && (status === "running" || status === "claimed");
  // The run's computer can show its browser here (it reports `takeover`): its live view offers Take over.
  const devices = useDevices(owner && working && Boolean(detail?.deviceId));
  const canTakeOver = owner && working && takeoverReady(devices.data?.find((row) => row.id === detail?.deviceId)?.capabilities);

  const stopRun = () => {
    stop.mutate(jobId, { onSuccess: () => toast("Stopping the run.", "ok"), onError: toastError });
  };

  return (
    <div ref={box} className="mt-1 card-frame p-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0"><ModelLogo provider={detail?.provider ?? agent.id ?? cardSettings.engine} model={detail?.provider === "ensemble" ? detail.model : undefined} size={19} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <p className="min-w-0 break-words text-sm font-medium">{message.body}</p>
            <div className="flex shrink-0 items-center gap-1.5">
              {reportAsked ? (
                <span title="It ended without reporting its result, so Ensemble asked it once, in the same session.">
                  <Pill tone="muted">Asked for its result</Pill>
                </span>
              ) : null}
              <AgentActivityMark kind={!ended && status === "running" ? "weave" : null} rest={!ended && status === "running"} />
              <Pill tone={pill.tone}>{pill.label}</Pill>
              {canStop ? (
                <button
                  type="button"
                  onClick={stopRun}
                  disabled={stop.isPending}
                  aria-label="Stop the run"
                  title="Stop the run"
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-ink/[.05] px-2 text-xs text-muted transition-colors duration-100 hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                >
                  {stop.isPending ? <Spinner size={14} /> : <Square size={12} fill="currentColor" />} Stop
                </button>
              ) : null}
            </div>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {facts.length ? <span className="font-medium text-ink/80">{facts[0]}</span> : null}
            {[...facts.slice(1), computer ? `on ${computer}` : "on your computer"].map((fact, at) => (
              <Fragment key={fact}>
                {at || facts.length ? " · " : ""}
                <span>{fact}</span>
              </Fragment>
            ))}
            {!ended && detail?.startedAt ? (
              <>
                {" · "}
                <Elapsed since={detail.startedAt} />
              </>
            ) : took !== null ? (
              <>
                {" · "}
                <span className="whitespace-nowrap tabular-nums">{formatElapsed(took)}</span>
              </>
            ) : null}
            {attempt ? <span className="whitespace-nowrap">{` · attempt ${attempt}`}</span> : null}
          </p>
          <SettingsView settings={data.settings as RunSettings | undefined} />
          {told && !sessionPanel ? <ToldDisclosure told={told} handles={ctx.handles} /> : null}
        </div>
      </div>

      {takeover && jobId ? (
        <TakeoverView source={{ jobId, ...(takeover.tab ? { tab: takeover.tab } : {}) }} site={takeover.site} computer={computer ?? "your computer"} onClose={() => setTakeover(null)} />
      ) : null}

      {quiet ? <p className="mt-2 text-[13px] text-muted">{quiet.note}</p> : queuedNote ? <p className="mt-2 text-[13px] text-muted">{queuedNote}</p> : null}

      {progress && !ended && !quiet && !queuedNote && !asks.length && !runApprovals.length && !carded.length ? (
        <p className="mt-2 truncate text-[13px] text-muted" title={progress} aria-live="polite">
          {progress}
        </p>
      ) : null}

      {/* The agent's browser tab while it works: its owner's computer sends it, when there is one. */}
      {owner && jobId && !ended && !quiet ? (
        <LiveView
          jobId={jobId}
          enabled={onScreen && working}
          onTakeOver={canTakeOver ? (frame) => setTakeover({ tab: frame.tab, site: frame.title || pageAddress(frame.url) || message.body }) : undefined}
        />
      ) : null}

      {asks.length || runApprovals.length ? <NeedsYou decisions={asks} approvals={runApprovals} jobId={jobId} runId={detail?.runId ?? null} /> : null}
      {carded.length ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[13px] text-warn" data-run-asks-below>
          <span className="h-1.5 w-1.5 rounded-full bg-warn motion-safe:animate-pulse" aria-hidden />
          {carded.length === 1 ? "It waits for your answer on its card." : `It waits for ${carded.length} answers on their cards.`}
          <button type="button" onClick={() => { const id = cardOf!(carded[0]!.id)!; if (ctx.onAsk) ctx.onAsk(id); else ctx.onJump(id); }} className="font-medium link-quiet">
            Go to the {carded.length === 1 ? "question" : "first"}
          </button>
        </p>
      ) : null}
      <AnsweredList rows={answered} />

      {sessionPanel && session ? (
        <SessionPanel session={session} jobId={jobId} cardId={message.id} runStatus={status} runTitle={message.body} onScreen={onScreen} owner={owner} told={told} handles={ctx.handles} nodes={ctx.nodes} elapsed={!ended && detail?.startedAt ? <Elapsed since={detail.startedAt} /> : null} />
      ) : session && !quiet && ctx.sessionCardOf?.(session.id) === message.id ? (
        <SessionFooter session={session} cardId={message.id} owner={owner} nodes={ctx.nodes} />
      ) : null}

      {jobId ? (
        <div className="mt-2 border-t border-line/70 pt-1.5">
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls={`work-${message.id}`}
            className="flex min-h-7 w-full items-center gap-2 rounded-md px-1 text-left text-[13px] text-muted hover:bg-raised/70 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink/40"
          >
            <ChevronRight size={13} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
            <Wrench size={14} className="shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {ended ? `Worked${took !== null ? ` for ${formatElapsed(took)}` : ""}` : "Working"}
              {detail ? ` · ${toolCalls} tool ${toolCalls === 1 ? "call" : "calls"}` : ""}
              {report ? ` · ${reportLine(report)}` : ""}
            </span>
            <span className="hidden shrink-0 text-xs sm:inline">{open ? "Hide the work" : "Show the work"}</span>
          </button>
          {open ? (
            <div id={`work-${message.id}`} className="mt-1">
              {report ? <ReportView report={report} handles={ctx.handles} summary={false} /> : null}
              {job.error ? (
                <p className="px-1 text-xs text-danger">{job.error.message}</p>
              ) : !detail || (steps.isLoading && !steps.data) ? (
                <div className="flex justify-center py-3 text-muted">
                  <Spinner />
                </div>
              ) : !detail.runId ? (
                <p className="px-1 py-1 text-xs text-muted">{ended ? "This run kept no steps." : "The steps appear here once the computer starts the run."}</p>
              ) : steps.error ? (
                <p className="px-1 text-xs text-danger">{steps.error.message}</p>
              ) : log ? (
                <WorkLogView items={log.items} active={!ended} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {report && !jobId ? <ReportView report={report} handles={ctx.handles} /> : null}
      {/* A blocked run says what it needs even while its report is folded under "Show the work". */}
      {report && jobId && !open && report.outcome === "blocked" && blockedReason(report.blockedBy) ? (
        <p className="mt-2 flex items-center gap-2 text-[13px] text-warn" data-run-blocked>
          <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden />
          {blockedReason(report.blockedBy)}
        </p>
      ) : null}
      {/* Inside a plan step, the step's own gallery already holds its runs' evidence. */}
      {evidence.length && !inStep ? <EvidenceGallery items={evidence} requirementOf={requirementOf} className="mt-3" /> : null}
      {detail?.files?.length ? <ChangedFiles files={detail.files} jobId={jobId} deviceId={detail.deviceId} deviceName={detail.deviceName} /> : null}
      {reply ? (
        <div className="mt-3">
          <RichText text={reply} handles={ctx.handles} small kindLinks={Boolean(report)} />
        </div>
      ) : null}
      {error ? <p className="mt-2 break-words text-sm text-danger">{error}</p> : null}
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {data.taskId ? (
          <External href={ENSEMBLE_LINKS.task(data.taskId)} className="inline-flex items-center gap-1 link-quiet">
            Open the task in Ensemble <ExternalLink size={11} />
          </External>
        ) : null}
        {waiting && !asks.length && !runApprovals.length && !carded.length ? (
          <External href={ENSEMBLE_LINKS.needsMe} className="inline-flex items-center gap-1 text-warn hover:underline">
            Answer it in Ensemble <ExternalLink size={11} />
          </External>
        ) : null}
      </div>
    </div>
  );
}
