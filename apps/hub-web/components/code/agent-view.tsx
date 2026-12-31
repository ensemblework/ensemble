"use client";

/**
 * The Code tab's agentic view (docs/16 §9): a thread with the person's own coding agent, in a folder on
 * one of their computers, or in no folder (a new folder in that computer's Ensemble workspace) for work
 * that needs no repository. Each message is a chat run (`POST /api/agent/assign` with `chat` and
 * `surface: "code"`) that continues the agent's own session, so every run rule and the run's review
 * apply. The thread shows each turn's work live (thinking, commands with their output, edits, Ensemble's
 * tools, the raw log), its questions and permission requests answered in place, the reply with cards for
 * the Ensemble records it made, the files it changed (which open in the editor's review), and what to do
 * with the reply without a model: copy it, keep it on a page, a task, meeting notes or a deliverable.
 * While a turn works, a new message steers it or stops it and goes next.
 *
 * The timeline's shape (a collapsible work log per turn, tool rows by kind, the turn's changed files
 * with their line counts) follows T3 Code's thread and Cursor's agent (https://github.com/pingdotgg/t3code,
 * MIT License, Copyright (c) 2026 T3 Tools Inc.); the message box, its code quotes and the place row
 * under it follow Orca's (https://github.com/stablyai/orca, MIT License, Copyright (c) 2026 Lovecast Inc.),
 * drawn with Ensemble's own components.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CLOUD_OFFERS, ENGINE_LABELS, computerStartsCloudTurns, isCloudAgent, isCodeEngine, type CodeEngine, type PageMention, type TeamChoice, type ThreadSkills } from "@ensemble/shared-types";
import { cloudFix, cloudJobTone, cloudSetupNeed, cloudStarters } from "@/lib/cloud-runs";
import { CloudRunLine } from "@/components/agent/cloud-run";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Cloud,
  Copy,
  CornerDownRight,
  MessageCircleQuestion,
  FilePen,
  Folder,
  GitBranch,
  GitFork,
  Hand,
  Laptop,
  NotebookPen,
  Search,
  Square,
  SquareTerminal,
  UsersRound,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AgentIcon, EnsembleIcon } from "@/components/agent-icon";
import { AgentActivityMark } from "../motion/agent-activity-mark";
import { AgentPicker, TuningPicker, agentOptions, modelOf, type AgentChoice } from "@/components/agent/agent-picker";
import { TeamPicker, useTeamRoles } from "@/components/agent/team-picker";
import { ToolsPicker } from "@/components/agent/tools-picker";
import { SkillsPicker } from "@/components/agent/skills-picker";
import { ChatText } from "@/components/chat-text";
import { copyText } from "@/components/context-menu/builders";
import { openContextMenu } from "@/components/context-menu/menu-store";
import { MarkdownText } from "@/components/markdown-text";
import { taskStatusLabel } from "@/components/ensemble-link";
import { meaningfulLabel } from "@/lib/ensemble-links";
import { useRecordLook } from "@/lib/link-records";
import { kindIcon } from "@/components/mentions/mention-icons";
import { LoadError } from "@/components/load-error";
import { MentionTextarea } from "@/components/mentions/mention-field";
import { MentionPopover, useMentionMenu } from "@/components/mentions/mention-menu";
import { useToast } from "@/components/toast";
import { InfoTip, Popover, Spinner, Tag, cx } from "@/components/ui";
import { api, readableApiError, type AgentDecisionRecord, type AssignInput, type CodeThread, type CodeThreadPlace, type CodeTurn, type TeamAsk } from "@/lib/api";
import { desktopShell } from "@/lib/desktop-param";
import { useAutoGrow } from "@/lib/auto-grow";
import {
  codeGreeting,
  commandOf,
  compactCount,
  editLines,
  elapsed,
  folderName,
  inputLines,
  isLive,
  linkedTasks,
  liveReply,
  recordLinks,
  sameFolder,
  splitMentions,
  thought,
  threadTitle,
  toolLine,
  toolOutput,
  turnMs,
  withMentions,
  workRows,
  type RecordLink,
  type WorkRow,
} from "@/lib/code-agent";
import { deviceDecisionView } from "@/lib/device-copy";
import { AskTimerLine } from "@/components/needs-me/ask-timer";
import { computerAgent, engineAssign, engineModel, roleChoiceProblem } from "@/lib/engine-models";
import { usePersistentState } from "@/lib/prefs";
import { addQuote, composeMessage, quoteLines, QUOTE_MAX, type AgentQuote } from "@/lib/code-quote";
import { defaultProfile, profileAgent, quickProfile } from "@/lib/run-profiles";
import { TEAM_OFF, isChildThread, leadChoice, sameTeam, teamLead, teamToSend } from "@/lib/roles";
import { traceEntries } from "@/lib/run-trace";
import { askLabel, teamPoll, teamRound, teamToolLine, teamWorking } from "@/lib/code-team";
import { KeepPicker, refreshThreads, turnMenu, useCodeThreads, useSeenThreads } from "./agent-actions";
import { useCodeProjects, type ThreadPlace } from "./agent-sessions";
import { ProjectPicker, type ProjectChoice } from "./project-picker";
import { BranchMenu } from "./branch-menu";
import { FileIcon } from "./file-icon";

import { FolderPicker } from "./folder-picker";
import { useLinkNavigate } from "./quick-open";
import { SessionStart, TurnStates } from "./turn-states";
import { ThreadRail } from "./thread-rail";
import { TeamStrip } from "./team-strip";

type Mode = "ask" | "review" | "unattended";

const MODES: Array<{ id: Mode; title: string; text: string; icon: LucideIcon | typeof AgentIcon }> = [
  { id: "ask", title: "Ask", text: "Asks before commands and edits. Reading goes ahead.", icon: MessageCircleQuestion },
  { id: "review", title: "Review only", text: "Works freely in its folder. Asks you decisions.", icon: Hand },
  { id: "unattended", title: "Run unattended", text: "Never waits for you. Keys, system files and Ensemble's code stay off limits.", icon: AgentIcon },
];

const FOLDER_SUGGESTIONS = ["Explain how this repository is organised", "Find a failing test and fix it", "Write a page about what changed today"];
const NO_FOLDER_SUGGESTIONS = ["Make a page that plans next week", "Draw a diagram of how our services talk", "Plot last month's tasks by status"];

const MAX_MESSAGE = 8000;
const POLL_MS = 1500;
/** How often an open thread says it is open, so what its agent asks waits in it first (hub-api lib/code-watch.ts). */
const WATCH_MS = 15_000;

export type { AgentQuote };

/** A computer a new thread may run on. */
export type PlaceChoice = { deviceId: string | null; name: string; online: boolean };
/** A folder a new thread may work in, on one computer. */
export type FolderChoice = { deviceId: string | null; path: string; name: string; branch: string | null };

/** The seconds a live turn has run, ticking while it runs. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * While the thread is on screen it says so every few seconds: what its agent asks meanwhile is in Needs me at
 * once, and its alert waits here 1 minute. Hidden or closed, it says so once, and an ask still held alerts shortly
 * unless the person is on the Agents tab (hub-api workspace/ask-timers.ts).
 */
function useThreadWatch(threadId: string | null, visible: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!threadId || !visible) return;
    const say = (open: boolean) => void api.watchCodeThread(threadId, open).catch(() => undefined);
    const beat = () => {
      if (document.visibilityState === "visible") say(true);
    };
    beat();
    const timer = window.setInterval(beat, WATCH_MS);
    const onVisibility = () => (document.visibilityState === "visible" ? say(true) : say(false));
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      say(false);
      void client.invalidateQueries({ queryKey: ["decisions"] });
    };
  }, [threadId, visible, client]);
}

/** "This computer" reads as "this computer" inside a sentence; a computer's own name stays as it is. */
const inSentence = (place: string) => (/^This /.test(place) ? place.toLowerCase() : place);
/** A model as its agent names it ("copilot::gpt-6.1-terra" is gpt-6.1-terra); empty for the agent's default. */
const modelName = (model: string | null | undefined) => {
  const name = model?.trim().split("::").pop()?.trim() ?? "";
  return name === "default" ? "" : name;
};

const samePlace = (a: ThreadPlace, b: ThreadPlace) => (a.deviceId ?? null) === (b.deviceId ?? null) && (a.folder ?? null) === (b.folder ?? null);

export type AgentViewProps = {
  sidebarOwnsMotion?: boolean;
  /** The thread shown, or null for a new one. */
  threadId: string | null;
  onThread: (id: string | null) => void;
  /** Where a new thread works: the IDE's folder, or what was picked on Code's home. */
  draft: ThreadPlace;
  onDraft: ((place: ThreadPlace) => void) | null;
  /** A new thread's project where the folder is fixed (a folder's window); else `onDraft` takes it. */
  onProject?: ((project: { id: string; name: string } | null) => void) | null;
  /** Computers a new thread may run on (the IDE: its own). */
  places: PlaceChoice[];
  /** Folders a new thread may work in, per computer (the IDE: its own). */
  folders: FolderChoice[];
  /** The computers are still being read: no "pair a computer" yet. */
  placesLoading?: boolean;
  viewOnly: boolean;
  /** Opens a file of a thread's folder in the editor. */
  onOpenFile: (place: ThreadPlace, path: string) => void;
  /** The thread is on screen (not a hidden tab): it answers its own requests. */
  visible?: boolean;
  /** The files a turn at work is editing now, relative to the thread's folder (the editor follows them). */
  onEditing?: (paths: string[]) => void;
  /** Code from a file for the message box; with `ask`, sent at once. A new nonce each time. */
  quote?: { quote: AgentQuote; ask?: string; nonce: number } | null;
};

export function AgentView({ threadId, onThread, draft, onDraft, onProject = null, places, folders, placesLoading = false, viewOnly, onOpenFile, visible = true, sidebarOwnsMotion = false, onEditing, quote = null }: AgentViewProps) {
  const client = useQueryClient();
  const toast = useToast();
  const navigate = useLinkNavigate();
  const list = useCodeThreads();
  const listed = list.data?.threads?.find((row) => row.id === threadId) ?? null;
  const thread = useQuery({
    queryKey: ["code-thread", threadId],
    queryFn: () => api.codeThread(threadId!),
    enabled: Boolean(threadId),
    // Live turns are read often; a role at work less so, for its latest step, and a team that only waits (queued, or
    // asking you) seldom, in a tab on screen. Server events (components/live.tsx) bring changes sooner still.
    refetchInterval: (query) => (query.state.data?.turns.some((turn) => isLive(turn.status)) ? POLL_MS : !visible ? false : teamPoll(query.state.data?.children)),
  });
  useThreadWatch(viewOnly ? null : threadId, visible);
  const turns = useMemo(() => (threadId ? (thread.data?.turns ?? []) : []), [threadId, thread.data]);
  const live = turns.find((turn) => isLive(turn.status)) ?? null;
  const last = turns[turns.length - 1] ?? null;
  // A finished turn on screen is read: the thread's dot in the list goes from green to gray.
  const { markSeen } = useSeenThreads();
  useEffect(() => {
    if (threadId && visible && last && !isLive(last.status) && document.visibilityState === "visible") markSeen(threadId, last.id);
  }, [threadId, visible, last?.id, last?.status]);
  const place: ThreadPlace = threadId ? (thread.data?.thread.place ?? listed?.place ?? draft) : draft;
  const placeInfo: CodeThreadPlace = threadId ? (thread.data?.thread.place ?? listed?.place ?? { ...draft, deviceName: null, workdir: null }) : { ...draft, deviceName: null, workdir: null };
  const computer = places.find((row) => (row.deviceId ?? null) === (place.deviceId ?? null)) ?? null;
  const tasks = useMemo(() => linkedTasks(turns.map((turn) => turn.instructions ?? "")), [turns]);
  const [sending, setSending] = useState<{ text: string; steer: boolean } | null>(null);
  const [inject, setInject] = useState<{ text: string; mentions: PageMention[]; nonce: number } | null>(null);
  // The turn the next message forks from: it goes to a new thread, in a new session with a handoff record.
  const [forking, setForking] = useState<{ threadId: string; jobId: string } | null>(null);
  const forkFrom = forking && forking.threadId === threadId ? forking.jobId : null;
  // A deleted thread's tab closes with it.
  const asks = useMemo(() => (threadId ? (thread.data?.asks ?? []) : []), [threadId, thread.data]);
  // A thread that leads a team (docs/16 §9): its roles' threads, their reports and the round; a role's own thread has its lead.
  const team = useMemo(() => (threadId ? (thread.data?.children ?? []) : []), [threadId, thread.data]);
  // Its roles' asks, answered here as in their own threads (docs/16 §9).
  const teamAsks = useMemo(() => (threadId ? (thread.data?.teamAsks ?? []) : []), [threadId, thread.data]);
  const asksHere = useMemo(() => teamAsks.map((ask) => ask.thread.id), [teamAsks]);
  const teamAtWork = teamWorking(team);
  const round = useMemo(() => teamRound(thread.data?.wakes, teamAtWork), [thread.data?.wakes, teamAtWork]);
  const lead = threadId ? (thread.data?.thread.parent ?? null) : null;
  const forkedFrom = threadId && !lead ? (thread.data?.thread.forkedFrom ?? null) : null;
  const roleNames = useMemo(() => new Map(team.map((row) => [row.id, row.role.name])), [team]);

  // A finished turn changed the folder: the sessions list, source control and open files read it again.
  const lastStatus = last?.status;
  useEffect(() => {
    if (!lastStatus || isLive(lastStatus)) return;
    refreshThreads(client);
    for (const key of [["scm"], ["code-versions"], ["code-source"], ["code-progress"]]) void client.invalidateQueries({ queryKey: key });
  }, [lastStatus, client]);

  const scroller = useRef<HTMLDivElement>(null);
  const pinnedToEnd = useRef(true);
  const [contentTick, setContentTick] = useState(0);
  const contentKey = `${turns.length}:${last?.status}:${last?.toolCalls}:${last?.progress}:${sending?.text ?? ""}:${asks.length}:${teamAsks.length}:${contentTick}`;
  useEffect(() => {
    const box = scroller.current;
    if (box && pinnedToEnd.current) box.scrollTop = box.scrollHeight;
  }, [contentKey, threadId]);

  const title = threadId ? (thread.data?.thread.title ?? listed?.title ?? "Thread") : "New thread";
  const go = navigate.go;
  const stop = async () => {
    if (!live) return;
    await api.stopJob(live.id).catch((error: Error) => toast(error.message, { tone: "error" }));
    refreshThreads(client, threadId);
  };

  /** Sends one message: a new turn, a steer of the turn at work, a turn after stopping it, or a fork's first turn. */
  const send = async (shown: string, input: Omit<AssignInput, "taskId">, how: "send" | "steer" | "replace"): Promise<boolean> => {
    setSending({ text: shown, steer: how === "steer" });
    pinnedToEnd.current = true;
    let made: string | null = null;
    try {
      if (threadId && forkFrom) {
        const forked = await api.forkCodeThread(threadId, { jobId: forkFrom, turn: input });
        setForking(null);
        refreshThreads(client);
        onThread(forked.thread.id);
        return true;
      }
      let id = threadId;
      if (!id) {
        const created = await api.createCodeThread({ folder: place.folder, ...(place.deviceId ? { deviceId: place.deviceId } : {}), ...(place.project ? { projectId: place.project.id } : {}), title: threadTitle(shown), message: shown });
        id = made = created.thread.id;
        client.setQueryData<{ threads: CodeThread[] }>(["code-threads"], (old) => ({ threads: [created.thread, ...(old?.threads ?? [])] }));
        if (place.project) void client.invalidateQueries({ queryKey: ["code-projects"] });
      }
      const working = id === threadId ? live : null;
      if (how === "steer" && working) {
        await api.steerCodeThread(id, { jobId: working.id, turn: input });
      } else {
        // The turn stops for the new message; a team it leads keeps working, as with a steer.
        if (how === "replace" && working) await api.stopJob(working.id, { team: false });
        const previous = id === threadId ? last?.id : undefined;
        await api.assign({ ...input, taskId: id, ...(previous ? { continueFromJobId: previous } : {}) });
      }
      if (made) onThread(made);
      await client.invalidateQueries({ queryKey: ["code-thread", id] });
      refreshThreads(client);
      return true;
    } catch (error) {
      // A thread whose first message could not start is not kept.
      if (made) await api.deleteTask(made).catch(() => undefined);
      refreshThreads(client);
      toast((error as Error).message, { tone: "error" });
      return false;
    } finally {
      setSending(null);
    }
  };

  // The files the turn at work is editing, for the editor to follow (and say so).
  const editingRef = useRef(onEditing);
  editingRef.current = onEditing;
  const [editing, setEditing] = useState<string[]>([]);
  const editingKey = editing.join("\n");
  useEffect(() => {
    editingRef.current?.(editingKey ? editingKey.split("\n") : []);
  }, [editingKey]);
  useEffect(() => () => editingRef.current?.([]), []);

  /** The strip's Needs you: the role's ask in this thread, brought into view and focused; its own thread when it has none here. */
  const toAsk = (childId: string) => {
    const card = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-team-ask]") ?? [])].find((node) => node.dataset.teamAsk === childId);
    if (!card) return onThread(childId);
    pinnedToEnd.current = false;
    card.scrollIntoView?.({ block: "center", behavior: document.documentElement.dataset.reduceMotion === "true" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    card.focus({ preventScroll: true });
  };

  // The history rail: each message's words, a steer marked.
  const railMessages = useMemo(() => turns.filter((turn) => !turn.wake).map((turn) => ({ id: turn.id, text: splitMentions(turn.instructions ?? "").text, steer: Boolean(turn.steer) })), [turns]);
  // A thread with nothing in it yet starts as a new chat does: the box in the middle, under a question.
  const empty = !turns.length && !sending && !(threadId && thread.isLoading) && !thread.error;
  return (
    <div className={cx("agent-view flex min-h-0 min-w-0 flex-1 flex-col", empty && "is-empty")} data-testid="agent-view">
      <div className="agent-scroll-area" data-rail={railMessages.length > 1 || undefined}>
      <div
        ref={scroller}
        className="agent-scroll min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
          const box = event.currentTarget;
          pinnedToEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 96;
        }}
      >
        <div className="agent-timeline mx-auto flex w-full max-w-[860px] flex-col gap-6 px-4 pb-6 pt-5 sm:px-6">
          {thread.error ? (
            <LoadError error={thread.error} what="this thread" onRetry={() => void thread.refetch()} retrying={thread.isFetching} compact />
          ) : null}
          {lead ? (
            <p className="agent-lead-line" data-testid="agent-lead-line">
              <UsersRound size={12} className="shrink-0" aria-hidden />
              <span className="shrink-0">Working for the lead:</span>
              <button type="button" className="min-w-0 truncate text-accent hover:underline" onClick={() => onThread(lead.id)} title={`Open ${lead.title}`}>
                {lead.title}
              </button>
            </p>
          ) : null}
          {forkedFrom ? (
            <p className="agent-lead-line" data-testid="agent-fork-line">
              <GitFork size={12} className="shrink-0" aria-hidden />
              <span className="shrink-0">Forked from:</span>
              <button type="button" className="min-w-0 truncate text-accent hover:underline" onClick={() => onThread(forkedFrom.id)} title={`Open ${forkedFrom.title}`}>
                {forkedFrom.title}
              </button>
            </p>
          ) : null}
          {!turns.length && !sending ? (
            threadId && thread.isLoading ? (
              <div className="flex justify-center py-16"><Spinner size={16} /></div>
            ) : (
              <EmptyThread />
            )
          ) : null}
          {turns.map((turn, index) => (
            <Turn
              key={turn.id}
              turn={turn}
              showMotion={visible && !sidebarOwnsMotion}
              threadId={threadId!}
              title={title}
              place={place}
              computerName={computer?.name ?? turn.deviceName ?? placeInfo.deviceName ?? "this computer"}
              computerOnline={turn.deviceId ? (turn.deviceOnline ?? computer?.online ?? true) : true}
              tasks={tasks}
              viewOnly={viewOnly}
              asks={asks.filter((row) => row.detail.jobId === turn.id || row.sessionId === turn.id)}
              onOpenFile={(path) => onOpenFile(place, path)}
              go={go}
              onQuote={(text) => setInject({ text: `${text.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`, mentions: [], nonce: Date.now() })}
              onAgain={(text, mentions) => setInject({ text, mentions, nonce: Date.now() })}
              suggestions={index === turns.length - 1 && !isLive(turn.status) && !viewOnly ? followUps(turn, tasks) : []}
              onSuggest={(text, mentions) => setInject({ text, mentions, nonce: Date.now() })}
              onStop={() => void stop()}
              onGrow={() => setContentTick((tick) => tick + 1)}
              onEditing={isLive(turn.status) ? setEditing : null}
              onFork={viewOnly || isLive(turn.status) || turn.status === "queued" ? null : () => setForking({ threadId: threadId!, jobId: turn.id })}
              roleOf={(id) => roleNames.get(id) ?? null}
            />
          ))}
          {sending ? <UserMessage text={sending.text} mentions={[]} steer={sending.steer} pending /> : null}
          {threadId && teamAsks.length ? <TeamAsks asks={teamAsks} threadId={threadId} viewOnly={viewOnly} onOpen={(id) => onThread(id)} /> : null}
        </div>
      </div>
      <ThreadRail messages={railMessages} scroller={scroller} />
      </div>
      {navigate.link}
      <Composer
        threadId={threadId}
        showThreadComputer={Boolean(threadId) && (place.deviceId ?? null) !== (draft.deviceId ?? null)}
        threadToolsOff={threadId ? (thread.data?.thread.toolsOff ?? null) : null}
        threadSkills={threadId && thread.data ? (thread.data.thread.skills ?? null) : undefined}
        threadTeam={threadId ? (thread.data?.thread.team ?? null) : null}
        threadNew={!threadId || Boolean(thread.data && !thread.data.turns.length)}
        threadChild={Boolean(threadId) && (isChildThread(thread.data?.thread) || isChildThread(listed))}
        place={place}
        placeInfo={placeInfo}
        draftable={!threadId && Boolean(onDraft || onProject)}
        onDraft={onDraft}
        onProject={threadId ? null : onProject}
        places={places}
        folders={folders}
        placesLoading={placesLoading}
        viewOnly={viewOnly}
        live={live}
        sending={sending !== null}
        inject={inject}
        suggestions={!turns.length && !threadId ? (place.folder ? FOLDER_SUGGESTIONS : NO_FOLDER_SUGGESTIONS) : null}
        lastAgent={last?.provider ?? null}
        lastModel={last?.model ?? null}
        forking={Boolean(forkFrom)}
        onCancelFork={() => setForking(null)}
        quote={quote}
        project={threadId ? (listed?.project ?? null) : (place.project ?? null)}
        teamAtWork={teamAtWork && !live && !viewOnly}
        above={
          // A team works only in the person's own space: a space shared with them shows none.
          threadId && teamAtWork && !viewOnly ? (
            <TeamStrip threadId={threadId} team={team} reports={thread.data?.reports ?? []} round={round} motion={visible} onOpen={(id) => onThread(id)} onNeeds={toAsk} asksHere={asksHere} />
          ) : null
        }
        onSend={send}
        onStop={stop}
      />
    </div>
  );
}

/** What the person may want next, as messages they can send (the agent does the work). */
function followUps(turn: CodeTurn, tasks: Array<{ id: string; label: string }>): Array<{ text: string; mentions: PageMention[] }> {
  if (turn.status !== "succeeded") return [];
  const rows: Array<{ text: string; mentions: PageMention[] }> = [];
  for (const task of tasks.slice(0, 2)) {
    const mention: PageMention = { kind: "task", id: task.id, label: task.label };
    rows.push({ text: `Write what changed on @task:${task.label} and move it on its board`, mentions: [mention] });
  }
  if (turn.files?.length) rows.push({ text: "Run the tests and fix what fails", mentions: [] });
  if (!tasks.length) rows.push({ text: "Make a task on my board for what is left to do", mentions: [] });
  return rows.slice(0, 3);
}

/** A new thread: a short line about the work with the person's first name, over the message box. */
function EmptyThread() {
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 60_000 });
  return (
    <div className="agent-empty" data-testid="agent-empty">
      <AgentIcon size={24} className="agent-empty-mark" aria-hidden />
      <h2>{codeGreeting(shell.data?.user?.name)}</h2>
    </div>
  );
}

const UserMessage = memo(function UserMessage({ text, mentions, pending = false, steer = false }: { text: string; mentions: PageMention[]; pending?: boolean; steer?: boolean }) {
  return (
    <div className="flex flex-col items-end gap-1" data-testid="agent-user-message">
      {steer ? (
        <span className="flex items-center gap-1 text-[11.5px] text-muted">
          <CornerDownRight size={11} aria-hidden /> Steered while it worked
        </span>
      ) : null}
      <div className={cx("agent-user max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 text-[13.5px]", pending && "opacity-70", steer && "agent-user-steer")}>
        <ChatText text={text} mentions={mentions} />
      </div>
    </div>
  );
});

function Turn({
  turn,
  showMotion,
  threadId,
  title,
  place,
  computerName,
  computerOnline,
  tasks,
  viewOnly,
  asks,
  onOpenFile,
  go,
  onQuote,
  onAgain,
  suggestions,
  onSuggest,
  onStop,
  onGrow,
  onEditing,
  onFork,
  roleOf,
}: {
  turn: CodeTurn;
  showMotion: boolean;
  threadId: string;
  title: string;
  place: ThreadPlace;
  computerName: string;
  computerOnline: boolean;
  tasks: Array<{ id: string; label: string }>;
  viewOnly: boolean;
  asks: AgentDecisionRecord[];
  onOpenFile: (path: string) => void;
  go: (href: string) => void;
  onQuote: (text: string) => void;
  onAgain: (text: string, mentions: PageMention[]) => void;
  suggestions: Array<{ text: string; mentions: PageMention[] }>;
  onSuggest: (text: string, mentions: PageMention[]) => void;
  onStop: () => void;
  onGrow: () => void;
  onEditing: ((paths: string[]) => void) | null;
  onFork: (() => void) | null;
  /** A role's thread of this thread's team, by its id: the lead's hand-offs name it. */
  roleOf: (id: string) => string | null;
}) {
  const live = isLive(turn.status);
  const [open, setOpen] = useState<boolean | null>(null);
  // A turn in an agent's cloud has no steps here: its log is what its computer read from the cloud.
  const expanded = open ?? (live && !turn.cloudAgent);
  const [tab, setTab] = useState<"steps" | "log">(turn.cloudAgent ? "log" : "steps");
  // A live turn's steps are read even folded: its reply streams from them.
  const run = useQuery({
    queryKey: ["run", turn.runId],
    queryFn: () => api.run(turn.runId!),
    enabled: Boolean(turn.runId) && (expanded || live),
    refetchInterval: live ? POLL_MS : false,
    staleTime: live ? 0 : Number.POSITIVE_INFINITY,
  });
  const now = useNow(live);
  const entries = useMemo(() => (run.data ? traceEntries(run.data.run.steps, run.data.run.startedAt, run.data.run.endedAt, now) : []), [run.data, now]);
  const reply = live ? liveReply(entries) : (turn.summary ?? "");
  const rows = useMemo(() => workRows(entries, place.folder ?? "", reply), [entries, place.folder, reply]);
  const asked = useMemo(() => splitMentions(turn.instructions ?? ""), [turn.instructions]);
  const records = useMemo(() => recordLinks(reply), [reply]);
  const took = elapsed(turnMs(turn, now));
  const failed = turn.status === "failed" || turn.status === "blocked" || turn.status === "interrupted";
  const reviewId = place.deviceId ? (turn.deviceReviewId ?? null) : turn.reviewId;
  const reviewHref = (path?: string) => (reviewId ? `/code/review?${new URLSearchParams({ ...(place.deviceId ? { device: place.deviceId } : {}), review: reviewId, ...(path ? { file: path } : {}), view: "editor" }).toString()}` : null);
  const finished = !live && Boolean(reply.trim());
  const offline = turn.status === "queued" && Boolean(turn.deviceId) && !computerOnline;
  const thinking = live && turn.status === "running" && !turn.cloudAgent && !rows.some((row) => row.type === "tool" && row.running);
  const lastRow = rows[rows.length - 1];

  // The editor follows the files this turn edits while it works.
  const editingKey = live ? [...new Set(rows.flatMap((row) => (row.type === "tool" && row.kind === "edit" && row.path ? [row.path] : [])))].join("\n") : "";
  useEffect(() => {
    onEditing?.(editingKey ? editingKey.split("\n") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingKey]);
  // New work keeps the thread scrolled to its end, where the person reads it.
  useEffect(() => {
    if (live) onGrow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length, reply.length, live]);

  // A turn in the agent's own cloud (docs/43) says where it is there, and goes on while its computer is off.
  const cloudTone = turn.cloudAgent ? cloudJobTone(turn) : null;
  const status = cloudTone && (live || turn.status === "queued")
    ? cloudTone.label
    : offline
    ? `Waiting for ${computerName}`
    : turn.status === "queued"
      ? turn.deviceId
        ? `Waiting for ${inSentence(computerName)} to start it`
        : turn.waitingFor || "Waiting to start"
      : turn.status === "claimed"
        ? `Starting on ${inSentence(computerName)}`
        : turn.status === "waiting_approval"
          ? "Waiting for you"
          : turn.status === "stopping"
            ? "Stopping"
            : live
              ? turn.progress || "Working"
              : `Worked for ${took}${turn.toolCalls ? ` · ${turn.toolCalls} tool ${turn.toolCalls === 1 ? "call" : "calls"}` : ""}`;
  return (
    <article
      className="flex flex-col gap-3"
      data-testid="agent-turn"
      data-turn-id={turn.id}
      aria-busy={live}
      onContextMenu={(event) =>
        openContextMenu(event, () =>
          turnMenu({
            reply: finished ? reply : "",
            message: asked.text,
            threadId,
            jobId: turn.id,
            title,
            tasks,
            runId: turn.runId ?? null,
            reviewHref: turn.files?.length ? reviewHref() : null,
            quote: () => onQuote(reply),
            again: live || turn.wake ? null : () => onAgain(asked.text, asked.mentions),
            fork: onFork,
            viewOnly,
            go,
          }),
        )
      }
    >
      <SessionStart turn={turn} />
      {turn.wake ? (
        <p className="agent-wake" data-testid="agent-wake">
          <UsersRound size={12} className="shrink-0" aria-hidden />
          <span>Woken by the team</span>
          <InfoTip label="About this turn" text="Your team's roles finished their steps. Ensemble started this turn of the lead with each role's report and the findings counted; Team in the right panel shows the reports." />
        </p>
      ) : (
        <UserMessage text={asked.text} mentions={asked.mentions} steer={turn.steer} />
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1">
          <button type="button" className="agent-work-toggle" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
            <ChevronRight size={13} className={cx("shrink-0 transition-transform", expanded && "rotate-90")} aria-hidden />
            <AgentActivityMark kind={!showMotion || turn.status !== "running" || (!computerOnline && !turn.cloudAgent) || asks.length ? null : "weave"} />
            <span className="min-w-0 truncate">{status}</span>
            {live && turn.status !== "queued" ? <span className="shrink-0 tabular-nums text-faint">· {took}</span> : null}
          </button>
          {expanded && (turn.runId || turn.deviceId) ? (
            <div className="agent-work-tabs" role="tablist" aria-label="Show">
              {(["steps", "log"] as const).map((id) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                  {id === "steps" ? "Steps" : "Log"}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {offline ? (
          <div className="agent-offline" role="status" data-testid="agent-offline">
            <WifiOff size={14} className="mt-0.5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-ink">{computerName} is offline</div>
              <div className="text-[12.5px] text-muted">
                Your message starts when Ensemble runs there again.{" "}
                <InfoTip label="How to bring it back" text="Ensemble is not running on that computer, or it is asleep or off. Open the Ensemble app there, or run `ensemble runner start` in a terminal on it. The message waits and starts on its own." />
              </div>
            </div>
            {!viewOnly ? (
              <button type="button" className="btn-ghost h-7 px-2 text-[12px]" onClick={onStop}>Cancel</button>
            ) : null}
          </div>
        ) : null}
        {turn.cloud ? (
          <div className="pl-6" data-testid="agent-turn-cloud">
            <CloudRunLine job={turn} compact />
          </div>
        ) : null}
        {expanded && tab === "log" ? <TurnLog turn={turn} live={live} /> : null}
        {expanded && tab === "steps" && !offline ? (
          <div className="agent-work" data-testid="agent-work">
            {run.isLoading && turn.runId ? <div className="py-1 pl-6"><Spinner size={12} /></div> : null}
            {!rows.length && !run.isLoading && !live ? <p className="pl-6 text-[12px] text-faint">No tool calls.</p> : null}
            {rows.map((row) => <WorkLine key={row.id} row={row} onOpenFile={onOpenFile} roleOf={roleOf} />)}
            {thinking && lastRow?.type !== "thinking" && turn.status === "running" ? (
              <div className="agent-work-row">
                <span className="agent-work-gutter" aria-hidden />
                <span>{reply ? "Writing" : "Thinking"}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {asks.map((decision) => (
        <AskCard key={decision.id} decision={decision} threadId={threadId} viewOnly={viewOnly} />
      ))}
      {reply ? (
        <div className="agent-reply text-[13.5px]" data-testid="agent-reply">
          <MarkdownText text={reply} linkCards={false} streaming={live} />
        </div>
      ) : null}
      {records.length && !live ? <RecordCards records={records} /> : null}
      {failed ? (
        <div className="agent-alert" role="alert">
          <CircleAlert size={14} className="mt-0.5 shrink-0 text-danger" />
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{readableApiError(turn.error || "The agent stopped before it finished.")}</span>
        </div>
      ) : null}
      {turn.status === "cancelled" ? <p className="text-[12.5px] text-muted">{turn.steeredBy ? "Stopped for your update below." : "Stopped."}</p> : null}
      {turn.files?.length ? <TurnFiles files={turn.files} href={reviewHref} /> : null}
      {!live && turn.completion ? <TurnStates completion={turn.completion} /> : null}
      {finished ? <ReplyActions turn={turn} threadId={threadId} title={title} reply={reply} tasks={tasks} viewOnly={viewOnly} /> : null}
      {suggestions.length ? (
        <div className="flex flex-wrap gap-1.5" data-testid="agent-followups">
          {suggestions.map((row) => (
            <button key={row.text} type="button" className="agent-suggestion" onClick={() => onSuggest(row.text, row.mentions)} title="Put this in the message box">
              <CornerDownRight size={11} className="mr-1 inline-block text-accent" aria-hidden />
              {row.text.replace(/@task:/g, "")}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

/** The run's own log, as the computer wrote it, following its end while the turn works. */
function TurnLog({ turn, live }: { turn: CodeTurn; live: boolean }) {
  const device = Boolean(turn.deviceId);
  const logs = useQuery({
    queryKey: ["job-logs", turn.id],
    queryFn: async () => (device ? (await api.jobLogs(turn.id)).chunks.map((chunk) => chunk.text).join("") : ((await api.job(turn.id)).log ?? "")),
    refetchInterval: live ? 2000 : false,
  });
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const node = box.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs.data]);
  return (
    <pre ref={box} className="agent-term agent-log" data-testid="agent-log">
      {logs.isLoading ? "" : logs.data?.trim() ? logs.data : live ? "Nothing logged yet." : "Nothing was logged."}
    </pre>
  );
}


/** One row of a turn's work: a thought, something the agent said on the way, or a tool call. */
function WorkLine({ row, onOpenFile, roleOf }: { row: WorkRow; onOpenFile: (path: string) => void; roleOf: (id: string) => string | null }) {
  const [open, setOpen] = useState(false);
  if (row.type === "thinking") return <ThoughtRow text={row.text} />;
  // A lead's hand-off to a role of its team is a plain line: who got the step, and what it is.
  const handoff = row.type === "tool" ? teamToolLine(row.name, row.args, row.output, roleOf) : null;
  if (handoff) {
    return (
      <div className={cx("agent-work-row", handoff.failed && "text-danger")} data-kind="team">
        <span className="agent-work-gutter">
          <UsersRound size={13} className={handoff.failed ? "text-danger" : "text-muted"} aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0">{handoff.label}</span>
          {handoff.detail ? <span className="min-w-0 truncate text-faint" title={handoff.detail}>· {handoff.detail}</span> : null}
        </span>
      </div>
    );
  }
  if (row.type === "message") {
    return (
      <div className="agent-work-row items-start">
        <span className="agent-work-gutter" aria-hidden />
        <div className="min-w-0 flex-1 text-[12.5px] text-muted"><MarkdownText text={row.text} /></div>
      </div>
    );
  }
  const line = toolLine(row.name, row.args, row.summary);
  const command = commandOf(row.args);
  const out = row.output ? toolOutput(row.output) : { text: "", exitCode: null };
  const failed = row.ok === false || (out.exitCode !== null && out.exitCode !== 0);
  const Icon: LucideIcon | typeof EnsembleIcon | null = command || row.kind === "command" ? SquareTerminal : row.kind === "edit" ? FilePen : line.ensemble || row.kind === "ensemble" || row.kind === "apps" ? EnsembleIcon : null;
  const detail = command ? null : line.detail && line.detail !== row.path ? line.detail : null;
  const canOpen = Boolean(command || out.text || (row.args && row.args !== "{}"));
  return (
    <div className="flex flex-col" data-kind={line.ensemble ? "ensemble" : command ? "command" : row.kind}>
      <div className={cx("agent-work-row", failed && "text-danger")}>
        <span className="agent-work-gutter">
          {Icon ? <Icon size={13} className={cx(failed ? "text-danger" : line.ensemble ? "text-accent" : "text-faint")} aria-hidden /> : null}
        </span>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => canOpen && setOpen(!open)} aria-expanded={canOpen ? open : undefined} title={command?.command ?? line.label}>
          <span className="shrink-0">{line.label}</span>
          {command ? <code className="agent-cmd min-w-0 truncate">{command.command}</code> : null}
          {detail ? <span className="min-w-0 truncate text-faint">{detail}</span> : null}
        </button>
        {row.path ? (
          <button type="button" className="agent-file-chip" onClick={() => onOpenFile(row.path!)} title={`Open ${row.path} in the editor`}>
            <FileIcon name={row.path} size={12} /> <span className="truncate">{row.path.split("/").pop()}</span>
          </button>
        ) : null}
        {out.exitCode !== null && out.exitCode !== 0 ? <span className="agent-exit">exit {out.exitCode}</span> : null}
        {row.ms != null ? <span className="shrink-0 tabular-nums text-faint">{elapsed(row.ms)}</span> : null}
      </div>
      {open ? <ToolDetail row={row} command={command?.command ?? null} output={out} /> : null}
    </div>
  );
}

/** A thought as its title; the rest opens under it. */
function ThoughtRow({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const { title, body } = thought(text);
  return (
    <div className="flex flex-col">
      <div className="agent-work-row">
        <span className="agent-work-gutter" aria-hidden />
        <button type="button" className="min-w-0 flex-1 truncate text-left text-faint" onClick={() => body && setOpen(!open)} aria-expanded={body ? open : undefined}>
          <span>{title || "Thinking"}</span>
        </button>
      </div>
      {open && body ? (
        <div className="agent-thought-body">
          <MarkdownText text={body} />
        </div>
      ) : null}
    </div>
  );
}

/** A tool call opened: a command as a terminal, an edit as its lines, anything else as its input and answer. */
function ToolDetail({ row, command, output }: { row: Extract<WorkRow, { type: "tool" }>; command: string | null; output: { text: string; exitCode: number | null } }) {
  if (command) {
    return (
      <pre className="agent-term" data-testid="agent-term">
        <span className="agent-term-prompt">$ </span>
        {command}
        {output.text ? `\n${output.text}` : ""}
        {output.exitCode !== null && output.exitCode !== 0 ? <span className="agent-term-exit">{`\nexit code ${output.exitCode}`}</span> : null}
      </pre>
    );
  }
  const lines = row.kind === "edit" ? editLines(row.args) : null;
  if (lines?.length) {
    return (
      <pre className="agent-term agent-diff">
        {lines.map((line, index) => (
          <span key={index} className={cx("block", line.sign === "+" ? "agent-diff-add" : line.sign === "-" ? "agent-diff-del" : line.sign === "@" ? "text-faint" : undefined)}>
            {line.sign === "@" ? line.text : `${line.sign} ${line.text}`}
          </span>
        ))}
      </pre>
    );
  }
  const input = inputLines(row.args);
  return (
    <div className="agent-tool-detail">
      {input.length ? (
        <dl className="agent-tool-input">
          {input.map(([key, value]) => (
            <div key={key} className="contents">
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {output.text ? <pre className="agent-term">{output.text}</pre> : null}
    </div>
  );
}

const RECORD_KIND: Record<RecordLink["kind"], string> = { file: "File", page: "Page", task: "Task", diagram: "Diagram", plot: "Plot", project: "Project", meeting: "Meeting notes", dataset: "Dataset" };

/** The Ensemble records a reply links to, as cards that open them in this window. */
function RecordCards({ records }: { records: RecordLink[] }) {
  return (
    <div className="agent-records" data-testid="agent-records">
      {records.map((record) => (
        <RecordCard key={`${record.kind}:${record.id}`} record={record} />
      ))}
    </div>
  );
}

/** One record's card: its title (looked up when the reply only had its address), a task's status, or that it is gone. */
function RecordCard({ record }: { record: RecordLink }) {
  const look = useRecordLook(record.kind, record.id);
  const named = meaningfulLabel(record.label, record.href, [record.kind, RECORD_KIND[record.kind]]) ? record.label : null;
  const title = named ?? look.title ?? RECORD_KIND[record.kind];
  const name = look.title ?? named;
  const extension = record.kind === "file" && name ? /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase() : null;
  // The same icon for a kind as its chip in text and its @ mention.
  const Icon = kindIcon(record.kind, name ?? "");
  const status = record.kind === "task" && look.state === "found" ? taskStatusLabel(look.status) : null;
  const body = (
    <>
      <span className="agent-record-icon">
        <Icon size={15} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-medium text-ink">{title}</span>
        <span className="flex min-w-0 items-center gap-1 text-[11px] text-faint">
          <EnsembleIcon size={10} className="shrink-0" aria-hidden />
          <span className="truncate">{look.state === "missing" ? "Not in this space" : status ? `${RECORD_KIND[record.kind]} · ${status}` : `${RECORD_KIND[record.kind]} in Ensemble${extension ? ` · ${extension}` : ""}`}</span>
        </span>
      </span>
    </>
  );
  if (look.state === "missing") {
    return (
      <div className="agent-record" data-state="missing" title={`${title}: not in this space. It may be in Trash, in another space, or not shared with you.`}>
        {body}
      </div>
    );
  }
  return (
    <Link href={record.href} prefetch={false} className="agent-record" title={look.title && look.title !== title ? look.title : undefined}>
      {body}
      <ChevronRight size={13} className="shrink-0 text-faint" aria-hidden />
    </Link>
  );
}

/**
 * The roles' asks in their lead's thread (docs/16 §9), as Orca shows its workers' approvals in the coordinator's chat:
 * each answered here as in the role's own thread, the first answer anywhere counting.
 */
function TeamAsks({ asks, threadId, viewOnly, onOpen }: { asks: TeamAsk[]; threadId: string; viewOnly: boolean; onOpen: (id: string) => void }) {
  return (
    <section className="team-asks" aria-labelledby={`team-asks-${threadId}`} data-testid="team-asks">
      <h3 id={`team-asks-${threadId}`} className="team-asks-head">
        <UsersRound size={12} className="shrink-0" aria-hidden />
        <span className="font-medium text-ink">Your team asks</span>
        {asks.length > 1 ? <span className="text-faint">· {asks.length}</span> : null}
        <InfoTip label="About your team's asks" text="Your roles ask you here, as in their own threads, and an answer in either place counts once. They are in Needs me too from the moment they ask; while this thread is open, their alert waits a minute. The lead is told who waits, and never answers for you." />
      </h3>
      {asks.map((ask) => (
        <AskCard key={ask.id} decision={ask} threadId={threadId} viewOnly={viewOnly} asker={{ label: askLabel(ask.role.name, ask), role: ask.role.name, threadId: ask.thread.id, title: ask.thread.title, onOpen }} />
      ))}
    </section>
  );
}

/**
 * A question or permission request of the turn, answered here in one step: Allow, Allow for this run,
 * Don't allow, or an option of a question. A computer that keeps an answer to itself says so. `asker`: a role's
 * ask in its lead's thread, which names the role and opens the role's own thread.
 */
function AskCard({ decision, threadId, viewOnly, asker }: { decision: AgentDecisionRecord; threadId: string; viewOnly: boolean; asker?: { label: string; role: string; threadId: string; title: string; onOpen: (id: string) => void } }) {
  const client = useQueryClient();
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const question = decision.event === "question";
  const device = Boolean(decision.detail.deviceId);
  const view = device
    ? deviceDecisionView({ tier: decision.detail.tier, event: decision.event, options: decision.detail.options, deviceName: decision.detail.deviceName, confirm: decision.detail.confirm, allowCustom: decision.detail.allowCustom, recommended: decision.detail.recommended })
    : null;
  const decide = useMutation({
    mutationFn: (input: { decision: "allow" | "deny"; scope?: "once" | "session"; reason?: string }) =>
      // Pressing Allow here is the confirmation: a risky allow is not asked twice.
      api.decideAgent(decision.id, { decision: input.decision, scope: device ? "once" : (input.scope ?? "once"), reason: input.reason, confirmed: input.decision === "allow" && decision.detail.confirm ? true : undefined }),
    onMutate: () => {
      // It leaves the thread it was answered in and, for a role's ask, the other of its two threads.
      for (const id of asker ? [threadId, asker.threadId] : [threadId]) {
        client.setQueryData<Awaited<ReturnType<typeof api.codeThread>>>(["code-thread", id], (old) => (old ? { ...old, asks: (old.asks ?? []).filter((row) => row.id !== decision.id), teamAsks: old.teamAsks?.filter((row) => row.id !== decision.id) } : old));
      }
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
    onSettled: () => {
      // A role's ask shows in its own thread and its lead's: every open thread reads it again.
      void client.invalidateQueries({ queryKey: ["code-thread"] });
      void client.invalidateQueries({ queryKey: ["decisions"] });
    },
  });
  const busy = decide.isPending || viewOnly || decision.canAnswer === false;
  const options = question ? (decision.detail.options ?? []).filter(Boolean) : [];
  const custom = question && decision.detail.allowCustom !== false;
  const outside = decision.toolName === "outside" || decision.toolName === "outside-read";
  const push = decision.toolName === "git push";
  return (
    <div className="agent-ask" data-testid="agent-ask" role="group" aria-label={asker ? asker.label : question ? "The agent asks" : "The agent asks to"} data-team-ask={asker?.threadId} tabIndex={asker ? -1 : undefined}>
      {asker ? (
        <div className="agent-ask-who">
          <Hand size={12} className="shrink-0 text-warn" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-ink">{asker.label}</span>
            {asker.title ? <span className="text-faint"> · {asker.title}</span> : null}
          </span>
          <button type="button" className="agent-ask-open" onClick={() => asker.onOpen(asker.threadId)} aria-label={`Open ${asker.role}'s thread`}>
            <span className="max-sm:hidden">Open its thread</span> <ArrowUpRight size={12} aria-hidden />
          </button>
        </div>
      ) : null}
      <div className="flex items-start gap-2">
        <span className="agent-ask-mark" aria-hidden>{question ? "?" : "!"}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-ink">{decision.title}</div>
          <AskTimerLine decision={decision} className="mt-0.5 text-[11.5px] text-faint" />
          {!question && decision.detail.command ? <pre className="agent-term mt-1.5">{decision.detail.command}</pre> : null}
          {!question && decision.cwd ? <div className="mt-1 truncate font-mono text-[11.5px] text-faint">{decision.cwd}</div> : null}
        </div>
      </div>
      {view?.kind === "approve-on-computer" ? (
        <p className="mt-2 text-[12.5px] text-muted">{view.message} Turn on “Accept approvals from the web” there to answer here.</p>
      ) : question ? (
        <div className="mt-2 flex flex-col gap-1.5">
          {options.map((option, index) => (
            <button key={`${index}:${option}`} type="button" className="agent-ask-option" disabled={busy} onClick={() => decide.mutate({ decision: "allow", reason: option })}>
              <span className="w-4 shrink-0 font-mono text-[11px] text-faint">{String.fromCharCode(65 + index)}</span>
              <span className="min-w-0 flex-1 text-left">{option}</span>
              {decision.detail.recommended === option ? <Tag tone="purple">Recommended</Tag> : null}
            </button>
          ))}
          {custom ? (
            <div className="flex gap-1.5">
              <input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && typed.trim() && !busy && decide.mutate({ decision: "allow", reason: typed.trim() })}
                placeholder={options.length ? "Or type your own answer" : "Your answer"}
                aria-label="Your answer"
                className="field h-8 min-w-0 flex-1 text-[12.5px]"
              />
              <button type="button" className="btn-primary h-8" disabled={busy || !typed.trim()} onClick={() => decide.mutate({ decision: "allow", reason: typed.trim() })}>
                Answer
              </button>
            </div>
          ) : null}
          <button type="button" className="btn-ghost self-start text-[12px]" disabled={busy} onClick={() => decide.mutate({ decision: "deny" })}>
            Skip, let it decide
          </button>
        </div>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button type="button" className="btn-primary h-8" disabled={busy} onClick={() => decide.mutate({ decision: "allow", scope: outside ? "session" : "once" })}>
            <Check size={13} aria-hidden /> {outside ? "Allow for this run" : "Allow"}
          </button>
          {!device && !outside && !push ? (
            <button type="button" className="btn h-8" disabled={busy} onClick={() => decide.mutate({ decision: "allow", scope: "session" })}>
              <CheckCheck size={13} aria-hidden /> Allow for this run
            </button>
          ) : null}
          <button type="button" className="btn-ghost h-8" disabled={busy} onClick={() => decide.mutate({ decision: "deny", reason: typed.trim() || undefined })}>
            <X size={13} aria-hidden /> Don&apos;t allow
          </button>
          {decide.isPending ? <Spinner size={12} /> : null}
        </div>
      )}
    </div>
  );
}


/**
 * What to do with a finished reply without a model: copy it, keep it in Ensemble (a page, a task, meeting
 * notes or a deliverable, marked as the agent's with where it came from), add it to a task the thread
 * mentioned, mark that task done.
 */
function ReplyActions({ turn, threadId, title, reply, tasks, viewOnly }: { turn: CodeTurn; threadId: string; title: string; reply: string; tasks: Array<{ id: string; label: string }>; viewOnly: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const keepToTask = useMutation({
    mutationFn: (taskId: string) => api.keepCodeTurn(threadId, { jobId: turn.id, taskId }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["code-thread", threadId] }),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const markDone = useMutation({
    mutationFn: (task: { id: string; label: string }) => api.patchTask(task.id, { status: "done" }),
    onSuccess: (result, task) => {
      void client.invalidateQueries({ queryKey: ["tasks"] });
      toast(`${task.label} is done.`, {
        action: result.undoEntryId ? { label: "Undo", run: () => void api.undo(result.undoEntryId ?? undefined).then(() => client.invalidateQueries({ queryKey: ["tasks"] })) } : undefined,
      });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const kept = turn.saved ?? [];
  const keepMenu = (label: string, initial: "page" | "task" | "meeting" | "deliverable", Icon: LucideIcon, hint: string) => (
    <Popover
      width={332}
      maxHeight={460}
      trigger={(open, toggle) => (
        <button type="button" className="agent-chip" aria-haspopup="dialog" aria-expanded={open} onClick={toggle} title={hint}>
          <Icon size={12} aria-hidden /> {label} <ChevronDown size={11} aria-hidden />
        </button>
      )}
    >
      {(close) => <KeepPicker threadId={threadId} jobId={turn.id} title={title} tasks={tasks} initial={initial} onDone={close} />}
    </Popover>
  );
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="agent-reply-actions">
      <button
        type="button"
        className="agent-chip"
        onClick={() => {
          void copyText(reply).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
        title="Copy the reply"
      >
        {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />} {copied ? "Copied" : "Copy"}
      </button>
      {viewOnly ? null : (
        <>
          {keepMenu("Keep", "page", NotebookPen, "Keep this reply on a page, a task, meeting notes or a deliverable")}
        </>
      )}
      {!viewOnly
        ? tasks.slice(0, 2).map((task) => {
            const added = kept.some((row) => row.taskId === task.id);
            return (
              <span key={task.id} className="contents">
                {added ? null : (
                  <button type="button" className="agent-chip" disabled={keepToTask.isPending} onClick={() => keepToTask.mutate(task.id)} title={`Add the reply to the page of ${task.label}`}>
                    <NotebookPen size={12} aria-hidden /> <span className="max-w-[12rem] truncate">Add to {task.label}</span>
                  </button>
                )}
                <button type="button" className="agent-chip" disabled={markDone.isPending} onClick={() => markDone.mutate(task)} title={`Move ${task.label} to Done`}>
                  <CheckCheck size={12} aria-hidden /> <span className="max-w-[12rem] truncate">Mark {task.label} done</span>
                </button>
              </span>
            );
          })
        : null}
      {kept.map((row) => {
        const Icon = kindIcon(row.kind);
        return (
          <Link key={`${row.kind}:${row.id}`} href={row.href} className="agent-kept" title="Open where this reply was kept">
            <Icon size={11} aria-hidden /> <span className="max-w-[14rem] truncate">On {row.title}</span>
          </Link>
        );
      })}
    </div>
  );
}

function TurnFiles({ files, href }: { files: Array<{ path: string; added: number; removed: number }>; href: (path?: string) => string | null }) {
  const added = files.reduce((sum, row) => sum + (row.added || 0), 0);
  const removed = files.reduce((sum, row) => sum + (row.removed || 0), 0);
  const all = href();
  return (
    <div className="agent-files" data-testid="agent-files">
      <div className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
        <span className="font-medium">
          {files.length} {files.length === 1 ? "file" : "files"} changed
        </span>
        <DiffStat added={added} removed={removed} />
        <div className="flex-1" />
        {all ? (
          <Link href={all} className="btn h-7 px-2.5 text-[12px]" title="Accept or reject these changes in the editor">
            Review changes
          </Link>
        ) : null}
      </div>
      <ul className="border-t border-line py-1">
        {files.slice(0, 50).map((file) => {
          const to = href(file.path);
          const body = (
            <>
              <FileIcon name={file.path} size={13} />
              <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{file.path}</span>
              <DiffStat added={file.added} removed={file.removed} />
            </>
          );
          return (
            <li key={file.path}>
              {to ? (
                <Link href={to} className="flex items-center gap-2 px-3 py-1 hover:bg-hover">{body}</Link>
              ) : (
                <div className="flex items-center gap-2 px-3 py-1">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums" aria-label={`${added} added, ${removed} removed`}>
      <span className="text-ok" aria-hidden>+{compactCount(added)}</span>
      <span className="text-danger" aria-hidden>−{compactCount(removed)}</span>
    </span>
  );
}

/**
 * Where a thread works, in a strip over the message box as Codex's: its Ensemble project, the folder (or
 * none: a new folder in Ensemble's workspace) and the folder's branch. A new thread picks its project and,
 * on Code's home, its folder; a thread that has started keeps both. A project with no folder of its own
 * takes the first folder picked for it here. Show the thread's computer here if the sessions show another one.
 */
function PlaceBar({ place, placeInfo, showThreadComputer, project, editable, onDraft, onProject, places, folders, live, about }: { place: ThreadPlace; placeInfo: CodeThreadPlace; showThreadComputer: boolean; project: { id: string; name: string } | null; editable: boolean; onDraft: ((place: ThreadPlace) => void) | null; onProject: ((project: { id: string; name: string } | null) => void) | null; places: PlaceChoice[]; folders: FolderChoice[]; live: boolean; about: ReactNode }) {
  const client = useQueryClient();
  const toast = useToast();
  const codeProjects = useCodeProjects();
  const computer = places.find((row) => (row.deviceId ?? null) === (place.deviceId ?? null));
  const computerName = computer?.name ?? placeInfo.deviceName ?? (place.deviceId ? "Paired computer" : desktopShell() ? "This computer" : "This server");
  const here = folders.filter((row) => (row.deviceId ?? null) === (place.deviceId ?? null));
  const folder = place.folder ? (here.find((row) => sameFolder(row.path, place.folder)) ?? null) : null;
  const folderLabel = place.folder ? (folder?.name ?? folderName(place.folder)) : "No folder";
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const target = place.deviceId ? ({ kind: "device", deviceId: place.deviceId } as const) : ({ kind: "local" } as const);
  const canPickFolder = editable && Boolean(onDraft) && (computer?.online ?? true);
  const known = (id: string) => codeProjects.data?.projects?.find((row) => row.id === id) ?? null;
  const setProject = onProject ?? (onDraft ? (next: { id: string; name: string } | null) => {
    // A project's own folder on this computer comes with it, unless a folder is picked already.
    const row = next ? known(next.id) : null;
    const own = row?.folder && (row.deviceId ?? null) === (place.deviceId ?? null) ? row.folder : null;
    onDraft({ ...place, project: next, folder: place.folder ?? own });
  } : null);
  const canPickProject = editable && Boolean(setProject);
  const pickProject = async (choice: ProjectChoice | null) => {
    if (!setProject) return;
    if (!choice) return setProject(null);
    if ("id" in choice) return setProject({ id: choice.id, name: choice.name });
    setBusy(true);
    try {
      const { project: made } = await api.addCodeProject({ name: choice.name });
      void client.invalidateQueries({ queryKey: ["code-projects"] });
      void client.invalidateQueries({ queryKey: ["projects"] });
      setProject({ id: made.id, name: made.name });
    } catch (error) {
      toast((error as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const pickFolder = (path: string) => {
    onDraft?.({ ...place, folder: path });
    const row = project ? known(project.id) : null;
    if (project && row && !row.folder) {
      void api.setCodeProjectFolder(project.id, { folder: path, deviceId: place.deviceId ?? null }).then(() => client.invalidateQueries({ queryKey: ["code-projects"] })).catch(() => undefined);
    }
  };
  return (
    <div className="agent-context" data-testid="agent-placebar">
      {canPickProject ? (
        <Popover
          width={300}
          trigger={(open, toggle) => (
            <button type="button" className={cx("agent-chip", !project && "is-empty")} aria-haspopup="dialog" aria-expanded={open} onClick={toggle} title="The Ensemble project this thread is in: its brief goes to the agent" data-testid="agent-project">
              <Folder size={13} aria-hidden /> <span className="max-w-[12rem] truncate">{project?.name ?? "No project"}</span> <ChevronDown size={11} className="text-faint" aria-hidden />
            </button>
          )}
        >
          {(close) => (
            <ProjectPicker
              current={project?.id ?? null}
              none={project ? "No project" : null}
              busy={busy}
              onPick={(choice) => {
                close();
                void pickProject(choice);
              }}
            />
          )}
        </Popover>
      ) : project ? (
        <Link href={`/projects/${project.id}`} className="agent-chip" title={`In the ${project.name} project. Its brief goes to the agent with each message`} data-testid="agent-project">
          <Folder size={13} aria-hidden /> <span className="max-w-[12rem] truncate">{project.name}</span>
        </Link>
      ) : null}
      {showThreadComputer ? (
        <span className="agent-chip agent-chip-static" title={`This thread is on ${inSentence(computerName)}`}>
          <Laptop size={13} aria-hidden /> <span className="max-w-[14rem] truncate">Thread on {inSentence(computerName)}</span>
        </span>
      ) : null}
      {canPickFolder ? (
        <span className="agent-folder-choice inline-flex min-w-0 items-center">
          <button
            type="button"
            className={cx("agent-chip", !place.folder && "is-empty")}
            onClick={() => setPicking(true)}
            title={place.folder ?? "No folder: the agent gets a new folder in Ensemble's workspace. Pick one to work in your code"}
            data-testid="agent-folder"
          >
            <Folder size={13} aria-hidden /> <span className="max-w-[14rem] truncate">{folderLabel}</span> <ChevronDown size={11} className="text-faint" aria-hidden />
          </button>
          {place.folder ? (
            <button type="button" className="icon-btn h-6 w-6" aria-label="Work without a folder" title="Work without a folder" onClick={() => onDraft?.({ ...place, folder: null })}>
              <X size={12} />
            </button>
          ) : null}
          <FolderPicker
            open={picking}
            onClose={() => setPicking(false)}
            target={target}
            computerName={computerName}
            title={project ? `A folder for ${project.name}` : "Pick a folder for the agent"}
            action="Use folder"
            fallback={here.map((row) => ({ path: row.path, name: row.name }))}
            onPick={(picked) => {
              setPicking(false);
              pickFolder(picked.path);
            }}
          />
        </span>
      ) : (
        <span className="agent-chip agent-chip-static" title={place.folder ?? (editable && onDraft ? `${computerName} is offline: pick a folder when it is back` : "A new folder in Ensemble's workspace")} data-testid="agent-folder">
          <Folder size={13} aria-hidden /> <span className="max-w-[14rem] truncate">{folderLabel}</span>
        </span>
      )}
      {place.folder && (computer?.online ?? true) ? (
        <BranchMenu
          target={target}
          repo={place.folder}
          branch={folder?.branch ?? null}
          disabled={live ? "The agent is working in this folder. Switch branches when it is done." : null}
          trigger={(open, toggle, current) => (
            <button type="button" className="agent-chip" aria-haspopup="dialog" aria-expanded={open} onClick={toggle} title="The folder's branch: switch, or start a new one" data-testid="agent-branch">
              <GitBranch size={13} aria-hidden /> <span className="max-w-[10rem] truncate">{current ?? "Branch"}</span> <ChevronDown size={11} className="text-faint" aria-hidden />
            </button>
          )}
        />
      ) : null}
      <span className="flex-1" />
      {about}
    </div>
  );
}

function Composer({
  threadId,
  showThreadComputer,
  threadToolsOff,
  threadSkills,
  threadTeam,
  threadNew,
  threadChild,
  place,
  placeInfo,
  draftable,
  onDraft,
  onProject,
  places,
  folders,
  placesLoading,
  viewOnly,
  live,
  sending,
  inject,
  suggestions,
  lastAgent,
  lastModel,
  forking,
  onCancelFork,
  quote,
  project,
  teamAtWork,
  above,
  onSend,
  onStop,
}: {
  threadId: string | null;
  showThreadComputer: boolean;
  /** The thread's switched-off tools, as its latest turn ran (null for a new thread). */
  threadToolsOff: string[] | null;
  /** The thread's skills choice, as its latest turn ran (null: none); undefined for a new thread, which takes its profile's. */
  threadSkills: ThreadSkills | null | undefined;
  /** The thread's team, as its latest turn ran (null for a new thread, or one from before teams). */
  threadTeam: TeamChoice | null;
  /** No thread yet, or one with no turns: it starts from its project's team. */
  threadNew: boolean;
  /** A role's thread working for its lead: no team of its own. */
  threadChild: boolean;
  place: ThreadPlace;
  placeInfo: CodeThreadPlace;
  draftable: boolean;
  onDraft: ((place: ThreadPlace) => void) | null;
  onProject: ((project: { id: string; name: string } | null) => void) | null;
  places: PlaceChoice[];
  folders: FolderChoice[];
  placesLoading: boolean;
  viewOnly: boolean;
  live: CodeTurn | null;
  sending: boolean;
  inject: { text: string; mentions: PageMention[]; nonce: number } | null;
  suggestions: string[] | null;
  /** The agent of the thread's latest turn: another one starts a new session with a handoff record. */
  lastAgent: string | null;
  /** The model of the thread's latest turn, as its job keeps it. */
  lastModel: string | null;
  /** The next message starts a new thread from a turn (Fork from here). */
  forking: boolean;
  onCancelFork: () => void;
  quote: { quote: AgentQuote; ask?: string; nonce: number } | null;
  /** The thread's project, or a new thread's. */
  project: { id: string; name: string } | null;
  /** The lead waits while its team works: the message goes to the lead, and the team keeps on. */
  teamAtWork: boolean;
  /** Over the place strip: the team strip while the thread's team works. */
  above: ReactNode;
  onSend: (shown: string, input: Omit<AssignInput, "taskId">, how: "send" | "steer" | "replace") => Promise<boolean>;
  onStop: () => Promise<void>;
}) {
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, staleTime: 60_000 });
  const subscriptions = useQuery({ queryKey: ["subscriptions"], queryFn: api.subscriptions, staleTime: 30_000 });
  const deviceId = place.deviceId;
  // Every paired computer: a message in an agent's cloud starts from one that starts cloud runs (docs/43).
  const devices = useQuery({ queryKey: ["devices"], queryFn: api.devices, staleTime: 30_000 });
  const device = deviceId ? devices.data?.devices.find((row) => row.id === deviceId) ?? null : null;
  const computer = useMemo(() => subscriptions.data?.computers?.find((row) => (deviceId ? row.id === deviceId : row.local)) ?? null, [subscriptions.data, deviceId]);
  const agents = useMemo(() => agentOptions({ computer, capabilities: device?.capabilities, plans: true, keys: false }), [computer, device?.capabilities]);
  const profile = useMemo(() => {
    const data = settings.data?.settings;
    return data ? defaultProfile(data.runProfiles, data.defaultRunProfileId, quickProfile(data.orchestration)) : null;
  }, [settings.data]);
  const [saved, setSaved] = usePersistentState<AgentChoice | null>("ensemble.code.agent", null);
  const [savedMode, setSavedMode] = usePersistentState<Mode | null>("ensemble.code.agentMode", null);
  const fallback = useMemo<AgentChoice | null>(() => {
    const fromProfile = profile ? profileAgent(profile) : null;
    if (fromProfile && isCodeEngine(fromProfile.provider) && agents.some((row) => row.id === fromProfile.provider && row.ready)) return fromProfile;
    const ready = agents.find((row) => row.ready);
    return ready ? { provider: ready.id, model: "", effort: "default" } : null;
  }, [profile, agents]);
  // Tools: what was changed here, else the thread's own, else the run profile's (a new thread).
  const [toolsChoice, setToolsChoice] = useState<string[] | null>(null);
  // Skills: the same, with null for "as Ensemble picks them" and undefined for "not changed here".
  const [skillsChoice, setSkillsChoice] = useState<ThreadSkills | null | undefined>(undefined);
  const [teamChoice, setTeamChoice] = useState<TeamChoice | null>(null);
  /** The team was changed here and is not yet the project's default. */
  const teamChanged = useRef(false);
  /** An agent was picked here: it wins over the lead role's for this thread. */
  const [ownPick, setOwnPick] = useState(false);
  /** This thread's first message went on the lead role's agent, before its turn is read back. */
  const [leadSent, setLeadSent] = useState(false);
  const shownThread = useRef(threadId);
  useEffect(() => {
    // A different thread starts from its own choices; a new one that just started keeps what was picked.
    if (shownThread.current && shownThread.current !== threadId) {
      setToolsChoice(null);
      setSkillsChoice(undefined);
      setTeamChoice(null);
      teamChanged.current = false;
      setOwnPick(false);
      setLeadSent(false);
    }
    shownThread.current = threadId;
  }, [threadId]);
  const shownProject = useRef(project?.id ?? null);
  useEffect(() => {
    // A new thread moved to another project starts from that project's default team.
    if (!threadId && shownProject.current !== (project?.id ?? null)) {
      setTeamChoice(null);
      teamChanged.current = false;
    }
    shownProject.current = project?.id ?? null;
  }, [project?.id, threadId]);
  const toolsOff = toolsChoice ?? threadToolsOff ?? profile?.toolsOff ?? [];
  const skillsOn: ThreadSkills | null = skillsChoice !== undefined ? skillsChoice : threadSkills !== undefined ? threadSkills : (profile?.skills ?? null);
  // Team: what was changed here, else the thread's own, else its project's default for a thread with no turns
  // yet. A thread that has turns and none with a team (from before teams, its last turn in a cloud, or sent
  // before the roles loaded) stays off. A change here becomes the project's default for its new threads,
  // saved once: when the picker closes or the message goes (only then for a project not yet in the sidebar,
  // which its first thread puts there).
  const roleList = useTeamRoles(!viewOnly);
  const codeProjects = useCodeProjects();
  const projectTeam = project ? (codeProjects.data?.projects.find((row) => row.id === project.id)?.team ?? null) : null;
  const team = teamChoice ?? threadTeam ?? (threadNew ? projectTeam : null) ?? TEAM_OFF;
  // A new thread working as a team starts on its lead role's agent, model and thinking when that role names one
  // (docs/04 §8), shown in the picker, and a team thread whose latest turn ran on it goes on with it: the thread's
  // own choice, read from its turns, never saved as the person's pick that every thread reads. A pick here wins for
  // the thread, and turning the team off goes back to the person's.
  const leadRole = threadChild ? null : leadChoice(team, roleList);
  const ranOnLead = leadRole && lastAgent
    ? lastAgent === leadRole.provider && (!modelName(leadRole.model) || modelName(leadRole.model) === modelName(lastModel))
    : leadSent;
  const leadDefault = leadRole && (threadNew || ranOnLead) ? leadRole : null;
  const leading = Boolean(leadDefault) && !ownPick;
  const choice: AgentChoice | null = leading ? leadDefault : saved && isCodeEngine(saved.provider) ? saved : fallback;
  const pick = (next: AgentChoice | null) => {
    setSaved(next);
    setOwnPick(true);
  };
  const agent = choice ? agents.find((row) => row.id === choice.provider) ?? null : null;
  const pickerModel = choice ? modelOf(agents, choice) : null;
  const mode: Mode = savedMode ?? profile?.mode ?? "review";
  const ModeIcon = MODES.find((row) => row.id === mode)!.icon;
  // In the agent's own cloud, on the person's plan (docs/43): for Codex, Copilot, Cursor and Claude Code, the chip by the
  // agent picker, else the default run profile's choice. A fork's first message stays on the computer.
  const [savedCloud, setSavedCloud] = usePersistentState<boolean | null>("ensemble.code.agentCloud", null);
  const cloudEngine = choice && isCloudAgent(choice.provider) ? choice.provider : null;
  const cloudOffer = cloudEngine ? CLOUD_OFFERS[cloudEngine] : null;
  const cloudOn = Boolean(cloudEngine) && !forking && (savedCloud ?? (profile?.target === "cloud" && profile.engine === cloudEngine));
  const pairedDevices = devices.data?.devices ?? [];
  // An Agents-tab message needs a computer whose Ensemble starts one in a cloud (cloudRuns 2).
  const starters = cloudEngine ? cloudStarters(cloudEngine, pairedDevices.filter((row) => computerStartsCloudTurns(row.capabilities))) : [];
  const starter = starters.find((row) => row.id === deviceId) ?? starters.find((row) => row.state?.ready !== false && row.online) ?? starters[0] ?? null;
  // A cloud that needs a sign-in in Ensemble (a GitHub connection, a Cursor key): the link goes there.
  const starterFix = cloudEngine && starter?.state && !starter.state.ready ? cloudFix(cloudEngine) : null;
  const cloudBlocker = !cloudOn || !cloudOffer || !devices.data
    ? null
    : !starter
      ? (() => {
          const need = cloudSetupNeed(pairedDevices);
          return need.kind === "pair" ? `${cloudOffer.name} starts from one of your computers. Pair one first.` : `To start ${cloudOffer.name}, update Ensemble on ${need.computers}: run ensemble update there.`;
        })()
      : starter.state && !starter.state.ready
        ? `${starter.name} cannot start ${cloudOffer.name} yet: ${readableApiError(starter.state.problem ?? cloudOffer.needs).replace(/\.$/, "")}.`
        : !place.folder
          ? `${cloudOffer.name} clones the folder's GitHub repository: pick a folder above.`
          : (deviceId ?? null) !== starter.id
            ? `${cloudOffer.name} starts from ${starter.name}: pick a folder on ${starter.name}.`
            : null;
  const client = useQueryClient();
  const toast = useToast();
  const chooseTeam = (next: TeamChoice) => {
    setTeamChoice(next);
    teamChanged.current = true;
  };
  const keepTeamDefault = (sent = false) => {
    if (!teamChanged.current || !teamChoice || !project) return;
    if (!sent && !codeProjects.data?.projects.some((row) => row.id === project.id)) return;
    teamChanged.current = false;
    const next = teamToSend(teamChoice, roleList);
    if (sameTeam(next, projectTeam)) return;
    void api.setCodeProjectTeam(project.id, next).then(
      () => client.invalidateQueries({ queryKey: ["code-projects"] }),
      (error: Error) => toast(`New threads in ${project.name} keep their old team: ${error.message}`, { tone: "error" }),
    );
  };
  // Not in an agent's cloud or a role's own thread, and only once there are roles to choose (the Skills module's
  // Roles tab, in your own space).
  const teamShown = !viewOnly && !threadChild && roleList.length > 0;

  const [text, setText] = useState("");
  const [quotes, setQuotes] = useState<AgentQuote[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const menu = useMentionMenu({ value: text, onValue: setText, inputRef: box });
  useAutoGrow(box, text, 10);
  useEffect(() => {
    if (!inject) return;
    for (const mention of inject.mentions) menu.remember(mention);
    setText(inject.text);
    window.setTimeout(() => {
      box.current?.focus();
      box.current?.setSelectionRange(inject.text.length, inject.text.length);
    }, 0);
    // The menu's helpers change each render; a new nonce is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inject?.nonce]);

  const computerRow = places.find((row) => (row.deviceId ?? null) === (deviceId ?? null)) ?? null;
  const computerName = computerRow?.name ?? placeInfo.deviceName ?? "this computer";
  const online = computerRow ? computerRow.online : true;
  const where = inSentence(computerName);
  const leadName = teamLead(team, roleList)?.name ?? "The lead";
  const leadLabel = leadDefault ? (ENGINE_LABELS[leadDefault.provider as CodeEngine] ?? leadDefault.provider) : "";
  // The lead role's model or thinking that agent does not take there: said, as the server would refuse it, never dropped.
  const leadModelProblem = leading && leadDefault && agent?.ready && isCodeEngine(leadDefault.provider)
    ? roleChoiceProblem({ name: leadName, label: agent.label, where, agent: computerAgent(leadDefault.provider, subscriptions.data, deviceId, device?.capabilities), model: leadDefault.model, effort: leadDefault.effort })
    : null;
  const blocker = viewOnly
    ? "View only: the space's owner sends messages here."
    : !places.length && !placesLoading
      ? "Pair a computer to work with your agent."
      : cloudOn
        ? cloudBlocker
        : !agents.some((row) => row.ready) && subscriptions.data
          ? `No coding agent is signed in on ${where}.`
          : leading && leadDefault && !agent?.ready && subscriptions.data
            ? // The lead role's agent is not there: said, never swapped for another.
              `${leadName} leads on ${agent?.label ?? leadLabel}, which is ${agent?.note || "not set up"} on ${where}. Pick another agent here.`
            : leadModelProblem
              ? `${leadModelProblem} Pick another agent here.`
              : agent && !agent.ready
                ? `${agent.label} is ${agent.note} on ${where}.`
                : null;
  // A turn in an agent's cloud takes no steer: it goes on there (stop following it to send another now).
  const cloudLive = Boolean(live?.cloudAgent);
  // An offline computer keeps the message queued until it is back: a note, not a stop.
  const switching = Boolean(threadId && lastAgent && choice && choice.provider !== lastAgent && !forking);
  const note = !blocker && cloudLive && !sending
    ? `It is working in ${live?.cloudAgent ? CLOUD_OFFERS[live.cloudAgent].name : "the agent's cloud"}. Send your next message when it is done, or stop following it.`
    : !blocker && cloudOn && starter
      ? `Each message starts a run in ${cloudOffer!.name} from ${starter.name}, with this thread so far.`
      : !blocker && !online
        ? `${computerName} is offline. Your message waits until Ensemble runs there again.`
        : !blocker && switching
          ? `${agent?.label ?? "This agent"} starts a new session with a handoff record of this thread.`
          : null;
  const working = Boolean(live) && !sending;
  const ready = !blocker && !sending && places.length > 0 && Boolean(choice) && Boolean(profile);
  const composed = composeMessage(text, quotes);
  const canSend = ready && composed.length > 0 && composed.length <= MAX_MESSAGE;

  /** Sends what is in the box, or `override` (an Ask from the editor: its question and quotes). */
  const send = async (how: "send" | "steer" | "replace", override?: { text: string; quotes: AgentQuote[] }) => {
    const body = override ? override.text : text;
    const picked = override ? override.quotes : quotes;
    const shown = composeMessage(body, picked);
    if (!ready || !choice || !profile || !shown || shown.length > MAX_MESSAGE) return;
    const engine = choice.provider as CodeEngine;
    const view = engineModel(computerAgent(engine, subscriptions.data, deviceId, device?.capabilities), choice.model);
    const mentions = menu.takeMentions(shown);
    // In the agent's cloud: the computer only starts it from the folder's GitHub repository, with the model, thinking and
    // context picked here; each cloud takes what it can (CLOUD_OFFERS tuning), and runs by its own rules.
    const inCloud = cloudOn && starter && !forking;
    const sendsTeam = teamShown && !inCloud;
    const tuning = engineAssign(engine, { model: choice.model, effort: choice.effort, context: choice.context, fast: choice.fast }, view);
    const input: Omit<AssignInput, "taskId"> = inCloud ? {
      kind: "code",
      ...tuning,
      instructions: withMentions(shown, mentions).slice(0, MAX_MESSAGE),
      ...(place.folder ? { folder: place.folder } : {}),
      deviceId: starter.id,
      useCredentials: false,
      target: "cloud",
      cloud: {},
      chat: true,
      surface: "code",
      branchMode: "as-is",
      markDone: false,
      mode,
    } : {
      kind: "code",
      ...tuning,
      instructions: withMentions(shown, mentions).slice(0, MAX_MESSAGE),
      ...(place.folder ? { folder: place.folder } : {}),
      ...(deviceId ? { deviceId, useCredentials: false } : { useCredentials: profile.useCredentials }),
      chat: true,
      surface: "code",
      branchMode: "as-is",
      markDone: false,
      mode,
      sandbox: profile.sandbox,
      network: profile.network,
      delivery: profile.delivery,
      askBeforePublish: profile.askBeforePublish,
      ...(profile.maxMinutes ? { maxMinutes: profile.maxMinutes } : {}),
      ...(profile.maxToolCalls ? { maxToolCalls: profile.maxToolCalls } : {}),
      ...(profile.maxTurns ? { maxTurns: profile.maxTurns } : {}),
      ...(profile.secrets?.length ? { secrets: profile.secrets } : {}),
      ...(toolsOff.length ? { toolsOff } : {}),
      ...(skillsOn ? { threadSkills: skillsOn } : {}),
      // Every turn says its team, off included, so the thread reads it back as it was.
      ...(sendsTeam ? { team: teamToSend(team, roleList) } : {}),
      ...(profile.instructions.trim() ? { profileInstructions: profile.instructions.trim() } : {}),
    };
    setText("");
    setQuotes([]);
    // The thread's next messages stay on the lead role's agent: its turns say so once read, and the person's own
    // pick, which every thread reads, stays as it is.
    if (leading) setLeadSent(true);
    if (sendsTeam) {
      // The thread shows what this turn carries until it reads it back.
      if (!teamChoice) setTeamChoice(team);
    }
    const ok = await onSend(shown, input, live && !forking ? how : "send");
    if (ok && sendsTeam) keepTeamDefault(true);
    if (ok) menu.clear();
    else {
      setText((current) => current || body);
      setQuotes((current) => (current.length ? current : picked));
    }
    box.current?.focus();
  };

  // Code from the editor: a chip in the box (Add to chat), or with a question sent at once (Ask).
  useEffect(() => {
    if (!quote) return;
    if (quote.quote.text.length > QUOTE_MAX) {
      toast(`That selection is too long for a message (over ${QUOTE_MAX.toLocaleString()} characters). Pick fewer lines.`, { tone: "error" });
      return;
    }
    const next = addQuote(quotes, quote.quote);
    if (quote.ask && ready) {
      void send(working ? "steer" : "send", { text: quote.ask, quotes: next });
      return;
    }
    setQuotes(next);
    if (quote.ask) setText(quote.ask);
    window.setTimeout(() => box.current?.focus(), 0);
    // A new nonce is what matters; the rest is read as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote?.nonce]);

  return (
    <div className="agent-composer-wrap min-w-0 shrink-0 px-3 pb-2 pt-1 sm:px-6" data-testid="agent-composer">
      <div className="mx-auto min-w-0 w-full max-w-[860px]">
        {forking ? (
          <div className="mb-1.5 flex items-center gap-1.5 text-[12px] text-muted" data-testid="agent-forking">
            <GitFork size={12} className="shrink-0" aria-hidden />
            <span>Your message starts a new thread from that turn, in a new session.</span>
            <InfoTip label="About forks" text="The new thread works in the same folder. Its agent gets a handoff record of this thread up to that turn, not the whole conversation. This thread stays as it is." />
            <button type="button" className="btn-ghost h-6 px-1.5 text-[12px]" onClick={onCancelFork}>Cancel</button>
          </div>
        ) : null}
        {suggestions && !viewOnly ? (
          <div className="agent-suggestions" data-testid="agent-suggestions">
            {suggestions.map((suggestion) => (
              <button key={suggestion} type="button" className="agent-suggestion" onClick={() => { setText(suggestion); box.current?.focus(); }}>
                <CornerDownRight size={12} className="shrink-0 text-faint" aria-hidden /> {suggestion}
              </button>
            ))}
          </div>
        ) : null}
        {above}
        <PlaceBar
          showThreadComputer={showThreadComputer}
          place={place}
          placeInfo={placeInfo}
          project={project}
          editable={draftable}
          onDraft={onDraft}
          onProject={onProject}
          places={places}
          folders={folders}
          live={Boolean(live)}
          about={
            threadId ? null : (
              <InfoTip
                label="About the agent"
                text="Choose your agent, model and permissions below. Type @ to add context. Review changes in the editor."
              />
            )
          }
        />
        <div className={cx("agent-composer compound-field", blocker && "opacity-80", working && "is-working")}>
          {quotes.length ? (
            <div className="agent-quotes" data-testid="agent-quotes">
              {quotes.map((row) => (
                <span key={`${row.path}:${row.line}:${row.endLine}`} className="agent-quote" title={row.text.slice(0, 400)}>
                  <FileIcon name={row.path} size={12} />
                  <span className="min-w-0 truncate">{row.path.split("/").pop()}</span>
                  <span className="shrink-0 text-faint">{quoteLines(row).replace(/^lines? /, ":")}</span>
                  <button type="button" className="agent-quote-x" aria-label={`Remove ${row.path} ${quoteLines(row)}`} onClick={() => setQuotes((list) => list.filter((item) => item !== row))}>
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <MentionTextarea
            menu={menu}
            value={text}
            rows={2}
            disabled={viewOnly}
            maxLength={MAX_MESSAGE}
            onKeyDown={(event) => {
              if (menu.onKeyDown(event)) return;
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                // While it works: Enter steers, Ctrl or ⌘+Enter stops it and sends this next. A cloud turn takes no steer.
                if (working && cloudLive && !(event.metaKey || event.ctrlKey)) return;
                void send(working && (event.metaKey || event.ctrlKey) ? "replace" : working ? "steer" : "send");
              }
            }}
            placeholder={viewOnly ? "View only" : working && cloudLive ? "Your next message (sends when it is done)" : working ? "Steer: say what to change. It keeps its work." : teamAtWork ? "Message the lead. The team keeps working." : quotes.length ? "Ask about this code" : "Ask anything. Type @ for a task, a page or a file"}
            aria-label={working ? "Steer the agent: say what to change" : teamAtWork ? "Message the lead" : `Message ${agent?.label ?? "your agent"}`}
            className="agent-composer-input block w-full resize-none bg-transparent px-3.5 pt-3 text-[13.5px] leading-6 outline-none placeholder:text-faint"
          />
          <MentionPopover menu={menu} />
          <div className="agent-composer-bar">
            <div className="agent-composer-options">
              {cloudOn ? null : (
                <Popover
                  width={300}
                  trigger={(open, toggle) => (
                    <button type="button" className="agent-chip agent-mode" data-mode={mode} aria-label={`Permissions: ${MODES.find((row) => row.id === mode)!.title}`} aria-haspopup="menu" aria-expanded={open} onClick={toggle} title="How the agent may act">
                      <ModeIcon size={12} aria-hidden /> <span className="max-md:hidden">{MODES.find((row) => row.id === mode)!.title}</span> <ChevronDown size={11} aria-hidden />
                    </button>
                  )}
                >
                  {(close) => (
                    <div className="py-1" role="menu" aria-label="How the agent may act">
                      {MODES.map((row) => {
                        const Icon = row.icon;
                        return (
                          <button key={row.id} type="button" role="menuitemradio" aria-checked={mode === row.id} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-hover" onClick={() => { setSavedMode(row.id); close(); }}>
                            <Icon size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[12.5px] font-medium">{row.title}</span>
                              <span className="block text-[11.5px] text-faint">{row.text}</span>
                            </span>
                            {mode === row.id ? <Check size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden /> : null}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Popover>
              )}
              {cloudOn ? null : <ToolsPicker value={toolsOff} onChange={setToolsChoice} scope="thread" />}
              {cloudOn ? null : <SkillsPicker value={skillsOn} onChange={setSkillsChoice} scope="thread" />}
              {cloudOn || !teamShown ? null : <TeamPicker value={team} onChange={chooseTeam} onClose={() => keepTeamDefault()} scope="thread" variant="chip" roles={roleList} agents={agents} computer={where} />}
            </div>
            <div className="agent-composer-actions">
              <AgentPicker value={choice} onChange={pick} agents={agents} label="Agent and model" compact />
              {choice ? <TuningPicker value={choice} model={pickerModel} onChange={pick} label="Thinking and context" compact /> : null}
              {cloudOffer && !forking ? (
                <button
                  type="button"
                  className="agent-chip agent-cloud"
                  aria-label={`Run in ${cloudOffer.name}`}
                  aria-pressed={cloudOn}
                  onClick={() => setSavedCloud(!cloudOn)}
                  title={cloudOn ? `Runs in ${cloudOffer.name} on your plan. Press to run on your computer.` : `Run in ${cloudOffer.name} on your plan: it keeps going when your computer is off.`}
                  data-testid="agent-cloud"
                >
                  <Cloud size={12} aria-hidden />
                  {cloudOn ? <span>{cloudOffer.name}</span> : null}
                </button>
              ) : null}
              {working && composed ? (
                <>
                  <button type="button" className="agent-chip" onClick={() => void send("replace")} disabled={!canSend} title="Stop what it is doing and send this instead (Ctrl+Enter)" aria-label="Stop and send">
                    <Square size={10} className="fill-current" aria-hidden /> <span className="max-sm:hidden">Stop and send</span>
                  </button>
                  {cloudLive ? null : (
                    <button type="button" className="agent-steer" onClick={() => void send("steer")} disabled={!canSend} title="Change what it is doing now; it keeps its work (Enter)">
                      <CornerDownRight size={13} aria-hidden /> Steer
                    </button>
                  )}
                </>
              ) : working ? (
                <button type="button" className="agent-send is-stop" onClick={() => void onStop()} aria-label={cloudLive ? "Stop following it" : "Stop the agent"} title={cloudLive ? "Stop following it here. It may still finish in the agent's cloud." : "Stop"}>
                  <Square size={12} className="fill-current" aria-hidden />
                </button>
              ) : (
                <button type="button" className="agent-send" onClick={() => void send("send")} disabled={!canSend} aria-label="Send" title="Send (Enter)">
                  <ArrowUp size={15} aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>
        {blocker || note ? (
          <p className="agent-below-note" role="status">
            <CircleAlert size={12} className="shrink-0" aria-hidden />
            <span className="min-w-0">
              {blocker ?? note}{" "}
              {!blocker && cloudOn && starter && !cloudLive ? <InfoTip label={`What ${cloudOffer!.name} takes`} text={cloudOffer!.tuning} /> : null}
              {blocker && !viewOnly ? (
                !places.length ? (
                  <Link href="/settings#devices" className="whitespace-nowrap text-accent hover:underline">Pair a computer</Link>
                ) : cloudOn ? (
                  starterFix ? <Link href={starterFix.href} className="whitespace-nowrap text-accent hover:underline">{starterFix.label}</Link> : null
                ) : (
                  <Link href="/settings?tab=assistant#models" className="whitespace-nowrap text-accent hover:underline">Settings › Models</Link>
                )
              ) : null}
            </span>
          </p>
        ) : null}
      </div>
    </div>
  );
}

export { samePlace };
