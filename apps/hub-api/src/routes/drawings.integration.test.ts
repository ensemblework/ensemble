/**
 * Ink on targets (routes/drawings.ts, drawings/store.ts) through the whole app on in-memory PGlite: the module
 * gate, documents for each kind of target, the element write and its merge, catch-up, notices, single-item
 * shares and members, Trash, duplicates and templates, lost ink, another space's access, account export and
 * deletion, and two clients converging.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { INK_PAGE_LIMIT, VERSION_JUMP_MAX, WHITEBOARD_PAGE_LIMIT, keysBetween, newFreedraw, reconcile, toTombstone, touch, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub, delivers } = await import("../lib/sse.js");
const { INK_PAGE_BYTES, INK_SPACE_BYTES, createWhiteboard, forgetSpaceInkBytes, markLostInk, sweepLostInk, sweepTombstones } = await import("../drawings/store.js");
const { exportAccountData, deleteAccountData } = await import("../lib/account-data.js");
const { diagramTools } = await import("../assistant/tools/diagrams.js");
after(() => h.close());

type Doc = { id: string; kind: string; targetId: string | null; title: string; sourceChanged: boolean; pages: Array<{ id: string; seq: number; sourcePageIndex: number | null; pageWidth: number | null }> };
type Write = { seq: number; wrote: boolean; accepted: string[]; superseded: StoredElement[]; refused: Array<{ id: string; code: string; reason: string }>; kept: StoredElement[] };

const stroke = (id: string, version = 1, nonce = 5, index = "a0", changes: Partial<ReturnType<typeof newFreedraw>> = {}) =>
  newFreedraw({ id, version, versionNonce: nonce, index, x: 10, y: 20, points: [[0, 0], [4, 6], [9, 2]], pressures: [0.3, 0.5, 0.4], ...changes });

/** A shape or text element: the freedraw fields swapped for `fields`. */
function shaped(id: string, type: string, fields: Record<string, unknown>, index = "a1"): Record<string, unknown> {
  const element: Record<string, unknown> = { ...stroke(id, 1, 1, index), type, ...fields };
  for (const key of ["points", "pressures", "simulatePressure", "lastCommittedPoint"]) delete element[key];
  return element;
}
const typed = (id: string, words: string, index = "a1") =>
  shaped(id, "text", { text: words, originalText: words, fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25 }, index);

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

/** A request as `user`, in `space` (the space cookie) or on one shared item (the share header). */
function as(user: HttpUser, request: InjectOptions, where: { space?: string; share?: string } = {}) {
  const cookie = where.space ? `${user.cookie}; ensemble_space=${where.space}` : user.cookie;
  const headers: Record<string, string> = { ...(request.headers as Record<string, string>), cookie };
  if (where.share) headers["x-ensemble-share"] = where.share;
  return h.app.inject({ ...request, headers });
}

async function note(user: HttpUser, title = "Notes"): Promise<string> {
  return (await h.prisma.taskPage.create({ data: { userId: user.id, title } })).id;
}

async function ink(user: HttpUser, kind: string, id: string, pages?: Array<{ width: number; height: number }>) {
  const response = await user.inject({ method: "POST", url: `/api/drawings/${kind}/${id}`, payload: pages ? { pages } : {} });
  assert.ok(response.statusCode === 201 || response.statusCode === 200, response.body);
  return response.json().document as Doc;
}

async function write(user: HttpUser, url: string, elements: unknown[], clientId = "tab-a", extra: Record<string, unknown> = {}) {
  const response = await user.inject({ method: "POST", url: `${url}/elements`, payload: { clientId, elements, ...extra } });
  assert.equal(response.statusCode, 200, response.body);
  return response.json() as Write;
}

/** A whiteboard takes marks only from someone holding one of its places (routes/whiteboards.ts, watch). */
async function takePlace(user: HttpUser, boardId: string) {
  const watched = await user.inject({ method: "POST", url: `/api/whiteboards/${boardId}/watch`, payload: { client: "tab-a", edit: true } });
  assert.equal(watched.json().editing, true, watched.body);
}

/** A page's routes: `/api/drawings/<kind>/<id>/pages/<pageId>`. */
async function pageInk(user: HttpUser, kind = "page", id?: string) {
  const targetId = id ?? (await note(user));
  const document = await ink(user, kind, targetId);
  return { targetId, document, url: `/api/drawings/${kind}/${targetId}/pages/${document.pages[0]!.id}` };
}

test("drawings is a preview module: off without it, not switchable by its owner", async () => {
  const mira = await person();
  const noteId = await note(mira);
  assert.equal((await mira.inject({ method: "GET", url: `/api/drawings/page/${noteId}` })).statusCode, 200);
  assert.equal((await mira.inject({ method: "PUT", url: "/api/settings/modules", payload: { id: "drawings", on: true } })).statusCode, 400);
  await h.prisma.user.update({ where: { id: mira.id }, data: { moduleSet: "diagrams" } });
  await h.prisma.session.updateMany({ where: { userId: mira.id }, data: { modules: "diagrams" } });
  for (const [method, url] of [["GET", `/api/drawings/page/${noteId}`], ["POST", `/api/drawings/page/${noteId}`], ["POST", `/api/drawings/page/${noteId}/pages/x/elements`]] as const) {
    assert.equal((await mira.inject({ method, url, payload: method === "POST" ? {} : undefined })).statusCode, 404, `${method} ${url}`);
  }
});

test("each kind of target has one drawing document, found or made on first use", async () => {
  const mira = await person();
  const noteId = await note(mira);
  assert.deepEqual((await mira.inject({ method: "GET", url: `/api/drawings/page/${noteId}` })).json(), { document: null, target: { kind: "page", id: noteId, taskId: null, title: "Notes" } });
  const [first, second] = await Promise.all([ink(mira, "page", noteId), ink(mira, "page", noteId)]);
  assert.equal(first.id, second.id, "two tabs drawing on one page at once get one document");
  assert.deepEqual([first.kind, first.targetId, first.title, first.pages.length], ["page", noteId, "Notes", 1]);
  assert.equal((await mira.inject({ method: "GET", url: `/api/drawings/page/${noteId}` })).json().document.id, first.id);
  assert.equal((await mira.inject({ method: "POST", url: `/api/drawings/page/${randomUUID()}`, payload: {} })).statusCode, 404);
  assert.equal((await mira.inject({ method: "POST", url: `/api/drawings/notebook/${noteId}`, payload: {} })).statusCode, 404);

  // A task reaches its page's ink by the task's id; a task whose page was never written has nothing to draw on yet.
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Ship it" } });
  assert.deepEqual((await mira.inject({ method: "GET", url: `/api/drawings/task/${task.id}` })).json(), { document: null, target: { kind: "page", id: null, taskId: task.id, title: "Ship it" } });
  const early = await mira.inject({ method: "POST", url: `/api/drawings/task/${task.id}`, payload: {} });
  assert.equal(early.statusCode, 409);
  assert.equal(early.json().code, "no_page");
  const taskPage = await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const byTask = await ink(mira, "task", task.id);
  assert.deepEqual([byTask.kind, byTask.targetId, byTask.title], ["page", taskPage.id, "Ship it"]);
  assert.equal((await ink(mira, "page", taskPage.id)).id, byTask.id);

  const project = await h.prisma.project.create({ data: { userId: mira.id, name: "Launch" } });
  assert.deepEqual([(await ink(mira, "project", project.id)).kind, (await ink(mira, "project", project.id)).title], ["project", "Launch"]);
  const meeting = await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "Weekly" } });
  assert.equal((await ink(mira, "meeting", meeting.id)).kind, "meeting");
  const diagram = await h.prisma.blockDiagram.create({ data: { userId: mira.id, title: "Flow" } });
  assert.equal((await ink(mira, "diagram", diagram.id)).title, "Flow");

  const file = await h.prisma.document.create({
    data: { userId: mira.id, filename: "brief.pdf", mediaType: "application/pdf", byteSize: 10, sha256: "a".repeat(64), format: "pdf", original: Buffer.from("%PDF-1.7") },
  });
  assert.equal((await mira.inject({ method: "POST", url: `/api/drawings/file/${file.id}`, payload: {} })).statusCode, 400);
  assert.equal((await mira.inject({ method: "POST", url: `/api/drawings/file/${file.id}`, payload: { pages: [{ width: -1, height: 2 }] } })).statusCode, 400);
  const fileInk = await ink(mira, "file", file.id, [{ width: 612, height: 792 }, { width: 612, height: 792 }]);
  assert.deepEqual(fileInk.pages.map((row) => [row.sourcePageIndex, row.pageWidth]), [[0, 612], [1, 612]]);
  const longer = await ink(mira, "file", file.id, [{ width: 612, height: 792 }, { width: 612, height: 792 }, { width: 792, height: 612 }]);
  assert.deepEqual(longer.pages.map((row) => row.sourcePageIndex), [0, 1, 2]);
  assert.equal(longer.sourceChanged, false);
  await h.prisma.document.update({ where: { id: file.id }, data: { sha256: "b".repeat(64) } });
  assert.equal((await mira.inject({ method: "GET", url: `/api/drawings/file/${file.id}` })).json().document.sourceChanged, true);

  const board = await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Ideas" });
  const opened = await ink(mira, "whiteboard", board.document.id);
  assert.deepEqual([opened.id, opened.kind, opened.targetId, opened.title], [board.document.id, "whiteboard", null, "Ideas"]);
  assert.equal((await mira.inject({ method: "POST", url: `/api/drawings/whiteboard/${randomUUID()}`, payload: {} })).statusCode, 404);
});

test("the element write merges per element, refuses what is unsafe, and only counts real writes", async () => {
  const mira = await person();
  const { document, targetId, url } = await pageInk(mira);
  const pageId = document.pages[0]!.id;
  const frames: Array<{ event: string; data: unknown; about?: unknown; ownerOnly?: boolean }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (frame.event.startsWith("drawing.") && userId === mira.id) frames.push(frame);
  });
  try {
    const first = await write(mira, url, [stroke("s1"), stroke("s2", 1, 5, "a1")], "tab-a", { lastInput: "pen" });
    assert.deepEqual(first, { seq: 1, wrote: true, accepted: ["s1", "s2"], superseded: [], refused: [], kept: [] });
    assert.equal(frames.length, 1);
    assert.deepEqual(frames[0]!.data, { kind: "page", id: targetId, taskId: null, documentId: document.id, pageId, seq: 1, clientId: "tab-a" });
    assert.deepEqual(frames[0]!.about, { kind: "page", id: targetId });
    assert.equal(frames[0]!.ownerOnly, undefined);

    // The same request again: nothing new is written, no notice goes out.
    assert.deepEqual(await write(mira, url, [stroke("s1")]), { seq: 1, wrote: false, accepted: ["s1"], superseded: [], refused: [], kept: [] });
    assert.equal(frames.length, 1);

    // An older copy loses and gets the stored one back; a newer one wins; a version tie goes to the lower nonce.
    const newer = touch(stroke("s1"), { strokeColor: "#e03131" });
    const second = await write(mira, url, [newer, stroke("s2", 1, 9, "a1")]);
    assert.equal(second.seq, 2);
    assert.deepEqual(second.accepted, ["s1"]);
    assert.deepEqual(second.superseded.map((element) => [element.id, element.version, element.versionNonce]), [["s2", 1, 5]]);
    const third = await write(mira, url, [stroke("s2", 1, 2, "a1")]);
    assert.deepEqual([third.seq, third.accepted], [3, ["s2"]]);

    // Unsafe elements are refused one by one; the rest of the batch goes on.
    const fourth = await write(mira, url, [
      { ...stroke("bad1"), type: "iframe" },
      { ...stroke("bad2"), link: "javascript:alert(1)" },
      newFreedraw({ id: "big", points: Array.from({ length: 10_001 }, (_, i) => [i, 0] as const) }),
      typed("words", "Typed text is the page's own, not ink"),
      stroke("s3", 1, 1, "a2"),
    ]);
    assert.deepEqual(fourth.accepted, ["s3"]);
    assert.deepEqual(fourth.refused.map((row) => [row.id, row.code]), [["bad1", "type"], ["bad2", "link"], ["big", "points"], ["words", "type"]]);

    // A batch that is not a list, has a bad client id, or is too long is refused whole.
    assert.equal((await mira.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "a", elements: {} } })).statusCode, 400);
    assert.equal((await mira.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "a b", elements: [] } })).statusCode, 400);
    const tooMany = await mira.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "a", elements: Array.from({ length: 1_001 }, (_, i) => stroke(`m${i}`)) } });
    assert.equal(tooMany.statusCode, 400);
    assert.equal(tooMany.json().code, "too_many");

    // Deleting keeps a tombstone; an older copy cannot bring it back.
    const deleted = touch(newer, { isDeleted: true });
    assert.deepEqual((await write(mira, url, [deleted])).accepted, ["s1"]);
    assert.deepEqual((await write(mira, url, [newer])).superseded, [toTombstone(deleted)]);

    const read = (await mira.inject({ method: "GET", url })).json() as { seq: number; elements: StoredElement[]; page: { elementCount: number; lastInput: string; approxBytes: number }; document: Doc };
    assert.equal(read.seq, 5);
    assert.deepEqual(read.elements.map((element) => element.id), ["s2", "s3"]);
    assert.equal(read.page.elementCount, 2);
    assert.equal(read.page.lastInput, "pen");
    assert.ok(read.page.approxBytes > 0);
    assert.equal(read.document.id, document.id);
  } finally {
    stop();
  }
});

test("a page is only reached through its own target", async () => {
  const mira = await person();
  const one = await pageInk(mira);
  const two = await pageInk(mira);
  const crossed = `/api/drawings/page/${one.targetId}/pages/${two.document.pages[0]!.id}`;
  assert.equal((await mira.inject({ method: "GET", url: crossed })).statusCode, 404);
  assert.equal((await mira.inject({ method: "GET", url: `${crossed}/elements?since=0` })).statusCode, 404);
  assert.equal((await mira.inject({ method: "POST", url: `${crossed}/elements`, payload: { clientId: "a", elements: [stroke("x")] } })).statusCode, 404);
  assert.equal((await mira.inject({ method: "GET", url: `/api/drawings/diagram/${one.targetId}/pages/${one.document.pages[0]!.id}` })).statusCode, 404);
});

test("a whiteboard takes every allowed type: z-order is byte order, typed text is searchable, pictures need their file", async () => {
  const mira = await person();
  const board = await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Ideas" });
  const { url, document } = await pageInk(mira, "whiteboard", board.document.id);
  await takePlace(mira, board.document.id);
  await write(mira, url, [stroke("low", 1, 1, "Zz"), stroke("high", 1, 1, "a0"), stroke("mid", 1, 1, "a0V")]);
  const picture = shaped("pic", "image", { fileId: "f".repeat(64), status: "saved", scale: [1, 1], crop: null }, "a5");
  const box = shaped("box", "rectangle", {}, "a6");
  const result = await write(mira, url, [typed("t1", "Q3 goals"), picture, box]);
  assert.deepEqual(result.accepted, ["t1", "box"]);
  assert.deepEqual(result.refused.map((row) => [row.id, row.code]), [["pic", "file"]]);
  const read = (await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
  assert.deepEqual(read.elements.map((element) => element.id), ["low", "high", "mid", "t1", "box"]);
  assert.equal((await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: document.pages[0]!.id } })).searchText, "Q3 goals");
  const anchored = await write(mira, url, [stroke("a1", 1, 1, "a7", { customData: { ensemble: { anchor: { kind: "block", id: "b1" } } } })]);
  assert.deepEqual(anchored.refused.map((row) => [row.id, row.code]), [["a1", "custom_data"]], "a whiteboard has nothing to anchor to");
});

test("each target takes only its own anchor kinds, and a full page refuses only new elements", async () => {
  const mira = await person();
  const page = await pageInk(mira);
  const onBlock = stroke("blk", 1, 1, "a0", { customData: { ensemble: { anchor: { kind: "block", id: "b1" }, w: 700 } } });
  const onWords = stroke("mark", 1, 1, "a1", { customData: { ensemble: { anchor: { kind: "text", block: "b1", quote: "revenue", start: 0, end: 7, lines: 1, w: 60, h: 18 } } } });
  const onNode = stroke("node", 1, 1, "a2", { customData: { ensemble: { anchor: { kind: "node", id: "n1", w: 100, h: 50 } } } });
  const pageWrite = await write(mira, page.url, [onBlock, onWords, onNode]);
  assert.deepEqual(pageWrite.accepted, ["blk", "mark"]);
  assert.deepEqual(pageWrite.refused.map((row) => [row.id, row.code]), [["node", "custom_data"]]);
  // A block anchor may keep the line it sits beside; one without `dy`, or with half an emoji, is refused.
  const line = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 28 };
  // `kept` is any shape, the refused ones included, so the anchor is cast as the validation tests cast it.
  const onLine = (id: string, kept: Record<string, unknown>, index: string) => stroke(id, 1, 1, index, { customData: { ensemble: { anchor: { kind: "block", id: "b1", line: kept } as never, w: 700 } } });
  const lineWrite = await write(mira, page.url, [onLine("line", line, "a4"), onLine("no-dy", { ...line, dy: undefined }, "a5"), onLine("half", { ...line, prefix: "\ud83c" }, "a6")]);
  assert.deepEqual(lineWrite.accepted, ["line"]);
  assert.deepEqual(lineWrite.refused.map((row) => [row.id, row.code]), [["no-dy", "bounds"], ["half", "custom_data"]]);
  const kept = ((await mira.inject({ method: "GET", url: page.url })).json() as { elements: StoredElement[] }).elements.find((element) => element.id === "line");
  assert.deepEqual(kept && "customData" in kept ? kept.customData?.ensemble?.anchor : null, { kind: "block", id: "b1", line });
  const diagram = await pageInk(mira, "diagram", (await h.prisma.blockDiagram.create({ data: { userId: mira.id, title: "Flow" } })).id);
  const diagramWrite = await write(mira, diagram.url, [onBlock, onWords, onNode]);
  assert.deepEqual(diagramWrite.accepted, ["node"]);
  const file = await h.prisma.document.create({ data: { userId: mira.id, filename: "a.pdf", mediaType: "application/pdf", byteSize: 1, sha256: "e".repeat(64), format: "pdf", original: Buffer.from("x") } });
  const fileInk = await ink(mira, "file", file.id, [{ width: 612, height: 792 }]);
  const fileWrite = await write(mira, `/api/drawings/file/${file.id}/pages/${fileInk.pages[0]!.id}`, [onBlock, stroke("free", 1, 1, "a3")]);
  assert.deepEqual([fileWrite.accepted, fileWrite.refused.map((row) => row.id)], [["free"], ["blk"]]);

  const pageId = page.document.pages[0]!.id;
  await h.prisma.drawingPage.update({ where: { id: pageId }, data: { elementCount: INK_PAGE_LIMIT } });
  const full = await write(mira, page.url, [stroke("new1", 1, 1, "a9"), touch(onBlock), touch(onWords, { isDeleted: true })]);
  assert.deepEqual(full.accepted, ["blk", "mark"]);
  assert.deepEqual(full.refused.map((row) => [row.id, row.code]), [["new1", "budget"]]);

  // A whiteboard has its own limit (from its own stroke budget): it takes new elements up to it.
  const board = await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Wall" });
  await takePlace(mira, board.document.id);
  const boardDoc = await ink(mira, "whiteboard", board.document.id);
  const boardUrl = `/api/drawings/whiteboard/${board.document.id}/pages/${boardDoc.pages[0]!.id}`;
  await h.prisma.drawingPage.update({ where: { id: boardDoc.pages[0]!.id }, data: { elementCount: WHITEBOARD_PAGE_LIMIT - 1 } });
  assert.deepEqual((await write(mira, boardUrl, [stroke("wb1", 1, 1, "a0")])).accepted, ["wb1"]);
  const boardRead = (await mira.inject({ method: "GET", url: boardUrl })).json() as { page: { budget: { limit: number } } };
  assert.equal(boardRead.page.budget.limit, WHITEBOARD_PAGE_LIMIT, "a whiteboard page reports its own limit");
  const pageRead = (await mira.inject({ method: "GET", url: page.url })).json() as { page: { budget: { limit: number } } };
  assert.equal(pageRead.page.budget.limit, INK_PAGE_LIMIT);
  await h.prisma.drawingPage.update({ where: { id: boardDoc.pages[0]!.id }, data: { elementCount: WHITEBOARD_PAGE_LIMIT } });
  assert.deepEqual((await write(mira, boardUrl, [stroke("wb2", 1, 1, "a1")])).refused.map((row) => row.code), ["budget"]);
});

test("no change may leap far past the stored version, a delete or a new id included", async () => {
  const mira = await person();
  const { url } = await pageInk(mira);
  await write(mira, url, [stroke("s1", 5)]);
  const leap = await write(mira, url, [stroke("s1", 5 + VERSION_JUMP_MAX + 1), toTombstone(stroke("s1", 5 + VERSION_JUMP_MAX + 1))]);
  assert.deepEqual(leap.refused.map((row) => [row.id, row.code]), [["s1", "version"]]);
  const deleteLeap = await write(mira, url, [toTombstone(stroke("s1", 5 + VERSION_JUMP_MAX + 1))]);
  assert.deepEqual(deleteLeap.refused.map((row) => [row.id, row.code]), [["s1", "version"]]);
  const fresh = await write(mira, url, [stroke("new-high", VERSION_JUMP_MAX + 1, 5, "a1"), stroke("new-ok", VERSION_JUMP_MAX, 5, "a2")]);
  assert.deepEqual([fresh.accepted, fresh.refused.map((row) => row.id)], [["new-ok"], ["new-high"]]);
  assert.deepEqual((await write(mira, url, [stroke("s1", 5 + VERSION_JUMP_MAX)])).accepted, ["s1"]);
  assert.deepEqual((await write(mira, url, [toTombstone(stroke("s1", 5 + VERSION_JUMP_MAX + 1))])).accepted, ["s1"], "a delete one version up always fits");
});

test("catch-up returns what changed since a seq, tombstones included, and 410 once they are swept", async () => {
  const mira = await person();
  const { url } = await pageInk(mira);
  await write(mira, url, [stroke("a"), stroke("b")]);
  await write(mira, url, [touch(stroke("a"), { isDeleted: true })]);
  const all = (await mira.inject({ method: "GET", url: `${url}/elements?since=0` })).json() as { seq: number; elements: StoredElement[] };
  assert.equal(all.seq, 2);
  assert.deepEqual(all.elements.map((element) => [element.id, element.isDeleted]), [["b", false], ["a", true]]);
  assert.deepEqual(((await mira.inject({ method: "GET", url: `${url}/elements?since=1` })).json() as { elements: StoredElement[] }).elements.map((element) => element.id), ["a"]);
  assert.deepEqual((await mira.inject({ method: "GET", url: `${url}/elements?since=2` })).json(), { seq: 2, elements: [] });
  assert.equal((await mira.inject({ method: "GET", url: `${url}/elements?since=-1` })).statusCode, 400);

  await h.prisma.drawingElement.updateMany({ where: { userId: mira.id, isDeleted: true }, data: { updatedAt: new Date(Date.now() - 31 * 86_400_000) } });
  assert.equal(await sweepTombstones(h.prisma, mira.id, new Date(Date.now() - 30 * 86_400_000)), 1);
  const gone = await mira.inject({ method: "GET", url: `${url}/elements?since=0` });
  assert.equal(gone.statusCode, 410);
  assert.equal(gone.json().code, "reload");
  assert.equal((await mira.inject({ method: "GET", url: `${url}/elements?since=2` })).statusCode, 200);
});

test("another space cannot find, read or write any target's ink", async () => {
  const mira = await person();
  const theo = await person();
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Private task" } });
  await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const targets: Array<[string, string]> = [
    ["page", await note(mira)],
    ["task", task.id],
    ["project", (await h.prisma.project.create({ data: { userId: mira.id, name: "Private" } })).id],
    ["meeting", (await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "Private" } })).id],
    ["diagram", (await h.prisma.blockDiagram.create({ data: { userId: mira.id, title: "Private" } })).id],
    ["file", (await h.prisma.document.create({ data: { userId: mira.id, filename: "a.png", mediaType: "image/png", byteSize: 1, sha256: "c".repeat(64), format: "png", original: Buffer.from("x") } })).id],
    ["whiteboard", (await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Private" })).document.id],
  ];
  for (const [kind, id] of targets) {
    const document = await ink(mira, kind, id, kind === "file" ? [{ width: 10, height: 10 }] : undefined);
    const base = `/api/drawings/${kind}/${id}`;
    const url = `${base}/pages/${document.pages[0]!.id}`;
    if (kind === "whiteboard") await takePlace(mira, id);
    await write(mira, url, [stroke("s1")]);
    for (const request of [
      { method: "GET", url: base },
      { method: "POST", url: base, payload: {} },
      { method: "GET", url },
      { method: "GET", url: `${url}/elements?since=0` },
      { method: "POST", url: `${url}/elements`, payload: { clientId: "x", elements: [touch(stroke("s1"), { isDeleted: true })] } },
    ] as const) {
      const response = await theo.inject(request as never);
      assert.equal(response.statusCode, 404, `${request.method} ${request.url}: ${response.body}`);
    }
    const read = (await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
    assert.deepEqual(read.elements.map((element) => [element.id, element.isDeleted]), [["s1", false]], kind);
  }
});

test("a single shared item reaches its own ink only, at its role, and its notices", async () => {
  const mira = await person();
  const cara = await person();
  const shared = await pageInk(mira);
  const other = await pageInk(mira);
  await write(mira, shared.url, [stroke("s1")]);
  const shareOf = async (kind: string, resourceId: string, role: "view" | "edit") => {
    const response = await as(mira, { method: "POST", url: "/api/sharing/items", payload: { kind, resourceId, personId: cara.id, role } });
    assert.equal(response.statusCode, 201, response.body);
    return (response.json() as { shares: Array<{ id: string }> }).shares[0]!.id;
  };

  const view = await shareOf("page", shared.targetId, "view");
  assert.equal((await as(cara, { method: "GET", url: shared.url }, { share: view })).statusCode, 200);
  assert.equal((await as(cara, { method: "GET", url: `/api/drawings/page/${shared.targetId}` }, { share: view })).statusCode, 200);
  assert.equal((await as(cara, { method: "POST", url: `${shared.url}/elements`, payload: { clientId: "c", elements: [stroke("c1")] } }, { share: view })).statusCode, 403);
  assert.equal((await as(cara, { method: "GET", url: other.url }, { share: view })).statusCode, 403, "another page's ink stays closed");

  await as(mira, { method: "PATCH", url: `/api/sharing/items/${view}`, payload: { role: "edit" } });
  const wrote = await as(cara, { method: "POST", url: `${shared.url}/elements`, payload: { clientId: "c", elements: [stroke("c1", 1, 5, "a1")] } }, { share: view });
  assert.equal(wrote.statusCode, 200, wrote.body);

  // A task share reaches its task page's ink through the task's id; a meeting share only reads.
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Shared task" } });
  await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const taskInk = await pageInk(mira, "task", task.id);
  const taskShare = await shareOf("task", task.id, "edit");
  assert.equal((await as(cara, { method: "POST", url: `${taskInk.url}/elements`, payload: { clientId: "c", elements: [stroke("t1")] } }, { share: taskShare })).statusCode, 200);
  const meeting = await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "Weekly" } });
  const meetingInk = await pageInk(mira, "meeting", meeting.id);
  const meetingShare = await shareOf("meeting", meeting.id, "view");
  assert.equal((await as(cara, { method: "GET", url: meetingInk.url }, { share: meetingShare })).statusCode, 200);
  assert.equal((await as(cara, { method: "POST", url: `${meetingInk.url}/elements`, payload: { clientId: "c", elements: [stroke("m1")] } }, { share: meetingShare })).statusCode, 403);

  // Notices reach the share of the item they name, and no other.
  const notice = (data: Record<string, unknown>) => ({ event: "drawing.changed", data, about: { kind: data.kind as string, id: data.id as string } });
  const pageNotice = notice({ kind: "page", id: shared.targetId, taskId: null, seq: 3 });
  const taskNotice = notice({ kind: "page", id: taskInk.document.targetId, taskId: task.id, seq: 1 });
  const listener = (kind: string, resourceId: string) => ({ accountId: cara.id, owner: false, share: { kind, resourceId } });
  assert.equal(delivers(listener("page", shared.targetId), pageNotice, undefined), true);
  assert.equal(delivers(listener("page", other.targetId), pageNotice, undefined), false);
  assert.equal(delivers(listener("task", task.id), taskNotice, undefined), true);
  assert.equal(delivers(listener("task", task.id), pageNotice, undefined), false);
  assert.equal(delivers(listener("board", randomUUID()), taskNotice, undefined), true);
  assert.equal(delivers(listener("board", randomUUID()), pageNotice, undefined), false);
  assert.equal(delivers(listener("diagram", shared.targetId), pageNotice, undefined), false);
  assert.equal(delivers({ accountId: cara.id, owner: false }, pageNotice, undefined), true, "space members hear about ink on shared content");
});

test("a viewer of the space reads ink, an editor writes it", async () => {
  const mira = await person();
  const vic = await person();
  const eda = await person();
  const { url } = await pageInk(mira);
  await write(mira, url, [stroke("s1")]);
  for (const [member, role] of [[vic, "viewer"], [eda, "editor"]] as const) {
    await as(mira, { method: "POST", url: "/api/sharing/contacts", payload: { personId: member.id } });
    const added = await as(mira, { method: "POST", url: `/api/sharing/spaces/${mira.id}/members`, payload: { personId: member.id, role } });
    assert.equal(added.statusCode, 201, added.body);
  }
  assert.equal((await as(vic, { method: "GET", url }, { space: mira.id })).statusCode, 200);
  assert.equal((await as(vic, { method: "POST", url: `${url}/elements`, payload: { clientId: "v", elements: [stroke("v1")] } }, { space: mira.id })).statusCode, 403);
  const edited = await as(eda, { method: "POST", url: `${url}/elements`, payload: { clientId: "e", elements: [stroke("e1", 1, 5, "a1")] } }, { space: mira.id });
  assert.equal(edited.statusCode, 200, edited.body);
  const row = await h.prisma.drawingElement.findFirstOrThrow({ where: { elementId: "e1" } });
  assert.equal(row.userId, mira.id, "ink belongs to the space");
  assert.equal(row.updatedBy, eda.id, "and records who drew it");
});

test("ink follows its target through Trash: hidden while trashed, back on restore, gone when deleted for good", async () => {
  const mira = await person();
  const { targetId: noteId, url, document } = await pageInk(mira);
  await write(mira, url, [stroke("s1")]);
  await h.prisma.taskPage.update({ where: { id: noteId }, data: { deletedAt: new Date() } });
  assert.equal((await mira.inject({ method: "GET", url })).statusCode, 404);
  assert.equal((await mira.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "a", elements: [stroke("s2")] } })).statusCode, 404);
  const restored = await mira.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "page", id: noteId } });
  assert.equal(restored.statusCode, 200, restored.body);
  assert.deepEqual(((await mira.inject({ method: "GET", url })).json().elements as StoredElement[]).map((element) => element.id), ["s1"]);
  await h.prisma.taskPage.delete({ where: { id: noteId } });
  assert.equal(await h.prisma.drawingDocument.count({ where: { id: document.id } }), 0);
  assert.equal(await h.prisma.drawingElement.count({ where: { pageId: document.pages[0]!.id } }), 0);

  const purge: Array<[string, () => Promise<string>, (id: string) => Promise<unknown>]> = [
    ["project", async () => (await h.prisma.project.create({ data: { userId: mira.id, name: "P" } })).id, (id) => h.prisma.project.delete({ where: { id } })],
    ["meeting", async () => (await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "M" } })).id, (id) => h.prisma.meetingSession.delete({ where: { id } })],
    ["diagram", async () => (await h.prisma.blockDiagram.create({ data: { userId: mira.id, title: "D" } })).id, (id) => h.prisma.blockDiagram.delete({ where: { id } })],
    [
      "file",
      async () => (await h.prisma.document.create({ data: { userId: mira.id, filename: "s.png", mediaType: "image/png", byteSize: 4, sha256: "d".repeat(64), format: "png", original: Buffer.from("png!") } })).id,
      (id) => h.prisma.document.delete({ where: { id } }),
    ],
  ];
  for (const [kind, make, remove] of purge) {
    const id = await make();
    const made = await ink(mira, kind, id, kind === "file" ? [{ width: 800, height: 600 }] : undefined);
    await remove(id);
    assert.equal(await h.prisma.drawingDocument.count({ where: { id: made.id } }), 0, kind);
  }
});

test("duplicating a page or diagram, and page templates, carry the ink", async () => {
  const mira = await person();
  const page = (await mira.inject({ method: "POST", url: "/api/pages" })).json().page as { id: string };
  const { url } = await pageInk(mira, "page", page.id);
  await write(mira, url, [stroke("s1"), stroke("s2", 1, 5, "a1")]);
  const copy = (await mira.inject({ method: "POST", url: `/api/pages/${page.id}/duplicate` })).json().page as { id: string };
  const copied = (await mira.inject({ method: "GET", url: `/api/drawings/page/${copy.id}` })).json().document as Doc;
  assert.equal(copied.pages[0]!.seq, 1);
  const copyRead = (await mira.inject({ method: "GET", url: `/api/drawings/page/${copy.id}/pages/${copied.pages[0]!.id}` })).json() as { elements: StoredElement[] };
  assert.deepEqual(copyRead.elements.map((element) => element.id), ["s1", "s2"]);

  const template = (await mira.inject({ method: "POST", url: `/api/pages/${page.id}/template`, payload: { title: "Lecture" } })).json().template as { id: string };
  assert.equal(await h.prisma.drawingDocument.count({ where: { userId: mira.id, targetKind: "template", targetId: template.id } }), 1);
  const made = (await mira.inject({ method: "POST", url: `/api/page-templates/${template.id}/create` })).json().page as { id: string };
  const fromTemplate = (await mira.inject({ method: "GET", url: `/api/drawings/page/${made.id}` })).json().document as Doc;
  assert.equal(fromTemplate.pages[0]!.seq, 1);
  await mira.inject({ method: "DELETE", url: `/api/page-templates/${template.id}` });
  assert.equal(await h.prisma.drawingDocument.count({ where: { userId: mira.id, targetKind: "template" } }), 0);

  const diagram = (await mira.inject({ method: "POST", url: "/api/diagrams", payload: { source: "node a \"A\"\n" } })).json().diagram as { id: string };
  const diagramInk = await pageInk(mira, "diagram", diagram.id);
  await write(mira, diagramInk.url, [stroke("d1")]);
  const diagramCopy = (await mira.inject({ method: "POST", url: `/api/diagrams/${diagram.id}/duplicate` })).json().diagram as { id: string };
  assert.equal((await mira.inject({ method: "GET", url: `/api/drawings/diagram/${diagramCopy.id}` })).json().document.pages[0].seq, 1);
});

test("ink whose diagram block is removed is marked lost, found again when the block returns, and swept after 30 days", async () => {
  const mira = await person();
  const created = (await mira.inject({ method: "POST", url: "/api/diagrams", payload: { source: "node a \"A\"\nnode b \"B\"\n" } })).json().diagram as { id: string; version: number };
  const { url, document } = await pageInk(mira, "diagram", created.id);
  const onNode = (id: string, node: string, index: string) => stroke(id, 1, 5, index, { customData: { ensemble: { anchor: { kind: "node", id: node, w: 120, h: 60 }, at: { x: 5, y: 5 } } } });
  await write(mira, url, [onNode("ia", "a", "a0"), onNode("ib", "b", "a1"), stroke("free", 1, 5, "a2")]);
  const lostAt = async (elementId: string) => (await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId: document.pages[0]!.id, elementId } })).anchorLostAt;

  const without = await mira.inject({ method: "PATCH", url: `/api/diagrams/${created.id}`, payload: { source: "node a \"A\"\n", version: created.version } });
  assert.equal(without.statusCode, 200, without.body);
  assert.equal(await lostAt("ia"), null);
  assert.ok(await lostAt("ib"));
  assert.equal(await lostAt("free"), null);
  const read = (await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
  assert.deepEqual(read.elements.map((element) => element.id), ["ia", "ib", "free"], "lost ink is kept and sent; the host hides it");

  const back = await mira.inject({ method: "POST", url: `/api/diagrams/${created.id}/restore`, payload: { version: created.version } });
  assert.equal(back.statusCode, 200, back.body);
  assert.equal(await lostAt("ib"), null);

  const latest = (await mira.inject({ method: "GET", url: `/api/diagrams/${created.id}` })).json().diagram as { version: number };
  await mira.inject({ method: "PATCH", url: `/api/diagrams/${created.id}`, payload: { source: "node a \"A\"\n", version: latest.version } });
  await h.prisma.drawingElement.updateMany({ where: { elementId: "ib" }, data: { anchorLostAt: new Date(Date.now() - 31 * 86_400_000) } });
  assert.equal(await sweepLostInk(h.prisma, mira.id, new Date(Date.now() - 30 * 86_400_000)), 1);
  const swept = (await mira.inject({ method: "GET", url: `${url}/elements?since=1` })).json() as { seq: number; elements: StoredElement[] };
  assert.deepEqual(swept.elements.map((element) => [element.id, element.isDeleted, element.version]), [["ib", true, 2]]);
  assert.equal((await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: document.pages[0]!.id } })).elementCount, 2);
});

test("account export includes every drawing table and deletion removes them", async () => {
  const mira = await person();
  const { url, document } = await pageInk(mira);
  await write(mira, url, [stroke("s1")]);
  await h.prisma.drawingBlob.create({ data: { userId: mira.id, documentId: document.id, pageId: document.pages[0]!.id, role: "thumbnail", mime: "image/webp", size: 3, sha256: "d".repeat(64), bytes: Buffer.from("abc") } });
  const exported = await exportAccountData(h.prisma, mira.id);
  for (const table of ["drawing_documents", "drawing_pages", "drawing_elements", "drawing_blobs"]) assert.equal(exported.tables[table]?.length, 1, table);
  assert.equal((exported.tables.drawing_elements![0] as { element_id: string }).element_id, "s1");
  await deleteAccountData(h.prisma, mira.id);
  for (const count of [
    h.prisma.drawingDocument.count({ where: { userId: mira.id } }),
    h.prisma.drawingPage.count({ where: { userId: mira.id } }),
    h.prisma.drawingElement.count({ where: { userId: mira.id } }),
    h.prisma.drawingBlob.count({ where: { userId: mira.id } }),
  ]) {
    assert.equal(await count, 0);
  }
});

test("two clients drawing on one target converge", async () => {
  const mira = await person();
  const { url } = await pageInk(mira);
  const clients = ["left", "right"].map((clientId) => ({ clientId, elements: [] as StoredElement[], known: 0 }));
  type Client = (typeof clients)[number];
  const catchUp = async (client: Client) => {
    const changes = (await mira.inject({ method: "GET", url: `${url}/elements?since=${client.known}` })).json() as { seq: number; elements: StoredElement[] };
    client.elements = reconcile(client.elements, changes.elements).elements;
    client.known = changes.seq;
  };
  const send = async (client: Client, elements: StoredElement[]) => {
    client.elements = reconcile(client.elements, elements).elements;
    const result = await write(mira, url, elements, client.clientId);
    client.elements = reconcile(client.elements, result.superseded).elements;
    // Only a batch that wrote owns its seq, as in lib/draw/sync.ts.
    if (result.wrote && result.seq === client.known + 1) client.known = result.seq;
    else if (result.seq > client.known) await catchUp(client);
  };
  const [left, right] = clients as [Client, Client];
  const shared = stroke("shared", 1, 50, "a0");
  await send(left, [shared, stroke("l1", 1, 1, "a1")]);
  await catchUp(right);
  await Promise.all([
    send(left, [{ ...touch(shared, { strokeColor: "#1971c2" }), versionNonce: 30 }, stroke("l2", 1, 1, "a2")]),
    send(right, [{ ...touch(shared, { strokeColor: "#e03131" }), versionNonce: 10 }, touch(stroke("l1", 1, 1, "a1"), { isDeleted: true }), stroke("r1", 1, 1, "a3")]),
  ]);
  await catchUp(left);
  await catchUp(right);
  const live = (client: Client) => client.elements.filter((element) => !element.isDeleted);
  assert.deepEqual(live(left), live(right));
  assert.deepEqual(live(left).map((element) => element.id), ["shared", "l2", "r1"]);
  assert.equal((live(left)[0] as { strokeColor: string }).strokeColor, "#e03131");
  assert.deepEqual(((await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] }).elements, live(left));
});

test("element writes are rate limited per page", async () => {
  const mira = await person();
  const { url } = await pageInk(mira);
  process.env.ENSEMBLE_RATE_DRAWINGS_LIMIT = "2";
  try {
    await write(mira, url, [stroke("a")]);
    await write(mira, url, [stroke("b")]);
    assert.equal((await mira.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "a", elements: [stroke("c")] } })).statusCode, 429);
    const other = await pageInk(mira);
    assert.equal((await mira.inject({ method: "POST", url: `${other.url}/elements`, payload: { clientId: "a", elements: [stroke("c")] } })).statusCode, 200);
  } finally {
    delete process.env.ENSEMBLE_RATE_DRAWINGS_LIMIT;
  }
});

test("shares of a diagram, a board and a task, and public links, reach ink as their item allows", async () => {
  const mira = await person();
  const cara = await person();
  const shareOf = async (kind: string, resourceId: string, role: "view" | "edit") => {
    const response = await as(mira, { method: "POST", url: "/api/sharing/items", payload: { kind, resourceId, personId: cara.id, role } });
    assert.equal(response.statusCode, 201, response.body);
    return (response.json() as { shares: Array<{ id: string }> }).shares[0]!.id;
  };
  const diagram = (await mira.inject({ method: "POST", url: "/api/diagrams", payload: { source: "node a \"A\"\n" } })).json().diagram as { id: string };
  const diagramInk = await pageInk(mira, "diagram", diagram.id);
  const diagramView = await shareOf("diagram", diagram.id, "view");
  assert.equal((await as(cara, { method: "GET", url: diagramInk.url }, { share: diagramView })).statusCode, 200);
  assert.equal((await as(cara, { method: "POST", url: `${diagramInk.url}/elements`, payload: { clientId: "c", elements: [stroke("d1")] } }, { share: diagramView })).statusCode, 403);
  await as(mira, { method: "PATCH", url: `/api/sharing/items/${diagramView}`, payload: { role: "edit" } });
  assert.equal((await as(cara, { method: "POST", url: `${diagramInk.url}/elements`, payload: { clientId: "c", elements: [stroke("d1")] } }, { share: diagramView })).statusCode, 200);

  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "On the board" } });
  const taskPage = await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const taskInk = await pageInk(mira, "task", task.id);
  const standalone = await pageInk(mira);
  const boardShare = await shareOf("board", mira.id, "view");
  assert.equal((await as(cara, { method: "GET", url: taskInk.url }, { share: boardShare })).statusCode, 200, "a board share reads any task page's ink");
  assert.equal((await as(cara, { method: "POST", url: `${taskInk.url}/elements`, payload: { clientId: "c", elements: [stroke("b1")] } }, { share: boardShare })).statusCode, 403);
  assert.equal((await as(cara, { method: "GET", url: standalone.url }, { share: boardShare })).statusCode, 403, "but no standalone page's");

  const taskShare = await shareOf("task", task.id, "edit");
  const byPage = `/api/drawings/page/${taskPage.id}/pages/${taskInk.document.pages[0]!.id}`;
  assert.equal((await as(cara, { method: "GET", url: byPage }, { share: taskShare })).statusCode, 403, "a task share reaches ink through the task's id only");

  const link = (await mira.inject({ method: "POST", url: "/api/links", payload: { kind: "page", resourceId: standalone.targetId, role: "edit" } })).json().link as { token: string };
  const visitor = { "x-ensemble-link": link.token, "x-ensemble-visitor": "visitor-one-123" };
  assert.equal((await h.app.inject({ method: "GET", url: standalone.url, headers: visitor })).statusCode, 200, "a public link reads its page's ink");
  assert.equal((await h.app.inject({ method: "POST", url: `${standalone.url}/elements`, headers: visitor, payload: { clientId: "v", elements: [stroke("v1")] } })).statusCode, 403, "and never writes it, even an edit link");
});

test("purging a task removes its page's ink", async () => {
  const mira = await person();
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Short-lived" } });
  await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const { document, url } = await pageInk(mira, "task", task.id);
  await write(mira, url, [stroke("s1")]);
  await h.prisma.task.delete({ where: { id: task.id } });
  assert.equal(await h.prisma.drawingDocument.count({ where: { id: document.id } }), 0);
});

test("a page and a space hold bounded bytes: growth past either is refused, shrinking and erasing go through", async () => {
  const mira = await person();
  const { url, document } = await pageInk(mira);
  await write(mira, url, [stroke("s1"), stroke("s2", 1, 5, "a1")]);
  const pageId = document.pages[0]!.id;
  const before = (await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: pageId } })).approxBytes;
  await h.prisma.drawingPage.update({ where: { id: pageId }, data: { approxBytes: INK_PAGE_BYTES - 10 } });
  const full = await write(mira, url, [
    stroke("s3", 1, 5, "a2"),
    touch(stroke("s1"), { points: [[0, 0]], pressures: [0.5] }),
    touch(stroke("s2", 1, 5, "a1"), { isDeleted: true }),
    toTombstone(stroke("never-sent", 3, 5, "a4")),
  ]);
  assert.deepEqual(full.accepted.sort(), ["never-sent", "s1", "s2"], "erasing, a stroke drawn and erased before it was sent included, always goes through");
  assert.equal(await h.prisma.drawingElement.count({ where: { pageId, elementId: "never-sent" } }), 0, "a never-sent stroke's delete writes no row");
  assert.deepEqual(full.refused.map((row) => [row.id, row.code]), [["s3", "budget"]]);
  assert.ok(full.refused[0]!.reason.includes("page"));
  await h.prisma.drawingPage.update({ where: { id: pageId }, data: { approxBytes: before } });
  const other = await pageInk(mira);
  await h.prisma.drawingPage.update({ where: { id: other.document.pages[0]!.id }, data: { approxBytes: INK_SPACE_BYTES } });
  forgetSpaceInkBytes();
  const space = await write(mira, url, [stroke("s4", 1, 5, "a3")]);
  assert.deepEqual(space.refused.map((row) => [row.id, row.code]), [["s4", "budget"]]);
  assert.ok(space.refused[0]!.reason.includes("space"));
});

test("sweeping lost ink tells open tabs", async () => {
  const mira = await person();
  const created = (await mira.inject({ method: "POST", url: "/api/diagrams", payload: { source: "node a \"A\"\n" } })).json().diagram as { id: string };
  const { url, document } = await pageInk(mira, "diagram", created.id);
  await write(mira, url, [stroke("ia", 1, 5, "a0", { customData: { ensemble: { anchor: { kind: "node", id: "gone", w: 10, h: 10 } } } })]);
  await h.prisma.drawingElement.updateMany({ where: { pageId: document.pages[0]!.id }, data: { anchorLostAt: new Date(Date.now() - 31 * 86_400_000) } });
  const frames: unknown[] = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === mira.id && frame.event === "drawing.changed") frames.push(frame.data);
  });
  try {
    assert.equal(await sweepLostInk(h.prisma, mira.id, new Date(Date.now() - 30 * 86_400_000)), 1);
  } finally {
    stop();
  }
  assert.deepEqual(frames, [{ kind: "diagram", id: created.id, taskId: null, documentId: document.id, pageId: document.pages[0]!.id, seq: 2, clientId: null }]);
});

test("the write limit is per person and page", async () => {
  const mira = await person();
  const eda = await person();
  await as(mira, { method: "POST", url: "/api/sharing/contacts", payload: { personId: eda.id } });
  await as(mira, { method: "POST", url: `/api/sharing/spaces/${mira.id}/members`, payload: { personId: eda.id, role: "editor" } });
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Limited" } });
  const taskPage = await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const { url, document } = await pageInk(mira, "task", task.id);
  const asPage = `/api/drawings/page/${taskPage.id}/pages/${document.pages[0]!.id}`;
  process.env.ENSEMBLE_RATE_DRAWINGS_LIMIT = "2";
  try {
    await write(mira, url, [stroke("a")]);
    await write(mira, asPage, [stroke("b")]);
    assert.equal((await mira.inject({ method: "POST", url: `${asPage}/elements`, payload: { clientId: "a", elements: [stroke("c")] } })).statusCode, 429, "one page is one bucket by either route");
    const other = await as(eda, { method: "POST", url: `${url}/elements`, payload: { clientId: "e", elements: [stroke("e1")] } }, { space: mira.id });
    assert.equal(other.statusCode, 200, "another person drawing on it has their own allowance");
  } finally {
    delete process.env.ENSEMBLE_RATE_DRAWINGS_LIMIT;
  }
});

test("the assistant's diagram edits mark ink on a removed block lost, in the same write", async () => {
  const mira = await person();
  const created = (await mira.inject({ method: "POST", url: "/api/diagrams", payload: { source: "node a \"A\"\nnode b \"B\"\n" } })).json().diagram as { id: string };
  const { url, document } = await pageInk(mira, "diagram", created.id);
  await write(mira, url, [stroke("ib", 1, 5, "a0", { customData: { ensemble: { anchor: { kind: "node", id: "b", w: 120, h: 60 } } } })]);
  const ctx = { prisma: h.prisma, userId: mira.id, actor: "agent", app: h.app, settings: { assistant: { allowedWriteAreas: ["context"] } } } as unknown as Parameters<(typeof diagramTools)[number]["run"]>[0];
  const tool = (name: string) => diagramTools.find((item) => item.name === name)!;
  await tool("hub_edit_diagram").run(ctx, { diagramId: created.id, ops: [{ op: "remove_node", id: "b" }] });
  const row = await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId: document.pages[0]!.id, elementId: "ib" } });
  assert.ok(row.anchorLostAt, "removing the block through the assistant marks its ink lost");
  await tool("hub_update_diagram").run(ctx, { diagramId: created.id, text: "node a \"A\"\nnode b \"B\"\n" });
  assert.equal((await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId: document.pages[0]!.id, elementId: "ib" } })).anchorLostAt, null);
});

test("a refused edit of a stored mark answers its stored copy, so the sender puts it back", async () => {
  const mira = await person();
  const { url, document } = await pageInk(mira);
  const mark = stroke("mark");
  await write(mira, url, [mark]);
  await h.prisma.drawingPage.update({ where: { id: document.pages[0]!.id }, data: { approxBytes: INK_PAGE_BYTES - 10 } });
  const grown = touch(mark, { points: Array.from({ length: 50 }, (_, i) => [i, i] as const), pressures: [] });
  const answer = await write(mira, url, [grown, stroke("fresh", 1, 5, "a1"), { ...touch(mark), type: "iframe" }]);
  assert.deepEqual(answer.refused.map((row) => [row.id, row.code]), [["mark", "type"], ["mark", "budget"], ["fresh", "budget"]]);
  assert.deepEqual(answer.kept.map((element) => [element.id, element.version]), [["mark", 1]], "only a mark the page has comes back");
});

test("copying ink stops at the space's total: the copy is made without its ink, and says so", async () => {
  const mira = await person();
  const page = (await mira.inject({ method: "POST", url: "/api/pages" })).json().page as { id: string };
  const { url } = await pageInk(mira, "page", page.id);
  await write(mira, url, [stroke("s1")]);
  const other = await pageInk(mira);
  await h.prisma.drawingPage.update({ where: { id: other.document.pages[0]!.id }, data: { approxBytes: INK_SPACE_BYTES } });
  forgetSpaceInkBytes();
  const copied = await mira.inject({ method: "POST", url: `/api/pages/${page.id}/duplicate` });
  assert.equal(copied.statusCode, 201, copied.body);
  assert.equal(copied.json().inkLeftBehind, true);
  assert.deepEqual((await mira.inject({ method: "GET", url: `/api/drawings/page/${copied.json().page.id}` })).json().document, null);
  await h.prisma.drawingPage.update({ where: { id: other.document.pages[0]!.id }, data: { approxBytes: 0 } });
  forgetSpaceInkBytes();
  const again = await mira.inject({ method: "POST", url: `/api/pages/${page.id}/duplicate` });
  assert.equal(again.json().inkLeftBehind, undefined);
});

test("sizes are UTF-8 bytes, and a page's search text reads a bounded amount", async () => {
  const mira = await person();
  const board = await createWhiteboard(h.prisma, { space: mira.id, account: mira.id, title: "Wide" });
  const { url, document } = await pageInk(mira, "whiteboard", board.document.id);
  await takePlace(mira, board.document.id);
  const words = "\u6587".repeat(10_000);
  const result = await write(mira, url, [shaped("cjk", "text", { text: words, originalText: words, fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25 })]);
  assert.deepEqual(result.accepted, ["cjk"]);
  const row = await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId: document.pages[0]!.id, elementId: "cjk" } });
  assert.ok(row.size > 60_000, `three bytes a character: ${row.size}`);
  const keys = keysBetween("a1", null, 12);
  const many = keys.map((key, i) => {
    const text = `${String.fromCharCode(65 + i)}${"x".repeat(19_999)}`;
    return shaped(`t${i}`, "text", { text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25 }, key);
  });
  await write(mira, url, many);
  const page = await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: document.pages[0]!.id } });
  assert.ok(page.searchText.length <= 100_000, `search text is capped: ${page.searchText.length}`);
});

test("a delete of a mark the page never had is accepted without writing a row, at any size (R1)", async () => {
  const mira = await person();
  const { url, document } = await pageInk(mira);
  const pageId = document.pages[0]!.id;
  await write(mira, url, [stroke("kept")]);
  await h.prisma.drawingPage.update({ where: { id: pageId }, data: { approxBytes: INK_PAGE_BYTES - 10 } });
  const before = await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: pageId } });
  const ghosts = Array.from({ length: 1_000 }, (_, i) => toTombstone(stroke(`ghost-${i}`, 3, 5, "a1")));
  const answer = await write(mira, url, ghosts);
  assert.equal(answer.accepted.length, 1_000);
  assert.equal(answer.wrote, false, "nothing was written");
  assert.equal(await h.prisma.drawingElement.count({ where: { pageId, elementId: { startsWith: "ghost-" } } }), 0);
  const after = await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: pageId } });
  assert.deepEqual([after.approxBytes, after.seq], [before.approxBytes, before.seq]);
  // Erasing a mark the page has still goes through at the cap, and replaces its row.
  const erased = await write(mira, url, [toTombstone(touch(stroke("kept")))]);
  assert.deepEqual([erased.accepted, erased.wrote], [["kept"], true]);
  const doc = await h.prisma.drawingDocument.findUniqueOrThrow({ where: { id: document.id } });
  assert.equal(doc.updatedBy, mira.id, "the document is stamped after the write commits");
});

test("a public link reads its own page's, task's and meeting's ink, read only, and no other ink", async () => {
  const mira = await person();
  const anon = (token: string, request: InjectOptions) =>
    h.app.inject({ ...request, headers: { ...(request.headers as Record<string, string>), "x-ensemble-link": token, "x-ensemble-visitor": "visitor-ink-123" } });
  const link = async (kind: string, resourceId: string, role = "view") => {
    const made = await mira.inject({ method: "POST", url: "/api/links", payload: { kind, resourceId, role } });
    assert.equal(made.statusCode, 201, made.body);
    return made.json().link.token as string;
  };
  const pageId = await note(mira, "Linked");
  const { url, document } = await pageInk(mira, "page", pageId);
  await write(mira, url, [stroke("lk1")]);
  // A link that can edit the text still only reads the ink.
  const token = await link("page", pageId, "edit");
  const read = await anon(token, { method: "GET", url: `/api/drawings/page/${pageId}` });
  assert.equal(read.statusCode, 200, read.body);
  assert.equal(read.json().document.id, document.id);
  const pageRead = await anon(token, { method: "GET", url });
  assert.equal(pageRead.statusCode, 200, pageRead.body);
  assert.deepEqual((pageRead.json().elements as StoredElement[]).map((element) => element.id), ["lk1"]);
  assert.equal((await anon(token, { method: "GET", url: `${url}/elements?since=0` })).statusCode, 200);
  assert.equal((await anon(token, { method: "POST", url: `${url}/elements`, payload: { clientId: "v", elements: [stroke("lk2")] } })).statusCode, 403, "no ink written");
  assert.equal((await anon(token, { method: "POST", url: `/api/drawings/page/${pageId}`, payload: {} })).statusCode, 403);
  const otherId = await note(mira, "Not linked");
  await pageInk(mira, "page", otherId);
  assert.equal((await anon(token, { method: "GET", url: `/api/drawings/page/${otherId}` })).statusCode, 403, "another page's ink stays private");

  // A task's page by the task's id, and a meeting's notes.
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Linked task" } });
  await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const taskInk = await pageInk(mira, "task", task.id);
  await write(mira, taskInk.url, [stroke("tk1")]);
  const taskToken = await link("task", task.id);
  assert.equal((await anon(taskToken, { method: "GET", url: taskInk.url })).json().elements[0].id, "tk1");
  const session = await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "Linked meeting", status: "ended", startedAt: new Date() } });
  const meetingInk = await pageInk(mira, "meeting", session.id);
  await write(mira, meetingInk.url, [stroke("mk1")]);
  const meetingToken = await link("meeting", session.id);
  assert.equal((await anon(meetingToken, { method: "GET", url: meetingInk.url })).json().elements[0].id, "mk1");
  assert.equal((await anon(meetingToken, { method: "POST", url: `${meetingInk.url}/elements`, payload: { clientId: "v", elements: [stroke("mk2")] } })).statusCode, 403);
});

test("a public link reads only the ink on the page: lost ink is left out, and comes as a tombstone in its changes", async () => {
  const mira = await person();
  const pageId = await note(mira, "Lost on a link");
  const { url, document } = await pageInk(mira, "page", pageId);
  await write(mira, url, [stroke("here", 1, 5, "a0"), stroke("gone", 1, 6, "a1")]);
  await h.prisma.drawingElement.updateMany({ where: { pageId: document.pages[0]!.id, elementId: "gone" }, data: { anchorLostAt: new Date() } });
  const made = await mira.inject({ method: "POST", url: "/api/links", payload: { kind: "page", resourceId: pageId, role: "view" } });
  assert.equal(made.statusCode, 201, made.body);
  const token = made.json().link.token as string;
  const visitor = (request: InjectOptions) => h.app.inject({ ...request, headers: { "x-ensemble-link": token, "x-ensemble-visitor": "visitor-lost-456" } });
  const ids = (body: { elements: StoredElement[] }) => body.elements.map((element) => element.id).sort();
  assert.deepEqual(ids((await mira.inject({ method: "GET", url })).json()), ["gone", "here"], "the owner reads both; the page hides the lost one and offers Show");
  assert.deepEqual(ids((await visitor({ method: "GET", url })).json()), ["here"], "a visitor reads only the ink on the page");
  const changes = (await visitor({ method: "GET", url: `${url}/elements?since=0` })).json() as { elements: StoredElement[] };
  assert.deepEqual(Object.fromEntries(changes.elements.map((element) => [element.id, element.isDeleted])), { here: false, gone: true }, "a lost row reaches a visitor as a tombstone");
  const own = (await mira.inject({ method: "GET", url: `${url}/elements?since=0` })).json() as { elements: StoredElement[] };
  assert.equal(own.elements.find((element) => element.id === "gone")?.isDeleted, false, "the owner's changes carry it as it is");
});

test("a lost-ink notice goes out once the record's write commits, and never for one rolled back", async () => {
  const mira = await person();
  const pageId = await note(mira, "Told after the commit");
  const { url, document } = await pageInk(mira, "page", pageId);
  await write(mira, url, [stroke("mark", 1, 5, "a0", { customData: { ensemble: { anchor: { kind: "block", id: "b1" }, w: 700, at: { x: 5, y: 5 } } } })]);
  const target = { kind: "page" as const, id: pageId };
  const frames: unknown[] = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === mira.id && frame.event === "drawing.changed") frames.push(frame.data);
  });
  try {
    // Inside the record's write: nothing is said until it commits.
    await h.prisma.$transaction(async (tx) => {
      await markLostInk(tx, { space: mira.id, target, ids: [] });
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(frames.length, 0, "not before the commit");
    });
    assert.equal(frames.length, 1, "once it has committed");
    // A write that rolls back says nothing, and leaves the mark as it was.
    await assert.rejects(h.prisma.$transaction(async (tx) => {
      await markLostInk(tx, { space: mira.id, target, ids: ["b1"] });
      throw new Error("rolled back");
    }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(frames.length, 1);
    assert.ok((await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId: document.pages[0]!.id, elementId: "mark" } })).anchorLostAt, "still lost");
    // Through an extended client (its transaction keeps its extensions and holds the notice the same way).
    const extended = h.prisma.$extends({});
    await extended.$transaction(async (tx) => {
      await markLostInk(tx as never, { space: mira.id, target, ids: ["b1"] });
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(frames.length, 1, "not before an extended client's commit");
    });
    assert.equal(frames.length, 2, "once it has committed");
  } finally {
    stop();
  }
});

test("after-commit work that fails is logged and never fails the write; work with no commit to wait for warns", async () => {
  const { afterCommit } = await import("../lib/prisma.js");
  const warned: unknown[][] = [];
  const realWarn = console.warn;
  const env = process.env.NODE_ENV;
  console.warn = (...args: unknown[]) => void warned.push(args);
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    // Work that throws, in a transaction: the transaction stands and the failure is logged.
    assert.equal(await h.prisma.$transaction(async (tx) => {
      afterCommit(tx, () => {
        throw new Error("work broke");
      });
      return 7;
    }), 7);
    assert.ok(warned.some(([first, error]) => first === "After-commit work failed:" && (error as Error).message === "work broke"));
    // Outside a transaction a throw, even a synchronous one, does not escape, and is logged.
    assert.doesNotThrow(() => afterCommit(h.prisma, () => {
      throw new Error("sync broke");
    }));
    await tick();
    assert.ok(warned.some(([first, error]) => first === "After-commit work failed:" && (error as Error).message === "sync broke"));
    // A transaction the shared client never opened, or one already over, is an error in tests...
    process.env.NODE_ENV = "test";
    assert.throws(() => afterCommit({} as never, () => undefined), /did not open/);
    let over: object | null = null;
    await h.prisma.$transaction(async (tx) => {
      over = tx;
    });
    assert.throws(() => afterCommit(over as never, () => undefined), /already over/);
    // ...and a warning elsewhere, with the work run at once.
    process.env.NODE_ENV = "development";
    let ran = false;
    afterCommit({} as never, () => {
      ran = true;
    });
    await tick();
    assert.ok(ran);
    assert.ok(warned.some(([first]) => /did not open/.test(String(first))));
  } finally {
    console.warn = realWarn;
    if (env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env;
  }
});

test("a mark lost and found again moves to a new seq, so a link reader's catch-up brings it back", async () => {
  const mira = await person();
  const pageId = await note(mira, "Back on a link");
  const { url } = await pageInk(mira, "page", pageId);
  await write(mira, url, [stroke("mark", 1, 5, "a0", { customData: { ensemble: { anchor: { kind: "block", id: "b1" }, w: 700, at: { x: 5, y: 5 } } } })]);
  const made = await mira.inject({ method: "POST", url: "/api/links", payload: { kind: "page", resourceId: pageId, role: "view" } });
  const token = made.json().link.token as string;
  const visitor = (request: InjectOptions) => h.app.inject({ ...request, headers: { "x-ensemble-link": token, "x-ensemble-visitor": "visitor-back-789" } });
  const since = async (seq: number) => (await visitor({ method: "GET", url: `${url}/elements?since=${seq}` })).json() as { seq: number; elements: StoredElement[] };
  const start = (await since(0)).seq;
  const target = { kind: "page" as const, id: pageId };
  // The block goes: the mark is lost, and a visitor catching up gets it as a tombstone.
  assert.deepEqual(await markLostInk(h.prisma, { space: mira.id, target, ids: [] }), { lost: 1, found: 0 });
  const gone = await since(start);
  assert.ok(gone.seq > start, "the page's seq moved");
  assert.deepEqual(gone.elements.map((element) => [element.id, element.isDeleted]), [["mark", true]]);
  // The block comes back (an undo): the visitor's next catch-up brings the mark.
  assert.deepEqual(await markLostInk(h.prisma, { space: mira.id, target, ids: ["b1"] }), { lost: 0, found: 1 });
  const back = await since(gone.seq);
  assert.ok(back.seq > gone.seq);
  assert.deepEqual(back.elements.map((element) => [element.id, element.isDeleted]), [["mark", false]]);
  // Nothing changed: no new seq.
  await markLostInk(h.prisma, { space: mira.id, target, ids: ["b1"] });
  assert.equal((await since(back.seq)).elements.length, 0);
});
