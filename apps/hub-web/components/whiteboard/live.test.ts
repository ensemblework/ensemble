import assert from "node:assert/strict";
import test from "node:test";
import { newFreedraw, type StoredElement } from "@ensemble/drawing";
import { BoardLive, LIVE_MS, LIVE_STROKE_POINTS_MAX, POINTER_MS, STROKE_DONE_MS, STROKE_IDLE_MS, fullBoardLine, type LiveApi, type LivePerson, type WatchAnswer } from "./live.js";

/** Timers run by hand: `advance(ms)` fires everything due, in order. */
function clock() {
  let now = 1_000;
  let seq = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    timers: {
      set: (run: () => void, ms: number) => {
        const id = ++seq;
        due.set(id, { at: now + ms, run });
        return id;
      },
      clear: (handle: unknown) => void due.delete(handle as number),
    },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]);
        now = next[1].at;
        next[1].run();
        await Promise.resolve();
      }
      now = end;
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

const person = (accountId: string, editing = true, waiting = false): LivePerson => ({ accountId, name: accountId.toUpperCase(), initials: accountId[0]!.toUpperCase(), color: "#7048E8", editing, waiting });

function fakeApi(answer: Partial<WatchAnswer> = {}) {
  const calls = { watch: [] as unknown[], pointer: [] as unknown[], live: [] as Array<{ stroke: { id: string; from: number; points: unknown[]; done: boolean }; pointer?: unknown }> };
  const api: LiveApi = {
    watch: async (body) => {
      calls.watch.push(body);
      return { editing: true, limit: 5, screens: 2, renewMs: 15_000, expiresMs: 45_000, people: [person("me"), person("eda")], ...answer };
    },
    pointer: async (body) => void calls.pointer.push(body),
    live: async (body) => void calls.live.push(body as never),
  };
  return { api, calls };
}

const stroke = (points: Array<[number, number]>) => newFreedraw({ id: "s1", version: 1, versionNonce: 1, index: "a0", x: 10, y: 20, points, pressures: points.map(() => 0.5) });

test("a board is watched at once and every 15 seconds, and left when closed", async () => {
  const time = clock();
  const { api, calls } = fakeApi();
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  assert.deepEqual(calls.watch, [{ client: "c1", open: true, edit: true }]);
  assert.equal(live.getState().joined, true);
  assert.equal(live.getState().editing, true);
  await time.advance(15_000);
  assert.equal(calls.watch.length, 2);
  live.stop({ keepalive: true });
  assert.deepEqual(calls.watch.at(-1), { client: "c1", open: false, edit: false });
  await time.advance(60_000);
  assert.equal(calls.watch.length, 3, "nothing more after it is closed");
});

test("pointers go out at most every 80 ms with the latest position; a stroke in progress carries the pen instead", async () => {
  const time = clock();
  const { api, calls } = fakeApi();
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  for (let x = 0; x < 5; x += 1) live.pointer({ x, y: 0, tool: "pointer", down: false });
  await time.advance(POINTER_MS);
  assert.deepEqual(calls.pointer, [{ client: "c1", pointer: { x: 4, y: 0, tool: "pointer", down: false } }]);

  live.drawing(stroke([[0, 0], [1, 1]]));
  live.pointer({ x: 99, y: 99, tool: "pointer", down: true });
  await time.advance(LIVE_MS);
  assert.equal(calls.pointer.length, 1, "no separate pointer while drawing");
  assert.deepEqual(calls.live[0]?.stroke.points, [[0, 0], [1, 1]]);
  assert.deepEqual(calls.live[0]?.pointer, { x: 11, y: 21 }, "the pen's position, in scene coordinates");
  live.drawing(stroke([[0, 0], [1, 1], [2, 3], [4, 4]]));
  await time.advance(LIVE_MS);
  assert.deepEqual([calls.live[1]?.stroke.from, calls.live[1]?.stroke.points], [2, [[2, 3], [4, 4]]], "only the points since the last frame");
  live.drawing(null);
  await time.advance(LIVE_MS);
  assert.deepEqual([calls.live.at(-1)?.stroke.done, calls.live.at(-1)?.stroke.points.length], [true, 0], "the pen lifted");
  assert.equal(calls.live.length, 3);
});

test("a person without a place sends nothing and draws nothing", async () => {
  const time = clock();
  const { api, calls } = fakeApi({ editing: false, people: [person("a"), person("b"), person("c"), person("d"), person("e"), person("me", false, true)] });
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  assert.equal(live.getState().editing, false);
  live.pointer({ x: 1, y: 1, tool: "pointer", down: false });
  live.drawing(stroke([[0, 0], [1, 1]]));
  await time.advance(1_000);
  assert.deepEqual([calls.pointer.length, calls.live.length], [0, 0]);
  // A place frees: the board's notice says so, and this screen may draw.
  live.frame("drawing.watchers", { kind: "whiteboard", id: "b1", limit: 5, people: [person("a"), person("b"), person("c"), person("d"), person("me")] });
  assert.equal(live.getState().editing, true);
  assert.match(fullBoardLine([person("a"), person("b"), person("c"), person("x", false)], 5), /^5 people are drawing on this whiteboard: A, B and C\. You can watch/);
});

test("other people's strokes build up frame by frame, leave when their element arrives, and go if the sender goes quiet", async () => {
  const time = clock();
  const { api } = fakeApi();
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  const frame = (from: number, points: Array<[number, number]>, done = false, client = "eda-1") =>
    live.frame("drawing.live", { kind: "whiteboard", id: "b1", accountId: "eda", client, stroke: { id: "e1", from, x: 5, y: 6, points, pressures: points.map(() => 0.4), simulatePressure: false, strokeColor: "#e03131", strokeWidth: 2, opacity: 100, done }, pointer: { x: 9, y: 9 } });
  frame(0, [[0, 0], [1, 1]]);
  frame(2, [[2, 2]]);
  const [built] = live.getState().strokes;
  assert.deepEqual(built?.element.points, [[0, 0], [1, 1], [2, 2]]);
  assert.deepEqual(built?.element.pressures, [0.4, 0.4, 0.4]);
  assert.deepEqual(live.getState().pointers.get("eda:eda-1"), { accountId: "eda", x: 9, y: 9, tool: "pointer", down: true, at: time.now() });
  live.frame("drawing.live", { kind: "whiteboard", id: "other-board", accountId: "eda", client: "eda-1", stroke: { id: "zz" } });
  live.frame("drawing.live", { kind: "whiteboard", id: "b1", accountId: "me", client: "c1", stroke: { id: "mine" } });
  assert.equal(live.getState().strokes.length, 1, "other boards' frames and this screen's own are ignored");
  live.arrived([{ id: "unrelated" } as StoredElement]);
  assert.equal(live.getState().strokes.length, 1);
  live.arrived([{ id: "e1" } as StoredElement]);
  assert.equal(live.getState().strokes.length, 0, "the finished element replaces the stroke in progress");

  frame(0, [[0, 0]]);
  await time.advance(STROKE_IDLE_MS + 1_000);
  assert.equal(live.getState().strokes.length, 0, "a sender gone quiet leaves no stroke behind");
  frame(0, [[0, 0]], true);
  await time.advance(STROKE_IDLE_MS + 500);
  assert.equal(live.getState().strokes.length, 1, "a finished stroke waits a little longer for its element");
  await time.advance(STROKE_DONE_MS);
  assert.equal(live.getState().strokes.length, 0);
});

test("people who leave take their pointer and strokes with them; a refused frame asks for a place again", async () => {
  const time = clock();
  const { api, calls } = fakeApi();
  let refuse = false;
  const refusing: LiveApi = {
    ...api,
    pointer: async (body) => {
      if (refuse) throw Object.assign(new Error("full"), { status: 409 });
      return api.pointer(body);
    },
  };
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api: refusing, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  live.frame("drawing.pointer", { kind: "whiteboard", id: "b1", accountId: "eda", client: "e", x: 1, y: 2, tool: "pointer", down: false });
  assert.equal(live.getState().pointers.size, 1);
  live.frame("drawing.watchers", { kind: "whiteboard", id: "b1", limit: 5, people: [person("me")] });
  assert.equal(live.getState().pointers.size, 0);
  refuse = true;
  live.pointer({ x: 1, y: 1, tool: "pointer", down: false });
  await time.advance(POINTER_MS);
  assert.equal(calls.watch.length, 2, "a 409 renews the watch at once");
});

test("closing one view of a board does not close it under another view on the same screen", async () => {
  const time = clock();
  const { api, calls } = fakeApi();
  const first = new BoardLive({ boardId: "b9", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  const second = new BoardLive({ boardId: "b9", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await first.start();
  await second.start();
  first.stop();
  assert.ok(!calls.watch.some((body) => (body as { open: boolean }).open === false), "the other view still has it open");
  second.stop();
  assert.deepEqual(calls.watch.at(-1), { client: "c1", open: false, edit: false });
});

test("alone on the board nothing goes out; someone arriving mid-stroke gets the whole stroke", async () => {
  const time = clock();
  const { api, calls } = fakeApi({ screens: 1, people: [person("me")] });
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  live.pointer({ x: 1, y: 1, tool: "pointer", down: false });
  live.drawing(stroke([[0, 0], [1, 1]]));
  await time.advance(LIVE_MS * 3);
  assert.deepEqual([calls.pointer.length, calls.live.length], [0, 0], "no request while nobody else is here");
  // Another screen opens the board (the watchers frame says how many screens there are).
  live.frame("drawing.watchers", { kind: "whiteboard", id: "b1", limit: 5, screens: 2, people: [person("me"), person("eda")] });
  live.drawing(stroke([[0, 0], [1, 1], [2, 2]]));
  await time.advance(LIVE_MS);
  assert.deepEqual([calls.live[0]?.stroke.from, calls.live[0]?.stroke.points.length], [0, 3], "from the first point");
});

test("frames that do not follow on are dropped, strokes stop growing at the cap, and two screens' strokes never mix", async () => {
  const time = clock();
  const { api } = fakeApi();
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  const frame = (client: string, from: number, count: number) =>
    live.frame("drawing.live", {
      kind: "whiteboard",
      id: "b1",
      accountId: "eda",
      client,
      stroke: { id: "s", from, x: 0, y: 0, points: Array.from({ length: count }, (_, index): [number, number] => [from + index, 0]), simulatePressure: true, strokeColor: "#1e1e1e", strokeWidth: 2, opacity: 100, done: false },
    });
  frame("tab-a", 0, 2);
  frame("tab-a", 5, 2);
  assert.equal(live.getState().strokes[0]?.element.points.length, 2, "a frame from past what is here is dropped");
  frame("tab-b", 3, 1);
  assert.equal(live.getState().strokes.length, 1, "a stroke joined midway waits for its element");
  frame("tab-b", 0, 1);
  assert.deepEqual(live.getState().strokes.map((stroke) => [stroke.key, stroke.element.points.length]), [["eda:tab-a:s", 2], ["eda:tab-b:s", 1]], "the same stroke id from two screens is two strokes");
  for (let from = 2; from < LIVE_STROKE_POINTS_MAX + 1_000; from += 500) frame("tab-a", from, 500);
  assert.equal(live.getState().strokes.find((stroke) => stroke.key === "eda:tab-a:s")?.element.points.length, LIVE_STROKE_POINTS_MAX);
});

test("a closed board renews nothing, and opens again when the page comes back from the back/forward cache", async () => {
  const time = clock();
  const { api, calls } = fakeApi();
  const live = new BoardLive({ boardId: "b3", me: "me", client: "c1", api, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  live.stop({ keepalive: true });
  const closed = calls.watch.length;
  await live.renew();
  await time.advance(60_000);
  assert.equal(calls.watch.length, closed, "a visibility change after leaving sends nothing");
  await live.start();
  assert.deepEqual(calls.watch.at(-1), { client: "c1", open: true, edit: true });
  await time.advance(15_000);
  assert.equal(calls.watch.length, closed + 2, "and renews again");
});

test("a frame refused because the session ended stops this screen's frames, and never leaves the page", async () => {
  const time = clock();
  const { api, calls } = fakeApi();
  const signedOut: LiveApi = { ...api, pointer: async () => Promise.reject(Object.assign(new Error("Sign in"), { status: 401 })) };
  const live = new BoardLive({ boardId: "b1", me: "me", client: "c1", api: signedOut, wantsEdit: () => true, timers: time.timers, now: time.now });
  await live.start();
  live.pointer({ x: 1, y: 1, tool: "pointer", down: false });
  await time.advance(POINTER_MS);
  assert.equal(live.getState().signedOut, true);
  live.drawing(stroke([[0, 0], [1, 1]]));
  live.pointer({ x: 2, y: 2, tool: "pointer", down: false });
  await time.advance(LIVE_MS * 3);
  assert.deepEqual([calls.live.length, calls.watch.length], [0, 1], "no more frames, and no renewal storm");
});
