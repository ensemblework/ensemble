"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PenLine } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { INK_PAGE_BUDGET, pageLimit, type StoredElement } from "@ensemble/drawing";
import type { FileFormat } from "@ensemble/shared-types";
import { InkLayer, useInk, type InkElement, type InkMode } from "@/components/ink";
import { useToast } from "@/components/toast";
import { drawApi, type DrawApi, type DrawingChangedNotice, type DrawingTarget } from "@/lib/api-draw";
import { canvasKey, SAVE_LABELS, type SaveStatus } from "@/lib/draw/sync";
import { useDrawingSync } from "@/lib/draw/use-drawing";
import { DRAWING_CHANGED_EVENT } from "@/lib/events";
import { cx } from "@/components/ui";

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

/** Pages a file's ink can be stored for (the drawing routes' FILE_PAGES_MAX); a longer PDF takes no ink. */
export const INK_PAGES_MAX = 2_000;
/** Room the tool row takes over the top of a viewer while it shows: the stage is padded by it. */
export const INK_ROW_SPACE = 56;
/** How long one read of the file's drawing serves every page's sync before it is read again. */
const DOCUMENT_FRESH_MS = 10_000;

/** A page's size in its own units. */
export type PageSize = { width: number; height: number };
/**
 * What a viewer tells the annotation: every page's size, read only when the first stroke makes the file's
 * drawing; or `false` when it cannot take ink (more pages than INK_PAGES_MAX, or a preview that failed).
 */
export type InkPages = (() => Promise<readonly PageSize[]>) | false;
/** Whether the open viewer can take ink: not yet known, yes, or no. */
export type InkReadiness = "unknown" | "ready" | "none";

type PageState = { status: SaveStatus; reason: string | null };
const WORST: readonly SaveStatus[] = ["failed", "off", "device", "saving", "saved"];

type FileInkValue = {
  fileId: string;
  /** `pen`: a pen draws and everything else reads the file; `draw`: Annotate is on, a mouse draws too; `off`: read only. */
  mode: InkMode;
  /** Source pages (0-based) that already have ink, so frames mount there even when no one can draw. */
  inked: ReadonlySet<number>;
  /** Pages drawn on in this visit or with unsent marks: their frames stay mounted when they scroll away, so undo and retries keep working. */
  keep: ReadonlySet<number>;
  keepPage: (page: number) => void;
  setPages: (pages: InkPages | null) => void;
  ready: boolean;
  /** The original changed after these marks were made (its hash differs from the drawing's). */
  changed: boolean;
  /** Whether the tool row shows over the top of the viewer (a pen was seen, or Annotate is on). */
  rowShown: boolean;
  client: DrawApi;
  report: (page: number, state: PageState | null) => void;
};

const FileInkContext = createContext<FileInkValue | null>(null);

/** The annotation around a viewer, or null: a card inside a page, a file that cannot be annotated, or drawing off. */
export function useFileInk(): FileInkValue | null {
  return useContext(FileInkContext);
}

/** Pixels to leave at the top of a viewer for the tool row: INK_ROW_SPACE while it shows, else 0. */
export function useInkRowSpace(): number {
  return useFileInk()?.rowShown ? INK_ROW_SPACE : 0;
}

type DocumentRead = Awaited<ReturnType<DrawApi["document"]>>;
type ClientState = { cache: { at: number; value: DocumentRead } | null; reading: Promise<DocumentRead> | null; pages: InkPages | null; made: () => void };

/**
 * The drawing routes as every page of one file shares them: one read of the file's drawing serves every page's
 * sync for a few seconds (a notice for the file drops it), a page with no marks starts empty without a read,
 * and the first stroke's `open` waits for every page's size only then.
 */
function fileClient(base: DrawApi, fileId: string, state: ClientState): DrawApi {
  const mine = (target: DrawingTarget) => target.kind === "file" && target.id === fileId;
  const fresh = () => (state.cache && Date.now() - state.cache.at < DOCUMENT_FRESH_MS ? state.cache.value : null);
  return {
    ...base,
    document: (target) => {
      if (!mine(target)) return base.document(target);
      const hit = fresh();
      if (hit) return Promise.resolve(hit);
      state.reading ??= base
        .document(target)
        .then((value) => {
          state.cache = { at: Date.now(), value };
          return value;
        })
        .finally(() => {
          state.reading = null;
        });
      return state.reading;
    },
    open: async (target, pages) => {
      if (!mine(target)) return base.open(target, pages);
      const sizes = pages ?? (state.pages ? await state.pages() : undefined);
      const made = await base.open(target, sizes ? [...sizes] : undefined);
      state.cache = { at: Date.now(), value: made };
      state.made();
      return made;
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
  const state = useRef<ClientState>({ cache: null, reading: null, pages: null, made: () => undefined });
  state.current.made = () => void queryClient.invalidateQueries({ queryKey });
  const client = useMemo(() => fileClient(drawApi, fileId, state.current), [fileId]);
  const drawing = useQuery({ queryKey, queryFn: () => client.document(target), staleTime: 30_000, enabled });

  // A notice for this file (another tab, another person) drops the shared read before any page's sync reads it
  // (capture runs first), and reads the drawing again for the pages with marks and the changed-file notice.
  useEffect(() => {
    if (!enabled) return;
    const onNotice = (event: Event) => {
      const notice = (event as CustomEvent<DrawingChangedNotice>).detail;
      if (notice?.kind !== "file" || notice.id !== fileId) return;
      state.current.cache = null;
      void queryClient.invalidateQueries({ queryKey });
    };
    window.addEventListener(DRAWING_CHANGED_EVENT, onNotice, true);
    return () => window.removeEventListener(DRAWING_CHANGED_EVENT, onNotice, true);
  }, [enabled, fileId, queryClient, queryKey]);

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
    () => ({ fileId, mode, inked, keep, keepPage, setPages, ready: readiness === "ready", changed, rowShown, client, report }),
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

/** Reports whether the tool row shows, read from the ink layer's own state. */
function RowWatch({ onChange }: { onChange: (shown: boolean) => void }) {
  const ink = useInk();
  const shown = ink.mode !== "off" && (ink.penSeen || ink.mode === "draw");
  useEffect(() => onChange(shown), [shown, onChange]);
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

/**
 * The viewer's content, wrapped so a pen (or, with Annotate on, a mouse) draws on its pages. Without
 * annotation the content is returned as it is.
 */
export function FileInkSurface({ children, className }: { children: ReactNode; className?: string }) {
  const ink = useFileInk();
  if (!ink) return <>{children}</>;
  return <InkLayer.Surface className={className}>{children}</InkLayer.Surface>;
}

/** The tool row floating over the top of a viewer, outside its scroller, so it never scrolls away. Its parent is positioned. */
export function FileInkDock() {
  const ink = useFileInk();
  if (!ink) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
      <InkLayer.ToolRow />
    </div>
  );
}

const NO_ELEMENTS: readonly InkElement[] = [];

/**
 * Ink on one source page (0-based `page`), in the page's own units (`size`). Its parent is the rendered
 * page (positioned); the frame stretches over it, so the viewer's zoom scales the ink with the page. A viewer
 * mounts it while the page is near the screen or kept (`keep`).
 */
export function FilePageInk({ page, size }: { page: number; size: PageSize }) {
  const ink = useFileInk();
  if (!ink || !ink.ready || (ink.mode === "off" && !ink.inked.has(page))) return null;
  return <PageFrame ink={ink} page={page} size={size} />;
}

/** Whether a page's frame should stay mounted although it is far from the screen. */
export function useKeptPage(page: number): boolean {
  return useFileInk()?.keep.has(page) ?? false;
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
      }}
      size={size}
      screenWidth
      scheme="light"
    />
  );
}

/** The file bar's Annotate control: on, a mouse or a finger draws too; a pen draws either way. Esc turns it off. */
export function AnnotateButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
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
      title={active ? "Stop annotating (Esc)" : "Annotate: draw and highlight on the pages with a mouse or a finger. A pen draws without this."}
    >
      <PenLine size={14} aria-hidden />
      <span className="max-lg:sr-only">Annotate</span>
    </button>
  );
}
