/**
 * A Code thread's team as the Agents tab shows it (docs/16 §9 Work as a team): the team strip over the lead's
 * message box, the right panel's Team, the roles' threads nested under their lead in the sessions, and the
 * lead's hand-offs in its turns. The team itself is hub-api's (`roles/team-run.ts` `teamView`).
 */
import type { CodeThread, TeamChild, TeamChildState, TeamFinding, TeamReport, TeamSeverity } from "./api";
import { ensembleTool } from "./code-agent";
import { toolVerb } from "./needs-me";

/** A child still to start, at work, or waiting for the person: the strip shows while one is. */
export const childUnfinished = (state: TeamChildState): boolean => state === "queued" || state === "running" || state === "needs_you";

/** Whether a lead's team is at work: any of its children unfinished. */
export const teamWorking = (children: readonly Pick<TeamChild, "state">[] | null | undefined): boolean => Boolean(children?.some((child) => childUnfinished(child.state)));

/**
 * How often (ms) a lead's thread is read while its team works and the lead does not: every 3 s while a role runs, for
 * its latest step; every 15 s while the team only waits (queued, or asking you), as server events bring the changes.
 */
export function teamPoll(children: readonly Pick<TeamChild, "state">[] | null | undefined): number | false {
  if (!children || !teamWorking(children)) return false;
  return children.some((child) => child.state === "running") ? 3000 : 15_000;
}

/**
 * A child's state from its row in the sessions list (its latest run), as hub-api's `childState` reads it; a
 * question the agent asked is known only to the lead's own thread (`TeamChild.state`).
 */
export function childStateOf(thread: Pick<CodeThread, "last">): TeamChildState {
  const status = thread.last?.status;
  if (!status || status === "queued" || status === "claimed") return "queued";
  if (status === "waiting_approval") return "needs_you";
  if (status === "running" || status === "stopping") return "running";
  if (status === "succeeded") return "done";
  if (status === "cancelled") return "stopped";
  return "failed";
}

/**
 * Who asks, as a role's ask in the lead's thread and in Needs me names it: "Reviewer asks", "Builder wants to run a
 * command", or "Builder asks for permission" when the request names nothing more.
 */
export function askLabel(role: string, ask: { event: string; toolName: string; detail?: { command?: string | null } | null }): string {
  if (ask.event === "question") return `${role} asks`;
  const tool = ask.toolName.trim();
  if (!tool || /^permission$/i.test(tool)) return ask.detail?.command ? `${role} wants to run a command` : `${role} asks for permission`;
  return `${role} wants to ${toolVerb(tool)}`;
}

export const CHILD_STATE_LABEL: Record<TeamChildState, string> = { queued: "Queued", running: "Running", needs_you: "Needs you", done: "Done", failed: "Failed", stopped: "Stopped" };

/** The thread's own title without its role: "Builder · Retry wrapper" is "Retry wrapper". */
export function bareTitle(role: string, title: string): string {
  const prefix = `${role} · `;
  return title.startsWith(prefix) ? title.slice(prefix.length) : title;
}

/**
 * The lead's roles' threads, each under its lead, oldest first as the lead made them; every other thread (and a
 * role's thread whose lead is not listed, as when a search leaves it out) stays on its own.
 */
export function nestTeams(threads: readonly CodeThread[]): { top: CodeThread[]; children: Map<string, CodeThread[]> } {
  const listed = new Set(threads.map((row) => row.id));
  const children = new Map<string, CodeThread[]>();
  const top: CodeThread[] = [];
  for (const thread of threads) {
    if (thread.parentId && listed.has(thread.parentId)) children.set(thread.parentId, [...(children.get(thread.parentId) ?? []), thread]);
    else top.push(thread);
  }
  for (const [id, rows] of children) children.set(id, [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  return { top, children };
}

/** A team the person folded or opened in the sessions list; a fold keeps who needed them then (`asks`). */
export type TeamFold = boolean | { open: boolean; asks: string[] };

/** One question a role asks the person: its thread and the run that asks, so the same role asking again is new. */
const askOf = (row: Pick<CodeThread, "id" | "last">): string => `${row.id}:${row.last?.id ?? ""}`;

/**
 * Whether a lead's team shows under it (SPEC §7.4): always while one of its roles is selected; else as the person
 * left it, except that a fold gives way to a role that needs them since; else open while a role is unfinished or the
 * lead is selected.
 */
export function teamOpen(lead: Pick<CodeThread, "id">, team: readonly Pick<CodeThread, "id" | "last">[], selected: string | null | undefined, fold: TeamFold | undefined): boolean {
  if (team.some((row) => row.id === selected)) return true;
  if (fold !== undefined) {
    const open = typeof fold === "boolean" ? fold : fold.open;
    if (open) return true;
    const asked = new Set(typeof fold === "boolean" ? [] : fold.asks);
    return team.some((row) => childStateOf(row) === "needs_you" && !asked.has(askOf(row)));
  }
  return lead.id === selected || team.some((row) => childUnfinished(childStateOf(row)));
}

/** The fold the person's click on a lead's chevron stores: shut, with the questions it hides now, or open. */
export function teamFold(team: readonly Pick<CodeThread, "id" | "last">[], open: boolean): TeamFold {
  return open ? { open: true, asks: [] } : { open: false, asks: team.filter((row) => childStateOf(row) === "needs_you").map(askOf) };
}

/**
 * The team's round: the one its roles work on now (each wake of the lead ends one), or, with none at work, the last
 * one; out of the wakes the team gets since the person's last message before it pauses.
 */
export function teamRound(wakes: { count: number; max: number } | null | undefined, working: boolean): { round: number; max: number } | null {
  if (!wakes) return null;
  return { round: Math.max(1, working ? wakes.count + 1 : wakes.count), max: wakes.max };
}

/** "Round 2 of 30 · 1 working · 1 needs you": the strip's summary, a part with nothing left out. */
export function stripSummary(children: readonly Pick<TeamChild, "state">[], round: { round: number; max: number } | null): Array<{ kind: "round" | "working" | "needs"; text: string }> {
  const working = children.filter((child) => child.state === "running").length;
  const needs = children.filter((child) => child.state === "needs_you").length;
  return [
    ...(round ? [{ kind: "round" as const, text: `Round ${round.round} of ${round.max}` }] : []),
    ...(working ? [{ kind: "working" as const, text: `${working} working` }] : []),
    ...(needs ? [{ kind: "needs" as const, text: `${needs} needs you` }] : []),
  ];
}

const RANK: Record<TeamSeverity, number> = { critical: 0, important: 1, minor: 2 };

/**
 * The strip's rows: roles at work, waiting for you or queued first, then failed and stopped ones, each in the lead's
 * order; finished ones last, folded into one "N done" row when there are two or more.
 */
export function stripRows<T extends Pick<TeamChild, "state">>(children: readonly T[]): { first: T[]; done: T[] } {
  return {
    first: [...children.filter((child) => childUnfinished(child.state)), ...children.filter((child) => child.state === "failed" || child.state === "stopped")],
    done: children.filter((child) => child.state === "done"),
  };
}

/** Findings ranked Critical, Important, Minor, each kept in its order within its rank. */
export function rankFindings(findings: readonly TeamFinding[]): TeamFinding[] {
  return findings.map((finding, index) => ({ finding, index })).sort((a, b) => RANK[a.finding.severity] - RANK[b.finding.severity] || a.index - b.index).map((row) => row.finding);
}

export function findingCounts(findings: readonly Pick<TeamFinding, "severity">[]): Record<TeamSeverity, number> {
  const counts: Record<TeamSeverity, number> = { critical: 0, important: 0, minor: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

/** "lib/api.ts:88", or the file alone when the finding names no line. */
export const findingPlace = (finding: Pick<TeamFinding, "file" | "line">): string | null => (finding.file ? (finding.line ? `${finding.file}:${finding.line}` : finding.file) : null);

/**
 * A child's line in the strip: a finished round with what its report found ("Round 1 done · 1 critical,
 * 1 important", else "Done"); otherwise the latest step, the question, or why it stopped (hub-api's last line).
 */
export function childLine(child: Pick<TeamChild, "state" | "lastLine" | "jobId" | "round">, reports: readonly Pick<TeamReport, "jobId" | "findings">[]): string {
  if (child.state === "done") {
    const report = reports.find((row) => row.jobId === child.jobId);
    const counts = findingCounts(report?.findings ?? []);
    const found = [counts.critical ? `${counts.critical} critical` : "", counts.important ? `${counts.important} important` : ""].filter(Boolean).join(", ");
    return found ? `Round ${child.round} done · ${found}` : "Done";
  }
  if (child.state === "queued") return "Queued";
  if (child.state === "stopped") return "Stopped";
  if (child.state === "needs_you") return child.lastLine || "Needs you";
  if (child.state === "failed") return child.lastLine || "Failed";
  return child.lastLine || "Working";
}

/**
 * What a report says before its findings: its first paragraph that is not a heading. The findings it lists show on
 * their own, so a report with findings opens on this and keeps the rest behind "Show the whole report".
 */
export function reportLead(text: string): string {
  const blocks = text.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  return blocks.find((block) => !/^#{1,6}\s/.test(block) && !/^(?:[-*+•]|\d{1,3}[.)])\s/.test(block)) ?? blocks[0] ?? "";
}

/** Where a role in its own git worktree works, or what became of that worktree once its lead's turn ended. */
export function worktreeLine(tree: TeamChild["worktree"]): string | null {
  if (!tree) return null;
  if (tree.state === "removed") return `Merged from ${tree.branch}; its worktree is removed`;
  if (tree.state === "kept") return `Worktree kept on ${tree.branch}${tree.reason ? `: ${tree.reason.replace(/\.$/, "")}` : ""}`;
  return `Works in its own worktree on ${tree.branch}`;
}

/** A finished round's report as the strip's marks show it: done, stopped, or failed. */
export function reportState(report: Pick<TeamReport, "outcome">): TeamChildState {
  if (report.outcome === "stopped") return "stopped";
  if (report.outcome === "failed" || report.outcome === "interrupted" || report.outcome === "blocked") return "failed";
  return "done";
}

function inputOf(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const firstLine = (value: unknown, max = 90): string | null => {
  if (typeof value !== "string") return null;
  const line = value.split("\n").map((row) => row.trim()).find(Boolean);
  if (!line) return null;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/**
 * A lead's hand-off (its team's run tools, hub-api roles/team-run.ts) as a plain line: "Handed to Builder ·
 * Retry wrapper", "Sent to Builder · Fix the 401", "Updated the team's plan". `roleOf` names a role's thread by its
 * id. Null for any other tool call.
 */
export function teamToolLine(name: string, args: string, output: string | null | undefined, roleOf: (id: string) => string | null): { label: string; detail: string | null; failed: boolean } | null {
  const tool = ensembleTool(name);
  if (tool !== "ensemble_delegate" && tool !== "ensemble_message_role" && tool !== "ensemble_team") return null;
  const input = inputOf(args);
  const answer = inputOf(output ?? "");
  const refused = typeof answer.error === "string" ? firstLine(answer.error, 140) : null;
  if (tool === "ensemble_delegate") {
    const named = typeof answer.role === "string" ? answer.role : typeof answer.id === "string" ? roleOf(answer.id) : null;
    const asked = typeof input.role === "string" ? input.role.trim() : "";
    const role = named ?? (asked ? asked.charAt(0).toUpperCase() + asked.slice(1) : "a role");
    if (refused) return { label: `Could not hand a step to ${role}`, detail: refused, failed: true };
    return { label: `Handed to ${role}`, detail: firstLine(input.title) ?? firstLine(input.task), failed: false };
  }
  if (tool === "ensemble_message_role") {
    const role = (typeof input.id === "string" ? roleOf(input.id) : null) ?? "a role";
    if (refused) return { label: `Could not send to ${role}`, detail: refused, failed: true };
    return { label: `Sent to ${role}`, detail: firstLine(input.message), failed: false };
  }
  const plan = Array.isArray(input.plan) ? input.plan : null;
  if (refused) return { label: "Could not read the team", detail: refused, failed: true };
  return plan ? { label: "Updated the team's plan", detail: `${plan.length} ${plan.length === 1 ? "step" : "steps"}`, failed: false } : { label: "Checked on the team", detail: null, failed: false };
}
