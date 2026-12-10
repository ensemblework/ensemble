"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { anchorElement, blockAnchorFor, classifyStroke, touch, type AnchorFrame, type StoredElement, type TextAnchor } from "@ensemble/drawing";
import { StepMap } from "@tiptap/pm/transform";
import { BLOCK_ID_ATTR, SPACE_ATTR, SPACE_MAX, SPACE_MIN, newBlockId, spaceHeight } from "@ensemble/shared-types/page-blocks";
import type { PageMention } from "@ensemble/shared-types";
import { InkLayer, defaultInkTap, useInk, useInkSurface, useLostInk, type FreedrawElement, type InkAnchor, type InkElement, type InkMode, type InkStrokeShape } from "../../ink";
import type { InkAnchorFrame } from "../../ink/store";
import type { DrawingRouteKind } from "@/lib/api-draw";
import { SAVE_LABELS, canvasKey } from "@/lib/draw/sync";
import { useDrawingSync } from "@/lib/draw/use-drawing";
import { blockText, boxOf, keyOf, pageBlocks, textAnchorFor, textPlace, wordsNear, type Box, type PageBlock } from "./anchors";
import { drawKey, setDrawMode, useDrawMode } from "./draw-mode";
import { lowerInkUndoBase, releaseInkUndo, setInkUndo } from "./ink-undo";
import type { PageInkSlots, PageRef, TapRoutes } from "./page-ink";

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
  const draw = useDrawMode(editable ? key : null);
  const mode: InkMode = editable ? (draw ? "draw" : "pen") : "off";
  useEffect(() => () => setDrawMode(key, false), [key]);
  return (
    <InkLayer.Root mode={mode} onModeChange={(next) => setDrawMode(key, next === "draw")}>
      {/* Floats over the row above the editor (globals.css `.page-ink-dock`): nothing on the page moves when it shows. */}
      {createPortal(<InkLayer.ToolRow className="page-ink-dock" />, slots.dock)}
      <PageInkBody kind={kind} frameId={frameIdOf(kind, page.id)} id={page.id} editable={editable} slots={slots} editor={editor} onMention={onMention} navigate={navigate} />
    </InkLayer.Root>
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
type Dirty = { full: boolean; ranges: Array<[number, number]>; local: boolean; remote: boolean };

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

  // What changed since the last layout pass: re-placing every mark on every keystroke would cost a text search
  // per mark. Marks in blocks no change touched move with their block's box instead (`frameFor`).
  const dirty = useRef<Dirty>({ full: true, ranges: [], local: false, remote: false });
  const frame = useRef(0);
  useEffect(() => {
    if (!body || !host?.loaded) return;
    // At most one layout pass a frame, however many transactions came.
    const schedule = () => {
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        // Re-placed at once, and drawn again only when a stroke moved.
        reflow(frameId);
      });
    };
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return;
      const state = dirty.current;
      state.ranges = state.ranges.map(([from, to]) => [transaction.mapping.map(from, -1), transaction.mapping.map(to, 1)]);
      transaction.mapping.maps.forEach((map, index) => {
        map.forEach((_oldStart, _oldEnd, start, end) => {
          let from = start;
          let to = end;
          for (const later of transaction.mapping.maps.slice(index + 1)) {
            from = later.map(from, -1);
            to = later.map(to, 1);
          }
          state.ranges.push([from, to]);
        });
      });
      // An attribute step maps nothing: the block it changed is touched all the same.
      if (!transaction.mapping.maps.some((map) => map !== StepMap.empty)) state.full = true;
      const remote = Boolean(transaction.getMeta("collab$"));
      if (remote) state.remote = true;
      else state.local = true;
      // The page's own typing gives ⌘Z back to the editor; ink's own steps (an id, a space grown) do not.
      if (!remote && !transaction.getMeta(INK_HOST) && !transaction.getMeta("preventUpdate")) releaseInkUndo(editor);
      schedule();
    };
    editor.on("transaction", onTransaction);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            dirty.current.full = true;
            schedule();
          });
    observer?.observe(body);
    observer?.observe(editor.view.dom);
    return () => {
      editor.off("transaction", onTransaction);
      observer?.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [editor, body, host?.loaded, reflow, frameId]);

  // Block positions, boxes and text are read once per layout pass: frameFor runs once per stroke.
  type Pass = {
    blocks: PageBlock[];
    byId: Map<string, PageBlock>;
    origin: DOMRect;
    column: number;
    area: Box | null;
    boxes: Map<Element, Box | null>;
    texts: Map<Element, ReturnType<typeof blockText>>;
    dirty: Dirty;
  };
  const pass = useRef<Pass | null>(null);
  const measure = useCallback((): Pass | null => {
    if (!body) return null;
    if (!pass.current) {
      const blocks = pageBlocks(editor.view);
      const origin = body.getBoundingClientRect();
      // Margin ink is kept where it can be seen: the host's area, cut to its scroller's visible box.
      const areaElement = wrapper.closest("[data-ink-area]") ?? wrapper;
      const outer = areaElement.getBoundingClientRect();
      const view = scroller.current && scroller.current !== document.documentElement ? scroller.current.getBoundingClientRect() : { left: 0, right: window.innerWidth };
      const left = Math.max(outer.left, view.left);
      const right = Math.min(outer.right, view.right);
      const taken = dirty.current;
      dirty.current = { full: false, ranges: [], local: false, remote: false };
      pass.current = {
        blocks,
        byId: new Map(blocks.filter((block) => block.id).map((block) => [block.id!, block])),
        origin,
        column: editor.view.dom.clientWidth || body.clientWidth,
        area: right > left ? { x: left - origin.left, y: outer.top - origin.top, w: right - left, h: outer.height } : null,
        boxes: new Map(),
        texts: new Map(),
        dirty: taken,
      };
      queueMicrotask(() => {
        pass.current = null;
      });
    }
    return pass.current;
  }, [editor, body, wrapper]);
  const boxIn = (now: Pass, element: Element) => {
    if (!now.boxes.has(element)) now.boxes.set(element, boxOf(element, now.origin));
    return now.boxes.get(element) ?? null;
  };

  // Marks moved to the block their words went to, written once the layout pass is over.
  const moves = useRef(new Map<string, { element: FreedrawElement; moved: { block: string; start: number; end: number } }>());
  const flushMoves = useCallback(() => {
    const list = [...moves.current.values()].map(({ element, moved }) => reanchored(element, moved));
    moves.current.clear();
    if (!list.length) return;
    replace(frameId, list);
    update?.(list, "pointer");
  }, [replace, update, frameId]);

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
      pass.current = null;
      return id;
    },
    [editor, editable],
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

  const anchorFor = useCallback(
    (stroke: InkStrokeShape): InkAnchor | null => {
      const now = measure();
      if (!now) return null;
      const blocks = now.blocks;
      const tops = blocks.filter((block) => block.index >= 0);
      const words = wordsNear(blocks, now.origin, stroke.bounds);
      const verdict = classifyStroke(stroke, words);
      if (verdict.kind === "mark") {
        const text = textAnchorFor(words, verdict, blocks);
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
        pass.current = null;
        if (grown) return { kind: "block", id: grown };
      }
      const { bounds } = stroke;
      const key = blockAnchorFor({ x: bounds.minX, y: bounds.minY, w: bounds.maxX - bounds.minX, h: bounds.maxY - bounds.minY }, boxes);
      const id = key ? named(key, blocks) : null;
      return id ? { kind: "block", id } : null;
    },
    [measure, named, growSpace],
  );

  // Where each mark was placed last, and its block's box then: a mark in a block no change touched moves with it.
  const placed = useRef(new Map<string, { block: string; box: Box; frame: InkAnchorFrame }>());
  const touchedBlock = (now: Pass, block: PageBlock) => now.dirty.full || now.dirty.ranges.some(([from, to]) => from <= block.pos + block.node.nodeSize && to >= block.pos);

  const frameFor = useCallback(
    (anchor: InkAnchor, element: FreedrawElement): InkAnchorFrame => {
      const now = measure();
      if (!now) return null;
      if (anchor.kind === "text") {
        const own = now.byId.get(anchor.block);
        const before = placed.current.get(element.id);
        const box = own ? boxIn(now, own.dom) : null;
        if (own && box && before && before.block === anchor.block && !touchedBlock(now, own)) {
          const shifted = before.frame && before.frame !== "hidden" ? { ...before.frame, x: before.frame.x + box.x - before.box.x, y: before.frame.y + box.y - before.box.y } : before.frame;
          placed.current.set(element.id, { block: anchor.block, box, frame: shifted });
          return shifted;
        }
        const place = textPlace(now.blocks, anchor, element.customData?.ensemble?.at ?? null, now.origin, (dom) => {
          let read = now.texts.get(dom);
          if (!read) now.texts.set(dom, (read = blockText(dom)));
          return read;
        });
        // Only this person's own changes move a mark and save it: others' steps come with their own moves.
        if (place.moved && editable && (now.dirty.local || !now.dirty.remote) && !moves.current.has(element.id)) {
          if (!moves.current.size) queueMicrotask(flushMoves);
          moves.current.set(element.id, { element, moved: place.moved });
        }
        if (own && box && !place.moved) placed.current.set(element.id, { block: anchor.block, box, frame: place.frame });
        else placed.current.delete(element.id);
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
      // Ink beside a closed toggle's body is shut with it; ink beside its summary stays.
      if (block.node.type.name === "toggleBlock" && block.node.attrs.collapsed) {
        const summary = block.dom.querySelector(".toggle-block-content > :first-child") ?? block.dom.firstElementChild;
        const shown = summary ? boxIn(now, summary) : null;
        if (shown && box.y + (element.y + points.minY) * scale > shown.y + shown.h + 4) return "hidden";
      }
      const frame: AnchorFrame = { x: box.x, y: box.y, w: now.column };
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

  // Show: the stroke anchors to the top-level block nearest where it last was, at today's column width.
  useEffect(() => {
    placeFreed.current = (element) => {
      const now = measure();
      const at = element.customData?.ensemble?.at;
      if (!now || !at) return null;
      let best: { id: string; box: Box; gap: number } | null = null;
      for (const block of now.blocks) {
        if (block.index < 0) continue;
        const box = boxIn(now, block.dom);
        const id = block.id ?? (editable ? named(keyOf(block), now.blocks) : null);
        if (!box || !id) continue;
        const gap = at.y < box.y ? box.y - at.y : at.y > box.y + box.h ? at.y - box.y - box.h : 0;
        if (!best || gap < best.gap) best = { id, box, gap };
      }
      if (!best) return null;
      return anchorElement(element, { kind: "block", id: best.id }, { x: best.box.x, y: best.box.y, w: now.column }, at);
    };
    return () => {
      placeFreed.current = null;
    };
  });

  const onChange = useCallback((changed: InkElement[], meta: { input: "pen" | "pointer" }) => update?.(changed, meta.input), [update]);

  return host?.loaded && body
    ? createPortal(
        <InkLayer.Frame id={frameId} elements={host.elements} onChange={editable ? onChange : undefined} anchorFor={anchorFor} frameFor={frameFor} area={() => wrapper} />,
        body,
      )
    : null;
}
