"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQuery } from "@tanstack/react-query";
import { PenLine } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { StoredElement } from "@ensemble/drawing";
import type { FileFormat } from "@ensemble/shared-types";
import { InkLayer, useInk, type InkElement, type InkMode } from "@/components/ink";
import { drawApi, type DrawApi } from "@/lib/api-draw";
import { useDrawingSync } from "@/lib/draw/use-drawing";

/**
 * Annotation on a file's own screen (docs/stylus-drawing-build.md, D5): the ink layer over the viewers that
 * already show the file, one bounded frame per rendered page or slide in that page's own units (PDF points,
 * image pixels, slide units). The viewer keeps its own scroll and zoom; the frame stretches with the page.
 * The ink is stored against the file (`/api/drawings/file/:id`), one drawing page per source page; nothing
 * is uploaded and the original is never touched.
 */

/** Raster pictures the preview shows. SVG is not a bitmap and ico is an icon; HEIC and TIFF have no preview. */
const RASTER = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"]);

/** Whether a file can be annotated: a PDF, a raster picture, or a PowerPoint deck the preview can show. */
export function annotatable(format: FileFormat): boolean {
  if (!format.preview) return false;
  return format.ext === "pdf" || format.ext === "pptx" || (format.kind === "image" && RASTER.has(format.ext));
}

/** A page's size in its own units. */
export type PageSize = { width: number; height: number };

type FileInkValue = {
  fileId: string;
  /** `pen`: a pen draws and everything else reads the file; `draw`: Annotate is on, a mouse draws too; `off`: read only. */
  mode: InkMode;
  /** Source pages (0-based) that already have ink, so frames mount there even before Annotate. */
  inked: ReadonlySet<number>;
  /** The viewer reports every page's size; until it has, no frame takes ink. */
  setSizes: (sizes: readonly PageSize[] | null) => void;
  sizes: () => readonly PageSize[] | undefined;
  ready: boolean;
  /** The original changed after these marks were made (its hash differs from the drawing's). */
  changed: boolean;
  client: DrawApi;
};

const FileInkContext = createContext<FileInkValue | null>(null);

/** The annotation around a viewer, or null: a card inside a page, a file that cannot be annotated, or drawing off. */
export function useFileInk(): FileInkValue | null {
  return useContext(FileInkContext);
}

const NO_PAGES: ReadonlySet<number> = new Set();

export type FileAnnotationProps = {
  fileId: string;
  mode: InkMode;
  onModeChange: (mode: InkMode) => void;
  /** For the development harness: another client of the drawing routes. */
  client?: DrawApi;
  children: ReactNode;
};

/**
 * Holds one file's ink: the ink layer's root (tools, undo, selection) around the preview, the pages that
 * already have marks, and every page's size for when the file's drawing is made on the first stroke.
 */
export function FileAnnotation({ fileId, mode, onModeChange, client = drawApi, children }: FileAnnotationProps) {
  const sizesRef = useRef<readonly PageSize[] | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const drawing = useQuery({
    queryKey: ["drawing", "file", fileId, client === drawApi ? "api" : "custom"],
    queryFn: () => client.document({ kind: "file", id: fileId }),
    staleTime: 30_000,
  });
  const inked = useMemo(() => {
    const pages = drawing.data?.document?.pages ?? [];
    const indices = pages.filter((page) => page.elementCount > 0 && page.sourcePageIndex !== null).map((page) => page.sourcePageIndex!);
    return indices.length ? new Set(indices) : NO_PAGES;
  }, [drawing.data]);
  const setSizes = useCallback((sizes: readonly PageSize[] | null) => {
    sizesRef.current = sizes ?? undefined;
    setReady(Boolean(sizes?.length));
  }, []);
  const sizes = useCallback(() => sizesRef.current, []);
  const changed = drawing.data?.document?.sourceChanged ?? false;
  const value = useMemo<FileInkValue>(() => ({ fileId, mode, inked, setSizes, sizes, ready, changed, client }), [fileId, mode, inked, setSizes, sizes, ready, changed, client]);
  return (
    <FileInkContext.Provider value={value}>
      <InkLayer.Root mode={mode} onModeChange={onModeChange}>
        {children}
      </InkLayer.Root>
    </FileInkContext.Provider>
  );
}

/** Says, over the bottom of the preview, that the original changed after its marks were made. Its parent is positioned. */
export function FileInkNotice() {
  const ink = useFileInk();
  if (!ink?.changed) return null;
  return (
    <p
      className="pointer-events-none absolute bottom-3 left-1/2 z-20 max-w-[calc(100%-24px)] -translate-x-1/2 rounded-full border border-line bg-panel px-3 py-1 text-center text-[12.5px] text-muted shadow-sm"
      role="status"
      data-file-ink-changed
    >
      This file changed after these marks were made, so they may not line up.
    </p>
  );
}

/**
 * The viewer's content, wrapped so a pen (or, with Annotate on, a mouse) draws on its pages. `dock`: the tool
 * row floats over the top of this scroller (put the wrapper first in it). Without annotation the content is
 * returned as it is.
 */
export function FileInkSurface({ children, className, dock = false }: { children: ReactNode; className?: string; dock?: boolean }) {
  const ink = useFileInk();
  if (!ink) return <>{children}</>;
  return (
    <>
      {dock ? <InkLayer.ToolRow /> : null}
      <InkLayer.Surface className={className}>{children}</InkLayer.Surface>
    </>
  );
}

/** The tool row over the top of a viewer that does not scroll (a picture, a slide). Its parent is positioned. */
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
 * page (positioned); the frame stretches over it, so the viewer's zoom scales the ink with the page. Pages
 * mount it only while they are near the screen.
 */
export function FilePageInk({ page, size }: { page: number; size: PageSize }) {
  const ink = useFileInk();
  if (!ink || !ink.ready || (ink.mode === "off" && !ink.inked.has(page))) return null;
  return <PageFrame ink={ink} page={page} size={size} />;
}

function PageFrame({ ink, page, size }: { ink: FileInkValue; page: number; size: PageSize }) {
  const { replace, reset, drop } = useInk();
  const frameId = `file:${ink.fileId}:${page}`;
  const lastInput = useRef<"pen" | "pointer" | undefined>(undefined);
  const { sync, snapshot } = useDrawingSync("file", ink.fileId, {
    pageIndex: page,
    pageSizes: ink.sizes() as Array<{ width: number; height: number }> | undefined,
    client: ink.client,
    onRemote: (elements) => replace(frameId, elements as InkElement[]),
    onReset: (elements) => reset(frameId, elements as InkElement[]),
    onRefused: (refusals) => drop(frameId, refusals.map((refusal) => refusal.id)),
    lastInput: () => lastInput.current,
  });
  return (
    <InkLayer.Frame
      id={frameId}
      elements={snapshot.loaded ? (snapshot.elements as readonly InkElement[]) : NO_ELEMENTS}
      onChange={(changed, meta) => {
        lastInput.current = meta.input;
        sync?.update(changed as unknown as StoredElement[]);
      }}
      size={size}
      scheme="light"
    />
  );
}

/** The file bar's Annotate control: on, a mouse or a finger draws too; a pen draws either way. */
export function AnnotateButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="btn h-8 px-2.5"
      aria-pressed={active}
      data-annotate
      onClick={onToggle}
      title={active ? "Stop annotating (Esc)" : "Annotate: draw and highlight on the pages with a mouse or a finger. A pen draws without this."}
    >
      <PenLine size={14} aria-hidden />
      <span className="max-sm:sr-only">Annotate</span>
    </button>
  );
}
