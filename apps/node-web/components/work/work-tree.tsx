"use client";

/**
 * A conversation's work as rows (ORCA's agent sidebar): plans with their steps, agent sessions, helpers
 * and the questions waiting. Shown under the open chat in the chat list and as the work panel's overview.
 * Selecting a row opens it in the work panel; the open one is highlighted in both places.
 */
import { ChevronRight, CircleMinus, ListChecks, Lock, X } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { engineName } from "@node/lib/work-log";
import type { Bootstrap, NodePublic } from "@node/lib/types";
import type { WorkState } from "@node/lib/work-tree";
import { ModelLogo } from "../model-logo";
import { NodeGlyph } from "../node-avatar";
import type { PublishedWork } from "./work-store";
import { StillMark } from "../motion/agent-activity-mark";

/** Agents whose marks have a colour of their own (Ensemble's connect/brand-logos.ts); the rest use the text colour. */
const AGENT_TINT: Record<string, string> = { "claude-code": "#D97757", claude: "#D97757", "gemini-cli": "#8E75B2", gemini: "#8E75B2" };

export function AgentMark({ agent, size = 13 }: { agent: string | null; size?: number }) {
  if (!agent) return null;
  return <span className="inline-flex shrink-0" style={{ color: AGENT_TINT[agent] }} title={engineName(agent) ?? agent}><ModelLogo provider={agent} size={size} decorative tinted /></span>;
}

/** One glance at a row's state: the still Ensemble knot while it works (list cues stay still), a "needs you" dot, a tick, a cross or a quiet circle. */
export function WorkStateIcon({ state, label }: { state: WorkState; label?: string }) {
  const name = label ?? { working: "Working", "needs-you": "Needs you", waiting: "Waiting", done: "Done", failed: "Failed", stopped: "Stopped" }[state];
  return (
    <span className="flex size-4 shrink-0 items-center justify-center" role="img" aria-label={name} title={name}>
      {state === "working" ? <span className="-mx-0.5 -my-px flex"><StillMark /></span>
        : state === "needs-you" ? <span className="needs-you-dot" aria-hidden />
        : state === "done" ? <svg viewBox="0 0 16 16" className="size-3.5 text-ok" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m3.5 8.5 3 3 6-7" /></svg>
        : state === "failed" ? <X size={13} className="text-danger" aria-hidden />
        : state === "stopped" ? <CircleMinus size={12} className="text-faint" aria-hidden />
        : <span className="size-2.5 rounded-full border-[1.5px] border-faint/80" aria-hidden />}
    </span>
  );
}

function Row({ depth = 0, selected, onClick, title, children, tone }: { depth?: number; selected: boolean; onClick: () => void; title: string; children: ReactNode; tone?: "warn" }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-current={selected ? "true" : undefined} data-work-row
      className={`group/work relative flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-1.5 text-left text-[12.5px] transition-colors duration-100 ${selected ? "bg-raised text-ink" : tone === "warn" ? "text-warn hover:bg-raised/55" : "text-muted hover:bg-raised/55 hover:text-ink"}`}
      style={{ paddingLeft: 8 + depth * 14 }}>
      {children}
    </button>
  );
}

/** `variant`: "list" under a chat in the chat list (indented on a tree rail), "panel" in the work panel. */
export function WorkTree({ published, boot, selected, variant, onPicked }: { published: PublishedWork; boot: Bootstrap; selected: string | null; variant: "list" | "panel"; onPicked?: () => void }) {
  const { work, helpers, actions } = published;
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const node = (id: string | null): NodePublic | undefined => (id ? boot.nodes.find((row) => row.id === id) : undefined);
  const pick = (run: () => void) => () => { run(); onPicked?.(); };
  const helperRows = helpers.filter((row) => row.working || row.messageId === null);
  if (!work.plans.length && !work.sessions.length && !work.asks.length && !helperRows.length) return null;
  const list = variant === "list";
  return (
    <div role="group" aria-label="Work in this conversation" className={list ? "work-tree relative ml-[32px] mt-0.5 space-y-px border-l border-line pb-1 pl-1.5" : "space-y-px"}>
      {work.asks.length ? (
        <Row selected={false} tone="warn" onClick={pick(() => actions.ask(work.asks[0]!))} title="Answer what waits for you">
          <span className="needs-you-dot ml-1 mr-0.5" aria-hidden />
          <span className="truncate font-medium">{work.asks.length === 1 ? "1 question for you" : `${work.asks.length} questions for you`}</span>
        </Row>
      ) : null}
      {work.plans.map((plan) => {
        const open = !closed.has(plan.id);
        return (
          <div key={plan.id}>
            <Row selected={selected === plan.messageId} onClick={pick(() => actions.open(plan.messageId))} title={`${plan.kind === "work" ? "Work" : "Plan"}: ${plan.title} · ${plan.label}`}>
              <span role="presentation" onClick={(event) => { event.stopPropagation(); setClosed((current) => { const next = new Set(current); if (next.has(plan.id)) next.delete(plan.id); else next.add(plan.id); return next; }); }}
                className="-ml-1 flex size-4 shrink-0 items-center justify-center rounded text-faint hover:text-ink" aria-hidden>
                <ChevronRight size={12} className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
              </span>
              {plan.kind === "work" ? <span className="-mx-1 flex shrink-0" aria-hidden><StillMark /></span> : <ListChecks size={13} className="shrink-0 text-faint" aria-hidden />}
              <span className="min-w-0 flex-1 truncate font-medium text-ink/90">{plan.title}</span>
              {plan.total > 1 ? <span className="shrink-0 text-[11px] tabular-nums text-faint">{plan.done}/{plan.total}</span> : null}
              <WorkStateIcon state={plan.state} label={plan.label} />
            </Row>
            {open && plan.steps.length > 1 ? plan.steps.map((step) => {
              const who = node(step.nodeId);
              return (
                <Row key={step.id} depth={1} selected={selected === (step.runMessageId ?? `${plan.messageId}#${step.id}`)} onClick={pick(() => actions.open(step.runMessageId ?? plan.messageId))} title={`@${step.handle}: ${step.title} · ${step.label}`}>
                  {who ? <NodeGlyph avatar={who.avatar} size={16} /> : null}
                  <span className="node-ink shrink-0 font-medium" style={who ? ({ "--node": who.avatar.color } as CSSProperties) : undefined}>{who?.name ?? `@${step.handle}`}</span>
                  <AgentMark agent={step.agent} size={11} />
                  <span className="min-w-0 flex-1 truncate">{step.state === "working" && step.label !== "Working" ? step.label : step.title}</span>
                  <WorkStateIcon state={step.state} label={step.label} />
                </Row>
              );
            }) : null}
          </div>
        );
      })}
      {work.sessions.map((session) => {
        const who = node(session.nodeId);
        return (
          <Row key={session.id} selected={selected === session.messageId} onClick={pick(() => actions.open(session.messageId))} title={`${engineName(session.agent) ?? "Agent"} session: ${session.title} · ${session.label}`}>
            <span className="ml-0.5 flex shrink-0 items-center">{session.agent ? <AgentMark agent={session.agent} /> : who ? <NodeGlyph avatar={who.avatar} size={16} /> : null}</span>
            <span className="min-w-0 flex-1 truncate"><span className="font-medium text-ink/90">{session.title}</span>{session.queued ? <span className="text-faint"> · {session.queued} queued</span> : null}</span>
            {who && session.agent ? <NodeGlyph avatar={who.avatar} size={16} /> : null}
            <WorkStateIcon state={session.state} label={session.label} />
          </Row>
        );
      })}
      {helperRows.map((row) => (
        <Row key={row.thread.roomId} selected={false} onClick={pick(() => actions.helper(row.thread))} title={`${row.thread.title}${row.thread.originPrivate ? " · only you" : ""}`}>
          {row.thread.helper ? <span className="ml-0.5 flex"><NodeGlyph avatar={row.thread.helper.avatar} size={16} /></span> : null}
          <span className="min-w-0 flex-1 truncate"><span className="font-medium text-ink/90">@{row.thread.helper?.slug ?? "helper"}</span><span className="text-faint"> · helper{row.working ? "" : ` · ${row.thread.count} ${row.thread.count === 1 ? "message" : "messages"}`}</span></span>
          {row.thread.originPrivate ? <Lock size={11} className="shrink-0 text-private" aria-label="Only you" role="img" /> : null}
          <WorkStateIcon state={row.working ? "working" : "waiting"} label={row.working ? "Working" : "Quiet"} />
        </Row>
      ))}
    </div>
  );
}
