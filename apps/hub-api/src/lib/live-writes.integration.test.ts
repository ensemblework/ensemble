import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { createHttpHarness } from "../test/http.js";

const harness = await createHttpHarness();
after(() => harness.close());
const { sseHub } = await import("./sse.js");
const { CHANGED_EVENT, resetLiveWrites, setLiveTiming } = await import("./live-writes.js");
const person = await harness.asUser();
const db = harness.prisma;

setLiveTiming({ gatherMs: 30, spacingMs: 200 });
beforeEach(() => resetLiveWrites());

function framesOn(channel: string) {
  const seen: Array<{ event: string; data: unknown }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === channel) seen.push({ event: frame.event, data: frame.data });
  });
  return { seen, changed: () => seen.filter((frame) => frame.event === CHANGED_EVENT).map((frame) => frame.data as { models: string[]; ids?: string[] }), stop };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a write nobody announced tells the space's screens which model and row changed", async () => {
  const frames = framesOn(person.id);
  const task = await db.task.create({ data: { userId: person.id, title: "Written by a background job" } });
  await wait(80);
  frames.stop();
  const changed = frames.changed();
  assert.equal(changed.length, 1);
  assert.deepEqual(changed[0]!.models, ["task"]);
  assert.ok(changed[0]!.ids?.includes(task.id));
});

test("writes in a transaction are told after it commits, and never when it rolls back", async () => {
  const frames = framesOn(person.id);
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.task.create({ data: { userId: person.id, title: "Rolled back" } });
    throw new Error("roll back");
  }));
  await wait(80);
  assert.equal(frames.changed().length, 0, "a rolled-back write tells nobody");
  let committed = false;
  const made = await db.$transaction(async (tx) => {
    const row = await tx.task.create({ data: { userId: person.id, title: "Committed" } });
    await wait(60);
    assert.equal(frames.changed().length, 0, "nothing goes out before the commit");
    return row;
  }).then((row) => { committed = true; return row; });
  assert.ok(committed);
  await wait(80);
  frames.stop();
  const changed = frames.changed();
  assert.equal(changed.length, 1);
  assert.ok(changed[0]!.ids?.includes(made.id));
});

test("a writer's own event makes the frame for that model redundant", async () => {
  const frames = framesOn(person.id);
  const task = await db.task.create({ data: { userId: person.id, title: "Announced" } });
  sseHub.publish(person.id, { event: "task", data: { id: task.id } });
  await wait(80);
  frames.stop();
  assert.equal(frames.changed().length, 0);
});

test("an open page hears about its own page even when another page was announced", async () => {
  const frames = framesOn(person.id);
  const [first, second] = await Promise.all([
    db.taskPage.create({ data: { userId: person.id, title: "First", content: {} } }),
    db.taskPage.create({ data: { userId: person.id, title: "Second", content: {} } }),
  ]);
  sseHub.publish(person.id, { event: "page", data: { id: first.id, action: "save" } });
  await wait(80);
  frames.stop();
  const changed = frames.changed();
  assert.equal(changed.length, 1);
  assert.deepEqual(changed[0]!.models, ["taskPage"]);
  assert.ok(changed[0]!.ids?.includes(second.id));
});

test("a burst of writes sends one frame, and a channel gets frames no closer than the spacing", async () => {
  const frames = framesOn(person.id);
  for (let index = 0; index < 5; index += 1) await db.task.create({ data: { userId: person.id, title: `Burst ${index}` } });
  await wait(80);
  assert.equal(frames.changed().length, 1);
  await db.task.create({ data: { userId: person.id, title: "Soon after" } });
  await wait(60);
  assert.equal(frames.changed().length, 1, "held back until the spacing has passed");
  await wait(220);
  frames.stop();
  assert.equal(frames.changed().length, 2);
});

test("writes to models no screen shows send nothing, and reads send nothing", async () => {
  const frames = framesOn(person.id);
  await db.task.findMany({ where: { userId: person.id } });
  await db.metricEvent.create({ data: { userId: person.id, name: "live-writes-test" } as never }).catch(() => undefined);
  await wait(80);
  frames.stop();
  assert.equal(frames.changed().length, 0);
});
