import assert from "node:assert/strict";
import test from "node:test";
import { GLYPH_KEYS_MAX, defaultStyleProfile, renderInkSpec, validateStyleProfile } from "@ensemble/drawing";
import { createFreedraw, type FreedrawElement, type InkElement } from "../ink/element";
import {
  CHAR_BOX,
  GUIDE,
  TEACH_KEYS,
  WORD_BOX,
  boxFrameId,
  boxFromGlyph,
  glyphFromBox,
  glyphsFromBoxes,
  missingCharacters,
  previewSpec,
  MEASURE_FROM,
  profileFromBoxes,
} from "./teach";

let order = 0;
function stroke(points: Array<[number, number]>, options: { color?: string; width?: number; pressure?: boolean; highlighter?: boolean } = {}): InkElement {
  const element = createFreedraw({
    points: points.map(([x, y]) => ({ x, y })),
    pressures: options.pressure === false ? [] : points.map((_, i) => 0.3 + (0.4 * i) / Math.max(1, points.length - 1)),
    simulatePressure: options.pressure === false,
    strokeColor: options.color ?? "#1e1e1e",
    strokeWidth: options.width ?? 0.5,
    opacity: options.highlighter ? 40 : 100,
    role: options.highlighter ? "highlighter" : undefined,
    index: `a${order++}`,
  });
  return element;
}

/** An "l": one stroke from the ascender line to the baseline. */
const ell = (x = 50, options = {}) => [stroke([[x, GUIDE.ascender], [x, GUIDE.baseline]], options)];
/** An "o": a ring between the x-height line and the baseline. */
const oh = (options = {}) => [
  stroke(
    Array.from({ length: 20 }, (_, i) => [50 + 12 * Math.cos((i / 19) * Math.PI * 2), 58 + 12 * Math.sin((i / 19) * Math.PI * 2)] as [number, number]),
    options,
  ),
];

test("every box has a frame id of its own and a key a profile accepts", () => {
  const ids = TEACH_KEYS.map(boxFrameId);
  assert.equal(new Set(ids).size, TEACH_KEYS.length);
  for (const id of ids) assert.match(id, /^teach-[0-9a-f-]+$/);
  assert.ok(GLYPH_KEYS_MAX - TEACH_KEYS.length >= 60, "room left for word samples the learning job adds");
  assert.equal(new Set(TEACH_KEYS).size, TEACH_KEYS.length);
  assert.ok(WORD_BOX.width / WORD_BOX.height > 2 && CHAR_BOX.width === CHAR_BOX.height);
});

test("a box's pen strokes become a glyph in em units; highlighter and erased strokes are not part of it", () => {
  const glyph = glyphFromBox(ell());
  assert.ok(glyph);
  // 24 frame units to an em: the ascender line is (70 - 22) / 24 = 2 em above the baseline.
  assert.deepEqual(glyph.strokes[0]!.points, [[0, -2], [0, 0]]);
  assert.equal(glyph.strokes[0]!.pressures.length, 2);
  const erased = { ...ell(60)[0]!, isDeleted: true } as InkElement;
  const marker = stroke([[10, 60], [90, 60]], { highlighter: true });
  const kept = glyphFromBox([...ell(), erased, marker]);
  assert.equal(kept!.strokes.length, 1);
  assert.equal(glyphFromBox([]), null);
  assert.equal(glyphFromBox([marker]), null);
});

test("a saved glyph drawn back into its box gives the same glyph again", () => {
  const glyph = glyphFromBox(oh())!;
  const drawn = boxFromGlyph(glyph, CHAR_BOX, { color: "#1971c2", width: 0.9 });
  assert.equal(drawn.length, 1);
  assert.equal((drawn[0] as { strokeColor: string }).strokeColor, "#1971c2");
  // Filled in for drawing: no two points further apart than 1.5 units, so the smoothing keeps its corners.
  const points = (drawn[0] as FreedrawElement).points;
  assert.ok(points.length > glyph.strokes[0]!.points.length * 2);
  for (let i = 1; i < points.length; i += 1) assert.ok(Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]) <= 1.51);
  // Read back, it is the same shape: every point within 0.03 em of the saved stroke.
  const again = glyphFromBox(drawn)!;
  assert.ok(Math.abs(again.advance - glyph.advance) < 0.01);
  const line = glyph.strokes[0]!.points;
  const near = ([x, y]: readonly [number, number]) =>
    Math.min(
      ...line.slice(1).map(([bx, by], i) => {
        const [ax, ay] = line[i]!;
        const length = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
        return Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
      }),
    );
  for (const point of again.strokes[0]!.points) assert.ok(near(point) < 0.03, `${point} is off the saved stroke`);
});

test("the profile takes the glyphs and the pen most used, and keeps everything else it had", () => {
  const base = { ...defaultStyleProfile(), palette: ["#2f9e44"], pen: { ...defaultStyleProfile().pen, size: 14 } };
  const boxes = new Map<string, InkElement[]>([
    ["l", ell(50, { color: "#e03131", width: 0.9 })],
    ["o", oh({ color: "#e03131", width: 0.9 })],
    ["the", [...ell(30, { color: "#1e1e1e" })]],
    ["x", []],
  ]);
  const profile = profileFromBoxes(base, boxes);
  assert.deepEqual(Object.keys(profile.glyphs).sort(), ["l", "o", "the"]);
  assert.equal(profile.pen.color, "#e03131");
  assert.equal(profile.pen.width, 0.9);
  assert.equal(profile.pen.size, 14, "size is not learned from boxes");
  assert.deepEqual(profile.palette, ["#2f9e44"]);
  assert.equal(profile.pen.slant, 0, "upright strokes");
  const checked = validateStyleProfile(JSON.parse(JSON.stringify(profile)));
  assert.ok(checked.ok, checked.ok ? "" : checked.reason);
  // Without a saved profile the defaults fill in.
  assert.equal(profileFromBoxes(null, new Map()).pen.color, defaultStyleProfile().pen.color);
});

test("a save keeps glyphs the page does not teach, and a cleared box removes its own", () => {
  const learned = glyphFromBox(ell())!;
  const base = { ...defaultStyleProfile(), glyphs: Object.assign(Object.create(null), { meeting: learned, o: learned, l: learned }) };
  // The "o" box was cleared; "l" is written again; "meeting" is a word the learning job added.
  const profile = profileFromBoxes(base, new Map([["l", ell(40)], ["o", []]]));
  assert.deepEqual(Object.keys(profile.glyphs).sort(), ["l", "meeting"]);
  assert.equal(profile.glyphs.meeting, learned);
  assert.equal(Object.getPrototypeOf(profile.glyphs), null);
});

test("the preview writes the words it can, and names the letters still to teach", () => {
  const glyphs = glyphsFromBoxes(new Map([["l", ell()], ["o", oh()]]));
  assert.deepEqual(missingCharacters("Lol, lo", glyphs), [","], "a capital borrows its small letter");
  assert.deepEqual(missingCharacters("constructor toString", glyphs).includes("c"), true, "no prototype member counts as a glyph");
  const capitals = glyphsFromBoxes(new Map([["L", ell()]]));
  assert.deepEqual(missingCharacters("Ll", capitals), ["l"], "a small letter never borrows its capital");
  assert.deepEqual(previewSpec("lol ox lo\nzz", glyphs), { items: [{ kind: "write", text: "lol lo", size: "heading", at: { after: "preview" } }] });
  assert.equal(previewSpec("xyz", glyphs), null);
  const spec = previewSpec("lol lo", glyphs)!;
  const out = renderInkSpec(spec, profileFromBoxes(null, new Map([["l", ell()], ["o", oh()]])), { seed: 1, change: "preview", column: 400, now: 0 });
  assert.equal(out.typed.length, 0);
  assert.equal(out.elements.length, 5);
  assert.ok(out.spaces[0]!.space > 0);
});

test("a save keeps words learned from notes while their box is empty, and measures slant only from enough letters", () => {
  const learnedThe = glyphFromBox(ell(30))!;
  const base = { ...defaultStyleProfile(), pen: { ...defaultStyleProfile().pen, slant: 12, pressure: { min: 0.2, max: 0.9 } }, glyphs: { the: learnedThe } };
  // "the" was learned, its box shows nothing: it stays. Two taught letters are too few to measure slant or pressure.
  const kept = profileFromBoxes(base, new Map([["l", ell(50)], ["o", oh()]]), undefined, new Set(["the"]));
  assert.deepEqual(Object.keys(kept.glyphs).sort(), ["l", "o", "the"]);
  assert.equal(kept.pen.slant, 12, "slant stays with fewer than MEASURE_FROM glyphs");
  assert.deepEqual(kept.pen.pressure, { min: 0.2, max: 0.9 });
  // Written in its box, it is taught: the box's glyph wins.
  const taught = profileFromBoxes(base, new Map([["the", oh()]]), undefined, new Set(["the"]));
  assert.notDeepEqual(taught.glyphs.the, learnedThe);
  // Not learned (taught before) and its box emptied: it goes, as any cleared box does.
  assert.equal(profileFromBoxes(base, new Map(), undefined, new Set()).glyphs.the, undefined);
  // Enough upright letters: slant is measured, and an upright hand replaces the old slant.
  const many = new Map(["a", "b", "d", "h", "k"].map((key) => [key, ell(40)] as [string, InkElement[]]));
  assert.ok(MEASURE_FROM <= many.size);
  assert.equal(profileFromBoxes(base, many).pen.slant, 0);
});
