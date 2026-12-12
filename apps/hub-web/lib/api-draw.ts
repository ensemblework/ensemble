import type { PageSettings, Refusal, StoredElement } from "@ensemble/drawing";
import type { DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";
import { get, post, request } from "./api";

/** Ink on a target (hub-api routes/drawings.ts). Contract: docs/stylus-drawing-feature-plan.md, "Drawings API and sync". */

/** The `:kind` segment of `/api/drawings/:kind/:id`. `task` reaches a task's page by the task's id. */
export type DrawingRouteKind = "page" | "task" | "project" | "meeting" | "diagram" | "file" | "whiteboard";
/** What a document is stored against: a task's page is a `page`; `template` is a page template's ink. */
export type DrawingTargetKind = "page" | "project" | "meeting" | "diagram" | "file" | "template" | "whiteboard";

/** The record ink is drawn on, as its screen knows it. */
export type DrawingTarget = { kind: DrawingRouteKind; id: string };

export type DrawingPageSummary = {
  id: string;
  documentId: string;
  position: string;
  title: string;
  seq: number;
  sourcePageIndex: number | null;
  pageWidth: number | null;
  pageHeight: number | null;
  elementCount: number;
  lastInput: "pen" | "pointer" | null;
  thumbnailSeq: number | null;
  updatedAt: string;
  archivedAt: string | null;
};

export type DrawingPageView = DrawingPageSummary & {
  settings: PageSettings;
  approxBytes: number;
  sweptThroughSeq: number;
  /** Live elements a page is meant to hold, and the count past which new elements are refused. */
  budget: { elements: number; limit: number };
};

export type DrawingDocument = {
  id: string;
  kind: DrawingTargetKind;
  /** The stored target id (a task's page id for `task`); null for a whiteboard, whose id is the document's. */
  targetId: string | null;
  title: string;
  sourceSha256: string | null;
  /** A file's original changed after these marks were made. */
  sourceChanged: boolean;
  /** The paper behind the ink, the same on every device (`none` when unset; files have none). */
  background: DrawingBackground;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  pages: DrawingPageSummary[];
};

export type DrawingPageRead = { document: DrawingDocument; page: DrawingPageView; seq: number; elements: StoredElement[] };
export type DrawingChanges = { seq: number; elements: StoredElement[] };
/**
 * `wrote`: whether `seq` is this batch's own; when false, nothing was written and `seq` is the page's current one.
 * `kept`: the stored copy of each refused element the page already has, to put back (a refused edit of a mark
 * is reverted, never removed).
 */
export type DrawingWrite = { seq: number; wrote: boolean; accepted: string[]; superseded: StoredElement[]; refused: Refusal[]; kept: StoredElement[] };

/** The target as stored: its kind and id (a task's page id; a whiteboard's document id), and the task for a task page. */
export type DrawingTargetInfo = { kind: DrawingTargetKind; id: string | null; taskId: string | null; title: string };

/**
 * `drawing.changed` on the live stream: rows were written on `pageId`. It carries no elements. `kind` and
 * `id` name the stored target (`id` is the document's own for a whiteboard); `taskId` is set when the target
 * is a task's page.
 */
export type DrawingChangedNotice = {
  kind: DrawingTargetKind;
  id: string;
  taskId: string | null;
  documentId: string;
  pageId: string;
  seq: number;
  clientId: string | null;
  /** Set when the notice is a background change: `seq` is then the page's own, with no rows to fetch. */
  background?: DrawingBackground;
};

const encode = encodeURIComponent;
const base = (target: DrawingTarget) => `/api/drawings/${target.kind}/${encode(target.id)}`;
const pageBase = (target: DrawingTarget, pageId: string) => `${base(target)}/pages/${encode(pageId)}`;

export const drawApi = {
  /** The target's drawing document and its pages, or null when nothing is drawn there yet. */
  document: (target: DrawingTarget) => get<{ document: DrawingDocument | null; target: DrawingTargetInfo }>(base(target)),
  /**
   * Finds or makes the target's drawing document. A file sends each page's size, in page coordinates. A task
   * whose page was never written answers 409 (`no_page`).
   */
  open: (target: DrawingTarget, pages?: Array<{ width: number; height: number }>) =>
    post<{ document: DrawingDocument; target: DrawingTargetInfo }>(base(target), pages ? { pages } : {}),
  page: (target: DrawingTarget, pageId: string) => get<DrawingPageRead>(pageBase(target, pageId)),
  /** Sets the paper behind the ink, making the document when nothing is drawn yet. Not for files. */
  setBackground: (target: DrawingTarget, background: DrawingBackground) =>
    request<{ document: DrawingDocument; target: DrawingTargetInfo }>(base(target), { method: "PATCH", json: { background } }),
  /** Rows written after `since`, tombstones included. A 410 (code `reload`) means read the whole page again. */
  changes: (target: DrawingTarget, pageId: string, since: number) => get<DrawingChanges>(`${pageBase(target, pageId)}/elements?since=${since}`),
  /** The element write. `keepalive` lets a small last batch leave with the tab. */
  write: (
    target: DrawingTarget,
    pageId: string,
    body: { clientId: string; elements: StoredElement[]; lastInput?: "pen" | "pointer" },
    options: { keepalive?: boolean } = {},
  ) => request<DrawingWrite>(`${pageBase(target, pageId)}/elements`, { method: "POST", json: body, keepalive: options.keepalive, surviveNavigation: options.keepalive }),
};

export type DrawApi = typeof drawApi;

/** Whether a notice is about this target's ink (before its document is known, by kind and id). */
export function noticeIsFor(notice: DrawingChangedNotice, target: DrawingTarget, documentId: string | null): boolean {
  if (documentId) return notice.documentId === documentId;
  if (target.kind === "task") return notice.taskId === target.id;
  if (target.kind === "whiteboard") return notice.documentId === target.id;
  return notice.kind === target.kind && notice.id === target.id;
}

/** Said when a copy (Duplicate, a template) answers `inkLeftBehind`: it was made without the ink. */
export const INK_LEFT_BEHIND = "Copied without its drawings: this space has no room for more ink.";
