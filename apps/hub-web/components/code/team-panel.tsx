"use client";

/**
 * The right panel's Team (docs/16 §9 Work as a team), for a thread that leads a team: who leads, the round and
 * how many roles; the plan as the lead last kept it (`ensemble_team {plan}`); and each role's report, newest first,
 * with what it found ranked Critical, Important, Minor, its place in the code opening in the editor.
 */
import { useQuery } from "@tanstack/react-query";
import { ENGINE_LABELS, isCodeEngine } from "@ensemble/shared-types";
import { Check, ChevronRight, GitBranch } from "lucide-react";
import { useMemo, useState } from "react";
import { AgentIcon } from "@/components/agent-icon";
import type { PickerAgent } from "@/components/agent/agent-picker";
import { useRoleAgents } from "@/components/agent/role-agents";
import { useRoles } from "@/components/agent/team-picker";
import { MarkdownText } from "@/components/markdown-text";
import { SeverityTag, Spinner, cx } from "@/components/ui";
import { api, type TeamChild, type TeamFinding, type TeamPlanStep, type TeamReport } from "@/lib/api";
import { relativeIn, shortAgo } from "@/lib/code-agent";
import { findingCounts, findingPlace, rankFindings, reportLead, reportState, teamRound, teamWorking, worktreeLine } from "@/lib/code-team";
import { plural } from "@/lib/format";
import { teamMembers, type RoleRecord } from "@/lib/roles";
import { Section } from "./session-panel";
import { ChildRunsOn, TeamMark } from "./team-strip";

/** A thread's team for the panel's strip: whether it leads one, and how many of its roles need the person. */
export function useThreadTeam(threadId: string | null) {
  const thread = useQuery({ queryKey: ["code-thread", threadId], queryFn: () => api.codeThread(threadId!), enabled: Boolean(threadId) });
  const data = threadId ? thread.data : undefined;
  const children = data?.children ?? [];
  return { loaded: Boolean(data), led: Boolean(data?.wakes) || children.length > 0, needsYou: children.filter((child) => child.needsYou).length };
}

/** A report this long opens folded to its first lines. */
const LONG_REPORT = 480;

export function TeamSessionPanel({
  threadId,
  folder,
  onOpenThread,
  onOpenFile,
}: {
  threadId: string | null;
  /** The thread's folder: a finding's file in it opens in the editor. */
  folder: string | null;
  onOpenThread: (id: string) => void;
  /** Opens a file of the folder at a line; null where files do not open. */
  onOpenFile: ((path: string, line?: number) => void) | null;
}) {
  const thread = useQuery({ queryKey: ["code-thread", threadId], queryFn: () => api.codeThread(threadId!), enabled: Boolean(threadId) });
  const roles = useRoles().data?.roles ?? null;
  const agents = useRoleAgents();
  const data = threadId ? thread.data : undefined;
  const children = data?.children ?? [];
  const reports = data?.reports ?? [];
  const plan = data?.plan ?? null;
  const round = teamRound(data?.wakes, teamWorking(children));
  const lead = useMemo(() => {
    const role = roles?.find((row) => row.leads && data?.thread.team?.roleIds.includes(row.id));
    if (role) return role.name;
    const provider = [...(data?.turns ?? [])].reverse().find((turn) => turn.provider)?.provider;
    return provider && isCodeEngine(provider) ? ENGINE_LABELS[provider] : "Its agent";
  }, [roles, data]);
  const roleCount = roles && data?.thread.team ? teamMembers(data.thread.team, roles).length : new Set(children.map((child) => child.role.id)).size;
  const childOf = new Map(children.map((child) => [child.id, child]));

  if (!threadId) return null;
  if (thread.isLoading) return <div className="flex justify-center py-10"><Spinner size={14} /></div>;
  if (thread.error) return <p className="px-3 py-2 text-[12.5px] text-muted">{(thread.error as Error).message}</p>;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-4 text-[12.5px]" data-testid="team-panel">
      <div className="code-session-summary">
        <div className="font-medium text-ink">Team</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-muted">
          <AgentIcon size={12} className="shrink-0" aria-hidden />
          <span>{lead} leads</span>
          {round ? <><span className="text-faint" aria-hidden>·</span><span>Round {round.round} of {round.max}</span></> : null}
          {roleCount ? <><span className="text-faint" aria-hidden>·</span><span>{plural(roleCount, "role")}</span></> : null}
        </div>
      </div>

      {plan?.length ? (
        <Section title="Plan" action={<span className="font-normal text-faint">as the lead last wrote it</span>}>
          <ol data-testid="team-plan">
            {plan.map((step, index) => <PlanRow key={`${index}:${step.title}`} step={step} number={index + 1} />)}
          </ol>
        </Section>
      ) : null}

      <Section title="Reports" count={reports.length}>
        {reports.length ? (
          <ul data-testid="team-reports">
            {reports.map((report) => (
              <li key={report.jobId}>
                <ReportRow report={report} child={childOf.get(report.childId) ?? null} latest={reports.find((row) => row.childId === report.childId) === report} agents={agents} roles={roles ?? []} folder={folder} onOpenThread={onOpenThread} onOpenFile={onOpenFile} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="code-panel-none">{children.length ? "No role has reported yet." : "The lead has not handed a step to a role yet."}</p>
        )}
      </Section>
    </div>
  );
}

const STEP_LABEL: Record<TeamPlanStep["status"], string> = { done: "Done", doing: "Now", todo: "To do" };

function PlanRow({ step, number }: { step: TeamPlanStep; number: number }) {
  return (
    <li className="code-panel-row is-static items-start">
      <span className="team-step" data-status={step.status} aria-hidden>
        {step.status === "done" ? <Check size={11} strokeWidth={2.5} /> : number}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx("block", step.status === "todo" ? "text-muted" : "text-ink")}>
          {step.title}
          <span className="sr-only">, {STEP_LABEL[step.status]}</span>
        </span>
        {step.roles.length ? <span className="block text-[11.5px] text-faint">{step.roles.join(" · ")}</span> : null}
      </span>
    </li>
  );
}

function ReportRow({
  report,
  child,
  latest,
  agents,
  roles,
  folder,
  onOpenThread,
  onOpenFile,
}: {
  report: TeamReport;
  child: TeamChild | null;
  /** The role's newest report: while its thread waits for the person, it says so. */
  latest: boolean;
  agents: PickerAgent[];
  roles: readonly RoleRecord[];
  folder: string | null;
  onOpenThread: (id: string) => void;
  onOpenFile: ((path: string, line?: number) => void) | null;
}) {
  const [open, setOpen] = useState(false);
  const [whole, setWhole] = useState(false);
  const needsYou = latest && Boolean(child?.needsYou);
  const counts = findingCounts(report.findings);
  const findings = useMemo(() => rankFindings(report.findings), [report.findings]);
  // With findings listed above it, the report opens on what it says before them; otherwise a long one opens folded.
  const lead = findings.length ? reportLead(report.text) : report.text;
  const more = findings.length ? lead !== report.text.trim() : report.text.length > LONG_REPORT;
  const tree = latest ? worktreeLine(child?.worktree ?? null) : null;
  return (
    <div className="team-report" data-testid="team-report">
      <button type="button" className="team-report-top" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={12} className="team-report-chev" aria-hidden />
        <TeamMark state={needsYou ? "needs_you" : reportState(report)} motion={false} size={13} />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium text-ink">{report.role}</span> <span className="text-faint">· Round {report.round}</span>
        </span>
        {counts.critical || counts.important ? (
          <span className="flex shrink-0 items-center gap-1">
            {counts.critical ? <SeverityTag severity="critical" count={counts.critical} /> : null}
            {counts.important ? <SeverityTag severity="important" count={counts.important} /> : null}
          </span>
        ) : needsYou ? (
          <span className="shrink-0 text-[11.5px] text-warn">Needs you</span>
        ) : (
          <span className="shrink-0 text-[11.5px] tabular-nums text-faint" title={new Date(report.at).toLocaleString()}>{shortAgo(report.at)}</span>
        )}
      </button>
      {open ? (
        <div className="team-report-body">
          <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-faint">
            <ChildRunsOn child={{ role: child?.role ?? { id: "", name: report.role }, agent: report.agent, model: report.model }} roles={roles} agents={agents} />
          </div>
          {tree ? (
            <div className="mt-0.5 flex min-w-0 items-start gap-1.5 text-[11.5px] text-faint" data-testid="team-report-worktree">
              <GitBranch size={11} className="mt-[3px] shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{tree}</span>
            </div>
          ) : null}
          {findings.length ? (
            <ul className="team-findings" aria-label="Findings">
              {findings.map((finding, index) => (
                <li key={index} className="team-finding">
                  <SeverityTag severity={finding.severity} />
                  <span className="min-w-0 text-ink [overflow-wrap:anywhere]">{finding.text}</span>
                  <FindingPlace finding={finding} folder={folder} onOpenFile={onOpenFile} />
                </li>
              ))}
            </ul>
          ) : null}
          <div className={cx("team-report-text", more && !whole && !findings.length && "is-folded")}>
            <MarkdownText text={whole || !findings.length ? report.text : lead} className="space-y-1.5 text-[12.5px] leading-[1.55] text-muted" />
          </div>
          <div className="mt-1.5 flex items-center gap-3">
            {more ? (
              <button type="button" className="text-[11.5px] text-muted hover:text-ink" aria-expanded={whole} onClick={() => setWhole(!whole)}>
                {whole ? "Show less" : "Show the whole report"}
              </button>
            ) : null}
            <button type="button" className="code-panel-link" onClick={() => onOpenThread(report.childId)}>
              Open its thread
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** A finding's file and line: a link into the editor when the file is in the thread's folder, else its words. */
function FindingPlace({ finding, folder, onOpenFile }: { finding: TeamFinding; folder: string | null; onOpenFile: ((path: string, line?: number) => void) | null }) {
  const place = findingPlace(finding);
  if (!place) return null;
  const path = finding.file && folder && onOpenFile ? relativeIn(folder, finding.file) : null;
  if (!path || !onOpenFile) return <span className="team-finding-place">{place}</span>;
  return (
    <button type="button" className="team-finding-place is-link" title={`Open ${path}${finding.line ? ` at line ${finding.line}` : ""}`} onClick={() => onOpenFile(path, finding.line)}>
      {place}
    </button>
  );
}
