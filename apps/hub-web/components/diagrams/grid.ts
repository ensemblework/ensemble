import { useSyncExternalStore } from "react";

/** The canvas dot grid, in diagram px. With snapping on, blocks move and size in these steps. */
export const GRID = 18;
const KEY = "ensemble.diagrams.grid";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** Snap to grid is the person's choice on this browser, for every diagram. */
export function setGridSnap(on: boolean): void {
  try {
    window.localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // Private mode: it holds until the page reloads.
  }
  for (const listener of listeners) listener();
}

export function useGridSnap(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => false,
  );
}

export const toGrid = (value: number) => Math.round(value / GRID) * GRID;

/** One grid step from `value` in the direction of `delta`, landing on the grid. */
export function nextGridLine(value: number, delta: number): number {
  if (delta > 0) return Math.floor(value / GRID) * GRID + GRID;
  if (delta < 0) return Math.ceil(value / GRID) * GRID - GRID;
  return value;
}
