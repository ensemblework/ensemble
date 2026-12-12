/**
 * The pixel eraser on agent ink (docs/stylus-drawing-build.md, "Two erasers"), on in-memory PGlite: a person's write
 * that deletes an agent's stroke and adds the pieces left of it, each naming it (`cutFrom`), keeps Ensemble's marks
 * on the pieces. `cutFrom` is never stored, and it stamps nothing on ink that is not a piece of that stroke: new
 * points, another pen or anchor, a stroke not deleted in the same write, more points than it had, an agent's own
 * request, or a piece already stored.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { newFreedraw, touch, type FreedrawElement, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const { documentForTarget, findTarget, readPage, writeElements } = await import("./store.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const CHANGE = "chg_cut.1";
const ANCHOR = { kind: "block", id: "b1" } as const;

async function setup() {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
  const page = await h.prisma.taskPage.create({
    data: { userId: user.id, title: "Plan", content: { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b1" }, content: [{ type: "text", text: "Grow" }] }] } },
  });
  const target = (await findTarget(h.prisma, user.id, "page", page.id, MODULES))!;
  const made = await documentForTarget(h.prisma, { space: user.id, account: user.id, target });
  const base = { space: user.id, account: user.id, pageId: made.pages[0]!.id, documentId: made.document.id, targetKind: target.kind, refused: [] };
  // The agent's stroke, as an Apply writes it: a line from (10, 10) to (110, 10) in ten steps.
  const points = Array.from({ length: 11 }, (_, i) => [i * 10, 0] as const);
  const agent = newFreedraw({
    id: "agent-1",
    x: 10,
    y: 10,
    points,
    pressures: points.map(() => 0.5),
    strokeColor: "#1971c2",
    strokeWidth: 0.5,
    customData: { ensemble: { anchor: ANCHOR, w: 640, by: "agent", change: CHANGE, text: "Grow" } },
  }) as FreedrawElement;
  const stored = await writeElements(h.prisma, { ...base, agentInk: true, elements: [agent] });
  assert.deepEqual(stored.accepted, ["agent-1"]);
  return { base, agent };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

/** A piece from `from` to `to` (indices of the agent's points), with an end point halfway along its last segment. */
function piece(ctx: Ctx, id: string, from: number, to: number, extra: Partial<FreedrawElement> = {}, ensemble: Record<string, unknown> = {}): FreedrawElement {
  const { agent } = ctx;
  const own = agent.points.slice(from, to + 1);
  const [dx, dy] = own[0]!;
  const ends = [...own, [own[own.length - 1]![0] + 5, own[own.length - 1]![1]] as const];
  return newFreedraw({
    id,
    x: agent.x + dx,
    y: agent.y + dy,
    points: ends.map(([x, y]) => [x - dx, y - dy] as const),
    pressures: ends.map(() => 0.5),
    strokeColor: agent.strokeColor,
    strokeWidth: agent.strokeWidth,
    ...extra,
    customData: { ensemble: { anchor: ANCHOR, w: 640, by: "agent", change: CHANGE, text: "Grow", cutFrom: agent.id, ...ensemble } },
  }) as FreedrawElement;
}

const deleted = (element: FreedrawElement) => touch(element, { isDeleted: true }) as StoredElement;
const marksOf = (element: StoredElement | undefined) => {
  const data = (element as FreedrawElement | undefined)?.customData?.ensemble as Record<string, unknown> | undefined;
  return data ? { by: data.by, change: data.change, text: data.text, cutFrom: data.cutFrom } : null;
};

test("pieces of agent ink cut in the same write keep its marks, and cutFrom is never stored", async () => {
  const ctx = await setup();
  const left = piece(ctx, "left", 0, 3);
  const right = piece(ctx, "right", 6, 9);
  const written = await writeElements(h.prisma, { ...ctx.base, elements: [deleted(ctx.agent), left, right] });
  assert.deepEqual(written.refused, []);
  assert.deepEqual([...written.accepted].sort(), ["agent-1", "left", "right"]);
  const { elements } = await readPage(h.prisma, ctx.base.pageId);
  const byId = new Map(elements.map((element) => [element.id, element]));
  assert.equal(byId.has("agent-1"), false, "the cut stroke is deleted");
  assert.deepEqual(marksOf(byId.get("left")), { by: "agent", change: CHANGE, text: "Grow", cutFrom: undefined });
  assert.deepEqual(marksOf(byId.get("right")), { by: "agent", change: CHANGE, text: "Grow", cutFrom: undefined });

  // Undo puts the stroke back and takes the pieces away; redo the other way: stored marks, as any edit of agent ink.
  const back = touch(deleted(ctx.agent) as FreedrawElement, { isDeleted: false }) as StoredElement;
  const undo = await writeElements(h.prisma, { ...ctx.base, elements: [back, deleted(left), deleted(right)] });
  assert.deepEqual(undo.refused, []);
  const undone = await readPage(h.prisma, ctx.base.pageId);
  assert.deepEqual(undone.elements.map((element) => element.id), ["agent-1"]);
  assert.deepEqual(marksOf(undone.elements[0]), { by: "agent", change: CHANGE, text: "Grow", cutFrom: undefined });
});

test("a piece's marks come from its stroke, whatever the request says of them", async () => {
  const ctx = await setup();
  // Sent without marks, or with other marks: the server gives each piece its stroke's.
  const bare = piece(ctx, "bare", 0, 3, {}, { by: undefined, change: undefined, text: undefined });
  const forged = piece(ctx, "forged", 6, 9, {}, { change: "chg_other.1" });
  const written = await writeElements(h.prisma, { ...ctx.base, elements: [deleted(ctx.agent), bare, forged] });
  const { elements } = await readPage(h.prisma, ctx.base.pageId);
  const byId = new Map(elements.map((element) => [element.id, element]));
  assert.deepEqual(marksOf(byId.get("bare")), { by: "agent", change: CHANGE, text: "Grow", cutFrom: undefined });
  assert.equal(byId.get("forged") && marksOf(byId.get("forged"))!.change, CHANGE, "the stroke's change, not the request's");
  assert.deepEqual(written.refused, []);
});

test("cutFrom stamps no marks on ink that is not a piece of the stroke it names", async () => {
  const cases: Array<[string, (ctx: Ctx) => StoredElement[]]> = [
    ["new points off the line", (ctx) => [deleted(ctx.agent), piece(ctx, "p", 0, 3, { points: [[0, 0], [10, 40], [20, 0]] } as Partial<FreedrawElement>)]],
    ["another pen", (ctx) => [deleted(ctx.agent), piece(ctx, "p", 0, 3, { strokeColor: "#e03131" })]],
    ["another anchor", (ctx) => [deleted(ctx.agent), piece(ctx, "p", 0, 3, {}, { anchor: { kind: "block", id: "b2" } })]],
    ["the stroke kept, not deleted", (ctx) => [piece(ctx, "p", 0, 3)]],
    ["a stroke that does not exist", (ctx) => [deleted(ctx.agent), piece(ctx, "p", 0, 3, {}, { cutFrom: "nobody" })]],
  ];
  for (const [name, make] of cases) {
    const ctx = await setup();
    const written = await writeElements(h.prisma, { ...ctx.base, elements: make(ctx) });
    const refusedPieces = written.refused.filter((refusal) => refusal.id !== "agent-1");
    assert.ok(refusedPieces.length >= 1, `${name}: refused`);
    assert.ok(
      refusedPieces.every((refusal) => refusal.code === "custom_data"),
      `${name}: as a forged mark (${JSON.stringify(refusedPieces)})`,
    );
    const { elements } = await readPage(h.prisma, ctx.base.pageId);
    assert.ok(
      elements.every((element) => element.id === "agent-1" || marksOf(element)?.by === undefined),
      `${name}: no stored ink carries the agent's marks but the stroke itself`,
    );
  }
});

test("the pieces of one stroke hold no more points than it had: a copy of it twice over keeps no marks", async () => {
  const ctx = await setup();
  const written = await writeElements(h.prisma, { ...ctx.base, elements: [deleted(ctx.agent), piece(ctx, "p", 0, 9), piece(ctx, "q", 0, 9)] });
  assert.deepEqual(
    written.refused.map((refusal) => [refusal.id, refusal.code]),
    [["q", "custom_data"]],
  );
  const { elements } = await readPage(h.prisma, ctx.base.pageId);
  assert.deepEqual(elements.map((element) => element.id), ["p"]);
});

test("an agent's own request and a piece already stored are not judged by cutFrom", async () => {
  const ctx = await setup();
  // A person's piece of their own ink: no marks, nothing to check, stored without cutFrom.
  const own = newFreedraw({ id: "mine", x: 0, y: 0, points: [[0, 0], [10, 0]], pressures: [0.5, 0.5], customData: { ensemble: { cutFrom: "earlier" } } }) as FreedrawElement;
  const first = await writeElements(h.prisma, { ...ctx.base, elements: [own] });
  assert.deepEqual(first.refused, []);
  const { elements } = await readPage(h.prisma, ctx.base.pageId);
  assert.equal(marksOf(elements.find((element) => element.id === "mine")), null, "stored without cutFrom");
  // A stored piece edited again keeps what is stored: cutFrom on the request is dropped.
  const again = await writeElements(h.prisma, { ...ctx.base, elements: [touch(own, { x: 5 }) as StoredElement] });
  assert.deepEqual(again.refused, []);
  // An agent's request marks its new ink itself (`by: "agent"`), with no change id from a cut.
  const byAgent = await writeElements(h.prisma, { ...ctx.base, byAgent: true, elements: [deleted(ctx.agent), piece(ctx, "agent-piece", 0, 3, {}, { by: undefined, change: undefined, text: undefined })] });
  assert.deepEqual(byAgent.refused, []);
  const after = await readPage(h.prisma, ctx.base.pageId);
  assert.deepEqual(marksOf(after.elements.find((element) => element.id === "agent-piece")), { by: "agent", change: undefined, text: undefined, cutFrom: undefined });
});
