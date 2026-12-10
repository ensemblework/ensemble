// Every bound the store enforces, in one place. The client splits work to stay under the batch caps;
// the server refuses what is over them.

/** Elements in one write. The client splits larger sets. */
export const BATCH_MAX_ELEMENTS = 1_000;
/** Bytes of one write's JSON body, half of hub-api's global 4 MiB body limit. */
export const BATCH_MAX_BYTES = 2 * 1024 * 1024;
/** Bytes of one element's JSON. A freedraw at the point cap with pressures fits. */
export const ELEMENT_MAX_BYTES = 1024 * 1024;

/**
 * Live elements a page with ink is meant to hold: near it the page says it is getting heavy. Set from the
 * ink layer's measured stroke budget (docs/stylus-drawing-build.md, "Stroke budget"): about two to four
 * handwritten pages, 6 MB of strokes to load. The owner's iPad run confirms or moves it.
 */
export const INK_PAGE_BUDGET = 2_000;
/** Past this many live elements a page refuses new elements. Edits and deletes, erasing included, still go through. */
export const INK_PAGE_LIMIT = 2 * INK_PAGE_BUDGET;
/**
 * A whiteboard page's limit instead: Excalidraw draws it, not the ink layer. Set from the whiteboard's own measured
 * stroke budget (docs/stylus-drawing-feature-plan.md, "Whiteboard stroke budget"): panning stays smooth to 2,000
 * handwritten strokes and one frame in five is slow at 4,000, with 8.7 MB to read. The same number as the ink
 * limit by measurement; the owner's iPad run confirms or moves it.
 */
export const WHITEBOARD_PAGE_LIMIT = 4_000;

/** Live elements a page of this kind of target may hold. */
export function pageLimit(kind: string): number {
  return kind === "whiteboard" ? WHITEBOARD_PAGE_LIMIT : INK_PAGE_LIMIT;
}

/** Points in one freedraw, line or arrow element. */
export const POINTS_MAX = 10_000;
/** Characters of a text element's `text` and `originalText`. */
export const TEXT_MAX = 20_000;
/** Bytes of `customData` as JSON. */
export const CUSTOM_DATA_MAX_BYTES = 4 * 1024;
/** Absolute value of any coordinate, size or point. */
export const COORD_LIMIT = 10_000_000;
/** Absolute value of `angle`, in radians. Excalidraw keeps it in [0, 2π). */
export const ANGLE_LIMIT = 10;
/** Highest `version` of a live element: room is left above it to delete one stored at the cap. */
export const VERSION_MAX = 1_000_000_000;
/** Highest `version` of a tombstone, the largest the database's integer column holds. */
export const TOMBSTONE_VERSION_MAX = 2_147_483_647;
/** How far one write may move an element's version past the stored one (the server checks it). */
export const VERSION_JUMP_MAX = 1_000_000;
export const ID_MAX = 100;
export const LINK_MAX = 2_048;
export const GROUPS_MAX = 64;
export const BOUND_ELEMENTS_MAX = 1_000;
export const FIXED_SEGMENTS_MAX = 1_000;
/** Characters of a fractional `index`. Keys grow by about one character per six inserts at one spot. */
export const INDEX_MAX = 1_024;
export const FRAME_NAME_MAX = 1_000;
/**
 * Characters of a text anchor's `quote`, and of its `prefix` and `suffix`: small enough that a full anchor of
 * CJK text (three UTF-8 bytes a character) fits the 4 KB `customData` cap.
 */
export const QUOTE_MAX = 1_000;
export const QUOTE_CONTEXT_MAX = 64;
