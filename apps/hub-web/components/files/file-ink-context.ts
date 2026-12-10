"use client";

import { createContext, createElement, Fragment, useContext, type ComponentType, type ReactNode } from "react";
import type { InkMode } from "@/components/ink";
import type { DrawApi } from "@/lib/api-draw";
import type { SaveStatus } from "@/lib/draw/sync";

/**
 * The annotation's context, apart from the ink layer (annotate.tsx): the file preview and the viewers read it in
 * every page that embeds a file, so this module imports nothing but React at run time. The ink layer's parts come
 * through the context from `FileAnnotation` (`parts`), so a file card in a page never loads them; the file screen,
 * which holds the annotation, does.
 */

/** Pages a file's ink can be stored for (the drawing routes' FILE_PAGES_MAX); a longer PDF takes no ink. */
export const INK_PAGES_MAX = 2_000;
/** Room the tool row takes over the top of a viewer while it shows: the stage is padded by it. */
export const INK_ROW_SPACE = 56;

/** A page's size in its own units. */
export type PageSize = { width: number; height: number };
/**
 * What a viewer tells the annotation: every page's size, read only when the first stroke makes the file's
 * drawing; or `false` when it cannot take ink (more pages than INK_PAGES_MAX, or a preview that failed).
 */
export type InkPages = (() => Promise<readonly PageSize[]>) | false;
/** Whether the open viewer can take ink: not yet known, yes, or no. */
export type InkReadiness = "unknown" | "ready" | "none";

export type PageState = { status: SaveStatus; reason: string | null };

export type FileInkValue = {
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
  /** Whether the tool row shows over the top of the viewer (a pen stroke ended, or Annotate is on). */
  rowShown: boolean;
  client: DrawApi;
  report: (page: number, state: PageState | null) => void;
  /** The ink layer's parts, handed over by `FileAnnotation`: the viewers render them through the wrappers below. */
  parts: FileInkParts;
};

/** What a viewer draws of the annotation: the input surface around its content, the tool row, and each page's ink. */
export type FileInkParts = {
  Surface: ComponentType<{ className?: string; children: ReactNode }>;
  Dock: ComponentType;
  PageInk: ComponentType<{ page: number; size: PageSize }>;
};

export const FileInkContext = createContext<FileInkValue | null>(null);

/** The annotation around a viewer, or null: a card inside a page, a file that cannot be annotated, or drawing off. */
export function useFileInk(): FileInkValue | null {
  return useContext(FileInkContext);
}

/** Pixels to leave at the top of a viewer for the tool row: INK_ROW_SPACE while it shows, else 0. */
export function useInkRowSpace(): number {
  return useFileInk()?.rowShown ? INK_ROW_SPACE : 0;
}

/** Whether a page's frame should stay mounted although it is far from the screen. */
export function useKeptPage(page: number): boolean {
  return useFileInk()?.keep.has(page) ?? false;
}

/**
 * The viewer's content, wrapped so a pen (or, with Annotate on, a mouse) draws on its pages. Without annotation
 * (a file card in a page, drawing off) the content is returned as it is, and no ink code is loaded.
 */
export function FileInkSurface({ children, className }: { children: ReactNode; className?: string }) {
  const ink = useFileInk();
  return ink ? createElement(ink.parts.Surface, { className, children }) : createElement(Fragment, null, children);
}

/** The tool row floating over the top of a viewer, outside its scroller. Its parent is positioned. */
export function FileInkDock() {
  const ink = useFileInk();
  return ink ? createElement(ink.parts.Dock) : null;
}

/**
 * Ink on one source page (0-based `page`), in the page's own units (`size`). Its parent is the rendered page
 * (positioned); the frame stretches over it. A viewer mounts it while the page is near the screen or kept.
 */
export function FilePageInk({ page, size }: { page: number; size: PageSize }) {
  const ink = useFileInk();
  return ink ? createElement(ink.parts.PageInk, { page, size }) : null;
}
