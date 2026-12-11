import { createHash } from "node:crypto";
import type { PageNode } from "@ensemble/shared-types";
import { anchorOf, findLineIndex, frameBounds, strokeGroupGap, strokeShape, type Anchor, type AnchorLine, type FreedrawElement, type StoredElement, type TextAnchor } from "@ensemble/drawing";

// Reading ink as text (docs/stylus-drawing-build.md, D6 "Reading"): what an agent sees of a drawing. Typed text,
// marks on it, shapes and arrows are read from the stored elements with no model; handwriting is grouped into
// stroke groups here and read by a model elsewhere (drawings/transcribe.ts), only with its writer's consent.
// Everything in this file is pure, so the tests can pin the wording.

/**
 * A line of a page as an agent reads it. `id` is the block id ink anchors to (its own or its nearest parent's);
 * `ids` is every block id it sits in, outermost first, so ink on a list prints after the list's last line.
 * `raw` is the line's own words as the page editor's text has them (`lineText`: no list mark, not trimmed; empty
 * for a code block, which keeps no line), to find the line a note beside it keeps (`AnchorLine`).
 */
export type BlockLine = { id: string | null; ids: readonly string[]; text: string; raw: string; space: boolean };

function inlineText(nodes: readonly PageNode[] | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      if (node.type === "text") return node.text ?? "";
      if (node.type === "hardBreak") return "\n";
      if (node.type === "mention") return String(node.attrs?.label ?? "");
      if (node.type === "inlineMath") return `$${String(node.attrs?.latex ?? "")}$`;
      return inlineText(node.content);
    })
    .join("");
}

/** Mentions the editor draws as cards of their own (a diagram, a plot, a file), which are no text in its lines. */
const CARD_MENTIONS = new Set(["diagram", "plot", "file"]);

/**
 * A line's words as the page editor's text has them, to find the line a note keeps (`AnchorLine`): a mention as
 * `@label`, as the editor writes it; nothing for a card, a line break or an equation, which are no text there.
 */
function lineText(nodes: readonly PageNode[] | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      if (node.type === "text") return node.text ?? "";
      if (node.type === "mention") return CARD_MENTIONS.has(String(node.attrs?.kind ?? "")) ? "" : `@${String(node.attrs?.label ?? "")}`;
      if (node.type === "hardBreak" || node.type === "inlineMath") return "";
      return lineText(node.content);
    })
    .join("");
}

const TEXT_BLOCKS = new Set(["paragraph", "heading", "codeBlock"]);

/** How a block with no text of its own shows, so ink beside it has a place. */
function atomLine(node: PageNode): string | null {
  if (node.type === "horizontalRule") return "[divider]";
  if (node.type === "blockMath") return `$$${String(node.attrs?.latex ?? "")}$$`;
  if (node.type === "image") return `[image${node.attrs?.alt ? `: ${String(node.attrs.alt)}` : ""}]`;
  if (node.type === "pageLink") return `[link: ${String(node.attrs?.label ?? "page")}]`;
  if (!node.content?.length) return `[${node.type}]`;
  return null;
}

/** A page's lines and every block id met in it, line or not. */
export type PageLines = { lines: BlockLine[]; known: ReadonlySet<string> };

/**
 * A page document as lines, one per text block, each with the block ids its ink anchors to. Lists, quotes,
 * toggles and tables are walked into; a block without its own id takes its parent's. A block with no text (a
 * divider, a picture, a page link) gets a line of its own. An empty paragraph with `space` is a writing space
 * (W3), kept as a line so the handwriting in it has a place.
 */
export function pageLines(content: unknown): PageLines {
  const lines: BlockLine[] = [];
  const known = new Set<string>();
  const walk = (node: PageNode, chain: readonly string[], prefix: string) => {
    const own = typeof node.attrs?.blockId === "string" && node.attrs.blockId ? node.attrs.blockId : null;
    if (own) known.add(own);
    const ids = own ? [...chain, own] : chain;
    const id = ids.at(-1) ?? null;
    if (TEXT_BLOCKS.has(node.type)) {
      const text = inlineText(node.content).trim();
      const raw = node.type === "codeBlock" ? "" : lineText(node.content);
      const heading = node.type === "heading" ? `${"#".repeat(Math.min(6, Math.max(1, Number(node.attrs?.level ?? 2))))} ` : "";
      const space = node.type === "paragraph" && typeof node.attrs?.space === "number" && node.attrs.space > 0;
      if (text || space || own) lines.push({ id, ids, text: text ? `${prefix}${heading}${text}` : "", raw, space: !text && space });
      return;
    }
    const atom = atomLine(node);
    if (atom !== null) {
      lines.push({ id, ids, text: `${prefix}${atom}`, raw: "", space: false });
      return;
    }
    const children = node.content ?? [];
    children.forEach((child: PageNode, index: number) => {
      const mark = node.type === "bulletList" ? "- " : node.type === "orderedList" ? `${index + Number(node.attrs?.start ?? 1)}. ` : node.type === "taskList" ? (child.attrs?.checked ? "[x] " : "[ ] ") : "";
      walk(child, ids, mark ? `${prefix}${mark}` : prefix);
    });
  };
  const doc = content as PageNode | null;
  for (const node of doc?.content ?? []) walk(node, [], "");
  return { lines, known };
}

/**
 * The index among a page's `lines` of the line inside block `id` that a note beside it keeps: found among the
 * block's lines with their words (`raw`) as the page finds it (`findLineIndex`, shared with the page). Undefined when
 * no line is it: the note then reads after the block's last line.
 */
export function lineIndexFor(lines: readonly BlockLine[], id: string, line: Pick<AnchorLine, "quote" | "prefix" | "suffix" | "start">): number | undefined {
  const inBlock = lines.flatMap((item, index) => (item.ids.includes(id) && item.raw ? [{ item, index }] : []));
  let start = 0;
  const texts = inBlock.map(({ item }) => {
    const text = { text: item.raw, start };
    start += item.raw.length;
    return text;
  });
  const found = findLineIndex(texts, line);
  return found < 0 ? undefined : inBlock[found]!.index;
}

/** A page's lines (see pageLines). */
export function blockLines(content: unknown): BlockLine[] {
  return pageLines(content).lines;
}

/** How a mark on typed words reads: the verb and the words it marks. */
export type MarkReading = { verb: "circled" | "underlined" | "struck through" | "highlighted" | "marked"; quote: string };

export function isHighlighter(element: StoredElement): boolean {
  return !element.isDeleted && "customData" in element && element.customData?.ensemble?.role === "highlighter";
}

/** Ink an agent wrote in the person's hand (`hub_write_like_me`): theirs on the page, but never read or learned as their writing. */
export function byAgent(element: StoredElement): boolean {
  return "customData" in element && element.customData?.ensemble?.by === "agent";
}

/**
 * A `text` mark as words: a highlighter stroke is "highlighted", a closed loop "circled", a line below the
 * middle of the words "underlined" and through it "struck through" (its height against the anchor box drawn
 * around the words), anything else "marked".
 */
export function readMark(element: FreedrawElement, anchor: TextAnchor): MarkReading {
  const quote = anchor.quote.replace(/\s+/g, " ").trim();
  if (isHighlighter(element)) return { verb: "highlighted", quote };
  const points = element.points.map(([x, y]) => ({ x: element.x + x, y: element.y + y }));
  const shape = strokeShape(points);
  if (shape === "loop") return { verb: "circled", quote };
  if (shape === "line") {
    const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    // Above the words is neither an underline nor a strike-through.
    if (meanY < 0) return { verb: "marked", quote };
    // Geometry is relative to the top-left of the words' box: past 70% of a line's height is under the words.
    const lineHeight = anchor.h / Math.max(1, anchor.lines);
    const within = meanY - Math.floor(Math.max(0, meanY) / lineHeight) * lineHeight;
    return { verb: within >= 0.7 * lineHeight || meanY >= anchor.h ? "underlined" : "struck through", quote };
  }
  return { verb: "marked", quote };
}

/** Live freedraw strokes among `elements`. */
export function strokesOf(elements: readonly StoredElement[]): FreedrawElement[] {
  return elements.filter((element): element is FreedrawElement => !element.isDeleted && element.type === "freedraw" && "points" in element);
}

/** Where a stroke belongs for grouping: its block, node, or the free page. */
export function anchorKey(anchor: Anchor | null | undefined): string {
  if (!anchor) return "free";
  if (anchor.kind === "text") return `text:${anchor.block}`;
  return `${anchor.kind}:${anchor.id}`;
}

/** Strokes a model may read as words: pen strokes the person wrote that are not marks on typed text. */
export function handwritingStrokes(elements: readonly StoredElement[]): FreedrawElement[] {
  return strokesOf(elements).filter((stroke) => !isHighlighter(stroke) && anchorOf(stroke)?.kind !== "text" && !byAgent(stroke));
}

/** One piece of handwriting: nearby strokes by one writer on one anchor, read together. */
export type StrokeGroup = { key: string; anchor: string; author: string | null; strokes: FreedrawElement[] };

/** At most this many strokes go into one picture; a longer run of writing is read in parts, top to bottom. */
export const GROUP_STROKES_MAX = 300;
const GROUP_KEY_VERSION = "g1";

/**
 * Handwriting in groups (build doc D6: "cached per stroke group"): strokes on the same anchor by the same
 * writer whose boxes come within a gap of each other (most of a typical stroke's height, at least 12 units)
 * form one group, found with a union of overlapping boxes. `authorOf` names a stroke's writer; a group never
 * mixes writers, so each writer's consent covers only their own strokes. Groups come in reading order.
 */
export function strokeGroups(strokes: readonly FreedrawElement[], authorOf: (stroke: FreedrawElement) => string | null): StrokeGroup[] {
  const buckets = new Map<string, FreedrawElement[]>();
  for (const stroke of strokes) {
    const bucket = `${anchorKey(anchorOf(stroke))}\u0000${authorOf(stroke) ?? ""}`;
    const list = buckets.get(bucket) ?? [];
    list.push(stroke);
    buckets.set(bucket, list);
  }
  const groups: StrokeGroup[] = [];
  for (const [bucket, list] of buckets) {
    const [anchor, author] = bucket.split("\u0000") as [string, string];
    const boxes = list.map((stroke) => frameBounds(stroke));
    const gap = strokeGroupGap(boxes.map((box) => box.maxY - box.minY));
    const parent = list.map((_, index) => index);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        if (a.minX - gap <= b.maxX && b.minX - gap <= a.maxX && a.minY - gap <= b.maxY && b.minY - gap <= a.maxY) parent[find(i)] = find(j);
      }
    }
    const sets = new Map<number, number[]>();
    list.forEach((_, index) => {
      const root = find(index);
      sets.set(root, [...(sets.get(root) ?? []), index]);
    });
    for (const members of sets.values()) {
      const ordered = members.sort((a, b) => boxes[a]!.minY - boxes[b]!.minY || boxes[a]!.minX - boxes[b]!.minX).map((index) => list[index]!);
      for (let start = 0; start < ordered.length; start += GROUP_STROKES_MAX) {
        const part = ordered.slice(start, start + GROUP_STROKES_MAX);
        groups.push({ key: groupKey(part), anchor, author: author || null, strokes: part });
      }
    }
  }
  const top = (group: StrokeGroup) => Math.min(...group.strokes.map((stroke) => frameBounds(stroke).minY));
  const left = (group: StrokeGroup) => Math.min(...group.strokes.map((stroke) => frameBounds(stroke).minX));
  return groups.sort((a, b) => a.anchor.localeCompare(b.anchor) || top(a) - top(b) || left(a) - left(b));
}

/** A group's cache key: its strokes and their versions, so any change to them is a new key. */
export function groupKey(strokes: readonly FreedrawElement[]): string {
  const parts = strokes.map((stroke) => `${stroke.id}:${stroke.version}:${stroke.versionNonce}`).sort();
  return createHash("sha256").update(`${GROUP_KEY_VERSION}\n${parts.join("\n")}`).digest("hex");
}

/** The readings in a model's answer, one per picture, or null when it is not that. */
export function parseReadings(text: string, pictures: number): string[] | null {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    const value = JSON.parse(json) as { readings?: unknown };
    if (!Array.isArray(value.readings) || value.readings.length !== pictures) return null;
    return value.readings.map((reading) => (typeof reading === "string" ? reading.trim().slice(0, 4_000) : ""));
  } catch {
    return null;
  }
}

/** "1 stroke", "3 strokes". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
