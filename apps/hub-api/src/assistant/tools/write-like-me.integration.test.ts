/**
 * `hub_write_like_me` (docs/stylus-drawing-build.md D6, "Writing like the person"), through the tool on in-memory
 * PGlite: preparing and previewing write nothing; Apply writes the writing space and the ink in one transaction and
 * one undo entry, so one Undo takes both away; words without the person's glyphs are typed; and nothing is written
 * without the person's consent or a taught hand.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { defaultStyleProfile, normaliseGlyph, type StyleProfile } from "@ensemble/drawing";
import { nodeSize, parseDiagram } from "@ensemble/block-diagrams";
import type { PageDocument } from "@ensemble/shared-types";
import { createHttpHarness } from "../../test/http.js";

const h = await createHttpHarness();
const { drawingTools } = await import("./drawings.js");
const { withUndoGroup, undoLast, redoLast } = await import("../../lib/undo.js");
const { readPage, findTarget, documentOf, documentPages } = await import("../../drawings/store.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const tool = drawingTools.find((entry) => entry.name === "hub_write_like_me")!;
type Ctx = Parameters<typeof tool.run>[0];
const ctxOf = (space: string) => ({ prisma: h.prisma, app: h.app, userId: space, actor: "agent", modules: MODULES, settings: {} }) as unknown as Ctx;
const p = (text: string, blockId: string) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] });

/** A small taught hand: h, e, l and o. */
function hand(): StyleProfile {
  const guide = { baseline: 70, xHeight: 40 };
  const ring = (cx: number) => Array.from({ length: 20 }, (_, i) => [cx + 12 * Math.cos((i / 19) * Math.PI * 2), 55 + 14 * Math.sin((i / 19) * Math.PI * 2)] as [number, number]);
  const glyph = (strokes: Array<Array<[number, number]>>) => normaliseGlyph(strokes.map((points) => ({ points, pressures: points.map(() => 0.5) })), guide)!;
  return {
    ...defaultStyleProfile(),
    glyphs: {
      o: glyph([ring(50)]),
      e: glyph([[[40, 55], [62, 55], ...ring(50).slice(2, 16)]]),
      l: glyph([[[45, 10], [46, 70]]]),
      h: glyph([[[40, 10], [40, 70]], [[40, 50], [50, 42], [60, 50], [60, 70]]]),
    },
  };
}

async function person({ consent = true, taught = true } = {}) {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES, handwritingAiAt: consent ? new Date() : null } });
  if (taught) await h.prisma.drawingStyleProfile.create({ data: { userId: user.id, profile: hand() as object, glyphCount: 4 } });
  const page = await h.prisma.taskPage.create({ data: { userId: user.id, title: "Plan", content: { type: "doc", content: [p("Grow revenue", "b1"), p("Next steps", "b2")] } } });
  return { space: user.id, pageId: page.id };
}

const blocks = async (pageId: string) => ((((await h.prisma.taskPage.findUniqueOrThrow({ where: { id: pageId } })).content as unknown as PageDocument).content ?? []).map((node) => ({ id: node.attrs?.blockId, space: node.attrs?.space, text: node.content?.[0]?.text })));
async function ink(space: string, pageId: string) {
  const target = (await findTarget(h.prisma, space, "page", pageId, MODULES))!;
  const document = await documentOf(h.prisma, space, target);
  if (!document) return [];
  const [page] = await documentPages(h.prisma, document.id);
  return (await readPage(h.prisma, page!.id)).elements.filter((element) => !element.isDeleted);
}

/** Apply as the assistant runs it: the held call's own `run`, in one transaction and one undo group, then `after`. */
async function apply(space: string, prepared: unknown) {
  const ctx = ctxOf(space);
  const done = await h.prisma.$transaction((tx) => withUndoGroup(tx, { userId: space, actor: "agent", subject: tool.name }, () => tool.run({ ...ctx, tx }, prepared as never)), { timeout: 30_000 });
  await done.result.after?.(h.prisma);
  return done;
}

test("prepared and previewed, nothing is written; applied, the writing space and the ink are one change", async () => {
  const { space, pageId } = await person();
  const ctx = ctxOf(space);
  const input = tool.input.parse({ route: "page", id: pageId, items: [{ kind: "write", text: "hello", at: { after: "b1" } }, { kind: "mark", type: "underline", target: { block: "b2", quote: "Next" } }] });
  const prepared = (await tool.prepare!(ctx, input)) as { seed: number; change: string };
  assert.ok(Number.isInteger(prepared.seed) && /^write\./.test(prepared.change));
  const preview = await tool.preview!(ctx, prepared as never);
  assert.match(preview, /Write “hello” in your hand/);
  assert.match(preview, /Underline “Next”/);
  assert.match(preview, /7 strokes in 1 new writing space/);
  assert.deepEqual((await blocks(pageId)).map((block) => block.id), ["b1", "b2"], "a preview writes nothing");
  assert.equal((await ink(space, pageId)).length, 0);

  const done = await apply(space, prepared);
  assert.ok(done.undoEntryId, "one undo entry");
  const after = await blocks(pageId);
  assert.equal(after.length, 3);
  assert.equal(after[0]!.id, "b1");
  assert.ok(after[1]!.space, "a writing space after b1");
  assert.equal(after[2]!.id, "b2");
  const strokes = await ink(space, pageId);
  assert.equal(strokes.length, 7, "the same strokes the preview counted: hello and an underline");
  for (const stroke of strokes) {
    const ensemble = (stroke as { customData?: { ensemble?: { by?: string; change?: string } } }).customData?.ensemble;
    assert.equal(ensemble?.by, "agent");
    assert.equal(ensemble?.change, prepared.change);
  }

  await undoLast(h.prisma, space);
  assert.deepEqual((await blocks(pageId)).map((block) => block.id), ["b1", "b2"], "one Undo takes the space away");
  assert.equal((await ink(space, pageId)).length, 0, "and the ink");
  await redoLast(h.prisma, space);
  assert.equal((await blocks(pageId)).length, 3);
  assert.equal((await ink(space, pageId)).length, 7);
});

test("words the person has not taught are typed instead", async () => {
  const { space, pageId } = await person();
  const ctx = ctxOf(space);
  const prepared = await tool.prepare!(ctx, tool.input.parse({ route: "page", id: pageId, items: [{ kind: "write", text: "call Sam", at: { after: "b1" } }] }));
  assert.match(await tool.preview!(ctx, prepared as never), /Type “call Sam” \(No handwriting for "c" yet\.\)/);
  await apply(space, prepared);
  assert.deepEqual((await blocks(pageId)).map((block) => block.text), ["Grow revenue", "call Sam", "Next steps"]);
  assert.equal((await ink(space, pageId)).length, 0);
});

test("nothing is written in a person's hand without their consent, a taught hand, or a page they can open", async () => {
  const off = await person({ consent: false });
  const input = (id: string) => tool.input.parse({ route: "page", id, items: [{ kind: "write", text: "hello", at: { after: "b1" } }] });
  await assert.rejects(() => tool.prepare!(ctxOf(off.space), input(off.pageId)), /not let Ensemble's AI read and learn their handwriting/);
  const untaught = await person({ taught: false });
  await assert.rejects(() => tool.prepare!(ctxOf(untaught.space), input(untaught.pageId)), /not taught Ensemble their handwriting/);
  const other = await person();
  await assert.rejects(() => tool.prepare!(ctxOf(other.space), input(off.pageId)), /not in this space/);
  // A spec that names a block the page does not have is refused whole.
  await assert.rejects(() => tool.prepare!(ctxOf(other.space), tool.input.parse({ route: "page", id: other.pageId, items: [{ kind: "write", text: "hello", at: { after: "nope" } }] })), /The ink spec was refused/);
  assert.equal(tool.alwaysHold, true, "always waits for the person's confirmation");
});

async function diagram(space: string) {
  const source = 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b';
  return h.prisma.blockDiagram.create({ data: { userId: space, title: "Flow", source, document: parseDiagram(source).model as object } });
}

test("on a diagram, a note is written under its block as ink that moves with it, and edges come back as lines", async () => {
  const { space } = await person();
  const flow = await diagram(space);
  const ctx = ctxOf(space);
  const prepared = await tool.prepare!(ctx, tool.input.parse({ route: "diagram", id: flow.id, items: [{ kind: "write", text: "hello", at: { node: "a" } }, { kind: "edge", from: "b", to: "a" }] }));
  const preview = await tool.preview!(ctx, prepared as never);
  assert.match(preview, /Write “hello” in your hand under “Start”/);
  assert.match(preview, /Add an edge from “End” to “Start” \(with hub_edit_diagram\)/);

  const done = await apply(space, prepared);
  assert.ok(done.undoEntryId);
  assert.deepEqual((done.result.data as { edges?: string[] }).edges, ["edge b > a"]);
  const target = (await findTarget(h.prisma, space, "diagram", flow.id, MODULES))!;
  const [page] = await documentPages(h.prisma, (await documentOf(h.prisma, space, target))!.id);
  const strokes = (await readPage(h.prisma, page!.id)).elements.filter((element) => !element.isDeleted);
  assert.equal(strokes.length, 6);
  const box = nodeSize("rectangle", "Start");
  for (const stroke of strokes) {
    assert.deepEqual((stroke as { customData?: { ensemble?: { anchor?: unknown } } }).customData?.ensemble?.anchor, { kind: "node", id: "a", w: box.w, h: box.h }, "anchored to its block, at the block's size");
  }
  assert.equal((await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: flow.id } })).source, flow.source, "the diagram text is not changed");
  await undoLast(h.prisma, space);
  assert.equal((await readPage(h.prisma, page!.id)).elements.filter((element) => !element.isDeleted).length, 0, "one Undo takes the note away");
});

test("a diagram drawn the way the person draws: the habits they set, only then, and held", async () => {
  const { space } = await person();
  const ctx = ctxOf(space);
  const drawTool = drawingTools.find((entry) => entry.name === "hub_draw_like_me")!;
  const text = 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b';
  await assert.rejects(() => drawTool.prepare!(ctx, drawTool.input.parse({ title: "Flow", text })), /does not know how the person draws diagrams/);

  const profile = { ...hand(), diagram: { ...defaultStyleProfile().diagram, direction: "right" as const, edge: "elbow" as const, set: ["direction" as const, "edge" as const] } };
  await h.prisma.drawingStyleProfile.update({ where: { userId: space }, data: { profile: profile as object } });
  const prepared = await drawTool.prepare!(ctx, drawTool.input.parse({ title: "Flow", text }));
  assert.match(await drawTool.preview!(ctx, prepared as never), /the way you draw: laid out left to right, elbow edges/);
  const done = await h.prisma.$transaction((tx) => withUndoGroup(tx, { userId: space, actor: "agent", subject: drawTool.name }, () => drawTool.run({ ...ctx, tx }, prepared as never)));
  const made = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (done.result.data as { id: string }).id } });
  const parsed = parseDiagram(made.source).model;
  assert.equal(parsed.meta.direction, "right");
  assert.equal(parsed.meta.curve, "elbow");
  assert.deepEqual(Object.keys(parsed.nodes).sort(), ["a", "b"], "the person's blocks, untouched");
  assert.equal(drawTool.alwaysHold, true);

  // Learned from their diagrams: used as a set habit is, and a set one still wins.
  const learned = { ...hand(), diagram: { ...defaultStyleProfile().diagram, direction: "left" as const, edge: "curved" as const, shapes: ["rounded", "cylinder"], set: ["direction" as const], learned: ["edge" as const, "shapes" as const] } };
  await h.prisma.drawingStyleProfile.update({ where: { userId: space }, data: { profile: learned as object } });
  const again = await drawTool.prepare!(ctx, drawTool.input.parse({ title: "Learned", text: `${text}\nnode c "Store" shape cylinder` }));
  assert.match(await drawTool.preview!(ctx, again as never), /laid out right to left, curved edges, plain blocks drawn rounded/);
  const second = await h.prisma.$transaction((tx) => withUndoGroup(tx, { userId: space, actor: "agent", subject: drawTool.name }, () => drawTool.run({ ...ctx, tx }, again as never)));
  const shaped = parseDiagram((await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: (second.result.data as { id: string }).id } })).source).model;
  assert.equal(shaped.meta.curve, "curved");
  assert.equal(shaped.nodes.a?.shape, "rounded", "a plain block takes the shape the person uses most");
  assert.equal(shaped.nodes.c?.shape, "cylinder", "a shape the text chose stays");
});
