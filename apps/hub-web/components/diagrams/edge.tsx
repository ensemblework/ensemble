"use client";

import { BaseEdge, EdgeLabelRenderer, useInternalNode, useReactFlow, useStoreApi, type Edge, type EdgeProps, type InternalNode } from "@xyflow/react";
import { LABEL_SIZE, bendFromPoint, edgeEnds, edgeRoute, nearestAlong, type DiagramEdge, type EdgeRoute, type LayoutBox, type RouteHint, type ShapeId } from "@ensemble/block-diagrams";
import { edgeLabelLines, edgeLabelSize } from "@ensemble/block-diagrams/layout";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { fontCss } from "./nodes";

export type DiagramEdgeData = {
  edge: DiagramEdge;
  fromShape: ShapeId;
  toShape: ShapeId;
  readOnly?: boolean;
  /** The label is being typed. */
  editing?: boolean;
  /** Its lane among lines between the same blocks, whether it is a loop or a decision's second branch. */
  hint: RouteHint;
  /** Where its label sits when the person has not placed it: clear of blocks, along the line. */
  spot: number | null;
  onEdit: () => void;
  onEditEnd: () => void;
  onLabel: (label: string) => void;
  onBend: (bend: number) => void;
  onAt: (at: number) => void;
};

/** A node's box as it is now, mid-drag or mid-resize included, so the line follows it live. */
function liveBox(node: InternalNode | undefined): LayoutBox | null {
  if (!node) return null;
  const w = node.measured?.width ?? node.width;
  const h = node.measured?.height ?? node.height;
  if (!w || !h) return null;
  return { x: node.internals.positionAbsolute.x, y: node.internals.positionAbsolute.y, w, h };
}

/** Follow the pointer from a press until it lets go; `onMove` gets diagram coordinates. */
function track(event: ReactPointerEvent<HTMLElement>, toFlow: (point: { x: number; y: number }) => { x: number; y: number }, onMove: (point: { x: number; y: number }) => void, onEnd: (moved: boolean) => void) {
  const handle = event.currentTarget;
  handle.setPointerCapture(event.pointerId);
  const start = { x: event.clientX, y: event.clientY };
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
    moved = true;
    onMove(toFlow({ x: ev.clientX, y: ev.clientY }));
  };
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
    onEnd(moved);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
}

/**
 * A line between two blocks, drawn from the same route as the SVG export. Its ends follow the
 * blocks as they move. Selected, its label drags along the line, and the dot at its middle drags
 * to bend it; double-click the line or its label to type a label. Long labels wrap at the same
 * width as in exports. An unselected label is drawn over the blocks but lets the pointer through,
 * so a block under it can always be grabbed; a hit area under the blocks, in the line's own layer,
 * still selects the line where the label is clear of blocks.
 */
export function DiagramEdgeView({ id, source, target, selected, data }: EdgeProps<Edge<DiagramEdgeData>>) {
  const from = liveBox(useInternalNode(source));
  const to = liveBox(useInternalNode(target));
  const flow = useReactFlow();
  const store = useStoreApi();
  const [live, setLive] = useState<number | null>(null);
  const [liveAt, setLiveAt] = useState<number | null>(null);
  const [draft, setDraft] = useState(data?.edge.label ?? "");
  const routeRef = useRef<{ ends: ReturnType<typeof edgeEnds>; points: EdgeRoute["points"] } | null>(null);
  const label = data?.edge.label ?? "";
  useEffect(() => setDraft(label), [label, data?.editing]);
  // Keep the dragged bend or label spot on screen until the model has it, so nothing flashes back.
  useEffect(() => {
    if (live !== null && (data?.edge.bend ?? 0) === live) setLive(null);
  }, [data?.edge.bend, live]);
  useEffect(() => {
    if (liveAt !== null && data?.edge.at === liveAt) setLiveAt(null);
  }, [data?.edge.at, liveAt]);
  if (!data || !from || !to) return null;
  const edge = data.edge;
  const hint = data.hint;
  const ends = edgeEnds({ shape: data.fromShape, box: from, port: edge.from.port }, { shape: data.toShape, box: to, port: edge.to.port }, { loop: hint.loop, spread: hint.spread });
  const route = edgeRoute({ ...ends, curve: edge.curve, bend: live ?? edge.bend, width: edge.width, head: edge.head, arrows: edge.arrow, at: liveAt ?? edge.at ?? data.spot, lane: hint.lane, loop: hint.loop });
  routeRef.current = { ends, points: route.points };
  const color = selected ? "var(--accent)" : "var(--diagram-line)";
  const dash = edge.line === "dashed" ? `${route.width * 3.5} ${route.width * 2.2}` : undefined;
  const editable = selected && !data.readOnly;
  const canBend = editable && route.bendable;
  const toFlow = (point: { x: number; y: number }) => flow.screenToFlowPosition(point);

  const commitLabel = () => {
    const next = draft.trim();
    if (next !== label) data.onLabel(next);
    data.onEditEnd();
  };

  /** Pressing the label: select the line, or once it is selected, slide the label along it. */
  const pressLabel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || data.editing) return;
    event.stopPropagation();
    if (!selected) {
      store.getState().addSelectedEdges([id]);
      return;
    }
    if (!editable) return;
    let value: number | null = null;
    track(event, toFlow, (point) => {
      const current = routeRef.current;
      if (!current) return;
      // Not right at an end, where the label would sit on the block.
      value = Math.min(0.95, Math.max(0.05, nearestAlong(current.points, point)));
      setLiveAt(value);
    }, (moved) => {
      if (moved && value !== null && value !== edge.at) data.onAt(value);
      else setLiveAt(null);
    });
  };

  /** Dragging the dot at the middle bends the line; back near straight, it snaps straight. */
  const pressBend = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !canBend) return;
    event.stopPropagation();
    let value: number | null = null;
    track(event, toFlow, (point) => {
      const current = routeRef.current;
      if (!current) return;
      value = bendFromPoint({ ...current.ends, curve: edge.curve }, point);
      setLive(value);
    }, (moved) => {
      if (moved && value !== null && value !== (edge.bend ?? 0)) data.onBend(value);
      else setLive(null);
    });
  };

  const showPill = Boolean(label) || data.editing;
  const interactive = selected || data.editing;
  const pill = label ? edgeLabelSize(label, edge.font) : null;
  const rows = label ? edgeLabelLines(label, edge.font) : [];
  // With a label, the bend dot sits on the middle of the line unless the label is there too.
  const handleClear = !pill || Math.hypot(route.handle.x - route.label.x, route.handle.y - route.label.y) > Math.max(pill.w, pill.h) / 2 + 8;
  return (
    <>
      <BaseEdge id={id} path={route.d} interactionWidth={18} style={{ stroke: color, strokeWidth: route.width, strokeDasharray: dash, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" }} />
      {pill && !interactive ? (
        <rect
          x={route.label.x - pill.w / 2}
          y={route.label.y - pill.h / 2}
          width={pill.w}
          height={pill.h}
          rx={Math.min(pill.h, 20) / 2}
          fill="transparent"
          style={{ pointerEvents: "all" }}
          aria-hidden
        />
      ) : null}
      {route.heads.map((head) => (
        <path key={head} d={head} fill={color} stroke={color} strokeWidth={1} strokeLinejoin="round" />
      ))}
      {showPill || canBend ? (
        <EdgeLabelRenderer>
          {showPill ? (
            <div
              className={["nodrag nopan diagram-edge-label", selected ? "is-selected" : "", data.editing ? "is-editing" : editable ? "can-slide" : ""].filter(Boolean).join(" ")}
              style={{
                transform: `translate(-50%, -50%) translate(${route.label.x}px, ${route.label.y}px)`,
                // React Flow draws labels under the blocks. Above blocks (z 1–2), below a selected
                // block (z 1000+) unless this line is selected or its label is being typed.
                zIndex: interactive ? 1500 : 10,
                pointerEvents: interactive ? "all" : "none",
                ...fontCss(edge.font, LABEL_SIZE.edge, 600),
              }}
              title={editable && !data.editing ? "Drag to move the label along the line. Double-click to edit it." : undefined}
              onPointerDown={pressLabel}
              onDoubleClick={(event) => {
                event.stopPropagation();
                if (!data.readOnly) data.onEdit();
              }}
            >
              {data.editing ? (
                <input
                  autoFocus
                  className="diagram-edge-input"
                  value={draft}
                  size={Math.max(4, Math.min(40, draft.length + 1))}
                  aria-label="Line label"
                  placeholder="Label"
                  style={{ font: "inherit", textDecoration: "inherit" }}
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={commitLabel}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitLabel();
                    }
                    if (event.key === "Escape") {
                      setDraft(label);
                      data.onEditEnd();
                    }
                  }}
                />
              ) : (
                rows.map((row, index) => (
                  <span key={index} className="diagram-edge-row">
                    {row}
                  </span>
                ))
              )}
            </div>
          ) : null}
          {canBend && handleClear && !data.editing ? (
            <div
              className="nodrag nopan diagram-bend-handle"
              style={{ transform: `translate(-50%, -50%) translate(${route.handle.x}px, ${route.handle.y}px)`, zIndex: 1501 }}
              title="Drag to bend the line"
              aria-label="Bend the line"
              onPointerDown={pressBend}
            />
          ) : null}
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
