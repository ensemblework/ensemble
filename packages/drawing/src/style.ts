import { isStorableString, jsonBytes } from "./validate.js";

/**
 * The style profile (build decision D6): how one person writes and draws, one per account and personal even in a
 * shared space. Pen habits, palette, diagram habits, and a capped set of glyphs: stroke samples of their own
 * letters and common words, normalised so `renderInkSpec` can lay them out at any size.
 */

export const STYLE_PROFILE_VERSION = 1;
/** Characters and words in a profile. */
export const GLYPH_KEYS_MAX = 160;
/** A word glyph's key: a common word, short. */
export const GLYPH_KEY_MAX = 24;
export const GLYPH_STROKES_MAX = 16;
/** Points in one glyph, all its strokes together, after simplifying. */
export const GLYPH_POINTS_MAX = 320;
export const STYLE_PROFILE_MAX_BYTES = 400 * 1024;
/**
 * Where a glyph's ink may be, in em: what a Teach my handwriting box can hold (x 0 to 10, y -2.9 to 1.25) with room
 * to spare, so a stored glyph can never draw a page full of ink.
 */
export const GLYPH_X_MAX = 12;
export const GLYPH_Y_MIN = -4;
export const GLYPH_Y_MAX = 2;
/** The longest segment between two points of a glyph (the bounds' diagonal) and the most ink in one, in em. */
export const GLYPH_SEGMENT_MAX = 14;
export const GLYPH_INK_MAX = 200;
/** Keys a glyph map refuses: on a plain object they would name its prototype's members. */
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type GlyphPoint = [number, number];
export interface GlyphStroke {
  points: GlyphPoint[];
  /** One per point; empty when the pen gave none (a mouse, a finger). */
  pressures: number[];
}

/**
 * One character or word as the person writes it, in em units: 1 em is their x-height (the height of an "x"), x runs
 * from the glyph's left edge, y from the baseline (up is negative, so an ascender reaches about -1.8 and a
 * descender about 0.7). `left` and `advance` are its body: the ink between the x-height line and the baseline,
 * which letters are spaced by, so a "T"'s bar or a "y"'s tail reaches over its neighbours as a hand's does. A glyph
 * with no body (an apostrophe) is spaced by all its ink. Without `left`, `advance` is the whole width.
 */
export interface Glyph {
  strokes: GlyphStroke[];
  advance: number;
  left?: number;
}

export interface PenHabits {
  color: string;
  /** Excalidraw `strokeWidth`. */
  width: number;
  pressure: { min: number; max: number };
  /** Degrees the writing leans: positive leans right. */
  slant: number;
  /** x-height in CSS pixels at body size. */
  size: number;
  /** Gap between letters and between words, in em. */
  letterSpacing: number;
  wordSpacing: number;
  /** Baseline to baseline, in em. */
  lineSpacing: number;
  /** How far the baseline wanders, as a standard deviation in em. */
  wobble: number;
}

/** Diagram habits a person can set themselves; a set one is never replaced by what is learned from their diagrams. */
export const DIAGRAM_HABITS = ["shapes", "colors", "edge", "direction", "labels"] as const;
export type DiagramHabit = (typeof DIAGRAM_HABITS)[number];

export interface DiagramHabits {
  shapes: string[];
  colors: string[];
  edge: "straight" | "curved" | "elbow";
  direction: "down" | "right" | "up" | "left";
  labels: "typed" | "handwritten";
  /** The habits the person set on Settings › Handwriting (the rest are defaults, or learned from their diagrams). */
  set?: DiagramHabit[];
  /** The habits learned from diagrams the person made themselves; one also in `set` is the person's. */
  learned?: DiagramHabit[];
}

export interface StyleProfile {
  version: typeof STYLE_PROFILE_VERSION;
  pen: PenHabits;
  highlighter: { color: string; width: number };
  palette: string[];
  diagram: DiagramHabits;
  glyphs: Record<string, Glyph>;
}

export function defaultStyleProfile(): StyleProfile {
  return {
    version: STYLE_PROFILE_VERSION,
    // An x-height of 11 px is handwriting a little larger than the page's 16 px type, as notes on an iPad are.
    pen: { color: "#1e1e1e", width: 0.5, pressure: { min: 0.3, max: 0.7 }, slant: 0, size: 11, letterSpacing: 0.24, wordSpacing: 0.8, lineSpacing: 3, wobble: 0.04 },
    highlighter: { color: "#ffd43b", width: 2.5 },
    palette: ["#1e1e1e", "#1971c2", "#e03131", "#2f9e44", "#f08c00"],
    diagram: { shapes: ["rectangle", "rounded"], colors: [], edge: "straight", direction: "down", labels: "typed" },
    glyphs: glyphMap(),
  };
}

/** An empty glyph map with no prototype, so a word like "constructor" is never found in it by accident. */
export function glyphMap(): Record<string, Glyph> {
  return Object.create(null) as Record<string, Glyph>;
}

/** The glyph for `key` the map holds itself, never one inherited from a prototype. */
export function ownGlyph(glyphs: Readonly<Record<string, Glyph>>, key: string): Glyph | undefined {
  return Object.hasOwn(glyphs, key) ? glyphs[key] : undefined;
}

/** The guide lines of a box the person wrote in, in the box's own units. */
export interface GlyphGuide {
  /** Where letters sit. */
  baseline: number;
  /** The top of an "x": one em above the baseline. */
  xHeight: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function distanceToSegment(p: GlyphPoint, a: GlyphPoint, b: GlyphPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer-Douglas-Peucker: the indices of the points kept within `epsilon` of the line. */
function simplify(points: readonly GlyphPoint[], epsilon: number): number[] {
  if (points.length <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = start + 1; i < end; i += 1) {
      const d = distanceToSegment(points[i]!, points[start]!, points[end]!);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > epsilon && at > 0) {
      keep[at] = 1;
      stack.push([start, at], [at, end]);
    }
  }
  const out: number[] = [];
  keep.forEach((flag, i) => flag && out.push(i));
  return out;
}

/**
 * A glyph from the strokes written in one box: moved to the glyph's left edge and the baseline, scaled so the
 * guide's x-height is 1 em, simplified, and capped at `GLYPH_POINTS_MAX` points. Null for an empty box.
 */
export function normaliseGlyph(strokes: ReadonlyArray<{ points: ReadonlyArray<readonly [number, number]>; pressures: readonly number[] }>, guide: GlyphGuide): Glyph | null {
  const em = guide.baseline - guide.xHeight;
  const drawn = strokes.filter((stroke) => stroke.points.length > 0).slice(0, GLYPH_STROKES_MAX);
  if (!drawn.length || !(em > 0)) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const stroke of drawn) {
    for (const [x] of stroke.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  // Kept inside the bounds a stored glyph may use (a box cannot reach past them).
  const scaled = drawn.map((stroke) => ({
    points: stroke.points.map(([x, y]) => [Math.min(GLYPH_X_MAX, (x - minX) / em), Math.max(GLYPH_Y_MIN, Math.min(GLYPH_Y_MAX, (y - guide.baseline) / em))] as GlyphPoint),
    pressures: stroke.pressures.length === stroke.points.length ? stroke.pressures : [],
  }));
  let epsilon = 0.012;
  for (;;) {
    const strokesOut = scaled.map((stroke) => {
      const kept = simplify(stroke.points, epsilon);
      return {
        points: kept.map((i) => [round3(stroke.points[i]![0]), round3(stroke.points[i]![1])] as GlyphPoint),
        pressures: stroke.pressures.length ? kept.map((i) => round3(stroke.pressures[i]!)) : [],
      };
    });
    const total = strokesOut.reduce((sum, stroke) => sum + stroke.points.length, 0);
    if (total <= GLYPH_POINTS_MAX || epsilon > 0.5) {
      // A scribble with more ink than a word has is not a glyph.
      if (inkLength(strokesOut) > GLYPH_INK_MAX) return null;
      return { strokes: strokesOut, ...glyphBody(strokesOut, Math.min(GLYPH_X_MAX, (maxX - minX) / em)) };
    }
    epsilon *= 1.6;
  }
}

function inkLength(strokes: readonly GlyphStroke[]): number {
  let length = 0;
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.points.length; i += 1) length += Math.hypot(stroke.points[i]![0] - stroke.points[i - 1]![0], stroke.points[i]![1] - stroke.points[i - 1]![1]);
  }
  return length;
}

/**
 * The band a glyph's body is measured in: from the x-height line (an "r"'s arm and a "t"'s bar touch it) down to the
 * baseline. Ink above it (a capital "T"'s bar, an "f"'s hook) and below it (a "y"'s tail) reaches over neighbours.
 */
const BODY_TOP = -1.02;
const BODY_BOTTOM = 0.05;

/**
 * A glyph's body (`left`, `advance`): the left and width of its ink between the x-height line and the baseline,
 * segments clipped to that band. Ink with no body there (an apostrophe, a quotation mark) is spaced by its whole
 * `width`.
 */
export function glyphBody(strokes: readonly GlyphStroke[], width: number): { left: number; advance: number } {
  let low = Infinity;
  let high = -Infinity;
  const take = (x: number) => {
    if (x < low) low = x;
    if (x > high) high = x;
  };
  const inside = (y: number) => y >= BODY_TOP && y <= BODY_BOTTOM;
  for (const stroke of strokes) {
    const points = stroke.points;
    if (points.length === 1 && inside(points[0]![1])) take(points[0]![0]);
    for (let i = 1; i < points.length; i += 1) {
      const [x0, y0] = points[i - 1]!;
      const [x1, y1] = points[i]!;
      if (inside(y0)) take(x0);
      if (inside(y1)) take(x1);
      for (const edge of [BODY_TOP, BODY_BOTTOM]) {
        if ((y0 - edge) * (y1 - edge) < 0) take(x0 + ((edge - y0) / (y1 - y0)) * (x1 - x0));
      }
    }
  }
  if (!(high >= low)) return { left: 0, advance: round3(Math.max(0.05, width)) };
  return { left: round3(low), advance: round3(Math.max(0.05, high - low)) };
}

/**
 * The lean of the writing in degrees (positive leans right). The glyphs are leaned back by each angle from -45° to
 * 45° in turn, and the angle whose stems stand most upright wins; the stems (long near-upright segments, each by its
 * length) then give the exact lean. A simplified glyph keeps a straight stroke as one long segment and a curve as
 * short ones, so curves do not count. Zero when there are too few stems to tell.
 */
export function measureSlant(glyphs: Iterable<Glyph>): number {
  return slantOf(glyphs) ?? 0;
}

/** The glyphs' slant in degrees, or null when they hold too few upright strokes to tell (an upright hand gives 0). */
export function slantOf(glyphs: Iterable<Glyph>): number | null {
  const segments: Array<[number, number]> = [];
  for (const glyph of glyphs) {
    for (const stroke of glyph.strokes) {
      for (let i = 1; i < stroke.points.length; i += 1) {
        let dx = stroke.points[i]![0] - stroke.points[i - 1]![0];
        let dy = stroke.points[i]![1] - stroke.points[i - 1]![1];
        if (Math.hypot(dx, dy) < 0.3) continue;
        // Both directions of a stroke count the same way: as if drawn upwards.
        if (dy > 0) {
          dx = -dx;
          dy = -dy;
        }
        segments.push([dx, -dy]);
      }
    }
  }
  // Under a lean `tan`, a stem rising by `up` moves right by `up * tan`: leaning it back takes that off.
  const stems = (tan: number) => {
    let across = 0;
    let up = 0;
    for (const [dx, rise] of segments) {
      const x = dx - rise * tan;
      if (rise < 2.5 * Math.abs(x)) continue;
      across += x;
      up += rise;
    }
    return { across, up };
  };
  let best = 0;
  let most = -1;
  for (let degrees = -45; degrees <= 45; degrees += 5) {
    const tan = Math.tan((degrees * Math.PI) / 180);
    const { up } = stems(tan);
    if (up > most + 1e-9 || (Math.abs(up - most) <= 1e-9 && Math.abs(degrees) < Math.abs(best))) {
      most = up;
      best = degrees;
    }
  }
  const tan = Math.tan((best * Math.PI) / 180);
  const { across, up } = stems(tan);
  if (up < 2) return null;
  return Math.round(((Math.atan(tan + across / up) * 180) / Math.PI) * 10) / 10;
}

/** The pressure range the glyphs were written with (the middle 90%), or the default without real pressure. */
export function measurePressure(glyphs: Iterable<Glyph>): { min: number; max: number } {
  const all: number[] = [];
  for (const glyph of glyphs) for (const stroke of glyph.strokes) all.push(...stroke.pressures);
  if (all.length < 20) return defaultStyleProfile().pen.pressure;
  all.sort((a, b) => a - b);
  const at = (q: number) => all[Math.min(all.length - 1, Math.floor(q * all.length))]!;
  return { min: round3(at(0.05)), max: round3(at(0.95)) };
}

// ---------------------------------------------------------------- validation

class ProfileRefused extends Error {}

function refuse(reason: string): never {
  throw new ProfileRefused(reason);
}

function num(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) refuse(`${path} must be a number from ${min} to ${max}.`);
  return value;
}

function color(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) refuse(`${path} must be a colour like #1e1e1e.`);
  return value.toLowerCase();
}

function obj(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) refuse(`${path} must be an object.`);
  return value as Record<string, unknown>;
}

function list<T>(value: unknown, path: string, max: number, each: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) refuse(`${path} must be a list.`);
  if (value.length > max) refuse(`${path} has more than ${max} entries.`);
  return value.map((item, i) => each(item, `${path}[${i}]`));
}

function word(value: unknown, path: string, max = 40): string {
  if (typeof value !== "string" || !value || value.length > max || !isStorableString(value)) refuse(`${path} must be short text.`);
  return value;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) refuse(`${path} must be one of ${allowed.join(", ")}.`);
  return value as T;
}

function glyph(value: unknown, path: string): Glyph {
  const raw = obj(value, path);
  let points = 0;
  const strokes = list(raw.strokes, `${path}.strokes`, GLYPH_STROKES_MAX, (item, at) => {
    const stroke = obj(item, at);
    const pts = list(stroke.points, `${at}.points`, GLYPH_POINTS_MAX, (point, p) => {
      if (!Array.isArray(point) || point.length !== 2) refuse(`${p} must be [x, y].`);
      return [num(point[0], `${p}[0]`, 0, GLYPH_X_MAX), num(point[1], `${p}[1]`, GLYPH_Y_MIN, GLYPH_Y_MAX)] as GlyphPoint;
    });
    if (!pts.length) refuse(`${at}.points must have at least one point.`);
    for (let i = 1; i < pts.length; i += 1) {
      if (Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]) > GLYPH_SEGMENT_MAX) refuse(`${at}.points has a segment longer than ${GLYPH_SEGMENT_MAX} em.`);
    }
    points += pts.length;
    const pressures = list(stroke.pressures, `${at}.pressures`, GLYPH_POINTS_MAX, (p, q) => num(p, q, 0, 1));
    if (pressures.length && pressures.length !== pts.length) refuse(`${at}.pressures must have one per point, or none.`);
    return { points: pts, pressures };
  });
  if (!strokes.length) refuse(`${path}.strokes must have at least one stroke.`);
  if (points > GLYPH_POINTS_MAX) refuse(`${path} has more than ${GLYPH_POINTS_MAX} points.`);
  if (inkLength(strokes) > GLYPH_INK_MAX) refuse(`${path} has more than ${GLYPH_INK_MAX} em of ink.`);
  const advance = num(raw.advance, `${path}.advance`, 0.01, GLYPH_X_MAX);
  if (raw.left === undefined) return { strokes, advance };
  const left = num(raw.left, `${path}.left`, 0, GLYPH_X_MAX);
  if (left + advance > GLYPH_X_MAX + 0.01) refuse(`${path}.left and advance reach past ${GLYPH_X_MAX} em.`);
  return { strokes, advance, left };
}

export type StyleProfileResult = { ok: true; profile: StyleProfile } | { ok: false; reason: string };

/** Checks a profile as a client sends it, with every cap, and returns a clean copy. */
export function validateStyleProfile(input: unknown): StyleProfileResult {
  try {
    if (jsonBytes(input) > STYLE_PROFILE_MAX_BYTES) refuse(`The profile is over ${STYLE_PROFILE_MAX_BYTES / 1024} KB.`);
    const raw = obj(input, "profile");
    if (raw.version !== STYLE_PROFILE_VERSION) refuse(`profile.version must be ${STYLE_PROFILE_VERSION}.`);
    const pen = obj(raw.pen, "pen");
    const pressure = obj(pen.pressure, "pen.pressure");
    const highlighter = obj(raw.highlighter, "highlighter");
    const diagram = obj(raw.diagram, "diagram");
    const glyphsIn = obj(raw.glyphs, "glyphs");
    const keys = Object.keys(glyphsIn);
    if (keys.length > GLYPH_KEYS_MAX) refuse(`glyphs has more than ${GLYPH_KEYS_MAX} entries.`);
    const glyphs = glyphMap();
    for (const key of keys) {
      if (!key || [...key].length > GLYPH_KEY_MAX || /\s/.test(key) || !isStorableString(key) || RESERVED_KEYS.has(key)) refuse(`glyphs has a key that is not a character or a short word.`);
      glyphs[key] = glyph(glyphsIn[key], `glyphs[${JSON.stringify(key)}]`);
    }
    const min = num(pressure.min, "pen.pressure.min", 0, 1);
    const profile: StyleProfile = {
      version: STYLE_PROFILE_VERSION,
      pen: {
        color: color(pen.color, "pen.color"),
        width: num(pen.width, "pen.width", 0.05, 8),
        pressure: { min, max: num(pressure.max, "pen.pressure.max", min, 1) },
        slant: num(pen.slant, "pen.slant", -45, 45),
        // An x-height of 40 px is very large handwriting; 60 px headings of it still fit a page.
        size: num(pen.size, "pen.size", 3, 40),
        letterSpacing: num(pen.letterSpacing, "pen.letterSpacing", -0.5, 2),
        wordSpacing: num(pen.wordSpacing, "pen.wordSpacing", 0.1, 4),
        lineSpacing: num(pen.lineSpacing, "pen.lineSpacing", 1, 8),
        wobble: num(pen.wobble, "pen.wobble", 0, 0.5),
      },
      highlighter: { color: color(highlighter.color, "highlighter.color"), width: num(highlighter.width, "highlighter.width", 0.05, 12) },
      palette: list(raw.palette, "palette", 16, (item, path) => color(item, path)),
      diagram: {
        shapes: list(diagram.shapes, "diagram.shapes", 24, (item, path) => word(item, path)),
        colors: list(diagram.colors, "diagram.colors", 16, (item, path) => word(item, path)),
        edge: oneOf(diagram.edge, "diagram.edge", ["straight", "curved", "elbow"] as const),
        direction: oneOf(diagram.direction, "diagram.direction", ["down", "right", "up", "left"] as const),
        labels: oneOf(diagram.labels, "diagram.labels", ["typed", "handwritten"] as const),
        ...(diagram.set === undefined ? {} : { set: [...new Set(list(diagram.set, "diagram.set", DIAGRAM_HABITS.length, (item, path) => oneOf(item, path, DIAGRAM_HABITS)))] }),
        ...(diagram.learned === undefined ? {} : { learned: [...new Set(list(diagram.learned, "diagram.learned", DIAGRAM_HABITS.length, (item, path) => oneOf(item, path, DIAGRAM_HABITS)))] }),
      },
      glyphs,
    };
    return { ok: true, profile };
  } catch (error) {
    if (error instanceof ProfileRefused) return { ok: false, reason: error.message };
    throw error;
  }
}
