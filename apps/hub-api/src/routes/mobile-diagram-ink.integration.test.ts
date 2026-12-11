/**
 * The Ensemble phone app's diagram screen (ensemblework/ensemble-app; SYSTEM_DESIGN §13 there) signs in with a
 * `mobile` key: it reads a diagram's picture (with its ink, or without it and with each block's box when it draws the
 * ink itself), and opens, writes and reads the diagram's ink as the signed-in page does: the person's own ink, hung
 * on blocks, never marked as an agent's. Another account's key reaches none of it. Through the whole app on PGlite.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { newFreedraw, type StoredElement } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

const SOURCE = 'direction right\nnode a "Plan" shape rounded\nnode b "Ship" shape rounded\ntext note "Later"\nedge a > b\n';

/** A pen note in block `a` (node-anchored, in the block's own box) and a free stroke beside it. */
const onBlock = newFreedraw({ id: "phone-note", x: 10, y: 12, index: "a0", points: [[0, 0], [20, 6]], pressures: [0.4, 0.6], customData: { ensemble: { anchor: { kind: "node", id: "a", w: 120, h: 46 } } } });
const free = newFreedraw({ id: "phone-free", x: 400, y: 200, index: "a1", points: [[0, 0], [30, 0]], pressures: [0.5, 0.5] });

test("a mobile key reads a diagram's picture, with its ink or without it and with the blocks' boxes, and writes and reads its ink as the person", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const made = await mira.inject({ method: "POST", url: "/api/diagrams", payload: { title: "Launch", source: SOURCE } });
  assert.equal(made.statusCode, 201, made.body);
  const id = (made.json() as { diagram: { id: string } }).diagram.id;

  // The picture, as a card shows it.
  const plain = await phone.inject({ method: "GET", url: `/api/diagrams/${id}/svg?theme=light&title=0` });
  assert.equal(plain.statusCode, 200, plain.body);
  assert.match(plain.headers["content-type"] as string, /image\/svg\+xml/);
  assert.doesNotMatch(plain.body, /data-block=/, "boxes only when asked");
  // For the pen: each block and text box named, with its box.
  const boxed = await phone.inject({ method: "GET", url: `/api/diagrams/${id}/svg?ink=0&boxes=1&title=0` });
  assert.equal(boxed.statusCode, 200, boxed.body);
  const boxes = Object.fromEntries([...boxed.body.matchAll(/data-block="([^"]+)" data-box="([^"]+)"/g)].map((match) => [match[1], match[2]!.split(" ").map(Number)]));
  assert.deepEqual(Object.keys(boxes).sort(), ["a", "b", "note"]);
  assert.ok(boxes.a!.every(Number.isFinite) && boxes.a![2]! > 0 && boxes.a![3]! > 0, JSON.stringify(boxes.a));
  assert.ok(boxes.b![0]! > boxes.a![0]!, "laid out left to right, as the text says");

  // The diagram's ink, as the page's: opened, written with the phone's pen, read back whole.
  const base = `/api/drawings/diagram/${id}`;
  const first = await phone.inject({ method: "GET", url: base });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal((first.json() as { document: unknown }).document, null, "no ink yet");
  const opened = await phone.inject({ method: "POST", url: base, payload: {} });
  assert.ok(opened.statusCode === 200 || opened.statusCode === 201, opened.body);
  const pageId = (opened.json() as { document: { pages: Array<{ id: string }> } }).document.pages[0]!.id;
  const wrote = await phone.inject({ method: "POST", url: `${base}/pages/${pageId}/elements`, payload: { clientId: "phone", elements: [onBlock, free], lastInput: "pen" } });
  assert.equal(wrote.statusCode, 200, wrote.body);
  assert.deepEqual((wrote.json() as { accepted: string[] }).accepted.sort(), ["phone-free", "phone-note"]);
  const read = (await phone.inject({ method: "GET", url: `${base}/pages/${pageId}` })).json() as { elements: StoredElement[] };
  assert.deepEqual(read.elements.map((element) => element.id).sort(), ["phone-free", "phone-note"]);
  for (const element of read.elements) assert.equal("customData" in element ? element.customData?.ensemble?.by : undefined, undefined, "the phone is the person: its ink is theirs");
  const rows = await h.prisma.drawingElement.findMany({ where: { userId: mira.id }, select: { createdBy: true } });
  assert.ok(rows.length === 2 && rows.every((row) => row.createdBy === mira.id));

  // The picture with ink now draws it; without ink it is as before.
  const inked = await phone.inject({ method: "GET", url: `/api/diagrams/${id}/svg?title=0` });
  assert.notEqual(inked.body, plain.body, "the ink is drawn on the picture");
  const bare = await phone.inject({ method: "GET", url: `/api/diagrams/${id}/svg?ink=0&boxes=1&title=0` });
  assert.equal(bare.body, boxed.body, "ink=0 leaves it out");

  // Another account's phone reaches none of it.
  const other = await h.asToken(await person(), "mobile");
  assert.equal((await other.inject({ method: "GET", url: `/api/diagrams/${id}/svg` })).statusCode, 404);
  assert.equal((await other.inject({ method: "GET", url: base })).statusCode, 404);
  const forged = await other.inject({ method: "POST", url: `${base}/pages/${pageId}/elements`, payload: { clientId: "x", elements: [free] } });
  assert.ok(forged.statusCode === 404 || forged.statusCode === 403, forged.body);
});
