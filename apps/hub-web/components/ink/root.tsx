"use client";

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type InkActions, InkContext, type InkHostHistory } from "./context";
import type { InkMode } from "./input";
import { InkSelectionBar } from "./selection-bar";
import { InkStore } from "./store";
import { INK_CHROME, bodyUndoClaim, claimBodyUndo, inkOwnsUndo } from "../../lib/undo-ui";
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
   * nowhere in particular. Off for a host that routes all its keys itself.
   */
  shortcuts?: boolean;
  /**
   * The host's undo history, for one stack with its own edits (a diagram). Ink's steps are announced through
   * `recorded()`; Undo and Redo on the tool row and from the keyboard call the host's, and the host calls
   * `useInk().undoInk` / `redoInk` when ink's step is next.
   */
  history?: InkHostHistory;
  /**
   * The host's content the lasso's selection bar should not cover, on screen (a diagram's blocks, line labels,
   * and floating bars). The bar tries above, below, beside, then the corners of the selection.
   */
  avoidRects?: () => readonly DOMRect[];
  /**
   * The content takes typed text a pen could write into (a page's editor). The tool row then offers "Pencil types
   * text here" (off by default, remembered per device), which leaves a pen in `pen` mode to the system's
   * handwriting (iPadOS Scribble). Without it a pen always draws and the text under it is locked (`pen-lock.ts`).
   */
  pencilText?: boolean;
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
export function InkRoot({ children, mode, defaultMode = "pen", onModeChange, shortcuts = true, history, avoidRects, pencilText = false }: InkRootProps) {
  const [store] = useState(() => new InkStore(mode ?? defaultMode));
  const controlled = mode !== undefined;
  const modeChange = useRef(onModeChange);
  const historyRef = useRef(history);
  useLayoutEffect(() => {
    modeChange.current = onModeChange;
    historyRef.current = history;
  });
  useLayoutEffect(() => {
    store.onRecord = () => historyRef.current?.recorded();
    return () => {
      store.onRecord = null;
    };
  }, [store]);

  useEffect(() => {
    if (mode !== undefined) store.setMode(mode);
  }, [mode, store]);

  useEffect(() => {
    store.setPencilText(pencilText);
  }, [pencilText, store]);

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
      toggleTool: () => store.toggleTool(),
      setStyle: (tool, patch) => store.setStyle(tool, patch),
      setFingerDraws: (on) => store.setFingerDraws(on),
      setEraseMode: (mode) => store.setEraseMode(mode),
      setEraserSize: (size) => store.setEraserSize(size),
      setPencilTypes: (on) => store.setPencilTypes(on),
      undo: () => (historyRef.current ? historyRef.current.undo() : void store.undo()),
      redo: () => (historyRef.current ? historyRef.current.redo() : void store.redo()),
      undoInk: () => store.undoOne(),
      redoInk: () => store.redoOne(),
      moveElements: (frameId, moves) => store.moveElements(frameId, moves),
      deleteSelection: () => store.deleteSelection(),
      recolourSelection: (color) => store.recolourSelection(color),
      restyleSelection: (patch, kind) => store.restyleSelection(patch, kind),
      clearSelection: () => store.clearSelection(),
      relayout: (frameId) => store.relayout(frameId),
      reflow: (frameId, only) => store.reflow(frameId, only),
      lostElements: (frameId) => store.lostElements(frameId),
      releaseLost: (frameId, ids, place) => store.releaseLost(frameId, ids, place),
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
    // Ink used last: with focus on the page (a pen stroke never moves it), ⌘Z is ink's while it has a step that
    // way, not the app's global undo (components/shell/topbar.tsx). An ink gesture or a press in the tool row or
    // selection bar claims it; every other pointer-down lets go, a press the layer passes to the host included.
    // With a host history (a diagram), the step that way is the host's, ink's or not.
    const wants = (redo: boolean) => {
      const ui = store.ui();
      const steps = historyRef.current ?? ui;
      return ui.mode !== "off" && (ui.penSeen || ui.mode === "draw") && (redo ? steps.canRedo : steps.canUndo);
    };
    store.onGesture = () => claimBodyUndo(wants);
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || editable(event.target) || !ours(event.target)) return;
      const ui = store.ui();
      if (ui.mode === "off" || (!ui.penSeen && ui.mode !== "draw")) return;
      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      // Undo is ink's in its controls, or on the page when ink was used last; a host control keeps the app's.
      if (command && (key === "z" || key === "y") && !inkOwnsUndo(event.target, event.shiftKey || key === "y")) return;
      const host = historyRef.current;
      if (command && key === "z" && !event.altKey) {
        flushNudge();
        if (host) {
          event.preventDefault();
          if (event.shiftKey) host.redo();
          else host.undo();
          return;
        }
        const done = event.shiftKey ? store.redo() : store.undo();
        if (done) event.preventDefault();
      } else if (command && key === "y" && !event.metaKey) {
        flushNudge();
        if (host) {
          event.preventDefault();
          host.redo();
          return;
        }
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
    // Runs before the surface's own listener, which claims again when this press starts an ink gesture.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(INK_CHROME)) claimBodyUndo(wants);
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
      store.onGesture = null;
      if (bodyUndoClaim() === wants) claimBodyUndo(null);
    };
  }, [actions, shortcuts, store]);

  const value = useMemo(() => ({ store, actions, history: history ?? null }), [actions, history, store]);
  return (
    <InkContext.Provider value={value}>
      {children}
      <InkSelectionBar avoid={avoidRects} />
    </InkContext.Provider>
  );
}
