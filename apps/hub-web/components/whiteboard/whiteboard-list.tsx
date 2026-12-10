"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, MoreHorizontal, PenLine, Plus, Search, SquarePen } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoadError } from "@/components/load-error";
import { useToast } from "@/components/toast";
import { Avatar } from "@/components/sharing/people";
import { PageToolbar, Popover, Segmented, Skeleton } from "@/components/ui";
import { useSpaceAccess } from "@/lib/access";
import { api } from "@/lib/api";
import type { DrawingChangedNotice } from "@/lib/api-draw";
import { WHITEBOARD_QUERY, whiteboardsApi, type Whiteboard } from "@/lib/api-whiteboards";
import { DRAWING_CHANGED_EVENT } from "@/lib/events";
import { relative } from "@/lib/format";
import { invalidateThrottled } from "@/lib/invalidate";
import { preloadWhiteboard } from "./load";
import { TITLE_MAX, UNTITLED, renameWhiteboard } from "./title";

type Sort = "recent" | "name";
type Shelf = "active" | "archived";

const collator = typeof Intl === "undefined" ? null : new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** "Edited 5 min ago", and by whom when it was someone else. */
function editedLine(board: Whiteboard, me: string | undefined): string {
  const when = relative(board.updatedAt);
  if (board.archivedAt) return `Archived ${relative(board.archivedAt)}`;
  if (!board.elementCount && board.seq === 0) return `Made ${when}${board.createdBy && board.createdBy.id !== me ? ` by ${board.createdBy.name}` : ""}`;
  return `Edited ${when}${board.updatedBy && board.updatedBy.id !== me ? ` by ${board.updatedBy.name}` : ""}`;
}

/** A board's picture on its card: fetched once the card is near the screen, on the board's own paper colour. */
function BoardThumb({ board }: { board: Whiteboard }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: "240px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);
  const wanted = board.elementCount > 0 && board.thumbnailSeq !== null;
  const picture = useQuery({
    queryKey: WHITEBOARD_QUERY.thumbnail(board.id, board.thumbnailSeq),
    queryFn: () => whiteboardsApi.thumbnail(board.id),
    enabled: near && wanted,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  });
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!picture.data) return;
    const url = URL.createObjectURL(picture.data);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [picture.data]);
  const state = !board.elementCount ? "empty" : src ? "ready" : !wanted || picture.isError ? "pending" : "loading";
  return (
    <div ref={ref} className="wb-thumb" data-state={state} style={{ "--wb-paper": board.background ?? "#ffffff" } as React.CSSProperties}>
      {src && board.elementCount ? <img src={src} alt="" decoding="async" draggable={false} /> : null}
      {state === "empty" ? <span className="wb-thumb-note">Empty</span> : null}
      {state === "pending" ? <PenLine size={20} aria-hidden className="wb-thumb-icon" /> : null}
    </div>
  );
}

/** Who is on a board now, on its card: drawing first. */
function LiveBadge({ people }: { people: NonNullable<Whiteboard["live"]> }) {
  const drawing = people.filter((person) => person.editing).length;
  const label = drawing ? `${drawing} drawing now` : `${people.length} here`;
  return (
    <span className="wb-card-live" title={people.map((person) => person.name).join(", ")}>
      <span className="wb-card-live-dot" aria-hidden />
      <span className="wb-people-stack" aria-hidden>
        {people.slice(0, 3).map((person) => (
          <Avatar key={person.accountId} person={{ name: person.name, initials: person.initials }} color={person.color} size={18} dim={!person.editing} title="" />
        ))}
      </span>
      <span>{label}</span>
    </span>
  );
}

function BoardMenu({ board, canEdit, onRename, onArchive }: { board: Whiteboard; canEdit: boolean; onRename: () => void; onArchive: (archived: boolean) => void }) {
  const title = board.title || UNTITLED;
  if (!canEdit) return null;
  return (
    <Popover
      align="right"
      width={196}
      trigger={(open, toggle) => (
        <button type="button" className="wb-card-more" aria-label={`Actions for ${title}`} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
          <MoreHorizontal size={16} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div role="menu" aria-label={`Actions for ${title}`} className="wb-menu">
          {board.archivedAt ? null : (
            <button
              type="button"
              role="menuitem"
              className="wb-menu-item"
              onClick={() => {
                close();
                onRename();
              }}
            >
              <SquarePen size={15} aria-hidden className="wb-menu-icon" />
              Rename
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="wb-menu-item"
            onClick={() => {
              close();
              onArchive(!board.archivedAt);
            }}
          >
            {board.archivedAt ? <ArchiveRestore size={15} aria-hidden className="wb-menu-icon" /> : <Archive size={15} aria-hidden className="wb-menu-icon" />}
            {board.archivedAt ? "Restore" : "Archive"}
          </button>
        </div>
      )}
    </Popover>
  );
}

function BoardCard({ board, me, canEdit, onArchive }: { board: Whiteboard; me: string | undefined; canEdit: boolean; onArchive: (board: Whiteboard, archived: boolean) => void }) {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(board.title);
  const field = useRef<HTMLInputElement>(null);
  const title = board.title || UNTITLED;
  const href = `/whiteboard/${board.id}`;
  useEffect(() => {
    if (renaming) field.current?.select();
  }, [renaming]);
  const warm = () => {
    router.prefetch(href);
    preloadWhiteboard();
  };
  const save = async () => {
    setRenaming(false);
    const next = draft.replace(/\s+/g, " ").trim();
    if (next === board.title) return;
    // The card shows the new title at once; the list is read again after the save.
    client.setQueriesData<{ whiteboards: Whiteboard[] }>({ queryKey: ["whiteboards"] }, (data) => data && { whiteboards: data.whiteboards.map((row) => (row.id === board.id ? { ...row, title: next } : row)) });
    try {
      await renameWhiteboard(client, board.id, next);
    } catch (error) {
      setDraft(board.title);
      void client.invalidateQueries({ queryKey: ["whiteboards"] });
      toast(error instanceof Error ? error.message : "Couldn't rename the whiteboard.", { tone: "error" });
    }
  };
  return (
    <li className="wb-card">
      <Link href={href} prefetch={false} className="wb-card-link" onMouseEnter={warm} onFocus={warm} onTouchStart={warm} aria-label={title}>
        <BoardThumb board={board} />
      </Link>
      {board.live?.length ? <LiveBadge people={board.live} /> : null}
      <div className="wb-card-body">
        {renaming ? (
          <input
            ref={field}
            className="wb-card-rename"
            value={draft}
            maxLength={TITLE_MAX}
            placeholder={UNTITLED}
            aria-label="Whiteboard title"
            name="title"
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void save()}
            onKeyDown={(event) => {
              if (event.key === "Enter") field.current?.blur();
              if (event.key === "Escape") {
                setDraft(board.title);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <Link href={href} prefetch={false} className="wb-card-title" title={title} onMouseEnter={warm} onFocus={warm} tabIndex={-1}>
            {title}
          </Link>
        )}
        <span className="wb-card-meta">{editedLine(board, me)}</span>
      </div>
      <div className="wb-card-actions">
        <BoardMenu
          board={board}
          canEdit={canEdit}
          onRename={() => {
            setDraft(board.title);
            setRenaming(true);
          }}
          onArchive={(archived) => onArchive(board, archived)}
        />
      </div>
    </li>
  );
}

export function WhiteboardList() {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const access = useSpaceAccess();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const me = shell.data?.user.id;
  const [shelf, setShelf] = useState<Shelf>("active");
  const [sort, setSort] = useState<Sort>("recent");
  const [filter, setFilter] = useState("");
  const list = useQuery({ queryKey: WHITEBOARD_QUERY.list(shelf === "archived"), queryFn: () => whiteboardsApi.list(shelf === "archived") });
  const creating = useRef(false);

  // A board drawn on elsewhere moves up and shows its new picture.
  useEffect(() => {
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<DrawingChangedNotice>).detail?.kind === "whiteboard") invalidateThrottled(client, ["whiteboards"], 3_000);
    };
    window.addEventListener(DRAWING_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DRAWING_CHANGED_EVENT, onChanged);
  }, [client]);

  const create = useMutation({
    mutationFn: () => whiteboardsApi.create(),
    onSuccess: (result) => {
      client.setQueryData(WHITEBOARD_QUERY.one(result.whiteboard.id), result);
      void client.invalidateQueries({ queryKey: ["whiteboards"] });
      router.push(`/whiteboard/${result.whiteboard.id}`);
    },
    onError: (error) => {
      creating.current = false;
      toast(error instanceof Error ? error.message : "Couldn't make a whiteboard.", { tone: "error" });
    },
  });
  const start = () => {
    // One board per click, even when a double click lands both before the button disables.
    if (creating.current) return;
    creating.current = true;
    preloadWhiteboard();
    create.mutate();
  };

  const archive = async (board: Whiteboard, archived: boolean) => {
    const drop = (data?: { whiteboards: Whiteboard[] }) => data && { whiteboards: data.whiteboards.filter((row) => row.id !== board.id) };
    client.setQueryData(WHITEBOARD_QUERY.list(!archived), drop);
    try {
      await whiteboardsApi.update(board.id, { archived });
      void client.invalidateQueries({ queryKey: ["whiteboards"] });
      void client.invalidateQueries({ queryKey: WHITEBOARD_QUERY.one(board.id) });
      if (archived) {
        toast("Whiteboard archived", {
          action: {
            label: "Undo",
            run: () => void whiteboardsApi.update(board.id, { archived: false }).then(() => client.invalidateQueries({ queryKey: ["whiteboards"] })),
          },
        });
      }
    } catch (error) {
      void client.invalidateQueries({ queryKey: ["whiteboards"] });
      toast(error instanceof Error ? error.message : "Couldn't change that whiteboard.", { tone: "error" });
    }
  };

  const boards = useMemo(() => list.data?.whiteboards ?? [], [list.data]);
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const matching = needle ? boards.filter((board) => (board.title || UNTITLED).toLowerCase().includes(needle)) : boards;
    if (sort === "recent") return [...matching].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return [...matching].sort((a, b) => (collator ? collator.compare(a.title || UNTITLED, b.title || UNTITLED) : 0));
  }, [boards, filter, sort]);
  const failure = list.data ? null : (list.error ?? list.failureReason);
  const empty = Boolean(list.data) && !boards.length;
  const canEdit = access.canEdit;

  return (
    <div className="mx-auto max-w-[1120px] px-4 pb-24 pt-5 sm:px-10">
      <PageToolbar
        title="Whiteboard"
        actions={
          canEdit ? (
            <button type="button" className="btn-primary wb-new" disabled={create.isPending} onClick={start}>
              <Plus size={15} aria-hidden />
              {create.isPending ? "Opening…" : "New whiteboard"}
            </button>
          ) : null
        }
      />
      <div className="wb-list-bar">
        <label className="wb-search compound-field">
          <Search size={15} aria-hidden className="wb-search-icon" />
          <input value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Search whiteboards" placeholder="Search whiteboards" className="wb-search-input" name="q" autoComplete="off" spellCheck={false} />
        </label>
        <Segmented<Shelf>
          label="Which whiteboards"
          value={shelf}
          onChange={setShelf}
          options={[
            { id: "active", label: "Whiteboards" },
            { id: "archived", label: "Archived" },
          ]}
        />
        <Segmented<Sort>
          label="Sort whiteboards"
          value={sort}
          onChange={setSort}
          options={[
            { id: "recent", label: "Recent" },
            { id: "name", label: "Name" },
          ]}
        />
      </div>
      {failure ? (
        <LoadError error={failure} what="your whiteboards" onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <ul className="wb-grid" aria-hidden>
          {[0, 1, 2].map((index) => (
            <li key={index} className="wb-card is-skeleton">
              <Skeleton className="wb-thumb" />
              <div className="wb-card-body">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="mt-2 h-3 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      ) : empty ? (
        shelf === "archived" ? (
          <p className="wb-quiet">No archived whiteboards. Archive one from its menu to put it away without losing it.</p>
        ) : (
          <div className="wb-empty">
            <button type="button" className="wb-empty-board" disabled={!canEdit || create.isPending} onClick={start} aria-label="New whiteboard">
              <span className="wb-empty-mark" aria-hidden>
                <Plus size={20} />
              </span>
            </button>
            <div className="wb-empty-copy">
              <h2 className="wb-empty-title">No whiteboards yet</h2>
              <p className="wb-empty-text">An open canvas for sketching, writing and arranging ideas, with up to five people drawing at once. Draw with a pen, a finger or a mouse, and add shapes, text and pictures.</p>
            </div>
          </div>
        )
      ) : !shown.length ? (
        <div className="wb-quiet">
          <span>No whiteboards match “{filter.trim()}”.</span>
          <button type="button" className="btn-ghost" onClick={() => setFilter("")}>
            Clear search
          </button>
        </div>
      ) : (
        <>
          <p className="wb-count" aria-live="polite">
            {filter.trim() ? `${shown.length} of ${boards.length}` : boards.length === 1 ? "1 whiteboard" : `${boards.length} whiteboards`}
          </p>
          <ul className="wb-grid">
            {shown.map((board) => (
              <BoardCard key={board.id} board={board} me={me} canEdit={canEdit} onArchive={(row, archived) => void archive(row, archived)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
