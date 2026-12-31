"use client";

import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, ExternalLink, Info, X } from "lucide-react";
import { createPortal } from "react-dom";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type AnchorHTMLAttributes, type MutableRefObject, type RefObject, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { dismissToast, TOAST_MS, toastError, useToasts, type Toast } from "@node/lib/toast";
import { LocalSpinner } from "./motion/loading";
import { routeHubClick, useOpensInHub } from "@node/lib/embed-client";
import { portalRoot } from "@node/lib/native";

type Tone = "primary" | "ghost" | "danger" | "quiet";

export function InfoTip({ text, label = "More information" }: { text: ReactNode; label?: string }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 8, top: 8, width: 280 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = () => { clearTimeout(timer.current); setOpen(true); };
  const leave = () => { timer.current = setTimeout(() => setOpen(false), 120); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (!anchor.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); setOpen(false); }
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("keydown", escape, true); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const box = anchor.current?.getBoundingClientRect();
      if (!box || !panel.current) return;
      const width = Math.min(280, innerWidth - 16);
      const height = panel.current.offsetHeight;
      setPosition({ width, left: Math.max(8, Math.min(box.left, innerWidth - width - 8)), top: Math.max(8, Math.min(box.bottom + 6, innerHeight - height - 8)) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);
  return <span ref={anchor} className="inline-flex shrink-0" onMouseEnter={show} onMouseLeave={leave}>
    <button type="button" className="inline-flex size-6 items-center justify-center rounded-md text-faint transition-colors duration-150 hover:bg-raised hover:text-ink" aria-label={label} aria-describedby={open ? id : undefined} aria-expanded={open} onClick={show} onFocus={show} onBlur={() => setOpen(false)}><Info size={14} /></button>
    {open ? createPortal(<div ref={panel} id={id} role="tooltip" onMouseEnter={show} onMouseLeave={leave} className="fixed z-[80] max-h-[60dvh] overflow-y-auto overscroll-contain rounded-lg bg-panel px-3 py-2 text-xs leading-5 text-muted shadow-pop" style={position}>{text}</div>, portalRoot()) : null}
  </span>;
}

/** Closes a menu or popover on Escape or a click outside `ref`. */
export function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && close();
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("touchstart", away);
      window.removeEventListener("keydown", key);
    };
  }, [open, close, ref]);
}

/** One row of a menu. */
export function MenuItem({ children, onClick, checked, tone }: { children: ReactNode; onClick: () => void; checked?: boolean; tone?: "danger" }) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      onClick={onClick}
      className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none transition-colors duration-100 hover:bg-raised focus-visible:bg-raised [&>svg]:shrink-0 [&>svg]:text-muted ${tone === "danger" ? "text-danger [&>svg]:!text-danger" : checked ? "text-ink [&>svg]:!text-ink" : ""}`}
    >
      {children}
    </button>
  );
}

export function Button({ tone = "primary", size = "md", className = "", busy, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: "sm" | "md"; busy?: boolean }) {
  const tones: Record<Tone, string> = {
    primary: "bg-accent text-accent-ink hover:brightness-110",
    ghost: "border border-line bg-raised text-ink hover:bg-line/70",
    danger: "bg-danger/10 text-danger hover:bg-danger/[.16]",
    quiet: "text-muted hover:bg-raised hover:text-ink",
  };
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex min-w-0 max-w-full select-none items-center justify-center font-medium transition-[transform,background-color,color,filter] duration-150 ease-out enabled:active:scale-[.96] disabled:cursor-not-allowed disabled:opacity-50 ${size === "sm" ? "min-h-7 gap-1.5 rounded-md px-2.5 py-1 text-xs" : "min-h-9 gap-2 rounded-lg px-3.5 py-1.5 text-[13px]"} ${tones[tone]} ${className}`}
    >
      {busy ? <Spinner size={size === "sm" ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ label, className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...rest} aria-label={label} title={label} className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 ease-out hover:bg-raised hover:text-ink enabled:active:scale-[.96] disabled:opacity-40 md:size-8 [&>svg]:size-[18px] md:[&>svg]:size-4 ${className}`}>
      {children}
    </button>
  );
}

/** Ordinary request feedback: Ensemble's LocalSpinner (at least 14 px, shown after 250 ms). A node's own work uses AgentActivityMark. */
export function Spinner({ size = 16, active = true, className, tone }: { size?: number; active?: boolean; className?: string; tone?: "on-dark" }) {
  return <LocalSpinner size={size} active={active} className={className} tone={tone} />;
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`min-w-0 w-full rounded-lg border border-line bg-raised/50 px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-faint focus:border-ink/30 focus:shadow-[0_0_0_3px_rgb(var(--ink)/.06)] ${props.className ?? ""}`} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`w-full rounded-lg border border-line bg-raised/50 px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-faint focus:border-ink/30 focus:shadow-[0_0_0_3px_rgb(var(--ink)/.06)] ${props.className ?? ""}`} />;
}

/**
 * A link that leaves Node (Ensemble, ensemblework.com, vendors): it opens in a new tab. Inside
 * Ensemble's Nodes tab, a link into Ensemble switches the Hub to that place instead (lib/embed-client.ts).
 */
export function External({ href, children, icon = false, className = "", onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; icon?: boolean }) {
  const inHub = useOpensInHub(href);
  return (
    <a {...rest} href={href} target="_blank" rel="noopener noreferrer" className={className} onClick={event => { onClick?.(event); routeHubClick(event, href); }}>
      {children}
      {icon ? <LinkMark inHub={inHub} className="ml-1 inline align-[-1px]" /> : null}
    </a>
  );
}

/** Where a link goes: a new tab (↗), or, inside Ensemble's Nodes tab, a place in Ensemble itself (›). */
export function LinkMark({ inHub, size = 12, className = "" }: { inHub: boolean; size?: number; className?: string }) {
  const Icon = inHub ? ChevronRight : ExternalLink;
  return <Icon size={size} className={`shrink-0 ${className}`} aria-hidden data-link-mark={inHub ? "hub" : "tab"} />;
}

/** An on/off switch with its label and explanation. */
export function Switch({ checked, onChange, label, hint, info, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: ReactNode; hint?: ReactNode; info?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={`flex items-start justify-between gap-4 ${disabled ? "opacity-60" : ""}`}>
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-sm font-medium"><label id={id} htmlFor={`${id}-switch`} className="cursor-pointer">{label}</label>{info ? <InfoTip text={info} /> : null}</span>
        {hint ? <span className="mt-0.5 block text-xs text-muted">{hint}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        id={`${id}-switch`}
        aria-labelledby={id}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 ${checked ? "bg-accent" : "bg-line"}`}
      >
        <span className={`inline-block size-4 rounded-full shadow-[0_1px_2px_rgb(0_0_0/.3)] transition-transform duration-150 ease-out ${checked ? "translate-x-[18px] bg-accent-ink" : "translate-x-0.5 bg-ink/80"}`} />
      </button>
    </div>
  );
}

/** One setting: its title and one short line on the left, the rest in its ⓘ, and one control on the right (below it when narrow). */
export function SettingRow({ title, hint, info, children }: { title: ReactNode; hint?: ReactNode; info?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-sm font-medium">
          {title}
          {info ? <InfoTip text={info} /> : null}
        </span>
        {hint ? <span className="mt-0.5 block text-xs text-muted">{hint}</span> : null}
      </span>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/**
 * Settings as a list (MausBot's, and the phone app's): rows in unlabelled groups, each opening its own
 * section, which `SettingsSection` heads with Back. One hairline around a group and between its rows.
 */
export function SettingsGroup({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-line overflow-hidden rounded-xl bg-panel shadow-[inset_0_0_0_1px_rgb(var(--line))]">{children}</div>;
}

/** One row of a settings list: its icon, its name, what it is set to now, and a chevron. */
export function SettingsLink({ icon, label, value, onClick, section }: { icon: ReactNode; label: string; value?: ReactNode; onClick: () => void; section?: string }) {
  return (
    <button type="button" onClick={onClick} data-settings-row={section} className="flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-left transition-colors duration-100 hover:bg-ink/[.04] focus-visible:bg-ink/[.04] focus-visible:outline-offset-[-2px]">
      <span className="flex size-4 shrink-0 items-center justify-center text-muted" aria-hidden>{icon}</span>
      <span className="shrink-0 text-[14px]">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-[13px] text-muted">{value}</span>
      <ChevronRight size={16} className="shrink-0 text-faint" aria-hidden />
    </button>
  );
}

/** A section opened from a settings list: Back returns to the list (and to the row that opened it). */
export function SettingsSection({ title, hint, onBack, children }: { title: string; hint?: ReactNode; onBack: () => void; children: ReactNode }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    back.current?.closest("[data-drawer-body]")?.scrollTo({ top: 0 });
  }, []);
  // In a drawer, Escape anywhere in it goes back first (wherever focus is); a menu or picker that is open keeps it.
  const inDrawer = useDrawerBack(onBack);
  return (
    <section className="space-y-4" aria-label={title} onKeyDown={inDrawer ? undefined : (event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onBack(); } }}>
      <div className="-ml-1.5 flex items-center gap-1">
        <button ref={back} type="button" onClick={onBack} aria-label={`Back from ${title}`} className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-100 hover:bg-raised hover:text-ink">
          <ChevronLeft size={18} aria-hidden />
        </button>
        <h3 className="min-w-0 truncate text-[15px] font-semibold">{title}</h3>
      </div>
      {hint ? <p className="-mt-2 text-[13px] leading-5 text-muted">{hint}</p> : null}
      {children}
    </section>
  );
}

/** A small set of mutually exclusive choices, like a tab strip. */
export function Segmented<T extends string>({ value, onChange, options, label, size = "md" }: { value: T; onChange: (next: T) => void; options: ReadonlyArray<{ id: T; label: ReactNode; title?: string }>; label: string; size?: "sm" | "md" }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-raised p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          title={option.title}
          onClick={() => onChange(option.id)}
          className={`inline-flex items-center gap-1.5 rounded-md transition-colors duration-150 ${size === "sm" ? "px-2 py-1 text-xs" : "px-3 py-1.5 text-[13px]"} ${value === option.id ? "bg-panel font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/.25),0_0_0_1px_rgb(var(--line))]" : "text-muted hover:text-ink"}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function ToastItem({ row }: { row: Toast }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const remaining = useRef(TOAST_MS);
  const paused = hovered || focused || hidden;
  useEffect(() => {
    const sync = () => setHidden(document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  useEffect(() => {
    if (paused) return;
    const started = performance.now();
    const timer = window.setTimeout(() => dismissToast(row.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - started));
    };
  }, [paused, row.id]);
  const Icon = row.tone === "error" ? CircleAlert : row.tone === "ok" ? CircleCheck : Info;
  const tone = row.tone === "error" ? "text-danger" : row.tone === "ok" ? "text-ok" : "text-muted";
  return (
    <div role={row.tone === "error" ? "alert" : "status"} className="node-toast pointer-events-auto relative flex w-full max-w-[420px] items-center gap-2.5 overflow-hidden rounded-xl bg-panel px-3 py-2 text-[13px] text-ink shadow-pop"
      data-paused={paused || undefined}
      onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true); }} onPointerLeave={() => setHovered(false)}
      onFocus={event => setFocused(event.target.matches(":focus-visible"))}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <Icon size={16} className={`shrink-0 ${tone}`} aria-hidden />
      <span className="min-w-0 flex-1 break-words">{row.text}</span>
      <button type="button" className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink" aria-label="Dismiss notification" onClick={() => dismissToast(row.id)}><X size={15} className="pointer-events-none" aria-hidden /></button>
      <span className={`toast-drain absolute inset-x-0 bottom-0 h-0.5 origin-left ${row.tone === "error" ? "bg-danger/60" : "bg-accent/60"}`} style={{ animationDuration: `${TOAST_MS}ms`, animationPlayState: paused ? "paused" : "running" }} aria-hidden />
    </div>
  );
}

/** One local countdown per visible notification, paused while it is being read. */
export function Toaster() {
  const toasts = useToasts();
  const current = useRef(toasts);
  const mounted = useRef(false);
  current.current = toasts;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const ids = current.current.map(row => row.id);
      // Strict Mode's immediate remount keeps its notifications; leaving the app does not.
      queueMicrotask(() => { if (!mounted.current) for (const id of ids) dismissToast(id); });
    };
  }, []);
  if (!toasts.length) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4">
      {toasts.map(row => <ToastItem key={row.id} row={row} />)}
    </div>, portalRoot(),
  );
}

/** A labelled input; `group` for a set of buttons or choices, which a <label> must not wrap. */
export function Field({ label, hint, error, group = false, children }: { label: string; hint?: ReactNode; error?: string | null; group?: boolean; children: ReactNode }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="block space-y-1.5" {...(group ? { role: "group", "aria-label": label } : {})}>
      <span className="block text-[13px] font-medium">{label}</span>
      {children}
      {error ? (
        <span className="block text-xs text-danger" role="alert">
          {error}
        </span>
      ) : null}
      {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
    </Tag>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "ok" | "warn"; children: ReactNode }) {
  const tones = { info: "bg-raised text-ink", error: "bg-danger/10 text-danger", ok: "bg-ok/10 text-ok", warn: "bg-warn/10 text-warn" };
  return <div className={`rounded-lg px-3 py-2 text-[13px] ${tones[tone]}`}>{children}</div>;
}

const drawerLayers = new Set<HTMLDivElement>();
let drawerShell: { element: HTMLElement; inert: boolean } | null = null;
function syncDrawerLayers() {
  const active = [...drawerLayers].at(-1);
  for (const layer of drawerLayers) layer.inert = layer !== active;
  if (drawerLayers.size) {
    const shell = document.querySelector<HTMLElement>(".chat-shell");
    if (shell && !drawerShell) drawerShell = { element: shell, inert: shell.inert };
    if (drawerShell) drawerShell.element.inert = true;
  } else if (drawerShell) {
    drawerShell.element.inert = drawerShell.inert;
    drawerShell = null;
  }
}

/** What a drawer's content asks of it: Escape goes back from an open section; closing asks first while work is unsaved. */
type DrawerHooks = { back: (() => void) | null; guard: (() => boolean) | null };
const DrawerHooksContext = createContext<MutableRefObject<DrawerHooks> | null>(null);

/** While mounted in a drawer, Escape calls `back` instead of closing it. Returns whether it is in a drawer. */
export function useDrawerBack(back: () => void): boolean {
  const hooks = useContext(DrawerHooksContext);
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    if (!hooks) return;
    const call = () => latest.current();
    hooks.current.back = call;
    return () => { if (hooks.current.back === call) hooks.current.back = null; };
  }, [hooks]);
  return Boolean(hooks);
}

/** While `guard` is set, closing the drawer (Close, Escape, the scrim) asks it first: it returns whether to close. */
export function useDrawerGuard(guard: (() => boolean) | null) {
  const hooks = useContext(DrawerHooksContext);
  const latest = useRef(guard);
  latest.current = guard;
  const active = guard !== null;
  useEffect(() => {
    if (!hooks || !active) return;
    const call = () => latest.current?.() ?? true;
    hooks.current.guard = call;
    return () => { if (hooks.current.guard === call) hooks.current.guard = null; };
  }, [hooks, active]);
}

/** For content that renders its own drawer: asks before the drawer closes while `ask` is set. */
export function DrawerGuard({ ask }: { ask: (() => boolean) | null }) {
  useDrawerGuard(ask);
  return null;
}

export function Drawer({ open, onClose, title, children, side = "right" }: { open: boolean; onClose: () => void; title: string; children: ReactNode; side?: "left" | "right" | "center" | "top" }) {
  const hooks = useRef<DrawerHooks>({ back: null, guard: null });
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(460);
  const [viewport, setViewport] = useState(0);
  const drag = useRef<{ x: number; width: number; next: number } | null>(null);
  const frame = useRef<number | null>(null);
  const minWidth = Math.min(360, viewport);
  const maxWidth = Math.max(minWidth, Math.min(800, Math.floor(viewport * .85)));
  const shownWidth = Math.max(minWidth, Math.min(maxWidth, width));
  const clampWidth = (value: number) => Math.round(Math.max(minWidth, Math.min(maxWidth, value)));
  const saveWidth = (value: number) => {
    const next = clampWidth(value);
    setWidth(next);
    try { localStorage.setItem("node.drawer-width", String(next)); } catch (error) { toastError(error); }
  };
  useEffect(() => {
    if (!open || side !== "right") return;
    try {
      const saved = localStorage.getItem("node.drawer-width");
      setWidth(saved && Number.isFinite(Number(saved)) && Number(saved) > 0 ? Number(saved) : 460);
    } catch (error) { toastError(error); }
    const resize = () => setViewport(window.innerWidth);
    resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      drag.current = null;
    };
  }, [open, side]);
  const finishResize = (cancel = false) => {
    const resizing = drag.current;
    if (!resizing) return;
    drag.current = null;
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; }
    panelRef.current?.removeAttribute("data-resizing");
    const next = cancel ? shownWidth : resizing.next;
    if (panelRef.current) panelRef.current.style.width = `${next}px`;
    if (!cancel) saveWidth(next);
  };
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const requestClose = () => {
    if (hooks.current.guard && !hooks.current.guard()) return;
    closeRef.current();
  };
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = ref.current;
    if (panel) drawerLayers.add(panel);
    syncDrawerLayers();
    const viewport = window.visualViewport;
    const resize = () => {
      if (panel && viewport && window.innerWidth < 768 && viewport.scale === 1) panel.style.height = `${viewport.height}px`;
      else panel?.style.removeProperty("height");
    };
    resize();
    viewport?.addEventListener("resize", resize);
    window.addEventListener("resize", resize);
    panel?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if ([...drawerLayers].at(-1) !== panel || !panel) return;
      const focusedDialog = document.activeElement?.closest('[role="dialog"]');
      if (focusedDialog && focusedDialog !== panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (hooks.current.back) hooks.current.back();
        else if (!hooks.current.guard || hooks.current.guard()) closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const controls = [...panel.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]')].filter(node => node.tabIndex >= 0);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) { event.preventDefault(); last?.focus(); }
      else if (!panel.contains(document.activeElement) || (!event.shiftKey && (document.activeElement === last || document.activeElement === panel))) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      viewport?.removeEventListener("resize", resize);
      window.removeEventListener("resize", resize);
      if (panel) drawerLayers.delete(panel);
      syncDrawerLayers();
      opener?.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div ref={ref} tabIndex={-1} className="fixed inset-x-0 top-0 z-50 flex h-[var(--node-viewport-height,100dvh)] outline-none" role="dialog" aria-modal aria-label={title}>
      <button type="button" tabIndex={-1} className="drawer-scrim absolute inset-0 bg-black/45" aria-label="Dismiss overlay" onClick={requestClose} />
      <div
        ref={panelRef}
        data-drawer-panel
        onClickCapture={(event) => {
          // A link that leaves (Computers, All routines, a routine's page) asks the same as closing; a new tab does not.
          const link = (event.target as Element).closest?.("a[href]");
          if (!link || link.getAttribute("target") === "_blank" || !hooks.current.guard || hooks.current.guard()) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        style={side === "right" && viewport >= 768 ? { width: shownWidth } : undefined}
        className={
          side === "left"
            ? "chat-drawer drawer-left relative flex h-full w-[min(340px,90vw)] min-w-0 flex-col bg-sidebar shadow-pop"
            : side === "center"
            ? "drawer-center relative m-auto max-h-[90%] w-[min(560px,94vw)] overflow-y-auto overscroll-y-contain rounded-2xl bg-panel p-5 shadow-pop scroll-thin"
            : side === "top"
              ? "drawer-top relative mx-auto mt-[8dvh] max-h-[80%] w-[min(680px,94vw)] self-start overflow-y-auto overscroll-y-contain rounded-2xl bg-panel p-4 shadow-pop scroll-thin"
              : "resizable-drawer drawer-right relative ml-auto flex h-full min-w-0 w-[min(460px,100vw)] flex-col border-l border-line bg-sidebar shadow-pop"
        }
      >
        <div data-drawer-header className={`z-10 flex shrink-0 items-center justify-between gap-2 ${side === "right" ? "border-b border-line bg-sidebar px-4 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]" : side === "left" ? "bg-sidebar px-3 pt-3" : "sticky top-0 mb-3 bg-panel"}`}>
          <h2 className="min-w-0 truncate text-[15px] font-semibold">{title}</h2>
          <IconButton label="Close" onClick={requestClose}>
            <X size={18} />
          </IconButton>
        </div>
        <DrawerHooksContext.Provider value={hooks}>
          {side === "left" ? <div className="min-h-0 flex-1">{children}</div> : side === "right" ? <div data-drawer-body className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-4">{children}</div> : children}
        </DrawerHooksContext.Provider>
        {side === "right" && viewport >= 768 ? <div role="separator" aria-label="Settings panel width" aria-orientation="vertical" aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={shownWidth} tabIndex={0}
          title="Drag or use arrow keys to resize. Double-click to reset."
          className="sidebar-resize absolute -left-1 inset-y-0 z-20 w-2 cursor-col-resize touch-none"
          onDoubleClick={() => saveWidth(460)}
          onKeyDown={event => {
            if (event.key === "Escape" && drag.current) { event.stopPropagation(); finishResize(true); return; }
            const next = event.key === "ArrowLeft" ? shownWidth + 16 : event.key === "ArrowRight" ? shownWidth - 16 : event.key === "Home" ? minWidth : event.key === "End" ? maxWidth : null;
            if (next !== null) { event.preventDefault(); saveWidth(next); }
          }}
          onPointerDown={event => {
            if (event.button !== 0 || !panelRef.current) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            const actual = panelRef.current.getBoundingClientRect().width;
            drag.current = { x: event.clientX, width: actual, next: actual };
            panelRef.current.setAttribute("data-resizing", "true");
          }}
          onPointerMove={event => {
            if (!drag.current) return;
            drag.current.next = clampWidth(drag.current.width + drag.current.x - event.clientX);
            frame.current ??= requestAnimationFrame(() => { frame.current = null; if (panelRef.current && drag.current) panelRef.current.style.width = `${drag.current.next}px`; });
          }}
          onPointerUp={() => finishResize()} onPointerCancel={() => finishResize(true)} onLostPointerCapture={() => finishResize()}
        /> : null}
      </div>
    </div>, portalRoot(),
  );
}

export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "accent" | "ok" | "warn" | "danger" | "private" }) {
  const tones = { muted: "bg-raised text-muted", accent: "bg-accent/[.14] text-muted", ok: "bg-ok/[.14] text-ok", warn: "bg-warn/[.14] text-warn", danger: "bg-danger/[.14] text-danger", private: "bg-private/[.14] text-private" };
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-px text-[11px] font-medium leading-4 ${tones[tone]}`}>{children}</span>;
}
