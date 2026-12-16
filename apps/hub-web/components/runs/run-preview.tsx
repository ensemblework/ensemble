"use client";
import { ModelLogo } from "../connectors/provider-logo";
import { AgentActivityMark } from "../motion/agent-activity-mark";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Maximize2,
  Minimize2,
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Copy,
  FileCode2,
  FileText,
  FolderGit2,
  Globe,
  Laptop,
  ListTree,
  MessageSquare,
  Pencil,
  RotateCcw,
  ScrollText,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  SquareArrowOutUpRight,
  Terminal,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { MarkdownText } from "@/components/markdown-text";
import { NodeByline } from "@/components/nodes/node-byline";
import { LinkifiedText } from "@/components/linkified-text";
import { InfoTip, Spinner, Tag, Tabs, cx } from "@/components/ui";
import { api, type RunDetail, type RunJob } from "@/lib/api";
import { friendlyDateTime, plural } from "@/lib/format";
import { useFullscreen } from "@/lib/fullscreen";
import { usePeek, useResizablePeek } from "../shell/peek";
import { useModuleOn } from "@/lib/use-module";
import { SKILL_LIST_KEY } from "@/components/skills/skill-data";
import { useModalFocus } from "@/lib/modal-focus";
import { looksLikeId } from "@/lib/code-repos";
import { duration, modelsSeen, readableTraceValue, sameModel, toolStats, traceEntries, usd, type TraceCall, type TraceEntry, type TraceKind } from "@/lib/run-trace";

export { RUN_OUTCOME } from "@/lib/run-status";
import { runPresentation } from "@/lib/run-status";
import { TurnStates } from "@/components/code/turn-states";
import { creditAmount } from "@/lib/included";
import { ENGINE_LABELS, isCodeEngine, SUBSCRIPTION_INFO } from "@ensemble/shared-types";

const LIVE = new Set(["queued", "claimed", "running", "stopping", "waiting_approval"]);

/** Still going: not ended, and its job (when it has one) not stopped; a run an older server never closed is not live. */
function runIsLive(run: RunDetail, job: RunJob | null): boolean {
  return !run.endedAt && (!job || LIVE.has(job.status));
}
const DELIVERY: Record<string, string> = { local: "Local only", commit: "May commit", push: "No git limits" };

type Tab = "trace" | "result" | "files";
type Filter = "all" | "tools" | "thinking" | "messages";

/** The run, opened from the Runs page: its trace, result, files, activity and log, beside the list. */
export function RunPreview({ runId, onClose }: { runId: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen({ escape: false });
  const resize = useResizablePeek(ref);
  const setLayer = useCallback((node: HTMLDivElement | null) => { ref.current = node; fullscreen.layer(node); }, [fullscreen.layer]);
  useModalFocus(ref, true, () => fullscreen.active ? fullscreen.exit() : onClose());
  const detail = useQuery({
    queryKey: ["run", runId],
    queryFn: () => api.run(runId),
    refetchInterval: (query) => (query.state.data && runIsLive(query.state.data.run, query.state.data.job) ? 3000 : false),
  });
  if (typeof document === "undefined") return null;
  const data = detail.data;
  return createPortal(
    <div
      ref={setLayer}
      data-modal-layer={`run-${runId}`}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Run"
      className="fixed inset-0 z-[70] flex justify-end bg-black/40"
      data-window-layer=""
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="run-sheet relative flex h-full min-w-[min(100vw,360px)] max-w-full flex-col border-l border-line bg-bg shadow-pop max-md:!w-full [overflow-wrap:anywhere]" style={{ width: fullscreen.active ? "100%" : "var(--page-width, 50%)" }}>
        {!fullscreen.active && <div role="separator" aria-orientation="vertical" aria-label="Run panel width" tabIndex={0} aria-valuemin={resize.min} aria-valuemax={resize.max} aria-valuenow={resize.width} onPointerDown={resize.onPointerDown} onKeyDown={resize.onKeyDown} onDoubleClick={resize.reset} className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-accent/30 focus-visible:bg-accent/30 max-md:hidden"/>}
        {detail.isLoading ? (
          <div className="flex flex-1 items-center justify-center" role="status" aria-label="Opening run" aria-busy="true">
            <Spinner />
          </div>
        ) : !data ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-muted">
            {detail.error ? (detail.error as Error).message : "This run is gone."}
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <RunSheet key={runId} run={data.run} job={data.job} onClose={onClose} fullscreen={fullscreen.active} onFullscreen={event => fullscreen.active ? fullscreen.exit() : fullscreen.enter(event.currentTarget)} />
        )}
      </div>
    </div>,
    document.body,
  );
}

function RunSheet({ run, job, onClose, fullscreen, onFullscreen }: { run: RunDetail; job: RunJob | null; onClose: () => void; fullscreen: boolean; onFullscreen: React.MouseEventHandler<HTMLButtonElement> }) {
  const [tab, setTab] = useState<Tab>("result");
  const peek = usePeek();
  const live = runIsLive(run, job);
  const outcome = runPresentation({ outcome: run.outcome, endedAt: run.endedAt, jobStatus: job?.status, verified: run.verified });
  // A run an older server never closed ends when its job did.
  const endedAt = run.endedAt ?? (live ? null : (job?.finishedAt ?? null));
  const entries = useMemo(() => traceEntries(run.steps, run.startedAt, endedAt), [run.steps, run.startedAt, endedAt]);
  const taskId = run.task.id;
  const elapsed = duration((endedAt ? Date.parse(endedAt) : Date.now()) - Date.parse(run.startedAt));
  const tabs: Array<{ id: Tab; label: string; badge?: number }> = [
    { id: "result", label: "Results" },
    { id: "files", label: "Files", badge: job?.files.length || undefined },
    { id: "trace", label: "Traces", badge: entries.length || undefined },
  ];
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-start gap-3 border-b border-line px-3 pb-3 pt-4 sm:px-5">
        <div className="min-w-0 flex-1 basis-full sm:basis-0">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <AgentActivityMark kind={outcome.active ? "weave" : null} />
            <Tag tone={outcome.tone}>{outcome.label}</Tag>
            {!job ? <><span>{run.worker === "workspace" ? "Agent" : "Delegated run"}</span><span>·</span></> : null}
            <span>{friendlyDateTime(run.startedAt)}</span>
            {elapsed ? (
              <>
                <span>·</span>
                <span>{live ? `${elapsed} so far` : elapsed}</span>
              </>
            ) : null}
          </div>
          {run.sourceRunId && <Link className="mt-2 block text-[12px] text-accent hover:underline" href={`/runs?run=${run.sourceRunId}`}>From feedback on an earlier run</Link>}
          {run.parent ? <Link className="mt-2 block truncate text-[12px] text-accent hover:underline" href={`/runs?run=${run.parent.id}`} data-testid="run-parent">Started by {run.parent.title}</Link> : null}
          <h2 className="mt-1.5 text-[17px] font-semibold leading-6">{run.task.title}</h2>
          {run.completion && !live ? <div className="mt-1.5"><TurnStates completion={run.completion} /></div> : null}
        </div>
        <button type="button" className="icon-btn shrink-0" aria-label={fullscreen ? "Exit full screen" : "Full screen"} onClick={onFullscreen}>{fullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
        {run.canRetry && job ? <RunAgain runId={run.id} jobId={job.id} /> : null}
        <button
          type="button"
          className="btn shrink-0 gap-1.5 py-1 text-[12.5px]"
          title="Open the task"
          onClick={() => {
            onClose();
            peek.open(taskId);
          }}
        >
          <SquareArrowOutUpRight size={13} /> Open task
        </button>
        <button type="button" className="icon-btn shrink-0" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <X size={16} />
        </button>
      </div>
      {/* Sizes inside follow the sheet's own width (it is half the screen beside the list), not the screen's. */}
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 pb-10 pt-4 [container-type:inline-size] sm:px-5">
        <Facts run={run} job={job} entries={entries} />
        <RunSkills ids={run.skillIds ?? []} />
        <StartedRuns run={run} />
        {run.error ? (
          <div className="mt-3 flex gap-2 rounded-md border border-danger/35 bg-danger/[0.07] px-3 py-2 text-[13px]">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-danger" />
            <span className="min-w-0 break-words"><LinkifiedText text={run.error} /></span>
          </div>
        ) : null}
        <div className="mt-4">
          <Tabs label="Run sections" tabs={tabs} value={tab} onChange={setTab} />
        </div>
        {tab === "trace" ? <Trace entries={entries} live={live} active={outcome.active} label={outcome.label} /> : null}
        {tab === "result" ? <><Result run={run} />{!live && <RunFeedback run={run}/>}</> : null}
        {tab === "files" ? job && (job.files.length || job.results.length) ? <Files job={job} /> : <p className="rounded-lg border border-dashed border-line p-6 text-center text-[13px] text-muted">{live ? "Files appear here as the run creates or changes them." : "This run did not create or change any files."}</p> : null}
      </div>
    </>
  );
}

/** The runs this run started (a lead's turn: its roles' steps), each opening its own sheet. */
export function StartedRuns({ run }: { run: Pick<RunDetail, "children" | "childCount"> }) {
  const children = run.children ?? [];
  if (!children.length) return null;
  const more = Math.max(0, (run.childCount ?? children.length) - children.length);
  return (
    <section className="mt-3 text-[12.5px]" aria-label="Runs it started" data-testid="run-children">
      <h3 className="mb-1 font-medium text-muted">Runs it started</h3>
      <ul className="space-y-0.5">
        {children.map((child) => {
          const outcome = runPresentation({ outcome: child.outcome, endedAt: child.endedAt });
          return (
            <li key={child.id} className="flex min-w-0 items-center gap-2">
              <Link href={`/runs?run=${child.id}`} className="min-w-0 truncate text-accent hover:underline">{child.title}</Link>
              {child.role ? <span className="shrink-0 text-muted">{child.role}</span> : null}
              <Tag tone={outcome.tone} className="shrink-0">{outcome.label}</Tag>
            </li>
          );
        })}
      </ul>
      {more ? <p className="mt-1 text-muted">{plural(more, "more run")} not listed.</p> : null}
    </section>
  );
}

/** The skills the run was given, by name, each opening on the Skills page; the ones deleted since only counted. */
function RunSkills({ ids }: { ids: string[] }) {
  const skillsOn = useModuleOn("skills");
  const skills = useQuery({ queryKey: SKILL_LIST_KEY, queryFn: api.skillList, enabled: skillsOn && ids.length > 0, staleTime: 60_000 });
  if (!ids.length) return null;
  const found = ids.flatMap((id) => {
    const skill = skills.data?.skills.find((row) => row.id === id);
    return skill ? [skill] : [];
  });
  const rest = ids.length - found.length;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12.5px]" data-testid="run-skills">
      <span className="text-faint">Skills given</span>
      {found.map((skill) => (
        <Link key={skill.id} href={`/skills?skill=${skill.id}`} className="rounded-md bg-raised px-2 py-0.5 hover:text-accent">
          {skill.name}
        </Link>
      ))}
      {rest ? <span className="text-muted">{skills.data || !skillsOn ? plural(rest, found.length ? "other skill" : "skill") : ""}</span> : null}
    </div>
  );
}

const CLOUD_STATUS: Record<NonNullable<NonNullable<RunJob["cloud"]>["status"]>, string> = {
  starting: "Starting",
  running: "Running",
  waiting: "Waiting for you",
  finished: "Finished",
  failed: "Failed",
  stopped: "Stopped",
  handed_off: "Handed off",
};

/** Who pays for a run's usage, in the run sheet's words. */
const BILLING: Record<NonNullable<RunJob["usage"]>["billing"], string> = {
  plan: "The agent's plan",
  api: "API key",
  ensemble: "Ensemble credits",
  local: "This computer",
  unknown: "Not known",
};

function Fact({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-md bg-raised px-2.5 py-2" title={hint}>
      <div className="text-[11px] uppercase tracking-wide text-faint">{label}</div>
      <div className="mt-0.5 min-w-0 text-[13px] [overflow-wrap:anywhere] [&_span]:min-w-0 [&_span]:max-w-full [&_span]:flex-wrap">{children}</div>
    </div>
  );
}

function Facts({ run, job, entries }: { run: RunDetail; job: RunJob | null; entries: TraceEntry[] }) {
  const asked = job?.model?.trim() || run.requestedModel?.trim() || run.plannerModel?.trim() || null;
  // Runs can classify ACP engines as Ensemble while retaining the engine id in provider.
  const engine = job?.engine === "ensemble" && isCodeEngine(job.provider) ? job.provider : job?.engine;
  // A coding agent's steps can carry the model it was asked for: with the agent's own report, only that counts.
  const fromAgent = Boolean(job?.reported && engine && isCodeEngine(engine));
  const seen = fromAgent ? (job!.reported!.model ? [job!.reported!.model] : []) : modelsSeen(run.steps);
  const answered = (fromAgent ? job!.reported!.model : job?.modelUsed) ?? seen[seen.length - 1] ?? null;
  const askedEffort = job?.requested ? job.requested.effort : job?.reasoningEffort && job.reasoningEffort !== "default" ? job.reasoningEffort : null;
  const reportedEffort = askedEffort && job?.reported?.effort && job.reported.effort.toLowerCase() !== askedEffort.toLowerCase() ? job.reported.effort : null;
  const agentDefault = Boolean(asked && /^(default|auto)$/i.test(asked));
  const differs = Boolean(asked && !agentDefault && answered && !sameModel(asked, answered));
  const reported = [...new Set([...seen, ...(answered ? [answered] : [])])];
  const calls = job?.toolCalls ?? entries.reduce((sum, entry) => sum + entry.calls.length, 0);
  const folder = job?.folder?.split(/[\\/]+/).filter(Boolean).at(-1) ?? null;
  const engineLabel = engine === "copilot-cli" ? "Copilot" : engine && isCodeEngine(engine) ? ENGINE_LABELS[engine] : job?.engineName ?? "Ensemble";
  const providerLabel = job?.provider === "copilot" ? "Copilot" : job?.provider;
  return (
    <div className="space-y-3">
      <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 text-[12.5px]" data-run-model>
        <div className="min-w-0">
          <dt className="sr-only">Engine</dt>
          <dd className="font-medium">{engineLabel}{engine === "ensemble" && providerLabel ? <span className="font-normal text-muted"> · {providerLabel}</span> : null}</dd>
        </div>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <dt className="text-muted">{asked ? "Requested" : reported.length > 1 ? "Reported models" : answered ? "Reported model" : "Model"}</dt>
          <dd className="inline-flex min-w-0 items-center gap-1.5">
            <ModelLogo model={asked ?? answered} provider={job?.provider} />
            <span className={(asked && !agentDefault) || (!asked && answered) ? "font-mono" : "text-muted"}>{agentDefault ? "Agent default" : asked ?? (reported.length > 1 ? reported.join(" · ") : answered) ?? "Not reported"}</span>
          </dd>
        </div>
        {run.node ? (
          <div className="flex min-w-0 items-baseline gap-1.5" data-run-node>
            <dt className="text-muted">Started by</dt>
            <dd className="min-w-0"><NodeByline entry={run.node} size={13} className="font-medium" /></dd>
          </div>
        ) : null}
        {askedEffort ? <div className="flex items-baseline gap-1.5"><dt className="text-muted">Thinking</dt><dd>{askedEffort}</dd></div> : null}
        {asked && answered && (differs || agentDefault || reported.length > 1) ? (
          <div className="flex min-w-0 basis-full flex-wrap items-baseline gap-x-1.5" data-run-reported-model>
            <dt className="text-muted">{reported.length > 1 ? "Reported models" : "Reported model"}</dt>
            <dd className={cx("min-w-0 font-mono", differs && "text-warn")}>
              {differs ? <AlertTriangle size={12} className="mr-1 inline" aria-label="Different from requested model" /> : null}
              {reported.join(" · ")}
            </dd>
          </div>
        ) : null}
        {reportedEffort ? (
          <div className="flex min-w-0 basis-full flex-wrap items-baseline gap-x-1.5" data-run-reported-effort>
            <dt className="text-muted">Reported thinking</dt>
            <dd className="text-warn">{reportedEffort}</dd>
          </div>
        ) : null}
      </dl>
      <div className="grid grid-cols-2 gap-2 [@container(min-width:600px)]:grid-cols-3">
        {job?.kind === "code" ? (
          <Fact label="Guardrails" hint={`${job.sandbox ? "Sandboxed" : "Not sandboxed"} · internet ${job.networkAccess ? "on" : "off"} · ${DELIVERY[job.delivery] ?? job.delivery}`}>
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              {job.sandbox ? <ShieldCheck size={12} className="text-ok" /> : <ShieldAlert size={12} className="text-warn" />}
              {job.sandbox ? "Sandbox" : "No sandbox"}
              <span className="text-faint">·</span>
              <Globe size={12} className={job.networkAccess ? "" : "text-faint"} />
              {job.networkAccess ? "Internet" : "Offline"}
              <span className="text-faint">·</span>
              {DELIVERY[job.delivery] ?? job.delivery}
            </span>
          </Fact>
        ) : null}
        {job?.kind === "code" ? (
          <Fact label="Checkout" hint={job.folder ?? undefined}>
            <span className="inline-flex items-center gap-1.5">
              <FolderGit2 size={12} className="shrink-0 text-muted" />
              {folder ? looksLikeId(folder) ? "Its own checkout" : folder : "Not prepared"}
            </span>
          </Fact>
        ) : null}
        {job?.cloud ? (
          <Fact label="Cloud" hint={job.cloud.modelSkipped ? `${job.cloud.name} does not offer ${job.cloud.modelSkipped}, so it ran its own choice of model.` : undefined}>
            <span className="flex flex-wrap items-center gap-x-1.5" data-run-cloud>
              {job.cloud.url ? <a href={job.cloud.url} target="_blank" rel="noreferrer" className="hover:text-accent">{job.cloud.name}</a> : job.cloud.name}
              {job.cloud.status ? <><span className="text-faint">·</span>{CLOUD_STATUS[job.cloud.status]}</> : null}
              {job.cloud.modelSkipped ? <span className="basis-full text-[12px] text-muted">Its own model; {job.cloud.modelSkipped} is not offered there</span> : null}
            </span>
          </Fact>
        ) : null}
        <Fact label="Work done" hint={job ? `Limits: ${job.limits.turns ? `${job.limits.turns} turns` : "turns not limited"} · ${job.limits.toolCalls} tool calls · ${job.limits.minutes ? `${job.limits.minutes} min` : "time not limited"}` : undefined}>
          {job ? `${plural(job.turns, "turn")} · ` : ""}
          {plural(calls, "tool call")}
        </Fact>
      </div>
      <RunUsage run={run} job={job} entries={entries} />
    </div>
  );
}

function RunUsage({ run, job, entries }: { run: RunDetail; job: RunJob | null; entries: TraceEntry[] }) {
  const counted = { in: entries.reduce((sum, entry) => sum + (entry.tokensIn ?? 0), 0), out: entries.reduce((sum, entry) => sum + (entry.tokensOut ?? 0), 0) };
  // A newer server says whether tokens were read at all: null is not reported, 0 is a reading of zero.
  const facts = job?.usage;
  const tokensIn = facts ? facts.tokensIn : job?.tokensIn || job?.tokensOut ? job.tokensIn : counted.in || counted.out ? counted.in : null;
  const tokensOut = facts ? facts.tokensOut : job?.tokensIn || job?.tokensOut ? job.tokensOut : counted.in || counted.out ? counted.out : null;
  const reportedCost = facts?.costFrom === "agent" && run.cost?.costUsd != null && run.cost.costUsd === job?.costUsd;
  const plan = job?.planUsage;
  const planLabel = plan ? plan.agent === "copilot-cli" ? "Copilot" : SUBSCRIPTION_INFO[plan.agent].label : null;
  const planText = plan?.changes.map(change => {
    let name = change.label.replace(/ limit$/i, "");
    let amount = `${change.points.toLocaleString()} percentage ${change.points === 1 ? "point" : "points"}`;
    if (typeof change.used === "number" && change.unit) {
      amount = `${change.used.toLocaleString(undefined, { maximumFractionDigits: 20 })} ${change.unit}`;
      if (name.toLowerCase().endsWith(change.unit.toLowerCase())) name = name.slice(0, -change.unit.length).trim();
    }
    const label = change.scope && !name.toLowerCase().includes(change.scope.toLowerCase()) ? `${name} (${change.scope})`.trim() : name;
    return `${label ? `${label}: ` : ""}${amount}${change.startedOver ? " since reset" : ""}`;
  }).join(" · ");
  return (
    <section aria-label="Run usage" className="rounded-md bg-raised px-2.5 py-2 text-[12.5px]" data-run-usage>
      <div className="mb-1.5 flex items-center gap-1.5 font-medium">
        Usage
        <InfoTip label="About run usage" text="Cost is what the agent reported, or an estimate at list prices for a run billed per token; it is not an invoice. A run on the agent's plan shows no dollars. Tokens are input and output counts. Plan changes compare the agent's readings at the start and end, and can include other activity. Percentage points refer to a plan limit. A reset shows only use since that reset; a zero reading does not establish that the run was free." />
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1.5 [&>div]:flex [&>div]:min-w-0 [&>div]:flex-wrap [&>div]:gap-x-1.5 [&_dt]:text-muted [&_dd]:tabular-nums">
        {run.cost?.costUsd != null ? <div><dt>{reportedCost ? "Reported cost" : "Estimated cost"}</dt><dd>{usd(run.cost.costUsd)}</dd></div> : null}
        {run.cost?.credits != null ? <div><dt>Ensemble</dt><dd>{creditAmount(run.cost.credits)}</dd></div> : null}
        {run.cost?.costUsd == null && run.cost?.credits == null ? <div><dt>Cost</dt><dd>{facts?.billing === "plan" ? "Covered by the plan" : facts?.billing === "local" ? "None" : "Not reported"}</dd></div> : null}
        <div><dt>Tokens</dt><dd>{tokensIn != null || tokensOut != null ? `${(tokensIn ?? 0).toLocaleString()} in · ${(tokensOut ?? 0).toLocaleString()} out` : "Not reported"}</dd></div>
        {facts ? <div data-run-billing><dt>Billed to</dt><dd>{BILLING[facts.billing]}</dd></div> : null}
        {planText ? <div className="basis-full"><dt>{planLabel} plan change</dt><dd data-run-plan-usage>{planText}</dd>{plan?.otherRuns ? <dd className="basis-full text-[12px] text-muted" data-run-plan-others>Includes {plural(plan.otherRuns, "other run")} of this agent in the same window</dd> : null}</div> : null}
      </dl>
    </section>
  );
}

const ICONS: Array<[RegExp, typeof Wrench]> = [
  [/bash|command|shell|exec|terminal|run_command/i, Terminal],
  [/read|view|open|cat/i, FileText],
  [/edit|write|patch|apply|create_file|filechange|replace/i, Pencil],
  [/grep|glob|search|find|ls|list/i, Search],
  [/web|fetch|http|url|browse/i, Globe],
];

function toolIcon(name: string) {
  return ICONS.find(([pattern]) => pattern.test(name))?.[1] ?? Wrench;
}

const FILTERS: Array<{ id: Filter; label: string; match: (kind: TraceKind) => boolean }> = [
  { id: "all", label: "All", match: () => true },
  { id: "tools", label: "Tool calls", match: (kind) => kind === "tools" },
  { id: "thinking", label: "Thinking", match: (kind) => kind === "thinking" },
  { id: "messages", label: "Messages", match: (kind) => kind === "message" || kind === "result" || kind === "step" },
];

function Trace({ entries, live, active, label }: { entries: TraceEntry[]; live: boolean; active: boolean; label: string }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [openAll, setOpenAll] = useState<boolean | null>(null);
  const stats = useMemo(() => toolStats(entries), [entries]);
  if (!entries.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted" role="status">
        {live ? active ? "Nothing recorded yet. Steps show up here as the agent works." : `${label}. Nothing recorded yet.` : "No steps were recorded for this run. Runs on a paired computer with Ensemble older than 0.3.5 report only the result."}
      </div>
    );
  }
  const shown = entries.filter((entry) => FILTERS.find((row) => row.id === filter)!.match(entry.kind) || (filter === "thinking" && Boolean(entry.reasoning)));
  const calls = entries.reduce((sum, entry) => sum + entry.calls.length, 0);
  const failed = entries.reduce((sum, entry) => sum + entry.calls.filter((call) => call.ok === false).length, 0);
  const toolMs = stats.reduce((sum, row) => sum + row.ms, 0);
  return (
    <div>
      {stats.length ? (
        <div className="mb-3 rounded-md border border-line px-3 py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px] text-muted">
            <span>
              {plural(calls, "tool call")}
              {failed ? <span className="text-danger"> · {failed} failed</span> : null}
              {toolMs ? ` · ${duration(toolMs)} in tools` : ""}
            </span>
            <span className="text-faint">Time per tool</span>
          </div>
          <div className="mt-2 space-y-1">
            {stats.slice(0, 8).map((row) => {
              const Icon = toolIcon(row.name);
              const share = toolMs ? row.ms / toolMs : 0;
              return (
                <div key={row.name} className="flex items-center gap-2 text-[12px]">
                  <Icon size={12} className="shrink-0 text-faint" />
                  <span className="w-36 shrink-0 truncate font-mono">{row.name}</span>
                  <span className="w-12 shrink-0 text-right text-muted">×{row.count}</span>
                  <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-raised">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, share * 100)}%` }} />
                  </div>
                  <span className="w-14 shrink-0 text-right tabular-nums text-muted">{duration(row.ms)}</span>
                  {row.failed ? <span className="shrink-0 text-danger">{row.failed} failed</span> : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {FILTERS.map((row) => (
          <button
            key={row.id}
            type="button"
            onClick={() => setFilter(row.id)}
            className={cx("rounded-full border px-2.5 py-0.5 text-[12px]", filter === row.id ? "border-accent bg-[var(--accent-soft)] text-ink" : "border-line text-muted hover:text-ink")}
          >
            {row.label}
          </button>
        ))}
        <div className="flex-1" />
        <button type="button" className="text-[12px] text-muted hover:text-ink" onClick={() => setOpenAll(openAll ? false : true)}>
          {openAll ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <ol className="relative space-y-1.5">
        {shown.map((entry) => (
          <TraceRow key={`${entry.id}:${openAll}`} entry={entry} active={active} defaultOpen={openAll ?? (entry.kind === "result" || entry.status === "failed")} />
        ))}
        {live ? (
          <li className="flex items-center gap-2 px-2 py-1.5 text-[12.5px] text-muted">
            {active ? "Working…" : label}
          </li>
        ) : null}
      </ol>
    </div>
  );
}

function StatusMark({ status, ok, active }: { status: string; ok?: boolean | null; active: boolean }) {
  if (status === "failed" || ok === false) return <XCircle size={16} className="shrink-0 text-danger" aria-label="Failed" />;
  if (status === "running") return <CircleDashed size={16} className="shrink-0 text-muted" aria-label={active ? "Running" : "No result reported"} />;
  if (ok === null) return <CircleDashed size={16} className="shrink-0 text-muted" aria-label="No result reported" />;
  return <CheckCircle2 size={16} className="shrink-0 text-ok" aria-label="Complete" />;
}

function Timeline({ entry }: { entry: TraceEntry }) {
  if (entry.offset == null) return <div className="hidden w-24 shrink-0 [@container(min-width:520px)]:block" />;
  return (
    <div className="relative hidden h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-raised [@container(min-width:520px)]:block" title="When it ran, within the whole run">
      <div
        className={cx("absolute inset-y-0 rounded-full", entry.status === "failed" ? "bg-danger" : entry.kind === "thinking" ? "bg-[var(--tag-purple-fg)]" : "bg-accent")}
        style={{ left: `${entry.offset * 100}%`, width: `max(3px, ${(entry.width ?? 0) * 100}%)` }}
      />
    </div>
  );
}

function TraceRow({ entry, defaultOpen, active }: { entry: TraceEntry; defaultOpen: boolean; active: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const single = entry.calls.length === 1 ? entry.calls[0]! : null;
  const Icon =
    entry.kind === "thinking" ? Brain : entry.kind === "message" ? MessageSquare : entry.kind === "result" ? ListTree : single ? toolIcon(single.name) : entry.calls.length ? Wrench : ScrollText;
  const label =
    entry.kind === "tools"
      ? single
        ? single.name
        : `${entry.calls.length} tool calls`
      : entry.kind === "thinking"
        ? "Thinking"
        : entry.kind === "message"
          ? "Message"
          : entry.kind === "result"
            ? "Result"
            : entry.title;
  const detail =
    entry.kind === "tools"
      ? single
        ? single.summary && single.summary !== single.name
          ? single.summary
          : entry.title !== single.name
            ? entry.title
            : firstLine(single.args)
        : entry.calls.map((call) => call.name).join(", ")
      : firstLine(entry.kind === "thinking" ? entry.reasoning : entry.text || entry.error);
  const hasBody = Boolean(entry.reasoning || entry.text || entry.error || entry.calls.some((call) => call.args || call.output));
  return (
    <li className={cx("rounded-md border", entry.status === "failed" ? "border-danger/35" : "border-line", open && "bg-panel")}>
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left"
        onClick={() => hasBody && setOpen(!open)}
        aria-expanded={hasBody ? open : undefined}
      >
        <ChevronRight size={12} className={cx("shrink-0 text-faint transition-transform", open && "rotate-90", !hasBody && "invisible")} />
        <Icon size={14} className={cx("shrink-0", entry.kind === "thinking" ? "text-[var(--tag-purple-fg)]" : "text-muted")} />
        <span className={cx("min-w-0 max-w-[60%] shrink-0 truncate text-[13px] font-medium", entry.kind === "tools" && "font-mono text-[12.5px]")} title={label}>{label}</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted">{detail}</span>
        {entry.model && entry.kind !== "tools" ? <span className="hidden shrink-0 font-mono text-[11px] text-faint [@container(min-width:640px)]:inline">{entry.model}</span> : null}
        {entry.tokensIn || entry.tokensOut ? <span className="hidden shrink-0 text-[11px] text-faint [@container(min-width:760px)]:inline">{((entry.tokensIn ?? 0) + (entry.tokensOut ?? 0)).toLocaleString()} tok</span> : null}
        <Timeline entry={entry} />
        <span className="w-14 shrink-0 text-right text-[11.5px] tabular-nums text-muted">{duration(entry.ms)}</span>
        {entry.kind === "tools" || entry.status === "failed" || entry.status === "running" ? <StatusMark active={active} status={entry.status} ok={single ? single.ok : undefined} /> : <span className="w-[14px] shrink-0" />}
      </button>
      {open && hasBody ? (
        <div className="space-y-2.5 border-t border-line px-3 py-2.5">
          {entry.reasoning ? (
            <Section label="Thinking" icon={<Brain size={12} />}>
              <MarkdownText text={entry.reasoning} className="space-y-1.5 text-[12.5px] italic leading-5 text-muted [overflow-wrap:anywhere]" />
            </Section>
          ) : null}
          {entry.calls.map((call) => (
            <CallDetail key={call.key} call={call} active={active} many={entry.calls.length > 1} />
          ))}
          {entry.text ? (
            entry.kind === "tools" ? (
              <Section label="Said" icon={<MessageSquare size={12} />}>
                <MarkdownText text={entry.text} className="space-y-2 text-[13px] leading-[1.55]" />
              </Section>
            ) : (
              <MarkdownText text={entry.text} className="space-y-2 text-[13px] leading-[1.55]" />
            )
          ) : null}
          {entry.error && entry.error !== entry.text ? <div className="whitespace-pre-wrap text-[12.5px] text-danger [overflow-wrap:anywhere]"><LinkifiedText text={entry.error} /></div> : null}
        </div>
      ) : null}
    </li>
  );
}

function CallDetail({ call, many, active }: { call: TraceCall; many: boolean; active: boolean }) {
  const Icon = toolIcon(call.name);
  return (
    <div className="space-y-1.5">
      {many ? (
        <div className="flex items-center gap-2 text-[12.5px]">
          <Icon size={12} className="text-faint" />
          <span className="min-w-0 max-w-[60%] truncate font-mono font-medium" title={call.name}>{call.name}</span>
          {call.summary ? <span className="min-w-0 flex-1 truncate text-muted">{call.summary}</span> : <span className="flex-1" />}
          <span className="tabular-nums text-muted">{duration(call.ms)}</span>
          <StatusMark active={active} status={call.running ? "running" : "done"} ok={call.ok} />
        </div>
      ) : null}
      {call.args ? <CodeView label="Input" text={call.args} /> : null}
      {call.output ? <CodeView label={call.ok === false ? "Error" : "Output"} text={call.output} output danger={call.ok === false} /> : call.running ? <div className="text-[12px] text-muted">{active ? "Waiting for the result…" : "No result was reported."}</div> : null}
    </div>
  );
}

function Section({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-1 text-[11px] uppercase tracking-wide text-faint">
        {icon}
        {label}
      </div>
      {children}
    </div>
  );
}

function CodeView({ label, text, output = false, danger }: { label: string; text: string; output?: boolean; danger?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [raw, setRaw] = useState(false);
  const [copyError, setCopyError] = useState("");
  const readable = useMemo(() => readableTraceValue(text, output), [text, output]);
  const formatted = readable.text !== text;
  return (
    <div className={cx("overflow-hidden rounded-md border", danger ? "border-danger/35" : "border-line")}>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-raised px-2 py-0.5 text-[11px] text-faint">
        <span className={cx("uppercase tracking-wide", danger && "text-danger")}>{label}</span>
        <div className="flex items-center gap-2">
          {formatted ? <button type="button" className="rounded px-1 hover:text-ink" aria-label={`Show raw ${label.toLowerCase()}`} aria-pressed={raw} onClick={() => setRaw(!raw)}>{raw ? "Readable" : "Raw"}</button> : null}
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded px-1 hover:text-ink"
            aria-label={`Copy raw ${label.toLowerCase()}`}
            onClick={async () => {
              setCopyError("");
              try {
                if (!navigator.clipboard) throw new Error("Clipboard unavailable");
                await navigator.clipboard.writeText(text);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              } catch {
                setCopyError("Could not copy. Select and copy the raw text instead.");
              }
            }}
          >
            <Copy size={11} /> {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      {readable.incomplete && !raw ? <p className="bg-bg px-2 pt-2 text-[12px] text-muted">Stored JSON is incomplete. Showing recovered content; use Raw for the full stored text.</p> : null}
      {copyError ? <p role="alert" className="bg-bg px-2 pt-2 text-[12px] text-danger">{copyError}</p> : null}
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words bg-bg p-2 font-mono text-[11.5px] leading-[1.5]"><LinkifiedText text={raw ? text : readable.text} plain /></pre>
    </div>
  );
}

function Result({ run }: { run: RunDetail }) {
  if (!run.result) {
    return <div className="rounded-md border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted">{run.endedAt ? "This run left no written result." : "The result shows here when the run finishes."}</div>;
  }
  return (
    <div className="rounded-lg border border-line px-4 py-3">
      <MarkdownText text={run.result} />
    </div>
  );
}

function Files({ job }: { job: RunJob }) {
  const max = Math.max(1, ...job.files.map((file) => file.added + file.removed));
  const added = job.files.reduce((sum, file) => sum + file.added, 0);
  const removed = job.files.reduce((sum, file) => sum + file.removed, 0);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
        <span>
          {plural(job.files.length, "file")} changed · <span className="text-ok">+{added}</span> <span className="text-danger">−{removed}</span>
        </span>
        {job.where === "device" ? (
          <Link href={`/code?job=${job.id}`} className="inline-flex items-center gap-1 text-accent hover:underline">
            <FileCode2 size={12} /> Open the code
          </Link>
        ) : null}
      </div>
      <div className="divide-y divide-[var(--line)] rounded-md border border-line">
        {job.files.map((file) => (
          <div key={file.path} className="flex items-center gap-3 px-3 py-1.5 text-[12.5px]">
            {job.where === "device" ? (
              <Link href={`/code?job=${job.id}&file=${encodeURIComponent(file.path)}`} className="min-w-0 flex-1 truncate font-mono hover:text-accent hover:underline">
                {file.path}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
            )}
            <span className="w-12 shrink-0 text-right tabular-nums text-ok">+{file.added}</span>
            <span className="w-12 shrink-0 text-right tabular-nums text-danger">−{file.removed}</span>
            <div className="hidden h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-raised [@container(min-width:520px)]:flex">
              <div className="h-full bg-ok" style={{ width: `${(file.added / max) * 100}%` }} />
              <div className="h-full bg-danger" style={{ width: `${(file.removed / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
      {job.results.length ? (
        <div className="mt-3 flex flex-wrap gap-3 text-[12.5px]">
          {job.results.map((result) =>
            result.url.startsWith("https://") ? (
              <a key={result.url} href={result.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                {result.kind === "pr" ? "Pull request" : result.kind === "commit" ? `Commit ${(result.sha ?? "").slice(0, 7)}` : "Branch"}
              </a>
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  );
}


/** Run again from the sheet: a new job with the same settings (`POST /api/agent/jobs/:id/retry`), shown in Up next. */
function RunAgain({ runId, jobId }: { runId: string; jobId: string }) {
  const client = useQueryClient();
  const retry = useMutation({
    mutationFn: () => api.retryJob(jobId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["run", runId] });
      void client.invalidateQueries({ queryKey: ["runs"] });
      void client.invalidateQueries({ queryKey: ["workspace"] });
    },
  });
  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      {retry.error ? <span role="alert" className="text-[12px] text-danger">{retry.error.message}</span> : null}
      <button type="button" className="btn gap-1.5 py-1 text-[12.5px]" disabled={retry.isPending || retry.isSuccess} onClick={() => retry.mutate()}>
        <RotateCcw size={13} /> {retry.isSuccess ? "Queued" : "Run again"}
      </button>
    </span>
  );
}

function firstLine(text: string): string {
  const line = text.split("\n").find((row) => row.trim()) ?? "";
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}

export function RunWhere({ where, deviceName }: { where?: RunJob["where"] | null; deviceName?: string | null }) {
  if (!where) return null;
  const Icon = where === "server" ? Server : Laptop;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon size={12} /> {where === "device" ? deviceName ?? "Your computer" : where === "server" ? "Ensemble server" : "This computer"}
    </span>
  );
}

function RunFeedback({ run }: { run: RunDetail }) {
  const [open,setOpen]=useState(false); const [text,setText]=useState(""); const client=useQueryClient();
  const save=useMutation({mutationFn:(start:boolean)=>api.runFeedback(run.id,text,start),onSuccess:()=>{setOpen(false);setText("");void client.invalidateQueries({queryKey:["run",run.id]});void client.invalidateQueries({queryKey:["runs"]});void client.invalidateQueries({queryKey:["workspace"]});}});
  return <section className="mt-5 space-y-3 border-t border-line pt-4">{run.feedback?.map(tag=><div key={tag.id} className="rounded-lg border border-line bg-panel p-3"><span className="text-[11px] uppercase tracking-wide text-accent">Feedback</span><p className="mt-1 whitespace-pre-wrap break-words text-[13px]"><LinkifiedText text={tag.text} /></p></div>)}{!open?<button className="text-[13px] text-muted underline-offset-4 hover:text-ink hover:underline" onClick={()=>setOpen(true)}>Didn’t like this output?</button>:<div className="space-y-3"><label className="block text-[13px] font-medium">What should change?<textarea className="field mt-2 min-h-28 w-full" maxLength={4000} value={text} onChange={e=>setText(e.target.value)} placeholder="Describe what went wrong and what you want instead…"/></label><p className="text-[12px] text-muted">Your feedback stays on this run. A new run includes the original task and these instructions.</p><div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={!text.trim()||save.isPending} onClick={()=>save.mutate(true)}>Start a new run</button><button className="btn" disabled={!text.trim()||save.isPending} onClick={()=>save.mutate(false)}>Tag only</button><button className="btn" disabled={save.isPending} onClick={()=>setOpen(false)}>Cancel</button></div></div>}{save.error&&<p role="alert" className="text-[13px] text-danger">{save.error.message}</p>}{save.isSuccess&&<p role="status" className="text-[13px] text-ok">{save.data.jobId?"Feedback saved. A new run is queued and will appear separately in Runs.":"Feedback saved. No new run was started."}</p>}</section>;
}
