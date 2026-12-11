/**
 * The pure parts of reading ink (drawings/read.ts, raster.ts, transcribe.ts): page lines with their block ids,
 * the words for a mark, handwriting groups and their cache keys, a model's readings, and the server picture.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { newFreedraw, touch, type FreedrawElement } from "@ensemble/drawing";
import { blockLines, groupKey, handwritingStrokes, lineIndexFor, pageLines, parseReadings, readMark, strokeGroups } from "./read.js";
import { inkPicture, pictureZoom, PICTURE_SIDE_MAX, PICTURE_STROKES_MAX, PICTURE_ZOOM_MIN } from "./raster.js";

const p = (text: string, blockId?: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { ...(blockId ? { blockId } : {}), ...attrs }, content: text ? [{ type: "text", text }] : [] });

/** A circle of `r` around (cx, cy), in its own frame. */
function loop(cx: number, cy: number, rx: number, ry: number): Array<[number, number]> {
  return Array.from({ length: 33 }, (_, i) => [cx + rx * Math.cos((i / 32) * 2 * Math.PI), cy + ry * Math.sin((i / 32) * 2 * Math.PI)] as [number, number]);
}

const textMark = (id: string, points: Array<[number, number]>, words = "revenue", extra: Record<string, unknown> = {}) =>
  newFreedraw({ id, x: 0, y: 0, points, customData: { ensemble: { anchor: { kind: "text", block: "b1", quote: words, start: 0, end: words.length, lines: 1, w: 80, h: 20 }, ...extra } } }) as FreedrawElement;

test("a page's lines carry the block id ink anchors to, nested blocks and writing spaces included", () => {
  const lines = blockLines({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2, blockId: "h1" }, content: [{ type: "text", text: "Goals" }] },
      p("Grow revenue by 20%.", "b1"),
      p("", "space1", { space: 0.6 }),
      { type: "bulletList", attrs: { blockId: "list" }, content: [{ type: "listItem", content: [p("Hire two engineers", "item1")] }, { type: "listItem", content: [p("Ship the app")] }] },
      p("Call ", "b2"),
    ],
  });
  assert.deepEqual(lines, [
    { id: "h1", ids: ["h1"], text: "## Goals", raw: "Goals", space: false },
    { id: "b1", ids: ["b1"], text: "Grow revenue by 20%.", raw: "Grow revenue by 20%.", space: false },
    { id: "space1", ids: ["space1"], text: "", raw: "", space: true },
    { id: "item1", ids: ["list", "item1"], text: "- Hire two engineers", raw: "Hire two engineers", space: false },
    { id: "list", ids: ["list"], text: "- Ship the app", raw: "Ship the app", space: false },
    { id: "b2", ids: ["b2"], text: "Call", raw: "Call ", space: false },
  ]);
  assert.deepEqual(blockLines(null), []);
  // A block with no text has a line of its own, and every id met is known, line or not.
  const walked = pageLines({ type: "doc", content: [{ type: "horizontalRule", attrs: { blockId: "hr" } }, { type: "pageLink", attrs: { blockId: "pl", label: "Roadmap" } }, { type: "bulletList", attrs: { blockId: "outer" }, content: [{ type: "listItem", content: [p("a", "i1")] }] }] });
  assert.deepEqual(walked.lines.map((line) => line.text), ["[divider]", "[link: Roadmap]", "- a"]);
  assert.deepEqual([...walked.known].sort(), ["hr", "i1", "outer", "pl"]);
});

test("a mark reads as circled, underlined, struck through or highlighted", () => {
  assert.deepEqual(readMark(textMark("c", loop(40, 10, 48, 16)), { kind: "text", block: "b1", quote: "revenue", start: 0, end: 7, lines: 1, w: 80, h: 20 }), { verb: "circled", quote: "revenue" });
  const under = textMark("u", [[0, 19], [40, 19.5], [80, 19]]);
  assert.equal(readMark(under, { kind: "text", block: "b1", quote: "revenue", start: 0, end: 7, lines: 1, w: 80, h: 20 }).verb, "underlined");
  const through = textMark("s", [[0, 10], [40, 10.5], [80, 10]]);
  assert.equal(readMark(through, { kind: "text", block: "b1", quote: "revenue", start: 0, end: 7, lines: 1, w: 80, h: 20 }).verb, "struck through");
  const above = textMark("a", [[0, -6], [40, -5.5], [80, -6]]);
  assert.equal(readMark(above, { kind: "text", block: "b1", quote: "revenue", start: 0, end: 7, lines: 1, w: 80, h: 20 }).verb, "marked", "a line above the words is neither an underline nor a strike-through");
  const highlight = textMark("h", [[0, 10], [80, 10]], "two engineers", { role: "highlighter" });
  assert.deepEqual(readMark(highlight, { kind: "text", block: "b1", quote: "two  engineers", start: 0, end: 13, lines: 1, w: 80, h: 20 }), { verb: "highlighted", quote: "two engineers" });
});

const written = (id: string, x: number, y: number, block = "b2") =>
  newFreedraw({ id, x, y, points: [[0, 0], [6, 8], [12, 0], [18, 8]], customData: { ensemble: { anchor: { kind: "block", id: block } } } }) as FreedrawElement;

test("handwriting groups by anchor, nearness and writer, in reading order, and leaves marks out", () => {
  const strokes = [written("a1", 0, 0), written("a2", 20, 2), written("a3", 400, 300), written("a4", 22, 4), written("x1", 0, 0, "b3"), textMark("m", loop(40, 10, 48, 16))];
  const ink = handwritingStrokes(strokes);
  assert.deepEqual(ink.map((stroke) => stroke.id).sort(), ["a1", "a2", "a3", "a4", "x1"], "marks on words are not handwriting");
  const groups = strokeGroups(ink, (stroke) => (stroke.id === "a4" ? "sam" : "mira"));
  const shape = groups.map((group) => ({ anchor: group.anchor, author: group.author, ids: group.strokes.map((stroke) => stroke.id) }));
  assert.deepEqual(shape, [
    { anchor: "block:b2", author: "mira", ids: ["a1", "a2"] },
    { anchor: "block:b2", author: "sam", ids: ["a4"] },
    { anchor: "block:b2", author: "mira", ids: ["a3"] },
    { anchor: "block:b3", author: "mira", ids: ["x1"] },
  ]);
});

test("notes beside two items of one list stay two pieces of handwriting", () => {
  // Their x and y are from the list's top-left, as drawn: each line's distance below it is in `line.dy`.
  const beside = (id: string, y: number, quote: string, dy: number) =>
    newFreedraw({ id, x: 700, y, points: [[0, 0], [6, 8], [12, 0], [18, 8]], customData: { ensemble: { anchor: { kind: "block", id: "list", line: { quote, prefix: "", suffix: "", start: 0, dy } } } } }) as FreedrawElement;
  const groups = strokeGroups([beside("n1", 4, "Book the venue", 0), beside("n2", 6, "Book the venue", 0), beside("n3", 124, "Order food", 120)], () => "mira");
  assert.deepEqual(groups.map((group) => group.strokes.map((stroke) => stroke.id)), [["n1", "n2"], ["n3"]]);
});

test("a note's line is found among a block's lines as the page finds it: by its words and its neighbours", () => {
  const lines = pageLines({
    type: "doc",
    content: [
      p("Intro", "b1"),
      { type: "bulletList", attrs: { blockId: "list" }, content: ["Yes", "Ship it?", "Yes", "Later"].map((words) => ({ type: "listItem", content: [p(words)] })) },
    ],
  }).lines;
  assert.equal(lineIndexFor(lines, "list", { quote: "Yes", prefix: "Ship it?", suffix: "Later", start: 11 }), 3, "the copy between its neighbours");
  assert.equal(lineIndexFor(lines, "list", { quote: "Yes", prefix: "", suffix: "Ship it?", start: 0 }), 1);
  assert.equal(lineIndexFor(lines, "list", { quote: "Gone", prefix: "Nowhere", suffix: "", start: 0 }), undefined, "no line has its words");
  assert.equal(lineIndexFor(lines, "b1", { quote: "Yes", prefix: "Ship it?", suffix: "Later", start: 11 }), undefined, "only in its own block");
  // Its words edited, with both neighbours as they were.
  assert.equal(lineIndexFor(lines, "list", { quote: "Maybe", prefix: "Ship it?", suffix: "Later", start: 11 }), 3);
});

test("a line's words are read as the page has them: a mention with its @, no card, line break or equation", () => {
  const item = (content: unknown[]) => ({ type: "listItem", content: [{ type: "paragraph", content }] });
  const { lines } = pageLines({
    type: "doc",
    content: [
      {
        type: "bulletList",
        attrs: { blockId: "list" },
        content: [
          item([{ type: "text", text: "Ask " }, { type: "mention", attrs: { label: "Mira", kind: "people", id: "p1" } }]),
          item([{ type: "text", text: "Two" }, { type: "hardBreak" }, { type: "text", text: "lines" }]),
          item([{ type: "text", text: "Area " }, { type: "inlineMath", attrs: { latex: "x^2" } }]),
          item([{ type: "text", text: "See " }, { type: "mention", attrs: { label: "Flow", kind: "diagram", id: "d1" } }, { type: "mention", attrs: { label: "Q3.pdf", kind: "file", id: "f1" } }]),
        ],
      },
    ],
  });
  assert.deepEqual(lines.map((line) => line.raw), ["Ask @Mira", "Twolines", "Area ", "See "], "a diagram, plot or file card is no text in the line");
  assert.equal(lineIndexFor(lines, "list", { quote: "Ask @Mira", prefix: "", suffix: "Twolines", start: 0 }), 0);
  assert.equal(lineIndexFor(lines, "list", { quote: "Twolines", prefix: "Ask @Mira", suffix: "Area ", start: 9 }), 1);
});

test("a group's key changes when any of its strokes changes, and not with order", () => {
  const a = written("a", 0, 0);
  const b = written("b", 10, 0);
  assert.equal(groupKey([a, b]), groupKey([b, a]));
  assert.notEqual(groupKey([a, b]), groupKey([touch(a, { x: 1 }), b]));
  assert.notEqual(groupKey([a, b]), groupKey([a]));
});

test("a model's readings are taken only as one string per picture", () => {
  assert.deepEqual(parseReadings('Sure.\n{"readings": ["call Sam", ""]}', 2), ["call Sam", ""]);
  assert.equal(parseReadings('{"readings": ["one"]}', 2), null);
  assert.equal(parseReadings("call Sam", 1), null);
  assert.deepEqual(parseReadings('{"readings": [3, " budget "]}', 2), ["", "budget"]);
});

test("server pictures are PNGs, sized for reading within the caps, and never drawn past them", async () => {
  assert.equal(pictureZoom(100, 50), 2);
  assert.ok(pictureZoom(20_000, 100) * 20_000 <= PICTURE_SIDE_MAX + 0.001);
  assert.ok(pictureZoom(1e6, 1e6) * 1e6 <= PICTURE_SIDE_MAX + 0.001, "no floor lifts a huge box past the side cap");
  assert.ok(pictureZoom(1e6, 1e6) < PICTURE_ZOOM_MIN);
  // One stroke with two far-apart points is not drawn at all.
  const far = newFreedraw({ id: "far", x: 0, y: 0, points: [[0, 0], [300_000, 300_000]] }) as FreedrawElement;
  assert.deepEqual(await inkPicture([far]), { skipped: "too spread out to read" });
  const many = Array.from({ length: PICTURE_STROKES_MAX + 1 }, (_, i) => written(`m${i}`, i, 0));
  assert.ok("skipped" in ((await inkPicture(many)) ?? {}), "too many strokes are not drawn");
  const picture = await inkPicture([written("a", 0, 0), written("b", 30, 0)]);
  assert.ok(picture && !("skipped" in picture));
  assert.deepEqual([...picture.png.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], "a PNG");
  assert.ok(picture.width > 40 && picture.width <= PICTURE_SIDE_MAX);
  assert.equal(await inkPicture([]), null);
});
