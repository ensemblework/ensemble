"use client";

import { ViewportPortal, useNodes, useStore, useStoreApi, type Node } from "@xyflow/react";
import { frameBounds, nodeAnchorFor, type AnchorFrame, type StoredElement } from "@ensemble/drawing";
import { useQuery } from "@tanstack/react-query";
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { InkLayer, useInk, useInkOutlet, useLostInk, type InkAnchor, type InkChangeMeta, type InkElement, type InkMode, type InkStepResult, type InkStrokeShape } from "@/components/ink";
import { useToast } from "@/components/toast";
import { canvasKey, type SaveStatus } from "@/lib/draw/sync";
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
  /** Null where the person cannot draw: a view-only share, a public link, or before the ink has loaded. */
  onChange: ((changed: InkElement[], meta: InkChangeMeta) => void) | null;
  /** Ink is shown at all: the drawings module is on (or may be, on a shared item). */
  enabled: boolean;
};

const DiagramInkContext = createContext<DiagramInkValue | null>(null);

/** A box in diagram (flow) units. */
export type FlowBox = { x: number; y: number; w: number; h: number };

/** What the editor reads and calls: ink for exports, the layer's own undo and selection, lost ink. */
export type DiagramInkHandle = {
  /** The diagram's ink as shown now, for exports. */
  elements(): readonly StoredElement[];
  mode: InkMode;
  /** The lasso holds strokes: Delete, arrows, and Escape are the ink layer's. */
  selected: boolean;
  setMode(mode: InkMode): void;
  clearSelection(): void;
  deleteSelection(): void;
  undoInk(): InkStepResult;
  redoInk(): InkStepResult;
  /**
   * The ink layer's own undo and redo, for the editor where blocks are read only (a small window): there is no host
   * history there, so these are the ink's steps alone.
   */
  undo(): void;
  redo(): void;
  /** Sends what waits in the browser (before a duplicate copies the ink on the server). */
  flush(): Promise<void>;
  /**
   * Moves the free ink wholly inside each box by its offset, in one ink step (groups' frames were dragged). A
   * stroke inside several boxes (nested groups) goes with the first. False when there was none.
   */
  carryFree(moves: ReadonlyArray<{ box: FlowBox; dx: number; dy: number }>): boolean;
  /** Ink whose block is gone (a block deleted, or its id changed in the text). */
  lost: number;
  /** Show: the lost ink becomes free ink where it last was. */
  showLost(): void;
  deleteLost(): void;
};

/**
 * Inside `InkLayer.Root`, always (so turning ink on or off never remounts the canvas): loads and saves the
 * diagram's ink and gives it to the canvas when `enabled`. `link` reads it once through the public link, read
 * only. `handle` is filled for the editor; `onStatus` gets the save state once the ink has loaded (null before,
 * and on a link), and `onLost` how many marks lost their block.
 */
export function DiagramInkProvider({
  diagramId,
  enabled,
  readOnly,
  link = false,
  handle,
  onStatus,
  onLost,
  children,
}: {
  diagramId: string;
  enabled: boolean;
  readOnly: boolean;
  link?: boolean;
  handle: RefObject<DiagramInkHandle | null>;
  onStatus?: (status: SaveStatus | null) => void;
  onLost?: (count: number) => void;
  children: ReactNode;
}) {
  const ink = useInk();
  const toast = useToast();
  const frameId = canvasKey({ kind: "diagram", id: diagramId });
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const { replace, reset, drop } = ink;
  const syncing = enabled && !link;
  const { sync, snapshot } = useDrawingSync(syncing ? "diagram" : null, syncing ? diagramId : null, {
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
  const linked = useQuery({ queryKey: ["diagram-ink", diagramId], queryFn: () => loadDiagramInk(diagramId), enabled: enabled && link, staleTime: 15_000 });
  const elements: readonly InkElement[] = !enabled ? [] : link ? (linked.data ?? []) : snapshot.loaded ? snapshot.elements : [];
  // A stroke drawn before the page's ink is known would never be sent: the canvas takes none until then.
  const ready = syncing && sync !== null && snapshot.loaded;

  const syncRef = useRef(sync);
  syncRef.current = sync;
  const editable = !readOnly && ready;
  const onChange = useCallback((changed: InkElement[], meta: InkChangeMeta) => {
    lastInput.current = meta.input;
    syncRef.current?.update(changed);
  }, []);
  const value = useMemo<DiagramInkValue>(
    () => ({ frameId, elements, onChange: editable ? onChange : null, enabled }),
    [editable, elements, enabled, frameId, onChange],
  );
  // The sync outlives the canvas's Frame: an undo or redo of the ink while the Frame is not mounted is sent here.
  useInkOutlet(frameId, editable ? onChange : undefined);

  const lost = useLostInk(frameId);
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
      undo: ink.undo,
      redo: ink.redo,
      flush: async () => {
        await syncRef.current?.flush();
      },
      carryFree: (moves) => {
        const carried = new Map<string, { id: string; dx: number; dy: number }>();
        for (const { box, dx, dy } of moves) {
          for (const id of freeInside(elementsRef.current, box)) if (!carried.has(id)) carried.set(id, { id, dx, dy });
        }
        if (carried.size) ink.moveElements(frameId, [...carried.values()]);
        return carried.size > 0;
      },
      lost: lost.length,
      showLost: () => ink.releaseLost(frameId),
      deleteLost: () =>
        ink.deleteElements(
          frameId,
          lost.map((element) => element.id),
        ),
    };
  });
  useEffect(
    () => () => {
      handle.current = null;
    },
    [handle],
  );
  const status = ready ? snapshot.status : null;
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  useEffect(() => {
    statusRef.current?.(status);
  }, [status]);
  const lostRef = useRef(onLost);
  lostRef.current = onLost;
  useEffect(() => {
    lostRef.current?.(lost.length);
  }, [lost.length]);
  return <DiagramInkContext.Provider value={value}>{children}</DiagramInkContext.Provider>;
}

/** Live free strokes whose inked box lies wholly inside `box`. */
function freeInside(elements: readonly StoredElement[], box: FlowBox): string[] {
  const ids: string[] = [];
  for (const element of elements) {
    if (element.isDeleted || element.type !== "freedraw" || !("points" in element)) continue;
    if (element.customData?.ensemble?.anchor) continue;
    const b = frameBounds(element);
    if (b.minX >= box.x && b.minY >= box.y && b.maxX <= box.x + box.w && b.maxY <= box.y + box.h) ids.push(element.id);
  }
  return ids;
}

/** Wraps the React Flow canvas so a pen is taken before React Flow pans, drags, or connects. */
export function DiagramInkSurface({ children }: { children: ReactNode }) {
  const ink = use(DiagramInkContext);
  // Always the same tree inside the editor: with ink off the Root is `off` and the surface passes every pointer.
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

/**
 * A ring drawn around a block (a closed loop whose box holds exactly one block) marks that block: it hangs on
 * it, at a negative offset, and follows it like ink drawn inside it.
 */
function ringedBlock(box: FlowBox, targets: readonly Rect[]): Rect | null {
  const inside = targets.filter((rect) => rect.x >= box.x && rect.y >= box.y && rect.x + rect.w <= box.x + box.w && rect.y + rect.h <= box.y + box.h);
  return inside.length === 1 ? inside[0]! : null;
}

/** The ink frame, in React Flow's viewport (flow units are frame units). Rendered inside `<ReactFlow>`. */
export function DiagramInkFrame() {
  const ink = use(DiagramInkContext);
  return ink?.enabled ? <FlowInk ink={ink} /> : null;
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
    ({ bounds, shape }: InkStrokeShape): InkAnchor | null => {
      const box = { x: bounds.minX, y: bounds.minY, w: bounds.maxX - bounds.minX, h: bounds.maxY - bounds.minY };
      const node = nodeAnchorFor(box, targets) ?? (shape === "loop" ? ringedBlock(box, targets) : null);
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
