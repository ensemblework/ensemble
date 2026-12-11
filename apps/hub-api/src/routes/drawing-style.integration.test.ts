/**
 * The drawing style profile (routes/drawing-style.ts) through the whole app on in-memory PGlite: saving, replacing
 * and deleting it, the checks on what is saved, two tabs, the drawings module, a member in someone else's space
 * (the profile stays their own), and account export and deletion.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { InjectOptions } from "fastify";
import { defaultStyleProfile, normaliseGlyph, renderInkSpec, type StyleProfile } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { exportAccountData, deleteAccountData } = await import("../lib/account-data.js");
after(() => h.close());

const URL = "/api/drawings/style";
type View = { profile: StyleProfile | null; version: number; glyphCount: number; updatedAt: string | null };

async function person({ consent = true } = {}): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  if (consent) await allowHandwriting(user, true);
  return user;
}

/** "Let Ensemble's AI read and learn my handwriting", as Settings › Account turns it on and off. */
async function allowHandwriting(user: HttpUser, on: boolean) {
  const response = await user.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: on } });
  assert.equal(response.statusCode, 200, response.body);
}

function as(user: HttpUser, request: InjectOptions, space?: string) {
  const cookie = space ? `${user.cookie}; ensemble_space=${space}` : user.cookie;
  return h.app.inject({ ...request, headers: { ...(request.headers as Record<string, string>), cookie } });
}

/** A profile with an "o" and an "l" written in 100-unit boxes, as Teach my handwriting saves them. */
function taught(color = "#1971c2"): StyleProfile {
  const guide = { baseline: 70, xHeight: 40 };
  const ring = Array.from({ length: 24 }, (_, i) => [50 + 14 * Math.cos((i / 23) * Math.PI * 2), 55 + 15 * Math.sin((i / 23) * Math.PI * 2)] as [number, number]);
  const o = normaliseGlyph([{ points: ring, pressures: ring.map(() => 0.5) }], guide)!;
  const l = normaliseGlyph([{ points: [[40, 10], [41, 70]], pressures: [] }], guide)!;
  const profile = defaultStyleProfile();
  return { ...profile, pen: { ...profile.pen, color }, glyphs: { o, l } };
}

test("a person saves, reads, replaces and deletes their handwriting", async () => {
  const mira = await person();
  assert.deepEqual((await mira.inject({ method: "GET", url: URL })).json(), { profile: null, version: 0, glyphCount: 0, updatedAt: null, learning: { last: null, after: null, learned: [], attempt: null, running: false, diagrams: null } });

  const first = await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  assert.equal(first.statusCode, 200, first.body);
  const saved = first.json() as View;
  assert.equal(saved.version, 1);
  assert.equal(saved.glyphCount, 2);
  assert.deepEqual(saved.profile, taught());
  assert.deepEqual((await mira.inject({ method: "GET", url: URL })).json(), { ...saved, learning: { last: null, after: null, learned: [], attempt: null, running: false, diagrams: null } }, "a read adds what learning did");

  // What was saved draws: "lol" in the taught hand.
  const out = renderInkSpec({ items: [{ kind: "write", text: "lol", at: { after: "b1" } }] }, saved.profile!, { seed: 1, change: "c1" });
  assert.equal(out.elements.length, 3);
  assert.equal(out.elements[0]!.strokeColor, "#1971c2");

  const replaced = (await mira.inject({ method: "PUT", url: URL, payload: { profile: taught("#e03131"), version: 1 } })).json() as View;
  assert.equal(replaced.version, 2);
  assert.equal(replaced.profile!.pen.color, "#e03131");

  const removed = await mira.inject({ method: "DELETE", url: URL });
  assert.equal(removed.statusCode, 204);
  assert.equal((await mira.inject({ method: "GET", url: URL })).json().profile, null);
  assert.equal((await mira.inject({ method: "DELETE", url: URL })).statusCode, 204, "deleting nothing is fine");
  const again = (await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } })).json() as View;
  assert.equal(again.version, 1, "a new profile starts over");
});

test("a profile that fails a check is refused with the reason, and nothing is saved", async () => {
  const mira = await person();
  const cases: Array<[unknown, RegExp]> = [
    [{ ...taught(), version: 9 }, /profile.version must be 1/],
    [{ ...taught(), pen: { ...taught().pen, color: "url(#x)" } }, /pen.color must be a colour/],
    [{ ...taught(), glyphs: { o: { strokes: [], advance: 1 } } }, /at least one stroke/],
    [null, /profile must be an object/],
  ];
  for (const [profile, reason] of cases) {
    const response = await mira.inject({ method: "PUT", url: URL, payload: { profile, version: 0 } });
    assert.equal(response.statusCode, 400, response.body);
    assert.match(response.json().error, reason);
  }
  assert.equal((await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: -1 } })).statusCode, 400);
  const huge = { ...taught(), palette: ["#000000"], padding: "x".repeat(600 * 1024) };
  assert.equal((await mira.inject({ method: "PUT", url: URL, payload: { profile: huge, version: 0 } })).statusCode, 413);
  assert.equal((await mira.inject({ method: "PUT", url: URL, payload: { profile: taught() } })).statusCode, 400, "a save names the version it replaces");
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0);
});

test("a save over a newer copy is refused, so two tabs never undo each other", async () => {
  const mira = await person();
  await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  await mira.inject({ method: "PUT", url: URL, payload: { profile: taught("#2f9e44"), version: 1 } });
  const stale = await mira.inject({ method: "PUT", url: URL, payload: { profile: taught("#e03131"), version: 1 } });
  assert.equal(stale.statusCode, 409);
  assert.match(stale.json().error, /saved somewhere else/);
  assert.equal(((await mira.inject({ method: "GET", url: URL })).json() as View).profile!.pen.color, "#2f9e44");
  assert.equal((await mira.inject({ method: "PUT", url: URL, payload: { profile: taught("#e03131"), version: 0 } })).statusCode, 409, "a first save over an existing profile too");
});

test("the profile is personal: in someone else's space a member reads and writes only their own", async () => {
  const mira = await person();
  const vic = await person();
  await mira.inject({ method: "PUT", url: URL, payload: { profile: taught("#e03131"), version: 0 } });
  await as(mira, { method: "POST", url: "/api/sharing/contacts", payload: { personId: vic.id } });
  const added = await as(mira, { method: "POST", url: `/api/sharing/spaces/${mira.id}/members`, payload: { personId: vic.id, role: "viewer" } });
  assert.equal(added.statusCode, 201, added.body);

  // A viewer may save: it is their own account's profile, not the space's content.
  assert.equal(((await as(vic, { method: "GET", url: URL }, mira.id)).json() as View).profile, null, "not the owner's");
  const own = await as(vic, { method: "PUT", url: URL, payload: { profile: taught("#2f9e44"), version: 0 } }, mira.id);
  assert.equal(own.statusCode, 200, own.body);
  assert.equal(((await vic.inject({ method: "GET", url: URL })).json() as View).profile!.pen.color, "#2f9e44", "saved on vic's account");
  assert.equal(((await mira.inject({ method: "GET", url: URL })).json() as View).profile!.pen.color, "#e03131", "mira's is untouched");
  assert.equal((await as(vic, { method: "DELETE", url: URL }, mira.id)).statusCode, 204);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 1);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: vic.id } }), 0);
});

test("the routes are off without the drawings module", async () => {
  const mira = await person();
  await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  await h.prisma.user.update({ where: { id: mira.id }, data: { moduleSet: "diagrams" } });
  await h.prisma.session.updateMany({ where: { userId: mira.id }, data: { modules: "diagrams" } });
  for (const method of ["GET", "PUT", "DELETE"] as const) {
    const response = await mira.inject({ method, url: URL, payload: method === "PUT" ? { profile: taught() } : undefined });
    assert.equal(response.statusCode, 404, `${method} ${response.body}`);
  }
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 1, "nothing is deleted");
});

test("the profile goes with the account's export and deletion", async () => {
  const mira = await person();
  await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  const exported = await exportAccountData(h.prisma, mira.id);
  const rows = exported.tables.drawing_style_profiles as unknown as Array<{ user_id: string; version: number; glyph_count: number; profile: StyleProfile }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.glyph_count, 2);
  assert.deepEqual(Object.keys(rows[0]!.profile.glyphs).sort(), ["l", "o"]);
  await deleteAccountData(h.prisma, mira.id);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0);
});

test("saving needs the handwriting setting, and turning it off deletes the handwriting", async () => {
  const mira = await person({ consent: false });
  const refused = await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  assert.equal(refused.statusCode, 403);
  assert.match(refused.json().error, /Let Ensemble's AI read and learn my handwriting/);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0, "nothing stored");
  // Reading and deleting stay open: there is nothing to read, and Delete always works.
  assert.equal((await mira.inject({ method: "GET", url: URL })).statusCode, 200);
  assert.equal((await mira.inject({ method: "DELETE", url: URL })).statusCode, 204);

  await allowHandwriting(mira, true);
  assert.equal((await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } })).statusCode, 200);
  await allowHandwriting(mira, false);
  assert.equal((await mira.inject({ method: "GET", url: URL })).json().profile, null, "taught glyphs go with the setting");
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0);
});

test("turning the setting off while a save is in flight never leaves handwriting behind", async () => {
  const mira = await person();
  // A full-size profile, so the save's steps take long enough for the switch to go off between them.
  const base = taught();
  const glyphs = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`w${i}`, base.glyphs.o]));
  const profile = { ...base, glyphs };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  for (let round = 0; round < 12; round++) {
    await allowHandwriting(mira, true);
    const save = mira.inject({ method: "PUT", url: URL, payload: { profile, version: 0 } });
    for (let i = 0; i < round; i++) await tick();
    const off = await mira.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: false } });
    const saved = await save;
    assert.equal(off.statusCode, 200, off.body);
    assert.ok(saved.statusCode === 200 || saved.statusCode === 403, `round ${round}: ${saved.statusCode} ${saved.body}`);
    assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0, `round ${round}: the switch is off, so nothing is kept`);
  }
});

test("only a signed-in page or the person's phone reads or changes the handwriting", async () => {
  const mira = await person();
  await mira.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  const key = await h.asToken(mira, "full");
  assert.equal((await key.inject({ method: "GET", url: URL })).statusCode, 403, "a key may not even read it: the hand is read as it is written");
  assert.equal((await key.inject({ method: "PUT", url: URL, payload: { profile: taught("#e03131"), version: 1 } })).statusCode, 403);
  assert.equal((await key.inject({ method: "DELETE", url: URL })).statusCode, 403);
  const phone = await h.asToken(mira, "mobile");
  const fromPhone = await phone.inject({ method: "PUT", url: URL, payload: { profile: taught("#2f9e44"), version: 1 } });
  assert.equal(fromPhone.statusCode, 200, fromPhone.body);
  assert.equal((fromPhone.json() as View).profile!.pen.color, "#2f9e44");
});
