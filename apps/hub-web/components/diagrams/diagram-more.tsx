"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DiagramModel } from "@ensemble/block-diagrams";
import { BookOpen, ChevronRight, CopyPlus, Eye, History, MoreHorizontal, RefreshCw, Trash2, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { api } from "@/lib/api";
import { Dialog, Popover } from "../ui";
import { VersionHistoryDialog } from "../history/version-history";
import { prefillAssistant, refreshDiagramPrompt } from "./make-diagram";
import { ToolButton } from "./toolbar";
import { BackgroundMenuItem } from "../paper/background-picker";
import { diagramConnection, diagramOverview } from "./diagram-explanation";

function ExplanationDetails({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <details className="dg-explain-details">
      <summary tabIndex={0}>
        <ChevronRight size={15} aria-hidden />
        <span>{title}</span>
        <span className="dg-explain-count">{count}</span>
      </summary>
      <div className="dg-explain-detail-body">{children}</div>
    </details>
  );
}

function DiagramExplanation({ model }: { model: DiagramModel }) {
  const nodes = Object.entries(model.nodes);
  const groups = Object.entries(model.groups);
  const edges = Object.entries(model.edges);
  const notes = Object.entries(model.texts);
  const overview = diagramOverview(model);
  const groupName = (id: string) => {
    const label = model.groups[id]?.label || id;
    return label === id ? id : `${label} (${id})`;
  };
  const endpointName = (id: string) => {
    const label = model.nodes[id]?.label || id;
    return label === id ? id : `${label} (${id})`;
  };

  return (
    <div className="dg-explanation">
      <h4 className="dg-explain-title">{model.meta.title.trim() || "Untitled diagram"}</h4>
      <p className="dg-explain-meta">{nodes.length} {nodes.length === 1 ? "block" : "blocks"} · {edges.length} {edges.length === 1 ? "connection" : "connections"}{groups.length ? ` · ${groups.length} ${groups.length === 1 ? "group" : "groups"}` : ""}</p>
      <dl className="dg-explain-facts">
        {overview.facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl>
      {overview.structure ? <p className="dg-explain-structure">{overview.structure}</p> : null}
      {notes.length ? (
        <ExplanationDetails title="Notes" count={notes.length}>
          <ul className="dg-explain-list">
            {notes.map(([id, note]) => <li key={id}><p>{note.text}</p>{note.group ? <p className="dg-explain-meta">In {groupName(note.group)}</p> : null}</li>)}
          </ul>
        </ExplanationDetails>
      ) : null}
      {nodes.length || groups.length ? (
        <ExplanationDetails title="Blocks and groups" count={nodes.length + groups.length}>
          {groups.length ? <><h5>Groups</h5><ul className="dg-explain-list">{groups.map(([id, group]) => (
            <li key={id}><p className="dg-explain-name">{group.label || id}</p><p className="dg-explain-meta">{id}{group.parent ? ` · In ${groupName(group.parent)}` : " · Top level"}</p></li>
          ))}</ul></> : null}
          {nodes.length ? <><h5>Blocks</h5><ul className="dg-explain-list">{nodes.map(([id, node]) => (
            <li key={id}><p className="dg-explain-name">{node.label || id}</p><p className="dg-explain-meta">{id} · {node.shape}{node.group ? ` · In ${groupName(node.group)}` : " · Ungrouped"}</p></li>
          ))}</ul></> : null}
        </ExplanationDetails>
      ) : null}
      {edges.length ? (
        <ExplanationDetails title="Connections" count={edges.length}>
          <ol className="dg-explain-list">
            {edges.map(([id, edge]) => {
              const { from, to, relation } = diagramConnection(edge);
              return <li key={id}>
                <p><span className="dg-explain-name">{endpointName(from.node)}</span> {relation} <span className="dg-explain-name">{endpointName(to.node)}</span></p>
                {edge.label ? <p>{edge.label}</p> : null}
                <p className="dg-explain-meta">{edge.line} · {edge.curve}{from.port ? ` · From port ${from.port}` : ""}{to.port ? ` · To port ${to.port}` : ""}</p>
              </li>;
            })}
          </ol>
        </ExplanationDetails>
      ) : null}
    </div>
  );
}

function MenuRow({ icon: Icon, label, disabled, onClick }: { icon: LucideIcon; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className="dg-pop-item">
      <Icon size={15} aria-hidden className="dg-pop-icon" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

/** A thin notice under the top bar when the work this diagram was drawn from changed since. */
export function DiagramFreshness({ id, title }: { id: string; title: string }) {
  const freshness = useQuery({ queryKey: ["diagram-freshness", id], queryFn: () => api.diagramFreshness(id) });
  if (!freshness.data?.stale) return null;
  return (
    <div className="dg-notice" role="status">
      <RefreshCw size={14} aria-hidden className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate">{freshness.data.reasons[0] ?? "This drawing may be out of date."}</span>
      <button type="button" className="btn-ghost h-7 shrink-0 px-2 text-[12.5px]" onClick={() => prefillAssistant(refreshDiagramPrompt(id, title))}>
        Refresh with AI
      </button>
    </div>
  );
}

/**
 * The quieter actions in the editor's top bar: explain, duplicate, version history, and ink whose block is gone
 * (a block deleted, or its id changed in the text) with Show and Delete.
 */
export function DiagramMoreMenu({
  id,
  model,
  onAdopt,
  beforeDuplicate,
  lostInk,
  background = false,
}: {
  id: string;
  model: DiagramModel;
  onAdopt: (source: string, version: number) => void;
  /** Runs before the copy is made (the ink still waiting in the browser is sent). */
  beforeDuplicate?: () => Promise<void>;
  lostInk?: { count: number; show: () => void; remove: () => void };
  /** Whether the person may set the background (they can edit the diagram). */
  background?: boolean;
}) {
  const toast = useToast();
  const router = useRouter();
  const client = useQueryClient();
  const moreRef = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [explain, setExplain] = useState(false);
  const [history, setHistory] = useState(false);
  const revisions = useQuery({ queryKey: ["diagram-revisions", id], queryFn: () => api.diagramRevisions(id), enabled: history });
  useEffect(() => { if (history && revisions.data?.revisions.length && !revisions.data.revisions.some(item => String(item.version) === selected)) setSelected(String(revisions.data.revisions[0]!.version)); }, [history, revisions.data, selected]);

  const restore = useMutation({
    mutationFn: (version: number) => api.restoreDiagram(id, version),
    onSuccess: (result) => {
      onAdopt(result.diagram.source, result.diagram.version);
      void client.invalidateQueries({ queryKey: ["diagram-revisions", id] });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Couldn't restore that version.", { tone: "error" }),
  });
  const duplicate = useMutation({
    mutationFn: async () => {
      await beforeDuplicate?.().catch(() => undefined);
      return api.duplicateDiagram(id);
    },
    onSuccess: (result) => {
      router.push(`/diagrams/${result.diagram.id}`);
      if (result.inkLeftBehind) toast("Duplicated without its ink: this space is at its ink limit.", { durationMs: 8_000 });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Couldn't duplicate that diagram.", { tone: "error" }),
  });

  return (
    <>
      <Popover
        align="right"
        width={216}
        maxHeight={520}
        trigger={(open, toggle) => (
          <ToolButton ref={moreRef} label="More actions" tipAlign="end" aria-haspopup="menu" aria-expanded={open} active={open} onClick={toggle}>
            <MoreHorizontal size={17} aria-hidden />
          </ToolButton>
        )}
      >
        {(close) => (
          <div role="menu" aria-label="More actions" className="dg-pop-menu">
            <MenuRow icon={BookOpen} label="Explain this diagram" onClick={() => { moreRef.current?.focus(); close(); setExplain(true); }} />
            <MenuRow icon={CopyPlus} label={duplicate.isPending ? "Duplicating…" : "Duplicate"} disabled={duplicate.isPending} onClick={() => { close(); duplicate.mutate(); }} />
            <MenuRow icon={History} label="Version history" onClick={() => { close(); setHistory(true); }} />
            {background ? <BackgroundMenuItem look="diagram" target={{ kind: "diagram", id }} close={close} /> : null}
            {lostInk ? (
              <>
                <div className="dg-pop-sep" role="separator" />
                <div className="dg-pop-label">{lostInk.count === 1 ? "1 ink mark lost its block" : `${lostInk.count} ink marks lost their block`}</div>
                <MenuRow icon={Eye} label="Show where they were" onClick={() => { close(); lostInk.show(); }} />
                <MenuRow icon={Trash2} label="Delete them" onClick={() => { close(); lostInk.remove(); }} />
              </>
            ) : null}
          </div>
        )}
      </Popover>
      <Dialog open={explain} onClose={() => setExplain(false)} title="About this diagram" width={560} className="dg-explain-dialog">
        <DiagramExplanation model={model} />
      </Dialog>
      <VersionHistoryDialog open={history} onClose={() => setHistory(false)} title="Diagram" versions={(revisions.data?.revisions ?? []).map(item => ({ ...item, id: String(item.version) }))} selected={selected} onSelect={setSelected} loading={revisions.isPending} error={revisions.error?.message ?? restore.error?.message} onRetry={() => void revisions.refetch()} restoring={restore.isPending} onRestore={() => { if (selected) restore.mutate(Number(selected)); }} preview={<p className="text-[13px] text-muted">{selected ? `Version ${selected} · ${revisions.data?.revisions.find(item => String(item.version) === selected)?.title ?? "Diagram"}` : "Choose a saved version."}</p>} />
    </>
  );
}
