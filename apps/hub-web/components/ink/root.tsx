"use client";

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type InkActions, InkContext } from "./context";
import type { InkMode } from "./input";
import { InkSelectionBar } from "./selection-bar";
import { InkStore } from "./store";
import { bodyUndoClaim, claimBodyUndo } from "../../lib/undo-ui";
import "./ink.css";

export type InkRootProps = {
  children: ReactNode;
  /**
   * `pen` (default): a pen draws, mouse and touch belong to the host. `draw`: the host's Draw control is on,
   * so a mouse draws too (and a finger, until a pen is seen). `off`: read only.
   */
  mode?: InkMode;
  defaultMode?: InkMode;
  onModeChange?: (mode: InkMode) => void;
  /**
   * Undo, redo, Delete, Escape, and arrow nudges from the keyboard, when focus is in the ink layer or
   * nowhere in particular. Off for a host that routes its own keys (a diagram calls `useInk().undo`).
   */
  shortcuts?: boolean;
};

/**
 * Keys act on ink only when focus is in the ink layer's own parts (its surface, tool row, or selection bar)
 * or nowhere in particular, so a host's own shortcuts (React Flow's Delete, a diagram's undo) keep theirs.
 */
function ours(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target === document.body || target === document.documentElement) return true;
  return !!target.closest("[data-ink-keys]");
}

function editable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/** Holds the ink store for one host screen: every frame, the tool row, and undo share it. */
export function InkRoot({ children, mode, defaultMode = "pen", onModeChange, shortcuts = true }: InkRootProps) {
  const [store] = useState(() => new InkStore(mode ?? defaultMode));
  const controlled = mode !== undefined;
  const modeChange = useRef(onModeChange);
  useLayoutEffect(() => {
    modeChange.current = onModeChange;
  });

  useEffect(() => {
    if (mode !== undefined) store.setMode(mode);
  }, [mode, store]);

  useEffect(() => {
    store.restorePreferences();
  }, [store]);

  const actions = useMemo<InkActions>(
    () => ({
      setMode(next) {
        if (!controlled) store.setMode(next);
        modeChange.current?.(next);
      },
      setTool: (tool) => store.setTool(tool),
      setStyle: (tool, patch) => store.setStyle(tool, patch),
      setFingerDraws: (on) => store.setFingerDraws(on),
      undo: () => void store.undo(),
      redo: () => void store.redo(),
      deleteSelection: () => store.deleteSelection(),
      recolourSelection: (color) => store.recolourSelection(color),
      restyleSelection: (patch, kind) => store.restyleSelection(patch, kind),
      clearSelection: () => store.clearSelection(),
      relayout: (frameId) => store.relayout(frameId),
      lostElements: (frameId) => store.lostElements(frameId),
      releaseLost: (frameId, ids) => store.releaseLost(frameId, ids),
      deleteElements: (frameId, ids) => store.deleteElements(frameId, ids),
      replace: (frameId, elements) => store.replace(frameId, elements),
      reset: (frameId, elements) => store.reset(frameId, elements),
      drop: (frameId, ids) => store.drop(frameId, ids),
    }),
    [controlled, store],
  );

  useEffect(() => {
    if (!shortcuts) return;
    // Arrow nudges collect into one move, written when the key is let go: one version, one undo step.
    let nudge = { x: 0, y: 0 };
    const flushNudge = () => {
      if (!nudge.x && !nudge.y) return;
      nudge = { x: 0, y: 0 };
      store.commitDrag("pointer");
    };
    // Ink used last: with focus on the page (a pen stroke never moves it), ⌘Z is ink's while it has a step,
    // not the app's global undo (components/shell/topbar.tsx). A pointer-down anywhere else lets go.
    const wants = () => {
      const ui = store.ui();
      return ui.mode !== "off" && (ui.penSeen || ui.mode === "draw") && (ui.canUndo || ui.canRedo);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || editable(event.target) || !ours(event.target)) return;
      const ui = store.ui();
      if (ui.mode === "off" || (!ui.penSeen && ui.mode !== "draw")) return;
      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      // With focus on the page, undo is ink's only when ink was the last thing used.
      const onPage = !(event.target instanceof Element) || !event.target.closest("[data-ink-keys]");
      if (command && (key === "z" || key === "y") && onPage && bodyUndoClaim() !== wants) return;
      if (command && key === "z" && !event.altKey) {
        flushNudge();
        const done = event.shiftKey ? store.redo() : store.undo();
        if (done) event.preventDefault();
      } else if (command && key === "y" && !event.metaKey) {
        flushNudge();
        if (store.redo()) event.preventDefault();
      } else if (ui.selection && !command && key.startsWith("arrow")) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        nudge = {
          x: nudge.x + (key === "arrowleft" ? -step : key === "arrowright" ? step : 0),
          y: nudge.y + (key === "arrowup" ? -step : key === "arrowdown" ? step : 0),
        };
        store.setDrag(nudge);
      } else if ((key === "backspace" || key === "delete") && ui.selection) {
        event.preventDefault();
        flushNudge();
        store.deleteSelection();
      } else if (key === "escape") {
        flushNudge();
        if (ui.selection) {
          event.preventDefault();
          store.clearSelection();
        } else if (ui.mode === "draw") {
          event.preventDefault();
          actions.setMode("pen");
        }
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase().startsWith("arrow")) flushNudge();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-ink-keys]")) claimBodyUndo(wants);
      else if (bodyUndoClaim() === wants) claimBodyUndo(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", flushNudge);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      flushNudge();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", flushNudge);
      window.removeEventListener("pointerdown", onPointerDown, true);
      if (bodyUndoClaim() === wants) claimBodyUndo(null);
    };
  }, [actions, shortcuts, store]);

  const value = useMemo(() => ({ store, actions }), [actions, store]);
  return (
    <InkContext.Provider value={value}>
      {children}
      <InkSelectionBar />
    </InkContext.Provider>
  );
}
