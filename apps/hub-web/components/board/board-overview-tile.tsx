"use client";

import type { TileSize } from "@ensemble/shared-types/desk-layout";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { TileControls } from "../desk/arrange";

function useMaxWidth(width: number) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.(`(max-width: ${width}px)`);
    if (!media) return;
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [width]);
  return matches;
}

export function useBoardTileViewport() {
  const phone = useMaxWidth(767);
  const wrapped = useMaxWidth(1100);
  return { phone, resizable: !wrapped };
}

export function BoardOverviewTile({ id, title, icon: Icon, size, control, children }: {
  id: string; title: string; icon: LucideIcon; size?: TileSize; control?: TileControls; children: ReactNode;
}) {
  return (
    <section {...control?.attrs} className="tile board-insight" data-board-insight={id} data-desk-key={control?.deskKey} aria-label={title} style={size && { gridColumn: `span ${size.c}`, gridRow: `span ${size.r}` }}>
      <header className="th">
        {control?.grip}
        <span className="ti"><Icon size={14} /></span>
        <h3 className="tt">{title}</h3>
        {control?.options && <span className="tacts">{control.options}</span>}
      </header>
      {children}
      {control?.corner}
    </section>
  );
}

export function BoardTileOrder<K extends string>({ tiles, titleOf, editable, onChange, children }: {
  tiles: K[]; titleOf: (key: K) => string; editable: boolean; onChange: (tiles: K[]) => void; children?: ReactNode;
}) {
  function move(index: number, delta: number) {
    const next = [...tiles];
    [next[index], next[index + delta]] = [next[index + delta]!, next[index]!];
    onChange(next);
  }
  return <div className="insight-selected" role="group" aria-label="Selected board tiles">
    {tiles.map((key, index) => {
      const title = titleOf(key);
      return <div key={key}>
        <span>{title}</span>
        <button type="button" disabled={!editable || index === 0} aria-label={`Move ${title} left`} onClick={() => move(index, -1)}><ChevronLeft size={13} /></button>
        <button type="button" disabled={!editable || index === tiles.length - 1} aria-label={`Move ${title} right`} onClick={() => move(index, 1)}><ChevronRight size={13} /></button>
      </div>;
    })}
    {children}
  </div>;
}
