import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { handProfile } from "./glyph-fixtures.js";
import { compareIndex } from "./order.js";
import { INK_SPEC_ELEMENTS_MAX, renderInkSpec } from "./render-spec.js";
import type { InkSpec } from "./spec.js";
import { inkToSvg, markFit, placeStroke } from "./stroke.js";
import { defaultStyleProfile } from "./style.js";
import type { Anchor, FreedrawElement } from "./types.js";
import { validateElement } from "./validate.js";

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
