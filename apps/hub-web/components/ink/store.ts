import { type AnchorFrame, type Placement, type StrokePlace, anchorElement, framesOf, freeElement, isTombstone, pointsBounds, strokeShape } from "@ensemble/drawing";
import {
  type Bounds,
  type FreedrawElement,
  type InkAnchor,
  type InkElement,
  type Point,
  bump,
  ensembleData,
  incomingWins,
  isFreedraw,
  isHighlighter,
  ordered,
} from "./element";
import { framePoints, framePolylines, frameBounds, placeStroke, rescaleStroke, samePlace } from "./geometry";
import { type BarPlace, DEFAULT_BAR } from "./bar";
import { InkHistory, type InkChange, changeOf, same } from "./history";
import { type InkMode, PenSense, penRemembered, rememberPen } from "./input";
import { DEFAULT_ERASER_SIZE, DEFAULT_STYLES, type DrawingTool, type EraseMode, type EraserSize, type InkScheme, type InkTool, type ToolStyle, isEraserSize } from "./theme";

/** `source`: the change is a step undone or redone (absent for the person's own drawing, erasing and moving). */
export type InkChangeMeta = { input: "pen" | "pointer"; source?: "undo" | "redo" };

/** Where a frame's changes are sent: its host's `onChange`, or the outlet its sync registered (`connect`). */
export type InkSend = (changed: InkElement[], meta: InkChangeMeta) => void;

/**
 * What `undoOne` and `redoOne` did: true, a step was applied; false, the step changed nothing now and is forgotten;
 * `"refused"`, the step touches a frame whose changes can go nowhere (no Frame mounted, no outlet), so nothing was
 * applied and the step stays where it was.
 */
export type InkStepResult = boolean | "refused";

/** A finished (or moved) stroke as the host's `anchorFor` sees it, in frame units. */
export type InkStrokeShape = {
  /** Box of the centre line. */
  bounds: Bounds;
  /** The centre line. */
  points: readonly Point[];
  highlighter: boolean;
  /** Its shape alone (`strokeShape`): a loop, an underline-like line, or other ink such as writing. */
  shape: "loop" | "line" | "other";
  /** A mark drawn once per line of its words (`Placement.copies`): the centre line of each further copy. */
  copies?: ReadonlyArray<readonly Point[]>;
  /** The strokes anchored in this same step (this one, or every stroke a move carries): not yet where they are going. */
  moving?: readonly string[];
};

/** A placement moved by an offset, every copy with it. */
function shiftPlace<T extends StrokePlace>(place: T, dx: number, dy: number): T {
  return { ...place, x: place.x + dx, y: place.y + dy, ...(place.copies ? { copies: place.copies.map((copy) => ({ ...copy, x: copy.x + dx, y: copy.y + dy })) } : {}) };
}

/**
 * What `frameFor` answers: where the anchor is now (`AnchorFrame` from `@ensemble/drawing`: a block's
 * top-left and the column width, a node's box, or the box a mark's words are in); `"hidden"` when it exists
 * but is out of sight (inside a closed toggle), so its ink is neither drawn nor lost; or null when it is
 * gone, so the ink is lost.
 */
/** Where an anchor is now: one frame, one per line for a mark whose words now wrap otherwise, hidden, or gone. */
export type InkAnchorFrame = AnchorFrame | readonly AnchorFrame[] | "hidden" | null;

function sameBox(a: AnchorFrame, b: AnchorFrame): boolean {
  // `line`: a block's line moves inside it (an item added above) while the block's own box stays.
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.line === b.line;
}

function sameFrame(a: InkAnchorFrame | undefined, b: InkAnchorFrame): boolean {
  if (a === undefined) return false;
  if (!a || !b || a === "hidden" || b === "hidden") return a === b;
  // One frame each, as nearly every stroke has: no lists made to compare them.
  if (!Array.isArray(a) && !Array.isArray(b)) return sameBox(a as AnchorFrame, b as AnchorFrame);
  const listA = framesOf(a);
  const listB = framesOf(b);
  return listA.length === listB.length && listA.every((frame, index) => sameBox(frame, listB[index]!));
}

/** What a mounted `InkLayer.Frame` tells the store. Built by the frame from its props and DOM. */
export type InkFrameHost = {
  /** The client box where this frame takes ink: a page's own box, or the area around an unbounded frame. */
  hitArea(): DOMRect | null;
  toFrame(clientX: number, clientY: number): Point;
  /**
   * Frame units per screen pixel at a client point, when the pen's width is chosen on screen (`screenWidth`):
   * a stroke's width is multiplied by it at pen-down. Absent: the width is in frame units, as on a page.
   */
  widthScale?(clientX: number, clientY: number): number;
  anchorFor?(stroke: InkStrokeShape): InkAnchor | null;
  frameFor?(anchor: InkAnchor, element: FreedrawElement): InkAnchorFrame;
  onChange?(changed: InkElement[], meta: InkChangeMeta): void;
  scheme(): InkScheme;
  livePath(): SVGPathElement | null;
  guidePath(): SVGPathElement | null;
  /** Where the eraser draws what is left of the strokes it cuts while it moves (parts mode), on the live layer. */
  cutGroup?(): SVGGElement | null;
  selectionBox(): SVGGraphicsElement | null;
};

export type FrameSnapshot = {
  ordered: readonly InkElement[];
  hidden: ReadonlySet<string>;
  layout: number;
  selected: ReadonlySet<string> | null;
  drag: Point | null;
};

export type InkSelection = { frameId: string; ids: readonly string[] };

export type InkUiState = {
  mode: InkMode;
  tool: InkTool;
  /** The pen or highlighter last in hand: the eraser and lasso go back to it. */
  drawingTool: DrawingTool;
  /** The tool picked before this one: tapping the tool in hand again goes back to it (a quick pen and eraser switch). */
  previousTool: InkTool | null;
  /** Where the tool row sits and whether it is minimised (`bar.ts`), as the row read it for its context. */
  bar: BarPlace;
  /** The eraser's way, remembered on this device: whole strokes (default), or the parts of strokes under it. */
  eraseMode: EraseMode;
  /** The eraser's size, remembered on this device: how far it reaches on screen (`ERASER_SIZES`). */
  eraserSize: EraserSize;
  /** A tool the pen's own buttons hold for now (its eraser end, its barrel button held); `tool` stays as picked. */
  heldTool: InkTool | null;
  styles: Readonly<Record<DrawingTool, ToolStyle>>;
  penSeen: boolean;
  fingerDraws: boolean;
  /** The host's content takes typed text a pen could write into (a page): the tool row offers `pencilTypes`. */
  pencilText: boolean;
  /**
   * "Pencil types text here", this device's choice (off by default): where the host has text (`pencilText`), a pen
   * in `pen` mode is left to the system's handwriting (iPadOS Scribble) instead of drawing.
   */
  pencilTypes: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** How many steps Undo can take back: a host that shares ⌘Z with its own history counts the ones made since. */
  undoDepth: number;
  selection: InkSelection | null;
  /** The frame last drawn, erased, or selected on: the tool row shows its swatches in this frame's scheme. */
  activeFrame: string | null;
  /** How many frames are on screen. It changes when one mounts or unmounts, so the tool row's scheme follows. */
  frameCount: number;
};

type FrameRecord = {
  host: InkFrameHost | null;
  elements: Map<string, InkElement>;
  ordered: InkElement[];
  hidden: ReadonlySet<string>;
  layout: number;
  snapshot: FrameSnapshot;
  listeners: Set<() => void>;
};

const EMPTY: ReadonlySet<string> = new Set();
const STYLES_KEY = "ensemble.ink.styles";
const PENCIL_TYPES_KEY = "ensemble.ink.pencilTypes";
const ERASE_MODE_KEY = "ensemble.ink.eraseMode";
const ERASER_SIZE_KEY = "ensemble.ink.eraserSize";

function loadEraserSize(): EraserSize {
  try {
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem(ERASER_SIZE_KEY) : null;
    return isEraserSize(stored) ? stored : DEFAULT_ERASER_SIZE;
  } catch {
    return DEFAULT_ERASER_SIZE;
  }
}

function loadEraseMode(): EraseMode {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(ERASE_MODE_KEY) === "parts" ? "parts" : "stroke";
  } catch {
    return "stroke";
  }
}

function loadPencilTypes(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(PENCIL_TYPES_KEY) === "1";
  } catch {
    return false;
  }
}

function loadStyles(): Record<DrawingTool, ToolStyle> {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STYLES_KEY) : null;
    if (!raw) return { ...DEFAULT_STYLES };
    const parsed = JSON.parse(raw) as Partial<Record<DrawingTool, Partial<ToolStyle>>>;
    const pick = (tool: DrawingTool): ToolStyle => {
      const style = parsed[tool];
      const color = typeof style?.color === "string" && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : DEFAULT_STYLES[tool].color;
      const width = typeof style?.width === "number" && style.width > 0 && style.width <= 64 ? style.width : DEFAULT_STYLES[tool].width;
      return { color, width };
    };
    return { pen: pick("pen"), highlighter: pick("highlighter") };
  } catch {
    return { ...DEFAULT_STYLES };
  }
}

/**
 * The ink layer's state outside React: elements per frame, tool choices, selection, and undo.
 * Frames subscribe to their own snapshot, so a stroke on one PDF page re-renders that page only, and a
 * stroke in progress re-renders nothing (the surface draws it straight into the frame's live path).
 */
export class InkStore {
  readonly sense: PenSense;
  // A frame undo was keeping is let go once the last step that mentions it leaves the history.
  private readonly history = new InkHistory((frameIds) => {
    for (const frameId of frameIds) this.forgetIfIdle(frameId);
  });
  private readonly frames = new Map<string, FrameRecord>();
  /** Each frame's sync, registered by whoever holds it (`connect`), for undo and redo while no Frame is mounted. */
  private readonly outlets = new Map<string, InkSend>();
  private readonly uiListeners = new Set<() => void>();
  private uiState: InkUiState;
  private drag: Point | null = null;
  private busyNow = false;
  private readonly busyListeners = new Set<() => void>();
  // Where each stroke sits, for which layout pass, and the host's answer it was placed from (`frame`).
  private readonly placements = new WeakMap<InkElement, { layout: number; placement: Placement | null; lost: boolean; frame?: InkAnchorFrame }>();
  private readonly boundsCache = new WeakMap<FreedrawElement, { placement: Placement; bounds: Bounds }>();
  /** Called when an ink gesture starts (a stroke, an erase, a lasso, a move): the Root claims ⌘Z for ink. */
  onGesture: (() => void) | null = null;
  /** Called after each undo step the layer records, for a host that keeps one history with its own edits. */
  onRecord: (() => void) | null = null;

  /**
   * Starts from the same state on the server and in the browser, so hydration matches; the browser's
   * remembered pen and tool choices arrive with `restorePreferences` after mount.
   */
  constructor(mode: InkMode = "pen") {
    this.sense = new PenSense(false);
    this.uiState = {
      mode,
      tool: "pen",
      drawingTool: "pen",
      previousTool: null,
      heldTool: null,
      eraseMode: "stroke",
      eraserSize: DEFAULT_ERASER_SIZE,
      bar: DEFAULT_BAR,
      styles: { ...DEFAULT_STYLES },
      penSeen: false,
      fingerDraws: false,
      pencilText: false,
      pencilTypes: false,
      canUndo: false,
      canRedo: false,
      undoDepth: 0,
      selection: null,
      activeFrame: null,
      frameCount: 0,
    };
  }

  /** Reads the pen seen this browser session and the saved colours and widths. Call after mount. */
  restorePreferences(): void {
    const penSeen = this.uiState.penSeen || penRemembered();
    this.sense.penSeen = this.sense.penSeen || penSeen;
    const pencilTypes = loadPencilTypes();
    this.sense.penTypes = pencilTypes && this.uiState.pencilText;
    this.setUi({ penSeen, styles: loadStyles(), pencilTypes, eraseMode: loadEraseMode(), eraserSize: loadEraserSize() });
  }

  // ---------------------------------------------------------------- subscriptions

  ui = (): InkUiState => this.uiState;

  subscribeUi = (listener: () => void): (() => void) => {
    this.uiListeners.add(listener);
    return () => this.uiListeners.delete(listener);
  };

  frameSnapshot(frameId: string): FrameSnapshot {
    return this.record(frameId).snapshot;
  }

  subscribeFrame(frameId: string, listener: () => void): () => void {
    const record = this.record(frameId);
    record.listeners.add(listener);
    return () => {
      record.listeners.delete(listener);
      this.forgetIfIdle(frameId);
    };
  }

  /**
   * Drops a frame nobody shows or watches and undo never mentions (a page of a long document scrolled past),
   * so its ink does not stay in memory. Mounting it again reads its elements from the host as before. Checked
   * whenever one of those goes: a frame unmounts or is unwatched, the sync changes a frame (`replace`, `reset`,
   * `drop`), or the last step mentioning it leaves the history.
   */
  private forgetIfIdle(frameId: string): void {
    const record = this.frames.get(frameId);
    if (!record || record.host || record.listeners.size || this.history.mentions(frameId)) return;
    this.frames.delete(frameId);
  }

  private setUi(patch: Partial<InkUiState>): void {
    const next = { ...this.uiState, ...patch };
    const changed = (Object.keys(patch) as (keyof InkUiState)[]).some((key) => next[key] !== this.uiState[key]);
    if (!changed) return;
    this.uiState = next;
    for (const listener of [...this.uiListeners]) listener();
  }

  private record(frameId: string): FrameRecord {
    let record = this.frames.get(frameId);
    if (!record) {
      record = {
        host: null,
        elements: new Map(),
        ordered: [],
        hidden: EMPTY,
        layout: 0,
        snapshot: { ordered: [], hidden: EMPTY, layout: 0, selected: null, drag: null },
        listeners: new Set(),
      };
      this.frames.set(frameId, record);
    }
    return record;
  }

  private publish(frameId: string): void {
    const record = this.frames.get(frameId);
    if (!record) return;
    const selection = this.uiState.selection;
    const selected = selection?.frameId === frameId ? new Set(selection.ids) : null;
    record.snapshot = { ordered: record.ordered, hidden: record.hidden, layout: record.layout, selected, drag: selected ? this.drag : null };
    for (const listener of [...record.listeners]) listener();
  }

  // ---------------------------------------------------------------- frames

  attach(frameId: string, host: InkFrameHost): void {
    const record = this.record(frameId);
    record.host = host;
    record.layout += 1;
    this.publish(frameId);
    this.countFrames();
  }

  private countFrames(): void {
    let count = 0;
    for (const record of this.frames.values()) if (record.host) count += 1;
    this.setUi({ frameCount: count });
  }

  /**
   * Registers where a frame's changes go while no Frame for it is mounted: its sync's `update`, held by a host part
   * that outlives the Frame (`useInkOutlet`). An undo or redo on that frame is sent there; without a Frame or an
   * outlet it is refused and waits. Returns the unregister.
   */
  connect(frameId: string, send: InkSend): () => void {
    this.outlets.set(frameId, send);
    return () => {
      if (this.outlets.get(frameId) === send) this.outlets.delete(frameId);
    };
  }

  /** Where a frame's changes are sent now: its Frame's host while one is mounted (none for a read-only one), else its outlet. */
  private sendFor(frameId: string): InkSend | undefined {
    const host = this.frames.get(frameId)?.host;
    return host ? host.onChange?.bind(host) : this.outlets.get(frameId);
  }

  detach(frameId: string, host: InkFrameHost): void {
    const record = this.frames.get(frameId);
    if (!record || record.host !== host) return;
    record.host = null;
    if (this.uiState.selection?.frameId === frameId) this.clearSelection();
    if (this.uiState.activeFrame === frameId) this.setUi({ activeFrame: null });
    this.countFrames();
    this.forgetIfIdle(frameId);
  }

  /** The frame a gesture starts on. */
  setActiveFrame(frameId: string): void {
    if (this.uiState.activeFrame !== frameId) this.setUi({ activeFrame: frameId });
  }

  /**
   * The scheme the tool row shows its swatches in, so they look like the ink they draw: the active frame's,
   * else the one every attached frame shares (a file's light pages in a dark app), else the app's.
   */
  toolScheme(app: InkScheme): InkScheme {
    const active = this.uiState.activeFrame ? this.host(this.uiState.activeFrame) : null;
    if (active) return active.scheme();
    let shared: InkScheme | null = null;
    for (const record of this.frames.values()) {
      if (!record.host) continue;
      const scheme = record.host.scheme();
      if (shared && shared !== scheme) return app;
      shared = scheme;
    }
    return shared ?? app;
  }

  host(frameId: string): InkFrameHost | null {
    return this.frames.get(frameId)?.host ?? null;
  }

  /** The frame under a client point: of the frames whose hit area holds it, the one with the smallest area. */
  frameAt(clientX: number, clientY: number): string | null {
    let best: string | null = null;
    let bestArea = Infinity;
    for (const [id, record] of this.frames) {
      const rect = record.host?.hitArea();
      if (!rect || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) continue;
      const area = rect.width * rect.height;
      if (area < bestArea) {
        best = id;
        bestArea = area;
      }
    }
    return best;
  }

  elements(frameId: string): readonly InkElement[] {
    return this.frames.get(frameId)?.ordered ?? [];
  }

  element(frameId: string, id: string): InkElement | undefined {
    return this.frames.get(frameId)?.elements.get(id);
  }

  /** Merges the host's copy of a frame's elements. Newer local copies win; nothing is recorded or emitted. */
  sync(frameId: string, incoming: readonly InkElement[]): void {
    const record = this.record(frameId);
    let changed = false;
    for (const element of incoming) {
      if (incomingWins(record.elements.get(element.id), element)) {
        record.elements.set(element.id, element);
        changed = true;
      }
    }
    if (!changed) return;
    this.rebuild(record);
    this.pruneSelection(frameId);
    this.publish(frameId);
  }

  /**
   * Sets these copies exactly as given, whatever their version: what the sync layer says the store now
   * holds (another tab's or person's edit, or the stored copy that comes back when the server refuses an
   * edit, which can be older than this tab's). Nothing is recorded or emitted.
   */
  replace(frameId: string, elements: readonly InkElement[]): void {
    if (!elements.length) return;
    const record = this.record(frameId);
    for (const element of elements) record.elements.set(element.id, element);
    this.rebuild(record);
    this.pruneSelection(frameId);
    this.publish(frameId);
    this.forgetIfIdle(frameId);
  }

  /** Replaces a frame's elements whole (the page was read again). Undo forgets the frame's old steps. */
  reset(frameId: string, elements: readonly InkElement[]): void {
    const record = this.record(frameId);
    record.elements = new Map(elements.map((element) => [element.id, element]));
    this.history.forget(frameId);
    this.syncHistory();
    this.rebuild(record);
    this.pruneSelection(frameId);
    this.publish(frameId);
    this.forgetIfIdle(frameId);
  }

  /**
   * Takes elements the store will never accept off the frame, without writing anything, and out of undo so
   * it never writes them back.
   */
  drop(frameId: string, ids: readonly string[]): void {
    if (!ids.length) return;
    const record = this.record(frameId);
    for (const id of ids) record.elements.delete(id);
    this.history.forget(frameId, new Set(ids));
    this.syncHistory();
    this.rebuild(record);
    this.pruneSelection(frameId);
    this.publish(frameId);
    this.forgetIfIdle(frameId);
  }

  private rebuild(record: FrameRecord): void {
    record.ordered = ordered(record.elements.values());
  }

  /**
   * Re-places anchored ink now and tells the frame only when a stroke moved, hid, showed, or was lost: a host
   * that lays out again on every keystroke (the page editor) re-renders nothing while nothing moved. Unlike
   * `relayout`, which leaves the questions to the frame's next render, it asks the host's `frameFor` at once,
   * so call it once the host's layout can be read (in an animation frame, after the change is on screen).
   * `only` names what may have moved (strokes on the blocks a change touched or moved): the others keep their
   * places without a question to the host. A stroke with no place yet is always placed.
   */
  reflow(frameId: string, only?: (anchor: InkAnchor, element: FreedrawElement) => boolean): void {
    const record = this.frames.get(frameId);
    if (!record) return;
    record.layout += 1;
    let moved = false;
    for (const element of record.elements.values()) {
      if (!isFreedraw(element) || element.isDeleted) continue;
      const anchor = ensembleData(element)?.anchor;
      if (!anchor) continue;
      const before = this.placements.get(element);
      // Not among what the host says may have moved: it stays where it is, without a question to the host.
      if (before && only && !only(anchor, element)) {
        before.layout = record.layout;
        continue;
      }
      const placement = before?.placement;
      const lost = before?.lost;
      const after = this.resolve(frameId, element);
      if (!before || placement !== after.placement || lost !== after.lost) moved = true;
    }
    if (moved) this.publish(frameId);
  }

  /** Throws away cached anchor positions after the host's layout changed (text added above, a node moved). */
  relayout(frameId?: string): void {
    const ids = frameId ? [frameId] : [...this.frames.keys()];
    for (const id of ids) {
      const record = this.frames.get(id);
      if (!record) continue;
      record.layout += 1;
      this.publish(id);
    }
  }

  /**
   * Where an element sits in its frame now (`placeStroke`): free ink where it is stored, anchored ink where
   * the host's `frameFor` puts its anchor. Cached until the next relayout, and the same object while it does
   * not change (so strokes do not re-render). Null when the anchor is gone or out of sight: that ink is
   * hidden, not moved or deleted.
   */
  placement(frameId: string, element: InkElement): Placement | null {
    return this.resolve(frameId, element).placement;
  }

  private resolve(frameId: string, element: InkElement): { placement: Placement | null; lost: boolean } {
    if (!isFreedraw(element)) return { placement: null, lost: false };
    const record = this.record(frameId);
    const cached = this.placements.get(element);
    const anchor = ensembleData(element)?.anchor;
    if (cached && (!anchor || cached.layout === record.layout)) return cached;
    // One question to the host per stroke and pass; the same answer as last time keeps the stroke where it is.
    const answer: InkAnchorFrame = anchor ? (record.host?.frameFor?.(anchor, element) ?? null) : null;
    if (cached && anchor && sameFrame(cached.frame, answer)) {
      cached.layout = record.layout;
      return cached;
    }
    const hidden = answer === "hidden";
    const placed = placeStroke(element, () => (answer === "hidden" ? null : answer));
    let placement: Placement | null = placed.state === "lost" ? null : placed;
    if (cached && cached.placement && placement && samePlace(cached.placement, placement)) placement = cached.placement;
    const next = { layout: record.layout, placement, lost: placed.state === "lost" && !hidden, frame: answer };
    this.placements.set(element, next);
    return next;
  }

  /**
   * The stroke's padded box in frame coordinates, cached per element and placement (culling reads it for
   * every stroke on every render). Null when the stroke is not drawn.
   */
  bounds(frameId: string, element: FreedrawElement): Bounds | null {
    const placement = this.placement(frameId, element);
    if (!placement) return null;
    const cached = this.boundsCache.get(element);
    if (cached && cached.placement === placement) return cached.bounds;
    const bounds = frameBounds(element, placement);
    this.boundsCache.set(element, { placement, bounds });
    return bounds;
  }

  /** The stroke's centre line in frame coordinates, made when asked (the eraser and lasso, near the pen). */
  points(frameId: string, element: FreedrawElement): Array<[number, number]> | null {
    const placement = this.placement(frameId, element);
    return placement ? framePoints(element, placement) : null;
  }

  /** The stroke's centre line at each copy (a mark drawn once per line of its words): the eraser and lasso test all. */
  polylines(frameId: string, element: FreedrawElement): Array<Array<[number, number]>> | null {
    const placement = this.placement(frameId, element);
    return placement ? framePolylines(element, placement) : null;
  }

  // ---------------------------------------------------------------- edits

  /**
   * Applies the person's own changed elements to a frame, emits them to the host (or, with no Frame mounted, to
   * the frame's outlet), and records one undo step unless `record` is false.
   */
  commit(frameId: string, changed: readonly InkElement[], options: { input: InkChangeMeta["input"]; record?: boolean; source?: InkChangeMeta["source"] }): void {
    if (!changed.length) return;
    const record = this.record(frameId);
    const step: InkChange[] = [];
    for (const element of changed) {
      const change = changeOf(frameId, record.elements.get(element.id), element);
      if (change) step.push(change);
      record.elements.set(element.id, element);
    }
    this.rebuild(record);
    if (options.record !== false) {
      this.history.record(step);
      this.syncHistory();
      if (step.length) this.onRecord?.();
    }
    this.pruneSelection(frameId);
    this.publish(frameId);
    try {
      this.sendFor(frameId)?.([...changed], { input: options.input, ...(options.source ? { source: options.source } : {}) });
    } catch (error) {
      // The ink stays on the canvas and in undo; the host's failure is its own.
      console.error("The ink host's onChange failed.", error);
    }
  }

  private syncHistory(): void {
    this.setUi({ canUndo: this.history.canUndo, canRedo: this.history.canRedo, undoDepth: this.history.depth });
  }

  /**
   * Undoes the last step that still changes something. A step whose fields are all as it would set them (a
   * collaborator already erased the stroke I recoloured) is passed over and forgotten, so it never reaches
   * redo, where it could bring back their erase. A step on a frame whose changes can go nowhere now is refused:
   * it stays on top, nothing older is undone, and false comes back.
   */
  undo(): boolean {
    for (let step = this.history.undo(); step; step = this.history.undo()) {
      const applied = this.applyStep([...step].reverse(), "before");
      if (applied === "refused") this.history.keepUndo();
      if (applied) {
        this.syncHistory();
        return applied === true;
      }
      this.history.dropRedo();
    }
    this.syncHistory();
    return false;
  }

  redo(): boolean {
    for (let step = this.history.redo(); step; step = this.history.redo()) {
      const applied = this.applyStep(step, "after");
      if (applied === "refused") this.history.keepRedo();
      if (applied) {
        this.syncHistory();
        return applied === true;
      }
      this.history.dropUndo();
    }
    this.syncHistory();
    return false;
  }

  /**
   * The layer's last step only, for a host that keeps one history with its own edits: false (and the step
   * forgotten) when it changes nothing now, so the host passes over it instead of the layer undoing an older
   * step that sits below the host's own; `"refused"` (and the step kept) when its frame's changes can go nowhere
   * now, so the host keeps its own entry too.
   */
  undoOne(): InkStepResult {
    const step = this.history.undo();
    if (!step) return false;
    const applied = this.applyStep([...step].reverse(), "before");
    if (applied === "refused") this.history.keepUndo();
    else if (!applied) this.history.dropRedo();
    this.syncHistory();
    return applied;
  }

  redoOne(): InkStepResult {
    const step = this.history.redo();
    if (!step) return false;
    const applied = this.applyStep(step, "after");
    if (applied === "refused") this.history.keepRedo();
    else if (!applied) this.history.dropUndo();
    this.syncHistory();
    return applied;
  }

  /**
   * Applies one side of a step to the elements as they are now, and says whether anything changed. An element
   * deleted since the step is left alone unless the step itself drew or erased it; one that comes back from a
   * tombstone is rebuilt from the step's copy of it; a change whose fields already have its values is skipped.
   * A step on a frame with neither a Frame mounted nor an outlet is refused whole, before anything is applied:
   * its change would show here and never reach the sync, so it would be gone after a reload.
   */
  private applyStep(changes: readonly InkChange[], side: "before" | "after"): InkStepResult {
    if (changes.some((change) => !this.frames.get(change.frameId)?.host && !this.outlets.has(change.frameId))) return "refused";
    const byFrame = new Map<string, InkElement[]>();
    for (const change of changes) {
      const record = this.record(change.frameId);
      const patch = side === "before" ? change.before : change.after;
      const current = record.elements.get(change.id);
      const toggles = "isDeleted" in patch;
      if (!toggles && (!current || current.isDeleted)) continue;
      if (current && Object.entries(patch).every(([key, value]) => same((current as unknown as Record<string, unknown>)[key], value))) continue;
      const base = !current || isTombstone(current) ? { ...change.live, version: current?.version ?? change.live.version, versionNonce: current?.versionNonce ?? change.live.versionNonce } : current;
      const next = bump(base, patch as Partial<InkElement>);
      const list = byFrame.get(change.frameId) ?? [];
      list.push(next);
      byFrame.set(change.frameId, list);
    }
    if (!byFrame.size) return false;
    this.clearSelection();
    for (const [frameId, list] of byFrame) this.commit(frameId, list, { input: "pointer", record: false, source: side === "before" ? "undo" : "redo" });
    return true;
  }

  /** Hides strokes under the eraser until the erase ends or is cancelled. */
  hide(frameId: string, ids: ReadonlySet<string>): void {
    const record = this.record(frameId);
    record.hidden = ids.size ? new Set(ids) : EMPTY;
    this.publish(frameId);
  }

  // ---------------------------------------------------------------- tools and modes

  setMode(mode: InkMode): void {
    if (mode === "off") this.clearSelection();
    this.setUi({ mode });
  }

  setTool(tool: InkTool): void {
    const was = this.uiState.tool;
    if (tool !== was) this.clearSelection();
    const previousTool = tool === was ? this.uiState.previousTool : was;
    this.setUi(tool === "pen" || tool === "highlighter" ? { tool, drawingTool: tool, previousTool } : { tool, previousTool });
  }

  /**
   * The tool in hand again: back to the one before it (the pen and the eraser, as Apple Pencil's double-tap does in
   * notes apps, which web pages cannot hear). With none before, the eraser, or from the eraser the pen in hand.
   */
  toggleTool(): void {
    const { tool, previousTool, drawingTool } = this.uiState;
    this.setTool(previousTool && previousTool !== tool ? previousTool : tool === "eraser" ? drawingTool : "eraser");
  }

  /** Where the tool row sits (the row saves it per device and context). */
  setBar(bar: BarPlace): void {
    const now = this.uiState.bar;
    if (now.dock !== bar.dock || now.collapsed !== bar.collapsed) this.setUi({ bar });
  }

  /** Whole strokes or parts of strokes, remembered on this device. */
  setEraseMode(mode: EraseMode): void {
    this.setUi({ eraseMode: mode });
    try {
      if (mode === "parts") localStorage.setItem(ERASE_MODE_KEY, mode);
      else localStorage.removeItem(ERASE_MODE_KEY);
    } catch {
      // A preference; losing it is fine.
    }
  }

  /** The eraser's size on this device (kept, as the eraser's way is). */
  setEraserSize(size: EraserSize): void {
    if (!isEraserSize(size) || size === this.uiState.eraserSize) return;
    this.setUi({ eraserSize: size });
    try {
      if (size === DEFAULT_ERASER_SIZE) localStorage.removeItem(ERASER_SIZE_KEY);
      else localStorage.setItem(ERASER_SIZE_KEY, size);
    } catch {
      // A preference; losing it is fine.
    }
  }

  /** The pen's buttons hold a tool (its eraser end, its barrel), or let go (null). */
  setHeldTool(tool: InkTool | null): void {
    if (tool !== this.uiState.heldTool) this.setUi({ heldTool: tool });
  }

  setStyle(tool: DrawingTool, patch: Partial<ToolStyle>): void {
    const styles = { ...this.uiState.styles, [tool]: { ...this.uiState.styles[tool], ...patch } };
    this.setUi({ styles });
    try {
      localStorage.setItem(STYLES_KEY, JSON.stringify(styles));
    } catch {
      // A preference; losing it is fine.
    }
  }

  setFingerDraws(on: boolean): void {
    this.sense.fingerDraws = on;
    this.setUi({ fingerDraws: on });
  }

  /** The host has text a pen could type into (Root's `pencilText`). */
  setPencilText(on: boolean): void {
    this.sense.penTypes = on && this.uiState.pencilTypes;
    if (on !== this.uiState.pencilText) this.setUi({ pencilText: on });
  }

  /** "Pencil types text here", remembered on this device. */
  setPencilTypes(on: boolean): void {
    this.sense.penTypes = on && this.uiState.pencilText;
    this.setUi({ pencilTypes: on });
    try {
      if (on) localStorage.setItem(PENCIL_TYPES_KEY, "1");
      else localStorage.removeItem(PENCIL_TYPES_KEY);
    } catch {
      // A preference; losing it is fine.
    }
  }

  markPenSeen(): void {
    if (this.uiState.penSeen) return;
    rememberPen();
    this.setUi({ penSeen: true });
  }

  /**
   * A stroke, erase, lasso, or move is in progress. Kept apart from the tool state so that hosts reading
   * `useInk()` do not re-render twice per stroke.
   */
  setBusy(busy: boolean): void {
    if (busy === this.busyNow) return;
    this.busyNow = busy;
    for (const listener of [...this.busyListeners]) listener();
  }

  busy = (): boolean => this.busyNow;

  subscribeBusy = (listener: () => void): (() => void) => {
    this.busyListeners.add(listener);
    return () => this.busyListeners.delete(listener);
  };

  // ---------------------------------------------------------------- selection

  select(frameId: string, ids: readonly string[]): void {
    const previous = this.uiState.selection?.frameId;
    this.drag = null;
    this.setUi({ selection: ids.length ? { frameId, ids: [...ids] } : null });
    if (previous && previous !== frameId) this.publish(previous);
    this.publish(frameId);
  }

  clearSelection(): void {
    const previous = this.uiState.selection?.frameId;
    if (!previous) return;
    this.drag = null;
    this.setUi({ selection: null });
    this.publish(previous);
  }

  private pruneSelection(frameId: string): void {
    const selection = this.uiState.selection;
    if (!selection || selection.frameId !== frameId) return;
    const record = this.record(frameId);
    const ids = selection.ids.filter((id) => {
      const element = record.elements.get(id);
      return element && !element.isDeleted;
    });
    if (ids.length !== selection.ids.length) this.setUi({ selection: ids.length ? { frameId, ids } : null });
  }

  /** Moves the selection on screen while it is dragged; `commitDrag` writes it. */
  setDrag(offset: Point | null): void {
    const frameId = this.uiState.selection?.frameId;
    this.drag = offset;
    if (frameId) this.publish(frameId);
  }

  selectedElements(): FreedrawElement[] {
    const selection = this.uiState.selection;
    if (!selection) return [];
    const record = this.frames.get(selection.frameId);
    if (!record) return [];
    return selection.ids.map((id) => record.elements.get(id)).filter((element): element is FreedrawElement => !!element && isFreedraw(element) && !element.isDeleted);
  }

  commitDrag(input: InkChangeMeta["input"]): void {
    const selection = this.uiState.selection;
    const offset = this.drag;
    this.drag = null;
    if (!selection || !offset || (offset.x === 0 && offset.y === 0)) {
      if (selection) this.publish(selection.frameId);
      return;
    }
    const host = this.host(selection.frameId);
    const moved = this.selectedElements().flatMap((element) => {
      const placement = this.placement(selection.frameId, element);
      if (!placement) return [];
      // The whole re-anchored element is the change: a move to free ink drops its customData.
      return [bump(this.anchored(host, element, shiftPlace(placement, offset.x, offset.y), { from: placement, moving: selection.ids }))];
    });
    this.commit(selection.frameId, moved, { input });
  }

  /**
   * Moves elements by a frame-unit offset in one undo step, keeping their size on screen: free ink carried by a
   * host's move (ink inside a diagram group's frame when the frame is dragged).
   */
  moveElements(frameId: string, moves: ReadonlyArray<{ id: string; dx: number; dy: number }>, input: InkChangeMeta["input"] = "pointer"): void {
    const host = this.host(frameId);
    const moving = moves.map((move) => move.id);
    const moved = moves.flatMap(({ id, dx, dy }) => {
      const element = this.element(frameId, id);
      if (!element || !isFreedraw(element) || (dx === 0 && dy === 0)) return [];
      const placement = this.placement(frameId, element);
      if (!placement) return [];
      return [bump(this.anchored(host, element, shiftPlace(placement, dx, dy), { from: placement, moving }))];
    });
    if (moved.length) this.commit(frameId, moved, { input });
  }

  /** Moves the selection by a frame-unit offset in one undo step: the keyboard's way to move it. */
  nudgeSelection(dx: number, dy: number): void {
    if (!this.uiState.selection) return;
    this.drag = { x: dx, y: dy };
    this.commitDrag("pointer");
  }

  deleteSelection(): void {
    const selection = this.uiState.selection;
    if (!selection) return;
    const removed = this.selectedElements().map((element) => bump(element, { isDeleted: true }));
    this.clearSelection();
    this.commit(selection.frameId, removed, { input: "pointer" });
  }

  recolourSelection(color: string): void {
    this.restyleSelection({ strokeColor: color });
  }

  /**
   * Sets the colour or width of the selected strokes, in one undo step. `kind` restyles only pens or only
   * highlighters: a selection of both shows the pen palette, and its highlighters keep their own style.
   */
  restyleSelection(patch: { strokeColor?: string; strokeWidth?: number }, kind?: "pen" | "highlighter"): void {
    const selection = this.uiState.selection;
    if (!selection) return;
    const changed = this.selectedElements()
      .filter((element) => !kind || isHighlighter(element) === (kind === "highlighter"))
      .filter((element) => (patch.strokeColor !== undefined && element.strokeColor !== patch.strokeColor) || (patch.strokeWidth !== undefined && element.strokeWidth !== patch.strokeWidth))
      .map((element) => bump(element, patch));
    this.commit(selection.frameId, changed, { input: "pointer" });
  }

  /**
   * The element anchored to what the host says it now marks or sits beside (`anchorFor`), keeping where it
   * is drawn (`place`) and the size it has on screen; free ink when the host has no anchor for it. Writes
   * `customData.ensemble.at` (and a block anchor's column width) through `anchorElement`. A mark drawn once per
   * line goes by every copy (`InkStrokeShape.copies`). Moved from `from` and still over the same words where they
   * were (a nudge), a mark keeps its anchor as drawn and only moves within it. `moving`: the strokes anchored in the
   * same step (default: this one), which the host leaves out of what is already there.
   */
  anchored(host: InkFrameHost | null, element: FreedrawElement, place: StrokePlace, options: { from?: StrokePlace; moving?: readonly string[] } = {}): FreedrawElement {
    const { from } = options;
    const [centre = [], ...copies] = framePolylines(element, place).map((line) => line.map(([x, y]) => ({ x, y })));
    const bounds = pointsBounds(centre.map((p) => [p.x, p.y] as const));
    const sized = rescaleStroke(element, place.scaleX, place.scaleY);
    const origin = { x: place.x, y: place.y };
    const moving = options.moving ?? [element.id];
    const anchor = host?.anchorFor?.({ bounds, points: centre, highlighter: isHighlighter(element), shape: strokeShape(centre), moving, ...(copies.length ? { copies } : {}) }) ?? null;
    const before = ensembleData(element)?.anchor;
    // The same words where they were: the same occurrence of them in their block, not another "the" further along.
    const sameWords =
      anchor?.kind === "text" &&
      before?.kind === "text" &&
      anchor.block === before.block &&
      anchor.quote === before.quote &&
      (anchor.start === before.start || (anchor.prefix === before.prefix && anchor.suffix === before.suffix));
    if (from && sameWords && from.scaleX && from.scaleY) {
      const data = ensembleData(element);
      return {
        ...element,
        x: element.x + (place.x - from.x) / from.scaleX,
        y: element.y + (place.y - from.y) / from.scaleY,
        customData: { ...element.customData, ensemble: { ...data, at: origin } },
      };
    }
    const found = anchor ? host?.frameFor?.(anchor, sized) : null;
    // Stored against the first frame: the first copy's box for a mark drawn once per line.
    const frame = found && found !== "hidden" ? framesOf(found)[0] : undefined;
    if (anchor && frame) return anchorElement(sized, anchor, frame, origin);
    if (!before && origin.x === element.x && origin.y === element.y && sized === element) return element;
    return freeElement(sized, origin);
  }

  /** Anchored ink whose block, node, or words are gone, and so is hidden. Ink in a closed toggle is not lost. */
  lostElements(frameId: string): FreedrawElement[] {
    return this.elements(frameId).filter((element): element is FreedrawElement => isFreedraw(element) && this.resolve(frameId, element).lost);
  }

  /**
   * "Show": turns lost ink into free ink at its last absolute position (`at`), in one undo step. A host may
   * `place` each stroke instead (a page anchors it to the nearest block, so it scales with the column).
   */
  releaseLost(frameId: string, ids?: readonly string[], place?: (element: FreedrawElement) => FreedrawElement | null): void {
    const wanted = ids ? new Set(ids) : null;
    const released = this.lostElements(frameId)
      .filter((element) => !wanted || wanted.has(element.id))
      .map((element) => bump(place?.(element) ?? freeElement(element)));
    this.commit(frameId, released, { input: "pointer" });
  }

  /** Deletes elements by id in one undo step (for example the lost ink a host lists). */
  deleteElements(frameId: string, ids: readonly string[]): void {
    const removed = ids
      .map((id) => this.element(frameId, id))
      .filter((element): element is InkElement => !!element && !element.isDeleted)
      .map((element) => bump(element, { isDeleted: true }));
    this.commit(frameId, removed, { input: "pointer" });
  }
}
