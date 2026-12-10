/**
 * An agent's ink as one undoable change (docs/stylus-drawing-build.md D6, "Writing like the person"), on in-memory
 * PGlite: a page edit that adds a writing space and the ink written into it, in one transaction and one undo group.
 * Undo erases the ink and removes the space, Redo brings both back, and a stroke someone changed since (moved, erased,
 * or swapped at the same version), a page that is archived or full, or ink swept for good holds the change where it
 * is, as any other undo conflict does. Each undo or redo tells open drawings once, after its commit; a conflict never.
 */
import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { newFreedraw, pageLimit, touch, type FreedrawElement } from "@ensemble/drawing";
import type { PageDocument } from "@ensemble/shared-types";
import { insertWritingSpaces } from "@ensemble/shared-types/page-blocks";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const { documentForTarget, findTarget, readPage, sweepTombstones, writeElements, writeElementsTx } = await import("./store.js");
const { lockOrder, recordInkUndo, recordUndoInTransaction, redoLast, undoLast, UndoConflict, withUndoGroup } = await import("../lib/undo.js");
const { sseHub } = await import("../lib/sse.js");
after(() => h.close());

/** Every `drawing.changed` notice sent. */
const notices: string[] = [];
const publish = sseHub.publish.bind(sseHub);
sseHub.publish = ((space: string, frame: { event: string }) => {
  if (frame.event === "drawing.changed") notices.push(space);
  return publish(space, frame as never);
}) as typeof sseHub.publish;
after(() => {
  sseHub.publish = publish;
});
beforeEach(() => {
  notices.length = 0;
});

const MODULES = "diagrams,drawings,skills";
const CHANGE = "chg_write.1";
const LABEL = "Wrote in your hand";
const p = (text: string, blockId: string) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] });

async function setup() {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
  const page = await h.prisma.taskPage.create({ data: { userId: user.id, title: "Plan", content: { type: "doc", content: [p("Grow revenue", "b1"), p("Next steps", "b2")] } } });
  const target = (await findTarget(h.prisma, user.id, "page", page.id, MODULES))!;
  const made = await documentForTarget(h.prisma, { space: user.id, account: user.id, target });
  return { space: user.id, taskPage: page.id, target, pageId: made.pages[0]!.id, documentId: made.document.id };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const stroke = (id: string, x: number, block = "s1") =>
  newFreedraw({ id, x, y: 10, points: [[0, 0], [8, 12], [16, 0]], pressures: [0.4, 0.6, 0.4], customData: { ensemble: { anchor: { kind: "block", id: block }, w: 640, by: "agent", change: CHANGE } } }) as FreedrawElement;

/** The agent's write as Apply makes it: the space (unless `ink` only) and the ink in one transaction, one undo entry. */
async function write(ctx: Ctx, ink = [stroke("a1", 10), stroke("a2", 40), stroke("a3", 70)], options: { space?: boolean } = {}) {
  const done = await h.prisma.$transaction(async (tx) =>
    withUndoGroup(tx, { userId: ctx.space, subject: `taskPage:${ctx.taskPage}` }, async () => {
      if (options.space !== false) {
        const before = (await tx.taskPage.findUniqueOrThrow({ where: { id: ctx.taskPage } })).content as unknown as PageDocument;
        const content = insertWritingSpaces(before, [{ after: "b1", id: "s1", space: 0.2 }])!;
        await tx.taskPage.update({ where: { id: ctx.taskPage }, data: { content: content as object } });
        await recordUndoInTransaction(tx, {
          userId: ctx.space,
          label: LABEL,
          kind: "update",
          subject: `taskPage:${ctx.taskPage}`,
          forward: { op: "update", model: "taskPage", id: ctx.taskPage, before: { content: before }, after: { content } },
          inverse: { op: "update", model: "taskPage", id: ctx.taskPage, before: { content }, after: { content: before } },
        });
      }
      const written = await writeElementsTx(tx, { agentInk: true, space: ctx.space, account: ctx.space, pageId: ctx.pageId, documentId: ctx.documentId, targetKind: ctx.target.kind, elements: ink });
      await recordInkUndo(tx, { userId: ctx.space, label: LABEL, subject: `taskPage:${ctx.taskPage}`, pageId: ctx.pageId, change: CHANGE, written: written.result });
      return written.after;
    }),
  );
  await done.result(h.prisma);
  assert.ok(done.undoEntryId, "one undo entry for the space and the ink");
  notices.length = 0;
  return done.undoEntryId!;
}

const spaces = async (taskPage: string) => {
  const row = await h.prisma.taskPage.findUniqueOrThrow({ where: { id: taskPage } });
  return ((row.content as unknown as PageDocument).content ?? []).map((node) => node.attrs?.blockId);
};
const live = async (pageId: string) => (await readPage(h.prisma, pageId)).elements.filter((element) => !element.isDeleted).map((element) => element.id).sort();
const seqOf = async (pageId: string) => (await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: pageId } })).seq;
const stored = async (pageId: string, id: string) => (await readPage(h.prisma, pageId)).elements.find((element) => element.id === id) as FreedrawElement;
const nudge = (ctx: Ctx, element: FreedrawElement) => writeElements(h.prisma, { space: ctx.space, account: ctx.space, pageId: ctx.pageId, documentId: ctx.documentId, targetKind: ctx.target.kind, elements: [element], refused: [] });

/** Undo (or Redo) is refused and nothing changes: the page body, the ink, the page's seq, and no notice. */
async function refused(ctx: Ctx, run: () => Promise<unknown>) {
  const [content, ink, seq] = [await spaces(ctx.taskPage), await live(ctx.pageId), await seqOf(ctx.pageId)];
  await assert.rejects(run, UndoConflict);
  assert.deepEqual(await spaces(ctx.taskPage), content);
  assert.deepEqual(await live(ctx.pageId), ink);
  assert.equal(await seqOf(ctx.pageId), seq);
  assert.deepEqual(notices, [], "no notice for a change that did not happen");
}

test("Undo erases an agent's ink and removes its writing space in one step; Redo brings both back", async () => {
  const ctx = await setup();
  const entry = await write(ctx);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "s1", "b2"]);
  assert.deepEqual(await live(ctx.pageId), ["a1", "a2", "a3"]);
  assert.equal((await h.prisma.undoEntry.findUniqueOrThrow({ where: { id: entry } })).label, LABEL, "one label, not one per write");

  await undoLast(h.prisma, ctx.space);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "b2"]);
  assert.deepEqual(await live(ctx.pageId), []);
  const erased = await h.prisma.drawingElement.findMany({ where: { pageId: ctx.pageId } });
  assert.ok(erased.every((row) => row.isDeleted && row.version === 2), "erased as a write: each version rose");
  assert.ok(erased.every((row) => (row.data as { points?: unknown }).points), "kept whole, so Redo can bring it back");
  assert.deepEqual(notices, [ctx.space], "open drawings are told once");

  notices.length = 0;
  await redoLast(h.prisma, ctx.space);
  assert.deepEqual(await spaces(ctx.taskPage), ["b1", "s1", "b2"]);
  assert.deepEqual(await live(ctx.pageId), ["a1", "a2", "a3"]);
  const back = await h.prisma.drawingElement.findMany({ where: { pageId: ctx.pageId } });
  assert.ok(back.every((row) => !row.isDeleted && row.version === 3 && row.anchorLostAt === null));
  assert.deepEqual(notices, [ctx.space]);

  notices.length = 0;
  await undoLast(h.prisma, ctx.space);
  assert.deepEqual(await live(ctx.pageId), []);
});

test("a stroke someone moved, erased, or swapped at the same version holds the change where it is", async () => {
  const moved = await setup();
  await write(moved);
  const a2 = await stored(moved.pageId, "a2");
  assert.deepEqual((await nudge(moved, touch(a2, { x: a2.x + 20 }))).accepted, ["a2"]);
  await refused(moved, () => undoLast(h.prisma, moved.space));

  // The same version with a lower nonce wins the merge and changes the stroke: the fingerprint holds the nonce.
  const swapped = await setup();
  await write(swapped);
  const a1 = await stored(swapped.pageId, "a1");
  assert.deepEqual((await nudge(swapped, { ...a1, x: a1.x + 5, versionNonce: a1.versionNonce - 1 })).accepted, ["a1"]);
  await refused(swapped, () => undoLast(h.prisma, swapped.space));

  const one = await setup();
  await write(one);
  await nudge(one, touch(await stored(one.pageId, "a3"), { isDeleted: true }));
  await refused(one, () => undoLast(h.prisma, one.space));

  const all = await setup();
  await write(all);
  for (const id of ["a1", "a2", "a3"]) await nudge(all, touch(await stored(all.pageId, id), { isDeleted: true }));
  await refused(all, () => undoLast(h.prisma, all.space));
});

test("an archived page, a full page or ink swept for good is a conflict, with nothing changed", async () => {
  const archived = await setup();
  await write(archived);
  await h.prisma.drawingPage.update({ where: { id: archived.pageId }, data: { archivedAt: new Date() } });
  await refused(archived, () => undoLast(h.prisma, archived.space));

  const full = await setup();
  await write(full);
  await undoLast(h.prisma, full.space);
  notices.length = 0;
  await h.prisma.drawingPage.update({ where: { id: full.pageId }, data: { elementCount: pageLimit("page") } });
  await refused(full, () => redoLast(h.prisma, full.space));

  const swept = await setup();
  await write(swept);
  await undoLast(h.prisma, swept.space);
  notices.length = 0;
  await sweepTombstones(h.prisma, swept.space, new Date(Date.now() + 60_000));
  await refused(swept, () => redoLast(h.prisma, swept.space));
});

test("ink put back on a block that is gone stays lost", async () => {
  const ctx = await setup();
  // Ink on a block the page does not have, recorded alone.
  await write(ctx, [stroke("g1", 10, "gone"), stroke("g2", 40, "gone")], { space: false });
  await undoLast(h.prisma, ctx.space);
  await redoLast(h.prisma, ctx.space);
  const rows = await h.prisma.drawingElement.findMany({ where: { pageId: ctx.pageId } });
  assert.ok(rows.every((row) => !row.isDeleted && row.anchorLostAt !== null), "judged again after the write cleared it");
});

test("an agent change is all or nothing, and records what was written", async () => {
  // The caller's transaction fails after the write: no rows, the page's seq as it was, and no notice (the write's
  // own work waits in `after`, which only a committed caller runs).
  const ctx = await setup();
  const seq = await seqOf(ctx.pageId);
  await assert.rejects(
    h.prisma.$transaction(async (tx) => {
      const written = await writeElementsTx(tx, { agentInk: true, space: ctx.space, account: ctx.space, pageId: ctx.pageId, documentId: ctx.documentId, targetKind: ctx.target.kind, elements: [stroke("x1", 10)] });
      assert.deepEqual(written.result.accepted, ["x1"]);
      throw new Error("the page edit failed");
    }),
    /the page edit failed/,
  );
  assert.equal(await h.prisma.drawingElement.count({ where: { pageId: ctx.pageId } }), 0);
  assert.equal(await seqOf(ctx.pageId), seq);
  assert.deepEqual(notices, []);

  // Two copies of one id are written once; a refused element throws, so the change rolls back.
  const dup = await setup();
  await write(dup, [stroke("d1", 10), { ...stroke("d1", 12), version: 2 }, stroke("d2", 40)], { space: false });
  assert.deepEqual(await live(dup.pageId), ["d1", "d2"]);
  assert.equal((await stored(dup.pageId, "d1")).x, 12, "the copy that wins the merge");
  const bad = await setup();
  await assert.rejects(
    h.prisma.$transaction(async (tx) =>
      withUndoGroup(tx, { userId: bad.space, subject: "x" }, async () => {
        const written = await writeElementsTx(tx, { agentInk: true, space: bad.space, account: bad.space, pageId: bad.pageId, documentId: bad.documentId, targetKind: bad.target.kind, elements: [stroke("b1", 10)], refused: [{ id: "b2", code: "budget", reason: "This page is full." }] });
        await recordInkUndo(tx, { userId: bad.space, label: LABEL, subject: "x", pageId: bad.pageId, change: CHANGE, written: written.result });
      }),
    ),
    /This page is full/,
  );
  assert.equal(await h.prisma.drawingElement.count({ where: { pageId: bad.pageId } }), 0);
  assert.equal(await h.prisma.undoEntry.count({ where: { userId: bad.space } }), 0);
  // Nothing written: nothing to undo.
  const none = await setup();
  const empty = await h.prisma.$transaction(async (tx) => {
    const written = await writeElementsTx(tx, { agentInk: true, space: none.space, account: none.space, pageId: none.pageId, documentId: none.documentId, targetKind: none.target.kind, elements: [] });
    return recordInkUndo(tx, { userId: none.space, label: LABEL, subject: "x", pageId: none.pageId, change: CHANGE, written: written.result });
  });
  assert.equal(empty, "");
  assert.equal(await h.prisma.undoEntry.count({ where: { userId: none.space } }), 0);
});

/** The text of a raw statement, however Prisma hands it to an extension. */
function statementText(args: unknown): string {
  const first = Array.isArray(args) ? args[0] : args;
  if (Array.isArray(first)) return first.join("?");
  if (first && typeof (first as { sql?: unknown }).sql === "string") return (first as { sql: string }).sql;
  if (first && Array.isArray((first as { strings?: unknown }).strings)) return (first as { strings: string[] }).strings.join("?");
  return String(first);
}

test("undo and redo lock a page body's record before its drawing page, for task pages and projects", async () => {
  for (const model of ["taskPage", "project"] as const) {
    const user = await h.asUser();
    await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
    const before = { type: "doc", content: [p("Grow revenue", "b1"), p("Next steps", "b2")] } as unknown as PageDocument;
    const record =
      model === "taskPage"
        ? await h.prisma.taskPage.create({ data: { userId: user.id, title: "Plan", content: before as object } })
        : await h.prisma.project.create({ data: { userId: user.id, name: "Plan", content: before as object } });
    const target = (await findTarget(h.prisma, user.id, model === "taskPage" ? "page" : "project", record.id, MODULES))!;
    const made = await documentForTarget(h.prisma, { space: user.id, account: user.id, target });
    const ctx: Ctx = { space: user.id, taskPage: record.id, target, pageId: made.pages[0]!.id, documentId: made.document.id };
    const done = await h.prisma.$transaction(async (tx) =>
      withUndoGroup(tx, { userId: ctx.space, subject: `${model}:${record.id}` }, async () => {
        const content = insertWritingSpaces(before, [{ after: "b1", id: "s1", space: 0.2 }])!;
        if (model === "taskPage") await tx.taskPage.update({ where: { id: record.id }, data: { content: content as object } });
        else await tx.project.update({ where: { id: record.id }, data: { content: content as object } });
        await recordUndoInTransaction(tx, {
          userId: ctx.space,
          label: LABEL,
          kind: "update",
          subject: `${model}:${record.id}`,
          forward: { op: "update", model, id: record.id, before: { content: before }, after: { content } },
          inverse: { op: "update", model, id: record.id, before: { content }, after: { content: before } },
        });
        const written = await writeElementsTx(tx, { agentInk: true, space: ctx.space, account: ctx.space, pageId: ctx.pageId, documentId: ctx.documentId, targetKind: target.kind, elements: [stroke("l1", 10)] });
        await recordInkUndo(tx, { userId: ctx.space, label: LABEL, subject: `${model}:${record.id}`, pageId: ctx.pageId, change: CHANGE, written: written.result });
        return written.after;
      }),
    );
    await done.result(h.prisma);

    // The statements an undo and a redo run, in order, through a client that records them.
    const statements: string[] = [];
    const spied = h.prisma.$extends({
      query: {
        $queryRaw({ args, query }) {
          statements.push(statementText(args));
          return query(args);
        },
        $allModels: {
          update({ model: name, args, query }) {
            statements.push(`update ${name}`);
            return query(args);
          },
        },
      },
    }) as unknown as typeof h.prisma;
    const table = model === "taskPage" ? "task_pages" : "projects";
    for (const run of [undoLast, redoLast]) {
      statements.length = 0;
      await run(spied, ctx.space);
      const record = statements.findIndex((text) => text.includes(table) && /FOR UPDATE/.test(text));
      const drawing = statements.findIndex((text) => text.includes("drawing_pages") && /FOR UPDATE/.test(text));
      assert.ok(record >= 0 && drawing >= 0, `${model} ${run.name}: both locked (${statements.length} statements)`);
      assert.ok(record < drawing, `${model} ${run.name}: ${table} before drawing_pages`);
    }
  }
});

test("an entry's ink patches are checked after its other patches, by page id, either way", () => {
  const page = { model: "taskPage" as const, id: "page-1", kind: "update" as const, fields: {}, version: null };
  const inkB = { model: "drawingInk" as const, id: "dp-b|chg", kind: "create" as const, fields: { elements: { before: null, after: ["x"] } }, version: null };
  const inkA = { ...inkB, id: "dp-a|chg" };
  const forward = [page, inkB, inkA];
  assert.deepEqual(lockOrder(forward).map((patch) => patch.id), ["page-1", "dp-a|chg", "dp-b|chg"]);
  assert.deepEqual(lockOrder([...forward].reverse()).map((patch) => patch.id), ["page-1", "dp-a|chg", "dp-b|chg"]);
});
