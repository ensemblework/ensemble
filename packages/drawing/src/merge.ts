import { orderElements } from "./order.js";
import type { DrawingElement, StoredElement, Tombstone, Versioned } from "./types.js";

/**
 * Excalidraw's per-element rule (`reconcile.ts` upstream): the higher `version` wins, and a tie goes to
 * the lower `versionNonce`. An identical version and nonce is the same edit, so it does not win.
 * The server's conditional upsert and every client apply use this one function.
 */
export function wins(incoming: Versioned, current: Versioned | null | undefined): boolean {
  if (!current) return true;
  if (incoming.version !== current.version) return incoming.version > current.version;
  return incoming.versionNonce < current.versionNonce;
}

export function isTombstone(element: StoredElement): element is Tombstone {
  return element.isDeleted === true;
}

/** The small row a deleted element leaves: points, text and the rest are dropped. */
export function toTombstone(element: Pick<StoredElement, "id" | "type" | "version" | "versionNonce" | "index">): Tombstone {
  return {
    id: element.id,
    type: element.type,
    version: element.version,
    versionNonce: element.versionNonce,
    index: element.index ?? null,
    isDeleted: true,
  };
}

/** Elements that are not deleted. */
export function liveElements(elements: readonly StoredElement[]): DrawingElement[] {
  return elements.filter((element): element is DrawingElement => element.isDeleted !== true);
}

/**
 * One element per id, keeping the copy that wins. A write batch goes through this first, because one
 * `INSERT … ON CONFLICT` statement cannot touch the same row twice.
 */
export function dedupeById<T extends Versioned>(elements: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const element of elements) {
    const current = byId.get(element.id);
    if (wins(element, current)) byId.set(element.id, element);
  }
  return [...byId.values()];
}

export interface ReconcileOptions {
  /**
   * Ids the local side keeps whatever arrives, for elements the person is in the middle of changing
   * (Excalidraw keeps the text being edited and the element being drawn or resized the same way).
   */
  keepLocal?: (id: string) => boolean;
}

export interface ReconcileResult<T> {
  /** Every element after the merge, tombstones included, in z-order. */
  elements: T[];
  /** The remote copies that won and were applied. */
  applied: T[];
}

/**
 * Merges remote elements into a local set with `wins`. Used for another tab's or person's elements,
 * superseded copies from the server, and the outbox replayed over a freshly loaded page.
 */
export function reconcile<T extends StoredElement>(
  local: readonly T[] | ReadonlyMap<string, T>,
  remote: readonly T[],
  options: ReconcileOptions = {},
): ReconcileResult<T> {
  const merged = new Map<string, T>(local instanceof Map ? local : (local as readonly T[]).map((element) => [element.id, element]));
  const applied: T[] = [];
  for (const element of dedupeById(remote)) {
    if (options.keepLocal?.(element.id) && merged.has(element.id)) continue;
    if (!wins(element, merged.get(element.id))) continue;
    merged.set(element.id, element);
    applied.push(element);
  }
  return { elements: orderElements([...merged.values()]), applied };
}
