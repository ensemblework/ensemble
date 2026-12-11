/**
 * The Ensemble phone app's Settings › Handwriting (ensemblework/ensemble-app; SYSTEM_DESIGN §13 there): the person
 * teaches their hand with the Pencil, so the phone's `mobile` key is the person for it. It switches the consent on
 * and off, reads, saves and deletes the style profile, and asks for a learning pass; any other key gets 403 on all of
 * it. Through the whole app on in-memory PGlite.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { defaultStyleProfile, normaliseGlyph, type StyleProfile } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close());

const URL = "/api/drawings/style";

async function person(): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({ where: { id: user.id }, data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
  return user;
}

/** An o and an l, as Teach my handwriting makes them from a box's strokes and guide lines. */
function taught(): StyleProfile {
  const guide = { baseline: 70, xHeight: 40 };
  const ring = Array.from({ length: 24 }, (_, i) => [50 + 14 * Math.cos((i / 23) * Math.PI * 2), 55 + 15 * Math.sin((i / 23) * Math.PI * 2)] as [number, number]);
  const o = normaliseGlyph([{ points: ring, pressures: ring.map(() => 0.5) }], guide)!;
  const l = normaliseGlyph([{ points: [[40, 10], [41, 70]], pressures: [] }], guide)!;
  return { ...defaultStyleProfile(), glyphs: { o, l } };
}

test("the phone switches the consent, teaches, learns and deletes the person's handwriting; another key cannot", async () => {
  const mira = await person();
  const phone = await h.asToken(mira, "mobile");
  const key = await h.asToken(mira, "full");

  // Consent: the phone's, never another key's.
  assert.equal((await key.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } })).statusCode, 403);
  const on = await phone.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: true } });
  assert.equal(on.statusCode, 200, on.body);
  assert.equal((on.json() as { user: { handwritingAi: boolean } }).user.handwritingAi, true);
  assert.equal((await phone.inject({ method: "GET", url: "/api/auth/me" })).json().user.handwritingAi, true, "and reads it back");

  // The profile: read, saved with the version it replaces, learned from, deleted.
  assert.equal((await key.inject({ method: "GET", url: URL })).statusCode, 403);
  const empty = await phone.inject({ method: "GET", url: URL });
  assert.equal(empty.statusCode, 200, empty.body);
  assert.equal((empty.json() as { version: number }).version, 0);
  const saved = await phone.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal((saved.json() as { glyphCount: number }).glyphCount, 2);
  assert.equal((await key.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 1 } })).statusCode, 403);
  const learn = await phone.inject({ method: "POST", url: `${URL}/learn` });
  assert.ok(learn.statusCode === 202 || learn.statusCode === 200, learn.body);
  assert.equal((await key.inject({ method: "POST", url: `${URL}/learn` })).statusCode, 403);
  assert.equal((await key.inject({ method: "DELETE", url: URL })).statusCode, 403);
  const deleted = await phone.inject({ method: "DELETE", url: URL });
  assert.ok(deleted.statusCode < 300, deleted.body);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0);

  // Off from the phone forgets it all, as from the page.
  await phone.inject({ method: "PUT", url: URL, payload: { profile: taught(), version: 0 } });
  const off = await phone.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: false } });
  assert.equal(off.statusCode, 200, off.body);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: mira.id } }), 0, "turning it off deletes the taught hand");
  assert.equal((await h.prisma.user.findUniqueOrThrow({ where: { id: mira.id } })).handwritingAiAt, null);
});
