/**
 * The quiet-work alert in the bell: one alert per stretch of quiet work, rewritten in place while the quiet items
 * change, resolved when nothing is quiet. Runs on in-memory PGlite through the HTTP harness.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const harness = await createHttpHarness();
// Loaded after the harness: they hold the database client it sets up.
const { saveSettings } = await import("../lib/settings.js");
const { ensureStaleNotice } = await import("./service.js");
const { runRetention } = await import("../jobs/retention.js");
const { prisma } = harness;
after(() => harness.close());

const DAY = 86_400_000;
// Noon UTC, after the default 09:00 gate.
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n, 12));
const LONG_AGO = new Date(Date.UTC(2026, 9, 1));

async function owner(): Promise<HttpUser> {
  const user = await harness.asUser();
  await saveSettings(prisma, user.id, { timezone: "UTC" });
  return user;
}

async function quietTask(userId: string, title: string): Promise<string> {
  const task = await prisma.task.create({ data: { userId, title, status: "todo", owner: "me", createdBy: "me" } });
  await setTouched(task.id, LONG_AGO);
  return task.id;
}

async function setTouched(taskId: string, at: Date) {
  await prisma.$executeRaw`UPDATE tasks SET updated_at = ${at} WHERE id = ${taskId}`;
}

const alerts = (userId: string) => prisma.notification.findMany({ where: { userId, kind: "stale_nudge" }, orderBy: { createdAt: "asc" } });

async function bell(user: HttpUser) {
  const response = await user.inject({ method: "GET", url: "/api/notifications" });
  assert.equal(response.statusCode, 200);
  return (response.json().notifications as Array<{ id: string; kind: string; title: string }>).filter((row) => row.kind === "stale_nudge");
}

test("the same quiet items keep one alert, read or not", async () => {
  const user = await owner();
  await quietTask(user.id, "Quiet one");
  await quietTask(user.id, "Quiet two");

  assert.deepEqual(await ensureStaleNotice(prisma, user.id, day(0)), { created: true });
  const [first] = await bell(user);
  assert.equal(first?.title, "2 items have gone quiet");

  for (const n of [1, 2, 3]) await ensureStaleNotice(prisma, user.id, day(n));
  assert.equal((await alerts(user.id)).length, 1);
  assert.deepEqual((await bell(user)).map((row) => row.id), [first!.id]);

  await user.inject({ method: "POST", url: `/api/notifications/${first!.id}/read` });
  for (const n of [4, 5]) await ensureStaleNotice(prisma, user.id, day(n));
  assert.equal((await alerts(user.id)).length, 1);
  assert.equal((await bell(user)).length, 0, "a read alert does not come back for the same items");
});

test("other items with the same count update the alert in place and only newly quiet items make it unread", async () => {
  const user = await owner();
  const a = await quietTask(user.id, "A");
  const b = await quietTask(user.id, "B");
  await ensureStaleNotice(prisma, user.id, day(0));
  const [alert] = await alerts(user.id);
  await user.inject({ method: "POST", url: `/api/notifications/${alert!.id}/read` });

  // A is touched, C goes quiet: still two items, but not the same two.
  await setTouched(a, day(1));
  const c = await quietTask(user.id, "C");
  await ensureStaleNotice(prisma, user.id, day(1));
  let rows = await alerts(user.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.id, alert!.id);
  assert.equal(rows[0]!.title, "2 items have gone quiet");
  assert.equal(rows[0]!.readAt, null, "a newly quiet item brings the alert back");
  assert.equal(rows[0]!.subject, `quiet:${[b, c].sort().join(",")}`);
  assert.equal(rows[0]!.createdAt.getTime(), day(1).getTime());

  // Only fewer items: the text follows, the read state stays.
  await user.inject({ method: "POST", url: `/api/notifications/${alert!.id}/read` });
  await setTouched(c, day(2));
  await ensureStaleNotice(prisma, user.id, day(2));
  rows = await alerts(user.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.title, "1 item has gone quiet");
  assert.notEqual(rows[0]!.readAt, null);

  // Unread alert, items drop out: stays unread, no new row.
  const d = await quietTask(user.id, "D");
  await ensureStaleNotice(prisma, user.id, day(3));
  await setTouched(d, day(4));
  await ensureStaleNotice(prisma, user.id, day(4));
  rows = await alerts(user.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.readAt, null);
});

test("nothing quiet resolves the alert; a later stretch is a new alert", async () => {
  const user = await owner();
  const a = await quietTask(user.id, "A");
  await ensureStaleNotice(prisma, user.id, day(0));
  await setTouched(a, day(1));
  await ensureStaleNotice(prisma, user.id, day(1));
  let rows = await alerts(user.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.subject, "quiet-resolved");
  assert.notEqual(rows[0]!.readAt, null);
  assert.equal((await bell(user)).length, 0);

  // The same task goes quiet again later: a new alert, the old one stays resolved.
  await setTouched(a, LONG_AGO);
  assert.deepEqual(await ensureStaleNotice(prisma, user.id, day(2)), { created: true });
  rows = await alerts(user.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.subject, "quiet-resolved");
  assert.equal(rows[1]!.subject, `quiet:${a}`);
  assert.equal((await bell(user)).length, 1);
});

test("daily duplicates from before are tidied to the newest, without a new alert", async () => {
  const user = await owner();
  await quietTask(user.id, "Quiet");
  for (const n of [0, 1, 2, 3]) {
    await prisma.notification.create({ data: { userId: user.id, kind: "stale_nudge", channel: "hub", title: "24 items have gone quiet", url: "/today#still-relevant", createdAt: day(n) } });
  }
  await ensureStaleNotice(prisma, user.id, day(3));
  const rows = await alerts(user.id);
  assert.equal(rows.length, 4, "nothing is deleted or added");
  const unread = rows.filter((row) => !row.readAt);
  assert.equal(unread.length, 1);
  assert.equal(unread[0]!.createdAt.getTime(), day(3).getTime());
  assert.equal(unread[0]!.title, "1 item has gone quiet");
  assert.equal(rows.filter((row) => row.subject === "quiet-resolved").length, 3);
  assert.equal((await bell(user)).length, 1);

  // A long-read old alert is not picked up again: the next stretch is new.
  const later = await owner();
  await quietTask(later.id, "Quiet");
  await prisma.notification.create({ data: { userId: later.id, kind: "stale_nudge", channel: "hub", title: "3 items have gone quiet", createdAt: day(0), readAt: day(0) } });
  assert.deepEqual(await ensureStaleNotice(prisma, later.id, new Date(day(0).getTime() + 5 * DAY)), { created: true });
  assert.equal((await alerts(later.id)).filter((row) => !row.readAt).length, 1);
});

test("no alert before the morning gate or when quiet nudges are off", async () => {
  const user = await owner();
  await quietTask(user.id, "Quiet");
  assert.deepEqual(await ensureStaleNotice(prisma, user.id, new Date(Date.UTC(2026, 11, 1, 7))), { created: false });
  await saveSettings(prisma, user.id, { staleNudge: { enabled: false, untouchedDays: 14 } });
  assert.deepEqual(await ensureStaleNotice(prisma, user.id, day(0)), { created: false });
  assert.equal((await alerts(user.id)).length, 0);
});

test("nothing quiet also retires older duplicates still in the bell", async () => {
  const user = await owner();
  for (const n of [0, 1]) {
    await prisma.notification.create({ data: { userId: user.id, kind: "stale_nudge", channel: "hub", title: "24 items have gone quiet", createdAt: day(n) } });
  }
  await ensureStaleNotice(prisma, user.id, day(2));
  const rows = await alerts(user.id);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.readAt && row.subject === "quiet-resolved"));
  assert.equal((await bell(user)).length, 0);
});

test("retention keeps an unresolved quiet-work alert however old, and clears resolved ones", async () => {
  const user = await owner();
  await quietTask(user.id, "Quiet");
  await ensureStaleNotice(prisma, user.id, day(0));
  await prisma.notification.create({ data: { userId: user.id, kind: "stale_nudge", channel: "hub", title: "Old", subject: "quiet-resolved", createdAt: day(0), readAt: day(0) } });
  await prisma.notification.create({ data: { userId: user.id, kind: "stale_nudge", channel: "hub", title: "Older", createdAt: day(0), readAt: day(0) } });
  await prisma.notification.create({ data: { userId: user.id, kind: "routine", channel: "hub", title: "Brief", createdAt: day(0) } });
  const later = new Date(day(0).getTime() + 60 * DAY);
  await runRetention(harness.app, user.id, { deletedDays: 30, completedDays: 30, now: later, cleanSessions: false });
  const left = await prisma.notification.findMany({ where: { userId: user.id } });
  assert.deepEqual(left.map((row) => row.subject?.slice(0, 6)), ["quiet:"]);
  await ensureStaleNotice(prisma, user.id, later);
  assert.equal((await alerts(user.id)).length, 1, "the same quiet work makes no new alert");
});

test("switching quiet nudges off resolves the open alert, so retention can clear it", async () => {
  const user = await owner();
  await quietTask(user.id, "Quiet");
  await ensureStaleNotice(prisma, user.id, day(0));
  assert.equal((await bell(user)).length, 1);
  await saveSettings(prisma, user.id, { staleNudge: { enabled: false, untouchedDays: 14 } });
  // Any time of day: the morning gate is only for new alerts.
  await ensureStaleNotice(prisma, user.id, new Date(Date.UTC(2026, 11, 2, 3)));
  const rows = await alerts(user.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.subject, "quiet-resolved");
  assert.notEqual(rows[0]!.readAt, null);
  assert.equal((await bell(user)).length, 0);
  await runRetention(harness.app, user.id, { deletedDays: 30, completedDays: 30, now: new Date(day(0).getTime() + 60 * DAY), cleanSessions: false });
  assert.equal((await alerts(user.id)).length, 0);
});
