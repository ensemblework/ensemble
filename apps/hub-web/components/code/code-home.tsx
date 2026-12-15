"use client";

/**
 * Code's home (`/code`, docs/16 §1), agent first as Orca's (MIT, Copyright (c) 2026 Lovecast Inc.): the
 * agent's sessions and the computer's projects on the left, threads that need no folder as tabs in the
 * middle (a new one opens as a new chat: the message box under a question), and on the right what the
 * agent did and the changes to review. A project, or a thread in a folder, opens that folder's window
 * (`ide.tsx`). On this computer it reads this Ensemble; on Ensemble on the web, one paired computer at a
 * time (`lib/code-home.ts`). `/code?job=<id>&file=<path>` opens a run's files read-only in a tab.
 */
import { useQuery } from "@tanstack/react-query";
import { isCodeEngine } from "@ensemble/shared-types";
import { FileCode2, FolderOpen, GitPullRequestArrow, Lock, Plus, TerminalSquare, UsersRound, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { openContextMenu } from "@/components/context-menu/menu-store";
import { desktopExport } from "@/lib/desktop-export";
import { InlineError, ReviewItem } from "@/components/code/code-lists";
import { CODE_SHORTCUTS_EVENT, CodeFrame, FONT_DEFAULT, FONT_MAX, FONT_MIN, FullscreenButton, PanelAside, PanelHeader, SessionsAside, SideToggle, WorkTabs, useFullscreen, useIdeKeys, useIdeLayout, type PanelItem, type WorkTab } from "@/components/code/ide-chrome";
import { FONTS_PICKER_EVENT, THEME_PICKER_EVENT } from "@/components/code/ide-theme";
import { QuickOpen, useKeyLabel, useLinkNavigate, type QuickList } from "@/components/code/quick-open";
import { RunCode } from "@/components/code/run-code";
import { Terminal } from "@/components/code/terminal";
import { ShareButton } from "@/components/sharing/share-dialog";
import { MenuItem, Popover, Segmented, SkeletonRows, Spinner, cx } from "@/components/ui";
import { useSpaceAccess } from "@/lib/access";
import { api } from "@/lib/api";
import { AgentIcon } from "@/components/agent-icon";
import { AgentSessions, useCodeProjects, type ThreadPlace } from "@/components/code/agent-sessions";
import { AgentView, type FolderChoice, type PlaceChoice } from "@/components/code/agent-view";
import { SessionPanel } from "@/components/code/session-panel";
import { NodeSessionView, useAgentsTabNodes } from "@/components/code/node-sessions";
import { NodeFace } from "@/components/task/node-face";
import { TeamSessionPanel, useThreadTeam } from "@/components/code/team-panel";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { agentHref, sessionsMinWidth, type IdeView } from "@/lib/code-agent";
import { MachineSwitcher } from "@/components/code/machine-switcher";
import { FolderPicker } from "@/components/code/folder-picker";
import { ThreadNameField, useCodePresence, useCodeThreads, useThreadTabActions } from "@/components/code/agent-actions";
import { repoHref, useCodeHome, type CodeHome as Home, type CodePlace, type HomeReview } from "@/lib/code-home";
import { repoName, repoSecond, shortBranch, viewFor } from "@/lib/code-repos";
import { parseQuickInput, rankByLabel } from "@/lib/code-quick-open";
import { usePersistentState } from "@/lib/prefs";

type HomePanel = "session" | "reviews" | "team";
type Filter = "needs" | "reviewed" | "all";

/** The threads Code's home keeps open as tabs at most; the oldest closes first. */
const MAX_THREAD_TABS = 8;
/** The tab of a thread not started yet. */
const NEW_THREAD = "new";

export function CodeHome({
  jobId,
  file,
  onCloseRun,
  initialView = null,
  initialThread = null,
  initialPlace = null,
}: {
  jobId: string | null;
  file: string | null;
  onCloseRun: () => void;
  /** `?view=agent|editor`: the agent's thread, or the run's files when one is open. */
  initialView?: IdeView | null;
  /** `?thread=<id>`, or "new". */
  initialThread?: string | null;
  /** `?device=&repo=`: where a new thread starts. */
  initialPlace?: ThreadPlace | null;
}) {
  const access = useSpaceAccess();
  const viewOnly = access.guest;
  // Code shows one machine at a time (docs/16 §1): the one picked last, else the first that answers.
  const [computerId, setComputerId] = usePersistentState<string | null>("ensemble.code.computer", null);
  const home = useCodeHome(computerId);
  const layout = useIdeLayout();
  const [quick, setQuick] = useState<{ text: string; nonce: number } | null>(null);
  const openQuick = (text: string) => setQuick({ text, nonce: Date.now() });
  const label = useKeyLabel();
  const navigate = useLinkNavigate();
  const { fontSize, setFontSize } = layout;
  const [panelPick, setPanel] = usePersistentState<string>("ensemble.code.homePanel", "session");
  const [picking, setPicking] = useState(false);
  // What the middle shows: a thread, the run's files, or a terminal.
  const [tab, setTab] = useState<"thread" | "run" | "terminal" | "node">(jobId && initialView !== "agent" ? "run" : "thread");
  // A session one of the person's nodes manages, open read-only in its own tab (docs/16 §9 Nodes' sessions).
  const [nodeSession, setNodeSession] = useState<string | null>(null);
  const [full, setFull] = useFullscreen();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const [, setView] = usePersistentState<IdeView>("ensemble.code.view", "agent");
  const [homeThread, setHomeThread] = usePersistentState<string | null>("ensemble.code.homeThread", null);
  const [visibleSession, setVisibleSession] = useState<string | null>(null);
  // The threads open as tabs: their ids, "new" for one not started yet.
  const [homeTabs, setHomeTabs] = usePersistentState<string[]>("ensemble.code.homeThreadTabs", []);
  const threadList = useCodeThreads();
  // A new thread's place (folder, project) until its first message: not kept past a reload.
  const [draft, setDraft] = useState<ThreadPlace | null>(initialPlace);
  const [terminals, setTerminals] = useState<string[]>([]);
  const [activeTerminal, setActiveTerminal] = useState<string | null>(null);
  const terminalCount = useRef(0);

  useEffect(() => {
    setView("agent");
    if (initialThread) setHomeThread(initialThread === "new" ? null : initialThread);
    // The address names them once, when Code opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setTab(jobId && initialView !== "agent" ? "run" : "thread"), [jobId, initialView]);
  // The Hub's own sidebar (Agents, Code) brings the sessions back.
  const { setSessionsOpen } = layout;
  useEffect(() => {
    if (desktopExport()) return;
    const open = () => setSessionsOpen(true);
    window.addEventListener("ensemble:code-shelf", open);
    return () => window.removeEventListener("ensemble:code-shelf", open);
  }, [setSessionsOpen]);

  const places = home.states.map((state) => state.place);
  const selected = home.current?.place ?? null;
  const selectedId = selected?.target.kind === "device" ? selected.target.deviceId : null;
  const pickMachine = (place: CodePlace) => {
    if (place.target.kind === "device") setComputerId(place.target.deviceId);
  };
  const canTerminal = !viewOnly && Boolean(selected?.terminal);
  const openTerminal = useCallback(() => {
    if (!canTerminal) return;
    terminalCount.current += 1;
    const id = `term-${terminalCount.current}`;
    setTerminals((list) => [...list, id]);
    setActiveTerminal(id);
    setTab("terminal");
  }, [canTerminal]);
  const closeTerminal = (id: string) => {
    const rest = terminals.filter((row) => row !== id);
    setTerminals(rest);
    if (activeTerminal !== id) return;
    const next = rest[Math.max(0, terminals.indexOf(id) - 1)] ?? null;
    setActiveTerminal(next);
    if (!next && tab === "terminal") setTab("thread");
  };
  const toggleTerminal = () => {
    if (!canTerminal) return;
    if (tab === "terminal") setTab("thread");
    else if (activeTerminal) setTab("terminal");
    else openTerminal();
  };
  useIdeKeys(layout, { quick: openQuick, terminal: toggleTerminal });

  // The agent's choices: every computer, and the folders Code can use on the one shown (not run checkouts).
  const agentPlaces: PlaceChoice[] = places.map((place) => ({ deviceId: place.target.kind === "device" ? place.target.deviceId : null, name: place.name, online: place.online }));
  const agentFolders: FolderChoice[] = home.repos
    .filter((repo) => repo.kind !== "run")
    .map((repo) => ({ deviceId: repo.place.target.kind === "device" ? repo.place.target.deviceId : null, path: repo.path, name: repoName(repo), branch: shortBranch(repo.branch) }));
  // A new thread starts on the machine shown; picking another one there shows that one.
  const codeProjects = useCodeProjects();
  const drafted = draft && (draft.deviceId ?? null) === selectedId ? draft : null;
  // A project named only by its id (`?project=`) takes its name from the sidebar's projects.
  const draftProject = drafted?.project ? { id: drafted.project.id, name: drafted.project.name || codeProjects.data?.projects?.find((row) => row.id === drafted.project!.id)?.name || "Project" } : null;
  const agentDraft: ThreadPlace = { deviceId: selectedId, folder: drafted?.folder ?? null, project: draftProject };
  const setAgentDraft = (place: ThreadPlace) => {
    setDraft(place);
    if ((place.deviceId ?? null) !== selectedId && place.deviceId) setComputerId(place.deviceId);
  };
  // Threads as tabs: the one in view always has its tab.
  const activeKey = homeThread ?? NEW_THREAD;
  const threadTabs = homeTabs.includes(activeKey) ? homeTabs : [...homeTabs, activeKey];
  const keepTabs = (next: string[]) => setHomeTabs(next.slice(-MAX_THREAD_TABS));
  const openThread = (id: string | null) => {
    const key = id ?? NEW_THREAD;
    keepTabs(threadTabs.includes(key) ? threadTabs : [...threadTabs, key]);
    setHomeThread(id);
    setTab("thread");
    layout.closeOverlay();
  };
  const closeThread = (key: string) => {
    const rest = threadTabs.filter((row) => row !== key);
    keepTabs(rest);
    if (key !== activeKey) return;
    const next = rest[Math.max(0, threadTabs.indexOf(key) - 1)];
    setHomeThread(next && next !== NEW_THREAD ? next : null);
  };
  // A thread's tab carries its menu and rename (agent-actions.tsx).
  const threadTab = useThreadTabActions(closeThread);
  // While the Agents tab is in front of the person, a thread's finished turn shows in the list instead of notifying, and its asks wait in the thread first.
  useCodePresence("agents");
  const threadRows = threadList.data?.threads ?? [];
  const nodesQuery = useAgentsTabNodes(!viewOnly);
  const nodes = nodesQuery.nodes;
  const nodeRow = nodeSession ? nodes.sessions.find((row) => row.id === nodeSession) ?? null : null;
  const closeNodeSession = () => {
    setNodeSession(null);
    if (tab === "node") setTab("thread");
  };
  // A node's session that stops being one (continued here, or let go) closes its tab.
  useEffect(() => {
    if (nodesQuery.data && nodeSession && !nodeRow) {
      setNodeSession(null);
      setTab((current) => (current === "node" ? "thread" : current));
    }
    // Only when the list answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodesQuery.data]);
  const threadTitles = new Map(threadRows.map((row) => [row.id, row]));
  const sessionsMin = sessionsMinWidth(threadRows.filter((row) => (row.place.deviceId ?? null) === selectedId).map((row) => row.title));
  const needs = home.reviews.filter((review) => !review.completedAt);
  const noComputer = home.mode === "computers" && home.devices.isSuccess && places.length === 0;
  const job = useQuery({ queryKey: ["job", jobId], queryFn: () => api.job(jobId!), enabled: Boolean(jobId) });
  const activeThread = homeThread ? threadTitles.get(homeThread) ?? null : null;
  // A thread that leads a team has Team in the right panel; opening one whose role needs you shows it. A team works only
  // in the person's own space: a space shared with them shows none.
  const team = useThreadTeam(viewOnly ? null : homeThread);
  const panel: HomePanel = panelPick === "reviews" || panelPick === "scm" ? "reviews" : panelPick === "team" && team.led ? "team" : "session";
  const teamChecked = useRef<string | null>(null);
  useEffect(() => {
    if (!homeThread || !team.loaded || teamChecked.current === homeThread) return;
    teamChecked.current = homeThread;
    if (team.needsYou) setPanel("team");
  }, [homeThread, team.loaded, team.needsYou, setPanel]);
  const activePlace: ThreadPlace = activeThread ? { deviceId: activeThread.place.deviceId, folder: activeThread.place.folder, project: activeThread.project ?? null } : agentDraft;

  // Ctrl/⌘+O opens a folder, Ctrl/⌘+Alt+N a new thread.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.shiftKey) return;
      const letter = /^Key(.)$/.exec(event.code ?? "")?.[1]?.toLowerCase() ?? event.key.toLowerCase();
      if (!event.altKey && letter === "o") {
        event.preventDefault();
        setPicking(true);
      } else if (event.altKey && letter === "n" && !viewOnly) {
        event.preventDefault();
        openThread(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // Search and jump's destinations (`/code#local-repositories`, `/code#reviews`).
  useEffect(() => {
    const section = window.location.hash.slice(1);
    if (section === "local-repositories") layout.setSessionsOpen(true);
    else if (section === "reviews") {
      setPanel("reviews");
      layout.showSide();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!full) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !(event.target as HTMLElement | null)?.closest?.(".cm-editor")) setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full, setFull]);

  const showPanel = (id: HomePanel) => {
    setPanel(id);
    layout.showSide();
  };

  /** Quick open on Code's home: repositories by name (Ctrl/⌘+P), or the window's commands (`>`). */
  const resolveQuick = (text: string): QuickList => {
    const input = parseQuickInput(text);
    if (input.mode === "commands") {
      const commands = [
        ...(viewOnly ? [] : [{ id: "agent-new", label: "New thread", keys: "mod+alt+n", run: () => openThread(null) }]),
        { id: "open-folder", label: "Open a folder", keys: "mod+o", run: () => setPicking(true) },
        { id: "open-repo", label: "Find a repository", keys: "mod+p", run: () => openQuick("") },
        { id: "reviews", label: "Show the changes to review", run: () => showPanel("reviews") },
        { id: "session", label: "Show what the agent did", run: () => showPanel("session") },
        { id: "sessions", label: layout.sessionsOpen ? "Hide the sessions" : "Show the sessions", keys: "mod+b", run: () => layout.setSessionsOpen(!layout.sessionsOpen) },
        { id: "side", label: layout.sideOpen ? "Hide the right panel" : "Show the right panel", keys: "mod+alt+b", run: () => layout.setSideOpen(!layout.sideOpen) },
        ...(canTerminal ? [{ id: "terminal", label: "New terminal", keys: "ctrl+`", run: openTerminal }] : []),
        { id: "theme", label: "Color theme", run: () => window.dispatchEvent(new Event(THEME_PICKER_EVENT)) },
        { id: "fonts", label: "Fonts", run: () => { layout.setSessionsOpen(true); window.setTimeout(() => window.dispatchEvent(new Event(FONTS_PICKER_EVENT)), 50); } },
        { id: "shortcuts", label: "Keyboard shortcuts", keys: "?", run: () => window.dispatchEvent(new Event(CODE_SHORTCUTS_EVENT)) },
        { id: "bigger", label: "Bigger text", keys: "mod+shift+=", run: () => setFontSize(Math.min(FONT_MAX, fontSize + 1)) },
        { id: "smaller", label: "Smaller text", keys: "mod+shift+-", run: () => setFontSize(Math.max(FONT_MIN, fontSize - 1)) },
        { id: "reset-size", label: "Reset text size", keys: "mod+shift+0", run: () => setFontSize(FONT_DEFAULT) },
        { id: "full", label: full ? "Leave full screen" : "Full screen", run: () => setFull(!full) },
        { id: "runs", label: "Show agent runs", run: () => navigate.go("/runs") },
        home.mode === "computers" ? { id: "computers", label: "Your computers", run: () => navigate.go("/settings#devices") } : { id: "folders", label: "Folders Code can use", run: () => navigate.go("/settings#terminal") },
      ];
      return { placeholder: "Type the name of a command", empty: "No command matches.", items: rankByLabel(input.query, commands).map((row) => ({ id: row.id, label: row.label, keys: row.keys, hits: row.hits, run: row.run })) };
    }
    const several = home.states.length > 1;
    const repos = home.repos.map((repo) => ({ repo, label: repo.name }));
    const query = input.mode === "files" ? input.query : "";
    return {
      placeholder: "Open a repository by name. > for commands",
      empty: home.reposLoading ? "Reading the repositories…" : query ? "No repository matches." : "No repositories yet.",
      items: rankByLabel(query, repos).slice(0, 50).map(({ repo, hits }) => ({
        id: `${repo.place.key}:${repo.path}`,
        label: repo.name,
        hits,
        detail: [repoSecond(repo, several ? repo.place.name : null)].filter(Boolean).join(" · ") || undefined,
        icon: <FolderOpen size={14} className="text-muted" />,
        group: repo.kind === "run" ? "agent worktree" : undefined,
        run: () => navigate.go(repo.href),
      })),
    };
  };

  const threadWorkTabs: WorkTab[] = threadTabs.map((key) => {
    const row = key === NEW_THREAD ? null : threadTitles.get(key);
    const title = key === NEW_THREAD ? "New thread" : (row?.title ?? "Thread");
    const live = row?.last?.status === "running";
    return {
      key: `thread:${key}`,
      kind: "thread",
      title,
      hint: live ? `${title} · working` : title,
      // A team role's thread shows the agent it runs on; a thread a node manages, the node's face.
      icon: nodes.threads[key] ? <NodeFace look={nodes.threads[key]!.node.avatar} paused={nodes.threads[key]!.node.paused} size={13} /> : row?.parentId && row.last?.engine && isCodeEngine(row.last.engine) ? <ProviderLogo id={row.last.engine} size={12} /> : <AgentIcon size={13} className={live ? "text-accent" : "text-muted"} aria-hidden />,
      data: { "thread-tab": key },
      closeLabel: "Close the thread's tab",
      onClose: threadTabs.length > 1 || key !== NEW_THREAD ? () => closeThread(key) : undefined,
      onDoubleClick: key === NEW_THREAD || viewOnly || row?.parentId ? undefined : () => threadTab.startRename(key),
      renaming: threadTab.renaming === key ? <ThreadNameField title={title} onDone={(next) => threadTab.finishRename(key, next)} /> : undefined,
      onMenu: (event) =>
        openContextMenu(event, () => threadTab.menu(key, [{ items: [{ id: "close", label: "Close", icon: X, run: () => closeThread(key) }] }], { viewOnly, openFolder: (place) => navigate.go(agentHref(place, {})) })),
    };
  });
  const tabs: WorkTab[] = [
    ...threadWorkTabs,
    ...(nodeRow ? [{ key: "node", kind: "thread" as const, title: nodeRow.title, hint: `${nodeRow.title} · ${nodeRow.node.name}'s session`, icon: <NodeFace look={nodeRow.node.avatar} paused={nodeRow.node.paused} size={13} />, closeLabel: "Close the node's session", onClose: closeNodeSession }] : []),
    ...(jobId ? [{ key: "run", kind: "run" as const, title: job.data?.job.title ?? "Run", icon: <FileCode2 size={14} className="text-muted" aria-hidden />, closeLabel: "Close the run's files", onClose: onCloseRun }] : []),
    ...terminals.map((id) => {
      const number = Number(id.split("-").pop());
      return { key: `term:${id}`, kind: "terminal" as const, title: number > 1 ? `Terminal ${number}` : "Terminal", hint: `A terminal on ${selected?.name ?? "this computer"}`, icon: <TerminalSquare size={14} className="text-muted" aria-hidden />, closeLabel: "Close the terminal", onClose: () => closeTerminal(id) };
    }),
  ];
  const activeTab = tab === "node" && nodeRow ? "node" : tab === "run" && jobId ? "run" : tab === "terminal" && activeTerminal ? `term:${activeTerminal}` : `thread:${activeKey}`;
  const selectTab = (key: string) => {
    if (key === "run") setTab("run");
    else if (key === "node") setTab("node");
    else if (key.startsWith("term:")) {
      setActiveTerminal(key.slice(5));
      setTab("terminal");
    } else openThread(key.slice(7) === NEW_THREAD ? null : key.slice(7));
  };

  const sessions = (
    <SessionsAside layout={layout} minWidth={sessionsMin}>
      <AgentSessions
        selected={homeThread}
        onVisibleSelected={setVisibleSession}
        viewOnly={viewOnly}
        machine={{ deviceId: selectedId, online: selected?.online }}
        current={{ deviceId: selectedId, folder: agentDraft.project ? null : agentDraft.folder }}
        machineName={selected?.name ?? "this computer"}
        machineSwitch={selected ? <MachineSwitcher places={places} current={selected} onPick={pickMachine} /> : null}
        repos={home.repos.map((repo) => ({ path: repo.path, name: repo.name, branch: shortBranch(repo.branch), at: repo.at, kind: repo.kind }))}
        worktrees={home.repos.filter((repo) => repo.kind === "run").map((repo) => ({ path: repo.path, name: repo.name, branch: shortBranch(repo.branch), at: repo.at, href: repo.href }))}
        loading={home.mode === "loading" || (home.mode === "computers" && home.devices.isLoading) || home.reposLoading}
        notice={
          noComputer ? (
            <>No paired computer yet. <Link href="/settings#devices" className="text-accent hover:underline">Pair a computer</Link></>
          ) : selected?.why ? (
            selected.why
          ) : home.repoErrors.length ? (
            home.repoErrors.map((state) => <InlineError key={state.place.key} error={state.repos.error} retry={() => void state.repos.refetch()} />)
          ) : null
        }
        onSelect={(thread) => {
          if (thread.place.folder) navigate.go(agentHref(thread.place, { thread: thread.id }));
          else openThread(thread.id);
        }}
        onNew={(place) => {
          // A new thread in a folder starts in that folder's window; otherwise here, with its project if it has one.
          if (place?.folder) navigate.go(agentHref(place, { thread: "new", project: place.project?.id ?? null }));
          else {
            setAgentDraft({ deviceId: place?.deviceId ?? selectedId, folder: null, project: place?.project ?? null });
            openThread(null);
          }
        }}
        onOpenFolder={(place) => (place.folder ? navigate.go(agentHref(place, {})) : openThread(homeThread))}
        onBrowse={selected?.usable ? () => setPicking(true) : null}
        onHide={() => layout.setSessionsOpen(false)}
        selectedNodeSession={tab === "node" ? nodeSession : null}
        onOpenNodeSession={(row) => {
          setNodeSession(row.id);
          setTab("node");
          layout.closeOverlay();
        }}
      />
    </SessionsAside>
  );

  const panelItems: PanelItem[] = [
    { id: "session", icon: AgentIcon, label: "What the agent did" },
    ...(team.led ? [{ id: "team", icon: UsersRound, label: "Team", badge: team.needsYou }] : []),
    { id: "reviews", icon: GitPullRequestArrow, label: "Changes to review", badge: needs.length },
    ...(canTerminal ? [{ id: "terminal", icon: TerminalSquare, label: `New terminal (${label("ctrl+`")})`, action: openTerminal }] : []),
  ];
  const rightPanel = (
    <PanelAside
      layout={layout}
      items={panelItems}
      active={panel}
      onPick={(id) => setPanel(id)}
    >
      {panel === "reviews" ? (
        <ReviewsPanel home={home} />
      ) : panel === "team" ? (
        <TeamSessionPanel
          threadId={homeThread}
          folder={activePlace.folder}
          onOpenThread={(id) => openThread(id)}
          onOpenFile={activePlace.folder ? (path, line) => navigate.go(agentHref(activePlace, { view: "editor", file: path, line })) : null}
        />
      ) : (
        <SessionPanel threadId={homeThread} place={activePlace} onOpenFile={(path) => (activePlace.folder ? navigate.go(agentHref(activePlace, { view: "editor", file: path })) : undefined)} />
      )}
    </PanelAside>
  );

  return (
    <CodeFrame
      layout={layout}
      full={full}
      testId="code-home"
      sessions={sessions}
      panel={rightPanel}
    >
      <h1 className="sr-only">Agents</h1>
      <div className="code-tabbar" data-testid="code-home-tabs">
        <SideToggle layout={layout} side="sessions" computerName={selected?.name} />
        <WorkTabs tabs={tabs} active={activeTab} onSelect={selectTab} />
        <Popover
          width={240}
          trigger={(open, toggle) => (
            <button type="button" className="icon-btn my-auto h-7 w-7 shrink-0" aria-haspopup="menu" aria-expanded={open} title="New tab" aria-label="New tab" onClick={toggle} data-testid="code-new-tab">
              <Plus size={14} />
            </button>
          )}
        >
          {(closeMenu) => (
            <div className="py-1" role="menu" aria-label="New tab">
              {viewOnly ? null : (
                <MenuItem onClick={() => { openThread(null); closeMenu(); }}>
                  <span className="flex items-center gap-2"><AgentIcon size={13} /> <span className="flex-1">New thread</span><kbd className="code-kbd">{label("mod+alt+n")}</kbd></span>
                </MenuItem>
              )}
              {canTerminal ? (
                <MenuItem onClick={() => { openTerminal(); closeMenu(); }}>
                  <span className="flex items-center gap-2"><TerminalSquare size={13} /> <span className="flex-1">New terminal</span><kbd className="code-kbd">{label("ctrl+`")}</kbd></span>
                </MenuItem>
              ) : null}
              {selected?.usable && !viewOnly ? (
                <MenuItem onClick={() => { closeMenu(); setPicking(true); }}>
                  <span className="flex items-center gap-2"><FolderOpen size={13} /> <span className="flex-1">Open a folder</span><kbd className="code-kbd">{label("mod+o")}</kbd></span>
                </MenuItem>
              ) : null}
            </div>
          )}
        </Popover>
        <span className="flex-1" />
        <div className="flex shrink-0 items-center gap-1.5 px-1.5">
          {viewOnly ? (
            <span className="flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[12px] text-muted" title={`Changes and the terminal stay with ${access.owner ?? "the owner"}.`}>
              <Lock size={12} /> View only
            </span>
          ) : home.mode === "local" && shell.data?.space ? (
            <span className="max-sm:hidden">
              <ShareButton target={{ kind: "code", resourceId: shell.data.space.id, title: "Code" }} />
            </span>
          ) : null}
        </div>
        <FullscreenButton full={full} setFull={setFull} />
        <SideToggle layout={layout} side="panel" />
      </div>

      {threadTabs.map((key) => {
        const shown = tab === "thread" && key === activeKey;
        return (
          <div key={key} className={cx("flex min-h-0 flex-1 flex-col", !shown && "hidden")}>
            <AgentView
              threadId={key === NEW_THREAD ? null : key}
              onThread={(id) => {
                if (id && key === NEW_THREAD) {
                  keepTabs(threadTabs.map((row) => (row === key ? id : row)));
                  setHomeThread(id);
                  // The next new thread starts afresh. One that works in a folder lives in that folder's window, with its files beside it.
                  setDraft({ deviceId: agentDraft.deviceId, folder: null });
                  if (agentDraft.folder) {
                    keepTabs(threadTabs.filter((row) => row !== key));
                    setHomeThread(null);
                    navigate.go(agentHref(agentDraft, { thread: id }));
                  }
                } else openThread(id);
              }}
              draft={agentDraft}
              onDraft={setAgentDraft}
              places={agentPlaces}
              folders={agentFolders}
              placesLoading={home.mode === "loading" || (home.mode === "computers" && home.devices.isLoading)}
              viewOnly={viewOnly}
              visible={shown}
              sidebarOwnsMotion={visibleSession === key}
              onOpenFile={(place, path) => navigate.go(agentHref(place, { view: "editor", file: path }))}
            />
          </div>
        );
      })}
      {tab === "node" && nodeRow ? (
        <NodeSessionView
          key={nodeRow.id}
          row={nodeRow}
          onThread={(id) => {
            setNodeSession(null);
            openThread(id);
          }}
          onClose={closeNodeSession}
        />
      ) : null}
      {tab === "run" && jobId ? (
        job.isLoading ? (
          <div className="p-8"><Spinner /></div>
        ) : job.error || !job.data ? (
          <InlineError error={job.error ?? new Error("That run was not found.")} retry={() => void job.refetch()} />
        ) : (
          <RunCode key={job.data.job.id} job={job.data.job} initialPath={file} embedded onClose={onCloseRun} />
        )
      ) : null}
      {terminals.map((id) => (
        <div key={id} className={cx("flex min-h-0 flex-1 flex-col", !(tab === "terminal" && activeTerminal === id) && "hidden")} data-testid="code-terminal-tab">
          {selected ? <Terminal key={selected.key} target={selected.target} fontSize={fontSize} onClose={() => closeTerminal(id)} /> : null}
        </div>
      ))}

      {quick ? <QuickOpen key={quick.nonce} initial={quick.text} resolve={resolveQuick} onClose={() => setQuick(null)} /> : null}
      {selected ? (
        <FolderPicker
          open={picking}
          onClose={() => setPicking(false)}
          target={selected.target}
          computerName={selected.name}
          fallback={home.repos.filter((repo) => repo.kind !== "run").map((repo) => ({ path: repo.path, name: repo.name }))}
          onPick={(folder) => {
            setPicking(false);
            navigate.go(repoHref(selected, folder.path));
          }}
        />
      ) : null}
      {navigate.link}
    </CodeFrame>
  );
}

function ReviewsPanel({ home }: { home: Home }) {
  const [filter, setFilter] = useState<Filter>("needs");
  const [expired, setExpired] = useState(false);
  const local = home.mode === "local";
  // Expired reviews come from this computer's server; otherwise the Welcome's list is filtered here.
  const own = useQuery({ queryKey: ["reviews", filter, true], queryFn: () => api.reviews(filter, true), enabled: local && expired });
  const views = home.states[0]?.views ?? [];
  const rows: HomeReview[] =
    local && expired && own.data
      ? own.data.reviews.map((review) => ({ ...review, place: home.states[0]!.place, href: `/code/review?review=${encodeURIComponent(review.id)}`, repo: repoName(viewFor(review.repoPath, views)) }))
      : home.reviews.filter((review) => (filter === "needs" ? !review.completedAt : filter === "reviewed" ? Boolean(review.completedAt) : true));
  const loading = home.mode === "loading" || home.reviewsLoading || (local && expired && own.isLoading);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[12.5px]">
      <PanelHeader title="Changes to review" />
      <div className="space-y-2 px-2 pb-2">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          label="Which changes"
          options={[
            { id: "needs", label: "To review" },
            { id: "reviewed", label: "Reviewed" },
            { id: "all", label: "All" },
          ]}
        />
        {local ? (
          <label className="flex items-center gap-2 px-1 text-[12px] text-muted">
            <input type="checkbox" checked={expired} onChange={(event) => setExpired(event.target.checked)} className="accent-[rgb(var(--accent-rgb))]" />
            Show expired (older than {home.ttlDays} days)
          </label>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        {loading ? (
          <SkeletonRows count={3} rowClassName="h-9" className="space-y-1.5 px-2" />
        ) : (
          <>
            {(local && expired && own.error ? [{ error: own.error, retry: () => void own.refetch() }] : home.reviewErrors.map((state) => ({ error: state.reviews.error, retry: () => void state.reviews.refetch() }))).map((row, index) => (
              <InlineError key={index} error={row.error} retry={row.retry} />
            ))}
            {rows.length ? (
              <div className="space-y-0.5">
                {rows.map((review) => (
                  <ReviewItem key={`${review.place.key}:${review.id}`} review={review} repo={review.repo} href={review.href} compact />
                ))}
              </div>
            ) : (
              <div className="px-2 py-1 text-muted">{filter === "reviewed" ? "Nothing reviewed yet." : filter === "needs" ? "Nothing to review." : "No agent changes yet."}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
