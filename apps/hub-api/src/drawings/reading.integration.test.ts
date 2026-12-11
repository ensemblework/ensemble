/**
 * Reading ink as an agent (docs/stylus-drawing-build.md, D6 "Consent" and "Reading"), through the whole app on
 * in-memory PGlite: the text view of a page with marks and handwriting, the consent setting (off by default,
 * only from a signed-in page, deleting what was read when turned off), the reading cache and its invalidation,
 * access from another space and through a single shared item, whiteboards, diagrams and files as text, Hub
 * search by ink, and account export and deletion.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { newFreedraw, touch, type FreedrawElement, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { setHandwritingReaderForTests } = await import("./transcribe.js");
const { copyInk, createWhiteboard, documentForTarget, findTarget, sweepLostInk, writeElements } = await import("./store.js");
const { answerContextTool } = await import("../workspace/context-tools.js");
const { drawingTools } = await import("../assistant/tools/drawings.js");
const { rankedSearch } = await import("../context/graph/search.js");
const { recordContent } = await import("../workspace/mentioned.js");
const { readItem } = await import("../bridge/service.js");
const { runInScope } = await import("../sharing/context.js");
const { exportAccountData, deleteAccountData } = await import("../lib/account-data.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";

/** Every picture the stand-in reader was given, and what it answers. `during` runs while it reads. */
const seen: Uint8Array[][] = [];
let answer = "call Sam about the budget";
let during: (() => Promise<void>) | null = null;
setHandwritingReaderForTests(async (pictures) => {
  seen.push(pictures);
  if (during) await during();
  for (const png of pictures) assert.deepEqual([...png.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], "the reader gets PNGs");
  return pictures.map(() => answer);
});
after(() => setHandwritingReaderForTests(null));

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
  return user;
}

type Ctx = Parameters<(typeof drawingTools)[number]["run"]>[0];
const ctx = (space: string, modules = MODULES) => ({ prisma: h.prisma, app: h.app, userId: space, actor: "agent", modules, settings: {} }) as unknown as Ctx;
const tool = (name: string) => drawingTools.find((entry) => entry.name === name)!;
type View = { text: string; strokes: number; handwriting: { groups: number; read: number; notAllowed: number; later: number; skipped: number }; ref: string; path: string | null; pictureNote?: string | null };
const get = async (space: string, input: Record<string, unknown>) => {
  const result = await tool("hub_get_drawing").run(ctx(space), tool("hub_get_drawing").input.parse(input));
  return { ...(result.data as View), pictures: result.pictures };
};
const list = async (space: string, input: Record<string, unknown> = {}) => ((await tool("hub_list_drawings").run(ctx(space), input)).data as { drawings: Array<{ kind: string; id: string; title: string; strokes: number; ref: string; path: string }> }).drawings;

const p = (text: string, blockId: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { blockId, ...attrs }, content: text ? [{ type: "text", text }] : [] });

function loop(cx: number, cy: number, rx: number, ry: number): Array<[number, number]> {
  return Array.from({ length: 33 }, (_, i) => [cx + rx * Math.cos((i / 32) * 2 * Math.PI), cy + ry * Math.sin((i / 32) * 2 * Math.PI)] as [number, number]);
}
const mark = (id: string, block: string, quote: string, points: Array<[number, number]>, role?: "highlighter") =>
  newFreedraw({ id, x: 0, y: 0, points, customData: { ensemble: { anchor: { kind: "text", block, quote, start: 0, end: quote.length, lines: 1, w: 80, h: 20 }, ...(role ? { role } : {}) } } }) as FreedrawElement;
const hand = (id: string, x: number, y: number, block = "s1") =>
  newFreedraw({ id, x, y, points: [[0, 0], [6, 10], [12, 0], [18, 10], [24, 0]], pressures: [0.4, 0.5, 0.5, 0.6, 0.4], customData: { ensemble: { anchor: { kind: "block", id: block }, w: 640 } } }) as FreedrawElement;

/** Ink written as `account` on `space`'s target, through the store (its `updated_by` is that account). */
async function ink(space: string, account: string, route: "page" | "diagram" | "file" | "whiteboard", id: string, elements: StoredElement[], pages?: Array<{ width: number; height: number }>, pageIndex = 0) {
  const target = (await findTarget(h.prisma, space, route, id, MODULES))!;
  const made = await documentForTarget(h.prisma, { space, account, target, pages });
  const page = made.pages[pageIndex]!;
  await writeElements(h.prisma, { space, account, pageId: page.id, documentId: made.document.id, targetKind: target.kind, elements, refused: [] });
  return { documentId: made.document.id, pageId: page.id };
}

async function notes(owner: HttpUser, title = "Q3 plan") {
  const page = await h.prisma.taskPage.create({
    data: { userId: owner.id, title, content: { type: "doc", content: [p("Grow revenue by 20% this year.", "b1"), p("", "s1", { space: 0.6 }), p("Next steps", "b2")] } },
  });
  return page.id;
}

test("a page reads as its text with marks under their words; handwriting only with its writer's consent, cached until it changes", async () => {
  const mira = await person();
  const sam = await person();
  const pageId = await notes(mira);
  const mine = [hand("w1", 0, 0), hand("w2", 30, 2), hand("w3", 60, 0)];
  const { pageId: inkPage } = await ink(mira.id, mira.id, "page", pageId, [
    mark("m1", "b1", "revenue", loop(40, 10, 48, 16)),
    mark("m2", "b1", "20%", [[0, 19], [20, 19.5], [40, 19]]),
    mark("m3", "b2", "Next steps", [[0, 10], [80, 10]], "highlighter"),
    ...mine,
  ]);
  // Sam's note in the same space, far from Mira's.
  await writeElements(h.prisma, { space: mira.id, account: sam.id, pageId: inkPage, documentId: (await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: inkPage } })).documentId, targetKind: "page", elements: [hand("x1", 0, 400), hand("x2", 30, 400)], refused: [] });

  // Off by default: typed text and marks, no handwriting read and no model call.
  const before = seen.length;
  const off = await get(mira.id, { kind: "page", id: pageId });
  assert.equal((await mira.inject({ method: "GET", url: "/api/auth/me" })).json().user.handwritingAi, false);
  assert.match(off.text, /Grow revenue by 20% this year\.\n {2}\[ink\] circled: “revenue”\n {2}\[ink\] underlined: “20%”/);
  assert.match(off.text, /\[writing space\]\n {2}\[ink\] handwritten \(3 strokes\), not read: its writer has not let Ensemble's AI read their handwriting/);
  assert.match(off.text, /Next steps\n {2}\[ink\] highlighted: “Next steps”/);
  assert.equal(off.strokes, 8);
  assert.deepEqual(off.handwriting, { groups: 2, read: 0, notAllowed: 2, later: 0, skipped: 0 });
  assert.equal(seen.length, before, "no model call without consent");
  assert.equal(await h.prisma.drawingTranscription.count(), 0);

  // Only a signed-in page turns it on: a key cannot.
  const key = await h.asToken(mira, "full");
  assert.equal((await key.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 403);
  const on = await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } });
  assert.equal(on.statusCode, 200, on.body);
  assert.equal(on.json().user.handwritingAi, true);

  // Mira's handwriting is read; Sam's is not, as Sam has not allowed it.
  const read = await get(mira.id, { kind: "page", id: pageId });
  assert.equal(seen.length, before + 1);
  assert.equal(seen.at(-1)!.length, 1, "one picture: Mira's group only");
  assert.match(read.text, /\[writing space\]\n {2}\[ink\] handwritten \(3 strokes\), read as \(uncertain\): “call Sam about the budget”/);
  assert.match(read.text, /handwritten \(2 strokes\), not read: its writer has not let/);
  assert.deepEqual(read.handwriting, { groups: 2, read: 1, notAllowed: 1, later: 0, skipped: 0 });
  const rows = await h.prisma.drawingTranscription.findMany();
  assert.deepEqual(rows.map((row) => [row.authorId, row.strokes, row.text, row.uncertain, row.userId, [...row.elementIds].sort()]), [[mira.id, 3, "call Sam about the budget", true, mira.id, ["w1", "w2", "w3"]]]);

  // Cached: the same strokes are not read again.
  await get(mira.id, { kind: "page", id: pageId });
  assert.equal(seen.length, before + 1);

  // Search finds the page by its handwriting, only with drawings on.
  const found = await rankedSearch({ db: h.prisma, userId: mira.id, modules: MODULES }, "budget");
  const hit = found.hits.find((row) => row.kind === "page" && row.id === pageId);
  assert.ok(hit, JSON.stringify(found.hits));
  assert.match(hit.snippet, /handwriting, read by AI: call Sam about the budget/, "the snippet says a model read it");
  const without = await rankedSearch({ db: h.prisma, userId: mira.id, modules: "diagrams" }, "budget");
  assert.equal(without.hits.some((hit) => hit.id === pageId), false);

  // A changed stroke is a new group: read again, and the old reading goes.
  answer = "call Sam about the budget today";
  await writeElements(h.prisma, { space: mira.id, account: mira.id, pageId: inkPage, documentId: rows[0]!.documentId, targetKind: "page", elements: [touch(mine[0]!, { x: 2 })], refused: [] });
  assert.equal(await h.prisma.drawingTranscription.count(), 0, "the write drops the reading at once, so search no longer finds it");
  assert.equal((await rankedSearch({ db: h.prisma, userId: mira.id, modules: MODULES }, "budget")).hits.some((hit) => hit.id === pageId), false);
  const again = await get(mira.id, { kind: "page", id: pageId });
  assert.equal(seen.length, before + 2);
  assert.match(again.text, /read as \(uncertain\): “call Sam about the budget today”/);
  const now = await h.prisma.drawingTranscription.findMany();
  assert.equal(now.length, 1);
  assert.notEqual(now[0]!.groupKey, rows[0]!.groupKey);

  // A picture of the ink goes along when asked for.
  const pictured = await get(mira.id, { kind: "page", id: pageId, picture: true });
  assert.match(String((pictured.pictures?.[0] as { image_url?: { url: string } })?.image_url?.url), /^data:image\/png;base64,/);

  // Off: what was read goes, and nothing is read again.
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: false } })).statusCode, 200);
  assert.equal(await h.prisma.drawingTranscription.count({ where: { authorId: mira.id } }), 0);
  const after = await get(mira.id, { kind: "page", id: pageId });
  assert.equal(seen.length, before + 2, "no model call once turned off");
  assert.deepEqual(after.handwriting, { groups: 2, read: 0, notAllowed: 2, later: 0, skipped: 0 });
  answer = "call Sam about the budget";
});

test("nothing is reachable from another space, and a shared item reaches only its own ink", async () => {
  const mira = await person();
  const lee = await person();
  const pageId = await notes(mira, "Shared plan");
  const otherId = await notes(mira, "Private plan");
  await ink(mira.id, mira.id, "page", pageId, [hand("a", 0, 0)]);
  await ink(mira.id, mira.id, "page", otherId, [hand("b", 0, 0)]);

  await assert.rejects(() => get(lee.id, { kind: "page", id: pageId }), /not in this space/);
  assert.deepEqual(await list(lee.id), []);
  assert.deepEqual((await list(mira.id)).map((row) => row.title).sort(), ["Private plan", "Shared plan"]);

  const share = { spaceId: mira.id, accountId: lee.id, access: { kind: "share" as const, shareId: "share-1", resource: "page" as const, resourceId: pageId, role: "view" as const, ownerId: mira.id } };
  await runInScope(share, async () => {
    const shared = await get(mira.id, { kind: "page", id: pageId });
    assert.equal(shared.strokes, 1);
    await assert.rejects(() => get(mira.id, { kind: "page", id: otherId }), /not in this space/);
    assert.deepEqual((await list(mira.id)).map((row) => row.title), ["Shared plan"]);
  });
  const link = { spaceId: mira.id, accountId: "visitor:x", access: { kind: "link" as const, linkId: "l", resource: "page" as const, resourceId: pageId, role: "view" as const, ownerId: mira.id, visitor: { id: "x", name: "Visitor", emoji: null, color: "#000", signedIn: false } } };
  await runInScope(link, async () => {
    await assert.rejects(() => get(mira.id, { kind: "page", id: pageId }), /not in this space/);
  });

  // In Trash, a page's ink is out of reach too.
  await h.prisma.taskPage.update({ where: { id: otherId }, data: { deletedAt: new Date() } });
  await assert.rejects(() => get(mira.id, { kind: "page", id: otherId }), /not in this space/);
});

test("whiteboards read as text, shapes, arrows and handwriting, and are their own search kind", async () => {
  const mira = await person();
  const board = (await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Launch board" })).document;
  const base = (id: string, type: string, fields: Record<string, unknown>) => {
    const element: Record<string, unknown> = { ...newFreedraw({ id, x: 0, y: 0, points: [[0, 0], [1, 1]] }), type, ...fields };
    for (const key of ["points", "pressures", "simulatePressure", "lastCommittedPoint"]) delete element[key];
    return element as unknown as StoredElement;
  };
  const text = (id: string, words: string, y: number, containerId: string | null = null) =>
    base(id, "text", { x: 0, y, text: words, originalText: words, fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId, autoResize: true, lineHeight: 1.25 });
  await ink(mira.id, mira.id, "whiteboard", board.id, [
    text("t1", "Agenda: launch review", 0),
    base("r1", "rectangle", { y: 100, width: 120, height: 60, boundElements: [{ id: "t2", type: "text" }] }),
    text("t2", "Design", 110, "r1"),
    base("r2", "rectangle", { x: 300, y: 100, width: 120, height: 60, boundElements: [{ id: "t3", type: "text" }] }),
    text("t3", "Build", 110, "r2"),
    { ...(base("a1", "arrow", { x: 120, y: 130, points: [[0, 0], [180, 0]], lastCommittedPoint: null, startBinding: { elementId: "r1", focus: 0, gap: 4 }, endBinding: { elementId: "r2", focus: 0, gap: 4 }, startArrowhead: null, endArrowhead: "arrow", elbowed: false }) as object) } as StoredElement,
    newFreedraw({ id: "f1", x: 20, y: 300, points: [[0, 0], [10, 8], [20, 0]] }),
  ]);
  const view = await get(mira.id, { kind: "whiteboard", id: board.id });
  assert.match(view.text, /Text: “Agenda: launch review”/);
  assert.match(view.text, /Box: “Design”/);
  assert.match(view.text, /Arrow: “Design” → “Build”/);
  assert.match(view.text, /\[ink\] drawn \(1 stroke\), not read: its writer has not let/);
  assert.equal(view.path, `/whiteboard/${board.id}`);

  const found = await rankedSearch({ db: h.prisma, userId: mira.id, modules: MODULES }, "agenda");
  const hit = found.hits.find((row) => row.kind === "whiteboard");
  assert.ok(hit, JSON.stringify(found.hits));
  assert.deepEqual([hit.id, hit.path, hit.ref], [board.id, `/whiteboard/${board.id}`, `ensemble://whiteboard/${board.id}`]);
  assert.equal((await rankedSearch({ db: h.prisma, userId: mira.id, modules: "diagrams" }, "agenda")).hits.some((row) => row.kind === "whiteboard"), false);

  // The handle reads it for a node, without a model call.
  const calls = seen.length;
  assert.match((await recordContent(h.prisma, mira.id, { kind: "whiteboard", id: board.id }, 4000))!, /Whiteboard: Launch board[\s\S]*Arrow: “Design” → “Build”/);
  const item = await readItem(h.prisma, mira.id, "whiteboard", board.id, 0, 4000, MODULES);
  assert.ok(item.found && JSON.stringify(item.item.body).includes("Box: “Build”"), JSON.stringify(item));
  assert.deepEqual(await readItem(h.prisma, mira.id, "whiteboard", board.id, 0, 4000, "diagrams"), { found: false });
  assert.equal(seen.length, calls);
});

test("a diagram reads as its blocks with their ink, and a file page by page", async () => {
  const mira = await person();
  const diagram = await h.prisma.blockDiagram.create({ data: { userId: mira.id, title: "Flow", source: 'title Flow\nnode a "Plan" shape rectangle\nnode b "Ship" shape circle\nedge a > b' } });
  await ink(mira.id, mira.id, "diagram", diagram.id, [
    newFreedraw({ id: "n1", x: 4, y: 4, points: [[0, 0], [10, 6]], customData: { ensemble: { anchor: { kind: "node", id: "a", w: 120, h: 60 } } } }),
    newFreedraw({ id: "free", x: 900, y: 900, points: [[0, 0], [10, 6]] }),
  ]);
  const flow = await get(mira.id, { kind: "diagram", id: diagram.id });
  assert.match(flow.text, /- “Plan” \(a\)\n {2}\[ink\] handwritten in this block \(1 stroke\)/);
  assert.match(flow.text, /- “Plan” → “Ship”/);
  assert.match(flow.text, /\[ink\] drawn on the canvas \(1 stroke\)/);
  await assert.rejects(() => tool("hub_get_drawing").run(ctx(mira.id, "drawings"), { kind: "diagram", id: diagram.id }), /not in this space/, "diagrams off: not reachable");

  const upload = await mira.inject({ method: "POST", url: "/api/documents", payload: { filename: "Contract.txt", mediaType: "text/plain", dataBase64: Buffer.from("Terms and conditions").toString("base64"), summarize: false } });
  assert.equal(upload.statusCode, 201, upload.body);
  const file = (upload.json() as { file: { id: string } }).file;
  await ink(mira.id, mira.id, "file", file.id, [newFreedraw({ id: "p2", x: 40, y: 50, points: [[0, 0], [30, 2]] })], [{ width: 612, height: 792 }, { width: 612, height: 792 }], 1);
  const contract = await get(mira.id, { kind: "file", id: file.id });
  assert.match(contract.text, /File “Contract\.txt”: 1 ink stroke\./);
  assert.match(contract.text, /Page 2: 1 ink stroke\./);
  assert.match((await get(mira.id, { kind: "file", id: file.id, page: 1 })).text, /0 ink strokes on page 1[\s\S]*No ink here\./);
  assert.deepEqual((await list(mira.id, { kind: "file" })).map((row) => [row.kind, row.id, row.strokes]), [["file", file.id, 1]]);
});

test("account export includes readings and the consent; deletion removes the readings of their handwriting everywhere", async () => {
  const mira = await person();
  const sam = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  // Mira writes on Sam's page (Sam's space), and on her own.
  const samPage = (await h.prisma.taskPage.create({ data: { userId: sam.id, title: "Sam's notes", content: { type: "doc", content: [p("", "s1", { space: 0.5 })] } } })).id;
  const miraPage = await notes(mira, "Mine");
  await ink(sam.id, mira.id, "page", samPage, [hand("q1", 0, 0)]);
  await ink(mira.id, mira.id, "page", miraPage, [hand("q2", 0, 0)]);
  await get(sam.id, { kind: "page", id: samPage });
  await get(mira.id, { kind: "page", id: miraPage });
  assert.equal(await h.prisma.drawingTranscription.count({ where: { authorId: mira.id } }), 2);

  const exported = await exportAccountData(h.prisma, mira.id);
  assert.equal(exported.tables.drawing_transcriptions?.length, 1, "her own space's reading");
  assert.ok((exported.user as { handwritingAiAt: Date | null }).handwritingAiAt, "the consent is exported");

  await deleteAccountData(h.prisma, mira.id);
  assert.equal(await h.prisma.drawingTranscription.count({ where: { authorId: mira.id } }), 0, "her handwriting's readings in Sam's space go too");
});

test("consent is the writer's: copying a page or nudging a stroke never gets someone else's handwriting read", async () => {
  const mira = await person();
  const sam = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const pageId = await notes(mira, "Shared notes");
  const { pageId: inkPage, documentId } = await ink(mira.id, sam.id, "page", pageId, [hand("s1", 0, 0), hand("s2", 30, 0)]);
  const calls = seen.length;
  assert.equal((await get(mira.id, { kind: "page", id: pageId })).handwriting.notAllowed, 1, "Sam's writing is not read");

  // Mira duplicates the page: the copy keeps Sam as the writer.
  const copyId = await notes(mira, "Copy of shared notes");
  await h.prisma.$transaction((tx) => copyInk(tx, { space: mira.id, account: mira.id, from: { kind: "page", id: pageId }, to: { kind: "page", id: copyId } }));
  const copied = await get(mira.id, { kind: "page", id: copyId });
  assert.deepEqual([copied.handwriting.read, copied.handwriting.notAllowed], [0, 1], "the copy's handwriting is still Sam's");

  // Mira nudges Sam's strokes: they stay Sam's.
  const moved = await h.prisma.drawingElement.findMany({ where: { pageId: inkPage, isDeleted: false } });
  await writeElements(h.prisma, { space: mira.id, account: mira.id, pageId: inkPage, documentId, targetKind: "page", elements: moved.map((row) => touch(row.data as unknown as FreedrawElement, { x: (row.data as unknown as FreedrawElement).x + 1 })), refused: [] });
  assert.equal((await get(mira.id, { kind: "page", id: pageId })).handwriting.notAllowed, 1, "a nudge does not make it Mira's");
  assert.equal(seen.length, calls, "no model call for any of it");

  // Strict: Mira's own writing, last moved by Sam (who has not allowed it), is not read either.
  const own = await notes(mira, "Mine");
  const { pageId: ownPage, documentId: ownDoc } = await ink(mira.id, mira.id, "page", own, [hand("m1", 0, 0)]);
  const stroke = (await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId: ownPage, elementId: "m1" } })).data as unknown as FreedrawElement;
  await writeElements(h.prisma, { space: mira.id, account: sam.id, pageId: ownPage, documentId: ownDoc, targetKind: "page", elements: [touch(stroke, { x: 3 })], refused: [] });
  assert.equal((await get(mira.id, { kind: "page", id: own })).handwriting.notAllowed, 1, "an editor who has not allowed it blocks the reading");
  assert.equal(seen.length, calls);
});

test("a picture holds only ink that may be read", async () => {
  const mira = await person();
  const sam = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const onlySam = await notes(mira, "Sam only");
  await ink(mira.id, sam.id, "page", onlySam, [hand("x1", 0, 0)]);
  const none = await get(mira.id, { kind: "page", id: onlySam, picture: true, handwriting: false });
  assert.equal(none.pictures, undefined, "no picture of handwriting its writer has not allowed");
  assert.match(none.pictureNote ?? "", /left out of the picture/);
  const both = await notes(mira, "Both");
  await ink(mira.id, sam.id, "page", both, [hand("y1", 0, 300)]);
  await ink(mira.id, mira.id, "page", both, [mark("mk", "b1", "revenue", loop(40, 10, 48, 16)), hand("y2", 0, 0)]);
  const some = await get(mira.id, { kind: "page", id: both, picture: true, handwriting: false });
  assert.ok(some.pictures?.length === 1, "the allowed ink and the mark are drawn");
  assert.match(some.pictureNote ?? "", /\(1 stroke\) is left out of the picture/);
});

test("a reading never outlives its strokes or its writer's consent", async () => {
  const mira = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const pageId = await notes(mira, "Racing");
  await ink(mira.id, mira.id, "page", pageId, [hand("r1", 0, 0)]);
  // Consent is turned off while the model reads: the reading is not kept.
  during = async () => {
    during = null;
    assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: false } })).statusCode, 200);
  };
  const raced = await get(mira.id, { kind: "page", id: pageId });
  assert.equal(raced.handwriting.read, 0);
  assert.equal(await h.prisma.drawingTranscription.count({ where: { authorId: mira.id } }), 0, "nothing kept after the switch went off");
  // Lost ink swept after 30 days takes its reading with it.
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  await get(mira.id, { kind: "page", id: pageId });
  assert.equal(await h.prisma.drawingTranscription.count({ where: { authorId: mira.id } }), 1);
  await h.prisma.drawingElement.updateMany({ where: { elementId: "r1" }, data: { anchorLostAt: new Date(Date.now() - 40 * 86_400_000) } });
  assert.equal(await sweepLostInk(h.prisma, mira.id, new Date(Date.now() - 30 * 86_400_000)), 1);
  assert.equal(await h.prisma.drawingTranscription.count({ where: { authorId: mira.id } }), 0, "the sweep drops the reading");
});

test("one reading takes at most 24 new groups across a file's pages, and a group too large to be writing is a drawing", async () => {
  const mira = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const upload = await mira.inject({ method: "POST", url: "/api/documents", payload: { filename: "Notes.txt", mediaType: "text/plain", dataBase64: Buffer.from("x").toString("base64"), summarize: false } });
  const file = (upload.json() as { file: { id: string } }).file;
  const sizes = [0, 1, 2].map(() => ({ width: 612, height: 792 }));
  for (const index of [0, 1, 2]) {
    const strokes = Array.from({ length: 10 }, (_, i) => newFreedraw({ id: `p${index}-${i}`, x: 20 + (i % 2) * 300, y: 20 + Math.floor(i / 2) * 150, points: [[0, 0], [8, 10], [16, 0]] }));
    await ink(mira.id, mira.id, "file", file.id, strokes, sizes, index);
  }
  const before = seen.length;
  const view = await get(mira.id, { kind: "file", id: file.id });
  const pictures = seen.slice(before).reduce((sum, batch) => sum + batch.length, 0);
  assert.equal(pictures, 24, "24 groups sent in one reading, across pages");
  assert.deepEqual([view.handwriting.groups, view.handwriting.read, view.handwriting.later], [30, 24, 6]);

  const wide = await notes(mira, "Wide");
  await ink(mira.id, mira.id, "page", wide, [newFreedraw({ id: "wide", x: 0, y: 0, points: [[0, 0], [5_000, 10]], customData: { ensemble: { anchor: { kind: "block", id: "s1" }, w: 640 } } })]);
  const calls = seen.length;
  const skipped = await get(mira.id, { kind: "page", id: wide });
  assert.equal(skipped.handwriting.skipped, 1);
  assert.match(skipped.text, /a drawing, not read \(too large to be writing\)/);
  assert.equal(seen.length, calls, "never sent to a model");
});

test("an ensemble://whiteboard handle is read only with drawing on", async () => {
  const mira = await person();
  const board = (await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Plan board" })).document;
  const on = await answerContextTool({ db: h.prisma, userId: mira.id, modules: MODULES }, "none", "ensemble_context", { item: `ensemble://whiteboard/${board.id}` });
  assert.match(on, /Whiteboard: Plan board/);
  const off = await answerContextTool({ db: h.prisma, userId: mira.id, modules: "diagrams" }, "none", "ensemble_context", { item: `ensemble://whiteboard/${board.id}` });
  assert.match(off, /not in this space/);
});

/** The longest the main thread was blocked while `work` ran, in ms. */
async function blocked<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const histogram = monitorEventLoopDelay({ resolution: 5 });
  histogram.enable();
  try {
    const value = await work();
    return { value, ms: histogram.max / 1e6 };
  } finally {
    histogram.disable();
  }
}

/** A sharp zigzag: about as much outline per point as ink can make. */
const zigzag = (id: string, x: number, y: number, points: number, extra: Record<string, unknown> = {}) =>
  newFreedraw({ id, x, y, points: Array.from({ length: points }, (_, i) => [i * 6, (i % 2) * 40] as [number, number]), ...extra }) as FreedrawElement;

test("pictures and readings are drawn off the main thread: a dense page and a 33-group whiteboard block it for under a second", async () => {
  const mira = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);

  // A page at the stroke and point caps, all zigzags: the picture is built and refused in the worker.
  const dense = await notes(mira, "Dense");
  await ink(mira.id, mira.id, "page", dense, Array.from({ length: 1_000 }, (_, i) => zigzag(`z${i}`, (i % 40) * 320, Math.floor(i / 40) * 60, 50, { customData: { ensemble: { anchor: { kind: "block", id: "s1" }, w: 640 } } })));
  const page = await blocked(() => get(mira.id, { kind: "page", id: dense, picture: true, handwriting: false }));
  assert.ok(page.ms < 1_000, `the page's picture blocked the main thread for ${page.ms.toFixed(0)} ms`);

  // A whiteboard with 33 groups of zigzag writing.
  const board = (await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Zigzags" })).document;
  const strokes: FreedrawElement[] = [];
  for (let g = 0; g < 33; g += 1) for (let i = 0; i < 30; i += 1) strokes.push(zigzag(`w${g}-${i}`, (g % 6) * 6_000 + (i % 6) * 130, Math.floor(g / 6) * 6_000 + Math.floor(i / 6) * 60, 20));
  await ink(mira.id, mira.id, "whiteboard", board.id, strokes);
  const before = seen.length;
  const read = await blocked(() => get(mira.id, { kind: "whiteboard", id: board.id }));
  assert.ok(read.ms < 1_000, `reading the whiteboard blocked the main thread for ${read.ms.toFixed(0)} ms`);
  assert.equal(read.value.handwriting.groups, 33);
  assert.ok(read.value.handwriting.read <= 24, "at most 24 groups in one reading");
  assert.ok(seen.slice(before).every((batch) => batch.length <= 8));

  // With no model that may read (the agent paused), the rest is not drawn at all.
  const { setPaused } = await import("../lib/activity.js");
  const { redis } = await import("../lib/redis.js");
  setHandwritingReaderForTests(null);
  await setPaused(redis, mira.id, true);
  try {
    const none = await blocked(() => get(mira.id, { kind: "whiteboard", id: board.id }));
    assert.ok(none.ms < 1_000);
    assert.match(none.value.text, /no model that reads pictures is set, or the agent is paused/);
  } finally {
    await setPaused(redis, mira.id, false);
    setHandwritingReaderForTests(async (pictures) => {
      seen.push(pictures);
      if (during) await during();
      return pictures.map(() => answer);
    });
  }
});

test("over the hourly limit, nothing is drawn: the reading says when to try again", async () => {
  const mira = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const board = (await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Many" })).document;
  const strokes: FreedrawElement[] = [];
  for (let g = 0; g < 260; g += 1) strokes.push(zigzag(`h${g}`, (g % 20) * 400, Math.floor(g / 20) * 400, 12));
  await ink(mira.id, mira.id, "whiteboard", board.id, strokes);
  // 240 an hour: ten readings of 24 use it up.
  for (let i = 0; i < 10; i += 1) await get(mira.id, { kind: "whiteboard", id: board.id });
  const before = seen.length;
  const over = await blocked(() => get(mira.id, { kind: "whiteboard", id: board.id }));
  assert.equal(seen.length, before, "no picture sent");
  assert.match(over.value.text, /hourly limit for reading handwriting is reached/);
  assert.ok(over.ms < 1_000);
});

test("a swept stroke keeps its writer: restored by someone who allows reading, an older row's handwriting is still not read", async () => {
  const mira = await person();
  const lee = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const pageId = await notes(mira, "Swept");
  // Lee wrote it, on an older row that has only `updated_by`, and Lee has not allowed reading.
  await ink(mira.id, lee.id, "page", pageId, [hand("sw1", 0, 0)]);
  await h.prisma.drawingElement.updateMany({ where: { elementId: "sw1" }, data: { createdBy: null, anchorLostAt: new Date(Date.now() - 40 * 86_400_000) } });
  assert.equal(await sweepLostInk(h.prisma, mira.id, new Date(Date.now() - 30 * 86_400_000)), 1);
  const swept = await h.prisma.drawingElement.findFirst({ where: { elementId: "sw1" }, select: { createdBy: true, updatedBy: true, version: true, isDeleted: true } });
  assert.deepEqual([swept?.createdBy, swept?.updatedBy, swept?.isDeleted], [lee.id, null, true], "the sweep keeps the writer");
  // Mira brings it back (undo of the sweep): it is still Lee's handwriting.
  await ink(mira.id, mira.id, "page", pageId, [{ ...hand("sw1", 0, 0), version: swept!.version + 1 } as FreedrawElement]);
  const restored = await h.prisma.drawingElement.findFirst({ where: { elementId: "sw1" }, select: { createdBy: true, updatedBy: true, isDeleted: true } });
  assert.deepEqual([restored?.createdBy, restored?.updatedBy, restored?.isDeleted], [lee.id, mira.id, false]);
  const before = seen.length;
  const view = await get(mira.id, { kind: "page", id: pageId });
  assert.equal(seen.length, before, "no picture of Lee's handwriting is sent");
  assert.equal(view.handwriting.read, 0);
  assert.ok(view.handwriting.notAllowed >= 1);
});

test("a reading no model answers gives its hourly allowance back", async () => {
  const mira = await person();
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 200);
  const board = (await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Failing" })).document;
  const strokes: FreedrawElement[] = [];
  for (let g = 0; g < 24; g += 1) strokes.push(zigzag(`f${g}`, (g % 6) * 400, Math.floor(g / 6) * 400, 12));
  await ink(mira.id, mira.id, "whiteboard", board.id, strokes);
  // Eleven readings of 24 groups that no model answers: 264 groups, past the 240 an hour, if they were charged.
  for (let i = 0; i < 11; i += 1) {
    during = async () => {
      throw new Error("the model is away");
    };
    const failed = await get(mira.id, { kind: "whiteboard", id: board.id });
    assert.equal(failed.handwriting.read, 0);
  }
  during = null;
  const read = await get(mira.id, { kind: "whiteboard", id: board.id });
  assert.equal(read.handwriting.read, 24, "the next reading still reads: nothing was charged for the failed ones");
});

test("more pictures than the worker's queue holds at once are told the server is busy, and the rest are drawn", async () => {
  const { inkPicture, BUSY, QUEUE_MAX } = await import("./raster.js");
  const asks = Array.from({ length: QUEUE_MAX + 6 }, (_, i) => inkPicture([zigzag(`q${i}`, 0, 0, 12)]));
  const answers = await Promise.all(asks);
  const busy = answers.filter((answer) => answer && "skipped" in answer && answer.skipped === BUSY).length;
  const drawn = answers.filter((answer) => answer && "png" in answer).length;
  assert.ok(busy >= 1 && busy <= 6, `the overflow is told to ask again (${busy})`);
  assert.equal(busy + drawn, asks.length, "every other picture is drawn");
});

test("a note beside a list item reads after that item, and a note that keeps no line after the list", async () => {
  const mira = await person();
  const items = ["Send the invites", "Book the venue", "Order food"].map((words) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: words }] }] }));
  const page = await h.prisma.taskPage.create({ data: { userId: mira.id, title: "Errands", content: { type: "doc", content: [{ type: "bulletList", attrs: { blockId: "list" }, content: items }, p("After the list", "b9")] } } });
  const beside = (id: string, x: number, y: number) => {
    const stroke = hand(id, x, y, "list");
    const ensemble = { ...stroke.customData!.ensemble!, anchor: { kind: "block" as const, id: "list", line: { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 28 } } };
    return { ...stroke, customData: { ensemble } } as FreedrawElement;
  };
  await ink(mira.id, mira.id, "page", page.id, [beside("v1", 700, 28), beside("v2", 730, 30), hand("p1", 700, 200, "list")]);
  const view = await get(mira.id, { kind: "page", id: page.id });
  assert.match(view.text, /- Book the venue\n {2}\[ink\] handwritten \(2 strokes\)[^\n]*\n- Order food\n {2}\[ink\] handwritten \(1 stroke\)/, view.text);
});
