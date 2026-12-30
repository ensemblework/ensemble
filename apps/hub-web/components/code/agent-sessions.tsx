"use client";

/**
 * The agent's sessions on the left of Code's window (docs/16 §1), as Claude's and Cursor's: the computer shown,
 * New thread, a search, pinned threads, then Projects (Ensemble's own projects made, picked
 * or used here, each with its threads and the folder its new threads start in) and Folders (one per folder
 * a thread works in, with its branch; the window's own folder while a thread there is not sent yet), "No
 * folder" and the agent's worktrees. Group by (beside the search) can put first one group per task, meeting
 * or deliverable the threads work from. Each thread shows its provider logo, title and compact age.
 * The provider logo stays visible while running; state is carried by title styling and accessible labels. Right-click a thread,
 * a project or a folder for what fits it; double-click or F2 renames a thread. Above the foot, the AI plans'
 * usage on that computer (`components/usage/plan-usage.tsx`); at the foot: the theme, the fonts, the shortcuts and the Bin.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isCodeEngine } from "@ensemble/shared-types";
import { CheckSquare, ChevronRight, Copy, ExternalLink, Folder, FolderOpen, FolderPlus, GitBranch, GitFork, House, ListTree, MoreHorizontal, NotebookPen, PackageCheck, PanelLeft, Pin, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { copyText } from "@/components/context-menu/builders";
import { openContextMenu } from "@/components/context-menu/menu-store";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { useToast } from "@/components/toast";
import { Popover, SkeletonRows, cx } from "@/components/ui";
import { api, type AgentsProject, type AgentsTabNode, type CodeSubAgent, type NodeSessionRow, type CodeThread, type TeamChildState } from "@/lib/api";
import { folderName, groupThreads, isLive, sameFolder, shortAgo, THREAD_GROUPINGS, threadGrouping, type ProjectFolder, type ThreadGroup, type ThreadGrouping } from "@/lib/code-agent";
import { recordHref } from "@/lib/ensemble-links";
import { CHILD_STATE_LABEL, childStateOf, childUnfinished, teamFold, teamOpen, type TeamFold } from "@/lib/code-team";
import { MAX_DEPTH, nestThreads, nestedTitle, subAgentRunning, subAgentTitle, treeRows, treeSummary, treeTitle, type NestedThread } from "@/lib/code-tree";
import { usePersistentState } from "@/lib/prefs";
import { useKeyLabel, useLinkNavigate } from "./quick-open";
import { refreshThreads, threadMenu, threadState, useCodeThreads, useDeleteThread, useRenameThread, useSeenThreads } from "./agent-actions";
import { FolderPicker } from "./folder-picker";
import { ShortcutsButton } from "./ide-chrome";
import { PlanUsageStrip } from "@/components/usage/plan-usage";
import { FontsControl, ThemeControl } from "./ide-theme";
import { ProjectPicker, type ProjectChoice } from "./project-picker";
import { NodeSessionsGroup, NodeThreadMark, useAgentsTabNodes } from "./node-sessions";

/** Where a thread works, and the Ensemble project it is in. */
export type ThreadPlace = { deviceId: string | null; folder: string | null; project?: { id: string; name: string } | null };

/** An agent worktree (a run's checkout) the sessions list links to. */
export type WorktreeLink = { path: string; name: string; branch: string | null; at: string | null; href: string };

const SHOWN = 8;

/** A source group's icon and what its menu opens (Group by task, meeting or deliverable). */
const SOURCE_KIND = {
  task: { icon: CheckSquare, open: "Open the task" },
  meeting: { icon: NotebookPen, open: "Open the meeting notes" },
  deliverable: { icon: PackageCheck, open: "Open the deliverable" },
} as const;

/** The Agents sidebar's projects, read again when a thread or a project changes. */
export function useCodeProjects() {
  return useQuery({ queryKey: ["code-projects"], queryFn: api.codeProjects, staleTime: 30_000 });
}

export function AgentSessions({
  selected,
  onVisibleSelected,
  current = null,
  machine = null,
  machineName = "this computer",
  machineSwitch = null,
  repos = [],
  worktrees = [],
  notice = null,
  loading = false,
  onSelect,
  onNew,
  onOpenFolder,
  onBrowse = null,
  onHide,
  viewOnly,
  selectedNodeSession = null,
  onOpenNodeSession,
}: {
  selected: string | null;
  onVisibleSelected?: (id: string | null) => void;
  /** The window's own folder (or a new thread's, not sent yet): it shows, first and marked, with no thread yet. */
  current?: ThreadPlace | null;
  /** Only the threads on this machine (Code shows one at a time); null lists every thread. */
  machine?: { deviceId: string | null; online?: boolean } | null;
  machineName?: string;
  /** The computer Code shows, and the switch to another. */
  machineSwitch?: ReactNode;
  /** The repositories Code knows on that computer: a folder's branch comes from them. */
  repos?: ProjectFolder[];
  /** Run checkouts in Ensemble's workspace, folded under Agent worktrees. */
  worktrees?: WorktreeLink[];
  /** In place of the list: why there are none (no paired computer, the computer offline). */
  notice?: ReactNode;
  loading?: boolean;
  onSelect: (thread: CodeThread) => void;
  /** A new thread: in a place (a folder, a project), or null for a fresh one where the window is. */
  onNew: (place: ThreadPlace | null) => void;
  /** Opens a folder's window (its files and threads); a null folder opens Code's home. */
  onOpenFolder: (place: ThreadPlace) => void;
  /** Open a folder: the folder picker. */
  onBrowse?: (() => void) | null;
  onHide: () => void;
  viewOnly: boolean;
  /** The node's session open in the middle (docs/16 §9 Nodes' sessions). */
  selectedNodeSession?: string | null;
  /** Opens a session a node manages, read-only; without it the Nodes group does not show. */
  onOpenNodeSession?: (row: NodeSessionRow) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const label = useKeyLabel();
  const navigate = useLinkNavigate();
  const threads = useCodeThreads();
  const projects = useCodeProjects();
  const [pinned, setPinned] = usePersistentState<string[]>("ensemble.code.pinned", []);
  const [collapsed, setCollapsed] = usePersistentState<string[]>("ensemble.code.closedGroups", []);
  // Group by: projects and folders, or the task, meeting or deliverable each thread works from (docs/16 §9 The sessions).
  const [groupByStored, setGroupBy] = usePersistentState<ThreadGrouping>("ensemble.code.groupBy", "project");
  const groupBy = threadGrouping(groupByStored);
  const grouping = THREAD_GROUPINGS.find((row) => row.id === groupBy)!;
  // What nests under a thread (its team, forks, sub-agents) shows while one of them is unfinished or it is open; a fold here is kept.
  const [teamsOpen, setTeamsOpen] = usePersistentState<Record<string, TeamFold>>("ensemble.code.teams", {});
  const [subsOpen, setSubsOpen] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [more, setMore] = useState<string[]>([]);
  const [folderFor, setFolderFor] = useState<ThreadGroup | null>(null);
  const { seen } = useSeenThreads();
  const rename = useRenameThread();
  const remove = useDeleteThread((id) => {
    if (id === selected) onNew(null);
  });
  const deviceId = machine?.deviceId ?? current?.deviceId ?? null;
  // The sessions the person's nodes manage: their own in the Nodes group, a thread's as the node's face on it.
  const { nodes } = useAgentsTabNodes(!viewOnly);

  const all = useMemo(() => (threads.data?.threads ?? []).filter((row) => !machine || (row.place.deviceId ?? null) === (machine.deviceId ?? null)), [threads.data, machine?.deviceId]);
  const needle = query.trim().toLowerCase();
  // A team's roles' threads go under their lead and forks under their thread, not in a group of their own (docs/16 §9 The sessions).
  const nested = useMemo(() => nestThreads(needle ? all.filter((row) => row.title.toLowerCase().includes(needle)) : all, new Set(pinned)), [all, needle, pinned]);
  const groups = useMemo(() => {
    const list = groupThreads(nested.top, new Set(pinned), { projects: needle ? [] : projects.data?.projects ?? [], repos, deviceId, current: needle ? null : (current?.folder ?? null), by: groupBy });
    return needle ? list.filter((group) => group.threads.length) : list;
  }, [nested, pinned, needle, projects.data, repos, deviceId, current?.folder, groupBy]);
  const known = new Map((projects.data?.projects ?? []).map((row) => [row.id, row]));

  const refreshProjects = () => {
    void client.invalidateQueries({ queryKey: ["code-projects"] });
    void client.invalidateQueries({ queryKey: ["projects"] });
  };
  /** A project chosen in the picker, in the sidebar from now on: a new Ensemble project, or one that exists. */
  const keepProject = async (choice: ProjectChoice): Promise<AgentsProject> => {
    const { project } = await api.addCodeProject("id" in choice ? { id: choice.id } : { name: choice.name });
    refreshProjects();
    return project;
  };
  const newInProject = (project: Pick<AgentsProject, "id" | "name" | "folder" | "deviceId">) =>
    onNew({ deviceId, folder: project.folder && (project.deviceId ?? null) === deviceId ? project.folder : null, project: { id: project.id, name: project.name } });
  const addProject = useMutation({
    mutationFn: keepProject,
    onSuccess: (project) => newInProject(project),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const setFolder = useMutation({
    mutationFn: ({ id, folder }: { id: string; folder: string | null }) => api.setCodeProjectFolder(id, { folder, deviceId: folder ? deviceId : null }),
    onSuccess: refreshProjects,
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const removeProject = useMutation({
    mutationFn: (id: string) => api.removeCodeProject(id),
    onSuccess: refreshProjects,
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const moveThread = async (thread: CodeThread, choice: ProjectChoice | null) => {
    try {
      const projectId = choice ? ("id" in choice ? choice.id : (await keepProject(choice)).id) : null;
      await api.patchTask(thread.id, { projectId });
      refreshThreads(client, thread.id);
      refreshProjects();
    } catch (error) {
      toast((error as Error).message, { tone: "error" });
    }
  };

  const togglePin = (id: string) => setPinned((list) => (list.includes(id) ? list.filter((row) => row !== id) : [id, ...list].slice(0, 50)));
  const toggleGroup = (key: string) => setCollapsed((list) => (list.includes(key) ? list.filter((row) => row !== key) : [...list, key]));
  // Folding a thread while one nested under it is selected selects the thread, so the fold holds.
  const toggleTeam = (lead: CodeThread, team: CodeThread[], open: boolean) => {
    setTeamsOpen((map) => Object.fromEntries([...Object.entries(map).filter(([key]) => key !== lead.id), [lead.id, teamFold(team, !open)]].slice(-100)));
    if (open && team.some((row) => row.id === selected)) onSelect(lead);
  };

  const rowMenu = (thread: CodeThread) =>
    threadMenu(thread, {
      open: () => onSelect(thread),
      rename: viewOnly ? null : () => setRenaming(thread.id),
      pinned: pinned.includes(thread.id),
      togglePin: () => togglePin(thread.id),
      openFolder: thread.place.folder ? () => onOpenFolder({ deviceId: thread.place.deviceId, folder: thread.place.folder! }) : null,
      newHere: () => onNew({ deviceId: thread.place.deviceId, folder: thread.place.folder, project: thread.project ?? null }),
      project: viewOnly ? null : { current: thread.project?.id ?? null, pick: (choice) => moveThread(thread, choice) },
      remove: () => remove.mutate(thread.id),
      stop: thread.last ? () => void api.stopJob(thread.last!.id).finally(() => refreshThreads(client, thread.id)) : null,
      viewOnly,
      handToNode: !nodes.threads[thread.id],
    });

  const groupByMenu = () => ({
    title: "Group threads by",
    sections: [{ items: THREAD_GROUPINGS.map((row) => ({ id: `group-${row.id}`, label: row.label, checked: row.id === groupBy, run: () => setGroupBy(row.id) })) }],
  });

  const groupMenu = (group: ThreadGroup) => {
    const project = group.projectId ? known.get(group.projectId) ?? null : null;
    const fold = { items: [{ id: "fold", label: collapsed.includes(group.key) ? "Expand" : "Collapse", icon: ChevronRight, run: () => toggleGroup(group.key) }] };
    if (group.kind === "source" && group.source) {
      const href = recordHref(group.source.kind, group.source.id, group.source.note ? "note" : undefined);
      const kind = SOURCE_KIND[group.source.kind];
      return { title: group.label, sections: [...(href ? [{ items: [{ id: "open-source", label: kind.open, icon: ExternalLink, run: () => navigate.go(href) }] }] : []), fold] };
    }
    if (group.kind === "project" && group.projectId) {
      const id = group.projectId;
      return {
        title: group.label,
        sections: [
          {
            items: [
              ...(!viewOnly ? [{ id: "new", label: "New thread in this project", icon: Plus, run: () => newInProject({ id, name: group.label, folder: group.folder, deviceId }) }] : []),
              ...(!viewOnly ? [{ id: "folder", label: group.folder ? "Change its folder" : "Choose a folder for it", icon: FolderOpen, run: () => setFolderFor(group) }] : []),
              ...(!viewOnly && group.folder ? [{ id: "no-folder", label: "Start its threads without a folder", icon: House, run: () => setFolder.mutate({ id, folder: null }) }] : []),
              ...(group.folder ? [{ id: "copy", label: "Copy the folder's path", icon: Copy, run: () => copyText(group.folder!) }] : []),
              { id: "open-project", label: "Open the project", icon: ExternalLink, run: () => navigate.go(`/projects/${id}`) },
            ],
          },
          fold,
          ...(!viewOnly && project && project.threads === 0 ? [{ items: [{ id: "remove", label: "Remove from Agents", icon: X, run: () => removeProject.mutate(id) }] }] : []),
        ],
      };
    }
    return {
      title: group.label,
      sections: [
        {
          items: [
            ...(group.kind !== "pinned" && !viewOnly ? [{ id: "new", label: group.folder ? "New thread in this folder" : "New thread without a folder", icon: Plus, run: () => onNew({ deviceId: group.deviceId, folder: group.folder }) }] : []),
            ...(group.folder ? [{ id: "open", label: "Open the folder", icon: FolderOpen, run: () => onOpenFolder({ deviceId: group.deviceId, folder: group.folder! }) }] : []),
            ...(group.folder ? [{ id: "copy", label: "Copy the folder's path", icon: Copy, run: () => copyText(group.folder!) }] : []),
          ],
        },
        fold,
      ],
    };
  };

  const isCurrent = (group: ThreadGroup) => Boolean(current?.folder) && group.kind === "folder" && sameFolder(group.folder, current?.folder);
  const pinnedGroups = groups.filter((group) => group.kind === "pinned");
  const sourceGroups = groups.filter((group) => group.kind === "source");
  const projectGroups = groups.filter((group) => group.kind === "project");
  const folderGroups = groups.filter((group) => group.kind === "folder" || group.kind === "chats");
  const target = deviceId ? ({ kind: "device", deviceId } as const) : ({ kind: "local" } as const);

  const renderGroup = (group: ThreadGroup) => {
    const shut = collapsed.includes(group.key) && !needle && !group.threads.some((row) => row.id === selected || nested.children.get(row.id)?.some((child) => child.thread.id === selected));
    const open = more.includes(group.key) || Boolean(needle);
    const shown = open ? group.threads : group.threads.slice(0, SHOWN);
    const source = group.kind === "source" && group.source ? group.source : null;
    const Icon = group.kind === "pinned" ? Pin : source ? SOURCE_KIND[source.kind].icon : Folder;
    const here = isCurrent(group);
    const project = group.kind === "project";
    const newPlace: ThreadPlace = project ? { deviceId, folder: group.folder, project: { id: group.projectId!, name: group.label } } : { deviceId: group.deviceId, folder: group.folder };
    return (
      <section key={group.key} className="code-project-group" aria-label={group.label} role="treeitem" aria-expanded={!shut} data-kind={group.kind}>
        <div className="code-project" data-current={here || undefined} onContextMenu={group.kind === "pinned" ? undefined : (event) => openContextMenu(event, () => groupMenu(group))}>
          <button type="button" className="code-project-fold" aria-label={shut ? `Expand ${group.label}` : `Collapse ${group.label}`} onClick={() => toggleGroup(group.key)}>
            <ChevronRight size={12} className={cx("shrink-0 transition-transform", !shut && "rotate-90")} aria-hidden />
          </button>
          <button
            type="button"
            className="code-project-name"
            title={source ? `Threads that work from ${group.label}` : project ? (group.folder ? `${group.label}: new threads start in ${group.folder}` : `${group.label}: new threads start in a new folder in Ensemble's workspace`) : (group.folder ?? (group.kind === "pinned" ? "Pinned threads" : "Threads that work in a new folder in Ensemble's workspace"))}
            aria-current={here ? "true" : undefined}
            onClick={() => (group.kind === "pinned" || source || project ? toggleGroup(group.key) : onOpenFolder({ deviceId: group.deviceId, folder: group.folder }))}
          >
            <Icon size={14} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{group.label}</span>
            {project && group.folder ? <span className="code-project-hint">{folderName(group.folder)}</span> : null}
            {!project && !source && group.branch ? (
              <span className="code-project-branch">
                <GitBranch size={10} aria-hidden /> <span className="truncate">{group.branch}</span>
              </span>
            ) : null}
          </button>
          {group.kind !== "pinned" ? (
            <button type="button" className="code-project-add" title="More" aria-label={`More for ${group.label}`} onClick={(event) => openContextMenu(event, () => groupMenu(group))}>
              <MoreHorizontal size={13} />
            </button>
          ) : null}
          {group.kind !== "pinned" && !source && !viewOnly ? (
            <button type="button" className="code-project-add" title={project ? "New thread in this project" : group.folder ? "New thread in this folder" : "New thread without a folder"} aria-label={`New thread in ${group.label}`} onClick={() => onNew(newPlace)}>
              <Plus size={13} />
            </button>
          ) : null}
        </div>
        {shut ? null : (
          <ul role="group">
            {shown.map((thread) => {
              const below = nested.children.get(thread.id) ?? [];
              const team = below.map((row) => row.thread);
              const roles = below.filter((row) => row.relation === "role").map((row) => row.thread);
              const subs = thread.subAgents ?? [];
              const folds = team.length > 0 || subs.length > 0;
              const fold = teamsOpen[thread.id];
              // A sub-agent at work shows under its thread unless the person folded it.
              const open = folds && (teamOpen(thread, team, selected, fold) || (fold === undefined && subs.some((sub) => subAgentRunning(sub, thread))));
              // Only roles under it: "its team"; else what folds there ("1 fork, 3 sub-agents").
              const summary = roles.length === below.length && !subs.length ? "its team" : treeSummary(thread, below);
              return (
              <li key={thread.id} className={folds ? "code-session-team" : undefined}>
                {renaming === thread.id ? (
                  <RenameRow
                    title={thread.title}
                    onDone={(title) => {
                      setRenaming(null);
                      if (title && title !== thread.title) rename.mutate({ id: thread.id, title });
                    }}
                  />
                ) : (
                  <SessionRow
                    thread={thread}
                    state={threadState(thread, seen, machine?.online)}
                    selected={thread.id === selected}
                    onVisible={thread.id === selected ? onVisibleSelected : undefined}
                    onOpen={() => onSelect(thread)}
                    onRename={viewOnly ? null : () => setRenaming(thread.id)}
                    onDelete={viewOnly ? null : () => remove.mutate(thread.id)}
                    onMenu={(event) => openContextMenu(event, () => rowMenu(thread))}
                    teamWorking={roles.some((row) => childUnfinished(childStateOf(row)))}
                    node={nodes.threads[thread.id] ?? null}
                  />
                )}
                {folds ? (
                  <>
                    {renaming === thread.id ? null : <button type="button" className="code-session-fold" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${summary}`} title={`${open ? "Hide" : "Show"} ${summary}`} onClick={() => toggleTeam(thread, team, open)}>
                      <ChevronRight size={11} className={cx("transition-transform", open && "rotate-90")} aria-hidden />
                    </button>}
                    {open ? (
                      <TreeRows
                        root={thread}
                        below={below}
                        selected={selected}
                        expanded={subsOpen}
                        renaming={renaming}
                        onExpand={(id) => setSubsOpen((list) => (list.includes(id) ? list : [...list, id]))}
                        onOpen={onSelect}
                        onRename={viewOnly ? null : (row) => setRenaming(row.id)}
                        onRenamed={(row, title) => {
                          setRenaming(null);
                          if (title && title !== row.title) rename.mutate({ id: row.id, title });
                        }}
                        onMenu={(row, event) => openContextMenu(event, () => rowMenu(row))}
                      />
                    ) : null}
                  </>
                ) : null}
              </li>
              );
            })}
            {group.threads.length > SHOWN && !needle ? (
              <li>
                <button type="button" className="agent-more" onClick={() => setMore((list) => (list.includes(group.key) ? list.filter((row) => row !== group.key) : [...list, group.key]))}>
                  {open ? "Show fewer" : `Show ${group.threads.length - SHOWN} more`}
                </button>
              </li>
            ) : null}
            {project && !group.threads.length && !needle ? <li className="code-project-empty">No threads yet</li> : null}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="agent-sessions">
      <div className="code-sessions-head">
        <div className="min-w-0 flex-1">
          {machineSwitch ?? <span className="font-semibold">Sessions</span>}
        </div>
        <button type="button" className="icon-btn h-7 w-7 shrink-0" title={`Hide the sessions (${label("mod+b")})`} aria-label="Hide the sessions" onClick={onHide}>
          <PanelLeft size={14} aria-hidden />
        </button>
      </div>
      <div className="space-y-1 px-2 pb-2">
        {viewOnly ? null : (
          <button type="button" className={cx("code-new-thread", selected === null && "is-selected")} onClick={() => onNew(null)} data-testid="code-new-thread">
            <Plus size={15} aria-hidden />
            <span className="flex-1 text-left">New thread</span>
            <kbd className="code-kbd">{label("mod+alt+n")}</kbd>
          </button>
        )}
        <div className="flex items-center gap-1">
        <label className="code-search compound-field min-w-0 flex-1">
          <Search size={13} className="shrink-0 text-faint" aria-hidden />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search threads" aria-label="Search threads" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" />
          {query ? (
            <button type="button" className="text-faint hover:text-ink" aria-label="Clear" onClick={() => setQuery("")}>
              <X size={12} />
            </button>
          ) : null}
        </label>
        <button
          type="button"
          className={cx("icon-btn h-7 w-7 shrink-0", groupBy !== "project" && "text-accent")}
          title={`Group threads by: ${grouping.label}`}
          aria-label={`Group threads by: ${grouping.label}`}
          aria-haspopup="menu"
          onClick={(event) => openContextMenu(event, groupByMenu)}
          data-testid="code-group-by"
        >
          <ListTree size={14} aria-hidden />
        </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-3" role="tree" aria-label="Threads">
        {threads.isLoading || loading ? <div className="px-3 pt-1"><SkeletonRows count={5} rowClassName="h-5" className="space-y-2" /></div> : null}
        {threads.error ? (
          <div className="px-3 text-[12.5px] text-muted">
            {(threads.error as Error).message}{" "}
            <button type="button" className="text-accent hover:underline" onClick={() => void threads.refetch()}>Retry</button>
          </div>
        ) : null}
        {notice ? <div className="px-3 py-1 text-[12.5px] text-muted [overflow-wrap:anywhere]">{notice}</div> : null}
        {pinnedGroups.map(renderGroup)}
        {onOpenNodeSession ? (
          <NodeSessionsGroup
            rows={needle ? nodes.sessions.filter((row) => row.title.toLowerCase().includes(needle) || row.node.name.toLowerCase().includes(needle)) : nodes.sessions}
            selected={selectedNodeSession}
            onOpen={onOpenNodeSession}
          />
        ) : null}
        {sourceGroups.length ? (
          <div className="code-sessions-label">
            <span className="flex-1">{grouping.section}</span>
          </div>
        ) : null}
        {sourceGroups.map(renderGroup)}
        {projectGroups.length || (!viewOnly && !needle) ? (
          <div className="code-sessions-label">
            <span className="flex-1">Projects</span>
            {viewOnly ? null : (
              <Popover
                width={300}
                trigger={(isOpen, toggle) => (
                  <button type="button" className="icon-btn h-6 w-6" aria-haspopup="dialog" aria-expanded={isOpen} title="New project, or one from Projects" aria-label="New project" onClick={toggle} data-testid="code-new-project">
                    <Plus size={13} />
                  </button>
                )}
              >
                {(close) => (
                  <ProjectPicker
                    busy={addProject.isPending}
                    onPick={(choice) => {
                      if (!choice) return;
                      addProject.mutate(choice, { onSettled: close });
                    }}
                  />
                )}
              </Popover>
            )}
          </div>
        ) : null}
        {projectGroups.map(renderGroup)}
        {folderGroups.length || (onBrowse && !viewOnly && !needle) ? (
          <div className="code-sessions-label">
            <span className="flex-1">Folders</span>
            {onBrowse && !viewOnly ? (
              <button type="button" className="icon-btn h-6 w-6" title={`Open a folder (${label("mod+o")})`} aria-label="Open a folder" onClick={onBrowse}>
                <FolderPlus size={13} />
              </button>
            ) : null}
          </div>
        ) : null}
        {folderGroups.map(renderGroup)}
        {threads.data && !groups.length && !loading ? <p className="px-3 py-1 text-[12.5px] text-muted">{needle ? "No thread matches." : "No threads yet. Start one above."}</p> : null}
        {worktrees.length && !needle ? <Worktrees rows={worktrees} /> : null}
      </div>
      {viewOnly ? null : <PlanUsageStrip deviceId={machine?.deviceId ?? null} />}
      <div className="code-sessions-foot">
        <div className="code-foot-tools" role="group" aria-label="Look and keys">
          <ThemeControl compact />
          <FontsControl />
          <ShortcutsButton />
        </div>
        {viewOnly ? null : <ThreadBin machine={machine} />}
      </div>
      <FolderPicker
        open={folderFor !== null}
        onClose={() => setFolderFor(null)}
        target={target}
        computerName={machineName}
        title={folderFor ? `A folder for ${folderFor.label}` : "Pick a folder"}
        action="Use folder"
        fallback={repos.filter((row) => row.kind !== "run").map((row) => ({ path: row.path, name: row.name }))}
        onPick={(picked) => {
          if (folderFor?.projectId) setFolder.mutate({ id: folderFor.projectId, folder: picked.path });
          setFolderFor(null);
        }}
      />
      {navigate.link}
    </div>
  );
}

/** Run checkouts in Ensemble's workspace, folded until opened (remembered), each opening its window. */
function Worktrees({ rows }: { rows: WorktreeLink[] }) {
  const [open, setOpen] = usePersistentState("ensemble.code.worktreesOpen", false);
  return (
    <section className="code-project-group" aria-label="Agent worktrees" data-testid="code-worktrees">
      <div className="code-project">
        <button type="button" className="code-project-fold" aria-label={open ? "Collapse Agent worktrees" : "Expand Agent worktrees"} onClick={() => setOpen(!open)}>
          <ChevronRight size={12} className={cx("shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
        </button>
        <button type="button" className="code-project-name" onClick={() => setOpen(!open)} title="Folders the agent's runs worked in, in Ensemble's workspace">
          <GitBranch size={14} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">Agent worktrees</span>
          <span className="text-[11px] font-normal tabular-nums text-faint">{rows.length}</span>
        </button>
      </div>
      {open ? (
        <ul role="group">
          {rows.map((row) => (
            <li key={row.path}>
              <Link href={row.href} className="code-session" title={row.path}>
                <span className="agent-thread-mark"><Folder size={12} className="text-muted" aria-hidden /></span>
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                {row.branch ? <span className="code-session-model">{row.branch}</span> : null}
                {row.at ? <span className="code-session-time">{shortAgo(row.at)}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Deleted threads, kept 7 days (hub-api `CODE_THREAD_BIN_DAYS`), then gone for good on their own. Each
 * can come back as it was, or go now.
 */
function ThreadBin({ machine }: { machine: { deviceId: string | null } | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const bin = useQuery({ queryKey: ["code-thread-bin"], queryFn: api.codeThreadBin, staleTime: 30_000 });
  const rows = (bin.data?.threads ?? []).filter((row) => !machine || (row.place.deviceId ?? null) === (machine.deviceId ?? null));
  const restore = useMutation({
    mutationFn: (id: string) => api.restoreCodeThread(id),
    onSuccess: () => refreshThreads(client),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  const purge = useMutation({
    mutationFn: (id: string) => api.purgeCodeThread(id),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["code-thread-bin"] }),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
  if (!rows.length) return null;
  return (
    <Popover
      align="right"
      width={256}
      maxHeight={360}
      trigger={(open, toggle) => (
        <button type="button" className={cx("code-foot-bin", open && "is-open")} aria-haspopup="dialog" aria-expanded={open} title="Deleted threads stay here 7 days, then go for good" onClick={toggle} data-testid="agent-bin">
          <Trash2 size={14} aria-hidden />
          <span>Bin</span>
          <span className="tabular-nums text-faint">{rows.length}</span>
        </button>
      )}
    >
      {() => (
        <div className="py-1" aria-label="Bin">
          <div className="flex items-center gap-1.5 px-3 pb-1 pt-1.5 text-[11.5px] text-faint">
            <span className="flex-1">Deleted threads, kept 7 days</span>
          </div>
          <ul>
            {rows.map((thread) => (
              <li key={thread.id} className="code-bin-row">
                <span className="min-w-0 flex-1 truncate" title={thread.title}>{thread.title}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-faint">{thread.purgeAt ? daysLeft(thread.purgeAt) : ""}</span>
                <button type="button" className="icon-btn h-6 w-6" title="Restore" aria-label={`Restore ${thread.title}`} disabled={restore.isPending} onClick={() => restore.mutate(thread.id)}>
                  <RotateCcw size={12} />
                </button>
                <button type="button" className="icon-btn h-6 w-6" title="Delete for good" aria-label={`Delete ${thread.title} for good`} disabled={purge.isPending} onClick={() => purge.mutate(thread.id)}>
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Popover>
  );
}

/** "6d left", "today": how long a thread in the Bin has. */
export function daysLeft(purgeAt: string, now = Date.now()): string {
  const days = Math.ceil((Date.parse(purgeAt) - now) / 86_400_000);
  return days <= 1 ? "today" : `${days}d left`;
}

const STATE_LABEL = { running: "Running", offline: "Offline", queued: "Queued", claimed: "Starting", stopping: "Stopping", waiting_approval: "Needs you", new: "Unread", failed: "Failed", read: "Read" } as const;

/** "claude-opus-5.5" reads as "opus-5.5": the model, without its maker. */
export function shortModel(model: string | null | undefined): string {
  if (!model) return "";
  return model.replace(/^(?:claude|anthropic|openai|google|models)[-/]/i, "").replace(/-\d{8}$/, "");
}

function SessionRow({ thread, state, selected, onVisible, onOpen, onRename, onDelete, onMenu, teamWorking = false, node = null }: { thread: CodeThread; state: keyof typeof STATE_LABEL; selected: boolean; onVisible?: (id: string | null) => void; onOpen: () => void; onRename: (() => void) | null; onDelete: (() => void) | null; onMenu: (event: React.MouseEvent) => void; /** Its team's roles work while it waits. */ teamWorking?: boolean; /** The node that manages its session. */ node?: AgentsTabNode | null }) {
  const status = thread.last?.status;
  const live = status && isLive(status);
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!onVisible || state !== "running" || !row.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => onVisible(entry.isIntersecting ? thread.id : null));
    observer.observe(row.current);
    return () => { observer.disconnect(); onVisible(null); };
  }, [thread.id, state, onVisible]);
  const ago = shortAgo(thread.updatedAt);
  const age = ago.length <= 3 ? ago : `${Math.min(99, Math.floor((Date.now() - Date.parse(thread.updatedAt)) / 31_536_000_000))}y`;
  return (
    <button
      type="button"
      className={cx("code-session", selected && "is-selected")}
      ref={row}
      aria-current={selected ? "true" : undefined}
      title={thread.title}
      onClick={onOpen}
      onDoubleClick={onRename ?? undefined}
      onContextMenu={onMenu}
      onKeyDown={(event) => {
        if (event.key === "F2" && onRename) {
          event.preventDefault();
          onRename();
        } else if ((event.key === "Delete" || (event.key === "Backspace" && (event.metaKey || event.ctrlKey))) && onDelete && !live) {
          event.preventDefault();
          onDelete();
        }
      }}
      data-testid="agent-session"
      data-state={state}
    >
      <span className="agent-thread-mark" title={teamWorking ? `${STATE_LABEL[state]} · Team working` : STATE_LABEL[state]}>
        <ProviderLogo id={thread.last?.engine && isCodeEngine(thread.last.engine) ? thread.last.engine : "ensemble"} size={12} />
      </span>
      <span className={cx("min-w-0 flex-1 truncate", state === "new" && "font-medium text-ink", state === "failed" && "font-medium text-danger", state === "waiting_approval" && "font-medium text-warn")}>
        {thread.title}
        <span className="sr-only">, {STATE_LABEL[state]}{teamWorking ? ", Team working" : ""}</span>
      </span>
      {node ? <NodeThreadMark entry={node} /> : null}
      <time className="code-session-time" dateTime={thread.updatedAt} title={thread.updatedAt}>{age}</time>
    </button>
  );
}

/**
 * What nests under a thread (docs/16 §9 The sessions): its team's roles' threads and its forks, at any depth, each with
 * its state (a role's as the lead's own thread knows it once read, else from its latest run), and the sub-agents each
 * thread's turns started, newest first. A sub-agent opens the thread whose turn started it.
 */
function TreeRows({ root, below, selected, expanded, renaming, onExpand, onOpen, onRename, onRenamed, onMenu }: {
  root: CodeThread;
  below: NestedThread[];
  selected: string | null;
  expanded: readonly string[];
  renaming: string | null;
  onExpand: (threadId: string) => void;
  onOpen: (thread: CodeThread) => void;
  onRename: ((thread: CodeThread) => void) | null;
  onRenamed: (thread: CodeThread, title: string | null) => void;
  onMenu: (thread: CodeThread, event: React.MouseEvent) => void;
}) {
  // The lead's thread, when it has been read: it knows a role waiting on a question. Never fetched from here.
  const detail = useQuery({ queryKey: ["code-thread", root.id], queryFn: () => api.codeThread(root.id), enabled: false });
  const known = new Map((detail.data?.children ?? []).map((row) => [row.id, row.state]));
  const rows = treeRows(root, below, new Set(expanded));
  return (
    <ul role="group" aria-label={`${root.title}: nested sessions`} data-testid="agent-session-team">
      {rows.map((item) => {
        const depth = Math.min(MAX_DEPTH, item.kind === "thread" ? item.row.depth : item.depth);
        if (item.kind === "more") {
          return (
            <li key={item.key} data-depth={depth}>
              <button type="button" className="agent-more is-nested" onClick={() => onExpand(item.owner.id)}>
                Show {item.hidden} more {item.hidden === 1 ? "sub-agent" : "sub-agents"}
              </button>
            </li>
          );
        }
        if (item.kind === "sub") {
          return (
            <li key={item.key} data-depth={depth}>
              <SubAgentRow sub={item.sub} owner={item.owner} onOpen={() => onOpen(item.owner)} />
            </li>
          );
        }
        const { thread, relation } = item.row;
        return (
          <li key={item.key} data-depth={depth}>
            {renaming === thread.id && relation === "fork" ? (
              <RenameRow title={thread.title} onDone={(title) => onRenamed(thread, title)} />
            ) : (
              <ChildRow
                row={item.row}
                state={(relation === "role" ? known.get(thread.id) : undefined) ?? childStateOf(thread)}
                selected={thread.id === selected}
                onOpen={() => onOpen(thread)}
                onRename={relation === "fork" && onRename ? () => onRename(thread) : null}
                onMenu={(event) => onMenu(thread, event)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ChildRow({ row, state, selected, onOpen, onRename, onMenu }: { row: NestedThread; state: TeamChildState; selected: boolean; onOpen: () => void; onRename: (() => void) | null; onMenu: (event: React.MouseEvent) => void }) {
  const { thread, relation, parent } = row;
  const ago = shortAgo(thread.updatedAt);
  const age = ago.length <= 3 ? ago : `${Math.min(99, Math.floor((Date.now() - Date.parse(thread.updatedAt)) / 31_536_000_000))}y`;
  const shown = nestedTitle(row);
  return (
    <button
      type="button"
      className={cx("code-session is-child", selected && "is-selected")}
      aria-current={selected ? "true" : undefined}
      title={relation === "fork" ? `${treeTitle(parent.title, shown)} · a fork` : thread.title}
      onClick={onOpen}
      onDoubleClick={onRename ?? undefined}
      onContextMenu={onMenu}
      onKeyDown={(event) => {
        if (event.key === "F2" && onRename) {
          event.preventDefault();
          onRename();
        }
      }}
      data-testid="agent-session-child"
      data-relation={relation}
      data-state={state}
    >
      <span className="agent-thread-mark" title={CHILD_STATE_LABEL[state]} data-team-state={state}>
        <ProviderLogo id={thread.last?.engine && isCodeEngine(thread.last.engine) ? thread.last.engine : "ensemble"} size={12} />
      </span>
      {relation === "fork" ? <GitFork size={11} className="shrink-0 text-faint" aria-hidden /> : null}
      <span className={cx("min-w-0 flex-1 truncate", state === "failed" ? "text-danger" : state === "needs_you" ? "font-medium text-warn" : "text-faint")}>
        {shown}
        <span className="sr-only">, {relation === "fork" ? `a fork of ${parent.title}, ` : ""}{CHILD_STATE_LABEL[state]}</span>
      </span>
      <time className="code-session-time" dateTime={thread.updatedAt} title={thread.updatedAt}>{age}</time>
    </button>
  );
}

const SUB_AGENT_KIND: Record<CodeSubAgent["kind"], string> = { inside: "Ran inside this session", thread: "A thread of its own", chat: "A chat of its own" };

/** A sub-agent a turn started: what it was for, its agent's mark, and the model when its agent named one. */
function SubAgentRow({ sub, owner, onOpen }: { sub: CodeSubAgent; owner: CodeThread; onOpen: () => void }) {
  const running = subAgentRunning(sub, owner);
  const title = subAgentTitle(sub);
  const ago = shortAgo(sub.at);
  const model = shortModel(sub.model);
  return (
    <button
      type="button"
      className="code-session is-child is-sub"
      title={[treeTitle(owner.title, title), SUB_AGENT_KIND[sub.kind], model].filter(Boolean).join(" · ")}
      onClick={onOpen}
      data-testid="agent-session-sub"
      data-state={running ? "running" : "done"}
    >
      <span className="agent-thread-mark" title={running ? "Running" : "Done"} data-team-state={running ? "running" : "done"}>
        <ProviderLogo id={isCodeEngine(sub.engine) ? sub.engine : "ensemble"} size={11} />
      </span>
      <span className="min-w-0 flex-1 truncate text-faint">
        {title}
        <span className="sr-only">, a sub-agent of {owner.title}, {running ? "Running" : "Done"}</span>
      </span>
      {model ? <span className="code-session-model">{model}</span> : null}
      <time className="code-session-time" dateTime={sub.at} title={sub.at}>{ago.length <= 3 ? ago : ""}</time>
    </button>
  );
}

function RenameRow({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [draft, setDraft] = useState(title);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <div className="px-2 py-0.5">
      <input
        autoFocus
        value={draft}
        maxLength={200}
        aria-label="Thread name"
        className="field h-7 w-full px-2 text-[12.5px]"
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => finish(draft.trim() || null)}
        onKeyDown={(event) => {
          if (event.key === "Enter") finish(draft.trim() || null);
          else if (event.key === "Escape") finish(null);
        }}
      />
    </div>
  );
}
