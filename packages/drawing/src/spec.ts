import { isStorableString } from "./validate.js";

/**
 * The ink spec (build decision D6): what an agent asks to have drawn, in words, with no coordinates that need a
 * browser's layout. `renderInkSpec` turns it into elements in the person's hand. A spec that fails any check is
 * refused whole, and the reason names the first check that failed.
 */

export const INK_SPEC_ITEMS_MAX = 200;
export const INK_SPEC_TEXT_MAX = 2_000;
export const INK_SPEC_QUOTE_MAX = 500;
/** Coordinates for diagram and whiteboard items stay inside what an element may hold. */
const COORD_MAX = 10_000_000;

export type InkSpecSize = "body" | "heading" | "small";
export const INK_SPEC_SIZES: readonly InkSpecSize[] = ["body", "heading", "small"];
export type InkSpecMarkType = "circle" | "underline" | "highlight" | "strike" | "box";
export const INK_SPEC_MARKS: readonly InkSpecMarkType[] = ["circle", "underline", "highlight", "strike", "box"];
export type InkSpecEdgeStyle = "hand" | "plain";
export const INK_SPEC_EDGE_STYLES: readonly InkSpecEdgeStyle[] = ["hand", "plain"];

/** Handwriting: after a page block (a writing space is made there), or at a point on a diagram or whiteboard. */
export interface InkSpecWrite {
  kind: "write";
  text: string;
  size?: InkSpecSize;
  at: { after: string } | { x: number; y: number };
}

/** A mark on typed words: the words are found again by their quote on every layout. */
export interface InkSpecMark {
  kind: "mark";
  type: InkSpecMarkType;
  target: { block: string; quote: string };
}

/** A diagram edge between two blocks, as the block-diagram text writes it, drawn in a hand style. */
export interface InkSpecEdge {
  kind: "edge";
  from: string;
  to: string;
  style?: InkSpecEdgeStyle;
}

export type InkSpecItem = InkSpecWrite | InkSpecMark | InkSpecEdge;
export interface InkSpec {
  items: InkSpecItem[];
}

/** What the spec is for: the target's kind and the ids it has (page block ids, diagram node ids). */
export interface InkSpecTarget {
  kind: "page" | "diagram" | "whiteboard";
  ids: ReadonlySet<string>;
}

export type InkSpecResult = { ok: true; spec: InkSpec } | { ok: false; path: string; reason: string };

class SpecRefused extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(reason);
  }
}

function fail(path: string, reason: string): never {
  throw new SpecRefused(path, reason);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, `${path} must be an object.`);
  return value as Record<string, unknown>;
}

function only(value: Record<string, unknown>, path: string, keys: readonly string[]): void {
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, `${path} has no field ${JSON.stringify(key.slice(0, 40))}.`);
}

function text(value: unknown, path: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) fail(path, `${path} must be text.`);
  if (value.length > max) fail(path, `${path} is over ${max.toLocaleString("en-US")} characters.`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) || !isStorableString(value)) fail(path, `${path} has characters that can't be saved.`);
  return value;
}

function id(value: unknown, path: string, target: InkSpecTarget | undefined): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.:-]{1,120}$/.test(value)) fail(path, `${path} must be an id.`);
  if (target && !target.ids.has(value)) fail(path, `${path} ${JSON.stringify(value)} is not on this ${target.kind}.`);
  return value;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) fail(path, `${path} must be one of ${allowed.join(", ")}.`);
  return value as T;
}

function coordinate(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > COORD_MAX) fail(path, `${path} must be a number within ±${COORD_MAX.toLocaleString("en-US")}.`);
  return value;
}

function item(value: unknown, path: string, target: InkSpecTarget | undefined): InkSpecItem {
  const raw = record(value, path);
  const kind = oneOf(raw.kind, `${path}.kind`, ["write", "mark", "edge"] as const);
  if (kind === "write") {
    only(raw, path, ["kind", "text", "size", "at"]);
    const at = record(raw.at, `${path}.at`);
    let place: InkSpecWrite["at"];
    if ("after" in at) {
      only(at, `${path}.at`, ["after"]);
      if (target && target.kind !== "page") fail(`${path}.at`, `${path}.at on a ${target.kind} is a point (x, y), not a block.`);
      place = { after: id(at.after, `${path}.at.after`, target) };
    } else {
      only(at, `${path}.at`, ["x", "y"]);
      if (target?.kind === "page") fail(`${path}.at`, `${path}.at on a page names the block to write after.`);
      place = { x: coordinate(at.x, `${path}.at.x`), y: coordinate(at.y, `${path}.at.y`) };
    }
    const out: InkSpecWrite = { kind, text: text(raw.text, `${path}.text`, INK_SPEC_TEXT_MAX), at: place };
    if (raw.size !== undefined) out.size = oneOf(raw.size, `${path}.size`, INK_SPEC_SIZES);
    return out;
  }
  if (kind === "mark") {
    only(raw, path, ["kind", "type", "target"]);
    if (target && target.kind !== "page") fail(path, `${path} marks typed words, which only a page has.`);
    const on = record(raw.target, `${path}.target`);
    only(on, `${path}.target`, ["block", "quote"]);
    return {
      kind,
      type: oneOf(raw.type, `${path}.type`, INK_SPEC_MARKS),
      target: { block: id(on.block, `${path}.target.block`, target), quote: text(on.quote, `${path}.target.quote`, INK_SPEC_QUOTE_MAX) },
    };
  }
  only(raw, path, ["kind", "from", "to", "style"]);
  if (target && target.kind !== "diagram") fail(path, `${path} joins diagram blocks, which only a diagram has.`);
  const out: InkSpecEdge = { kind, from: id(raw.from, `${path}.from`, target), to: id(raw.to, `${path}.to`, target) };
  if (raw.style !== undefined) out.style = oneOf(raw.style, `${path}.style`, INK_SPEC_EDGE_STYLES);
  return out;
}

/**
 * Checks an ink spec: at most `INK_SPEC_ITEMS_MAX` items, text up to `INK_SPEC_TEXT_MAX` characters an item, no
 * unknown fields, and (with `target`) every id on the target and every item fit for its kind. Refused whole on
 * the first failure.
 */
export function validateInkSpec(input: unknown, target?: InkSpecTarget): InkSpecResult {
  try {
    const raw = record(input, "spec");
    only(raw, "spec", ["items"]);
    if (!Array.isArray(raw.items) || raw.items.length === 0) fail("spec.items", "spec.items must be a list with at least one item.");
    if (raw.items.length > INK_SPEC_ITEMS_MAX) fail("spec.items", `spec.items has more than ${INK_SPEC_ITEMS_MAX} items.`);
    return { ok: true, spec: { items: raw.items.map((entry, index) => item(entry, `items[${index}]`, target)) } };
  } catch (error) {
    if (error instanceof SpecRefused) return { ok: false, path: error.path, reason: error.reason };
    throw error;
  }
}
