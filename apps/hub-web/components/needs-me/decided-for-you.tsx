"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ArrowUpRight, Check, Hourglass, X } from "lucide-react";
import Link from "next/link";
import { useToast } from "@/components/toast";
import { InfoTip, Tag } from "@/components/ui";
import { api, type AgentDecisionRecord } from "@/lib/api";
import { relative } from "@/lib/format";
import { decidedSeenKey, decidedUnread } from "@/lib/needs-me";
import { usePersistentState } from "@/lib/prefs";
import { SessionLine } from "./editor-decisions";

type DecidedList = { decisions: AgentDecisionRecord[] };
const KEY = ["decisions", "auto"] as const;

/** Where a decided question's work is: a node run's card in its Ensemble Node chat, its Code tab thread, else its run, else its task (the server links only to screens the person has). */
function linkLabel(link: string): string {
  if (/^https?:\/\//.test(link)) return "Open in the Node chat";
  if (link.startsWith("/code")) return "Open the thread";
  if (link.startsWith("/runs")) return "Open the run";
  return "Open the task";
}

/** One question Ensemble answered because nobody did: every option, the agent's recommendation, what was picked and when. */
function DecidedCard({ decision }: { decision: AgentDecisionRecord }) {
  const client = useQueryClient();
  const toast = useToast();
  const options = (decision.detail.options ?? []).filter(Boolean);
  const picked = decision.autoChoice ?? null;
  // Only the agent's own recommendation is marked: Ensemble's fallback (the first option) is not a recommendation.
  const recommended = decision.recommendedByAgent ? (decision.detail.recommended ?? null) : null;
  const dismiss = useMutation({
    mutationFn: () => api.dismissDecided(decision.id),
    onMutate: () => {
      const before = client.getQueryData<DecidedList>(KEY);
      client.setQueryData<DecidedList>(KEY, (list) => (list ? { decisions: list.decisions.filter((row) => row.id !== decision.id) } : list));
      return { before };
    },
    onError: (error, _input, context) => {
      if (context?.before) client.setQueryData(KEY, context.before);
      toast((error as Error).message, { tone: "error" });
    },
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });
  const when = decision.autoDecidedAt ?? decision.decidedAt;
  const form = decision.detail.form === true;
  const outcome = picked ? "Ensemble picked the recommended option" : form ? "Nobody answered, so Ensemble cancelled the form" : "Nobody answered, so Ensemble left it to the agent";
  // Why nothing was picked: a form, no option the agent marked, or a computer that did not say which it marked.
  const why = picked
    ? null
    : form
      ? "The form was cancelled, and the agent carries on without it."
      : decision.recommendedByAgent === false
        ? "The agent marked no option as its recommendation, so it chooses and says which in its reply."
        : "Its computer did not say which option the agent recommended, so the agent chooses and says which in its reply.";
  return (
    <div className="tile rounded-lg bg-panel p-4" data-testid="decided-card">
      <div className="flex flex-wrap items-center gap-2">
        <Tag tone="gray">{decision.origin?.agent ?? "Ensemble agent"}</Tag>
        <span className="text-[12px] text-muted">{outcome}</span>
        <span className="text-[12px] text-muted" title={when ? new Date(when).toLocaleString() : undefined}>
          · {relative(when)}
        </span>
        <button type="button" className="icon-btn ml-auto" aria-label={`Dismiss ${decision.title}`} title="Dismiss" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
          <X size={14} aria-hidden />
        </button>
      </div>
      <SessionLine origin={decision.origin} />
      <div className="mt-1.5 text-[15px] font-semibold">{decision.title}</div>
      {options.length ? (
        <ol className="mt-3 grid gap-1.5" aria-label="Options">
          {options.map((option, index) => (
            <li key={`${index}:${option}`} className="decided-option" data-picked={picked === option || undefined}>
              <span className="w-4 shrink-0 font-mono text-[11px] text-faint">{String.fromCharCode(65 + index)}</span>
              <span className="min-w-0 flex-1">{option}</span>
              {recommended === option ? <Tag tone="purple">Recommended</Tag> : null}
              {picked === option ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent">
                  <Check size={13} aria-hidden /> Picked
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      {why ? <p className="mt-2 text-[12.5px] text-muted">{why}</p> : null}
      {decision.link ? (
        <Link href={decision.link} className="mt-3 inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline">
          {linkLabel(decision.link)} <ArrowUpRight size={12} aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

/**
 * Needs me's Decided for you: the questions Ensemble answered because nobody did by the time set in
 * Settings › Agents. Nothing here waits on you, so it is not counted in Needs me; Dismiss clears one.
 */
export function DecidedForYou() {
  const query = useQuery({ queryKey: KEY, queryFn: api.decidedForYou, refetchInterval: 60_000 });
  const rows = query.data?.decisions ?? [];
  // Shown is read: the sidebar's dot on Needs me goes once the newest question here has been on screen.
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 60_000 });
  const spaceId = shell.data?.space?.id;
  const [seen, setSeen, ready] = usePersistentState<string | null>(decidedSeenKey(spaceId ?? "pending"), null);
  const newest = rows[0] ? (rows[0].autoDecidedAt ?? rows[0].decidedAt) : null;
  useEffect(() => {
    if (spaceId && ready && newest && decidedUnread(newest, seen)) setSeen(newest);
  }, [spaceId, ready, newest, seen, setSeen]);
  if (!rows.length) return null;
  return (
    <section className="review-section" data-testid="decided-for-you">
      <header>
        <span>
          <Hourglass size={16} aria-hidden />
          Decided for you
          <InfoTip text="Questions nobody answered in time, answered by Ensemble with the agent's recommended option. The agent is told it was not your answer. Set the wait in Settings › Agents. Permissions, and questions about permissions, security, cost, deleting things or anything that leaves your computer, always wait for you." />
        </span>
        <small>{rows.length}</small>
      </header>
      <div className="space-y-3">
        {rows.map((decision) => (
          <DecidedCard key={decision.id} decision={decision} />
        ))}
      </div>
    </section>
  );
}
