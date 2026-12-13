import { z } from "zod";

/** CSS pixels. The editor refuses to open below this window size. */
export const MIN_VIEWPORT = { width: 1024, height: 640 } as const;

export const DIAGRAM_VERSION = 1 as const;

export const PORTS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
export type PortName = (typeof PORTS)[number];

export const SHAPE_IDS = [
  "rectangle",
  "rounded",
  "diamond",
  "circle",
  "ellipse",
  "cylinder",
  "server",
  "triangle",
  "parallelogram",
  "document",
  "cloud",
  "actor",
  "hexagon",
  "note",
  "trapezoid",
  "queue",
  "subroutine",
  "browser",
  "delay",
  "start",
  "end",
] as const;
export type ShapeId = (typeof SHAPE_IDS)[number];

/**
 * What kind of diagram the text is (`type architecture`). A diagram with no `type` is a plain block
 * diagram. Graph kinds are blocks and lines laid out by ELK; each only adds conventions on top.
 */
export const GRAPH_KINDS = ["block", "flowchart", "architecture", "current-state", "state"] as const;
/** Kinds with their own fixed geometry: no blocks or lines on a canvas, the whole picture lives in `chart`. */
export const CHART_KINDS = ["sequence", "gantt", "radar", "venn", "sankey"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const DIAGRAM_KINDS = [...GRAPH_KINDS, ...CHART_KINDS] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];

/** True for a kind drawn by its own layout rather than on the block canvas. */
export function isChartKind(kind: string | undefined | null): kind is ChartKind {
  return (CHART_KINDS as readonly string[]).includes(kind ?? "");
}

/** The kind a model is, `block` when it names none. */
export function kindOf(model: { meta: { type?: DiagramKind } }): DiagramKind {
  return model.meta.type ?? "block";
}

/** `focal` draws a block in the accent colour (one or two per diagram); `external` draws it dashed and muted, outside the system. */
export const NODE_ROLES = ["focal", "external"] as const;
export type NodeRole = (typeof NODE_ROLES)[number];

/** One lifeline of a sequence diagram, left to right in the order written. */
export interface SequenceParticipant {
  id: string;
  label: string;
  /** A person, drawn as a figure rather than a box. */
  actor?: boolean;
  role?: NodeRole;
}

export const MESSAGE_KINDS = ["call", "reply", "async"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const FRAME_KINDS = ["alt", "opt", "loop"] as const;
export type FrameKind = (typeof FRAME_KINDS)[number];

/** One step of a sequence, top to bottom in the order written. Frames open, may split with `else`, and end. */
export type SequenceStep =
  | { kind: "message"; from: string; to: string; label: string; style: MessageKind }
  | { kind: "activate" | "deactivate"; who: string }
  | { kind: "frame"; frame: FrameKind; label: string }
  | { kind: "else"; label: string }
  | { kind: "end" };

export interface SequenceChart {
  kind: "sequence";
  participants: SequenceParticipant[];
  steps: SequenceStep[];
}

/** A Gantt task or milestone. Its start is a date or the end of other tasks; its length is days, weeks or an end date. */
export interface GanttTask {
  id: string;
  label: string;
  /** YYYY-MM-DD, or absent when it starts after other tasks or right after the one before. */
  start?: string;
  after?: string[];
  /** How long, as written: `days 10` or `weeks 2`. */
  length?: { count: number; unit: "days" | "weeks" };
  /** The last day, YYYY-MM-DD, counted in. */
  end?: string;
  milestone?: boolean;
  role?: "focal";
  done?: boolean;
}

/** Tasks in the order written; a phase holds the tasks inside its braces, a phase with no label holds tasks outside any. */
export interface GanttChart {
  kind: "gantt";
  today?: string;
  phases: Array<{ label: string | null; tasks: GanttTask[] }>;
}

export interface RadarChart {
  kind: "radar";
  min: number;
  max: number;
  axes: Array<{ id: string; label: string }>;
  /** Values in the order of the axes. */
  series: Array<{ id: string; label: string; values: number[]; role?: "focal" }>;
}

export interface VennChart {
  kind: "venn";
  /** A size makes the circles' areas honest to each other; without one they are drawn the same. */
  sets: Array<{ id: string; label: string; size?: number; role?: "focal" }>;
  overlaps: Array<{ sets: string[]; label: string; role?: "focal" }>;
}

export interface SankeyChart {
  kind: "sankey";
  unit?: string;
  nodes: Array<{ id: string; label: string; role?: "focal" }>;
  flows: Array<{ from: string; to: string; value: number; role?: "focal" }>;
}

export type DiagramChart = SequenceChart | GanttChart | RadarChart | VennChart | SankeyChart;

export const DIRECTIONS = ["down", "up", "left", "right"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** How a connector is drawn. `elbow` is an orthogonal (right-angle) path. */
export const CURVES = ["straight", "curved", "elbow"] as const;
export type Curve = (typeof CURVES)[number];

export const COLORS = [
  "slate",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "indigo",
  "purple",
  "pink",
] as const;
export type PaletteColor = (typeof COLORS)[number];

/**
 * Size and emphasis of a label: a block's, a text box's or a line's. `size` null is the default
 * for that kind of text (13 px in blocks, 12.5 in text boxes, 11 on lines).
 */
export interface TextStyle {
  size: number | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export const PLAIN_TEXT: TextStyle = { size: null, bold: false, italic: false, underline: false };
export const FONT_LIMITS = { min: 8, max: 48 } as const;
/** Line stroke width and arrowhead length, in px. */
export const LINE_WIDTH = { min: 0.5, max: 8, default: 1.5 } as const;
export const ARROW_HEAD = { min: 6, max: 40, default: 10 } as const;

export function textStyle(style: Partial<TextStyle> | null | undefined): TextStyle {
  return { ...PLAIN_TEXT, ...(style ?? {}) };
}

export function isPlainText(style: Partial<TextStyle> | null | undefined): boolean {
  const full = textStyle(style);
  return full.size == null && !full.bold && !full.italic && !full.underline;
}

/** A one-click edit that addresses a diagnostic. Offsets are into the source text. */
export interface DiagnosticFix {
  title: string;
  from: number;
  to: number;
  insert: string;
}

export interface Diagnostic {
  /** 1-based line number in the source text. */
  line: number;
  severity: "error" | "warning" | "info";
  message: string;
  /** 0-based start offset. Underline this range in the editor. */
  from?: number;
  /** 0-based end offset, exclusive. */
  to?: number;
  /** Block, group, or text id this problem is about. */
  target?: string;
  fixes?: DiagnosticFix[];
}

export const ALIGNS = ["left", "center", "right"] as const;
export type Align = (typeof ALIGNS)[number];
export const VALIGNS = ["top", "middle", "bottom"] as const;
export type VAlign = (typeof VALIGNS)[number];
/** How wide a line's label may get before it wraps, in px. */
export const LABEL_WRAP_LIMITS = { min: 40, max: 480, default: 160 } as const;

/** A block. The id is the key in `DiagramModel.nodes`, not a field, so the map can become a Y.Map later. */
export interface DiagramNode {
  label: string;
  shape: ShapeId;
  /** Palette name or a `#rgb` / `#rrggbb` color. Null uses the shape's default colour. */
  color: string | null;
  group: string | null;
  locked: boolean;
  /** Label size and emphasis. Absent is plain. */
  font?: TextStyle;
  /** Where the label sits across the block. Absent is centred. */
  align?: Align;
  /** Where the label sits down the block. Absent is the middle. */
  valign?: VAlign;
  /** Stacking order among blocks and text boxes: higher is drawn over lower. Absent is 0. */
  z?: number;
  /** Accent (`focal`) or outside the system (`external`). Absent is an ordinary block. */
  role?: NodeRole;
  /** A pain point, drawn as a small red tag on the block's corner. */
  flag?: string;
}

export interface DiagramGroup {
  label: string;
  parent: string | null;
  locked: boolean;
}

export interface DiagramEndpoint {
  node: string;
  port: PortName | null;
}

/** A point a line passes through, in canvas px. */
export interface Waypoint {
  x: number;
  y: number;
}

export const LINE_STYLES = ["solid", "dashed", "dotted"] as const;
export type LineStyle = (typeof LINE_STYLES)[number];

export interface DiagramEdge {
  from: DiagramEndpoint;
  to: DiagramEndpoint;
  label: string;
  line: LineStyle;
  arrow: { start: "none" | "arrow"; end: "none" | "arrow" };
  /** Resolved curve. An edge inherits the diagram default unless it names its own. */
  curve: Curve;
  /** Stroke width in px. Absent is LINE_WIDTH.default. */
  width?: number | null;
  /** Arrowhead length in px. Absent is ARROW_HEAD.default. */
  head?: number | null;
  /**
   * How far the line's middle is pulled sideways, in px: perpendicular to a straight or curved
   * line, or the middle run of an elbow. It moves with the blocks. 0 or absent is not bent.
   */
  bend?: number;
  /**
   * Where the label sits along the line, from 0 (the start) to 1 (the end). Absent: the label
   * finds a clear spot near the middle when it is drawn; nothing is written back.
   */
  at?: number;
  /**
   * Points the line passes through, in order, where the person put them: a straight line turns at
   * each, a curve bends through them, an elbow line turns its corners there. They stay where they
   * are when a block moves; `bend` is ignored while there are any.
   */
  via?: Waypoint[];
  /** The line's colour: a palette name or a hex colour. Absent is the diagram's line colour. */
  color?: string | null;
  /** How wide its label may get before it wraps, in px. Absent is LABEL_WRAP_LIMITS.default. */
  wrap?: number;
  font?: TextStyle;
}

/** A floating text box, not a shaped block. */
export interface DiagramText {
  text: string;
  group: string | null;
  locked: boolean;
  font?: TextStyle;
  /** Left (the default), centred or right. */
  align?: Align;
  z?: number;
}

export interface Spacing {
  node: number;
  layer: number;
}

/** Layout's room between blocks in a row (`node`) and between rows (`layer`), and its limits. */
export const SPACING = { node: 32, layer: 40, min: 8, max: 240 } as const;

export interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Versioned diagram document.
 * Nodes, groups, edges, texts, and layout are maps keyed by stable ids.
 */
export interface DiagramModel {
  version: typeof DIAGRAM_VERSION;
  /**
   * `spacing`: room between blocks in a row and between rows, in px, for layout. Absent is the default.
   * `type`: the kind of diagram; absent is a plain block diagram. `footer`: a bar across the bottom of the diagram.
   */
  meta: { title: string; direction: Direction; curve: Curve; spacing?: Spacing; type?: DiagramKind; footer?: string };
  nodes: Record<string, DiagramNode>;
  groups: Record<string, DiagramGroup>;
  edges: Record<string, DiagramEdge>;
  texts: Record<string, DiagramText>;
  layout: Record<string, LayoutBox>;
  /** The picture of a chart kind (`meta.type` in CHART_KINDS); absent for blocks and lines. */
  chart?: DiagramChart;
}

export interface ParseResult {
  model: DiagramModel;
  diagnostics: Diagnostic[];
}

const PortSchema = z.enum(PORTS);
const ShapeSchema = z.enum(SHAPE_IDS);
const TextStyleSchema = z.object({ size: z.number().nullable(), bold: z.boolean(), italic: z.boolean(), underline: z.boolean() });

const SequenceStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("message"), from: z.string(), to: z.string(), label: z.string(), style: z.enum(MESSAGE_KINDS) }),
  z.object({ kind: z.literal("activate"), who: z.string() }),
  z.object({ kind: z.literal("deactivate"), who: z.string() }),
  z.object({ kind: z.literal("frame"), frame: z.enum(FRAME_KINDS), label: z.string() }),
  z.object({ kind: z.literal("else"), label: z.string() }),
  z.object({ kind: z.literal("end") }),
]);

const ChartSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("sequence"),
    participants: z.array(z.object({ id: z.string(), label: z.string(), actor: z.boolean().optional(), role: z.enum(NODE_ROLES).optional() })),
    steps: z.array(SequenceStepSchema),
  }),
  z.object({
    kind: z.literal("gantt"),
    today: z.string().optional(),
    phases: z.array(
      z.object({
        label: z.string().nullable(),
        tasks: z.array(
          z.object({
            id: z.string(),
            label: z.string(),
            start: z.string().optional(),
            after: z.array(z.string()).optional(),
            length: z.object({ count: z.number(), unit: z.enum(["days", "weeks"]) }).optional(),
            end: z.string().optional(),
            milestone: z.boolean().optional(),
            role: z.literal("focal").optional(),
            done: z.boolean().optional(),
          }),
        ),
      }),
    ),
  }),
  z.object({
    kind: z.literal("radar"),
    min: z.number(),
    max: z.number(),
    axes: z.array(z.object({ id: z.string(), label: z.string() })),
    series: z.array(z.object({ id: z.string(), label: z.string(), values: z.array(z.number()), role: z.literal("focal").optional() })),
  }),
  z.object({
    kind: z.literal("venn"),
    sets: z.array(z.object({ id: z.string(), label: z.string(), size: z.number().optional(), role: z.literal("focal").optional() })),
    overlaps: z.array(z.object({ sets: z.array(z.string()), label: z.string(), role: z.literal("focal").optional() })),
  }),
  z.object({
    kind: z.literal("sankey"),
    unit: z.string().optional(),
    nodes: z.array(z.object({ id: z.string(), label: z.string(), role: z.literal("focal").optional() })),
    flows: z.array(z.object({ from: z.string(), to: z.string(), value: z.number(), role: z.literal("focal").optional() })),
  }),
]);

export const diagramModelSchema = z.object({
  version: z.literal(1),
  meta: z.object({
    title: z.string(),
    direction: z.enum(DIRECTIONS),
    curve: z.enum(CURVES).default("straight"),
    spacing: z.object({ node: z.number(), layer: z.number() }).optional(),
    type: z.enum(DIAGRAM_KINDS).optional(),
    footer: z.string().optional(),
  }),
  nodes: z.record(
    z.string(),
    z.object({
      label: z.string(),
      shape: ShapeSchema,
      color: z.string().nullable(),
      group: z.string().nullable(),
      locked: z.boolean(),
      font: TextStyleSchema.optional(),
      align: z.enum(ALIGNS).optional(),
      valign: z.enum(VALIGNS).optional(),
      z: z.number().int().optional(),
      role: z.enum(NODE_ROLES).optional(),
      flag: z.string().optional(),
    }),
  ),
  groups: z.record(
    z.string(),
    z.object({
      label: z.string(),
      parent: z.string().nullable(),
      locked: z.boolean(),
    }),
  ),
  edges: z.record(
    z.string(),
    z.object({
      from: z.object({ node: z.string(), port: PortSchema.nullable() }),
      to: z.object({ node: z.string(), port: PortSchema.nullable() }),
      label: z.string(),
      line: z.enum(LINE_STYLES),
      arrow: z.object({ start: z.enum(["none", "arrow"]), end: z.enum(["none", "arrow"]) }),
      curve: z.enum(CURVES).default("straight"),
      width: z.number().nullable().optional(),
      head: z.number().nullable().optional(),
      bend: z.number().optional(),
      at: z.number().min(0).max(1).optional(),
      via: z.array(z.object({ x: z.number(), y: z.number() })).optional(),
      color: z.string().nullable().optional(),
      wrap: z.number().min(LABEL_WRAP_LIMITS.min).max(LABEL_WRAP_LIMITS.max).optional(),
      font: TextStyleSchema.optional(),
    }),
  ),
  texts: z.record(
    z.string(),
    z.object({
      text: z.string(),
      group: z.string().nullable(),
      locked: z.boolean(),
      font: TextStyleSchema.optional(),
      align: z.enum(ALIGNS).optional(),
      z: z.number().int().optional(),
    }),
  ),
  layout: z.record(
    z.string(),
    z.object({
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
    }),
  ),
  chart: ChartSchema.optional(),
});

export function emptyModel(): DiagramModel {
  return {
    version: 1,
    meta: { title: "", direction: "down", curve: "straight" },
    nodes: {},
    groups: {},
    edges: {},
    texts: {},
    layout: {},
  };
}

export const STARTER_SOURCE = `title Untitled diagram

node start "Start" shape circle
node next "Next step" shape rectangle

edge start > next
`;

export function slugId(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) return "block";
  return /^[0-9]/.test(slug) ? `n${slug}` : slug;
}

export function uniqueId(used: Iterable<string>, base: string): string {
  const taken = new Set(Array.from(used, (id) => id.toLowerCase()));
  const root = slugId(base);
  if (!taken.has(root)) return root;
  let n = 2;
  while (taken.has(`${root}-${n}`)) n += 1;
  return `${root}-${n}`;
}

export function allIds(model: DiagramModel): string[] {
  return [...Object.keys(model.nodes), ...Object.keys(model.groups), ...Object.keys(model.texts)];
}

export function nextEdgeId(model: DiagramModel): string {
  let n = 1;
  while (model.edges[`e${n}`]) n += 1;
  return `e${n}`;
}

/** The first line joining two blocks, in either direction. Two blocks can have several. */
export function edgeBetween(model: DiagramModel, a: string, b: string): string | null {
  for (const [id, edge] of Object.entries(model.edges)) {
    if ((edge.from.node === a && edge.to.node === b) || (edge.from.node === b && edge.to.node === a)) return id;
  }
  return null;
}

/** Case-insensitive id match, then case-insensitive label match. First label win. */
export function lookupId(model: DiagramModel, ref: string): { id: string; ambiguous: boolean } | null {
  const needle = ref.trim().toLowerCase();
  if (!needle) return null;
  for (const id of allIds(model)) {
    if (id.toLowerCase() === needle) return { id, ambiguous: false };
  }
  const labelHits: string[] = [];
  for (const [id, node] of Object.entries(model.nodes)) {
    if (node.label.toLowerCase() === needle) labelHits.push(id);
  }
  for (const [id, text] of Object.entries(model.texts)) {
    if (text.text.toLowerCase() === needle) labelHits.push(id);
  }
  for (const [id, group] of Object.entries(model.groups)) {
    if (group.label.toLowerCase() === needle) labelHits.push(id);
  }
  if (!labelHits.length) return null;
  return { id: labelHits[0]!, ambiguous: labelHits.length > 1 };
}
