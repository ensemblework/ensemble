/**
 * Who made a block diagram's content (`made_by`, diagrams/authorship.ts), so learning how the person draws reads only
 * diagrams they made themselves: a signed-in page or the phone is the person, the assistant or any other key an
 * agent, two writers make "both", a copy keeps its original's, and a diagram made before this was recorded stays
 * unknown.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { diagramTools } = await import("../assistant/tools/diagrams.js");
const { madeByAfter } = await import("./authorship.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const SOURCE = 'node a "Start" shape rectangle\nnode b "End" shape rectangle\nedge a > b';

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES } });
  return user;
}
const madeBy = async (id: string) => (await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id } })).madeBy;
const tool = (name: string) => diagramTools.find((entry) => entry.name === name)!;
type Ctx = Parameters<ReturnType<typeof tool>["run"]>[0];
const ctxOf = (space: string) => ({ prisma: h.prisma, app: h.app, userId: space, actor: "agent", modules: MODULES, settings: {} }) as unknown as Ctx;

test("a diagram is the person's until an agent writes it, and the other way round", async () => {
  const mira = await person();
  const created = await mira.inject({ method: "POST", url: "/api/diagrams", payload: { title: "Flow", source: SOURCE } });
  assert.equal(created.statusCode, 201, created.body);
  const id = (created.json() as { diagram: { id: string; version: number } }).diagram.id;
  assert.equal(await madeBy(id), "person");
  const saved = await mira.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { source: `${SOURCE}\nnode c "More" shape rounded`, version: 1 } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(await madeBy(id), "person", "the person's own edits keep it theirs");
  // A rename changes no content.
  await mira.inject({ method: "PATCH", url: `/api/diagrams/${id}`, payload: { title: "Flow 2", version: 2 } });
  assert.equal(await madeBy(id), "person");

  // The assistant edits it: both made it now, and so does a copy.
  await tool("hub_edit_diagram").run(ctxOf(mira.id), tool("hub_edit_diagram").input.parse({ diagramId: id, ops: [{ op: "rename_node", id: "a", label: "Begin" }] }));
  assert.equal(await madeBy(id), "both");
  const copy = await mira.inject({ method: "POST", url: `/api/diagrams/${id}/duplicate` });
  assert.equal(await madeBy((copy.json() as { diagram: { id: string } }).diagram.id), "both");

  // Made by the assistant, then edited by the person: both.
  const made = await tool("hub_create_diagram").run(ctxOf(mira.id), tool("hub_create_diagram").input.parse({ title: "Agent", text: SOURCE }));
  const agentId = (made.data as { id: string }).id;
  assert.equal(await madeBy(agentId), "agent");
  const row = await h.prisma.blockDiagram.findUniqueOrThrow({ where: { id: agentId } });
  await mira.inject({ method: "PATCH", url: `/api/diagrams/${agentId}`, payload: { source: `${row.source}\nnode z "Mine" shape rounded`, version: row.version } });
  assert.equal(await madeBy(agentId), "both");
});

test("a key is an agent, the phone is the person, and an older diagram stays unknown", async () => {
  const kai = await person();
  const key = await h.asToken(kai, "full");
  const byKey = await key.inject({ method: "POST", url: "/api/diagrams", payload: { title: "Keyed", source: SOURCE } });
  assert.equal(await madeBy((byKey.json() as { diagram: { id: string } }).diagram.id), "agent");
  const phone = await h.asToken(kai, "mobile");
  const byPhone = await phone.inject({ method: "POST", url: "/api/diagrams", payload: { title: "Phone", source: SOURCE } });
  assert.equal(await madeBy((byPhone.json() as { diagram: { id: string } }).diagram.id), "person");

  // Made before authorship was recorded: no edit can tell who made what is there.
  const old = await h.prisma.blockDiagram.create({ data: { userId: kai.id, title: "Old", source: SOURCE } });
  await kai.inject({ method: "PATCH", url: `/api/diagrams/${old.id}`, payload: { source: `${SOURCE}\nnode c "New" shape rounded`, version: 1 } });
  assert.equal(await madeBy(old.id), null);
  assert.equal(madeByAfter(null, "person"), null);
  assert.equal(madeByAfter("person", "person"), "person");
  assert.equal(madeByAfter("agent", "person"), "both");
  assert.equal(madeByAfter(undefined, "agent", true), "agent");
});
