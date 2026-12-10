import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  INK_SPEC_ITEMS_MAX,
  pageLimit,
  renderInkSpec,
  validateInkSpec,
  validateStyleProfile,
  type InkSpec,
  type InkSpecRender,
  type StyleProfile,
} from "@ensemble/drawing";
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
// person's glyphs are written as typed paragraphs instead.

const NOT_FOUND = "That page is not in this space, or it is not something you can open.";

const input = z.object({
  route: z.enum(["page", "task"]).describe("page: a page by its id; task: a task's page by the task's id"),
  id: z.string().min(1).max(200),
  items: z
    .array(z.unknown())
    .min(1)
    .max(INK_SPEC_ITEMS_MAX)
    .describe(
      'The ink spec\'s items, never point lists: { "kind": "write", "text", "size"?: "body"|"heading"|"small", "at": { "after": blockId } } writes text in the person\'s hand in a new writing space after that block; { "kind": "mark", "type": "circle"|"underline"|"highlight"|"strike"|"box", "target": { "block": blockId, "quote": "words in that block" } } marks words. Block ids are the page\'s (hub_get_drawing, hub_get_page).',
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
async function profileOf(ctx: ToolContext, db: ToolContext["prisma"] | NonNullable<ToolContext["tx"]>): Promise<StyleProfile> {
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

function specOf(content: unknown, items: unknown[]): InkSpec {
  const checked = validateInkSpec({ items }, { kind: "page", ids: new Set(blockIdsOf(content as PageDocument)) });
  if (!checked.ok) throw new Error(`The ink spec was refused: ${checked.reason}`);
  return checked.spec;
}

/** The text of a page's block by any id it holds, for a mark's offsets and context. */
function blockText(content: unknown): (blockId: string) => string | undefined {
  const byId = new Map<string, string>();
  for (const line of pageLines(content).lines) for (const id of [line.id, ...line.ids]) if (id && !byId.has(id)) byId.set(id, line.text);
  return (blockId) => byId.get(blockId);
}

/** The render on the page as it is now: room left on the drawing page, and new ink above what is there. */
async function render(db: NonNullable<ToolContext["tx"]> | ToolContext["prisma"], pageId: string, content: unknown, spec: InkSpec, profile: StyleProfile, value: Input): Promise<InkSpecRender> {
  const page = await db.drawingPage.findUniqueOrThrow({ where: { id: pageId }, select: { elementCount: true } });
  const [top] = await db.$queryRaw<Array<{ top: string | null }>>`SELECT MAX(z_index COLLATE "C") AS top FROM drawing_elements WHERE page_id = ${pageId}`;
  return renderInkSpec(spec, profile, {
    seed: value.seed ?? 1,
    change: value.change ?? "write.preview",
    after: top?.top ?? null,
    room: pageLimit("page") - page.elementCount,
    layout: { blockText: blockText(content) },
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
function describe(spec: InkSpec, out: InkSpecRender, title: string): string {
  const typed = new Map(out.typed.map((item) => [item.item, item.reason]));
  const skipped = new Map(out.skipped.map((item) => [item.item, item.reason]));
  const lines = spec.items.map((item, index) => {
    if (item.kind === "write") return typed.has(index) ? `Type ${quoted(item.text)} (${typed.get(index)})` : `Write ${quoted(item.text)} in your hand`;
    if (item.kind === "mark") return skipped.has(index) ? `Skip ${item.type} on ${quoted(item.target.quote)} (${skipped.get(index)})` : `${item.type[0]!.toUpperCase()}${item.type.slice(1)} ${quoted(item.target.quote)}`;
    return `Skip an edge (pages have none)`;
  });
  return `On “${title}”: ${lines.join("; ")}. ${out.elements.length} stroke${out.elements.length === 1 ? "" : "s"}${out.spaces.length ? ` in ${out.spaces.length} new writing space${out.spaces.length === 1 ? "" : "s"}` : ""}.`;
}

export const writeLikeMeTool = defineTool({
  name: "hub_write_like_me",
  area: "projects",
  description:
    "Write on a page in the person's own handwriting, from their style profile (Settings › Handwriting): text in new writing spaces after blocks, and marks (circle, underline, highlight, strike, box) on words. Always waits for the person to confirm, with a preview. Words the person has not taught are typed instead. One Undo removes it all. Only with the person's consent and a taught hand.",
  input,
  isWrite: true,
  risk: "medium",
  undoable: true,
  alwaysHold: true,
  async prepare(ctx, value) {
    const target = await targetOf(ctx, ctx.prisma, value);
    await profileOf(ctx, ctx.prisma);
    const page = await ctx.prisma.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
    specOf(page.content, value.items);
    // The drawing page exists before Apply, whose transaction cannot open another.
    await documentForTarget(ctx.prisma, { space: ctx.userId, account: accountOf(ctx), target });
    return { ...value, seed: value.seed ?? randomInt(2 ** 31), change: value.change ?? `write.${randomUUID()}` };
  },
  async preview(ctx, value) {
    const target = await targetOf(ctx, ctx.prisma, value);
    const profile = await profileOf(ctx, ctx.prisma);
    const page = await ctx.prisma.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
    const spec = specOf(page.content, value.items);
    const document = await documentOf(ctx.prisma, ctx.userId, target);
    const pages = document ? await documentPages(ctx.prisma, document.id) : [];
    if (!pages[0]) throw new DrawingError(409, "This page has no drawing yet.", "no_page");
    return describe(spec, await render(ctx.prisma, pages[0].id, page.content, spec, profile, value), target.title);
  },
  async run(ctx, value) {
    const account = accountOf(ctx);
    const done = await inTransaction(ctx, async (tx) => {
      const target = await targetOf(ctx, tx, value);
      const profile = await profileOf(ctx, tx);
      const document = await documentOf(tx, ctx.userId, target);
      const pages = document ? await documentPages(tx, document.id) : [];
      if (!document || !pages[0]) throw new DrawingError(409, "This page has no drawing yet.", "no_page");
      const pageId = pages[0].id;
      // Under the page's lock (taken before the drawing page's, as every page write does): the spaces are made from
      // the page as it is now and the ink is drawn for them. writePageContent records the edit's undo and judges ink.
      await tx.$queryRaw`SELECT id FROM task_pages WHERE id = ${target.id!} FOR UPDATE`;
      const stored = await tx.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
      const spec = specOf(stored.content, value.items);
      const drawn = await render(tx, pageId, stored.content, spec, profile, value);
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
      return { saved, drawn, after: written.after };
    });
    const after = async (db: ToolContext["prisma"]) => {
      await done.after(db);
      sseHub.publish(ctx.userId, { event: "page", data: { id: done.saved.id, taskId: done.saved.taskId, action: "save", revision: done.saved.revision } });
    };
    // Apply runs `after` once its transaction commits; written on its own, the transaction has already committed.
    if (!ctx.tx) await after(ctx.prisma);
    const typed = done.drawn.typed.length;
    return toolOk(
      `Wrote ${done.drawn.elements.length} stroke${done.drawn.elements.length === 1 ? "" : "s"} in the person's hand on “${done.saved.title}”${typed ? `; ${typed} item${typed === 1 ? "" : "s"} typed instead` : ""}.`,
      { pageId: done.saved.id, strokes: done.drawn.elements.length, spaces: done.drawn.spaces.length, typed: done.drawn.typed.map((item) => ({ text: item.text, reason: item.reason })), skipped: done.drawn.skipped },
      { invalidate: ["pages", "task-page"], ...(ctx.tx ? { after } : {}) },
    );
  },
});
