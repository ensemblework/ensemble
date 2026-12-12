/**
 * Where the drawing tools sit, per device and context (a page, a diagram, a file): docked at the top (each host's own
 * place, as before), at the bottom, or at a side, where they stand in a column, and whether they are minimised to a
 * pill. Pure, so it is tested without a browser.
 */

export type BarDock = "top" | "bottom" | "left" | "right";
export type BarPlace = { dock: BarDock; collapsed: boolean };

export const DEFAULT_BAR: BarPlace = { dock: "top", collapsed: false };
export const BAR_DOCKS: readonly BarDock[] = ["top", "bottom", "left", "right"];
/** A side dock stands the tools in a column; an area less tall than this keeps them in a row at the bottom. */
export const COLUMN_MIN_HEIGHT = 560;

const key = (context: string) => `ensemble.ink.bar.${context}`;

export function loadBar(context: string): BarPlace {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key(context)) : null;
    if (!raw) return DEFAULT_BAR;
    const parsed = JSON.parse(raw) as Partial<BarPlace>;
    return {
      dock: BAR_DOCKS.includes(parsed.dock as BarDock) ? (parsed.dock as BarDock) : "top",
      collapsed: parsed.collapsed === true,
    };
  } catch {
    return DEFAULT_BAR;
  }
}

export function saveBar(context: string, place: BarPlace): void {
  try {
    if (place.dock === "top" && !place.collapsed) localStorage.removeItem(key(context));
    else localStorage.setItem(key(context), JSON.stringify(place));
  } catch {
    // A preference; losing it is fine.
  }
}

export type Rect = { left: number; top: number; right: number; bottom: number };

/** The part of `area` in the viewport. */
export function visibleRect(area: Rect, viewport: { width: number; height: number }): Rect {
  return {
    left: Math.max(area.left, 0),
    top: Math.max(area.top, 0),
    right: Math.min(area.right, viewport.width),
    bottom: Math.min(area.bottom, viewport.height),
  };
}

/** The edge of `rect` nearest a point: where the tools snap when let go. */
export function nearestDock(x: number, y: number, rect: Rect): BarDock {
  const distances: Array<[BarDock, number]> = [
    ["top", y - rect.top],
    ["bottom", rect.bottom - y],
    ["left", x - rect.left],
    ["right", rect.right - x],
  ];
  return distances.reduce((best, next) => (next[1] < best[1] ? next : best))[0];
}

/** Whether a dock stands the tools in a column: a side, with room for the column. */
export function standsInColumn(dock: BarDock, areaHeight: number): boolean {
  return (dock === "left" || dock === "right") && areaHeight >= COLUMN_MIN_HEIGHT;
}
