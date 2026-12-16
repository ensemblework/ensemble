"use client";
import { useAssistantSurface } from "@/lib/assistant-surface";

import {
  DndContext,
  closestCorners,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Ellipsis, FilePlus2, LayoutGrid, Plus, X } from "lucide-react";
import Link from "next/link";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BoardDragOverlay, useBoardDragSensors, useBoardMotion, useBoardMoveMotion } from "@/components/motion/board-drag/board-drag-dnd-kit";
import { api, currentShare, type Owner, type Priority, type TaskRecord, type TaskStatus } from "@/lib/api";
import { usePeek } from "../shell/peek";
import { useToast } from "../toast";
import { useWarmEditors } from "@/lib/warm";
import { STATUS, plural } from "@/lib/format";
import { Held } from "@/components/motion/held";
import { SearchQuery } from "@/components/motion/search-query";
import { MenuItem, Popover, Skeleton, useOverflowRight } from "../ui";
import { LoadError } from "../load-error";
import { ShareButton } from "../sharing/share-dialog";
import { AskNodeButton } from "../nodes/ask-node";
import { PagePeople } from "../sharing/page-people";

import { CardBody, SortableCard, type BoardCardMotion } from "./task-card";
import { BoardColumn } from "./board-column";
import { BoardInsights } from "./insights";
import { focusLabel, IN_PROGRESS_STATUSES, matchesFocus, type BoardFocus } from "./insight-data";
import "../desk/desk.css";
import "./insights.css";
import { CreateTaskDialog } from "./create-task-dialog";
import { BoardImport } from "../app-items/board-import";
import { useSpaceAccess } from "@/lib/access";
import type { LayoutPayload } from "@/lib/server-layout";
import { useStoredChoice } from "@/lib/prefs";
import { taskPersonId, useSpacePeople } from "@/lib/space-people";
import { PRIORITY, PRIORITY_ORDER, PRIORITY_RANK } from "@/lib/format";
import { CustomBoards } from "./custom-boards";

const StillCustomBoards = memo(CustomBoards);

type ColumnId = "proposed" | "todo" | "in_progress" | "done";

const COLUMNS: Array<{ id: ColumnId; statuses: TaskStatus[]; drop: TaskStatus; pill: TaskStatus }> = [
  { id: "proposed", statuses: ["proposed"], drop: "proposed", pill: "proposed" },
  { id: "todo", statuses: ["todo"], drop: "todo", pill: "todo" },
  { id: "in_progress", statuses: IN_PROGRESS_STATUSES, drop: "in_progress", pill: "in_progress" },
  { id: "done", statuses: ["done"], drop: "done", pill: "done" },
];

const columnOf = (status: TaskStatus): ColumnId | null =>
  COLUMNS.find((column) => column.statuses.includes(status))?.id ?? null;

/** Same identity on every render, always calls the latest `fn`. For event handlers passed to memoised children. */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

function columnsFromTasks(rows: TaskRecord[], completedVisible: number): Record<ColumnId, string[]> {
  const next: Record<ColumnId, string[]> = { proposed: [], todo: [], in_progress: [], done: [] };
  for (const task of rows) {
    const column = columnOf(task.status);
    if (column) next[column].push(task.id);
  }
  next.done = next.done
    .map((id) => rows.find((task) => task.id === id))
    .filter((task): task is TaskRecord => Boolean(task))
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, completedVisible)
    .map((task) => task.id);
  return next;
}

/**
 * Memoised, with stable callbacks from Board: while a card is in the air the board re-renders on every
 * column change, and only the two columns whose cards changed should render again.
 */
const Column = memo(function Column({
  id,
  pill,
  drop,
  ids,
  tasks,
  activeId,
  over,
  motion,
  onOpen,
  onCreate,
  moreHref,
  picked,
  onToggleSelect,
  onDelete,
  filtered = false,
}: {
  id: ColumnId;
  pill: TaskStatus;
  /** The status a new task in this column gets. */
  drop: TaskStatus;
  ids: string[];
  tasks: Map<string, TaskRecord>;
  activeId: string | null;
  /** Another column is the drop target. "deny" is reserved for a column that refuses the card. */
  over?: "yes" | "deny";
  motion: BoardCardMotion;
  onOpen: (id: string) => void;
  onCreate: (status: TaskStatus) => void;
  moreHref?: string;
  picked: string[];
  onToggleSelect: (id: string) => void;
  onDelete?: (id: string) => void;
  /** A search or filter is hiding cards, so an empty column says that rather than its usual hint. */
  filtered?: boolean;
}) {
  const label = STATUS[pill].label;
  return (
    <BoardColumn
      id={id}
      label={label}
      name={label}
      count={ids.length}
      over={over}
      createLabel="New task"
      onCreate={() => onCreate(drop)}
      empty={filtered ? "No tasks match." : id === "proposed" ? "A place for ideas before you commit." : id === "in_progress" ? "The next task you start will land here." : id === "done" ? "Finished work lands here." : "Ready when you are."}
      footer={moreHref ? <Link href={moreHref} className="px-2 py-1 text-[12px] text-accent hover:underline">All completed</Link> : null}
    >
      <SortableContext id={id} items={ids} strategy={verticalListSortingStrategy}>
        {ids.map((taskId) => {
          const task = tasks.get(taskId);
          return task ? (
            <SortableCard
              key={taskId}
              task={task}
              active={activeId === taskId}
              selected={picked.includes(taskId)}
              motion={motion}
              onOpen={onOpen}
              onToggleSelect={onToggleSelect}
              onDelete={onDelete}
            />
          ) : null;
        })}
      </SortableContext>
    </BoardColumn>
  );
});

export function Board({ initialBoardLayout = null }: { initialBoardLayout?: LayoutPayload | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const peek = usePeek();
  useWarmEditors("peek");
  const [boardScroll, boardMore] = useOverflowRight();
  const tasks = useQuery({ queryKey: ["tasks", "board"], queryFn: api.boardTasks });
  const pages = useQuery({ queryKey: ["pages"], queryFn: api.pages });
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, staleTime: 60_000 });
  const completedVisible = settings.data?.settings.completedVisible ?? 5;
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState<Owner | "all">("all");
  const [priority, setPriority] = useState<Priority | "all">("all");
  // Most urgent first by default; "manual" keeps the order cards were dragged into.
  const [order, setOrder] = useStoredChoice<"priority" | "manual">("ensemble.board.order", "priority", ["priority", "manual"]);
  const people = useSpacePeople();
  // Filtering by nodes and crews is offered once the board has a task with one.
  const withNodes = owner === "node" || (tasks.data?.tasks ?? []).some((task) => task.owner === "node");
  const [dragId, setDragId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [layoutEdit, setLayoutEdit] = useState(false);
  const [collapsed, setCollapsed] = useStoredChoice<boolean>("ensemble.board.collapsed", false);
  const [focus, setFocus] = useState<BoardFocus | null>(null);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const access = useSpaceAccess();
  const [insightNow, setInsightNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setInsightNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  const togglePick = useCallback((id: string) => setPicked((current) => (current.includes(id) ? current.filter((row) => row !== id) : [...current, id])), []);
  const origin = useRef<ColumnId | null>(null);
  const createGuard = useRef(false);

  const byId = useMemo(() => new Map((tasks.data?.tasks ?? []).map((task) => [task.id, task])), [tasks.data]);

  // Links such as /board?q=%23design (import summaries) and Today's /board?due=today open the board already filtered.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (q) setSearch(q);
    const due = params.get("due");
    if (due === "today") setFocus({ kind: "due-today" });
    else if (due === "overdue") setFocus({ kind: "overdue" });
  }, []);

  const baseVisible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const label = needle.startsWith("#") ? needle.slice(1).trim() : null;
    return (tasks.data?.tasks ?? [])
      .filter((task) => {
        if (priority !== "all" && task.priority !== priority) return false;
        if (owner === "all") return true;
        // "Me" is whoever is looking: in a shared space, only the tasks that are with you.
        if (owner === "me") return task.owner === "me" && (taskPersonId(task, people.ownerId) ?? people.me) === people.me;
        return task.owner === owner;
      })
      .filter((task) => {
        if (!needle) return true;
        const labels = (task.labels ?? []).map((value) => value.toLowerCase());
        if (label !== null) return labels.some((value) => value === label || (label.length > 0 && value.startsWith(label)));
        return task.title.toLowerCase().includes(needle) || labels.some((value) => value.includes(needle));
      })
      .sort((a, b) => (order === "priority" ? (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) : 0) || a.boardOrder - b.boardOrder);
  }, [tasks.data, search, owner, priority, order, people.me, people.ownerId]);
  const visible = useMemo(() => baseVisible.filter((task) => matchesFocus(task, focus, people, insightNow)), [baseVisible, focus, people.me, people.ownerId, insightNow]);
  // From the data the first render has (cached on a return to the board), so the columns are never drawn empty first.
  const [columns, setColumns] = useState<Record<ColumnId, string[]>>(() => columnsFromTasks(visible, completedVisible));
  useAssistantSurface("/board", { kind: "board", filters: { search, owner, priority, order, focus: focus ? JSON.stringify(focus) : null, totalVisible: visible.length }, selectedIds: picked.slice(0, 100), visibleIds: visible.slice(0, 100).map(task => task.id) });

  const draggingRef = useRef(false);
  draggingRef.current = dragId !== null;
  // Sync from the server only while nobody is dragging. Depending on dragId here
  // would put the card back in its old column for a frame before the optimistic update lands,
  // and that jump would play as an agent move.
  useEffect(() => {
    if (draggingRef.current) return;
    setColumns(columnsFromTasks(visible, completedVisible));
  }, [visible, completedVisible]);

  const boardRef = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const track = (event: PointerEvent) => {
      pointer.current.x = event.clientX;
      pointer.current.y = event.clientY;
    };
    window.addEventListener("pointermove", track, { passive: true });
    window.addEventListener("pointerdown", track, { passive: true });
    return () => {
      window.removeEventListener("pointermove", track);
      window.removeEventListener("pointerdown", track);
    };
  }, []);
  const sensors = useBoardDragSensors();
  const titleOf = useCallback((id: UniqueIdentifier) => byId.get(String(id))?.title ?? "Task", [byId]);
  const motion = useBoardMotion(titleOf);
  const moveMotion = useBoardMoveMotion(
    boardRef,
    dragId !== null,
    currentShare() ? `share:${currentShare()}` : shell.data?.space?.id ?? shell.data?.user.id ?? null,
    visible.map((task) => ({ id: task.id, column: columnOf(task.status), key: `${task.status}:${task.boardOrder}:${task.priority}` })),
  );
  const [overColumn, setOverColumn] = useState<ColumnId | null>(null);
  const [overlayWidth, setOverlayWidth] = useState(248);
  // Freeze each column's painted height while a card is in the air. A shrink
  // mid-drag changes the page scroll height and dnd-kit then autoscrolls the
  // other way, which looks like the board bouncing top to bottom.
  useLayoutEffect(() => {
    const root = boardRef.current;
    if (!root || !dragId) return;
    const columns = [...root.querySelectorAll<HTMLElement>(".board-column")];
    columns.forEach((node) => {
      node.style.minHeight = `${node.getBoundingClientRect().height}px`;
    });
    const main = root.closest("main");
    if (main instanceof HTMLElement) main.style.overflowAnchor = "none";
    return () => {
      columns.forEach((node) => {
        node.style.minHeight = "";
      });
      if (main instanceof HTMLElement) main.style.overflowAnchor = "";
    };
  }, [dragId]);
  const canScroll = useCallback((element: Element) => {
    if (!(element instanceof HTMLElement)) return false;
    if (element.hasAttribute("data-board-hscroll")) return true;
    if (element.hasAttribute("data-column") || element.hasAttribute("data-bdg-list")) {
      return element.scrollHeight > element.clientHeight + 2 || element.scrollWidth > element.clientWidth + 2;
    }
    const doc = element.ownerDocument;
    const page = element === doc.scrollingElement || element === doc.documentElement || element === doc.body || element.tagName === "MAIN";
    if (!page) return false;
    const edge = 16;
    const y = pointer.current.y;
    return y <= edge || y >= window.innerHeight - edge;
  }, []);

  const containerOf = (id: string): ColumnId | null => {
    if (id in columns) return id as ColumnId;
    return (Object.keys(columns) as ColumnId[]).find((key) => columns[key].includes(id)) ?? null;
  };

  const move = useMutation({
    mutationFn: (input: { id: string; status: TaskStatus; beforeId: string | null; afterId: string | null }) =>
      api.moveTask(input.id, { status: input.status, beforeId: input.beforeId, afterId: input.afterId }),
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: ["tasks"] });
      const previous = client.getQueryData<{ tasks: TaskRecord[] }>(["tasks", "board"]);
      if (previous) {
        const before = input.beforeId ? previous.tasks.find((task) => task.id === input.beforeId)?.boardOrder : undefined;
        const after = input.afterId ? previous.tasks.find((task) => task.id === input.afterId)?.boardOrder : undefined;
        const order =
          before !== undefined && after !== undefined ? (before + after) / 2 : before !== undefined ? before + 1 : after !== undefined ? after - 1 : undefined;
        client.setQueryData(["tasks", "board"], {
          tasks: previous.tasks.map((task) =>
            task.id === input.id ? { ...task, status: input.status, boardOrder: order ?? task.boardOrder } : task,
          ),
        });
      }
      return { previous };
    },
    // A requested task moved out of Proposed answered its room request: say so.
    onSuccess: (result) => {
      if (result.answered) toast(result.answered);
    },
    onError: (error, _input, context) => {
      if (context?.previous) client.setQueryData(["tasks", "board"], context.previous);
      toast((error as Error).message, { tone: "error" });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["tasks"] });
      void client.invalidateQueries({ queryKey: ["task"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    },
  });

  // The card's trash button: gone from the board at once, back with Undo, back on failure.
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onMutate: async (id) => {
      await client.cancelQueries({ queryKey: ["tasks"] });
      const previous = client.getQueryData<{ tasks: TaskRecord[] }>(["tasks", "board"]);
      if (previous) client.setQueryData(["tasks", "board"], { tasks: previous.tasks.filter((task) => task.id !== id) });
      setPicked((current) => current.filter((row) => row !== id));
      if (peek.peekId === id) peek.close();
      return { previous };
    },
    onError: (error, _id, context) => {
      if (context?.previous) client.setQueryData(["tasks", "board"], context.previous);
      toast((error as Error).message, { tone: "error" });
    },
    onSuccess: (result) => {
      toast("Moved to Trash.", {
        action: result?.undoEntryId
          ? {
              label: "Undo",
              run: () => {
                void api
                  .undo(result.undoEntryId ?? undefined)
                  .then(() => client.invalidateQueries())
                  .catch((error: Error) => toast(error.message, { tone: "error" }));
              },
            }
          : undefined,
      });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["tasks"] });
      void client.invalidateQueries({ queryKey: ["shell"] });
    },
  });

  const created = (task: TaskRecord) => {
    client.setQueryData<{ tasks: TaskRecord[] }>(["tasks", "board"], (current) => ({ tasks: [...(current?.tasks ?? []), task] }));
    setSearch("");
    setOwner("all");
    setPriority("all");
    void client.invalidateQueries({ queryKey: ["tasks"] });
    void client.invalidateQueries({ queryKey: ["shell"] });
    client.setQueryData(["task", task.id], { task });
    peek.open(task.id);
  };

  const create = useMutation({
    mutationFn: (status: TaskStatus) => api.createTask({ title: "Untitled", status }),
    onSuccess: ({ task }) => created(task),
    onError: (error: Error) => toast(error.message, { tone: "error" }),
    onSettled: () => { createGuard.current = false; },
  });
  const createNewTask = useStableCallback((status: TaskStatus) => {
    if (createGuard.current) return;
    createGuard.current = true;
    create.mutate(status);
  });
  const deleteTask = useStableCallback((id: string) => remove.mutate(id));
  const canDelete = access.ready && access.canEdit;
  const who = useMemo(() => ({ me: people.me, ownerId: people.ownerId }), [people.me, people.ownerId]);
  const openIdea = useCallback(() => setIdeaOpen(true), []);
  const addPage = useMutation({
    mutationFn: async (id: string) => {
      const page = await api.standalonePage(id);
      const converted = await api.convertPage("page", id, page.revision);
      return api.task(converted.id);
    },
    onSuccess: ({ task }) => {
      created(task);
      void client.invalidateQueries({ queryKey: ["pages"] });
      void client.invalidateQueries({ queryKey: ["entities"] });
    },
    onError: (error: Error) => toast(error.message, { tone: "error" }),
  });

  const columnFromOver = (over: DragOverEvent["over"]): ColumnId | null => {
    if (!over) return null;
    const sortable = over.data.current?.sortable as { containerId?: UniqueIdentifier } | undefined;
    const raw = sortable?.containerId != null ? String(sortable.containerId) : String(over.id);
    if (raw === "proposed" || raw === "todo" || raw === "in_progress" || raw === "done") return raw;
    return containerOf(String(over.id));
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    setDragId(id);
    origin.current = containerOf(id);
    const node = document.querySelector<HTMLElement>(`[data-bdg-card][data-id="${CSS.escape(id)}"]`);
    const width = node?.getBoundingClientRect().width;
    if (width && width > 40) setOverlayWidth(Math.round(width));
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const hovered = columnFromOver(over);
    setOverColumn((current) => (current === hovered ? current : hovered));
    if (!over) return;
    const from = containerOf(String(active.id));
    const to = containerOf(String(over.id));
    if (!from || !to || from === to) return;
    setColumns((prev) => {
      const source = prev[from].filter((id) => id !== active.id);
      const target = [...prev[to]];
      const overIndex = target.indexOf(String(over.id));
      target.splice(overIndex < 0 ? target.length : overIndex, 0, String(active.id));
      return { ...prev, [from]: source, [to]: target };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    moveMotion.skipNext();
    const id = String(active.id);
    setDragId(null);
    setOverColumn(null);
    if (!over) {
      setColumns(columnsFromTasks(visible, completedVisible));
      return;
    }
    const column = containerOf(id);
    if (!column) return;
    let list = columns[column];
    const overIndex = list.indexOf(String(over.id));
    const activeIndex = list.indexOf(id);
    if (overIndex >= 0 && activeIndex !== overIndex) {
      list = arrayMove(list, activeIndex, overIndex);
      setColumns((prev) => ({ ...prev, [column]: list }));
    }
    const index = list.indexOf(id);
    const task = byId.get(id);
    if (!task) return;
    const spec = COLUMNS.find((row) => row.id === column)!;
    const status = spec.statuses.includes(task.status) ? task.status : spec.drop;
    const beforeId = list[index - 1] ?? null;
    const afterId = list[index + 1] ?? null;
    if (origin.current === column && status === task.status && activeIndex === overIndex) return;
    // A hand-placed card would jump back under the priority sort, so arranging means manual order.
    if (order === "priority" && origin.current === column && activeIndex !== overIndex) setOrder("manual");
    move.mutate({ id, status, beforeId, afterId });
  };

  const count = visible.filter((task) => columnOf(task.status)).length;
  const filtered = Boolean(search.trim() || owner !== "all" || priority !== "all" || focus);
  const clearFilters = () => {
    setSearch("");
    setOwner("all");
    setPriority("all");
    setFocus(null);
  };

  return (
    <div ref={boardRef} className="board-frame flex min-h-full min-w-0 flex-col" data-motion-slot="board.drag" data-dragging={dragId ? "1" : undefined}>
      <div className="board-chrome relative z-20 bg-bg">
      <h1 className="sr-only">{shell.data?.labels?.board || "Task board"}</h1>
      <div className="flex w-full min-w-0 flex-wrap items-center gap-2 px-4 pb-3 pt-4 sm:px-6">
        <SearchQuery
          className="w-full min-w-0 sm:w-64 sm:max-w-sm"
          pill
          overlay
          value={search}
          onValue={setSearch}
          placeholder="Search tasks or #label…"
          label="Search tasks"
          pending={tasks.isLoading && !tasks.data && search.trim().length > 0}
          count={search.trim() ? count : null}
          status="Searching tasks…"
          emptyTitle="No tasks match that search."
          emptyHint="Clear the search to see the whole board."
        />
        <select value={owner} onChange={(event) => setOwner(event.target.value as Owner | "all")} className="field py-1 text-[13px]" aria-label="Owner">
          <option value="all">All owners</option>
          <option value="me">Me</option>
          <option value="agent">Agent</option>
          <option value="unassigned">Unassigned</option>
          {withNodes ? <option value="node">Nodes and crews</option> : null}
        </select>
        <select
          value={priority}
          onChange={(event) => setPriority(event.target.value as Priority | "all")}
          className="field py-1 text-[13px]"
          aria-label="Priority"
        >
          <option value="all">All priorities</option>
          {PRIORITY_ORDER.map((value) => (
            <option key={value} value={value}>
              {PRIORITY[value].label}
            </option>
          ))}
        </select>
        <select value={order} onChange={(event) => setOrder(event.target.value as "priority" | "manual")} className="field py-1 text-[13px]" aria-label="Order">
          <option value="priority">By priority</option>
          <option value="manual">Manual order</option>
        </select>
        {tasks.data ? <span className="text-[12.5px] text-muted">{plural(count, "task")}</span> : null}
        {picked.length > 0 && <span className="text-[12.5px] text-muted">{plural(picked.length, "selected task", "selected tasks")}</span>}
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2" data-board-tools>
          {shell.data?.space ? <>
            <PagePeople kind="board" id={shell.data.space.id} />
            <AskNodeButton subject={{ kind: "board", id: shell.data.space.id, title: shell.data.labels?.board || "Board" }} />
            <ShareButton compact target={{ kind: "board", resourceId: shell.data.space.id, title: shell.data.labels?.board || "Board" }} />
          </> : null}
          <Popover
            align="right"
            width={220}
            maxHeight={380}
            trigger={(open, toggle) => (
              <button type="button" className="btn px-2" aria-label="More board actions" title="More board actions" aria-expanded={open} disabled={addPage.isPending} onClick={toggle}>
                <Ellipsis size={16} />
              </button>
            )}
          >
            {(close) => (
              <BoardMore
                pages={pages.data?.pages ?? []}
                tiles={!shell.data?.space?.shared}
                onPage={(id) => { close(); addPage.mutate(id); }}
                onTiles={() => { close(); setLayoutEdit(true); }}
              />
            )}
          </Popover>
          <BoardImport />
          <button type="button" className="btn-primary" disabled={create.isPending} onClick={() => createNewTask("todo")}>
            <Plus size={14} />
            New task
          </button>
        </div>
      </div>
      <BoardInsights tasks={baseVisible} initialLayout={initialBoardLayout} editing={layoutEdit} onEditingChange={setLayoutEdit} who={who} onOpen={peek.open} onIdea={canDelete ? openIdea : undefined} focus={focus} onFocus={setFocus} filtered={Boolean(search.trim() || owner !== "all" || priority !== "all")} loading={tasks.isPending} />
      {focus && <div className="board-focus-bar"><span>{focusLabel(focus)}<button type="button" aria-label="Clear board focus" onClick={() => setFocus(null)}><X size={13} /></button></span><small>{plural(count, "matching task")}</small></div>}
      {tasks.data && filtered && count === 0 ? (
        <div className="board-no-match" role="status">
          <span>No tasks match these filters.</span>
          <button type="button" className="btn" onClick={clearFilters}>Clear filters</button>
        </div>
      ) : null}
      </div>
      {tasks.isError && tasks.data ? <div className="work-load-error mx-6" role="alert">Couldn't refresh the board.<button type="button" className="btn" onClick={() => void tasks.refetch()}>Try again</button></div> : null}
      {ideaOpen && <CreateTaskDialog status="proposed" title="Capture an idea" onCreated={created} onClose={() => setIdeaOpen(false)} />}
      <button type="button" className="mx-6 mb-4 mt-2 inline-flex self-start items-center gap-2 text-[13px] font-medium" aria-expanded={!collapsed} aria-controls="ensemble-kanban" onClick={() => setCollapsed(!collapsed)}><ChevronRight size={14} className={collapsed ? undefined : "rotate-90"} />Ensemble board<span className="text-[12px] font-normal text-muted">{count}</span></button>
      {!collapsed && <div id="ensemble-kanban">{tasks.isError && !tasks.data ? <LoadError className="mx-6" error={tasks.error} what="the board" retrying={tasks.isFetching} onRetry={() => void tasks.refetch()} /> : <Held
        pending={tasks.isLoading}
        fallback={
        <div className="flex min-w-0 gap-3 overflow-x-hidden px-5" aria-hidden>
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="w-[272px] shrink-0 space-y-2">
              <Skeleton className="h-6 w-24" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ))}
        </div>
        }
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          autoScroll={{
            acceleration: 4,
            interval: 16,
            threshold: { x: 0.12, y: 0.06 },
            layoutShiftCompensation: { x: true, y: false },
            canScroll,
          }}
          measuring={motion.measuring}
          accessibility={motion.accessibility}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            moveMotion.skipNext();
            setDragId(null);
            setOverColumn(null);
            setColumns(columnsFromTasks(visible, completedVisible));
          }}
        >
          <div className="relative z-0 min-w-0 max-w-full">
            <div ref={boardScroll} data-board-hscroll="" className="flex w-full min-w-0 max-w-full items-start gap-3 overflow-x-auto overflow-y-hidden overscroll-x-contain px-5 pb-10">
              {COLUMNS.map((column) => (
                <Column
                  key={column.id}
                  id={column.id}
                  pill={column.pill}
                  drop={column.drop}
                  ids={columns[column.id]}
                  tasks={byId}
                  activeId={peek.peekId}
                  over={overColumn === column.id && origin.current !== column.id ? "yes" : undefined}
                  motion={motion.sortable}
                  onOpen={peek.open}
                  onCreate={createNewTask}
                  moreHref={column.id === "done" ? "/completed" : undefined}
                  picked={picked}
                  onToggleSelect={togglePick}
                  onDelete={canDelete ? deleteTask : undefined}
                  filtered={filtered}
                />
              ))}
            </div>
            {boardMore ? (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 right-0 w-12"
                style={{ background: "linear-gradient(to left, var(--bg), transparent)" }}
              />
            ) : null}
          </div>
          <BoardDragOverlay width={overlayWidth}>
            {dragId && byId.get(dragId) ? <CardBody task={byId.get(dragId)!} /> : null}
          </BoardDragOverlay>
        </DndContext>
      </Held>}</div>}
      <StillCustomBoards />
    </div>
  );
}

/** The board's secondary actions behind one "More" button: add an existing page, choose the overview tiles. */
function BoardMore({ pages, tiles, onPage, onTiles }: { pages: Array<{ id: string; title: string }>; tiles: boolean; onPage: (id: string) => void; onTiles: () => void }) {
  const [picking, setPicking] = useState(false);
  if (picking) {
    return (
      <div role="group" aria-label="Add a page to the board">
        <MenuItem onClick={() => setPicking(false)}><span className="inline-flex items-center gap-1.5 text-muted"><ChevronLeft size={13} />Back</span></MenuItem>
        {pages.length ? pages.map((page) => <MenuItem key={page.id} onClick={() => onPage(page.id)}>{page.title || "Untitled"}</MenuItem>) : <p className="p-2 text-[13px] text-muted">No pages to add. Create one in the sidebar.</p>}
      </div>
    );
  }
  return (
    <div role="group" aria-label="More board actions">
      <MenuItem onClick={() => setPicking(true)}><span className="inline-flex items-center gap-2"><FilePlus2 size={14} className="text-muted" aria-hidden />Add a page…</span></MenuItem>
      {tiles ? <MenuItem onClick={onTiles}><span className="inline-flex items-center gap-2"><LayoutGrid size={14} className="text-muted" aria-hidden />Board tiles…</span></MenuItem> : null}
    </div>
  );
}
