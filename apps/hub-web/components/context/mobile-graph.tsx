"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useMemo, useState, useSyncExternalStore } from "react";
import { ChevronRight, Search } from "lucide-react";
import type { GraphNode, GraphEdge } from "@/lib/api";
import { plural } from "@/lib/format";

export function MobileGraph({ nodes, edges, onOpen, viewSwitch }: { nodes: GraphNode[]; edges: GraphEdge[]; onOpen: (node: GraphNode) => void; viewSwitch?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const selected = nodes.find((row) => row.id === focus);
  const links = useMemo(() => {
    const count = new Map<string, number>();
    for (const edge of edges) {
      count.set(edge.source, (count.get(edge.source) ?? 0) + 1);
      count.set(edge.target, (count.get(edge.target) ?? 0) + 1);
    }
    return count;
  }, [edges]);
  const neighbors = new Set(edges.flatMap((edge) => edge.source === focus ? [edge.target] : edge.target === focus ? [edge.source] : []));
  const term = query.trim().toLowerCase();
  const shown = nodes.filter((row) => (!selected || neighbors.has(row.id)) && `${row.label} ${row.sub} ${row.kind}`.toLowerCase().includes(term));
  const select = (id: string | null) => {
    setFocus(id);
    setQuery("");
  };

  return (
    <section className="graph-list" aria-label="Connections list">
      <div className="graph-phone-search sticky top-0 z-[1] border-b border-line bg-bg p-2">
      <label className="compound-field flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-3">
        <Search size={16} className="shrink-0 text-muted" aria-hidden />
        <input className="min-w-0 flex-1 bg-transparent text-[16px]" placeholder="Find people or work…" aria-label="Search graph" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {viewSwitch}
      </div>
      <div className="space-y-3 p-3">
      {selected && (
        <div className="rounded-xl border border-line bg-panel px-4 pb-3">
          <button type="button" className="min-h-11 text-[13px] text-accent" onClick={() => select(null)}>All connections</button>
          <h2 className="break-words font-semibold">{selected.label}</h2>
          <p className="mt-1 break-words text-[13px] text-muted">{selected.sub}</p>
          <button type="button" className="btn mt-2 min-h-11 max-w-full" onClick={() => onOpen(selected)} aria-label={`Open ${selected.label}`}>
            <span className="truncate">Open {selected.label}</span>
          </button>
          <p className="mt-3 text-[12px] text-muted">{plural(neighbors.size, "linked item")}</p>
        </div>
      )}
      <div className="divide-y divide-line rounded-xl border border-line bg-panel">
        {shown.slice(0, 100).map((node) => (
          <button type="button" key={node.id} className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left hover:bg-hover" onClick={() => select(node.id)}>
            <span className="min-w-0 flex-1">
              <strong className="block break-words text-[14px]">{node.label}</strong>
              <span className="mt-1 block break-words text-[12px] text-muted">{node.sub || node.kind} · {plural(links.get(node.id) ?? 0, "link")}</span>
            </span>
            <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden />
          </button>
        ))}
        {!shown.length && <p className="p-4 text-[13px] text-muted" role="status">
          {term ? "No matching items." : selected ? "No linked items yet." : "Add people, projects or tasks to start exploring your connections."}
        </p>}
      </div>
      {shown.length > 100 && <p className="text-[12px] text-muted">Showing 100 items. Search to narrow the list.</p>}
      </div>
    </section>
  );
}

const PHONE = "(max-width: 639px)";

/** True on a phone-width screen, where the graph is a list. False on the server. */
export function usePhoneWidth(): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const query = window.matchMedia(PHONE);
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(PHONE).matches,
    () => false,
  );
}
