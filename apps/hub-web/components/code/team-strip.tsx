"use client";

/**
 * The team strip over a lead thread's message box (docs/16 §9 Work as a team), as Orca's worker dock: while
 * any of its roles' threads is queued, at work or waiting for the person, one row each with its state, role,
 * agent and model, its latest line and Needs you (which goes to the role's ask in the lead's thread, or opens the
 * role's thread when the ask is not there), each row opening that thread as a tab. Its head says the round
 * and how many work or need you, stops the roles (not the lead) and folds the rows away (per thread, kept). Roles
 * at work, waiting or stopped come first; finished ones fold into one "N done" row, and the rows scroll past six.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, ChevronDown, CircleAlert, GitBranch, Hand, Square, UsersRound } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { AgentIcon } from "@/components/agent-icon";
import { choiceLabel, type PickerAgent } from "@/components/agent/agent-picker";
import { useRoleAgents } from "@/components/agent/role-agents";
import { useRoles } from "@/components/agent/team-picker";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { useToast } from "@/components/toast";
import { cx } from "@/components/ui";
import { api, type TeamChild, type TeamChildState, type TeamReport } from "@/lib/api";
import { CHILD_STATE_LABEL, childLine, stripRows, stripSummary, worktreeLine } from "@/lib/code-team";
import { usePersistentState } from "@/lib/prefs";
import type { RoleRecord } from "@/lib/roles";
import { AgentActivityMark } from "../motion/agent-activity-mark";
import { refreshThreads } from "./agent-actions";

/**
 * A role's thread's state as a mark, in the strip, the sessions and the Team panel: Open infinity only while it
 * works (still with Reduce motion or `motion` off), a hand when it needs you, a check when done, an alert when it
 * failed, a faint ring while queued or stopped.
 */
export function TeamMark({ state, motion = true, size = 13 }: { state: TeamChildState; motion?: boolean; size?: number }) {
  return (
    <span className="agent-thread-mark" title={CHILD_STATE_LABEL[state]} data-team-state={state}>
      {state === "running" ? <AgentActivityMark size="micro" kind={motion ? "infinity" : null} /> : null}
      {state === "needs_you" ? (
        <Hand size={size} className="agent-state-icon text-warn" aria-hidden />
      ) : state === "done" ? (
        <Check size={size} className="agent-state-icon text-ok" aria-hidden />
      ) : state === "failed" ? (
        <CircleAlert size={size} className="agent-state-icon text-danger" aria-hidden />
      ) : (
        <span className="code-session-dot agent-state-icon" aria-hidden />
      )}
    </span>
  );
}

/**
 * Where a role's thread runs: its agent and model, or "Same as the lead" for a role set to the lead's; a step that ran
 * on the role's backup (its own agent was out of usage there) names the backup's agent and says why on hover.
 */
export function ChildRunsOn({ child, roles, agents }: { child: Pick<TeamChild, "role" | "agent" | "model"> & { backup?: string | null }; roles: readonly RoleRecord[]; agents: PickerAgent[] }) {
  const role = roles.find((row) => row.id === child.role.id);
  const same = !child.backup && (role ? !role.agent : !child.agent);
  const label = same || !child.agent ? "Same as the lead" : choiceLabel(agents, { provider: child.agent, model: child.model ?? "" });
  const text = child.backup && child.agent ? `${label} (backup)` : label;
  return (
    <>
      {same || !child.agent ? <AgentIcon size={11} className="shrink-0" aria-hidden /> : <ProviderLogo id={child.agent} size={11} />}
      <span className="min-w-0 truncate" title={child.backup ?? undefined} data-backup={child.backup ? "" : undefined}>
        {text}
      </span>
    </>
  );
}

export function TeamStrip({
  threadId,
  team,
  reports,
  round,
  motion,
  onOpen,
  onNeeds,
  asksHere = [],
}: {
  /** The lead's thread. */
  threadId: string;
  team: TeamChild[];
  reports: TeamReport[];
  round: { round: number; max: number } | null;
  /** The thread is on screen: a role at work turns its mark. */
  motion: boolean;
  /** Opens a role's thread as a tab. */
  onOpen: (id: string) => void;
  /** Needs you: the role's ask in the lead's thread, answered there. */
  onNeeds?: (id: string) => void;
  /** The roles' threads whose ask shows in the lead's thread now: Needs you of any other opens the role's thread. */
  asksHere?: readonly string[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const roles = useRoles().data?.roles ?? [];
  const agents = useRoleAgents();
  const [folded, setFolded] = usePersistentState<string[]>("ensemble.code.teamStrip", []);
  const shut = folded.includes(threadId);
  const summary = useMemo(() => stripSummary(team, round), [team, round]);
  const rows = useMemo(() => stripRows(team), [team]);
  const [doneOpen, setDoneOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stop = useMutation({
    mutationFn: () => api.stopCodeTeam(threadId),
    // The strip goes with the team: focus waits in the message box, not on the page.
    onSuccess: () => {
      const here = document.activeElement;
      if (!here || here === document.body || box.current?.contains(here)) box.current?.closest('[data-testid="agent-composer"]')?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    },
    onSettled: () => refreshThreads(client, threadId),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const fold = () => setFolded((list) => (list.includes(threadId) ? list.filter((id) => id !== threadId) : [threadId, ...list].slice(0, 100)));
  const row = (child: TeamChild) => {
    const line = childLine(child, reports);
    const tree = worktreeLine(child.worktree);
    // A run waiting with no card in the lead's thread (none pending yet, or not one of its asks): its own thread.
    const here = Boolean(onNeeds) && asksHere.includes(child.id);
    const go = here ? "Answer here" : "Open its thread";
    return (
      // The row opens the thread for a pointer; its last button does for the keyboard.
      <li key={child.id} className="team-row" data-state={child.state} data-testid="team-row" onClick={() => onOpen(child.id)}>
        <TeamMark state={child.state} motion={motion} />
        <span className="team-row-role" title={tree ? `${child.role.name} · ${tree}` : child.role.name}>
          <span className="min-w-0 truncate">{child.role.name}</span>
          {/* A role in its own worktree says so quietly; the Team panel's report says what became of it. */}
          {tree ? <GitBranch size={11} className="shrink-0 text-faint" aria-hidden /> : null}
          <span className="sr-only">, {CHILD_STATE_LABEL[child.state]}{tree ? `, ${tree}` : ""}</span>
        </span>
        <span className="team-row-who">
          <ChildRunsOn child={child} roles={roles} agents={agents} />
        </span>
        <span className={cx("team-row-line", (child.state === "done" || child.state === "queued") && "is-quiet")} title={line}>{line}</span>
        {child.needsYou ? (
          <button
            type="button"
            className="team-needs"
            onClick={(event) => {
              event.stopPropagation();
              (here && onNeeds ? onNeeds : onOpen)(child.id);
            }}
            title={child.question ? `${go}: ${child.question}` : go}
            aria-label={`${child.role.name} needs you: ${go.toLowerCase()}`}
          >
            <Hand size={12} aria-hidden /> Needs you
          </button>
        ) : (
          <span aria-hidden />
        )}
        <button
          type="button"
          className="icon-btn team-row-open"
          aria-label={`Open ${child.role.name}'s thread`}
          title="Open its thread"
          onClick={(event) => {
            event.stopPropagation();
            onOpen(child.id);
          }}
        >
          <ArrowUpRight size={14} aria-hidden />
        </button>
      </li>
    );
  };

  return (
    <div ref={box} className="team-strip" role="region" aria-label="Team" data-testid="team-strip">
      <div className="team-strip-head">
        <UsersRound size={13} className="shrink-0" aria-hidden />
        <span className="shrink-0 font-medium text-ink">Team</span>
        <span className="team-strip-summary" role="status" aria-atomic="true" data-testid="team-strip-summary">
          {/* Each part carries the dot after it, so a narrow strip can leave the round out whole. */}
          {summary.map((part, index) => (
            <span key={part.kind} className={cx(part.kind === "round" && "team-strip-round", part.kind === "working" && "team-strip-working", part.kind === "needs" && "text-warn")}>
              {part.text}
              {index < summary.length - 1 ? <span className="text-faint"> · </span> : null}
            </span>
          ))}
        </span>
        <span className="flex-1" />
        <button type="button" className="btn-ghost team-strip-stop" disabled={stop.isPending} onClick={() => stop.mutate()} aria-label="Stop team" title="Stop the roles at work. The lead stays as it is">
          <Square size={10} className="fill-current" aria-hidden /> <span className="team-strip-stop-label">Stop team</span>
        </button>
        <button type="button" className="icon-btn h-6 w-6 shrink-0" aria-expanded={!shut} aria-label={shut ? "Expand the team" : "Collapse the team"} title={shut ? "Expand the team" : "Collapse the team"} onClick={fold}>
          <ChevronDown size={14} className={cx("transition-transform", shut && "-rotate-90")} aria-hidden />
        </button>
      </div>
      {shut ? null : (
        <ul className="team-strip-rows" role="list" aria-label="Roles">
          {rows.first.map(row)}
          {rows.done.length >= 2 ? (
            <li className="team-done">
              <button type="button" className="team-done-toggle" aria-expanded={doneOpen} onClick={() => setDoneOpen((open) => !open)} data-testid="team-done">
                <TeamMark state="done" />
                <span>{rows.done.length} done</span>
                <ChevronDown size={12} className={cx("shrink-0 text-faint transition-transform", !doneOpen && "-rotate-90")} aria-hidden />
              </button>
            </li>
          ) : null}
          {doneOpen || rows.done.length < 2 ? rows.done.map(row) : null}
        </ul>
      )}
    </div>
  );
}
