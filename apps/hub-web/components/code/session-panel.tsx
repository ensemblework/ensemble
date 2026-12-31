"use client";

/**
 * The right panel's Session view (docs/16 §1): what the agent did in the thread in view, as Orca shows a
 * worktree's work beside its chat (MIT, Copyright (c) 2026 Lovecast Inc.). The files it changed (each opens
 * its diff), the checks Ensemble ran again, pull requests, commits and branches, the tasks and records it
 * worked on, the skills it got, what done means, and one row per model call (each turn: agent, model,
 * time, tool calls, tokens) with its run.
 */
import { useQuery } from "@tanstack/react-query";
import { ENGINE_LABELS, isCodeEngine } from "@ensemble/shared-types";
import { BookOpen, Check, CircleAlert, CircleDashed, CircleHelp, ExternalLink, FolderKanban, GitBranch, GitCommitHorizontal, GitPullRequestArrow, ListChecks, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { AgentIcon } from "@/components/agent-icon";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Spinner, cx } from "@/components/ui";
import { api, type CodeTurn, type EnsembleSkill, type TurnCompletion } from "@/lib/api";
import { EnsembleSkillDialog, useEnsembleSkills } from "@/components/agent/skills-picker";
import { compactCount, elapsed, isLive, linkedTasks, projectContextLine, recordLinks, splitMentions, turnMs, type RecordLink } from "@/lib/code-agent";
import { meaningfulLabel } from "@/lib/ensemble-links";
import { useRecordLook } from "@/lib/link-records";
import { SKILL_LIST_KEY } from "@/components/skills/skill-data";
import { skillFolderHref } from "@/components/skills/skills-page";
import { FileIcon } from "./file-icon";
import { shortModel, type ThreadPlace } from "./agent-sessions";

type Changed = { path: string; added: number; removed: number; turns: number };

/** Every file the thread's turns changed, once each, with the lines of all its turns. Latest first. */
export function threadChanges(turns: readonly Pick<CodeTurn, "files">[]): Changed[] {
  const map = new Map<string, Changed>();
  for (const turn of [...turns].reverse()) {
    for (const file of turn.files ?? []) {
      const row = map.get(file.path) ?? { path: file.path, added: 0, removed: 0, turns: 0 };
      row.added += file.added || 0;
      row.removed += file.removed || 0;
      row.turns += 1;
      map.set(file.path, row);
    }
  }
  return [...map.values()];
}

/** Pull requests, commits and branches the thread's turns opened or reported, newest first, once each. */
export function threadResults(turns: readonly Pick<CodeTurn, "results" | "completion">[]): Array<{ kind: "pr" | "commit" | "branch"; url: string; sha?: string; merged?: boolean }> {
  const seen = new Set<string>();
  const rows: Array<{ kind: "pr" | "commit" | "branch"; url: string; sha?: string; merged?: boolean }> = [];
  for (const turn of [...turns].reverse()) {
    const pr = turn.completion?.pr;
    if (pr?.url && !seen.has(pr.url)) {
      seen.add(pr.url);
      rows.push({ kind: "pr", url: pr.url, merged: pr.state === "merged" });
    }
    for (const result of turn.results ?? []) {
      if (seen.has(result.url)) continue;
      seen.add(result.url);
      rows.push(result);
    }
  }
  return rows;
}

const VERDICT: Record<TurnCompletion["checks"]["runs"][number]["verdict"], { icon: typeof Check; tone: string; label: string }> = {
  pass: { icon: Check, tone: "text-ok", label: "Passed" },
  fail: { icon: X, tone: "text-danger", label: "Failed" },
  uncertain: { icon: CircleHelp, tone: "text-warn", label: "Uncertain" },
  not_run: { icon: CircleDashed, tone: "text-muted", label: "Not run" },
};

function agentLabel(turn: Pick<CodeTurn, "provider">): string {
  return turn.provider && isCodeEngine(turn.provider) ? ENGINE_LABELS[turn.provider] : turn.provider ?? "Agent";
}

export function SessionPanel({
  threadId,
  place,
  onOpenFile,
  review = null,
}: {
  threadId: string | null;
  place: ThreadPlace;
  /** Opens a file the thread changed: its diff in this window, or the window of its folder. */
  onOpenFile: (path: string) => void;
  /** The review's own state and actions, when this window is a run's review. */
  review?: ReactNode;
}) {
  const thread = useQuery({ queryKey: ["code-thread", threadId], queryFn: () => api.codeThread(threadId!), enabled: Boolean(threadId) });
  const turns = useMemo(() => (threadId ? (thread.data?.turns ?? []) : []), [threadId, thread.data]);
  const last = turns[turns.length - 1] ?? null;
  const live = last ? isLive(last.status) : false;
  const changes = useMemo(() => threadChanges(turns), [turns]);
  const results = useMemo(() => threadResults(turns), [turns]);
  const finished = [...turns].reverse().find((turn) => turn.completion);
  const checks = finished?.completion?.checks ?? null;
  const tasks = useMemo(() => linkedTasks(turns.map((turn) => turn.instructions ?? "")), [turns]);
  const records = useMemo(() => {
    const seen = new Set<string>();
    const rows: RecordLink[] = [];
    for (const turn of [...turns].reverse()) for (const record of recordLinks(turn.summary ?? "")) if (record.kind !== "task" && !seen.has(`${record.kind}:${record.id}`)) {
      seen.add(`${record.kind}:${record.id}`);
      rows.push(record);
    }
    return rows;
  }, [turns]);
  const skills = useMemo(() => [...new Set(turns.flatMap((turn) => turn.packet?.skills ?? []))], [turns]);
  // The owner's skills link to their page; Ensemble's own (`ensemble-…`) open what they say, read-only.
  const owned = useQuery({ queryKey: SKILL_LIST_KEY, queryFn: api.skillList, staleTime: 60_000, enabled: skills.some((name) => /^(?:owner|library)-/.test(name)) });
  const ensembleSkills = useEnsembleSkills(skills.some((name) => name.startsWith("ensemble-")));
  const [reading, setReading] = useState<EnsembleSkill | null>(null);
  const criteria = [...turns].reverse().find((turn) => turn.packet?.criteria?.length)?.packet?.criteria ?? [];
  // What the agent was last told of the thread's project: its open tasks, meetings, pages and files, and what was done lately.
  const project = [...turns].reverse().find((turn) => turn.packet?.project)?.packet?.project ?? null;
  const projectLine = project ? projectContextLine(project) : "";
  const reviewId = last ? (place.deviceId ? (last.deviceReviewId ?? null) : last.reviewId) : null;
  const reviewHref = reviewId ? `/code/review?${new URLSearchParams({ ...(place.deviceId ? { device: place.deviceId } : {}), review: reviewId, view: "editor" }).toString()}` : null;
  const worked = turns.reduce((sum, turn) => sum + turnMs(turn), 0);
  const tokens = turns.reduce((sum, turn) => sum + (turn.tokensIn || 0) + (turn.tokensOut || 0), 0);
  const tools = turns.reduce((sum, turn) => sum + (turn.toolCalls || 0), 0);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-4 text-[12.5px]" data-testid="session-panel">
      {review}
      {!threadId ? (
        <div className="code-panel-empty">
          <AgentIcon size={22} className="text-faint" aria-hidden />
          <p>What the agent does in this thread shows here: the files it changes, its checks, pull requests and every model call.</p>
        </div>
      ) : thread.isLoading ? (
        <div className="flex justify-center py-10"><Spinner size={14} /></div>
      ) : thread.error ? (
        <p className="px-3 py-2 text-muted">{(thread.error as Error).message}</p>
      ) : (
        <>
          <div className="code-session-summary">
            <div className="line-clamp-2 font-medium text-ink" title={thread.data?.thread.title}>{thread.data?.thread.title}</div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
              {last?.provider && isCodeEngine(last.provider) ? <ProviderLogo id={last.provider} size={12} /> : null}
              {last ? <span>{agentLabel(last)}{last.model ? ` · ${shortModel(last.model)}` : ""}</span> : null}
              <span className={cx(live && "text-accent")}>{live ? "Working" : last ? (last.status === "failed" ? "Failed" : last.status === "cancelled" ? "Stopped" : "Idle") : "No turns yet"}</span>
            </div>
            {turns.length ? (
              <dl className="code-session-stats">
                <div><dt>Turns</dt><dd>{turns.length}</dd></div>
                <div><dt>Worked</dt><dd>{elapsed(worked)}</dd></div>
                <div><dt>Tool calls</dt><dd>{compactCount(tools)}</dd></div>
                <div><dt>Tokens</dt><dd>{tokens ? compactCount(tokens) : "Not reported"}</dd></div>
              </dl>
            ) : null}
          </div>

          <Section title="Changes" count={changes.length} action={reviewHref && changes.length ? <Link href={reviewHref} className="code-panel-link">Review</Link> : null}>
            {changes.length ? (
              <ul data-testid="session-changes">
                {changes.map((file) => (
                  <li key={file.path}>
                    <button type="button" className="code-panel-row" onClick={() => onOpenFile(file.path)} title={`${file.path}: open its changes`}>
                      <FileIcon name={file.path} size={13} />
                      <span className="min-w-0 flex-1 truncate">
                        {file.path.split("/").pop()}
                        <span className="ml-1.5 text-faint">{file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ""}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums">
                        <span className="text-ok">+{compactCount(file.added)}</span> <span className="text-danger">−{compactCount(file.removed)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="code-panel-none">No file changes yet.</p>
            )}
          </Section>

          {checks && checks.state !== "none" ? (
            <Section title="Checks" count={checks.runs.length || checks.claimed}>
              <ul>
                {checks.runs.map((run, index) => {
                  const verdict = VERDICT[run.verdict];
                  const Icon = verdict.icon;
                  return (
                    <li key={`${run.name}:${index}`} className="code-panel-row is-static" title={`${verdict.label}${run.exitCode !== null ? ` · exit ${run.exitCode}` : ""}${run.reason ? `\n${run.reason}` : ""}`}>
                      <Icon size={13} className={cx("shrink-0", verdict.tone)} aria-label={verdict.label} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{run.name || run.command}</span>
                        {run.command ? <code className="block truncate font-mono text-[11px] text-faint">{run.command}</code> : null}
                      </span>
                    </li>
                  );
                })}
                {!checks.runs.length ? <li className="code-panel-none">{checks.claimed} reported without a command to run again.</li> : null}
              </ul>
            </Section>
          ) : null}

          {results.length ? (
            <Section title="Pull requests and commits" count={results.length}>
              <ul>
                {results.map((row) => {
                  const Icon = row.kind === "pr" ? GitPullRequestArrow : row.kind === "commit" ? GitCommitHorizontal : GitBranch;
                  const text = row.kind === "pr" ? `${row.merged ? "Merged" : "Pull request"} ${row.url.replace(/^https?:\/\/(?:www\.)?github\.com\//, "").replace("/pull/", " #")}` : row.kind === "commit" ? `Commit ${(row.sha ?? row.url.split("/").pop() ?? "").slice(0, 7)}` : `Branch ${row.url.split("/").pop()}`;
                  return (
                    <li key={row.url}>
                      <a href={row.url} target="_blank" rel="noreferrer" className="code-panel-row">
                        <Icon size={13} className={cx("shrink-0", row.kind === "pr" ? (row.merged ? "text-accent" : "text-ok") : "text-muted")} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{text}</span>
                        <ExternalLink size={11} className="shrink-0 text-faint" aria-hidden />
                      </a>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {tasks.length || records.length ? (
            <Section title="Linked work" count={tasks.length + records.length}>
              <ul>
                {tasks.map((task) => (
                  <li key={`task:${task.id}`}>
                    <Link href={`/tasks/${task.id}`} className="code-panel-row">
                      <ListChecks size={13} className="shrink-0 text-muted" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{task.label}</span>
                    </Link>
                  </li>
                ))}
                {records.map((record) => (
                  <li key={`${record.kind}:${record.id}`}>
                    <LinkedRecord record={record} />
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {project && projectLine ? (
            <Section title="Project context">
              <div className="code-panel-row is-static" data-testid="session-project-context" title="What the agent was told of the project with its last message. It asks Ensemble for more as it needs it.">
                <FolderKanban size={13} className="shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{project.name}</span>
                  <span className="block text-[11.5px] text-muted">{projectLine}</span>
                </span>
              </div>
            </Section>
          ) : null}

          {criteria.length ? (
            <Section title="Done when" count={criteria.length}>
              <ul>
                {criteria.map((row) => (
                  <li key={row.id} className="code-panel-row is-static">
                    <span className="shrink-0 font-mono text-[11px] text-faint">{row.id}</span>
                    <span className="min-w-0 flex-1">{row.text}</span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {skills.length ? (
            <Section title="Skills" count={skills.length}>
              <ul>
                {skills.map((skill) => {
                  const href = owned.data ? skillFolderHref(skill, owned.data.skills) : null;
                  const row = (
                    <>
                      <BookOpen size={13} className="shrink-0 text-muted" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{skill}</span>
                    </>
                  );
                  const own = !href && skill.startsWith("ensemble-") ? ensembleSkills.data?.skills.find((row) => `ensemble-${row.name}` === skill) : undefined;
                  return (
                    <li key={skill}>
                      {href ? <Link href={href} className="code-panel-row">{row}</Link> : own ? <button type="button" className="code-panel-row w-full text-left" onClick={() => setReading(own)} title="Read what it says">{row}</button> : <span className="code-panel-row is-static">{row}</span>}
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}
          <EnsembleSkillDialog skill={reading} onClose={() => setReading(null)} />

          <Section title="Model calls" count={turns.length}>
            <ol data-testid="session-calls">
              {[...turns].reverse().map((turn, index) => (
                <ModelCall key={turn.id} turn={turn} number={turns.length - index} />
              ))}
            </ol>
          </Section>
        </>
      )}
    </div>
  );
}

function ModelCall({ turn, number }: { turn: CodeTurn; number: number }) {
  const live = isLive(turn.status);
  const failed = turn.status === "failed" || turn.status === "blocked" || turn.status === "interrupted";
  const asked = turn.wake ? "Woken by the team" : (splitMentions(turn.instructions ?? "").text.split("\n")[0] ?? "");
  const body = (
    <>
      <span className="code-call-number">{number}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          {turn.provider && isCodeEngine(turn.provider) ? <ProviderLogo id={turn.provider} size={11} /> : null}
          <span className="truncate font-medium text-ink">{shortModel(turn.model) || agentLabel(turn)}</span>
          {live ? <span className="shrink-0 text-[11px] font-normal text-accent">Working</span> : failed ? <CircleAlert size={11} className="shrink-0 text-danger" aria-label="Failed" /> : null}
        </span>
        <span className="block truncate text-faint">{asked}</span>
        <span className="block text-[11px] tabular-nums text-muted">
          {elapsed(turnMs(turn))} · {turn.toolCalls} tool {turn.toolCalls === 1 ? "call" : "calls"}
          {turn.tokensIn || turn.tokensOut ? ` · ${compactCount(turn.tokensIn)} in, ${compactCount(turn.tokensOut)} out` : ""}
        </span>
      </span>
    </>
  );
  return (
    <li>
      {turn.runId ? (
        <Link href={`/runs?run=${encodeURIComponent(turn.runId)}`} className="code-panel-row items-start" title="Open the run's trace">
          {body}
        </Link>
      ) : (
        <div className="code-panel-row is-static items-start">{body}</div>
      )}
    </li>
  );
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="code-panel-section" aria-label={title}>
      <h3 className="code-panel-section-title">
        <span className="flex-1">{title}</span>
        {count ? <span className="tabular-nums text-faint">{count}</span> : null}
        {action}
      </h3>
      {children}
    </section>
  );
}

/** A record the thread's replies link to: its title (looked up when a reply had only its address), never its id. */
function LinkedRecord({ record }: { record: RecordLink }) {
  const look = useRecordLook(record.kind, record.id);
  const named = meaningfulLabel(record.label, record.href, [record.kind]) ? record.label : null;
  if (look.state === "missing") {
    return (
      <span className="code-panel-row is-static text-muted" title="Not in this space. It may be in Trash, in another space, or not shared with you.">
        <span className="code-panel-kind">{record.kind}</span>
        <span className="min-w-0 flex-1 truncate">{named ? `${named} · Unavailable` : "Unavailable"}</span>
      </span>
    );
  }
  const title = named ?? look.title ?? (look.state === "loading" ? "Loading…" : RECORD_NAME[record.kind]);
  return (
    <Link href={record.href} prefetch={false} className="code-panel-row" title={look.title ?? undefined}>
      <span className="code-panel-kind">{record.kind}</span>
      <span className={cx("min-w-0 flex-1 truncate", look.state === "loading" && !named && "text-faint")}>{title}</span>
    </Link>
  );
}

const RECORD_NAME: Record<RecordLink["kind"], string> = { file: "File", page: "Page", task: "Task", diagram: "Diagram", plot: "Plot", project: "Project", meeting: "Meeting notes", dataset: "Data file" };
