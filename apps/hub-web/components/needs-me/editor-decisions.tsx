"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Lock, ShieldCheck, X } from "lucide-react";
import { useRunnerName } from "@/lib/runner";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { SkeletonRows, Tag } from "@/components/ui";
import { api, ApiError, type AgentDecisionRecord, type SessionOrigin } from "@/lib/api";
import { deviceDecisionView } from "@/lib/device-copy";
import { relative } from "@/lib/format";
import { askLabel } from "@/lib/code-team";
import { inputFields, leftLabel, toolVerb } from "@/lib/needs-me";
import { AskTimerLine } from "./ask-timer";

const SOURCE: Record<string, { label: string; tone: "blue" | "purple" | "orange" | "gray" }> = {
  cursor: { label: "Cursor", tone: "blue" },
  claude: { label: "Claude Code", tone: "orange" },
  copilot: { label: "Copilot", tone: "purple" },
  codex: { label: "Codex", tone: "gray" },
  ensemble: { label: "Ensemble agent", tone: "purple" },
};

/**
 * Where a run's request comes from: the session (its folder and computer) and, for a run an Ensemble
 * Node node started, that node, secondary, with a link to the run in its Node chat.
 */
export function SessionLine({ origin }: { origin: SessionOrigin | null | undefined }) {
  if (!origin) return null;
  const where = [origin.folder ? `in ${origin.folder}` : null, origin.computer ? `on ${origin.computer}` : null].filter(Boolean).join(" ");
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted" data-testid="session-origin">
      <span>{`${origin.agent?.replace(/^GitHub Copilot\b/i, "Copilot") ?? "Ensemble agent"} session${where ? ` ${where}` : ""}`}</span>
      {origin.node ? <span>· via @{origin.node.slug}{origin.node.room ? ` in ${origin.node.room}` : ""}</span> : null}
      {origin.node?.url ? (
        <a className="inline-flex items-center gap-0.5 text-accent hover:underline" href={origin.node.url} target="_blank" rel="noreferrer">
          Open in Node <ArrowUpRight size={12} />
        </a>
      ) : null}
    </span>
  );
}

type Answer = { decision: "allow" | "deny"; scope?: "once" | "session" | "always"; reason?: string; confirmed?: boolean };
type DecisionList = { decisions: AgentDecisionRecord[] };

/**
 * Sends one answer. The card leaves at once and any further press is ignored; a request answered or
 * closed elsewhere meanwhile (409) stays gone with the server's one line, and any other failure brings
 * the card back with its error.
 */
function useAnswer(decision: AgentDecisionRecord, after?: (input: Answer) => void) {
  const client = useQueryClient();
  const toast = useToast();
  const sent = useRef(false);
  const mutation = useMutation({
    mutationFn: (input: Answer) => api.decideAgent(decision.id, { decision: input.decision, scope: input.scope ?? "once", reason: input.reason, confirmed: input.confirmed }),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: ["decisions"] });
      const previous = client.getQueryData<DecisionList>(["decisions"]);
      const pending = client.getQueryData<DecisionList>(["decisions", "pending"]);
      const strip = (list: DecisionList | undefined) => (list ? { ...list, decisions: list.decisions.filter((row) => row.id !== decision.id) } : list);
      if (previous) client.setQueryData(["decisions"], strip(previous));
      if (pending) client.setQueryData(["decisions", "pending"], strip(pending));
      return { previous, pending };
    },
    onSuccess: (_result, input) => after?.(input),
    onError: (error, _input, context) => {
      if (error instanceof ApiError && error.status === 409) return toast(error.message);
      sent.current = false;
      if (context?.previous) client.setQueryData(["decisions"], context.previous);
      if (context?.pending) client.setQueryData(["decisions", "pending"], context.pending);
      toast((error as Error).message, { tone: "error" });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["decisions"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    },
  });
  const answer = (input: Answer) => {
    if (sent.current) return;
    sent.current = true;
    mutation.mutate(input);
  };
  return { answer, busy: mutation.isPending };
}

/**
 * Who asks and where to answer, in a card's head: the agent's question or request, or for a role of a team ("Reviewer
 * asks", docs/16 §9) the role, with a link to its lead's thread, where the team's asks are answered; else the task.
 */
function AskHead({ decision, fallback }: { decision: AgentDecisionRecord; fallback: string }) {
  const origin = decision.origin;
  const question = decision.event === "question";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Tag tone="purple">{origin?.agent ?? fallback}</Tag>
      <span className="text-[12px] text-muted" data-testid={origin?.role ? "ask-role" : undefined}>{origin?.role ? askLabel(origin.role, decision) : question ? "has a question" : `wants to ${toolVerb(decision.toolName)}`}</span>
      <span className="text-[12px] text-muted">· {relative(decision.requestedAt)}</span>
      {origin?.lead ? (
        <Link href={`/code?view=agent&thread=${encodeURIComponent(origin.lead.id)}`} className="truncate text-[12px] text-accent hover:underline" aria-label={`Open the lead's thread, ${origin.lead.title}`} data-testid="ask-lead">
          {origin.lead.title}
        </Link>
      ) : decision.detail.taskId && !decision.detail.deviceId ? (
        <Link href={`/tasks/${decision.detail.taskId}`} className="truncate text-[12px] text-accent hover:underline">
          {decision.detail.taskTitle ?? "Open task"}
        </Link>
      ) : null}
    </div>
  );
}

/** A question or a commit/push approval from a task Ensemble itself is running. */
function EnsembleCard({ decision }: { decision: AgentDecisionRecord }) {
  const client = useQueryClient();
  const [answer, setAnswer] = useState("");
  const question = decision.event === "question";
  const decide = useAnswer(decision, () => {
    void client.invalidateQueries({ queryKey: ["workspace"] });
    void client.invalidateQueries({ queryKey: ["agent-state"] });
  });
  const busy = decide.busy;
  const push = decision.toolName === "git push";
  // A folder outside the run's: allowed for the rest of the run once, never trusted for good.
  const outside = decision.toolName === "outside" || decision.toolName === "outside-read";
  // A program that changes the computer: once or for this run, never by trusting the folder.
  const program = decision.toolName.startsWith("program:");
  return (
    <div className="tile rounded-lg bg-panel p-4" data-testid="ensemble-decision">
      <AskHead decision={decision} fallback="Ensemble agent" />
      <SessionLine origin={decision.origin} />
      <div className="mt-1.5 text-[15px] font-semibold">{decision.title}</div>
      <AskTimerLine decision={decision} />
      {!question && decision.detail.command ? (
        <pre className="mt-2 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-raised p-2.5 font-mono text-[12.5px]">{decision.detail.command}</pre>
      ) : null}
      {!question && decision.cwd ? <div className="mt-1 truncate font-mono text-[12px] text-muted">{decision.cwd}</div> : null}
      {question ? (
        <>
          {decision.detail.options?.length ? (
            <div className="mt-3 grid gap-1.5">
              {decision.detail.options.map((option, index) => (
                <button key={option} type="button" className="btn decision-option justify-start text-left" disabled={busy} onClick={() => decide.answer({ decision: "allow", reason: option })}>
                  <span className="w-4 shrink-0 font-mono text-[11px] text-faint">{String.fromCharCode(65 + index)}</span>
                  <span className="min-w-0 flex-1">{option}</span>
                  {decision.detail.recommended === option ? <Tag tone="purple">Recommended</Tag> : null}
                </button>
              ))}
            </div>
          ) : null}
          {decision.detail.allowCustom !== false ? (
            <div className="mt-2 flex gap-2">
              <input
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && !busy && answer.trim() && decide.answer({ decision: "allow", reason: answer.trim() })}
                placeholder="Or type your own answer"
                aria-label="Your own answer"
                className="field min-w-0 flex-1"
              />
              <button type="button" className="btn-primary" disabled={busy || !answer.trim()} onClick={() => decide.answer({ decision: "allow", reason: answer.trim() })}>
                Send
              </button>
            </div>
          ) : null}
          <button type="button" className="btn-ghost mt-2" disabled={busy} onClick={() => decide.answer({ decision: "deny" })}>
            Skip, let the agent decide
          </button>
        </>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {outside ? (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => decide.answer({ decision: "allow", scope: "session" })}>
              <Check size={13} /> Allow for this run
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => decide.answer({ decision: "allow", scope: "once" })}>
              <Check size={13} /> Allow once
            </button>
          )}
          {push || outside ? null : (
            <button type="button" className="btn" disabled={busy} onClick={() => decide.answer({ decision: "allow", scope: "session" })}>
              Allow for this run
            </button>
          )}
          {push || outside || program ? null : (
            <button
              type="button"
              className="btn"
              disabled={busy}
              title={decision.cwd ? `Trust ${decision.cwd} on this computer` : undefined}
              onClick={() => decide.answer({ decision: "allow", scope: "always" })}
            >
              <ShieldCheck size={13} /> Always (trust folder)
            </button>
          )}
          <input value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Reason if you deny (sent to the agent)" aria-label="Reason if you deny" className="field min-w-0 flex-1" />
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => decide.answer({ decision: "deny", scope: "once", reason: answer.trim() || undefined })}>
            <X size={13} /> Deny
          </button>
        </div>
      )}
    </div>
  );
}

/** Re-read once a minute: the label changes no faster. */
function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const left = (new Date(until).getTime() - now) / 1000;
  return (
    <div className="mt-0.5 text-[12px] text-faint" title="Then it asks in the editor instead">
      {leftLabel(left)}
    </div>
  );
}

/** A question the paired computer asked. Once only, and no note on a permission. A risky allow is confirmed first. */
function DeviceCard({ decision }: { decision: AgentDecisionRecord }) {
  const client = useQueryClient();
  const computer = decision.detail.deviceName || "your computer";
  const [typed, setTyped] = useState("");
  const view = deviceDecisionView({
    tier: decision.detail.tier,
    event: decision.event,
    options: decision.detail.options,
    deviceName: decision.detail.deviceName,
    confirm: decision.detail.confirm,
    allowCustom: decision.detail.allowCustom,
    recommended: decision.detail.recommended,
  });
  const decide = useAnswer(decision, () => void client.invalidateQueries({ queryKey: ["workspace"] }));
  const busy = decide.busy;
  const needsConfirm = view.kind !== "approve-on-computer" && view.confirm;
  // Pressing Allow is the confirmation a risky allow needs: one step, never asked twice.
  const allow = (reason?: string) => decide.answer({ decision: "allow", scope: view.scope, reason, confirmed: needsConfirm || undefined });
  return (
    <div className="tile rounded-lg bg-panel p-4" data-testid="device-decision">
      <AskHead decision={decision} fallback={computer} />
      <SessionLine origin={decision.origin} />
      <div className="mt-1.5 text-[15px] font-semibold">{decision.title}</div>
      <AskTimerLine decision={decision} />
      {decision.detail.command ? <pre className="mt-2 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-raised p-2.5 font-mono text-[12.5px]">{decision.detail.command}</pre> : null}
      {view.kind === "approve-on-computer" ? (
        <div className="mt-3 rounded-md border border-line bg-raised px-3 py-2 text-[13px] text-muted">
          {view.message} {computer} accepts this answer only on itself. Turn on “Accept approvals from the web” there to answer from here.
        </div>
      ) : view.kind === "choices" ? (
        <div className="mt-3 grid gap-2">
          {view.options.map((option, index) => (
            <button
              key={`${index}-${option}`}
              type="button"
              className="btn decision-option min-h-[44px] w-full justify-start text-left"
              disabled={busy}
              onClick={() => allow(option)}
            >
              <span className="min-w-0 flex-1">{option}</span>
              {view.recommended === option ? <Tag tone="purple">Recommended</Tag> : null}
            </button>
          ))}
          {view.custom ? (
            <div className="flex gap-2">
              <input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && !busy && typed.trim() && allow(typed.trim())}
                placeholder="Or type your own answer"
                aria-label="Your own answer"
                className="field min-w-0 flex-1"
              />
              <button type="button" className="btn-primary" disabled={busy || !typed.trim()} onClick={() => allow(typed.trim())}>
                Send
              </button>
            </div>
          ) : null}
          <button type="button" className="btn min-h-[44px] w-full justify-center" disabled={busy} onClick={() => decide.answer({ decision: "deny", scope: view.scope })}>
            <X size={15} /> No
          </button>
        </div>
      ) : (
        <div className="mt-3 grid gap-2">
          <button type="button" className="btn-primary min-h-[44px] w-full justify-center" disabled={busy} onClick={() => allow()}>
            <Check size={15} /> {needsConfirm ? "Allow" : "Yes"}
          </button>
          <button type="button" className="btn min-h-[44px] w-full justify-center" disabled={busy} onClick={() => decide.answer({ decision: "deny", scope: view.scope })}>
            <X size={15} /> No
          </button>
        </div>
      )}
    </div>
  );
}

/** In a shared space: someone else's question. You can see it; only they can answer. */
function ObserveCard({ decision }: { decision: AgentDecisionRecord }) {
  const nameOf = useRunnerName();
  const name = nameOf(decision.runnerAccountId);
  const options = Array.isArray((decision.detail as { options?: unknown }).options) ? ((decision.detail as { options: unknown[] }).options.filter((row) => typeof row === "string") as string[]) : [];
  return (
    <div className="tile rounded-lg border border-line bg-panel px-4 py-3">
      <div className="flex items-center gap-2 text-[12px] text-muted">
        <Tag tone="gray">{decision.event === "question" ? "Question" : "Permission"}</Tag>
        <span className="truncate">{(decision.detail as { taskTitle?: string }).taskTitle ?? ""}</span>
      </div>
      <div className="mt-2 text-[14px] font-medium leading-5">{decision.title}</div>
      {options.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {options.map((option) => (
            <span key={option} className="rounded-md border border-line px-2 py-0.5 text-[12px] text-muted">
              {option}
            </span>
          ))}
        </div>
      ) : null}
      <div className="mt-3 flex items-center gap-1.5 text-[12px] text-faint">
        <Lock size={12} /> Only {name} can answer this. It runs on their computer.
      </div>
    </div>
  );
}

/** One Needs me card; the Code tab agent's thread shows its own run's cards with it, and an answer in either place counts once. */
export function DecisionCard({ decision }: { decision: AgentDecisionRecord }) {
  if (decision.canAnswer === false) return <ObserveCard decision={decision} />;
  if (decision.source === "ensemble" && decision.detail.deviceId) return <DeviceCard decision={decision} />;
  if (decision.source === "ensemble") return <EnsembleCard decision={decision} />;
  if (decision.event === "question") return <EditorQuestionCard decision={decision} />;
  return <EditorCard decision={decision} />;
}

/**
 * A question another tool asked (Claude Code's multiple-choice questions):
 * the tool's own options with their descriptions, several at once when the
 * tool allows it, or a typed answer. The answer goes back as if it had been
 * picked in that tool's window; "Answer there instead" hands it back.
 */
function EditorQuestionCard({ decision }: { decision: AgentDecisionRecord }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const source = SOURCE[decision.source] ?? { label: decision.source, tone: "gray" as const };
  const options = decision.detail.optionDetails?.length
    ? decision.detail.optionDetails
    : (decision.detail.options ?? []).map((label) => ({ label, description: "" }));
  const multi = decision.detail.multiSelect === true;
  const decide = useAnswer(decision);
  const busy = decide.busy;
  const toggle = (label: string) => setPicked((current) => (current.includes(label) ? current.filter((item) => item !== label) : [...current, label]));
  return (
    <div className="tile rounded-lg bg-panel p-4" data-testid="editor-question">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Tag tone={source.tone}>{source.label}</Tag>
          {decision.detail.header ? <span className="text-[12px] text-muted">{decision.detail.header}</span> : null}
          <span className="text-[12px] text-muted">{relative(decision.requestedAt)}</span>
        </div>
        <div className="mt-1.5 text-[15px] font-semibold">{decision.title}</div>
        <Countdown until={decision.expiresAt} />
        {decision.cwd ? <div className="mt-0.5 truncate font-mono text-[12px] text-muted">{decision.cwd}</div> : null}
      </div>
      {options.length ? (
        <div className="mt-3 flex flex-col gap-1.5">
          {options.map((option) => {
            const on = picked.includes(option.label);
            return (
              <button
                key={option.label}
                type="button"
                className={`btn h-auto flex-col items-start justify-start py-2 text-left ${on ? "border-accent" : ""}`}
                aria-pressed={multi ? on : undefined}
                disabled={busy}
                onClick={() => (multi ? toggle(option.label) : decide.answer({ decision: "allow", reason: option.label }))}
              >
                <span className="font-medium">{multi ? `${on ? "☑" : "☐"} ` : ""}{option.label}</span>
                {option.description ? <span className="text-[12px] font-normal text-muted">{option.description}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {multi ? (
        <button type="button" className="btn-primary mt-2" disabled={busy || !picked.length} onClick={() => decide.answer({ decision: "allow", reason: picked.join(", ") })}>
          <Check size={13} /> Send {picked.length ? picked.length : ""} {picked.length === 1 ? "answer" : "answers"}
        </button>
      ) : null}
      {decision.detail.allowCustom !== false ? (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (typed.trim() && !busy) decide.answer({ decision: "allow", reason: typed.trim() });
          }}
        >
          <input value={typed} onChange={(event) => setTyped(event.target.value)} maxLength={500} placeholder="Or type your own answer" className="field min-w-0 flex-1" aria-label="Your own answer" />
          <button type="submit" className="btn" disabled={busy || !typed.trim()}>
            Send
          </button>
        </form>
      ) : null}
      <button type="button" className="btn-ghost mt-2" disabled={busy} onClick={() => decide.answer({ decision: "deny" })}>
        <X size={13} /> Answer in {source.label} instead
      </button>
    </div>
  );
}

function EditorCard({ decision }: { decision: AgentDecisionRecord }) {
  const client = useQueryClient();
  const [reason, setReason] = useState("");
  const source = SOURCE[decision.source] ?? { label: decision.source, tone: "gray" as const };
  const decide = useAnswer(decision, () => void client.invalidateQueries({ queryKey: ["decision-rules"] }));
  const answer = (input: Answer) => decide.answer({ ...input, reason: input.reason ?? (reason.trim() || undefined) });
  const command = decision.detail.command;
  // The tool's input as labelled lines; a command shows as the command itself.
  const fields = command ? [] : inputFields(decision.detail.input);
  const busy = decide.busy;
  return (
    <div className="tile rounded-lg bg-panel p-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Tag tone={source.tone}>{source.label}</Tag>
          <span className="text-[12px] text-muted">wants to {toolVerb(decision.toolName)}</span>
          <span className="text-[12px] text-muted">· {relative(decision.requestedAt)}</span>
        </div>
        <div className="mt-1.5 text-[15px] font-semibold">{decision.title}</div>
        <Countdown until={decision.expiresAt} />
        {decision.cwd ? <div className="mt-0.5 truncate font-mono text-[12px] text-muted">{decision.cwd}</div> : null}
      </div>
      {decision.detail.options?.length ? (
        <div className="mt-3 flex flex-col gap-1.5">
          {decision.detail.options.map((option) => (
            <button key={option} type="button" className="btn justify-start" disabled={busy} onClick={() => answer({ decision: "allow", scope: "once", reason: option })}>
              {option}
            </button>
          ))}
        </div>
      ) : null}
      {command ? (
        <pre className="mt-3 max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-raised p-3 font-mono text-[12.5px] leading-5">{command}</pre>
      ) : fields.length ? (
        <dl className="mt-3 grid max-h-60 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-auto rounded-md border border-line bg-raised p-3 text-[13px] leading-5" data-testid="request-fields">
          {fields.map((field, index) => (
            <div key={`${field.label}-${index}`} className="contents">
              <dt className="text-muted">{field.label}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words">{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason (optional, sent back to the agent on deny)" aria-label="Reason, sent back to the agent on deny" className="field mt-2 w-full" />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => answer({ decision: "allow", scope: "once" })}>
          <Check size={13} /> Allow once
        </button>
        {/* Only a tool that says which session asked can be allowed for that session. */}
        {decision.sessionId ? (
          <button type="button" className="btn" disabled={busy} onClick={() => answer({ decision: "allow", scope: "session" })}>
            Allow for this session
          </button>
        ) : null}
        <button type="button" className="btn" disabled={busy} onClick={() => answer({ decision: "allow", scope: "always" })}>
          <ShieldCheck size={13} /> Always allow {command ? "this command" : "this tool"}
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => answer({ decision: "deny", scope: "once" })}>
          <X size={13} /> Deny
        </button>
      </div>
    </div>
  );
}

/** Longest a browser timer can wait (about 24 days). */
const MAX_TIMER = 2 ** 31 - 1;

/**
 * Pending questions, without the ones whose time ran out: an expired question leaves at its
 * deadline, not on the next poll, and the list (and the sidebar's count) is read again then.
 */
export function usePendingDecisions() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["decisions"], queryFn: () => api.decisions("pending"), refetchInterval: 30_000, refetchOnWindowFocus: true });
  const rows = query.data?.decisions;
  const [now, setNow] = useState(() => Date.now());
  const next = useMemo(() => {
    const ahead = (rows ?? []).map((row) => Date.parse(row.expiresAt)).filter((at) => Number.isFinite(at) && at > now);
    return ahead.length ? Math.min(...ahead) : null;
  }, [rows, now]);
  useEffect(() => {
    if (next === null) return;
    const timer = window.setTimeout(() => {
      setNow(Date.now());
      void client.invalidateQueries({ queryKey: ["decisions"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    }, Math.min(MAX_TIMER, Math.max(0, next - Date.now()) + 250));
    return () => window.clearTimeout(timer);
  }, [next, client]);
  const decisions = useMemo(() => (rows ?? []).filter((row) => !(Date.parse(row.expiresAt) <= now)), [rows, now]);
  return { ...query, decisions };
}

/** Cards shown at once; the rest come a page at a time. */
const PAGE = 50;

/** A list of request cards, a page at a time: the API sends every request the count counts. */
function PagedCards({ rows }: { rows: AgentDecisionRecord[] }) {
  const [shown, setShown] = useState(PAGE);
  const more = rows.length - shown;
  return (
    <div className="space-y-3">
      {rows.slice(0, shown).map((decision) => (
        <DecisionCard key={decision.id} decision={decision} />
      ))}
      {more > 0 ? (
        <button type="button" className="btn" onClick={() => setShown((count) => count + PAGE)}>
          Show {Math.min(PAGE, more)} more
        </button>
      ) : null}
    </div>
  );
}

export function EditorDecisions({ hideEmpty = false }: { hideEmpty?: boolean }) {
  const pending = usePendingDecisions();
  const all = pending.decisions;
  const mine = all.filter((row) => row.source === "ensemble");
  const rows = all.filter((row) => row.source !== "ensemble");
  return (
    <>
    {mine.length ? (
      <section className="mb-10">
        <h2 className="mb-2 text-[15px] font-semibold">Your agent is asking ({mine.length})</h2>
        <PagedCards rows={mine} />
      </section>
    ) : null}
    {(!hideEmpty || rows.length > 0 || pending.isPending) && <section className="mb-10">
      <h2 className="mb-2 flex flex-wrap items-center gap-x-2 text-[15px] font-semibold">
        From your editors{pending.data ? ` (${rows.length})` : ""}
        <Link href="/settings#editors" className="text-[12px] font-normal text-accent hover:underline">
          Set up Claude Code, Codex, Copilot or Cursor
        </Link>
      </h2>
      {pending.isLoading && !pending.data ? (
        <SkeletonRows count={2} />
      ) : rows.length === 0 ? (
        <div className="py-2 text-[13px] text-muted">No agent in another app is waiting on you. Their “Allow this?” prompts appear here live.</div>
      ) : (
        <PagedCards rows={rows} />
      )}
    </section>}
    </>
  );
}
