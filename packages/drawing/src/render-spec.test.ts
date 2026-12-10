import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { handProfile } from "./glyph-fixtures.js";
import { compareIndex } from "./order.js";
import { INK_SPEC_BYTES_MAX, INK_SPEC_ELEMENTS_MAX, INK_SPEC_SPACES_MAX, INK_SPEC_WORK_MAX, STROKE_POINTS_MAX, WRITING_SPACE_MAX, renderInkSpec } from "./render-spec.js";
import { type InkSpec, validateInkSpec } from "./spec.js";
import { inkToSvg, markFit, placeStroke, strokeRadius } from "./stroke.js";
import { GLYPH_INK_MAX, GLYPH_POINTS_MAX, type Glyph, type StyleProfile, defaultStyleProfile, glyphBody, glyphMap, validateStyleProfile } from "./style.js";
import type { Anchor, FreedrawElement } from "./types.js";
import { AGENT_TEXT_MAX, jsonBytes, validateElement } from "./validate.js";

const NOW = 1_765_000_000_000;
const options = { seed: 7, change: "chg_test.1", now: NOW };

const spec: InkSpec = {
  items: [
    { kind: "write", text: "Q3 goals", size: "heading", at: { after: "b1" } },
    { kind: "write", text: "hello world, turn it in.", at: { after: "b1" } },
    { kind: "mark", type: "circle", target: { block: "b2", quote: "revenue" } },
    { kind: "mark", type: "underline", target: { block: "b2", quote: "grew in Q3" } },
    { kind: "mark", type: "highlight", target: { block: "b3", quote: "new customers" } },
    { kind: "mark", type: "strike", target: { block: "b3", quote: "churn" } },
    { kind: "mark", type: "box", target: { block: "b3", quote: "42%" } },
  ],
};

/**
 * Snapshot files live beside the tests; `UPDATE_SNAPSHOTS=1` rewrites them. A changed snapshot is a changed
 * look: open the SVG and check it before accepting it.
 */
function matchSnapshot(name: string, svg: string): void {
  const dir = new URL("./__snapshots__/", import.meta.url);
  const file = new URL(name, dir);
  if (process.env.UPDATE_SNAPSHOTS === "1" || !existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, svg);
    return;
  }
  assert.equal(svg, readFileSync(file, "utf8"), `${name} changed: run with UPDATE_SNAPSHOTS=1 after checking it`);
}

test("the same seed draws the same elements, ids included; another seed draws them differently", () => {
  const profile = handProfile();
  const a = renderInkSpec(spec, profile, options);
  const b = renderInkSpec(spec, profile, options);
  assert.deepEqual(a, b);
  const c = renderInkSpec(spec, profile, { ...options, seed: 8 });
  assert.equal(c.elements.length, a.elements.length);
  assert.notDeepEqual(c.elements[0]!.points, a.elements[0]!.points);
  assert.notEqual(c.elements[0]!.id, a.elements[0]!.id);
});

test("every element is a valid freedraw marked as the agent's change, in z-order above the page's ink", () => {
  const out = renderInkSpec(spec, handProfile(), { ...options, after: "a5" });
  assert.ok(out.elements.length > 20);
  const ids = new Set<string>();
  let last = "a5";
  for (const element of out.elements) {
    const checked = validateElement(element);
    assert.ok(checked.ok, checked.ok ? "" : `${checked.code}: ${checked.reason}`);
    assert.equal(element.customData?.ensemble?.by, "agent");
    assert.equal(element.customData?.ensemble?.change, "chg_test.1");
    assert.equal(element.updated, NOW);
    assert.equal(element.version, 1);
    assert.deepEqual(element.points[0], [0, 0]);
    assert.ok(compareIndex(element.index, last) > 0, "z-order rises");
    last = element.index!;
    ids.add(element.id);
  }
  assert.equal(ids.size, out.elements.length, "ids are unique");
  assert.deepEqual(out.typed, []);
  assert.deepEqual(out.skipped, []);
});

test("a mark is one stroke anchored to its words, in the person's pen or highlighter", () => {
  const profile = handProfile({ pen: { ...defaultStyleProfile().pen, color: "#1971c2", width: 0.9 }, highlighter: { color: "#69db7c", width: 4 } });
  const out = renderInkSpec({ items: spec.items.slice(2) }, profile, options);
  assert.equal(out.elements.length, 5);
  const [circle, underline, highlight, strike, box] = out.elements as [FreedrawElement, FreedrawElement, FreedrawElement, FreedrawElement, FreedrawElement];
  const anchor = circle.customData!.ensemble!.anchor!;
  assert.deepEqual(anchor, { kind: "text", block: "b2", quote: "revenue", start: 0, end: 7, lines: 1, w: 56, h: 22 });
  assert.equal(markFit(circle), "keep", "a circle keeps its proportions on any words' box");
  assert.equal(markFit(box), "keep");
  assert.equal(markFit(underline), "stretch");
  assert.equal(markFit(strike), "stretch");
  for (const pen of [circle, underline, strike, box]) {
    assert.equal(pen.strokeColor, "#1971c2");
    assert.equal(pen.strokeWidth, 0.9);
    assert.equal(pen.opacity, 100);
    assert.equal(pen.simulatePressure, false);
    assert.ok(pen.pressures.every((p) => p >= 0.2 && p <= 0.8), "pressure in the person's range");
  }
  assert.equal(highlight.customData!.ensemble!.role, "highlighter");
  assert.equal(highlight.strokeColor, "#69db7c");
  assert.equal(highlight.strokeWidth, 4);
  assert.equal(highlight.opacity, 40);
  assert.ok(highlight.pressures.every((p) => p === 0.5));
  // The underline runs under the words' box, the strike-through across its middle.
  const under = underline.points.map(([, y]) => y + underline.y);
  assert.ok(Math.min(...under) > 20, "below a 22-unit line's text");
  const through = strike.points.map(([, y]) => y + strike.y);
  assert.ok(through.every((y) => y > 8 && y < 16));
});

test("with the block's text a mark knows its offsets and context; words not in the block are skipped", () => {
  const blockText = (id: string) => (id === "b2" ? "Our revenue grew in Q3 on 🚀 launches and our revenue team" : undefined);
  const out = renderInkSpec(
    {
      items: [
        { kind: "mark", type: "underline", target: { block: "b2", quote: "grew in Q3" } },
        { kind: "mark", type: "circle", target: { block: "b2", quote: "profit" } },
        { kind: "mark", type: "circle", target: { block: "b9", quote: "anything" } },
      ],
    },
    handProfile(),
    { ...options, layout: { blockText } },
  );
  const anchor = out.elements[0]!.customData!.ensemble!.anchor as Extract<Anchor, { kind: "text" }>;
  assert.equal(anchor.start, 12);
  assert.equal(anchor.end, 22);
  assert.equal(anchor.prefix, "Our revenue ");
  assert.equal(anchor.suffix, " on 🚀 launches and our revenue t");
  assert.ok(validateElement(out.elements[0]).ok);
  assert.equal(out.elements.length, 2, "an unknown block's text is not checked");
  assert.deepEqual(out.skipped, [{ item: 1, reason: 'The words "profit" are not in block b2.' }]);
});

test("handwriting goes in a writing space that scales with the column", () => {
  const out = renderInkSpec(
    {
      items: [
        { kind: "write", text: "Q3 goals", size: "heading", at: { after: "b1" } },
        { kind: "write", text: "hello world", at: { after: "b1" } },
        { kind: "write", text: "turn it in", size: "small", at: { after: "b2" } },
      ],
    },
    handProfile(),
    { ...options, column: 500 },
  );
  assert.equal(out.spaces.length, 3);
  const [first, second, third] = out.spaces;
  assert.equal(first!.after, "b1");
  assert.equal(second!.after, first!.id, "a second space after the same block goes below the first");
  assert.equal(third!.after, "b2");
  assert.notEqual(first!.id, second!.id);
  for (const space of out.spaces) {
    assert.match(space.id, /^[A-Za-z0-9_-]{21}$/);
    assert.ok(space.space > 0.05 && space.space < 0.3, String(space.space));
  }
  assert.ok(first!.space > third!.space, "a heading needs more room than small writing");
  const bySpace = new Map<string, FreedrawElement[]>();
  for (const element of out.elements) {
    const anchor = element.customData!.ensemble!.anchor;
    assert.equal(anchor?.kind, "block");
    assert.equal(element.customData!.ensemble!.w, 500);
    const id = (anchor as { id: string }).id;
    bySpace.set(id, [...(bySpace.get(id) ?? []), element]);
  }
  assert.deepEqual([...bySpace.keys()], out.spaces.map((space) => space.id));
  // "Q3 goals": Q (2 strokes), 3 (1), g (2), o (1), a (2), l (1), s (1).
  assert.equal(bySpace.get(first!.id)!.length, 10);
  for (const space of out.spaces) {
    const height = space.space * 500;
    for (const element of bySpace.get(space.id)!) {
      for (const [px, py] of element.points) {
        const x = element.x + px;
        const y = element.y + py;
        assert.ok(x >= 0 && x <= 500, `x ${x} inside the column`);
        assert.ok(y >= 0 && y <= height, `y ${y} inside the space`);
      }
    }
  }
});

test("long writing wraps inside the column, and each line goes lower", () => {
  const text = Array.from({ length: 30 }, () => "hello world").join(" ");
  const out = renderInkSpec({ items: [{ kind: "write", text, at: { after: "b1" } }] }, handProfile(), { ...options, column: 300 });
  const space = out.spaces[0]!;
  const tops = out.elements.map((element) => element.y);
  assert.ok(Math.max(...tops) - Math.min(...tops) > 100, "several lines");
  assert.ok(space.space * 300 > 120);
  for (const element of out.elements) for (const [px] of element.points) assert.ok(element.x + px <= 300);
  const lines = renderInkSpec({ items: [{ kind: "write", text: "hello\n\nworld", at: { after: "b1" } }] }, handProfile(), options);
  const world = lines.elements.at(-1)!;
  const hello = lines.elements[0]!;
  assert.ok(world.y - hello.y > 40, "a blank line between them");
});

test("on a diagram or whiteboard handwriting is free ink at its point", () => {
  const out = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { x: 400, y: -120 } }] }, handProfile(), options);
  assert.deepEqual(out.spaces, []);
  for (const element of out.elements) {
    assert.equal(element.customData!.ensemble!.anchor, undefined);
    assert.ok(element.x >= 400 && element.x < 480 && element.y > -120 && element.y < -60, `${element.x}, ${element.y}`);
  }
});

test("without a glyph for every character the item is typed text instead", () => {
  const none = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }, defaultStyleProfile(), options);
  assert.deepEqual(none, {
    elements: [],
    spaces: [],
    typed: [{ item: 0, text: "hello", size: "body", at: { after: "b1" }, reason: "No handwriting has been taught yet." }],
    edges: [],
    skipped: [],
  });
  const missing = renderInkSpec({ items: [{ kind: "write", text: "hello Bob", size: "small", at: { x: 1, y: 2 } }] }, handProfile(), options);
  assert.deepEqual(missing.typed, [{ item: 0, text: "hello Bob", size: "small", at: { x: 1, y: 2 }, reason: 'No handwriting for "B" yet.' }]);
  assert.equal(missing.elements.length, 0);
  // A capital without its own glyph borrows the small letter, and plain stand-ins cover typographic marks.
  const borrowed = renderInkSpec({ items: [{ kind: "write", text: "Hello… world", at: { after: "b1" } }] }, handProfile(), options);
  assert.deepEqual(borrowed.typed, []);
  assert.ok(borrowed.elements.length > 0);
});

test("a whole-word glyph is used before its letters", () => {
  const profile = handProfile();
  profile.glyphs.hello = { strokes: [{ points: [[0, 0], [2, -1], [3, 0]], pressures: [] }], advance: 3 };
  const out = renderInkSpec({ items: [{ kind: "write", text: "hello hello", at: { after: "b1" } }] }, profile, options);
  assert.equal(out.elements.length, 2, "one stroke a word, not five letters");
  // Filled in to points about 1.5 units apart for drawing: the word is 3 em (33 units) wide and 1 em tall.
  for (const element of out.elements) {
    assert.ok(element.points.length > 20);
    assert.ok(element.width > 25 && element.width < 45, String(element.width));
  }
});

test("edges are handed back for the block-diagram text, and the stroke cap turns long writing into typed text", () => {
  const edges = renderInkSpec({ items: [{ kind: "edge", from: "n1", to: "n2" }, { kind: "edge", from: "n2", to: "n3", style: "plain" }] }, handProfile(), options);
  assert.deepEqual(edges.edges, [
    { item: 0, from: "n1", to: "n2", style: "hand" },
    { item: 1, from: "n2", to: "n3", style: "plain" },
  ]);
  assert.deepEqual(edges.elements, []);
  const long = "hello world ".repeat(150).trim();
  const out = renderInkSpec({ items: [{ kind: "write", text: long, at: { after: "b1" } }, { kind: "mark", type: "circle", target: { block: "b2", quote: "x" } }] }, handProfile(), options);
  assert.equal(out.typed[0]?.reason, "Too long to handwrite in one change.");
  assert.equal(out.elements.length, 1, "the mark still draws");
  assert.ok(INK_SPEC_ELEMENTS_MAX === 1_000);
});

test("snapshot: a page with handwriting and every mark, as the ink layer would place it", () => {
  const out = renderInkSpec(spec, handProfile(), options);
  // The page: block b1 at the top, its two writing spaces below it, then b2 and b3 as typed lines.
  const spaceTop = new Map<string, number>();
  let y = 40;
  for (const space of out.spaces) {
    spaceTop.set(space.id, y);
    y += space.space * 640;
  }
  const words: Record<string, { x: number; y: number; w: number; h: number }> = {
    revenue: { x: 40, y: y + 10, w: 62, h: 22 },
    "grew in Q3": { x: 110, y: y + 10, w: 76, h: 22 },
    "new customers": { x: 30, y: y + 50, w: 110, h: 22 },
    churn: { x: 160, y: y + 50, w: 40, h: 22 },
    "42%": { x: 220, y: y + 50, w: 28, h: 22 },
  };
  const frameFor = (anchor: Anchor) => {
    if (anchor.kind === "block") return { x: 0, y: spaceTop.get(anchor.id)!, w: 640 };
    if (anchor.kind === "text") return words[anchor.quote];
    return null;
  };
  const { svg } = inkToSvg(out.elements, { placement: (element) => placeStroke(element, frameFor), background: "#ffffff" });
  matchSnapshot("render-spec-page.svg", svg);
  // At half the column the same ink is half the size.
  const narrow = inkToSvg(out.elements, {
    placement: (element) => placeStroke(element, (anchor) => (anchor.kind === "block" ? { x: 0, y: spaceTop.get(anchor.id)! / 2, w: 320 } : frameFor(anchor))),
  });
  assert.ok(narrow.bounds && narrow.bounds.maxX < 330);
});

test("snapshot: handwriting on a whiteboard with a slant and wobble of its own", () => {
  const profile = handProfile();
  profile.pen = { ...profile.pen, slant: 14, wobble: 0.12, letterSpacing: 0.25, color: "#e03131", width: 0.3 };
  const out = renderInkSpec({ items: [{ kind: "write", text: "Q3 goals: hello world", at: { x: 20, y: 20 } }] }, profile, { ...options, seed: 99 });
  assert.deepEqual(out.typed, []);
  assert.ok(out.elements.length > 20);
  matchSnapshot("render-spec-whiteboard.svg", inkToSvg(out.elements, { background: "#ffffff" }).svg);
});

/** A hand with every small letter and an underscore, each an "o" ring: enough to write any lowercase word. */
function ringHand(): StyleProfile {
  const o = handProfile().glyphs.o!;
  const glyphs = glyphMap();
  for (const char of "abcdefghijklmnopqrstuvwxyz_") glyphs[char] = o;
  return { ...defaultStyleProfile(), glyphs };
}

test("words named like an object's built-in members are written letter by letter, never looked up on a prototype", () => {
  const text = "constructor toString __proto__ valueOf hasOwnProperty";
  const out = renderInkSpec({ items: [{ kind: "write", text, at: { after: "b1" } }] }, ringHand(), options);
  assert.deepEqual(out.typed, []);
  assert.equal(out.elements.length, [...text.replace(/ /g, "")].length, "one ring a letter");
  // A capital borrows its small letter (here "S" and "V"); a profile round-tripped through JSON behaves the same.
  const stored = validateStyleProfile(JSON.parse(JSON.stringify(ringHand())));
  assert.ok(stored.ok);
  assert.equal(renderInkSpec({ items: [{ kind: "write", text, at: { after: "b1" } }] }, stored.profile, options).elements.length, out.elements.length);
});

test("a capital the person has not written borrows their small letter, never the other way", () => {
  const capitalsOnly = { ...defaultStyleProfile(), glyphs: Object.assign(glyphMap(), { H: handProfile().glyphs.h! }) };
  const small = renderInkSpec({ items: [{ kind: "write", text: "hh", at: { after: "b1" } }] }, capitalsOnly, options);
  assert.equal(small.typed[0]?.reason, 'No handwriting for "h" yet.', "a small letter does not borrow a capital");
  const borrowed = renderInkSpec({ items: [{ kind: "write", text: "Hello", at: { after: "b1" } }] }, handProfile(), options);
  assert.deepEqual(borrowed.typed, []);
});

test("letters are spaced by their bodies: a bar reaches over the next letter", () => {
  const profile = handProfile({ pen: { ...defaultStyleProfile().pen, wobble: 0 } });
  const out = renderInkSpec({ items: [{ kind: "write", text: "Tu", at: { x: 0, y: 0 } }] }, profile, options);
  // "T" borrows "t": its crossbar reaches right of its stem; "u" starts within the bar's reach.
  const right = (element: FreedrawElement) => element.x + Math.max(...element.points.map(([x]) => x));
  const left = (element: FreedrawElement) => element.x + Math.min(...element.points.map(([x]) => x));
  const [stem, bar, cup] = out.elements as [FreedrawElement, FreedrawElement, FreedrawElement];
  assert.ok(left(cup) < right(bar) + profile.pen.letterSpacing * profile.pen.size, `u at ${left(cup)}, the bar ends at ${right(bar)}`);
  assert.ok(right(stem) < left(cup), "but the stems never touch");
});

test("on a diagram the writing hangs under its block, anchored to it", () => {
  const out = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { node: "n1" } }] }, handProfile(), { ...options, layout: { nodes: (id) => (id === "n1" ? { w: 240, h: 90 } : undefined) } });
  assert.ok(out.elements.length > 0);
  for (const element of out.elements) {
    assert.deepEqual(element.customData?.ensemble?.anchor, { kind: "node", id: "n1", w: 240, h: 90 });
    assert.ok(element.y > 90, "below the block");
    assert.ok(validateElement(element).ok);
  }
  const unsized = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { node: "n2" } }] }, handProfile(), options);
  assert.deepEqual(unsized.elements[0]!.customData?.ensemble?.anchor, { kind: "node", id: "n2", w: 200, h: 80 });
});

test("a render never makes more than the target has room for, and checks its change id", () => {
  const roomy = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { after: "b1" } }, { kind: "mark", type: "circle", target: { block: "b2", quote: "x" } }] }, handProfile(), { ...options, room: 3 });
  assert.equal(roomy.typed[0]?.reason, "There is no room for that much ink here.");
  assert.equal(roomy.elements.length, 1, "the mark still fits");
  for (const room of [Number.NaN, -5]) {
    const none = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }, handProfile(), { ...options, room });
    assert.equal(none.elements.length, 0, `room ${room} leaves no room, never an unlimited one`);
    assert.equal(none.typed.length, 1);
  }
  assert.ok(renderInkSpec({ items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }, handProfile(), { ...options, room: Number.POSITIVE_INFINITY }).elements.length > 0, "infinite room is the usual cap");
  const full = renderInkSpec({ items: [{ kind: "mark", type: "underline", target: { block: "b2", quote: "x" } }] }, handProfile(), { ...options, room: 0 });
  assert.deepEqual(full.elements, []);
  assert.equal(full.skipped[0]?.reason, "There is no room for more ink here.");
  assert.throws(() => renderInkSpec({ items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }, handProfile(), { ...options, change: "two words" }), TypeError);
});

test("a render never makes more bytes than its page and space can still hold", () => {
  const spec = { items: [{ kind: "write" as const, text: "hello", at: { after: "b1" } }, { kind: "mark" as const, type: "circle" as const, target: { block: "b2", quote: "x" } }] };
  const all = renderInkSpec(spec, handProfile(), options);
  const used = all.elements.reduce((sum, element) => sum + JSON.stringify(element).length, 0);
  const none = renderInkSpec(spec, handProfile(), { ...options, bytes: 100 });
  assert.deepEqual(none.elements, []);
  assert.equal(none.typed[0]?.reason, "There is no room for that much ink here.");
  assert.equal(none.skipped[0]?.reason, "There is no room for that much ink here.");
  const plenty = renderInkSpec(spec, handProfile(), { ...options, bytes: used * 4 });
  assert.equal(plenty.elements.length, all.elements.length, "a budget it fits under changes nothing");
  assert.deepEqual(renderInkSpec(spec, handProfile(), { ...options, bytes: Number.NaN }).elements, [], "NaN leaves no room, never an unlimited one");
});

test("writing taller than a writing space may be goes into several, one after the other", () => {
  const big = handProfile({ pen: { ...defaultStyleProfile().pen, size: 40 } });
  const text = Array.from({ length: 60 }, () => "hello world").join("\n");
  const out = renderInkSpec({ items: [{ kind: "write", text, size: "heading", at: { after: "b1" } }] }, big, { ...options, column: 400 });
  assert.deepEqual(out.typed, []);
  assert.ok(out.spaces.length >= 2, `${out.spaces.length} spaces`);
  assert.equal(out.spaces[0]!.after, "b1");
  for (let i = 1; i < out.spaces.length; i += 1) assert.equal(out.spaces[i]!.after, out.spaces[i - 1]!.id, "each after the last");
  for (const space of out.spaces) assert.ok(space.space <= WRITING_SPACE_MAX && space.space >= 0.05, String(space.space));
  const ids = new Set(out.spaces.map((space) => space.id));
  for (const element of out.elements) {
    const anchor = element.customData!.ensemble!.anchor as { id: string };
    assert.ok(ids.has(anchor.id));
    const space = out.spaces.find((item) => item.id === anchor.id)!;
    for (const [, py] of element.points) assert.ok(element.y + py >= 0 && element.y + py <= space.space * 400 + 0.01);
  }
});

/** The heaviest "a" a stored profile may hold: 16 zig-zag strokes of 20 points, about 195 em of ink, with pen size 40. */
function heavyHand(): StyleProfile {
  const strokes = Array.from({ length: 16 }, (_, s) => {
    const points = Array.from({ length: 20 }, (_, i) => [(i * 9.5) / 19, -3.5 + (s % 6) + (i % 2 ? 0.2 : -0.2)] as [number, number]);
    return { points, pressures: points.map(() => 0.5) };
  });
  const glyphs = glyphMap();
  glyphs.a = { strokes, ...glyphBody(strokes, 9.5) };
  const checked = validateStyleProfile({ ...defaultStyleProfile(), pen: { ...defaultStyleProfile().pen, size: 40, width: 8 }, glyphs });
  assert.ok(checked.ok, checked.ok ? "" : checked.reason);
  return checked.profile;
}

/**
 * Every stroke anchored to a writing space lies inside it, from its top to its height in column widths, with `radius`
 * (the pen's stroke radius) to spare on either side.
 */
function insideSpaces(out: ReturnType<typeof renderInkSpec>, column: number, label = "", radius = 0) {
  for (const element of out.elements) {
    const anchor = element.customData?.ensemble?.anchor as { kind: string; id: string } | undefined;
    if (anchor?.kind !== "block") continue;
    const space = out.spaces.find((item) => item.id === anchor.id);
    assert.ok(space, `${label} a stroke's space is requested`);
    for (const [, py] of element.points) {
      const y = element.y + py;
      // Heights are kept to four decimals of a column width.
      assert.ok(y - radius >= -0.05 && y + radius <= space!.space * column + 0.05, `${label} ink at ${y.toFixed(2)} (radius ${radius.toFixed(1)}) is outside its space of ${(space!.space * column).toFixed(2)}`);
    }
  }
}

test("a render's time is bounded across items: writing too heavy for one change is typed before it is laid out", () => {
  const heavy = heavyHand();
  const one = renderInkSpec({ items: [{ kind: "write", text: "a", at: { after: "b1" } }] }, heavy, options);
  assert.equal(one.elements.length, 16, "one heavy letter is drawn");
  const items: InkSpec["items"] = Array.from({ length: 200 }, () => ({ kind: "write" as const, text: "a".repeat(62), at: { after: "b1" } }));
  const started = performance.now();
  const out = renderInkSpec({ items }, heavy, options);
  const took = performance.now() - started;
  assert.equal(out.elements.length, 0);
  assert.equal(out.typed.length, 200);
  assert.ok(out.typed.every((item) => item.reason === "Too long to handwrite in one change."));
  assert.ok(took < 1_000, `200 items of 62 heavy letters took ${Math.round(took)} ms`);
  // One that fits first is still drawn; the rest are typed.
  const mixed = renderInkSpec({ items: [{ kind: "write", text: "a a", at: { after: "b1" } }, ...items.slice(0, 50)] }, heavy, options);
  assert.equal(mixed.elements.length, 32);
  assert.equal(mixed.typed.length, 50);
});

test("marks are bounded the same way: past the bytes of one change they are skipped before they are filled in", () => {
  const quote = "words ".repeat(83).trim();
  const items: InkSpec["items"] = Array.from({ length: 200 }, (_, i) => ({ kind: "mark" as const, type: i % 2 ? "circle" : "box", target: { block: "b2", quote } }));
  const started = performance.now();
  const out = renderInkSpec({ items }, handProfile(), { ...options, column: 4_000 });
  const took = performance.now() - started;
  const bytes = out.elements.reduce((sum, element) => sum + jsonBytes(element), 0);
  assert.ok(bytes <= INK_SPEC_BYTES_MAX, `${bytes} bytes`);
  assert.ok(out.elements.length > 0 && out.skipped.length > 0, `${out.elements.length} drawn, ${out.skipped.length} skipped`);
  assert.ok(out.skipped.every((item) => item.reason === "Too much ink for one change."));
  assert.ok(took < 1_000, `200 long marks took ${Math.round(took)} ms`);
  assert.ok(INK_SPEC_WORK_MAX >= 2 * (INK_SPEC_BYTES_MAX / 20), "the work bound leaves room for a full change of writing");
});

test("ink never runs outside its writing space: each line reaches as high and as low as its letters", () => {
  // An "l" from the top of the stored box to its bottom, much taller than the nominal ascent and descent.
  const tall = [{ points: [[0.1, -3.9], [0.12, 1.9]] as Array<[number, number]>, pressures: [] }];
  const small = [{ points: [[0, -0.5], [0.4, -0.5]] as Array<[number, number]>, pressures: [] }];
  const glyphs = glyphMap();
  glyphs.l = { strokes: tall, ...glyphBody(tall, 0.3) };
  glyphs.a = { strokes: small, ...glyphBody(small, 0.5) };
  const profile = validateStyleProfile({ ...defaultStyleProfile(), pen: { ...defaultStyleProfile().pen, size: 20, lineSpacing: 1.2 }, glyphs });
  assert.ok(profile.ok);
  for (const text of ["l", "a l a", "a\na\nl", "l\na\na a\nl"]) {
    const out = renderInkSpec({ items: [{ kind: "write", text, size: "heading", at: { after: "b1" } }] }, profile.profile, { ...options, column: 300 });
    assert.deepEqual(out.typed, []);
    insideSpaces(out, 300, JSON.stringify(text));
  }
  // Under a diagram block, and at a point on a whiteboard, the writing hangs below where it is put.
  const node = renderInkSpec({ items: [{ kind: "write", text: "l a", at: { node: "n1" } }] }, profile.profile, { ...options, layout: { nodes: () => ({ w: 160, h: 60 }) } });
  for (const element of node.elements) for (const [, py] of element.points) assert.ok(element.y + py >= 64 - 0.01, "below the block");
  const board = renderInkSpec({ items: [{ kind: "write", text: "l a", at: { x: 500, y: 300 } }] }, profile.profile, options);
  for (const element of board.elements) for (const [, py] of element.points) assert.ok(element.y + py >= 300 - 0.01, "below the point");
});

test("a render asks for at most INK_SPEC_SPACES_MAX writing spaces, however many lines its items hold", () => {
  const items: InkSpec["items"] = Array.from({ length: 200 }, () => ({ kind: "write" as const, text: `a${"\n".repeat(1_998)}`, at: { after: "b1" } }));
  const started = performance.now();
  const out = renderInkSpec({ items }, handProfile(), { ...options, column: 80 });
  const took = performance.now() - started;
  assert.ok(out.spaces.length <= INK_SPEC_SPACES_MAX, `${out.spaces.length} spaces`);
  assert.equal(out.typed.length, 200, "each item needs more spaces than one change may ask for");
  assert.ok(out.typed.every((item) => item.reason === "Too long to handwrite in one change."));
  assert.ok(took < 1_000, `took ${Math.round(took)} ms`);
  // Ordinary writing still gets its spaces, and the cap holds across items.
  const many = renderInkSpec({ items: Array.from({ length: 80 }, () => ({ kind: "write" as const, text: "hello", at: { after: "b1" } })) }, handProfile(), options);
  assert.equal(many.spaces.length, INK_SPEC_SPACES_MAX);
  assert.equal(many.typed.length, 80 - INK_SPEC_SPACES_MAX);
});

test("a wide pen's ink stays inside its writing space, its stroke's width included", () => {
  for (const width of [0.5, 4, 8]) {
    const profile = handProfile({ pen: { ...defaultStyleProfile().pen, width, size: 18 } });
    const out = renderInkSpec({ items: [{ kind: "write", text: "hello\nworld\nhold", size: "heading", at: { after: "b1" } }] }, profile, { ...options, column: 300 });
    assert.deepEqual(out.typed, []);
    insideSpaces(out, 300, `width ${width}:`, strokeRadius(width));
  }
});

/** A random profile within the stored bounds: big pens, long glyphs, many strokes. */
function randomProfile(next: () => number): StyleProfile {
  const glyphs = glyphMap();
  for (const char of "abcdefghijklmnopqrstuvwxyzT.,") {
    const strokes = Array.from({ length: 1 + Math.floor(next() * 15) }, () => {
      const count = 2 + Math.floor(next() * (GLYPH_POINTS_MAX / 16 - 2));
      let x = next() * 12;
      let y = -4 + next() * 6;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < count; i += 1) {
        x = Math.min(12, Math.max(0, x + (next() - 0.5) * 1.5));
        y = Math.min(2, Math.max(-4, y + (next() - 0.5) * 1.5));
        points.push([Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
      }
      return { points, pressures: next() < 0.5 ? [] : points.map(() => Math.round(next() * 1000) / 1000) };
    });
    const glyph: Glyph = { strokes, ...glyphBody(strokes, 12) };
    if (validateStyleProfile({ ...defaultStyleProfile(), glyphs: { [char]: glyph } }).ok) glyphs[char] = glyph;
  }
  // The heaviest glyph a profile may hold: 15 strokes across the whole box, near the ink cap.
  const heavy = Array.from({ length: 15 }, (_, i) => ({ points: [[0, -4 + (i % 6)], [12, 2 - (i % 6)]] as Array<[number, number]>, pressures: [] }));
  glyphs.H = { strokes: heavy, ...glyphBody(heavy, 12) };
  const pen = { ...defaultStyleProfile().pen, size: 3 + next() * 37, slant: (next() - 0.5) * 90, lineSpacing: 1 + next() * 7, letterSpacing: -0.5 + next() * 2.5, wordSpacing: 0.1 + next() * 3.9, wobble: next() * 0.5 };
  const checked = validateStyleProfile({ ...defaultStyleProfile(), pen, glyphs });
  assert.ok(checked.ok, checked.ok ? "" : checked.reason);
  return checked.profile;
}

test("property: any stored profile and any valid spec make valid elements within every bound", () => {
  let state = 20261210;
  const next = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const words = ["hello", "Ta.", "the", "a,b", "quick", "xyz", "H"];
  let drawn = 0;
  let fellBack = 0;
  for (let run = 0; run < 24; run += 1) {
    const profile = randomProfile(next);
    const items: InkSpec["items"] = Array.from({ length: 1 + Math.floor(next() * 6) }, () => {
      const text = Array.from({ length: 1 + Math.floor(next() * 40) }, () => words[Math.floor(next() * words.length)]).join(next() < 0.2 ? "\n" : " ");
      const where = next();
      const size = (["body", "heading", "small"] as const)[Math.floor(next() * 3)];
      if (where < 0.4) return { kind: "write" as const, text, size, at: { after: "b1" } };
      if (where < 0.6) return { kind: "write" as const, text, size, at: { node: "n1" } };
      if (where < 0.8) return { kind: "write" as const, text, size, at: { x: (next() - 0.5) * 2_000_000, y: (next() - 0.5) * 2_000_000 } };
      return { kind: "mark" as const, type: (["circle", "underline", "highlight", "strike", "box"] as const)[Math.floor(next() * 5)], target: { block: "b2", quote: "words ".repeat(1 + Math.floor(next() * 80)).trim() } };
    });
    const spec = validateInkSpec({ items });
    assert.ok(spec.ok, spec.ok ? "" : spec.reason);
    const column = 80 + Math.floor(next() * 1200);
    const out = renderInkSpec(spec.spec, profile, { ...options, seed: run, column });
    assert.deepEqual(renderInkSpec(spec.spec, profile, { ...options, seed: run, column }), out, "deterministic");
    assert.ok(out.elements.length <= INK_SPEC_ELEMENTS_MAX);
    let bytes = 0;
    for (const element of out.elements) {
      const checked = validateElement(element);
      assert.ok(checked.ok, checked.ok ? "" : `run ${run}: ${checked.reason}`);
      assert.ok(element.points.length <= STROKE_POINTS_MAX);
      bytes += jsonBytes(element);
    }
    assert.ok(bytes <= INK_SPEC_BYTES_MAX, `run ${run}: ${bytes} bytes`);
    for (const space of out.spaces) assert.ok(space.space <= WRITING_SPACE_MAX, `run ${run}: a space of ${space.space} column widths`);
    insideSpaces(out, Math.min(4_000, Math.max(80, column)), `run ${run}:`, strokeRadius(profile.pen.width));
    drawn += out.elements.length;
    fellBack += out.typed.filter((item) => /Too long|Too large|no room/.test(item.reason)).length;
  }
  assert.ok(drawn > 1_000, `the runs drew ink (${drawn} strokes)`);
  assert.ok(fellBack > 0, "and some writing was too much for one change");
  assert.ok(GLYPH_INK_MAX >= 15 * 13, "the heavy glyph is within the cap");
});

test("an agent's writing keeps its text on the first stroke of each piece, bounded, so a reading shows it", () => {
  const out = renderInkSpec({ items: [{ kind: "write", text: "hello\n  hello", at: { after: "b1" } }, { kind: "write", text: "hole", at: { after: "b2" } }] }, handProfile(), options);
  const texts = out.elements.map((element) => element.customData?.ensemble?.text).filter(Boolean);
  assert.deepEqual(texts, ["hello hello", "hole"], "once a piece, whitespace folded");
  for (const element of out.elements) assert.ok(validateElement(element).ok);
  const long = renderInkSpec({ items: [{ kind: "write", text: Array.from({ length: 100 }, () => "hello").join(" "), at: { after: "b1" } }] }, handProfile(), options);
  const kept = long.elements.find((element) => element.customData?.ensemble?.text)?.customData?.ensemble?.text ?? "";
  assert.ok(kept.length > 0 && kept.length <= AGENT_TEXT_MAX, `${kept.length} characters`);
});

test("only an agent's ink keeps text, and only so much", () => {
  const stroke = renderInkSpec({ items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }, handProfile(), options).elements[0]!;
  const ensemble = stroke.customData!.ensemble!;
  assert.equal(validateElement({ ...stroke, customData: { ensemble: { ...ensemble, by: undefined } } }).ok, false, "not on the person's own ink");
  assert.equal(validateElement({ ...stroke, customData: { ensemble: { ...ensemble, text: "x".repeat(AGENT_TEXT_MAX + 1) } } }).ok, false);
});
