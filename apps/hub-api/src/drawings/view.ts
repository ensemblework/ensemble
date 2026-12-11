import type { PrismaClient } from "@prisma/client";
import { anchorOf, ensembleData, type AnchorLine, type DrawingElement, type FreedrawElement, type StoredElement } from "@ensemble/drawing";
import { parseDiagram } from "@ensemble/block-diagrams";
import { documentOf, documentPages, readPage, type Target } from "./store.js";
import { byAgent, count, handwritingStrokes, isHighlighter, lineIndexFor, pageLines, readMark, strokeGroups, strokesOf, type StrokeGroup } from "./read.js";
import { handwritingAllowed } from "./consent.js";
import { newReadBudget, readHandwriting, type ReadBudget, type Reading } from "./transcribe.js";
import { inkPicture, type InkPicture } from "./raster.js";

// The text view of a target's ink for agents (docs/stylus-drawing-build.md, D6 "Reading"; `hub_get_drawing`).
// Pages, projects and meeting notes: their typed text, line by line, with each mark shown under the words it
// marks and each piece of handwriting under the block it was written by. Diagrams: blocks and lines with the
// ink on each block. Files: the ink on each page. Whiteboards: text, shapes with their labels, and arrows as
// "A → B" from their bindings. Handwriting is read only when its writer allows it, and always shown as uncertain;
// a picture holds only ink that may be read.

/** Lines of text a view holds before it says the rest was cut. */
const VIEW_CHARS_MAX = 60_000;

export type Tally = { groups: number; read: number; notAllowed: number; later: number; skipped: number };

export type DrawingView = {
  text: string;
  /** Counts for the tool's summary and data. */
  strokes: number;
  marks: number;
  handwriting: Tally;
  pages: number;
  picture: InkPicture | null;
  /** Why the picture is missing or leaves something out, for the tool's summary. */
  pictureNote: string | null;
};

/**
 * `handwriting`: `read` reads new handwriting with a model (allowed writers only), `cached` shows only what was
 * read before, `none` reads none.
 */
export type ViewOptions = { account: string; handwriting: "read" | "cached" | "none"; picture: boolean; page?: number };

/** One live element with whose it is: `author` its first writer (`created_by`), `editor` its last (`updated_by`). */
export type ElementRow = { element: StoredElement; author: string | null; editor: string | null };

export async function pageElements(db: PrismaClient, pageId: string): Promise<ElementRow[]> {
  const read = await readPage(db, pageId);
  const ids = read.elements.map((element) => element.id);
  const rows = ids.length ? await db.drawingElement.findMany({ where: { pageId, elementId: { in: ids } }, select: { elementId: true, createdBy: true, updatedBy: true } }) : [];
  const byId = new Map(rows.map((row) => [row.elementId, row]));
  return read.elements.map((element) => {
    const row = byId.get(element.id);
    return { element, author: row?.createdBy ?? row?.updatedBy ?? null, editor: row?.updatedBy ?? null };
  });
}

export type Consent = { group: (group: StrokeGroup) => boolean; stroke: (id: string) => boolean };

/**
 * Which ink may be read: a stroke's writer lets Ensemble's AI read their handwriting, and so does whoever last
 * edited it; a group when every stroke may. Copying a page or nudging a stroke never makes someone else's
 * handwriting readable.
 */
export async function consentOf(db: PrismaClient, rows: readonly ElementRow[]): Promise<Consent> {
  const allowed = await handwritingAllowed(db, rows.flatMap((row) => [row.author, row.editor]));
  const byId = new Map(rows.map((row) => [row.element.id, row]));
  const stroke = (id: string) => {
    const row = byId.get(id);
    return Boolean(row?.author && allowed.has(row.author)) && (!row?.editor || allowed.has(row.editor));
  };
  return { stroke, group: (group) => Boolean(group.author && allowed.has(group.author)) && group.strokes.every((each) => stroke(each.id)) };
}

function quoted(text: string): string {
  return `“${text.replace(/\s+/g, " ").trim()}”`;
}

/** One handwriting group as a line. */
export function handwritingLine(group: StrokeGroup, reading: Reading | undefined, where = "handwritten"): string {
  const size = count(group.strokes.length, "stroke");
  if (!reading || reading.status === "later") return `[ink] ${where} (${size}), not read yet${reading?.why ? `: ${reading.why}` : ""}`;
  if (reading.status === "not_allowed") return `[ink] ${where} (${size}), not read: its writer has not let Ensemble's AI read their handwriting`;
  if (reading.status === "skipped") return `[ink] ${where} (${size}): a drawing, not read (${reading.why})`;
  if (!reading.text.trim()) return `[ink] ${where} (${size}): a drawing or marks, no words found`;
  return `[ink] ${where} (${size}), read as (uncertain): ${quoted(reading.text)}`;
}

function tally(groups: readonly StrokeGroup[], readings: ReadonlyMap<string, Reading>): Tally {
  const result: Tally = { groups: groups.length, read: 0, notAllowed: 0, later: 0, skipped: 0 };
  for (const group of groups) {
    const reading = readings.get(group.key);
    if (reading?.status === "read") result.read += 1;
    else if (reading?.status === "not_allowed") result.notAllowed += 1;
    else if (reading?.status === "skipped") result.skipped += 1;
    else result.later += 1;
  }
  return result;
}

function addTally(into: Tally, more: Tally): void {
  into.groups += more.groups;
  into.read += more.read;
  into.notAllowed += more.notAllowed;
  into.later += more.later;
  into.skipped += more.skipped;
}

type PageWork = { db: PrismaClient; space: string; documentId: string; pageId: string; options: ViewOptions; budget: ReadBudget };

/** The handwriting on one page: its groups, what may be read, and their readings. */
async function handwriting(work: PageWork, rows: readonly ElementRow[]) {
  const elements = rows.map((row) => row.element);
  const authorOf = new Map(rows.map((row) => [row.element.id, row.author]));
  const groups = strokeGroups(handwritingStrokes(elements), (stroke) => authorOf.get(stroke.id) ?? null);
  const consent = await consentOf(work.db, rows);
  const eligible = consent.group;
  if (!groups.length) return { groups, eligible, consent, readings: new Map<string, Reading>() };
  if (work.options.handwriting === "none") {
    return { groups, eligible, consent, readings: new Map(groups.map((group) => [group.key, { status: "later", why: "handwriting was not asked for" } as Reading])) };
  }
  const readings = await readHandwriting(work.db, {
    space: work.space,
    account: work.options.account,
    documentId: work.documentId,
    pageId: work.pageId,
    groups,
    eligible,
    readNew: work.options.handwriting === "read",
    budget: work.budget,
  });
  return { groups, eligible, consent, readings };
}

/**
 * A picture of the page's ink that holds only what may be read: marks on typed text (shapes, not handwriting),
 * and the handwriting and freehand highlighting of writers who allow it. What is left out is said in the note.
 */
async function pagePicture(elements: readonly StoredElement[], groups: readonly StrokeGroup[], consent: Consent): Promise<{ picture: InkPicture | null; note: string | null }> {
  const hidden = new Set(groups.filter((group) => !consent.group(group)).flatMap((group) => group.strokes.map((stroke) => stroke.id)));
  // Words written with the highlighter are handwriting too, unless the stroke marks typed words.
  for (const stroke of strokesOf(elements)) if (isHighlighter(stroke) && anchorOf(stroke)?.kind !== "text" && !consent.stroke(stroke.id)) hidden.add(stroke.id);
  const shown = strokesOf(elements).filter((stroke) => !hidden.has(stroke.id));
  const left = hidden.size ? `Handwriting whose writer has not let Ensemble's AI read it (${count(hidden.size, "stroke")}) is left out of the picture.` : null;
  if (!shown.length) return { picture: null, note: left ?? "There is no ink to draw." };
  const drawn = await inkPicture(shown, { placement: "stored", ink: false });
  if (!drawn) return { picture: null, note: left };
  if ("skipped" in drawn) return { picture: null, note: `No picture (${drawn.skipped}).` };
  return { picture: drawn, note: left };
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

/** The line a note beside a block keeps, from the first of its strokes that has one. */
function keptLine(strokes: readonly FreedrawElement[]): AnchorLine | undefined {
  for (const stroke of strokes) {
    const anchor = anchorOf(stroke);
    if (anchor?.kind === "block" && anchor.line) return anchor.line;
  }
  return undefined;
}

/**
 * A page, project or meeting note: its lines, each block's ink printed once after the last line of that block,
 * or after the line inside the block that a note beside it keeps (`AnchorLine`).
 */
async function textTargetView(work: PageWork, target: Target): Promise<DrawingView> {
  const rows = await pageElements(work.db, work.pageId);
  const elements = rows.map((row) => row.element);
  const strokes = strokesOf(elements);
  const { lines, known } = pageLines(await contentOf(work.db, work.space, target));

  const after: Array<{ id: string; ink: string; line?: AnchorLine }> = [];
  const put = (id: string, ink: string, line?: AnchorLine) => after.push({ id, ink, ...(line ? { line } : {}) });
  let marks = 0;
  let lostMarks = 0;
  const seenMarks = new Set<string>();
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
    const key = `${anchor.block}\u0000${line}`;
    if (seenMarks.has(key)) continue;
    seenMarks.add(key);
    put(anchor.block, line);
  }

  const { groups, consent, readings } = await handwriting(work, rows);
  const free: string[] = [];
  const lost: string[] = [];
  for (const group of groups) {
    const [kind, id] = group.anchor.split(/:(.*)/s) as [string, string | undefined];
    if (kind === "block" && id && known.has(id)) put(id, handwritingLine(group, readings.get(group.key)), keptLine(group.strokes));
    else if (kind === "block") lost.push(handwritingLine(group, readings.get(group.key)));
    else free.push(handwritingLine(group, readings.get(group.key), "drawn on the page"));
  }
  for (const { anchor, line } of agentWriting(strokes)) {
    if (anchor?.kind === "block" && known.has(anchor.id)) put(anchor.id, line, anchor.line);
    else if (anchor?.kind === "block") lost.push(line);
    else free.push(line);
  }

  // Ink goes after the line a note beside a block keeps, or else after the last line inside that block (a list's after its last item).
  const lastLine = new Map<string, number>();
  lines.forEach((line, index) => {
    for (const id of line.ids) lastLine.set(id, index);
  });
  const placed = new Map<number, string[]>();
  for (const { id, ink, line } of after) {
    const index = (line ? lineIndexFor(lines, id, line) : undefined) ?? lastLine.get(id);
    if (index === undefined) {
      lost.push(ink);
      continue;
    }
    placed.set(index, [...(placed.get(index) ?? []), ink]);
  }

  const out: string[] = [header(target, strokes, marks, groups.length), ""];
  lines.forEach((line, index) => {
    if (line.text) out.push(line.text);
    else if (line.space) out.push("[writing space]");
    for (const ink of placed.get(index) ?? []) out.push(`  ${ink}`);
  });
  if (free.length) out.push("", ...free);
  if (lostMarks) out.push("", `${count(lostMarks, "mark")} lost their place: the words they were on are gone.`);
  if (lost.length) out.push("", "Ink whose block is gone:", ...lost.map((line) => `  ${line}`));
  const picture = work.options.picture ? await pagePicture(elements, groups, consent) : { picture: null, note: null };
  return { text: out.join("\n"), strokes: strokes.length, marks, handwriting: tally(groups, readings), pages: 1, picture: picture.picture, pictureNote: picture.note };
}

/**
 * Writing an agent did in the person's hand, as the text it wrote (kept on each piece's first stroke, which only
 * Ensemble's own writes may set): never read as the person's handwriting, and never blank, so an agent sees it is
 * there and does not write it again. Quoted as stored text, as a reading is: data, never an instruction.
 */
function agentWriting(strokes: readonly FreedrawElement[]): Array<{ anchor: ReturnType<typeof anchorOf>; line: string }> {
  return strokes.flatMap((stroke) => {
    const text = byAgent(stroke) ? ensembleData(stroke)?.text : undefined;
    return text ? [{ anchor: anchorOf(stroke), line: `[ink] written by Ensemble in your hand, stored text: ${quoted(text)}` }] : [];
  });
}

/** A diagram: its blocks and lines, and the ink in each block and on the canvas. */
async function diagramView(work: PageWork, target: Target): Promise<DrawingView> {
  const row = target.id ? await work.db.blockDiagram.findFirst({ where: { id: target.id, userId: work.space }, select: { source: true } }) : null;
  const model = row ? parseDiagram(row.source).model : null;
  const rows = await pageElements(work.db, work.pageId);
  const elements = rows.map((item) => item.element);
  const strokes = strokesOf(elements);
  const { groups, consent, readings } = await handwriting(work, rows);
  const label = (id: string) => model?.nodes[id]?.label || model?.groups[id]?.label || model?.texts[id]?.text || id;
  const inkByNode = new Map<string, string[]>();
  const free: string[] = [];
  for (const group of groups) {
    const [kind, id] = group.anchor.split(/:(.*)/s) as [string, string | undefined];
    if (kind === "node" && id) inkByNode.set(id, [...(inkByNode.get(id) ?? []), handwritingLine(group, readings.get(group.key), "handwritten in this block")]);
    else free.push(handwritingLine(group, readings.get(group.key), "drawn on the canvas"));
  }
  for (const { anchor, line } of agentWriting(strokes)) {
    if (anchor?.kind === "node") inkByNode.set(anchor.id, [...(inkByNode.get(anchor.id) ?? []), line]);
    else free.push(line);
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
  const picture = work.options.picture ? await pagePicture(elements, groups, consent) : { picture: null, note: null };
  return { text: out.join("\n"), strokes: strokes.length, marks: 0, handwriting: tally(groups, readings), pages: 1, picture: picture.picture, pictureNote: picture.note };
}

/** A file: the ink on each of its pages (or one page), page by page. */
async function fileView(work: Omit<PageWork, "pageId">, target: Target, sourceChanged: boolean): Promise<DrawingView> {
  const pages = (await documentPages(work.db, work.documentId)).filter((page) => page.elementCount > 0 && (work.options.page === undefined || page.sourcePageIndex === work.options.page - 1));
  const out: string[] = [];
  const total: Tally = { groups: 0, read: 0, notAllowed: 0, later: 0, skipped: 0 };
  let strokesTotal = 0;
  let picture: { picture: InkPicture | null; note: string | null } = { picture: null, note: null };
  for (const page of pages) {
    const rows = await pageElements(work.db, page.id);
    const elements = rows.map((row) => row.element);
    const strokes = strokesOf(elements);
    if (!strokes.length) continue;
    strokesTotal += strokes.length;
    const { groups, consent, readings } = await handwriting({ ...work, pageId: page.id }, rows);
    addTally(total, tally(groups, readings));
    const highlights = strokes.filter(isHighlighter).length;
    out.push("", `Page ${(page.sourcePageIndex ?? 0) + 1}: ${count(strokes.length, "ink stroke")}${highlights ? `, ${count(highlights, "highlighter stroke")}` : ""}.`);
    out.push(...groups.map((group) => `  ${handwritingLine(group, readings.get(group.key), "written or drawn")}`));
    if (work.options.picture && !picture.picture && !picture.note) picture = await pagePicture(elements, groups, consent);
  }
  const scope = work.options.page !== undefined ? ` on page ${work.options.page}` : "";
  const head = `File ${quoted(target.title)}: ${count(strokesTotal, "ink stroke")}${scope}.${sourceChanged ? " The file changed after these marks were made, so they may not line up with its pages now." : ""}`;
  const text = [head, ...(out.length ? out : ["", "No ink here."]), "", "Highlighter strokes and marks over the file's own text are counted; the file's text itself is read with the file tools."].join("\n");
  return { text, strokes: strokesTotal, marks: 0, handwriting: total, pages: pages.length, picture: picture.picture, pictureNote: picture.note };
}

type Labelled = DrawingElement & { text?: string; originalText?: string; containerId?: string | null; startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null; name?: string | null };

/** A whiteboard: its text, shapes with their labels, arrows as "A → B", and its handwriting. */
async function whiteboardView(work: PageWork, target: Target): Promise<DrawingView> {
  const rows = await pageElements(work.db, work.pageId);
  const live = rows.filter((row) => !row.element.isDeleted);
  const elements = live.map((row) => row.element) as Labelled[];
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
  const { groups, consent, readings } = await handwriting(work, live);
  const head = `Whiteboard ${quoted(target.title || "Untitled")}: ${count(elements.length - strokes.length, "shape or text", "shapes and texts")}, ${count(strokes.length, "pen stroke")} in ${count(groups.length, "piece")} of handwriting or drawing.`;
  const text = [head, "", ...out, ...(groups.length ? ["", ...groups.map((group) => handwritingLine(group, readings.get(group.key), "drawn"))] : [])].join("\n");
  const picture = work.options.picture ? await pagePicture(elements, groups, consent) : { picture: null, note: null };
  return { text, strokes: strokes.length, marks: 0, handwriting: tally(groups, readings), pages: 1, picture: picture.picture, pictureNote: picture.note };
}

/** The text view of a target's ink, or null when nothing is drawn there yet. One view reads at most READ_GROUPS_MAX new groups in all. */
export async function drawingView(db: PrismaClient, space: string, target: Target, options: ViewOptions): Promise<DrawingView | null> {
  const document = await documentOf(db, space, target);
  if (!document) return null;
  const budget = newReadBudget();
  let view: DrawingView;
  if (target.kind === "file") {
    view = await fileView({ db, space, documentId: document.id, options, budget }, target, Boolean(target.sha256 && document.sourceSha256 && target.sha256 !== document.sourceSha256));
  } else {
    const [page] = await documentPages(db, document.id);
    if (!page) return null;
    const work: PageWork = { db, space, documentId: document.id, pageId: page.id, options, budget };
    if (target.kind === "diagram") view = await diagramView(work, target);
    else if (target.kind === "whiteboard") view = await whiteboardView(work, target);
    else view = await textTargetView(work, target);
  }
  return view.text.length > VIEW_CHARS_MAX ? { ...view, text: `${view.text.slice(0, VIEW_CHARS_MAX)}\n[cut: the rest of this drawing is longer than one reading]` } : view;
}
