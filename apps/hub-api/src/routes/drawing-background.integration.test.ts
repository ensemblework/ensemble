/**
 * The paper behind a target's ink (routes/drawings.ts `PATCH /api/drawings/:kind/:id`, drawings/store.ts
 * `setBackground`) through the whole app on in-memory PGlite: every kind of target but files, the document made on
 * first use, the notice every open view hears, edit access for members, shares, links and the phone's key,
 * copies, and the account export.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { DRAWING_BACKGROUNDS } from "@ensemble/shared-types/drawing-backgrounds";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { sseHub } = await import("../lib/sse.js");
const { exportAccountData } = await import("../lib/account-data.js");
after(() => h.close());

type Doc = { id: string; background: string; pages: Array<{ id: string; seq: number }> };

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

function as(user: HttpUser, request: InjectOptions, where: { space?: string; share?: string } = {}) {
  const cookie = where.space ? `${user.cookie}; ensemble_space=${where.space}` : user.cookie;
  const headers: Record<string, string> = { ...(request.headers as Record<string, string>), cookie };
  if (where.share) headers["x-ensemble-share"] = where.share;
  return h.app.inject({ ...request, headers });
}

const note = async (user: HttpUser, title = "Notes") => (await h.prisma.taskPage.create({ data: { userId: user.id, title } })).id;
const paper = (background: unknown) => ({ method: "PATCH" as const, payload: { background } });

test("each kind of target but files takes a background, made on first use and read back by every route", async () => {
  const mira = await person();
  const page = await note(mira);
  const task = await h.prisma.task.create({ data: { userId: mira.id, title: "Ship it" } });
  await h.prisma.taskPage.create({ data: { userId: mira.id, taskId: task.id } });
  const project = await h.prisma.project.create({ data: { userId: mira.id, name: "Launch" } });
  const meeting = await h.prisma.meetingSession.create({ data: { userId: mira.id, title: "Weekly" } });
  const diagram = (await mira.inject({ method: "POST", url: "/api/diagrams", payload: { source: "node a \"A\"\n" } })).json().diagram as { id: string };
  const board = (await mira.inject({ method: "POST", url: "/api/whiteboards", payload: { title: "Plan" } })).json().whiteboard as { id: string };
  const targets: Array<[string, string]> = [["page", page], ["task", task.id], ["project", project.id], ["meeting", meeting.id], ["diagram", diagram.id], ["whiteboard", board.id]];

  for (const [kind, id] of targets) {
    const base = `/api/drawings/${kind}/${id}`;
    const set = await mira.inject({ url: base, ...paper("graph") });
    assert.equal(set.statusCode, 200, `${kind}: ${set.body}`);
    const document = set.json().document as Doc;
    assert.equal(document.background, "graph", kind);
    assert.equal(document.pages.length, 1, `${kind}: its one page is made with the document`);
    assert.equal(((await mira.inject({ method: "GET", url: base })).json().document as Doc).background, "graph", kind);
    const read = (await mira.inject({ method: "GET", url: `${base}/pages/${document.pages[0]!.id}` })).json() as { document: Doc };
    assert.equal(read.document.background, "graph", `${kind}: a page read carries it`);
    const cleared = await mira.inject({ url: base, ...paper("none") });
    assert.equal((cleared.json().document as Doc).background, "none", kind);
  }
  assert.equal((await h.prisma.drawingDocument.findFirstOrThrow({ where: { userId: mira.id, targetKind: "project" } })).background, null, "none is stored as null");

  for (const background of DRAWING_BACKGROUNDS) {
    assert.equal((await mira.inject({ url: `/api/drawings/page/${page}`, ...paper(background) })).statusCode, 200, background);
  }
  assert.equal((await mira.inject({ url: `/api/drawings/page/${page}`, ...paper("stripes") })).statusCode, 400, "only the listed patterns");
  assert.equal((await mira.inject({ url: `/api/drawings/page/${page}`, ...paper(null) })).statusCode, 400);
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/drawings/page/${page}`, payload: { background: "dots", title: "x" } })).statusCode, 400, "nothing else is set here");

  const file = await h.prisma.document.create({ data: { userId: mira.id, filename: "deck.pdf", mediaType: "application/pdf", byteSize: 4, sha256: "deck", original: Buffer.from("%PDF"), format: "pdf" } });
  const onFile = await mira.inject({ url: `/api/drawings/file/${file.id}`, ...paper("dots") });
  assert.equal(onFile.statusCode, 400, "a file keeps its own look");
  assert.equal(onFile.json().code, "no_background");

  const blank = await h.prisma.task.create({ data: { userId: mira.id, title: "No page yet" } });
  assert.equal((await mira.inject({ url: `/api/drawings/task/${blank.id}`, ...paper("dots") })).statusCode, 409, "a task with no page has nothing to put paper behind");
  const cara = await person();
  assert.equal((await cara.inject({ url: `/api/drawings/page/${page}`, ...paper("dots") })).statusCode, 404, "another space's page is not found");
});

test("a background change is told to every open view, with the page's own seq so older views fetch nothing", async () => {
  const mira = await person();
  const page = await note(mira);
  const frames: Array<{ event: string; data: Record<string, unknown>; about?: unknown }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === mira.id && frame.event === "drawing.changed") frames.push(frame as never);
  });
  try {
    const document = (await mira.inject({ url: `/api/drawings/page/${page}`, ...paper("ruled-wide") })).json().document as Doc;
    assert.equal(frames.length, 1);
    assert.deepEqual(frames[0]!.data, { kind: "page", id: page, taskId: null, documentId: document.id, pageId: document.pages[0]!.id, seq: 0, clientId: null, background: "ruled-wide" });
    assert.deepEqual(frames[0]!.about, { kind: "page", id: page });
    const board = (await mira.inject({ method: "POST", url: "/api/whiteboards", payload: {} })).json().whiteboard as { id: string };
    await mira.inject({ url: `/api/drawings/whiteboard/${board.id}`, ...paper("dots") });
    assert.equal(frames[1]!.data.id, board.id, "a whiteboard is named by its own id");
    assert.equal(frames[1]!.data.background, "dots");
  } finally {
    stop();
  }
});

test("members, shares, public links and the phone's key set it as they may draw", async () => {
  const mira = await person();
  const vic = await person();
  const eda = await person();
  const cara = await person();
  const page = (await mira.inject({ method: "POST", url: "/api/pages" })).json().page as { id: string };
  const base = `/api/drawings/page/${page.id}`;
  for (const [member, role] of [[vic, "viewer"], [eda, "editor"]] as const) {
    await as(mira, { method: "POST", url: "/api/sharing/contacts", payload: { personId: member.id } });
    const added = await as(mira, { method: "POST", url: `/api/sharing/spaces/${mira.id}/members`, payload: { personId: member.id, role } });
    assert.equal(added.statusCode, 201, added.body);
  }
  assert.equal((await as(vic, { url: base, ...paper("dots") }, { space: mira.id })).statusCode, 403, "a viewer of the space reads it only");
  assert.equal((await as(eda, { url: base, ...paper("dots") }, { space: mira.id })).statusCode, 200, "an editor sets it");

  const shareOf = async (role: "view" | "edit") => {
    const response = await as(mira, { method: "POST", url: "/api/sharing/items", payload: { kind: "page", resourceId: page.id, personId: cara.id, role } });
    assert.equal(response.statusCode, 201, response.body);
    return (response.json() as { shares: Array<{ id: string }> }).shares[0]!.id;
  };
  const view = await shareOf("view");
  assert.equal((await as(cara, { url: base, ...paper("grid-small") }, { share: view })).statusCode, 403);
  assert.equal(((await as(cara, { method: "GET", url: base }, { share: view })).json().document as Doc).background, "dots", "a view share reads it");
  const edit = await shareOf("edit");
  assert.equal((await as(cara, { url: base, ...paper("grid-small") }, { share: edit })).statusCode, 200, "an edit share sets it");

  const link = (await mira.inject({ method: "POST", url: "/api/links", payload: { kind: "page", resourceId: page.id, role: "edit" } })).json().link as { token: string };
  const visitor = { "x-ensemble-link": link.token, "x-ensemble-visitor": "visitor-one-123" };
  assert.equal(((await h.app.inject({ method: "GET", url: base, headers: visitor })).json().document as Doc).background, "grid-small", "a public link shows it");
  assert.equal((await h.app.inject({ url: base, headers: visitor, ...paper("none") })).statusCode, 403, "and never changes it, even an edit link");

  const phone = await h.asToken(mira, "mobile");
  const fromPhone = await phone.inject({ url: base, ...paper("cornell") });
  assert.equal(fromPhone.statusCode, 200, fromPhone.body);
  assert.equal(((await mira.inject({ method: "GET", url: base })).json().document as Doc).background, "cornell", "the phone's choice shows on the web");
  const caraPhone = await h.asToken(cara, "mobile");
  assert.equal((await caraPhone.inject({ url: base, ...paper("dots") })).statusCode, 404, "another account's key reaches nothing");
});

test("copies keep the background, and the account export has it", async () => {
  const mira = await person();
  const page = (await mira.inject({ method: "POST", url: "/api/pages" })).json().page as { id: string };
  await mira.inject({ url: `/api/drawings/page/${page.id}`, ...paper("hexagon") });
  const copy = (await mira.inject({ method: "POST", url: `/api/pages/${page.id}/duplicate` })).json().page as { id: string };
  assert.equal(((await mira.inject({ method: "GET", url: `/api/drawings/page/${copy.id}` })).json().document as Doc).background, "hexagon");
  const exported = await exportAccountData(h.prisma, mira.id);
  const rows = exported.tables.drawing_documents as Array<{ target_id: string; background: string | null }>;
  assert.equal(rows.find((row) => row.target_id === page.id)?.background, "hexagon");
});
