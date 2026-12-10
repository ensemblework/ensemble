import assert from "node:assert/strict";
import test from "node:test";
import { INK_SPEC_ITEMS_MAX, INK_SPEC_TEXT_MAX, type InkSpecTarget, validateInkSpec } from "./spec.js";

const page: InkSpecTarget = { kind: "page", ids: new Set(["b1", "b2"]) };
const diagram: InkSpecTarget = { kind: "diagram", ids: new Set(["n1", "n2"]) };
const whiteboard: InkSpecTarget = { kind: "whiteboard", ids: new Set() };

function refused(input: unknown, target?: InkSpecTarget): { path: string; reason: string } {
  const result = validateInkSpec(input, target);
  assert.equal(result.ok, false, "expected the spec to be refused");
  const { path, reason } = result as { ok: false; path: string; reason: string };
  return { path, reason };
}

test("a spec of every kind passes and comes back as a clean copy", () => {
  const spec = {
    items: [
      { kind: "write", text: "Q3 goals", size: "heading", at: { after: "b1" } },
      { kind: "mark", type: "circle", target: { block: "b2", quote: "revenue" } },
    ],
  };
  const result = validateInkSpec(spec, page);
  assert.ok(result.ok);
  assert.deepEqual(result.spec, spec);
  assert.notEqual(result.spec.items[0], spec.items[0]);
  assert.ok(validateInkSpec({ items: [{ kind: "edge", from: "n1", to: "n2", style: "hand" }, { kind: "write", text: "note", at: { node: "n1" } }] }, diagram).ok);
  assert.ok(validateInkSpec({ items: [{ kind: "write", text: "idea", at: { x: 0, y: 0 } }] }, whiteboard).ok);
  // Without a target only the shape is checked.
  assert.ok(validateInkSpec({ items: [{ kind: "mark", type: "box", target: { block: "any", quote: "x" } }] }).ok);
});

test("the list is one to 200 items", () => {
  assert.match(refused({ items: [] }).reason, /at least one item/);
  assert.match(refused({}).reason, /spec.items must be a list/);
  assert.match(refused([]).reason, /spec must be an object/);
  const many = Array.from({ length: INK_SPEC_ITEMS_MAX + 1 }, () => ({ kind: "write", text: "a", at: { after: "b1" } }));
  assert.equal(refused({ items: many }, page).reason, "spec.items has more than 200 items.");
  assert.ok(validateInkSpec({ items: many.slice(1) }, page).ok);
});

test("text is capped, non-empty and storable", () => {
  const write = (text: string) => ({ items: [{ kind: "write", text, at: { after: "b1" } }] });
  assert.ok(validateInkSpec(write("x".repeat(INK_SPEC_TEXT_MAX)), page).ok);
  assert.deepEqual(refused(write("x".repeat(INK_SPEC_TEXT_MAX + 1)), page), { path: "items[0].text", reason: "items[0].text is over 2,000 characters." });
  assert.match(refused(write("   "), page).reason, /must be text/);
  assert.match(refused(write("bell\u0007"), page).reason, /can't be saved/);
  assert.match(refused(write("half \ud800"), page).reason, /can't be saved/);
  for (const hidden of ["C1 \u0085 control", "right\u202eto left", "isolate \u2066x\u2069", "mark \u200f", "arabic mark \u061c"]) {
    assert.match(refused(write(hidden), page).reason, /can't be saved/, JSON.stringify(hidden));
  }
  assert.match(refused(write("\u200b\u200b\ufeff "), page).reason, /must be text/, "zero-width characters alone say nothing");
  for (const filler of ["\u034f", "\u3164", "\u180e", "\u115f", "\u1160", "\uffa0", "\u3164 \u034f\u200b"]) {
    assert.match(refused(write(filler), page).reason, /must be text/, `U+${filler.codePointAt(0)!.toString(16)} alone says nothing`);
  }
  assert.equal(validateInkSpec({ items: [{ kind: "write", text: "\u1100\u1161", at: { after: "b1" } }] }, page).ok, true, "Hangul jamo with a vowel is text");
  assert.ok(validateInkSpec(write("Grüße, naïve café: ok 👋"), page).ok);
  assert.ok(validateInkSpec(write("two\nlines\tand tabs"), page).ok);
  assert.match(refused({ items: [{ kind: "mark", type: "circle", target: { block: "b1", quote: "q".repeat(501) } }] }, page).reason, /over 500 characters/);
});

test("ids must be on the target", () => {
  assert.deepEqual(refused({ items: [{ kind: "write", text: "a", at: { after: "nope" } }] }, page), {
    path: "items[0].at.after",
    reason: 'items[0].at.after "nope" is not on this page.',
  });
  assert.match(refused({ items: [{ kind: "edge", from: "n1", to: "n9" }] }, diagram).reason, /items\[0\].to "n9" is not on this diagram/);
  assert.match(refused({ items: [{ kind: "mark", type: "circle", target: { block: "b<1>", quote: "x" } }] }).reason, /must be an id/);
});

test("each kind of item only goes where it can be drawn", () => {
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { x: 1, y: 2 } }] }, page).reason, /on a page names the block/);
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { after: "n1" } }] }, diagram).reason, /on a diagram names the block to write at/);
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { x: 1, y: 2 } }] }, diagram).reason, /on a diagram names the block/, "diagram notes hang on a block, so they move with it");
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { node: "b1" } }] }, page).reason, /on a page names the block to write after/);
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { node: "x" } }] }, whiteboard).reason, /on a whiteboard is a point/);
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { node: "n9" } }] }, diagram).reason, /"n9" is not on this diagram/);
  assert.match(refused({ items: [{ kind: "mark", type: "circle", target: { block: "n1", quote: "x" } }] }, diagram).reason, /only a page has/);
  assert.match(refused({ items: [{ kind: "edge", from: "b1", to: "b2" }] }, page).reason, /only a diagram has/);
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { x: Number.NaN, y: 0 } }] }, whiteboard).reason, /must be a number/);
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { x: 1_000_001, y: 0 } }] }, whiteboard).reason, /within ±1,000,000/);
  assert.ok(validateInkSpec({ items: [{ kind: "write", text: "a", at: { x: -1_000_000, y: 1_000_000 } }] }, whiteboard).ok);
});

test("unknown kinds, types, sizes and fields are refused", () => {
  assert.match(refused({ items: [{ kind: "erase" }] }).reason, /kind must be one of write, mark, edge/);
  assert.match(refused({ items: [{ kind: "mark", type: "scribble", target: { block: "b1", quote: "x" } }] }, page).reason, /type must be one of/);
  assert.match(refused({ items: [{ kind: "write", text: "a", size: "huge", at: { after: "b1" } }] }, page).reason, /size must be one of body, heading, small/);
  assert.match(refused({ items: [{ kind: "edge", from: "n1", to: "n2", style: "dashed" }] }, diagram).reason, /style must be one of hand, plain/);
  assert.equal(refused({ items: [{ kind: "write", text: "a", at: { after: "b1" }, points: [[0, 0]] }] }, page).path, "items[0].points");
  assert.match(refused({ items: [{ kind: "write", text: "a", at: { after: "b1", x: 3 } }] }, page).reason, /has no field "x"/);
  assert.match(refused({ items: [], extra: 1 }).reason, /spec has no field "extra"/);
});

test("the whole spec is refused at its first failing item", () => {
  const result = refused(
    {
      items: [
        { kind: "write", text: "fine", at: { after: "b1" } },
        { kind: "write", text: "bad", at: { after: "gone" } },
        { kind: "mark", type: "nope", target: { block: "b1", quote: "x" } },
      ],
    },
    page,
  );
  assert.equal(result.path, "items[1].at.after");
});
