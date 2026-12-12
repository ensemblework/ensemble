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
  TOMBSTONE_VERSION_MAX,
  VERSION_MAX,
} from "./limits.js";
import { dedupeById, toTombstone } from "./merge.js";
import { isIndexKey } from "./order.js";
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
// Hex, a named colour, `transparent`, or an rgb()/hsl() form. Nothing that could close an SVG attribute.
const COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,32}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/deg+-]{1,64}\))$/;
// C0 and C1 controls, and the marks that reorder or hide text: a link is shown outside Excalidraw too.
const LINK_HIDDEN_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
/** The direction marks editors and pasted text add to links; the client takes them out before saving. */
const LINK_DIRECTION_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** What a refusal may repeat of the input: printable ASCII only, so a reason is always safe to store and show. */
const SHOWN_RE = /[^\x20-\x7e]/g;
const UTF8 = new TextEncoder();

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
const REFUSED_TYPE_REASONS = new Map<string, string>([
  ["embeddable", "Embedded web pages can't be saved in a drawing."],
  ["iframe", "Embedded web pages can't be saved in a drawing."],
  ["magicframe", "AI frames can't be saved in a drawing."],
]);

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
const TEXT_KEYS = ["fontSize", "fontFamily", "text", "textAlign", "verticalAlign", "containerId", "originalText", "autoResize", "lineHeight"] as const;
const FREEDRAW_KEYS = ["points", "pressures", "simulatePressure", "lastCommittedPoint"] as const;
const IMAGE_KEYS = ["fileId", "status", "scale", "crop"] as const;
/** Keys Excalidraw 0.18.1 writes on some elements only: an elbow arrow's segments, and `customData`. */
const OPTIONAL_KEYS = ["customData", "fixedSegments", "startIsSpecial", "endIsSpecial"] as const;

/** The fields each element type may carry, as Excalidraw 0.18.1 writes them. */
export const ELEMENT_KEYS: Readonly<Record<ElementType, ReadonlySet<string>>> = {
  rectangle: new Set(BASE_KEYS),
  ellipse: new Set(BASE_KEYS),
  diamond: new Set(BASE_KEYS),
  frame: new Set([...BASE_KEYS, "name"]),
  text: new Set([...BASE_KEYS, ...TEXT_KEYS]),
  line: new Set([...BASE_KEYS, ...LINEAR_KEYS]),
  arrow: new Set([...BASE_KEYS, ...LINEAR_KEYS, "elbowed", "fixedSegments", "startIsSpecial", "endIsSpecial"]),
  freedraw: new Set([...BASE_KEYS, ...FREEDRAW_KEYS]),
  image: new Set([...BASE_KEYS, ...IMAGE_KEYS]),
};

const ENSEMBLE_KEYS = new Set(["anchor", "at", "w", "role", "by", "change", "text", "attached", "restyled", "cutFrom"]);
/** The most of an agent's writing one stroke keeps as text (`EnsembleData.text`). */
export const AGENT_TEXT_MAX = 500;
const TEXT_ANCHOR_KEYS = new Set(["kind", "block", "quote", "prefix", "suffix", "start", "end", "lines", "w", "h"]);
const LINE_KEYS = new Set(["quote", "prefix", "suffix", "start", "dy"]);

/** Bytes of a value as UTF-8 JSON, which is what the body limit and the database count. */
export function jsonBytes(value: unknown): number {
  return UTF8.encode(JSON.stringify(value)).length;
}

function shown(value: string, max: number): string {
  return value.slice(0, max).replace(SHOWN_RE, "?");
}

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

/** True when Postgres jsonb can store the string: no U+0000 and no unpaired surrogate. */
export function isStorableString(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0) return false;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * `text.slice(start, end)` without half a character: a cut through a surrogate pair (an emoji, a rare CJK
 * character) drops the half left at either end, so the piece stays storable (`isStorableString`). For the
 * words and context an anchor keeps, which are cut to a length in UTF-16 units.
 */
export function storableSlice(text: string, start: number, end?: number): string {
  let piece = text.slice(start, end);
  if (piece.length && isLow(piece.charCodeAt(0))) piece = piece.slice(1);
  if (piece.length && isHigh(piece.charCodeAt(piece.length - 1))) piece = piece.slice(0, -1);
  return piece;
}

/**
 * A free string a person or agent typed. One the database cannot store would fail the whole batch's
 * statement and come back from the outbox forever, so it is refused here.
 */
function storableString(value: unknown, name: string, max: number, code: RefusalCode = "text"): string {
  if (typeof value !== "string" || value.length > max) fail(code, `${name} must be text of at most ${max.toLocaleString("en-US")} characters.`);
  if (!isStorableString(value)) fail(code, `${name} has characters that can't be saved.`);
  return value;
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
    if (key !== "elementId" && key !== "focus" && key !== "gap" && key !== "fixedPoint") fail("field", `${name}.${shown(key, 60)} is not a field drawings keep.`);
  }
  idString(value.elementId, `${name}.elementId`);
  finite(value.focus, `${name}.focus`, -COORD_LIMIT, COORD_LIMIT);
  finite(value.gap, `${name}.gap`, -COORD_LIMIT, COORD_LIMIT);
  optional(value, "fixedPoint", (fixed) => nullablePoint(fixed, `${name}.fixedPoint`));
}

/**
 * True for links a drawing may hold: `https:`, `http:`, `mailto:`, or a Hub path (`/…`, not `//…`), with no
 * control, invisible or reordering characters and no surrounding spaces. Node and the phone app show drawing
 * text outside Excalidraw, so other schemes are refused here rather than left to one renderer's sanitising.
 */
export function isSafeLink(link: string): boolean {
  if (link.length === 0 || link.length > LINK_MAX || LINK_HIDDEN_RE.test(link) || !isStorableString(link)) return false;
  if (link.trim() !== link) return false;
  if (link.startsWith("/")) return !link.startsWith("//") && !link.startsWith("/\\");
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(link)?.[1]?.toLowerCase();
  return scheme === "https" || scheme === "http" || scheme === "mailto";
}

function anchor(value: unknown): void {
  if (!isRecord(value)) fail("custom_data", "anchor must be an object.");
  if (value.kind === "text") {
    for (const key of Object.keys(value)) if (!TEXT_ANCHOR_KEYS.has(key)) fail("custom_data", `anchor.${shown(key, 60)} is not a field drawings keep.`);
    idString(value.block, "anchor.block");
    if (storableString(value.quote, "anchor.quote", QUOTE_MAX, "custom_data").length === 0) fail("custom_data", "anchor.quote must name the marked words.");
    optional(value, "prefix", (prefix) => storableString(prefix, "anchor.prefix", QUOTE_CONTEXT_MAX, "custom_data"));
    optional(value, "suffix", (suffix) => storableString(suffix, "anchor.suffix", QUOTE_CONTEXT_MAX, "custom_data"));
    const start = integer(value.start, "anchor.start", 0, Number.MAX_SAFE_INTEGER);
    integer(value.end, "anchor.end", start, Number.MAX_SAFE_INTEGER);
    integer(value.lines, "anchor.lines", 1, 10_000);
    positive(value.w, "anchor.w", COORD_LIMIT);
    positive(value.h, "anchor.h", COORD_LIMIT);
    return;
  }
  if (value.kind === "block") {
    for (const key of Object.keys(value)) if (key !== "kind" && key !== "id" && key !== "line") fail("custom_data", `anchor.${shown(key, 60)} is not a field drawings keep.`);
    idString(value.id, "anchor.id");
    // A line inside the block: bounded and checked as a text anchor's quote and context are.
    optional(value, "line", (line) => {
      if (!isRecord(line)) fail("custom_data", "anchor.line must be an object.");
      for (const key of Object.keys(line)) if (!LINE_KEYS.has(key)) fail("custom_data", `anchor.line.${shown(key, 60)} is not a field drawings keep.`);
      if (storableString(line.quote, "anchor.line.quote", QUOTE_MAX, "custom_data").length === 0) fail("custom_data", "anchor.line.quote must name the line's words.");
      optional(line, "prefix", (prefix) => storableString(prefix, "anchor.line.prefix", QUOTE_CONTEXT_MAX, "custom_data"));
      optional(line, "suffix", (suffix) => storableString(suffix, "anchor.line.suffix", QUOTE_CONTEXT_MAX, "custom_data"));
      integer(line.start, "anchor.line.start", 0, Number.MAX_SAFE_INTEGER);
      finite(line.dy, "anchor.line.dy", -COORD_LIMIT, COORD_LIMIT);
    });
    return;
  }
  if (value.kind === "node") {
    for (const key of Object.keys(value)) {
      if (key !== "kind" && key !== "id" && key !== "w" && key !== "h") fail("custom_data", `anchor.${shown(key, 60)} is not a field drawings keep.`);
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
  for (const key of Object.keys(value)) if (key !== "ensemble") fail("custom_data", `customData.${shown(key, 60)} is not kept in drawings.`);
  const ensemble = value.ensemble;
  if (ensemble !== undefined) {
    if (!isRecord(ensemble)) fail("custom_data", "customData.ensemble must be an object.");
    for (const key of Object.keys(ensemble)) if (!ENSEMBLE_KEYS.has(key)) fail("custom_data", `customData.ensemble.${shown(key, 60)} is not a field drawings keep.`);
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
    optional(ensemble, "text", (text) => {
      if (ensemble.by !== "agent") fail("custom_data", "text is kept only on an agent's writing.");
      storableString(text, "text", AGENT_TEXT_MAX, "custom_data");
    });
    optional(ensemble, "restyled", (restyled) => {
      if (restyled !== "agent") fail("custom_data", "restyled must be agent.");
    });
    optional(ensemble, "attached", (attached) => {
      if (attached !== true) fail("custom_data", "attached must be true.");
    });
    optional(ensemble, "cutFrom", (from) => idString(from, "cutFrom"));
  }
  // Measured once every field is known to be plain data.
  if (jsonBytes(value) > CUSTOM_DATA_MAX_BYTES) fail("custom_data", "customData is over 4 KB.");
}

function versionFields(record: Record<string, unknown>, deleted: boolean): void {
  // A tombstone may go one past the live cap, so an element stored at the cap can still be deleted.
  const max = deleted ? TOMBSTONE_VERSION_MAX : VERSION_MAX;
  if (typeof record.version !== "number" || !Number.isInteger(record.version) || record.version < 1 || record.version > max) {
    fail("version", `version must be a whole number from 1 to ${max}.`);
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
  if (value === null) return;
  // A malformed key would make every other client's next `keyBetween` throw.
  if (typeof value !== "string" || value.length === 0 || value.length > INDEX_MAX || !isIndexKey(value)) {
    fail("shape", "index must be a fractional key.");
  }
}

function typeOf(record: Record<string, unknown>): ElementType {
  const type = record.type;
  if (typeof type !== "string") fail("type", "type is missing.");
  if (!ALLOWED_TYPES.has(type)) fail("type", REFUSED_TYPE_REASONS.get(type) ?? `Elements of type ${shown(type, 40)} can't be saved in a drawing.`);
  return type as ElementType;
}

function requireKeys(record: Record<string, unknown>, type: ElementType): void {
  for (const key of ELEMENT_KEYS[type]) {
    if (record[key] === undefined && !(OPTIONAL_KEYS as readonly string[]).includes(key)) fail("field", `A ${type} needs ${key}.`);
  }
}

function base(record: Record<string, unknown>): void {
  finite(record.x, "x", -COORD_LIMIT, COORD_LIMIT);
  finite(record.y, "y", -COORD_LIMIT, COORD_LIMIT);
  finite(record.width, "width", 0, COORD_LIMIT);
  finite(record.height, "height", 0, COORD_LIMIT);
  finite(record.angle, "angle", -ANGLE_LIMIT, ANGLE_LIMIT);
  color(record.strokeColor, "strokeColor");
  color(record.backgroundColor, "backgroundColor");
  oneOf(record.fillStyle, "fillStyle", FILL_STYLES);
  finite(record.strokeWidth, "strokeWidth", 0, 1_000);
  oneOf(record.strokeStyle, "strokeStyle", STROKE_STYLES);
  const roundness = record.roundness;
  if (roundness !== null) {
    if (!isRecord(roundness) || Object.keys(roundness).some((key) => key !== "type" && key !== "value")) fail("shape", "roundness must be { type, value } or null.");
    integer(roundness.type, "roundness.type", 1, 3);
    optional(roundness, "value", (radius) => finite(radius, "roundness.value", 0, COORD_LIMIT));
  }
  finite(record.roughness, "roughness", 0, 10);
  finite(record.opacity, "opacity", 0, 100);
  integer(record.seed, "seed", Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  bool(record.isDeleted, "isDeleted");
  if (!Array.isArray(record.groupIds) || record.groupIds.length > GROUPS_MAX) fail("shape", `groupIds must be a list of at most ${GROUPS_MAX} ids.`);
  for (const group of record.groupIds) idString(group, "groupIds");
  nullableId(record.frameId, "frameId");
  const bound = record.boundElements;
  if (bound !== null) {
    if (!Array.isArray(bound) || bound.length > BOUND_ELEMENTS_MAX) fail("shape", `boundElements must be a list of at most ${BOUND_ELEMENTS_MAX}.`);
    for (const entry of bound) {
      if (!isRecord(entry) || Object.keys(entry).some((key) => key !== "id" && key !== "type")) fail("shape", "boundElements entries are { id, type }.");
      idString(entry.id, "boundElements.id");
      if (entry.type !== "arrow" && entry.type !== "text") fail("shape", "boundElements.type must be arrow or text.");
    }
  }
  finite(record.updated, "updated", 0, Number.MAX_SAFE_INTEGER);
  if (record.link !== null && (typeof record.link !== "string" || !isSafeLink(record.link))) {
    fail("link", "Links must start with https:, http:, mailto:, or be a Hub path.");
  }
  bool(record.locked, "locked");
  optional(record, "customData", customData);
}

function byType(type: ElementType, record: Record<string, unknown>): void {
  switch (type) {
    case "rectangle":
    case "ellipse":
    case "diamond":
      return;
    case "frame":
      if (record.name !== null) storableString(record.name, "A frame name", FRAME_NAME_MAX);
      return;
    case "text":
      storableString(record.text, "Text", TEXT_MAX);
      storableString(record.originalText, "Text", TEXT_MAX);
      positive(record.fontSize, "fontSize", 10_000);
      integer(record.fontFamily, "fontFamily", 1, 1_000);
      oneOf(record.textAlign, "textAlign", TEXT_ALIGNS);
      oneOf(record.verticalAlign, "verticalAlign", VERTICAL_ALIGNS);
      nullableId(record.containerId, "containerId");
      bool(record.autoResize, "autoResize");
      positive(record.lineHeight, "lineHeight", 100);
      return;
    case "line":
    case "arrow":
      points(record.points);
      nullablePoint(record.lastCommittedPoint, "lastCommittedPoint");
      binding(record.startBinding, "startBinding");
      binding(record.endBinding, "endBinding");
      if (record.startArrowhead !== null) oneOf(record.startArrowhead, "startArrowhead", ARROWHEADS);
      if (record.endArrowhead !== null) oneOf(record.endArrowhead, "endArrowhead", ARROWHEADS);
      if (type === "arrow") {
        bool(record.elbowed, "elbowed");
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
      const pressures = record.pressures;
      if (!Array.isArray(pressures)) fail("points", "pressures must be a list.");
      if (pressures.length !== 0 && pressures.length !== count) fail("points", "pressures must have one value per point, or none.");
      for (const pressure of pressures) {
        if (typeof pressure !== "number" || !Number.isFinite(pressure) || pressure < 0 || pressure > 1) fail("points", "Every pressure must be from 0 to 1.");
      }
      bool(record.simulatePressure, "simulatePressure");
      nullablePoint(record.lastCommittedPoint, "lastCommittedPoint");
      return;
    }
    case "image":
      if (record.fileId !== null && (typeof record.fileId !== "string" || !FILE_ID_RE.test(record.fileId))) fail("file", "fileId is not a picture id.");
      oneOf(record.status, "status", IMAGE_STATUSES);
      if (!Array.isArray(record.scale) || record.scale.length !== 2) fail("shape", "scale must be a pair of numbers.");
      finite(record.scale[0], "scale", -1, 1);
      finite(record.scale[1], "scale", -1, 1);
      if (record.crop !== null) {
        if (!isRecord(record.crop)) fail("shape", "crop must be an object or null.");
        for (const key of ["x", "y", "width", "height", "naturalWidth", "naturalHeight"]) finite(record.crop[key], `crop.${key}`, 0, COORD_LIMIT);
        for (const key of Object.keys(record.crop)) {
          if (!["x", "y", "width", "height", "naturalWidth", "naturalHeight"].includes(key)) fail("field", `crop.${shown(key, 60)} is not a field drawings keep.`);
        }
      }
      return;
  }
}

function check(input: unknown): StoredElement {
  if (!isRecord(input)) fail("shape", "An element must be an object.");
  idString(input.id, "id");
  const type = typeOf(input);
  const deleted = input.isDeleted === true;
  versionFields(input, deleted);
  if (input.index === undefined) fail("field", "An element needs index (null before it has one).");
  indexField(input.index);
  if (deleted) return toTombstone(input as unknown as StoredElement);
  const allowed = ELEMENT_KEYS[type];
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) fail("field", `${shown(key, 60)} is not a field drawings keep on a ${type}.`);
  }
  requireKeys(input, type);
  base(input);
  byType(type, input);
  // Measured once every field is known to be plain data.
  if (jsonBytes(input) > ELEMENT_MAX_BYTES) fail("too_large", "This element is over 1 MB.");
  return { ...input } as unknown as StoredElement;
}

/**
 * Checks one element against every rule in the plan's Security section: the allowed types, every field
 * Excalidraw 0.18.1 writes (and no other), bounds, well-formed fractional keys, strings the database can
 * store, safe links, and `customData.ensemble`. A deleted element comes back as its tombstone (id, type,
 * version, versionNonce, index, isDeleted), whatever else it carried; a live one as a shallow copy. Checks
 * that need the store (the page budget, image files, version jumps) are the server's.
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

/** The element's id for a refusal: only a well-formed id is repeated, so a refusal is always storable. */
function refusalId(input: unknown): string {
  if (isRecord(input) && typeof input.id === "string" && input.id.length <= ID_MAX && ID_RE.test(input.id)) return input.id;
  return "";
}

/**
 * Checks a write batch: at most `BATCH_MAX_ELEMENTS` elements and `BATCH_MAX_BYTES` of UTF-8 JSON (pass the
 * measured body size as `bytes`, or it is measured here). A refused element is reported and the rest go on.
 */
export function validateBatch(input: unknown, options: { bytes?: number } = {}): BatchResult {
  if (!Array.isArray(input)) throw new BatchError("not_array", "elements must be a list.");
  if (input.length > BATCH_MAX_ELEMENTS) throw new BatchError("too_many", `A save can carry at most ${BATCH_MAX_ELEMENTS} elements.`);
  let bytes = options.bytes;
  if (bytes === undefined) {
    try {
      bytes = jsonBytes(input);
    } catch {
      throw new BatchError("not_array", "elements must be plain data.");
    }
  }
  if (bytes > BATCH_MAX_BYTES) throw new BatchError("too_large", "A save can carry at most 2 MB.");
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
 * What a client does before an element enters the outbox: keeps only the fields drawings store and only the
 * known `customData.ensemble` fields (library items carry other `customData`), gives an older arrow its
 * `elbowed: false`, takes direction marks out of a link and drops a link that is still unsafe, turns a deleted
 * element into its tombstone, then validates. A refusal here means the element can never be saved, so it should not wait
 * in the outbox.
 */
export function sanitizeForSave(input: unknown): ValidationResult {
  if (!isRecord(input)) return validateElement(input);
  const type = input.type;
  if (typeof type !== "string" || !ALLOWED_TYPES.has(type) || input.isDeleted === true) return validateElement(input);
  const allowed = ELEMENT_KEYS[type as ElementType];
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) if (allowed.has(key)) copy[key] = value;
  // 0.18.1 restores arrows from older scenes without `elbowed`: they are straight arrows.
  if (type === "arrow" && copy.elbowed === undefined) copy.elbowed = false;
  // A link loses direction marks an editor added; one that is still not safe (Excalidraw's `about:blank`, other
  // schemes) is dropped rather than losing the whole element. The server stays strict.
  if (typeof copy.link === "string") {
    const link = copy.link.replace(LINK_DIRECTION_RE, "").trim();
    copy.link = link && isSafeLink(link) ? link : null;
  }
  if (copy.customData !== undefined) {
    const ensemble = isRecord(copy.customData) && isRecord(copy.customData.ensemble) ? copy.customData.ensemble : undefined;
    const kept: Record<string, unknown> = {};
    if (ensemble) for (const [key, value] of Object.entries(ensemble)) if (ENSEMBLE_KEYS.has(key)) kept[key] = value;
    if (Object.keys(kept).length > 0) copy.customData = { ensemble: kept };
    else delete copy.customData;
  }
  return validateElement(copy);
}
