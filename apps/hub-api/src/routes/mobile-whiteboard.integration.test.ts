/**
 * The Ensemble phone app's whiteboard (ensemblework/ensemble-app, SYSTEM_DESIGN §13 S14–S16) signs in with a
 * `mobile` key: every whiteboard route, the whiteboard's drawing routes and the notices its screens listen to
 * answer that key as they answer the signed-in page. Through the whole app on in-memory PGlite.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { after } from "node:test";
import { newFreedraw, touch, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub, delivers } = await import("../lib/sse.js");
after(() => h.close());

/** A 1 × 1 PNG (a picture on the board) and a 1 × 1 JPEG (a thumbnail: WebP or JPEG, as iPad Safari makes JPEG). */
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e000502027fbd6d8d0000000049454e44ae426082", "hex");

test("a mobile key lists, makes, renames, pictures and draws on whiteboards, and hears their notices", async () => {
  const mira = await h.asUser();
  await h.prisma.user.update({ where: { id: mira.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  const phone = await h.asToken(mira, "mobile");
  const frames: Array<{ event: string; data: unknown; about?: unknown }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === mira.id && (frame.event === "whiteboard" || frame.event === "drawing.changed")) frames.push(frame);
  });
  try {
    // S14: the whiteboard routes.
    assert.equal((await phone.inject({ method: "GET", url: "/api/whiteboards" })).statusCode, 200);
    const made = await phone.inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Phone board" } });
    assert.equal(made.statusCode, 201, made.body);
    const id = (made.json() as { whiteboard: { id: string } }).whiteboard.id;
    assert.equal((await phone.inject({ method: "GET", url: `/api/whiteboards/${id}` })).statusCode, 200);
    assert.equal((await phone.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { title: "Sketches" } })).statusCode, 200);
    const listed = (await phone.inject({ method: "GET", url: "/api/whiteboards" })).json() as { whiteboards: Array<{ id: string; title: string }> };
    assert.deepEqual(listed.whiteboards.map((row) => [row.id, row.title]), [[id, "Sketches"]]);
    const picture = await phone.inject({ method: "PUT", url: `/api/whiteboards/${id}/files/${createHash("sha256").update(PNG).digest("hex")}`, payload: { data: PNG.toString("base64") } });
    assert.ok(picture.statusCode === 201 || picture.statusCode === 200, picture.body);
    assert.equal((await phone.inject({ method: "GET", url: `/api/whiteboards/${id}/files/${createHash("sha256").update(PNG).digest("hex")}` })).statusCode, 200);

    // S15: the whiteboard's drawing routes: read, write, catch up.
    const doc = (await phone.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).json() as { document: { pages: Array<{ id: string }> } };
    const pageId = doc.document.pages[0]!.id;
    const url = `/api/drawings/whiteboard/${id}/pages/${pageId}`;
    const stroke = newFreedraw({ id: "phone-1", x: 10, y: 20, points: [[0, 0], [12, 8]] });
    const wrote = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [stroke], lastInput: "pen" } });
    assert.equal(wrote.statusCode, 200, wrote.body);
    assert.deepEqual((wrote.json() as { accepted: string[] }).accepted, ["phone-1"]);
    const moved = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [touch(stroke, { x: 14 })] } });
    assert.equal((moved.json() as { seq: number }).seq, 2);
    const page = (await phone.inject({ method: "GET", url })).json() as { seq: number; elements: StoredElement[] };
    assert.deepEqual([page.seq, page.elements.map((element) => element.id)], [2, ["phone-1"]]);
    const since = (await phone.inject({ method: "GET", url: `${url}/elements?since=1` })).json() as { seq: number; elements: StoredElement[] };
    assert.deepEqual(since.elements.map((element) => [element.id, element.version]), [["phone-1", 2]]);

    // A thumbnail the phone made shows in the list, as one from the web does.
    const thumb = await phone.inject({ method: "PUT", url: `/api/whiteboards/${id}/thumbnail`, payload: { seq: 2, data: JPEG.toString("base64") } });
    assert.equal(thumb.statusCode, 200, thumb.body);
    assert.equal((await phone.inject({ method: "GET", url: `/api/whiteboards/${id}/thumbnail` })).statusCode, 200);

    // S16: the phone's event stream: a ticket for the key, and the notices reach the owner's listener.
    assert.equal((await phone.inject({ method: "POST", url: "/api/events/ticket", payload: {} })).statusCode, 200);
    const owner = { accountId: mira.id, owner: true };
    const drawn = frames.filter((frame) => frame.event === "drawing.changed");
    assert.equal(drawn.length, 2, "each write is a notice");
    assert.deepEqual(drawn[0]!.about, { kind: "whiteboard", id });
    assert.ok(drawn.every((frame) => delivers(owner, frame as never, undefined)));
    const boards = frames.filter((frame) => frame.event === "whiteboard");
    assert.ok(boards.length >= 3, "made, renamed and thumbnailed are notices for the list");
    assert.ok(boards.every((frame) => delivers(owner, frame as never, undefined)));

    // Archive and restore, as the phone's list offers.
    assert.equal((await phone.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { archived: true } })).statusCode, 200);
    assert.deepEqual((((await phone.inject({ method: "GET", url: "/api/whiteboards?archived=1" })).json()) as { whiteboards: Array<{ id: string }> }).whiteboards.map((row) => row.id), [id]);
    assert.equal((await phone.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { archived: false } })).statusCode, 200);
  } finally {
    stop();
  }
});

test("another account's mobile key reaches none of a whiteboard", async () => {
  const mira = await h.asUser();
  const lee = await h.asUser();
  const board = await (await h.asToken(mira, "mobile")).inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Mine" } });
  const id = (board.json() as { whiteboard: { id: string } }).whiteboard.id;
  const stranger = await h.asToken(lee, "mobile");
  assert.equal((await stranger.inject({ method: "GET", url: `/api/whiteboards/${id}` })).statusCode, 404, "another account's phone reaches nothing of it");
  assert.equal((await stranger.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).statusCode, 404);
  assert.deepEqual(((await stranger.inject({ method: "GET", url: "/api/whiteboards" })).json() as { whiteboards: unknown[] }).whiteboards, []);
});
