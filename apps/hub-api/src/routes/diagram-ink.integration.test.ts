/**
 * Ink on diagrams (build decision D3) through the whole app on in-memory PGlite: the diagram's SVG draws its
 * ink over the blocks, refreshed when only the ink changed, and a public link reads the ink but never writes it.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { newFreedraw, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

const stroke = (id: string, index: string, changes: Partial<ReturnType<typeof newFreedraw>> = {}) =>
  newFreedraw({ id, version: 1, versionNonce: 7, index, x: 0, y: 0, points: [[0, 0], [20, 8], [40, 2]], pressures: [0.3, 0.5, 0.4], strokeColor: "#1971c2", ...changes });

/** Ink drawn on block `node` (drawn when it was 160 × 64), 10 units in from its corner. */
const onNode = (id: string, node: string, index: string) =>
  stroke(id, index, { x: 10, y: 10, customData: { ensemble: { anchor: { kind: "node", id: node, w: 160, h: 64 }, at: { x: 50, y: 58 } } } });

async function diagramWithInk(user: HttpUser) {
  const source = `node a "Alpha"\nnode b "Beta"\nedge a > b\n\nlayout\n  a 40 48 160 64\n  b 300 48 160 64\n`;
  const diagram = (await user.inject({ method: "POST", url: "/api/diagrams", payload: { source } })).json().diagram as { id: string; version: number };
  const opened = await user.inject({ method: "POST", url: `/api/drawings/diagram/${diagram.id}`, payload: {} });
  assert.ok(opened.statusCode === 200 || opened.statusCode === 201, opened.body);
  const pageId = opened.json().document.pages[0].id as string;
  const url = `/api/drawings/diagram/${diagram.id}/pages/${pageId}`;
  const write = async (elements: StoredElement[]) => {
    const response = await user.inject({ method: "POST", url: `${url}/elements`, payload: { clientId: "tab-a", elements } });
    assert.equal(response.statusCode, 200, response.body);
  };
  return { diagram, url, write };
}

const inkPaths = (svg: string) => (/<g>((?:<path [^>]*\/>)*)<\/g><\/svg>/.exec(svg)?.[1] ?? "").match(/<path [^>]*\/>/g) ?? [];

test("the diagram's SVG draws its ink over the blocks, on its block's box, and again when only the ink changed", async () => {
  const mira = await person();
  const { diagram, write } = await diagramWithInk(mira);
  await write([onNode("on-a", "a", "a0"), stroke("free", "a1", { x: 600, y: 300 }), onNode("on-gone", "zz", "a2")]);

  const first = await mira.inject({ method: "GET", url: `/api/diagrams/${diagram.id}/svg` });
  assert.equal(first.statusCode, 200);
  const paths = inkPaths(first.body);
  assert.equal(paths.length, 2, "ink on a block that is not in the diagram is left out, as the editor hides it");
  assert.ok(paths.some((path) => path.includes('transform="translate(50 58)"')), "ink on block a sits on a's box");
  assert.ok(paths.some((path) => path.includes('transform="translate(600 300)"')), "free ink stays where it was drawn");
  assert.ok(first.body.lastIndexOf("<path") > first.body.lastIndexOf(">Beta<"), "ink is drawn over the blocks");
  const box = /viewBox="([^"]+)"/.exec(first.body)![1]!.split(" ").map(Number);
  assert.ok(box[0]! + box[2]! > 640, "the picture widens to take in ink beyond the blocks");

  const untitled = await mira.inject({ method: "GET", url: `/api/diagrams/${diagram.id}/svg?title=0` });
  assert.equal(inkPaths(untitled.body).length, 2, "the card's picture (no title) has the ink too");

  // Ink writes leave the diagram's version alone: the picture still changes.
  await write([stroke("later", "a3", { x: 100, y: 200 })]);
  const second = await mira.inject({ method: "GET", url: `/api/diagrams/${diagram.id}/svg` });
  assert.equal(inkPaths(second.body).length, 3);

  // Moving the block moves its ink; resizing it scales it.
  const moved = await mira.inject({
    method: "PATCH",
    url: `/api/diagrams/${diagram.id}`,
    payload: { source: `node a "Alpha"\nnode b "Beta"\nedge a > b\n\nlayout\n  a 100 400 320 64\n  b 300 48 160 64\n`, version: diagram.version },
  });
  assert.equal(moved.statusCode, 200, moved.body);
  const third = await mira.inject({ method: "GET", url: `/api/diagrams/${diagram.id}/svg?theme=dark` });
  assert.ok(inkPaths(third.body).some((path) => path.includes('transform="translate(120 410) scale(2 1)"')), "the ink follows block a and stretches with it");
  assert.ok(inkPaths(third.body).every((path) => !path.includes('fill="#1971c2"')), "pens take the dark theme's colour");
});

test("a public link to a diagram reads its ink and cannot write it", async () => {
  const mira = await person();
  const { diagram, url, write } = await diagramWithInk(mira);
  await write([onNode("on-a", "a", "a0")]);
  const made = await mira.inject({ method: "POST", url: "/api/links", payload: { kind: "diagram", resourceId: diagram.id, role: "edit" } });
  assert.equal(made.statusCode, 201, made.body);
  const token = made.json().link.token as string;
  const anon = (request: InjectOptions) => h.app.inject({ ...request, headers: { "x-ensemble-link": token, "x-ensemble-visitor": "visitor-diagram-ink" } });

  const document = await anon({ method: "GET", url: `/api/drawings/diagram/${diagram.id}` });
  assert.equal(document.statusCode, 200, document.body);
  const page = await anon({ method: "GET", url });
  assert.equal(page.statusCode, 200, page.body);
  assert.deepEqual((page.json().elements as StoredElement[]).map((element) => element.id), ["on-a"]);
  assert.equal((await anon({ method: "GET", url: `${url}/elements?since=0` })).statusCode, 200);
  assert.ok(inkPaths((await anon({ method: "GET", url: `/api/diagrams/${diagram.id}/svg` })).body).length === 1, "the link's picture has the ink");

  const writeAttempt = await anon({ method: "POST", url: `${url}/elements`, payload: { clientId: "visitor", elements: [stroke("visitor", "a1")] } });
  assert.equal(writeAttempt.statusCode, 403, "a visitor without an account never writes ink, even on an edit link");
  assert.equal((await anon({ method: "POST", url: `/api/drawings/diagram/${diagram.id}`, payload: {} })).statusCode, 403);
  const other = await diagramWithInk(mira);
  await other.write([stroke("theirs", "a0")]);
  assert.equal((await anon({ method: "GET", url: `/api/drawings/diagram/${other.diagram.id}` })).statusCode, 403, "the link opens only its own diagram's ink");
  const otherPage = other.url.split("/pages/")[1]!;
  const crossed = await anon({ method: "GET", url: `/api/drawings/diagram/${diagram.id}/pages/${otherPage}` });
  assert.equal(crossed.statusCode, 404, "another diagram's page under the linked id is not found");
});
