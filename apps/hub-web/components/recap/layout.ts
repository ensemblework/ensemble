import { arrange, readLayout, type DeskLayout } from "@/components/desk/layout";

/** The weekly recap's arrangement: order, widths and removed tiles, in the same shape as a Today layout. */
export const RECAP_LAYOUT_KEY = "desk.recap.layout";

/** `md`: half a row on a tablet until the person arranges the recap (then any tile of 6 columns or fewer is). */
export type RecapTileSpec = { key: RecapTileKey; title: string; c: number; r: number; hero?: boolean; md?: 6 };
export type RecapTileKey = "rhythm" | "highlights" | "when" | "time" | "projects" | "agents" | "ahead" | "record";

/** Recap tiles take the height of their content; `r` is kept only because layouts share Today's shape. */
export const RECAP_TILES: RecapTileSpec[] = [
  { key: "rhythm", title: "Daily rhythm", c: 8, r: 3, hero: true },
  { key: "highlights", title: "Highlights", c: 4, r: 3 },
  { key: "when", title: "When you worked", c: 7, r: 3, md: 6 },
  { key: "time", title: "Where time went", c: 5, r: 3, md: 6 },
  { key: "projects", title: "Projects moved", c: 6, r: 3, md: 6 },
  { key: "agents", title: "Agent work", c: 6, r: 3, md: 6 },
  { key: "ahead", title: "Looking ahead", c: 12, r: 3 },
  { key: "record", title: "The week, item by item", c: 12, r: 3 },
];

const NONE: ReadonlyMap<string, RecapTileSpec> = new Map();

/** The recap tiles to draw, in the person's order and widths, and the ones they removed. */
export function recapArrangement(value: unknown): { layout: DeskLayout | null; shown: RecapTileSpec[]; hidden: RecapTileSpec[] } {
  const layout = readLayout(value);
  const shown = arrange(RECAP_TILES, NONE, layout);
  const on = new Set(shown.map((spec) => spec.key));
  return { layout, shown, hidden: RECAP_TILES.filter((spec) => !on.has(spec.key)) };
}

/** The tiles in rows of 12 columns, in order, as the wide-screen grid lays them out. */
function rows<T extends { c: number }>(tiles: T[]): T[][] {
  const out: T[][] = [];
  let used = 12;
  for (const tile of tiles) {
    const c = Math.min(12, tile.c);
    if (used + c > 12) {
      out.push([]);
      used = 0;
    }
    out.at(-1)!.push(tile);
    used += c;
  }
  return out;
}

/**
 * Where each tile drawn this week goes: its columns on a wide screen, half a row on a tablet or not, and
 * whether its width corner shows. Rows follow the person's arrangement (`shown`); a tile left out this
 * week gives its columns to the last tile drawn in its row, which then shows no corner or width steps
 * (that width is not its own). A short row the person made stays as it is. On a tablet, half-row tiles
 * pair up; an odd one out takes the whole row.
 */
export function recapPlaces(shown: RecapTileSpec[], drawn: ReadonlySet<string>, customized: boolean): Map<string, { c: number; md?: 6; corner: boolean }> {
  const widths = new Map(shown.map((spec) => [spec.key, Math.min(12, spec.c)]));
  for (const row of rows(shown)) {
    const heir = row.filter((spec) => drawn.has(spec.key)).at(-1);
    const freed = row.filter((spec) => !drawn.has(spec.key)).reduce((sum, spec) => sum + widths.get(spec.key)!, 0);
    if (heir && freed) widths.set(heir.key, Math.min(12, widths.get(heir.key)! + freed));
  }
  const on = shown.filter((spec) => drawn.has(spec.key));
  const half = (spec: RecapTileSpec) => (customized ? (spec.c <= 6 ? (6 as const) : undefined) : spec.md);
  const halves = on.filter((spec) => half(spec));
  const odd = halves.length % 2 ? halves.at(-1)!.key : null;
  return new Map(on.map((spec) => [spec.key, { c: widths.get(spec.key)!, md: spec.key === odd ? undefined : half(spec), corner: widths.get(spec.key) === Math.min(12, spec.c) }]));
}

/**
 * A tile just removed (in `next.hidden`, drawn in `shown` before): the last other tile of its row takes its
 * columns in the saved layout, so the row stays full and that width is the tile's own to change.
 */
export function closeRowGap(shown: RecapTileSpec[], next: DeskLayout): DeskLayout {
  const gone = shown.find((spec) => next.hidden.includes(spec.key) && !next.tiles.some((tile) => tile.key === spec.key));
  if (!gone) return next;
  const row = rows(shown).find((tiles) => tiles.some((spec) => spec.key === gone.key)) ?? [];
  const heir = row.filter((spec) => spec.key !== gone.key).at(-1);
  if (!heir) return next;
  return { ...next, tiles: next.tiles.map((tile) => (tile.key === heir.key ? { ...tile, c: Math.min(12, tile.c + Math.min(12, gone.c)) } : tile)) };
}
