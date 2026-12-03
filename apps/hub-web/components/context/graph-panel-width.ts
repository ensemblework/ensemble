"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type RefObject } from "react";
import { perFrame, type PerFrame } from "@/lib/motion/drag";
import { clampPanelWidth, type PanelWidth } from "@/lib/panel-width";

export const GRAPH_PANEL_WIDTH: PanelWidth = {
  cssVar: "--graph-details-w", storageKey: "ensemble.graph.details.width", min: 240, max: 560, fallback: 320,
};

export function graphPanelBounds(available: number) {
  const max = Math.min(GRAPH_PANEL_WIDTH.max, Math.max(0, Math.floor(available - 240)));
  return { min: Math.min(GRAPH_PANEL_WIDTH.min, max), max };
}

/** Keep the preferred width when the graph narrows, including its stacked phone layout. */
export function useGraphPanelWidth(panel: RefObject<HTMLElement | null>) {
  const [preferred, setPreferred] = useState(GRAPH_PANEL_WIDTH.fallback);
  const [available, setAvailable] = useState(0);
  const [active, setActive] = useState(false);
  const current = useRef(preferred);
  const drag = useRef<{ pointer: number; start: number; handle: HTMLElement; move: PerFrame<[number]> } | null>(null);
  const bounds = graphPanelBounds(available);
  const enabled = available > 470;
  const width = clampPanelWidth({ ...GRAPH_PANEL_WIDTH, ...bounds }, preferred);

  const update = (value: number, save = false) => {
    const next = clampPanelWidth({ ...GRAPH_PANEL_WIDTH, ...bounds }, value);
    current.current = next;
    setPreferred(next);
    if (save) {
      try { window.localStorage.setItem(GRAPH_PANEL_WIDTH.storageKey, String(next)); } catch { /* storage disabled */ }
    }
  };
  const reset = () => {
    current.current = GRAPH_PANEL_WIDTH.fallback;
    setPreferred(GRAPH_PANEL_WIDTH.fallback);
    try { window.localStorage.removeItem(GRAPH_PANEL_WIDTH.storageKey); } catch { /* storage disabled */ }
  };
  const finish = (cancel = false) => {
    const resizing = drag.current;
    if (!resizing) return;
    drag.current = null;
    if (cancel) {
      resizing.move.cancel();
      current.current = resizing.start;
      setPreferred(resizing.start);
    } else {
      resizing.move.flush();
      try { window.localStorage.setItem(GRAPH_PANEL_WIDTH.storageKey, String(current.current)); } catch { /* storage disabled */ }
    }
    if (resizing.handle.hasPointerCapture?.(resizing.pointer)) resizing.handle.releasePointerCapture(resizing.pointer);
    setActive(false);
  };

  useLayoutEffect(() => {
    try {
      const saved = window.localStorage.getItem(GRAPH_PANEL_WIDTH.storageKey);
      const value = saved?.trim() ? Number(saved) : NaN;
      if (Number.isFinite(value) && value >= GRAPH_PANEL_WIDTH.min && value <= GRAPH_PANEL_WIDTH.max) {
        current.current = Math.round(value);
        setPreferred(current.current);
      }
    } catch { /* storage disabled */ }
    const body = panel.current?.parentElement;
    if (!body) return;
    const measure = () => setAvailable(body.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => {
      observer.disconnect();
      drag.current?.move.cancel();
      drag.current = null;
    };
  }, [panel]);

  useLayoutEffect(() => { finish(true); }, [available]);

  const handleProps: HTMLAttributes<HTMLDivElement> = {
    role: "separator", tabIndex: 0,
    "aria-label": "Resize record panel", "aria-orientation": "vertical",
    "aria-valuemin": bounds.min, "aria-valuemax": bounds.max, "aria-valuenow": width,
    "aria-valuetext": `${width} pixels`,
    title: "Drag or use Left and Right arrows to resize. Home or double-click resets.",
    onDoubleClick: reset,
    onKeyDown: (event) => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      } else if (event.key === "Home") {
        event.preventDefault();
        reset();
      } else if (event.key === "End") {
        event.preventDefault();
        update(bounds.max, true);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        update(width + (event.key === "ArrowLeft" ? 16 : -16), true);
      }
    },
    onPointerDown: (event) => {
      if (event.button !== 0 || drag.current) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const x = event.clientX;
      drag.current = { pointer: event.pointerId, start: current.current, handle: event.currentTarget,
        move: perFrame((nextX) => update(width + x - nextX)) };
      setActive(true);
    },
    onPointerMove: (event) => { if (drag.current?.pointer === event.pointerId) drag.current.move(event.clientX); },
    onPointerUp: (event) => {
      if (drag.current?.pointer !== event.pointerId) return;
      drag.current.move(event.clientX);
      finish();
    },
    onPointerCancel: () => finish(true),
    onLostPointerCapture: () => finish(true),
  };

  return {
    enabled, active, width, bounds, handleProps,
    style: { [GRAPH_PANEL_WIDTH.cssVar]: `${width}px` } as CSSProperties,
    narrower: () => update(width - 32, true), wider: () => update(width + 32, true), reset,
  };
}
