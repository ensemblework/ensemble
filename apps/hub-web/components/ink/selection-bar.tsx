"use client";

import { Trash2 } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useInkContext } from "./context";

const GAP = 10;
const EDGE = 8;

type Box = { left: number; top: number; right: number; bottom: number };

function overlap(a: Box, b: Box): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Where the bar goes: the first of above, below, right, left of the selection, then its outer corners, that
 * stays inside `bounds` and covers nothing in `avoid` (the host's content, the tool row); then the same places
 * one bar farther out. Failing that, the nearby candidate that covers least, kept inside `bounds`.
 */
export function placeBar(selection: Box, size: { width: number; height: number }, bounds: Box, avoid: readonly Box[]): { left: number; top: number } {
  const { width, height } = size;
  const cx = (selection.left + selection.right) / 2 - width / 2;
  const cy = (selection.top + selection.bottom) / 2 - height / 2;
  const above = selection.top - height - GAP;
  const below = selection.bottom + GAP;
  const right = selection.right + GAP;
  const left = selection.left - width - GAP;
  const candidates = [
    { left: cx, top: above },
    { left: cx, top: below },
    { left: right, top: cy },
    { left: left, top: cy },
    { left: right, top: above },
    { left: left, top: above },
    { left: right, top: below },
    { left: left, top: below },
  ];
  const clamp = (c: { left: number; top: number }) => ({
    left: Math.min(Math.max(c.left, bounds.left), Math.max(bounds.left, bounds.right - width)),
    top: Math.min(Math.max(c.top, bounds.top), Math.max(bounds.top, bounds.bottom - height)),
  });
  const box = (c: { left: number; top: number }): Box => ({ left: c.left, top: c.top, right: c.left + width, bottom: c.top + height });
  const covered = (c: { left: number; top: number }) => avoid.reduce((sum, rect) => sum + overlap(box(c), rect), 0);
  // The same places one bar farther out, for a selection packed between blocks (a zoomed-out diagram).
  const above2 = above - height - GAP;
  const below2 = below + height + GAP;
  const right2 = right + width + GAP;
  const left2 = left - width - GAP;
  const farther = [
    { left: cx, top: above2 },
    { left: cx, top: below2 },
    { left: right2, top: cy },
    { left: left2, top: cy },
    { left: right2, top: above2 },
    { left: left2, top: above2 },
    { left: right2, top: below2 },
    { left: left2, top: below2 },
  ];
  for (const c of [...candidates, ...farther]) {
    const inside = c.left >= bounds.left && c.top >= bounds.top && c.left + width <= bounds.right && c.top + height <= bounds.bottom;
    if (inside && covered(c) === 0) return c;
  }
  let best = clamp(candidates[0]!);
  let least = Infinity;
  for (const c of candidates) {
    const fitted = clamp(c);
    // Covering the strokes themselves is worse than covering anything else.
    const cost = covered(fitted) + 4 * overlap(box(fitted), selection);
    if (cost < least) {
      least = cost;
      best = fitted;
    }
  }
  return best;
}

/**
 * Delete for a lasso selection, floating above the selection box (below it near the top of the window) and
 * hidden while the selection is dragged. Drag the selection or use the arrow keys to move it; the tool row's
 * colours and widths restyle it, so only one palette is on screen.
 */
export function InkSelectionBar({ avoid }: { avoid?: () => readonly DOMRect[] }) {
  const { store, actions } = useInkContext();
  const avoidRef = useRef(avoid);
  avoidRef.current = avoid;
  const ui = useSyncExternalStore(store.subscribeUi, store.ui, store.ui);
  const busy = useSyncExternalStore(store.subscribeBusy, store.busy, store.busy);
  const barRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const selection = ui.selection;
  const open = !!selection && !busy && ui.mode !== "off";
  const frameId = selection?.frameId ?? null;
  // Re-render when the selected strokes change (recoloured), not only when the selection does.
  const subscribe = useCallback((listener: () => void) => (frameId ? store.subscribeFrame(frameId, listener) : () => {}), [frameId, store]);
  const read = useCallback(() => (frameId ? store.frameSnapshot(frameId) : null), [frameId, store]);
  useSyncExternalStore(subscribe, read, read);

  useLayoutEffect(() => {
    if (!open || !selection) {
      setPlace(null);
      return;
    }
    let raf = 0;
    const measure = () => {
      raf = 0;
      const box = store.host(selection.frameId)?.selectionBox();
      const bar = barRef.current;
      if (!box || !bar) return;
      const rect = box.getBoundingClientRect();
      const area = store.host(selection.frameId)?.hitArea();
      const bounds = {
        left: Math.max(EDGE, area?.left ?? EDGE),
        top: Math.max(EDGE, area?.top ?? EDGE),
        right: Math.min(window.innerWidth - EDGE, area?.right ?? window.innerWidth),
        bottom: Math.min(window.innerHeight - EDGE, area?.bottom ?? window.innerHeight),
      };
      // The tool row is always in the way; the host names its own content (a diagram's blocks and bars).
      const rows = Array.from(document.querySelectorAll(".ink-row[data-ink-chrome]"))
        .filter((element) => element !== bar)
        .map((element) => element.getBoundingClientRect());
      const { left, top } = placeBar(rect, { width: bar.offsetWidth, height: bar.offsetHeight }, bounds, [...rows, ...(avoidRef.current?.() ?? [])]);
      setPlace((current) => (current && current.left === left && current.top === top ? current : { left, top }));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    const unsubscribe = store.subscribeFrame(selection.frameId, schedule);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      unsubscribe();
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [open, selection, store]);

  if (!open || typeof document === "undefined") return null;
  // In the browser's full screen (a diagram's canvas only) only that element's subtree is drawn.
  const layer = document.fullscreenElement ?? document.body;
  const count = store.selectedElements().length;

  return createPortal(
    <div
      ref={barRef}
      className="ink-row ink-selection-bar"
      data-ink-keys=""
      data-ink-chrome=""
      role="toolbar"
      aria-label={count === 1 ? "Selected stroke" : `${count} selected strokes`}
      style={place ? { left: place.left, top: place.top } : { visibility: "hidden" }}
    >
      <button type="button" className="ink-btn ink-delete" aria-label="Delete" onClick={actions.deleteSelection}>
        <Trash2 size={20} strokeWidth={1.75} aria-hidden />
        <span className="ink-tip" aria-hidden="true">
          Delete
        </span>
      </button>
    </div>,
    layer,
  );
}
