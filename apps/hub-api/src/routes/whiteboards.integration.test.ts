/**
 * Whiteboards (routes/whiteboards.ts, drawings/whiteboards.ts) through the whole app on in-memory PGlite: the
 * module gate, list, make, rename, archive and restore, the shared background, pictures (sniffed, hashed,
 * stored once, never SVG) and thumbnails (WebP, one per page, never older), a viewer and an editor of the
 * space, and another space's access.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { newFreedraw } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub } = await import("../lib/sse.js");
const { setBlobStoreForTests } = await import("../lib/blob-store.js");
const { sweepOrphanDrawingBlobs, IMAGE_MAX_BYTES, WHITEBOARD_IMAGE_BYTES, SPACE_DRAWING_BLOB_BYTES } = await import("../drawings/whiteboards.js");
after(() => h.close());

type Board = { id: string; title: string; archivedAt: string | null; pageId: string; seq: number; elementCount: number; thumbnailSeq: number | null; background: string | null; createdBy: { name: string } | null };

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([20, 0, 0, 0]), Buffer.from("WEBPVP8L"), Buffer.alloc(12, 1)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

function as(user: HttpUser, request: InjectOptions, space?: string) {
  const cookie = space ? `${user.cookie}; ensemble_space=${space}` : user.cookie;
  return h.app.inject({ ...request, headers: { ...(request.headers as Record<string, string>), cookie } });
}

async function board(user: HttpUser, title = "Ideas"): Promise<Board> {
  const response = await user.inject({ method: "POST", url: "/api/whiteboards", payload: { title } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().whiteboard as Board;
}

async function member(owner: HttpUser, role: "viewer" | "editor"): Promise<HttpUser> {
  const someone = await person();
  await as(owner, { method: "POST", url: "/api/sharing/contacts", payload: { personId: someone.id } });
  const added = await as(owner, { method: "POST", url: `/api/sharing/spaces/${owner.id}/members`, payload: { personId: someone.id, role } });
  assert.equal(added.statusCode, 201, added.body);
  return someone;
}

/** Marks need one of the board's places (routes/whiteboards.ts, watch). */
async function takePlace(user: HttpUser, boardId: string) {
  const watched = await user.inject({ method: "POST", url: `/api/whiteboards/${boardId}/watch`, payload: { client: "tab-a", edit: true } });
  assert.equal(watched.json().editing, true, watched.body);
}

const stroke = (id: string, index = "a0") => newFreedraw({ id, version: 1, versionNonce: 3, index, x: 0, y: 0, points: [[0, 0], [5, 5]], pressures: [0.5, 0.5] });

test("whiteboards need the drawings module", async () => {
  const mira = await person();
  await h.prisma.user.update({ where: { id: mira.id }, data: { moduleSet: "diagrams" } });
  await h.prisma.session.updateMany({ where: { userId: mira.id }, data: { modules: "diagrams" } });
  for (const [method, url] of [["GET", "/api/whiteboards"], ["POST", "/api/whiteboards"], ["PATCH", `/api/whiteboards/${randomUUID()}`], ["GET", `/api/whiteboards/${randomUUID()}/thumbnail`]] as const) {
    assert.equal((await mira.inject({ method, url, payload: method === "GET" ? undefined : {} })).statusCode, 404, `${method} ${url}`);
  }
});

test("a whiteboard is made, listed newest first, renamed, archived and restored", async () => {
  const mira = await person();
  const first = await board(mira, "  Sprint   retro  ");
  assert.equal(first.title, "Sprint retro", "titles are tidied");
  assert.ok(first.pageId, "a whiteboard has its one page");
  assert.equal(first.createdBy?.name, "HTTP test user");
  const untitled = await mira.inject({ method: "POST", url: "/api/whiteboards", payload: {} });
  assert.equal(untitled.statusCode, 201);
  const second = untitled.json().whiteboard as Board;
  assert.equal(second.title, "");

  const read = await mira.inject({ method: "GET", url: `/api/drawings/whiteboard/${first.id}` });
  assert.equal(read.json().document.pages[0].id, first.pageId, "its elements go through the drawing routes");

  let list = (await mira.inject({ method: "GET", url: "/api/whiteboards" })).json().whiteboards as Board[];
  assert.deepEqual(list.map((row) => row.id), [second.id, first.id]);
  const renamed = await mira.inject({ method: "PATCH", url: `/api/whiteboards/${first.id}`, payload: { title: "Retro" } });
  assert.equal(renamed.json().whiteboard.title, "Retro");
  list = (await mira.inject({ method: "GET", url: "/api/whiteboards" })).json().whiteboards as Board[];
  assert.equal(list[0]!.id, first.id, "a rename moves it to the top");

  const frames: Array<{ event: string; data: unknown }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => userId === mira.id && frames.push(frame));
  const archived = await mira.inject({ method: "PATCH", url: `/api/whiteboards/${first.id}`, payload: { archived: true } });
  stop();
  assert.ok(archived.json().whiteboard.archivedAt);
  assert.deepEqual(frames.map((frame) => [frame.event, frame.data]), [["whiteboard", { id: first.id }]], "open lists hear about it");
  assert.deepEqual(((await mira.inject({ method: "GET", url: "/api/whiteboards" })).json().whiteboards as Board[]).map((row) => row.id), [second.id]);
  assert.deepEqual(((await mira.inject({ method: "GET", url: "/api/whiteboards?archived=1" })).json().whiteboards as Board[]).map((row) => row.id), [first.id]);
  const write = await mira.inject({ method: "POST", url: `/api/drawings/whiteboard/${first.id}/pages/${first.pageId}/elements`, payload: { clientId: "a", elements: [stroke("s1")] } });
  assert.equal(write.statusCode, 404, "an archived whiteboard takes no marks");
  assert.equal(write.json().code, "archived");
  assert.equal((await mira.inject({ method: "GET", url: `/api/drawings/whiteboard/${first.id}/pages/${first.pageId}` })).statusCode, 200, "but can still be read");
  await mira.inject({ method: "PATCH", url: `/api/whiteboards/${first.id}`, payload: { archived: false } });
  await takePlace(mira, first.id);
  const back = await mira.inject({ method: "POST", url: `/api/drawings/whiteboard/${first.id}/pages/${first.pageId}/elements`, payload: { clientId: "a", elements: [stroke("s1")] } });
  assert.equal(back.statusCode, 200, back.body);
  const one = (await mira.inject({ method: "GET", url: `/api/whiteboards/${first.id}` })).json().whiteboard as Board;
  assert.deepEqual([one.archivedAt, one.elementCount, one.seq], [null, 1, 1]);

  assert.equal((await mira.inject({ method: "PATCH", url: `/api/whiteboards/${first.id}`, payload: { title: "x", owner: "me" } })).statusCode, 400, "unknown fields are refused");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/whiteboards/${randomUUID()}`, payload: { title: "x" } })).statusCode, 404);
  assert.equal((await mira.inject({ method: "GET", url: "/api/whiteboards/not-an-id" })).statusCode, 400);
});

test("the background colour is shared through the page's settings", async () => {
  const mira = await person();
  const made = await board(mira);
  const set = await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { background: "#fff9db" } });
  assert.equal(set.json().whiteboard.background, "#fff9db");
  const page = (await mira.inject({ method: "GET", url: `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}` })).json().page;
  assert.equal(page.settings.viewBackgroundColor, "#fff9db");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { background: "url(javascript:alert(1))" } })).statusCode, 400);
  await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: true } });
  const refused = await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { title: "Renamed", background: "#ffffff" } });
  assert.equal(refused.statusCode, 404, "an archived board's background changes only with its restore");
  assert.equal((await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}` })).json().whiteboard.title, "Ideas", "and nothing of the refused change is written");
  const restored = await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: false, background: "#e7f5ff" } });
  assert.equal(restored.json().whiteboard.background, "#e7f5ff");
  const cleared = await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { background: null } });
  assert.equal(cleared.json().whiteboard.background, null);
});

test("pictures are sniffed, hashed and stored once; SVG and mismatched ids are refused", async () => {
  const mira = await person();
  const made = await board(mira);
  const id = sha(PNG);
  const put = (fileId: string, bytes: Buffer) => mira.inject({ method: "PUT", url: `/api/whiteboards/${made.id}/files/${fileId}`, payload: { data: bytes.toString("base64") } });
  const stored = await put(id, PNG);
  assert.equal(stored.statusCode, 201, stored.body);
  assert.deepEqual(stored.json(), { fileId: id, mimeType: "image/png" });
  assert.equal((await put(id, PNG)).statusCode, 200, "the same picture again is stored once");
  assert.equal(await h.prisma.drawingBlob.count({ where: { documentId: made.id, role: "image" } }), 1);
  assert.equal((await put(sha(SVG), SVG)).statusCode, 415, "SVG is refused: the editor sends a PNG of it");
  assert.equal((await put(sha(WEBP), PNG)).json().code, "file_id", "the bytes must hash to the id");
  assert.equal((await put("not-a-hash", PNG)).statusCode, 400);

  const got = await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}/files/${id}` });
  assert.equal(got.statusCode, 200);
  assert.equal(got.headers["content-type"], "image/png");
  assert.match(String(got.headers["cache-control"]), /immutable/);
  assert.deepEqual(got.rawPayload, PNG);
  assert.equal((await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}/files/${sha(WEBP)}` })).statusCode, 404);

  const url = `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}/elements`;
  await takePlace(mira, made.id);
  const element = { ...stroke("pic", "a1"), type: "image", fileId: id, status: "saved", scale: [1, 1], crop: null } as Record<string, unknown>;
  for (const key of ["points", "pressures", "simulatePressure", "lastCommittedPoint"]) delete element[key];
  const write = await mira.inject({ method: "POST", url, payload: { clientId: "a", elements: [element] } });
  assert.deepEqual(write.json().accepted, ["pic"], "an image element is saved once its picture is stored");

  const other = await board(mira, "Other");
  assert.equal((await mira.inject({ method: "GET", url: `/api/whiteboards/${other.id}/files/${id}` })).statusCode, 404, "a picture belongs to its own whiteboard");
  await takePlace(mira, other.id);
  const borrowed = await mira.inject({ method: "POST", url: `/api/drawings/whiteboard/${other.id}/pages/${other.pageId}/elements`, payload: { clientId: "a", elements: [element] } });
  assert.deepEqual(borrowed.json().refused.map((row: { code: string }) => row.code), ["file"], "an image element cannot point at another board's picture");
});

test("pictures over 4 MB, past a board's 64 MB or past a space's drawing pictures are refused with 413", async () => {
  const mira = await person();
  const made = await board(mira);
  const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES)]);
  const tooBig = await mira.inject({ method: "PUT", url: `/api/whiteboards/${made.id}/files/${sha(big)}`, payload: { data: big.toString("base64") } });
  assert.equal(tooBig.statusCode, 413, tooBig.body);
  // Space taken by pictures already stored (rows standing in for them).
  const filler = (documentId: string, size: number, n: number) =>
    h.prisma.drawingBlob.create({ data: { userId: mira.id, documentId, role: "image", fileId: `${"0".repeat(63)}${n}`, mime: "image/png", size, sha256: "x", bytes: Buffer.from("x") } });
  await filler(made.id, WHITEBOARD_IMAGE_BYTES - 10, 1);
  const full = await mira.inject({ method: "PUT", url: `/api/whiteboards/${made.id}/files/${sha(PNG)}`, payload: { data: PNG.toString("base64") } });
  assert.deepEqual([full.statusCode, full.json().code], [413, "budget"]);
  // Seven more boards nearly full: the space's total is reached while a new board has room of its own.
  const boards = Math.ceil(SPACE_DRAWING_BLOB_BYTES / WHITEBOARD_IMAGE_BYTES) - 1;
  for (let n = 0; n < boards; n += 1) await filler((await board(mira, `Full ${n}`)).id, WHITEBOARD_IMAGE_BYTES - 1, n + 2);
  const fresh = await board(mira, "Fresh");
  const space = await mira.inject({ method: "PUT", url: `/api/whiteboards/${fresh.id}/files/${sha(PNG)}`, payload: { data: PNG.toString("base64") } });
  assert.deepEqual([space.statusCode, space.json().code], [413, "budget"], "the space's total counts every board");
});

test("a thumbnail is WebP or JPEG, one per page, never older than the stored one, and not of a future seq", async () => {
  const mira = await person();
  const made = await board(mira);
  const thumb = (seq: number, bytes = WEBP) => mira.inject({ method: "PUT", url: `/api/whiteboards/${made.id}/thumbnail`, payload: { seq, data: bytes.toString("base64") } });
  assert.equal((await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}/thumbnail` })).statusCode, 404);
  assert.equal((await thumb(0)).statusCode, 200);
  assert.equal((await thumb(3)).json().code, "seq", "the page is at seq 0");
  assert.equal((await thumb(0, PNG)).statusCode, 415);
  assert.equal((await thumb(0, Buffer.from("ffd8ffe000104a464946", "hex"))).statusCode, 200, "JPEG, where the browser cannot encode WebP");
  assert.equal((await thumb(0, Buffer.concat([WEBP, Buffer.alloc(300 * 1024)]))).statusCode, 413);
  await takePlace(mira, made.id);
  await mira.inject({ method: "POST", url: `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}/elements`, payload: { clientId: "a", elements: [stroke("s1")] } });
  const newer = Buffer.concat([WEBP, Buffer.from([2])]);
  assert.deepEqual((await thumb(1, newer)).json(), { thumbnailSeq: 1, stored: true });
  assert.deepEqual((await thumb(0)).json(), { thumbnailSeq: 1, stored: false }, "an older thumbnail does not replace a newer one");
  assert.equal(await h.prisma.drawingBlob.count({ where: { documentId: made.id, role: "thumbnail" } }), 1);
  const got = await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}/thumbnail` });
  assert.equal(got.headers["content-type"], "image/webp");
  assert.deepEqual(got.rawPayload, newer);
  const again = await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}/thumbnail`, headers: { "if-none-match": String(got.headers.etag) } });
  assert.equal(again.statusCode, 304);
  const listed = ((await mira.inject({ method: "GET", url: "/api/whiteboards" })).json().whiteboards as Board[])[0]!;
  assert.equal(listed.thumbnailSeq, 1);
  assert.equal(await h.prisma.document.count({ where: { userId: mira.id } }), 0, "no Files rows");
  await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: true } });
  assert.equal((await thumb(1, newer)).statusCode, 404, "an archived board takes no thumbnail");
});

test("pictures go to the blob store when it is on, and the sweep removes the ones no row holds", async () => {
  const blobs = new Map<string, { bytes: Uint8Array; modifiedAt: Date }>();
  setBlobStoreForTests({
    put: async (key, bytes) => void blobs.set(key, { bytes, modifiedAt: new Date(0) }),
    get: async (key) => (blobs.has(key) ? Buffer.from(blobs.get(key)!.bytes) : null),
    delete: async (key) => void blobs.delete(key),
    list: async function* (prefix) {
      for (const [key, value] of blobs) if (key.startsWith(prefix)) yield { key, modifiedAt: value.modifiedAt };
    },
  });
  try {
    const mira = await person();
    const made = await board(mira);
    await mira.inject({ method: "PUT", url: `/api/whiteboards/${made.id}/files/${sha(PNG)}`, payload: { data: PNG.toString("base64") } });
    const row = await h.prisma.drawingBlob.findFirstOrThrow({ where: { documentId: made.id, role: "image" } });
    assert.equal(row.bytes, null);
    assert.equal(row.blobKey, `drawings/${mira.id}/${made.id}/${sha(PNG)}`);
    assert.deepEqual((await mira.inject({ method: "GET", url: `/api/whiteboards/${made.id}/files/${sha(PNG)}` })).rawPayload, PNG);
    blobs.set(`drawings/${mira.id}/${made.id}/orphan`, { bytes: PNG, modifiedAt: new Date(0) });
    assert.equal(await sweepOrphanDrawingBlobs(h.prisma), 1);
    assert.ok(blobs.has(row.blobKey!), "a picture a row holds stays");
  } finally {
    setBlobStoreForTests(undefined);
  }
});

test("a viewer of the space sees whiteboards, an editor makes and changes them, another space sees none", async () => {
  const mira = await person();
  const made = await board(mira);
  const vic = await member(mira, "viewer");
  const eda = await member(mira, "editor");
  const listed = await as(vic, { method: "GET", url: "/api/whiteboards" }, mira.id);
  assert.deepEqual((listed.json().whiteboards as Board[]).map((row) => row.id), [made.id]);
  assert.equal((await as(vic, { method: "GET", url: `/api/whiteboards/${made.id}` }, mira.id)).statusCode, 200);
  assert.equal((await as(vic, { method: "POST", url: "/api/whiteboards", payload: {} }, mira.id)).statusCode, 403);
  assert.equal((await as(vic, { method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { title: "Mine" } }, mira.id)).statusCode, 403);
  assert.equal((await as(vic, { method: "PUT", url: `/api/whiteboards/${made.id}/thumbnail`, payload: { seq: 0, data: WEBP.toString("base64") } }, mira.id)).statusCode, 403);
  assert.equal((await as(vic, { method: "PUT", url: `/api/whiteboards/${made.id}/files/${sha(PNG)}`, payload: { data: PNG.toString("base64") } }, mira.id)).statusCode, 403, "a viewer stores no pictures");
  const renamed = await as(eda, { method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { title: "Ours" } }, mira.id);
  assert.equal(renamed.statusCode, 200, renamed.body);
  const created = await as(eda, { method: "POST", url: "/api/whiteboards", payload: { title: "Eda's" } }, mira.id);
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().whiteboard.createdBy.id, eda.id, "made by the editor, in the owner's space");
  assert.equal((await h.prisma.drawingDocument.findUniqueOrThrow({ where: { id: created.json().whiteboard.id } })).userId, mira.id);

  const stranger = await person();
  assert.deepEqual((await stranger.inject({ method: "GET", url: "/api/whiteboards" })).json().whiteboards, []);
  for (const [method, url] of [
    ["GET", `/api/whiteboards/${made.id}`],
    ["PATCH", `/api/whiteboards/${made.id}`],
    ["GET", `/api/whiteboards/${made.id}/thumbnail`],
    ["PUT", `/api/whiteboards/${made.id}/files/${sha(PNG)}`],
    ["GET", `/api/drawings/whiteboard/${made.id}`],
  ] as const) {
    const payload = method === "PATCH" ? { title: "Mine" } : method === "PUT" ? { data: PNG.toString("base64") } : undefined;
    assert.equal((await stranger.inject({ method, url, payload })).statusCode, 404, `${method} ${url}`);
  }
});
