/**
 * Learning the person's handwriting from their notes (docs/stylus-drawing-build.md D6, "The style profile"), through
 * the whole app on in-memory PGlite with a stand-in reader: the scheduled pass gives a day's notice and then learns,
 * Learn now learns at once, nothing runs without consent or new ink or outside the account's own spaces, taught
 * glyphs are never replaced, and Delete or turning the setting off forget what learning kept.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { defaultStyleProfile, newFreedraw, type FreedrawElement, type StoredElement, type StyleProfile } from "@ensemble/drawing";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const { setHandwritingReaderForTests } = await import("./transcribe.js");
const { documentForTarget, findTarget, writeElements } = await import("./store.js");
const { learnHandwritingStyle, learningDue, STYLE_LEARNING, STYLE_LEARNING_STATE } = await import("./style-learning.js");
after(() => h.close());

const MODULES = "diagrams,drawings,skills";
const URL = "/api/drawings/style";
let read = 0;
/** When set, the stand-in reader fails with this, as a model that cannot answer does. */
let failing: string | null = null;
/** Runs while the stand-in reads. */
let during: (() => Promise<void>) | null = null;
setHandwritingReaderForTests(async (pictures) => {
  if (during) await during();
  if (failing) throw new Error(failing);
  read += pictures.length;
  return pictures.map(() => "the");
});
after(() => setHandwritingReaderForTests(null));

async function person({ consent = true } = {}): Promise<HttpUser> {
  const user = await h.asUser();
  await h.prisma.user.update({
    where: { id: user.id },
    data: { onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date(), moduleSet: MODULES, handwritingAiAt: consent ? new Date() : null },
  });
  return user;
}

const p = (text: string, blockId: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { blockId, ...attrs }, content: text ? [{ type: "text", text }] : [] });

/** A page in `space` with a writing space, and `elements` written on it as `account`. */
async function notes(space: string, account: string, elements: StoredElement[]) {
  const page = await h.prisma.taskPage.create({ data: { userId: space, title: "Notes", content: { type: "doc", content: [p("Plan", "b1"), p("", "s1", { space: 4 })] } } });
  const target = (await findTarget(h.prisma, space, "page", page.id, MODULES))!;
  const made = await documentForTarget(h.prisma, { space, account, target });
  await writeElements(h.prisma, { space, account, pageId: made.pages[0]!.id, documentId: made.document.id, targetKind: target.kind, elements, refused: [] });
  return made.pages[0]!.id;
}

let ids = 0;
const stroke = (x: number, y: number, points: Array<[number, number]>, extra: Partial<FreedrawElement> = {}) =>
  newFreedraw({
    id: `s${(ids += 1)}`,
    x,
    y,
    points,
    pressures: points.map((_, i) => 0.3 + 0.4 * Math.sin((Math.PI * i) / Math.max(1, points.length - 1))),
    strokeColor: "#1971c2",
    strokeWidth: 2,
    customData: { ensemble: { anchor: { kind: "block", id: "s1" }, w: 640 } },
    ...extra,
  }) as FreedrawElement;

/** "the" in three strokes on a baseline at `y`: t and h reach 1.75 x-heights (35 units), so the x-height is 20. */
function word(x: number, y: number): FreedrawElement[] {
  return [
    stroke(x, y - 35, [[0, 0], [0, 35]]),
    stroke(x + 12, y - 35, [[0, 0], [0, 35], [0, 15], [6, 10], [12, 15], [12, 35]]),
    stroke(x + 30, y - 10, [[0, 0], [14, 0], [10, -9], [2, -9], [0, 0], [3, 9], [14, 10]]),
  ];
}

/** `count` words of handwriting, far enough apart to be read one by one, and five highlights on typed words. */
function handwriting(count: number): FreedrawElement[] {
  const out: FreedrawElement[] = [];
  for (let i = 0; i < count; i += 1) out.push(...word(20 + (i % 5) * 150, 60 + Math.floor(i / 5) * 200));
  for (let i = 0; i < 5; i += 1) {
    out.push(
      stroke(0, 0, [[0, 0], [60, 1]], {
        strokeColor: "#ffd43b",
        strokeWidth: 9,
        customData: { ensemble: { anchor: { kind: "text", block: "b1", quote: "Plan", start: 0, end: 4, lines: 1, w: 40, h: 20 }, role: "highlighter" } },
      }),
    );
  }
  return out;
}

const DAY = 86_400_000;
type Style = {
  profile: StyleProfile | null;
  version: number;
  learning: { last: { words: string[]; habits: string[]; strokes: number } | null; after: string | null; learned: string[]; attempt: { status: string; why?: string } | null; running: boolean };
};
const getStyle = async (user: HttpUser) => (await user.inject({ method: "GET", url: URL })).json() as Style;

/** Learn now, as the page asks for it: 202 at once, the pass in the background; then its outcome. */
async function learnNow(user: HttpUser): Promise<Style> {
  const response = await user.inject({ method: "POST", url: `${URL}/learn` });
  assert.equal(response.statusCode, 202, response.body);
  for (let i = 0; i < 400; i += 1) {
    const style = await getStyle(user);
    if (!style.learning.running) return style;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("the pass did not finish");
}

const pagesRead = async (account: string) => {
  const row = await h.prisma.preference.findUnique({ where: { userId_key: { userId: account, key: STYLE_LEARNING_STATE } } });
  return Object.keys(((row?.value ?? {}) as { pages?: Record<string, number> }).pages ?? {}).length;
};

test("a scheduled pass gives a day's notice, then learns the pen, the size and a common word", async () => {
  const mira = await person();
  await notes(mira.id, mira.id, handwriting(50));
  const start = new Date();
  const noticed = await learnHandwritingStyle(h.prisma, mira.id, { at: start });
  assert.equal(noticed.status, "noticed");
  const notice = await h.prisma.notification.findFirst({ where: { userId: mira.id, kind: "style_learning" } });
  assert.equal(notice?.title, "Learning your handwriting tomorrow");
  assert.equal(notice?.url, "/settings?tab=handwriting");
  assert.equal((await learnHandwritingStyle(h.prisma, mira.id, { at: new Date(start.getTime() + 3_600_000) })).status, "waiting");
  assert.equal(read, 0, "nothing is read before the pass");

  const learned = await learnHandwritingStyle(h.prisma, mira.id, { at: new Date(start.getTime() + STYLE_LEARNING.noticeHours * 3_600_000) });
  assert.equal(learned.status, "learned");
  assert.ok(read > 0 && read <= 24, `${read} groups read, within one reading's limit`);
  const style = await getStyle(mira);
  const profile = style.profile!;
  assert.equal(profile.pen.color, "#1971c2");
  assert.equal(profile.pen.width, 2);
  assert.equal(profile.highlighter.color, "#ffd43b");
  assert.equal(profile.highlighter.width, 9);
  assert.ok(Math.abs(profile.pen.size - 20) < 1, `x-height ${profile.pen.size}`);
  assert.ok(profile.pen.pressure.max > profile.pen.pressure.min);
  assert.ok(profile.glyphs.the, "a group read as a common word becomes its glyph");
  assert.equal(profile.glyphs.the!.strokes.length, 3);
  assert.deepEqual(style.learning.learned, ["the"]);
  assert.deepEqual(style.learning.last?.words, ["the"]);
  assert.ok(style.learning.last!.habits.includes("pen") && style.learning.last!.habits.includes("size"));
  assert.equal(style.learning.after, null);

  // Nothing new since: no notice, no pass; a week later with new notes, a notice again.
  const before = read;
  assert.equal((await learnHandwritingStyle(h.prisma, mira.id, { at: new Date(start.getTime() + DAY) })).status, "nothing");
  await notes(mira.id, mira.id, handwriting(50));
  assert.equal((await learnHandwritingStyle(h.prisma, mira.id, { at: new Date(start.getTime() + 2 * DAY) })).status, "nothing", "not before a week");
  assert.equal((await learnHandwritingStyle(h.prisma, mira.id, { at: new Date(start.getTime() + 8 * DAY) })).status, "noticed");
  assert.equal(read, before);
});

test("nothing is learned without consent, without enough new ink, or from ink in someone else's space", async () => {
  const off = await person({ consent: false });
  await notes(off.id, off.id, handwriting(60));
  assert.equal((await learnHandwritingStyle(h.prisma, off.id)).status, "off");
  assert.equal((await learnHandwritingStyle(h.prisma, off.id, { now: true })).status, "off");

  const few = await person();
  await notes(few.id, few.id, handwriting(10));
  assert.equal((await learnHandwritingStyle(h.prisma, few.id)).status, "nothing");

  // Ink the person wrote on another account's page is theirs, but reading it would use that account's models.
  const owner = await person();
  const guest = await person();
  await notes(owner.id, guest.id, handwriting(60));
  assert.equal((await learnHandwritingStyle(h.prisma, guest.id)).status, "nothing");
  assert.equal((await learnHandwritingStyle(h.prisma, guest.id, { now: true })).status, "nothing");
  assert.equal(await h.prisma.notification.count({ where: { userId: { in: [off.id, few.id, guest.id] }, kind: "style_learning" } }), 0);
});

test("Learn now learns in the background, and a word the person taught is never replaced, before or after", async () => {
  const ada = await person();
  // A taught "the": one stroke, unlike the three the notes have.
  const taughtThe = { strokes: [{ points: [[0, -1], [1, 0]] as Array<[number, number]>, pressures: [] }], advance: 1 };
  assert.equal((await ada.inject({ method: "PUT", url: URL, payload: { profile: { ...defaultStyleProfile(), glyphs: { the: taughtThe } }, version: 0 } })).statusCode, 200);
  await notes(ada.id, ada.id, handwriting(12));
  const first = await learnNow(ada);
  assert.equal(first.learning.attempt?.status, "learned");
  assert.equal(first.version, 2);
  assert.equal(first.profile!.glyphs.the!.strokes.length, 1, "the taught glyph stays");
  assert.deepEqual(first.learning.learned, []);
  assert.equal(first.profile!.pen.color, "#1971c2", "habits are still learned");
  assert.equal(await h.prisma.notification.count({ where: { userId: ada.id, kind: "style_learning" } }), 0, "Learn now needs no notice");
  assert.equal((await learnNow(ada)).learning.attempt?.status, "nothing", "nothing new since");

  // Learned first, then taught: the taught one stays through the next pass.
  const kai = await person();
  await notes(kai.id, kai.id, handwriting(12));
  const learned = await learnNow(kai);
  assert.deepEqual(learned.learning.learned, ["the"]);
  assert.equal(learned.profile!.glyphs.the!.strokes.length, 3);
  const taught = await kai.inject({ method: "PUT", url: URL, payload: { profile: { ...learned.profile!, glyphs: { ...learned.profile!.glyphs, the: taughtThe } }, version: learned.version } });
  assert.equal(taught.statusCode, 200, taught.body);
  assert.deepEqual((await getStyle(kai)).learning.learned, [], "taught over: no longer learning's own");
  await notes(kai.id, kai.id, handwriting(12));
  const again = await learnNow(kai);
  assert.equal(again.learning.attempt?.status, "learned");
  assert.equal(again.profile!.glyphs.the!.strokes.length, 1, "the taught glyph is never replaced");
  assert.deepEqual(again.learning.learned, []);

  // Only from a signed-in page or the phone, and only with consent.
  const key = await h.asToken(ada, "full");
  assert.equal((await key.inject({ method: "POST", url: `${URL}/learn` })).statusCode, 403);
  const off = await person({ consent: false });
  assert.equal((await off.inject({ method: "POST", url: `${URL}/learn` })).statusCode, 403);
});

test("handwriting that could not be read is read on a later pass: nothing counts as read until it is", async () => {
  const mo = await person();
  await notes(mo.id, mo.id, handwriting(12));
  failing = "the model is offline";
  try {
    const result = await learnHandwritingStyle(h.prisma, mo.id, { now: true });
    assert.equal(result.status, "retry");
    assert.match((result as { why: string }).why, /the model is offline/);
  } finally {
    failing = null;
  }
  const after = await getStyle(mo);
  assert.equal(after.learning.attempt?.status, "retry");
  assert.equal(after.learning.last, null, "no pass is recorded, so the daily pass does not wait a week");
  assert.equal(await pagesRead(mo.id), 0, "the page is not counted as read");
  assert.equal((await learnHandwritingStyle(h.prisma, mo.id, { now: true })).status, "learned", "read once a model answers");
  assert.equal(await pagesRead(mo.id), 1);

  // More groups than one reading takes: the page counts as read only once all of them were.
  const ana = await person();
  await notes(ana.id, ana.id, handwriting(50));
  const before = read;
  assert.equal((await learnHandwritingStyle(h.prisma, ana.id, { now: true })).status, "learned");
  assert.equal(read - before, 24, "one reading's 24 groups");
  assert.equal(await pagesRead(ana.id), 0);
  await learnHandwritingStyle(h.prisma, ana.id, { now: true });
  assert.equal(await pagesRead(ana.id), 0, "48 of 50 read");
  await learnHandwritingStyle(h.prisma, ana.id, { now: true });
  assert.equal(read - before, 50, "every group read once, the rest from the cache");
  assert.equal(await pagesRead(ana.id), 1);
  assert.equal((await learnHandwritingStyle(h.prisma, ana.id, { now: true })).status, "nothing");
});

test("a notice is good for its own pass: one missed for days is given again", async () => {
  const lu = await person();
  await notes(lu.id, lu.id, handwriting(50));
  const start = new Date();
  assert.equal((await learnHandwritingStyle(h.prisma, lu.id, { at: start })).status, "noticed");
  const late = new Date(start.getTime() + 3 * 86_400_000);
  assert.equal((await learnHandwritingStyle(h.prisma, lu.id, { at: late })).status, "noticed", "a fresh notice, not a pass");
  assert.equal(await h.prisma.notification.count({ where: { userId: lu.id, kind: "style_learning" } }), 2);
});

test("Delete keeps what was read but not what was learned; turning the setting off forgets it all", async () => {
  const kai = await person();
  await notes(kai.id, kai.id, handwriting(12));
  assert.equal((await learnNow(kai)).learning.attempt?.status, "learned");
  assert.deepEqual((await getStyle(kai)).learning.learned, ["the"]);

  assert.equal((await kai.inject({ method: "DELETE", url: URL })).statusCode, 204);
  const cleared = await getStyle(kai);
  assert.equal(cleared.profile, null);
  assert.deepEqual(cleared.learning.learned, []);
  assert.equal(cleared.learning.last, null);
  // The old notes stay read: deleted handwriting is not learned again from them.
  assert.equal((await learnNow(kai)).learning.attempt?.status, "nothing");

  await notes(kai.id, kai.id, handwriting(12));
  assert.equal((await learnNow(kai)).learning.attempt?.status, "learned");
  const response = await kai.inject({ method: "PATCH", url: "/api/auth/me", payload: { handwritingAi: false } });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(await h.prisma.preference.count({ where: { userId: kai.id, key: STYLE_LEARNING_STATE } }), 0);
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: kai.id } }), 0);
});

test("turning the setting off while a pass reads leaves nothing behind, whatever the pass came to", async () => {
  const ivy = await person();
  await notes(ivy.id, ivy.id, handwriting(12));
  failing = "the model is offline";
  during = async () => {
    await h.prisma.user.update({ where: { id: ivy.id }, data: { handwritingAiAt: null } });
  };
  try {
    assert.equal((await learnHandwritingStyle(h.prisma, ivy.id, { now: true })).status, "off");
  } finally {
    failing = null;
    during = null;
  }
  assert.equal(await h.prisma.preference.count({ where: { userId: ivy.id, key: STYLE_LEARNING_STATE } }), 0, "no state written once the switch is off");
  assert.equal(await h.prisma.drawingStyleProfile.count({ where: { userId: ivy.id } }), 0);
});

test("only accounts with a pass to give notice of or to run join the daily queue", async () => {
  const on = await person();
  assert.equal(await learningDue(h.prisma, on.id), true, "never learned: due");
  const off = await person({ consent: false });
  assert.equal(await learningDue(h.prisma, off.id), false);
  const noDrawing = await person();
  await h.prisma.user.update({ where: { id: noDrawing.id }, data: { moduleSet: "skills" } });
  assert.equal(await learningDue(h.prisma, noDrawing.id), false);
  await notes(on.id, on.id, handwriting(12));
  assert.equal((await learnHandwritingStyle(h.prisma, on.id, { now: true })).status, "learned");
  assert.equal(await learningDue(h.prisma, on.id), false, "learned this week");
  assert.equal(await learningDue(h.prisma, on.id, new Date(Date.now() + 8 * 86_400_000)), true, "a week later");
});

test("pages where only others wrote are recorded as read, and learned words keep their order", async () => {
  const owner = await person();
  const member = await person();
  await notes(owner.id, member.id, handwriting(12));
  assert.equal((await learnHandwritingStyle(h.prisma, owner.id, { now: true })).status, "nothing");
  assert.equal(await pagesRead(owner.id), 1, "not looked at again");

  // Learned words are kept newest first, in a list (JSONB would reorder an object's keys).
  const row = await h.prisma.preference.findUnique({ where: { userId_key: { userId: owner.id, key: STYLE_LEARNING_STATE } } });
  assert.ok(Array.isArray((row!.value as { learned?: unknown }).learned));
});

test("Delete never writes learning's state back once the switch is off", async () => {
  const zoe = await person();
  await notes(zoe.id, zoe.id, handwriting(12));
  assert.equal((await learnHandwritingStyle(h.prisma, zoe.id, { now: true })).status, "learned");
  // The switch went off and the state was just deleted, as forgetHandwriting does, when Delete runs.
  await h.prisma.user.update({ where: { id: zoe.id }, data: { handwritingAiAt: null } });
  await h.prisma.preference.deleteMany({ where: { userId: zoe.id, key: STYLE_LEARNING_STATE } });
  assert.equal((await zoe.inject({ method: "DELETE", url: URL })).statusCode, 204);
  assert.equal(await h.prisma.preference.count({ where: { userId: zoe.id, key: STYLE_LEARNING_STATE } }), 0);
  // With the switch on, Delete keeps the pages read and drops the rest.
  const ben = await person();
  await notes(ben.id, ben.id, handwriting(12));
  await learnHandwritingStyle(h.prisma, ben.id, { now: true });
  await h.prisma.user.update({ where: { id: ben.id }, data: { handwritingAiAt: null } });
  const before = await h.prisma.preference.findUniqueOrThrow({ where: { userId_key: { userId: ben.id, key: STYLE_LEARNING_STATE } } });
  assert.equal((await ben.inject({ method: "DELETE", url: URL })).statusCode, 204);
  const after = await h.prisma.preference.findUniqueOrThrow({ where: { userId_key: { userId: ben.id, key: STYLE_LEARNING_STATE } } });
  assert.deepEqual(after.value, before.value, "the switch is off: Delete writes nothing to it");
});

test("a stroke a key only recolours or re-widths is still read as the person's hand, but not learned as their pen", async () => {
  const { handwritingStrokes } = await import("./read.js");
  const { readPage } = await import("./store.js");
  const ana = await person();
  const pageId = await notes(ana.id, ana.id, handwriting(10));
  const page = await h.prisma.drawingPage.findUniqueOrThrow({ where: { id: pageId } });
  const before = (await readPage(h.prisma, pageId)).elements.filter((element) => element.type === "freedraw") as FreedrawElement[];
  const pens = before.filter((stroke) => stroke.customData?.ensemble?.role !== "highlighter");
  // A key turns two thirds of the person's pen strokes red and thick: as a key's request writes (byAgent).
  const restyled = pens.slice(0, 20).map((stroke) => ({ ...stroke, strokeColor: "#e03131", strokeWidth: 4, version: stroke.version + 1, versionNonce: stroke.versionNonce + 1 }));
  const written = await writeElements(h.prisma, { space: ana.id, account: ana.id, pageId, documentId: page.documentId, targetKind: "page", elements: restyled, refused: [], byAgent: true });
  assert.equal(written.accepted.length, restyled.length, JSON.stringify(written.refused));
  const after = (await readPage(h.prisma, pageId)).elements.filter((element) => element.type === "freedraw") as FreedrawElement[];
  const marks = after.filter((stroke) => restyled.some((sent) => sent.id === stroke.id)).map((stroke) => stroke.customData?.ensemble);
  assert.ok(marks.every((ensemble) => ensemble?.restyled === "agent" && ensemble.by === undefined), "restyled, not an agent's hand");
  // Read as the person's handwriting still.
  assert.equal(handwritingStrokes(after).filter((stroke) => restyled.some((sent) => sent.id === stroke.id)).length, restyled.length);
  // Learned from: the pen is the person's own blue, not the key's red, and not its width.
  const style = await learnNow(ana);
  assert.equal(style.profile!.pen.color, "#1971c2");
  assert.equal(style.profile!.palette[0], "#1971c2", "nor does red lead the palette");
  assert.notEqual(style.profile!.pen.width, 4);
  // A copy of a restyled stroke is a new stroke of the person's: the mark does not travel, and the copy is not refused.
  const copy = { ...after.find((stroke) => stroke.customData?.ensemble?.restyled === "agent")!, id: "copy-of-restyled", version: 1, versionNonce: 7 };
  const copied = await writeElements(h.prisma, { space: ana.id, account: ana.id, pageId, documentId: page.documentId, targetKind: "page", elements: [copy], refused: [] });
  assert.deepEqual(copied.refused, []);
  const stored = (await readPage(h.prisma, pageId)).elements.find((element) => element.id === "copy-of-restyled") as FreedrawElement;
  assert.equal(stored.customData?.ensemble?.restyled, undefined);
});
