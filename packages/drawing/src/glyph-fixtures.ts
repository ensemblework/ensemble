import { type Glyph, type GlyphPoint, defaultStyleProfile, glyphBody, glyphMap, type StyleProfile } from "./style.js";

// A tiny single-stroke hand for tests: enough letters for "hello world", "Q3 goals:", "turn it in." and a few
// more, in em units (baseline 0, x-height -1). Not anyone's handwriting; the shapes only need to read.

const round = (n: number) => Math.round(n * 1000) / 1000;

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps = 12): GlyphPoint[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [round(cx + rx * Math.cos(a)), round(cy + ry * Math.sin(a))] as GlyphPoint;
  });
}

const PI = Math.PI;
const SHAPES: Record<string, GlyphPoint[][]> = {
  a: [arc(0.36, -0.5, 0.36, 0.5, -PI * 0.2, -PI * 0.2 - PI * 1.9), [[0.72, -1], [0.72, -0.12], [0.8, 0]]],
  d: [arc(0.36, -0.5, 0.36, 0.5, 0, -PI * 2), [[0.72, -1.75], [0.72, 0]]],
  e: [[[0.05, -0.5], [0.72, -0.5], ...arc(0.38, -0.5, 0.36, 0.5, 0, -PI * 1.75)]],
  g: [arc(0.36, -0.5, 0.36, 0.5, 0, -PI * 2), [[0.72, -1], [0.72, 0.45], ...arc(0.4, 0.45, 0.32, 0.22, 0, PI * 0.9, 6)]],
  h: [[[0.05, -1.75], [0.05, 0]], [[0.05, -0.55], ...arc(0.35, -0.55, 0.3, 0.45, PI, 2 * PI, 8), [0.65, 0]]],
  i: [[[0.1, -1], [0.1, 0]], [[0.1, -1.4], [0.11, -1.38]]],
  l: [[[0.1, -1.75], [0.08, -0.2], [0.2, 0]]],
  n: [[[0.05, -1], [0.05, 0]], [[0.05, -0.55], ...arc(0.35, -0.55, 0.3, 0.45, PI, 2 * PI, 8), [0.65, 0]]],
  o: [arc(0.38, -0.5, 0.38, 0.5, -PI / 2, -PI / 2 - 2 * PI, 16)],
  r: [[[0.05, -1], [0.05, 0]], [[0.05, -0.6], [0.2, -0.9], [0.45, -1], [0.6, -0.92]]],
  s: [[[0.6, -0.9], [0.4, -1], [0.12, -0.92], [0.08, -0.72], [0.3, -0.55], [0.55, -0.42], [0.6, -0.2], [0.4, 0], [0.1, -0.05]]],
  t: [[[0.25, -1.5], [0.25, -0.1], [0.4, 0]], [[0.05, -1], [0.5, -1]]],
  u: [[[0.05, -1], [0.05, -0.45], ...arc(0.35, -0.45, 0.3, 0.45, PI, 0, 8)], [[0.65, -1], [0.65, 0]]],
  w: [[[0, -1], [0.18, 0], [0.38, -0.75], [0.58, 0], [0.78, -1]]],
  Q: [arc(0.65, -0.8, 0.62, 0.8, -PI / 2, -PI / 2 - 2 * PI, 20), [[0.7, -0.25], [1, 0.1]]],
  "3": [[...arc(0.35, -1.2, 0.3, 0.4, -PI * 0.9, PI * 0.5, 8), ...arc(0.35, -0.4, 0.35, 0.42, -PI * 0.5, PI * 0.85, 8)]],
  ".": [[[0.05, -0.02], [0.06, 0]]],
  ":": [[[0.05, -0.72], [0.06, -0.7]], [[0.05, -0.02], [0.06, 0]]],
  ",": [[[0.08, -0.05], [0.05, 0.25]]],
};

function glyph(strokes: GlyphPoint[][], pressure: boolean): Glyph {
  let minX = Infinity;
  let maxX = -Infinity;
  for (const stroke of strokes) for (const [x] of stroke) [minX, maxX] = [Math.min(minX, x), Math.max(maxX, x)];
  const out = strokes.map((points) => ({
    points: points.map(([x, y]) => [round(x - minX), y] as GlyphPoint),
    pressures: pressure ? points.map((_, i) => round(0.35 + 0.3 * Math.sin((PI * i) / Math.max(1, points.length - 1)))) : [],
  }));
  return { strokes: out, ...glyphBody(out, maxX - minX) };
}

/** The test hand's glyphs; every second letter has no pressure, as if written with a mouse. */
export function handGlyphs(): Record<string, Glyph> {
  return Object.assign(glyphMap(), Object.fromEntries(Object.entries(SHAPES).map(([char, strokes], i) => [char, glyph(strokes, i % 2 === 0)])));
}

export function handProfile(changes: Partial<StyleProfile> = {}): StyleProfile {
  return { ...defaultStyleProfile(), glyphs: handGlyphs(), ...changes };
}
