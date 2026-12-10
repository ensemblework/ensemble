import assert from "node:assert/strict";
import test from "node:test";
import { handGlyphs, handProfile } from "./glyph-fixtures.js";
import {
  GLYPH_KEYS_MAX,
  GLYPH_POINTS_MAX,
  defaultStyleProfile,
  measurePressure,
  measureSlant,
  normaliseGlyph,
  validateStyleProfile,
} from "./style.js";

test("a box's strokes become a glyph in em units from the baseline and the left edge", () => {
  // A box with its baseline at y 90 and its x-height line at y 50: 40 units to an em.
  const guide = { baseline: 90, xHeight: 50 };
  const glyph = normaliseGlyph(
    [
      { points: [[30, 10], [30, 90]], pressures: [0.2, 0.6] },
      { points: [[30, 70], [50, 50], [70, 70], [70, 90]], pressures: [] },
    ],
    guide,
  );
  assert.ok(glyph);
  assert.deepEqual(glyph.strokes[0], { points: [[0, -2], [0, 0]], pressures: [0.2, 0.6] });
  assert.deepEqual(glyph.strokes[1]!.points, [[0, -0.5], [0.5, -1], [1, -0.5], [1, 0]]);
  assert.deepEqual(glyph.strokes[1]!.pressures, []);
  assert.equal(glyph.advance, 1);
  assert.equal(normaliseGlyph([], guide), null);
  assert.equal(normaliseGlyph([{ points: [], pressures: [] }], guide), null);
  assert.equal(normaliseGlyph([{ points: [[1, 1]], pressures: [] }], { baseline: 10, xHeight: 10 }), null);
});

test("a glyph is simplified and capped, its pressures kept with the points that stay", () => {
  // A straight line of 500 points with a pen: two points are enough to draw it.
  const points = Array.from({ length: 500 }, (_, i) => [i / 10, 50] as [number, number]);
  const line = normaliseGlyph([{ points, pressures: points.map((_, i) => i / 499) }], { baseline: 50, xHeight: 30 })!;
  assert.deepEqual(line.strokes[0]!.points, [[0, 0], [2.495, 0]]);
  assert.deepEqual(line.strokes[0]!.pressures, [0, 1]);
  // A dense scribble is thinned until it fits.
  const scribble = Array.from({ length: 4_000 }, (_, i) => [i / 40 + Math.sin(i) * 3, 40 + Math.cos(i * 1.3) * 20] as [number, number]);
  const capped = normaliseGlyph([{ points: scribble, pressures: [] }], { baseline: 60, xHeight: 20 })!;
  const total = capped.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
  assert.ok(total <= GLYPH_POINTS_MAX, `${total} points`);
  assert.ok(total > 20);
});

test("slant is measured from the upright strokes and pressure from the middle of its range", () => {
  const upright = measureSlant(Object.values(handGlyphs()));
  assert.ok(Math.abs(upright) < 2, String(upright));
  const lean = Math.tan((12 * Math.PI) / 180);
  const slanted = Object.values(handGlyphs()).map((glyph) => ({
    ...glyph,
    strokes: glyph.strokes.map((stroke) => ({ ...stroke, points: stroke.points.map(([x, y]) => [x - y * lean, y] as [number, number]) })),
  }));
  // Within a degree or two: the diagonals of a "w" count as stems at one lean and not at another.
  assert.ok(Math.abs(measureSlant(slanted) - 12) < 1.5, String(measureSlant(slanted)));
  assert.equal(measureSlant([]), 0);
  const pressure = measurePressure(Object.values(handGlyphs()));
  assert.ok(pressure.min >= 0.35 && pressure.min < 0.4, JSON.stringify(pressure));
  assert.ok(pressure.max > 0.6 && pressure.max <= 0.65, JSON.stringify(pressure));
  assert.deepEqual(measurePressure([]), defaultStyleProfile().pen.pressure);
});

test("a profile is checked field by field and comes back clean", () => {
  const profile = handProfile();
  const result = validateStyleProfile(JSON.parse(JSON.stringify(profile)));
  assert.ok(result.ok, result.ok ? "" : result.reason);
  assert.deepEqual(result.profile, profile);
  assert.ok(validateStyleProfile(defaultStyleProfile()).ok);
  const upper = validateStyleProfile({ ...profile, pen: { ...profile.pen, color: "#ABCDEF" } });
  assert.ok(upper.ok && upper.profile.pen.color === "#abcdef");
  // Unknown fields are dropped, not stored.
  const extra = validateStyleProfile({ ...profile, secret: "x", pen: { ...profile.pen, note: 1 } });
  assert.ok(extra.ok && !("secret" in extra.profile) && !("note" in extra.profile.pen));
});

test("a profile over any cap, or with a wrong value, is refused with the reason", () => {
  const base = handProfile();
  const reason = (input: unknown) => {
    const result = validateStyleProfile(input);
    assert.equal(result.ok, false);
    return (result as { reason: string }).reason;
  };
  assert.equal(reason({ ...base, version: 2 }), "profile.version must be 1.");
  assert.equal(reason({ ...base, pen: { ...base.pen, color: "red" } }), "pen.color must be a colour like #1e1e1e.");
  assert.equal(reason({ ...base, pen: { ...base.pen, size: 0 } }), "pen.size must be a number from 3 to 60.");
  assert.match(reason({ ...base, pen: { ...base.pen, pressure: { min: 0.8, max: 0.2 } } }), /pen.pressure.max must be a number from 0.8 to 1/);
  assert.match(reason({ ...base, diagram: { ...base.diagram, edge: "zigzag" } }), /diagram.edge must be one of/);
  const glyph = base.glyphs.a!;
  const many = Object.fromEntries(Array.from({ length: GLYPH_KEYS_MAX + 1 }, (_, i) => [`w${i}`, glyph]));
  assert.equal(reason({ ...base, glyphs: many }), `glyphs has more than ${GLYPH_KEYS_MAX} entries.`);
  assert.match(reason({ ...base, glyphs: { "two words": glyph } }), /not a character or a short word/);
  assert.match(reason({ ...base, glyphs: { ["x".repeat(25)]: glyph } }), /not a character or a short word/);
  const heavy = { strokes: [{ points: Array.from({ length: GLYPH_POINTS_MAX + 1 }, () => [0, 0]), pressures: [] }], advance: 1 };
  assert.match(reason({ ...base, glyphs: { a: heavy } }), /more than 320 entries|more than 320 points/);
  assert.match(reason({ ...base, glyphs: { a: { strokes: [{ points: [[0, 0], [1, 1]], pressures: [0.5] }], advance: 1 } } }), /one per point/);
  assert.match(reason({ ...base, glyphs: { a: { strokes: [], advance: 1 } } }), /at least one stroke/);
  assert.match(reason({ ...base, glyphs: { a: { strokes: [{ points: [[0, Number.POSITIVE_INFINITY]], pressures: [] }], advance: 1 } } }), /must be a number/);
  assert.match(reason({ ...base, palette: Array.from({ length: 17 }, () => "#000000") }), /palette has more than 16/);
  assert.match(reason(null), /profile must be an object/);
  assert.match(reason({ ...base, glyphs: { pad: { strokes: [{ points: [[0, 0]], pressures: [] }], advance: 1, x: "y".repeat(500 * 1024) } } }), /over 400 KB/);
});
