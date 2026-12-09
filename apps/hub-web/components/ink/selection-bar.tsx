"use client";

import { Trash2 } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useInkContext } from "./context";

const GAP = 10;
const EDGE = 8;

/**
 * Delete for a lasso selection, floating above the selection box (below it near the top of the window) and
 * hidden while the selection is dragged. Drag the selection or use the arrow keys to move it; the tool row's
 * colours and widths restyle it, so only one palette is on screen.
 */
export function InkSelectionBar() {
  const { store, actions } = useInkContext();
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
      const width = bar.offsetWidth;
      const height = bar.offsetHeight;
      let top = rect.top - height - GAP;
      if (top < EDGE) top = Math.min(rect.bottom + GAP, window.innerHeight - height - EDGE);
      const left = Math.min(Math.max(rect.left + rect.width / 2 - width / 2, EDGE), Math.max(EDGE, window.innerWidth - width - EDGE));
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
