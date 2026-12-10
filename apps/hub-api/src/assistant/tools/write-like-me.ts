import { createHash, randomInt, randomUUID } from "node:crypto";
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
import { BLOCK_ID_ATTR, SPACE_ATTR, blockIdsOf, isBlockId, spaceHeight } from "@ensemble/shared-types/page-blocks";
import { pageLines } from "../../drawings/read.js";
import { INK_PAGE_BYTES, INK_SPACE_BYTES, documentForTargetTx, documentOf, documentPages, findTarget, spaceInkBytes, writeElementsTx, type Target } from "../../drawings/store.js";
import { takeHourly } from "../../drawings/transcribe.js";
import { recordInkUndo, relabelUndoSince, undoLabelsMark } from "../../lib/undo.js";
import { sseHub } from "../../lib/sse.js";
import { writePageContent } from "../../pages/store.js";
import { defineTool, toolOk, type ToolContext } from "../types.js";
import { accountOf, mayOpen } from "./drawing-access.js";
import { MAX_MARKDOWN } from "./pages.js";

// "Write this like me" on a page (docs/stylus-drawing-build.md D6, "Writing like the person"): the agent sends an ink
// spec, never points; the person's style profile draws it (`renderInkSpec`). Only when the person asks for their
// own handwriting. Held for their confirmation whatever their write setting, with a preview of what will be
// written, and applied only as that proposal (`asProposed`: the prepared input, never one a client sends). On Apply
// the writing spaces and typed paragraphs (a page edit) and the ink are one change in Apply's transaction and one
// undo entry, so one Undo takes both away. Words without the person's glyphs are typed instead.

const NOT_FOUND = "That page is not in this space, or it is not something you can open.";
/** Proposals one account may have drawn in its hand an hour: each renders on the API's own thread. */
export const WRITES_PER_HOUR = 60;
/** Typed lines one item may become, and typed characters one change may add (as much as hub_edit_page takes). */
export const TYPED_LINES_MAX = 40;
export const TYPED_CHARS_MAX = MAX_MARKDOWN;
const PREPARED = "Set by Ensemble when it prepares the call; leave out.";

/** A refusal the person reads as it is (at Apply too, where an unmarked error would be "Something went wrong"). */
const refusal = (message: string, statusCode = 409) => Object.assign(new Error(message), { statusCode });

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
  // Set by prepare, so the preview and Apply draw the same strokes, and Apply refuses what the preview did not show.
  seed: z.number().int().optional().describe(PREPARED),
  change: z.string().regex(/^write\.[A-Za-z0-9-]{8,64}$/).optional().describe(PREPARED),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional().describe(PREPARED),
});
type Input = z.infer<typeof input>;
type Db = ToolContext["prisma"] | NonNullable<ToolContext["tx"]>;

async function targetOf(ctx: ToolContext, db: Db, value: Input): Promise<Target> {
  const target = await findTarget(db, ctx.userId, value.route, value.id, ctx.modules ?? null);
  if (target && !target.id && value.route === "task" && mayOpen(value.route, value.id, target)) {
    throw Object.assign(new Error("That task has no page yet: write something there first."), { statusCode: 409 });
  }
  if (!target?.id || !mayOpen(value.route, value.id, target)) throw Object.assign(new Error(NOT_FOUND), { statusCode: 404 });
  return target;
}

/**
 * The person's handwriting, with their consent: refused without either, with what to do. `hold`: at Apply, the
 * consent is read with the account's row held (`FOR SHARE`), as a Teach save is, so turning it off or deleting the
 * handwriting waits for this change. A profile with no glyphs (only diagram habits) is no hand to write with.
 */
async function handOf(ctx: ToolContext, db: Db, options: { hold?: boolean } = {}): Promise<{ profile: StyleProfile; version: number }> {
  const account = accountOf(ctx);
  const consented = options.hold
    ? (await db.$queryRaw<unknown[]>`SELECT 1 FROM users WHERE id = ${account} AND handwriting_ai_at IS NOT NULL FOR SHARE`).length > 0
    : Boolean((await db.user.findUnique({ where: { id: account }, select: { handwritingAiAt: true } }))?.handwritingAiAt);
  if (!consented) {
    throw refusal("The person has not let Ensemble's AI read and learn their handwriting (Settings › Account), so nothing can be written in their hand.", 403);
  }
  const row = await db.drawingStyleProfile.findUnique({ where: { userId: account }, select: { profile: true, version: true } });
  const checked = row ? validateStyleProfile(row.profile) : null;
  if (!row || !checked?.ok || !Object.keys(checked.profile.glyphs).length) {
    throw refusal("The person has not taught Ensemble their handwriting yet (Settings › Handwriting), so nothing can be written in their hand.");
  }
  return { profile: checked.profile, version: row.version };
}

function specOf(content: unknown, items: unknown[]): InkSpec {
  const checked = validateInkSpec({ items }, { kind: "page", ids: new Set(blockIdsOf(content as PageDocument)) });
  if (!checked.ok) throw refusal(`The ink spec was refused: ${checked.reason}`, 400);
  return checked.spec;
}

/** The text of a page's block by any id it holds, for a mark's offsets and context. */
function blockText(content: unknown): (blockId: string) => string | undefined {
  const byId = new Map<string, string>();
  for (const line of pageLines(content).lines) for (const id of [line.id, ...line.ids]) if (id && !byId.has(id)) byId.set(id, line.text);
  return (blockId) => byId.get(blockId);
}

/**
 * The render on the page as it is now: the elements and bytes its drawing page and space can still take, and new
 * ink above what is there. With no drawing yet (a preview before the first ink), all of the page's room.
 */
async function render(db: Db, space: string, target: Target, content: unknown, spec: InkSpec, profile: StyleProfile, value: { seed: number; change: string }): Promise<InkSpecRender> {
  const document = await documentOf(db, space, target);
  const page = document ? (await documentPages(db, document.id))[0] : undefined;
  const held = page ? await db.drawingPage.findUniqueOrThrow({ where: { id: page.id }, select: { elementCount: true, approxBytes: true } }) : { elementCount: 0, approxBytes: 0 };
  const top = page ? (await db.$queryRaw<Array<{ top: string | null }>>`SELECT MAX(z_index COLLATE "C") AS top FROM drawing_elements WHERE page_id = ${page.id}`)[0]?.top : null;
  const spaceBytes = await spaceInkBytes(db, space, { keep: false });
  return renderInkSpec(spec, profile, {
    seed: value.seed,
    change: value.change,
    after: top ?? null,
    room: pageLimit("page") - held.elementCount,
    bytes: Math.min(INK_PAGE_BYTES - held.approxBytes, INK_SPACE_BYTES - spaceBytes),
    layout: { blockText: blockText(content) },
  });
}

/** Typed text as lines: breaks of any kind made one, a run of blank lines one blank line, none at either end. */
export function typedLines(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/u, "");
    if (line.trim()) lines.push(line);
    else if (lines.length && lines.at(-1) !== "") lines.push("");
  }
  while (lines.at(-1) === "") lines.pop();
  return lines;
}

/** A typed paragraph's block id, from the change: a second Apply of the same change finds it taken. */
const typedId = (change: string, item: number, line: number) => `t${createHash("sha256").update(`${change}:${item}:${line}`).digest("base64url").slice(0, 20)}`;

/** Typed text past what one change may add: refused before the person is asked. */
function checkTyped(drawn: InkSpecRender): void {
  let chars = 0;
  for (const item of drawn.typed) {
    const lines = typedLines(item.text);
    if (lines.length > TYPED_LINES_MAX) throw new Error(`Typed text is at most ${TYPED_LINES_MAX} lines an item: split it, or add it with hub_edit_page.`);
    chars += lines.reduce((sum, line) => sum + line.length, 0);
  }
  if (chars > TYPED_CHARS_MAX) throw new Error(`Typed text is at most ${TYPED_CHARS_MAX.toLocaleString("en-US")} characters a change: add the rest with hub_edit_page.`);
}

/**
 * The page with the writing spaces and typed paragraphs after their blocks, in the spec's order: everything an item
 * adds after a block goes after what the items before it added there. Null when a block is gone or an id is taken.
 */
function placeWriting(doc: PageDocument, spec: InkSpec, drawn: InkSpecRender, change: string): PageDocument | null {
  const top = [...(doc.content ?? [])];
  const topOf = new Map<string, number>();
  const taken = new Set<string>();
  top.forEach((node, index) => {
    for (const id of blockIdsOf({ type: "doc", content: [node] } as PageDocument)) {
      topOf.set(id, index);
      taken.add(id);
    }
  });
  const added = top.map(() => [] as PageNode[]);
  const typed = new Map(drawn.typed.map((item) => [item.item, item]));
  const add = (bucket: number, id: string, node: PageNode) => {
    if (!isBlockId(id) || taken.has(id)) return false;
    taken.add(id);
    added[bucket]!.push(node);
    return true;
  };
  for (const [index, item] of spec.items.entries()) {
    if (item.kind !== "write" || !("after" in item.at)) continue;
    const bucket = topOf.get(item.at.after);
    if (bucket === undefined) return null;
    for (const space of drawn.spaces.filter((request) => request.item === index)) {
      const height = spaceHeight(space.space);
      if (height === null || !add(bucket, space.id, { type: "paragraph", attrs: { [BLOCK_ID_ATTR]: space.id, [SPACE_ATTR]: height } })) return null;
    }
    const text = typed.get(index);
    if (!text) continue;
    const heading = text.size === "heading";
    for (const [line, words] of typedLines(text.text).entries()) {
      const id = typedId(change, index, line);
      const node: PageNode = words
        ? { type: heading ? "heading" : "paragraph", attrs: { [BLOCK_ID_ATTR]: id, ...(heading ? { level: 3 } : {}) }, content: [{ type: "text", text: words }] }
        : { type: "paragraph", attrs: { [BLOCK_ID_ATTR]: id } };
      if (!add(bucket, id, node)) return null;
    }
  }
  return { ...doc, content: top.flatMap((node, index) => [node, ...added[index]!]) };
}

/** What each item comes to, with the hand's version: Apply refuses when the page or the hand changed it since. */
function digestOf(version: number, spec: InkSpec, drawn: InkSpecRender): string {
  const typed = new Map(drawn.typed.map((item) => [item.item, item.reason]));
  const skipped = new Map(drawn.skipped.map((item) => [item.item, item.reason]));
  const outcomes = spec.items.map((_, index) => (typed.has(index) ? `typed:${typed.get(index)}` : skipped.has(index) ? `skipped:${skipped.get(index)}` : "ink"));
  return createHash("sha256").update(JSON.stringify({ version, outcomes })).digest("hex");
}

const quoted = (text: string, most = 80) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return `“${flat.slice(0, most)}${flat.length > most ? "…" : ""}”`;
};

/** What the person confirms: what is written in their hand and where, what is marked, and what is typed instead. */
function describe(spec: InkSpec, out: InkSpecRender, title: string, text: (blockId: string) => string | undefined): string {
  const typed = new Map(out.typed.map((item) => [item.item, item]));
  const skipped = new Map(out.skipped.map((item) => [item.item, item.reason]));
  const where = (blockId: string) => {
    const words = text(blockId)?.trim();
    return words ? ` after ${quoted(words, 40)}` : "";
  };
  const lines = spec.items.map((item, index) => {
    if (item.kind === "write") {
      const at = "after" in item.at ? where(item.at.after) : "";
      const instead = typed.get(index);
      if (!instead) return `Write ${quoted(item.text)} in your hand${at}`;
      const count = typedLines(instead.text).length;
      return `Type ${quoted(item.text)} as ${count} paragraph${count === 1 ? "" : "s"}${at} (${instead.reason})`;
    }
    if (item.kind === "mark") return skipped.has(index) ? `Skip ${item.type} on ${quoted(item.target.quote)} (${skipped.get(index)})` : `${item.type[0]!.toUpperCase()}${item.type.slice(1)} ${quoted(item.target.quote)}`;
    return `Skip an edge (pages have none)`;
  });
  return `On “${title}”: ${lines.join("; ")}. ${out.elements.length} stroke${out.elements.length === 1 ? "" : "s"}${out.spaces.length ? ` in ${out.spaces.length} new writing space${out.spaces.length === 1 ? "" : "s"}` : ""}.`;
}

export const writeLikeMeTool = defineTool({
  name: "hub_write_like_me",
  area: "projects",
  description:
    "Only when the person explicitly asks for their own handwriting (or picked Write this like me); for typed text use hub_edit_page. Writes on a page in the person's own handwriting, from their style profile (Settings › Handwriting): text in new writing spaces after blocks, and marks (circle, underline, highlight, strike, box) on words. Always waits for the person to confirm, with a preview. Words the person has not taught are typed instead. One Undo removes it all.",
  input,
  isWrite: true,
  risk: "medium",
  undoable: true,
  alwaysHold: true,
  asProposed: true,
  needs: "handwriting",
  async prepare(ctx, value) {
    const target = await targetOf(ctx, ctx.prisma, value);
    const hand = await handOf(ctx, ctx.prisma);
    const page = await ctx.prisma.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
    const spec = specOf(page.content, value.items);
    const wait = takeHourly(`ink-write:${accountOf(ctx)}`, WRITES_PER_HOUR);
    if (wait !== null) throw new Error(`Ensemble has written in this person's hand ${WRITES_PER_HOUR} times this hour; try again in ${Math.ceil(wait / 60_000)} min.`);
    // Always Ensemble's own, whatever the call sent: the strokes' ids come from the seed, and Undo finds them by change.
    const prepared = { ...value, seed: randomInt(2 ** 31), change: `write.${randomUUID()}` };
    const drawn = await render(ctx.prisma, ctx.userId, target, page.content, spec, hand.profile, prepared);
    checkTyped(drawn);
    if (!drawn.elements.length && !drawn.typed.length) throw new Error(`Nothing here can be written: ${drawn.skipped.map((item) => item.reason).join(" ")}`);
    return { ...prepared, digest: digestOf(hand.version, spec, drawn) };
  },
  async preview(ctx, value) {
    if (value.seed === undefined || !value.change) throw new Error("Prepare this call first.");
    const target = await targetOf(ctx, ctx.prisma, value);
    const hand = await handOf(ctx, ctx.prisma);
    const page = await ctx.prisma.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
    const spec = specOf(page.content, value.items);
    const drawn = await render(ctx.prisma, ctx.userId, target, page.content, spec, hand.profile, { seed: value.seed, change: value.change });
    return describe(spec, drawn, target.title, blockText(page.content));
  },
  async run(ctx, value) {
    // Apply only: in Apply's transaction (its undo group holds the space's row first), with what prepare set.
    const tx = ctx.tx;
    if (!tx || value.seed === undefined || !value.change || !value.digest) throw refusal("Writing in the person's hand runs only from the Apply of a prepared call.");
    const change = value.change;
    const account = accountOf(ctx);
    const target = await targetOf(ctx, tx, value);
    const hand = await handOf(ctx, tx, { hold: true });
    // The page, then its drawing page, as every page write locks them: the room and the spaces are the page's as it
    // is now, and nothing else writes on either until this commits.
    await tx.$queryRaw`SELECT id FROM task_pages WHERE id = ${target.id!} FOR UPDATE`;
    const made = await documentForTargetTx(tx, { space: ctx.userId, account, target });
    const pageId = made.pages[0]!.id;
    await tx.$queryRaw`SELECT id FROM drawing_pages WHERE id = ${pageId} FOR UPDATE`;
    const stored = await tx.taskPage.findUniqueOrThrow({ where: { id: target.id! }, select: { content: true } });
    const spec = specOf(stored.content, value.items);
    const drawn = await render(tx, ctx.userId, target, stored.content, spec, hand.profile, { seed: value.seed, change });
    if (digestOf(hand.version, spec, drawn) !== value.digest) throw refusal("The page or your handwriting changed since the preview. Ask again.");
    // Written once: a second Apply of this change finds its strokes, its spaces or its typed paragraphs there.
    const ids = drawn.elements.map((element) => element.id);
    const [already] = await tx.$queryRaw<Array<{ hit: number }>>`
      SELECT 1 AS hit FROM drawing_elements
      WHERE page_id = ${pageId} AND (element_id = ANY(${ids}::text[]) OR data->'customData'->'ensemble'->>'change' = ${change})
      LIMIT 1`;
    const onPage = new Set(blockIdsOf(stored.content as PageDocument));
    const added = [...drawn.spaces.map((space) => space.id), ...drawn.typed.flatMap((item) => typedLines(item.text).map((_, line) => typedId(change, item.item, line)))];
    if (already || added.some((id) => onPage.has(id))) throw refusal("This was already written. Ask again to write it once more.");

    const labels = undoLabelsMark();
    const saved = added.length
      ? await writePageContent(
          tx,
          ctx.userId,
          { pageId: target.id! },
          (current) => {
            const placed = placeWriting(current.content as PageDocument, spec, drawn, change);
            if (!placed) throw refusal("The page changed while it was written on. Ask again.");
            return { content: placed };
          },
          "agent",
        )
      : null;
    const written = await writeElementsTx(tx, { space: ctx.userId, account, pageId, documentId: made.document.id, targetKind: target.kind, elements: drawn.elements, agentInk: true });
    await recordInkUndo(tx, { userId: ctx.userId, label: `Wrote in your hand on “${target.title}”`, actor: "agent", subject: "page", pageId, change, written: written.result });
    // The page edit and its ink are one change, under one label; the batch's other writes keep theirs.
    relabelUndoSince(labels, `Wrote in your hand on “${target.title}”`);
    // After Apply's transaction commits: the drawing's notice, and the page's when its text changed.
    const after = async (db: ToolContext["prisma"]) => {
      await written.after(db);
      if (saved) sseHub.publish(ctx.userId, { event: "page", data: { id: saved.id, ...(saved.taskId ? { taskId: saved.taskId } : {}), action: "save", revision: saved.revision, by: "agent" } });
    };
    const title = saved?.title ?? target.title;
    const typed = drawn.typed.map((item) => `${quoted(item.text, 40)} (${item.reason})`);
    const skipped = drawn.skipped.map((item) => {
      const marked = spec.items[item.item];
      return marked?.kind === "mark" ? `${marked.type} on ${quoted(marked.target.quote, 40)} (${item.reason})` : item.reason;
    });
    return toolOk(
      `Wrote ${drawn.elements.length} stroke${drawn.elements.length === 1 ? "" : "s"} in the person's hand on “${title}”.${typed.length ? ` Typed instead: ${typed.join("; ")}.` : ""}${skipped.length ? ` Skipped: ${skipped.join("; ")}.` : ""}`,
      { pageId: target.id!, strokes: drawn.elements.length, spaces: drawn.spaces.length, typed: drawn.typed.map((item) => ({ text: item.text, reason: item.reason })), skipped: drawn.skipped },
      { invalidate: ["pages", "task-page"], after },
    );
  },
});
