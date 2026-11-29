"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Plus, RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui";
import { api } from "@/lib/api";
import { useModuleOn } from "@/lib/use-module";
import type { DeskId } from "./desks";
import { DESK_EXTRAS, resolveExtras } from "@/lib/desk-extras";
import { layoutKey, showTile, tileLimits } from "./layout";
import { specPool, TileBody, useDrawnTiles, type Spec } from "./live-board";
import { deskRole, tileFitsRole, tileCategory, tileDescription, TILE_CATEGORIES, type TileCategory } from "./tile-catalog";
import { sampleLive } from "../onboarding/sample";
import { ROLES } from "../onboarding/roles";
import { DeskPreviewProvider, Tile } from "./ui";

export function AddTileButton({ deskId, startOpen = false }: { deskId: DeskId; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  useEffect(() => {
    if (startOpen) setOpen(true);
  }, [startOpen]);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("ensemble:add-tile", show);
    return () => window.removeEventListener("ensemble:add-tile", show);
  }, []);
  return (
    <>
      <button type="button" className="btn" data-add-tile onClick={() => setOpen(true)}>
        <Plus size={13} />
        Add a tile
      </button>
      {open ? <AddTileDialog deskId={deskId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * Tiles that show the same thing under another name. The library offers one of each group: this desk's
 * own, else the first.
 */
const SAME_TILE: string[][] = [["blocked", "blockers"], ["checks", "tests", "result"], ["dels", "next"], ["focus", "focus-now"]];

export function AddTileDialog({ deskId, onClose }: { deskId: DeskId; onClose: () => void }) {
  const client = useQueryClient();
  const gallery = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState("browse");
  useEffect(() => { if (window.matchMedia?.("(max-width: 980px)").matches) gallery.current?.closest(".tile-gallery-dialog-body")?.scrollTo?.({ top: 0 }); }, [pane]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<TileCategory>("All tiles");
  const [selected, setSelected] = useState<string | null>(null);
  const [size, setSize] = useState<4 | 6 | 12>(6);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const shell = useQuery({ queryKey: ["shell"], queryFn: api.shell, staleTime: 30_000 });
  const live = useQuery({ queryKey: ["desk-live"], queryFn: api.deskLive, staleTime: 15_000 });
  // What Today draws, including tiles that joined on their own (Proposed, Diagrams).
  const { layout, specs: drawn } = useDrawnTiles(deskId, live.data);
  const role = deskRole(deskId, shell.data?.onboardingTemplateId);
  const roleLabel = ROLES.find((r) => r.id === role)!.label;
  const sample = useMemo(() => sampleLive(role), [role]);
  const catalog = new Map(specPool());
  for (const spec of layout.defaults) catalog.set(spec.key, spec);
  const diagramsOn = useModuleOn("diagrams");
  const plotsOn = useModuleOn("plots");
  const candidates = [...catalog.values()].filter((spec) => tileFitsRole(spec.key, role) && (spec.key !== "diagrams" || diagramsOn) && (spec.key !== "plots" || plotsOn));
  // Prefer the current desk's version when two keys draw the same content.
  const native = new Set(layout.defaults.map((s) => s.key));
  const sameTitle = candidates.filter((spec) => !candidates.some((other) => other.key !== spec.key && other.title === spec.title && (native.has(other.key) && !native.has(spec.key) || native.has(other.key) === native.has(spec.key) && candidates.indexOf(other) < candidates.indexOf(spec))));
  const keys = new Set(sameTitle.map((spec) => spec.key));
  const kept = (key: string) => {
    const group = SAME_TILE.find((row) => row.includes(key));
    if (!group) return true;
    const pick = group.find((other) => keys.has(other) && native.has(other)) ?? group.find((other) => keys.has(other));
    return pick === key;
  };
  const all = sameTitle.filter((spec) => kept(spec.key));
  const query = q.trim().toLowerCase();
  const matches = all.filter((spec) => (category === "All tiles" || tileCategory(spec.key) === category) && (!query || `${spec.title} ${tileDescription(spec)} ${tileCategory(spec.key)}`.toLowerCase().includes(query)));
  const active = matches.find((spec) => spec.key === selected) ?? matches[0];
  const chosenSize = active ? Math.max(size, tileLimits(active).minC) : size;
  const onDesk = new Set(drawn.map((spec) => spec.key));
  const ready = layout.ready && shell.isSuccess;

  async function place(spec: Spec) {
    if (!ready || pending || onDesk.has(spec.key)) return;
    setPending(true); setError(""); setNotice("");
    const next = showTile({ shown: layout.shown, hidden: layout.hidden }, { ...spec, c: chosenSize });
    try {
      const prefs = client.getQueryData<Awaited<ReturnType<typeof api.preferences>>>(["preferences"]);
      const extra = DESK_EXTRAS.find((e) => e.tile === spec.key);
      const enabled = resolveExtras(deskId, prefs?.preferences.find((p) => p.key === "desk.extras")?.value);
      const writes: Awaited<ReturnType<typeof api.putPreference>>["preference"][] = [];
      if (extra && !enabled.has(extra.id)) writes.push((await api.putPreference("desk.extras", [...enabled, extra.id])).preference);
      writes.push((await api.putPreference(layoutKey(deskId), next, `Added ${spec.title} to Today`)).preference);
      const keys = new Set(writes.map((p) => p.key));
      client.setQueryData<Awaited<ReturnType<typeof api.preferences>>>(["preferences"], (old) => ({ preferences: [...(old?.preferences ?? []).filter((p) => !keys.has(p.key)), ...writes] }));
      setNotice(`${spec.title} added to Today.`);
    } catch (e) { setError((e as Error).message); await client.invalidateQueries({ queryKey: ["preferences"] }); }
    finally { setPending(false); }
  }

  return <Dialog open onClose={onClose} title="Add a tile" width={1160} className="tile-gallery-dialog" bodyClassName="tile-gallery-dialog-body">
    <div ref={gallery} className="tile-gallery" data-tile-gallery data-gallery-pane={pane}>
      <div className="tile-gallery-intro"><span className="tile-gallery-profile">{roleLabel} · {all.length} tiles</span></div>
      <div className="tile-gallery-mobile-nav"><button type="button" aria-pressed={pane === "browse"} onClick={() => setPane("browse")}><ChevronLeft size={14} />Browse tiles</button><button type="button" aria-pressed={pane === "preview"} onClick={() => setPane("preview")}>Preview<ChevronRight size={14} /></button></div>
      <div className="tile-gallery-layout">
        <aside className="tile-gallery-sidebar">
          <label className="tile-gallery-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tile…" aria-label="Search tiles" /></label>
          <div className="tile-gallery-categories" aria-label="Tile categories">{TILE_CATEGORIES.map((c) => <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}<span>{all.filter((s) => c === "All tiles" || tileCategory(s.key) === c).length}</span></button>)}</div>
          <div className="tile-gallery-results" aria-label="Available tiles">
            {matches.map((spec) => { const Icon = spec.icon; return <button key={spec.key} type="button" data-gallery-tile={spec.key} aria-pressed={active?.key === spec.key} onClick={() => { setSelected(spec.key); setNotice(""); setPane("preview"); }}><span className="tile-gallery-icon"><Icon size={17} /></span><span><strong>{spec.title}</strong><small>{onDesk.has(spec.key) ? "On your Today" : tileCategory(spec.key)}</small></span>{onDesk.has(spec.key) ? <Check size={14} /> : <ChevronRight size={14} />}</button>; })}
            {!matches.length && <div className="tile-gallery-empty"><Search size={22} /><strong>No tiles found</strong><p>Try a different word or category.</p><button type="button" className="btn" onClick={() => { setQ(""); setCategory("All tiles"); }}>Clear filters</button></div>}
          </div>
        </aside>
        <section className="tile-gallery-detail" aria-label="Tile preview">
          {active ? <>
            <header><span className="tile-gallery-eyebrow">{tileCategory(active.key)}</span><h2>{active.title}</h2><p>{tileDescription(active)}</p></header>
            <div className="tile-gallery-preview-label"><span><i />Preview with sample data</span><div aria-label="Tile width">{([4, 6, 12] as const).map((c) => <button key={c} type="button" disabled={c < tileLimits(active).minC} aria-pressed={chosenSize === c} onClick={() => setSize(c)}>{c === 4 ? "Compact" : c === 6 ? "Medium" : "Wide"}</button>)}</div></div>
            <div className="tile-gallery-stage desk"><DeskPreviewProvider><Tile title={active.title} icon={active.icon} hero={active.hero} style={{ width: chosenSize === 4 ? 330 : chosenSize === 6 ? 470 : 660, maxWidth: "100%", height: Math.max(active.r * 72, active.key === "calendar" ? 410 : 280) }}><TileBody spec={active} live={sample} preview interactivePreview /></Tile></DeskPreviewProvider></div>
            <footer><button type="button" className="btn-primary" disabled={!ready || pending || onDesk.has(active.key)} onClick={() => void place(active)}>{onDesk.has(active.key) ? <><Check size={15} /> On Today</> : <><Plus size={15} />{pending ? "Adding…" : "Add to Today"}</>}</button></footer>
          </> : <div className="tile-gallery-empty"><p>Choose a tile to see how it fits your day.</p></div>}
        </section>
      </div>
      <div className="tile-gallery-bottom"><span role="status">{notice || `${onDesk.size} tiles on Today`}</span>{layout.customized && <button type="button" className="btn" disabled={pending || !ready} onClick={() => void layout.reset()}><RotateCcw size={12} />Reset layout</button>}</div>
      {error && <p role="alert" className="mt-2 text-[13px] text-danger">{error}</p>}
    </div>
  </Dialog>;
}
