import type { ElementBase, FreedrawElement, Point } from "./types.js";

// Element factories for code that makes elements without Excalidraw: the ink layer and agent-made ink.
// Defaults match Excalidraw 0.18.1's `newElement`, so an element made here opens unchanged in Excalidraw.

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** A 21-character id from the same alphabet Excalidraw's ids use. */
export function randomId(): string {
  const bytes = new Uint8Array(21);
  crypto.getRandomValues(bytes);
  let id = "";
  for (const byte of bytes) id += ID_ALPHABET[byte & 63];
  return id;
}

/** A random non-negative 31-bit integer, the range Excalidraw uses for `seed` and `versionNonce`. */
export function randomInteger(): number {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return value[0]! >>> 1;
}

/**
 * A changed copy of an element with the version bumped, a new nonce and `updated` set, as Excalidraw's
 * `mutateElement` does. Every edit the store should keep goes through this. An edit of anchored ink also
 * writes its new absolute position into `customData.ensemble.at` (pass the new `customData` in `changes`):
 * exports, AI views and Show read it.
 */
export function touch<T extends { version: number; versionNonce: number; updated?: number }>(element: T, changes: Partial<T> = {}): T {
  return { ...element, ...changes, version: element.version + 1, versionNonce: randomInteger(), updated: Date.now() };
}

export type BaseOptions = Partial<Omit<ElementBase, "type" | "isDeleted">>;

function base(options: BaseOptions): Omit<ElementBase, "type"> {
  return {
    id: options.id ?? randomId(),
    x: options.x ?? 0,
    y: options.y ?? 0,
    strokeColor: options.strokeColor ?? "#1e1e1e",
    backgroundColor: options.backgroundColor ?? "transparent",
    fillStyle: options.fillStyle ?? "solid",
    strokeWidth: options.strokeWidth ?? 2,
    strokeStyle: options.strokeStyle ?? "solid",
    roundness: options.roundness ?? null,
    roughness: options.roughness ?? 1,
    opacity: options.opacity ?? 100,
    width: options.width ?? 0,
    height: options.height ?? 0,
    angle: options.angle ?? 0,
    seed: options.seed ?? randomInteger(),
    version: options.version ?? 1,
    versionNonce: options.versionNonce ?? randomInteger(),
    index: options.index ?? null,
    isDeleted: false,
    groupIds: options.groupIds ?? [],
    frameId: options.frameId ?? null,
    boundElements: options.boundElements ?? null,
    updated: options.updated ?? Date.now(),
    link: options.link ?? null,
    locked: options.locked ?? false,
    ...(options.customData ? { customData: options.customData } : {}),
  };
}

/**
 * A freedraw stroke. `points` are relative to `x`, `y` (the first point is usually `[0, 0]`); width and
 * height come from the points. Pass `pressures` with one value per point from a real pen, or leave them
 * out to have the stroke taper by speed (`simulatePressure`).
 */
export function newFreedraw(options: BaseOptions & { points: readonly Point[]; pressures?: readonly number[] }): FreedrawElement {
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let minY = Infinity;
  for (const [px, py] of options.points) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const pressures = options.pressures ?? [];
  return {
    ...base({ ...options, width: options.width ?? (options.points.length ? maxX - minX : 0), height: options.height ?? (options.points.length ? maxY - minY : 0) }),
    type: "freedraw",
    points: options.points,
    pressures,
    simulatePressure: pressures.length === 0,
    lastCommittedPoint: null,
  };
}
