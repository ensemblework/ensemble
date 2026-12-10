import {
  type Glyph,
  type GlyphGuide,
  type InkSpec,
  type StyleProfile,
  defaultStyleProfile,
  densifyStroke,
  framePoints,
  glyphMap,
  keysBetween,
  measurePressure,
  slantOf,
  normaliseGlyph,
  ownGlyph,
} from "@ensemble/drawing";
import { type FreedrawElement, type InkElement, createFreedraw, isFreedraw, isHighlighter } from "../ink/element";

/**
 * Teach my handwriting (docs/stylus-drawing-build.md D6): the person writes a short given text in boxes, one
 * character or word a box, so every glyph is known without guessing. Each box is a bounded ink frame; its strokes
 * become a glyph through `normaliseGlyph` with the box's guide lines.
 */

/** A box's frame units. Its element keeps exactly this aspect ratio, so ink is never stretched one way. */
export const CHAR_BOX = { width: 100, height: 100 } as const;
export const WORD_BOX = { width: 240, height: 100 } as const;
/** Guide lines in frame units: letters sit on the baseline, an "x" reaches the x-height line. */
export const GUIDE: GlyphGuide & { ascender: number; descender: number } = { ascender: 22, xHeight: 46, baseline: 70, descender: 88 };

export type TeachSection = { id: string; title: string; hint: string; keys: readonly string[]; box: { width: number; height: number } };

const range = (from: string, to: string) => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => String.fromCharCode(from.charCodeAt(0) + i));

export const TEACH_SECTIONS: readonly TeachSection[] = [
  { id: "lower", title: "Small letters", hint: "Sit each letter on the solid line. An “x” reaches the dashed line.", keys: range("a", "z"), box: CHAR_BOX },
  { id: "upper", title: "Capitals", hint: "Capitals rise above the dashed line, about as tall as a “t” or a little taller.", keys: range("A", "Z"), box: CHAR_BOX },
  { id: "marks", title: "Numbers and punctuation", hint: "Write them the size they are in your notes.", keys: [...range("0", "9"), ".", ",", "?", "!", "'", '"', "-", ":", ";", "(", ")", "/", "&"], box: CHAR_BOX },
  { id: "words", title: "Common words", hint: "Write each word the way you always do, joined up if you join your letters.", keys: ["the", "and", "for", "you", "with", "that", "this", "is"], box: WORD_BOX },
];

export const TEACH_KEYS: readonly string[] = TEACH_SECTIONS.flatMap((section) => section.keys);
export const PREVIEW_TEXT = "The quick brown fox jumps over the lazy dog.";

/** The ink frame id for a box. Keys like "." and "/" are kept out of the id. */
export function boxFrameId(key: string): string {
  return `teach-${[...key].map((char) => char.codePointAt(0)!.toString(16)).join("-")}`;
}

/** A box's pen strokes: highlighter, erased, and other elements are not part of a glyph. */
export function penStrokes(elements: readonly InkElement[]): FreedrawElement[] {
  return elements.filter((element): element is FreedrawElement => isFreedraw(element) && !element.isDeleted && !isHighlighter(element));
}

/** The glyph a box holds, or null while it is empty. */
export function glyphFromBox(elements: readonly InkElement[]): Glyph | null {
  const strokes = penStrokes(elements).map((element) => ({ points: framePoints(element), pressures: element.pressures }));
  return normaliseGlyph(strokes, GUIDE);
}

/**
 * A saved glyph drawn back into its box, so the person sees what they taught and can erase or redo it. It sits
 * centred across the box on the baseline, in the pen they wrote it with.
 */
export function boxFromGlyph(glyph: Glyph, box: { width: number }, pen: { color: string; width: number }): InkElement[] {
  const em = GUIDE.baseline - GUIDE.xHeight;
  const left = Math.max(4, (box.width - glyph.advance * em) / 2);
  const keys = keysBetween(null, null, glyph.strokes.length);
  return glyph.strokes.map((stroke, i) => {
    // Filled in again, as `renderInkSpec` does: the stroke smoothing would cut a simplified glyph's corners.
    const placed = densifyStroke({ points: stroke.points.map(([x, y]) => [left + x * em, GUIDE.baseline + y * em] as const), pressures: stroke.pressures }, 1.5);
    return createFreedraw({
      points: placed.points.map(([x, y]) => ({ x, y })),
      pressures: placed.pressures,
      simulatePressure: stroke.pressures.length === 0,
      strokeColor: pen.color,
      strokeWidth: pen.width,
      opacity: 100,
      index: keys[i]!,
    });
  });
}

/** The most used value, or null for none. */
function mostUsed<T>(values: readonly T[]): T | null {
  const counts = new Map<T, number>();
  let best: T | null = null;
  let bestCount = 0;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > bestCount) [best, bestCount] = [value, count];
  }
  return best;
}

/** Every box's glyph, by key; empty boxes are left out. `cache` keeps a box's glyph while its elements are unchanged. */
export function glyphsFromBoxes(boxes: ReadonlyMap<string, readonly InkElement[]>, cache?: WeakMap<readonly InkElement[], Glyph | null>): Record<string, Glyph> {
  const glyphs = glyphMap();
  for (const key of TEACH_KEYS) {
    const elements = boxes.get(key);
    if (!elements?.length) continue;
    let glyph = cache?.get(elements);
    if (glyph === undefined) {
      glyph = glyphFromBox(elements);
      cache?.set(elements, glyph);
    }
    if (glyph) glyphs[key] = glyph;
  }
  return glyphs;
}

/** Taught glyphs a save needs before it measures the person's slant and pressure from the boxes. */
export const MEASURE_FROM = 5;

/**
 * The profile to save: the glyphs from the boxes laid over the ones the page does not teach (word samples learned
 * from notes stay; a cleared box removes its own key), and the pen habits the boxes show (colour and width most
 * used; pressure range and slant once `MEASURE_FROM` glyphs show them). `learned`: keys the page teaches that
 * learning from notes filled and the person has not written (their boxes show nothing), kept as they are.
 * Everything else (size, spacing, palette, diagram habits) stays as it was.
 */
export function profileFromBoxes(
  base: StyleProfile | null,
  boxes: ReadonlyMap<string, readonly InkElement[]>,
  taught = glyphsFromBoxes(boxes),
  learned: ReadonlySet<string> = new Set(),
): StyleProfile {
  const start = base ?? defaultStyleProfile();
  const strokes = [...boxes.values()].flatMap(penStrokes);
  const glyphs = glyphMap();
  const teaches = new Set(TEACH_KEYS);
  for (const key of Object.keys(start.glyphs)) if (!teaches.has(key) || learned.has(key)) glyphs[key] = start.glyphs[key]!;
  Object.assign(glyphs, taught);
  const values = Object.values(taught);
  const enough = values.length >= MEASURE_FROM;
  const slant = enough ? slantOf(values) : null;
  const pressured = values.reduce((sum, glyph) => sum + glyph.strokes.reduce((n, stroke) => n + stroke.pressures.length, 0), 0);
  return {
    ...start,
    pen: {
      ...start.pen,
      color: (mostUsed(strokes.map((stroke) => stroke.strokeColor.toLowerCase()).filter((color) => /^#[0-9a-f]{6}$/.test(color))) ?? start.pen.color),
      width: mostUsed(strokes.map((stroke) => stroke.strokeWidth)) ?? start.pen.width,
      pressure: enough && pressured >= 20 ? measurePressure(values) : start.pen.pressure,
      slant: slant ?? start.pen.slant,
    },
    glyphs,
  };
}

/** Characters of `text` the glyphs cannot write yet (a capital may borrow its small letter, never the other way). */
export function missingCharacters(text: string, glyphs: Readonly<Record<string, Glyph>>): string[] {
  const missing = new Set<string>();
  for (const char of text) {
    if (/\s/.test(char) || ownGlyph(glyphs, char) || (char.toLowerCase() !== char && ownGlyph(glyphs, char.toLowerCase()))) continue;
    if ("‘’“”–—…".includes(char)) continue;
    missing.add(char);
  }
  return [...missing];
}

/**
 * A preview of `text` in the taught hand: the words it can write, so a half-taught hand still shows something.
 * Null when no word can be written yet.
 */
export function previewSpec(text: string, glyphs: Readonly<Record<string, Glyph>>): InkSpec | null {
  const lines = text
    .split("\n")
    .map((line) =>
      line
        .split(/\s+/)
        .filter((word) => word && missingCharacters(word, glyphs).length === 0)
        .join(" "),
    )
    .filter(Boolean);
  if (!lines.length) return null;
  return { items: [{ kind: "write", text: lines.join("\n"), size: "heading", at: { after: "preview" } }] };
}
