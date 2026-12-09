import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

import type { StoredElement } from "./types.js";

/**
 * Byte-order compare of two fractional keys, the way Excalidraw compares `index` values (plain `<` on
 * ASCII strings). Never `localeCompare`: a locale collation puts `a0` before `Zz`, and a page loaded in
 * that order makes Excalidraw repair its indices and bump versions on every open. The database columns
 * use `COLLATE "C"` for the same reason. A null key sorts last.
 */
export function compareIndex(a: string | null | undefined, b: string | null | undefined): number {
  if (a === b || (a == null && b == null)) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a < b ? -1 : 1;
}

/** Elements in z-order: by `index`, ties broken by `id`, both byte by byte. Returns a new array. */
export function orderElements<T extends Pick<StoredElement, "id" | "index">>(elements: readonly T[]): T[] {
  return [...elements].sort((a, b) => compareIndex(a.index, b.index) || compareIndex(a.id, b.id));
}

/** True when `key` is a well-formed fractional-indexing key (base 62, as Excalidraw 0.18 makes them). */
export function isIndexKey(key: string): boolean {
  if (!/^[0-9A-Za-z]+$/.test(key)) return false;
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/**
 * A key strictly between `before` and `after` (either may be null for an open end). Ink placed on top of
 * a page is `keyBetween(lastIndex, null)`.
 */
export function keyBetween(before: string | null | undefined, after: string | null | undefined): string {
  return generateKeyBetween(before ?? null, after ?? null);
}

/** `count` ascending keys strictly between `before` and `after`. */
export function keysBetween(before: string | null | undefined, after: string | null | undefined, count: number): string[] {
  return generateNKeysBetween(before ?? null, after ?? null, count);
}
