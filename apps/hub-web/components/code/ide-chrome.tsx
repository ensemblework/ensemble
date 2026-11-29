"use client";

/**
 * The window parts Code's Welcome (`code-home.tsx`) and its editor (`ide.tsx`) share: the activity bar,
 * the resizable side panel and terminal panel, and the status bar. Sizes and which panels are open are
 * remembered in this browser (`ensemble.code.*`), never anything about the code. Styles: `code.css`.
 */
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode, type RefObject } from "react";
import { cx } from "@/components/ui";
import { usePersistentState } from "@/lib/prefs";
import { LAUNCHER_FLOOR_EVENT } from "@/components/assistant/ask-launcher";
import { useKeyLabel } from "./quick-open";
import { desktopExport } from "@/lib/desktop-export";

export const SIDEBAR_DEFAULT = 260;
export const SIDEBAR_MIN = 200;
export const TERMINAL_DEFAULT = 280;
export const TERMINAL_MIN = 140;
/** The terminal never takes more than this share of the window's height, so the editor stays usable. */
export const TERMINAL_MAX_SHARE = 0.75;
export const FONT_DEFAULT = 13;
export const FONT_MIN = 10;
export const FONT_MAX = 24;

export type IdeLayout = ReturnType<typeof useIdeLayout>;

/**
 * The text size control's scale for what is not the editor or the terminal (the agent's thread, the
 * Welcome), as a CSS variable their content zooms by (`code.css`).
 */
export function textScale(fontSize: number): CSSProperties {
  return { "--code-zoom": String(Math.round((fontSize / FONT_DEFAULT) * 100) / 100) } as CSSProperties;
}

export function useIdeLayout() {
  const [sidebar, setSidebar] = usePersistentState("ensemble.code.panel", true);
  const [phone, setPhone] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  // On a phone the panel is an overlay that starts closed; its desktop preference is left alone.
  const sideOpen = phone ? mobileSidebar : sidebar;
  const setSideOpen = useCallback(
    (open: boolean) => {
      if (phone) setMobileSidebar(open);
      else setSidebar(open);
    },
    [phone, setSidebar],
  );
  const closeOverlay = useCallback(() => setMobileSidebar(false), []);
  /** Opens the panel; safe before the phone check has run (a link that names a panel). */
  const showSide = useCallback(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setMobileSidebar(true);
    else setSidebar(true);
  }, [setSidebar]);
  const [width, setWidth] = usePersistentState("ensemble.code.sidebarWidth", SIDEBAR_DEFAULT);
  const [terminal, setTerminal] = usePersistentState("ensemble.code.terminal", false);
  const [terminalHeight, setTerminalHeight] = usePersistentState("ensemble.code.terminalHeight", TERMINAL_DEFAULT);
  const [fontSize, setFontSize] = usePersistentState("ensemble.code.fontSize", FONT_DEFAULT);
  return { phone, sideOpen, setSideOpen, showSide, closeOverlay, width, setWidth, terminal, setTerminal, terminalHeight, setTerminalHeight, fontSize, setFontSize };
}

/**
 * Keys both windows answer to. None is a bare letter: every letter types. `onQuickOpen` opens quick
 * open with its first text: `""` finds a file or repository (Ctrl/⌘+P), `">"` lists commands
 * (Ctrl/⌘+Shift+P or F1).
 */
export function useIdeKeys(layout: IdeLayout, onQuickOpen?: (initial: string) => void) {
  const { terminal, setTerminal, sideOpen, setSideOpen, fontSize, setFontSize } = layout;
  const quick = useRef(onQuickOpen);
  quick.current = onQuickOpen;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "F1" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && quick.current) {
        event.preventDefault();
        quick.current(">");
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      if (!event.altKey && event.key.toLowerCase() === "p" && quick.current) quick.current(event.shiftKey ? ">" : "");
      else if (event.key === "`") setTerminal(!terminal);
      else if (!event.shiftKey && !event.altKey && event.key.toLowerCase() === "b") setSideOpen(!sideOpen);
      else if (event.shiftKey && (event.key === "+" || event.key === "=")) setFontSize(Math.min(FONT_MAX, fontSize + 1));
      else if (event.shiftKey && (event.key === "_" || event.key === "-")) setFontSize(Math.max(FONT_MIN, fontSize - 1));
      else if (event.shiftKey && (event.key === ")" || event.key === "0")) setFontSize(FONT_DEFAULT);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [terminal, setTerminal, sideOpen, setSideOpen, fontSize, setFontSize]);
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
    if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => undefined);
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

export type ActivityItem = {
  id: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  label: string;
  active?: boolean;
  /** A small count on the icon (changes to review). */
  badge?: number;
  href?: string;
  onClick?: () => void;
};

/** The slim bar on the left; `bottom` items sit at its foot (the terminal). */
export function ActivityBar({ items, bottom = [] }: { items: ActivityItem[]; bottom?: ActivityItem[] }) {
  return (
    <nav className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-line bg-sidebar py-2" aria-label="Code views">
      {items.map((item) => (
        <ActivityButton key={item.id} item={item} />
      ))}
      <div className="flex-1" />
      {bottom.map((item) => (
        <ActivityButton key={item.id} item={item} />
      ))}
    </nav>
  );
}

function ActivityButton({ item, shortLabel }: { item: ActivityItem; shortLabel?: string }) {
  const Icon = item.icon;
  const className = cx("ide-activity relative flex items-center justify-center rounded-md text-muted hover:text-ink", shortLabel ? "min-w-0 flex-1 flex-col gap-1 py-1 text-[11px]" : "h-9 w-9", item.active && "bg-hover text-ink");
  const content = (
    <>
      <Icon size={17} className={shortLabel && item.active ? "text-accent" : undefined} />
      {shortLabel && <span>{shortLabel}</span>}
      {item.badge ? (
        <span className="on-accent absolute -right-0.5 -top-0.5 min-w-[15px] rounded-full px-1 text-center text-[9.5px] font-semibold leading-[15px] tabular-nums" aria-hidden>
          {item.badge > 99 ? "99+" : item.badge}
        </span>
      ) : null}
    </>
  );
  const label = item.badge ? `${item.label} (${item.badge})` : item.label;
  if (item.href) {
    return (
      <Link href={item.href} title={item.label} aria-label={label} data-active={item.active || undefined} className={className}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" title={item.label} aria-label={item.label} aria-pressed={Boolean(item.active)} data-active={item.active || undefined} onClick={item.onClick} className={className}>
      {content}
    </button>
  );
}

/** The share of the window the side panel may take at most, unless a panel asks for less. */
export const SIDEBAR_MAX_SHARE = 0.4;

/**
 * The side panel: resizable on a computer, an overlay that closes on a tap outside on a phone. Dragging
 * never closes it: it stops at `minWidth` (a panel's own, from what it lists) and at `maxShare` of the
 * window.
 */
export function SidePanel({ layout, children, items, bottom = [], minWidth = SIDEBAR_MIN, maxShare = SIDEBAR_MAX_SHARE }: { layout: IdeLayout; children: ReactNode; items: ActivityItem[]; bottom?: ActivityItem[]; minWidth?: number; maxShare?: number }) {
  const [width, change] = useLiveSize(layout.width, layout.setWidth);
  const [viewport, setViewport] = useState(() => (typeof window === "undefined" ? 1440 : window.innerWidth));
  useEffect(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const integrated = !desktopExport();
  useEffect(() => {
    if (!integrated || layout.phone || !layout.sideOpen) return;
    const root = document.documentElement;
    delete root.dataset.sidebarHover;
    root.dataset.codePanel = "open";
    return () => { delete root.dataset.codePanel; };
  }, [integrated, layout.phone, layout.sideOpen]);
  const launcher = <ActivityBar items={items} bottom={bottom} />;
  if (!layout.sideOpen) return launcher;
  const names: Record<string, string> = { files: "Browse", repos: "Browse", search: "Search", scm: "Changes", agent: "Agents", terminal: "Terminal" };
  const cap = Math.max(minWidth, Math.floor(viewport * maxShare));
  const shown = Math.min(cap, Math.max(minWidth, width));
  return (
    <>
      {!integrated && launcher}
      {layout.phone ? <button type="button" className={cx("absolute inset-y-0 right-0 z-10 bg-black/40", integrated ? "left-0" : "left-11")} aria-label="Close code panel" onClick={layout.closeOverlay} /> : null}
      <aside
        className={cx("relative flex min-w-0 shrink-0 flex-col border-r border-line bg-sidebar max-md:absolute max-md:inset-y-0 max-md:z-20 max-md:max-w-[calc(100%-44px)] max-md:shadow-xl", integrated ? "max-md:left-0" : "max-md:left-11")}
        style={{ width: shown }}
        aria-label="Side panel"
      >
        {integrated && <nav aria-label="Code views" className="shelf-code-views flex shrink-0 gap-1 border-b border-line p-1">{[...items.filter(i => i.id !== "agent"), ...items.filter(i => i.id === "agent")].map(item => <ActivityButton key={item.id} item={item} shortLabel={names[item.id]} />)}</nav>}
        {children}
        {integrated && bottom.length > 0 && <div className="shelf-code-footer">{bottom.map(item => <ActivityButton key={item.id} item={item} shortLabel={names[item.id]} />)}</div>}
        {layout.phone ? null : (
          <Sash
            orientation="vertical"
            value={shown}
            min={minWidth}
            max={() => Math.max(minWidth, Math.floor(window.innerWidth * maxShare))}
            reset={Math.max(minWidth, SIDEBAR_DEFAULT)}
            onChange={change}
            label="Resize the side panel"
          />
        )}
      </aside>
    </>
  );
}

/** A side panel's heading row, VS Code style: a small capital label and its actions. */
export function PanelHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-[35px] shrink-0 items-center gap-1 pl-3 pr-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {children}
    </div>
  );
}

/**
 * The terminal's panel under the editor, resized from its top edge: at least 140 px, at most three
 * quarters of the window (`[data-ide-root]`), double-click for the default.
 */
export function BottomPanel({ layout, children }: { layout: IdeLayout; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, change] = useLiveSize(layout.terminalHeight, layout.setTerminalHeight);
  const max = useCallback(() => {
    const ide = box.current?.closest<HTMLElement>("[data-ide-root]");
    const total = ide?.clientHeight || window.innerHeight;
    return Math.max(TERMINAL_MIN, Math.floor(total * TERMINAL_MAX_SHARE));
  }, []);
  // A window made smaller since the height was chosen still leaves the editor its room.
  const [cap, setCap] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setCap(max());
    update();
    const ide = box.current?.closest<HTMLElement>("[data-ide-root]");
    if (ide && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(update);
      observer.observe(ide);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [max]);
  const shown = Math.round(Math.max(TERMINAL_MIN, Math.min(height, cap ?? Number.POSITIVE_INFINITY)));
  return (
    <div ref={box} className="relative flex min-h-0 shrink-0 flex-col" style={{ height: shown }} data-testid="ide-bottom-panel">
      <Sash orientation="horizontal" value={shown} min={TERMINAL_MIN} max={max} reset={TERMINAL_DEFAULT} onChange={change} label="Resize the terminal" />
      {children}
    </div>
  );
}

export function StatusBar({ children }: { children: ReactNode }) {
  // The assistant's floating button sits above this bar rather than over its right end.
  useEffect(() => {
    window.dispatchEvent(new Event(LAUNCHER_FLOOR_EVENT));
    return () => {
      window.dispatchEvent(new Event(LAUNCHER_FLOOR_EVENT));
    };
  }, []);
  return (
    <div data-launcher-floor className="ide-statusbar flex h-[22px] shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap border-t border-line bg-sidebar px-1.5 text-[11.5px] text-muted" data-testid="ide-statusbar">
      {children}
    </div>
  );
}

/** One status bar entry; a button or a link when it does something. */
export function StatusItem({ icon: Icon, children, title, onClick, href, className }: { icon?: ComponentType<{ size?: number; className?: string }>; children: ReactNode; title?: string; onClick?: () => void; href?: string; className?: string }) {
  const body = (
    <>
      {Icon ? <Icon size={11} className="shrink-0" /> : null}
      {children}
    </>
  );
  const base = cx("flex h-full shrink-0 items-center gap-1 rounded-sm px-1.5", className);
  if (href) return <Link href={href} title={title} className={cx(base, "hover:bg-hover hover:text-ink")}>{body}</Link>;
  if (onClick) return <button type="button" title={title} onClick={onClick} className={cx(base, "hover:bg-hover hover:text-ink")}>{body}</button>;
  return <span title={title} className={base}>{body}</span>;
}

export function FontSizeControl({ fontSize, setFontSize }: { fontSize: number; setFontSize: (size: number) => void }) {
  const label = useKeyLabel();
  return (
    <span className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Text size">
      <button type="button" className="icon-btn h-5 w-5" disabled={fontSize <= FONT_MIN} title={`Smaller text (${label("mod+shift+-")})`} aria-label="Smaller text" onClick={() => setFontSize(Math.max(FONT_MIN, fontSize - 1))}>
        <Minus size={10} />
      </button>
      <button type="button" className="min-w-[2.25rem] tabular-nums hover:text-ink" title={`Text size of the editor, the agent and the terminal. Reset (${label("mod+shift+0")})`} onClick={() => setFontSize(FONT_DEFAULT)}>
        {fontSize}px
      </button>
      <button type="button" className="icon-btn h-5 w-5" disabled={fontSize >= FONT_MAX} title={`Bigger text (${label("mod+shift+=")})`} aria-label="Bigger text" onClick={() => setFontSize(Math.min(FONT_MAX, fontSize + 1))}>
        <Plus size={10} />
      </button>
    </span>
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
export function ScrollTabs({ label, className, stripRef, children }: { label: string; className?: string; stripRef?: RefObject<HTMLDivElement | null>; children: ReactNode }) {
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
    <div className="flex min-w-0 flex-1 items-stretch" data-testid="tab-scroll">
      {edges.overflow ? (
        <button type="button" className="tab-scroll-arrow" disabled={!edges.left} onClick={() => step(-1)} aria-label="Show the tab before" title="Previous tabs">
          <ChevronLeft size={14} aria-hidden />
        </button>
      ) : null}
      <div
        ref={box}
        role="tablist"
        aria-label={label}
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
