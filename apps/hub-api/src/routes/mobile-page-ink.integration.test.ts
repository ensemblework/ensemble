/**
 * The Ensemble phone app's page ink (ensemblework/ensemble-app, A2 part 2; SYSTEM_DESIGN §13 there) signs in with a
 * `mobile` key: the drawing routes of a page, a task's page, a project page and meeting notes, and the notices their
 * screens listen to, answer that key as they answer the signed-in page, and another account's key reaches none of
 * them. Through the whole app on in-memory PGlite.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { newFreedraw, touch, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub, delivers } = await import("../lib/sse.js");
after(() => h.close());

type Doc = { id: string; pages: Array<{ id: string }> };

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

/** One of each record a page editor shows: a page (made by the phone, as the app makes one), a task's page, a project, meeting notes. */
async function records(owner: Pick<HttpUser, "id">, phone: Pick<HttpUser, "inject">): Promise<Array<[string, string]>> {
  const made = await phone.inject({ method: "POST", url: "/api/pages", payload: { title: "Lecture notes" } });
  assert.ok(made.statusCode === 200 || made.statusCode === 201, made.body);
  const page = (made.json() as { page: { id: string } }).page.id;
  const task = await h.prisma.task.create({ data: { userId: owner.id, title: "Ship it" } });
  await h.prisma.taskPage.create({ data: { userId: owner.id, taskId: task.id } });
  const project = await h.prisma.project.create({ data: { userId: owner.id, name: "Launch" } });
  const meeting = await h.prisma.meetingSession.create({ data: { userId: owner.id, title: "Weekly" } });
  return [
    ["page", page],
    ["task", task.id],
    ["project", project.id],
    ["meeting", meeting.id],
  ];
}

/** A pen stroke beside a block and a mark on its words, as the page ink host writes them (build doc D2). */
const onBlock = (id: string) => newFreedraw({ id, x: 4, y: 8, index: "a0", points: [[0, 0], [12, 8]], pressures: [0.4, 0.6], customData: { ensemble: { anchor: { kind: "block", id: "Blk0Lecture1" }, w: 640, at: { x: 4, y: 8 } } } });
const onWords = (id: string) =>
  newFreedraw({ id, x: 0, y: 0, points: [[0, 0], [60, 0]], pressures: [0.5, 0.5], index: "a1", customData: { ensemble: { anchor: { kind: "text", block: "Blk0Lecture1", quote: "revenue", start: 0, end: 7, lines: 1, w: 60, h: 18 }, at: { x: 0, y: 0 } } } });

test("a mobile key opens, writes, reads and catches up on the ink of a page, a task's page, a project page and meeting notes, and hears each write", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const targets = await records(mira, phone);
  const frames: Array<{ event: string; data: { documentId?: string; clientId?: string | null } }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === mira.id && frame.event === "drawing.changed") frames.push(frame as never);
  });
  try {
    for (const [kind, id] of targets) {
      const base = `/api/drawings/${kind}/${id}`;
      // Nothing drawn yet: no document, and the record is named.
      const first = await phone.inject({ method: "GET", url: base });
      assert.equal(first.statusCode, 200, `${kind}: ${first.body}`);
      assert.equal((first.json() as { document: unknown }).document, null, `${kind} has no ink yet`);
      // The first stroke opens the drawing (a page needs no page sizes).
      const opened = await phone.inject({ method: "POST", url: base, payload: {} });
      assert.ok(opened.statusCode === 200 || opened.statusCode === 201, `${kind}: ${opened.body}`);
      const document = (opened.json() as { document: Doc }).document;
      const url = `${base}/pages/${document.pages[0]!.id}`;
      const wrote = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [onBlock(`${kind}-ink`), onWords(`${kind}-mark`)], lastInput: "pen" } });
      assert.equal(wrote.statusCode, 200, `${kind}: ${wrote.body}`);
      const answer = wrote.json() as { seq: number; accepted: string[]; refused: unknown[] };
      assert.deepEqual([answer.accepted.sort(), answer.refused], [[`${kind}-ink`, `${kind}-mark`], []], `${kind} takes block and word anchors`);
      // A change, then the reads the phone makes: the page whole, and only what is new.
      const moved = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [touch(onBlock(`${kind}-ink`), { x: 14 })] } });
      assert.equal((moved.json() as { seq: number }).seq, answer.seq + 1);
      const read = (await phone.inject({ method: "GET", url })).json() as { seq: number; elements: StoredElement[] };
      assert.deepEqual(read.elements.map((element) => element.id).sort(), [`${kind}-ink`, `${kind}-mark`]);
      const since = (await phone.inject({ method: "GET", url: `${url}/elements?since=${answer.seq}` })).json() as { elements: StoredElement[] };
      assert.deepEqual(since.elements.map((element) => [element.id, element.version]), [[`${kind}-ink`, 2]]);
      // The document again, as a screen that comes back reads it.
      assert.equal(((await phone.inject({ method: "GET", url: base })).json() as { document: Doc }).document.id, document.id);
    }
    // Each write is a notice the account's own stream hears, naming the writer's client.
    assert.equal(frames.length, targets.length * 2);
    assert.ok(frames.every((frame) => frame.data.clientId === "phone"));
    assert.ok(frames.every((frame) => delivers({ accountId: mira.id, owner: true }, frame as never, undefined)));
    // The phone's stream: a ticket for the key, naming this screen (the whiteboard's frames use the same ticket).
    assert.equal((await phone.inject({ method: "POST", url: "/api/events/ticket", payload: { client: "phone-pages" } })).statusCode, 200);
  } finally {
    stop();
  }
});

test("a note beside a list item keeps its line through the phone's key, and a plain block anchor still saves", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const [[, page]] = (await records(mira, phone)) as [[string, string]];
  const opened = (await phone.inject({ method: "POST", url: `/api/drawings/page/${page}`, payload: {} })).json() as { document: Doc };
  const url = `/api/drawings/page/${page}/pages/${opened.document.pages[0]!.id}`;
  const line = { quote: "Book the venue", prefix: "Send the invites", suffix: "Order food", start: 16, dy: 28 };
  const beside = newFreedraw({ ...onBlock("beside"), customData: { ensemble: { anchor: { kind: "block", id: "Blk0Lecture1", line }, w: 640, at: { x: 4, y: 8 } } } });
  const wrote = await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [beside, onBlock("plain")] } });
  assert.equal(wrote.statusCode, 200, wrote.body);
  assert.deepEqual((wrote.json() as { accepted: string[] }).accepted.sort(), ["beside", "plain"]);
  const read = (await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
  const kept = read.elements.find((element) => element.id === "beside");
  assert.deepEqual(kept && "customData" in kept ? kept.customData?.ensemble?.anchor : null, { kind: "block", id: "Blk0Lecture1", line });
});

test("the phone's key reads a meeting's notes and saves them from the version it loaded; a save over a newer one is refused", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const meeting = await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "Weekly" } });
  const url = `/api/meetings/sessions/${meeting.id}`;
  type Session = { session: { title: string; content: unknown; updatedAt: string | null } };
  const loaded = (await phone.inject({ method: "GET", url })).json() as Session;
  assert.equal(loaded.session.title, "Weekly");
  assert.ok(loaded.session.updatedAt, "it says when it last changed");
  const notes = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Ship on Friday." }] }] };
  const saved = await phone.inject({ method: "PATCH", url, payload: { content: notes, _base: { content: loaded.session.content } } });
  assert.equal(saved.statusCode, 200, saved.body);
  const after = (saved.json() as Session).session;
  assert.ok(Date.parse(after.updatedAt!) > Date.parse(loaded.session.updatedAt!), "a later version");
  assert.match(JSON.stringify(after.content), /Ship on Friday\./);
  // Edited elsewhere since the phone loaded it: the phone's save from the old version is refused, and nothing is written.
  const stale = await phone.inject({ method: "PATCH", url, payload: { content: { ...notes, content: [] }, _base: { content: loaded.session.content } } });
  assert.equal(stale.statusCode, 409, stale.body);
  assert.equal((stale.json() as { code: string }).code, "SAVE_CONFLICT");
  assert.match(JSON.stringify(((await phone.inject({ method: "GET", url })).json() as Session).session.content), /Ship on Friday\./);
  // A title changed from the phone.
  assert.equal((await phone.inject({ method: "PATCH", url, payload: { title: "Weekly sync" } })).statusCode, 200);
  assert.equal(((await mira.inject({ method: "GET", url })).json() as Session).session.title, "Weekly sync");
});

test("ink the web draws on a page is read by the phone's key, and the phone's by the web", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const [[, page]] = (await records(mira, phone)) as [[string, string]];
  const opened = (await mira.inject({ method: "POST", url: `/api/drawings/page/${page}`, payload: {} })).json() as { document: Doc };
  const url = `/api/drawings/page/${page}/pages/${opened.document.pages[0]!.id}`;
  assert.equal((await mira.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "web", elements: [onBlock("from-web")] } })).statusCode, 200);
  assert.equal((await phone.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [onWords("from-phone")] } })).statusCode, 200);
  const byPhone = (await phone.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
  const byWeb = (await mira.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
  assert.deepEqual(byPhone.elements.map((element) => element.id).sort(), ["from-phone", "from-web"]);
  assert.deepEqual(byWeb.elements.map((element) => element.id).sort(), ["from-phone", "from-web"]);
});

test("another account's mobile key reaches none of a page's, task's, project's or meeting's ink, not even naming the owner's space", async () => {
  const mira = await person();
  const lee = await person();
  const owner = await h.asToken(mira, "mobile");
  const stranger = await h.asToken(lee, "mobile");
  const targets = await records(mira, owner);
  for (const [kind, id] of targets) {
    const base = `/api/drawings/${kind}/${id}`;
    const document = ((await owner.inject({ method: "POST", url: base, payload: {} })).json() as { document: Doc }).document;
    const url = `${base}/pages/${document.pages[0]!.id}`;
    assert.equal((await owner.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "phone", elements: [onBlock("mine")] } })).statusCode, 200);
    const calls: Array<[string, string, Record<string, unknown> | undefined]> = [
      ["GET", base, undefined],
      ["POST", base, {}],
      ["GET", url, undefined],
      ["GET", `${url}/elements?since=0`, undefined],
      ["POST", `${url}/elements`, { clientId: "lee", elements: [touch(onBlock("mine"), { isDeleted: true })] }],
      ["POST", `${url}/elements`, { clientId: "lee", elements: [onBlock("lee-1")] }],
    ];
    for (const [method, path, payload] of calls) {
      const response = await stranger.inject({ method: method as "GET", url: path, ...(payload ? { payload } : {}) });
      assert.equal(response.statusCode, 404, `${kind} ${method} ${path}: ${response.statusCode} ${response.body}`);
      // A key acts only in its own account's spaces: naming the owner's space does not reach it either.
      const crossed = await stranger.inject({ method: method as "GET", url: path, headers: { "x-ensemble-space": mira.id }, ...(payload ? { payload } : {}) });
      assert.equal(crossed.statusCode, 404, `${kind} ${method} ${path} in the owner's space by header: ${crossed.statusCode} ${crossed.body}`);
    }
    // Nothing changed.
    const read = (await owner.inject({ method: "GET", url })).json() as { elements: StoredElement[] };
    assert.deepEqual(read.elements.map((element) => [element.id, element.isDeleted ?? false]), [["mine", false]], kind);
  }
});
