"use client";

/**
 * The line a plan or an agent session leaves in the chat (the chat stays a conversation): what it is,
 * how far it got and its state, in one row that opens it in the work panel. The full card lives there
 * and in the chat list's work tree.
 */
import { ChevronRight, ListChecks } from "lucide-react";
import { StillMark } from "../motion/agent-activity-mark";
import { cardRunSettings, engineName } from "@node/lib/work-log";
import { isWorkCard, missionView, planProgress } from "@node/lib/plan";
import { runState } from "@node/lib/work-tree";
import { sessionStatus } from "@node/lib/session";
import type { Message, PlanData } from "@node/lib/types";
import { AgentMark, WorkStateIcon } from "../work/work-tree";

const line = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

export function WorkReceipt({ message, selected, onOpen, asking = false }: { message: Message; selected: boolean; onOpen: () => void; asking?: boolean }) {
  let icon;
  let kind: string;
  let title: string;
  let label: string;
  let state;
  let progress: { done: number; total: number } | null = null;
  if (message.kind === "plan") {
    const plan = message.data as PlanData;
    const mission = missionView(plan?.status);
    const work = isWorkCard(plan);
    progress = Array.isArray(plan?.steps) ? planProgress(plan) : null;
    icon = work ? <span className="inline-flex text-muted" aria-hidden><StillMark /></span> : <ListChecks size={14} className="text-muted" aria-hidden />;
    kind = work ? "Work" : "Plan";
    title = line(plan?.goal) || (work ? line(plan?.steps?.[0]?.brief) : "") || `Plan by @${plan?.leadHandle ?? "lead"}`;
    state = asking ? "needs-you" as const : mission.live ? "working" as const : mission.tone === "ok" ? "done" as const : mission.status === "stopped" ? "stopped" as const : "failed" as const;
    label = asking ? "Needs you" : mission.label;
  } else {
    const agent = cardRunSettings(message.data).engine;
    const status = typeof message.data?.status === "string" ? message.data.status : "queued";
    icon = agent ? <AgentMark agent={agent} size={14} /> : <ListChecks size={14} className="text-muted" aria-hidden />;
    kind = `${engineName(agent) ?? "Agent"} session`;
    title = line(message.body) || "Agent run";
    state = runState(status, asking);
    label = state === "needs-you" ? "Needs you" : sessionStatus(status).label;
  }
  return (
    <button type="button" onClick={onOpen} aria-current={selected ? "true" : undefined} aria-label={`Open the ${kind.toLowerCase()}: ${title}. ${label}${progress && progress.total > 1 ? `, ${progress.done} of ${progress.total} done` : ""}`}
      data-work-receipt={message.id} title={`${kind}: ${title}`}
      className={`work-receipt group/receipt inline-flex min-h-9 w-fit max-w-full items-center gap-2 rounded-full py-1.5 pl-3 pr-2.5 text-left text-[13px] transition-[background-color,transform] duration-150 ease-out active:scale-[.98] ${selected ? "bg-ink/[.16] text-ink" : "bg-ink/[.06] text-ink/90 hover:bg-ink/[.1]"}`}>
      <span className="flex shrink-0 items-center" aria-hidden>{icon}</span>
      <span className="min-w-0 truncate font-medium">{title}</span>
      {progress && progress.total > 1 ? <span className="shrink-0 text-xs tabular-nums text-faint">{progress.done}/{progress.total}</span> : null}
      <WorkStateIcon state={state} label={label} />
      <ChevronRight size={14} className="-ml-0.5 shrink-0 text-faint transition-transform duration-150 group-hover/receipt:translate-x-0.5" aria-hidden />
    </button>
  );
}
