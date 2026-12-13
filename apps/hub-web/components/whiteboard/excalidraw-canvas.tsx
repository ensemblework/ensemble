"use client";

// The Excalidraw adapter (docs/stylus-drawing-feature-plan.md, "Excalidraw integration"): the only module that
// imports @excalidraw/excalidraw, loaded with next/dynamic and ssr:false (load.ts, whiteboard-editor.tsx), so the
// package never reaches another route or the server. The rest of the Hub talks to the canvas through the small
// interface below, which is also the upgrade seam: a move past 0.18.1 changes this file and its tests only.

import "@excalidraw/excalidraw/index.css";
import { CaptureUpdateAction, Excalidraw, MainMenu, exportToBlob, newElementWith, restoreElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawImageElement, ExcalidrawTextElement, FileId, OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { orderElements, randomId, randomInteger, type StoredElement } from "@ensemble/drawing";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { LAUNCHER_FLOOR_EVENT } from "@/components/assistant/ask-launcher";
import type { FreedrawElement } from "@/components/ink/element";
import { InkOverlay } from "@/components/ink/overlay";
import { plainPicture } from "./images";
import { CANVAS_ACTIONS, SETTLE_MS, changedHere, isBusy, mergeRemote, settleHeld, sha256Hex, type CanvasCursor, type CanvasFile, type CanvasHandle, type CanvasMenuEntry, type CanvasPointer, type CanvasViewport } from "./canvas-types";
import { EraserChoice, type EraserKind } from "./eraser-choice";
import type { LiveStroke } from "./live";
import { PIXEL_ERASER, PIXEL_ERASER_RADIUS, PixelErasure, isEraserEnd, type Point, type SceneElement } from "./pixel-eraser";
import { toolCursor } from "./tool-cursor";
import type { DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import { BoardPaper } from "./board-paper";

export type ExcalidrawCanvasProps = {
  /** The scene on mount. Later changes come through the handle; remount (`key`) to load another board. */
  initialElements: readonly StoredElement[];
  /** The shared background colour, or null for white. */
  background: string | null;
  /** The shared background pattern: drawn under the canvas, which is then transparent. */
  paper?: DrawingBackground;
  theme: "light" | "dark";
  /** Read-only: the person may look but not draw (a viewer, an archived board, or no editor place free). */
  readOnly: boolean;
  /** A pen was used on this device before: start with the pen tool and Excalidraw's pen mode. */
  penFirst: boolean;
  onReady: (handle: CanvasHandle) => void;
  /** The scene settled (a stroke ended, or no change for a moment): every element, deleted ones too. */
  onSettle: (elements: readonly StoredElement[]) => void;
  /** Pictures the person inserted that the canvas had not seen. */
  onFiles?: (files: CanvasFile[]) => void;
  /** The person picked a background colour from the canvas menu. */
  onBackground?: (color: string) => void;
  /** The first pen stroke on this canvas. */
  onPen?: () => void;
  /** An element's link was opened. Return true when the Hub handled it. */
  onLink?: (link: string) => boolean;
  /** The view moved or zoomed: for overlays drawn in scene coordinates. */
  onViewport?: (viewport: CanvasViewport) => void;
  /** The local pointer moved, in scene coordinates. */
  onPointer?: (pointer: CanvasPointer) => void;
  /** An element is being drawn (a stroke in progress), or null when none is. */
  onDrawing?: (element: StoredElement | null) => void;
  isCollaborating?: boolean;
  /** A file dropped on the canvas that is not a picture (an `.excalidraw` scene file): not taken. */
  onDropRefused?: (name: string) => void;
  /** Other people's strokes in progress: drawn over the canvas in its scroll and zoom, never added to the scene. */
  liveStrokes?: readonly LiveStroke[];
  /** Other people's cursors, drawn over the canvas with their name and board colour. */
  liveCursors?: readonly CanvasCursor[];
  /** Ensemble actions in the canvas menu. */
  menu?: readonly CanvasMenuEntry[];
  /** Drawn inside the canvas frame, above Excalidraw (overlays). */
  children?: ReactNode;
};

const asElements = (elements: readonly StoredElement[]) => elements as unknown as readonly ExcalidrawElement[];
const asStored = (elements: readonly ExcalidrawElement[]) => elements as unknown as readonly StoredElement[];

/** Live scene elements only: Excalidraw restores deleted ones as deleted, but a fresh mount needs none. */
function liveOnly(elements: readonly StoredElement[]): StoredElement[] {
  return elements.filter((element) => !element.isDeleted);
}

/**
 * Liberation Sans (fontFamily 9) is a server-side export font in 0.18.1 and is not shipped with Ensemble (scripts/
 * excalidraw-assets.mjs): text that arrives with it shows in Helvetica (2, a local font), so the browser never
 * fetches it from Excalidraw's CDN fallback. Display only; the stored copy changes when someone edits it.
 */
const SERVER_SIDE_FONT = 9;
const LOCAL_FONT = 2;
function withLocalFonts(elements: readonly StoredElement[]): StoredElement[] {
  return elements.map((element) =>
    element.type === "text" && (element as { fontFamily?: number }).fontFamily === SERVER_SIDE_FONT ? ({ ...element, fontFamily: LOCAL_FONT } as StoredElement) : element,
  );
}

/** Restores copies from elsewhere as given: sorted by z-order first (restoring re-indexes what it sees out of order), bindings untouched (a batch holds only what changed). */
function restoreAsGiven(elements: readonly StoredElement[]): ExcalidrawElement[] {
  return restoreElements(asElements(withLocalFonts(orderElements(elements))) as never, null) as ExcalidrawElement[];
}

/**
 * Text sized on this screen, with the fonts it has now. A text's stored size is the size it had where it was typed,
 * perhaps measured there before Excalifont had loaded, and Excalidraw draws a text no wider than its size, so a size
 * too narrow cuts the text off. Display only: versions stay as they are, so nothing is written back for it (the
 * stored copy changes when someone edits the text). `only` limits it to some texts; `skip` leaves texts alone.
 */
function measured(elements: readonly ExcalidrawElement[], only?: ReadonlySet<string>, skip?: ReadonlySet<string>): readonly ExcalidrawElement[] {
  const texts = elements.filter((element): element is ExcalidrawTextElement => element.type === "text" && !element.isDeleted && (!only || only.has(element.id)) && !skip?.has(element.id));
  if (!texts.length) return elements;
  const byId = new Map(elements.map((element) => [element.id, element]));
  // Each text with its box, if it has one (a label wraps to its box's width). Wrapped again from the text as
  // typed: its stored line breaks may come from a narrower measure.
  const subset = new Map<string, ExcalidrawElement>();
  for (const text of texts) {
    subset.set(text.id, { ...text, text: text.originalText || text.text });
    const container = text.containerId ? byId.get(text.containerId) : undefined;
    if (container) subset.set(container.id, container);
  }
  const fresh = new Map(restoreElements([...subset.values()] as never, null, { repairBindings: true, refreshDimensions: true }).map((element) => [element.id, element]));
  const ids = new Set(texts.map((text) => text.id));
  let changed = false;
  const next = elements.map((element) => {
    if (!ids.has(element.id)) return element;
    const text = element as ExcalidrawTextElement;
    const copy = fresh.get(text.id) as ExcalidrawTextElement | undefined;
    if (!copy || (copy.x === text.x && copy.y === text.y && copy.width === text.width && copy.height === text.height && copy.text === text.text)) return element;
    changed = true;
    return { ...text, x: copy.x, y: copy.y, width: copy.width, height: copy.height, text: copy.text };
  });
  return changed ? next : elements;
}

/** Elements the person is changing this moment: being drawn, typed into, placed point by point, or dragged, resized or rotated. */
function inHand(state: AppState): Set<string> {
  const ids = new Set<string>();
  for (const element of [state.newElement, state.multiElement, state.editingTextElement]) if (element) ids.add(element.id);
  if (state.selectedElementsAreBeingDragged || state.isResizing || state.isRotating) for (const id of Object.keys(state.selectedElementIds)) ids.add(id);
  return ids;
}

/**
 * Excalidraw's footer: the bar pinned to the bottom on a narrow editor (its `.App-bottom-bar` wrapper spans the whole
 * editor, so the bar inside it), zoom, undo and help on a wide one.
 */
const FOOTER_PARTS = ".App-bottom-bar .App-toolbar, .layer-ui__wrapper__footer-left, .layer-ui__wrapper__footer-right";
const FLOOR_GAP = 8;

const NO_STROKES: readonly LiveStroke[] = [];
const NO_CURSORS: readonly CanvasCursor[] = [];

const generateIdForFile = async (file: File): Promise<string> => sha256Hex(new Uint8Array(await file.arrayBuffer()));

const PIECES = { newId: randomId, randomInteger, now: () => Date.now() };

/** One pixel eraser gesture: the cut so far, where it last was, and the scene waiting for the next frame. */
type Rubbing = {
  erasure: PixelErasure;
  pointerId: number;
  last: Point;
  /** The scene with the cuts not yet drawn, so a second move in the same frame cuts the pieces of the first. */
  working: readonly SceneElement[] | null;
  frame: number;
  stop: () => void;
  /** Started by a pen's eraser end with another tool in hand: that tool stays in hand afterwards. */
  eraserEnd: boolean;
};

/** The eraser last taken up on this device, Excalidraw's or the pixel eraser: a pen's eraser end uses it. */
const ERASER_KEY = "ensemble.whiteboard.eraser";
function storedEraser(): EraserKind {
  try {
    return window.localStorage.getItem(ERASER_KEY) === "pixel" ? "pixel" : "object";
  } catch {
    return "object";
  }
}

/** The tool in hand, as the chooser and the pointer need it. */
type Tool = { type: string; customType: string | null };
const sameTool = (a: Tool, b: { type: string; customType?: string | null }) => a.type === b.type && a.customType === (b.customType ?? null);

/** The canvas's scroll and zoom, for overlays: updated on every scroll without re-rendering the canvas. */
function viewportStore() {
  let view: CanvasViewport = { scrollX: 0, scrollY: 0, zoom: 1 };
  const listeners = new Set<() => void>();
  return {
    get: () => view,
    set(next: CanvasViewport) {
      if (next.scrollX === view.scrollX && next.scrollY === view.scrollY && next.zoom === view.zoom) return;
      view = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
type ViewportStore = ReturnType<typeof viewportStore>;

/** One stroke's renderer input, made once per stroke state (a frame replaces only its own stroke's element). */
const inkElements = new WeakMap<LiveStroke["element"], FreedrawElement>();
function inkOf(stroke: LiveStroke): FreedrawElement {
  let element = inkElements.get(stroke.element);
  if (!element) {
    element = { ...stroke.element, id: stroke.key, angle: 0, isDeleted: false, lastCommittedPoint: null } as unknown as FreedrawElement;
    inkElements.set(stroke.element, element);
  }
  return element;
}

/** One stroke in progress: its outline is worked out again only when a frame brings it new points. */
const LiveStrokeInk = memo(function LiveStrokeInk({ element }: { element: FreedrawElement }) {
  return <InkOverlay elements={[element]} inProgress className="wb-live-stroke" />;
});

/**
 * Other people's strokes in progress and cursors, over the canvas. Strokes are drawn by the ink renderer
 * (`InkOverlay`, #516), which draws Excalidraw's own freehand outline, so a stroke looks the same before and after
 * it lands (copies that arrive are restored without a finished end, as a stroke in progress is drawn); they sit
 * in the scene's scroll and zoom (a CSS transform, so panning redraws no outline), in raw colours under the filter
 * Excalidraw puts on its canvas in the dark theme. Cursors keep their size on screen and carry the name and the
 * colour the board gave each person (Excalidraw colours its own cursors by a hash of the id, so it draws none).
 */
const LiveLayer = memo(function LiveLayer({ strokes, cursors, view, theme }: { strokes: readonly LiveStroke[]; cursors: readonly CanvasCursor[]; view: ViewportStore; theme: "light" | "dark" }) {
  const { scrollX, scrollY, zoom } = useSyncExternalStore(view.subscribe, view.get, view.get);
  if (!strokes.length && !cursors.length) return null;
  return (
    <div className="wb-live" aria-hidden="true">
      {strokes.length ? (
        <div className={theme === "dark" ? "wb-live-ink is-dark" : "wb-live-ink"} style={{ transform: `scale(${zoom}) translate(${scrollX}px, ${scrollY}px)` }}>
          {strokes.map((stroke) => (
            <LiveStrokeInk key={stroke.key} element={inkOf(stroke)} />
          ))}
        </div>
      ) : null}
      {cursors.map((cursor) => (
        <div
          key={cursor.key}
          className="wb-cursor"
          data-down={cursor.down || undefined}
          style={{ transform: `translate(${(cursor.x + scrollX) * zoom}px, ${(cursor.y + scrollY) * zoom}px)`, ["--wb-cursor" as string]: cursor.color } as CSSProperties}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" focusable="false">
            <path d="M1.5 1.5v11.2l3.1-2.9 2.3 5.2 2.3-1-2.3-5.1 4.4-.3z" />
          </svg>
          <span className="wb-cursor-name">{cursor.name}</span>
        </div>
      ))}
    </div>
  );
});

export default function ExcalidrawCanvas(props: ExcalidrawCanvasProps) {
  const { initialElements, background, theme, readOnly, penFirst } = props;
  const paper = props.paper ?? "none";
  // With a pattern the canvas is clear and `BoardPaper` draws the colour and the pattern under it.
  const papered = useRef(paper !== "none");
  papered.current = paper !== "none";
  const canvasColour = (colour: string | null | undefined) => (papered.current ? "transparent" : (colour ?? "#ffffff"));
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const callbacks = useRef(props);
  callbacks.current = props;
  /** Each element's version as this tab last handed it to DrawingSync or took it from there (`changedHere`). */
  const handed = useRef<Map<string, number> | null>(null);
  /** Copies from elsewhere held back while this tab's copy was in hand or unsent (`mergeRemote`, `settleHeld`). */
  const held = useRef(new Map<string, ExcalidrawElement>());
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenFiles = useRef(new Set<string>());
  const penReported = useRef(false);
  const lastBackground = useRef(background);
  const view = useMemo(viewportStore, []);
  /** Open on the whole board once its elements are in: zoomed out to fit, never zoomed in past 100%. */
  const fitPending = useRef(liveOnly(initialElements).length > 0);
  const [tool, setTool] = useState<Tool>({ type: "selection", customType: null });
  /** The pixel eraser's gesture while one runs: scene changes wait for its end to be settled and sent. */
  const rubbing = useRef<Rubbing | null>(null);
  /**
   * A pixel eraser gesture just ended: Excalidraw puts a custom tool down after each press unless the tool is locked
   * (and a lock it carries over to every tool picked next), so the change to the selection tool that follows within
   * the same frame picks the pixel eraser up again instead.
   */
  const keepPixelEraser = useRef(false);
  /** Which eraser a pen's eraser end uses: the one last taken up here (`storedEraser`). */
  const eraserKind = useRef<EraserKind>("object");
  useEffect(() => {
    eraserKind.current = storedEraser();
  }, []);
  /** The circle under a pen or finger while the pixel eraser runs (a mouse has the pointer for it). */
  const rubDot = useRef<HTMLDivElement>(null);
  const cursorKey = useRef("");

  // initialData applies once, on mount: elements, the board's background, and pen-first tools on a device that drew with a pen.
  const initialData = useMemo(
    () => ({
      elements: measured(restoreAsGiven(liveOnly(initialElements))),
      appState: {
        viewBackgroundColor: canvasColour(background),
        theme,
        ...(penFirst && !readOnly
          ? { penMode: true, penDetected: true, activeTool: { type: "freedraw" as const, customType: null, locked: false, lastActiveTool: null, fromSelection: false } }
          : {}),
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // The scene on mount is DrawingSync's: nothing in it is this tab's to send yet.
  if (handed.current === null) handed.current = new Map(initialData.elements.map((element) => [element.id, element.version]));
  const versions = () => handed.current!;

  const settle = (excalidraw: ExcalidrawImperativeAPI) => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
    // A pixel eraser gesture writes its cuts once, when it ends.
    if (rubbing.current) return;
    let elements = excalidraw.getSceneElementsIncludingDeleted();
    // Copies from elsewhere that waited for this settle: theirs where this tab did not change the element after
    // all, or this tab's copy lifted above theirs where it did.
    const { take, lift } = settleHeld(elements, inHand(excalidraw.getAppState()), versions(), held.current);
    if (take.size) {
      excalidraw.updateScene({ elements: measured(elements.map((element) => take.get(element.id) ?? element), new Set(take.keys())) as ExcalidrawElement[], captureUpdate: CaptureUpdateAction.NEVER });
      elements = excalidraw.getSceneElementsIncludingDeleted();
    }
    // Text pasted with the server-side font is saved in Helvetica, so nobody's browser looks for that font.
    const isServerFont = (element: ExcalidrawElement) => element.type === "text" && !element.isDeleted && (element as { fontFamily?: number }).fontFamily === SERVER_SIDE_FONT;
    if (lift.size || elements.some(isServerFont)) {
      excalidraw.updateScene({
        elements: elements.map((element) => {
          const above = lift.get(element.id);
          const serverFont = isServerFont(element);
          if (above === undefined && !serverFont) return element;
          const base = above === undefined ? element : ({ ...element, version: above } as ExcalidrawElement);
          return newElementWith(base as never, (serverFont ? { fontFamily: LOCAL_FONT } : {}) as never, above !== undefined);
        }),
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      });
      elements = excalidraw.getSceneElementsIncludingDeleted();
    }
    if (!elements.some((element) => changedHere(versions(), element))) return;
    for (const element of elements) versions().set(element.id, element.version);
    callbacks.current.onSettle(asStored(elements));
  };

  const handle = useMemo<CanvasHandle | null>(() => {
    if (!api) return null;
    const scene = () => api.getSceneElementsIncludingDeleted();
    return {
      applyRemote(elements) {
        if (!elements.length) return;
        // DrawingSync has merged already: its copies replace the canvas's by id, as given, even an older copy (an
        // edit the server kept its own copy over). An element under the person's hands right now, or changed here
        // since the last settle, stays as it is: that settle sends it (`mergeRemote`, `settleHeld`), and what
        // arrives never makes this tab's own change look saved.
        const busy = inHand(api.getAppState());
        const merged = mergeRemote(scene(), restoreAsGiven(elements), busy, versions(), held.current);
        // Texts that arrived are sized here (a copy from elsewhere carries the size measured there).
        const texts = new Set(elements.filter((element) => element.type === "text").map((element) => element.id));
        const sized = texts.size ? measured(merged, texts, busy) : merged;
        api.updateScene({ elements: orderElements(asStored(sized)) as unknown as ExcalidrawElement[], captureUpdate: CaptureUpdateAction.NEVER });
      },
      reset(elements) {
        const next = measured(restoreAsGiven(elements));
        held.current.clear();
        handed.current = new Map(next.map((element) => [element.id, element.version]));
        api.updateScene({ elements: next as ExcalidrawElement[], captureUpdate: CaptureUpdateAction.NEVER });
      },
      remove(ids) {
        const gone = new Set(ids);
        for (const id of ids) {
          versions().delete(id);
          held.current.delete(id);
        }
        api.updateScene({ elements: scene().filter((element) => !gone.has(element.id)), captureUpdate: CaptureUpdateAction.NEVER });
      },
      scene: () => asStored(scene()),
      files: () => {
        const files = api.getFiles();
        return Object.fromEntries(Object.entries(files).map(([id, file]) => [id, { id, mimeType: file.mimeType, dataURL: file.dataURL, created: file.created }]));
      },
      addFiles(files) {
        for (const file of files) seenFiles.current.add(file.id);
        api.addFiles(files.map((file) => ({ id: file.id as FileId, mimeType: file.mimeType as BinaryFileData["mimeType"], dataURL: file.dataURL as BinaryFileData["dataURL"], created: file.created })));
      },
      setImageFile(from, to) {
        const changed = scene().map((element) =>
          element.type === "image" && (element as ExcalidrawImageElement).fileId === from && (to.fileId !== from || (element as ExcalidrawImageElement).status !== to.status)
            ? newElementWith(element as ExcalidrawImageElement, { fileId: to.fileId as FileId, status: to.status })
            : element,
        );
        api.updateScene({ elements: changed, captureUpdate: CaptureUpdateAction.NEVER });
        // Not marked: the changed images are this tab's own, sent with the next settle.
        settle(api);
      },
      setBackground(color) {
        lastBackground.current = color;
        api.updateScene({ appState: { viewBackgroundColor: canvasColour(color) }, captureUpdate: CaptureUpdateAction.NEVER });
      },
      viewport: () => view.get(),
      settle: () => settle(api),
      async thumbnail(maxSize = 480) {
        const elements = api.getSceneElements();
        if (!elements.length) return null;
        const state = api.getAppState();
        const appState = { ...state, exportBackground: true, exportWithDarkMode: false, viewBackgroundColor: lastBackground.current ?? "#ffffff" };
        // iPad Safari cannot encode WebP and answers PNG instead: JPEG is the small picture every browser makes.
        for (const mimeType of ["image/webp", "image/jpeg"]) {
          const blob = await exportToBlob({ elements, appState, files: api.getFiles(), mimeType, quality: 0.82, maxWidthOrHeight: maxSize, exportPadding: 24 });
          if (blob.type === mimeType) return blob;
        }
        return null;
      },
    };
  }, [api]);

  useEffect(() => {
    if (!handle || !api) return;
    const state = api.getAppState();
    view.set({ scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value });
    callbacks.current.onReady(handle);
  }, [handle, api, view]);

  // Fonts load after the board opens: once one is in, its texts are sized again (after Excalidraw has dropped what
  // it measured with the font that stood in). The same versions, so nothing to save.
  useEffect(() => {
    if (!api || typeof document === "undefined" || !document.fonts) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let open = true;
    const resize = () => {
      if (!open) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const scene = api.getSceneElementsIncludingDeleted();
        const sized = measured(scene, undefined, inHand(api.getAppState()));
        if (sized !== scene) api.updateScene({ elements: sized as ExcalidrawElement[], captureUpdate: CaptureUpdateAction.NEVER });
      }, 0);
    };
    document.fonts.addEventListener("loadingdone", resize);
    void document.fonts.ready.then(resize);
    return () => {
      open = false;
      clearTimeout(timer);
      document.fonts.removeEventListener("loadingdone", resize);
    };
  }, [api]);

  // The Hub's floating Ask button keeps above Excalidraw's footer (zoom, undo and help on a wide editor, the tool
  // bar pinned to the bottom on a narrow one): a floor as tall as the footer, at the bottom of the canvas.
  const [floor, setFloor] = useState(0);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    let frameId = 0;
    const measure = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => {
        const bottom = node.getBoundingClientRect().bottom;
        let top = bottom;
        for (const part of node.querySelectorAll<HTMLElement>(FOOTER_PARTS)) {
          const box = part.getBoundingClientRect();
          if (box.height > 0 && box.width > 0 && box.top < top) top = box.top;
        }
        setFloor(top < bottom ? Math.ceil(bottom - top + FLOOR_GAP) : 0);
      });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    // The footer mounts after the canvas, and changes with the tools shown.
    const changes = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    changes?.observe(node, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frameId);
      observer?.disconnect();
      changes?.disconnect();
    };
  }, [api]);
  useEffect(() => {
    window.dispatchEvent(new Event(LAUNCHER_FLOOR_EVENT));
  }, [floor]);
  // Gone with the canvas: the button goes back down.
  useEffect(() => () => void requestAnimationFrame(() => window.dispatchEvent(new Event(LAUNCHER_FLOOR_EVENT))), []);

  const applied = useRef(canvasColour(background));
  useEffect(() => {
    lastBackground.current = background;
    const colour = canvasColour(background);
    if (!api || colour === applied.current) return;
    applied.current = colour;
    api.updateScene({ appState: { viewBackgroundColor: colour }, captureUpdate: CaptureUpdateAction.NEVER });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, background, paper]);

  // A stroke ends when the pointer lifts: send it now rather than after the idle wait.
  useEffect(() => {
    if (!api) return;
    const offUp = api.onPointerUp(() => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => settle(api), 0);
    });
    return () => {
      offUp();
      if (settleTimer.current) clearTimeout(settleTimer.current);
    };
  }, [api]);

  // A stroke in progress: Excalidraw grows its freedraw element in place (`appState.newElement`) without telling
  // `onChange` on each point, so the pointer's own moves say when to look. The host reads its points as they grow.
  useEffect(() => {
    const node = frame.current;
    if (!node || !api) return;
    let active = false;
    const move = () => {
      const element = api.getAppState().newElement;
      if (!element || element.type !== "freedraw" || element.isDeleted) return;
      active = true;
      callbacks.current.onDrawing?.(element as unknown as StoredElement);
    };
    const end = () => {
      if (!active) return;
      active = false;
      callbacks.current.onDrawing?.(null);
    };
    node.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    return () => {
      node.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
    };
  }, [api]);

  // Files dropped on the canvas: a picture goes in as a plain picture, and nothing else is taken. Excalidraw would
  // load an `.excalidraw` file, or a PNG or SVG it exported with the scene inside, in place of this tab's scene, out
  // of DrawingSync's sight. Text, links and library items dropped keep Excalidraw's own handling.
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const forwarded = new WeakSet<Event>();
    const onDrop = (event: DragEvent) => {
      if (forwarded.has(event)) return;
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      if (readOnly) return;
      const target = event.target instanceof Node ? event.target : node;
      const { clientX, clientY } = event;
      void plainPicture(file).then(
        (picture) => {
          if (!picture) {
            callbacks.current.onDropRefused?.(file.name);
            return;
          }
          const transfer = new DataTransfer();
          transfer.items.add(picture);
          const again = new DragEvent("drop", { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: transfer });
          forwarded.add(again);
          target.dispatchEvent(again);
        },
        () => callbacks.current.onDropRefused?.(file.name),
      );
    };
    node.addEventListener("drop", onDrop, true);
    return () => node.removeEventListener("drop", onDrop, true);
  }, [readOnly]);

  // Pen first: the first time a pen touches a canvas still on the selection tool, it draws instead of selecting.
  useEffect(() => {
    const node = frame.current;
    if (!node || !api || readOnly) return;
    let switched = false;
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "pen" || switched) return;
      switched = true;
      const tool = api.getAppState().activeTool.type;
      if (tool === "selection" || tool === "hand") flushSync(() => api.setActiveTool({ type: "freedraw" }));
    };
    node.addEventListener("pointerdown", onDown, true);
    return () => node.removeEventListener("pointerdown", onDown, true);
  }, [api, readOnly]);

  // The pixel eraser (pixel-eraser.ts), Excalidraw's custom tool `PIXEL_ERASER`: a press starts a gesture that cuts
  // pen strokes along the pointer's path. The cuts show at once (each frame's scene goes in without an undo step);
  // when the pointer lifts, the scene goes back to how it was and the whole cut goes in again as one undo step, so
  // Undo takes back the gesture, not its last move, and the settle that follows sends it once: the strokes it cut,
  // erased one version up, and the pieces left, new. Changes from elsewhere meanwhile stay: they are merged into
  // the scene as usual, and the strokes it cut are held as this tab's own (`mergeRemote`).
  useEffect(() => {
    if (!api || readOnly) return;
    const scene = () => api.getSceneElementsIncludingDeleted() as unknown as readonly SceneElement[];
    const put = (elements: readonly SceneElement[], captureUpdate: (typeof CaptureUpdateAction)[keyof typeof CaptureUpdateAction]) =>
      api.updateScene({ elements: elements as unknown as ExcalidrawElement[], captureUpdate });
    const toScene = (clientX: number, clientY: number): Point => {
      const state = api.getAppState();
      return { x: (clientX - state.offsetLeft) / state.zoom.value - state.scrollX, y: (clientY - state.offsetTop) / state.zoom.value - state.scrollY };
    };
    let box: DOMRect | null = null;
    const showDot = (event: PointerEvent | null) => {
      const dot = rubDot.current;
      if (!dot) return;
      if (!event || event.pointerType === "mouse" || !box) {
        dot.style.display = "none";
        return;
      }
      dot.style.display = "block";
      dot.style.transform = `translate(${event.clientX - box.left}px, ${event.clientY - box.top}px)`;
    };
    const draw = () => {
      const run = rubbing.current;
      if (!run) return;
      run.frame = 0;
      if (!run.working) return;
      run.working = null;
      put(run.erasure.compose(scene()), CaptureUpdateAction.NEVER);
    };
    const rub = (run: Rubbing, to: Point) => {
      const base = run.working ?? scene();
      if (run.erasure.erase(base, run.last, to, PIXEL_ERASER_RADIUS / api.getAppState().zoom.value)) {
        run.working = run.erasure.compose(base);
        if (!run.frame) run.frame = requestAnimationFrame(draw);
      }
      run.last = to;
    };
    const finish = () => {
      const run = rubbing.current;
      if (!run) return;
      rubbing.current = null;
      run.stop();
      cancelAnimationFrame(run.frame);
      showDot(null);
      if (!run.eraserEnd) {
        keepPixelEraser.current = true;
        requestAnimationFrame(() => (keepPixelEraser.current = false));
      }
      if (!run.erasure.changed) return;
      put(run.erasure.revert(scene()), CaptureUpdateAction.NEVER);
      put(run.erasure.compose(scene()), CaptureUpdateAction.IMMEDIATELY);
      settle(api);
    };
    const start = (event: PointerEvent, eraserEnd: boolean) => {
      const pointerId = event.pointerId;
      const onMove = (move: PointerEvent) => {
        const run = rubbing.current;
        if (!run || move.pointerId !== pointerId) return;
        const moves = typeof move.getCoalescedEvents === "function" ? move.getCoalescedEvents() : [];
        for (const each of moves.length ? moves : [move]) rub(run, toScene(each.clientX, each.clientY));
        showDot(move);
      };
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId === pointerId) finish();
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onEnd, true);
      window.addEventListener("pointercancel", onEnd, true);
      window.addEventListener("blur", finish);
      const stop = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onEnd, true);
        window.removeEventListener("pointercancel", onEnd, true);
        window.removeEventListener("blur", finish);
      };
      box = frame.current?.getBoundingClientRect() ?? null;
      const from = toScene(event.clientX, event.clientY);
      const run: Rubbing = { erasure: new PixelErasure(PIECES), pointerId, last: from, working: null, frame: 0, stop, eraserEnd };
      rubbing.current = run;
      showDot(event);
      rub(run, from);
    };
    const offDown = api.onPointerDown((active, _state, event) => {
      if (active.type !== "custom" || active.customType !== PIXEL_ERASER || rubbing.current) return;
      start(event.nativeEvent, false);
    });
    // A pen's eraser end on the canvas rubs with the pixel eraser when that is the eraser chosen here, whatever is
    // in hand, and leaves the tool in hand as it was. Taken before Excalidraw, which would switch to its own eraser.
    const node = frame.current;
    const onEraserEnd = (event: PointerEvent) => {
      if (!isEraserEnd(event) || eraserKind.current !== "pixel" || rubbing.current) return;
      if (!(event.target instanceof Element) || !event.target.closest(".excalidraw__canvas")) return;
      const active = api.getAppState().activeTool;
      if (active.type === "custom" && active.customType === PIXEL_ERASER) return;
      event.preventDefault();
      event.stopPropagation();
      start(event, true);
    };
    node?.addEventListener("pointerdown", onEraserEnd, true);
    return () => {
      offDown();
      node?.removeEventListener("pointerdown", onEraserEnd, true);
      finish();
    };
  }, [api, readOnly]);

  // The desktop pointer for the pen and the erasers (tool-cursor.ts) gives way while the view is panned with the
  // space bar or the middle button, so Excalidraw's grab hand shows.
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    let space = false;
    let middle = false;
    const show = () => {
      if (space || middle) node.dataset.panning = "";
      else delete node.dataset.panning;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      space = event.type === "keydown";
      show();
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 1) return;
      middle = true;
      show();
    };
    const onUp = () => {
      if (!middle) return;
      middle = false;
      show();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    node.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      node.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, []);

  /** The pointer for the tool in hand, set on the frame without re-rendering (whiteboard.css applies it on a desktop). */
  const showCursor = (state: AppState) => {
    const node = frame.current;
    if (!node) return;
    const active = state.activeTool;
    const zoom = state.zoom.value;
    const key = `${active.type}|${active.customType ?? ""}|${state.currentItemStrokeColor}|${state.currentItemStrokeWidth}|${zoom}|${theme}|${readOnly}`;
    if (key === cursorKey.current) return;
    cursorKey.current = key;
    const cursor = readOnly ? null : toolCursor({ tool: active, strokeColor: state.currentItemStrokeColor, strokeWidth: state.currentItemStrokeWidth, zoom, theme });
    if (cursor) {
      node.style.setProperty("--wb-tool-cursor", cursor);
      node.dataset.toolCursor = "";
    } else {
      node.style.removeProperty("--wb-tool-cursor");
      delete node.dataset.toolCursor;
    }
  };

  const onChange = (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
    const excalidraw = api;
    if (!excalidraw) return;
    if (fitPending.current && elements.some((element) => !element.isDeleted)) {
      fitPending.current = false;
      requestAnimationFrame(() => excalidraw.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9, maxZoom: 1 }));
    }
    if (appState.penDetected && !penReported.current) {
      penReported.current = true;
      callbacks.current.onPen?.();
    }
    const fresh = Object.values(files).filter((file) => !seenFiles.current.has(file.id));
    if (fresh.length) {
      for (const file of fresh) seenFiles.current.add(file.id);
      callbacks.current.onFiles?.(fresh.map((file) => ({ id: file.id, mimeType: file.mimeType, dataURL: file.dataURL, created: file.created })));
    }
    if (appState.viewBackgroundColor !== canvasColour(lastBackground.current) && appState.viewBackgroundColor !== "transparent") {
      lastBackground.current = appState.viewBackgroundColor;
      callbacks.current.onBackground?.(appState.viewBackgroundColor);
      // A colour picked from the canvas menu while a pattern shows goes under the pattern; the canvas stays clear.
      if (papered.current) requestAnimationFrame(() => excalidraw.updateScene({ appState: { viewBackgroundColor: "transparent" }, captureUpdate: CaptureUpdateAction.NEVER }));
    }
    if (keepPixelEraser.current && appState.activeTool.type === "selection") {
      keepPixelEraser.current = false;
      excalidraw.setActiveTool({ type: "custom", customType: PIXEL_ERASER });
    } else if (!sameTool(tool, appState.activeTool)) {
      setTool({ type: appState.activeTool.type, customType: appState.activeTool.customType ?? null });
      const kind: EraserKind | null = appState.activeTool.type === "eraser" ? "object" : appState.activeTool.type === "custom" && appState.activeTool.customType === PIXEL_ERASER ? "pixel" : null;
      if (kind && kind !== eraserKind.current) {
        eraserKind.current = kind;
        try {
          window.localStorage.setItem(ERASER_KEY, kind);
        } catch {
          // A private window: the choice holds until the board closes.
        }
      }
    }
    showCursor(appState);
    if (readOnly) return;
    if (isBusy(appState) || rubbing.current) {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = null;
      return;
    }
    if (!held.current.size && !elements.some((element) => changedHere(versions(), element))) return;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => settle(excalidraw), SETTLE_MS);
  };

  const pixelEraser = tool.type === "custom" && tool.customType === PIXEL_ERASER;
  const chooseEraser = (kind: EraserKind) => api?.setActiveTool(kind === "pixel" ? { type: "custom", customType: PIXEL_ERASER } : { type: "eraser" });

  return (
    <div ref={frame} className="wb-canvas" data-pen-first={penFirst || undefined} data-pixel-eraser={pixelEraser || undefined} data-paper={paper === "none" ? undefined : paper}>
      {paper === "none" ? null : <BoardPaper kind={paper} colour={lastBackground.current ?? background ?? "#ffffff"} theme={theme} view={view} />}
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData as never}
        onChange={onChange}
        theme={theme}
        viewModeEnabled={readOnly}
        isCollaborating={props.isCollaborating ?? false}
        aiEnabled={false}
        validateEmbeddable={false}
        generateIdForFile={generateIdForFile}
        handleKeyboardGlobally={false}
        autoFocus
        UIOptions={{ canvasActions: CANVAS_ACTIONS, tools: { image: !readOnly } }}
        onScrollChange={(scrollX, scrollY, zoom) => {
          view.set({ scrollX, scrollY, zoom: zoom.value });
          callbacks.current.onViewport?.({ scrollX, scrollY, zoom: zoom.value });
        }}
        onPointerUpdate={(payload) =>
          callbacks.current.onPointer?.({ x: payload.pointer.x, y: payload.pointer.y, tool: payload.pointer.tool, down: payload.button === "down" })
        }
        onPaste={(data) => {
          // Text pasted with the server-side font shows in Helvetica from the start, so the browser never asks for it.
          if (data.elements) (data as { elements: unknown }).elements = withLocalFonts(data.elements as unknown as StoredElement[]);
          return true;
        }}
        onLinkOpen={(element, event) => {
          const link = element.link;
          if (link && callbacks.current.onLink?.(link)) event.preventDefault();
        }}
      >
        <MainMenu>
          {props.menu?.map((entry) => (
            <MainMenu.Item key={entry.id} onSelect={entry.onSelect} icon={entry.icon}>
              {entry.label}
            </MainMenu.Item>
          ))}
          {props.menu?.length && !readOnly ? <MainMenu.Separator /> : null}
          {readOnly ? null : <MainMenu.DefaultItems.ChangeCanvasBackground />}
        </MainMenu>
      </Excalidraw>
      {floor > 0 ? <div className="wb-floor" data-launcher-floor style={{ height: floor }} aria-hidden /> : null}
      <LiveLayer strokes={props.liveStrokes ?? NO_STROKES} cursors={props.liveCursors ?? NO_CURSORS} view={view} theme={theme} />
      {!readOnly && (pixelEraser || tool.type === "eraser") ? <EraserChoice frame={frame.current} kind={pixelEraser ? "pixel" : "object"} onChoose={chooseEraser} /> : null}
      <div ref={rubDot} className="wb-rub-dot" aria-hidden="true" />
      {props.children}
    </div>
  );
}
