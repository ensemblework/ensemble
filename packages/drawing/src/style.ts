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

export type GlyphPoint = [number, number];
export interface GlyphStroke {
  points: GlyphPoint[];
  /** One per point; empty when the pen gave none (a mouse, a finger). */
  pressures: number[];
}

/**
 * One character or word as the person writes it, in em units: 1 em is their x-height (the height of an "x"), x runs
 * from the glyph's left edge, y from the baseline (up is negative, so an ascender reaches about -1.8 and a
 * descender about 0.7). `advance` is the glyph's width.
 */
export interface Glyph {
  strokes: GlyphStroke[];
  advance: number;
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

export interface DiagramHabits {
  shapes: string[];
  colors: string[];
  edge: "straight" | "curved" | "elbow";
  direction: "down" | "right" | "up" | "left";
  labels: "typed" | "handwritten";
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
    glyphs: {},
  };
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
  const scaled = drawn.map((stroke) => ({
    points: stroke.points.map(([x, y]) => [(x - minX) / em, (y - guide.baseline) / em] as GlyphPoint),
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
    if (total <= GLYPH_POINTS_MAX || epsilon > 0.5) return { strokes: strokesOut, advance: round3(Math.max(0.05, (maxX - minX) / em)) };
    epsilon *= 1.6;
  }
}

/**
 * The lean of the writing in degrees (positive leans right), from the long near-upright segments of the glyphs
 * (their stems), each weighted by its length. Zero when there are too few to tell.
 */
export function measureSlant(glyphs: Iterable<Glyph>): number {
  let sumDx = 0;
  let sumDy = 0;
  for (const glyph of glyphs) {
    for (const stroke of glyph.strokes) {
      for (let i = 1; i < stroke.points.length; i += 1) {
        const [x0, y0] = stroke.points[i - 1]!;
        const [x1, y1] = stroke.points[i]!;
        let dx = x1 - x0;
        let dy = y1 - y0;
        // Stems, not curves: a simplified glyph keeps a straight stroke as one long segment and a curve as short ones.
        if (Math.abs(dy) < 2.5 * Math.abs(dx) || Math.hypot(dx, dy) < 0.3) continue;
        // Both directions of an upright stroke count the same way: as if drawn upwards.
        if (dy > 0) {
          dx = -dx;
          dy = -dy;
        }
        sumDx += dx;
        sumDy += -dy;
      }
    }
  }
  if (sumDy < 2) return 0;
  return Math.round((Math.atan(sumDx / sumDy) * 180) / Math.PI * 10) / 10;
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
      return [num(point[0], `${p}[0]`, -8, 64), num(point[1], `${p}[1]`, -8, 8)] as GlyphPoint;
    });
    if (!pts.length) refuse(`${at}.points must have at least one point.`);
    points += pts.length;
    const pressures = list(stroke.pressures, `${at}.pressures`, GLYPH_POINTS_MAX, (p, q) => num(p, q, 0, 1));
    if (pressures.length && pressures.length !== pts.length) refuse(`${at}.pressures must have one per point, or none.`);
    return { points: pts, pressures };
  });
  if (!strokes.length) refuse(`${path}.strokes must have at least one stroke.`);
  if (points > GLYPH_POINTS_MAX) refuse(`${path} has more than ${GLYPH_POINTS_MAX} points.`);
  return { strokes, advance: num(raw.advance, `${path}.advance`, 0.01, 64) };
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
    const glyphs: Record<string, Glyph> = {};
    for (const key of keys) {
      if (!key || [...key].length > GLYPH_KEY_MAX || /\s/.test(key) || !isStorableString(key)) refuse(`glyphs has a key that is not a character or a short word.`);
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
        size: num(pen.size, "pen.size", 3, 60),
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
      },
      glyphs,
    };
    return { ok: true, profile };
  } catch (error) {
    if (error instanceof ProfileRefused) return { ok: false, reason: error.message };
    throw error;
  }
}
