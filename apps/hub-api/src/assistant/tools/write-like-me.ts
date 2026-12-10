import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  INK_SPEC_ITEMS_MAX,
  pageLimit,
  renderInkSpec,
  validateInkSpec,
  validateStyleProfile,
  type InkSpec,
  type InkSpecLayout,
  type InkSpecRender,
  type StyleProfile,
} from "@ensemble/drawing";
import { allIds, diagramModelSchema, nodeSize, parseDiagram, type DiagramModel } from "@ensemble/block-diagrams";
import type { PageDocument, PageNode } from "@ensemble/shared-types";
import { blockIdsOf, insertWritingSpaces } from "@ensemble/shared-types/page-blocks";
import { pageLines } from "../../drawings/read.js";
import { DrawingError, documentForTarget, documentOf, documentPages, findTarget, writeElementsTx, type Target } from "../../drawings/store.js";
import { recordInkUndo } from "../../lib/undo.js";
import { sseHub } from "../../lib/sse.js";
import { writePageContent } from "../../pages/store.js";
import { defineTool, inTransaction, toolOk, type ToolContext } from "../types.js";
import { accountOf, mayOpen } from "./drawing-access.js";

// "Write this like me" on a page (docs/stylus-drawing-build.md D6, "Writing like the person"): the agent sends an ink
// spec, never points; the person's style profile draws it (`renderInkSpec`). Held for the person's confirmation
// whatever their write setting, with a preview of what will be written; on Apply the writing spaces (a page edit)
// and the ink are one change in one transaction and one undo entry, so one Undo takes both away. Words without the
// person's glyphs are written as typed paragraphs instead. On a diagram the writing hangs under its block as
// node-anchored ink (it moves and scales with the block), and edges come back as block-diagram lines for
// hub_edit_diagram: the ink is the change.

const NOT_FOUND = "That is not in this space, or it is not something you can open.";

const input = z.object({
  route: z.enum(["page", "task", "diagram"]).describe("page: a page by its id; task: a task's page by the task's id; diagram: a block diagram by its id"),
  id: z.string().min(1).max(200),
  items: z
    .array(z.unknown())
    .min(1)
    .max(INK_SPEC_ITEMS_MAX)
    .describe(
      'The ink spec\'s items, never point lists. On a page: { "kind": "write", "text", "size"?: "body"|"heading"|"small", "at": { "after": blockId } } writes text in the person\'s hand in a new writing space after that block; { "kind": "mark", "type": "circle"|"underline"|"highlight"|"strike"|"box", "target": { "block": blockId, "quote": "words in that block" } } marks words. On a diagram: { "kind": "write", "text", "at": { "node": nodeId } } writes a note under that block; { "kind": "edge", "from": nodeId, "to": nodeId } comes back as a line for hub_edit_diagram. Ids are the page\'s blocks (hub_get_page) or the diagram\'s nodes (hub_get_diagram).',
    ),
  /** Set when the call is prepared, so the preview and Apply draw the same strokes. */
  seed: z.number().int().optional(),
  change: z.string().regex(/^write\.[A-Za-z0-9-]{8,64}$/).optional(),
});
type Input = z.infer<typeof input>;

async function targetOf(ctx: ToolContext, db: ToolContext["prisma"] | NonNullable<ToolContext["tx"]>, value: Input): Promise<Target> {
  const target = await findTarget(db, ctx.userId, value.route, value.id, ctx.modules ?? null);
  if (!target?.id || !mayOpen(value.route, value.id, target)) throw Object.assign(new Error(NOT_FOUND), { statusCode: 404 });
  return target;
}

/** The person's handwriting, with their consent: refused without either, with what to do. */
export async function profileOf(ctx: ToolContext, db: ToolContext["prisma"] | NonNullable<ToolContext["tx"]>): Promise<StyleProfile> {
  const account = accountOf(ctx);
  const user = await db.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true } });
  if (!user?.handwritingAiAt) {
    throw new Error("The person has not let Ensemble's AI read and learn their handwriting (Settings › Account), so nothing can be written in their hand.");
  }
  const row = await db.drawingStyleProfile.findUnique({ where: { userId: account }, select: { profile: true } });
  const checked = row ? validateStyleProfile(row.profile) : null;
  if (!checked?.ok) throw new Error("The person has not taught Ensemble their handwriting yet (Settings › Handwriting), so nothing can be written in their hand.");
  return checked.profile;
}

/** What the ink goes on: a page's body, or a diagram's model. */
type Surface = { kind: "page"; content: unknown } | { kind: "diagram"; model: DiagramModel };

function diagramOf(row: { source: string; document: unknown }): DiagramModel {
  const stored = diagramModelSchema.safeParse(row.document);
  return stored.success ? stored.data : parseDiagram(row.source).model;
}

async function surfaceOf(db: ToolContext["prisma"] | NonNullable<ToolContext["tx"]>, ctx: ToolContext, target: Target): Promise<Surface> {
  if (target.kind === "diagram") {
    const row = await db.blockDiagram.findFirst({ where: { id: target.id!, userId: ctx.userId, deletedAt: null }, select: { source: true, document: true } });
    if (!row) throw Object.assign(new Error(NOT_FOUND), { statusCode: 404 });
    return { kind: "diagram", model: diagramOf(row) };
  }
  const page = await db.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
  return { kind: "page", content: page.content };
}

function specOf(surface: Surface, items: unknown[]): InkSpec {
  const ids = surface.kind === "page" ? blockIdsOf(surface.content as PageDocument) : allIds(surface.model);
  const checked = validateInkSpec({ items }, { kind: surface.kind, ids: new Set(ids) });
  if (!checked.ok) throw new Error(`The ink spec was refused: ${checked.reason}`);
  return checked.spec;
}

/** A diagram block's box as the editor draws it: its saved size, or its shape's size for its label. */
function nodeBox(model: DiagramModel): (id: string) => { w: number; h: number } | undefined {
  return (id) => {
    const saved = model.layout[id];
    if (saved && saved.w > 0 && saved.h > 0) return { w: saved.w, h: saved.h };
    const node = model.nodes[id];
    return node ? nodeSize(node.shape, node.label, node.font) : undefined;
  };
}

function layoutOf(surface: Surface): InkSpecLayout {
  return surface.kind === "page" ? { blockText: blockText(surface.content) } : { nodes: nodeBox(surface.model) };
}

/** A diagram block's label, for the preview. */
const labelOf = (surface: Surface, id: string) => (surface.kind === "diagram" ? (surface.model.nodes[id]?.label ?? id) : id);

/** The text of a page's block by any id it holds, for a mark's offsets and context. */
function blockText(content: unknown): (blockId: string) => string | undefined {
  const byId = new Map<string, string>();
  for (const line of pageLines(content).lines) for (const id of [line.id, ...line.ids]) if (id && !byId.has(id)) byId.set(id, line.text);
  return (blockId) => byId.get(blockId);
}

/** The render on the page as it is now: room left on the drawing page, and new ink above what is there. */
async function render(db: NonNullable<ToolContext["tx"]> | ToolContext["prisma"], pageId: string, surface: Surface, spec: InkSpec, profile: StyleProfile, value: Input): Promise<InkSpecRender> {
  const page = await db.drawingPage.findUniqueOrThrow({ where: { id: pageId }, select: { elementCount: true } });
  const [top] = await db.$queryRaw<Array<{ top: string | null }>>`SELECT MAX(z_index COLLATE "C") AS top FROM drawing_elements WHERE page_id = ${pageId}`;
  return renderInkSpec(spec, profile, {
    seed: value.seed ?? 1,
    change: value.change ?? "write.preview",
    after: top?.top ?? null,
    room: pageLimit(surface.kind) - page.elementCount,
    layout: layoutOf(surface),
  });
}

/** Paragraphs of typed text after their blocks: what the person's glyphs could not write. */
function withTyped(doc: PageDocument, typed: InkSpecRender["typed"]): PageDocument {
  const top = [...(doc.content ?? [])];
  const added = top.map(() => [] as PageNode[]);
  for (const item of typed) {
    if (!("after" in item.at)) continue;
    const after = item.at.after;
    const index = top.findIndex((node) => blockIdsOf({ type: "doc", content: [node] } as PageDocument).includes(after));
    if (index < 0) continue;
    for (const line of item.text.split("\n")) {
      added[index]!.push(line.trim() ? { type: item.size === "heading" ? "heading" : "paragraph", ...(item.size === "heading" ? { attrs: { level: 3 } } : {}), content: [{ type: "text", text: line }] } : { type: "paragraph" });
    }
  }
  return { ...doc, content: top.flatMap((node, index) => [node, ...added[index]!]) };
}

const quoted = (text: string) => `“${text.replace(/\s+/g, " ").trim().slice(0, 80)}${text.length > 80 ? "…" : ""}”`;

/** What the person confirms: what is written in their hand, what is marked, and what is typed instead. */
/** A diagram edge as a block-diagram line, for hub_edit_diagram. */
const edgeLine = (edge: InkSpecRender["edges"][number]) => `edge ${edge.from} > ${edge.to}`;

/** What the person confirms: what is written in their hand, what is marked, what is typed instead, and edges to add. */
function describe(surface: Surface, spec: InkSpec, out: InkSpecRender, title: string): string {
  const typed = new Map(out.typed.map((item) => [item.item, item.reason]));
  const skipped = new Map(out.skipped.map((item) => [item.item, item.reason]));
  const lines = spec.items.map((item, index) => {
    if (item.kind === "write") {
      const where = "node" in item.at ? ` under “${labelOf(surface, item.at.node)}”` : "";
      return typed.has(index) ? `Type ${quoted(item.text)}${where} (${typed.get(index)})` : `Write ${quoted(item.text)} in your hand${where}`;
    }
    if (item.kind === "mark") return skipped.has(index) ? `Skip ${item.type} on ${quoted(item.target.quote)} (${skipped.get(index)})` : `${item.type[0]!.toUpperCase()}${item.type.slice(1)} ${quoted(item.target.quote)}`;
    return `Add an edge from “${labelOf(surface, item.from)}” to “${labelOf(surface, item.to)}” (with hub_edit_diagram)`;
  });
  return `On “${title}”: ${lines.join("; ")}. ${out.elements.length} stroke${out.elements.length === 1 ? "" : "s"}${out.spaces.length ? ` in ${out.spaces.length} new writing space${out.spaces.length === 1 ? "" : "s"}` : ""}.`;
}

export const writeLikeMeTool = defineTool({
  name: "hub_write_like_me",
  area: "projects",
  description:
    "Write in the person's own handwriting, from their style profile (Settings › Handwriting), only when they ask for it: on a page, text in new writing spaces after blocks and marks (circle, underline, highlight, strike, box) on words; on a diagram, notes under blocks, with edges returned as lines for hub_edit_diagram. Always waits for the person to confirm, with a preview. Words the person has not taught are typed instead (on a diagram, returned to add as typed labels). One Undo removes it all. Only with the person's consent and a taught hand.",
  input,
  isWrite: true,
  risk: "medium",
  undoable: true,
  alwaysHold: true,
  async prepare(ctx, value) {
    const target = await targetOf(ctx, ctx.prisma, value);
    await profileOf(ctx, ctx.prisma);
    specOf(await surfaceOf(ctx.prisma, ctx, target), value.items);
    // The drawing page exists before Apply, whose transaction cannot open another.
    await documentForTarget(ctx.prisma, { space: ctx.userId, account: accountOf(ctx), target });
    return { ...value, seed: value.seed ?? randomInt(2 ** 31), change: value.change ?? `write.${randomUUID()}` };
  },
  async preview(ctx, value) {
    const target = await targetOf(ctx, ctx.prisma, value);
    const profile = await profileOf(ctx, ctx.prisma);
    const surface = await surfaceOf(ctx.prisma, ctx, target);
    const spec = specOf(surface, value.items);
    const document = await documentOf(ctx.prisma, ctx.userId, target);
    const pages = document ? await documentPages(ctx.prisma, document.id) : [];
    if (!pages[0]) throw new DrawingError(409, "This has no drawing yet.", "no_page");
    return describe(surface, spec, await render(ctx.prisma, pages[0].id, surface, spec, profile, value), target.title);
  },
  async run(ctx, value) {
    const account = accountOf(ctx);
    const done = await inTransaction(ctx, async (tx) => {
      const target = await targetOf(ctx, tx, value);
      const profile = await profileOf(ctx, tx);
      const document = await documentOf(tx, ctx.userId, target);
      const pages = document ? await documentPages(tx, document.id) : [];
      if (!document || !pages[0]) throw new DrawingError(409, "This has no drawing yet.", "no_page");
      const pageId = pages[0].id;
      if (target.kind === "diagram") {
        // Ink only: notes under blocks, drawn for the diagram as it is now. Edges and typed labels come back to add.
        const surface = await surfaceOf(tx, ctx, target);
        const spec = specOf(surface, value.items);
        const drawn = await render(tx, pageId, surface, spec, profile, value);
        const written = await writeElementsTx(tx, { space: ctx.userId, account, pageId, documentId: document.id, targetKind: target.kind, elements: drawn.elements });
        await recordInkUndo(tx, { userId: ctx.userId, label: `Wrote in your hand on “${target.title}”`, actor: "agent", subject: "diagram", pageId, change: value.change ?? "write.direct", written: written.result });
        return { saved: null, title: target.title, diagramId: target.id!, drawn, after: written.after };
      }
      // Under the page's lock (taken before the drawing page's, as every page write does): the spaces are made from
      // the page as it is now and the ink is drawn for them. writePageContent records the edit's undo and judges ink.
      await tx.$queryRaw`SELECT id FROM task_pages WHERE id = ${target.id!} FOR UPDATE`;
      const stored: Surface = { kind: "page", content: (await tx.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } })).content };
      const spec = specOf(stored, value.items);
      const drawn = await render(tx, pageId, stored, spec, profile, value);
      const saved = await writePageContent(
        tx,
        ctx.userId,
        { pageId: target.id! },
        (current) => {
          const spaced = insertWritingSpaces(current.content as PageDocument, drawn.spaces);
          if (!spaced) throw new Error("The page changed while it was written on. Ask again.");
          return { content: withTyped(spaced, drawn.typed) };
        },
        "agent",
      );
      const written = await writeElementsTx(tx, { space: ctx.userId, account, pageId, documentId: document.id, targetKind: target.kind, elements: drawn.elements });
      await recordInkUndo(tx, { userId: ctx.userId, label: `Wrote in your hand on “${saved.title}”`, actor: "agent", subject: "page", pageId, change: value.change ?? "write.direct", written: written.result });
      return { saved, title: saved.title, diagramId: null, drawn, after: written.after };
    });
    const after = async (db: ToolContext["prisma"]) => {
      await done.after(db);
      if (done.saved) sseHub.publish(ctx.userId, { event: "page", data: { id: done.saved.id, taskId: done.saved.taskId, action: "save", revision: done.saved.revision } });
    };
    // Apply runs `after` once its transaction commits; written on its own, the transaction has already committed.
    if (!ctx.tx) await after(ctx.prisma);
    const { drawn } = done;
    const typed = drawn.typed.length;
    const edges = drawn.edges.map(edgeLine);
    const rest = done.diagramId
      ? `${typed ? ` ${typed} item${typed === 1 ? "" : "s"} could not be handwritten: add ${typed === 1 ? "it" : "them"} as typed labels with hub_edit_diagram.` : ""}${edges.length ? ` Add these edges with hub_edit_diagram: ${edges.join("; ")}.` : ""}`
      : typed ? `; ${typed} item${typed === 1 ? "" : "s"} typed instead.` : ".";
    return toolOk(
      `Wrote ${drawn.elements.length} stroke${drawn.elements.length === 1 ? "" : "s"} in the person's hand on “${done.title}”${done.diagramId ? "." : ""}${rest}`,
      {
        ...(done.saved ? { pageId: done.saved.id } : { diagramId: done.diagramId }),
        strokes: drawn.elements.length,
        spaces: drawn.spaces.length,
        typed: drawn.typed.map((item) => ({ text: item.text, reason: item.reason, ...("node" in item.at ? { node: item.at.node } : {}) })),
        skipped: drawn.skipped,
        ...(edges.length ? { edges } : {}),
      },
      { invalidate: done.saved ? ["pages", "task-page"] : ["diagrams"], ...(ctx.tx ? { after } : {}) },
    );
  },
});
