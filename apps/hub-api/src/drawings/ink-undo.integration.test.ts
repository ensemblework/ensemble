/**
 * An agent's ink as one undoable change (docs/stylus-drawing-build.md D6, "Writing like the person"), on in-memory
 * PGlite: a page edit that adds a writing space and the ink written into it, in one transaction and one undo group.
 * Undo erases the ink and removes the space, Redo brings both back, and a stroke someone changed since holds the
 * change where it is, as any other undo conflict does.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { newFreedraw, touch, type FreedrawElement, type StoredElement } from "@ensemble/drawing";
import type { PageDocument } from "@ensemble/shared-types";
import { insertWritingSpaces } from "@ensemble/shared-types/page-blocks";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const { documentForTarget, findTarget, readPage, writeElements, writeElementsTx } = await import("./store.js");
const { recordInkUndo, recordUndoInTransaction, redoLast, undoLast, UndoConflict, withUndoGroup } = await import("../lib/undo.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const CHANGE = "chg_write.1";
const p = (text: string, blockId: string) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] });

async function setup() {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
  const page = await h.prisma.taskPage.create({ data: { userId: user.id, title: "Plan", content: { type: "doc", content: [p("Grow revenue", "b1"), p("Next steps", "b2")] } } });
  const target = (await findTarget(h.prisma, user.id, "page", page.id, MODULES))!;
  const made = await documentForTarget(h.prisma, { space: user.id, account: user.id, target });
  return { space: user.id, taskPage: page.id, target, pageId: made.pages[0]!.id, documentId: made.document.id };
}

const stroke = (id: string, x: number) =>
  newFreedraw({ id, x, y: 10, points: [[0, 0], [8, 12], [16, 0]], pressures: [0.4, 0.6, 0.4], customData: { ensemble: { anchor: { kind: "block", id: "s1" }, w: 640, by: "agent", change: CHANGE } } }) as FreedrawElement;

/** The agent's write as Apply makes it: the space and the ink in one transaction, one undo entry. */
async function write(ctx: Awaited<ReturnType<typeof setup>>) {
  const ink = [stroke("a1", 10), stroke("a2", 40), stroke("a3", 70)];
  const done = await h.prisma.$transaction(async (tx) =>
    withUndoGroup(tx, { userId: ctx.space, subject: `taskPage:${ctx.taskPage}` }, async () => {
      const before = (await tx.taskPage.findUniqueOrThrow({ where: { id: ctx.taskPage } })).content as unknown as PageDocument;
      const content = insertWritingSpaces(before, [{ after: "b1", id: "s1", space: 0.2 }])!;
      await tx.taskPage.update({ where: { id: ctx.taskPage }, data: { content: content as object } });
      await recordUndoInTransaction(tx, {
        userId: ctx.space,
        label: "Wrote in your hand",
        kind: "update",
        subject: `taskPage:${ctx.taskPage}`,
        forward: { op: "update", model: "taskPage", id: ctx.taskPage, before: { content: before }, after: { content } },
        inverse: { op: "update", model: "taskPage", id: ctx.taskPage, before: { content }, after: { content: before } },
      });
      const written = await writeElementsTx(tx, { space: ctx.space, account: ctx.space, pageId: ctx.pageId, documentId: ctx.documentId, targetKind: ctx.target.kind, elements: ink, refused: [] });
      assert.deepEqual(written.result.accepted.sort(), ["a1", "a2", "a3"]);
      await recordInkUndo(tx, { userId: ctx.space, label: "Wrote in your hand", subject: `taskPage:${ctx.taskPage}`, pageId: ctx.pageId, change: CHANGE, versions: ink.map((element) => [element.id, element.version] as const) });
      return written.after;
    }),
  );
  await done.result(h.prisma);
  assert.ok(done.undoEntryId, "one undo entry for the space and the ink");
  return done.undoEntryId!;
}

const spaces = async (taskPage: string) => {
  const row = await h.prisma.taskPage.findUniqueOrThrow({ where: { id: taskPage } });
  return ((row.content as unknown as PageDocument).content ?? []).map((node) => node.attrs?.blockId);
};
const live = async (pageId: string) => (await readPage(h.prisma, pageId)).elements.filter((element) => !element.isDeleted).map((element) => element.id).sort();

test("Undo erases an agent's ink and removes its writing space in one step; Redo brings both back", async () => {
  const ctx = await setup();
  await write(ctx);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "s1", "b2"]);
  assert.deepEqual(await live(ctx.pageId), ["a1", "a2", "a3"]);
  assert.equal(await h.prisma.undoEntry.count({ where: { userId: ctx.space } }), 1);

  await undoLast(h.prisma, ctx.space);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "b2"]);
  assert.deepEqual(await live(ctx.pageId), []);
  const erased = await h.prisma.drawingElement.findMany({ where: { pageId: ctx.pageId }, orderBy: { elementId: "asc" } });
  assert.ok(erased.every((row) => row.isDeleted && row.version === 2), "erased as a write: each version rose");
  assert.ok(erased.every((row) => (row.data as unknown as StoredElement & { points?: unknown }).points), "kept whole, so Redo can bring it back");

  await redoLast(h.prisma, ctx.space);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "s1", "b2"]);
  assert.deepEqual(await live(ctx.pageId), ["a1", "a2", "a3"]);
  const back = await h.prisma.drawingElement.findMany({ where: { pageId: ctx.pageId } });
  assert.ok(back.every((row) => !row.isDeleted && row.version === 3 && row.anchorLostAt === null));

  // And once more, from the entry Redo left.
  await undoLast(h.prisma, ctx.space);
  assert.deepEqual(await live(ctx.pageId), []);
});

test("a stroke someone changed since holds the change where it is, as any undo conflict", async () => {
  const ctx = await setup();
  await write(ctx);
  // A person nudges one of the agent's strokes.
  const stored = (await readPage(h.prisma, ctx.pageId)).elements.find((element) => element.id === "a2") as FreedrawElement;
  const moved = await writeElements(h.prisma, { space: ctx.space, account: ctx.space, pageId: ctx.pageId, documentId: ctx.documentId, targetKind: ctx.target.kind, elements: [touch(stored, { x: stored.x + 20 })], refused: [] });
  assert.deepEqual(moved.accepted, ["a2"]);

  await assert.rejects(() => undoLast(h.prisma, ctx.space), UndoConflict);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "s1", "b2"], "the space stays");
  assert.deepEqual(await live(ctx.pageId), ["a1", "a2", "a3"], "and so does the ink");
});
