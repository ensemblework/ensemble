"use client";
import { BrandMorph } from "./motion/brand-morph";
import { LocalSpinner } from "./motion/loading";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { Info, X } from "lucide-react";
import { createContext, useContext, useId, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeAnchoredPanel, type Side } from "@/lib/place-layer";
import type { Priority, TaskStatus } from "@/lib/api";
import { PRIORITY, STATUS, toneStyle, type Tone } from "@/lib/format";
import { radioKeyTarget } from "@/lib/radio-keys";
import { useModalFocus } from "@/lib/modal-focus";
import { useDelayedFlag } from "@/lib/motion/use-delayed-flag";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** True when the element can still scroll to the right. Re-measures when it mounts or its children resize. */
export function useOverflowRight(): [(node: HTMLDivElement | null) => void, boolean] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!node) return;
    const update = () => setMore(node.scrollWidth - node.clientWidth - node.scrollLeft > 8);
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    const watch = () => {
      observer.disconnect();
      observer.observe(node);
      for (const child of node.children) observer.observe(child);
      update();
    };
    watch();
    const mutations = new MutationObserver(watch);
    mutations.observe(node, { childList: true });
    return () => {
      node.removeEventListener("scroll", update);
      observer.disconnect();
      mutations.disconnect();
    };
  }, [node]);
  return [setNode, more];
}

export function PageHeader({
  title,
  description,
  actions,
  keepActions = false,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Keeps the actions beside the title on a phone instead of under it (one short button). */
  keepActions?: boolean;
}) {
  return (
    <div className={cx("page-head", keepActions && "page-head-keep")}>
      <div className="min-w-0">
        <h1 className="display text-[32px] leading-none">{title}</h1>
        {description ? <div className="mt-2 max-w-2xl text-[14px] leading-5 text-muted">{description}</div> : null}
      </div>
      {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** On a collection screen, the app bar displays the title and the main landmark keeps its heading. */
export function PageToolbar({ title, actions, description }: { title: string; actions?: React.ReactNode; description?: string }) {
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      {actions || description ? (
        <div className="mb-4 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {description && <p className="min-w-0 flex-1 text-[13px] leading-5 text-muted">{description}</p>}
          {actions && <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      ) : null}
    </>
  );
}

export function Tag({ tone = "gray", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("tag", className)} style={toneStyle(tone)}>
      {children}
    </span>
  );
}

/** A feature that works but is still being built: the OS sandbox (docs/24 §1). */
export function BetaTag() {
  return (
    <Tag tone="orange" className="shrink-0">
      Beta
    </Tag>
  );
}

/** Priority in its own muted colour (globals.css --prio-*), with a dot. */
export function PriorityTag({ priority }: { priority: Priority }) {
  const spec = PRIORITY[priority] ?? PRIORITY.p1;
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1.5 py-[1px] text-[11.5px] font-medium leading-4"
      style={{ background: `var(--prio-${spec.key}-bg)`, color: `var(--prio-${spec.key}-fg)` }}
    >
      <span className="size-1.5 rounded-full" style={{ background: `var(--prio-${spec.key})` }} aria-hidden />
      {spec.label}
    </span>
  );
}

const SEVERITY = { critical: { key: "critical", label: "Critical" }, important: { key: "high", label: "Important" }, minor: { key: "low", label: "Minor" } } as const;

/**
 * A review finding's severity (a team role's report, docs/16 §9) in PriorityTag's colours: its word, or with
 * `count` the number of findings of that severity (the word is still read out and shown on hover).
 */
export function SeverityTag({ severity, count }: { severity: keyof typeof SEVERITY; count?: number }) {
  const spec = SEVERITY[severity];
  const name = count === undefined ? spec.label : `${count} ${spec.label.toLowerCase()}`;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-[1px] text-[11px] font-medium leading-4"
      style={{ background: `var(--prio-${spec.key}-bg)`, color: `var(--prio-${spec.key}-fg)` }}
      title={count === undefined ? undefined : name}
      data-severity={severity}
    >
      <span className="size-1.5 rounded-full" style={{ background: `var(--prio-${spec.key})` }} aria-hidden />
      {count === undefined ? spec.label : <><span aria-hidden>{count}</span><span className="sr-only">{name}</span></>}
    </span>
  );
}

export function StatusPill({ status, count }: { status: TaskStatus; count?: number }) {
  const spec = STATUS[status];
  return (
    <span className="inline-flex items-center gap-2">
      <Tag tone={spec.tone}>{spec.label}</Tag>
      {count !== undefined ? <span className="text-[12.5px] text-muted">{count}</span> : null}
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
  small = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  label?: string;
  /** For rows inside a list (the Tools picker's tools). */
  small?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "tap-area relative inline-flex shrink-0 items-center rounded-full border disabled:opacity-50",
        small ? "h-[18px] w-8" : "h-6 w-11",
        checked ? "border-accent bg-accent" : "border-line-strong bg-raised",
      )}
    >
      <span
        className={cx(
          "inline-block rounded-full bg-white shadow",
          small ? "h-3 w-3" : "h-4 w-4",
          checked ? (small ? "translate-x-[15px]" : "translate-x-[22px]") : small ? "translate-x-[2px]" : "translate-x-[3px]",
        )}
      />
    </button>
  );
}

export function Spinner({ size = 16, active = true }: { size?: number; active?: boolean }) {
  return <LocalSpinner size={size} active={active} />;
}

export function InfoTip({ text, label = "More information" }: { text: React.ReactNode; label?: string }) {
  const id = useId();
  const owner = useContext(ModalScope);
  const codeLayer = useContext(CodeLayer);
  const z = useLayerZ(130);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const keep = () => { clearTimeout(timer.current); setOpen(true); };
  const leave = () => { timer.current = setTimeout(() => setOpen(false), 120); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) { setBox(null); return; }
    const place = () => {
      if (!anchor.current || !panel.current) return;
      const next = placeAnchoredPanel({
        anchor: anchor.current.getBoundingClientRect(), panelWidth: 300,
        panelHeight: panel.current.scrollHeight,
        viewport: { width: window.innerWidth, height: window.innerHeight }, gap: 6,
      });
      setBox({ left: next.left, top: next.top, width: next.width, maxHeight: next.maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  return (
    <span ref={anchor} className="inline-flex shrink-0 align-middle" onMouseEnter={keep} onMouseLeave={leave}>
      <button type="button" className="tap-area inline-flex size-6 items-center justify-center rounded-md text-faint hover:bg-hover hover:text-ink"
        aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
        onClick={keep}
        onFocus={keep}
        onBlur={() => setOpen(false)}>
        <Info size={14} />
      </button>
      {open && typeof document !== "undefined" ? createPortal(
        <div ref={panel} id={id} role="tooltip" data-modal-owner={owner} {...codeLayerProps(codeLayer)} onMouseEnter={keep} onMouseLeave={leave}
          className="rounded-lg border border-line-strong bg-raised px-3 py-2 text-[12.5px] font-normal leading-5 text-muted shadow-pop [overflow-wrap:anywhere]"
          style={{ position: "fixed", zIndex: z, ...box, width: box?.width ?? 300, visibility: box ? "visible" : "hidden", overflowY: "auto" }}>
          {text}
        </div>, document.body,
      ) : null}
    </span>
  );
}

export function Empty({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <div className="empty-state" data-motion-slot="state.empty" data-state="idle">
      <BrandMorph size={32} className="mb-2" />
      {title ? <div className="mb-1 font-medium text-ink">{title}</div> : null}
      {children}
    </div>
  );
}

export function QueryError({ error, retry, children }: { error: Error; retry: () => void; children?: React.ReactNode }) {
  return (
    <div role="alert" className="my-3 rounded-lg border border-line bg-panel p-4 text-[13px]">
      <p className="text-ink">{error.message}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={retry}>Try again</button>
        {children}
      </div>
    </div>
  );
}

export function Skeleton({
  className,
  active = true,
  index = 0,
  style,
}: {
  className?: string;
  active?: boolean;
  index?: number;
  style?: React.CSSProperties;
}) {
  const shown = useDelayedFlag(active);
  return (
    <div
      className={cx("skeleton", className)}
      style={{ ...style, ["--i" as string]: index }}
      data-visible={shown ? "1" : "0"}
      data-motion-loading={shown ? "1" : "0"}
      data-motion-slot="content.skeleton"
      data-state={shown ? "loading" : "ready"}
      aria-hidden
    />
  );
}

export function SkeletonRows({
  count = 4,
  rowClassName = "h-11",
  className = "space-y-2",
}: {
  count?: number;
  rowClassName?: string;
  className?: string;
}) {
  return (
    <div className={className} role="status" aria-label="Loading content">
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} index={index} className={cx("w-full", rowClassName)} />
      ))}
    </div>
  );
}

export function SectionCard({
  title,
  info,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  info?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section data-setting-label={title} className={cx("tile section", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 className="flex items-center gap-2 text-[17px] font-semibold">
            {title}
            {info ? <InfoTip text={info} /> : null}
          </h2>
          {description ? <p className="mt-1 text-[13px] leading-5 text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="mt-4">{children}</div> : null}
    </section>
  );
}

export const ModalScope = createContext<string | undefined>(undefined);

/**
 * True inside Code's window (`IdeSpace root`). A popover, tooltip or dialog opened there is drawn in
 * `document.body`, outside the window's theme, so it marks itself `data-code-layer` and takes the
 * window's colours and fonts from the rule the window writes (`components/code/ide-theme.tsx`).
 */
export const CodeLayer = createContext(false);
export const codeLayerProps = (on: boolean) => (on ? { "data-code-layer": "" } : {});

/**
 * The stacking floor for floating layers (menus, dialogs) opened inside a raised surface. The assistant
 * window sits above the page, so a menu or dialog it opens has to start above it, or it opens unseen behind it.
 */
export const LayerFloor = createContext(0);

/** The z-index for a floating layer: its usual place, lifted above the surface it was opened from. */
export function useLayerZ(base: number): number {
  return useContext(LayerFloor) + base;
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label = "Sections",
  panelId,
  stretch = false,
}: {
  label?: string;
  panelId?: string;
  tabs: Array<{ id: T; label: string; badge?: number }>;
  value: T;
  onChange: (value: T) => void;
  /** Below `md` the tabs share the full width. */
  stretch?: boolean;
}) {
  const id = useId();
  return (
    <div aria-label={label} className={cx("mb-6 inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl bg-raised p-1", stretch && "max-md:flex max-md:w-full")} role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`${id}-${tab.id}`}
          aria-selected={value === tab.id}
          aria-controls={panelId}
          tabIndex={value === tab.id ? 0 : -1}
          onKeyDown={(event) => {
            const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!direction && event.key !== "Home" && event.key !== "End") return;
            event.preventDefault();
            const index = tabs.findIndex((item) => item.id === tab.id);
            const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + direction + tabs.length) % tabs.length;
            onChange(tabs[next]!.id);
            (event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next])?.focus();
          }}
          onClick={() => onChange(tab.id)}
          aria-label={tab.badge ? `${tab.label} ${tab.badge}` : undefined}
          className={cx(
            "shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-[13px] transition-colors",
            stretch && "max-md:flex-1",
            value === tab.id ? "bg-panel font-medium text-ink shadow-sm" : "text-muted hover:text-ink",
          )}
        >
          {tab.label}
          {tab.badge ? <span className="ml-1.5 text-2xs text-faint">{tab.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onOutside();
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOutside();
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", esc);
    };
  }, [ref, onOutside, active]);
}

const POPOVER_FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A click-to-open menu anchored to its trigger. Side is chosen once, then kept until resize or scroll.
 * The panel is portalled to the end of the page, where Tab from the trigger never reaches it, so focus
 * moves into it when it opens and back to the trigger when it closes.
 */
export function Popover({
  trigger,
  children,
  align = "left",
  width = 240,
  className,
  fill = false,
  maxHeight = 340,
  scrollInside = false,
  onClose,
}: {
  trigger: (open: boolean, toggle: () => void) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  align?: "left" | "right";
  width?: number;
  className?: string;
  fill?: boolean;
  /** The tallest the panel grows before it scrolls. */
  maxHeight?: number;
  /** The panel is a column that never scrolls: its content scrolls a part of itself, so a head and foot stay in view. */
  scrollInside?: boolean;
  /** The panel closed, however (Escape, a click elsewhere, a pick, the trigger going away). */
  onClose?: () => void;
}) {
  const owner = useContext(ModalScope);
  const codeLayer = useContext(CodeLayer);
  const z = useLayerZ(120);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const side = useRef<Side | null>(null);
  const [box, setBox] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) {
      side.current = null;
      setBox(null);
      return;
    }
    const place = () => {
      const anchor = ref.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!anchor || !panel) return;
      const next = placeAnchoredPanel({
        anchor,
        panelWidth: width,
        panelHeight: Math.min(panel.scrollHeight, maxHeight),
        viewport: { width: window.innerWidth, height: window.innerHeight },
        align,
        previousSide: side.current,
        gap: 4,
      });
      const usedWidth = Math.min(Math.max(next.width, panel.scrollWidth), window.innerWidth - 16);
      const left = Math.max(8, Math.min(next.left, window.innerWidth - 8 - usedWidth));
      side.current = next.side;
      setBox((prev) =>
        prev && prev.top === next.top && prev.left === left && prev.width === usedWidth && prev.maxHeight === next.maxHeight
          ? prev
          : { top: next.top, left, width: usedWidth, maxHeight: Math.min(next.maxHeight, maxHeight) },
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, align, width, maxHeight]);
  const visible = box !== null;
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !visible || !panel || panel.contains(document.activeElement)) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(POPOVER_FOCUSABLE));
    // A panel may name its first control (`data-autofocus` on it or around it), so focus skips an ⓘ before it.
    const named = panel.querySelector<HTMLElement>("[data-autofocus]");
    const first = named?.matches(POPOVER_FOCUSABLE) ? named : named?.querySelector<HTMLElement>(POPOVER_FOCUSABLE);
    (first ?? items.find((node) => node.matches("input, textarea, select")) ?? items[0])?.focus({ preventScroll: true });
  }, [open, visible]);
  const wasOpen = useRef(false);
  const closed = useRef(onClose);
  closed.current = onClose;
  useEffect(() => () => {
    if (wasOpen.current) closed.current?.();
  }, []);
  useLayoutEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    closed.current?.();
    // Focus left with the panel (Escape, a picked item). A click elsewhere keeps its own focus.
    const active = document.activeElement;
    if (active && active !== document.body) return;
    ref.current?.querySelector<HTMLElement>(POPOVER_FOCUSABLE)?.focus({ preventScroll: true });
  }, [open]);
  return (
    <div ref={ref} className={cx("relative min-w-0 max-w-full", fill ? "block w-full" : "inline-block", className)}>
      {trigger(open, () => setOpen((value) => !value))}
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={panelRef}
              data-popover=""
              data-modal-owner={owner}
              {...codeLayerProps(codeLayer)}
              className={cx("pop-in rounded-lg bg-raised p-1 shadow-pop", scrollInside ? "flex flex-col overflow-hidden" : "overflow-auto")}
              style={{
                position: "fixed",
                top: box?.top ?? 0,
                left: box?.left ?? 0,
                width: box?.width ?? width,
                maxHeight: box ? Math.min(box.maxHeight, maxHeight) : maxHeight,
                zIndex: z,
                visibility: box ? "visible" : "hidden",
              }}
            >
              {children(() => setOpen(false))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  active,
  hint,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  hint?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "row-tile flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[13px] disabled:opacity-30",
        active && "bg-hover",
      )}
    >
      <span className="flex min-w-0 items-center gap-2 truncate">{children}</span>
      {hint ? <span className="shrink-0 text-2xs text-faint">{hint}</span> : null}
    </button>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  width = 520,
  className = "",
  bodyClassName = "",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: number;
  className?: string;
  bodyClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const codeLayer = useContext(CodeLayer);
  const z = useLayerZ(70);
  useModalFocus(ref, open, onClose);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <ModalScope.Provider value={titleId}>
    <div ref={ref} data-modal-layer={titleId} {...codeLayerProps(codeLayer)} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
      className="fixed inset-0 flex items-start justify-center bg-black/50 px-3 pt-[8dvh]"
      style={{ zIndex: z }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>

      <div
        className={`pop-in max-h-[84dvh] max-w-full overflow-auto rounded-xl bg-raised shadow-pop ${className}`}
        style={{ width }}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h3 id={titleId} className="text-[15px] font-semibold">{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <div className={`p-4 ${bodyClassName}`}>{children}</div>
      </div>
    </div>
    </ModalScope.Provider>,
    document.body,
  );
}

/** A value that shows as text and turns into an input on click — the Notion property feel. */
export function InlineEdit({
  value,
  placeholder = "Empty",
  onSave,
  multiline,
  className,
}: {
  value: string;
  placeholder?: string;
  onSave: (value: string) => void;
  multiline?: boolean;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    setEditing(false);
    if (draft !== value) onSave(draft);
  };
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={cx("row-tile -mx-1.5 rounded px-1.5 py-0.5 text-left", !value && "text-faint", className)}
      >
        {value || placeholder}
      </button>
    );
  }
  const shared = {
    autoFocus: true,
    value: draft,
    onBlur: commit,
    className: cx("field w-full", className),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.target.value),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        setDraft(value);
        setEditing(false);
      }
      if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) commit();
    },
  };
  return multiline ? <textarea rows={3} {...shared} /> : <input {...shared} />;
}

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium">{label}</span>
      {hint ? <span className="mt-0.5 block text-[12.5px] leading-4 text-muted">{hint}</span> : null}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (value: T) => void;
  label?: string;
}) {
  const current = Math.max(0, options.findIndex((option) => option.id === value));
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-raised p-0.5">
      {options.map((option, index) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          tabIndex={index === current ? 0 : -1}
          onClick={() => onChange(option.id)}
          onKeyDown={(event) => {
            const next = radioKeyTarget(event.key, index, options.length);
            if (next === null) return;
            event.preventDefault();
            onChange(options[next]!.id);
            (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
          }}
          className={cx(
            "rounded-md px-3 py-1 text-[13px] transition-colors",
            value === option.id ? "bg-panel font-medium text-ink shadow-sm" : "text-muted hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Range({
  value,
  min,
  max,
  step,
  onChange,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  label?: string;
}) {
  const current = Number.isFinite(value) ? value : min;
  const pct = ((current - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={current}
      onChange={(event) => onChange(Number(event.target.value))}
      className="range max-w-md"
      style={{ ["--p" as string]: `${pct}%` }}
    />
  );
}

export function SettingRow({
  title,
  tag,
  description,
  info,
  children,
}: {
  title: React.ReactNode;
  /** Beside the title, before the ⓘ (a `BetaTag`). The title stays text, so search can jump to the row. */
  tag?: React.ReactNode;
  description?: React.ReactNode;
  info?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // Wraps instead of squeezing: on a narrow screen the control drops below the text.
    // A row with no description centres its title on the control; with one, the title lines up with the control's top.
    <div data-setting-label={typeof title === "string" ? title : undefined} className={cx("flex flex-wrap justify-between gap-x-6 gap-y-2 py-3", description ? "items-start" : "items-center")}>
      <div className="min-w-0 max-w-[560px] flex-[1_1_15rem]">
        <div className="flex items-center gap-1.5 text-[13.5px] font-medium">{title}{tag}{info ? <InfoTip text={info} /> : null}</div>
        {description ? <div className="mt-0.5 text-[12.5px] leading-[18px] text-muted">{description}</div> : null}
      </div>
      <div className="max-w-full shrink-0">{children}</div>
    </div>
  );
}
