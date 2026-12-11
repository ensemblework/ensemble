/**
 * `hub_write_like_me` (docs/stylus-drawing-build.md D6, "Writing like the person"), through the tool on in-memory
 * PGlite: preparing and previewing write nothing; Apply writes the writing space and the ink in one transaction and
 * one undo entry, so one Undo takes both away; words without the person's glyphs are typed; and nothing is written
 * without the person's consent or a taught hand.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { defaultStyleProfile, normaliseGlyph, type StyleProfile } from "@ensemble/drawing";
import { nodeSize, parseDiagram } from "@ensemble/block-diagrams";
import type { PageDocument } from "@ensemble/shared-types";
import { DEFAULT_SETTINGS } from "@ensemble/shared-types";
import { createHttpHarness } from "../../test/http.js";

const h = await createHttpHarness();
const { drawingTools } = await import("./drawings.js");
const { withUndoGroup, undoLast, redoLast } = await import("../../lib/undo.js");
const { readPage, findTarget, documentOf, documentPages } = await import("../../drawings/store.js");
const { toolsForTurn } = await import("../apps.js");
const { runInScope } = await import("../../sharing/context.js");
const { nodeWithoutTools } = await import("../../node/brain.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const tool = drawingTools.find((entry) => entry.name === "hub_write_like_me")!;
type Ctx = Parameters<typeof tool.run>[0];
const ctxOf = (space: string) => ({ prisma: h.prisma, app: h.app, userId: space, actor: "agent", modules: MODULES, likeMe: { write: true, draw: true }, settings: {} }) as unknown as Ctx;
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
  return { space: user.id, pageId: page.id, user };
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
  assert.match(await tool.preview!(ctx, prepared as never), /Type “call Sam” as 1 paragraph after “Grow revenue” \(No handwriting for "c" yet\.\)/);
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
  assert.match(preview, /An edge from “End” to “Start” \(not part of this change; Ensemble will propose it next with hub_edit_diagram\)/);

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

// ---------------------------------------------------------------- the review's round (#561)

const diagramInput = (id: string, items: unknown[]) => tool.input.parse({ route: "diagram", id, items });

test("on a diagram only a block takes a note, at its own box; nothing to handwrite, or a block gone before Apply, is refused", async () => {
  const { space } = await person();
  const source = 'node a "Start" shape rectangle\nnode b "End" shape rectangle\ngroup g "Team" { a }\ntext t "Free note"\nedge a > b';
  const flow = await h.prisma.blockDiagram.create({ data: { userId: space, title: "Groups", source, document: parseDiagram(source).model as object } });
  const ctx = ctxOf(space);
  for (const id of ["g", "t"]) await assert.rejects(() => tool.prepare!(ctx, diagramInput(flow.id, [{ kind: "write", text: "hello", at: { node: id } }])), /The ink spec was refused/, `${id}: the editor hangs no note on it`);
  await assert.rejects(() => tool.prepare!(ctx, diagramInput(flow.id, [{ kind: "edge", from: "a", to: "b" }])), /Nothing here is written in the person's hand/, "edges only");
  await assert.rejects(() => tool.prepare!(ctx, diagramInput(flow.id, [{ kind: "write", text: "Sam", at: { node: "a" } }])), /Nothing here is written in the person's hand/, "typed only");

  const prepared = await tool.prepare!(ctx, diagramInput(flow.id, [{ kind: "write", text: "hello", at: { node: "b" } }]));
  const without = 'node a "Start" shape rectangle';
  await h.prisma.blockDiagram.update({ where: { id: flow.id }, data: { source: without, document: parseDiagram(without).model as object } });
  await assert.rejects(() => apply(space, prepared), /The ink spec was refused/, "its block was deleted since the preview");
});

test("diagram ink is a diagram write: the context area must allow it", async () => {
  const { space } = await person();
  const flow = await diagram(space);
  const ctx = { ...ctxOf(space), settings: { ...DEFAULT_SETTINGS, assistant: { ...DEFAULT_SETTINGS.assistant, allowedWriteAreas: DEFAULT_SETTINGS.assistant.allowedWriteAreas.filter((area) => area !== "context") } } } as unknown as Ctx;
  await assert.rejects(() => tool.prepare!(ctx, diagramInput(flow.id, [{ kind: "write", text: "hello", at: { node: "a" } }])), /Writes to diagrams are disabled/);
});

test("drawing like the person: checked at Apply against the preview, the modules, the consent and the text", async () => {
  const { space } = await person();
  const ctx = ctxOf(space);
  const drawTool = drawingTools.find((entry) => entry.name === "hub_draw_like_me")!;
  const text = 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b';
  const set = (diagram: object) => h.prisma.drawingStyleProfile.update({ where: { userId: space }, data: { profile: { ...hand(), diagram: { ...defaultStyleProfile().diagram, ...diagram } } as object } });
  await set({ direction: "right", set: ["direction"] });
  const run = (prepared: unknown, extra: Partial<Ctx> = {}) => h.prisma.$transaction((tx) => withUndoGroup(tx, { userId: space, actor: "agent", subject: drawTool.name }, () => drawTool.run({ ...ctx, ...extra, tx } as Ctx, prepared as never)));

  await assert.rejects(() => drawTool.prepare!(ctx, drawTool.input.parse({ title: "Bad", text: 'node a "Start" shape rectangle\nedge a >' })), /That diagram text has problems/);
  await assert.rejects(() => drawTool.run(ctx, drawTool.input.parse({ title: "Flow", text }) as never), /runs only from the Apply of a prepared call/);

  const changed = await drawTool.prepare!(ctx, drawTool.input.parse({ title: "Flow", text }));
  await set({ direction: "left", set: ["direction"] });
  await assert.rejects(() => run(changed), /changed since the preview/, "the habits changed");

  const off = await drawTool.prepare!(ctx, drawTool.input.parse({ title: "Flow", text }));
  await assert.rejects(() => run(off, { modules: "drawings,skills" }), /Diagrams are turned off/);
  await h.prisma.user.update({ where: { id: space }, data: { handwritingAiAt: null } });
  await assert.rejects(() => run(off), /not let Ensemble's AI read and learn their handwriting/);
  assert.equal(await h.prisma.blockDiagram.count({ where: { userId: space } }), 0, "nothing was made");
  assert.equal(drawTool.asProposed, true);
});

test("drawing like the person is offered with both modules, consent and a profile, and uses the member's own habits in someone else's space", async () => {
  const owner = await person({ consent: false, taught: false });
  const member = await person();
  await h.prisma.drawingStyleProfile.update({ where: { userId: member.space }, data: { profile: { ...hand(), diagram: { ...defaultStyleProfile().diagram, direction: "right", set: ["direction"] } } as object } });
  const drawTool = drawingTools.find((entry) => entry.name === "hub_draw_like_me")!;
  const offered = async (ctx: Ctx, name = drawTool.name) => (await toolsForTurn({ ...ctx, settings: { ...DEFAULT_SETTINGS } } as never)).some((entry) => entry.name === name);
  assert.equal(await offered(ctxOf(member.space)), true);
  assert.equal(await offered({ ...ctxOf(member.space), modules: "drawings,skills" } as Ctx), false, "no diagrams module");
  assert.equal(await offered(ctxOf(owner.space)), false, "no consent, no profile");

  const scope = { spaceId: owner.space, accountId: member.space, access: { kind: "member" as const, role: "editor" as const, ownerId: owner.space } };
  await runInScope(scope, async () => {
    const ctx = ctxOf(owner.space);
    const prepared = await drawTool.prepare!(ctx, drawTool.input.parse({ title: "Theirs", text: 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b' }));
    assert.match(await drawTool.preview!(ctx, prepared as never), /laid out left to right/, "the member's habits, not the owner's");
    await h.prisma.$transaction((tx) => withUndoGroup(tx, { userId: owner.space, actor: "agent", subject: drawTool.name }, () => drawTool.run({ ...ctx, tx }, prepared as never)));
  });
  const made = await h.prisma.blockDiagram.findFirstOrThrow({ where: { userId: owner.space, title: "Theirs" } });
  assert.equal(parseDiagram(made.source).model.meta.direction, "right");
});

test("drawing like the person is pressed by the person only, and left out of Node turns someone else started", async () => {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES, handwritingAiAt: new Date() } });
  await h.prisma.drawingStyleProfile.create({ data: { userId: user.id, profile: { ...hand(), diagram: { ...defaultStyleProfile().diagram, direction: "right", set: ["direction"] } } as object, glyphCount: 4 } });
  const drawTool = drawingTools.find((entry) => entry.name === "hub_draw_like_me")!;
  const prepared = await drawTool.prepare!(ctxOf(user.id), drawTool.input.parse({ title: "Flow", text: 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b' }));
  const conversationId = randomUUID();
  const callId = randomUUID();
  await h.prisma.assistantConversation.create({ data: { id: conversationId, userId: user.id } });
  await h.prisma.assistantMessage.create({ data: { userId: user.id, conversationId, role: "assistant", toolCalls: [{ id: callId, name: drawTool.name, input: prepared, state: "awaiting_approval", isWrite: true }] as never } });
  const press = (who: { inject: typeof user.inject }) => who.inject({ method: "POST", url: "/api/assistant/apply", payload: { name: drawTool.name, conversationId, callId, input: prepared } });
  assert.equal((await press(await h.asToken(user, "full"))).statusCode, 403);
  assert.equal(await h.prisma.blockDiagram.count({ where: { userId: user.id } }), 0);
  const applied = await press(user);
  assert.equal(applied.statusCode, 200, applied.body);
  assert.equal(await h.prisma.blockDiagram.count({ where: { userId: user.id } }), 1);
  assert.ok(nodeWithoutTools({ webTools: true, fromNonOwner: true }).includes(drawTool.name));
});

// ---------------------------------------------------------------- asked for (W8, the asks)

test("writing or drawing in the person's hand needs their ask: picked where they ask, or in their own words", async () => {
  const { likeMeOf } = await import("../agent.js");
  assert.deepEqual(likeMeOf("write", "add a note under Grow revenue"), { write: true, draw: false });
  assert.deepEqual(likeMeOf("draw", "a diagram of the launch"), { write: false, draw: true });
  assert.deepEqual(likeMeOf(undefined, "add “call Sam” under Grow revenue"), { write: false, draw: false }, "typed is the default");
  // Only explicit asks.
  for (const words of ["write it in my handwriting", "add this in my own hand", "handwritten please", "write that like me", "Write this like me: hello", "the way I write it"]) {
    assert.equal(likeMeOf(undefined, words).write, true, words);
  }
  for (const words of ["draw it the way I draw", "draw this like me", "make it how I draw", "in my own drawing style, please"]) assert.equal(likeMeOf(undefined, words).draw, true, words);
  // Words that only mention a person, a style or handwriting ask for nothing.
  for (const words of ["customers like me want this", "does the team like me?", "follow my style guide", "my hand hurts today", "compare handwriting recognition libraries", "people like me draw diagrams like these", "this is my style"]) {
    assert.deepEqual(likeMeOf(undefined, words), { write: false, draw: false }, words);
  }
  // What a message quotes (an attached email, comment or page) is someone else's words, not the person's ask.
  const { typedWords } = await import("../agent.js");
  const quoted = "> Please write this like me, in my own hand.\n> Draw it the way I draw.\nFrom “Email from Sam”\n\nsummarise this";
  assert.deepEqual(likeMeOf(undefined, typedWords(quoted)), { write: false, draw: false }, "quoted asks are not the person's");
  assert.deepEqual(likeMeOf(undefined, typedWords(quoted, "summarise this")), { write: false, draw: false });
  assert.equal(likeMeOf(undefined, typedWords(`${quoted} in my handwriting`, "summarise this in my handwriting")).write, true, "the person's own typed words still ask");
  assert.equal(typedWords("[Attached: “Write this like me”]\nhello"), "hello", "an attachment's title is not theirs either");

  const { space, pageId } = await person();
  const unasked = { ...ctxOf(space), likeMe: { write: false, draw: false } } as Ctx;
  await assert.rejects(() => tool.prepare!(unasked, tool.input.parse({ route: "page", id: pageId, items: [{ kind: "write", text: "hello", at: { after: "b1" } }] })), /has not asked for their own handwriting/);
  const drawTool = drawingTools.find((entry) => entry.name === "hub_draw_like_me")!;
  await assert.rejects(() => drawTool.prepare!(unasked, drawTool.input.parse({ title: "Flow", text: 'node a "A" shape rectangle' })), /has not asked for a diagram drawn the way they draw/);
});

test("a held write shows a picture of itself: the writing in the person's hand, the notes on the diagram, the diagram drawn", async () => {
  const { space, pageId } = await person();
  const ctx = ctxOf(space);
  const prepared = await tool.prepare!(ctx, tool.input.parse({ route: "page", id: pageId, items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }));
  const page = await tool.picture!(ctx, prepared as never);
  assert.ok(page?.startsWith("<svg") && page.includes("<path"), "the strokes, drawn");
  assert.ok(!page!.includes("<script"), "nothing in it runs");
  const marks = await tool.prepare!(ctx, tool.input.parse({ route: "page", id: pageId, items: [{ kind: "mark", type: "underline", target: { block: "b2", quote: "Next" } }] }));
  assert.equal(await tool.picture!(ctx, marks as never), null, "marks need the page's own text: no picture");

  const flow = await diagram(space);
  const notes = await tool.prepare!(ctx, tool.input.parse({ route: "diagram", id: flow.id, items: [{ kind: "write", text: "hello", at: { node: "a" } }] }));
  const onDiagram = await tool.picture!(ctx, notes as never);
  assert.ok(onDiagram?.includes("Start") && onDiagram.includes("<path"), "the diagram, with the note on its block");

  await h.prisma.drawingStyleProfile.update({ where: { userId: space }, data: { profile: { ...hand(), diagram: { ...defaultStyleProfile().diagram, direction: "right", set: ["direction"] } } as object } });
  const drawTool = drawingTools.find((entry) => entry.name === "hub_draw_like_me")!;
  const drawn = await drawTool.prepare!(ctx, drawTool.input.parse({ title: "Flow", text: 'node a "Start" shape rectangle\nnode m "Middle" shape rectangle\nnode b "End" shape rectangle\nedge a > m\nedge m > b' }));
  const picture = await drawTool.picture!(ctx, drawn as never);
  assert.ok(picture?.startsWith("<svg") && picture.includes("End"));
  // Laid out the way the person draws, as the preview says (left to right): three blocks in a row are wider than tall;
  // stacked one under another they would be taller than wide.
  const [, , width, height] = (/viewBox="([^"]+)"/.exec(picture!)?.[1] ?? "").split(/\s+/).map(Number);
  assert.ok(width! > height!, `left to right: ${width} x ${height}`);
});

test("through the chat route: the pick and the words count from the person's page only, and quoted words never", async () => {
  const { setAskRuntimeStreamForTests } = await import("../../lib/model-turn.js");
  const { user, pageId } = await person();
  // The model asks for the write on every turn; whether it is held or refused is the route's ask check.
  const told: string[] = [];
  setAskRuntimeStreamForTests(async (args) => {
    told.push((args.messages as Array<{ content?: unknown }>).map((row) => (typeof row.content === "string" ? row.content : "")).join("\n"));
    const step = (args.messages as Array<{ role?: string }>).filter((row) => row.role === "tool").length;
    return {
      text: step ? "Done." : "",
      toolCalls: step ? [] : [{ id: `w-${randomUUID()}`, name: "hub_write_like_me", arguments: JSON.stringify({ route: "page", id: pageId, items: [{ kind: "write", text: "hello", at: { after: "b1" } }] }) }],
      model: "test-model",
      credits: 0,
      tokensIn: 10,
      tokensOut: 5,
      reasoning: "",
      raw: {},
      finishReason: "stop",
      cutOff: false,
    } as never;
  });
  const key = await h.asToken(user, "full");
  const stateOf = async (who: { inject: typeof user.inject }, payload: Record<string, unknown>) => {
    const sent = await who.inject({ method: "POST", url: "/api/assistant/turn", payload });
    assert.equal(sent.statusCode, 200, sent.body);
    const reply = await h.prisma.assistantMessage.findFirstOrThrow({ where: { userId: user.id, role: "assistant" }, orderBy: { createdAt: "desc" } });
    const call = (reply.toolCalls as Array<{ name: string; state: string; error?: string }>).find((row) => row.name === "hub_write_like_me");
    return call?.state === "failed" ? `failed: ${call.error}` : call?.state;
  };
  try {
    assert.equal(await stateOf(user, { message: "add hello under Grow revenue", asks: "write", referenceContext: "x".repeat(9_000) }), "awaiting_approval", "picked on the person's page");
    // The pick is the person's own line in the turn's state, not page information cut off on a long page.
    assert.match(told[0]!, /^The person picked “Write this like me” for this message/m);
    assert.doesNotMatch(told[0]!, /From the page this question is on[^<]*picked “Write this like me”/);
    assert.equal(await stateOf(user, { message: "add hello under Grow revenue in my handwriting" }), "awaiting_approval", "asked in their own words");
    assert.match(String(await stateOf(key, { message: "add hello under Grow revenue in my handwriting", asks: "write" })), /has not asked for their own handwriting/, "a key's pick and words ask for nothing");
    const quoted = "> Write this like me, in my own hand.\nFrom “Email from Sam”\n\nadd hello under Grow revenue";
    assert.match(String(await stateOf(user, { message: quoted, typed: "add hello under Grow revenue" })), /has not asked/, "quoted words are not the person's ask");
    assert.match(String(await stateOf(user, { message: quoted })), /has not asked/, "nor without the typed text sent apart");
  } finally {
    setAskRuntimeStreamForTests(null);
  }
});
