/**
 * Block ids and writing spaces on every page-editor write (docs/stylus-drawing-build.md, D2): whole-page saves
 * from editors that know them and from ones that do not, the assistant's edits, project pages, meeting notes
 * and collaborative steps, and the lost-ink judgment each write makes.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { newFreedraw } from "@ensemble/drawing";
import { PageDocument, type PageNode } from "@ensemble/shared-types";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { ToolContext } from "../assistant/types.js";

const h = await createHttpHarness();
const { getTool } = await import("../assistant/registry.js");
after(() => h.close());

const ID = /^[A-Za-z0-9]{12}$/;
type Json = Record<string, unknown>;
const p = (text = "", attrs?: Json): PageNode => ({ type: "paragraph", ...(attrs ? { attrs } : {}), ...(text ? { content: [{ type: "text", text }] } : {}) });
const doc = (...content: PageNode[]): PageDocument => ({ type: "doc", content });
const ids = (value: unknown) => (PageDocument.parse(value).content as PageNode[]).map((node) => node.attrs?.blockId as string | undefined);
const texts = (value: unknown) => (PageDocument.parse(value).content as PageNode[]).map((node) => (node.content ?? []).map((child) => child.text ?? "").join(""));

function context(u: HttpUser): ToolContext {
  return { prisma: h.prisma, userId: u.id, actor: "agent", app: h.app, settings: { assistant: { allowedWriteAreas: ["projects", "meetings", "context"] } } } as unknown as ToolContext;
}
async function run(u: HttpUser, name: string, input: unknown) {
  const tool = getTool(name)!;
  assert.ok(tool, name);
  return tool.run(context(u), tool.input.parse(input));
}

async function newPage(u: HttpUser): Promise<string> {
  const created = await u.inject({ method: "POST", url: "/api/pages", payload: { title: "Notebook" } });
  assert.equal(created.statusCode, 201, created.body);
  return created.json().page.id as string;
}
async function save(u: HttpUser, id: string, content: PageDocument) {
  const { revision } = await h.prisma.taskPage.findUniqueOrThrow({ where: { id } });
  const saved = await u.inject({ method: "PUT", url: `/api/pages/${id}`, payload: { revision, content } });
  assert.equal(saved.statusCode, 200, saved.body);
  return (await h.prisma.taskPage.findUniqueOrThrow({ where: { id } })).content;
}

/** A stroke beside block `block` on the record's ink. */
async function inkOn(u: HttpUser, kind: string, id: string, block: string, elementId = "ink") {
  const opened = await u.inject({ method: "POST", url: `/api/drawings/${kind}/${id}`, payload: {} });
  assert.ok(opened.statusCode === 200 || opened.statusCode === 201, opened.body);
  const pageId = opened.json().document.pages[0].id as string;
  const element = newFreedraw({ id: elementId, index: "a0", x: 4, y: 8, points: [[0, 0], [5, 5]], customData: { ensemble: { anchor: { kind: "block", id: block }, w: 640 } } });
  const wrote = await u.inject({ method: "POST", url: `/api/drawings/${kind}/${id}/pages/${pageId}/elements`, payload: { clientId: "tab", elements: [element] } });
  assert.equal(wrote.statusCode, 200, wrote.body);
  return async () => (await h.prisma.drawingElement.findFirstOrThrow({ where: { pageId, elementId } })).anchorLostAt;
}

test("a whole-page save gets ids on every block, and a later save without them gets them back in order", async () => {
  const u = await h.asUser();
  const id = await newPage(u);
  const first = await save(u, id, doc(p("Intro"), p("", { space: 0.5 }), p(""), p("Words")));
  const named = ids(first);
  assert.ok(named.every((blockId) => ID.test(blockId ?? "")), "every top-level block has an id");
  assert.equal(new Set(named).size, 4);
  assert.equal((PageDocument.parse(first).content[1] as PageNode).attrs?.space, 0.5);

  // An editor that does not know the attributes saves an edit: a new line at the top, words changed, a line added.
  const second = await save(u, id, doc(p("Title"), p("Intro"), p(""), p(""), p("Words, edited"), p("More")));
  const kept = ids(second);
  assert.deepEqual(kept.slice(1, 5), named, "the stored blocks keep their ids, the writing space included");
  assert.equal((PageDocument.parse(second).content[2] as PageNode).attrs?.space, 0.5, "and the space its height");
  assert.ok(ID.test(kept[0]!) && ID.test(kept[5]!) && new Set(kept).size === 6);

  // A copy of a block pasted by an editor that copies its id: the later copy is renamed.
  const third = await save(u, id, doc(p("Intro", { blockId: named[0] }), p("Intro", { blockId: named[0] })));
  assert.equal(ids(third)[0], named[0]);
  assert.notEqual(ids(third)[1], named[0]);
});

test("the assistant's edits keep the ids of the blocks they leave, and of a block they replace", async () => {
  const u = await h.asUser();
  const created = await run(u, "hub_create_page", { title: "Plan", markdown: "## Plan\n\nKeep this.\n\nChange the old date.\n\nLast." });
  const pageId = (created.data as { id: string }).id;
  const before = ids((await h.prisma.taskPage.findUniqueOrThrow({ where: { id: pageId } })).content);
  assert.ok(before.every((blockId) => ID.test(blockId ?? "")), "a page the assistant makes has ids");
  const read = (await run(u, "hub_read_page_blocks", { pageId })).data as { revision: number; blocks: Array<{ path: number[]; markdown: string }> };
  const block = read.blocks.find((row) => row.markdown.includes("old date"))!;
  await run(u, "hub_edit_page", { pageId, revision: read.revision, edits: [{ path: block.path, action: "replace", expected: block.markdown, markdown: "Change the new date.\n\nAnd a new line." }] });
  const after = ids((await h.prisma.taskPage.findUniqueOrThrow({ where: { id: pageId } })).content);
  assert.deepEqual([after[0], after[1], after[2], after[4]], before, "the replaced block keeps its id; the line it added is new");
  assert.ok(ID.test(after[3]!) && !before.includes(after[3]!));

  await run(u, "hub_update_page", { pageId, matchTitle: "Plan", mode: "append", markdown: "Appended." });
  const appended = ids((await h.prisma.taskPage.findUniqueOrThrow({ where: { id: pageId } })).content);
  assert.deepEqual(appended.slice(0, 5), after);
});

test("project pages and meeting notes keep ids through a save from Markdown alone", async () => {
  const u = await h.asUser();
  const project = await h.prisma.project.create({ data: { userId: u.id, name: "Lab", status: "active" } });
  const patched = await u.inject({ method: "PATCH", url: `/api/projects/${project.id}`, payload: { content: doc(p("Goal"), p("", { space: 1 }), p("Steps")) } });
  assert.equal(patched.statusCode, 200, patched.body);
  const named = ids((await h.prisma.project.findUniqueOrThrow({ where: { id: project.id } })).content);
  assert.ok(named.every((blockId) => ID.test(blockId ?? "")));
  // hub_update_project rebuilds the page from its notes.
  const notes = await u.inject({ method: "PATCH", url: `/api/projects/${project.id}`, payload: { notes: "Goal\n\n\n\nSteps, revised" } });
  assert.equal(notes.statusCode, 200, notes.body);
  const rebuilt = (await h.prisma.project.findUniqueOrThrow({ where: { id: project.id } })).content;
  assert.equal(ids(rebuilt)[0], named[0]);
  assert.equal(ids(rebuilt).at(-1), named[2], "the edited last block keeps its id");

  const session = await h.prisma.meetingSession.create({ data: { userId: u.id, title: "Standup", status: "live", startedAt: new Date() } });
  const first = await u.inject({ method: "PATCH", url: `/api/meetings/sessions/${session.id}`, payload: { content: doc(p("Agenda"), p("Notes")) } });
  assert.equal(first.statusCode, 200, first.body);
  const meetingIds = ids((await h.prisma.meetingSession.findUniqueOrThrow({ where: { id: session.id } })).content);
  const second = await u.inject({ method: "PATCH", url: `/api/meetings/sessions/${session.id}`, payload: { content: doc(p("Agenda"), p("Notes, more")) } });
  assert.equal(second.statusCode, 200, second.body);
  assert.deepEqual(ids((await h.prisma.meetingSession.findUniqueOrThrow({ where: { id: session.id } })).content), meetingIds);
});

test("ink whose block a write removes is marked lost, and found again when the block comes back", async () => {
  const u = await h.asUser();
  const id = await newPage(u);
  const named = ids(await save(u, id, doc(p("Keep"), p("Drawn beside"))));
  const lostAt = await inkOn(u, "page", id, named[1]!);
  assert.equal(await lostAt(), null);
  await save(u, id, doc(p("Keep", { blockId: named[0] })));
  assert.ok(await lostAt(), "removing the block marks its ink lost");
  await save(u, id, doc(p("Keep", { blockId: named[0] }), p("Drawn beside", { blockId: named[1] })));
  assert.equal(await lostAt(), null, "undoing the removal finds it");

  const session = await h.prisma.meetingSession.create({ data: { userId: u.id, title: "Review", status: "live", startedAt: new Date() } });
  await u.inject({ method: "PATCH", url: `/api/meetings/sessions/${session.id}`, payload: { content: doc(p("Point")) } });
  const point = ids((await h.prisma.meetingSession.findUniqueOrThrow({ where: { id: session.id } })).content)[0]!;
  const meetingLost = await inkOn(u, "meeting", session.id, point, "m1");
  await u.inject({ method: "PATCH", url: `/api/meetings/sessions/${session.id}`, payload: { content: doc(p("Other", { blockId: "otherblock" })) } });
  assert.ok(await meetingLost(), "a meeting note's write judges its ink too");
});

test("live editing: the authority gives an old editor's new block an id, writes it back, and judges ink", async () => {
  const u = await h.asUser();
  const id = await newPage(u);
  const named = ids(await save(u, id, doc(p("One"), p("Two"))));
  const lostAt = await inkOn(u, "page", id, named[1]!);
  const joined = await u.inject({ method: "GET", url: `/api/pages/${id}/collab` });
  assert.equal(joined.statusCode, 200, joined.body);
  const join = joined.json() as { epoch: string; version: number; clientID: string; token?: string };
  // An editor that knows no ids replaces "Two" with a new paragraph: one step, no attributes.
  const size = 2 + "One".length;
  const steps = [{ stepType: "replace", from: size, to: size + 2 + "Two".length, slice: { content: [{ type: "paragraph", content: [{ type: "text", text: "Three" }] }] } }];
  const sent = await u.inject({ method: "POST", url: `/api/pages/${id}/collab`, payload: { epoch: join.epoch, version: join.version, clientID: join.clientID, token: join.token, steps, flush: true } });
  assert.equal(sent.statusCode, 200, sent.body);
  assert.deepEqual(sent.json().clientIDs, [join.clientID, "server"], "the server's id step comes back in the same answer");
  const stored = (await h.prisma.taskPage.findUniqueOrThrow({ where: { id } })).content;
  assert.deepEqual(texts(stored), ["One", "Three"]);
  assert.equal(ids(stored)[0], named[0]);
  assert.ok(ID.test(ids(stored)[1]!) && ids(stored)[1] !== named[1]);
  assert.ok(await lostAt(), "the replaced block's ink is lost once written back");
});

test("a whole-page write to a page open live takes its ids from the live page, not the older stored copy", async () => {
  const u = await h.asUser();
  const id = await newPage(u);
  // Saved before ids: the stored copy has none.
  await h.prisma.taskPage.update({ where: { id }, data: { content: doc(p("One"), p("Two"), p("Three")) as never, revision: 2 } });
  const joined = (await u.inject({ method: "GET", url: `/api/pages/${id}/collab` })).json() as { epoch: string; version: number; clientID: string; token?: string };
  // A keystroke: the live session names the page, and has not written it back yet.
  const typed = await u.inject({ method: "POST", url: `/api/pages/${id}/collab`, payload: { epoch: joined.epoch, version: joined.version, clientID: joined.clientID, token: joined.token, steps: [{ stepType: "replace", from: 1, to: 1, slice: { content: [{ type: "text", text: "New " }] } }] } });
  assert.equal(typed.statusCode, 200, typed.body);
  const live = (await u.inject({ method: "GET", url: `/api/pages/${id}/collab` })).json().doc as PageDocument;
  const liveIds = ids(live);
  assert.ok(liveIds.every((blockId) => ID.test(blockId ?? "")));
  assert.equal(ids((await h.prisma.taskPage.findUniqueOrThrow({ where: { id } })).content).filter(Boolean).length, 0, "not written back yet");
  // The assistant appends from the stored copy.
  await run(u, "hub_update_page", { pageId: id, matchTitle: "Notebook", mode: "append", markdown: "Four" });
  const written = ids((await h.prisma.taskPage.findUniqueOrThrow({ where: { id } })).content);
  assert.deepEqual(written.slice(0, 3), liveIds, "the live session's names are kept");
});

test("a block the live page changed since its last write-back keeps its id through a rewrite from the stored copy", async () => {
  const u = await h.asUser();
  const id = await newPage(u);
  const named = ids(await save(u, id, doc(p("Plan for the week"), p("Short note"))));
  const joined = (await u.inject({ method: "GET", url: `/api/pages/${id}/collab` })).json() as { epoch: string; version: number; clientID: string; token?: string; doc: PageDocument };
  // A long paste into the second block, not written back yet: the live block no longer looks like the stored one.
  const at = 2 + "Plan for the week".length + 1 + "Short note".length;
  const paste = " and then a long paste of many other words about something else entirely, far longer than the note";
  const typed = await u.inject({ method: "POST", url: `/api/pages/${id}/collab`, payload: { epoch: joined.epoch, version: joined.version, clientID: joined.clientID, token: joined.token, steps: [{ stepType: "replace", from: at, to: at, slice: { content: [{ type: "text", text: paste }] } }] } });
  assert.equal(typed.statusCode, 200, typed.body);
  // The assistant rewrites the page from its stored copy (Markdown: no ids), changing the first line.
  await run(u, "hub_update_page", { pageId: id, matchTitle: "Notebook", mode: "replace", markdown: "Plan for the week, revised\n\nShort note" });
  const written = ids((await h.prisma.taskPage.findUniqueOrThrow({ where: { id } })).content);
  assert.deepEqual(written, named, "both blocks keep their ids: the first from the live page, the second from the stored copy");
});
