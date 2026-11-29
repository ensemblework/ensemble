"use client";

/**
 * The agent's sessions on the left of Code's window (docs/16 §1), laid out as Orca's projects (MIT,
 * Copyright (c) 2026 Lovecast Inc.): New thread and a search on top, then the computer shown, pinned
 * threads, one project per folder (the repositories Code knows there and every folder a thread works in,
 * each with its threads under it), "No folder" for threads in a new workspace folder, the agent's
 * worktrees and the Bin. Each thread shows its state, agent, model and how long ago it worked.
 * Right-click a thread or a project for what fits it; double-click or F2 renames a thread.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isCodeEngine } from "@ensemble/shared-types";
import { ChevronRight, CircleAlert, Clock, Copy, FolderGit2, FolderOpen, FolderPlus, GitBranch, Hand, House, PanelLeft, Pin, Plus, RotateCcw, Search, Settings2, Square, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AgentActivityMark } from "../motion/agent-activity-mark";
import { copyText } from "@/components/context-menu/builders";
import { openContextMenu } from "@/components/context-menu/menu-store";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { useToast } from "@/components/toast";
import { SkeletonRows, cx } from "@/components/ui";
import { AgentIcon } from "@/components/agent-icon";
import { api, type CodeThread } from "@/lib/api";
import { groupThreads, isLive, shortAgo, type ProjectFolder, type ThreadGroup } from "@/lib/code-agent";
import { usePersistentState } from "@/lib/prefs";
import { useKeyLabel } from "./quick-open";
import { refreshThreads, threadMenu, threadState, useCodeThreads, useDeleteThread, useRenameThread, useSeenThreads } from "./agent-actions";

export type ThreadPlace = { deviceId: string | null; folder: string | null };

/** An agent worktree (a run's checkout) the sessions list links to. */
export type WorktreeLink = { path: string; name: string; branch: string | null; at: string | null; href: string };

const SHOWN = 8;

export function AgentSessions({
  selected,
  onVisibleSelected,
  current = null,
  machine = null,
  machineSwitch = null,
  projects = [],
  worktrees = [],
  notice = null,
  loading = false,
  onSelect,
  onNew,
  onOpenFolder,
  onBrowse = null,
  onHide,
  footer = null,
  viewOnly,
}: {
  selected: string | null;
  onVisibleSelected?: (id: string | null) => void;
  /** The window's own folder: its project comes first and is marked. */
  current?: ThreadPlace | null;
  /** Only the threads on this machine (Code shows one at a time); null lists every thread. */
  machine?: { deviceId: string | null; online?: boolean } | null;
  /** The computer Code shows, and the switch to another. */
  machineSwitch?: ReactNode;
  /** The repositories Code knows on that computer: each is a project even before a thread works there. */
  projects?: ProjectFolder[];
  /** Run checkouts in Ensemble's workspace, folded under Agent worktrees. */
  worktrees?: WorktreeLink[];
  /** In place of the projects: why there are none (no paired computer, the computer offline). */
  notice?: ReactNode;
  loading?: boolean;
  onSelect: (thread: CodeThread) => void;
  onNew: (place: ThreadPlace | null) => void;
  /** Opens a project's window (its files and threads); a null folder opens Code's home. */
  onOpenFolder: (place: ThreadPlace) => void;
  /** Open a folder: the folder picker. */
  onBrowse?: (() => void) | null;
  onHide: () => void;
  footer?: ReactNode;
  viewOnly: boolean;
}) {
  const client = useQueryClient();
  const label = useKeyLabel();
  const threads = useCodeThreads();
  const [pinned, setPinned] = usePersistentState<string[]>("ensemble.code.pinned", []);
  const [collapsed, setCollapsed] = usePersistentState<string[]>("ensemble.code.closedGroups", []);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [more, setMore] = useState<string[]>([]);
  const { seen } = useSeenThreads();
  const rename = useRenameThread();
  const remove = useDeleteThread((id) => {
    if (id === selected) onNew(current);
  });

  const all = useMemo(() => (threads.data?.threads ?? []).filter((row) => !machine || (row.place.deviceId ?? null) === (machine.deviceId ?? null)), [threads.data, machine?.deviceId]);
  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const shown = needle ? all.filter((row) => row.title.toLowerCase().includes(needle)) : all;
    const list = groupThreads(shown, new Set(pinned), { repos: needle ? [] : projects, deviceId: machine?.deviceId ?? current?.deviceId ?? null, current: current?.folder ?? null });
    return needle ? list.filter((group) => group.threads.length) : list;
  }, [all, pinned, needle, projects, machine?.deviceId, current?.deviceId, current?.folder]);

  const togglePin = (id: string) => setPinned((list) => (list.includes(id) ? list.filter((row) => row !== id) : [id, ...list].slice(0, 50)));
  const toggleGroup = (key: string) => setCollapsed((list) => (list.includes(key) ? list.filter((row) => row !== key) : [...list, key]));

  const rowMenu = (thread: CodeThread) =>
    threadMenu(thread, {
      open: () => onSelect(thread),
      rename: viewOnly ? null : () => setRenaming(thread.id),
      pinned: pinned.includes(thread.id),
      togglePin: () => togglePin(thread.id),
      openFolder: thread.place.folder ? () => onOpenFolder({ deviceId: thread.place.deviceId, folder: thread.place.folder! }) : null,
      newHere: () => onNew(thread.place),
      remove: () => remove.mutate(thread.id),
      stop: thread.last ? () => void api.stopJob(thread.last!.id).finally(() => refreshThreads(client, thread.id)) : null,
      viewOnly,
    });

  const groupMenu = (group: ThreadGroup) => ({
    title: group.label,
    sections: [
      {
        items: [
          ...(group.kind !== "pinned" && !viewOnly ? [{ id: "new", label: group.folder ? "New thread in this project" : "New thread without a folder", icon: Plus, run: () => onNew({ deviceId: group.deviceId, folder: group.folder }) }] : []),
          ...(group.folder ? [{ id: "open", label: "Open the project", icon: FolderOpen, run: () => onOpenFolder({ deviceId: group.deviceId, folder: group.folder! }) }] : []),
          ...(group.folder ? [{ id: "copy", label: "Copy the folder's path", icon: Copy, run: () => copyText(group.folder!) }] : []),
        ],
      },
      { items: [{ id: "fold", label: collapsed.includes(group.key) ? "Expand" : "Collapse", icon: ChevronRight, run: () => toggleGroup(group.key) }] },
    ],
  });

  const isCurrent = (group: ThreadGroup) => Boolean(current) && group.kind !== "pinned" && (group.folder ?? null) === (current?.folder ?? null);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="agent-sessions">
      <div className="code-sessions-head">
        <AgentIcon size={15} className="shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold">Agents</span>
        <button type="button" className="icon-btn h-7 w-7" title={`Hide the sessions (${label("mod+b")})`} aria-label="Hide the sessions" onClick={onHide}>
          {<PanelLeft size={14} />}
        </button>
      </div>
      <div className="space-y-1 px-2 pb-2">
        {viewOnly ? null : (
          <button type="button" className={cx("code-new-thread", selected === null && "is-selected")} onClick={() => onNew(current)} data-testid="code-new-thread">
            <Plus size={15} aria-hidden />
            <span className="flex-1 text-left">New thread</span>
            <kbd className="code-kbd">{label("mod+alt+n")}</kbd>
          </button>
        )}
        <label className="code-search compound-field">
          <Search size={13} className="shrink-0 text-faint" aria-hidden />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search threads" aria-label="Search threads" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" />
          {query ? (
            <button type="button" className="text-faint hover:text-ink" aria-label="Clear" onClick={() => setQuery("")}>
              <X size={12} />
            </button>
          ) : null}
        </label>
      </div>
      <div className="code-sessions-label">
        <span className="flex-1">Projects</span>
        {onBrowse && !viewOnly ? (
          <button type="button" className="icon-btn h-6 w-6" title={`Open a folder (${label("mod+o")})`} aria-label="Open a folder" onClick={onBrowse}>
            <FolderPlus size={13} />
          </button>
        ) : null}
      </div>
      {machineSwitch ? <div className="px-2 pb-1">{machineSwitch}</div> : null}
      <div className="min-h-0 flex-1 overflow-y-auto pb-3" role="tree" aria-label="Threads">
        {threads.isLoading || loading ? <div className="px-3 pt-1"><SkeletonRows count={5} rowClassName="h-5" className="space-y-2" /></div> : null}
        {threads.error ? (
          <div className="px-3 text-[12.5px] text-muted">
            {(threads.error as Error).message}{" "}
            <button type="button" className="text-accent hover:underline" onClick={() => void threads.refetch()}>Retry</button>
          </div>
        ) : null}
        {notice ? <div className="px-3 py-1 text-[12.5px] text-muted [overflow-wrap:anywhere]">{notice}</div> : null}
        {threads.data && !groups.length && !loading ? <p className="px-3 py-1 text-[12.5px] text-muted">{needle ? "No thread matches." : "No threads yet. Start one above."}</p> : null}
        {groups.map((group) => {
          const shut = collapsed.includes(group.key) && !needle && !group.threads.some((row) => row.id === selected);
          const open = more.includes(group.key) || Boolean(needle);
          const shown = open ? group.threads : group.threads.slice(0, SHOWN);
          const Icon = group.kind === "pinned" ? Pin : group.folder ? FolderGit2 : House;
          const here = isCurrent(group);
          return (
            <section key={group.key} className="code-project-group" aria-label={group.label} role="treeitem" aria-expanded={!shut}>
              <div className="code-project" data-current={here || undefined} onContextMenu={(event) => openContextMenu(event, () => groupMenu(group))}>
                <button type="button" className="code-project-fold" aria-label={shut ? `Expand ${group.label}` : `Collapse ${group.label}`} onClick={() => toggleGroup(group.key)}>
                  <ChevronRight size={12} className={cx("shrink-0 transition-transform", !shut && "rotate-90")} aria-hidden />
                </button>
                <button
                  type="button"
                  className="code-project-name"
                  title={group.folder ?? (group.kind === "pinned" ? "Pinned threads" : "Threads that work in a new folder in Ensemble's workspace")}
                  aria-current={here ? "true" : undefined}
                  onClick={() => (group.kind === "pinned" ? toggleGroup(group.key) : onOpenFolder({ deviceId: group.deviceId, folder: group.folder }))}
                >
                  <Icon size={14} className="shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{group.label}</span>
                  {group.branch ? (
                    <span className="code-project-branch">
                      <GitBranch size={10} aria-hidden /> <span className="truncate">{group.branch}</span>
                    </span>
                  ) : null}
                </button>
                {group.kind !== "pinned" && !viewOnly ? (
                  <button type="button" className="code-project-add" title={group.folder ? "New thread in this project" : "New thread without a folder"} aria-label={`New thread in ${group.label}`} onClick={() => onNew({ deviceId: group.deviceId, folder: group.folder })}>
                    <Plus size={13} />
                  </button>
                ) : null}
              </div>
              {shut ? null : (
                <ul role="group">
                  {shown.map((thread) => (
                    <li key={thread.id}>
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
                        />
                      )}
                    </li>
                  ))}
                  {group.threads.length > SHOWN && !needle ? (
                    <li>
                      <button type="button" className="agent-more" onClick={() => setMore((list) => (list.includes(group.key) ? list.filter((row) => row !== group.key) : [...list, group.key]))}>
                        {open ? "Show fewer" : `Show ${group.threads.length - SHOWN} more`}
                      </button>
                    </li>
                  ) : null}
                </ul>
              )}
            </section>
          );
        })}
        {worktrees.length && !needle ? <Worktrees rows={worktrees} /> : null}
        {viewOnly ? null : <ThreadBin machine={machine} />}
      </div>
      {footer ? <div className="code-sessions-foot">{footer}</div> : null}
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
                <span className="agent-thread-mark"><FolderOpen size={12} className="text-muted" aria-hidden /></span>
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

/** The sessions list's foot: where Code's folders are set, or the computers paired. */
export function SessionsFooter({ local }: { local: boolean }) {
  return (
    <Link href={local ? "/settings#terminal" : "/settings#devices"} className="code-sessions-link">
      <Settings2 size={13} aria-hidden /> {local ? "Folders Code can use" : "Your computers"}
    </Link>
  );
}

/**
 * Deleted threads, kept 7 days (hub-api `CODE_THREAD_BIN_DAYS`), then gone for good on their own. Each
 * can come back as it was, or go now.
 */
function ThreadBin({ machine }: { machine: { deviceId: string | null } | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = usePersistentState("ensemble.code.binOpen", false);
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
    <section className="code-project-group mt-2 border-t border-line pt-1" aria-label="Bin" data-testid="agent-bin">
      <button type="button" className="code-project code-project-name w-full" aria-expanded={open} onClick={() => setOpen(!open)} title="Deleted threads stay here 7 days, then go for good">
        <ChevronRight size={12} className={cx("shrink-0 text-faint transition-transform", open && "rotate-90")} aria-hidden />
        <Trash2 size={14} className="shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">Bin</span>
        <span className="text-[11px] font-normal tabular-nums text-faint">{rows.length}</span>
      </button>
      {open ? (
        <ul>
          {rows.map((thread) => (
            <li key={thread.id} className="group flex h-7 items-center gap-1 pl-[34px] pr-1.5 text-[12.5px]">
              <span className="min-w-0 flex-1 truncate text-muted" title={thread.title}>{thread.title}</span>
              <span className="shrink-0 text-[11px] text-faint group-hover:hidden">{thread.purgeAt ? daysLeft(thread.purgeAt) : ""}</span>
              <button type="button" className="icon-btn hidden h-6 w-6 group-hover:inline-flex focus-visible:inline-flex" title="Restore" aria-label={`Restore ${thread.title}`} disabled={restore.isPending} onClick={() => restore.mutate(thread.id)}>
                <RotateCcw size={12} />
              </button>
              <button type="button" className="icon-btn hidden h-6 w-6 group-hover:inline-flex focus-visible:inline-flex" title="Delete for good" aria-label={`Delete ${thread.title} for good`} disabled={purge.isPending} onClick={() => purge.mutate(thread.id)}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** "6d left", "today": how long a thread in the Bin has. */
export function daysLeft(purgeAt: string, now = Date.now()): string {
  const days = Math.ceil((Date.parse(purgeAt) - now) / 86_400_000);
  return days <= 1 ? "today" : `${days}d left`;
}

const STATE_LABEL = { running: "Running", offline: "Offline", queued: "Queued", claimed: "Starting", stopping: "Stopping", waiting_approval: "Needs you", new: "Unread", failed: "Failed", read: "Read" } as const;
const STATE_ICON = { offline: Clock, queued: Clock, claimed: Clock, stopping: Square, waiting_approval: Hand, failed: CircleAlert };

/** "claude-opus-5.5" reads as "opus-5.5": the model, without its maker. */
export function shortModel(model: string | null | undefined): string {
  if (!model) return "";
  return model.replace(/^(?:claude|anthropic|openai|google|models)[-/]/i, "").replace(/-\d{8}$/, "");
}

function SessionRow({ thread, state, selected, onVisible, onOpen, onRename, onDelete, onMenu }: { thread: CodeThread; state: keyof typeof STATE_LABEL; selected: boolean; onVisible?: (id: string | null) => void; onOpen: () => void; onRename: (() => void) | null; onDelete: (() => void) | null; onMenu: (event: React.MouseEvent) => void }) {
  const status = thread.last?.status;
  const live = status && isLive(status);
  const Icon = state !== "read" && state !== "running" && state !== "new" ? STATE_ICON[state] : null;
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!onVisible || state !== "running" || !row.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => onVisible(entry.isIntersecting ? thread.id : null));
    observer.observe(row.current);
    return () => { observer.disconnect(); onVisible(null); };
  }, [thread.id, state, onVisible]);
  const model = shortModel(thread.last?.model);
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
      <span className="agent-thread-mark" title={STATE_LABEL[state]}>
        <AgentActivityMark size="micro" kind={state === "running" ? "infinity" : null} />
        {Icon ? <Icon size={12} className={cx("agent-state-icon", state === "failed" ? "text-danger" : state === "waiting_approval" ? "text-warn" : "text-muted")} aria-hidden /> : <span className="code-session-dot agent-state-icon" data-state={state} aria-hidden />}
      </span>
      {thread.last?.engine && isCodeEngine(thread.last.engine) ? <ProviderLogo id={thread.last.engine} size={12} /> : null}
      <span className={cx("min-w-0 flex-1 truncate", (state === "new" || state === "failed" || state === "waiting_approval") && "font-medium text-ink")}>
        {thread.title}
        <span className="sr-only">, {STATE_LABEL[state]}</span>
      </span>
      {model ? <span className="code-session-model" title={thread.last?.model}>{model}</span> : null}
      <span className="code-session-time">{live || state === "failed" || state === "waiting_approval" ? STATE_LABEL[state] : shortAgo(thread.updatedAt)}</span>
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
