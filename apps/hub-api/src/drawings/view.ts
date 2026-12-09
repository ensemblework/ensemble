import type { PrismaClient } from "@prisma/client";
import { anchorOf, type DrawingElement, type FreedrawElement, type StoredElement } from "@ensemble/drawing";
import { parseDiagram } from "@ensemble/block-diagrams";
import { documentOf, documentPages, readPage, type Target } from "./store.js";
import { blockLines, count, handwritingStrokes, isHighlighter, readMark, strokeGroups, strokesOf, type StrokeGroup } from "./read.js";
import { handwritingAllowed } from "./consent.js";
import { readHandwriting, type Reading } from "./transcribe.js";
import { inkPicture, type InkPicture } from "./raster.js";

// The text view of a target's ink for agents (docs/stylus-drawing-build.md, D6 "Reading"; `hub_get_drawing`).
// Pages, projects and meeting notes: their typed text, line by line, with each mark shown under the words it
// marks and each piece of handwriting under the block it was written by. Diagrams: blocks and lines with the
// ink on each block. Files: the ink on each page. Whiteboards: text, shapes with their labels, and arrows as
// "A → B" from their bindings. Handwriting is read only for writers who allow it, and always shown as uncertain.

/** Lines of text a view holds before it says the rest was cut. */
const VIEW_CHARS_MAX = 60_000;

export type DrawingView = {
  text: string;
  /** Counts for the tool's summary and data. */
  strokes: number;
  marks: number;
  handwriting: { groups: number; read: number; notAllowed: number; later: number };
  pages: number;
  picture: InkPicture | null;
};

type ElementRow = { element: StoredElement; author: string | null };

/** A page's live elements with each one's last writer (`updated_by`), the handwriting's author for consent. */
async function pageElements(db: PrismaClient, pageId: string): Promise<ElementRow[]> {
  const read = await readPage(db, pageId);
  const ids = read.elements.map((element) => element.id);
  const authors = new Map(
    (ids.length ? await db.drawingElement.findMany({ where: { pageId, elementId: { in: ids } }, select: { elementId: true, updatedBy: true } }) : []).map((row) => [row.elementId, row.updatedBy]),
  );
  return read.elements.map((element) => ({ element, author: authors.get(element.id) ?? null }));
}

function quoted(text: string): string {
  return `“${text.replace(/\s+/g, " ").trim()}”`;
}

/** One handwriting group as a line. */
export function handwritingLine(group: StrokeGroup, reading: Reading | undefined, where = "handwritten"): string {
  const size = count(group.strokes.length, "stroke");
  if (!reading || reading.status === "later") return `[ink] ${where} (${size}), not read yet${reading?.why ? `: ${reading.why}` : ""}`;
  if (reading.status === "not_allowed") return `[ink] ${where} (${size}), not read: its writer has not let Ensemble's AI read their handwriting`;
  if (!reading.text.trim()) return `[ink] ${where} (${size}): a drawing or marks, no words found`;
  return `[ink] ${where} (${size}), read as (uncertain): ${quoted(reading.text)}`;
}

type Tally = DrawingView["handwriting"];

function tally(groups: readonly StrokeGroup[], readings: ReadonlyMap<string, Reading>): Tally {
  const result: Tally = { groups: groups.length, read: 0, notAllowed: 0, later: 0 };
  for (const group of groups) {
    const reading = readings.get(group.key);
    if (reading?.status === "read") result.read += 1;
    else if (reading?.status === "not_allowed") result.notAllowed += 1;
    else result.later += 1;
  }
  return result;
}

function addTally(into: Tally, more: Tally): void {
  into.groups += more.groups;
  into.read += more.read;
  into.notAllowed += more.notAllowed;
  into.later += more.later;
}

/**
 * `handwriting`: `read` reads new handwriting with a model (allowed writers only), `cached` shows only what was
 * read before, `none` reads none.
 */
export type ViewOptions = { account: string; handwriting: "read" | "cached" | "none"; picture: boolean; page?: number };

/** Reads the groups' handwriting when asked; otherwise every group is "later", with the reason. */
async function readings(db: PrismaClient, space: string, documentId: string, pageId: string, groups: StrokeGroup[], rows: ElementRow[], options: ViewOptions): Promise<Map<string, Reading>> {
  if (!groups.length) return new Map();
  if (options.handwriting === "none") return new Map(groups.map((group) => [group.key, { status: "later", why: "handwriting was not asked for" } as Reading]));
  const allowed = await handwritingAllowed(db, rows.map((row) => row.author));
  return readHandwriting(db, { space, account: options.account, documentId, pageId, groups, allowed, readNew: options.handwriting === "read" });
}

function authorOf(rows: readonly ElementRow[]): (stroke: FreedrawElement) => string | null {
  const byId = new Map(rows.map((row) => [row.element.id, row.author]));
  return (stroke) => byId.get(stroke.id) ?? null;
}

/** The record's own typed text: a page's, a project's or a meeting note's document. */
async function contentOf(db: PrismaClient, space: string, target: Target): Promise<unknown> {
  if (!target.id) return null;
  if (target.kind === "page") return (await db.taskPage.findFirst({ where: { id: target.id, userId: space }, select: { content: true } }))?.content ?? null;
  if (target.kind === "project") return (await db.project.findFirst({ where: { id: target.id, userId: space }, select: { content: true } }))?.content ?? null;
  if (target.kind === "meeting") return (await db.meetingSession.findFirst({ where: { id: target.id, userId: space }, select: { content: true } }))?.content ?? null;
  return null;
}

const KIND_WORDS: Record<string, string> = { page: "Page", project: "Project page", meeting: "Meeting notes", diagram: "Diagram", file: "File", whiteboard: "Whiteboard" };

function header(target: Target, strokes: FreedrawElement[], marks: number, handwritingGroups: number): string {
  const highlights = strokes.filter(isHighlighter).length;
  const parts = [`${count(marks, "mark")} on typed text`, `${count(handwritingGroups, "piece")} of handwriting or drawing`];
  if (highlights) parts.push(`${count(highlights, "highlighter stroke")}`);
  return `${KIND_WORDS[target.kind] ?? "Drawing"} ${quoted(target.title || "Untitled")}: ${count(strokes.length, "ink stroke")} (${parts.join(", ")}).`;
}

/** A page, project or meeting note: its lines, each followed by the ink on it. */
async function textTargetView(db: PrismaClient, space: string, target: Target, documentId: string, pageId: string, options: ViewOptions): Promise<DrawingView> {
  const rows = await pageElements(db, pageId);
  const elements = rows.map((row) => row.element);
  const strokes = strokesOf(elements);
  const lines = blockLines(await contentOf(db, space, target));
  const known = new Set(lines.map((line) => line.id).filter(Boolean));

  const marksByBlock = new Map<string, string[]>();
  let marks = 0;
  let lostMarks = 0;
  for (const stroke of strokes) {
    const anchor = anchorOf(stroke);
    if (anchor?.kind !== "text") continue;
    marks += 1;
    if (!known.has(anchor.block)) {
      lostMarks += 1;
      continue;
    }
    const mark = readMark(stroke, anchor);
    const line = `[ink] ${mark.verb}: ${quoted(mark.quote)}`;
    const list = marksByBlock.get(anchor.block) ?? [];
    if (!list.includes(line)) list.push(line);
    marksByBlock.set(anchor.block, list);
  }

  const groups = strokeGroups(handwritingStrokes(elements), authorOf(rows));
  const read = await readings(db, space, documentId, pageId, groups, rows, options);
  const inkByBlock = new Map<string, string[]>();
  const free: string[] = [];
  let lostInk = 0;
  for (const group of groups) {
    const [kind, id] = group.anchor.split(/:(.*)/s) as [string, string | undefined];
    if (kind === "block" && id && known.has(id)) {
      inkByBlock.set(id, [...(inkByBlock.get(id) ?? []), handwritingLine(group, read.get(group.key))]);
    } else if (kind === "block") lostInk += group.strokes.length;
    else free.push(handwritingLine(group, read.get(group.key), "drawn on the page"));
  }

  const out: string[] = [header(target, strokes, marks, groups.length), ""];
  lines.forEach((line, index) => {
    if (line.text) out.push(line.text);
    else if (line.space) out.push("[writing space]");
    const last = !lines[index + 1] || lines[index + 1]!.id !== line.id;
    if (last && line.id) {
      for (const mark of marksByBlock.get(line.id) ?? []) out.push(`  ${mark}`);
      for (const ink of inkByBlock.get(line.id) ?? []) out.push(`  ${ink}`);
    }
  });
  if (free.length) out.push("", ...free);
  if (lostMarks || lostInk) out.push("", `${count(lostMarks + lostInk, "stroke")} lost their place: the words or block they were on are gone.`);
  const picture = options.picture ? await inkPicture(elements, { placement: "stored", ink: false }) : null;
  return { text: out.join("\n"), strokes: strokes.length, marks, handwriting: tally(groups, read), pages: 1, picture };
}

/** A diagram: its blocks and lines, and the ink in each block and on the canvas. */
async function diagramView(db: PrismaClient, space: string, target: Target, documentId: string, pageId: string, options: ViewOptions): Promise<DrawingView> {
  const row = target.id ? await db.blockDiagram.findFirst({ where: { id: target.id, userId: space }, select: { source: true } }) : null;
  const model = row ? parseDiagram(row.source).model : null;
  const rows = await pageElements(db, pageId);
  const elements = rows.map((item) => item.element);
  const strokes = strokesOf(elements);
  const groups = strokeGroups(handwritingStrokes(elements), authorOf(rows));
  const read = await readings(db, space, documentId, pageId, groups, rows, options);
  const label = (id: string) => model?.nodes[id]?.label || model?.groups[id]?.label || model?.texts[id]?.text || id;
  const inkByNode = new Map<string, string[]>();
  const free: string[] = [];
  for (const group of groups) {
    const [kind, id] = group.anchor.split(/:(.*)/s) as [string, string | undefined];
    if (kind === "node" && id) inkByNode.set(id, [...(inkByNode.get(id) ?? []), handwritingLine(group, read.get(group.key), "handwritten in this block")]);
    else free.push(handwritingLine(group, read.get(group.key), "drawn on the canvas"));
  }
  const out: string[] = [header(target, strokes, 0, groups.length), ""];
  if (model) {
    const nodes = Object.entries(model.nodes);
    if (nodes.length) out.push("Blocks:");
    for (const [id, node] of nodes) {
      out.push(`- ${quoted(node.label || id)} (${id})`);
      for (const ink of inkByNode.get(id) ?? []) out.push(`  ${ink}`);
      inkByNode.delete(id);
    }
    const edges = Object.values(model.edges);
    if (edges.length) out.push("Lines:", ...edges.map((edge) => `- ${quoted(label(edge.from.node))} → ${quoted(label(edge.to.node))}${edge.label ? `: ${quoted(edge.label)}` : ""}`));
  }
  for (const [id, inks] of inkByNode) out.push(`In ${quoted(label(id))}:`, ...inks.map((ink) => `  ${ink}`));
  if (free.length) out.push("", ...free);
  const picture = options.picture ? await inkPicture(elements, { placement: "stored", ink: false }) : null;
  return { text: out.join("\n"), strokes: strokes.length, marks: 0, handwriting: tally(groups, read), pages: 1, picture };
}

/** A file: the ink on each of its pages (or one page), page by page. */
async function fileView(db: PrismaClient, space: string, target: Target, documentId: string, sourceChanged: boolean, options: ViewOptions): Promise<DrawingView> {
  const pages = (await documentPages(db, documentId)).filter((page) => page.elementCount > 0 && (options.page === undefined || page.sourcePageIndex === options.page - 1));
  const out: string[] = [];
  const total: Tally = { groups: 0, read: 0, notAllowed: 0, later: 0 };
  let strokesTotal = 0;
  let picture: InkPicture | null = null;
  for (const page of pages) {
    const rows = await pageElements(db, page.id);
    const elements = rows.map((row) => row.element);
    const strokes = strokesOf(elements);
    if (!strokes.length) continue;
    strokesTotal += strokes.length;
    const groups = strokeGroups(handwritingStrokes(elements), authorOf(rows));
    const read = await readings(db, space, documentId, page.id, groups, rows, options);
    addTally(total, tally(groups, read));
    const highlights = strokes.filter(isHighlighter).length;
    out.push("", `Page ${(page.sourcePageIndex ?? 0) + 1}: ${count(strokes.length, "ink stroke")}${highlights ? `, ${count(highlights, "highlighter stroke")}` : ""}.`);
    out.push(...groups.map((group) => `  ${handwritingLine(group, read.get(group.key), "written or drawn")}`));
    if (options.picture && !picture) picture = await inkPicture(elements, { placement: "stored", ink: false });
  }
  const scope = options.page !== undefined ? ` on page ${options.page}` : "";
  const head = `File ${quoted(target.title)}: ${count(strokesTotal, "ink stroke")}${scope}.${sourceChanged ? " The file changed after these marks were made, so they may not line up with its pages now." : ""}`;
  const text = [head, ...(out.length ? out : ["", "No ink here."]), "", "Highlighter strokes and marks over the file's own text are counted; the file's text itself is read with the file tools."].join("\n");
  return { text, strokes: strokesTotal, marks: 0, handwriting: total, pages: pages.length, picture };
}

type Labelled = DrawingElement & { text?: string; originalText?: string; containerId?: string | null; startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null; name?: string | null };

/** A whiteboard: its text, shapes with their labels, arrows as "A → B", and its handwriting. */
async function whiteboardView(db: PrismaClient, space: string, target: Target, documentId: string, pageId: string, options: ViewOptions): Promise<DrawingView> {
  const rows = await pageElements(db, pageId);
  const elements = rows.map((row) => row.element).filter((element) => !element.isDeleted) as Labelled[];
  const byId = new Map(elements.map((element) => [element.id, element]));
  const labelOf = new Map<string, string>();
  for (const element of elements) {
    if (element.type === "text" && element.containerId) labelOf.set(element.containerId, (element.originalText ?? element.text ?? "").trim());
  }
  const name = (id: string | undefined | null) => {
    if (!id) return "nothing";
    const element = byId.get(id);
    if (!element) return "something removed";
    const label = labelOf.get(id) ?? (element.type === "text" ? (element.originalText ?? element.text ?? "").trim() : element.type === "frame" ? (element.name ?? "") : "");
    return label ? quoted(label) : `a ${element.type}`;
  };
  const ordered = [...elements].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: string[] = [];
  for (const element of ordered) {
    if (element.type === "text" && !element.containerId) {
      const text = (element.originalText ?? element.text ?? "").trim();
      if (text) out.push(`Text: ${quoted(text)}`);
    } else if (element.type === "rectangle" || element.type === "ellipse" || element.type === "diamond") {
      out.push(`${element.type === "rectangle" ? "Box" : element.type === "ellipse" ? "Ellipse" : "Diamond"}${labelOf.has(element.id) ? `: ${quoted(labelOf.get(element.id)!)}` : " (no label)"}`);
    } else if (element.type === "arrow") {
      const label = labelOf.get(element.id);
      out.push(`Arrow: ${name(element.startBinding?.elementId)} → ${name(element.endBinding?.elementId)}${label ? ` (${quoted(label)})` : ""}`);
    } else if (element.type === "line") {
      out.push("Line");
    } else if (element.type === "frame") {
      out.push(`Frame: ${quoted(element.name ?? "Frame")}`);
    } else if (element.type === "image") {
      out.push("Picture");
    }
  }
  const strokes = strokesOf(elements);
  const groups = strokeGroups(handwritingStrokes(elements), authorOf(rows));
  const read = await readings(db, space, documentId, pageId, groups, rows, options);
  const head = `Whiteboard ${quoted(target.title || "Untitled")}: ${count(elements.length - strokes.length, "shape or text", "shapes and texts")}, ${count(strokes.length, "pen stroke")} in ${count(groups.length, "piece")} of handwriting or drawing.`;
  const text = [head, "", ...out, ...(groups.length ? ["", ...groups.map((group) => handwritingLine(group, read.get(group.key), "drawn"))] : [])].join("\n");
  const picture = options.picture ? await inkPicture(elements, { placement: "stored", ink: false }) : null;
  return { text, strokes: strokes.length, marks: 0, handwriting: tally(groups, read), pages: 1, picture };
}

/** The text view of a target's ink, or null when nothing is drawn there yet. */
export async function drawingView(db: PrismaClient, space: string, target: Target, options: ViewOptions): Promise<DrawingView | null> {
  const document = await documentOf(db, space, target);
  if (!document) return null;
  let view: DrawingView;
  if (target.kind === "file") {
    view = await fileView(db, space, target, document.id, Boolean(target.sha256 && document.sourceSha256 && target.sha256 !== document.sourceSha256), options);
  } else {
    const [page] = await documentPages(db, document.id);
    if (!page) return null;
    if (target.kind === "diagram") view = await diagramView(db, space, target, document.id, page.id, options);
    else if (target.kind === "whiteboard") view = await whiteboardView(db, space, target, document.id, page.id, options);
    else view = await textTargetView(db, space, target, document.id, page.id, options);
  }
  return view.text.length > VIEW_CHARS_MAX ? { ...view, text: `${view.text.slice(0, VIEW_CHARS_MAX)}\n[cut: the rest of this drawing is longer than one reading]` } : view;
}

