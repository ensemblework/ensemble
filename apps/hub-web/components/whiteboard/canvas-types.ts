import { wins, type StoredElement } from "@ensemble/drawing";
import type { ReactElement } from "react";

// What the Hub knows about the whiteboard canvas, without importing Excalidraw: the adapter
// (excalidraw-canvas.tsx) implements these, and everything else uses only them.

/** A picture the canvas holds, as Excalidraw keeps it. */
export type CanvasFile = { id: string; mimeType: string; dataURL: string; created: number };

/** Excalidraw's view: scene point (x, y) is on screen at ((x + scrollX) * zoom, (y + scrollY) * zoom) from the canvas's corner. */
export type CanvasViewport = { scrollX: number; scrollY: number; zoom: number };

export type CanvasPointer = { x: number; y: number; down: boolean; tool: "pointer" | "laser" };

/** Another person on the board, as the canvas draws them (their cursor, in scene coordinates). */
export type CanvasCollaborator = {
  id: string;
  username: string;
  color: { background: string; stroke: string };
  pointer?: { x: number; y: number; tool: "pointer" | "laser" };
  button?: "up" | "down";
  isCurrentUser?: boolean;
};

export type CanvasMenuEntry = { id: string; label: string; icon?: ReactElement; onSelect: () => void };

export type CanvasHandle = {
  /**
   * DrawingSync's copies (another tab's or person's changes, or the server's own copy kept over an edit it
   * refused): they replace the canvas's by id exactly as given, never undoable. An element the person is changing
   * this moment, or changed since the last settle, keeps its local copy for that settle to send (`mergeRemote`).
   */
  applyRemote(elements: readonly StoredElement[]): void;
  /** Replaces the whole scene: the page was read again. */
  reset(elements: readonly StoredElement[]): void;
  /** Takes elements off the canvas that can never be saved (ones the server refused and never stored). */
  remove(ids: readonly string[]): void;
  /** Every element, deleted ones too. */
  scene(): readonly StoredElement[];
  files(): Record<string, CanvasFile>;
  addFiles(files: readonly CanvasFile[]): void;
  /** Points image elements at another stored picture (an SVG turned into a PNG) or marks them saved. */
  setImageFile(from: string, to: { fileId: string; status: "pending" | "saved" | "error" }): void;
  setBackground(color: string | null): void;
  setCollaborators(people: Map<string, CanvasCollaborator>): void;
  viewport(): CanvasViewport;
  /** Hands the settled scene to `onSettle` now, if it changed. */
  settle(): void;
  /** A small picture of the board for its list card, or null when it is empty. */
  thumbnail(maxSize?: number): Promise<Blob | null>;
};

/** Wait after the last change (a keyboard nudge, typing) before the scene counts as settled. A pointer-up settles at once. */
export const SETTLE_MS = 800;

/**
 * The canvas menu: no second save path to a file on disk, no export (Ensemble is the store), no clearing the
 * board, theme follows the Hub. The background colour stays: it is shared with everyone on the board.
 */
export const CANVAS_ACTIONS = {
  changeViewBackgroundColor: true,
  clearCanvas: false,
  export: false,
  loadScene: false,
  saveAsImage: false,
  saveToActiveFile: false,
  toggleTheme: null,
} as const;

/** The canvas is mid-gesture: a stroke, a drag, a resize or rotation, or a line being placed point by point. */
export function isBusy(state: {
  newElement?: unknown;
  multiElement?: unknown;
  selectedElementsAreBeingDragged?: boolean;
  isResizing?: boolean;
  isRotating?: boolean;
}): boolean {
  return Boolean(state.newElement || state.multiElement || state.selectedElementsAreBeingDragged || state.isResizing || state.isRotating);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The image elements that may be saved now: an image waits until its picture is stored, so the server never refuses it. */
export function readyToSave(elements: readonly StoredElement[], stored: ReadonlySet<string>): StoredElement[] {
  return elements.filter((element) => {
    if (element.type !== "image" || element.isDeleted) return true;
    const fileId = (element as { fileId?: string | null }).fileId;
    return Boolean(fileId && stored.has(fileId));
  });
}

/** Whether a stored thumbnail is older than the page, and when to make a new one (ms from now), or null for not now. */
export function thumbnailWait(input: {
  /** The page seq this tab has, and that the server has saved (status saved). */
  seq: number;
  saved: boolean;
  /** The seq of the stored thumbnail, or null when there is none. */
  thumbnailSeq: number | null;
  /** The seq this tab last made a thumbnail of. */
  madeSeq: number | null;
  /** When this tab last made one (ms). */
  madeAt: number | null;
  now: number;
  empty: boolean;
}): number | null {
  const { seq, saved, thumbnailSeq, madeSeq, madeAt, now, empty } = input;
  if (!saved || seq === 0) return null;
  if (empty && thumbnailSeq === null) return null;
  if (thumbnailSeq !== null && thumbnailSeq >= seq) return null;
  if (madeSeq !== null && madeSeq >= seq) return null;
  // At most one every 30 seconds per tab; the first a few seconds after the change settles, a board's very first
  // one at once (its card shows nothing until then).
  const sinceLast = madeAt === null ? Number.POSITIVE_INFINITY : now - madeAt;
  return Math.max(thumbnailSeq === null ? FIRST_THUMBNAIL_MS : THUMBNAIL_SETTLE_MS, THUMBNAIL_EVERY_MS - sinceLast);
}

export const THUMBNAIL_EVERY_MS = 30_000;
export const THUMBNAIL_SETTLE_MS = 4_000;
export const FIRST_THUMBNAIL_MS = 1_000;

/** The pen tool on this device, remembered: a person who drew with a pen starts the next board with it. */
export const PEN_KEY = "ensemble.whiteboard.pen";

type Versioned = { id: string; version: number; versionNonce: number };

/**
 * Whether this tab changed an element since it last handed it to DrawingSync (a settle) or took it from there
 * (on mount, applied from elsewhere, a reset): `handed` holds those versions by id. Per element, so a copy that
 * arrives from elsewhere never makes an edit of this tab's look saved.
 */
export function changedHere(handed: ReadonlyMap<string, number>, element: { id: string; version: number }): boolean {
  return handed.get(element.id) !== element.version;
}

/**
 * Copies from elsewhere onto the canvas: each replaces the canvas's copy by id, as given (and counts as handed),
 * except where the person is changing that element this moment (`busy`) or changed it since the last settle. Those
 * keep the local copy; the copy from elsewhere waits in `held` for the next settle (`settleHeld`).
 */
export function mergeRemote<T extends Versioned>(scene: readonly T[], copies: readonly T[], busy: ReadonlySet<string>, handed: Map<string, number>, held: Map<string, T>): T[] {
  const incoming = new Map(copies.map((copy) => [copy.id, copy]));
  const merged: T[] = [];
  for (const element of scene) {
    const copy = incoming.get(element.id);
    if (!copy) {
      merged.push(element);
      continue;
    }
    incoming.delete(element.id);
    if (busy.has(element.id) || changedHere(handed, element)) {
      held.set(element.id, copy);
      merged.push(element);
      continue;
    }
    held.delete(element.id);
    handed.set(element.id, copy.version);
    merged.push(copy);
  }
  for (const copy of incoming.values()) {
    held.delete(copy.id);
    handed.set(copy.id, copy.version);
    merged.push(copy);
  }
  return merged;
}

/**
 * What a settle does with the copies from elsewhere it held back. Where this tab did change the element, its copy
 * goes out lifted above theirs (`lift`: the version to go past), so the merge takes it as it would have had the
 * edit come first. Where it did not (a drag that never moved), theirs goes on the canvas now (`take`). Elements
 * still in the person's hands stay held.
 */
export function settleHeld<T extends Versioned>(scene: readonly T[], busy: ReadonlySet<string>, handed: Map<string, number>, held: Map<string, T>): { take: Map<string, T>; lift: Map<string, number> } {
  const take = new Map<string, T>();
  const lift = new Map<string, number>();
  if (!held.size) return { take, lift };
  const byId = new Map(scene.map((element) => [element.id, element]));
  for (const [id, theirs] of [...held]) {
    if (busy.has(id)) continue;
    held.delete(id);
    const mine = byId.get(id);
    if (!mine) continue;
    if (!changedHere(handed, mine)) {
      take.set(id, theirs);
      handed.set(id, theirs.version);
    } else if (!wins(mine, theirs)) lift.set(id, theirs.version);
  }
  return { take, lift };
}
