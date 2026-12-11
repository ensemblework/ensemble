/**
 * Who made a block diagram's content (`made_by` and `made_by_account`, diagrams/authorship.ts), so learning how the
 * person draws reads only diagrams they made themselves: a signed-in page or the phone is that person, the assistant
 * (its route-backed calls included) or any other key an agent; another person or an agent writing it makes "both"; a
 * copy keeps its original's; a restore is a write like any other; a diagram made before this was recorded stays
 * unknown.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { diagramTools } = await import("../assistant/tools/diagrams.js");
const { madeAfter, AGENT } = await import("./authorship.js");
const { injectedHeaders } = await import("../lib/injected.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const SOURCE = 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b';

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
  return user;
}
/** `user`'s request, in `space` when given (a member's open space), or through `share` (a single shared item). */
const as = (user: HttpUser, request: InjectOptions, options: { space?: string; share?: string } = {}) =>
  h.app.inject({
    ...request,
    headers: {
      ...(request.headers as Record<string, string>),
      cookie: options.space ? `${user.cookie}; ensemble_space=${options.space}` : user.cookie,
      ...(options.share ? { "x-ensemble-share": options.share } : {}),
    },
  });
const made = async (id: string) => {
  const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
  return { madeBy: row.madeBy, madeByAccount: row.madeByAccount };
};
const create = async (who: Pick<HttpUser, "inject">, title: string) => {
  const response = await who.inject({ method: "POST", url: "/api/diagrams", payload: { title, source: SOURCE } });
  assert.equal(response.statusCode, 201, response.body);
  return (response.json() as { diagram: { id: string } }).diagram.id;
};
const edit = async (send: (request: InjectOptions) => Promise<{ statusCode: number; body: string }>, id: string, line: string) => {
  const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
  const saved = await send({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { source: `${row.source}\n${line}`, version: row.version } });
  assert.equal(saved.statusCode, 200, saved.body);
};
const tool = (name: string) => diagramTools.find((entry) => entry.name === name)!;
type Ctx = Parameters<ReturnType<typeof tool>["run"]>[0];
const ctxOf = (space: string) => ({ prisma: h.prisma, app: h.app, userId: space, actor: "agent", modules: MODULES, settings: {} }) as unknown as Ctx;

test("a diagram is its maker's until anyone else writes it, and the other way round", async () => {
  const mira = await person();
  const id = await create(mira, "Flow");
  assert.deepEqual(await made(id), { madeBy: "person", madeByAccount: mira.id });
  await edit((request) => mira.inject(request), id, 'node c "More" shape rounded');
  assert.deepEqual(await made(id), { madeBy: "person", madeByAccount: mira.id }, "the person's own edits keep it theirs");
  // A rename changes no content.
  const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } });
  await mira.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { title: "Flow 2", version: row.version } });
  assert.deepEqual(await made(id), { madeBy: "person", madeByAccount: mira.id });

  // The assistant edits it: both made it now, and so does a copy.
  await tool("hub_edit_diagram").run(ctxOf(mira.id), tool("hub_edit_diagram").input.parse({ diagramId: id, ops: [{ op: "rename_node", id: "a", label: "Begin" }] }));
  assert.deepEqual(await made(id), { madeBy: "both", madeByAccount: null });
  const copy = await mira.inject({ method: "POST", url: `/api/diagrams/${id}/duplicate` });
  assert.equal((await made((copy.json() as { diagram: { id: string } }).diagram.id)).madeBy, "both");

  // Made by the assistant, then edited by the person: both.
  const byTool = await tool("hub_create_diagram").run(ctxOf(mira.id), tool("hub_create_diagram").input.parse({ title: "Agent", text: SOURCE }));
  const agentId = (byTool.data as { id: string }).id;
  assert.deepEqual(await made(agentId), { madeBy: "agent", madeByAccount: null });
  await edit((request) => mira.inject(request), agentId, 'node z "Mine" shape rounded');
  assert.equal((await made(agentId)).madeBy, "both");
});

test("a key, and the assistant's own route-backed calls, are an agent; the phone is the person; an older diagram stays unknown", async () => {
  const kai = await person();
  assert.deepEqual(await made(await create(await h.asToken(kai, "full"), "Keyed")), { madeBy: "agent", madeByAccount: null });
  assert.deepEqual(await made(await create(await h.asToken(kai, "mobile"), "Phone")), { madeBy: "person", madeByAccount: kai.id });
  const injected = await as(kai, { method: "POST", url: "/api/diagrams", payload: { title: "Injected", source: SOURCE }, headers: injectedHeaders() });
  assert.equal(injected.statusCode, 201, injected.body);
  assert.equal((await made((injected.json() as { diagram: { id: string } }).diagram.id)).madeBy, "agent", "the assistant's call carries the person's cookie, marked injected");

  // Made before authorship was recorded: no edit can tell who made what is there.
  const old = await h.prisma.blockDiagram.create({ data: { userId: kai.id, title: "Old", source: SOURCE } });
  await edit((request) => kai.inject(request), old.id, 'node c "New" shape rounded');
  assert.deepEqual(await made(old.id), { madeBy: null, madeByAccount: null });
  assert.deepEqual(madeAfter(null, { writer: "person", account: kai.id }), { madeBy: null, madeByAccount: null });
  assert.deepEqual(madeAfter({ madeBy: "person", madeByAccount: kai.id }, { writer: "person", account: "someone-else" }), { madeBy: "both", madeByAccount: null });
  assert.deepEqual(madeAfter({ madeBy: "agent", madeByAccount: null }, AGENT), { madeBy: "agent", madeByAccount: null });
});

test("in someone else's space, a member's diagram is the member's, and the owner's is both once a member or a share recipient writes it", async () => {
  const owner = await person();
  const member = await person();
  const guest = await person();
  const joined = await owner.inject({ method: "POST", url: `/api/sharing/spaces/${owner.id}/members`, payload: { personId: member.id, role: "editor" } });
  assert.equal(joined.statusCode, 201, joined.body);

  // The member makes one in the owner's space: the member's, not the owner's.
  const theirs = await create({ inject: (request) => as(member, request, { space: owner.id }) }, "Member's");
  assert.deepEqual(await made(theirs), { madeBy: "person", madeByAccount: member.id });
  assert.equal((await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: theirs } })).userId, owner.id, "in the owner's space");
  await edit((request) => owner.inject(request), theirs, 'node o "Owner" shape rounded');
  assert.equal((await made(theirs)).madeBy, "both", "the owner then wrote it too");

  // The owner's own diagram, written by the member: both.
  const mine = await create(owner, "Owner's");
  await edit((request) => as(member, request, { space: owner.id }), mine, 'node m "Member" shape rounded');
  assert.deepEqual(await made(mine), { madeBy: "both", madeByAccount: null });

  // Another of the owner's, written by someone it is shared with: both.
  const sharedId = await create(owner, "Shared");
  const shared = await owner.inject({ method: "POST", url: "/api/sharing/items", payload: { kind: "diagram", resourceId: sharedId, personId: guest.id, role: "edit" } });
  assert.equal(shared.statusCode, 201, shared.body);
  const share = (shared.json() as { shares: Array<{ id: string }> }).shares[0]!.id;
  await edit((request) => as(guest, request, { share }), sharedId, 'node g "Guest" shape rounded');
  assert.deepEqual(await made(sharedId), { madeBy: "both", madeByAccount: null });
});

test("a restore is a write: the maker's own keeps it theirs, anyone else's makes it both", async () => {
  const mira = await person();
  const ben = await person();
  await mira.inject({ method: "POST", url: `/api/sharing/spaces/${mira.id}/members`, payload: { personId: ben.id, role: "editor" } });
  const id = await create(mira, "Flow");
  await edit((request) => mira.inject(request), id, 'node c "More" shape rounded');
  const restore = (send: (request: InjectOptions) => Promise<{ statusCode: number; body: string }>) => send({ method: "POST", url: `/api/diagrams/${id}/restore`, payload: { version: 1 } });
  const own = await restore((request) => mira.inject(request));
  assert.equal(own.statusCode, 200, own.body);
  assert.deepEqual(await made(id), { madeBy: "person", madeByAccount: mira.id });
  const byMember = await restore((request) => as(ben, request, { space: mira.id }));
  assert.equal(byMember.statusCode, 200, byMember.body);
  assert.deepEqual(await made(id), { madeBy: "both", madeByAccount: null });
});
