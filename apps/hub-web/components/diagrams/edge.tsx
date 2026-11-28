"use client";

import { BaseEdge, EdgeLabelRenderer, useInternalNode, useReactFlow, useStore, useStoreApi, type Edge, type EdgeProps, type InternalNode } from "@xyflow/react";
import { LABEL_SIZE, PORTS, bendFromPoint, drawLine, lineColor, lineDash, moveRun, nearestAlong, portPoint, type DiagramEdge, type EdgeRoute, type LayoutBox, type PortName, type RouteHint, type ShapeId, type Waypoint } from "@ensemble/block-diagrams";
import { edgeLabelLines, edgeLabelSize } from "@ensemble/block-diagrams/layout";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useDiagramTheme } from "./glyph";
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
  /** An elbow line's route around the blocks, found for the blocks where they were (`at`). */
  path: { points: Waypoint[]; from: LayoutBox; to: LayoutBox } | null;
  onEdit: () => void;
  onEditEnd: () => void;
  onLabel: (label: string) => void;
  onBend: (bend: number) => void;
  onAt: (at: number) => void;
  onVia: (via: Waypoint[] | null) => void;
  onReconnect: (end: "from" | "to", target: { node: string; port: PortName | null }) => void;
};

/** A node's box as it is now, mid-drag or mid-resize included, so the line follows it live. */
function liveBox(node: InternalNode | undefined): LayoutBox | null {
  if (!node) return null;
  const w = node.measured?.width ?? node.width;
  const h = node.measured?.height ?? node.height;
  if (!w || !h) return null;
  return { x: node.internals.positionAbsolute.x, y: node.internals.positionAbsolute.y, w, h };
}

const sameBox = (a: LayoutBox, b: LayoutBox) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;

/** Follow the pointer from a press until it lets go; `onMove` gets diagram coordinates and the screen point. */
function track(
  event: ReactPointerEvent<HTMLElement>,
  toFlow: (point: { x: number; y: number }) => { x: number; y: number },
  onMove: (point: { x: number; y: number }, screen: { x: number; y: number }) => void,
  onEnd: (moved: boolean) => void,
) {
  // On the window: the handle pressed can be redrawn elsewhere, or go away, while the line changes shape.
  const pointer = event.pointerId;
  const start = { x: event.clientX, y: event.clientY };
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer) return;
    if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
    moved = true;
    onMove(toFlow({ x: ev.clientX, y: ev.clientY }), { x: ev.clientX, y: ev.clientY });
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    onEnd(moved);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

type Reconnect = { end: "from" | "to"; point: Waypoint; node: string | null; port: PortName | null };

/**
 * A line between two blocks, drawn from the same route as the SVG export. Its ends follow the
 * blocks as they move. Selected, it shows its handles: a dot at each end that drags to another
 * point or block (dropped inside a block, away from its points, the end picks its side), its label
 * that slides along the line, and its shape handles: on a straight or curved line a dot at each
 * waypoint (drag to move, double-click to remove) and a small dot halfway along each run that
 * drags out a new one; on an elbow line a bar on each run that drags it sideways. Double-click the
 * line or its label to type a label. An unselected label is drawn over the blocks but lets the
 * pointer through, so a block under it can always be grabbed.
 */
export function DiagramEdgeView({ id, source, target, selected, data }: EdgeProps<Edge<DiagramEdgeData>>) {
  const from = liveBox(useInternalNode(source));
  const to = liveBox(useInternalNode(target));
  const flow = useReactFlow();
  const store = useStoreApi();
  const zoom = useStore((state) => state.transform[2]);
  const theme = useDiagramTheme();
  const [live, setLive] = useState<number | null>(null);
  const [liveAt, setLiveAt] = useState<number | null>(null);
  const [liveVia, setLiveVia] = useState<Waypoint[] | null | undefined>(undefined);
  const [reconnect, setReconnect] = useState<Reconnect | null>(null);
  const [draft, setDraft] = useState(data?.edge.label ?? "");
  const routeRef = useRef<{ ends: ReturnType<typeof drawLine>["ends"]; points: EdgeRoute["points"] } | null>(null);
  const label = data?.edge.label ?? "";
  const savedVia = JSON.stringify(data?.edge.via ?? null);
  useEffect(() => setDraft(label), [label, data?.editing]);
  // Keep a dragged bend, label spot or waypoint on screen until the model has it, so nothing flashes back.
  useEffect(() => {
    if (live !== null && (data?.edge.bend ?? 0) === live) setLive(null);
  }, [data?.edge.bend, live]);
  useEffect(() => {
    if (liveAt !== null && data?.edge.at === liveAt) setLiveAt(null);
  }, [data?.edge.at, liveAt]);
  useEffect(() => {
    if (liveVia !== undefined && JSON.stringify(liveVia?.length ? liveVia : null) === savedVia) setLiveVia(undefined);
  }, [savedVia, liveVia]);
  useEffect(() => {
    if (reconnect && !selected) setReconnect(null);
  }, [reconnect, selected]);
  if (!data || !from || !to) return null;
  const hint = data.hint;
  // While an end is dragged over a block, draw the line to that block's point.
  const dropBox = reconnect?.node ? liveBox(flow.getInternalNode(reconnect.node)) : null;
  const dropShape = reconnect?.node ? ((flow.getInternalNode(reconnect.node)?.data as { shape?: ShapeId } | undefined)?.shape ?? "rectangle") : null;
  const edge: DiagramEdge = reconnect?.node ? { ...data.edge, [reconnect.end]: { node: reconnect.node, port: reconnect.port } } : data.edge;
  const fromPlaced = reconnect?.end === "from" && dropBox && dropShape ? { shape: dropShape, box: dropBox } : { shape: data.fromShape, box: from };
  const toPlaced = reconnect?.end === "to" && dropBox && dropShape ? { shape: dropShape, box: dropBox } : { shape: data.toShape, box: to };
  const routed = data.path && !reconnect && liveVia === undefined && live === null && sameBox(from, data.path.from) && sameBox(to, data.path.to) ? data.path.points : null;
  const { ends, route } = drawLine(edge, fromPlaced, toPlaced, reconnect?.node ? { lane: 0, loop: edge.from.node === edge.to.node, spread: false } : hint, {
    path: routed,
    bend: live ?? undefined,
    at: liveAt ?? data.edge.at ?? data.spot,
    ...(liveVia !== undefined ? { via: liveVia } : {}),
  });
  routeRef.current = { ends, points: route.points };
  const color = selected ? "var(--accent)" : data.edge.color ? lineColor(data.edge.color, theme) : "var(--diagram-line)";
  const dash = lineDash(data.edge.line, route.width);
  const editable = selected && !data.readOnly && !data.editing;
  const toFlow = (point: { x: number; y: number }) => flow.screenToFlowPosition(point);
  const loop = hint.loop;
  const elbow = data.edge.curve === "elbow" && !loop;
  const via = liveVia !== undefined ? liveVia ?? [] : data.edge.via ?? [];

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
      if (moved && value !== null && value !== data.edge.at) data.onAt(value);
      else setLiveAt(null);
    });
  };

  /** Dragging the dot at the middle bends the line; back near straight, it snaps straight. */
  const pressBend = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    let value: number | null = null;
    track(event, toFlow, (point) => {
      const current = routeRef.current;
      if (!current) return;
      value = bendFromPoint({ ...current.ends, curve: data.edge.curve }, point);
      setLive(value);
    }, (moved) => {
      if (moved && value !== null && value !== (data.edge.bend ?? 0)) data.onBend(value);
      else setLive(null);
    });
  };

  /** Drag waypoints: `make(point)` gives the waypoints for where the pointer is. */
  const pressVia = (event: ReactPointerEvent<HTMLDivElement>, make: (point: Waypoint) => Waypoint[]) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    let value: Waypoint[] | null = null;
    track(event, toFlow, (point) => {
      value = make({ x: Math.round(point.x), y: Math.round(point.y) });
      setLiveVia(value);
    }, (moved) => {
      if (moved && value) data.onVia(value);
      else setLiveVia(undefined);
    });
  };

  /** Drag an end to another point of its block, or onto another block. */
  const pressEnd = (event: ReactPointerEvent<HTMLDivElement>, end: "from" | "to") => {
    if (event.button !== 0) return;
    event.stopPropagation();
    let state: Reconnect | null = null;
    track(event, toFlow, (point, screen) => {
      const hit = document.elementsFromPoint(screen.x, screen.y).map((element) => element.closest<HTMLElement>(".react-flow__node-shape")).find(Boolean);
      const node = hit?.dataset.id ?? null;
      let port: PortName | null = null;
      const internal = node ? flow.getInternalNode(node) : undefined;
      const box = liveBox(internal);
      const shape = (internal?.data as { shape?: ShapeId } | undefined)?.shape;
      if (box && shape) {
        // On one of the block's points: that point. Anywhere else on the block: the side facing the other end.
        let best = 14 / Math.max(0.2, zoom);
        for (const candidate of PORTS) {
          const at = portPoint(shape, box, candidate);
          const distance = Math.hypot(at.x - point.x, at.y - point.y);
          if (distance < best) {
            best = distance;
            port = candidate;
          }
        }
      }
      state = { end, point, node: box ? node : null, port };
      setReconnect(state);
    }, (moved) => {
      setReconnect(null);
      const final = state as Reconnect | null;
      if (moved && final?.node) data.onReconnect(end, { node: final.node, port: final.port });
    });
  };

  const showPill = Boolean(label) || data.editing;
  const interactive = selected || data.editing;
  const pill = label ? edgeLabelSize(label, data.edge.font, data.edge.wrap) : null;
  const rows = label ? edgeLabelLines(label, data.edge.font, data.edge.wrap) : [];
  const near = (point: Waypoint) => Boolean(pill) && Math.hypot(point.x - route.label.x, point.y - route.label.y) < Math.max(pill!.w, pill!.h) / 2 + 8;

  // Shape handles, in diagram coordinates.
  type Grip = { key: string; at: Waypoint; kind: "bend" | "point" | "add" | "run"; vertical?: boolean; press: (event: ReactPointerEvent<HTMLDivElement>) => void; remove?: () => void };
  const grips: Grip[] = [];
  if (editable && !loop) {
    if (elbow) {
      const points = route.points;
      const zShape = !via.length && !routed && points.length === 4;
      for (let index = 0; index < points.length - 1; index += 1) {
        const a = points[index]!;
        const b = points[index + 1]!;
        if (Math.hypot(b.x - a.x, b.y - a.y) < 24 / Math.max(0.2, zoom)) continue;
        const horizontal = Math.abs(a.y - b.y) < 0.5;
        const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (near(at)) continue;
        grips.push({
          key: `run-${index}`,
          at,
          kind: "run",
          vertical: !horizontal,
          // The middle run of a plain Z keeps its offset as a bend, so it moves with the blocks.
          press: zShape && index === 1 ? pressBend : (event) => pressVia(event, (point) => moveRun(points, index, point)),
        });
      }
    } else if (via.length) {
      const chain = [ends.from, ...via, ends.to];
      via.forEach((point, index) => {
        grips.push({
          key: `point-${index}`,
          at: point,
          kind: "point",
          press: (event) => pressVia(event, (to) => via.map((item, at) => (at === index ? to : item))),
          remove: () => data.onVia(via.filter((_, at) => at !== index)),
        });
      });
      chain.slice(1).forEach((point, index) => {
        const at = { x: (chain[index]!.x + point.x) / 2, y: (chain[index]!.y + point.y) / 2 };
        if (!near(at)) grips.push({ key: `add-${index}`, at, kind: "add", press: (event) => pressVia(event, (to) => [...via.slice(0, index), to, ...via.slice(index)]) });
      });
    } else {
      if (!near(route.handle)) grips.push({ key: "bend", at: route.handle, kind: "bend", press: pressBend });
      if (data.edge.bend && data.edge.curve === "straight") {
        // A bent straight line: dragging halfway along a run makes waypoints, the bend point first.
        const corner = route.handle;
        [[ends.from, corner, 0], [corner, ends.to, 1]].forEach(([a, b, index]) => {
          const p = a as Waypoint;
          const q = b as Waypoint;
          const at = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
          grips.push({ key: `add-${index}`, at, kind: "add", press: (event) => pressVia(event, (to) => (index === 0 ? [to, corner] : [corner, to])) });
        });
      }
    }
  }

  return (
    <>
      <BaseEdge id={id} path={route.d} interactionWidth={18} style={{ stroke: color, strokeWidth: route.width, strokeDasharray: dash, strokeLinecap: "round", strokeLinejoin: "round", fill: "none", opacity: reconnect && !reconnect.node ? 0.35 : 1 }} />
      {reconnect && !reconnect.node ? (
        <path d={`M ${reconnect.end === "from" ? `${ends.to.x} ${ends.to.y}` : `${ends.from.x} ${ends.from.y}`} L ${reconnect.point.x} ${reconnect.point.y}`} stroke="var(--accent)" strokeWidth={1.5} strokeDasharray="4 3" fill="none" />
      ) : null}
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
      {showPill || editable ? (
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
                ...fontCss(data.edge.font, LABEL_SIZE.edge, 600),
              }}
              title={editable ? "Drag to move the label along the line. Double-click to edit it." : undefined}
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
          {grips.map((grip) => (
            <div
              key={grip.key}
              className={`nodrag nopan diagram-grip is-${grip.kind}${grip.vertical ? " is-vertical" : ""}`}
              style={{ transform: `translate(-50%, -50%) translate(${grip.at.x}px, ${grip.at.y}px)`, zIndex: 1501 }}
              title={grip.kind === "point" ? "Drag to move this point. Double-click to remove it." : grip.kind === "add" ? "Drag to add a point here" : grip.kind === "run" ? "Drag to move this part of the line" : "Drag to bend the line"}
              aria-label={grip.kind === "point" ? "Line point" : grip.kind === "add" ? "Add a point" : grip.kind === "run" ? "Move this part of the line" : "Bend the line"}
              onPointerDown={grip.press}
              onDoubleClick={(event) => {
                event.stopPropagation();
                grip.remove?.();
              }}
            />
          ))}
          {editable
            ? (["from", "to"] as const).map((end) => {
                const at = end === "from" ? route.points[0]! : route.points[route.points.length - 1]!;
                return (
                  <div
                    key={end}
                    className={`nodrag nopan diagram-grip is-end${reconnect?.end === end ? " is-dragging" : ""}`}
                    style={{ transform: `translate(-50%, -50%) translate(${reconnect?.end === end ? reconnect.point.x : at.x}px, ${reconnect?.end === end ? reconnect.point.y : at.y}px)`, zIndex: 1502 }}
                    title="Drag to another point or block. Drop inside a block to let it pick its side."
                    aria-label={end === "from" ? "Start of the line" : "End of the line"}
                    onPointerDown={(event) => pressEnd(event, end)}
                  />
                );
              })
            : null}
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
