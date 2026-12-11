/**
 * The Ensemble phone app's file annotation on tablets (ensemblework/ensemble-app; SYSTEM_DESIGN §13 there) signs in
 * with a `mobile` key: a file's drawing routes answer that key as they answer the signed-in web, one drawing page per
 * source page, and another account's key reaches none of them. Through the whole app on in-memory PGlite.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { newFreedraw, touch, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub } = await import("../lib/sse.js");
after(() => h.close());

type Doc = { id: string; kind: string; pages: Array<{ id: string; sourcePageIndex: number | null }> };

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

async function pdf(owner: Pick<HttpUser, "id">) {
  return h.prisma.document.create({ data: { userId: owner.id, filename: "brief.pdf", mediaType: "application/pdf", byteSize: 8, sha256: "c".repeat(64), format: "pdf", original: Buffer.from("%PDF-1.7") } });
}

/** Free ink on a page of the file, in its points (a file frame takes no anchors). */
const free = (id: string, x = 40) => newFreedraw({ id, x, y: 60, index: "a0", points: [[0, 0], [30, 12]], pressures: [0.4, 0.6] });
const pages = [
  { width: 612, height: 792 },
  { width: 612, height: 792 },
  { width: 792, height: 612 },
];

test("a mobile key opens a file's drawing with its page sizes, writes and reads one page, catches up, and hears each write", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const file = await pdf(mira);
  const base = `/api/drawings/file/${file.id}`;
  const frames: Array<{ data: { documentId?: string; pageId?: string; clientId?: string | null } }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === mira.id && frame.event === "drawing.changed") frames.push(frame as never);
  });
  try {
    // Nothing drawn yet; the first stroke opens the drawing with every page's size.
    const first = await phone.inject({ method: "GET", url: base });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal((first.json() as { document: unknown }).document, null);
    assert.equal((await phone.inject({ method: "POST", url: base, payload: {} })).statusCode, 400, "a file needs its page sizes");
    const opened = await phone.inject({ method: "POST", url: base, payload: { pages } });
    assert.ok(opened.statusCode === 200 || opened.statusCode === 201, opened.body);
    const document = (opened.json() as { document: Doc }).document;
    assert.equal(document.kind, "file");
    assert.deepEqual(document.pages.map((page) => page.sourcePageIndex), [0, 1, 2]);
    // The phone writes on the third page (landscape), found by its source page.
    const third = document.pages.find((page) => page.sourcePageIndex === 2)!;
    const url = `${base}/pages/${third.id}`;
    const wrote = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [free("p3-ink")], lastInput: "pen" } });
    assert.equal(wrote.statusCode, 200, wrote.body);
    const answer = wrote.json() as { seq: number; accepted: string[]; refused: unknown[] };
    assert.deepEqual([answer.accepted, answer.refused], [["p3-ink"], []]);
    const moved = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [touch(free("p3-ink"), { x: 90 })] } });
    assert.equal((moved.json() as { seq: number }).seq, answer.seq + 1);
    // Read whole, and only what is new; the other pages stay empty.
    const read = (await phone.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
    assert.deepEqual(read.elements.map((element) => [element.id, "x" in element ? element.x : null]), [["p3-ink", 90]]);
    const since = (await phone.inject({ method: "GET", url: `${url}/elements?since=${answer.seq}` })).json() as { elements: StoredElement[] };
    assert.deepEqual(since.elements.map((element) => [element.id, element.version]), [["p3-ink", 2]]);
    const firstPage = (await phone.inject({ method: "GET", url: `${base}/pages/${document.pages[0]!.id}` })).json() as { elements: StoredElement[] };
    assert.deepEqual(firstPage.elements, []);
    // Opening again (another screen, the same sizes) finds the same document and pages.
    const again = ((await phone.inject({ method: "POST", url: base, payload: { pages } })).json() as { document: Doc }).document;
    assert.deepEqual([again.id, again.pages.map((page) => page.id)], [document.id, document.pages.map((page) => page.id)]);
    // The web reads the phone's ink on that page.
    assert.deepEqual(((await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] }).elements.map((element) => element.id), ["p3-ink"]);
    // Each write is a notice the account's stream hears, naming the page and the phone's client.
    assert.equal(frames.length, 2);
    assert.ok(frames.every((frame) => frame.data.documentId === document.id && frame.data.pageId === third.id && frame.data.clientId === "phone"));
  } finally {
    stop();
  }
});

test("another account's mobile key reaches none of a file's ink, not even naming the owner's space", async () => {
  const mira = await person();
  const lee = await person();
  const owner = await h.asToken(mira, "mobile");
  const stranger = await h.asToken(lee, "mobile");
  const file = await pdf(mira);
  const base = `/api/drawings/file/${file.id}`;
  const document = ((await owner.inject({ method: "POST", url: base, payload: { pages } })).json() as { document: Doc }).document;
  const url = `${base}/pages/${document.pages[0]!.id}`;
  assert.equal((await owner.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [free("mine")] } })).statusCode, 200);
  const calls: Array<[string, string, Record<string, unknown> | undefined]> = [
    ["GET", base, undefined],
    ["POST", base, { pages }],
    ["GET", url, undefined],
    ["GET", `${url}/elements?since=0`, undefined],
    ["POST", `${url}/elements`, { clientId: "lee", elements: [touch(free("mine"), { isDeleted: true })] }],
    ["POST", `${url}/elements`, { clientId: "lee", elements: [free("lee-1")] }],
  ];
  for (const [method, path, payload] of calls) {
    const response = await stranger.inject({ method: method as "GET", url: path, ...(payload ? { payload } : {}) });
    assert.equal(response.statusCode, 404, `${method} ${path}: ${response.statusCode} ${response.body}`);
    const crossed = await stranger.inject({ method: method as "GET", url: path, headers: { "x-ensemble-space": mira.id }, ...(payload ? { payload } : {}) });
    assert.equal(crossed.statusCode, 404, `${method} ${path} in the owner's space by header: ${crossed.statusCode} ${crossed.body}`);
  }
  const read = (await owner.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
  assert.deepEqual(read.elements.map((element) => [element.id, element.isDeleted ?? false]), [["mine", false]]);
});
