"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { blockAnchorFor, classifyStroke, touch, type AnchorFrame, type StoredElement, type TextAnchor } from "@ensemble/drawing";
import { BLOCK_ID_ATTR, SPACE_ATTR, SPACE_MAX, SPACE_MIN, newBlockId, spaceHeight } from "@ensemble/shared-types/page-blocks";
import type { PageMention } from "@ensemble/shared-types";
import { InkLayer, defaultInkTap, useInk, useLostInk, type FreedrawElement, type InkAnchor, type InkElement, type InkMode, type InkStrokeShape } from "../../ink";
import type { InkAnchorFrame } from "../../ink/store";
import { currentLink } from "@/lib/api";
import type { DrawingRouteKind } from "@/lib/api-draw";
import { SAVE_LABELS, canvasKey } from "@/lib/draw/sync";
import { useDrawingSync } from "@/lib/draw/use-drawing";
import { useModuleState } from "@/lib/use-module";
import { boxOf, keyOf, pageBlocks, textAnchorFor, textPlace, wordsNear, type Box, type PageBlock } from "./anchors";
import { drawKey, setDrawMode, useDrawMode } from "./draw-mode";

/**
 * Ink on a page, a task's page, a project page or meeting notes (docs/stylus-drawing-build.md, D2): the ink
 * layer (`components/ink`) hosted around the block editor. A pen writes with no mode switch; the page's Draw
 * control lets a mouse or a finger draw. Marks on typed words anchor to the words (`text` anchors, found again
 * by their quote after edits, splits and joins), other ink to the block beside it (`block` anchors, scaled
 * with the column). Writing below the last block grows a writing space there. Ink whose block is gone is
 * hidden and listed as lost, with Show and Delete.
 */

/** A page's one frame is keyed as its canvas is (`canvasKey`): known before its drawing exists, so undo keeps its strokes. */
const frameIdOf = (kind: DrawingRouteKind | null, id: string) => canvasKey({ kind: kind ?? "page", id }, 0);
/** Room left below a stroke when it grows a writing space, in CSS pixels. */
const SPACE_ROOM = 24;

const ROUTE_KINDS: Record<string, DrawingRouteKind> = { page: "page", task: "task", project: "project", meeting: "meeting" };
/** How far above the editor's first line the surface takes a pen (a loop around words on the first line starts there). */
const REACH = 24;

type HostValue = {
  frameId: string;
  active: boolean;
  editable: boolean;
  elements: readonly InkElement[];
  loaded: boolean;
  update: (changed: InkElement[], input: "pen" | "pointer") => void;
};
const HostContext = createContext<HostValue | null>(null);

type PageRef = { kind: string; id: string };

/**
 * Wraps the editor body. Without a page (a preview) or with drawings off it only passes its children through
 * an inert surface, so the editor never remounts when the module's state arrives.
 */
type TapRoutes = {
  /** A pen tap on a mention: as its click (ProseMirror opens mentions from mouse events). */
  onMention?: (mention: PageMention) => void;
  /** A pen tap on a link: `click()` on a link inside the editable page does not follow it. */
  navigate?: (href: string) => void;
};

export function PageInk({ page, editable, onMention, navigate, children }: { page?: PageRef; editable: boolean; children: ReactNode } & TapRoutes) {
  if (!page) return <>{children}</>;
  return (
    <PageInkRoot page={page} editable={editable} onMention={onMention} navigate={navigate}>
      {children}
    </PageInkRoot>
  );
}

function PageInkRoot({ page, editable, onMention, navigate, children }: { page: PageRef; editable: boolean; children: ReactNode } & TapRoutes) {
  const drawings = useModuleState("drawings") === true;
  const kind = ROUTE_KINDS[page.kind] ?? null;
  // Public links show ink read only once their read path exists; until then they show none.
  const active = drawings && kind !== null && !currentLink();
  const key = drawKey(page);
  const draw = useDrawMode(active && editable ? key : null);
  const mode: InkMode = active && editable ? (draw ? "draw" : "pen") : "off";
  useEffect(() => () => setDrawMode(key, false), [key]);
  return (
    <InkLayer.Root mode={mode} onModeChange={(next) => setDrawMode(key, next === "draw")}>
      {/* Its own room once it shows (globals.css `.page-ink-dock`), so it never covers the page's first lines. */}
      {active ? <InkLayer.ToolRow className="page-ink-dock" /> : null}
      <PageInkBody kind={active ? kind : null} frameId={frameIdOf(kind, page.id)} id={page.id} editable={editable} onMention={onMention} navigate={navigate} active={active}>
        {children}
      </PageInkBody>
    </InkLayer.Root>
  );
}

function PageInkBody({ kind, frameId, id, editable, active, onMention, navigate, children }: { kind: DrawingRouteKind | null; frameId: string; id: string; editable: boolean; active: boolean; children: ReactNode } & TapRoutes) {
  const { replace, reset, drop, releaseLost, deleteElements } = useInk();
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const { sync, snapshot } = useDrawingSync(kind, kind ? id : null, {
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
    () => ({ frameId, active, editable, elements: snapshot.loaded ? (snapshot.elements as unknown as InkElement[]) : [], loaded: snapshot.loaded, update }),
    [frameId, active, editable, snapshot.loaded, snapshot.elements, update],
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
  // Ink in the page's side margin, and a loop around the first line's words: the surface reaches into the
  // host's padding ([data-ink-area]) and above the first line by as much margin as padding, so nothing moves
  // on screen and a pen there is still on the page.
  const inner = useRef<HTMLDivElement>(null);
  const [gutter, setGutter] = useState(0);
  useEffect(() => {
    const body = inner.current?.firstElementChild;
    const area = inner.current?.closest("[data-ink-area]");
    if (!active || !body || !area || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const outer = area.getBoundingClientRect();
      const box = body.getBoundingClientRect();
      const reach = Math.max(0, Math.floor(Math.min(box.left - outer.left, outer.right - box.right)));
      setGutter(reach);
      // The tool row's dock spans it too (globals.css `.page-ink-dock`): a phone's row needs the full width.
      (area as HTMLElement).style.setProperty("--page-ink-gutter", `${reach}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => {
      observer.disconnect();
      (area as HTMLElement).style.removeProperty("--page-ink-gutter");
    };
  }, [active]);
  const problem = active && snapshot.elements.length && (snapshot.status === "device" || snapshot.status === "failed" || snapshot.status === "off") ? SAVE_LABELS[snapshot.status] : null;
  return (
    <HostContext.Provider value={value}>
      {active && (lost.length || problem) ? (
        <div className="page-ink-status" role="status">
          {lost.length ? (
            <>
              <span>{lost.length === 1 ? "1 mark lost its place" : `${lost.length} marks lost their place`}</span>
              {editable ? (
                <>
                  <button type="button" className="page-ink-action" onClick={() => releaseLost(frameId)}>Show</button>
                  <button type="button" className="page-ink-action" onClick={() => deleteElements(frameId, lost.map((element) => element.id))}>Delete</button>
                </>
              ) : null}
            </>
          ) : null}
          {problem ? <span className={snapshot.status === "failed" ? "text-danger" : undefined}>{problem}</span> : null}
        </div>
      ) : null}
      <InkLayer.Surface className="page-ink-surface" onTap={onTap} style={active ? { marginInline: -gutter, paddingInline: gutter, marginTop: -REACH, paddingTop: REACH } : undefined}>
        <div ref={inner} className="contents">
          {children}
        </div>
      </InkLayer.Surface>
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
function pointsBox(element: Pick<FreedrawElement, "points">) {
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

/**
 * The page's frame, inside the editor body (its positioned parent): ink scrolls with the text. Renders
 * nothing until the page's ink has loaded.
 */
export function PageInkFrame({ editor }: { editor: Editor | null }) {
  const host = useContext(HostContext);
  const { relayout, replace, penSeen, mode } = useInk();
  const [body, setBody] = useState<HTMLElement | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const editable = Boolean(host?.editable);
  const update = host?.update;
  const frameId = host?.frameId ?? "";

  useEffect(() => {
    setBody(anchorRef.current?.closest<HTMLElement>(".block-editor-body") ?? null);
  }, []);

  // Room below the last block to write in, once a pen is seen or Draw is on (a page without ink is unchanged).
  const room = Boolean(host?.active && editable && (penSeen || mode === "draw"));
  useEffect(() => {
    if (!body) return;
    if (room) body.dataset.inkRoom = "";
    else delete body.dataset.inkRoom;
    // Keyboard focus is never hidden under the tool row while it shows.
    let scroller: HTMLElement | null = body.parentElement;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
      scroller = scroller.parentElement;
    }
    const target = scroller && scroller !== document.body ? scroller : document.documentElement;
    const before = target.style.scrollPaddingTop;
    if (room) target.style.scrollPaddingTop = "64px";
    return () => {
      target.style.scrollPaddingTop = before;
      delete body.dataset.inkRoom;
    };
  }, [body, room]);

  // Re-read anchors on every document change (typing, a remote step, a toggle opened) and every resize.
  useEffect(() => {
    if (!editor || !body || !host?.loaded) return;
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged) relayout(frameId);
    };
    editor.on("transaction", onTransaction);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => relayout(frameId));
    observer?.observe(body);
    observer?.observe(editor.view.dom);
    return () => {
      editor.off("transaction", onTransaction);
      observer?.disconnect();
    };
  }, [editor, body, host?.loaded, relayout, frameId]);

  // Block positions are read once per layout pass: frameFor runs once per stroke.
  const pass = useRef<{ blocks: PageBlock[]; byId: Map<string, PageBlock>; origin: DOMRect; column: number; area: Box | null } | null>(null);
  const measure = useCallback(() => {
    if (!editor || !body) return null;
    if (!pass.current) {
      const blocks = pageBlocks(editor.view);
      const origin = body.getBoundingClientRect();
      const areaElement = body.closest(".ink-surface");
      pass.current = {
        blocks,
        byId: new Map(blocks.filter((block) => block.id).map((block) => [block.id!, block])),
        origin,
        column: editor.view.dom.clientWidth || body.clientWidth,
        area: areaElement ? boxOf(areaElement, origin) : { x: 0, y: 0, w: body.clientWidth, h: body.clientHeight },
      };
      queueMicrotask(() => {
        pass.current = null;
      });
    }
    return pass.current;
  }, [editor, body]);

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
   * (`#<index>`): one attribute step for the one block, never the whole page at once.
   */
  const named = useCallback(
    (key: string, blocks: readonly PageBlock[]): string | null => {
      if (!key.startsWith("#")) return key;
      if (!editor || !editable) return null;
      const block = blocks.find((item) => item.index === Number(key.slice(1)));
      const node = block ? editor.state.doc.nodeAt(block.pos) : null;
      if (!block || !node) return null;
      const id = newBlockId();
      editor.view.dispatch(editor.state.tr.setNodeAttribute(block.pos, BLOCK_ID_ATTR, id));
      pass.current = null;
      return id;
    },
    [editor, editable],
  );

  /** A stroke below the last block: the writing space there grows to hold it, or one is added. Its id, or null. */
  const growSpace = useCallback(
    (bounds: InkStrokeShape["bounds"], last: PageBlock, lastBox: Box, column: number): string | null => {
      if (!editor || !editable) return null;
      const paragraph = editor.schema.nodes.paragraph;
      if (!paragraph || !(SPACE_ATTR in (paragraph.spec.attrs ?? {})) || column <= 0) return null;
      const isSpace = last.node.type === paragraph && spaceHeight(last.node.attrs[SPACE_ATTR]) !== null;
      if (isSpace) {
        const id = named(keyOf(last), [last]);
        if (!id) return null;
        const needed = Math.min(SPACE_MAX, (bounds.maxY + SPACE_ROOM - lastBox.y) / column);
        if (needed > (last.node.attrs[SPACE_ATTR] as number)) editor.view.dispatch(editor.state.tr.setNodeAttribute(last.pos, SPACE_ATTR, spaceHeight(needed)));
        return id;
      }
      const id = newBlockId();
      const height = Math.min(SPACE_MAX, Math.max(SPACE_MIN, (bounds.maxY + SPACE_ROOM - (lastBox.y + lastBox.h)) / column));
      const end = editor.state.doc.content.size;
      editor.view.dispatch(editor.state.tr.insert(end, paragraph.create({ [BLOCK_ID_ATTR]: id, [SPACE_ATTR]: spaceHeight(height) })));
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
        const box = boxOf(block.dom, now.origin);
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

  const frameFor = useCallback(
    (anchor: InkAnchor, element: FreedrawElement): InkAnchorFrame => {
      const now = measure();
      if (!now) return null;
      if (anchor.kind === "text") {
        const place = textPlace(now.blocks, anchor, element.customData?.ensemble?.at ?? null, now.origin);
        if (place.moved && editable && !moves.current.has(element.id)) {
          if (!moves.current.size) queueMicrotask(flushMoves);
          moves.current.set(element.id, { element, moved: place.moved });
        }
        return place.frame;
      }
      if (anchor.kind !== "block") return null;
      const block = now.byId.get(anchor.id);
      if (!block) return null;
      const box = boxOf(block.dom, now.origin);
      if (!box) return "hidden";
      const drawnWidth = element.customData?.ensemble?.w;
      const scale = drawnWidth && drawnWidth > 0 ? now.column / drawnWidth : 1;
      const points = pointsBox(element);
      // Ink beside a closed toggle's body is shut with it; ink beside its summary stays.
      if (block.node.type.name === "toggleBlock" && block.node.attrs.collapsed) {
        const summary = block.dom.querySelector(".toggle-block-content > :first-child") ?? block.dom.firstElementChild;
        const shown = summary ? boxOf(summary, now.origin) : null;
        if (shown && box.y + (element.y + points.minY) * scale > shown.y + shown.h + 4) return "hidden";
      }
      const frame: AnchorFrame = { x: box.x, y: box.y, w: now.column };
      // A host with no margin (a peek, a phone) keeps margin ink at the column's edge rather than off-screen.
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

  const onChange = useCallback((changed: InkElement[], meta: { input: "pen" | "pointer" }) => update?.(changed, meta.input), [update]);

  return (
    <>
      <span ref={anchorRef} hidden />
      {host?.active && host.loaded && body ? (
        <InkLayer.Frame
          id={frameId}
          elements={host.elements}
          onChange={editable ? onChange : undefined}
          anchorFor={anchorFor}
          frameFor={frameFor}
          area={() => body.closest(".ink-surface") ?? body}
        />
      ) : null}
    </>
  );
}
