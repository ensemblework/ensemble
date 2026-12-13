"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { anchorElement, blockAnchorFor, classifyStroke, findLineMatch, framePoints, placeElement, strokeGroupGap, touch, type AnchorFrame, type AnchorLine, type Extent, type LineMatch, type StoredElement, type TextAnchor } from "@ensemble/drawing";
import { BLOCK_ID_ATTR, SPACE_ATTR, SPACE_MAX, SPACE_MIN, newBlockId, spaceHeight } from "@ensemble/shared-types/page-blocks";
import type { PageMention } from "@ensemble/shared-types";
import { InkLayer, defaultInkTap, useInk, useInkOutlet, useInkSurface, useLostInk, type FreedrawElement, type InkAnchor, type InkElement, type InkMode, type InkStrokeShape } from "../../ink";
import type { InkAnchorFrame } from "../../ink/store";
import { isFreedraw } from "../../ink/element";
import { currentLink } from "@/lib/api";
import type { DrawingRouteKind } from "@/lib/api-draw";
import { SAVE_LABELS, canvasKey } from "@/lib/draw/sync";
import { useDrawingSync } from "@/lib/draw/use-drawing";
import { blockText, boxOf, describeLine, keyOf, linesOf, nearestLine, pageBlocks, sharedLine, textAnchorFor, textPlace, wordsNear, type BlockLineAt, type Box, type PageBlock } from "./anchors";
import { drawKey, setDrawMode, useDrawMode } from "./draw-mode";
import { useDeviceDrawingTools } from "@/lib/drawing-tools";
import { PagePaper } from "./page-paper";
import { lowerInkUndoBase, releaseInkUndo, setInkUndo } from "./ink-undo";
import { type Dirty, LayoutPasses, touched } from "./layout-pass";
import { remoteCaretsKey } from "../remote-carets";
import type { PageInkSlots, PageRef, TapRoutes } from "./page-ink";
import { useInkRowHide } from "@/components/drawing-tools";
import { useInkRowBackground } from "@/components/paper/background-picker";

/**
 * Ink on a page, a task's page, a project page or meeting notes (docs/stylus-drawing-build.md, D2): the ink
 * layer (`components/ink`) hosted around the block editor, in a chunk of its own that loads only while the
 * drawings module is on (`page-ink.tsx` decides and keeps the editor's wrapper). A pen writes with no mode switch; the page's Draw
 * control lets a mouse or a finger draw. Marks on typed words anchor to the words (`text` anchors, found again
 * by their quote after edits, splits and joins), other ink to the block beside it (`block` anchors, scaled
 * with the column). Writing below the last block grows a writing space there. Ink whose block is gone is
 * hidden and listed as lost, with Show and Delete.
 */

/** A page's one frame is keyed as its canvas is (`canvasKey`): known before its drawing exists, so undo keeps its strokes. */
const frameIdOf = (kind: DrawingRouteKind | null, id: string) => canvasKey({ kind: kind ?? "page", id }, 0);
/** Meta on the editor steps ink makes itself (an id, a space grown): they do not give ⌘Z back to the editor. */
const INK_HOST = "pageInkHost";
/** Room left below a stroke when it grows a writing space, in CSS pixels. */
const SPACE_ROOM = 24;

/**
 * How far above the editor's first line the surface takes a pen (a loop around words on the first line starts
 * there): the gap above the editor (`PageContent`'s mt-4), so it never reaches over the row above.
 */
const REACH = 16;

type HostValue = {
  frameId: string;
  active: boolean;
  editable: boolean;
  elements: readonly InkElement[];
  loaded: boolean;
  update: (changed: InkElement[], input: "pen" | "pointer") => void;
};
const HostContext = createContext<HostValue | null>(null);

/** The page's ink, mounted by `PageInk` once drawings is on: Root, its tool row in the host's dock, and the body. */
export function PageInkLayer({ page, kind, editable, slots, editor, onMention, navigate }: { page: PageRef; kind: DrawingRouteKind; editable: boolean; slots: PageInkSlots; editor: Editor } & TapRoutes) {
  const key = drawKey(page);
  // A public link only reads ink, even an edit link.
  const writes = editable && !currentLink();
  // With drawing tools hidden on this device the layer only shows ink: a pen scrolls, selects and types like a
  // finger or a mouse. The page still keeps others' ink on its words (re-anchoring needs `writes`).
  const tools = useDeviceDrawingTools();
  const draw = useDrawMode(writes && tools ? key : null);
  const mode: InkMode = writes && tools ? (draw ? "draw" : "pen") : "off";
  const rowExtras = useInkRowHide();
  const rowPaper = useInkRowBackground(writes ? { kind, id: page.id } : null);
  useEffect(() => () => setDrawMode(key, false), [key]);
  return (
    <InkLayer.Root mode={mode} onModeChange={(next) => setDrawMode(key, next === "draw")} pencilText>
      {/* Floats over the row above the editor (globals.css `.page-ink-dock`): nothing on the page moves when it shows. */}
      {createPortal(<InkLayer.ToolRow className="page-ink-dock" context="page" {...rowExtras} {...rowPaper} />, slots.dock)}
      <PageSaveState slots={slots} />
      <PageInkBody kind={kind} frameId={frameIdOf(kind, page.id)} id={page.id} editable={writes} slots={slots} editor={editor} onMention={onMention} navigate={navigate} />
    </InkLayer.Root>
  );
}

/** The narrowest the tool row gets (eight 44 px buttons, its padding and border): less room than this and it needs the dock's whole width. */
const ROW_MIN = 370;

type SaveCopy = { text: string; error: boolean; retry: HTMLButtonElement | null };

/**
 * The page's save state ("All changes saved", "Could not save", Retry) stays in view while the tool row floats
 * over the "Page content" row. Where the row fits beside it (a desktop, an iPad), the dock keeps that end clear
 * (`--page-ink-save-room`, globals.css). Where the row needs the whole width (a phone), a copy of the state, with
 * a Retry that presses the page's own, shows under the row.
 */
function PageSaveState({ slots }: { slots: PageInkSlots }) {
  const { mode, penSeen, bar } = useInk();
  // Only the row at the top, open, floats over the "Page content" row: moved or minimised, it leaves it alone.
  const shown = mode !== "off" && (penSeen || mode === "draw") && bar.dock === "top" && !bar.collapsed;
  const [copy, setCopy] = useState<SaveCopy | null>(null);
  useEffect(() => {
    const area = slots.wrapper.closest<HTMLElement>("[data-ink-area]");
    const save = area?.querySelector<HTMLElement>("[data-page-save]");
    if (!shown || !area || !save) {
      setCopy(null);
      return;
    }
    const measure = () => {
      const dock = slots.wrapper.getBoundingClientRect();
      const room = Math.max(0, Math.ceil(dock.right - save.getBoundingClientRect().left) + 8);
      const fits = dock.width - room >= ROW_MIN;
      area.style.setProperty("--page-ink-save-room", `${fits ? room : 0}px`);
      // The marked element is the status itself (a project page) or holds it (PageContent).
      const status = save.matches('[role="status"]') ? save : save.querySelector('[role="status"]');
      const text = status ? [...status.childNodes].filter((node) => !(node instanceof HTMLButtonElement)).map((node) => node.textContent ?? "").join("").trim() : "";
      const next: SaveCopy | null = fits ? null : { text, error: Boolean(status?.classList.contains("text-danger")), retry: save.querySelector("button") };
      setCopy((before) => (before && next && before.text === next.text && before.error === next.error && before.retry === next.retry ? before : next));
    };
    measure();
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resized?.observe(area);
    resized?.observe(save);
    const changed = new MutationObserver(measure);
    changed.observe(save, { subtree: true, childList: true, characterData: true, attributes: true });
    return () => {
      resized?.disconnect();
      changed.disconnect();
      area.style.removeProperty("--page-ink-save-room");
    };
  }, [slots, shown]);
  // Just under the row's bottom edge, measured: the row's height changes with its layout.
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = slots.dock.querySelector(".ink-row");
    const own = dock.current;
    if (!row || !own) return;
    own.style.setProperty("--page-ink-save-gap", `${Math.round(row.getBoundingClientRect().bottom - own.getBoundingClientRect().top + 4)}px`);
  });
  if (!copy || !copy.text) return null;
  // The page's own status line, under the row, is what assistive technology reads; this copy is for the eye.
  return createPortal(
    <div ref={dock} className="page-ink-save-dock" aria-hidden="true">
      <div className="page-ink-save" data-error={copy.error ? "" : undefined}>
        <span>{copy.text}</span>
        {copy.retry ? (
          <button type="button" tabIndex={-1} onClick={() => copy.retry?.click()}>
            {copy.retry.textContent || "Retry"}
          </button>
        ) : null}
      </div>
    </div>,
    slots.dock,
  );
}

function PageInkBody({ kind, frameId, id, editable, slots, editor, onMention, navigate }: { kind: DrawingRouteKind; frameId: string; id: string; editable: boolean; slots: PageInkSlots; editor: Editor } & TapRoutes) {
  // The actions are stable; `useInk()` itself is a new object on every change of the tool state.
  const { replace, reset, drop, releaseLost, deleteElements, relayout, undo, redo, undoDepth } = useInk();
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const { sync, snapshot } = useDrawingSync(kind, id, {
    onRemote: (elements) => replace(frameId, elements as InkElement[]),
    onReset: (elements) => reset(frameId, elements as InkElement[]),
    onRefused: (refusals) => drop(frameId, refusals.map((refusal) => refusal.id)),
    lastInput: () => lastInput.current,
  });
  const update = useCallback(
    (changed: InkElement[], input: "pen" | "pointer") => {
      lastInput.current = input;
      sync?.update(changed as unknown as StoredElement[]);
    },
    [sync],
  );
  const value = useMemo<HostValue>(
    () => ({ frameId, active: true, editable, elements: snapshot.loaded ? (snapshot.elements as unknown as InkElement[]) : [], loaded: snapshot.loaded, update }),
    [frameId, editable, snapshot.loaded, snapshot.elements, update],
  );
  // The sync outlives the page's Frame (which waits for the editor body and the ink's first read): an undo or redo
  // of the page's ink while the Frame is not mounted is sent here.
  useInkOutlet(frameId, editable && snapshot.loaded ? (changed, meta) => update(changed, meta.input) : undefined);
  const lost = useLostInk(frameId);
  const routes = useRef<TapRoutes>({ onMention, navigate });
  routes.current = { onMention, navigate };
  // A pen tap on a mention or a link opens it, as a click does outside the editor; anything else is a click.
  const onTap = useCallback((target: HTMLElement) => {
    const mention = target.closest<HTMLAnchorElement>("a.mention");
    const kindOf = mention?.dataset.kind as PageMention["kind"] | undefined;
    if (mention && kindOf && mention.dataset.id && routes.current.onMention) {
      routes.current.onMention({ kind: kindOf, id: mention.dataset.id, label: mention.dataset.label ?? "" });
      return;
    }
    const link = target.closest<HTMLAnchorElement>("a[href]");
    if (link && !mention && link.closest(".ProseMirror")) {
      openLink(link, routes.current.navigate);
      return;
    }
    defaultInkTap(target);
  }, []);
  // The host's wrapper is the surface: the editor inside it never remounts when ink arrives or goes.
  useInkSurface(slots.wrapper, { className: "page-ink-surface", onTap });

  // ⌘Z after a pen stroke is ink's (see `ink-undo.ts`); the page's own typing gives the key back to the editor.
  const depth = useRef(undoDepth);
  useLayoutEffect(() => {
    depth.current = undoDepth;
  }, [undoDepth]);
  useEffect(() => {
    setInkUndo(editor, { undo: (again) => (again ? redo() : undo()), depth: () => depth.current });
    return () => setInkUndo(editor, null);
  }, [editor, undo, redo]);
  useEffect(() => lowerInkUndoBase(editor, undoDepth), [editor, undoDepth]);

  // Ink in the page's side margin, and a loop around the first line's words: the surface reaches into the
  // host's padding ([data-ink-area]) and above the first line by as much margin as padding, so nothing moves
  // on screen and a pen there is still on the page.
  useEffect(() => {
    const wrapper = slots.wrapper;
    const area = wrapper.closest<HTMLElement>("[data-ink-area]");
    // The editor's own container (after the host's two slots), whose edges are the column's.
    const body = slots.status.nextElementSibling;
    const measure = () => {
      const outer = (area ?? wrapper).getBoundingClientRect();
      const box = (body ?? wrapper).getBoundingClientRect();
      const reach = area ? Math.max(0, Math.floor(Math.min(box.left - outer.left, outer.right - box.right))) : 0;
      wrapper.style.marginInline = `${-reach}px`;
      wrapper.style.paddingInline = `${reach}px`;
      wrapper.style.marginTop = `${-REACH}px`;
      wrapper.style.paddingTop = `${REACH}px`;
      // The tool row's dock spans the padding too (globals.css `.page-ink-dock`): a phone's row needs the full width.
      area?.style.setProperty("--page-ink-gutter", `${reach}px`);
      // The margin's width changed: margin ink is placed and clamped again.
      relayout(frameId);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (area) observer?.observe(area);
    return () => {
      observer?.disconnect();
      for (const name of ["margin-inline", "padding-inline", "margin-top", "padding-top"]) wrapper.style.removeProperty(name);
      area?.style.removeProperty("--page-ink-gutter");
    };
  }, [slots.wrapper, slots.status, relayout, frameId]);

  // Show anchors each freed stroke to the block nearest where it last was, at today's column width, so it
  // scales and stays in the margin's bounds as other block ink does (`place` comes from the frame).
  const placeFreed = useRef<((element: FreedrawElement) => FreedrawElement | null) | null>(null);
  const problem = snapshot.elements.length && (snapshot.status === "device" || snapshot.status === "failed" || snapshot.status === "off") ? SAVE_LABELS[snapshot.status] : null;
  return (
    <HostContext.Provider value={value}>
      <PagePaper target={{ kind, id }} wrapper={slots.wrapper} />
      {/* Lost ink is the writers' to show or delete; a reader sees only the ink on the page. */}
      {(editable && lost.length) || problem
        ? createPortal(
            <div className="page-ink-status" role="status">
              {editable && lost.length ? (
                <>
                  <span>{lost.length === 1 ? "1 mark lost its place" : `${lost.length} marks lost their place`}</span>
                  <button type="button" className="page-ink-action" onClick={() => releaseLost(frameId, undefined, placeFreed.current ?? undefined)}>Show</button>
                  <button type="button" className="page-ink-action" onClick={() => deleteElements(frameId, lost.map((element) => element.id))}>Delete</button>
                </>
              ) : null}
              {problem ? <span className={snapshot.status === "failed" ? "text-danger" : undefined}>{problem}</span> : null}
            </div>,
            slots.status,
          )
        : null}
      <PageInkFrame editor={editor} wrapper={slots.wrapper} placeFreed={placeFreed} />
    </HostContext.Provider>
  );
}

/** A link in the page: one inside Ensemble opens here, any other in a new tab. */
function openLink(link: HTMLAnchorElement, navigate: ((href: string) => void) | undefined): void {
  const href = link.getAttribute("href") ?? "";
  if (!href || href.startsWith("#")) return;
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return;
  if (url.origin === window.location.origin && navigate) navigate(`${url.pathname}${url.search}${url.hash}`);
  else window.open(url.href, "_blank", "noopener,noreferrer");
}

/** The stroke's box in its own units (its points around `element.x/y`). */
// A stroke's points never change while it is the same object: their box is worked out once.
const pointBoxes = new WeakMap<object, { minX: number; minY: number; maxX: number; maxY: number }>();

/**
 * A kept line's key for the pass's cache of found lines: the same words and neighbours in the same block are
 * found once. Made once per line object (strokes are immutable), as every stroke beside a long list asks on every
 * keystroke in it.
 */
const lineKeys = new WeakMap<AnchorLine, string>();
function lineKey(block: PageBlock, line: AnchorLine): string {
  let key = lineKeys.get(line);
  if (key === undefined) lineKeys.set(line, (key = [keyOf(block), line.quote, line.prefix ?? "\u0001", line.suffix ?? "\u0001", line.start].join("\u0000")));
  return key;
}

/** How long the person's editing pauses before a note whose line it weakened keeps that line again. */
const RELINE_MS = 1_500;

/** The element keeping `line` as it reads now; its y moves by `shift` (drawn units) with `line.dy`, so it stays where it is. */
function relined(element: FreedrawElement, line: AnchorLine, shift: number): FreedrawElement {
  const data = element.customData?.ensemble;
  const anchor = data?.anchor;
  if (anchor?.kind !== "block") return element;
  return touch({ ...element, y: element.y + shift, customData: { ...element.customData, ensemble: { ...data, anchor: { ...anchor, line } } } });
}

/** How long after a stroke the next one is still the same burst of writing (one note's strokes share its line). */
const BURST_MS = 1_500;

/** A stroke's centre line's box where `place` draws it (its own box, scaled and moved; turned strokes go point by point). */
function centreBox(element: FreedrawElement, place: Pick<AnchorFrame, "x" | "y"> & { scaleX: number; scaleY: number }): Extent {
  if (element.angle) {
    const points = framePoints(element, place);
    return { minX: Math.min(...points.map(([x]) => x)), minY: Math.min(...points.map(([, y]) => y)), maxX: Math.max(...points.map(([x]) => x)), maxY: Math.max(...points.map(([, y]) => y)) };
  }
  const box = pointsBox(element);
  return { minX: place.x + box.minX * place.scaleX, minY: place.y + box.minY * place.scaleY, maxX: place.x + box.maxX * place.scaleX, maxY: place.y + box.maxY * place.scaleY };
}

/** The top and bottom of some centre lines together (a mark's copies). */
function spanOf(lines: ReadonlyArray<readonly { y: number }[]>): { minY: number; maxY: number } {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const line of lines) {
    for (const point of line) {
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
  }
  return { minY, maxY };
}

function pointsBox(element: Pick<FreedrawElement, "points">) {
  const known = pointBoxes.get(element.points);
  if (known) return known;
  const box = measurePoints(element);
  pointBoxes.set(element.points, box);
  return box;
}

function measurePoints(element: Pick<FreedrawElement, "points">) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of element.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

/** The element with its text anchor moved to another block (the words went there with a split or a join). */
function reanchored(element: FreedrawElement, moved: { block: string; start: number; end: number }): FreedrawElement {
  const data = element.customData?.ensemble;
  const anchor = data?.anchor as TextAnchor;
  return touch({ ...element, customData: { ...element.customData, ensemble: { ...data, anchor: { ...anchor, block: moved.block, start: moved.start, end: moved.end } } } });
}

/** Changed ranges since the last layout pass, in the current document, and whether only others' steps made them. */

/** The nearest scroller above `element`, or the page's. */
function scrollerOf(element: HTMLElement): HTMLElement {
  let scroller: HTMLElement | null = element.parentElement;
  while (scroller && scroller !== document.body) {
    const overflow = getComputedStyle(scroller).overflowY;
    if (overflow === "auto" || overflow === "scroll") return scroller;
    scroller = scroller.parentElement;
  }
  return document.documentElement;
}

/**
 * The page's frame, in the editor body (its positioned parent, through a portal): ink scrolls with the text.
 * Renders nothing until the page's ink has loaded.
 */
function PageInkFrame({ editor, wrapper, placeFreed }: { editor: Editor; wrapper: HTMLElement; placeFreed: { current: ((element: FreedrawElement) => FreedrawElement | null) | null } }) {
  const host = useContext(HostContext);
  const { reflow, replace, penSeen, mode } = useInk();
  const [body, setBody] = useState<HTMLElement | null>(null);
  const editable = Boolean(host?.editable);
  const update = host?.update;
  const frameId = host?.frameId ?? "";
  const scroller = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const found = wrapper.querySelector<HTMLElement>(".block-editor-body");
    scroller.current = found ? scrollerOf(found) : null;
    setBody(found);
  }, [wrapper]);

  // Room below the last block to write in, once a pen is seen or Draw is on (a page without ink is unchanged).
  const room = Boolean(editable && (penSeen || mode === "draw"));
  useEffect(() => {
    if (!body) return;
    if (room) body.dataset.inkRoom = "";
    else delete body.dataset.inkRoom;
    // Keyboard focus is never hidden under the tool row while it shows.
    const target = scroller.current ?? document.documentElement;
    const before = target.style.scrollPaddingTop;
    if (room) target.style.scrollPaddingTop = "64px";
    return () => {
      target.style.scrollPaddingTop = before;
      delete body.dataset.inkRoom;
    };
  }, [body, room]);

  // Block positions, boxes and text are read once per layout pass: frameFor runs once per stroke.
  type Pass = {
    blocks: PageBlock[];
    byId: Map<string, PageBlock>;
    origin: DOMRect;
    column: number;
    area: Box | null;
    boxes: Map<Element, Box | null>;
    texts: Map<Element, ReturnType<typeof blockText>>;
    /** A block's lines (`linesOf`), and a kept line found among them (`findLineMatch`), once per pass. */
    lines: Map<Element, BlockLineAt[]>;
    found: Map<string, LineMatch | null>;
    dirty: Dirty;
  };
  const passes = useMemo(
    () =>
      new LayoutPasses<Pass>((dirty) => {
        if (!body) return null;
        const blocks = pageBlocks(editor.view);
        const origin = body.getBoundingClientRect();
        // Margin ink is kept where it can be seen: the host's area, cut to its scroller's visible box.
        const areaElement = wrapper.closest("[data-ink-area]") ?? wrapper;
        const outer = areaElement.getBoundingClientRect();
        const view = scroller.current && scroller.current !== document.documentElement ? scroller.current.getBoundingClientRect() : { left: 0, right: window.innerWidth };
        const left = Math.max(outer.left, view.left);
        const right = Math.min(outer.right, view.right);
        return {
          blocks,
          byId: new Map(blocks.filter((block) => block.id).map((block) => [block.id!, block])),
          origin,
          column: editor.view.dom.clientWidth || body.clientWidth,
          area: right > left ? { x: left - origin.left, y: outer.top - origin.top, w: right - left, h: outer.height } : null,
          boxes: new Map(),
          texts: new Map(),
          lines: new Map(),
          found: new Map(),
          dirty,
        };
      }),
    [editor, body, wrapper],
  );
  // Placing ink outside the frame's own pass (a stroke ending, Show, a stroke arriving) reads what changed and leaves it.
  const measure = useCallback(() => passes.read(), [passes]);

  // The blocks laid out anew since the frame's last pass: edited, or moved or resized on screen. Ink on the others
  // keeps its place without a question (`reflow`'s `only`); a new column, a new visible area or a change that
  // touched every block (an attribute step, a resize) re-places it all.
  const lastLayout = useRef<{ column: number; area: Box | null; boxes: Map<string, Box> } | null>(null);
  // Marks last placed in another block than the one they name (a split moved their words): until their move is
  // written, the block they name says nothing about where they are, so they are always placed again.
  const unsettled = useRef(new Set<string>());
  // Strokes deleted (erased, or gone with their page) leave the set.
  useEffect(() => {
    const live = new Set((host?.elements ?? []).filter((element) => !element.isDeleted).map((element) => element.id));
    for (const id of unsettled.current) if (!live.has(id)) unsettled.current.delete(id);
  }, [host?.elements]);
  const mayHaveMoved = useCallback((now: Pass): ((anchor: InkAnchor, element: FreedrawElement) => boolean) | undefined => {
    const last = lastLayout.current;
    const boxes = new Map<string, Box>();
    const changed = new Set<string>();
    for (const block of now.blocks) {
      if (block.index < 0 || !block.id) continue;
      const box = boxOf(block.dom, now.origin);
      if (!box) continue;
      boxes.set(block.id, box);
      const before = last?.boxes.get(block.id);
      if (!before || before.x !== box.x || before.y !== box.y || before.w !== box.w || before.h !== box.h || touched(now.dirty, block)) changed.add(block.id);
    }
    const area = now.area;
    const sameArea = last && (last.area === area || (last.area && area && last.area.x === area.x && last.area.y === area.y && last.area.w === area.w && last.area.h === area.h));
    const all = !last || now.dirty.full || last.column !== now.column || !sameArea;
    lastLayout.current = { column: now.column, area, boxes };
    if (all) return undefined;
    return (anchor, element) => {
      const id = anchor.kind === "block" ? anchor.id : anchor.kind === "text" ? anchor.block : null;
      return id === null || changed.has(id) || !boxes.has(id) || unsettled.current.has(element.id);
    };
  }, []);

  // What changed since the last layout pass (`layout-pass.ts`): re-placing every mark on every keystroke would
  // cost a text search per mark. Marks in blocks no change touched move with their block's box instead (`frameFor`).
  const frame = useRef(0);
  useEffect(() => {
    if (!body || !host?.loaded) return;
    // At most one layout pass a frame, however many transactions came.
    const schedule = () => {
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        // The frame's own pass takes what changed; only ink on blocks it touched or moved is re-placed, at once,
        // and drawn again only when a stroke moved.
        const now = passes.take();
        reflow(frameId, now ? mayHaveMoved(now) : undefined);
      });
    };
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return;
      passes.note(transaction);
      // The page's own typing gives ⌘Z back to the editor; ink's own steps (an id, a space grown) do not.
      if (!transaction.getMeta("collab$") && !transaction.getMeta(INK_HOST) && !transaction.getMeta("preventUpdate")) releaseInkUndo(editor);
      schedule();
    };
    // Others' carets are zero-width inline boxes, but a line can wrap at them: the blocks they leave and enter are
    // laid out anew without an edit.
    const caretRanges = (state: EditorState) => remoteCaretsKey.getState(state)?.find().map((caret): [number, number] => [caret.from, caret.to]) ?? [];
    const onCarets = ({ transaction, nextState }: { transaction: Transaction; nextState: EditorState }) => {
      if (transaction.docChanged || !transaction.getMeta(remoteCaretsKey)) return;
      passes.touch([...caretRanges(editor.state), ...caretRanges(nextState)]);
      schedule();
    };
    editor.on("beforeTransaction", onCarets);
    editor.on("transaction", onTransaction);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            passes.noteResize();
            schedule();
          });
    observer?.observe(body);
    observer?.observe(editor.view.dom);
    // Words also move without an edit or a resize: a web font arriving (font-display: swap), or the page's type
    // settings changing (text size, theme). Both re-place all the ink. Other writes to the root's style (an accent,
    // a panel drag that leaves the column alone, this layer's own scroll padding) change no type and move nothing;
    // what changes the column's geometry the ResizeObserver above sees.
    const relaid = () => {
      passes.noteResize();
      schedule();
    };
    const typography = () => {
      const style = getComputedStyle(editor.view.dom);
      return [style.fontFamily, style.fontSize, style.letterSpacing, style.wordSpacing, style.lineHeight].join("|");
    };
    let typed = typography();
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    fonts?.addEventListener?.("loadingdone", relaid);
    const settings =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            const now = typography();
            if (now === typed) return;
            typed = now;
            relaid();
          });
    settings?.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-theme", "data-page-width"] });
    return () => {
      editor.off("transaction", onTransaction);
      editor.off("beforeTransaction", onCarets);
      fonts?.removeEventListener?.("loadingdone", relaid);
      settings?.disconnect();
      observer?.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [editor, body, host?.loaded, reflow, frameId, passes, mayHaveMoved]);

  // A block's text, read once per layout pass.
  const readIn = (now: Pass) => (dom: Element) => {
    let read = now.texts.get(dom);
    if (!read) now.texts.set(dom, (read = blockText(dom)));
    return read;
  };
  const boxIn = (now: Pass, element: Element) => {
    if (!now.boxes.has(element)) now.boxes.set(element, boxOf(element, now.origin));
    return now.boxes.get(element) ?? null;
  };
  // A block's lines, and where a kept line is among them, once per pass: with many notes beside a long list,
  // every stroke on it asks the same questions.
  const linesIn = (now: Pass, block: PageBlock) => {
    let lines = now.lines.get(block.dom);
    if (!lines) now.lines.set(block.dom, (lines = linesOf(block.dom, readIn(now))));
    return lines;
  };
  const lineMatchIn = (now: Pass, block: PageBlock, line: AnchorLine): LineMatch | null => {
    const key = lineKey(block, line);
    let match = now.found.get(key);
    if (match === undefined) now.found.set(key, (match = findLineMatch(linesIn(now, block), line)));
    return match;
  };
  const lineIndexIn = (now: Pass, block: PageBlock, line: AnchorLine) => lineMatchIn(now, block, line)?.index ?? -1;
  /** The top of the line a block anchor keeps, now: "hidden" when it has no layout (a closed toggle's body), undefined when no line is it. */
  const lineTopIn = (now: Pass, block: PageBlock, line: AnchorLine): number | "hidden" | undefined => {
    const index = lineIndexIn(now, block, line);
    const found = linesIn(now, block)[index];
    if (!found) return undefined;
    return boxIn(now, found.dom)?.y ?? "hidden";
  };

  // The page's strokes as the frame has them now, for a new stroke to join the note it is written into: the
  // host's copy, and each change the moment the layer makes it (a quick second stroke comes before a render).
  const elementsNow = useRef<{ from: readonly InkElement[] | null; byId: Map<string, InkElement>; version: number }>({ from: null, byId: new Map(), version: 0 });
  if (host && elementsNow.current.from !== host.elements) {
    elementsNow.current = { from: host.elements, byId: new Map(host.elements.map((element) => [element.id, element])), version: elementsNow.current.version + 1 };
  }
  // The lines handed out in the last moment: one burst of writing (a note's strokes) and strokes moved together (a
  // lasso's, anchored one by one before any is saved) share a line.
  const handedOut = useRef<Array<{ block: string; box: Extent; line: number; at: number }>>([]);
  // Each block's notes where they are drawn now (their frames as `frameFor` gives them, margin clamp included), once
  // per layout pass and change of the page's strokes.
  const frameForNow = useRef<((anchor: InkAnchor, element: FreedrawElement) => InkAnchorFrame) | null>(null);
  const notesNow = useRef<{ pass: Pass | null; version: number; byBlock: Map<string, Array<{ id: string; box: Extent; line: number | null }>> }>({ pass: null, version: -1, byBlock: new Map() });

  // Marks moved to the block their words went to, written once the layout pass is over.
  const moves = useRef(new Map<string, FreedrawElement>());
  const flushMoves = useCallback(() => {
    const list = [...moves.current.values()];
    moves.current.clear();
    if (!list.length) return;
    replace(frameId, list);
    update?.(list, "pointer");
  }, [replace, update, frameId]);

  // Notes whose line the person's own edits left found but less sure (an item added beside it, its words edited),
  // kept again as the line reads now once the editing pauses: the next edit still finds it, and the note never snaps
  // back to where it was drawn. Others' edits write nothing.
  const relinePending = useRef(new Set<string>());
  const relineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRelines = useRef<() => void>(() => {});
  flushRelines.current = () => {
    relineTimer.current = null;
    const ids = [...relinePending.current];
    relinePending.current.clear();
    const now = measure();
    if (!now || !editable) return;
    const list: FreedrawElement[] = [];
    for (const id of ids) {
      const element = elementsNow.current.byId.get(id);
      if (!element || element.isDeleted || !isFreedraw(element)) continue;
      const anchor = element.customData?.ensemble?.anchor;
      if (anchor?.kind !== "block" || !anchor.line) continue;
      const block = now.byId.get(anchor.id);
      const box = block ? boxIn(now, block.dom) : null;
      if (!block || !box) continue;
      const match = lineMatchIn(now, block, anchor.line);
      const lines = linesIn(now, block);
      const lineBox = match && match.rank < 4 && lines.length > 1 ? boxIn(now, lines[match.index]!.dom) : null;
      if (!match || !lineBox) continue;
      const drawnWidth = element.customData?.ensemble?.w;
      const scale = drawnWidth && drawnWidth > 0 ? now.column / drawnWidth : 1;
      const fresh = describeLine(lines, match.index, (lineBox.y - box.y) / scale);
      if (fresh) list.push(relined(element, fresh, fresh.dy - anchor.line.dy));
    }
    if (!list.length) return;
    replace(frameId, list);
    update?.(list, "pointer");
  };
  const relineLater = (id: string) => {
    relinePending.current.add(id);
    if (relineTimer.current) clearTimeout(relineTimer.current);
    relineTimer.current = setTimeout(() => flushRelines.current(), RELINE_MS);
  };
  useEffect(() => () => {
    if (relineTimer.current) clearTimeout(relineTimer.current);
  }, []);

  /**
   * The id of a top-level block the stroke anchors to, naming it now when the page was saved before ids
   * (`#<index>`): one attribute step for the one block, never the whole page at once, out of the undo history.
   */
  const named = useCallback(
    (key: string, blocks: readonly PageBlock[]): string | null => {
      if (!key.startsWith("#")) return key;
      if (!editable) return null;
      const block = blocks.find((item) => item.index === Number(key.slice(1)));
      const node = block ? editor.state.doc.nodeAt(block.pos) : null;
      if (!block || !node) return null;
      const id = newBlockId();
      editor.view.dispatch(editor.state.tr.setNodeAttribute(block.pos, BLOCK_ID_ATTR, id).setMeta("addToHistory", false).setMeta(INK_HOST, true));
      passes.invalidate();
      return id;
    },
    [editor, editable, passes],
  );

  /**
   * A stroke below the last block: the writing space there grows to hold it, or one is added. Its id, or null.
   * Out of the editor's undo history: ⌘Z after the stroke takes the stroke back, and the room stays with its ink.
   */
  const growSpace = useCallback(
    (bounds: InkStrokeShape["bounds"], last: PageBlock, lastBox: Box, column: number): string | null => {
      if (!editable) return null;
      const paragraph = editor.schema.nodes.paragraph;
      if (!paragraph || !(SPACE_ATTR in (paragraph.spec.attrs ?? {})) || column <= 0) return null;
      const isSpace = last.node.type === paragraph && spaceHeight(last.node.attrs[SPACE_ATTR]) !== null;
      if (isSpace) {
        const id = named(keyOf(last), [last]);
        if (!id) return null;
        const needed = Math.min(SPACE_MAX, (bounds.maxY + SPACE_ROOM - lastBox.y) / column);
        if (needed > (last.node.attrs[SPACE_ATTR] as number)) editor.view.dispatch(editor.state.tr.setNodeAttribute(last.pos, SPACE_ATTR, spaceHeight(needed)).setMeta("addToHistory", false).setMeta(INK_HOST, true));
        return id;
      }
      const id = newBlockId();
      const height = Math.min(SPACE_MAX, Math.max(SPACE_MIN, (bounds.maxY + SPACE_ROOM - (lastBox.y + lastBox.h)) / column));
      const end = editor.state.doc.content.size;
      editor.view.dispatch(editor.state.tr.insert(end, paragraph.create({ [BLOCK_ID_ATTR]: id, [SPACE_ATTR]: spaceHeight(height) })).setMeta("addToHistory", false).setMeta(INK_HOST, true));
      return id;
    },
    [editor, editable, named],
  );

  /**
   * Which of a block's lines a stroke beside it keeps (`AnchorLine`, its `dy` measured now), or null for none: the
   * line of a note it belongs to (`sharedLine`: written in the same burst, or overlapping the note), or else the
   * line nearest its middle. So a note written over two of a list's lines stays one, beside its first, and notes
   * written apart beside neighbouring items keep their own. Lines are kept only in a block of more than one.
   */
  const lineFor = (now: Pass, block: PageBlock, bounds: Extent, moving: ReadonlySet<string>): AnchorLine | null => {
    const lines = linesIn(now, block);
    const top = boxIn(now, block.dom);
    if (lines.length < 2 || !top) return null;
    const shared = block.id ? noteLine(now, block, lines, bounds, moving) : undefined;
    if (shared === null) return null;
    const index = shared ?? nearestLine(lines, (bounds.minY + bounds.maxY) / 2, (dom) => boxIn(now, dom));
    const box = lines[index] ? boxIn(now, lines[index].dom) : null;
    const line = box ? describeLine(lines, index, box.y - top.y) : null;
    if (line && block.id) handedOut.current.push({ block: block.id, box: bounds, line: index, at: performance.now() });
    return line;
  };
  /** The line of the note a stroke beside `block` belongs to: an index into `lines`, null for a note on the block itself, undefined for none. */
  const noteLine = (now: Pass, block: PageBlock, lines: readonly BlockLineAt[], bounds: Extent, moving: ReadonlySet<string>): number | null | undefined => {
    const at = performance.now();
    handedOut.current = handedOut.current.filter((given) => at - given.at < BURST_MS);
    const given = handedOut.current.filter((entry) => entry.block === block.id);
    // A burst's note is the strokes handed the same line: a second line of writing joins one of two strokes or more.
    const recent = given.map((entry) => ({ box: entry.box, line: entry.line, recent: true, strokes: given.filter((other) => other.line === entry.line).length }));
    const placed = notesIn(now, block, lines).filter((note) => !moving.has(note.id));
    const heights = [bounds.maxY - bounds.minY, ...recent.map((note) => note.box.maxY - note.box.minY)];
    return sharedLine(bounds, [...recent, ...placed], strokeGroupGap(heights));
  };
  /** The strokes beside `block` where the frame draws them now, each with its line (null for none); strokes whose line is not found are left out. */
  const notesIn = (now: Pass, block: PageBlock, lines: readonly BlockLineAt[]) => {
    const cache = notesNow.current;
    if (cache.pass !== now || cache.version !== elementsNow.current.version) notesNow.current = { pass: now, version: elementsNow.current.version, byBlock: new Map() };
    const known = notesNow.current.byBlock.get(block.id!);
    if (known) return known;
    const notes: Array<{ id: string; box: Extent; line: number | null }> = [];
    for (const element of elementsNow.current.byId.values()) {
      if (element.isDeleted || !isFreedraw(element)) continue;
      const anchor = element.customData?.ensemble?.anchor;
      if (anchor?.kind !== "block" || anchor.id !== block.id) continue;
      const line = anchor.line ? lineIndexIn(now, block, anchor.line) : null;
      if (line !== null && !lines[line]) continue;
      const frame = frameForNow.current?.(anchor, element);
      if (!frame || frame === "hidden" || Array.isArray(frame)) continue;
      notes.push({ id: element.id, box: centreBox(element, placeElement(element, () => frame)), line });
    }
    notesNow.current.byBlock.set(block.id!, notes);
    return notes;
  };

  const anchorFor = useCallback(
    (stroke: InkStrokeShape): InkAnchor | null => {
      const now = measure();
      if (!now) return null;
      const blocks = now.blocks;
      const tops = blocks.filter((block) => block.index >= 0);
      // A mark drawn once per line of its words (a wrapped mark the person moved) goes by every copy: the words
      // under all of them, fitted to the first line, so it is drawn on each line again.
      const copies = stroke.copies ?? [];
      const span = copies.length ? spanOf([stroke.points, ...copies]) : stroke.bounds;
      const words = wordsNear(blocks, now.origin, span);
      const verdict = classifyStroke(stroke, words);
      if (verdict.kind === "mark") {
        const more = copies.map((points) => classifyStroke({ points, highlighter: stroke.highlighter }, words));
        const joined = copies.length > 0 && more.every((one) => one.kind === "mark");
        const marked = joined ? [...new Set([...verdict.words, ...more.flatMap((one) => (one.kind === "mark" ? one.words : []))])].sort((a, b) => a - b) : verdict.words;
        const text = textAnchorFor(words, marked, blocks, now.origin, { read: readIn(now), perLine: joined });
        const id = text ? named(text.block, blocks) : null;
        if (text && id) return { ...text, block: id };
      }
      const boxes = tops.flatMap((block) => {
        const box = boxIn(now, block.dom);
        return box ? [{ id: keyOf(block), ...box }] : [];
      });
      const last = tops.at(-1);
      const lastBox = boxes.at(-1);
      if (last && lastBox && stroke.bounds.minY > lastBox.y + lastBox.h + 2) {
        const grown = growSpace(stroke.bounds, last, lastBox, now.column);
        passes.invalidate();
        if (grown) return { kind: "block", id: grown };
      }
      const { bounds } = stroke;
      const key = blockAnchorFor({ x: bounds.minX, y: bounds.minY, w: bounds.maxX - bounds.minX, h: bounds.maxY - bounds.minY }, boxes);
      // Beside a line inside a block of several (a list item, a quote's line), the ink keeps that line too, read
      // before naming the block (naming can redraw its element).
      const chosen = key ? tops.find((block) => keyOf(block) === key) : undefined;
      const line = chosen ? lineFor(now, chosen, bounds, new Set(stroke.moving ?? [])) : null;
      const id = key ? named(key, blocks) : null;
      return id ? { kind: "block", id, ...(line ? { line } : {}) } : null;
    },
    [measure, named, growSpace, passes],
  );

  // Where each mark was placed last, and its block's box then: a mark in a block no change touched moves with it.
  const placed = useRef(new Map<string, { block: string; box: Box; frame: InkAnchorFrame }>());

  const frameFor = useCallback(
    (anchor: InkAnchor, element: FreedrawElement): InkAnchorFrame => {
      const now = measure();
      if (!now) return null;
      if (anchor.kind === "text") {
        const own = now.byId.get(anchor.block);
        const before = placed.current.get(element.id);
        const box = own ? boxIn(now, own.dom) : null;
        if (own && box && before && before.block === anchor.block && !touched(now.dirty, own)) {
          const dx = box.x - before.box.x;
          const dy = box.y - before.box.y;
          const move = (frame: AnchorFrame): AnchorFrame => ({ ...frame, x: frame.x + dx, y: frame.y + dy });
          const shifted: InkAnchorFrame = !before.frame || before.frame === "hidden" ? before.frame : Array.isArray(before.frame) ? before.frame.map(move) : move(before.frame as AnchorFrame);
          placed.current.set(element.id, { block: anchor.block, box, frame: shifted });
          return shifted;
        }
        const place = textPlace(now.blocks, anchor, element.customData?.ensemble?.at ?? null, now.origin, readIn(now));
        // Only this person's own changes move a mark and save it: others' steps come with their own moves.
        if (place.moved && editable && (now.dirty.local || !now.dirty.remote) && !moves.current.has(element.id)) {
          if (!moves.current.size) queueMicrotask(flushMoves);
          moves.current.set(element.id, reanchored(element, place.moved));
        }
        if (own && box && !place.moved) placed.current.set(element.id, { block: anchor.block, box, frame: place.frame });
        else placed.current.delete(element.id);
        if (place.moved) unsettled.current.add(element.id);
        else unsettled.current.delete(element.id);
        return place.frame;
      }
      if (anchor.kind !== "block") return null;
      const block = now.byId.get(anchor.id);
      if (!block) return null;
      const box = boxIn(now, block.dom);
      if (!box) return "hidden";
      const drawnWidth = element.customData?.ensemble?.w;
      const scale = drawnWidth && drawnWidth > 0 ? now.column / drawnWidth : 1;
      const points = pointsBox(element);
      // Ink beside a line inside the block follows that line (`frame.line`); a line with no layout (in a closed
      // toggle) hides it. A line no longer there leaves the ink where it was drawn in the block: not lost, and
      // never on another line's words.
      const lineTop = anchor.line ? lineTopIn(now, block, anchor.line) : undefined;
      if (lineTop === "hidden") return "hidden";
      if (anchor.line && typeof lineTop === "number" && editable && now.dirty.local && (lineMatchIn(now, block, anchor.line)?.rank ?? 4) < 4) relineLater(element.id);
      // Ink beside a closed toggle's body is shut with it; ink beside its summary stays.
      if (lineTop === undefined && block.node.type.name === "toggleBlock" && block.node.attrs.collapsed) {
        const summary = block.dom.querySelector(".toggle-block-content > :first-child") ?? block.dom.firstElementChild;
        const shown = summary ? boxIn(now, summary) : null;
        if (shown && box.y + (element.y + points.minY) * scale > shown.y + shown.h + 4) return "hidden";
      }
      const frame: AnchorFrame = { x: box.x, y: box.y, w: now.column, ...(lineTop !== undefined ? { line: lineTop } : {}) };
      // Margin ink stays where it can be seen: inside the host's area, cut to its scroller (an iPad's narrow
      // window with the sidebar open, a peek, a phone keep it at the edge rather than off-screen).
      if (now.area) {
        const left = frame.x + (element.x + points.minX) * scale;
        const right = frame.x + (element.x + points.maxX) * scale;
        const areaRight = now.area.x + now.area.w;
        if (right > areaRight && right - left <= now.area.w) frame.x -= right - areaRight;
        else if (left < now.area.x && right - left <= now.area.w) frame.x += now.area.x - left;
      }
      return frame;
    },
    [measure, editable, flushMoves],
  );
  frameForNow.current = frameFor;

  // Show: the stroke anchors to the top-level block nearest where it last was, at today's column width.
  useEffect(() => {
    placeFreed.current = (element) => {
      const now = measure();
      const at = element.customData?.ensemble?.at;
      if (!now || !at) return null;
      let best: { block: PageBlock; box: Box; gap: number } | null = null;
      for (const block of now.blocks) {
        if (block.index < 0 || (!block.id && !editable)) continue;
        const box = boxIn(now, block.dom);
        if (!box) continue;
        const gap = at.y < box.y ? box.y - at.y : at.y > box.y + box.h ? at.y - box.y - box.h : 0;
        if (!best || gap < best.gap) best = { block, box, gap };
      }
      // Only the block chosen is named, if it has no id yet.
      const id = best ? (best.block.id ?? named(keyOf(best.block), now.blocks)) : null;
      if (!best || !id) return null;
      return anchorElement(element, { kind: "block", id }, { x: best.box.x, y: best.box.y, w: now.column }, at);
    };
    return () => {
      placeFreed.current = null;
    };
  });

  const onChange = useCallback(
    (changed: InkElement[], meta: { input: "pen" | "pointer" }) => {
      for (const element of changed) elementsNow.current.byId.set(element.id, element);
      if (changed.length) elementsNow.current.version += 1;
      update?.(changed, meta.input);
    },
    [update],
  );

  return host?.loaded && body
    ? createPortal(
        <InkLayer.Frame id={frameId} elements={host.elements} onChange={editable ? onChange : undefined} anchorFor={anchorFor} frameFor={frameFor} area={() => wrapper} />,
        body,
      )
    : null;
}
