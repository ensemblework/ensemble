"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Menu, MoreHorizontal, Redo2, RefreshCw, Undo2 } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { sidebarRailForced } from "@/lib/sidebar-rail";
import { useModKey } from "@/lib/platform";
import { undoBelongsElsewhere, undoButtonLabel } from "@/lib/undo-ui";
import { useLive } from "../live";
import { useToast } from "../toast";
import { HomeLogoLink } from "../motion/brand-morph";
import { MenuItem, Popover, Spinner, cx } from "../ui";
import { ActivityControls } from "./activity-panel";
import { AccountMenu } from "./account-menu";
import { AskBar } from "./ask-bar";
import { NotificationBell } from "./notification-bell";
import { SharedBadge, SpacePeople } from "../sharing/people";
import { desktopExport } from "@/lib/desktop-export";
import { SpaceSwitcher } from "./space-switcher";
import { useDesktopParam } from "@/lib/desktop-param";
import { PageCrumbs, type Crumb } from "../pages/page-crumbs";
import { BoardLocation, NodesLocation, NoteLocation, TaskLocation } from "./detail-location";
import { useNodesTitle } from "@/lib/node-title";
import { useTitleRow } from "./window-frame";

const SECTION_TITLES: Record<string, string> = {
  today: "Today",
  pages: "Pages",
  shared: "Shared with you",
  "shared-by-me": "Shared by me",
  board: "Task board",
  "needs-me": "Needs me",
  runs: "Runs",
  context: "Context",
  skills: "Skills",
  workspace: "Runs",
  code: "Agents",
  nodes: "Nodes",
  diagrams: "Diagrams",
  whiteboard: "Whiteboard",
  plots: "Plots",
  files: "Files",
  metrics: "Metrics",
  connect: "Connect",
  meetings: "Meeting notes",
  routines: "Routines",
  recap: "Weekly recap",
  settings: "Settings",
  tasks: "Task",
  start: "Start",
  trash: "Trash",
  completed: "Completed",
  marketplace: "Templates",
  welcome: "Welcome",
  projects: "Projects",
  spaces: "Spaces",
};

const DETAIL_PARENTS: Record<string, Crumb> = {
  files: { href: "/files", label: "Files" },
  diagrams: { href: "/diagrams", label: "Diagrams" },
  whiteboard: { href: "/whiteboard", label: "Whiteboard" },
  plots: { href: "/plots", label: "Plots" },
  projects: { href: "/context?tab=projects", label: "Projects" },
  connect: { href: "/connect", label: "All apps" },
  marketplace: { href: "/marketplace", label: "All templates" },
  code: { href: "/code", label: "Agents" },
};

export function useUndoRedo() {
  const client = useQueryClient();
  const toast = useToast();
  const refresh = () => client.invalidateQueries();
  const announce = (result: { entryId?: string } | undefined, direction: "undo" | "redo") => {
    if (result?.entryId) window.dispatchEvent(new CustomEvent("ensemble:undo", { detail: { entryId: result.entryId, direction } }));
    void refresh();
  };
  const undo = useMutation({
    mutationFn: api.undo,
    onSuccess: (result) => {
      toast(result ? `Undid: ${result.label}` : "Nothing to undo from the last few minutes.", {
        action: result ? { label: "Redo", run: () => redo.mutate() } : undefined,
      });
      announce(result, "undo");
    },
    onError: (error) => toast(String((error as Error).message), { tone: "error" }),
  });
  const redo = useMutation({
    mutationFn: api.redo,
    onSuccess: (result) => {
      toast(result ? `Redid: ${result.label}` : "Nothing to redo.");
      announce(result, "redo");
    },
    onError: (error) => toast(String((error as Error).message), { tone: "error" }),
  });
  return { undo, redo };
}

/** Whether the sidebar is showing: the drawer on a phone, the full (not rail) sidebar otherwise. */
function useSidebarExpanded(drawerOpen: boolean): boolean {
  const [state, setState] = useState({ narrow: false, rail: false });
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const read = () => {
      const root = document.documentElement;
      setState({ narrow: media.matches, rail: root.dataset.sidebar === "rail" || sidebarRailForced(root) });
    };
    read();
    media.addEventListener("change", read);
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-sidebar", "data-sidebar-auto", "data-pages-panel", "data-code-panel"] });
    return () => {
      media.removeEventListener("change", read);
      observer.disconnect();
    };
  }, []);
  return state.narrow ? drawerOpen : !state.rail;
}

export function TopBar({ onToggleSidebar, drawerOpen = false }: { onToggleSidebar: () => void; drawerOpen?: boolean }) {
  const pathname = usePathname();
  const client = useQueryClient();
  const toast = useToast();
  const { connected, serverError } = useLive();
  const sidebarExpanded = useSidebarExpanded(drawerOpen);
  const { undo, redo } = useUndoRedo();
  const mod = useModKey();
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell });
  const titleRow = useTitleRow<HTMLElement>();
  const canUndo = shell.data?.canUndo === true;
  const canRedo = shell.data?.canRedo === true;
  const undoKeys = mod === "⌘" ? "⌘Z" : "Ctrl+Z";
  const redoKeys = mod === "⌘" ? "⇧⌘Z" : "Ctrl+Shift+Z";
  const undoName = canUndo ? undoButtonLabel("Undo", shell.data?.undoLabel) : "Nothing recent to undo";
  const redoName = canRedo ? undoButtonLabel("Redo", shell.data?.redoLabel) : "Nothing to redo";
  // Connected apps are the owner's: someone a space is shared with does not fetch them.
  const guest = Boolean(shell.data?.space?.shared);
  const webShelf = !desktopExport();
  const params = useSearchParams();
  const [, section = "", segment] = pathname.split("/");
  const title = (section === "board" && shell.data?.labels?.board) || SECTION_TITLES[section] || "Ensemble";
  const detailId = useDesktopParam(segment);
  const nodesTitle = useNodesTitle();
  const boardId = section === "board" ? params.get("board") : null;
  const parent = segment ? DETAIL_PARENTS[section] : undefined;
  let location: React.ReactNode;
  if (boardId) location = <BoardLocation id={boardId} />;
  else if (segment && section === "pages") location = <NoteLocation id={detailId} />;
  else if (segment && section === "tasks") location = <TaskLocation id={detailId} />;
  else if (section === "nodes" && nodesTitle) location = <NodesLocation title={nodesTitle} />;
  else if (parent) location = <PageCrumbs crumbs={[parent]} />;

  const fetchNow = useMutation({
    mutationFn: api.fetchNow,
    onSuccess: (result) => {
      if (result.message) toast(result.message);
      else {
        const failed = result.results.filter((row) => !row.ok);
        toast(
          failed.length
            ? `${failed.length} source${failed.length === 1 ? "" : "s"} could not sync: ${failed[0]!.message}`
            : `Fetched ${result.results.length} source${result.results.length === 1 ? "" : "s"}.`,
          { tone: failed.length ? "error" : "ok" },
        );
      }
      void client.invalidateQueries();
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // In a text field or editor, Ctrl/Cmd+Z is that editor's own undo of your typing; right after drawing it
      // is the ink's (lib/undo-ui.ts). A handler that ran first and took the key keeps it.
      if (event.defaultPrevented || undoBelongsElsewhere(event.target, event.shiftKey)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        // Not gated on the shell's cached canUndo: it can lag behind; the API says when there is nothing.
        if (event.shiftKey) redo.mutate();
        else undo.mutate();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  return (
    <header {...titleRow} className={cx("topbar relative grid h-11 shrink-0 items-center gap-1.5 border-b border-line px-2 sm:gap-3 sm:px-3", webShelf ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_minmax(0,30%)_minmax(max-content,1fr)] max-md:grid-cols-[minmax(0,1fr)_auto_auto]")}>
      <div className="topbar-location flex min-w-0 items-center gap-2" data-detail={location ? "" : undefined}>
        <button type="button" className="topbar-sidebar-toggle icon-btn" onClick={onToggleSidebar} aria-label="Toggle sidebar" aria-expanded={sidebarExpanded}>
          <Menu size={16} />
        </button>
        {webShelf ? <><SpaceSwitcher breadcrumb />{!location && <span aria-hidden className="hidden text-faint sm:block">/</span>}</> : <HomeLogoLink size={24} wordmark={false} className="md:hidden" />}
        {location ?? <span aria-current="page" title={title} className="min-w-0 truncate text-[13.5px] font-semibold">{title}</span>}
        <SharedBadge />
      </div>
      {!webShelf && <div className="flex min-w-0 justify-center">
        <AskBar />
      </div>}
      <div className="flex min-w-0 items-center justify-end gap-1">
      <SpacePeople />
      <NotificationBell />
      <div className="hidden items-center lg:flex">
        <button type="button" className="icon-btn disabled:pointer-events-none disabled:opacity-70" title={`${undoName} (${undoKeys})`} aria-label={undoName} onClick={() => undo.mutate()} disabled={!canUndo || undo.isPending}>
          <Undo2 size={15} />
        </button>
        <button type="button" className="icon-btn disabled:pointer-events-none disabled:opacity-70" title={`${redoName} (${redoKeys})`} aria-label={redoName} onClick={() => redo.mutate()} disabled={!canRedo || redo.isPending}>
          <Redo2 size={15} />
        </button>
      </div>
      <span className="mx-1 hidden h-4 w-px bg-line lg:block" aria-hidden />
      <button
        type="button"
        className={cx("icon-btn hidden", !guest && "lg:inline-flex")}
        onClick={() => fetchNow.mutate()}
        disabled={fetchNow.isPending}
        title="Fetch now: read every switched-on source"
        aria-label="Fetch now"
      >
        {fetchNow.isPending ? <Spinner size={15} /> : <RefreshCw size={15} />}
      </button>
      <ActivityControls connected={connected} serverError={serverError} />
      <Popover
        align="right"
        className="lg:hidden"
        trigger={(open, toggle) => (
          <button type="button" className="icon-btn" aria-label="More actions" aria-expanded={open} onClick={toggle}>
            <MoreHorizontal size={16} />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem disabled={!canUndo || undo.isPending} onClick={() => { undo.mutate(); close(); }}><Undo2 size={14} /> <span className="min-w-0 truncate">{canUndo ? undoName : "Undo"}</span></MenuItem>
            <MenuItem disabled={!canRedo || redo.isPending} onClick={() => { redo.mutate(); close(); }}><Redo2 size={14} /> <span className="min-w-0 truncate">{canRedo ? redoName : "Redo"}</span></MenuItem>
            {guest ? null : <MenuItem disabled={fetchNow.isPending} onClick={() => { fetchNow.mutate(); close(); }}><RefreshCw size={14} /> Fetch now</MenuItem>}
          </>
        )}
      </Popover>
      <AccountMenu />
      </div>
    </header>
  );
}
