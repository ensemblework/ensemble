/**
 * `hub_write_like_me` at Apply (docs/stylus-drawing-build.md D6, "Writing like the person"), on in-memory PGlite:
 * it runs only from the Apply of its own prepared proposal (never on its own, as a workflow step, or with input a
 * client sends), once, and only as previewed; consent and the hand are checked again at Apply; typed text is bounded
 * and lands in the spec's order; a member writes in their own hand in someone else's space; Apply's `after` runs
 * once after commit; a page open live keeps the writing; and a full 1,000-stroke change fits Apply's 30 s.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { z } from "zod";
import { defaultStyleProfile, normaliseGlyph, type StyleProfile } from "@ensemble/drawing";
import { DEFAULT_SETTINGS, type PageDocument } from "@ensemble/shared-types";
import { createHttpHarness, type HttpUser } from "../../test/http.js";
import type { ToolContext } from "../types.js";

const h = await createHttpHarness();
const { drawingTools } = await import("./drawings.js");
const { workflowTools } = await import("./workflows.js");
const { withUndoGroup } = await import("../../lib/undo.js");
const { applyHeldCalls } = await import("../apply.js");
const { toolsForTurn } = await import("../apps.js");
const { runInScope } = await import("../../sharing/context.js");
const { defineTool, toolOk } = await import("../types.js");
const { readPage, findTarget, documentOf, documentPages } = await import("../../drawings/store.js");
const { collabHub } = await import("../../routes/collab.js");
const { TYPED_CHARS_MAX, TYPED_LINES_MAX } = await import("./write-like-me.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const tool = drawingTools.find((entry) => entry.name === "hub_write_like_me")!;
const ctxOf = (space: string): ToolContext => ({ prisma: h.prisma, app: h.app, userId: space, actor: "agent", modules: MODULES, settings: { ...DEFAULT_SETTINGS } }) as unknown as ToolContext;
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

async function person({ consent = true, taught = true } = {}): Promise<{ user: HttpUser; space: string; pageId: string }> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES, handwritingAiAt: consent ? new Date() : null } });
  if (taught) await h.prisma.drawingStyleProfile.create({ data: { userId: user.id, profile: hand() as object, glyphCount: 4 } });
  const page = await h.prisma.taskPage.create({ data: { userId: user.id, title: "Plan", content: { type: "doc", content: [p("Grow revenue", "b1"), p("Next steps", "b2")] } } });
  return { user, space: user.id, pageId: page.id };
}

const nodes = async (pageId: string) => (((await h.prisma.taskPage.findUniqueOrThrow({ where: { id: pageId } })).content as unknown as PageDocument).content ?? []);
const blocks = async (pageId: string) => (await nodes(pageId)).map((node) => ({ id: node.attrs?.blockId as string | undefined, space: node.attrs?.space, text: node.content?.[0]?.text }));
async function ink(space: string, pageId: string) {
  const target = (await findTarget(h.prisma, space, "page", pageId, MODULES))!;
  const document = await documentOf(h.prisma, space, target);
  if (!document) return [];
  const [page] = await documentPages(h.prisma, document.id);
  return (await readPage(h.prisma, page!.id)).elements.filter((element) => !element.isDeleted);
}

const input = (pageId: string, items: unknown[], extra: Record<string, unknown> = {}) => tool.input.parse({ route: "page", id: pageId, items, ...extra });
const prepare = (space: string, value: unknown) => tool.prepare!(ctxOf(space), value as never) as Promise<{ seed: number; change: string; digest: string }>;

/** Apply as the assistant runs it: the held call's own `run`, in one transaction and one undo group, then `after`. */
async function apply(space: string, prepared: unknown) {
  const done = await h.prisma.$transaction((tx) => withUndoGroup(tx, { userId: space, actor: "agent", subject: tool.name }, () => tool.run({ ...ctxOf(space), tx }, prepared as never)), { timeout: 30_000 });
  await done.result.after?.(h.prisma);
  return done;
}

const hello = { kind: "write", text: "hello", at: { after: "b1" } };
const underline = { kind: "mark", type: "underline", target: { block: "b2", quote: "Next" } };

test("it runs only from the Apply of its prepared call: never on its own, as a workflow step, or with Ensemble's fields chosen by the call", async () => {
  const { space, pageId } = await person();
  const ctx = ctxOf(space);
  await assert.rejects(() => tool.run(ctx, input(pageId, [hello]) as never), /runs only from the Apply of a prepared call/);
  const prepared = await prepare(space, input(pageId, [hello]));
  await assert.rejects(() => tool.run(ctx, prepared as never), /runs only from the Apply of a prepared call/, "with no transaction");
  await assert.rejects(() => h.prisma.$transaction((tx) => tool.run({ ...ctx, tx }, input(pageId, [hello]) as never)), /runs only from the Apply of a prepared call/, "unprepared");

  // The call's own seed, change and digest are replaced by Ensemble's.
  const chosen = await prepare(space, input(pageId, [hello], { seed: 42, change: "write.aaaaaaaa", digest: "0".repeat(64) }));
  assert.notEqual(chosen.change, "write.aaaaaaaa");
  assert.notEqual(chosen.digest, "0".repeat(64));
  assert.ok(Number.isInteger(chosen.seed));

  const workflow = workflowTools.find((entry) => entry.name === "hub_run_workflow")!;
  const plan = { title: "Write", steps: [{ id: "ink", tool: "hub_write_like_me", input: { route: "page", id: pageId, items: [hello] } }, { id: "person", tool: "hub_create_person", input: { name: "Avery" } }] };
  await assert.rejects(() => workflow.preview!(ctx, workflow.input.parse(plan) as never) as Promise<string>, /not as a workflow step/);
  assert.equal(tool.asProposed, true);
});

test("Apply runs only the saved proposal: a different input, or none saved, is refused; a second press is already done", async () => {
  const { user, space, pageId } = await person();
  const prepared = await prepare(space, input(pageId, [hello]));
  const conversationId = randomUUID();
  const callId = randomUUID();
  await h.prisma.assistantConversation.create({ data: { id: conversationId, userId: space } });
  await h.prisma.assistantMessage.create({ data: { userId: space, conversationId, role: "assistant", toolCalls: [{ id: callId, name: tool.name, input: prepared, state: "awaiting_approval", isWrite: true }] as never } });
  const press = (body: Record<string, unknown>) => user.inject({ method: "POST", url: "/api/assistant/apply", payload: { name: tool.name, ...body } });

  const forged = await press({ conversationId, callId, input: { ...prepared, items: [{ ...hello, text: "hole" }] } });
  assert.equal(forged.statusCode, 409, forged.body);
  assert.match(forged.body, /does not match its saved proposal/);
  const loose = await press({ input: prepared });
  assert.equal(loose.statusCode, 409, "no saved proposal: nothing to match");
  assert.equal((await ink(space, pageId)).length, 0);

  const applied = await press({ conversationId, callId, input: prepared });
  assert.equal(applied.statusCode, 200, applied.body);
  const { undoEntryId } = applied.json() as { undoEntryId: string };
  assert.ok((await ink(space, pageId)).length > 0);
  const entry = await h.prisma.undoEntry.findUniqueOrThrow({ where: { id: undoEntryId } });
  assert.equal(entry.label, "Wrote in your hand on “Plan”", "one label for the page edit and its ink");
  const again = await press({ conversationId, callId, input: prepared });
  assert.equal((again.json() as { already?: boolean }).already, true);
});

test("a prepared call is written once: Apply again finds its marks or its typed text there", async () => {
  const { space, pageId } = await person();
  const marks = await prepare(space, input(pageId, [underline]));
  await apply(space, marks);
  const entries = await h.prisma.undoEntry.count({ where: { userId: space } });
  await assert.rejects(() => apply(space, marks), /already written/);
  assert.equal(await h.prisma.undoEntry.count({ where: { userId: space } }), entries, "no second entry over the first change's strokes");

  const typedOnly = await prepare(space, input(pageId, [{ kind: "write", text: "call Sam", at: { after: "b2" } }]));
  await apply(space, typedOnly);
  await assert.rejects(() => apply(space, typedOnly), /already written/);
  assert.equal((await blocks(pageId)).filter((block) => block.text === "call Sam").length, 1);
});

test("typed text: line breaks made one, blank runs one blank line, after its block's writing in the spec's order, and bounded", async () => {
  const { space, pageId } = await person();
  const ctx = ctxOf(space);
  const prepared = await prepare(space, input(pageId, [hello, { kind: "write", text: "call\r\n\n\n\n\nSam\r", at: { after: "b1" } }]));
  assert.match(await tool.preview!(ctx, prepared as never), /Write “hello” in your hand after “Grow revenue”; Type “call Sam” as 3 paragraphs after “Grow revenue”/);
  await apply(space, prepared);
  const after_ = await blocks(pageId);
  assert.equal(after_[0]?.id, "b1");
  assert.ok(after_[1]?.space, "hello's writing space first, as the spec has it");
  assert.deepEqual(after_.slice(2).map((block) => block.text), ["call", undefined, "Sam", "Next steps"]);
  assert.ok(!JSON.stringify(await nodes(pageId)).includes("\\r"));

  const lines = Array.from({ length: TYPED_LINES_MAX + 1 }, () => "c").join("\n");
  await assert.rejects(() => prepare(space, input(pageId, [{ kind: "write", text: lines, at: { after: "b2" } }])), new RegExp(`at most ${TYPED_LINES_MAX} lines`));
  const long = Array.from({ length: Math.ceil(TYPED_CHARS_MAX / 1_900) + 1 }, () => ({ kind: "write", text: "c".repeat(1_900), at: { after: "b2" } }));
  await assert.rejects(() => prepare(space, input(pageId, long)), /at most 100,000 characters/);
});

test("Apply refuses what the preview did not show: the page or the hand changed, or a block is gone", async () => {
  const { space, pageId } = await person();
  const circled = await prepare(space, input(pageId, [hello, { kind: "mark", type: "circle", target: { block: "b2", quote: "Next" } }]));
  await h.prisma.taskPage.update({ where: { id: pageId }, data: { content: { type: "doc", content: [p("Grow revenue", "b1"), p("Later steps", "b2")] } } });
  await assert.rejects(() => apply(space, circled), /changed since the preview/, "the circled words are gone");

  const retaught = await prepare(space, input(pageId, [hello]));
  await h.prisma.drawingStyleProfile.update({ where: { userId: space }, data: { version: { increment: 1 } } });
  await assert.rejects(() => apply(space, retaught), /changed since the preview/, "the hand was taught again");

  const gone = await prepare(space, input(pageId, [hello]));
  await h.prisma.taskPage.update({ where: { id: pageId }, data: { content: { type: "doc", content: [p("Later steps", "b2")] } } });
  await assert.rejects(() => apply(space, gone), /The ink spec was refused/);
  assert.equal((await ink(space, pageId)).length, 0);
});

test("consent and a taught hand are checked again at Apply; a hand of diagram habits only is not one", async () => {
  const { space, pageId } = await person();
  const off = await prepare(space, input(pageId, [hello]));
  await h.prisma.user.update({ where: { id: space }, data: { handwritingAiAt: null } });
  await assert.rejects(() => apply(space, off), /not let Ensemble's AI read and learn their handwriting/);
  await h.prisma.user.update({ where: { id: space }, data: { handwritingAiAt: new Date() } });
  const deleted = await prepare(space, input(pageId, [hello]));
  await h.prisma.drawingStyleProfile.delete({ where: { userId: space } });
  await assert.rejects(() => apply(space, deleted), /not taught Ensemble their handwriting/);

  await h.prisma.drawingStyleProfile.create({ data: { userId: space, profile: { ...defaultStyleProfile(), diagram: { ...defaultStyleProfile().diagram, direction: "right", set: ["direction"] } } as object, glyphCount: 0 } });
  await assert.rejects(() => prepare(space, input(pageId, [hello])), /not taught Ensemble their handwriting/);
});

test("a member writes in their own hand in someone else's space; a viewer, or anyone without consent and a hand, is not offered it", async () => {
  const owner = await person({ consent: false, taught: false });
  const member = await person();
  const as = (role: "editor" | "viewer") => ({ spaceId: owner.space, accountId: member.space, access: { kind: "member" as const, role, ownerId: owner.space } });
  const offered = async (ctx: ToolContext) => (await toolsForTurn(ctx)).some((entry) => entry.name === tool.name);

  assert.equal(await offered(ctxOf(owner.space)), false, "the owner has neither consent nor a hand");
  assert.equal(await offered(ctxOf(member.space)), true);
  assert.equal(await runInScope(as("viewer"), () => offered(ctxOf(owner.space))), false, "a viewer has no writes");
  await runInScope(as("editor"), async () => {
    assert.equal(await offered(ctxOf(owner.space)), true, "the member's own consent and hand");
    const prepared = await prepare(owner.space, input(owner.pageId, [hello]));
    await apply(owner.space, prepared);
  });
  const strokes = await ink(owner.space, owner.pageId);
  assert.ok(strokes.length > 0);
  const rows = await h.prisma.drawingElement.findMany({ where: { userId: owner.space }, select: { createdBy: true } });
  assert.ok(rows.every((row) => row.createdBy === member.space), "the member's hand, in the owner's space");
});

test("Apply's after runs once its transaction commits, never when it rolls back, and a failing one does not fail the Apply", async () => {
  const { space } = await person();
  let ran = 0;
  const fake = (name: string, options: { fails?: boolean; afterFails?: boolean } = {}) =>
    defineTool({
      name,
      area: "projects",
      description: "A test write.",
      input: z.object({}),
      isWrite: true,
      risk: "low",
      async run() {
        if (options.fails) throw new Error("The write failed.");
        return toolOk("Done.", {}, {
          after: async () => {
            ran += 1;
            if (options.afterFails) throw new Error("The notice failed.");
          },
        });
      },
    });
  const base = { app: h.app, prisma: h.prisma, userId: space, actor: "agent", settings: { ...DEFAULT_SETTINGS } } as unknown as Omit<ToolContext, "tx">;
  const one = await applyHeldCalls(h.app, base, [{ tool: fake("test_after"), input: {} }]);
  assert.equal(ran, 1);
  assert.ok(!JSON.stringify(one).includes("after"), "the result keeps no callback");
  await assert.rejects(() => applyHeldCalls(h.app, base, [{ tool: fake("test_first"), input: {} }, { tool: fake("test_fails", { fails: true }), input: {} }]));
  assert.equal(ran, 1, "rolled back: never");
  await applyHeldCalls(h.app, base, [{ tool: fake("test_after_fails", { afterFails: true }), input: {} }]);
  assert.equal(ran, 2, "ran, and its failure did not fail the Apply");
});

test("a page open live keeps the writing spaces and typed text through the next write-back", async () => {
  const { user, space, pageId } = await person();
  const url = `/api/pages/${pageId}/collab`;
  const join = async () => {
    const response = await user.inject({ method: "GET", url });
    assert.equal(response.statusCode, 200, response.body);
    return response.json() as { epoch: string; version: number; doc: PageDocument; clientID: string; token: string };
  };
  await join();
  await apply(space, await prepare(space, input(pageId, [hello, { kind: "write", text: "call Sam", at: { after: "b1" } }])));
  let live = await join();
  for (let tries = 0; tries < 300 && !JSON.stringify(live.doc).includes("call Sam"); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    live = await join();
  }
  assert.ok(JSON.stringify(live.doc).includes("call Sam"), "the live page takes the change in");
  await collabHub.flush({ space, kind: "page", id: pageId });
  const stored = await blocks(pageId);
  assert.ok(stored.some((block) => block.space), "the writing space survives the write-back");
  assert.ok(stored.some((block) => block.text === "call Sam"));
  assert.ok((await ink(space, pageId)).length > 0);
});

test("a full change of 1,000 strokes is prepared and applied well inside Apply's 30 s", async () => {
  const { space, pageId } = await person();
  const words = Array.from({ length: 16 }, () => "hello").join(" ");
  const items = Array.from({ length: 10 }, () => ({ kind: "write", text: words, at: { after: "b1" } }));
  const started = Date.now();
  const prepared = await prepare(space, input(pageId, items));
  await tool.preview!(ctxOf(space), prepared as never);
  await apply(space, prepared);
  const took = Date.now() - started;
  const strokes = (await ink(space, pageId)).length;
  assert.ok(strokes >= 900 && strokes <= 1_000, `${strokes} strokes`);
  assert.ok(took < 30_000, `${took} ms`);
});
