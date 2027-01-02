"use client";

import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { FreedrawElement, InkAnchor, InkElement } from "./element";
import type { InkMode } from "./input";
import type { InkSend, InkStepResult, InkStore, InkUiState } from "./store";
import type { DrawingTool, EraseMode, EraserSize, InkScheme, InkTool, ToolStyle } from "./theme";

export type InkActions = {
  setMode(mode: InkMode): void;
  setTool(tool: InkTool): void;
  /** Back to the tool picked before the one in hand (tapping the tool in hand again). */
  toggleTool(): void;
  setStyle(tool: DrawingTool, patch: Partial<ToolStyle>): void;
  setFingerDraws(on: boolean): void;
  /** The eraser's way on this device: whole strokes, or the parts of strokes under it. */
  setEraseMode(mode: EraseMode): void;
  /** The eraser's size on this device: how far it reaches on screen. */
  setEraserSize(size: EraserSize): void;
  /** "Pencil types text here" on this device (offered where Root has `pencilText`). */
  setPencilTypes(on: boolean): void;
  /** Undo for the person: the host's history when Root has one (`history`), otherwise the layer's own. */
  undo(): void;
  redo(): void;
  /**
   * The layer's own last step only, for a host that keeps one history with its edits. False when there was none
   * or it changes nothing now (it is then forgotten, so the host passes over it); `"refused"` when its frame's
   * changes can go nowhere now (no Frame mounted, no outlet): nothing changed and the step waits, so the host
   * keeps its entry.
   */
  undoInk(): InkStepResult;
  redoInk(): InkStepResult;
  /** Moves elements by frame-unit offsets in one undo step (free ink carried by a host's own move). */
  moveElements(frameId: string, moves: ReadonlyArray<{ id: string; dx: number; dy: number }>): void;
  deleteSelection(): void;
  recolourSelection(color: string): void;
  /** Sets the selected strokes' colour or width; with `kind`, only the pens or only the highlighters among them. */
  restyleSelection(patch: { strokeColor?: string; strokeWidth?: number }, kind?: "pen" | "highlighter"): void;
  clearSelection(): void;
  /** Re-reads anchor positions after the host's layout changed. Without an id, every frame. */
  relayout(frameId?: string): void;
  /** Re-reads them now and re-renders the frame only if a stroke moved, for a host that lays out on every keystroke. */
  reflow(frameId: string, only?: (anchor: InkAnchor, element: FreedrawElement) => boolean): void;
  /** Anchored ink whose block, node, or words are gone, and so is hidden ("N marks lost their place"). */
  lostElements(frameId: string): readonly InkElement[];
  /** Show: turns lost ink into free ink where it last was. Without ids, all of the frame's lost ink. */
  releaseLost(frameId: string, ids?: readonly string[], place?: (element: FreedrawElement) => FreedrawElement | null): void;
  deleteElements(frameId: string, ids: readonly string[]): void;
  /** The sync layer's `onRemote`: set these copies exactly as given, by id, whatever their version. */
  replace(frameId: string, elements: readonly InkElement[]): void;
  /** The sync layer's `onReset`: the frame's elements, whole. */
  reset(frameId: string, elements: readonly InkElement[]): void;
  /** The sync layer's `onRefused`: take never-stored elements off the frame and out of undo. */
  drop(frameId: string, ids: readonly string[]): void;
};

/**
 * A host's own undo history that ink joins (a diagram's): the tool row's Undo and Redo and the keyboard act on
 * it, and the host calls `undoInk` / `redoInk` when ink's step is next.
 */
export type InkHostHistory = {
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** The layer recorded an undo step: the host puts ink's turn on its stack. */
  recorded(): void;
};

export type InkContextValue = { store: InkStore; actions: InkActions; history: InkHostHistory | null };

export const InkContext = createContext<InkContextValue | null>(null);

export function useInkContext(): InkContextValue {
  const value = use(InkContext);
  if (!value) throw new Error("InkLayer parts must be inside <InkLayer.Root>.");
  return value;
}

/** Whether a stroke, erase, lasso or move is in progress: a host that changes its layout for the ink waits for it. */
export function useInkBusy(): boolean {
  const { store } = useInkContext();
  return useSyncExternalStore(store.subscribeBusy, store.busy, store.busy);
}

/** Tool, mode, pen and selection state plus the actions hosts call from their own controls. */
export function useInk(): InkUiState & InkActions {
  const { store, actions, history } = useInkContext();
  const ui = useSyncExternalStore(store.subscribeUi, store.ui, store.ui);
  return history ? { ...ui, ...actions, canUndo: history.canUndo, canRedo: history.canRedo } : { ...ui, ...actions };
}

function subscribeTheme(listener: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function themeNow(): InkScheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** The Hub's light or dark theme (`data-theme` on the root element, set by `applyAppearance`). */
export function useHubScheme(): InkScheme {
  return useSyncExternalStore(subscribeTheme, themeNow, () => "light");
}

/**
 * Where a frame's changes go while its Frame is not mounted: the sync's `update`, from the host part that holds
 * the sync and outlives the Frame (a page's body, a diagram's provider). An undo or redo of that frame's ink is
 * then sent there instead of refused. Pass undefined where the person cannot write.
 */
export function useInkOutlet(frameId: string, send: InkSend | undefined): void {
  const { store } = useInkContext();
  const latest = useRef(send);
  useLayoutEffect(() => {
    latest.current = send;
  });
  const on = send !== undefined;
  useLayoutEffect(() => (on ? store.connect(frameId, (changed, meta) => latest.current?.(changed, meta)) : undefined), [frameId, on, store]);
}

/** A frame's lost ink, kept current as the host's layout changes. For a "N marks lost their place" notice. */
export function useLostInk(frameId: string): readonly InkElement[] {
  const { store } = useInkContext();
  const subscribe = useCallback((listener: () => void) => store.subscribeFrame(frameId, listener), [frameId, store]);
  const read = useCallback(() => store.frameSnapshot(frameId), [frameId, store]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => (snapshot ? store.lostElements(frameId) : []), [frameId, snapshot, store]);
}

/** The strokes the lasso holds, kept current as they are recoloured or moved. Empty without a selection. */
export function useSelectedStrokes(): readonly FreedrawElement[] {
  const { store } = useInkContext();
  const ui = useSyncExternalStore(store.subscribeUi, store.ui, store.ui);
  const frameId = ui.selection?.frameId ?? null;
  const subscribe = useCallback((listener: () => void) => (frameId ? store.subscribeFrame(frameId, listener) : () => {}), [frameId, store]);
  const read = useCallback(() => (frameId ? store.frameSnapshot(frameId) : null), [frameId, store]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => (snapshot && ui.selection ? store.selectedElements() : []), [snapshot, store, ui.selection]);
}
