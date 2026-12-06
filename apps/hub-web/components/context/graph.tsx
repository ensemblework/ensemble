"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, Crosshair, Ellipsis, ListFilter, ExternalLink, Maximize2, Minimize2, Minus, Plus, RefreshCw, RotateCcw, Scan, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type GraphEdge, type GraphNode } from "@/lib/api";
import { plural } from "@/lib/format";
import { LINK_KINDS, graphItemRef, layoutGraph, linkLabel, matchingNodeIds, partitionGraph, withinHops } from "@/lib/graph-layout";
import {
  directNeighbourIds,
  eligibleLabelIds,
  filterByNodeType,
  fitGraphView,
  footprintFor,
  labelPriority,
  measureLabelBox,
  nodeDegree,
  shapeFor,
  truncateLabel,
  visibleLabelIds,
  type Box,
  type GraphDebug,
  type NodeShape,
} from "@/lib/graph-readability";
import { usePersistentState } from "@/lib/prefs";
import { useFullscreen } from "@/lib/fullscreen";
import { usePeek } from "../shell/peek";
import { RelationGroups, useContextItem, useOpenCard } from "./item-relations";
import type { ContextItemCard } from "@/lib/api";

import { MobileGraph, usePhoneWidth } from "./mobile-graph";
import { useGraphPanelWidth } from "./graph-panel-width";
import type { MockService } from "../desk/context-customize";
import { useModuleOn } from "@/lib/use-module";
import { Held } from "@/components/motion/held";
import { InfoTip, MenuItem, Popover } from "@/components/ui";
import { LoadError } from "@/components/load-error";
import { GraphSkeleton } from "@/components/motion/skeletons";
import { Empty, cx } from "../ui";
import { markdownPlainText } from "@ensemble/shared-types";

const KINDS: Array<{ kind: string; label: string }> = [
  { kind: "people", label: "People" },
  { kind: "project", label: "Projects" },
  { kind: "repo", label: "Repos" },
  { kind: "task", label: "Tasks" },
  { kind: "deliverable", label: "Deliverables" },
  { kind: "skill", label: "Skills" },
  { kind: "note", label: "Meetings" },
  { kind: "page", label: "Pages" },
  { kind: "diagram", label: "Diagrams" },
  { kind: "plot", label: "Plots" },
  { kind: "artifact", label: "Artifacts" },
];

type Pin = { x: number; y: number };
type View = { x: number; y: number; zoom: number };

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

const COMPACT_CAP = 36;
// The camera fit and every manual zoom share this floor, so zooming out never jumps inward.
const MIN_ZOOM = 0.04;
const EMPTY_NODES: GraphNode[] = [];
const EMPTY_EDGES: GraphEdge[] = [];
const EMPTY_MOCKS: MockService[] = [];

/** Highest-degree node, then its neighbours, filled out to `cap`. The rest is "+N more". */
function hubNeighbourhood(nodes: GraphNode[], edges: GraphEdge[], cap: number): { ids: Set<string>; more: number } {
  if (nodes.length <= cap) return { ids: new Set(nodes.map((node) => node.id)), more: 0 };
  const degree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  const known = new Set(nodes.map((node) => node.id));
  for (const edge of edges) {
    if (!known.has(edge.source) || !known.has(edge.target)) continue;
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
    const forward = adj.get(edge.source) ?? [];
    forward.push(edge.target);
    adj.set(edge.source, forward);
    const back = adj.get(edge.target) ?? [];
    back.push(edge.source);
    adj.set(edge.target, back);
  }
  const ranked = [...nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.label.localeCompare(b.label));
  const keep = new Set<string>();
  const queue: string[] = [];
  const seed = ranked[0];
  if (seed) {
    keep.add(seed.id);
    queue.push(seed.id);
  }
  while (queue.length && keep.size < cap) {
    const id = queue.shift();
    if (!id) break;
    const next = [...(adj.get(id) ?? [])].sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0));
    for (const other of next) {
      if (keep.has(other)) continue;
      keep.add(other);
      queue.push(other);
      if (keep.size >= cap) break;
    }
  }
  for (const node of ranked) {
    if (keep.size >= cap) break;
    keep.add(node.id);
  }
  return { ids: keep, more: nodes.length - keep.size };
}

function markerRadius(kind: string, compact: boolean): number {
  if (compact) return 6;
  return kind === "people" || kind === "project" ? 11 : 7;
}

function layout(nodes: GraphNode[], edges: GraphEdge[], pins: Record<string, Pin>, compact = false): Map<string, Pin> {
  const radii = new Map(nodes.map((node) => [node.id, markerRadius(node.kind, compact)]));
  return layoutGraph(nodes, edges, pins, {
    fontSize: compact ? 11 : 12,
    maxLabelChars: compact ? 16 : 22,
    radii,
  });
}

function worldBoxes(nodes: GraphNode[], pos: Map<string, Pin>, compact: boolean): Box[] {
  const fontSize = compact ? 11 : 12;
  const maxChars = compact ? 16 : 22;
  const boxes: Box[] = [];
  for (const node of nodes) {
    const point = pos.get(node.id);
    if (!point) continue;
    const foot = footprintFor(measureLabelBox(node.label, { fontSize, maxChars }), markerRadius(node.kind, compact), 8);
    boxes.push({
      x: point.x - foot.left,
      y: point.y - foot.top,
      width: foot.left + foot.right,
      height: foot.top + foot.bottom,
    });
  }
  return boxes;
}

function fit(nodes: GraphNode[], pos: Map<string, Pin>, width: number, height: number, compact = false): View {
  // Leave the bottom camera controls clear even on a short touch viewport.
  const availableHeight = compact ? height : height - 34;
  return fitGraphView(worldBoxes(nodes, pos, compact), { width, height: availableHeight }, {
    maxZoom: compact ? 1.05 : 1.15,
    minZoom: MIN_ZOOM,
    pad: compact ? 12 : 28,
  });
}

function traceShape(ctx: CanvasRenderingContext2D, shape: NodeShape, x: number, y: number, radius: number) {
  ctx.beginPath();
  if (shape === "square" || shape === "round") {
    const r = shape === "round" ? radius * 0.45 : radius * 0.2;
    ctx.roundRect(x - radius, y - radius, radius * 2, radius * 2, r);
    return;
  }
  if (shape === "diamond") {
    ctx.moveTo(x, y - radius);
    ctx.lineTo(x + radius, y);
    ctx.lineTo(x, y + radius);
    ctx.lineTo(x - radius, y);
    ctx.closePath();
    return;
  }
  if (shape === "triangle") {
    ctx.moveTo(x, y - radius);
    ctx.lineTo(x + radius, y + radius * 0.85);
    ctx.lineTo(x - radius, y + radius * 0.85);
    ctx.closePath();
    return;
  }
  if (shape === "hex") {
    for (let step = 0; step < 6; step += 1) {
      const angle = Math.PI / 6 + (step * Math.PI) / 3;
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      if (step === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    return;
  }
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function publishDebug(value: GraphDebug) {
  if (process.env.NODE_ENV === "production") return;
  window.__ensembleGraphDebug = value;
}

export function GraphTab({ compact = false, contextTabs, mockServices = EMPTY_MOCKS, contextNodes = EMPTY_NODES }: { compact?: boolean; contextTabs?: string[]; mockServices?: MockService[]; contextNodes?: GraphNode[] }) {
  const phone = usePhoneWidth();
  const [phoneCanvas, setPhoneCanvas] = useState(false);
  const showList = phone && !compact && !phoneCanvas;
  const listSwitch = useRef<HTMLButtonElement>(null);
  const canvasSwitch = useRef<HTMLButtonElement>(null);
  const switched = useRef(false);
  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    (showList ? listSwitch : canvasSwitch).current?.focus({ preventScroll: true });
  }, [showList]);
  const diagramsOn = useModuleOn("diagrams");
  const plotsOn = useModuleOn("plots");
  const client = useQueryClient();
  const router = useRouter();
  const peek = usePeek();
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const graph = useQuery({ queryKey: ["graph", includeCompleted], queryFn: () => api.graph(includeCompleted) });
  const [hidden, setHidden] = usePersistentState<string[]>("ensemble.graph.hidden", []);
  const [pins, setPins] = usePersistentState<Record<string, Pin>>("ensemble.graph.pins", {});
  const [focusKind, setFocusKind] = useState<"project" | "people">("project");
  const [focus, setFocus] = useState("");
  const [focusDepth, setFocusDepth] = useState<1 | 2>(2);
  const [query, setQuery] = useState("");
  // Esc is handled below: it clears the highlight before it leaves full screen.
  const { active: fullscreen, enter: enterFullscreen, exit: exitFullscreen, layer: fullscreenLayer } = useFullscreen({ escape: false });
  const searchRef = useRef<HTMLInputElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const detailsOpener = useRef<HTMLElement | null>(null);
  const followingLink = useRef(false);
  const [picked, setPicked] = useState<string[]>([]);

  const [selected, setSelected] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const citedRef = useRef<Set<string>>(new Set());
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const [view, setView] = useState<View>({ x: 20, y: 20, zoom: 1 });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const labelListRef = useRef<HTMLUListElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const hover = useRef<string | null>(null);
  const drag = useRef<{ mode: "node" | "pan"; id?: string; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const live = useRef<Pin | null>(null);
  const moveRaf = useRef(0);
  const pendingMove = useRef<{ x: number; y: number } | null>(null);
  const labelById = useRef(new Map<string, string>());
  const labelHits = useRef(new Map<string, Box>());
  const settledRef = useRef(false);
  const labelPick = useRef<{ key: string; ids: Set<string>; at: number } | null>(null);
  const lastClick = useRef<{ id: string; at: number } | null>(null);
  const [devGraph, setDevGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);

  const apiNodes = graph.data?.nodes ?? EMPTY_NODES;
  const apiEdges = graph.data?.edges ?? EMPTY_EDGES;
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    let liveQuery = true;
    void import("@/lib/graph-fixture").then((mod) => {
      if (!liveQuery) return;
      const query = mod.readGraphDevQuery(window.location.search);
      if (query.scale <= 1 && !query.forceSeed) {
        setDevGraph(null);
        return;
      }
      if (graph.isLoading && !query.forceSeed) return;
      setDevGraph(mod.presentDevGraph(apiNodes, apiEdges, query.scale, query.forceSeed));
    });
    return () => {
      liveQuery = false;
    };
  }, [graph.isLoading, graph.data, apiNodes, apiEdges]);

  const nodes = useMemo(() => {
    const base = (devGraph?.nodes ?? apiNodes).filter(node => !contextTabs || node.kind !== "repo" || contextTabs.includes("Repos"));
    const combined = [...base, ...contextNodes.filter(node => !base.some(row => row.id === node.id)), ...mockServices.map(row => ({ id: `mock:${row.id}`, kind: "mock", label: row.name, sub: row.detail }))];
    return [...new Map(combined.map(node => [node.id, node])).values()];
  }, [devGraph, apiNodes, contextTabs, contextNodes, mockServices]);
  const edges = useMemo(() => {
    const known = new Set(nodes.map((node) => node.id));
    return (devGraph?.edges ?? apiEdges).filter((edge) => known.has(edge.source) && known.has(edge.target));
  }, [devGraph, apiEdges, nodes]);
  const scoped = useMemo(() => {
    const kept = focus ? withinHops(focus, edges, focusDepth) : null;
    return filterByNodeType(nodes, hidden).filter((node) => !kept || kept.has(node.id));
  }, [nodes, edges, hidden, focus, focusDepth]);
  const parts = useMemo(() => partitionGraph(scoped, edges), [scoped, edges]);
  const unlinked = focus || parts.linked.length === 0 ? 0 : parts.isolated.length;
  const linked = useMemo(() => (focus || parts.linked.length === 0 ? scoped : parts.linked), [focus, parts, scoped]);
  const compactPick = useMemo(() => (compact && !focus ? hubNeighbourhood(linked, edges, COMPACT_CAP) : null), [compact, focus, linked, edges]);
  const visible = useMemo(() => (compactPick ? linked.filter((node) => compactPick.ids.has(node.id)) : linked), [linked, compactPick]);
  labelById.current = new Map(visible.map((node) => [node.id, node.label]));
  // Search lights the matching nodes and dims the rest, like a selection does.
  const matches = useMemo(() => matchingNodeIds(visible, query), [visible, query]);
  citedRef.current = matches.size ? matches : new Set(picked);
  const matchesRef = useRef<Set<string> | null>(null);
  matchesRef.current = matches.size ? matches : null;
  const selectedNode = selected ? (visible.find((node) => node.id === selected) ?? null) : null;
  const focusNode = focus ? (nodes.find((node) => node.id === focus) ?? null) : null;
  const moreNodes = compactPick?.more ?? 0;
  const positions = useMemo(() => showList ? new Map<string, Pin>() : layout(visible, edges, pins, compact), [showList, visible, edges, pins, compact]);
  const idsKey = visible.map((node) => node.id).join("\0");

  useEffect(() => {
    if (selected && !visible.some((node) => node.id === selected)) setSelected(null);
  }, [selected, visible]);

  useLayoutEffect(() => {
    if (selected && (followingLink.current || detailsOpener.current === searchRef.current)) detailTitle.current?.focus({ preventScroll: true });
    followingLink.current = false;
  }, [selected]);

  const open = (node: GraphNode) => {
    if (node.kind === "mock") router.push("/context?tab=mocks");
    else if (node.kind.startsWith("context-")) router.push(`/context?tab=${node.kind.slice(8)}`);
    else if (node.kind === "task") peek.open(node.id, "task");
    else if (node.kind === "project") peek.open(node.id, "project");
    else if (node.kind === "people") peek.open(node.id, "person");
    else if ((node.kind === "note" || node.kind === "page") && node.path) router.push(node.path);
    else if (node.kind === "repo") router.push("/context?tab=repos");
    else if (node.kind === "skill") router.push(`/skills?skill=${node.id}`);
    else if (node.kind === "deliverable") peek.open(node.id, "deliverable");
    else if (node.kind === "diagram") router.push(`/diagrams/${node.id}`);
    else if (node.kind === "plot") router.push(`/plots/${node.id}`);
    // An item from a connected app opens at its source in a new tab; one with no source address does nothing.
    else if (node.kind === "artifact" && node.path) window.open(node.path, "_blank", "noopener,noreferrer");
  };

  const draw = () => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const width = wrap.clientWidth;
    const height = wrap.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.max(1, Math.floor(width * dpr));
    const bh = Math.max(1, Math.floor(height * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const styles = getComputedStyle(document.documentElement);
    const ink = styles.getPropertyValue("--ink").trim() || "#f3eee6";
    const muted = styles.getPropertyValue("--muted").trim() || "#b7ae9f";
    const accent = styles.getPropertyValue("--accent").trim() || styles.getPropertyValue("--muted").trim() || "#8a8276";
    const edgeColor = styles.getPropertyValue("--edge").trim() || "rgba(243,238,230,0.35)";
    const font = getComputedStyle(document.body).fontFamily;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const v = viewRef.current;
    const pos = new Map(positions);
    if (drag.current?.mode === "node" && drag.current.id && live.current) pos.set(drag.current.id, live.current);
    const hov = hover.current;
    const focusId = selectedRef.current;
    const related = focusId ? directNeighbourIds(focusId, edges) : hov ? directNeighbourIds(hov, edges) : matchesRef.current;
    const dragging = Boolean(drag.current);
    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.scale(v.zoom, v.zoom);
    for (const edge of edges) {
      const a = pos.get(edge.source);
      const b = pos.get(edge.target);
      if (!a || !b) continue;
      const citedNow = citedRef.current;
      const inFocus = Boolean(related && related.has(edge.source) && related.has(edge.target));
      const lit = inFocus || (citedNow.has(edge.source) && citedNow.has(edge.target));
      const dim = Boolean(related && !inFocus);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const trim = compact ? 8 : 16;
      const ax = a.x + (dx / len) * trim;
      const ay = a.y + (dy / len) * trim;
      const bx = b.x - (dx / len) * trim;
      const by = b.y - (dy / len) * trim;
      const bend = (hash(edge.source + edge.target) % 2 === 0 ? 1 : -1) * 10;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2 + (-dy / len) * bend, (ay + by) / 2 + (dx / len) * bend, bx, by);
      const style = LINK_KINDS[edge.kind];
      const tint = style?.color ? styles.getPropertyValue(style.color).trim() : "";
      ctx.strokeStyle = lit ? accent : tint || edgeColor;
      ctx.globalAlpha = dim ? 0.15 : lit ? 1 : tint ? 0.7 : 0.85;
      ctx.lineWidth = (lit ? 1.8 : 1) / v.zoom;
      ctx.setLineDash(style?.dash ?? []);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const nodeScreen: GraphDebug["nodes"] = [];
    const origin = canvas.getBoundingClientRect();
    for (const node of visible) {
      const p = pos.get(node.id);
      if (!p) continue;
      const lit = !related || related.has(node.id);
      const keyNode = !compact && (node.kind === "people" || node.kind === "project");
      const hot = node.id === hov || node.id === focusId;
      const color = styles.getPropertyValue(`--kind-${node.kind}`).trim() || accent;
      const radius = compact ? (hot ? 7.5 : 5.5) : Math.max(keyNode ? 5 : 3.5, (markerRadius(node.kind, false) + (hot ? 2 : 0)) * v.zoom) / v.zoom;
      const halo = compact ? 20 : radius * 1.8;
      ctx.globalAlpha = lit ? (keyNode ? 0.20 : 0.13) : 0.05;
      ctx.beginPath();
      ctx.arc(p.x, p.y, halo, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = lit ? 1 : 0.22;
      traceShape(ctx, shapeFor(node.kind), p.x, p.y, radius);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = keyNode ? 2.5 : 1.5;
      ctx.strokeStyle = color;
      ctx.stroke();
      if (hot || citedRef.current.has(node.id)) {
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius + 5, 0, Math.PI * 2);
        ctx.strokeStyle = accent;
        ctx.lineWidth = node.id === focusId ? 2.6 : 2;
        ctx.stroke();
      }
      const sx = p.x * v.zoom + v.x;
      const sy = p.y * v.zoom + v.y;
      const screenR = radius * v.zoom;
      nodeScreen.push({
        id: node.id,
        x: origin.left + sx - screenR,
        y: origin.top + sy - screenR,
        width: screenR * 2,
        height: screenR * 2,
      });
    }
    ctx.restore();
    const chip = styles.getPropertyValue(compact ? "--panel" : "--bg").trim() || "#141210";
    const size = compact ? 11 : 13;
    ctx.font = `500 ${size}px ${font}`;
    ctx.textBaseline = "middle";
    const degree = nodeDegree(visible.map((node) => node.id), edges);
    const hoverSet = hov ? directNeighbourIds(hov, edges) : null;
    const focusSet = focusId ? directNeighbourIds(focusId, edges) : null;
    const candidates = visible.map((node) => ({
      id: node.id,
      kind: node.kind,
      degree: degree.get(node.id) ?? 0,
      selected: node.id === focusId,
      hovered: node.id === hov,
      neighbor: Boolean(matchesRef.current?.has(node.id) || (focusSet?.has(node.id) && node.id !== focusId) || (hoverSet?.has(node.id) && node.id !== hov && node.id !== focusId)),
    }));
    const zoomBucket = Math.round(v.zoom * 100);
    let layoutSig = 0;
    for (const node of visible) {
      const point = pos.get(node.id);
      if (!point) continue;
      layoutSig = (Math.imul(layoutSig, 33) + Math.round(point.x) + Math.imul(Math.round(point.y), 17)) | 0;
    }
    const panBucket = `${Math.round(v.x)}:${Math.round(v.y)}`;
    const stableKey = `${width}:${height}|${zoomBucket}|${panBucket}|${focusId ?? ""}|${hov ?? ""}|${query}|${idsKey}`;
    const pickKey = `${stableKey}|${layoutSig}`;
    const now = performance.now();
    const cachedPick = labelPick.current;
    let showIds: Set<string> | null = null;
    if (cachedPick && cachedPick.key === pickKey) showIds = cachedPick.ids;
    else if (cachedPick && now - cachedPick.at < 48 && cachedPick.key.startsWith(`${stableKey}|`)) showIds = cachedPick.ids;
    const limitFor = (id: string) => (id === hov || id === focusId ? 72 : compact ? 16 : 22);
    const chipFor = (node: GraphNode) => {
      const p = pos.get(node.id);
      if (!p) return null;
      const text = truncateLabel(node.label, limitFor(node.id));
      const tw = ctx.measureText(text).width;
      const sx = p.x * v.zoom + v.x;
      const sy = p.y * v.zoom + v.y;
      const box = { x: sx + 14, y: sy - size * 0.72, w: tw + 10, h: size + 6 };
      if (sx < 0 || sx > width || sy < 0 || sy > height) return null;
      if (box.x + box.w > width - 4) box.x = Math.max(4, sx - box.w - 12);
      return { text, box };
    };
    // One lookup per draw: each label below finds its node by id, not by scanning every node.
    const visibleById = new Map(visible.map((row) => [row.id, row]));
    if (!showIds) {
      const eligible = eligibleLabelIds(candidates, v.zoom);
      // An overview of sparsely linked records still needs names at fit zoom.
      const ranked = [...candidates].sort((a, b) => labelPriority(a) - labelPriority(b) || a.id.localeCompare(b.id));
      const overviewLabels = compact ? 0 : Math.max(4, Math.floor(width * height / 20000));
      const allowed = Array.from(new Set([...eligible, ...ranked.slice(0, overviewLabels).map((node) => node.id)]));
      const measured = new Map<string, Box>();
      for (const id of allowed) {
        const node = visibleById.get(id);
        if (!node) continue;
        const chipBox = chipFor(node);
        if (!chipBox) continue;
        if (chipBox.box.x < 2 || chipBox.box.y < 2 || chipBox.box.x + chipBox.box.w > width - 2 || chipBox.box.y + chipBox.box.h > height - 2) continue;
        measured.set(id, { x: chipBox.box.x, y: chipBox.box.y, width: chipBox.box.w, height: chipBox.box.h });
      }
      showIds = visibleLabelIds(allowed, measured, 3);
      labelPick.current = { key: pickKey, ids: showIds, at: now };
    }
    labelHits.current.clear();
    const labelDebug: GraphDebug["labels"] = [];
    const ordered = [...candidates].sort((a, b) => labelPriority(a) - labelPriority(b) || a.id.localeCompare(b.id));
    for (const candidate of ordered) {
      const node = visibleById.get(candidate.id);
      if (!node) continue;
      const chipBox = chipFor(node);
      if (!chipBox) continue;
      const visibleLabel = Boolean(showIds?.has(node.id));
      labelDebug.push({
        id: node.id,
        text: node.label,
        x: origin.left + chipBox.box.x,
        y: origin.top + chipBox.box.y,
        width: chipBox.box.w,
        height: chipBox.box.h,
        visible: visibleLabel,
      });
      if (!visibleLabel) continue;
      labelHits.current.set(node.id, { x: chipBox.box.x, y: chipBox.box.y, width: chipBox.box.w, height: chipBox.box.h });
      const dim = Boolean(related && !related.has(node.id));
      ctx.globalAlpha = dim ? 0.82 : 1;
      ctx.fillStyle = chip;
      ctx.beginPath();
      ctx.roundRect(chipBox.box.x, chipBox.box.y, chipBox.box.w, chipBox.box.h, 5);
      ctx.fill();
      ctx.globalAlpha = dim ? 0.55 : 1;
      ctx.fillStyle = dim ? muted : ink;
      ctx.fillText(chipBox.text, chipBox.box.x + 5, chipBox.box.y + chipBox.box.h / 2);
    }
    publishDebug({ nodes: nodeScreen, labels: labelDebug, settled: settledRef.current && !dragging });
    if (process.env.NODE_ENV !== "production" && labelListRef.current) {
      const shown = labelDebug.filter((label) => label.visible);
      const marker = shown.map((label) => label.id).join("\0");
      if (labelListRef.current.dataset.marker !== marker) {
        labelListRef.current.dataset.marker = marker;
        labelListRef.current.replaceChildren(
          ...shown.map((label) => {
            const item = document.createElement("li");
            item.dataset.graphLabelId = label.id;
            item.textContent = label.text;
            return item;
          }),
        );
      }
    }
    let sample: { x: number; y: number } | null = null;
    let sampleD = Infinity;
    for (const p of pos.values()) {
      const sx = p.x * v.zoom + v.x;
      const sy = p.y * v.zoom + v.y;
      if (sx < 24 || sy < 24 || sx > width - 24 || sy > height - 24) continue;
      const d = (sx - width / 2) ** 2 + (sy - height / 2) ** 2;
      if (d < sampleD) {
        sampleD = d;
        sample = { x: sx, y: sy };
      }
    }
    if (sample) canvas.dataset.sample = `${Math.round(sample.x)},${Math.round(sample.y)}`;
    canvas.dataset.cited = [...citedRef.current].join(",");
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;

  const fitNow = () => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    settledRef.current = true;
    setView(fit(visible, positions, wrap.clientWidth, wrap.clientHeight, compact));
  };
  const fitRef = useRef(fitNow);
  fitRef.current = fitNow;

  const hasCanvas = !showList && !graph.isLoading && nodes.length > 0;
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !positions.size) {
      settledRef.current = true;
      publishDebug({ nodes: [], labels: [], settled: true });
      return;
    }
    settledRef.current = true;
    setView(fit(visible, positions, wrap.clientWidth, wrap.clientHeight, compact));
    // Fit when the visible set changes. Pins keep the camera where the person left it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, fullscreen, compact, hasCanvas]);

  useEffect(() => {
    drawRef.current();
  }, [positions, view, fullscreen, picked, selected, hidden, matches, hasCanvas]);

  useEffect(() => {
    const observer = new MutationObserver(() => drawRef.current());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-color-theme", "style"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    let lastW = wrap.clientWidth;
    let lastH = wrap.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextW = wrap.clientWidth;
      const nextH = wrap.clientHeight;
      if (Math.abs(nextW - lastW) < 8 && Math.abs(nextH - lastH) < 8) {
        drawRef.current();
        return;
      }
      lastW = nextW;
      lastH = nextH;
      fitRef.current();
    });
    observer.observe(wrap);
    if (compact) return () => observer.disconnect();
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const current = viewRef.current;
      const zoom = Math.min(2.2, Math.max(MIN_ZOOM, current.zoom * (event.deltaY < 0 ? 1.08 : 0.92)));
      const wx = (mx - current.x) / current.zoom;
      const wy = (my - current.y) / current.zoom;
      setView({ zoom, x: mx - wx * zoom, y: my - wy * zoom });
    };
    const pinch = { current: null as { dist: number; zoom: number } | null };
    const touchDist = (event: TouchEvent) => {
      const a = event.touches[0];
      const b = event.touches[1];
      if (!a || !b) return 0;
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      drag.current = null;
      live.current = null;
      setTip(null);
      pinch.current = { dist: Math.max(1, touchDist(event)), zoom: viewRef.current.zoom };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || !pinch.current) return;
      event.preventDefault();
      const a = event.touches[0];
      const b = event.touches[1];
      if (!a || !b) return;
      const rect = wrap.getBoundingClientRect();
      const mx = (a.clientX + b.clientX) / 2 - rect.left;
      const my = (a.clientY + b.clientY) / 2 - rect.top;
      const current = viewRef.current;
      const zoom = Math.min(2.2, Math.max(MIN_ZOOM, pinch.current.zoom * (touchDist(event) / pinch.current.dist)));
      const wx = (mx - current.x) / current.zoom;
      const wy = (my - current.y) / current.zoom;
      setView({ zoom, x: mx - wx * zoom, y: my - wy * zoom });
    };
    const onTouchEnd = () => {
      pinch.current = null;
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("touchstart", onTouchStart, { passive: true });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("touchend", onTouchEnd);
    canvas.addEventListener("touchcancel", onTouchEnd);
    return () => {
      observer.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [fullscreen, hasCanvas, compact]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (!fullscreen && target && !target.closest("[data-graph-workspace]")) return;
      if (selectedRef.current) {
        closeDetails();
        return;
      }
      if (fullscreen) exitFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, exitFullscreen]);

  const closeDetails = () => {
    setSelected(null);
    const opener = detailsOpener.current;
    (opener?.isConnected ? opener : canvasRef.current)?.focus({ preventScroll: true });
  };

  const zoomBy = (delta: number) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const cx = wrap.clientWidth / 2;
    const cy = wrap.clientHeight / 2;
    setView((current) => {
      const zoom = Math.min(2.2, Math.max(MIN_ZOOM, current.zoom + delta));
      const scale = zoom / current.zoom;
      return { zoom, x: cx + (current.x - cx) * scale, y: cy + (current.y - cy) * scale };
    });
  };
  const worldAt = (event: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (event.clientX - rect.left - v.x) / v.zoom, y: (event.clientY - rect.top - v.y) / v.zoom };
  };
  const hit = (point: Pin) => {
    let best: string | null = null;
    let bestD = Math.max(compact ? 16 : 22, 10 / viewRef.current.zoom);
    for (const [id, p] of positions) {
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < bestD) {
        best = id;
        bestD = d;
      }
    }
    if (best) return best;
    const { x, y, zoom } = viewRef.current;
    const sx = point.x * zoom + x;
    const sy = point.y * zoom + y;
    for (const [id, box] of labelHits.current) {
      if (sx >= box.x && sx <= box.x + box.width && sy >= box.y && sy <= box.y + box.height) return id;
    }
    return null;
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return;
    const point = worldAt(event);
    const id = hit(point);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    if (id) {
      const p = positions.get(id)!;
      drag.current = { mode: "node", id, x: event.clientX, y: event.clientY, ox: p.x, oy: p.y, moved: false };
      live.current = p;
    } else {
      drag.current = { mode: "pan", x: event.clientX, y: event.clientY, ox: viewRef.current.x, oy: viewRef.current.y, moved: false };
    }
  };
  const flushMove = () => {
    moveRaf.current = 0;
    const point = pendingMove.current;
    const canvas = canvasRef.current;
    if (!point || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const v = viewRef.current;
    const world = { x: (point.x - rect.left - v.x) / v.zoom, y: (point.y - rect.top - v.y) / v.zoom };
    const id = hit(world);
    if (id !== hover.current) {
      hover.current = id;
      canvas.style.cursor = id ? "pointer" : "grab";
      const text = id ? (labelById.current.get(id) ?? "") : "";
      setTip(text ? { x: point.x - rect.left + 14, y: point.y - rect.top + 18, text } : null);
      drawRef.current();
    }
    const current = drag.current;
    if (!current) return;
    const dx = point.x - current.x;
    const dy = point.y - current.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) current.moved = true;
    if (current.mode === "pan") {
      setView({ ...viewRef.current, x: current.ox + dx, y: current.oy + dy });
    } else if (current.id) {
      live.current = { x: current.ox + dx / viewRef.current.zoom, y: current.oy + dy / viewRef.current.zoom };
      drawRef.current();
    }
  };
  const flushRef = useRef(flushMove);
  flushRef.current = flushMove;
  const onPointerMove = (event: React.PointerEvent) => {
    pendingMove.current = { x: event.clientX, y: event.clientY };
    if (moveRaf.current) return;
    moveRaf.current = requestAnimationFrame(() => flushRef.current());
  };
  const onCanvasKey = (event: React.KeyboardEvent) => {
    const v = viewRef.current;
    if (event.key === "ArrowLeft") setView({ ...v, x: v.x + 48 });
    else if (event.key === "ArrowRight") setView({ ...v, x: v.x - 48 });
    else if (event.key === "ArrowUp") setView({ ...v, y: v.y + 48 });
    else if (event.key === "ArrowDown") setView({ ...v, y: v.y - 48 });
    else if (event.key === "+" || event.key === "=") zoomBy(0.1);
    else if (event.key === "-" || event.key === "_") zoomBy(-0.1);
    else if (event.key === "Home") fitNow();
    else return;
    event.preventDefault();
  };
  const onPointerUp = (event: React.PointerEvent) => {
    if (!event.isPrimary) return;
    if (moveRaf.current) {
      cancelAnimationFrame(moveRaf.current);
      pendingMove.current = { x: event.clientX, y: event.clientY };
      flushMove();
    }
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    if (current.mode === "node" && current.id) {
      if (current.moved && live.current) setPins({ ...pins, [current.id]: live.current });
      else if (event.shiftKey) {
        const id = current.id;
        setPicked((rows) => (rows.includes(id) ? rows.filter((row) => row !== id) : [...rows, id]));
      } else {
        const node = visible.find((row) => row.id === current.id);
        const now = performance.now();
        if (node && lastClick.current && lastClick.current.id === node.id && now - lastClick.current.at < 350) {
          lastClick.current = null;
          open(node);
        } else if (node) {
          detailsOpener.current = canvasRef.current;
          setSelected(node.id);
          lastClick.current = { id: node.id, at: now };
        }
      }
    } else if (!current.moved) {
      setSelected(null);
    }
    settledRef.current = true;
    live.current = null;
    drawRef.current();
  };

  const kinds = KINDS.filter(({ kind }) => (kind !== "diagram" || diagramsOn) && (kind !== "plot" || plotsOn) && (kind !== "repo" || !contextTabs || contextTabs.includes("Repos")));
  for (const node of nodes) {
    if ((node.kind === "mock" || node.kind.startsWith("context-")) && !kinds.some(({ kind }) => kind === node.kind)) {
      kinds.push({ kind: node.kind, label: node.kind === "mock" ? "Mocks" : node.sub || node.kind.slice(8) });
    }
  }
  const filteredKinds = kinds.filter(({ kind }) => hidden.includes(kind)).length;
  const focusOptions = nodes.filter((node) => node.kind === focusKind);
  const linkCount = edges.filter((edge) => positions.has(edge.source) && positions.has(edge.target)).length;

  const loadError = graph.isError && !graph.data && !devGraph
    ? <LoadError error={graph.error} onRetry={() => void graph.refetch()} retrying={graph.isFetching} what="your graph" />
    : null;
  const togglePhoneView = () => {
    switched.current = true;
    if (fullscreen) exitFullscreen();
    setPhoneCanvas(showList);
    setTip(null);
  };

  return (
    <div ref={fullscreenLayer} data-graph-workspace={!compact || undefined} data-window-layer={fullscreen ? "" : undefined} className={cx("flex h-full min-h-0 min-w-0 flex-col", fullscreen && "fixed inset-0 z-[60] bg-bg")}>
      {phone && !compact && (
        <div hidden={!showList} className="h-full min-h-0 overflow-y-auto overscroll-contain">
          <Held pending={graph.isLoading} fallback={<GraphSkeleton tall={false} />}>
            {loadError ?? <MobileGraph nodes={nodes} edges={edges} onOpen={open}
              viewSwitch={<button type="button" ref={listSwitch} className="graph-switch" onClick={togglePhoneView}>Show graph</button>} />}
          </Held>
        </div>
      )}
      {!showList && <>
      {compact ? (
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {kinds.slice(0, 4).map((column) => (
              <span key={column.kind} className="kind-dot" data-shape={shapeFor(column.kind)} title={column.label} style={{ ["--kind" as string]: `var(--kind-${column.kind})` }} />
            ))}
            <span className="truncate text-[11.5px] text-muted" data-graph-more={moreNodes}>
              {plural(visible.length, "node")}
              {moreNodes > 0 ? ` · +${moreNodes} more` : ""}
            </span>
          </div>
          <Link href="/context?tab=graph" className="shrink-0 text-[12px] font-medium text-accent hover:underline">
            Open graph
          </Link>
        </div>
      ) : null}
      {!compact && (
        <div className="graph-toolbar" role="group" aria-label="Graph controls">
          <div className={phone ? "graph-phone-search" : "contents"}>
          <div className="graph-search compound-field" data-graph-search>
            <Search size={15} aria-hidden />
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  const first = visible.find((node) => matches.has(node.id));
                  if (first) {
                    detailsOpener.current = event.currentTarget;
                    setSelected(first.id);
                    detailTitle.current?.focus({ preventScroll: true });
                  }
                } else if (event.key === "Escape" && query) {
                  event.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder="Find in graph" aria-label="Find in graph"
              className="w-full min-w-0 bg-transparent text-[13px]"
            />
            {query && <>
              <span className="text-[12px] tabular-nums" role="status">{matches.size}<span className="sr-only"> matches</span></span>
              <button type="button" className="icon-btn" aria-label="Clear graph search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X size={13} /></button>
            </>}
          </div>
          {phone && <button type="button" ref={canvasSwitch} className="graph-switch" onClick={togglePhoneView}>Show list</button>}
          </div>
          <Popover width={232} maxHeight={460} trigger={(expanded, toggle) => (
            <button type="button" className="graph-tool" aria-expanded={expanded} onClick={toggle} data-active={filteredKinds > 0 || undefined}>
              <ListFilter size={15} aria-hidden /> Filters {filteredKinds > 0 && <span className="tabular-nums">({filteredKinds})</span>}
              <ChevronDown size={12} aria-hidden />
            </button>
          )}>
            {() => <div role="group" aria-label="Node types">
              <div className="flex items-center justify-between gap-2 px-2 py-1.5">
                <span className="text-[13px] font-semibold">Node types</span>
                <button type="button" disabled={!filteredKinds} onClick={() => setHidden([])} className="text-[12px] text-accent disabled:text-muted">Show all</button>
              </div>
              {kinds.map(({ kind, label }) => {
                const shown = !hidden.includes(kind);
                return (
                  <button type="button" key={kind} aria-pressed={shown} className="graph-filter-row"
                    onClick={() => setHidden((previous) => previous.includes(kind) ? previous.filter((value) => value !== kind) : [...previous, kind])}>
                    <span className="kind-dot" aria-hidden data-shape={shapeFor(kind)} style={{ ["--kind" as string]: `var(--kind-${kind}, var(--accent))` }} />
                    {label}{shown && <Check size={14} className="ml-auto" aria-hidden />}
                  </button>
                );
              })}
            </div>}
          </Popover>
          <Popover width={248} align="left" trigger={(expanded, toggle) => (
            <button type="button" className="graph-tool" aria-expanded={expanded} onClick={toggle}>
              <Ellipsis size={16} aria-hidden /> Options
            </button>
          )}>
            {(close) => <div role="group" aria-label="Graph options" data-graph-tools>
              <div className="space-y-2 border-b border-line p-2">
                <label className="flex items-center justify-between gap-2 text-[13px] font-medium">
                  Focus on
                  <select value={focusKind} aria-label="Focus kind" className="field max-w-[65%] py-1"
                    onChange={(event) => { setFocusKind(event.target.value as "project" | "people"); setFocus(""); }}>
                    <option value="project">Projects</option><option value="people">People</option>
                  </select>
                </label>
                <select value={focus} aria-label="Focus" className="field w-full"
                  onChange={(event) => { setFocus(event.target.value); close(); }}>
                  <option value="">Whole graph</option>
                  {focusNode && focusNode.kind !== focusKind && <option value={focusNode.id}>{focusNode.label}</option>}
                  {focusOptions.map((node) => <option key={node.id} value={node.id}>{node.label}</option>)}
                </select>
                <label className="flex min-h-8 items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={includeCompleted} onChange={(event) => setIncludeCompleted(event.target.checked)} />
                  All completed
                </label>
              </div>
              <MenuItem onClick={() => {
                setPins({});
                const wrap = wrapRef.current;
                if (wrap) setView(fit(visible, layout(visible, edges, {}, compact), wrap.clientWidth, wrap.clientHeight, compact));
                close();
              }}><RotateCcw size={14} aria-hidden /> Reset layout</MenuItem>
              <MenuItem onClick={() => { void client.invalidateQueries({ queryKey: ["graph"] }); close(); }}><RefreshCw size={14} aria-hidden /> Refresh graph</MenuItem>
            </div>}
          </Popover>
          {focusNode && (
            <div className="graph-focus" data-graph-focus={focusNode.id}>
              <Crosshair size={14} aria-hidden />
              <span className="min-w-0 truncate" title={focusNode.label}>{focusNode.label}</span>
              <select value={focusDepth} onChange={(event) => setFocusDepth(Number(event.target.value) as 1 | 2)} className="shrink-0 bg-transparent" aria-label="How far from the focus">
                <option value={1}>1 hop</option><option value={2}>2 hops</option>
              </select>
              <button type="button" className="icon-btn" aria-label="Show the whole graph" onClick={() => setFocus("")}><X size={13} /></button>
            </div>
          )}
          <span className="graph-count-full" data-graph-unlinked={unlinked} aria-busy={graph.isLoading}>
            {!graph.isLoading && !loadError && <>{plural(visible.length, "node")} · {plural(linkCount, "link")}{unlinked > 0 && ` · ${unlinked} unlinked hidden`}</>}
          </span>
        </div>
      )}
      <Held pending={graph.isLoading} fallback={<GraphSkeleton tall={false} />}>
        {loadError ?? (nodes.length === 0 ? (
          <div className="m-auto p-4"><Empty>The graph fills in as you add people, projects, tasks, and artifacts, or as sources sync.</Empty></div>
        ) : (
        <div className="graph-body relative flex min-h-0 min-w-0 flex-1">
        <div ref={wrapRef} className={cx("graph-stage relative min-h-0 min-w-0 flex-1 overflow-hidden", compact && "min-h-[96px] rounded-xl")}>
          <canvas
            ref={canvasRef}
            tabIndex={0}
            aria-label="Context graph"
            className="absolute inset-0 h-full w-full cursor-grab touch-none"
            onPointerCancel={() => { drag.current = null; live.current = null; drawRef.current(); }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onKeyDown={onCanvasKey}
            onPointerUp={onPointerUp}
            onPointerLeave={() => {
              hover.current = null;
              setTip(null);
              drawRef.current();
            }}
          />
          {visible.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-muted">
              Nothing in this view.
              <button type="button" className="btn pointer-events-auto ml-2" onClick={() => { setHidden([]); setFocus(""); }}>Show all nodes</button>
            </div>
          ) : null}
          {tip && !drag.current ? (
            <div
              role="tooltip"
              className="pointer-events-none absolute z-10 max-w-[280px] rounded-md border border-line bg-bg px-2 py-1 text-[12px] leading-snug text-ink shadow-md"
              style={{ left: `clamp(4px, ${tip.x}px, 100% - min(280px, 85%))`, top: `min(${tip.y}px, 100% - 44px)` }}
            >
              {tip.text}
            </div>
          ) : null}
          {!compact && (
            <div className="graph-camera" role="group" aria-label="Graph camera">
              <div className="graph-zoom">
                <button type="button" className="icon-btn" aria-label="Zoom out" title="Zoom out" disabled={view.zoom <= MIN_ZOOM} onClick={() => zoomBy(-0.1)}><Minus size={15} /></button>
                <span className="graph-scale">{Math.round(view.zoom * 100)}%</span>
                <button type="button" className="icon-btn" aria-label="Zoom in" title="Zoom in" disabled={view.zoom >= 2.2} onClick={() => zoomBy(0.1)}><Plus size={15} /></button>
              </div>
              <button type="button" className="icon-btn" aria-label="Fit graph" title="Fit graph (Home)" onClick={fitNow}><Scan size={15} /></button>
              <button type="button" className="icon-btn" aria-label={fullscreen ? "Exit full screen" : "Full screen"} title={fullscreen ? "Exit full screen" : "Full screen"}
                onClick={(event) => fullscreen ? exitFullscreen() : enterFullscreen(event.currentTarget)}>
                {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <InfoTip label="Graph controls" text="Click a node for its links. Double-click to open it. Drag to pan or move a node. Scroll or pinch to zoom. Use the arrow keys to pan, + or − to zoom, and Home to fit. Dashed links are mentions. Dashed links in the People colour show work you are waiting on." />
            </div>
          )}
          <ul className="graph-node-list sr-only" aria-label="Open a graph record">
            {visible.map((node) => (
              <li key={node.id}>
                <button
                  type="button"
                  data-graph-node-id={node.id}
                  onFocus={() => {
                    hover.current = node.id;
                    drawRef.current();
                  }}
                  onBlur={() => { hover.current = null; drawRef.current(); }}
                  onClick={() => open(node)}
                >
                  {node.label}, {node.kind}
                </button>
              </li>
            ))}
          </ul>
          {process.env.NODE_ENV !== "production" ? <ul ref={labelListRef} className="sr-only" data-graph-labels /> : null}
        </div>
          {!compact && selectedNode ? (
            <GraphSidePanel
              key={selectedNode.id}
              node={selectedNode}
              edges={edges}
              labelOf={(id) => nodes.find((row) => row.id === id)?.label ?? null}
              focused={focus === selectedNode.id}
              titleRef={detailTitle}
              onClose={closeDetails}
              onOpen={() => open(selectedNode)}
              onFocus={() => {
                if (selectedNode.kind === "project" || selectedNode.kind === "people") setFocusKind(selectedNode.kind);
                setFocus(selectedNode.id);
              }}
              onPick={(id) => {
                if (labelById.current.has(id)) {
                  followingLink.current = true;
                  setSelected(id);
                } else {
                  const linkedNode = nodes.find((row) => row.id === id);
                  if (linkedNode) open(linkedNode);
                }
              }}
              isVisible={(id) => labelById.current.has(id)}
            />
          ) : null}
        </div>
      ))}
      </Held>
      </>}
    </div>
  );
}

/** The selected node and everything that links to it: walk the graph from here, focus on it, or open it. */
export function GraphSidePanel({
  node,
  edges,
  labelOf,
  focused,
  titleRef,
  onClose,
  onOpen,
  onFocus,
  onPick,
  isVisible,
}: {
  node: GraphNode;
  edges: GraphEdge[];
  labelOf: (id: string) => string | null;
  focused: boolean;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  onOpen: () => void;
  onFocus: () => void;
  onPick: (id: string) => void;
  isVisible: (id: string) => boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
  const titleId = useId();
  const size = useGraphPanelWidth(panel);
  const ref = graphItemRef(node);
  const item = useContextItem(ref);
  const openCard = useOpenCard();
  // A linked record on the graph is selected in place, so the panel walks the graph; anything else opens.
  const pick = (card: ContextItemCard) => (isVisible(card.id) ? onPick(card.id) : openCard(card));
  const groups = useMemo(() => {
    const result = new Map<string, { label: string; links: Array<{ id: string; label: string; detail?: string }> }>();
    for (const edge of edges) {
      const other = edge.source === node.id ? edge.target : edge.target === node.id ? edge.source : null;
      if (!other) continue;
      const group = result.get(edge.kind) ?? { label: linkLabel({ kind: edge.kind }), links: [] };
      if (!group.links.some((link) => link.id === other && link.detail === edge.label)) {
        group.links.push({ id: other, label: labelOf(other) || "Untitled", detail: edge.label });
      }
      result.set(edge.kind, group);
    }
    return [...result.entries()];
  }, [edges, node.id, labelOf]);
  const summary = markdownPlainText(item.data?.item.summary ?? "") || node.sub;
  return (
    <aside ref={panel} id={panelId} style={size.style} className="graph-details flex min-h-0 min-w-0 flex-col border-l border-line bg-panel" aria-label={`${node.label}: what links to it`} data-graph-panel={node.id} data-resizing={size.active || undefined}>
      {size.enabled && <div {...size.handleProps} aria-controls={panelId} className="graph-details-resize" data-active={size.active || undefined} />}
      <header className="graph-details-header">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <span className="kind-dot mt-1.5 shrink-0" aria-hidden data-shape={shapeFor(node.kind)} style={{ ["--kind" as string]: `var(--kind-${node.kind})` }} />
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className="graph-details-title" title={node.label}>{node.label}</h2>
        </div>
        {size.enabled && <Popover align="right" width={208} trigger={(expanded, toggle) => (
          <button type="button" className="icon-btn graph-details-width" aria-label="Record panel width" aria-expanded={expanded} onClick={toggle}><Ellipsis size={16} aria-hidden /></button>
        )}>
          {() => <div role="group" aria-label="Record panel width">
            <MenuItem onClick={size.narrower} disabled={size.width <= size.bounds.min}><Minus size={14} aria-hidden /> Narrower panel</MenuItem>
            <MenuItem onClick={size.wider} disabled={size.width >= size.bounds.max}><Plus size={14} aria-hidden /> Wider panel</MenuItem>
            <MenuItem onClick={size.reset}><RotateCcw size={14} aria-hidden /> Reset panel width</MenuItem>
          </div>}
        </Popover>}
        <button type="button" className="icon-btn graph-details-close" aria-label="Close record panel" onClick={onClose}><X size={16} aria-hidden /></button>
      </header>
      <div className="graph-details-actions" role="group" aria-label="Selected record actions">
        <button type="button" className="btn graph-record-open" onClick={onOpen}><ExternalLink size={14} aria-hidden /> Open</button>
        <button type="button" className="btn" onClick={onFocus} disabled={focused} aria-pressed={focused}>
          <Crosshair size={14} aria-hidden /> {focused ? "Focused" : "Focus here"}
        </button>
      </div>
      <div className="graph-details-content min-h-0 flex-1 overflow-y-auto overscroll-contain" tabIndex={0} role="region" aria-label="Linked records">
        {summary && <p className="graph-details-summary" title={summary}>{summary}</p>}
        <div className="graph-related-heading">
          <h3>Linked records</h3>
          <InfoTip label="About linked record navigation" text="Records on this graph show their connections here. Other records open in their own view." />
        </div>
        <nav className="graph-related" aria-label={`Records linked to ${node.label}`}>
        {ref && item.data ? (
          <RelationGroups data={item.data} onOpen={pick} />
        ) : ref && item.isPending ? (
          <p className="linked-empty" role="status">Loading what links here…</p>
        ) : groups.length ? (
          <div className="flex flex-col gap-4">
            {groups.map(([kind, group]) => <section key={kind} aria-label={group.label}>
              <h3 className="graph-relation-heading">{group.label}<span className="linked-count">{group.links.length}</span></h3>
              <ul className="linked-rows">
                {group.links.map((link, index) => <li key={`${link.id}:${index}`} className="linked-row">
                  <button type="button" className="linked-main" onClick={() => onPick(link.id)} aria-label={`${link.label}. ${isVisible(link.id) ? "Show linked records" : "Open record"}`}>
                    <span className="min-w-0 flex-1">
                      <span className="linked-title block">{link.label}</span>
                      {link.detail && <span className="graph-link-detail">{link.detail}</span>}
                    </span>
                    {isVisible(link.id) ? <ChevronRight size={14} aria-hidden /> : <ExternalLink size={14} aria-hidden />}
                  </button>
                </li>)}
              </ul>
            </section>)}
          </div>
        ) : (
          <p className="linked-empty">Nothing links to this yet.</p>
        )}
        </nav>
      </div>
    </aside>
  );
}
