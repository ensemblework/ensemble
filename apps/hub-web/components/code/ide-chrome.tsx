"use client";

/**
 * The window parts Code's home (`code-home.tsx`) and a folder's window (`ide.tsx`) share, laid out as
 * Orca's (MIT, Copyright (c) 2026 Lovecast Inc.): the agent's sessions on the left, the work in tabs in
 * the middle, and on the right a panel with an icon strip on top (the session's work, files, search,
 * source control). No status bar: full screen and the panel's toggle sit at the right end of the tab row,
 * the theme and the shortcuts at the foot of the sessions. Sizes and which panels are open are remembered
 * in this browser (`ensemble.code.*`), never anything about the code. Styles: `code.css`.
 */
import { ChevronLeft, ChevronRight, HelpCircle, Keyboard, Maximize2, Minimize2, PanelLeft, PanelRight, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { cx } from "@/components/ui";
import { usePersistentState } from "@/lib/prefs";
import { useKeyLabel } from "./quick-open";
import { desktopExport } from "@/lib/desktop-export";
import { IdeSpace } from "./ide-theme";
import { browserFullscreenAllowed } from "@/lib/fullscreen";

export const SIDEBAR_DEFAULT = 300;
export const SIDEBAR_MIN = 220;
export const SESSIONS_DEFAULT = 272;
export const SESSIONS_MIN = 220;
/** The sessions list never takes more than this share of the window. */
export const SESSIONS_MAX_SHARE = 0.3;
export const FONT_DEFAULT = 13;
export const FONT_MIN = 10;
export const FONT_MAX = 24;

export type IdeLayout = ReturnType<typeof useIdeLayout>;

/**
 * The text size control's scale for what is not the editor or the terminal (the agent's thread),
 * as a CSS variable their content zooms by (`code.css`).
 */
export function textScale(fontSize: number): CSSProperties {
  return { "--code-zoom": String(Math.round((fontSize / FONT_DEFAULT) * 100) / 100) } as CSSProperties;
}

/**
 * Which side panels are open and how wide. On a computer each is remembered; on a phone (under 768 px)
 * either opens as an overlay that starts closed, one at a time, and the desktop preference is left alone.
 */
export function useIdeLayout() {
  const [panel, setPanel] = usePersistentState("ensemble.code.panel", true);
  const [sessions, setSessions] = usePersistentState("ensemble.code.sessions", true);
  const [phone, setPhone] = useState(false);
  const [overlay, setOverlay] = useState<"sessions" | "panel" | null>(null);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const sideOpen = phone ? overlay === "panel" : panel;
  const sessionsOpen = phone ? overlay === "sessions" : sessions;
  const setSideOpen = useCallback(
    (open: boolean) => {
      if (phone) setOverlay(open ? "panel" : null);
      else setPanel(open);
    },
    [phone, setPanel],
  );
  const setSessionsOpen = useCallback(
    (open: boolean) => {
      if (phone) setOverlay(open ? "sessions" : null);
      else setSessions(open);
    },
    [phone, setSessions],
  );
  const closeOverlay = useCallback(() => setOverlay(null), []);
  /** Opens the right panel; safe before the phone check has run (a link that names a panel). */
  const showSide = useCallback(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setOverlay("panel");
    else setPanel(true);
  }, [setPanel]);
  const [width, setWidth] = usePersistentState("ensemble.code.sidebarWidth", SIDEBAR_DEFAULT);
  const [sessionsWidth, setSessionsWidth] = usePersistentState("ensemble.code.sessionsWidth", SESSIONS_DEFAULT);
  const [fontSize, setFontSize] = usePersistentState("ensemble.code.fontSize", FONT_DEFAULT);
  return { phone, sideOpen, setSideOpen, showSide, sessionsOpen, setSessionsOpen, closeOverlay, width, setWidth, sessionsWidth, setSessionsWidth, fontSize, setFontSize };
}

/**
 * Keys both windows answer to. None is a bare letter: every letter types. `quick` opens quick open with
 * its first text: `""` finds a file or repository (Ctrl/⌘+P), `">"` lists commands (Ctrl/⌘+Shift+P or
 * F1). Ctrl/⌘+B shows or hides the sessions, Ctrl/⌘+Alt+B the right panel, Ctrl+` a terminal tab.
 */
export function useIdeKeys(layout: IdeLayout, actions: { quick?: (initial: string) => void; terminal?: () => void } = {}) {
  const { sideOpen, setSideOpen, sessionsOpen, setSessionsOpen, fontSize, setFontSize } = layout;
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const quick = latest.current.quick;
      if (event.key === "F1" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && quick) {
        event.preventDefault();
        quick(">");
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const letter = /^Key(.)$/.exec(event.code ?? "")?.[1]?.toLowerCase() ?? event.key.toLowerCase();
      if (!event.altKey && letter === "p" && quick) quick(event.shiftKey ? ">" : "");
      else if (event.key === "`" && latest.current.terminal) latest.current.terminal();
      else if (!event.shiftKey && event.altKey && letter === "b") setSideOpen(!sideOpen);
      else if (!event.shiftKey && !event.altKey && letter === "b") setSessionsOpen(!sessionsOpen);
      else if (event.shiftKey && (event.key === "+" || event.key === "=")) setFontSize(Math.min(FONT_MAX, fontSize + 1));
      else if (event.shiftKey && (event.key === "_" || event.key === "-")) setFontSize(Math.max(FONT_MIN, fontSize - 1));
      else if (event.shiftKey && (event.key === ")" || event.key === "0")) setFontSize(FONT_DEFAULT);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sideOpen, setSideOpen, sessionsOpen, setSessionsOpen, fontSize, setFontSize]);
}

/**
 * Full screen: the browser's own (as F11), with Code's window over the Hub's bars. Leaving the
 * browser's full screen (Esc) leaves Code's too. Where the browser has none (an iPhone), only the window.
 */
export function useFullscreen(): [boolean, (on: boolean) => void] {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    };
  }, []);
  const set = useCallback((on: boolean) => {
    setFull(on);
    if (on && !document.fullscreenElement && browserFullscreenAllowed()) void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => undefined);
    else if (!on && document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);
  return [full, set];
}

/** How far past its largest size a panel with somewhere bigger to go is dragged before it goes there. */
const BEYOND_PX = 64;

/** A size shown live while it is dragged and saved when the drag ends. */
export function useLiveSize(saved: number, save: (value: number) => void): [number, (value: number, done: boolean) => void] {
  const [live, setLive] = useState<number | null>(null);
  const change = useCallback(
    (value: number, done: boolean) => {
      if (done) {
        setLive(null);
        save(value);
      } else setLive(value);
    },
    [save],
  );
  return [live ?? saved, change];
}

/**
 * A drag handle like VS Code's sash: a thin line that lights up on hover and while dragged. Double-click
 * puts the default back; arrow keys move it by 16 px (48 with Shift) when it has focus.
 */
export function Sash({
  orientation,
  value,
  min,
  max,
  reset,
  onChange,
  label,
  start = false,
  onBeyond,
}: {
  /** `vertical`: a side panel's right edge. `horizontal`: a bottom panel's top edge. */
  orientation: "vertical" | "horizontal";
  value: number;
  min: number;
  max: () => number;
  reset: number;
  onChange: (value: number, done: boolean) => void;
  label: string;
  /** On a panel's left edge (a panel on the right): dragging left makes it wider. */
  start?: boolean;
  /** Dragged well past `max`: what the panel turns into then (the agent's pane becomes the whole window). */
  onBeyond?: () => void;
}) {
  const drag = useRef<{ pointer: number; from: number; start: number; last: number } | null>(null);
  const [active, setActive] = useState(false);
  const vertical = orientation === "vertical";
  const clamp = (next: number) => Math.round(Math.min(Math.max(min, max()), Math.max(min, next)));
  const end = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    drag.current = null;
    setActive(false);
    delete document.documentElement.dataset.ideResizing;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    onChange(current.last, true);
  };
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      tabIndex={0}
      title={`${label} (double-click resets)`}
      data-active={active || undefined}
      data-edge={start ? "start" : undefined}
      className="ide-sash"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { pointer: event.pointerId, from: vertical ? event.clientX : event.clientY, start: value, last: value };
        setActive(true);
        document.documentElement.dataset.ideResizing = orientation;
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointer !== event.pointerId) return;
        const delta = vertical ? (start ? current.from - event.clientX : event.clientX - current.from) : current.from - event.clientY;
        if (onBeyond && current.start + delta > max() + BEYOND_PX) {
          drag.current = null;
          setActive(false);
          delete document.documentElement.dataset.ideResizing;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          onChange(current.last, true);
          onBeyond();
          return;
        }
        const next = clamp(current.start + delta);
        if (next === current.last) return;
        current.last = next;
        onChange(next, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onChange(clamp(reset), true)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 48 : 16;
        const grow = vertical ? (start ? "ArrowLeft" : "ArrowRight") : "ArrowUp";
        const shrink = vertical ? (start ? "ArrowRight" : "ArrowLeft") : "ArrowDown";
        if (event.key === grow) onChange(clamp(value + step), true);
        else if (event.key === shrink) onChange(clamp(value - step), true);
        else return;
        event.preventDefault();
      }}
    />
  );
}

export type PanelItem = {
  id: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  label: string;
  /** A small count on the icon (changes to review). */
  badge?: number;
  /** Not a view of the panel: does something (opens a terminal tab). */
  action?: () => void;
};

/** The share of the window the right panel may take at most. */
export const SIDEBAR_MAX_SHARE = 0.4;

function useViewportWidth(): number {
  const [viewport, setViewport] = useState(() => (typeof window === "undefined" ? 1440 : window.innerWidth));
  useEffect(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return viewport;
}

/**
 * The agent's sessions on the left: resizable on a computer, an overlay on a phone. On Ensemble on the
 * web, while it is open the Hub's own sidebar folds to its rail beside it (`data-code-panel`).
 */
export function SessionsAside({ layout, minWidth = SESSIONS_MIN, children }: { layout: IdeLayout; minWidth?: number; children: ReactNode }) {
  const [width, change] = useLiveSize(layout.sessionsWidth, layout.setSessionsWidth);
  const viewport = useViewportWidth();
  const integrated = !desktopExport();
  useEffect(() => {
    if (!integrated || layout.phone || !layout.sessionsOpen) return;
    const root = document.documentElement;
    delete root.dataset.sidebarHover;
    root.dataset.codePanel = "open";
    return () => {
      delete root.dataset.codePanel;
    };
  }, [integrated, layout.phone, layout.sessionsOpen]);
  if (!layout.sessionsOpen) return null;
  const cap = Math.max(minWidth, Math.floor(viewport * SESSIONS_MAX_SHARE));
  const shown = Math.min(cap, Math.max(minWidth, width));
  return (
    <>
      {layout.phone ? <button type="button" className="code-scrim" aria-label="Close the sessions" onClick={layout.closeOverlay} /> : null}
      <aside className="code-sessions" style={layout.phone ? undefined : { width: shown }} aria-label="Sessions" data-testid="code-sessions">
        {children}
        {layout.phone ? null : (
          <Sash
            orientation="vertical"
            value={shown}
            min={minWidth}
            max={() => Math.max(minWidth, Math.floor(window.innerWidth * SESSIONS_MAX_SHARE))}
            reset={Math.max(minWidth, SESSIONS_DEFAULT)}
            onChange={change}
            label="Resize the sessions"
          />
        )}
      </aside>
    </>
  );
}

/**
 * The right panel, as Orca's: an icon strip on top picks what it shows (the session's work, files, search,
 * source control); an action item (the terminal) opens a tab instead. Resizable from its left edge on a
 * computer, an overlay on a phone. Dragging never closes it.
 */
export function PanelAside({
  layout,
  items,
  active,
  onPick,
  header,
  children,
}: {
  layout: IdeLayout;
  items: PanelItem[];
  active: string;
  onPick: (id: string) => void;
  /** A line under the strip: the project and its branch. */
  header?: ReactNode;
  children: ReactNode;
}) {
  const [width, change] = useLiveSize(layout.width, layout.setWidth);
  const viewport = useViewportWidth();
  const label = useKeyLabel();
  if (!layout.sideOpen) return null;
  const cap = Math.max(SIDEBAR_MIN, Math.floor(viewport * SIDEBAR_MAX_SHARE));
  const shown = Math.min(cap, Math.max(SIDEBAR_MIN, width));
  return (
    <>
      {layout.phone ? <button type="button" className="code-scrim" aria-label="Close the panel" onClick={layout.closeOverlay} /> : null}
      <aside className="code-panel" style={layout.phone ? undefined : { width: shown }} aria-label="Side panel" data-testid="code-panel">
        {layout.phone ? null : (
          <Sash orientation="vertical" start value={shown} min={SIDEBAR_MIN} max={() => Math.max(SIDEBAR_MIN, Math.floor(window.innerWidth * SIDEBAR_MAX_SHARE))} reset={SIDEBAR_DEFAULT} onChange={change} label="Resize the panel" />
        )}
        <div className="code-panel-strip" role="tablist" aria-label="Panel">
          {items.map((item) => {
            const Icon = item.icon;
            const selected = !item.action && item.id === active;
            const name = item.badge ? `${item.label} (${item.badge})` : item.label;
            return (
              <button
                key={item.id}
                type="button"
                role={item.action ? undefined : "tab"}
                aria-selected={item.action ? undefined : selected}
                aria-label={name}
                title={item.label}
                className="code-panel-tab"
                data-active={selected || undefined}
                onClick={() => (item.action ? item.action() : onPick(item.id))}
              >
                <Icon size={15} />
                {item.badge ? <span className="code-panel-badge" aria-hidden>{item.badge > 99 ? "99+" : item.badge}</span> : null}
              </button>
            );
          })}
          <span className="flex-1" />
          {layout.phone ? (
            <button type="button" className="icon-btn h-7 w-7" title={`Hide the panel (${label("mod+alt+b")})`} aria-label="Hide the panel" onClick={() => layout.setSideOpen(false)}>
              <X size={14} />
            </button>
          ) : null}
        </div>
        {header}
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </aside>
    </>
  );
}

/** A side panel's heading row: a small capital label and its actions. */
export function PanelHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-1 pl-3 pr-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {children}
    </div>
  );
}

/** Code's window: the sessions, the tabs and the right panel side by side. Full screen fills the browser's window. */
export function CodeFrame({ layout, full, sessions, panel, children, testId }: { layout: IdeLayout; full: boolean; sessions: ReactNode; panel: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <IdeSpace className={cx("code-frame flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg", full ? "fixed inset-0 z-[70]" : "relative h-full")} root layer={full}>
      <div className="relative flex min-h-0 min-w-0 flex-1" data-testid={testId}>
        {sessions}
        <div className="code-main flex min-w-0 flex-1 flex-col" style={textScale(layout.fontSize)}>
          {children}
        </div>
        {panel}
      </div>
      <ShortcutsHost />
    </IdeSpace>
  );
}

/**
 * The tab row's side buttons. The sessions' button shows while they are hidden (they hide from their own
 * header). The panel's is always there, at the right end, as Orca's: one button shows or hides it.
 */
export function SideToggle({ layout, side, computerName }: { layout: IdeLayout; side: "sessions" | "panel"; computerName?: string }) {
  const label = useKeyLabel();
  const open = side === "sessions" ? layout.sessionsOpen : layout.sideOpen;
  if (side === "sessions" && open) return null;
  const Icon = side === "sessions" ? PanelLeft : PanelRight;
  const action = side === "sessions" ? "Show the sessions" : open ? "Hide the panel" : "Show the panel";
  const name = computerName ? `${action} · ${computerName}` : action;
  const keys = label(side === "sessions" ? "mod+b" : "mod+alt+b");
  return (
    <button
      type="button"
      className={cx("my-auto h-7 shrink-0", computerName ? "btn-ghost" : "icon-btn w-7", side === "panel" && open && "text-ink")}
      title={`${name} (${keys})`}
      aria-label={name}
      aria-expanded={side === "sessions" ? open : undefined}
      aria-pressed={side === "panel" ? open : undefined}
      data-testid={side === "panel" ? "code-panel-toggle" : undefined}
      onClick={() => (side === "sessions" ? layout.setSessionsOpen(!open) : layout.setSideOpen(!open))}
    >
      <Icon size={14} aria-hidden />
      {computerName ? <span className="max-w-[min(20vw,9rem)] truncate text-[12px]">{computerName}</span> : null}
    </button>
  );
}

/** Full screen, just left of the panel's button at the right end of the tab row. */
export function FullscreenButton({ full, setFull }: { full: boolean; setFull: (on: boolean) => void }) {
  return (
    <button type="button" className="icon-btn my-auto h-7 w-7 shrink-0 max-sm:hidden" title={full ? "Leave full screen (Esc)" : "Full screen"} aria-label={full ? "Leave full screen" : "Full screen"} aria-pressed={full} onClick={() => setFull(!full)} data-testid="code-fullscreen">
      {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
    </button>
  );
}

/** One tab of Code's window: a session with the agent, a file, a terminal or a run's files. */
export type WorkTab = {
  key: string;
  kind: "thread" | "file" | "terminal" | "run";
  title: string;
  /** The tab's tooltip: the file's path, the session's state. */
  hint?: string;
  icon: ReactNode;
  /** Unsaved typing: a dot that turns into the close button on hover. */
  dirty?: boolean;
  /** After the title: the folder of two files with one name, the agent editing the file. */
  extra?: ReactNode;
  closeLabel?: string;
  /** The session's name is being typed on its tab. */
  renaming?: ReactNode;
  onDoubleClick?: () => void;
  onMenu?: (event: ReactMouseEvent) => void;
  onClose?: () => void;
  /** `data-*` the tab carries (`data-tab-path`, `data-thread-tab`). */
  data?: Record<string, string>;
};

/**
 * The window's tabs, as a browser's and Orca's: sessions, files and terminals side by side. The whole tab
 * opens it, a middle click closes it, the close button shows on hover and on the tab in view, and arrow
 * keys move between tabs. The strip scrolls sideways with the wheel and keeps the tab in view on screen.
 */
export function WorkTabs({ tabs, active, onSelect, label = "Open tabs", testId }: { tabs: WorkTab[]; active: string | null; onSelect: (key: string) => void; label?: string; testId?: string }) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);
  const focusTab = (key: string) => window.requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-tab-key="${CSS.escape(key)}"]`)?.focus());
  return (
    <ScrollTabs stripRef={strip} className="code-tab-strip" label={label} testId={testId} fill={false}>
      {tabs.map((tab, index) => {
        const selected = tab.key === active;
        return (
          <div
            key={tab.key}
            role="tab"
            aria-selected={selected}
            tabIndex={selected || (!active && index === 0) ? 0 : -1}
            title={tab.hint ?? tab.title}
            data-tab-key={tab.key}
            data-kind={tab.kind}
            data-dirty={tab.dirty || undefined}
            {...Object.fromEntries(Object.entries(tab.data ?? {}).map(([name, value]) => [`data-${name}`, value]))}
            className="code-tab"
            onClick={() => {
              if (!selected) onSelect(tab.key);
            }}
            onMouseDown={(event) => {
              if (event.button === 1 && tab.onClose) {
                event.preventDefault();
                tab.onClose();
              }
            }}
            onKeyDown={(event) => {
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              const next = step ? tabs[index + step] : event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[tabs.length - 1] : undefined;
              if (next) {
                event.preventDefault();
                onSelect(next.key);
                focusTab(next.key);
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(tab.key);
              }
            }}
            onContextMenu={tab.onMenu}
            onDoubleClick={tab.onDoubleClick}
          >
            <span className="code-tab-icon">{tab.icon}</span>
            {tab.renaming ?? <span className="min-w-0 truncate">{tab.title}</span>}
            {tab.extra}
            {tab.onClose ? (
              <button
                type="button"
                className="code-tab-close"
                tabIndex={-1}
                aria-label={`Close ${tab.title}`}
                title={tab.dirty ? "Unsaved. It saves by itself; close it anyway" : tab.closeLabel ?? "Close"}
                onClick={(event) => {
                  event.stopPropagation();
                  tab.onClose?.();
                }}
              >
                <span className="code-tab-dot" aria-hidden />
                <X size={13} className="code-tab-x" />
              </button>
            ) : null}
          </div>
        );
      })}
    </ScrollTabs>
  );
}

/** Opens the keyboard shortcuts (Code's command palette, the `?` key). */
export const CODE_SHORTCUTS_EVENT = "ensemble:code-shortcuts";

const SHORTCUTS: Array<[string, string]> = [
  ["mod+p", "Go to file (type :12 after the name for a line)"],
  ["mod+shift+p / f1", "Show all commands"],
  ["ctrl+alt+i", "The thread ↔ the file"],
  ["mod+alt+n", "New thread"],
  ["mod+l", "Add the selection to the chat (in the editor)"],
  ["ctrl+g", "Go to line"],
  ["mod+shift+f", "Find in files (with the selection)"],
  ["mod+shift+e", "Explorer"],
  ["ctrl+shift+g", "Source control"],
  ["alt+y", "Accept the agent's change at the cursor (in a checkout: stage it)"],
  ["alt+n", "Reject the agent's change, or revert your edit"],
  ["mod+z", "Undo, including a reject"],
  ["f7 / shift+f7", "Next / previous change (crosses files)"],
  ["alt+arrowright / alt+arrowleft", "Next / previous changed file"],
  ["f4", "Changes ↔ whole file"],
  ["mod+shift+v", "Preview ↔ source (Markdown, HTML, SVG, CSV)"],
  ["f2", "Rename the file or folder picked in the explorer"],
  ["mod+s", "Save now (it also saves by itself)"],
  ["alt+w", "Close the file"],
  ["alt+1 / alt+9", "The first to eighth open file; 9 the last"],
  ["ctrl+pagedown / ctrl+pageup", "Next / previous open file"],
  ["mod+f", "Find and replace in the file"],
  ["mod+b", "Show or hide the sessions"],
  ["mod+alt+b", "Show or hide the right panel"],
  ["ctrl+`", "A terminal tab"],
  ["mod+shift+= / mod+shift+- / mod+shift+0", "Code text bigger / smaller / reset"],
  ["alt+shift+t", "Next starred theme"],
  ["escape", "Leave full screen"],
  ["?", "These shortcuts (outside the editor)"],
];

/** The shortcuts' button at the foot of the sessions; the window shows the sheet (`ShortcutsHost`). */
export function ShortcutsButton() {
  return (
    <button type="button" className="icon-btn h-7 w-7" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event(CODE_SHORTCUTS_EVENT))} data-testid="code-shortcuts">
      <Keyboard size={15} />
    </button>
  );
}

/** The keyboard shortcuts sheet of Code's window: its button, the palette, or `?` outside a field or the editor. */
function ShortcutsHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const toggle = () => setOpen((now) => !now);
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable=true], .cm-editor, .xterm")) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener(CODE_SHORTCUTS_EVENT, toggle);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(CODE_SHORTCUTS_EVENT, toggle);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  const close = useCallback(() => setOpen(false), []);
  return open ? <ShortcutSheet onClose={close} /> : null;
}

function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const label = useKeyLabel();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="Keyboard shortcuts" onClick={onClose}>
      <div className="flex max-h-full w-full max-w-lg flex-col rounded-lg border border-line bg-panel p-4 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-center gap-2 font-semibold">
          <HelpCircle size={15} /> Code shortcuts
          <div className="flex-1" />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={14} /></button>
        </div>
        <div className="min-h-0 overflow-y-auto">
          <table className="w-full text-[12.5px]">
            <tbody>
              {SHORTCUTS.map(([keys, what]) => (
                <tr key={keys} className="border-t border-line">
                  <td className="whitespace-nowrap py-1 pr-3 font-mono text-[12px]">{label(keys).replace("Alt+1 / Alt+9", "Alt+1…9").replace("⌥1 / ⌥9", "⌥1…9")}</td>
                  <td className="py-1 text-muted">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11.5px] text-faint">No shortcut is a bare letter: every letter types.</p>
      </div>
    </div>
  );
}

/** A small dot for online / offline. */
export function OnlineDot({ online }: { online: boolean }) {
  return <span className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", online ? "bg-ok" : "bg-faint")} aria-hidden />;
}

/**
 * A row of tabs that scrolls sideways, as a browser's does: when the tabs do not fit, an arrow at each end
 * shows the next hidden tab in full, one per click (and the wheel scrolls). `stripRef` is the scrolling row.
 */
export function ScrollTabs({ label, className, stripRef, testId, fill = true, children }: { label: string; className?: string; stripRef?: RefObject<HTMLDivElement | null>; testId?: string; /** Take the row's free width; otherwise only what the tabs need, so what follows sits right after them. */ fill?: boolean; children: ReactNode }) {
  const own = useRef<HTMLDivElement>(null);
  const box = stripRef ?? own;
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false });
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const overflow = el.scrollWidth > el.clientWidth + 1;
    const next = { overflow, left: overflow && el.scrollLeft > 1, right: overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 1 };
    setEdges((current) => (current.overflow === next.overflow && current.left === next.left && current.right === next.right ? current : next));
  }, [box]);
  useLayoutEffect(measure);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [box, measure]);
  const step = (direction: 1 | -1) => {
    const el = box.current;
    if (!el) return;
    const tabs = [...el.querySelectorAll<HTMLElement>('[role="tab"]')];
    const start = el.scrollLeft;
    const end = start + el.clientWidth;
    const target =
      direction > 0
        ? tabs.find((tab) => tab.offsetLeft + tab.offsetWidth > end + 1)
        : [...tabs].reverse().find((tab) => tab.offsetLeft < start - 1);
    if (!target) return;
    const left = direction > 0 ? target.offsetLeft + target.offsetWidth - el.clientWidth : target.offsetLeft;
    if (typeof el.scrollTo === "function") el.scrollTo({ left, behavior: "smooth" });
    else el.scrollLeft = left;
  };
  return (
    <div className={cx("flex min-w-0 items-stretch", fill ? "flex-1" : "flex-initial")} data-testid="tab-scroll">
      {edges.overflow ? (
        <button type="button" className="tab-scroll-arrow" disabled={!edges.left} onClick={() => step(-1)} aria-label="Show the tab before" title="Previous tabs">
          <ChevronLeft size={14} aria-hidden />
        </button>
      ) : null}
      <div
        ref={box}
        role="tablist"
        aria-label={label}
        data-testid={testId}
        className={cx("tab-scroll-strip relative flex min-w-0 flex-1 items-stretch overflow-x-auto", className)}
        onScroll={measure}
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {children}
      </div>
      {edges.overflow ? (
        <button type="button" className="tab-scroll-arrow" disabled={!edges.right} onClick={() => step(1)} aria-label="Show the tab after" title="Next tabs">
          <ChevronRight size={14} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
