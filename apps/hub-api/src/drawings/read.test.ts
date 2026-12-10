/**
 * The pure parts of reading ink (drawings/read.ts, raster.ts, transcribe.ts): page lines with their block ids,
 * the words for a mark, handwriting groups and their cache keys, a model's readings, and the server picture.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { newFreedraw, touch, type FreedrawElement } from "@ensemble/drawing";
import { blockLines, groupKey, handwritingStrokes, pageLines, parseReadings, readMark, strokeGroups } from "./read.js";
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
    { id: "h1", ids: ["h1"], text: "## Goals", space: false },
    { id: "b1", ids: ["b1"], text: "Grow revenue by 20%.", space: false },
    { id: "space1", ids: ["space1"], text: "", space: true },
    { id: "item1", ids: ["list", "item1"], text: "- Hire two engineers", space: false },
    { id: "list", ids: ["list"], text: "- Ship the app", space: false },
    { id: "b2", ids: ["b2"], text: "Call", space: false },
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
