"use client";

import { ViewportPortal, useNodes, useStore, useStoreApi, type Node } from "@xyflow/react";
import { nodeAnchorFor, type AnchorFrame, type StoredElement } from "@ensemble/drawing";
import { useQuery } from "@tanstack/react-query";
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { InkLayer, useInk, type InkAnchor, type InkChangeMeta, type InkElement, type InkMode, type InkStrokeShape } from "@/components/ink";
import { useToast } from "@/components/toast";
import type { SaveStatus } from "@/lib/draw/sync";
import { loadDiagramInk } from "./ink-data";
import { useDrawingSync } from "@/lib/draw/use-drawing";

/**
 * Freehand ink on the diagram canvas (build decision D3). The ink layer draws inside React Flow's viewport, so
 * ink pans and zooms with the diagram; a pen draws while a finger or mouse still pans, drags blocks, and
 * connects lines. A stroke whose box sits inside a block or text box hangs on it (`nodeAnchorFor`) and moves,
 * scales, and hides with it; other ink is free, in flow coordinates. The diagram's text is never touched: ink is
 * stored as the diagram's drawing (`target_kind = diagram`).
 */

type DiagramInkValue = {
  frameId: string;
  elements: readonly InkElement[];
  /** Null where the person cannot draw: a view-only share or a public link. */
  onChange: ((changed: InkElement[], meta: InkChangeMeta) => void) | null;
};

const DiagramInkContext = createContext<DiagramInkValue | null>(null);

/** What the editor reads and calls: ink for exports, the save state, and the layer's own undo and selection. */
export type DiagramInkHandle = {
  /** The diagram's ink as shown now, for exports. */
  elements(): readonly StoredElement[];
  mode: InkMode;
  /** The lasso holds strokes: Delete, arrows, and Escape are the ink layer's. */
  selected: boolean;
  setMode(mode: InkMode): void;
  clearSelection(): void;
  deleteSelection(): void;
  undoInk(): boolean;
  redoInk(): boolean;
};

/**
 * Inside `InkLayer.Root`: loads and saves the diagram's ink and gives it to the canvas. `link` reads it once
 * through the public link, read only. `handle` is filled for the editor.
 */
export function DiagramInkProvider({
  diagramId,
  readOnly,
  link = false,
  handle,
  onStatus,
  children,
}: {
  diagramId: string;
  readOnly: boolean;
  link?: boolean;
  handle: RefObject<DiagramInkHandle | null>;
  /** The ink's save state, null until it loads (and on a public link). */
  onStatus?: (status: SaveStatus | null) => void;
  children: ReactNode;
}) {
  const ink = useInk();
  const toast = useToast();
  const frameId = `diagram:${diagramId}`;
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const { replace, reset, drop } = ink;
  const { sync, snapshot } = useDrawingSync(link ? null : "diagram", link ? null : diagramId, {
    onRemote: (elements) => replace(frameId, elements),
    onReset: (elements) => reset(frameId, elements),
    onRefused: (refusals) => {
      drop(
        frameId,
        refusals.map((refusal) => refusal.id),
      );
      if (refusals[0]) toast(`Couldn't keep that ink: ${refusals[0].reason}`, { tone: "error" });
    },
    lastInput: () => lastInput.current,
  });
  const linked = useQuery({ queryKey: ["diagram-ink", diagramId], queryFn: () => loadDiagramInk(diagramId), enabled: link, staleTime: 15_000 });
  const elements: readonly InkElement[] = link ? (linked.data ?? []) : snapshot.loaded ? snapshot.elements : [];

  const syncRef = useRef(sync);
  syncRef.current = sync;
  const editable = !readOnly && !link;
  const onChange = useCallback((changed: InkElement[], meta: InkChangeMeta) => {
    lastInput.current = meta.input;
    syncRef.current?.update(changed);
  }, []);
  const value = useMemo<DiagramInkValue>(() => ({ frameId, elements, onChange: editable ? onChange : null }), [editable, elements, frameId, onChange]);

  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  useLayoutEffect(() => {
    handle.current = {
      elements: () => elementsRef.current,
      mode: ink.mode,
      selected: ink.selection !== null,
      setMode: ink.setMode,
      clearSelection: ink.clearSelection,
      deleteSelection: ink.deleteSelection,
      undoInk: ink.undoInk,
      redoInk: ink.redoInk,
    };
  });
  useEffect(
    () => () => {
      handle.current = null;
    },
    [handle],
  );
  const status = link || !snapshot.loaded ? null : snapshot.status;
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  useEffect(() => {
    statusRef.current?.(status);
  }, [status]);
  return <DiagramInkContext.Provider value={value}>{children}</DiagramInkContext.Provider>;
}

/** Wraps the React Flow canvas so a pen is taken before React Flow pans, drags, or connects. */
export function DiagramInkSurface({ children }: { children: ReactNode }) {
  const ink = use(DiagramInkContext);
  if (!ink) return <>{children}</>;
  return <InkLayer.Surface className="diagram-ink-surface">{children}</InkLayer.Surface>;
}

type Rect = { id: string; x: number; y: number; w: number; h: number };

/** Blocks and text boxes ink can hang on. Group frames are left out: ungrouping keeps the blocks, and so keeps their ink. */
function inkTargets(nodes: readonly Node[]): Rect[] {
  const out: Rect[] = [];
  for (const node of nodes) {
    if ((node.type !== "shape" && node.type !== "text") || node.hidden) continue;
    const w = node.width ?? node.measured?.width ?? 0;
    const h = node.height ?? node.measured?.height ?? 0;
    if (w > 0 && h > 0) out.push({ id: node.id, x: node.position.x, y: node.position.y, w, h });
  }
  return out;
}

/** The ink frame, in React Flow's viewport (flow units are frame units). Rendered inside `<ReactFlow>`. */
export function DiagramInkFrame() {
  const ink = use(DiagramInkContext);
  return ink ? <FlowInk ink={ink} /> : null;
}

function FlowInk({ ink }: { ink: DiagramInkValue }) {
  const nodes = useNodes();
  const transform = useStore((state) => state.transform);
  const pane = useStore((state) => state.domNode);
  const flow = useStoreApi();
  const { selection } = useInk();

  // One selection at a time: strokes taken with the lasso drop the selected blocks and lines.
  useEffect(() => {
    if (selection) flow.getState().resetSelectedElements();
  }, [flow, selection]);

  const targets = useMemo(() => inkTargets(nodes), [nodes]);
  const byId = useMemo(() => new Map(targets.map((rect) => [rect.id, rect])), [targets]);
  const anchorFor = useCallback(
    ({ bounds }: InkStrokeShape): InkAnchor | null => {
      const node = nodeAnchorFor({ x: bounds.minX, y: bounds.minY, w: bounds.maxX - bounds.minX, h: bounds.maxY - bounds.minY }, targets);
      return node ? { kind: "node", id: node.id, w: node.w, h: node.h } : null;
    },
    [targets],
  );
  const frameFor = useCallback(
    (anchor: InkAnchor): AnchorFrame | null => {
      const node = anchor.kind === "node" ? byId.get(anchor.id) : undefined;
      return node ? { x: node.x, y: node.y, w: node.w, h: node.h } : null;
    },
    [byId],
  );
  // Blocks moving re-place their ink; the viewport moving re-measures what is on screen.
  const layoutKey = useMemo(() => ({ targets, transform }), [targets, transform]);
  const area = useCallback(() => pane ?? null, [pane]);

  return (
    <ViewportPortal>
      <InkLayer.Frame
        id={ink.frameId}
        elements={ink.elements}
        onChange={ink.onChange ?? undefined}
        anchorFor={anchorFor}
        frameFor={frameFor}
        layoutKey={layoutKey}
        area={area}
        className="diagram-ink-frame"
      />
    </ViewportPortal>
  );
}
