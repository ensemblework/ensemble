"use client";

/**
 * What can be done with a thread of the Code tab's agent and its turns (docs/16 §9), shared by the
 * sessions list, the thread's header and a turn's right-click: open, rename, pin, open its folder in the
 * editor, start another thread there, stop, delete, and keep a reply on a page with no model involved
 * (an agent block that says where it came from, hub-api pages/agent-output.ts).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { CheckSquare, Copy, ExternalLink, FilePlus2, FileText, Flag, FolderKanban, FolderOpen, GitFork, Hand, Link2, NotebookPen, Pencil, Pin, PinOff, Plus, Search, Square, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { copyText } from "@/components/context-menu/builders";
import type { MenuSpec } from "@/components/context-menu/menu-store";
import { useToast } from "@/components/toast";
import { Spinner, cx } from "@/components/ui";
import { api, type CodeThread, type KeepTarget } from "@/lib/api";
import { usePersistentState } from "@/lib/prefs";
import { isLive, shortAgo } from "@/lib/code-agent";
import { ProjectPicker, type ProjectChoice } from "./project-picker";
import { HandToNodePicker } from "./node-sessions";

/** Every thread, kept fresh while one works. */
export function useCodeThreads() {
  return useQuery({
    queryKey: ["code-threads"],
    queryFn: api.codeThreads,
    staleTime: 5_000,
    refetchInterval: (query) => (query.state.data?.threads?.some((row) => row.last && isLive(row.last.status)) ? 3_000 : 30_000),
  });
}

export function refreshThreads(client: QueryClient, threadId?: string | null) {
  void client.invalidateQueries({ queryKey: ["code-threads"] });
  void client.invalidateQueries({ queryKey: ["code-thread-bin"] });
  if (threadId) void client.invalidateQueries({ queryKey: ["code-thread", threadId] });
}

/** Renaming a thread renames its task; the thread's own list and page read it again. */
export function useRenameThread() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => api.patchTask(id, { title }),
    onSettled: (_data, _error, input) => refreshThreads(client, input.id),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
}

/** Deleting a thread is at once, with Undo: it waits 7 days in the Bin at the foot of the sessions list. */
export function useDeleteThread(onDeleted?: (id: string) => void) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: async (id: string) => {
      // A lead's roles' threads go with it (hub-api services/records.ts), and Undo brings them back with it.
      const team = client.getQueryData<{ threads?: CodeThread[] }>(["code-threads"])?.threads?.some((row) => row.parentId === id) ?? false;
      return { result: await api.deleteTask(id), team };
    },
    onSuccess: ({ result, team }, id) => {
      onDeleted?.(id);
      refreshThreads(client);
      void client.invalidateQueries({ queryKey: ["code-thread-bin"] });
      toast(team ? "Thread and its team moved to the Bin." : "Thread moved to the Bin.", {
        action: result?.undoEntryId ? { label: "Undo", run: () => void api.undo(result.undoEntryId ?? undefined).then(() => refreshThreads(client)).catch((error: Error) => toast(error.message, { tone: "error" })) } : undefined,
      });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
}

export type { KeepTarget };

/**
 * Keeps a turn's reply in Ensemble. `announce`: say where it went, for a reply kept from somewhere it is
 * not on screen (the sessions list); in the thread the turn shows it itself.
 */
export function useKeepTurn(threadId: string) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ jobId, target }: { jobId: string; target: KeepTarget; announce?: boolean }) => api.keepCodeTurn(threadId, { jobId, ...target }),
    onSuccess: (result, input) => {
      void client.invalidateQueries({ queryKey: ["code-thread", threadId] });
      for (const key of [["pages"], ["tasks"], ["meeting-sessions"], ["deliverables"]]) void client.invalidateQueries({ queryKey: key });
      if (input.announce) toast(`Kept on ${result.page.title}.`, { action: { label: "Open", run: () => window.location.assign(result.page.href) } });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });
}

type KeepKind = "page" | "task" | "meeting" | "deliverable";

const KEEP_KINDS: Array<{ id: KeepKind; label: string; icon: typeof FileText }> = [
  { id: "page", label: "Page", icon: FileText },
  { id: "task", label: "Task", icon: CheckSquare },
  { id: "meeting", label: "Meeting", icon: Users },
  { id: "deliverable", label: "Deliverable", icon: Flag },
];

type KeepRowData = { key: string; icon: typeof FileText; label: string; hint?: string; target: KeepTarget };

/**
 * Where to keep a reply, with no model involved: a page, a task (a new one on a board, one the thread
 * mentioned, or any task), meeting notes, or a deliverable. Typing finds one or names a new one.
 */
export function KeepPicker({ threadId, jobId, title, tasks = [], announce = false, initial = "page", onDone }: { threadId: string; jobId: string; title: string; tasks?: Array<{ id: string; label: string }>; announce?: boolean; initial?: KeepKind; onDone: () => void }) {
  const keep = useKeepTurn(threadId);
  const [kind, setKind] = useState<KeepKind>(initial);
  const [query, setQuery] = useState("");
  const [needle, setNeedle] = useState("");
  const [projectId, setProjectId] = usePersistentState<string | null>("ensemble.code.keepProject", null);
  useEffect(() => {
    const timer = window.setTimeout(() => setNeedle(query.trim().toLowerCase()), 200);
    return () => window.clearTimeout(timer);
  }, [query]);
  const pages = useQuery({ queryKey: ["pages", "keep", needle], queryFn: () => (needle ? api.searchPages(needle) : api.pages()), staleTime: 15_000, enabled: kind === "page" });
  const allTasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks, staleTime: 30_000, enabled: kind === "task" });
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects, staleTime: 60_000, enabled: kind === "task" });
  const meetings = useQuery({ queryKey: ["meeting-sessions"], queryFn: api.meetingSessions, staleTime: 30_000, enabled: kind === "meeting" });
  const deliverables = useQuery({ queryKey: ["deliverables", "keep"], queryFn: () => api.deliverables(false), staleTime: 30_000, enabled: kind === "deliverable" });
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle);
  const name = (query.trim() || title).slice(0, 200);
  const activeProjects = (projects.data?.projects ?? []).filter((row) => row.status === "active");
  const project = activeProjects.find((row) => row.id === projectId) ?? null;

  const rows: { make: KeepRowData | null; groups: Array<{ label: string; rows: KeepRowData[] }>; loading: boolean; empty: string } = (() => {
    if (kind === "task") {
      const mentioned = tasks.filter((task) => matches(task.label)).map((task) => ({ key: `m:${task.id}`, icon: CheckSquare, label: task.label, hint: "mentioned", target: { taskId: task.id } as KeepTarget }));
      const seen = new Set(tasks.map((task) => task.id));
      const open = (allTasks.data?.tasks ?? [])
        .filter((task) => !seen.has(task.id) && task.status !== "done" && task.status !== "dropped" && matches(task.title))
        .slice(0, 40)
        .map((task) => ({ key: task.id, icon: CheckSquare, label: task.title, hint: task.status.replace(/_/g, " "), target: { taskId: task.id } as KeepTarget }));
      return {
        make: { key: "new", icon: Plus, label: `New task “${name}”`, hint: project ? project.name : "Inbox", target: { newTask: { title: name, projectId: project?.id ?? null } } },
        groups: [{ label: "Mentioned here", rows: mentioned }, { label: needle ? "Matching tasks" : "Open tasks", rows: open }],
        loading: allTasks.isLoading,
        empty: needle ? "No task matches." : "No open tasks.",
      };
    }
    if (kind === "meeting") {
      const list = (meetings.data?.sessions ?? []).filter((row) => matches(row.title)).slice(0, 40);
      return {
        make: { key: "new", icon: Plus, label: `New meeting notes “${name}”`, target: { newMeeting: { title: name } } },
        groups: [{ label: needle ? "Matching notes" : "Recent notes", rows: list.map((row) => ({ key: row.id, icon: Users, label: row.title || "Meeting notes", hint: shortAgo(row.startedAt), target: { meetingId: row.id } })) }],
        loading: meetings.isLoading,
        empty: needle ? "No meeting notes match." : "No meeting notes yet.",
      };
    }
    if (kind === "deliverable") {
      const list = (deliverables.data?.deliverables ?? []).filter((row) => matches(row.title) || matches(row.project.name)).slice(0, 40);
      return {
        make: null,
        groups: [{ label: needle ? "Matching deliverables" : "Upcoming deliverables", rows: list.map((row) => ({ key: row.id, icon: Flag, label: row.title, hint: row.project.name, target: { deliverableId: row.id } })) }],
        loading: deliverables.isLoading,
        empty: needle ? "No deliverable matches." : "No upcoming deliverables. Add one on a project.",
      };
    }
    const list = (pages.data?.pages ?? []).slice(0, 40);
    return {
      make: { key: "new", icon: FilePlus2, label: `New page “${name}”`, target: { newPage: { title: name } } },
      groups: [{ label: needle ? "Matching pages" : "Recent pages", rows: list.map((page) => ({ key: page.id, icon: FileText, label: page.title || "Untitled", hint: shortAgo(page.updatedAt), target: { pageId: page.id } })) }],
      loading: pages.isLoading,
      empty: needle ? "No page matches." : "No pages yet.",
    };
  })();
  const pick = (target: KeepTarget) => keep.mutate({ jobId, target, announce }, { onSuccess: onDone });
  const first = rows.make ?? rows.groups.flatMap((group) => group.rows)[0] ?? null;
  const placeholder = kind === "deliverable" ? "Find a deliverable" : `Find ${kind === "meeting" ? "meeting notes" : `a ${kind}`}, or name a new one`;
  return (
    <div className="flex w-[320px] max-w-full flex-col" data-testid="keep-picker">
      <div className="mx-1 mt-1 flex gap-0.5 rounded-lg border border-line bg-raised p-0.5" role="tablist" aria-label="Keep it on">
        {KEEP_KINDS.map((row) => {
          const Icon = row.icon;
          return (
            <button key={row.id} type="button" role="tab" aria-selected={kind === row.id} onClick={() => setKind(row.id)} className={cx("flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11.5px]", kind === row.id ? "bg-panel font-medium text-ink shadow-sm" : "text-muted hover:text-ink")}>
              <Icon size={12} aria-hidden /> {row.label}
            </button>
          );
        })}
      </div>
      <label className="compound-field mx-1 mb-1 mt-1.5 flex h-8 items-center gap-1.5 rounded-md border border-line px-2">
        <Search size={13} className="shrink-0 text-faint" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && first) {
              event.preventDefault();
              pick(first.target);
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint"
        />
        {keep.isPending ? <Spinner size={12} /> : null}
      </label>
      {kind === "task" && activeProjects.length ? (
        <label className="mx-1 mb-1 flex items-center gap-2 px-1.5 text-[11.5px] text-muted">
          <span className="shrink-0">New task on</span>
          <select value={project?.id ?? ""} onChange={(event) => setProjectId(event.target.value || null)} className="field h-7 min-w-0 flex-1 px-1.5 text-[12px]" aria-label="Board for a new task">
            <option value="">Inbox</option>
            {activeProjects.map((row) => (
              <option key={row.id} value={row.id}>{row.name}</option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="max-h-[300px] overflow-y-auto py-1" role="listbox" aria-label="Where to keep it">
        {rows.make ? <KeepRow icon={rows.make.icon} label={rows.make.label} hint={rows.make.hint} onPick={() => pick(rows.make!.target)} disabled={keep.isPending} /> : null}
        {rows.groups.map((group) =>
          group.rows.length ? (
            <div key={group.label}>
              <div className="px-2.5 pb-0.5 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">{group.label}</div>
              {group.rows.map((row) => (
                <KeepRow key={row.key} icon={row.icon} label={row.label} hint={row.hint} onPick={() => pick(row.target)} disabled={keep.isPending} />
              ))}
            </div>
          ) : null,
        )}
        {rows.loading ? <div className="flex justify-center py-2"><Spinner size={12} /></div> : null}
        {!rows.loading && !rows.groups.some((group) => group.rows.length) ? <p className="px-2.5 py-1.5 text-[12px] text-muted">{rows.empty}</p> : null}
      </div>
    </div>
  );
}

function KeepRow({ icon: Icon, label, hint, onPick, disabled }: { icon: typeof FileText; label: string; hint?: string; onPick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="option" aria-selected={false} disabled={disabled} onClick={onPick} className={cx("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-hover disabled:opacity-60")}>
      <Icon size={13} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className="max-w-[7rem] shrink-0 truncate text-[11px] text-faint">{hint}</span> : null}
    </button>
  );
}

/** A thread's link: Code's agent with the thread open. */
export const threadHref = (id: string) => `/code?view=agent&thread=${encodeURIComponent(id)}`;

export type ThreadMenuDeps = {
  open: () => void;
  rename: (() => void) | null;
  pinned: boolean;
  togglePin: () => void;
  /** Opens the thread's folder in the editor; null when it has no folder of its own. */
  openFolder: (() => void) | null;
  /** Starts a new thread where this one works. */
  newHere: (() => void) | null;
  /** Moves the thread into an Ensemble project (a new one, or one that exists), or out of its project. */
  project?: { current: string | null; pick: (choice: ProjectChoice | null) => Promise<void> } | null;
  remove: (() => void) | null;
  stop: (() => void) | null;
  viewOnly: boolean;
  /** Offers "Hand to a node" (docs/16 §9): the person has nodes and the thread's session is theirs, not a node's. */
  handToNode?: boolean;
};

/** A thread's right-click menu, in the sessions list and on its tab. A team role's thread is its lead's: open, stop, link. */
export function threadMenu(thread: CodeThread, deps: ThreadMenuDeps): MenuSpec {
  const live = Boolean(thread.last && isLive(thread.last.status));
  const lastReply = thread.last && !live ? thread.last.id : null;
  if (thread.parentId) {
    return {
      title: thread.title,
      sections: [
        {
          items: [
            { id: "open", label: "Open", icon: ExternalLink, run: deps.open },
            ...(live && deps.stop && !deps.viewOnly ? [{ id: "stop", label: "Stop the agent", icon: Square, run: deps.stop }] : []),
            { id: "link", label: "Copy a link to the thread", icon: Link2, run: () => copyText(new URL(threadHref(thread.id), window.location.origin).toString()) },
          ],
        },
      ],
    };
  }
  return {
    title: thread.title,
    sections: [
      {
        items: [
          { id: "open", label: "Open", icon: ExternalLink, run: deps.open },
          ...(deps.rename ? [{ id: "rename", label: "Rename", icon: Pencil, hint: "F2", run: deps.rename }] : []),
          { id: "pin", label: deps.pinned ? "Unpin" : "Pin to the top", icon: deps.pinned ? PinOff : Pin, run: deps.togglePin },
        ],
      },
      {
        items: [
          ...(deps.openFolder ? [{ id: "folder", label: "Open the folder in the editor", icon: FolderOpen, run: deps.openFolder }] : []),
          ...(deps.newHere && !deps.viewOnly ? [{ id: "new-here", label: thread.project ? "New thread in this project" : thread.place.folder ? "New thread in this folder" : "New thread without a folder", icon: Plus, run: deps.newHere }] : []),
          ...(deps.project && !deps.viewOnly
            ? [{
                id: "project",
                label: thread.project ? "Move to another project" : "Move to a project",
                icon: FolderKanban,
                submenu: () => ({
                  width: 300,
                  render: (close: () => void) => (
                    <ProjectPicker
                      current={deps.project!.current}
                      none={deps.project!.current ? "Take it out of the project" : null}
                      onPick={(choice) => {
                        close();
                        void deps.project!.pick(choice);
                      }}
                    />
                  ),
                }),
              }]
            : []),
        ],
      },
      {
        items: [
          ...(lastReply && !deps.viewOnly
            ? [{ id: "keep", label: "Keep the last reply in Ensemble", icon: NotebookPen, submenu: () => ({ width: 320, render: (close: () => void) => <KeepPicker threadId={thread.id} jobId={lastReply} title={thread.title} announce onDone={close} /> }) }]
            : []),
          { id: "link", label: "Copy a link to the thread", icon: Link2, run: () => copyText(new URL(threadHref(thread.id), window.location.origin).toString()) },
        ],
      },
      {
        items: [
          ...(deps.handToNode && thread.last && !deps.viewOnly
            ? [{ id: "hand-to-node", label: "Hand to a node", icon: Hand, submenu: () => ({ width: 300, render: (close: () => void) => <HandToNodePicker threadId={thread.id} onDone={close} /> }) }]
            : []),
          ...(live && deps.stop && !deps.viewOnly ? [{ id: "stop", label: "Stop the agent", icon: Square, run: deps.stop }] : []),
          ...(deps.remove && !deps.viewOnly && !live
            ? [{ id: "delete", label: "Delete thread", icon: Trash2, danger: true, hint: "Del", run: deps.remove }]
            : []),
        ],
      },
    ],
  };
}

export type TurnMenuDeps = {
  reply: string;
  message: string;
  threadId: string;
  jobId: string;
  title: string;
  tasks: Array<{ id: string; label: string }>;
  runId: string | null;
  reviewHref: string | null;
  quote: () => void;
  again: (() => void) | null;
  /** A new thread from this turn: its first message starts a new session with a handoff record of the thread so far. */
  fork: (() => void) | null;
  viewOnly: boolean;
  /** Goes to a page of the Hub without reloading it. */
  go: (href: string) => void;
};

/** A turn's right-click menu in the thread. */
export function turnMenu(deps: TurnMenuDeps): MenuSpec {
  return {
    title: "Turn",
    sections: [
      {
        items: [
          ...(deps.reply ? [{ id: "copy-reply", label: "Copy the reply", icon: Copy, run: () => copyText(deps.reply) }] : []),
          { id: "copy-message", label: "Copy the message", icon: Copy, run: () => copyText(deps.message) },
          ...(deps.reply && !deps.viewOnly ? [{ id: "quote", label: "Quote it in a new message", icon: Pencil, run: deps.quote }] : []),
        ],
      },
      {
        items: [
          ...(deps.reply && !deps.viewOnly
            ? [{ id: "keep", label: "Keep the reply in Ensemble", icon: NotebookPen, submenu: () => ({ width: 320, render: (close: () => void) => <KeepPicker threadId={deps.threadId} jobId={deps.jobId} title={deps.title} tasks={deps.tasks} onDone={close} /> }) }]
            : []),
          ...(deps.reviewHref ? [{ id: "review", label: "Review its changes", icon: FolderOpen, run: () => deps.go(deps.reviewHref!) }] : []),
          ...(deps.runId ? [{ id: "run", label: "Open the run", icon: ExternalLink, run: () => deps.go(`/runs?run=${deps.runId}`) }] : []),
        ],
      },
      {
        items: [
          ...(deps.again && !deps.viewOnly ? [{ id: "again", label: "Use this message again", icon: Plus, run: deps.again }] : []),
          ...(deps.fork && !deps.viewOnly ? [{ id: "fork", label: "Fork from here", icon: GitFork, run: deps.fork }] : []),
        ],
      },
    ],
  };
}

/**
 * A thread's tab carries what a bar over the thread would: its name (double-click renames) and its menu
 * (Rename, Pin, the folder in the editor, Stop, Delete…) after the tab's own items (ide.tsx, code-home.tsx).
 */
export function useThreadTabActions(closeThread: (key: string) => void) {
  const client = useQueryClient();
  const toast = useToast();
  const [pinned, setPinned] = usePersistentState<string[]>("ensemble.code.pinned", []);
  const rename = useRenameThread();
  const remove = useDeleteThread((id) => closeThread(id));
  const [renaming, setRenaming] = useState<string | null>(null);
  // The list the window already has; the tab's menu reads it when opened rather than fetching its own.
  const row = (key: string) => client.getQueryData<{ threads?: CodeThread[] }>(["code-threads"])?.threads?.find((thread) => thread.id === key) ?? null;
  const menu = (key: string, tab: MenuSpec["sections"], options: { openFolder?: ((place: { deviceId: string | null; folder: string }) => void) | null; viewOnly?: boolean } = {}): MenuSpec => {
    const thread = row(key);
    if (!thread) return { title: "New thread", sections: tab };
    const live = Boolean(thread.last && isLive(thread.last.status));
    const spec = threadMenu(thread, {
      open: () => undefined,
      rename: options.viewOnly ? null : () => setRenaming(key),
      pinned: pinned.includes(key),
      togglePin: () => setPinned((rows) => (rows.includes(key) ? rows.filter((id) => id !== key) : [key, ...rows])),
      openFolder: thread.place.folder && options.openFolder ? () => options.openFolder!({ deviceId: thread.place.deviceId, folder: thread.place.folder! }) : null,
      newHere: null,
      remove: () => remove.mutate(key),
      stop: live && thread.last
        ? () => {
            void api
              .stopJob(thread.last!.id)
              .catch((error: Error) => toast(error.message, { tone: "error" }))
              .finally(() => refreshThreads(client, key));
          }
        : null,
      viewOnly: Boolean(options.viewOnly),
    });
    const own = spec.sections.map((section) => ({ ...section, items: section.items.filter((item) => item.id !== "open") })).filter((section) => section.items.length);
    return { ...spec, sections: [...tab, ...own] };
  };
  const finishRename = (key: string, title: string | null) => {
    setRenaming(null);
    if (title && title !== row(key)?.title) rename.mutate({ id: key, title });
  };
  // A team role's thread keeps the name its lead gave it.
  return { menu, renaming, startRename: (key: string) => (row(key)?.parentId ? undefined : setRenaming(key)), finishRename, pinned };
}

/** A thread's name being typed in place of its tab's label. Enter or leaving keeps it; Escape keeps the old one. */
export function ThreadNameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [draft, setDraft] = useState(title);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      autoFocus
      value={draft}
      maxLength={200}
      aria-label="Thread name"
      className="field h-6 w-[12rem] min-w-0 px-1.5 text-[12.5px]"
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => finish(draft.trim() || null)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(draft.trim() || null);
        else if (event.key === "Escape") finish(null);
      }}
    />
  );
}

const PRESENCE_MS = 20_000;

/**
 * While Code is visible in this browser tab it says so every 20 s under the tab's own id, so a thread's finished
 * turn does not notify: the thread list shows it instead. `agents`: the Agents tab, where a thread's ask holds
 * its alert in the thread; `editor`: a folder's window, where only the thread it shows holds its asks' alerts. Hidden
 * or left, it says so once: notifications come back, and asks held for the person alert them (hub-api
 * workspace/ask-timers.ts). Another tab's mark is its own.
 */
export function useCodePresence(surface: "agents" | "editor") {
  useEffect(() => {
    // An id of its own, so this view leaving clears only its own mark (a page served over plain http has no randomUUID).
    const tab = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
    const say = (present: boolean) => void api.codePresence(present, tab, surface).catch(() => undefined);
    const beat = () => {
      if (document.visibilityState === "visible") say(true);
    };
    beat();
    const timer = window.setInterval(beat, PRESENCE_MS);
    const onVisibility = () => say(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      say(false);
    };
  }, [surface]);
}

const SEEN_KEEP = 200;

/** The last finished turn read in each thread, in this browser: a finished turn not read yet shows as new. */
export function useSeenThreads() {
  const [seen, setSeen] = usePersistentState<Record<string, string>>("ensemble.code.seen", {});
  const markSeen = (threadId: string, jobId: string) =>
    setSeen((current) => {
      if (current[threadId] === jobId) return current;
      const next = Object.entries({ ...current, [threadId]: jobId }).slice(-SEEN_KEEP);
      return Object.fromEntries(next);
    });
  return { seen, markSeen };
}

export function threadState(thread: Pick<CodeThread, "id" | "last">, seen: Record<string, string>, online = true) {
  const status = thread.last?.status;
  if (!online && (status === "running" || status === "queued" || status === "claimed")) return "offline";
  if (status === "running" || status === "queued" || status === "claimed" || status === "stopping" || status === "waiting_approval") return status;
  if (!thread.last || seen[thread.id] === thread.last.id) return "read";
  return status === "failed" || status === "blocked" || status === "interrupted" ? "failed" : "new";
}

