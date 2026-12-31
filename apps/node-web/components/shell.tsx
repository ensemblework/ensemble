"use client";

import { Link } from "@node/lib/nav";
import { usePathname, useRouter } from "@node/lib/nav";
import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Ellipsis, Inbox, Lock, Menu, Palette, PanelLeftClose, PanelLeftOpen, Paperclip, Plug, Plus, Repeat, Search, Settings, SquareArrowOutUpRight, SquareTerminal } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@node/lib/api";
import { requestJump } from "@node/lib/jump";
import { loginPath, rememberNext } from "@node/lib/next-path";
import { useBusyNodes } from "@node/lib/live";
import { keys, useActivity, useBootstrap, useMe, useNodeEvents } from "@node/lib/hooks";
import { messagePreview, previewIsFiles } from "@node/lib/chat";
import { recentConversations, roomKindName, waitingRooms, type ConversationFilter } from "@node/lib/conversations";
import { toastError } from "@node/lib/toast";
import { attentionCounts } from "@node/lib/embed";
import { embeddedNow, reportSignedOut, standaloneHere, useEmbedded, useHostAttention, useDesktopHost, useSharedSurfaces } from "@node/lib/embed-client";
import { handOffPlace } from "@node/lib/active-place";
import { ago } from "@node/lib/text";
import { nodeIsResting } from "@node/lib/node-life";
import type { Bootstrap, Room, Run } from "@node/lib/types";
import { Mark } from "./brand";
import { SearchPanel } from "./chat/search";
import { NodeAvatar, PersonAvatar } from "./node-avatar";
import { NodeLifeProvider, useNodeVisits } from "./node-life";
import { RoomAvatar } from "./room-avatar";
import { SidebarFrame, useSidebarWidth } from "./sidebar-frame";
import { Drawer, IconButton, Toaster, useDismiss } from "./ui";
import { Splash } from "./motion/skeletons";
import { StillMark } from "./motion/agent-activity-mark";
import { FileWorkspaceProvider, FileWorkspaceSurface } from "./files/workspace";
import { usePlaceAccess } from "./active-place-gate";
import { usePublishedWork, useWorkFocus } from "./work/work-store";
import { WorkTree } from "./work/work-tree";
import { here } from "@node/lib/native";

export function dmRoomOf(boot: Bootstrap | undefined, nodeId: string): Room | undefined {
  return boot?.rooms.find((room) => room.kind === "dm" && room.members.some((member) => member.kind === "node" && member.node.id === nodeId));
}

/** A conversation in the list. `waiting`: how many things wait for me there (its cards, runs that wait on my answer): a "needs you" dot. */
/** A conversation in the list. `waiting`: how many things wait for me there (its cards, runs that wait on my answer): a "needs you" mark. */
function RoomRow({ room, boot, busy, active, waiting = 0, compact = false, onNavigate }: { room: Room; boot: Bootstrap; busy: Set<string>; active: boolean; waiting?: number; compact?: boolean; onNavigate?: () => void }) {
  const life = useNodeVisits();
  const thinking = room.members.some(member => member.kind === "node" && busy.has(member.node.id));
  const preview = room.last ? `${room.last.failed ? "Not sent · " : room.last.sending ? "Sending · " : ""}${messagePreview(room.last)}` : "Start a conversation";
  const size = compact ? 50 : 48;
  let icon: ReactNode;
  let title = room.title;
  if (room.kind === "dm") {
    const member = room.members.find((row) => row.kind === "node");
    const node = boot.nodes.find((row) => member?.kind === "node" && row.id === member.node.id);
    icon = <NodeAvatar node={node} size={size} workZone="sidebar" thinking={thinking && node?.status !== "paused"} attention={!thinking && waiting > 0} resting={life.ready && !active && !thinking && waiting === 0 && node?.status !== "paused" && nodeIsResting(room.lastMessageAt, node ? life.visits[node.id] : undefined, Date.now())} dim={node?.status === "paused"} />;
    if (node) title = `${node.name} (@${node.slug})${node.status === "paused" ? " · paused" : ""}`;
  } else {
    icon = <RoomAvatar room={room} size={size} busy={busy} workZone="sidebar" />;
  }
  const needs = waiting ? `${waiting === 1 ? "Something waits" : `${waiting} things wait`} for you here` : null;
  // The status mark sits on the face's corner, cut out of the row's own background.
  const ring = active ? "ring-raised" : "ring-sidebar";
  return (
    <Link href={`/r/${room.id}`} onClick={onNavigate} title={needs ? `${title} · ${needs}` : title} aria-label={`${room.title}${room.unread ? `, ${room.unread} unread` : ""}${waiting ? ", needs you" : ""}`} aria-current={active ? "page" : undefined}
      data-conversation={room.id} data-needs-you={waiting || undefined} className={`node-link chat-room-row relative flex items-center rounded-lg ${compact ? "mx-auto size-[62px] justify-center" : "gap-3 px-2 py-1.5"} ${active ? "bg-raised" : "hover:bg-raised/55"}`}>
      <span className="relative flex shrink-0">
        {icon}
        {waiting ? <span className={`absolute -bottom-px -right-px size-[11px] rounded-full bg-warn ring-[2.5px] ${ring}`} aria-hidden /> : null}
        {compact && room.unread && !waiting ? <span className={`absolute -right-px -top-px size-[11px] rounded-full bg-accent ring-[2.5px] ${ring}`} aria-hidden /> : null}
      </span>
      {!compact ? <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-[13.5px] leading-5 ${room.unread ? "font-semibold text-ink" : "font-medium text-ink/90"}`}>{room.title}</span>
          {waiting ? <span className="shrink-0 text-[11px] font-medium text-warn" aria-hidden>Needs you</span> : <span className="shrink-0 text-[11px] tabular-nums text-faint">{ago(room.lastMessageAt)}</span>}
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className={`flex min-w-0 items-center gap-1 truncate text-[12.5px] leading-[18px] ${room.last?.failed ? "text-danger" : room.unread ? "text-ink/75" : "text-muted"}`}>
            {thinking ? <><StillMark /><span className="truncate">Working…</span></> : <>
              {room.last?.private ? <Lock size={10} className="shrink-0" aria-hidden /> : null}
              {room.last && previewIsFiles(room.last) ? <Paperclip size={11} className="shrink-0" aria-hidden /> : null}
              <span className="truncate">{preview}</span>
            </>}
          </span>
          {room.unread ? <span className="min-w-[18px] shrink-0 rounded-full bg-accent px-1.5 text-center text-[10.5px] font-semibold leading-[18px] text-accent-ink tabular-nums">{room.unread}</span> : null}
        </span>
      </span> : null}
    </Link>
  );
}

function NavLink({ href, icon: Icon, label, badge, active, compact, onNavigate }: { href: string; icon: typeof Inbox; label: string; badge?: number; active: boolean; compact?: boolean; onNavigate?: () => void }) {
  return (
    <Link href={href} onClick={onNavigate} aria-label={label} title={compact ? label : undefined} aria-current={active ? "page" : undefined} className={`relative flex min-h-8 items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors duration-100 ${compact ? "justify-center" : ""} ${active ? "bg-raised font-medium text-ink" : "text-muted hover:bg-raised hover:text-ink"}`}>
      <Icon size={16} className="shrink-0" aria-hidden />
      {!compact ? <span className="flex-1 truncate">{label}</span> : null}
      {badge ? <span className={compact ? "absolute right-1 top-1 size-2 rounded-full bg-accent" : "min-w-[18px] rounded-full bg-accent px-1.5 text-center text-[10.5px] font-semibold leading-[18px] text-accent-ink"}>{compact ? null : badge}</span> : null}
    </Link>
  );
}

function SidebarWorkspace({ boot, compact, waiting, onNavigate }: { boot: Bootstrap; compact: boolean; waiting: number; onNavigate?: () => void }) {
  const pathname = usePathname();
  // Inside Ensemble the account is Ensemble's: the menu keeps Node's own places and offers its own window,
  // except in Ensemble's desktop app, which has one window.
  const embedded = useEmbedded();
  const sharedSurfaces = useSharedSurfaces();
  const desktopHost = useDesktopHost();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>("nav a, nav button")?.focus();
  }, [open]);
  const navigate = () => { setOpen(false); onNavigate?.(); };
  return (
    <div ref={ref} className="relative shrink-0 p-2" onKeyDown={event => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
      {open ? <nav id={id} aria-label="Workspace" className={`popover-in scroll-thin absolute bottom-full left-2 z-40 mb-1.5 max-h-[65dvh] overflow-y-auto overscroll-contain rounded-xl bg-panel p-1 shadow-pop ${compact ? "w-56" : "right-2"}`}>
        {embedded ? null : <div className="truncate px-2 pb-1 pt-1.5 text-[11px] text-faint">{boot.me.email}</div>}
        {sharedSurfaces ? null : <NavLink href="/routines" icon={Repeat} label="Routines" active={pathname === "/routines"} onNavigate={navigate} />}
        <NavLink href="/sessions" icon={SquareTerminal} label="Sessions" active={pathname === "/sessions"} onNavigate={navigate} />
        <NavLink href="/requests" icon={Inbox} label="Invites" badge={boot.invites?.length ?? 0} active={pathname === "/requests"} onNavigate={navigate} />
        <NavLink href="/connections" icon={Plug} label="Connections" active={pathname === "/connections"} onNavigate={navigate} />
        {/* Each group brings its own divider, so none is left doubled or trailing. */}
        {sharedSurfaces ? null : <>
          <div className="mx-1 my-1 border-t border-line" />
          <NavLink href="/settings#appearance" icon={Palette} label="Appearance" active={false} onNavigate={navigate} />
          <NavLink href="/settings" icon={Settings} label="Settings" active={pathname === "/settings"} onNavigate={navigate} />
        </>}
        {embedded && !desktopHost ? <>
          <div className="mx-1 my-1 border-t border-line" />
          {/* Node moves to its own window: once the window has opened, this frame gives up its place, so the new
              window opens straight in. A button, not a link: a middle click or "Open in new tab" would skip the
              hand-off. A blocked window keeps the place here; the browser says it blocked it. */}
          <button type="button" onClick={() => {
            setOpen(false);
            const opened = window.open(standaloneHere(), "_blank");
            if (!opened) return;
            opened.opener = null;
            handOffPlace();
          }} className="flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] text-muted transition-colors duration-100 hover:bg-raised hover:text-ink">
            <SquareArrowOutUpRight size={16} className="shrink-0" aria-hidden />
            <span className="flex-1 truncate">Open in a new window</span>
          </button>
        </> : null}
      </nav> : null}
      <button ref={trigger} type="button" aria-label={embedded ? sharedSurfaces ? "Node menu" : "Node settings menu" : "Workspace menu"} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)} className={`relative flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg transition-colors duration-100 hover:bg-raised/70 ${open ? "bg-raised/70" : ""} ${compact ? "justify-center" : "px-2"}`}>
        {embedded ? <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-raised text-muted" aria-hidden>{sharedSurfaces ? <Ellipsis size={16} /> : <Settings size={16} />}</span> : <PersonAvatar name={boot.me.name || boot.me.email} size={28} />}
        {!compact ? <><span className="min-w-0 flex-1 truncate text-left text-[13px] font-medium">{embedded ? sharedSurfaces ? "More" : "Node settings" : boot.me.name || boot.me.email}</span><Ellipsis size={16} className="shrink-0 text-faint" aria-hidden /></> : null}
        {boot.invites?.length || waiting ? <span className="absolute left-7 top-1.5 size-2 rounded-full bg-accent ring-2 ring-sidebar" aria-hidden /> : null}
      </button>
    </div>
  );
}

function Sidebar({ boot, onNavigate, onSearch, waiting, compact = false, onCollapse, runs }: { boot: Bootstrap; onNavigate?: () => void; onSearch: () => void; waiting: ReadonlyMap<string, { count: number }>; compact?: boolean; onCollapse?: () => void; runs?: readonly Run[] }) {
  const pathname = usePathname();
  const busy = useBusyNodes();
  const working = new Set(busy);
  for (const run of runs ?? []) if (["running", "claimed"].includes(run.status)) working.add(run.nodeId);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ConversationFilter>("all");
  const rooms = recentConversations(boot.rooms, compact ? "all" : filter, compact ? "" : query);
  // The open chat's plans, sessions and questions, nested under it (ORCA's sidebar).
  const activeId = pathname.startsWith("/r/") ? (pathname.split("/")[2] ?? null) : null;
  const published = usePublishedWork(activeId);
  const focus = useWorkFocus(activeId);
  const addNode = <Link href="/new" onClick={onNavigate} title="Add a node or crew" aria-label="Add a node or crew" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 ease-out hover:bg-raised hover:text-ink active:scale-[.96] md:size-8"><Plus size={16} aria-hidden /></Link>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`flex shrink-0 items-center gap-0.5 ${compact ? "flex-col gap-1 px-2 pb-2 pt-3" : "h-12 px-2.5 pt-1"}`}>
        {/* In the phone drawer its own header already says Chats; there the row keeps only its buttons, at the right. */}
        {!compact && onCollapse ? <Link href="/chat" onClick={onNavigate} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-[15px] font-semibold tracking-[-0.01em]"><Mark size={20} className="embed:hidden" />Chats</Link> : !compact ? <span className="flex-1" aria-hidden /> : null}
        {compact && onCollapse ? <IconButton label="Expand conversations" onClick={onCollapse}><PanelLeftOpen /></IconButton> : null}
        <IconButton label="Search messages" onClick={onSearch}><Search /></IconButton>
        {addNode}
        {!compact && onCollapse ? <IconButton label="Collapse conversations" onClick={onCollapse}><PanelLeftClose /></IconButton> : null}
      </div>
      {!compact ? <div className="space-y-2 px-2.5 pb-2">
        <label className="search-field flex h-8 items-center gap-2 rounded-md border border-transparent bg-raised/70 px-2.5 text-faint"><Search size={14} className="shrink-0" aria-hidden /><input aria-label="Filter conversations" placeholder="Search chats" value={query} onChange={event => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-faint" /></label>
        <div className="flex gap-0.5" role="group" aria-label="Conversation filters">{([["all", "All"], ["unread", "Unread"], ["groups", "Groups"]] as const).map(([id, title]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={`h-7 rounded-md px-2.5 text-xs font-medium transition-colors duration-100 ${filter === id ? "bg-raised text-ink" : "text-faint hover:bg-raised/60 hover:text-ink"}`}>{title}</button>)}</div>
      </div> : null}
      <nav className={`scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 ${compact ? "space-y-1 px-2" : "space-y-px px-1.5"}`} aria-label="Conversations">
        {rooms.map(room => <Fragment key={room.id}>
          <RoomRow room={room} boot={boot} busy={working} compact={compact} waiting={waiting.get(room.id)?.count ?? 0} active={pathname === `/r/${room.id}`} onNavigate={onNavigate} />
          {!compact && published && room.id === activeId ? <WorkTree published={published} boot={boot} selected={focus?.messageId ?? null} variant="list" onPicked={onNavigate} /> : null}
        </Fragment>)}
        {!rooms.length && !compact ? <p className="px-3 py-8 text-center text-xs text-faint">{query ? "No matching chats." : filter === "unread" ? "All caught up." : filter === "groups" ? "No groups yet." : "Your conversations will appear here."}</p> : null}
      </nav>

      <SidebarWorkspace boot={boot} compact={compact} waiting={waiting.size} onNavigate={onNavigate} />
    </div>
  );
}

function useNavigationPreference(key: string, initial: boolean) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored !== null) setValue(stored === "true");
    } catch (error) { toastError(error); }
  }, [key]);
  const toggle = () => {
    const next = !value;
    setValue(next);
    try { localStorage.setItem(key, String(next)); } catch (error) { toastError(error); }
  };
  return [value, toggle] as const;
}

/** Conversations and one focused surface. Questions stay in the chat. */
export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const client = useQueryClient();
  const me = useMe();
  const placeAccess = usePlaceAccess();
  const sharedSurfaces = useSharedSurfaces();
  const sharedSurface = sharedSurfaces && (pathname === "/settings" || pathname === "/routines");
  const signedIn = Boolean(me.data) && placeAccess;
  const boot = useBootstrap(signedIn);
  const activity = useActivity(placeAccess);
  const [menu, setMenu] = useState(false);
  const [collapsed, toggleCollapsed] = useNavigationPreference("node.sidebar-collapsed", false);
  const [autoCollapsed, setAutoCollapsed] = useState(false);
  const [width, setWidth] = useSidebarWidth();
  const [search, setSearch] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const ready = Boolean(boot.data);
  useNodeEvents(signedIn);

  useEffect(() => {
    const element = frame.current;
    const viewport = window.visualViewport;
    if (!element || !viewport) return;
    const update = () => {
      // Mobile keyboards resize the visual viewport, not necessarily CSS dvh.
      if (window.innerWidth < 768 && viewport.scale === 1) element.style.setProperty("--node-viewport-height", `${viewport.height}px`);
      else element.style.removeProperty("--node-viewport-height");
    };
    update();
    viewport.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
    };
  }, [ready]);

  // Not signed in: sign in, then come back here (a card's link opened on a phone, with its hash).
  // Inside Ensemble the frame never goes to a sign-in page: Ensemble signs in.
  const toLogin = () => {
    if (embeddedNow()) { reportSignedOut(); return; }
    const page = here();
    const back = `${page.pathname}${page.search}${page.hash}`;
    rememberNext(back);
    router.replace(loginPath(back));
  };
  const toLoginRef = useRef(toLogin);
  toLoginRef.current = toLogin;
  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) toLoginRef.current();
  }, [me.error, router]);
  useEffect(() => {
    if (boot.error instanceof ApiError && boot.error.status === 401) {
      void client.invalidateQueries({ queryKey: keys.me });
      toLoginRef.current();
    }
  }, [boot.error, client, router]);
  useEffect(() => {
    if (boot.data && !boot.data.nodes.length && !boot.data.rooms.length && pathname === "/chat") router.replace("/welcome");
  }, [boot.data, pathname, router]);
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    const desktop = matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => { if (desktop.matches) setMenu(false); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearch((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    const openChats = () => setMenu(true);
    window.addEventListener("node:open-chats", openChats);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("node:open-chats", openChats); };
  }, []);

  if (!boot.data) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 text-muted">
        {boot.error && !(boot.error instanceof ApiError && boot.error.status === 401) ? (
          <>
            <p className="text-sm">{boot.error.message}</p>
            <button className="text-sm text-ink" onClick={() => void boot.refetch()}>
              Try again
            </button>
          </>
        ) : (
          <Splash />
        )}
      </div>
    );
  }
  const waiting = activity.data?.approvals.length ?? 0;
  // Every question waits in its own conversation: the list marks those conversations.
  const waitingIn = waitingRooms(activity.data?.approvals, activity.data?.runs);
  const openSearch = () => {
    setMenu(false);
    setSearch(true);
  };

  return (
    <NodeLifeProvider key={boot.data.me.id} accountId={boot.data.me.id}>
    <FileWorkspaceProvider key={boot.data.me.id} accountId={boot.data.me.id} roomId={pathname.startsWith("/r/") ? pathname.split("/")[2] ?? null : null} onAutoCollapse={setAutoCollapsed}>
    <div ref={frame} data-needs-you={waitingIn.size > 0} className="chat-shell flex overflow-hidden" style={{ height: "var(--node-viewport-height, 100dvh)" }}>
      <a href="#main-content" className="skip-link">Skip to conversation</a>
      {sharedSurface ? null : <SidebarFrame collapsed={collapsed || autoCollapsed} width={width} onWidth={setWidth}>
        <Sidebar boot={boot.data} compact={collapsed || autoCollapsed} onCollapse={() => { if (autoCollapsed) { setAutoCollapsed(false); if (collapsed) toggleCollapsed(); } else toggleCollapsed(); }} onSearch={openSearch} waiting={waitingIn} runs={activity.data?.runs} />
      </SidebarFrame>}
      <Drawer open={menu} onClose={() => setMenu(false)} title="Chats" side="left"><Sidebar boot={boot.data} onNavigate={() => setMenu(false)} onSearch={openSearch} waiting={waitingIn} runs={activity.data?.runs} /></Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className={`${pathname.startsWith("/r/") || sharedSurface ? "hidden" : "flex"} h-12 shrink-0 items-center justify-between border-b border-line px-2 md:hidden`}>
          <IconButton label="Menu" onClick={() => setMenu(true)} className="relative">
            <Menu size={18} />
            {waitingIn.size ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-warn" /> : boot.data.invites?.length ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" /> : null}
          </IconButton>
          <Link href="/chat" className="flex items-center gap-2 text-[15px] font-semibold embed:hidden">
            <Mark size={20} /> Node
          </Link>
          <span className="flex items-center">
            <IconButton label="Search" onClick={openSearch}>
              <Search size={18} />
            </IconButton>
          </span>
        </div>
        <div className="relative flex min-h-0 flex-1">
          <main id="main-content" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-hidden outline-none"><FileWorkspaceSurface>{children}</FileWorkspaceSurface></main>
        </div>
      </div>

      <Drawer open={search} onClose={() => setSearch(false)} title="Search" side="top">
        <SearchPanel
          onClose={() => setSearch(false)}
          onPick={({ message, room }) => {
            setSearch(false);
            requestJump(room.id, message.id);
            router.push(`/r/${room.id}#m-${message.id}`);
          }}
        />
      </Drawer>
      <Toaster />
      <HostAttention rooms={boot.data.rooms} waiting={waitingIn} runs={activity.data?.runs} />
    </div>
    </FileWorkspaceProvider>
    </NodeLifeProvider>
  );
}

/** The Nodes tab's badge in Ensemble, from what the shell already shows (nothing outside the Hub). */
function HostAttention({ rooms, waiting, runs }: { rooms: readonly Room[]; waiting: ReadonlyMap<string, { count: number }>; runs?: readonly Run[] }) {
  const busy = useBusyNodes();
  useHostAttention(attentionCounts({ waiting, busy, runs, rooms }));
  return null;
}

export function PrivateBadge() {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-private">
      <Lock size={11} /> only you
    </span>
  );
}
