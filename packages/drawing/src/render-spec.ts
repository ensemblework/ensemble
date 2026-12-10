import { newFreedraw } from "./factory.js";
import { BATCH_MAX_BYTES, POINTS_MAX } from "./limits.js";
import { keysBetween } from "./order.js";
import type { InkSpec, InkSpecEdgeStyle, InkSpecMark, InkSpecMarkType, InkSpecSize, InkSpecWrite } from "./spec.js";
import { type Glyph, type StyleProfile, measureSlant, ownGlyph } from "./style.js";
import type { EnsembleData, FreedrawElement, Point, TextAnchor } from "./types.js";
import { jsonBytes, validateElement } from "./validate.js";

/**
 * `renderInkSpec` (build decision D6): an ink spec drawn in the person's hand, with a seed so the same spec and
 * profile always give the same elements. It needs no browser layout: a mark is drawn in a unit box around its
 * words and the ink layer fits it to the words on screen (`placeStroke`), and handwriting is laid out in writing
 * spaces that scale with the column. The caller makes the writing spaces (a page edit), shows the elements for the
 * person to confirm, and writes both as one agent change.
 *
 * Its output is bounded whatever the profile: every element is checked with `validateElement`, a stroke has at
 * most `STROKE_POINTS_MAX` points, a render at most `INK_SPEC_ELEMENTS_MAX` elements (fewer with `room`) and
 * `INK_SPEC_BYTES_MAX` bytes, and a writing space at most `WRITING_SPACE_MAX` column widths (longer writing takes
 * several). An item that would pass any of them is typed text instead.
 */

/** Elements one render may make: one element write (`BATCH_MAX_ELEMENTS`). */
export const INK_SPEC_ELEMENTS_MAX = 1_000;
/** Bytes of the elements one render may make: one element write, less room for the request around them. */
export const INK_SPEC_BYTES_MAX = BATCH_MAX_BYTES - 64 * 1024;
/** Points in one drawn stroke: a long stroke is filled in more sparsely rather than past this. */
export const STROKE_POINTS_MAX = 2_000;
/** A writing space's height in column widths, as the page schema keeps it (`SPACE_MIN`, `SPACE_MAX` in page-blocks). */
export const WRITING_SPACE_MIN = 0.05;
export const WRITING_SPACE_MAX = 10;
/** The page column handwriting is laid out in when the caller does not say: about a page's width on a laptop. */
export const INK_SPEC_COLUMN = 640;
/** How wide writing at a point (a whiteboard) or at a diagram block runs before it wraps. */
const FREE_COLUMN = 480;
/** A diagram block's size when the caller does not say. */
const NODE_SIZE = { w: 200, h: 80 };
/** A typed word's nominal box for a mark: 16 px text is about 8 px a character and 22 px a line. */
const MARK_CHAR_W = 8;
const MARK_LINE_H = 22;
const SIZE_SCALE: Record<InkSpecSize, number> = { body: 1, heading: 1.5, small: 0.8 };
/** Room above the first baseline and below the last, in em: ascenders reach about 1.8 em, descenders 0.8. */
const ASCENT = 2;
const DESCENT = 1.1;
const PAD = 6;
/** The largest gap between drawn points, in the target's units: a pen at 240 Hz leaves about this much. */
const WRITE_STEP = 1.5;
const MARK_STEP = 3;
/** Bytes an element's z-order key adds once it is given one. */
const INDEX_BYTES = 24;
const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
/** An element id, as `validateElement` takes one. */
const CHANGE_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
/** Characters a glyph set may lack that have a plain stand-in. */
const PLAIN: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...", "\u00a0": " " };

export interface InkSpecLayout {
  /** The plain text of a page block, so a mark's anchor gets its character offsets and context. */
  blockText?: (blockId: string) => string | undefined;
  /** A diagram block's size, for writing anchored to it (default 200 by 80). */
  nodes?: (nodeId: string) => { w: number; h: number } | undefined;
}

export interface RenderInkSpecOptions {
  /** Same seed, spec and profile: the same elements, ids included. */
  seed: number;
  /** The agent change's id, on every element (`customData.ensemble.change`): Undo of the change deletes them. */
  change: string;
  /** The page column width the writing is laid out in, and the width a writing space's ink scales from. */
  column?: number;
  /** The target's highest z-order key: new elements go above it. */
  after?: string | null;
  /** Elements the target can still take (its limit less what it holds): no more are made. */
  room?: number;
  layout?: InkSpecLayout;
  /** The elements' `updated` time. Default now. */
  now?: number;
}

/** A writing space to insert in the page after `after` (a block, or the space before it): one page edit. */
export interface WritingSpaceRequest {
  item: number;
  after: string;
  /** The new paragraph's block id, which the ink is anchored to. */
  id: string;
  /** The space's height in column widths (the page schema's `space` attribute). */
  space: number;
}

/** An item written as typed text instead: no glyphs yet, a character without one, or too much to handwrite. */
export interface TypedRequest {
  item: number;
  text: string;
  size: InkSpecSize;
  at: InkSpecWrite["at"];
  reason: string;
}

/** A diagram edge for the block-diagram text, drawn in a hand style, so it stays joined when blocks move. */
export interface EdgeRequest {
  item: number;
  from: string;
  to: string;
  style: InkSpecEdgeStyle;
}

export interface InkSpecRender {
  elements: FreedrawElement[];
  spaces: WritingSpaceRequest[];
  typed: TypedRequest[];
  edges: EdgeRequest[];
  /** Items not drawn, with why (a mark whose words are not in its block, or no room for it). */
  skipped: Array<{ item: number; reason: string }>;
}

type Rand = () => number;
type Stroke = { points: Point[]; pressures: number[] };

function seeded(seed: number): Rand {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A normal deviate, cut at ±2.5 so one unlucky draw never throws a letter off the line. */
function gauss(rand: Rand): number {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  return Math.max(-2.5, Math.min(2.5, Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)));
}

function seededId(rand: Rand): string {
  let id = "";
  for (let i = 0; i < 21; i += 1) id += ID_ALPHABET[Math.floor(rand() * 64)];
  return id;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pressure along a mark: light at the ends, the person's middle in the body, as a pen stroke tapers. */
function taper(count: number, profile: StyleProfile, rand: Rand): number[] {
  const { min, max } = profile.pen.pressure;
  const drift = gauss(rand) * 0.03;
  return Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const body = Math.sin(Math.PI * Math.min(1, t * 1.25 + 0.05)) ** 0.6;
    return Math.round(Math.max(0, Math.min(1, min + (max - min) * (0.25 + 0.75 * body) + drift)) * 1000) / 1000;
  });
}

function strokeLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  return length;
}

/**
 * Points no further apart than `step`. A stroke is smoothed as it is drawn (perfect-freehand's streamline, as in
 * Excalidraw), which cuts the corners of a sparse polyline: glyphs are stored simplified, so they are filled in
 * again before they are drawn. A long stroke takes a longer step, so it never passes `maxPoints`.
 */
export function densifyStroke(stroke: { points: readonly Point[]; pressures: readonly number[] }, step: number, maxPoints = STROKE_POINTS_MAX): { points: Point[]; pressures: number[] } {
  const { points, pressures } = stroke;
  if (points.length < 2) return { points: [...points], pressures: [...pressures] };
  const room = Math.max(points.length, Math.min(maxPoints, POINTS_MAX));
  // Each segment adds at least one point: what is left over goes to filling the long ones in.
  const gap = Math.max(step, strokeLength(points) / Math.max(1, room - points.length));
  const outPoints: Point[] = [points[0]!];
  const outPressures: number[] = pressures.length ? [pressures[0]!] : [];
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const parts = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / gap));
    for (let k = 1; k <= parts; k += 1) {
      const t = k / parts;
      outPoints.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
      if (pressures.length) outPressures.push(Math.round((pressures[i - 1]! + (pressures[i]! - pressures[i - 1]!) * t) * 1000) / 1000);
    }
  }
  return { points: outPoints, pressures: outPressures };
}

// ---------------------------------------------------------------- marks

/** A mark's shape in its words' box (0,0 to w,h), drawn the way a hand draws it: never quite straight or closed. */
function markPoints(type: InkSpecMarkType, w: number, h: number, rand: Rand): Point[] {
  const out: Point[] = [];
  if (type === "circle") {
    const cx = w / 2;
    const cy = h / 2;
    const rx = w / 2 + Math.max(7, w * 0.06);
    const ry = h / 2 + Math.max(5, h * 0.22);
    const tilt = gauss(rand) * 0.035;
    const start = -Math.PI * 0.62 + gauss(rand) * 0.15;
    // Counter-clockwise on screen, as most people draw a circle, and a little past the start.
    const sweep = -Math.PI * 2 * (1.08 + rand() * 0.06);
    const phase = rand() * Math.PI * 2;
    const n = Math.max(32, Math.min(120, Math.round(((rx + ry) * Math.PI) / 4)));
    for (let i = 0; i < n; i += 1) {
      const t = i / (n - 1);
      const a = start + sweep * t;
      const wobble = (1 + 0.035 * Math.sin(a * 2 + phase)) * (1 - 0.05 * t);
      const x = rx * wobble * Math.cos(a);
      const y = ry * wobble * Math.sin(a);
      out.push([cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)]);
    }
    return out;
  }
  if (type === "box") {
    const pad = 5 + rand() * 2;
    const corners: Point[] = [
      [-pad - 1, -pad + gauss(rand)],
      [w + pad + gauss(rand), -pad - 1],
      [w + pad + 1, h + pad + gauss(rand)],
      [-pad + gauss(rand), h + pad + 1],
      [-pad + 1, -pad - 3],
    ];
    for (let c = 1; c < corners.length; c += 1) {
      const [ax, ay] = corners[c - 1]!;
      const [bx, by] = corners[c]!;
      const n = Math.max(4, Math.round(Math.hypot(bx - ax, by - ay) / 8));
      const bow = gauss(rand) * 0.8;
      for (let i = c === 1 ? 0 : 1; i <= n; i += 1) {
        const t = i / n;
        const nx = -(by - ay);
        const ny = bx - ax;
        const length = Math.hypot(nx, ny) || 1;
        const bend = Math.sin(Math.PI * t) * bow;
        out.push([ax + (bx - ax) * t + (nx / length) * bend, ay + (by - ay) * t + (ny / length) * bend]);
      }
    }
    return out;
  }
  // A line across the words: under them, through them, or over them for a highlighter.
  const y0 = type === "underline" ? h + 2 : type === "strike" ? h * 0.55 : h / 2;
  const rise = type === "highlight" ? gauss(rand) * 0.4 : -1 - rand() * 1.5;
  const sag = type === "highlight" ? 0.4 : 0.9 + rand() * 0.6;
  const left = type === "highlight" ? -2 : -3 - rand() * 2;
  const right = w + (type === "highlight" ? 2 : 3 + rand() * 2);
  const n = Math.max(8, Math.min(80, Math.round((right - left) / 6)));
  for (let i = 0; i < n; i += 1) {
    const t = i / (n - 1);
    out.push([left + (right - left) * t, y0 + rise * t + Math.sin(Math.PI * t) * sag]);
  }
  return out;
}

function markAnchor(mark: InkSpecMark, column: number, layout: InkSpecLayout | undefined): { anchor: TextAnchor } | { missing: string } {
  const { block, quote } = mark.target;
  const chars = [...quote].length;
  const lines = Math.max(1, Math.ceil((chars * MARK_CHAR_W) / column));
  const anchor: TextAnchor = { kind: "text", block, quote, start: 0, end: quote.length, lines, w: Math.max(12, Math.min(column, chars * MARK_CHAR_W)), h: MARK_LINE_H * lines };
  const text = layout?.blockText?.(block);
  if (text !== undefined) {
    const start = text.indexOf(quote);
    if (start < 0) return { missing: `The words "${quote.slice(0, 60)}" are not in block ${block}.` };
    anchor.start = start;
    anchor.end = start + quote.length;
    // Context by code point, so a slice never splits a character in two.
    const prefix = [...text.slice(0, start)].slice(-32).join("");
    const suffix = [...text.slice(anchor.end)].slice(0, 32).join("");
    if (prefix) anchor.prefix = prefix;
    if (suffix) anchor.suffix = suffix;
  }
  return { anchor };
}

// ---------------------------------------------------------------- handwriting

/** The person's glyph for a character: their own, or for a capital they have not written, their small letter. */
function glyphFor(profile: StyleProfile, char: string): Glyph | undefined {
  const own = ownGlyph(profile.glyphs, char);
  if (own) return own;
  const lower = char.toLowerCase();
  return lower !== char ? ownGlyph(profile.glyphs, lower) : undefined;
}

type Word = { glyphs: Glyph[]; width: number };

/** The text's words as glyphs, line by line, and how many strokes they take; or the first character missing. */
function wordsOf(text: string, profile: StyleProfile): { lines: Word[][]; strokes: number } | { missing: string } {
  let plain = "";
  for (const char of text.replace(/\r\n?/g, "\n").replace(/\t/g, " ")) plain += PLAIN[char] ?? char;
  const lines: Word[][] = [];
  let strokes = 0;
  for (const line of plain.split("\n")) {
    const words: Word[] = [];
    for (const word of line.split(/ +/).filter(Boolean)) {
      const whole = [...word].length > 1 ? ownGlyph(profile.glyphs, word) : undefined;
      const glyphs: Glyph[] = [];
      if (whole) glyphs.push(whole);
      else {
        for (const char of word) {
          const glyph = glyphFor(profile, char);
          if (!glyph) return { missing: char };
          glyphs.push(glyph);
        }
      }
      for (const glyph of glyphs) strokes += glyph.strokes.length;
      const spacing = profile.pen.letterSpacing * (glyphs.length - 1);
      words.push({ glyphs, width: glyphs.reduce((sum, glyph) => sum + glyph.advance, 0) + spacing });
    }
    lines.push(words);
  }
  return { lines, strokes };
}

type Line = { top: number; bottom: number; strokes: Stroke[] };

/**
 * Handwriting laid out from the top-left of a box `column` wide, line by line, each line's strokes in that box's
 * units with its top and bottom. Letters are spaced by their bodies (`left`, `advance`), so bars and tails reach over
 * their neighbours. Each word sits on a baseline that wanders by the person's wobble; each letter varies a little
 * in size and lean, so a repeated letter is never a copy.
 */
function layoutWriting(lines: Word[][], size: InkSpecSize, profile: StyleProfile, column: number, shear: number, rand: Rand): Line[] {
  const pen = profile.pen;
  const em = pen.size * SIZE_SCALE[size];
  const out: Line[] = [];
  let baseline = PAD + ASCENT * em;
  let line: Line | null = null;
  const newLine = () => {
    if (line) baseline += pen.lineSpacing * em;
    line = { top: baseline - ASCENT * em, bottom: baseline + DESCENT * em, strokes: [] };
    out.push(line);
    return line;
  };
  for (const words of lines) {
    let current = newLine();
    let x = PAD;
    for (const word of words) {
      const wordWidth = word.width * em;
      if (x > PAD && x + wordWidth > column - PAD) {
        current = newLine();
        x = PAD;
      }
      const wordDrop = gauss(rand) * pen.wobble * em;
      const wordLean = gauss(rand) * 0.02;
      for (const glyph of word.glyphs) {
        const scale = 1 + gauss(rand) * 0.025;
        const drop = wordDrop + gauss(rand) * pen.wobble * em * 0.35;
        const lean = shear + wordLean + gauss(rand) * 0.015;
        // The glyph's body starts at x; ink left of its body (a bar, a tail) reaches back over the gap.
        const origin = x - (glyph.left ?? 0) * scale * em;
        for (const stroke of glyph.strokes) {
          const points = stroke.points.map(([gx, gy]) => [origin + (gx - gy * lean) * scale * em, baseline + drop + gy * scale * em] as Point);
          current.strokes.push(densifyStroke({ points, pressures: stroke.pressures }, WRITE_STEP));
        }
        x += (glyph.advance * scale + pen.letterSpacing) * em;
      }
      x += (pen.wordSpacing - pen.letterSpacing) * em;
    }
  }
  return out;
}

/** Lines packed into writing spaces of at most `WRITING_SPACE_MAX` column widths, each space's strokes from its top. */
function spacesOf(lines: Line[], column: number): Array<{ strokes: Stroke[]; height: number }> | null {
  const most = WRITING_SPACE_MAX * column;
  const out: Array<{ strokes: Stroke[]; height: number }> = [];
  let start = 0;
  while (start < lines.length) {
    const top = lines[start]!.top - PAD;
    let end = start;
    while (end + 1 < lines.length && lines[end + 1]!.bottom + PAD - top <= most) end += 1;
    const height = lines[end]!.bottom + PAD - top;
    if (height > most) return null;
    const strokes = lines.slice(start, end + 1).flatMap((line) => line.strokes.map((stroke) => ({ points: stroke.points.map(([px, py]) => [px, py - top] as Point), pressures: stroke.pressures })));
    out.push({ strokes, height });
    start = end + 1;
  }
  return out;
}

// ---------------------------------------------------------------- render

type Placed = { stroke: Stroke; x: number; y: number };

/**
 * Draws an ink spec (checked with `validateInkSpec`) in the person's hand. Marks become one stroke each, anchored to
 * their words; `write` items become glyph strokes in writing spaces (pages), anchored to a block (diagrams), or at a
 * point (whiteboards), or typed-text requests when the person has no glyph for a character or the writing would
 * pass a bound; edges become requests for the block-diagram text. Every element passes `validateElement` and
 * carries `by: "agent"` and the change id.
 */
export function renderInkSpec(spec: InkSpec, profile: StyleProfile, options: RenderInkSpecOptions): InkSpecRender {
  if (!CHANGE_RE.test(options.change)) throw new TypeError("renderInkSpec: options.change must be an element id (letters, digits, . _ : -).");
  const rand = seeded(options.seed);
  const column = Math.min(4_000, Math.max(80, Number.isFinite(options.column) ? options.column! : INK_SPEC_COLUMN));
  const updated = options.now ?? Date.now();
  // Room that is not a number (NaN) leaves none: the cap must never be lost.
  const room = options.room === undefined ? INK_SPEC_ELEMENTS_MAX : Number.isNaN(options.room) ? 0 : Math.floor(options.room);
  const most = Math.max(0, Math.min(INK_SPEC_ELEMENTS_MAX, room));
  const out: InkSpecRender = { elements: [], spaces: [], typed: [], edges: [], skipped: [] };
  let bytes = 0;
  const lastSpace = new Map<string, string>();
  const glyphs = Object.values(profile.glyphs);
  // The glyphs already lean the way the person wrote them in the boxes; only the difference to their usual
  // slant (learned from their notes) is added.
  const shear = glyphs.length ? Math.tan(((profile.pen.slant - measureSlant(glyphs)) * Math.PI) / 180) : 0;

  /** The strokes as elements, each checked; null when one fails or they would pass the render's bounds. */
  const build = (placed: readonly Placed[], ensemble: EnsembleData, highlighter: boolean, pending = 0): FreedrawElement[] | null => {
    const made: FreedrawElement[] = [];
    let size = 0;
    for (const { stroke, x, y } of placed) {
      // Points relative to the first, as the ink layer stores a stroke; a dot keeps two points apart so it draws.
      const [ox, oy] = stroke.points[0]!;
      const points = stroke.points.map(([px, py]) => [r2(px - ox), r2(py - oy)] as Point);
      let pressures = stroke.pressures.length === stroke.points.length ? stroke.pressures : taper(points.length, profile, rand);
      if (points.length === 1) {
        points.push([0.01, 0.01]);
        pressures = [pressures[0]!, pressures[0]!];
      } else if (points.every(([px, py]) => px === 0 && py === 0)) points[points.length - 1] = [0.01, 0.01];
      const element = newFreedraw({
        id: seededId(rand),
        x: r2(x),
        y: r2(y),
        points,
        pressures,
        strokeColor: highlighter ? profile.highlighter.color : profile.pen.color,
        strokeWidth: highlighter ? profile.highlighter.width : profile.pen.width,
        opacity: highlighter ? 40 : 100,
        roughness: 0,
        seed: Math.floor(rand() * 2 ** 31),
        versionNonce: Math.floor(rand() * 2 ** 31),
        index: null,
        updated,
        customData: { ensemble: { ...ensemble } },
      });
      if (!validateElement(element).ok) return null;
      size += jsonBytes(element) + INDEX_BYTES;
      made.push(element);
    }
    if (out.elements.length + pending + made.length > most || bytes + size > INK_SPEC_BYTES_MAX) return null;
    bytes += size;
    return made;
  };

  spec.items.forEach((item, index) => {
    if (item.kind === "edge") {
      out.edges.push({ item: index, from: item.from, to: item.to, style: item.style ?? "hand" });
      return;
    }
    if (item.kind === "mark") {
      const found = markAnchor(item, column, options.layout);
      if ("missing" in found) {
        out.skipped.push({ item: index, reason: found.missing });
        return;
      }
      const highlighter = item.type === "highlight";
      const { points } = densifyStroke({ points: markPoints(item.type, found.anchor.w, found.anchor.h, rand), pressures: [] }, MARK_STEP);
      const pressures = highlighter ? points.map(() => 0.5) : taper(points.length, profile, rand);
      const ensemble: EnsembleData = { anchor: found.anchor, by: "agent", change: options.change };
      if (highlighter) ensemble.role = "highlighter";
      const made = build([{ stroke: { points, pressures }, x: points[0]![0], y: points[0]![1] }], ensemble, highlighter);
      if (!made) out.skipped.push({ item: index, reason: out.elements.length >= most ? "There is no room for more ink here." : "The mark could not be drawn." });
      else out.elements.push(...made);
      return;
    }
    const size = item.size ?? "body";
    const typed = (reason: string) => out.typed.push({ item: index, text: item.text, size, at: item.at, reason });
    if (!glyphs.length) return typed("No handwriting has been taught yet.");
    const words = wordsOf(item.text, profile);
    if ("missing" in words) return typed(`No handwriting for ${JSON.stringify(words.missing)} yet.`);
    // Counted before any layout: writing that cannot fit is never drawn.
    if (out.elements.length + words.strokes > most) return typed(out.elements.length >= most || most < INK_SPEC_ELEMENTS_MAX ? "There is no room for that much ink here." : "Too long to handwrite in one change.");
    const at = item.at;
    if ("after" in at) {
      const spaces = spacesOf(layoutWriting(words.lines, size, profile, column, shear, rand), column);
      if (!spaces) return typed("Too large to handwrite here.");
      const requests: WritingSpaceRequest[] = [];
      const made: FreedrawElement[] = [];
      let after = lastSpace.get(at.after) ?? at.after;
      for (const space of spaces) {
        const id = seededId(rand);
        requests.push({ item: index, after, id, space: Math.max(WRITING_SPACE_MIN, Math.round((space.height / column) * 10_000) / 10_000) });
        after = id;
        const part = build(
          space.strokes.map((stroke) => ({ stroke, x: stroke.points[0]![0], y: stroke.points[0]![1] })),
          { anchor: { kind: "block", id }, w: column, by: "agent", change: options.change },
          false,
          made.length,
        );
        if (!part) {
          bytes -= made.reduce((sum, element) => sum + jsonBytes(element) + INDEX_BYTES, 0);
          return typed("Too long to handwrite in one change.");
        }
        made.push(...part);
      }
      lastSpace.set(at.after, after);
      out.spaces.push(...requests);
      out.elements.push(...made);
      return;
    }
    const lines = layoutWriting(words.lines, size, profile, FREE_COLUMN, shear, rand);
    let ensemble: EnsembleData;
    let dx: number;
    let dy: number;
    if ("node" in at) {
      // Under its block, anchored to it, so the note moves and scales with the block.
      const box = options.layout?.nodes?.(at.node);
      const w = box && box.w > 0 ? box.w : NODE_SIZE.w;
      const h = box && box.h > 0 ? box.h : NODE_SIZE.h;
      ensemble = { anchor: { kind: "node", id: at.node, w, h }, by: "agent", change: options.change };
      dx = 0;
      dy = h + 4;
    } else {
      ensemble = { by: "agent", change: options.change };
      dx = at.x;
      dy = at.y;
    }
    const made = build(
      lines.flatMap((line) => line.strokes.map((stroke) => ({ stroke, x: stroke.points[0]![0] + dx, y: stroke.points[0]![1] + dy }))),
      ensemble,
      false,
    );
    if (!made) return typed("Too long to handwrite here.");
    out.elements.push(...made);
  });

  const keys = out.elements.length ? keysBetween(options.after ?? null, null, out.elements.length) : [];
  out.elements.forEach((element, i) => {
    element.index = keys[i]!;
  });
  return out;
}
