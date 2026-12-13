"use client";

import {
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  useStore,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import {
  PORTS,
  closestPorts,
  minItemSize,
  nodeSize,
  routeAll,
  routeHints,
  textSize,
  type DiagramModel,
  type LayoutBox,
  type PortName,
  type Waypoint,
} from "@ensemble/block-diagrams";
import { groupContents, isLocked, labelSpots, refitGroups } from "@ensemble/block-diagrams/layout";
import { flagBox, footerBox, groupAt } from "@ensemble/block-diagrams";
import { GRID, nextGridLine, setGridSnap, toGrid, useGridSnap } from "./grid";
import { DiagramPaper } from "./diagram-paper";
import { Grid3x3, Minus, Plus, Scan } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import "@xyflow/react/dist/style.css";
import "./diagrams.css";
import { DiagramEdgeView, type DiagramEdgeData } from "./edge";
import { FooterNode, GroupNode, ShapeNode, TextNode, type FooterNodeData, type GroupNodeData, type ShapeNodeData, type TextNodeData } from "./nodes";
import { SNAP_PX, snapResize, snapSelection, type Box, type Guide } from "./snap";
import { LiveCursors, useCursorBroadcast } from "../sharing/live-cursors";
import { ToolButton, ToolDivider, shortcutLabel } from "./toolbar";
import { DiagramInkFrame, DiagramInkSurface } from "./diagram-ink";

const nodeTypes = { shape: ShapeNode, text: TextNode, frame: GroupNode, footer: FooterNode };
const edgeTypes = { diagram: DiagramEdgeView };

function isPort(value: string | null | undefined): value is PortName {
  return Boolean(value && (PORTS as readonly string[]).includes(value));
}

type Handlers = {
  onRename: (id: string, label: string) => void;
  onLabel: (id: string, label: string) => void;
  onBend: (id: string, bend: number) => void;
  onAt: (id: string, at: number) => void;
  onVia: (id: string, via: Waypoint[] | null) => void;
  onReconnect: (id: string, end: "from" | "to", target: { node: string; port: PortName | null }) => void;
  onEdit: (id: string | null) => void;
  onEditGroup: (id: string | null) => void;
};

/** Frames sit under lines and blocks; a nested frame sits just above its parent's. */
const FRAME_Z = -20;
/** React Flow lifts a selected node by this much. A frame must stay under the blocks inside it. */
const SELECTED_LIFT = 1000;

function groupDepth(model: DiagramModel, id: string): number {
  let depth = 0;
  const seen = new Set<string>([id]);
  let parent = model.groups[id]?.parent ?? null;
  while (parent && model.groups[parent] && !seen.has(parent)) {
    seen.add(parent);
    depth += 1;
    parent = model.groups[parent]!.parent;
  }
  return Math.min(depth, 15);
}

/** Cancel React Flow's lift on a selected frame so it never covers its own members. */
function settleFrames(nodes: Node[]): Node[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.type !== "frame") return node;
    const z = (node.data as GroupNodeData).z - (node.selected ? SELECTED_LIFT : 0);
    if (node.zIndex === z) return node;
    changed = true;
    return { ...node, zIndex: z };
  });
  return changed ? next : nodes;
}

function toFlow(model: DiagramModel, handlers: () => Handlers, markedId: string | null, readOnly = false): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [];
  const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
  const cursor = { y: 48 };
  const place = (id: string, size: { w: number; h: number }) => {
    const box = model.layout[id];
    if (box) {
      cursor.y = Math.max(cursor.y, box.y + box.h + 56);
      boxes[id] = box;
      return box;
    }
    const next = { x: 48, y: cursor.y, w: size.w, h: size.h };
    cursor.y += size.h + 56;
    boxes[id] = next;
    return next;
  };
  // Frames are drawn around their members, as every edit refits them, even when the saved text has no box for them.
  const frames = refitGroups(model).layout;
  for (const [id, group] of Object.entries(model.groups)) {
    const box = frames[id];
    if (!box) continue;
    const locked = isLocked(model, id);
    const holdsLocked = groupContents(model, id).some((child) => (model.nodes[child] || model.texts[child]) && isLocked(model, child));
    const z = FRAME_Z + groupDepth(model, id);
    nodes.push({
      id,
      type: "frame",
      position: { x: box.x, y: box.y },
      width: box.w,
      height: box.h,
      zIndex: z,
      selectable: !readOnly,
      draggable: !readOnly && !locked && !holdsLocked,
      // Only the title tab and the border pick the group up; inside, the blocks stay grabbable.
      dragHandle: ".diagram-group-handle",
      style: { pointerEvents: "none" },
      ariaLabel: `Group ${group.label}`,
      data: {
        label: group.label,
        width: box.w,
        height: box.h,
        z,
        locked,
        movable: !readOnly && !locked && !holdsLocked,
        holdsLocked,
        readOnly,
        problem: id === markedId,
        onRename: (label) => handlers().onRename(id, label),
        onEditEnd: () => handlers().onEditGroup(null),
      } satisfies GroupNodeData,
    });
  }
  // Stacking: React Flow's z for blocks (odd) and text boxes (even) runs 1 to 9, under line labels
  // (10) and a selected block (1000+). Each `z` level the diagram uses gets its own step.
  const levels = [...new Set([...Object.values(model.nodes), ...Object.values(model.texts)].map((item) => item.z ?? 0))].sort((a, b) => a - b);
  const stack = (z: number | undefined, text: boolean) => Math.min(9, 1 + Math.min(levels.length - 1, levels.indexOf(z ?? 0)) * 2 + (text ? 1 : 0));
  for (const [id, node] of Object.entries(model.nodes)) {
    const size = place(id, nodeSize(node.shape, node.label, node.font));
    nodes.push({
      id,
      type: "shape",
      position: { x: size.x, y: size.y },
      width: size.w,
      height: size.h,
      zIndex: stack(node.z, false),
      draggable: !readOnly && !isLocked(model, id),
      data: {
        label: node.label,
        shape: node.shape,
        color: node.color,
        font: node.font,
        align: node.align,
        valign: node.valign,
        role: node.role,
        flag: node.flag,
        locked: node.locked,
        held: isLocked(model, id),
        readOnly,
        width: size.w,
        height: size.h,
        min: minItemSize(model, id),
        onRename: (label) => handlers().onRename(id, label),
        problem: id === markedId,
      } satisfies ShapeNodeData,
    });
  }
  for (const [id, text] of Object.entries(model.texts)) {
    const size = place(id, textSize(text.text, text.font));
    nodes.push({
      id,
      type: "text",
      position: { x: size.x, y: size.y },
      width: size.w,
      height: size.h,
      zIndex: stack(text.z, true),
      draggable: !readOnly && !isLocked(model, id),
      data: {
        text: text.text,
        font: text.font,
        align: text.align,
        locked: text.locked,
        held: isLocked(model, id),
        readOnly,
        width: size.w,
        height: size.h,
        min: minItemSize(model, id, size.w),
        onRename: (label) => handlers().onRename(id, label),
        problem: id === markedId,
      } satisfies TextNodeData,
    });
  }
  // The footer bar, under everything, as exports draw it. It is the text's `footer` line, not a block.
  const footerText = model.meta.footer?.trim();
  const footer = footerText
    ? footerBox([...Object.values(frames), ...Object.values(boxes), ...Object.entries(model.nodes).flatMap(([id, node]) => (node.flag && boxes[id] ? [flagBox(boxes[id]!, node.flag)] : []))])
    : null;
  if (footer && footerText) {
    nodes.push({
      id: ":footer",
      type: "footer",
      position: { x: footer.x, y: footer.y },
      width: footer.w,
      height: footer.h,
      selectable: false,
      draggable: false,
      connectable: false,
      focusable: false,
      zIndex: 0,
      data: { text: footerText, width: footer.w, height: footer.h } satisfies FooterNodeData,
    });
  }
  // Lanes for lines between the same blocks, loops, a decision's second branch, and where each
  // label that was not placed by hand sits clear of blocks.
  const hints = routeHints(model, boxes);
  // Elbow lines route around the blocks; the route holds while the blocks stay where they are.
  const paths = routeAll(model, boxes, hints);
  const spots = labelSpots(model, { ...frames, ...boxes }, hints, paths);
  const edges: Edge[] = Object.entries(model.edges).flatMap(([id, edge]) => {
    const from = model.nodes[edge.from.node];
    const to = model.nodes[edge.to.node];
    const fromBox = boxes[edge.from.node];
    const toBox = boxes[edge.to.node];
    if (!from || !to || !fromBox || !toBox) return [];
    const picked = hints[id]?.loop ? { from: hints[id]!.side ?? "n", to: hints[id]!.side ?? "n" } : closestPorts({ shape: from.shape, ...fromBox }, { shape: to.shape, ...toBox });
    return [
      {
        id,
        type: "diagram",
        source: edge.from.node,
        target: edge.to.node,
        sourceHandle: edge.from.port ?? picked.from,
        targetHandle: edge.to.port ?? picked.to,
        data: {
          edge,
          fromShape: from.shape,
          toShape: to.shape,
          readOnly,
          hint: hints[id] ?? { lane: 0, loop: false, spread: false },
          spot: spots[id] ?? null,
          path: paths[id] ? { points: paths[id]!, from: fromBox, to: toBox } : null,
          onEdit: () => handlers().onEdit(id),
          onEditEnd: () => handlers().onEdit(null),
          onLabel: (label) => handlers().onLabel(id, label),
          onBend: (bend) => handlers().onBend(id, bend),
          onAt: (at) => handlers().onAt(id, at),
          onVia: (via) => handlers().onVia(id, via),
          onReconnect: (end, target) => handlers().onReconnect(id, end, target),
        } satisfies DiagramEdgeData,
      },
    ];
  });
  return { nodes, edges };
}

/** A phone-sized preview never opens smaller than this, so the labels can be read; pan to see the rest. */
const READABLE_ZOOM = 0.75;

function Fit({ tick, readable }: { tick: number; readable: boolean }) {
  const { fitView } = useReactFlow();
  const fitRef = useRef(fitView);
  fitRef.current = fitView;
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The new nodes reach React Flow's store a frame or two after the model changes (a Reorganize).
    const timer = window.setTimeout(() => {
      void fitRef.current({ padding: 0.25, maxZoom: 1.4, ...(readable ? { minZoom: READABLE_ZOOM } : {}), duration: reduce ? 0 : 180 });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [tick, readable]);
  return null;
}

const boxOf = (node: Node): Box => ({ x: node.position.x, y: node.position.y, w: node.width ?? node.measured?.width ?? 0, h: node.height ?? node.measured?.height ?? 0 });

/** Alignment guides and size marks, drawn in flow coordinates one screen pixel thick. */
function Guides({ guides }: { guides: Guide[] }) {
  const zoom = useStore((state) => state.transform[2]);
  if (!guides.length) return null;
  const px = 1 / zoom;
  const reach = 10 * px;
  return (
    <ViewportPortal>
      {guides.flatMap((guide, index) => {
        if (guide.kind === "x") {
          return [<div key={index} className="diagram-guide" style={{ left: guide.at - px / 2, top: guide.from - reach, width: px, height: guide.to - guide.from + reach * 2 }} />];
        }
        if (guide.kind === "y") {
          return [<div key={index} className="diagram-guide" style={{ top: guide.at - px / 2, left: guide.from - reach, height: px, width: guide.to - guide.from + reach * 2 }} />];
        }
        return guide.boxes.map((box, at) =>
          guide.kind === "width" ? (
            <div key={`${index}-${at}`} className="diagram-guide-size" style={{ left: box.x, top: box.y - 7 * px, width: box.w, height: 5 * px, borderWidth: px }} />
          ) : (
            <div key={`${index}-${at}`} className="diagram-guide-size" style={{ left: box.x - 7 * px, top: box.y, width: 5 * px, height: box.h, borderWidth: px }} />
          ),
        );
      })}
    </ViewportPortal>
  );
}

type SurfaceProps = {
  /** Lets the format bar open a line's label editor. */
  editRef: { current: (id: string) => void };
  /** Lets the format bar (and a new group) open a group's name for typing. */
  groupRef: { current: (id: string) => void };
  model: DiagramModel;
  fitTick: number;
  markedId: string | null;
  diagramId?: string;
  readOnly?: boolean;
  readable?: boolean;
  onMove: (moves: Array<{ id: string; x: number; y: number; w?: number; h?: number; group?: string | null }>, nudge?: boolean) => void;
  onResize: (id: string, box: LayoutBox) => void;
  onConnect: (connection: Connection) => void;
  onRename: (id: string, label: string) => void;
  onLabel: (id: string, label: string) => void;
  onBend: (id: string, bend: number) => void;
  onAt: (id: string, at: number) => void;
  onVia: (id: string, via: Waypoint[] | null) => void;
  onReconnect: (id: string, end: "from" | "to", target: { node: string; port: PortName | null }) => void;
  onSelection: (selection: { nodes: string[]; edges: string[] }) => void;
};

function Surface(props: SurfaceProps) {
  const { model, fitTick, markedId, diagramId, readOnly = false } = props;
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  props.editRef.current = setEditingEdge;
  props.groupRef.current = setEditingGroup;
  const propsRef = useRef(props);
  propsRef.current = props;
  const handlers = useCallback(
    (): Handlers => ({
      onRename: (id, label) => propsRef.current.onRename(id, label),
      onLabel: (id, label) => propsRef.current.onLabel(id, label),
      onBend: (id, bend) => propsRef.current.onBend(id, bend),
      onAt: (id, at) => propsRef.current.onAt(id, at),
      onVia: (id, via) => propsRef.current.onVia(id, via),
      onReconnect: (id, end, target) => propsRef.current.onReconnect(id, end, target),
      onEdit: (id) => setEditingEdge(id),
      onEditGroup: (id) => setEditingGroup(id),
    }),
    [],
  );
  const built = useMemo(() => toFlow(model, handlers, markedId, readOnly), [model, markedId, readOnly, handlers]);
  const [nodes, setNodes] = useState<Node[]>(built.nodes);
  const [edges, setEdges] = useState<Edge[]>(built.edges);
  const [guides, setGuides] = useState<Guide[]>([]);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const resizing = useRef<Map<string, Box>>(new Map());
  const free = useRef(false);
  const grid = useGridSnap();
  const gridRef = useRef(grid);
  gridRef.current = grid;
  // Where each dragged node was last put, snapped. React Flow reports the pointer's own position
  // when the drag ends; the drop keeps the snapped one.
  const lastDrag = useRef<Map<string, { x: number; y: number }>>(new Map());
  const flow = useReactFlow();
  // Where every node was when a drag began, so a dragged frame can carry its members along.
  const dragOrigin = useRef<Map<string, { x: number; y: number }> | null>(null);
  // The model changed (autosave, someone else's edit, layout on open) while a drag or resize was
  // in progress. Apply it when the hand lets go, not under it.
  const stale = useRef(false);
  const builtRef = useRef(built);
  builtRef.current = built;
  const sync = useCallback((next: { nodes: Node[]; edges: Edge[] }) => {
    // Keep what is selected when the model comes back from an edit.
    setNodes((current) => {
      const picked = new Set(current.filter((node) => node.selected).map((node) => node.id));
      return settleFrames(next.nodes.map((node) => (picked.has(node.id) ? { ...node, selected: true } : node)));
    });
    setEdges((current) => {
      const picked = new Set(current.filter((edge) => edge.selected).map((edge) => edge.id));
      return next.edges.map((edge) => (picked.has(edge.id) ? { ...edge, selected: true } : edge));
    });
  }, []);
  const flushStale = useCallback(() => {
    if (!stale.current) return;
    stale.current = false;
    sync(builtRef.current);
  }, [sync]);
  useEffect(() => {
    if (dragOrigin.current || resizing.current.size) {
      stale.current = true;
      return;
    }
    sync(built);
  }, [built, sync]);
  useEffect(() => {
    // Alt held: move and resize freely, without snapping.
    const set = (event: KeyboardEvent) => {
      free.current = event.altKey;
    };
    window.addEventListener("keydown", set);
    window.addEventListener("keyup", set);
    return () => {
      window.removeEventListener("keydown", set);
      window.removeEventListener("keyup", set);
    };
  }, []);
  const selectionRef = useRef(props.onSelection);
  selectionRef.current = props.onSelection;
  const handleSelection = useCallback((params: OnSelectionChangeParams) => {
    selectionRef.current({
      nodes: params.nodes.map((node) => node.id),
      edges: params.edges.map((edge) => edge.id),
    });
  }, []);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const current = nodesRef.current;
      const byId = new Map(current.map((node) => [node.id, node]));
      const threshold = SNAP_PX / Math.max(0.1, flow.getZoom());
      const snapping = !free.current;
      const others = (skip: Set<string>) =>
        current.filter((node) => node.type !== "frame" && node.type !== "footer" && !skip.has(node.id) && !node.hidden).map(boxOf).filter((box) => box.w > 0 && box.h > 0);
      let next = changes;
      let shown: Guide[] | null = null;
      const finished: string[] = [];

      let drags = changes.filter((change): change is Extract<NodeChange, { type: "position" }> => change.type === "position" && Boolean(change.dragging) && Boolean(change.position));
      if (drags.length && snapping) {
        // One block, a selection or a group frame: the box around everything moving snaps to the
        // other blocks' edges and centres, and to the grid where no edge is in reach.
        const moving = new Set(drags.map((change) => change.id));
        for (const change of drags) {
          if (byId.get(change.id)?.type === "frame") for (const child of groupContents(propsRef.current.model, change.id)) moving.add(child);
        }
        const boxes = drags.flatMap((change) => {
          const node = byId.get(change.id);
          return node ? [{ ...boxOf(node), x: change.position!.x, y: change.position!.y }] : [];
        });
        if (boxes.length) {
          const snapped = snapSelection(boxes, others(moving), threshold, gridRef.current ? GRID : null);
          const { dx, dy } = snapped;
          if (dx || dy) {
            const adjusted = new Map(drags.map((change) => [change, { ...change, position: { x: change.position!.x + dx, y: change.position!.y + dy } }]));
            next = next.map((item) => adjusted.get(item as Extract<NodeChange, { type: "position" }>) ?? item);
            drags = drags.map((change) => adjusted.get(change)!);
          }
          shown = snapped.guides;
        }
      } else if (drags.length) shown = [];
      for (const change of drags) lastDrag.current.set(change.id, change.position!);
      if (dragOrigin.current && lastDrag.current.size) {
        next = next.map((item) => {
          if (item.type !== "position" || item.dragging !== false || !item.position) return item;
          const kept = lastDrag.current.get(item.id);
          return kept ? { ...item, position: kept } : item;
        });
      }
      if (changes.some((change) => change.type === "position" && change.dragging === false)) shown = [];

      // A dragged frame carries everything inside it, by the same distance.
      const origin = dragOrigin.current;
      const frames = drags.filter((change) => byId.get(change.id)?.type === "frame");
      if (origin && frames.length) {
        const moving = new Set(changes.flatMap((change) => (change.type === "position" ? [change.id] : [])));
        const carried: NodeChange[] = [];
        for (const change of frames) {
          const from = origin.get(change.id);
          if (!from) continue;
          const dx = change.position!.x - from.x;
          const dy = change.position!.y - from.y;
          for (const child of groupContents(propsRef.current.model, change.id)) {
            const start = origin.get(child);
            if (!start || moving.has(child)) continue;
            moving.add(child);
            carried.push({ type: "position", id: child, position: { x: start.x + dx, y: start.y + dy } });
          }
        }
        next = [...next, ...carried];
      }

      // Arrow keys move the selection (React Flow sends no drag start or stop): carry frame members
      // the same way and save the move.
      const keyed = origin
        ? []
        : changes.filter((change): change is Extract<NodeChange, { type: "position" }> => change.type === "position" && change.dragging === false && Boolean(change.position));
      const keyMoves: Array<{ id: string; x: number; y: number; w?: number; h?: number }> = [];
      if (keyed.length && gridRef.current) {
        // With the grid on, an arrow key moves to the next grid line.
        const stepped = new Map(keyed.map((change) => {
          const before = byId.get(change.id)?.position ?? change.position!;
          const position = { x: nextGridLine(before.x, change.position!.x - before.x), y: nextGridLine(before.y, change.position!.y - before.y) };
          return [change, { ...change, position }] as const;
        }));
        next = next.map((item) => stepped.get(item as Extract<NodeChange, { type: "position" }>) ?? item);
        keyed.splice(0, keyed.length, ...keyed.map((change) => stepped.get(change)!));
      }
      if (keyed.length) {
        const moving = new Set(keyed.map((change) => change.id));
        const carried: NodeChange[] = [];
        for (const change of keyed) {
          const box = byId.get(change.id);
          keyMoves.push({ id: change.id, x: Math.round(change.position!.x), y: Math.round(change.position!.y), w: box?.width ?? undefined, h: box?.height ?? undefined });
          const node = byId.get(change.id);
          if (node?.type !== "frame") continue;
          const dx = change.position!.x - node.position.x;
          const dy = change.position!.y - node.position.y;
          for (const child of groupContents(propsRef.current.model, change.id)) {
            const at = byId.get(child);
            if (!at || moving.has(child)) continue;
            moving.add(child);
            carried.push({ type: "position", id: child, position: { x: at.position.x + dx, y: at.position.y + dy } });
          }
        }
        next = [...next, ...carried];
      }

      for (const change of changes) {
        if (change.type !== "dimensions" || !change.dimensions) continue;
        const node = byId.get(change.id);
        if (!node) continue;
        if (change.resizing) {
          const before = resizing.current.get(change.id) ?? boxOf(node);
          if (!resizing.current.has(change.id)) resizing.current.set(change.id, before);
          const moved = changes.find((item): item is Extract<NodeChange, { type: "position" }> => item.type === "position" && item.id === change.id && Boolean(item.position));
          const box = { x: moved?.position?.x ?? node.position.x, y: moved?.position?.y ?? node.position.y, w: change.dimensions.width, h: change.dimensions.height };
          if (!snapping) {
            shown = [];
            continue;
          }
          const min = (node.data as { min?: { w: number; h: number } }).min ?? { w: 24, h: 24 };
          const snapped = snapResize(before, box, others(new Set([change.id])), threshold, min);
          if (gridRef.current && !snapped.guides.length) {
            snapped.box = { x: toGrid(snapped.box.x), y: toGrid(snapped.box.y), w: Math.max(min.w, toGrid(snapped.box.w)), h: Math.max(min.h, toGrid(snapped.box.h)) };
          }
          shown = snapped.guides;
          next = next.map((item) => {
            if (item === change) return { ...change, dimensions: { width: snapped.box.w, height: snapped.box.h } };
            if (item === moved) return { ...moved, position: { x: snapped.box.x, y: snapped.box.y } };
            return item;
          });
        } else if (change.resizing === false && resizing.current.has(change.id)) {
          // The resizer reports its own last size; keep the snapped one the node already has.
          resizing.current.delete(change.id);
          next = next.map((item) => (item === change ? { ...change, dimensions: { width: node.width ?? change.dimensions!.width, height: node.height ?? change.dimensions!.height } } : item));
          finished.push(change.id);
          shown = [];
        }
      }
      if (shown) setGuides(shown);
      const applied = settleFrames(applyNodeChanges(next, current));
      nodesRef.current = applied;
      setNodes(applied);
      for (const id of finished) {
        const node = applied.find((item) => item.id === id);
        if (node) propsRef.current.onResize(id, boxOf(node));
      }
      if (finished.length) flushStale();
      if (keyMoves.length) propsRef.current.onMove(keyMoves, true);
    },
    [flow, flushStale],
  );

  const startDrag = () => {
    dragOrigin.current = new Map(nodesRef.current.map((node) => [node.id, { ...node.position }]));
    lastDrag.current = new Map();
  };
  const endDrag = (dragged: Node[]) => {
    setGuides([]);
    dragOrigin.current = null;
    lastDrag.current = new Map();
    if (!readOnly) {
      const byId = new Map(nodesRef.current.map((node) => [node.id, node]));
      const model = propsRef.current.model;
      // Blocks carried by a dragged frame stay in it.
      const carried = new Set(dragged.filter((item) => item.type === "frame").flatMap((item) => groupContents(model, item.id)));
      // A frame's move stands for its members; the model shifts them with it.
      props.onMove(dragged.map((item) => {
        const node = byId.get(item.id) ?? item;
        const at = { id: item.id, x: Math.round(node.position.x), y: Math.round(node.position.y), w: node.width ?? undefined, h: node.height ?? undefined };
        // Dropped into a group's frame it joins that group; dropped outside its own, it leaves.
        // Null is the top of the diagram; undefined is a frame, which keeps its members.
        const current = model.nodes[item.id] ? model.nodes[item.id]!.group : model.texts[item.id] ? model.texts[item.id]!.group : undefined;
        if (current === undefined || carried.has(item.id) || free.current) return at;
        const centre = { x: node.position.x + (node.width ?? 0) / 2, y: node.position.y + (node.height ?? 0) / 2 };
        const group = groupAt(model, centre, current);
        // The size goes along for a block the text has no position for yet.
        return group === current ? at : { ...at, group };
      }));
    }
    flushStale();
  };

  const cursors = useCursorBroadcast(diagramId ?? "");
  const shownNodes = useMemo(
    () => (editingGroup ? nodes.map((node) => (node.id === editingGroup ? { ...node, data: { ...(node.data as GroupNodeData), editing: true } } : node)) : nodes),
    [nodes, editingGroup],
  );
  const shownEdges = useMemo(
    () => edges.map((edge) => (edge.id === editingEdge ? { ...edge, data: { ...(edge.data as DiagramEdgeData), editing: true } } : edge)),
    [edges, editingEdge],
  );
  return (
    <DiagramInkSurface>
    <ReactFlow
      onMouseMove={diagramId ? cursors.onMouseMove : undefined}
      onMouseLeave={diagramId ? cursors.onMouseLeave : undefined}
      onMoveEnd={diagramId ? cursors.onMoveEnd : undefined}
      nodes={shownNodes}
      edges={shownEdges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      nodesDraggable={!readOnly}
      nodesConnectable={!readOnly}
      onNodesChange={onNodesChange}
      onEdgesChange={(changes: EdgeChange[]) => setEdges((current) => applyEdgeChanges(changes, current))}
      onNodeDragStart={startDrag}
      onNodeDragStop={(_event, _node, dragged) => endDrag(dragged)}
      onSelectionDragStart={startDrag}
      onSelectionDragStop={(_event, dragged) => endDrag(dragged)}
      onEdgeDoubleClick={(_event, edge) => {
        if (!readOnly) setEditingEdge(edge.id);
      }}
      onConnect={readOnly ? undefined : props.onConnect}
      onSelectionChange={handleSelection}
      // A block to itself is a loop, from one of its points to another.
      isValidConnection={(connection) => connection.source !== connection.target || (Boolean(connection.sourceHandle) && connection.sourceHandle !== connection.targetHandle)}
      connectionMode={ConnectionMode.Loose}
      connectionLineType={ConnectionLineType.Straight}
      connectionLineStyle={{ stroke: "var(--diagram-line)", strokeWidth: 1.5 }}
      fitView
      fitViewOptions={{ padding: 0.25, maxZoom: 1.4, ...(props.readable ? { minZoom: READABLE_ZOOM } : {}) }}
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      // Double-click edits a label; it does not zoom.
      zoomOnDoubleClick={false}
      proOptions={{ hideAttribution: false }}
      // The bottom corners hold the zoom pill, the block dock and the assistant button.
      attributionPosition="top-right"
      deleteKeyCode={null}
      className="diagram-flow"
      tabIndex={0}
    >
      <Fit tick={fitTick} readable={Boolean(props.readable)} />
      <Guides guides={guides} />
      <DiagramInkFrame />
      {diagramId ? <LiveCursors diagramId={diagramId} /> : null}
      <DiagramPaper diagramId={diagramId ?? null} grid={grid} />
    </ReactFlow>
    </DiagramInkSurface>
  );
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;
const FIT = { padding: 0.25, maxZoom: 1.4 };

function motion(ms: number): number {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
}

/** Zoom out, the zoom level (click for 100%), zoom in and fit, in one small floating group. */
export function ZoomPill() {
  const zoom = useStore((state) => state.transform[2]);
  const grid = useGridSnap();
  const flow = useReactFlow();
  const percent = Math.round(zoom * 100);
  return (
    <div className="dg-float dg-zoom" role="toolbar" aria-label="Zoom">
      <ToolButton label="Zoom out" shortcut={shortcutLabel("diagram-zoom-out")} tip="top" tipAlign="start" disabled={zoom <= MIN_ZOOM + 0.001} onClick={() => void flow.zoomOut({ duration: motion(140) })}>
        <Minus size={16} aria-hidden />
      </ToolButton>
      <ToolButton label={`Zoom ${percent}%, reset to 100%`} hint="Reset to 100%" tip="top" text className="dg-zoom-value" onClick={() => void flow.zoomTo(1, { duration: motion(160) })}>
        {percent}%
      </ToolButton>
      <ToolButton label="Zoom in" shortcut={shortcutLabel("diagram-zoom-in")} tip="top" disabled={zoom >= MAX_ZOOM - 0.001} onClick={() => void flow.zoomIn({ duration: motion(140) })}>
        <Plus size={16} aria-hidden />
      </ToolButton>
      <ToolDivider />
      <ToolButton label="Fit to screen" shortcut={shortcutLabel("diagram-zoom-fit")} tip="top" tipAlign="end" onClick={() => void flow.fitView({ ...FIT, duration: motion(180) })}>
        <Scan size={16} aria-hidden />
      </ToolButton>
      <ToolButton label={grid ? "Snap to grid: on" : "Snap to grid: off"} hint="Snap to grid" tip="top" tipAlign="end" active={grid} aria-pressed={grid} onClick={() => setGridSnap(!grid)}>
        <Grid3x3 size={16} aria-hidden />
      </ToolButton>
    </div>
  );
}

export type DiagramCanvasHandle = {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  /** The middle of what the canvas shows, in diagram coordinates. */
  centre: () => { x: number; y: number } | null;
  /** Open the label editor on a line. */
  editLabel: (edgeId: string) => void;
  /** Open a group's name for typing. */
  renameGroup: (groupId: string) => void;
};

function ZoomApi({ apiRef, editRef, groupRef }: { apiRef: Ref<DiagramCanvasHandle>; editRef: { current: (id: string) => void }; groupRef: { current: (id: string) => void } }) {
  const flow = useReactFlow();
  useImperativeHandle(apiRef, () => ({
    editLabel: (edgeId: string) => editRef.current(edgeId),
    renameGroup: (groupId: string) => groupRef.current(groupId),
    zoomIn: () => void flow.zoomIn({ duration: motion(140) }),
    zoomOut: () => void flow.zoomOut({ duration: motion(140) }),
    fit: () => void flow.fitView({ ...FIT, duration: motion(180) }),
    centre: () => {
      const pane = document.querySelector(".diagram-flow")?.getBoundingClientRect();
      if (!pane) return null;
      return flow.screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 });
    },
  }), [flow, editRef, groupRef]);
  return null;
}

const ignore = () => undefined;

export const DiagramCanvas = forwardRef<DiagramCanvasHandle, {
  model: DiagramModel;
  fitTick: number;
  onMove: (moves: Array<{ id: string; x: number; y: number; w?: number; h?: number; group?: string | null }>, nudge?: boolean) => void;
  onConnect: (from: { node: string; port: PortName | null }, to: { node: string; port: PortName | null }) => void;
  onRename: (id: string, label: string) => void;
  onSelection: (selection: { nodes: string[]; edges: string[] }) => void;
  onResize?: (id: string, box: LayoutBox) => void;
  onLabel?: (id: string, label: string) => void;
  onBend?: (id: string, bend: number) => void;
  onAt?: (id: string, at: number) => void;
  onVia?: (id: string, via: Waypoint[] | null) => void;
  onReconnect?: (id: string, end: "from" | "to", target: { node: string; port: PortName | null }) => void;
  markedId?: string | null;
  /** Set on a saved diagram: live cursors of others on it. */
  diagramId?: string;
  readOnly?: boolean;
  /** A small read-only preview: open at a zoom where the text can be read. */
  readable?: boolean;
  /** Floating controls over the canvas. They sit inside the canvas's React Flow context, so they can read the zoom. */
  overlay?: ReactNode;
}>(function DiagramCanvas(props, ref) {
  const editRef = useRef<(id: string) => void>(ignore);
  const groupRef = useRef<(id: string) => void>(ignore);
  return (
    <ReactFlowProvider>
      <ZoomApi apiRef={ref} editRef={editRef} groupRef={groupRef} />
      <Surface
        editRef={editRef}
        groupRef={groupRef}
        model={props.model}
        fitTick={props.fitTick}
        onRename={props.onRename}
        onSelection={props.onSelection}
        markedId={props.markedId ?? null}
        diagramId={props.diagramId}
        readOnly={props.readOnly}
        readable={props.readable}
        onMove={props.onMove}
        onResize={props.onResize ?? ignore}
        onLabel={props.onLabel ?? ignore}
        onBend={props.onBend ?? ignore}
        onAt={props.onAt ?? ignore}
        onVia={props.onVia ?? ignore}
        onReconnect={props.onReconnect ?? ignore}
        onConnect={(connection) => {
          if (!connection.source || !connection.target) return;
          // A new line picks the facing sides, so it follows the blocks when they move; drag an end
          // onto a point to fix it there. A loop keeps the two points it was drawn between.
          const loop = connection.source === connection.target;
          if (loop && connection.sourceHandle === connection.targetHandle) return;
          props.onConnect(
            { node: connection.source, port: loop && isPort(connection.sourceHandle) ? connection.sourceHandle : null },
            { node: connection.target, port: loop && isPort(connection.targetHandle) ? connection.targetHandle : null },
          );
        }}
      />
      {props.overlay}
    </ReactFlowProvider>
  );
});
