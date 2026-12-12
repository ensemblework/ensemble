"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PenLine } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { INK_PAGE_BUDGET, pageLimit, type StoredElement } from "@ensemble/drawing";
import type { FileFormat } from "@ensemble/shared-types";
import { InkLayer, useFinePointer, useInk, useInkBusy, type InkElement, type InkMode } from "@/components/ink";
import { useToast } from "@/components/toast";
import { drawApi, type DrawApi, type DrawingChangedNotice, type DrawingTarget } from "@/lib/api-draw";
import { canvasKey, SAVE_LABELS, type SaveStatus } from "@/lib/draw/sync";
import { useDrawingSync } from "@/lib/draw/use-drawing";
import { DRAWING_CHANGED_EVENT, LIVE_REOPENED_EVENT } from "@/lib/events";
import { cx } from "@/components/ui";
import { FileInkContext, INK_ROW_SPACE, useFileInk, type FileInkParts, type FileInkValue, type InkPages, type InkReadiness, type PageSize, type PageState } from "./file-ink-context";
import { useInkRowHide } from "@/components/drawing-tools";

export { FileInkDock, FileInkSurface, FilePageInk, INK_PAGES_MAX, INK_ROW_SPACE, useFileInk, useInkRowSpace, useKeptPage, type InkPages, type InkReadiness, type PageSize } from "./file-ink-context";

/**
 * Annotation on a file's own screen (docs/stylus-drawing-build.md, D5): the ink layer over the viewers that
 * already show the file, one bounded frame per rendered page or slide in that page's own units (PDF points,
 * image pixels, slide units). The viewer keeps its own scroll and zoom; the frame stretches with the page, and
 * the pen's width is chosen on screen (`screenWidth`), so a phone photo and a PDF get the same stroke. The ink
 * is stored against the file (`/api/drawings/file/:id`), one drawing page per source page; nothing is
 * uploaded and the original is never touched.
 */

/** Raster pictures the preview shows. SVG is not a bitmap and ico is an icon; HEIC and TIFF have no preview. */
const RASTER = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"]);

/** Whether a file can be annotated: a PDF, a raster picture, or a PowerPoint deck the preview can show. */
export function annotatable(format: FileFormat): boolean {
  if (!format.preview) return false;
  return format.ext === "pdf" || format.ext === "pptx" || (format.kind === "image" && RASTER.has(format.ext));
}

/** How long one read of the file's drawing serves every page's sync before it is read again. */
const DOCUMENT_FRESH_MS = 10_000;

const WORST: readonly SaveStatus[] = ["failed", "off", "device", "saving", "saved"];

type DocumentRead = Awaited<ReturnType<DrawApi["document"]>>;
/**
 * `opened`: the copy `open` answered, from before the first stroke was written: it answers page reads only.
 * `resumed`: the read a resume started, while the event that started it is still being handled (see `resume`).
 */
export type ClientState = {
  cache: { at: number; value: DocumentRead; opened?: boolean } | null;
  reading: Promise<DocumentRead> | null;
  resumed: Promise<DocumentRead> | null;
  pages: InkPages | null;
  made: () => void;
};

export type FileClient = DrawApi & {
  /**
   * Back online, back in view, or the stream reopened: one new read of the file's drawing, which the kept pages'
   * catch-ups started by the same event share (each page's listener runs after this one, in the same dispatch).
   * Returns that read; null when a resume in this dispatch already started one.
   */
  resume(): Promise<DocumentRead> | null;
};

/**
 * The drawing routes as every page of one file shares them: one read of the file's drawing serves every page's
 * page read for a few seconds (a notice for the file drops it), a page with no marks starts empty without a read,
 * and the first stroke's `open` waits for every page's size only then.
 */
export function fileClient(base: DrawApi, fileId: string, state: ClientState, defer: (run: () => void) => void = (run) => void setTimeout(run, 0)): FileClient {
  const mine = (target: DrawingTarget) => target.kind === "file" && target.id === fileId;
  const fresh = () => (state.cache && Date.now() - state.cache.at < DOCUMENT_FRESH_MS ? state.cache.value : null);
  // Reads are numbered: an older read answering late never replaces a newer one's copy.
  let started = 0;
  let cached = 0;
  const read = (target: DrawingTarget) => {
    const number = ++started;
    const reading = base.document(target).then((value) => {
      if (number > cached) {
        cached = number;
        state.cache = { at: Date.now(), value };
      }
      return value;
    });
    state.reading = reading;
    const done = () => {
      if (state.reading === reading) state.reading = null;
    };
    reading.then(done, done);
    return reading;
  };
  return {
    ...base,
    document: (target) => {
      if (!mine(target)) return base.document(target);
      // Right after `open` the copy it answered lists every page empty, the first stroke's included: read again.
      const hit = state.cache?.opened ? null : fresh();
      if (hit) return Promise.resolve(hit);
      return state.reading ?? read(target);
    },
    resume: () => {
      if (state.resumed) return null;
      // A new read, never one already on its way: that one may have been answered before what the resume is for.
      state.cache = null;
      const reading = read({ kind: "file", id: fileId });
      state.resumed = reading;
      defer(() => {
        if (state.resumed === reading) state.resumed = null;
      });
      return reading;
    },
    open: async (target, pages) => {
      if (!mine(target)) return base.open(target, pages);
      const sizes = pages ?? (state.pages ? await state.pages() : undefined);
      const made = await base.open(target, sizes ? [...sizes] : undefined);
      state.cache = { at: Date.now(), value: made, opened: true };
      state.made();
      return made;
    },
    // A resume's own catch-ups (started in the same event as its read) share that read: a page whose seq has not
    // moved since this tab's needs no request of its own. Every other catch-up (a notice, a write that skipped a
    // seq, one queued behind another) asks the server at once: a read made earlier says nothing about what it is for.
    changes: async (target, pageId, since) => {
      const resumed = mine(target) ? state.resumed : null;
      if (!resumed) return base.changes(target, pageId, since);
      const shared = await resumed.catch(() => null);
      const page = shared?.document?.pages.find((each) => each.id === pageId);
      if (page && page.seq <= since) return { seq: since, elements: [] };
      return base.changes(target, pageId, since);
    },
    page: (target, pageId) => {
      const hit = mine(target) ? fresh() : null;
      const page = hit?.document?.pages.find((each) => each.id === pageId);
      // What the server would answer for a page with no live marks: none, at the page's seq (later marks arrive by catch-up).
      if (hit?.document && page && page.elementCount === 0) {
        return Promise.resolve({ document: hit.document, page: { ...page, settings: {}, approxBytes: 0, sweptThroughSeq: 0, budget: { elements: INK_PAGE_BUDGET, limit: pageLimit("file") } }, seq: page.seq, elements: [] });
      }
      return base.page(target, pageId);
    },
  };
}

export type FileAnnotationProps = {
  fileId: string;
  /** Drawing is on here (the `drawings` module). Off, the preview renders the same, with no ink. */
  enabled: boolean;
  mode: InkMode;
  onModeChange: (mode: InkMode) => void;
  /** Whether the open viewer can take ink, for the file bar's Annotate. */
  onReadiness?: (readiness: InkReadiness) => void;
  className?: string;
  children: ReactNode;
};

/**
 * Holds one file's ink: the ink layer's root (tools, undo, selection) around the preview, a status line above
 * it, the pages that already have marks, and the viewer's page sizes for when the file's drawing is made on the
 * first stroke. The tree is the same with drawing on or off, so the preview never mounts twice.
 */
export function FileAnnotation({ fileId, enabled, mode, onModeChange, onReadiness, className, children }: FileAnnotationProps) {
  const queryClient = useQueryClient();
  const target = useMemo<DrawingTarget>(() => ({ kind: "file", id: fileId }), [fileId]);
  const queryKey = useMemo(() => ["drawing", "file", fileId], [fileId]);
  const state = useRef<ClientState>({ cache: null, reading: null, resumed: null, pages: null, made: () => undefined });
  state.current.made = () => void queryClient.invalidateQueries({ queryKey });
  const client = useMemo(() => fileClient(drawApi, fileId, state.current), [fileId]);
  const drawing = useQuery({ queryKey, queryFn: () => client.document(target), staleTime: 30_000, enabled });

  // A notice for this file (another tab, another person) drops the shared read before any page's sync reads it
  // (capture runs first), and reads the drawing again for the pages with marks and the changed-file notice: a new
  // read, not one already on its way, which may have been answered before the write the notice is for.
  useEffect(() => {
    if (!enabled) return;
    const onNotice = (event: Event) => {
      const notice = (event as CustomEvent<DrawingChangedNotice>).detail;
      if (notice?.kind !== "file" || notice.id !== fileId) return;
      state.current.cache = null;
      state.current.reading = null;
      void queryClient.invalidateQueries({ queryKey });
    };
    window.addEventListener(DRAWING_CHANGED_EVENT, onNotice, true);
    return () => window.removeEventListener(DRAWING_CHANGED_EVENT, onNotice, true);
  }, [enabled, fileId, queryClient, queryKey]);

  // Back online, back in view, or the stream reopened: every kept page's sync catches up. One read of the drawing
  // goes first (capture runs before their listeners), and each page asks for its rows only if its seq moved. The
  // read also refreshes which pages have marks and the changed-file notice. With no page's ink on screen there is
  // nothing to catch up: the query refreshes itself as usual.
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (!document.querySelector(`[data-ink-frame^="${CSS.escape(`file:${fileId}:`)}"]`)) return;
      const reading = client.resume();
      reading?.then((value) => queryClient.setQueryData(queryKey, value)).catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener(LIVE_REOPENED_EVENT, refresh, true);
    window.addEventListener("online", refresh, true);
    document.addEventListener("visibilitychange", onVisibility, true);
    return () => {
      window.removeEventListener(LIVE_REOPENED_EVENT, refresh, true);
      window.removeEventListener("online", refresh, true);
      document.removeEventListener("visibilitychange", onVisibility, true);
    };
  }, [enabled, client, fileId, queryClient, queryKey]);

  const inked = useMemo(() => {
    const pages = drawing.data?.document?.pages ?? [];
    return new Set(pages.filter((page) => page.elementCount > 0 && page.sourcePageIndex !== null).map((page) => page.sourcePageIndex!));
  }, [drawing.data]);
  const [keep, setKeep] = useState<ReadonlySet<number>>(() => new Set());
  const keepPage = useCallback((page: number) => setKeep((now) => (now.has(page) ? now : new Set(now).add(page))), []);
  const [readiness, setReadiness] = useState<InkReadiness>("unknown");
  const setPages = useCallback((pages: InkPages | null) => {
    state.current.pages = pages;
    setReadiness(pages === null ? "unknown" : pages === false ? "none" : "ready");
  }, []);
  const readinessRef = useRef(onReadiness);
  readinessRef.current = onReadiness;
  useEffect(() => readinessRef.current?.(enabled ? readiness : "none"), [enabled, readiness]);

  const [states, setStates] = useState<ReadonlyMap<number, PageState>>(() => new Map());
  const report = useCallback((page: number, next: PageState | null) => {
    setStates((now) => {
      const was = now.get(page);
      if (next ? was?.status === next.status && was.reason === next.reason : !was) return now;
      const copy = new Map(now);
      if (next) copy.set(page, next);
      else copy.delete(page);
      return copy;
    });
  }, []);
  const [rowShown, setRowShown] = useState(false);
  const changed = (drawing.data?.document?.sourceChanged ?? false) && inked.size > 0;
  const value = useMemo<FileInkValue>(
    () => ({ fileId, mode, inked, keep, keepPage, setPages, ready: readiness === "ready", changed, rowShown, client, report, parts: PARTS }),
    [fileId, mode, inked, keep, keepPage, setPages, readiness, changed, rowShown, client, report],
  );
  return (
    <FileInkContext.Provider value={enabled ? value : null}>
      <InkLayer.Root mode={enabled ? mode : "off"} onModeChange={onModeChange}>
        {enabled ? <RowWatch onChange={setRowShown} /> : null}
        <div
          className={cx("flex min-h-0 flex-col", className)}
          onKeyDown={(event) => {
            // Esc stops Annotate wherever focus is in the viewer (its scroller, a slide), not only on the ink.
            if (event.key === "Escape" && enabled && mode === "draw" && !event.defaultPrevented) onModeChange("pen");
          }}
        >
          <FileInkStatus states={states} changed={enabled && changed} />
          {children}
        </div>
      </InkLayer.Root>
    </FileInkContext.Provider>
  );
}

/**
 * Reports whether the viewers leave room for the tool row. The row itself shows at the first pen contact, but
 * its room is taken only once that stroke has ended: moving the page under the tip would bend the stroke.
 */
function RowWatch({ onChange }: { onChange: (shown: boolean) => void }) {
  const ink = useInk();
  const busy = useInkBusy();
  // Room above the pages only for the row at the top: moved to the bottom or a side, it floats over them.
  const shown = ink.mode !== "off" && (ink.penSeen || ink.mode === "draw") && ink.bar.dock === "top";
  // A pen first seen in this visit takes the row's room only once it has drawn, erased or moved ink on a page (a
  // gesture ran): one that lands outside every page (a margin, the toolbar) leaves the layout as it is. A pen
  // remembered from earlier in the session takes it at once.
  const penSeen = useRef(ink.penSeen);
  useLayoutEffect(() => {
    penSeen.current = ink.penSeen;
  });
  const [firstHere, setFirstHere] = useState(false);
  const [gestured, setGestured] = useState(false);
  useEffect(() => {
    // Capture on the window runs before the ink layer marks the pen seen.
    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "pen" && !penSeen.current) setFirstHere(true);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, []);
  useEffect(() => {
    if (busy) setGestured(true);
  }, [busy]);
  useEffect(() => {
    if (!shown) onChange(false);
    else if (!busy && (ink.mode === "draw" || !firstHere || gestured)) onChange(true);
  }, [shown, busy, ink.mode, firstHere, gestured, onChange]);
  return null;
}

/**
 * One quiet line above the viewer, in the page flow: the worst save state of the pages (failed, then turned
 * off, then kept on this device) and the changed-file notice. The live region is always there, so a screen
 * reader hears what is put in it.
 */
function FileInkStatus({ states, changed }: { states: ReadonlyMap<number, PageState>; changed: boolean }) {
  let worst: PageState | null = null;
  for (const state of states.values()) if (!worst || WORST.indexOf(state.status) < WORST.indexOf(worst.status)) worst = state;
  const save = worst && (worst.status === "failed" || worst.status === "off" || worst.status === "device") ? worst : null;
  const lines = [
    save ? `${SAVE_LABELS[save.status]}${save.status === "failed" && save.reason ? `: ${save.reason}` : save.status === "device" ? ". Your marks go up when you are back online." : "."}` : null,
    changed ? "This file changed after these marks were made, so they may not line up." : null,
  ].filter(Boolean);
  return (
    <p
      role="status"
      aria-live="polite"
      className={cx("shrink-0 text-[12.5px]", lines.length ? "border-b border-line bg-panel px-3 py-1.5 text-muted" : "sr-only")}
      data-file-ink-status={save ? save.status : undefined}
      data-file-ink-changed={changed ? "" : undefined}
    >
      {lines.join(" ")}
    </p>
  );
}

/** The input surface around the viewer's content (`FileInkSurface` renders it while annotating). */
function InkSurfacePart({ children, className }: { children: ReactNode; className?: string }) {
  return <InkLayer.Surface className={className}>{children}</InkLayer.Surface>;
}

/** The viewer the row docks at the edges of: the positioned parent of its holder. */
const viewerOf = (dock: HTMLElement) => dock.parentElement?.parentElement ?? null;

/** The tool row floating over the top of a viewer, outside its scroller, so it never scrolls away. Its parent is positioned. */
function InkDockPart() {
  const extras = useInkRowHide();
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
      <InkLayer.ToolRow context="file" area={viewerOf} {...extras} />
    </div>
  );
}

const NO_ELEMENTS: readonly InkElement[] = [];

/**
 * Ink on one source page (0-based `page`), in the page's own units (`size`). Its parent is the rendered
 * page (positioned); the frame stretches over it, so the viewer's zoom scales the ink with the page. A viewer
 * mounts it while the page is near the screen or kept (`keep`).
 */
function PageInkPart({ page, size }: { page: number; size: PageSize }) {
  const ink = useFileInk();
  if (!ink || !ink.ready || (ink.mode === "off" && !ink.inked.has(page))) return null;
  return <PageFrame ink={ink} page={page} size={size} />;
}

/** The parts `FileAnnotation` hands the viewers through the context (file-ink-context.ts). */
const PARTS: FileInkParts = { Surface: InkSurfacePart, Dock: InkDockPart, PageInk: PageInkPart };

type Box = { top: number; right: number; bottom: number; left: number };

/**
 * Where a frame can be seen: the window, cut to each scrolling box around it (the viewer's scroller, the screen's),
 * less the tool row's room at the top of the viewer while it shows. Pure, so it is tested without a layout.
 */
export function seenArea(window: Box, scrollers: readonly Box[], rowSpace: number): Box {
  const area = { ...window };
  for (const box of scrollers) {
    area.top = Math.max(area.top, box.top);
    area.right = Math.min(area.right, box.right);
    area.bottom = Math.min(area.bottom, box.bottom);
    area.left = Math.max(area.left, box.left);
  }
  // The row floats over the top of the nearest scroller (the viewer's).
  if (scrollers.length) area.top = Math.max(area.top, scrollers[0]!.top + rowSpace);
  return area;
}

/** Whether no part of a box shows in an area. */
export function outside(box: Box, area: Box): boolean {
  return box.bottom <= area.top || box.top >= area.bottom || box.right <= area.left || box.left >= area.right;
}

/** The boxes that scroll around an element (the viewer's scroller first), nearest first. */
function scrollersOf(element: Element): Box[] {
  const boxes: Box[] = [];
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`)) boxes.push(node.getBoundingClientRect());
  }
  return boxes;
}

/** "page" or "slide" when a frame is out of view (a slide waiting off-screen, a page scrolled away or under the file bar or the tool row), else null. */
function outOfView(frameId: string, rowSpace: number): "page" | "slide" | null {
  if (typeof document === "undefined") return null;
  const frame = document.querySelector(`[data-ink-frame="${CSS.escape(frameId)}"]`);
  if (!frame) return null;
  const slide = frame.closest("[data-slide-ink]");
  const view = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
  const hidden = getComputedStyle(slide ?? frame).visibility === "hidden" || outside(frame.getBoundingClientRect(), seenArea(view, scrollersOf(frame), rowSpace));
  return hidden ? (slide ? "slide" : "page") : null;
}

function PageFrame({ ink, page, size }: { ink: FileInkValue; page: number; size: PageSize }) {
  const { replace, reset, drop } = useInk();
  const toast = useToast();
  const frameId = canvasKey({ kind: "file", id: ink.fileId }, page);
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const { sync, snapshot } = useDrawingSync("file", ink.fileId, {
    pageIndex: page,
    client: ink.client,
    onRemote: (elements) => replace(frameId, elements as InkElement[]),
    onReset: (elements) => reset(frameId, elements as InkElement[]),
    onRefused: (refusals) => {
      drop(frameId, refusals.map((refusal) => refusal.id));
      if (refusals[0]) toast(`Couldn't keep that ink: ${refusals[0].reason}`, { tone: "error" });
    },
    lastInput: () => lastInput.current,
  });
  const { report, keepPage } = ink;
  const status = snapshot.loaded ? snapshot.status : null;
  useEffect(() => {
    report(page, status ? { status, reason: snapshot.reason } : null);
  }, [report, page, status, snapshot.reason]);
  useEffect(() => () => report(page, null), [report, page]);
  useEffect(() => {
    if (snapshot.unsent > 0) keepPage(page);
  }, [snapshot.unsent, keepPage, page]);
  // A stroke before the sync exists would stay on screen and never be saved: the frame waits for it.
  if (!sync) return null;
  return (
    <InkLayer.Frame
      id={frameId}
      elements={snapshot.loaded ? (snapshot.elements as readonly InkElement[]) : NO_ELEMENTS}
      onChange={(changed, meta) => {
        lastInput.current = meta.input;
        keepPage(page);
        sync.update(changed as unknown as StoredElement[]);
        // Undo and redo reach pages out of view (a page scrolled away, a slide left behind): say where it went.
        if (meta.source) {
          const where = outOfView(frameId, ink.rowShown ? INK_ROW_SPACE : 0);
          if (where) toast(`${meta.source === "undo" ? "Undid" : "Redid"} a mark on ${where} ${page + 1}.`);
        }
      }}
      size={size}
      screenWidth
      scheme="light"
    />
  );
}

/** The file bar's Annotate control: on, a mouse or a finger draws too; a pen draws either way. Esc turns it off. */
export function AnnotateButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  // The Esc hint only where there is a keyboard's pointer: VoiceOver on an iPad would read it out.
  const keys = useFinePointer();
  return (
    <button
      type="button"
      className="btn h-8 px-2.5"
      aria-pressed={active}
      data-annotate
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === "Escape" && active) {
          event.preventDefault();
          onToggle();
        }
      }}
      title={active ? (keys ? "Stop annotating (Esc)" : "Stop annotating") : "Annotate: draw and highlight on the pages with a mouse or a finger. A pen draws without this."}
    >
      <PenLine size={14} aria-hidden />
      <span className="max-lg:sr-only">Annotate</span>
    </button>
  );
}
