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
  // The app shows Whiteboards only when the shell says the space has the drawings module (a preview module).
  const before = (await phone.inject({ method: "GET", url: "/api/shell" })).json() as { modules: string | null };
  const withDrawings = [...new Set([...(before.modules ?? "").split(",").filter(Boolean), "drawings"])].join(",");
  await h.prisma.user.update({ where: { id: mira.id }, data: { moduleSet: withDrawings } });
  const shell = (await phone.inject({ method: "GET", url: "/api/shell" })).json() as { modules: string | null };
  assert.ok((shell.modules ?? "").split(",").includes("drawings"), `the phone's shell lists drawings: ${shell.modules}`);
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
    // The shared background, as the board's menu sets it.
    const coloured = await phone.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { background: "#fff9db" } });
    assert.equal(coloured.statusCode, 200, coloured.body);
    assert.equal((coloured.json() as { whiteboard: { background: string | null } }).whiteboard.background, "#fff9db");
    const listed = (await phone.inject({ method: "GET", url: "/api/whiteboards" })).json() as { whiteboards: Array<{ id: string; title: string }> };
    assert.deepEqual(listed.whiteboards.map((row) => [row.id, row.title]), [[id, "Sketches"]]);
    const picture = await phone.inject({ method: "PUT", url: `/api/whiteboards/${id}/files/${createHash("sha256").update(PNG).digest("hex")}`, payload: { data: PNG.toString("base64") } });
    assert.ok(picture.statusCode === 201 || picture.statusCode === 200, picture.body);
    assert.equal((await phone.inject({ method: "GET", url: `/api/whiteboards/${id}/files/${createHash("sha256").update(PNG).digest("hex")}` })).statusCode, 200);

    // S15: the whiteboard's drawing routes: open (an older board without a drawing gets one), read, write, catch up.
    const opened = await phone.inject({ method: "POST", url: `/api/drawings/whiteboard/${id}`, payload: {} });
    assert.ok(opened.statusCode === 200 || opened.statusCode === 201, opened.body);
    const doc = (await phone.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).json() as { document: { pages: Array<{ id: string }> } };
    const pageId = doc.document.pages[0]!.id;
    const url = `/api/drawings/whiteboard/${id}/pages/${pageId}`;
    // A screen draws once it holds one of the board's places: it watches the board, asking to edit, and renews.
    const watched = await phone.inject({ method: "POST", url: `/api/whiteboards/${id}/watch`, payload: { client: "phone-screen", open: true, edit: true } });
    assert.equal(watched.statusCode, 200, watched.body);
    assert.equal((watched.json() as { editing: boolean }).editing, true);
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

    // Leaving gives the place up: the answer says the phone no longer draws, and nobody is on the board.
    const left = await phone.inject({ method: "POST", url: `/api/whiteboards/${id}/watch`, payload: { client: "phone-screen", open: false, edit: false } });
    assert.equal(left.statusCode, 200, left.body);
    const gone = left.json() as { editing: boolean; screens: number; people: unknown[] };
    assert.deepEqual([gone.editing, gone.screens, gone.people.length], [false, 0, 0]);
    const refused = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [touch(stroke, { x: 20 })] } });
    assert.equal(refused.statusCode, 409, "a write after leaving is refused until the board is watched again");
    assert.equal((refused.json() as { code: string }).code, "editor_place");

    // Archive and restore, as the phone's list offers.
    assert.equal((await phone.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { archived: true } })).statusCode, 200);
    assert.deepEqual((((await phone.inject({ method: "GET", url: "/api/whiteboards?archived=1" })).json()) as { whiteboards: Array<{ id: string }> }).whiteboards.map((row) => row.id), [id]);
    assert.equal((await phone.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { archived: false } })).statusCode, 200);
  } finally {
    stop();
  }
});

test("another account's mobile key reads and writes none of a whiteboard, not even naming the owner's space", async () => {
  const mira = await h.asUser();
  const lee = await h.asUser();
  const owner = await h.asToken(mira, "mobile");
  const board = await owner.inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Mine" } });
  const id = (board.json() as { whiteboard: { id: string } }).whiteboard.id;
  const pageId = ((await owner.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).json() as { document: { pages: Array<{ id: string }> } }).document.pages[0]!.id;
  const stranger = await h.asToken(lee, "mobile");
  const sha = createHash("sha256").update(PNG).digest("hex");
  const calls: Array<[string, string, Record<string, unknown> | undefined]> = [
    ["GET", `/api/whiteboards/${id}`, undefined],
    ["PATCH", `/api/whiteboards/${id}`, { title: "Theirs" }],
    ["PATCH", `/api/whiteboards/${id}`, { archived: true }],
    ["PUT", `/api/whiteboards/${id}/thumbnail`, { seq: 1, data: JPEG.toString("base64") }],
    ["PUT", `/api/whiteboards/${id}/files/${sha}`, { data: PNG.toString("base64") }],
    ["GET", `/api/drawings/whiteboard/${id}`, undefined],
    ["POST", `/api/drawings/whiteboard/${id}`, {}],
    ["GET", `/api/drawings/whiteboard/${id}/pages/${pageId}`, undefined],
    ["POST", `/api/drawings/whiteboard/${id}/pages/${pageId}/elements`, { clientId: "lee", elements: [newFreedraw({ id: "lee-1", points: [[0, 0], [5, 5]] })] }],
    ["POST", `/api/whiteboards/${id}/watch`, { client: "lee-screen", open: true, edit: true }],
  ];
  for (const [method, url, payload] of calls) {
    const response = await stranger.inject({ method: method as "GET", url, ...(payload ? { payload } : {}) });
    assert.equal(response.statusCode, 404, `${method} ${url}: ${response.statusCode} ${response.body}`);
  }
  assert.deepEqual(((await stranger.inject({ method: "GET", url: "/api/whiteboards" })).json() as { whiteboards: unknown[] }).whiteboards, []);
  // Naming the owner's space does not reach it either: a key acts only in its own account's spaces.
  const crossed = await stranger.inject({ method: "GET", url: "/api/whiteboards", headers: { "x-ensemble-space": mira.id } });
  assert.equal(crossed.statusCode, 404, `another space by header: ${crossed.statusCode} ${crossed.body}`);
  const crossedWrite = await stranger.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, headers: { "x-ensemble-space": mira.id }, payload: { title: "Theirs" } });
  assert.equal(crossedWrite.statusCode, 404, `a write in another space by header: ${crossedWrite.statusCode} ${crossedWrite.body}`);
  // Nothing changed.
  const after = (await owner.inject({ method: "GET", url: `/api/whiteboards/${id}` })).json() as { whiteboard: { title: string; archivedAt: string | null; thumbnailSeq: number | null } };
  assert.deepEqual([after.whiteboard.title, after.whiteboard.archivedAt, after.whiteboard.thumbnailSeq], ["Mine", null, null]);
  const page = (await owner.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}/pages/${pageId}` })).json() as { elements: unknown[] };
  assert.deepEqual(page.elements, []);
});

test("S16 end to end: the phone key's ticket opens the event stream, and a write on its board is heard there", async () => {
  const mira = await h.asUser();
  await h.prisma.user.update({ where: { id: mira.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  const phone = await h.asToken(mira, "mobile");
  const id = ((await phone.inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Live" } })).json() as { whiteboard: { id: string } }).whiteboard.id;
  const pageId = ((await phone.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).json() as { document: { pages: Array<{ id: string }> } }).document.pages[0]!.id;
  await h.app.listen({ host: "127.0.0.1", port: 0 });
  const address = h.app.server.address() as { port: number };
  const { ticket } = (await phone.inject({ method: "POST", url: "/api/events/ticket", payload: {} })).json() as { ticket: string };
  const controller = new AbortController();
  // The stream as the phone opens it: the ticket only, no key and no cookie.
  const response = await fetch(`http://127.0.0.1:${address.port}/api/events?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal });
  try {
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const read = async (until: (all: string) => boolean) => {
      const deadline = Date.now() + 10_000;
      while (!until(text)) {
        assert.ok(Date.now() < deadline, `the stream said: ${text.slice(0, 400)}`);
        const chunk = await Promise.race([reader.read(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
        if (chunk && !chunk.done) text += decoder.decode(chunk.value, { stream: true });
      }
    };
    await read((all) => all.length > 0);
    // Another device of the account writes on the board (holding the account's place), then renames it.
    const web = await h.asToken(mira, "full");
    assert.equal((await web.inject({ method: "POST", url: `/api/whiteboards/${id}/watch`, payload: { client: "web-tab", open: true, edit: true } })).statusCode, 200);
    const wrote = await web.inject({ method: "POST", url: `/api/drawings/whiteboard/${id}/pages/${pageId}/elements`, payload: { clientId: "web", elements: [newFreedraw({ id: "web-1", points: [[0, 0], [9, 9]] })] } });
    assert.equal(wrote.statusCode, 200, wrote.body);
    await web.inject({ method: "PATCH", url: `/api/whiteboards/${id}`, payload: { title: "Live, renamed" } });
    await read((all) => /event: drawing\.changed/.test(all) && /event: whiteboard/.test(all));
    const changed = /event: drawing\.changed\ndata: (.*)/.exec(text)?.[1];
    assert.ok(changed, text);
    const notice = JSON.parse(changed!) as { documentId: string; pageId: string; seq: number; clientId: string | null };
    assert.deepEqual([notice.documentId, notice.pageId, notice.seq, notice.clientId], [id, pageId, 1, "web"]);
  } finally {
    controller.abort();
  }
});

test("another account's mobile key lists none of a whiteboard", async () => {
  const mira = await h.asUser();
  const lee = await h.asUser();
  const board = await (await h.asToken(mira, "mobile")).inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Mine" } });
  const id = (board.json() as { whiteboard: { id: string } }).whiteboard.id;
  const stranger = await h.asToken(lee, "mobile");
  assert.equal((await stranger.inject({ method: "GET", url: `/api/whiteboards/${id}` })).statusCode, 404, "another account's phone reaches nothing of it");
  assert.equal((await stranger.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).statusCode, 404);
  assert.deepEqual(((await stranger.inject({ method: "GET", url: "/api/whiteboards" })).json() as { whiteboards: unknown[] }).whiteboards, []);
});

test("a phone and a web session of one account share one editor place", async () => {
  const mira = await h.asUser();
  const phone = await h.asToken(mira, "mobile");
  const id = ((await phone.inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Shared place" } })).json() as { whiteboard: { id: string } }).whiteboard.id;
  const phoneWatch = (await phone.inject({ method: "POST", url: `/api/whiteboards/${id}/watch`, payload: { client: "phone-screen", open: true, edit: true } })).json() as { editing: boolean; screens: number; people: Array<{ accountId: string; editing: boolean }> };
  const webWatch = (await mira.inject({ method: "POST", url: `/api/whiteboards/${id}/watch`, payload: { client: "web-tab", open: true, edit: true } })).json() as { editing: boolean; screens: number; people: Array<{ accountId: string; editing: boolean }> };
  assert.equal(phoneWatch.editing, true);
  assert.equal(webWatch.editing, true);
  assert.equal(webWatch.screens, 2, "two screens");
  assert.deepEqual(webWatch.people.filter((person) => person.editing).map((person) => person.accountId), [mira.id], "one person, one place");
  // Either screen's write lands.
  const pageId = ((await phone.inject({ method: "GET", url: `/api/drawings/whiteboard/${id}` })).json() as { document: { pages: Array<{ id: string }> } }).document.pages[0]!.id;
  const url = `/api/drawings/whiteboard/${id}/pages/${pageId}/elements`;
  assert.equal((await phone.inject({ method: "POST", url, payload: { clientId: "phone", elements: [newFreedraw({ id: "from-phone", points: [[0, 0], [4, 4]] })] } })).statusCode, 200);
  assert.equal((await mira.inject({ method: "POST", url, payload: { clientId: "web", elements: [newFreedraw({ id: "from-web", points: [[0, 0], [6, 6]] })] } })).statusCode, 200);
});
