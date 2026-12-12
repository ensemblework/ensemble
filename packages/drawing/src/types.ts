// Structural types for the Excalidraw 0.18.1 element subset Ensemble stores. They mirror
// `@excalidraw/excalidraw`'s `element/types.d.ts` without importing the package, so hub-api, tests
// and the ink layer never load Excalidraw.

/**
 * What ink is drawn on (`drawing_documents.target_kind`): a page (TaskPage, task pages included), a project
 * page, a meeting's notes, a diagram, a file, or a whiteboard (its document is the whiteboard).
 */
export const DRAWING_TARGET_KINDS = ["page", "project", "meeting", "diagram", "file", "whiteboard"] as const;
export type TargetKind = (typeof DRAWING_TARGET_KINDS)[number];

/** Element types the store accepts. `embeddable`, `iframe`, `magicframe` and anything else are refused. */
export const ELEMENT_TYPES = ["rectangle", "ellipse", "diamond", "arrow", "line", "freedraw", "text", "image", "frame"] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export type FillStyle = "hachure" | "cross-hatch" | "solid" | "zigzag";
export type StrokeStyle = "solid" | "dashed" | "dotted";
export type TextAlign = "left" | "center" | "right";
export type VerticalAlign = "top" | "middle" | "bottom";
export type Arrowhead =
  | "arrow"
  | "bar"
  | "dot"
  | "circle"
  | "circle_outline"
  | "triangle"
  | "triangle_outline"
  | "diamond"
  | "diamond_outline"
  | "crowfoot_one"
  | "crowfoot_many"
  | "crowfoot_one_or_many";
/** `[x, y]`, relative to the element's `x`, `y`. */
export type Point = readonly [number, number];

/**
 * A mark on typed words in a page: a circle, box, underline, strike-through or highlight. Geometry is
 * relative to the top-left of the union box of the marked words' line boxes when drawn; `w`, `h` are that
 * box's size and `lines` how many lines it spanned. `start` / `end` are character offsets in the block (a
 * hint); `quote` with `prefix` / `suffix` finds the words again when the offsets no longer match (the
 * W3C Web Annotation text-quote method).
 */
export interface TextAnchor {
  kind: "text";
  block: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  start: number;
  end: number;
  lines: number;
  w: number;
  h: number;
}

/**
 * A line inside a block (a list item, a line of a quote or of a toggle's body), found again by its words and
 * the lines beside it: `quote` is the line's words, `prefix` the end of the line before it and `suffix` the
 * start of the line after it ("" when it is the block's first or last line), `start` where the line began in
 * the block's text when it was drawn (a hint), and `dy` how far the line's top was below the block's top then,
 * in the units of the ink's own x and y.
 */
export interface AnchorLine {
  quote: string;
  prefix?: string;
  suffix?: string;
  start: number;
  dy: number;
}

/**
 * Other ink in a page (handwriting in a writing space, margin notes, drawings beside a paragraph): an
 * offset from the block's top-left. `customData.ensemble.w` is the column width when it was drawn, and the
 * ink scales uniformly with the column. With `line`, ink beside one line inside the block follows that line:
 * a host that finds the line measures the ink's y from `line.dy` (scaled with the column) above the line's top
 * instead of from the block's top. x and y stay an offset from the block's top-left, so a client that does not
 * know `line`, or a host that cannot find the line, places the ink where it was drawn in the block.
 */
export interface BlockAnchor {
  kind: "block";
  id: string;
  line?: AnchorLine;
}

/** Ink inside a diagram block: an offset from the node's position; `w`, `h` are its size when attached. */
export interface NodeAnchor {
  kind: "node";
  id: string;
  w: number;
  h: number;
}

export type Anchor = TextAnchor | BlockAnchor | NodeAnchor;

/** Ensemble's own fields, kept in `customData.ensemble`. Every field is optional. */
export interface EnsembleData {
  /** What the element's geometry is relative to. Absent: free ink in the host's coordinates. */
  anchor?: Anchor;
  /**
   * The last absolute position, written when ink is drawn or edited and never on layout. Exports, AI views,
   * and Show (turning lost ink into free ink) use it.
   */
  at?: { x: number; y: number };
  /** For a block anchor: the column width when the ink was drawn. */
  w?: number;
  role?: "highlighter";
  by?: "agent";
  /** The agent change that made the element: Undo of the change deletes the elements carrying its id. */
  change?: string;
  /**
   * What an agent wrote in the person's hand, on the first stroke of each piece of writing (`AGENT_TEXT_MAX`
   * characters at most), so a reading shows it without reading the strokes as the person's handwriting.
   */
  text?: string;
  /** Whiteboard text-ink attachment: the stroke shares an innermost group with exactly one text element. */
  attached?: true;
  /**
   * Set by Ensemble when an agent recoloured or re-widthed ink it did not write: still the writer's hand (read as
   * theirs), but its colour and width are not learned as their pen's.
   */
  restyled?: "agent";
  /**
   * On a request only, never stored: this stroke is a piece the pixel eraser cut from the stored stroke with this id,
   * deleted in the same write. The server then gives the piece that stroke's Ensemble marks (`by`, `change`, `text`,
   * `restyled`) after checking that it lies on its line, in its pen and anchor (hub-api `drawings/store.ts`).
   */
  cutFrom?: string;
}

export interface CustomData {
  ensemble?: EnsembleData;
}

export interface Roundness {
  type: 1 | 2 | 3;
  value?: number;
}

export interface BoundElement {
  id: string;
  type: "arrow" | "text";
}

export interface ElementBase {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: FillStyle;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  roundness: Roundness | null;
  roughness: number;
  opacity: number;
  width: number;
  height: number;
  angle: number;
  seed: number;
  /** Rises by one on every change. The merge keeps the higher version. */
  version: number;
  /** Random integer, new on every change. A version tie goes to the lower nonce. */
  versionNonce: number;
  /** Fractional z-order key (base 62), compared byte by byte. Null only before Excalidraw assigns one. */
  index: string | null;
  isDeleted: boolean;
  groupIds: readonly string[];
  frameId: string | null;
  boundElements: readonly BoundElement[] | null;
  updated: number;
  link: string | null;
  locked: boolean;
  customData?: CustomData;
}

export interface GenericElement extends ElementBase {
  type: "rectangle" | "ellipse" | "diamond";
}

export interface FrameElement extends ElementBase {
  type: "frame";
  name: string | null;
}

export interface TextElement extends ElementBase {
  type: "text";
  fontSize: number;
  fontFamily: number;
  text: string;
  textAlign: TextAlign;
  verticalAlign: VerticalAlign;
  containerId: string | null;
  originalText: string;
  autoResize: boolean;
  lineHeight: number;
}

export interface PointBinding {
  elementId: string;
  focus: number;
  gap: number;
  fixedPoint?: Point | null;
}

export interface FixedSegment {
  start: Point;
  end: Point;
  index: number;
}

export interface LinearElement extends ElementBase {
  type: "line" | "arrow";
  points: readonly Point[];
  lastCommittedPoint: Point | null;
  startBinding: PointBinding | null;
  endBinding: PointBinding | null;
  startArrowhead: Arrowhead | null;
  endArrowhead: Arrowhead | null;
}

export interface ArrowElement extends LinearElement {
  type: "arrow";
  elbowed: boolean;
  fixedSegments?: readonly FixedSegment[] | null;
  startIsSpecial?: boolean | null;
  endIsSpecial?: boolean | null;
}

export interface FreedrawElement extends ElementBase {
  type: "freedraw";
  points: readonly Point[];
  /** Per-point pen pressure in 0..1, the same length as `points`, or empty when `simulatePressure`. */
  pressures: readonly number[];
  simulatePressure: boolean;
  lastCommittedPoint: Point | null;
}

export interface ImageCrop {
  x: number;
  y: number;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
}

export interface ImageElement extends ElementBase {
  type: "image";
  fileId: string | null;
  status: "pending" | "saved" | "error";
  scale: Point;
  crop: ImageCrop | null;
}

/** A live element, as Excalidraw or the ink layer produced it. */
export type DrawingElement = GenericElement | FrameElement | TextElement | LinearElement | ArrowElement | FreedrawElement | ImageElement;

/**
 * What the store keeps of a deleted element. Enough for the merge to stop an older copy from bringing it
 * back; Excalidraw's `restoreElements` fills the rest before the editor sees it.
 */
export interface Tombstone {
  id: string;
  type: ElementType;
  version: number;
  versionNonce: number;
  index: string | null;
  isDeleted: true;
}

/** Anything the store holds for one element id. */
export type StoredElement = DrawingElement | Tombstone;

/** The two fields the merge compares. */
export interface Versioned {
  id: string;
  version: number;
  versionNonce: number;
}

/** Shared settings of a drawing page. The viewport is per person and never stored. */
export interface PageSettings {
  viewBackgroundColor?: string;
  gridSize?: number | null;
}
