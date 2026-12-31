import assert from "node:assert/strict";
import test from "node:test";
import { CLIENT_ID, clientId, conversationInView, inOrder, roomPresence, WATCH_EVERY_MS, WATCH_SETTLE_MS, watchBody, watchedRoom, watchPath, type WatchSend } from "./room-presence";

/**
 * A presence with a recorded line (each send answering `status`; `now` marked "!", `flush` counted) and
 * timers run by hand. The line here sends at once; `inOrder` has its own tests below.
 */
function setup(status: number | null = 200) {
  const sent: string[] = [];
  const answer = { status };
  const record = (mark: string): WatchSend => (roomId, open) => {
    sent.push(`${roomId}:${open ? "open" : "close"}${mark}`);
    return Promise.resolve(answer.status);
  };
  const flushed = { count: 0 };
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 1;
  const presence = roomPresence({ send: record(""), now: record("!"), flush: () => void (flushed.count += 1) }, {
    every: (run, ms) => {
      timers.set(next, { run, ms });
      return next++;
    },
    clear: (handle) => void timers.delete(handle),
  });
  const tick = () => {
    for (const timer of [...timers.values()]) timer.run();
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { presence, sent, timers, tick, settle, answer, flushed };
}

/** A send whose answers come only when the test says, recording what started. */
function manual() {
  const started: string[] = [];
  const answers = new Map<string, (status: number | null) => void>();
  const signals = new Map<string, AbortSignal | undefined>();
  const send: WatchSend = (roomId, open, signal) => {
    const name = `${roomId}:${open ? "open" : "close"}`;
    started.push(name);
    signals.set(name, signal);
    // A cancelled request ends with no answer, as fetch does.
    return new Promise((resolve) => {
      answers.set(name, resolve);
      signal?.addEventListener("abort", () => resolve(null));
    });
  };
  const answer = (name: string, status: number | null = 200) => answers.get(name)?.(status);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { send, started, answer, settle, signals };
}

test("the watch address names the room", () => {
  assert.equal(watchPath("room 1/x"), "/api/node/rooms/room%201%2Fx/watch");
});

test("a room is watched only while it is open, seen and this window holds Node's place", () => {
  const none = new Set<string>();
  assert.equal(watchedRoom({ roomId: "a", seen: true, shown: true, place: true }, none), "a");
  assert.equal(watchedRoom({ roomId: null, seen: true, shown: true, place: true }, none), null);
  assert.equal(watchedRoom({ roomId: "a", seen: false, shown: true, place: true }, none), null, "hidden, or the Hub hides the Nodes tab");
  assert.equal(watchedRoom({ roomId: "a", seen: true, shown: true, place: false }, none), null, "another window holds Node");
  assert.equal(watchedRoom({ roomId: "a", seen: true, shown: false, place: true }, none), null, "the Board or the file editor hides the conversation");
  assert.equal(watchedRoom({ roomId: "a", seen: true, shown: true, place: true }, new Set(["a"])), null, "Ensemble did not know to watch it");
});

test("open at once and every 15 seconds; hidden closes, visible again opens at once", () => {
  const { presence, sent, timers, tick } = setup();
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  assert.deepEqual(sent, ["a:open"]);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0]!.ms, WATCH_EVERY_MS);
  tick();
  tick();
  assert.deepEqual(sent, ["a:open", "a:open", "a:open"]);
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  assert.equal(sent.length, 3, "nothing changed: nothing more is sent");

  presence.update({ seen: false });
  assert.deepEqual(sent.slice(3), ["a:close"]);
  assert.equal(timers.size, 0, "a hidden page sends nothing on a timer");
  tick();
  assert.equal(sent.length, 4);

  presence.update({ seen: true });
  assert.deepEqual(sent.slice(4), ["a:open"]);
  assert.equal(presence.watching(), "a");
});

test("the conversation is in view unless the room's Board shows in its place or the file editor hides it", () => {
  assert.equal(conversationInView({ board: false, editorHidesChat: false }), true, "the chat, or the chat beside the editor");
  assert.equal(conversationInView({ board: true, editorHidesChat: false }), false, "the room's Board");
  assert.equal(conversationInView({ board: false, editorHidesChat: true }), false, "the full editor, or a screen too narrow for both");
});

test("the Board or the file editor closes the chat; the conversation back opens it at once", () => {
  const { presence, sent, timers, tick } = setup();
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  presence.update({ shown: false });
  assert.deepEqual(sent, ["a:open", "a:close"], "the card is not on the page");
  assert.equal(timers.size, 0);
  tick();
  presence.update({ seen: false });
  presence.update({ seen: true });
  assert.deepEqual(sent, ["a:open", "a:close"], "hidden and seen again with the conversation still away: nothing");
  presence.update({ shown: true });
  assert.deepEqual(sent, ["a:open", "a:close", "a:open"]);
  assert.equal(timers.size, 1);
  assert.equal(presence.watching(), "a");
});

test("another room closes the first and opens the next; unmount closes", () => {
  const { presence, sent, timers } = setup();
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  presence.update({ roomId: "b" });
  assert.deepEqual(sent, ["a:open", "a:close", "b:open"]);
  assert.equal(timers.size, 1);
  presence.stop();
  assert.deepEqual(sent.slice(3), ["b:close"]);
  assert.equal(timers.size, 0);
  assert.equal(presence.watching(), null);
});

test("nothing is sent before the room is known, the page is seen, the conversation shows or the place is held", () => {
  const { presence, sent } = setup();
  presence.update({ roomId: null, seen: true, shown: true, place: true });
  presence.update({ roomId: "a", seen: false, shown: true, place: true });
  presence.update({ seen: true, place: false });
  presence.update({ place: true, shown: false });
  presence.stop();
  assert.deepEqual(sent, []);
});

test("losing Node's place closes this window's own mark at once; the window that took it reports for itself", () => {
  const { presence, sent, timers } = setup();
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  presence.update({ place: false });
  assert.deepEqual(sent, ["a:open", "a:close"], "the chat stops counting as open here straight away");
  assert.equal(timers.size, 0, "and nothing more is sent on a timer");
  presence.update({ seen: false });
  presence.leave();
  presence.stop();
  assert.deepEqual(sent, ["a:open", "a:close"], "closed once");
  presence.update({ roomId: "a", place: true });
  assert.deepEqual(sent, ["a:open", "a:close"], "stopped: an update after unmount starts nothing");
});

test("Use here again opens at once", () => {
  const { presence, sent } = setup();
  presence.update({ roomId: "a", seen: true, shown: true, place: false });
  presence.update({ place: true });
  assert.deepEqual(sent, ["a:open"]);
});

test("a 404 (an older Ensemble, or not my room) stops asking for that room while its view stays open, and sends no close", async () => {
  const { presence, sent, timers, tick, settle, answer } = setup(404);
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  await settle();
  assert.equal(timers.size, 0);
  assert.equal(presence.watching(), null);
  tick();
  presence.update({ seen: false });
  presence.update({ seen: true });
  assert.deepEqual(sent, ["a:open"]);
  answer.status = 200;
  presence.update({ roomId: "b" });
  assert.deepEqual(sent, ["a:open", "b:open"], "another room is still asked");
});

test("errors are ignored: the next beat tries again", async () => {
  const { presence, sent, timers, tick, settle } = setup(null);
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  await settle();
  assert.equal(timers.size, 1);
  tick();
  await settle();
  assert.deepEqual(sent, ["a:open", "a:open"]);
  assert.equal(presence.watching(), "a");
});

test("every watch carries this window's client id, in the shape Ensemble takes", () => {
  const id = clientId(Uint8Array.from({ length: 20 }, (_, at) => at * 13));
  assert.equal(id.length, 20);
  assert.match(id, CLIENT_ID);
  assert.match(clientId(new Uint8Array(20).fill(255)), CLIENT_ID, "every byte maps to a letter Ensemble takes");
  assert.notEqual(id, clientId(Uint8Array.from({ length: 20 }, (_, at) => at * 7)));
  assert.deepEqual(watchBody(false, id), { open: false, client: id }, "the close too");
  assert.equal(CLIENT_ID.test(""), false);
  assert.equal(CLIENT_ID.test("x".repeat(65)), false);
  assert.equal(CLIENT_ID.test("a b"), false);
});

test("a window's watches go one after another: each waits for the one before to settle", async () => {
  const { send, started, answer, settle } = manual();
  const line = inOrder(send, () => new Promise(() => undefined));
  const first = line.send("a", true);
  void line.send("a", false);
  void line.send("a", true);
  assert.deepEqual(started, ["a:open"], "the first goes at once");
  await settle();
  assert.deepEqual(started, ["a:open"], "the close waits for the open before it");
  answer("a:open", 404);
  assert.equal(await first, 404, "each send still answers with its own status");
  await settle();
  assert.deepEqual(started, ["a:open", "a:close"]);
  answer("a:close");
  await settle();
  assert.deepEqual(started, ["a:open", "a:close", "a:open"]);
});

test("a request that hangs is cancelled at the settle time, so it cannot land late, and the next goes", async () => {
  const { send, started, answer, settle, signals } = manual();
  const waits: Array<{ ms: number; done: () => void }> = [];
  const line = inOrder(send, (ms) => new Promise((resolve) => waits.push({ ms, done: () => resolve() })));
  const hung = line.send("a", true);
  void line.send("a", false);
  await settle();
  assert.deepEqual(started, ["a:open"]);
  assert.equal(waits[0]?.ms, WATCH_SETTLE_MS);
  waits[0]!.done();
  await settle();
  assert.equal(signals.get("a:open")?.aborted, true, "the open that hung is cancelled");
  assert.equal(await hung, null);
  assert.deepEqual(started, ["a:open", "a:close"]);
  // One that answered in time is left alone when its time is up.
  answer("a:close");
  await settle();
  waits[1]!.done();
  await settle();
  assert.equal(signals.get("a:close")?.aborted, false);
});

test("a send that fails answers null and does not stop the line", async () => {
  const started: string[] = [];
  const line = inOrder((roomId, open) => {
    started.push(`${roomId}:${open ? "open" : "close"}`);
    return open ? Promise.reject(new Error("offline")) : Promise.resolve(200);
  }, () => new Promise(() => undefined));
  assert.equal(await line.send("a", true), null);
  assert.equal(await line.send("a", false), 200);
  assert.deepEqual(started, ["a:open", "a:close"]);
});

test("as the page goes away nothing waits: the closes in line go at once, opens are dropped, then the close", async () => {
  const { send, started, settle, signals } = manual();
  const line = inOrder(send, () => new Promise(() => undefined));
  void line.send("a", true);
  void line.send("a", false);
  const dropped = line.send("b", true);
  assert.deepEqual(started, ["a:open"], "the open is still on its way");
  void line.now("b", false);
  assert.deepEqual(started, ["a:open", "a:close", "b:close"], "the open waiting for b is never sent: b is not left marked after the page has gone");
  assert.equal(signals.get("a:open")?.aborted, true, "the open on its way is cancelled");
  assert.equal(signals.get("a:close"), undefined, "the closes are never cancelled");
  assert.equal(await dropped, null);
  await settle();
  line.flush();
  assert.equal(started.length, 3, "nothing is sent twice");
});

test("the page going away closes through the line's way out; pageshow opens again", () => {
  const { presence, sent, timers, flushed } = setup();
  presence.update({ roomId: "a", seen: true, shown: true, place: true });
  presence.leave();
  assert.deepEqual(sent, ["a:open", "a:close!"], "the close skips the line");
  assert.equal(flushed.count, 1, "what waits in the line goes first");
  assert.equal(timers.size, 0);
  presence.update({ seen: true });
  assert.deepEqual(sent, ["a:open", "a:close!", "a:open"]);
  presence.update({ seen: false });
  presence.leave();
  assert.deepEqual(sent, ["a:open", "a:close!", "a:open", "a:close"], "already closed when the page hid: pagehide sends nothing more");
  assert.equal(flushed.count, 2, "but the close still waiting in the line goes at once");
});
