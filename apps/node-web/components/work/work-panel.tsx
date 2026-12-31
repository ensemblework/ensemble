"use client";

/**
 * The work panel on the chat's right (ORCA's right sidebar, Ensemble Agents' session panel): one plan,
 * session or question in full, or the conversation's whole work tree. Beside the chat from 1024 px,
 * resizable and remembered in this browser; a sheet over the chat below that.
 */
import { ArrowLeft, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toastError } from "@node/lib/toast";
import { Drawer, IconButton } from "../ui";
import { ActivityView } from "../motion/activity-view";

const KEY = "node.work-panel-width";
const MIN = 360;
const MAX = 760;
const DEFAULT = 440;

/** From this width the work panel sits beside the chat; below it, it is a sheet over the chat. */
export const WORK_PANEL_WIDE = "(min-width: 1024px)";

export function useWide(query = WORK_PANEL_WIDE) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const media = matchMedia(query);
    const sync = () => setWide(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);
  return wide;
}

export function WorkPanel({ open, title, subtitle, icon, onClose, onBack, actions, children }: { open: boolean; title: string; subtitle?: ReactNode; icon?: ReactNode; onClose: () => void; onBack?: () => void; actions?: ReactNode; children: ReactNode }) {
  const wide = useWide();
  const [width, setWidth] = useState(DEFAULT);
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number; next: number } | null>(null);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(KEY));
      if (Number.isFinite(saved) && saved > 0) setWidth(Math.max(MIN, Math.min(MAX, saved)));
    } catch (error) { toastError(error); }
  }, []);
  const save = (value: number) => {
    const next = Math.round(Math.max(MIN, Math.min(MAX, value)));
    setWidth(next);
    try { localStorage.setItem(KEY, String(next)); } catch (error) { toastError(error); }
  };
  if (!open) return null;
  const head = (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {onBack ? <IconButton label="All work here" onClick={onBack}><ArrowLeft /></IconButton> : null}
      {icon ? <span className="flex shrink-0 items-center">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold leading-5">{title}</span>
        {subtitle ? <span className="block truncate text-xs leading-4 text-faint">{subtitle}</span> : null}
      </span>
    </div>
  );
  if (!wide) {
    return (
      <Drawer open onClose={onClose} title={title}>
        {onBack || subtitle || actions ? (
          <div className="-mt-1.5 mb-3 flex min-h-8 items-center gap-1">
            {onBack ? <IconButton label="All work here" onClick={onBack}><ArrowLeft /></IconButton> : null}
            {icon ? <span className="flex shrink-0 items-center">{icon}</span> : null}
            <span className="min-w-0 flex-1 truncate text-xs text-faint">{subtitle}</span>
            {actions}
          </div>
        ) : null}
        <ActivityView>{children}</ActivityView>
      </Drawer>
    );
  }
  return (
    <aside ref={ref} aria-label={`Work: ${title}`} data-work-panel className="work-panel relative flex h-full shrink-0 flex-col border-l border-line bg-sidebar" style={{ width }}>
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-line px-2.5">
        {head}
        {actions}
        <IconButton label="Close the work panel" onClick={onClose}><X /></IconButton>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain p-3"><ActivityView>{children}</ActivityView></div>
      <div role="separator" aria-label="Work panel width" aria-orientation="vertical" aria-valuemin={MIN} aria-valuemax={MAX} aria-valuenow={width} tabIndex={0}
        title="Drag or use arrow keys to resize. Double-click to reset."
        className="sidebar-resize absolute -left-1 inset-y-0 z-20 w-2 cursor-col-resize touch-none"
        onDoubleClick={() => save(DEFAULT)}
        onKeyDown={(event) => {
          const next = event.key === "ArrowLeft" ? width + 16 : event.key === "ArrowRight" ? width - 16 : event.key === "Home" ? MIN : event.key === "End" ? MAX : null;
          if (next !== null) { event.preventDefault(); save(next); }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !ref.current) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width: ref.current.getBoundingClientRect().width, next: width };
          ref.current.setAttribute("data-resizing", "true");
        }}
        onPointerMove={(event) => {
          if (!drag.current || !ref.current) return;
          drag.current.next = Math.max(MIN, Math.min(MAX, drag.current.width + drag.current.x - event.clientX));
          ref.current.style.width = `${drag.current.next}px`;
        }}
        onPointerUp={() => { if (drag.current) { save(drag.current.next); drag.current = null; ref.current?.removeAttribute("data-resizing"); } }}
        onPointerCancel={() => { drag.current = null; ref.current?.removeAttribute("data-resizing"); if (ref.current) ref.current.style.width = `${width}px`; }}
      />
    </aside>
  );
}
