"use client";

import type { BoardPage, PageBoardRecord, PageBoardTile } from "@ensemble/shared-types";
import { insightSize, type TileSize } from "@ensemble/shared-types/desk-layout";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Columns3, FileText, History, PieChart, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { plural, relative } from "@/lib/format";
import { boardPageHref } from "@/lib/page-boards";
import { usePreferenceWrite } from "@/lib/preference-write";
import { useTileControls } from "../desk/arrange";
import { useToast } from "../toast";
import { Dialog } from "../ui";
import { BoardOverviewTile, BoardTileOrder, useBoardTileViewport } from "./board-overview-tile";

const TILES = {
  count: { title: "Page count", description: "Notes and task pages combined.", icon: FileText },
  distribution: { title: "By column", description: "Share of pages in each column.", icon: PieChart },
  flow: { title: "Column breakdown", description: "Page counts side by side.", icon: Columns3 },
  recent: { title: "Recently edited", description: "The last three updated pages.", icon: History },
};
const TILE_IDS = Object.keys(TILES) as PageBoardTile[];
const COLORS = { gray: "var(--muted)", blue: "#6498d6", violet: "#a48ada", amber: "#cea45a", green: "#6baa8b", rose: "#d18597" };
type Overview = { sizes?: Partial<Record<PageBoardTile, TileSize>>; collapsed?: boolean };

export function BoardWidgets({ board, pages, editable, onChange }: {
  board: PageBoardRecord; pages: BoardPage[]; editable: boolean; onChange: (tiles: PageBoardTile[]) => void;
}) {
  const [gallery, setGallery] = useState(false);
  const { phone, resizable } = useBoardTileViewport();
  const preferenceKey = `board.${board.id}.overview`;
  const prefs = useQuery({ queryKey: ["preferences"], queryFn: api.preferences, staleTime: 30_000 });
  const saved = prefs.data?.preferences.find((row) => row.key === preferenceKey)?.value as Overview | undefined;
  const write = usePreferenceWrite(preferenceKey);
  const toast = useToast();
  const [localCollapsed, setLocalCollapsed] = useState<boolean | null>(null);
  const collapsed = (editable && prefs.isSuccess ? null : localCollapsed) ?? saved?.collapsed ?? phone;
  async function saveOverview(change: Overview, undo?: string) {
    // Guard even the first resize. A queued edit compares only what changed from the layout it saw.
    try { await write({ ...saved, ...change }, undo, { value: saved ?? null }); }
    catch (error) { toast((error as Error).message, { tone: "error" }); }
  }

  const selected = board.tiles;
  const shown = selected.map((key) => ({ key, ...TILES[key], ...insightSize(saved?.sizes, key, selected.length) }));
  const tiles = useTileControls({
    shown, hidden: [], customized: true, mobile: phone, resizable: resizable && prefs.isSuccess, editable,
    restoreHint: "Add it back from Board tiles.",
    save: async (next, undo) => {
      if (!next || !editable) return;
      const keys = next.tiles.map((tile) => tile.key).filter((key): key is PageBoardTile => Object.hasOwn(TILES, key));
      if (keys.join() !== selected.join()) {
        onChange(keys);
      } else if (prefs.isSuccess && next.tiles.some((tile, i) => tile.c !== shown[i]?.c || tile.r !== shown[i]?.r)) {
        const sizes = Object.fromEntries(next.tiles.map(({ key, c, r }) => [key, { c, r }]));
        await saveOverview({ sizes: { ...saved?.sizes, ...sizes } }, undo);
      }
    },
  });
  const toggle = (id: PageBoardTile) => onChange(selected.includes(id) ? selected.filter((key) => key !== id) : [...selected, id]);
  let offset = 0;
  const counts = board.columns.map((column) => ({ ...column, count: pages.filter((page) => page.columnId === column.id).length }));
  const gradient = counts.map((column) => { const start = offset; offset += pages.length ? column.count / pages.length * 100 : 0; return `${COLORS[column.color]} ${start}% ${offset}%`; }).join(", ");
  return <section className="cb-widgets desk" aria-label={`${board.title} overview`}>
    <div className="board-insights-heading">
      <button type="button" className="board-insights-toggle" aria-expanded={!collapsed} aria-controls="custom-board-widgets" disabled={editable && prefs.isPending} onClick={() => editable && prefs.isSuccess ? void saveOverview({ collapsed: !collapsed }) : setLocalCollapsed(!collapsed)}>
        {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}Board overview
      </button>
      {editable && <button type="button" className="btn-ghost ml-auto" onClick={() => setGallery(true)}><Plus size={13} />Board tiles</button>}
    </div>
    {!collapsed && <div className="board-insight-row" id="custom-board-widgets">
      {shown.map((spec) => <BoardOverviewTile key={spec.key} id={spec.key} title={spec.title} icon={spec.icon} size={spec} control={editable ? tiles.controls(spec) : undefined}>
        <div className="cb-widget-content">
          {spec.key === "count" ? <div className="cb-count"><strong>{pages.length}</strong><span>{plural(board.columns.length, "column")}</span></div>
            : spec.key === "distribution" ? <div className="cb-distribution"><div className="cb-donut" role="img" aria-label={counts.map((column) => `${column.name}: ${column.count}`).join(", ")} style={{ background: pages.length ? `conic-gradient(${gradient})` : "var(--line)" }}><span>{pages.length}<small>{pages.length === 1 ? "page" : "pages"}</small></span></div><div className="cb-chart-legend">{counts.map((column) => <span key={column.id} data-board-color={column.color}><i />{column.name}<b>{column.count}</b></span>)}</div></div>
            : spec.key === "flow" ? <div className="cb-bars">{counts.map((column) => <div key={column.id} data-board-color={column.color}><span>{column.name}<b>{column.count}</b></span><div><i style={{ width: `${pages.length ? column.count / pages.length * 100 : 0}%` }} /></div></div>)}</div>
            : <div className="cb-recent">{[...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3).map((page) => <Link key={page.id} href={boardPageHref(page)}><FileText size={13} /><span>{page.title}</span><small>{relative(page.updatedAt)}</small></Link>)}{!pages.length && <p>Add a page to start your board.</p>}</div>}
        </div>
      </BoardOverviewTile>)}
      {!selected.length && editable && <button type="button" className="cb-widget-empty" onClick={() => setGallery(true)}><Plus size={17} />Add an overview tile</button>}
    </div>}
    {gallery && editable && <Dialog open title="Board tiles" onClose={() => setGallery(false)} width={620}>
      <div className="cb-tile-options">{TILE_IDS.map((id) => {
        const tile = TILES[id], Icon = tile.icon, active = selected.includes(id);
        return <button key={id} type="button" aria-pressed={active} onClick={() => toggle(id)}><Icon size={20} /><span><strong>{tile.title}</strong><small>{tile.description}</small></span><b>{active ? "Remove" : "Add"}</b></button>;
      })}</div>
      <BoardTileOrder tiles={selected} titleOf={(key) => TILES[key].title} editable={editable} onChange={onChange} />
    </Dialog>}
  </section>;
}
