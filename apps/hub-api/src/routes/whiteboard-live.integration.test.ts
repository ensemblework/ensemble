/**
 * Live collaboration on a whiteboard (routes/whiteboards.ts watch, pointer and live; drawings/whiteboard-live.ts)
 * through the whole app on in-memory PGlite: places for up to five people, a person's tabs sharing one, a sixth
 * person read-only on the server too, places freed by leaving and by silence, frames that reach only the screens
 * on that board, a viewer of the space watching without a place, and a removed member losing their place and
 * their frames at once.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { newFreedraw } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub, delivers } = await import("../lib/sse.js");
const { WHITEBOARD_LIVE_EDITORS, WATCH_EXPIRES_MS, SCREENS_MAX, SCREENS_PER_PERSON, sweepWatchers, holdsPlace, isWatching, watchBoard } = await import("../drawings/whiteboard-live.js");
after(() => h.close());

type Person = { accountId: string; name: string; color: string; editing: boolean; waiting: boolean };
type Answer = { editing: boolean; limit: number; screens: number; renewMs: number; expiresMs: number; people: Person[] };
type Frame = { event: string; data: Record<string, unknown>; watchers?: ReadonlySet<string> };

async function person(name = "HTTP test user"): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { name, onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

function as(user: HttpUser, request: InjectOptions, space?: string) {
  const cookie = space ? `${user.cookie}; ensemble_space=${space}` : user.cookie;
  return h.app.inject({ ...request, headers: { ...(request.headers as Record<string, string>), cookie } });
}

async function member(owner: HttpUser, role: "viewer" | "editor", name: string): Promise<HttpUser> {
  const someone = await person(name);
  await as(owner, { method: "POST", url: "/api/sharing/contacts", payload: { personId: someone.id } });
  const added = await as(owner, { method: "POST", url: `/api/sharing/spaces/${owner.id}/members`, payload: { personId: someone.id, role } });
  assert.equal(added.statusCode, 201, added.body);
  return someone;
}

async function board(owner: HttpUser) {
  const response = await owner.inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Live" } });
  return response.json().whiteboard as { id: string; pageId: string };
}

async function watch(user: HttpUser, space: string, boardId: string, body: { client: string; edit?: boolean; open?: boolean }): Promise<Answer> {
  const response = await as(user, { method: "POST", url: `/api/whiteboards/${boardId}/watch`, payload: { edit: true, ...body } }, space);
  assert.equal(response.statusCode, 200, response.body);
  return response.json() as Answer;
}

function capture(space: string): { frames: Frame[]; stop: () => void } {
  const frames: Frame[] = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === space) frames.push(frame as Frame);
  });
  return { frames, stop };
}

const stroke = (id: string) => newFreedraw({ id, version: 1, versionNonce: 3, index: "a0", x: 0, y: 0, points: [[0, 0], [4, 4]], pressures: [0.5, 0.5] });
const live = (id: string, from = 0) => ({ id, from, x: 10, y: 20, points: [[0, 0], [3, 4]], pressures: [0.4, 0.6], simulatePressure: false, strokeColor: "#1e1e1e", strokeWidth: 2, opacity: 100 });

test("two people on a board each hold a place, see each other's pointer and stroke in progress, and nobody else does", async () => {
  const mira = await person("Mira");
  const eda = await member(mira, "editor", "Eda");
  const made = await board(mira);
  const first = await watch(mira, mira.id, made.id, { client: "mira-1" });
  assert.deepEqual([first.editing, first.limit, first.screens, first.renewMs, first.expiresMs], [true, WHITEBOARD_LIVE_EDITORS, 1, 15_000, 45_000]);
  const { frames: joined, stop: stopJoined } = capture(mira.id);
  const second = await watch(eda, mira.id, made.id, { client: "eda-1" });
  stopJoined();
  assert.equal(second.editing, true);
  assert.equal(second.screens, 2, "screens on the board: frames go out only while there is another");
  assert.deepEqual(joined.map((frame) => frame.event), ["whiteboard.live", "drawing.watchers"], "lists hear `whiteboard.live`, never the board record's `whiteboard`");
  assert.equal(joined[1]?.data.screens, 2);
  assert.deepEqual(second.people.map((row) => [row.name, row.editing]), [["Mira", true], ["Eda", true]]);
  assert.notEqual(second.people[0]!.color, second.people[1]!.color, "two people never share a colour");
  // A third member has another whiteboard of the space open: this board's frames are not theirs.
  const cy = await member(mira, "editor", "Cy");
  const elsewhere = await board(mira);
  await watch(cy, mira.id, elsewhere.id, { client: "cy-1" });

  const { frames, stop } = capture(mira.id);
  const pointer = await as(mira, { method: "POST", url: `/api/whiteboards/${made.id}/pointer`, payload: { client: "mira-1", pointer: { x: 120.5, y: -40, tool: "pointer", down: false } } });
  assert.equal(pointer.statusCode, 204, pointer.body);
  const drawing = await as(eda, { method: "POST", url: `/api/whiteboards/${made.id}/live`, payload: { client: "eda-1", stroke: live("s1"), pointer: { x: 13, y: 24 } } }, mira.id);
  assert.equal(drawing.statusCode, 204, drawing.body);
  stop();
  const [moved, inked] = frames;
  assert.equal(moved?.event, "drawing.pointer");
  assert.deepEqual(moved?.data, { kind: "whiteboard", id: made.id, accountId: mira.id, client: "mira-1", x: 120.5, y: -40, tool: "pointer", down: false });
  assert.deepEqual([...(moved?.watchers ?? [])], [`${eda.id}:eda-1`], "only the other screen on the board, not the sender's");
  assert.equal(inked?.event, "drawing.live");
  assert.deepEqual([...(inked?.watchers ?? [])], [`${mira.id}:mira-1`]);
  assert.deepEqual((inked?.data.stroke as { points: unknown }).points, [[0, 0], [3, 4]]);

  // The stream's filter: the watching screen hears it; the same account's stream for another screen, a stream
  // with no client, and another member's stream do not.
  const listener = (accountId: string, client?: string) => ({ accountId, owner: accountId === mira.id, ...(client ? { client } : {}) });
  assert.equal(delivers(listener(mira.id, "mira-1"), inked as never, undefined), true);
  assert.equal(delivers(listener(mira.id, "mira-2"), inked as never, undefined), false);
  assert.equal(delivers(listener(mira.id), inked as never, undefined), false);
  assert.equal(delivers(listener(eda.id, "mira-1"), inked as never, undefined), false, "a client id is only good with its own account");
  assert.ok(![...(moved?.watchers ?? []), ...(inked?.watchers ?? [])].includes(`${cy.id}:cy-1`), "a screen on another whiteboard is not a watcher of this one");
  assert.equal(delivers(listener(cy.id, "cy-1"), inked as never, undefined), false);
  assert.equal(delivers(listener(cy.id, "cy-1"), moved as never, undefined), false);
  // Frames come only from a screen watching this board, under its own account.
  const ghost = await as(mira, { method: "POST", url: `/api/whiteboards/${made.id}/pointer`, payload: { client: "mira-ghost", pointer: { x: 1, y: 1 } } });
  assert.deepEqual([ghost.statusCode, ghost.json().code], [409, "not_watching"]);
  const borrowed = await as(eda, { method: "POST", url: `/api/whiteboards/${made.id}/live`, payload: { client: "mira-1", stroke: live("s3") } }, mira.id);
  assert.deepEqual([borrowed.statusCode, borrowed.json().code], [409, "not_watching"], "another person's screen id is not this person's");
  // A stroke in progress is never stored, by its sender or by anyone who saw it.
  const page = await as(mira, { method: "GET", url: `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}` });
  assert.equal(page.json().elements.length, 0);
  // Notices about elements still reach every member, as before.
  assert.equal(delivers(listener(eda.id), { event: "drawing.changed", data: { kind: "whiteboard", id: made.id } }, undefined), true);

  // The finished stroke saves through the element write, which needs the place.
  const write = await as(eda, { method: "POST", url: `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}/elements`, payload: { clientId: "eda-1", elements: [stroke("s1")] } }, mira.id);
  assert.deepEqual(write.json().accepted, ["s1"]);
  const bad = await as(eda, { method: "POST", url: `/api/whiteboards/${made.id}/live`, payload: { client: "eda-1", stroke: { ...live("s2"), points: [[0, Number.MAX_VALUE]] } } }, mira.id);
  assert.equal(bad.statusCode, 400, "coordinates stay inside the scene's bounds");
  const mismatched = await as(eda, { method: "POST", url: `/api/whiteboards/${made.id}/live`, payload: { client: "eda-1", stroke: { ...live("s2"), pressures: [0.5] } } }, mira.id);
  assert.equal(mismatched.statusCode, 400);
});

test("a person's tabs share one place; a sixth person is read-only on the server too, until a place frees", async () => {
  const mira = await person("Mira");
  // Two people per space by default; the owner raises it (Settings, Sharing) to share with more.
  assert.equal((await mira.inject({ method: "PUT", url: "/api/sharing/limits", payload: { members: 10 } })).statusCode, 200);
  const made = await board(mira);
  const others: HttpUser[] = [];
  for (const name of ["Ada", "Bo", "Cy", "Di"]) others.push(await member(mira, "editor", name));
  const six = await member(mira, "editor", "Fay");
  assert.equal((await watch(mira, mira.id, made.id, { client: "tab-1" })).editing, true);
  assert.equal((await watch(mira, mira.id, made.id, { client: "tab-2" })).editing, true, "a second tab of the same person shares the place");
  for (const [index, other] of others.entries()) assert.equal((await watch(other, mira.id, made.id, { client: `c${index}` })).editing, true);
  const full = await watch(six, mira.id, made.id, { client: "fay" });
  assert.equal(full.editing, false, "the sixth person gets no place");
  assert.equal(full.people.filter((row) => row.editing).length, 5);
  assert.deepEqual(full.people.find((row) => row.name === "Fay"), { ...full.people.find((row) => row.name === "Fay")!, editing: false, waiting: true });

  const url = `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}/elements`;
  const refused = await as(six, { method: "POST", url, payload: { clientId: "fay", elements: [stroke("f1")] } }, mira.id);
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json().code, "editor_place");
  for (const path of ["pointer", "live"]) {
    const payload = path === "pointer" ? { client: "fay", pointer: { x: 1, y: 1 } } : { client: "fay", stroke: live("f1") };
    assert.equal((await as(six, { method: "POST", url: `/api/whiteboards/${made.id}/${path}`, payload }, mira.id)).statusCode, 409, path);
  }
  const reading = await as(six, { method: "GET", url: `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}` }, mira.id);
  assert.equal(reading.statusCode, 200, "a person without a place still reads the board");

  // Closing one of two tabs keeps the place; closing the last frees it for the person waiting.
  const { frames, stop } = capture(mira.id);
  await watch(mira, mira.id, made.id, { client: "tab-1", open: false });
  assert.equal(holdsPlace(mira.id, made.id, mira.id), true);
  await watch(mira, mira.id, made.id, { client: "tab-2", open: false });
  stop();
  assert.equal(holdsPlace(mira.id, made.id, six.id), true, "the place goes to the person who waited");
  const told = frames.filter((frame) => frame.event === "drawing.watchers").at(-1);
  assert.ok(told?.watchers?.has(`${six.id}:fay`), "the waiting screen hears that it may draw");
  assert.deepEqual((told?.data.people as Person[]).find((row) => row.name === "Fay")?.editing, true);
  assert.equal((await watch(six, mira.id, made.id, { client: "fay" })).editing, true);
  const written = await as(six, { method: "POST", url, payload: { clientId: "fay", elements: [stroke("f1")] } }, mira.id);
  assert.equal(written.statusCode, 200, written.body);
});

test("a place frees after 45 seconds without a renewal", async () => {
  const mira = await person("Mira");
  const eda = await member(mira, "editor", "Eda");
  const made = await board(mira);
  await watch(eda, mira.id, made.id, { client: "eda" });
  assert.equal(holdsPlace(mira.id, made.id, eda.id), true);
  const start = Date.now();
  const { frames, stop } = capture(mira.id);
  // Mira's screen keeps renewing; Eda's goes quiet.
  await watchBoard(h.prisma, { space: mira.id, id: made.id, account: mira.id, client: "mira", open: true, edit: true, now: start + WATCH_EXPIRES_MS - 2_000 });
  sweepWatchers(start + WATCH_EXPIRES_MS - 1_000);
  assert.equal(holdsPlace(mira.id, made.id, eda.id, start + WATCH_EXPIRES_MS - 1_000), true, "still within the 45 seconds");
  sweepWatchers(start + WATCH_EXPIRES_MS + 1_000);
  stop();
  assert.equal(holdsPlace(mira.id, made.id, eda.id, start + WATCH_EXPIRES_MS + 1_000), false);
  assert.equal(holdsPlace(mira.id, made.id, mira.id, start + WATCH_EXPIRES_MS + 1_000), true);
  assert.ok(frames.some((frame) => frame.event === "drawing.watchers" && !(frame.data.people as Person[]).some((row) => row.name === "Eda")), "the others see them leave");
});

test("a viewer of the space watches without a place; an archived board gives none", async () => {
  const mira = await person("Mira");
  const vic = await member(mira, "viewer", "Vic");
  const made = await board(mira);
  const answer = await watch(vic, mira.id, made.id, { client: "vic" });
  assert.equal(answer.editing, false);
  assert.deepEqual(answer.people.map((row) => [row.name, row.editing, row.waiting]), [["Vic", false, false]], "a viewer is not waiting for a place");
  assert.equal((await as(vic, { method: "POST", url: `/api/whiteboards/${made.id}/pointer`, payload: { client: "vic", pointer: { x: 1, y: 1 } } }, mira.id)).statusCode, 403);
  await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: true } });
  assert.equal((await watch(mira, mira.id, made.id, { client: "mira" })).editing, false);
  const listed = (await mira.inject({ method: "GET", url: "/api/whiteboards?archived=1" })).json().whiteboards as Array<{ id: string; live: Person[] }>;
  assert.deepEqual(listed.find((row) => row.id === made.id)?.live.map((row) => row.name).sort(), ["Mira", "Vic"], "the list shows who is on a board");
  const stranger = await person("Theo");
  assert.equal((await stranger.inject({ method: "POST", url: `/api/whiteboards/${made.id}/watch`, payload: { client: "t", edit: true } })).statusCode, 404);
});

test("someone shared one item cannot watch a whiteboard of the space, and never learns who is on it", async () => {
  const mira = await person("Mira");
  const cara = await person("Cara");
  const made = await board(mira);
  await watch(mira, mira.id, made.id, { client: "mira" });
  const pageId = (await h.prisma.taskPage.create({ data: { userId: mira.id, title: "Shared note" } })).id;
  const shared = await mira.inject({ method: "POST", url: "/api/sharing/items", payload: { kind: "page", resourceId: pageId, personId: cara.id, role: "edit" } });
  assert.equal(shared.statusCode, 201, shared.body);
  const share = (shared.json() as { shares: Array<{ id: string }> }).shares[0]!.id;
  const viaShare = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, payload: payload as object, headers: { cookie: cara.cookie, "x-ensemble-share": share } });
  const watched = await viaShare(`/api/whiteboards/${made.id}/watch`, { client: "cara", edit: true });
  assert.equal(watched.statusCode, 404, "the same answer a board outside the space gets");
  assert.ok(!watched.body.includes("Mira"), "nobody's name");
  assert.equal(isWatching(mira.id, made.id, cara.id, "cara"), false);
  const answer = await watch(mira, mira.id, made.id, { client: "mira" });
  assert.deepEqual(answer.people.map((row) => row.name), ["Mira"], "and they never show up on the board");
});

test("a person keeps at most eight screens on a board, dropping only their own oldest; a full board refuses a new screen", async () => {
  const mira = await person("Mira");
  const vic = await member(mira, "viewer", "Vic");
  const made = await board(mira);
  await watch(mira, mira.id, made.id, { client: "mira" });
  const start = Date.now();
  for (let index = 0; index <= SCREENS_PER_PERSON; index += 1) {
    await watchBoard(h.prisma, { space: mira.id, id: made.id, account: vic.id, client: `vic-${index}`, open: true, edit: false, now: start + index });
  }
  assert.equal(isWatching(mira.id, made.id, vic.id, "vic-0"), false, "the ninth screen dropped Vic's own oldest");
  assert.equal(isWatching(mira.id, made.id, vic.id, `vic-${SCREENS_PER_PERSON}`), true);
  assert.equal(isWatching(mira.id, made.id, mira.id, "mira"), true, "and nobody else's");
  assert.equal(holdsPlace(mira.id, made.id, mira.id), true);

  // Fill the board with other people's screens: a new one is refused, and everyone already there stays.
  const filled = (await watch(mira, mira.id, made.id, { client: "mira" })).screens;
  for (let index = 0; index < SCREENS_MAX - filled; index += 1) {
    await watchBoard(h.prisma, { space: mira.id, id: made.id, account: `ghost-${Math.floor(index / SCREENS_PER_PERSON)}`, client: `g${index}`, open: true, edit: false });
  }
  await assert.rejects(
    watchBoard(h.prisma, { space: mira.id, id: made.id, account: "ghost-late", client: "late", open: true, edit: false }),
    (error: { statusCode?: number; code?: string }) => error.statusCode === 429 && error.code === "board_full",
  );
  assert.equal(isWatching(mira.id, made.id, mira.id, "mira"), true);
  assert.equal((await watch(mira, mira.id, made.id, { client: "mira" })).editing, true, "a screen already here still renews");
});

test("watching has its own limit, per person and board", async () => {
  const mira = await person("Mira");
  const made = await board(mira);
  process.env.ENSEMBLE_RATE_WHITEBOARD_WATCH_LIMIT = "2";
  try {
    const open = () => mira.inject({ method: "POST", url: `/api/whiteboards/${made.id}/watch`, payload: { client: "mira", edit: true } });
    assert.equal((await open()).statusCode, 200);
    assert.equal((await open()).statusCode, 200);
    assert.equal((await open()).statusCode, 429);
    const other = await board(mira);
    assert.equal((await mira.inject({ method: "POST", url: `/api/whiteboards/${other.id}/watch`, payload: { client: "mira", edit: true } })).statusCode, 200, "another board has its own");
  } finally {
    delete process.env.ENSEMBLE_RATE_WHITEBOARD_WATCH_LIMIT;
  }
});

test("while people draw, only one of them may archive the board; renaming stays open to editors", async () => {
  const mira = await person("Mira");
  const eda = await member(mira, "editor", "Eda");
  const made = await board(mira);
  await watch(mira, mira.id, made.id, { client: "mira" });
  const archive = await as(eda, { method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: true } }, mira.id);
  assert.deepEqual([archive.statusCode, archive.json().code], [409, "drawing_now"]);
  const rename = await as(eda, { method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { title: "Plan" } }, mira.id);
  assert.equal(rename.statusCode, 200, rename.body);
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: true } })).statusCode, 200, "someone drawing may");
  await mira.inject({ method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: false } });
  await watch(mira, mira.id, made.id, { client: "mira", open: false });
  assert.equal((await as(eda, { method: "PATCH", url: `/api/whiteboards/${made.id}`, payload: { archived: true } }, mira.id)).statusCode, 200, "and anyone once nobody draws");
});

test("a removed member loses their place and stops receiving the board's frames at once", async () => {
  const mira = await person("Mira");
  const eda = await member(mira, "editor", "Eda");
  const made = await board(mira);
  await watch(mira, mira.id, made.id, { client: "mira" });
  await watch(eda, mira.id, made.id, { client: "eda" });
  const removed = await as(mira, { method: "DELETE", url: `/api/sharing/spaces/${mira.id}/members/${eda.id}` });
  assert.ok(removed.statusCode === 200 || removed.statusCode === 204, removed.body);
  assert.equal(holdsPlace(mira.id, made.id, eda.id), false);
  const { frames, stop } = capture(mira.id);
  await as(mira, { method: "POST", url: `/api/whiteboards/${made.id}/pointer`, payload: { client: "mira", pointer: { x: 5, y: 5 } } });
  stop();
  assert.equal(frames.filter((frame) => frame.event === "drawing.pointer").length, 0, "nobody else is on the board to hear it");
  const again = await as(eda, { method: "POST", url: `/api/whiteboards/${made.id}/watch`, payload: { client: "eda", edit: true } }, mira.id);
  assert.notEqual(again.statusCode, 200, "and they cannot come back");
});

test("live frames have their own limit, per person and board", async () => {
  const mira = await person("Mira");
  const made = await board(mira);
  await watch(mira, mira.id, made.id, { client: "mira" });
  process.env.ENSEMBLE_RATE_WHITEBOARD_LIVE_LIMIT = "2";
  try {
    const send = () => as(mira, { method: "POST", url: `/api/whiteboards/${made.id}/pointer`, payload: { client: "mira", pointer: { x: 1, y: 1 } } });
    assert.equal((await send()).statusCode, 204);
    assert.equal((await send()).statusCode, 204);
    assert.equal((await send()).statusCode, 429);
    const write = await as(mira, { method: "POST", url: `/api/drawings/whiteboard/${made.id}/pages/${made.pageId}/elements`, payload: { clientId: "mira", elements: [stroke("s9")] } });
    assert.equal(write.statusCode, 200, "the element write has its own allowance");
  } finally {
    delete process.env.ENSEMBLE_RATE_WHITEBOARD_LIVE_LIMIT;
  }
});

test("the event stream's ticket carries the screen's client id", async () => {
  const mira = await person("Mira");
  const ticket = await mira.inject({ method: "POST", url: "/api/events/ticket", payload: { client: "tab-xyz" } });
  assert.equal(ticket.statusCode, 200);
  assert.equal((await mira.inject({ method: "POST", url: "/api/events/ticket", payload: { client: "bad id!" } })).statusCode, 400);
});
