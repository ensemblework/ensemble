import { placeElement, type Placement } from "./anchor.js";
import { liveElements } from "./merge.js";
import { orderElements } from "./order.js";
import type { Anchor, DrawingElement, PageSettings, StoredElement } from "./types.js";

/** The `source` Ensemble writes into exported `.excalidraw` files. */
export const EXCALIDRAW_SOURCE = "https://app.ensemblework.com";

export interface ExcalidrawFileEntry {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

export interface ExcalidrawFile {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: DrawingElement[];
  appState: { viewBackgroundColor: string; gridSize: number | null };
  files: Record<string, ExcalidrawFileEntry>;
}

export interface ExcalidrawFileOptions {
  settings?: PageSettings | null;
  files?: Record<string, ExcalidrawFileEntry>;
  /**
   * Where anchored ink is now. Without it, anchored ink is placed at its last absolute position
   * (`customData.ensemble.at`), so the file still shows it where the person saw it.
   */
  frameFor?: (anchor: Anchor) => { x: number; y: number; w?: number; h?: number } | null | undefined;
}

/** The element at absolute coordinates, without its anchor (so reading the file back does not offset it twice); `at` stays. */
function absolute(element: DrawingElement, placement: Placement): DrawingElement {
  const data = element.customData?.ensemble;
  if (!data?.anchor && data?.w === undefined && placement.scaleX === 1 && placement.scaleY === 1 && placement.x === element.x && placement.y === element.y) return element;
  const moved = { ...element, x: placement.x, y: placement.y } as DrawingElement;
  if (data) {
    const { anchor: _anchor, w: _width, ...rest } = data;
    const { ensemble: _ensemble, ...others } = element.customData ?? {};
    const next = Object.keys(rest).length ? { ...others, ensemble: rest } : others;
    if (Object.keys(next).length) moved.customData = next;
    else delete moved.customData;
  }
  if (placement.scaleX === 1 && placement.scaleY === 1) return moved;
  moved.width = element.width * placement.scaleX;
  moved.height = element.height * placement.scaleY;
  if ("points" in moved) {
    (moved as { points: readonly (readonly [number, number])[] }).points = moved.points.map(([x, y]) => [x * placement.scaleX, y * placement.scaleY] as const);
  }
  return moved;
}

/**
 * A whole page as an Excalidraw file (`type: "excalidraw"`, `version: 2`), for "Download my version"
 * and the Format X transform path. Deleted elements are left out; live ones are in z-order with
 * anchored ink moved to absolute coordinates. `serializeAsJSON` is never the save path: it drops
 * tombstones, and the merge needs them.
 */
export function toExcalidrawFile(elements: readonly StoredElement[], options: ExcalidrawFileOptions = {}): ExcalidrawFile {
  const frameFor = options.frameFor ?? (() => null);
  return {
    type: "excalidraw",
    version: 2,
    source: EXCALIDRAW_SOURCE,
    elements: orderElements(liveElements(elements)).map((element) => absolute(element, placeElement(element, frameFor))),
    appState: {
      viewBackgroundColor: options.settings?.viewBackgroundColor ?? "#ffffff",
      gridSize: options.settings?.gridSize ?? null,
    },
    files: options.files ?? {},
  };
}

/**
 * The typed text of a page in reading order (top to bottom, then left to right, by last absolute
 * position), for `drawing_pages.search_text`. Handwriting is not text until recognition reads it.
 */
export function pageText(elements: readonly StoredElement[]): string {
  const texts = liveElements(elements)
    .filter((element): element is Extract<DrawingElement, { type: "text" }> => element.type === "text")
    .map((element) => {
      const at = element.customData?.ensemble?.at ?? { x: element.x, y: element.y };
      return { x: at.x, y: at.y, text: element.originalText ?? element.text };
    })
    .filter((entry) => entry.text.trim().length > 0);
  texts.sort((a, b) => a.y - b.y || a.x - b.x);
  return texts.map((entry) => entry.text.trim()).join("\n");
}
