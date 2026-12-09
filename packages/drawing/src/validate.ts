import {
  ANGLE_LIMIT,
  BATCH_MAX_BYTES,
  BATCH_MAX_ELEMENTS,
  BOUND_ELEMENTS_MAX,
  COORD_LIMIT,
  CUSTOM_DATA_MAX_BYTES,
  ELEMENT_MAX_BYTES,
  FIXED_SEGMENTS_MAX,
  FRAME_NAME_MAX,
  GROUPS_MAX,
  ID_MAX,
  INDEX_MAX,
  LINK_MAX,
  POINTS_MAX,
  QUOTE_CONTEXT_MAX,
  QUOTE_MAX,
  TEXT_MAX,
  VERSION_MAX,
} from "./limits.js";
import { dedupeById, toTombstone } from "./merge.js";
import { ELEMENT_TYPES, type ElementType, type StoredElement } from "./types.js";

// The rules in the plan's Security section. Every element from a client, an agent or another person
// goes through `validateElement` before it is stored or applied.

export type RefusalCode =
  | "shape"
  | "id"
  | "type"
  | "field"
  | "version"
  | "bounds"
  | "points"
  | "text"
  | "custom_data"
  | "link"
  | "too_large"
  | "budget"
  | "file";

export interface Refusal {
  id: string;
  code: RefusalCode;
  /** One sentence a person can read. */
  reason: string;
}

export type ValidationResult = { ok: true; element: StoredElement } | { ok: false; code: RefusalCode; reason: string };

class Refused extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly reason: string,
  ) {
    super(reason);
  }
}

const ID_RE = /^[A-Za-z0-9_.:-]+$/;
const FILE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const INDEX_RE = /^[0-9A-Za-z]+$/;
// Hex, a named colour, `transparent`, or an rgb()/hsl() form. Nothing that could close an SVG attribute.
const COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,32}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/deg+-]{1,64}\))$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

const FILL_STYLES = new Set(["hachure", "cross-hatch", "solid", "zigzag"]);
const STROKE_STYLES = new Set(["solid", "dashed", "dotted"]);
const TEXT_ALIGNS = new Set(["left", "center", "right"]);
const VERTICAL_ALIGNS = new Set(["top", "middle", "bottom"]);
const IMAGE_STATUSES = new Set(["pending", "saved", "error"]);
const ARROWHEADS = new Set([
  "arrow",
  "bar",
  "dot",
  "circle",
  "circle_outline",
  "triangle",
  "triangle_outline",
  "diamond",
  "diamond_outline",
  "crowfoot_one",
  "crowfoot_many",
  "crowfoot_one_or_many",
]);
const ALLOWED_TYPES = new Set<string>(ELEMENT_TYPES);
const REFUSED_TYPE_REASONS: Record<string, string> = {
  embeddable: "Embedded web pages can't be saved in a drawing.",
  iframe: "Embedded web pages can't be saved in a drawing.",
  magicframe: "AI frames can't be saved in a drawing.",
};

const BASE_KEYS = [
  "id",
  "type",
  "x",
  "y",
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeWidth",
  "strokeStyle",
  "roundness",
  "roughness",
  "opacity",
  "width",
  "height",
  "angle",
  "seed",
  "version",
  "versionNonce",
  "index",
  "isDeleted",
  "groupIds",
  "frameId",
  "boundElements",
  "updated",
  "link",
  "locked",
  "customData",
] as const;
const LINEAR_KEYS = ["points", "lastCommittedPoint", "startBinding", "endBinding", "startArrowhead", "endArrowhead"] as const;

/** The fields each element type may carry, as Excalidraw 0.18.1 writes them. */
export const ELEMENT_KEYS: Readonly<Record<ElementType, ReadonlySet<string>>> = {
  rectangle: new Set(BASE_KEYS),
  ellipse: new Set(BASE_KEYS),
  diamond: new Set(BASE_KEYS),
  frame: new Set([...BASE_KEYS, "name"]),
  text: new Set([
    ...BASE_KEYS,
    "fontSize",
    "fontFamily",
    "text",
    "textAlign",
    "verticalAlign",
    "containerId",
    "originalText",
    "autoResize",
    "lineHeight",
  ]),
  line: new Set([...BASE_KEYS, ...LINEAR_KEYS]),
  arrow: new Set([...BASE_KEYS, ...LINEAR_KEYS, "elbowed", "fixedSegments", "startIsSpecial", "endIsSpecial"]),
  freedraw: new Set([...BASE_KEYS, "points", "pressures", "simulatePressure", "lastCommittedPoint"]),
  image: new Set([...BASE_KEYS, "fileId", "status", "scale", "crop"]),
};

const ENSEMBLE_KEYS = new Set(["anchor", "at", "w", "role", "by", "change", "attached"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(code: RefusalCode, reason: string): never {
  throw new Refused(code, reason);
}

function finite(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail("bounds", `${name} must be a number from ${min} to ${max}.`);
  }
  return value;
}

function positive(value: unknown, name: string, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > max) {
    fail("bounds", `${name} must be a number above 0 and at most ${max}.`);
  }
  return value;
}

function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    fail("bounds", `${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function optional(record: Record<string, unknown>, key: string, check: (value: unknown) => void): void {
  if (record[key] !== undefined) check(record[key]);
}

function idString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > ID_MAX || !ID_RE.test(value)) {
    fail("id", `${name} must be an id of up to ${ID_MAX} letters, digits, or . _ : -`);
  }
  return value;
}

function nullableId(value: unknown, name: string): void {
  if (value !== null) idString(value, name);
}

function oneOf(value: unknown, name: string, allowed: ReadonlySet<string>): void {
  if (typeof value !== "string" || !allowed.has(value)) fail("shape", `${name} has a value the editor does not use.`);
}

function bool(value: unknown, name: string): void {
  if (typeof value !== "boolean") fail("shape", `${name} must be true or false.`);
}

function nullableBool(value: unknown, name: string): void {
  if (value !== null) bool(value, name);
}

function color(value: unknown, name: string): void {
  if (typeof value !== "string" || !COLOR_RE.test(value)) fail("shape", `${name} is not a colour.`);
}

function point(value: unknown, name: string): void {
  if (!Array.isArray(value) || value.length !== 2) fail("points", `${name} must be a pair of numbers.`);
  finite(value[0], name, -COORD_LIMIT, COORD_LIMIT);
  finite(value[1], name, -COORD_LIMIT, COORD_LIMIT);
}

function nullablePoint(value: unknown, name: string): void {
  if (value !== null) point(value, name);
}

function points(value: unknown): number {
  if (!Array.isArray(value)) fail("points", "points must be a list.");
  if (value.length > POINTS_MAX) fail("points", `A stroke can have at most ${POINTS_MAX.toLocaleString("en-US")} points.`);
  for (const entry of value) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "number" ||
      typeof entry[1] !== "number" ||
      !Number.isFinite(entry[0]) ||
      !Number.isFinite(entry[1]) ||
      Math.abs(entry[0]) > COORD_LIMIT ||
      Math.abs(entry[1]) > COORD_LIMIT
    ) {
      fail("points", "Every point must be a pair of finite numbers inside the canvas.");
    }
  }
  return value.length;
}

function binding(value: unknown, name: string): void {
  if (value === null) return;
  if (!isRecord(value)) fail("shape", `${name} must be a binding or null.`);
  for (const key of Object.keys(value)) {
    if (key !== "elementId" && key !== "focus" && key !== "gap" && key !== "fixedPoint") fail("field", `${name}.${key} is not a field drawings keep.`);
  }
  idString(value.elementId, `${name}.elementId`);
  finite(value.focus, `${name}.focus`, -COORD_LIMIT, COORD_LIMIT);
  finite(value.gap, `${name}.gap`, -COORD_LIMIT, COORD_LIMIT);
  optional(value, "fixedPoint", (fixed) => nullablePoint(fixed, `${name}.fixedPoint`));
}

/**
 * True for links a drawing may hold: `https:`, `http:`, `mailto:`, or a Hub path (`/…`, not `//…`).
 * Node and the phone app show drawing text outside Excalidraw, so other schemes are refused here
 * rather than left to one renderer's sanitising.
 */
export function isSafeLink(link: string): boolean {
  if (link.length === 0 || link.length > LINK_MAX || CONTROL_RE.test(link)) return false;
  const trimmed = link.trim();
  if (trimmed !== link) return false;
  if (link.startsWith("/")) return !link.startsWith("//") && !link.startsWith("/\\");
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(link)?.[1]?.toLowerCase();
  return scheme === "https" || scheme === "http" || scheme === "mailto";
}

const TEXT_ANCHOR_KEYS = new Set(["kind", "block", "quote", "prefix", "suffix", "start", "end", "lines", "w", "h"]);

function quoteText(value: unknown, name: string, max: number): void {
  if (typeof value !== "string" || value.length > max) fail("custom_data", `${name} must be text of at most ${max.toLocaleString("en-US")} characters.`);
}

function anchor(value: unknown): void {
  if (!isRecord(value)) fail("custom_data", "anchor must be an object.");
  if (value.kind === "text") {
    for (const key of Object.keys(value)) if (!TEXT_ANCHOR_KEYS.has(key)) fail("custom_data", `anchor.${key} is not a field drawings keep.`);
    idString(value.block, "anchor.block");
    quoteText(value.quote, "anchor.quote", QUOTE_MAX);
    optional(value, "prefix", (prefix) => quoteText(prefix, "anchor.prefix", QUOTE_CONTEXT_MAX));
    optional(value, "suffix", (suffix) => quoteText(suffix, "anchor.suffix", QUOTE_CONTEXT_MAX));
    const start = integer(value.start, "anchor.start", 0, Number.MAX_SAFE_INTEGER);
    integer(value.end, "anchor.end", start, Number.MAX_SAFE_INTEGER);
    integer(value.lines, "anchor.lines", 1, 10_000);
    positive(value.w, "anchor.w", COORD_LIMIT);
    positive(value.h, "anchor.h", COORD_LIMIT);
    return;
  }
  if (value.kind === "block") {
    for (const key of Object.keys(value)) if (key !== "kind" && key !== "id") fail("custom_data", `anchor.${key} is not a field drawings keep.`);
    idString(value.id, "anchor.id");
    return;
  }
  if (value.kind === "node") {
    for (const key of Object.keys(value)) {
      if (key !== "kind" && key !== "id" && key !== "w" && key !== "h") fail("custom_data", `anchor.${key} is not a field drawings keep.`);
    }
    idString(value.id, "anchor.id");
    positive(value.w, "anchor.w", COORD_LIMIT);
    positive(value.h, "anchor.h", COORD_LIMIT);
    return;
  }
  fail("custom_data", "anchor.kind must be text, block or node.");
}

function customData(value: unknown): void {
  if (!isRecord(value)) fail("custom_data", "customData must be an object.");
  if (JSON.stringify(value).length > CUSTOM_DATA_MAX_BYTES) fail("custom_data", "customData is over 4 KB.");
  for (const key of Object.keys(value)) if (key !== "ensemble") fail("custom_data", `customData.${key} is not kept in drawings.`);
  const ensemble = value.ensemble;
  if (ensemble === undefined) return;
  if (!isRecord(ensemble)) fail("custom_data", "customData.ensemble must be an object.");
  for (const key of Object.keys(ensemble)) if (!ENSEMBLE_KEYS.has(key)) fail("custom_data", `customData.ensemble.${key} is not a field drawings keep.`);
  optional(ensemble, "anchor", anchor);
  optional(ensemble, "at", (at) => {
    if (!isRecord(at) || Object.keys(at).some((key) => key !== "x" && key !== "y")) fail("custom_data", "at must be { x, y }.");
    finite(at.x, "at.x", -COORD_LIMIT, COORD_LIMIT);
    finite(at.y, "at.y", -COORD_LIMIT, COORD_LIMIT);
  });
  optional(ensemble, "w", (width) => positive(width, "w", COORD_LIMIT));
  optional(ensemble, "change", (change) => idString(change, "change"));
  optional(ensemble, "role", (role) => {
    if (role !== "highlighter") fail("custom_data", "role must be highlighter.");
  });
  optional(ensemble, "by", (by) => {
    if (by !== "agent") fail("custom_data", "by must be agent.");
  });
  optional(ensemble, "attached", (attached) => {
    if (attached !== true) fail("custom_data", "attached must be true.");
  });
}

function versionFields(record: Record<string, unknown>): void {
  if (typeof record.version !== "number" || !Number.isInteger(record.version) || record.version < 1 || record.version > VERSION_MAX) {
    fail("version", `version must be a whole number from 1 to ${VERSION_MAX}.`);
  }
  if (
    typeof record.versionNonce !== "number" ||
    !Number.isInteger(record.versionNonce) ||
    record.versionNonce < -(2 ** 31) ||
    record.versionNonce > 2 ** 31 - 1
  ) {
    fail("version", "versionNonce must be a 32-bit whole number.");
  }
}

function indexField(value: unknown): void {
  if (value === null || value === undefined) return;
  if (typeof value !== "string" || value.length === 0 || value.length > INDEX_MAX || !INDEX_RE.test(value)) {
    fail("shape", "index must be a fractional key of letters and digits.");
  }
}

function typeOf(record: Record<string, unknown>): ElementType {
  const type = record.type;
  if (typeof type !== "string") fail("type", "type is missing.");
  if (!ALLOWED_TYPES.has(type)) fail("type", REFUSED_TYPE_REASONS[type] ?? `Elements of type ${type.slice(0, 40)} can't be saved in a drawing.`);
  return type as ElementType;
}

function base(record: Record<string, unknown>): void {
  finite(record.x, "x", -COORD_LIMIT, COORD_LIMIT);
  finite(record.y, "y", -COORD_LIMIT, COORD_LIMIT);
  optional(record, "width", (value) => finite(value, "width", 0, COORD_LIMIT));
  optional(record, "height", (value) => finite(value, "height", 0, COORD_LIMIT));
  optional(record, "angle", (value) => finite(value, "angle", -ANGLE_LIMIT, ANGLE_LIMIT));
  optional(record, "strokeColor", (value) => color(value, "strokeColor"));
  optional(record, "backgroundColor", (value) => color(value, "backgroundColor"));
  optional(record, "fillStyle", (value) => oneOf(value, "fillStyle", FILL_STYLES));
  optional(record, "strokeWidth", (value) => finite(value, "strokeWidth", 0, 1_000));
  optional(record, "strokeStyle", (value) => oneOf(value, "strokeStyle", STROKE_STYLES));
  optional(record, "roundness", (value) => {
    if (value === null) return;
    if (!isRecord(value) || Object.keys(value).some((key) => key !== "type" && key !== "value")) fail("shape", "roundness must be { type, value } or null.");
    integer(value.type, "roundness.type", 1, 3);
    optional(value, "value", (radius) => finite(radius, "roundness.value", 0, COORD_LIMIT));
  });
  optional(record, "roughness", (value) => finite(value, "roughness", 0, 10));
  optional(record, "opacity", (value) => finite(value, "opacity", 0, 100));
  optional(record, "seed", (value) => integer(value, "seed", Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER));
  optional(record, "isDeleted", (value) => bool(value, "isDeleted"));
  optional(record, "groupIds", (value) => {
    if (!Array.isArray(value) || value.length > GROUPS_MAX) fail("shape", `groupIds must be a list of at most ${GROUPS_MAX} ids.`);
    for (const group of value) idString(group, "groupIds");
  });
  optional(record, "frameId", (value) => nullableId(value, "frameId"));
  optional(record, "boundElements", (value) => {
    if (value === null) return;
    if (!Array.isArray(value) || value.length > BOUND_ELEMENTS_MAX) fail("shape", `boundElements must be a list of at most ${BOUND_ELEMENTS_MAX}.`);
    for (const bound of value) {
      if (!isRecord(bound) || Object.keys(bound).some((key) => key !== "id" && key !== "type")) fail("shape", "boundElements entries are { id, type }.");
      idString(bound.id, "boundElements.id");
      if (bound.type !== "arrow" && bound.type !== "text") fail("shape", "boundElements.type must be arrow or text.");
    }
  });
  optional(record, "updated", (value) => finite(value, "updated", 0, Number.MAX_SAFE_INTEGER));
  optional(record, "link", (value) => {
    if (value === null) return;
    if (typeof value !== "string" || !isSafeLink(value)) fail("link", "Links must start with https:, http:, mailto:, or be a Hub path.");
  });
  optional(record, "locked", (value) => bool(value, "locked"));
  optional(record, "customData", customData);
}

function byType(type: ElementType, record: Record<string, unknown>): void {
  switch (type) {
    case "rectangle":
    case "ellipse":
    case "diamond":
      return;
    case "frame":
      optional(record, "name", (value) => {
        if (value !== null && (typeof value !== "string" || value.length > FRAME_NAME_MAX)) fail("text", `A frame name can have at most ${FRAME_NAME_MAX} characters.`);
      });
      return;
    case "text":
      if (typeof record.text !== "string") fail("text", "A text element needs text.");
      if (record.text.length > TEXT_MAX) fail("text", `Text can have at most ${TEXT_MAX.toLocaleString("en-US")} characters.`);
      optional(record, "originalText", (value) => {
        if (typeof value !== "string" || value.length > TEXT_MAX) fail("text", `Text can have at most ${TEXT_MAX.toLocaleString("en-US")} characters.`);
      });
      optional(record, "fontSize", (value) => positive(value, "fontSize", 10_000));
      optional(record, "fontFamily", (value) => integer(value, "fontFamily", 1, 1_000));
      optional(record, "textAlign", (value) => oneOf(value, "textAlign", TEXT_ALIGNS));
      optional(record, "verticalAlign", (value) => oneOf(value, "verticalAlign", VERTICAL_ALIGNS));
      optional(record, "containerId", (value) => nullableId(value, "containerId"));
      optional(record, "autoResize", (value) => bool(value, "autoResize"));
      optional(record, "lineHeight", (value) => positive(value, "lineHeight", 100));
      return;
    case "line":
    case "arrow":
      points(record.points);
      optional(record, "lastCommittedPoint", (value) => nullablePoint(value, "lastCommittedPoint"));
      optional(record, "startBinding", (value) => binding(value, "startBinding"));
      optional(record, "endBinding", (value) => binding(value, "endBinding"));
      optional(record, "startArrowhead", (value) => {
        if (value !== null) oneOf(value, "startArrowhead", ARROWHEADS);
      });
      optional(record, "endArrowhead", (value) => {
        if (value !== null) oneOf(value, "endArrowhead", ARROWHEADS);
      });
      if (type === "arrow") {
        optional(record, "elbowed", (value) => bool(value, "elbowed"));
        optional(record, "startIsSpecial", (value) => nullableBool(value, "startIsSpecial"));
        optional(record, "endIsSpecial", (value) => nullableBool(value, "endIsSpecial"));
        optional(record, "fixedSegments", (value) => {
          if (value === null) return;
          if (!Array.isArray(value) || value.length > FIXED_SEGMENTS_MAX) fail("shape", `fixedSegments must be a list of at most ${FIXED_SEGMENTS_MAX}.`);
          for (const segment of value) {
            if (!isRecord(segment) || Object.keys(segment).some((key) => key !== "start" && key !== "end" && key !== "index")) {
              fail("shape", "fixedSegments entries are { start, end, index }.");
            }
            point(segment.start, "fixedSegments.start");
            point(segment.end, "fixedSegments.end");
            integer(segment.index, "fixedSegments.index", 0, POINTS_MAX);
          }
        });
      }
      return;
    case "freedraw": {
      const count = points(record.points);
      optional(record, "pressures", (value) => {
        if (!Array.isArray(value)) fail("points", "pressures must be a list.");
        if (value.length !== 0 && value.length !== count) fail("points", "pressures must have one value per point, or none.");
        for (const pressure of value) {
          if (typeof pressure !== "number" || !Number.isFinite(pressure) || pressure < 0 || pressure > 1) fail("points", "Every pressure must be from 0 to 1.");
        }
      });
      optional(record, "simulatePressure", (value) => bool(value, "simulatePressure"));
      optional(record, "lastCommittedPoint", (value) => nullablePoint(value, "lastCommittedPoint"));
      return;
    }
    case "image":
      optional(record, "fileId", (value) => {
        if (value !== null && (typeof value !== "string" || !FILE_ID_RE.test(value))) fail("file", "fileId is not a picture id.");
      });
      optional(record, "status", (value) => oneOf(value, "status", IMAGE_STATUSES));
      optional(record, "scale", (value) => {
        if (!Array.isArray(value) || value.length !== 2) fail("shape", "scale must be a pair of numbers.");
        finite(value[0], "scale", -1, 1);
        finite(value[1], "scale", -1, 1);
      });
      optional(record, "crop", (value) => {
        if (value === null) return;
        if (!isRecord(value)) fail("shape", "crop must be an object or null.");
        for (const key of Object.keys(value)) {
          if (!["x", "y", "width", "height", "naturalWidth", "naturalHeight"].includes(key)) fail("field", `crop.${key} is not a field drawings keep.`);
          finite(value[key], `crop.${key}`, 0, COORD_LIMIT);
        }
      });
      return;
  }
}

function check(input: unknown): StoredElement {
  if (!isRecord(input)) fail("shape", "An element must be an object.");
  idString(input.id, "id");
  const type = typeOf(input);
  versionFields(input);
  indexField(input.index);
  if (input.isDeleted === true) return toTombstone(input as unknown as StoredElement);
  const allowed = ELEMENT_KEYS[type];
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) fail("field", `${key.slice(0, 60)} is not a field drawings keep on a ${type}.`);
  }
  base(input);
  byType(type, input);
  if (JSON.stringify(input).length > ELEMENT_MAX_BYTES) fail("too_large", "This element is over 1 MB.");
  return input as unknown as StoredElement;
}

/**
 * Checks one element against every rule in the plan's Security section. A deleted element comes back as
 * its tombstone (id, type, version, versionNonce, index, isDeleted), whatever else it carried. Checks
 * that need the store (the page budget, image files) are the server's.
 */
export function validateElement(input: unknown): ValidationResult {
  try {
    return { ok: true, element: check(input) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: error.code, reason: error.reason };
    throw error;
  }
}

export type BatchErrorCode = "not_array" | "too_many" | "too_large";

/** A batch refused as a whole (as opposed to single elements in it). */
export class BatchError extends Error {
  constructor(
    readonly code: BatchErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface BatchResult {
  /** Elements that passed, one per id (the winning copy when an id repeats). */
  elements: StoredElement[];
  refused: Refusal[];
}

function refusalId(input: unknown): string {
  if (isRecord(input) && typeof input.id === "string") return input.id.slice(0, ID_MAX);
  return "";
}

/**
 * Checks a write batch: at most `BATCH_MAX_ELEMENTS` elements and `BATCH_MAX_BYTES` of JSON (pass the
 * measured body size as `bytes`). A refused element is reported and the rest go on.
 */
export function validateBatch(input: unknown, options: { bytes?: number } = {}): BatchResult {
  if (!Array.isArray(input)) throw new BatchError("not_array", "elements must be a list.");
  if (input.length > BATCH_MAX_ELEMENTS) throw new BatchError("too_many", `A save can carry at most ${BATCH_MAX_ELEMENTS} elements.`);
  if (options.bytes !== undefined && options.bytes > BATCH_MAX_BYTES) throw new BatchError("too_large", "A save can carry at most 2 MB.");
  const valid: StoredElement[] = [];
  const refused: Refusal[] = [];
  for (const item of input) {
    const result = validateElement(item);
    if (result.ok) valid.push(result.element);
    else refused.push({ id: refusalId(item), code: result.code, reason: result.reason });
  }
  return { elements: dedupeById(valid), refused };
}

/**
 * What a client does before an element enters the outbox: keeps only the fields drawings store and only
 * the known `customData.ensemble` fields (library items carry other `customData`), turns a deleted
 * element into its tombstone, then validates. A refusal here means the element can never be saved, so
 * it should not wait in the outbox.
 */
export function sanitizeForSave(input: unknown): ValidationResult {
  if (!isRecord(input)) return validateElement(input);
  const type = input.type;
  if (typeof type !== "string" || !ALLOWED_TYPES.has(type) || input.isDeleted === true) return validateElement(input);
  const allowed = ELEMENT_KEYS[type as ElementType];
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) if (allowed.has(key)) copy[key] = value;
  if (copy.customData !== undefined) {
    const ensemble = isRecord(copy.customData) && isRecord(copy.customData.ensemble) ? copy.customData.ensemble : undefined;
    const kept: Record<string, unknown> = {};
    if (ensemble) for (const [key, value] of Object.entries(ensemble)) if (ENSEMBLE_KEYS.has(key)) kept[key] = value;
    if (Object.keys(kept).length > 0) copy.customData = { ensemble: kept };
    else delete copy.customData;
  }
  return validateElement(copy);
}
