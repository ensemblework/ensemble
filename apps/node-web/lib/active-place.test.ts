import assert from "node:assert/strict";
import test from "node:test";
import { acquirePlace, handOffPlace, joinStillCounts, nextPlaceInput, PLACE_HANDOFF_EVENT, placeAllowed, placeAsk, placeHeaders, placeQuery, placeRefusal, setPlaceAllowed, type PlaceStatus, type PlaceTrigger } from "./active-place";

test("a Node lease survives reload, duplicate tabs get a new id and requests identify only Node", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const id = "08857d82-5895-4e84-a8fc-c26512294764";
  let saved = JSON.stringify({ id, seq: 12, accountId: "account" });
  let heldElsewhere = false;
  const locks = {
    request: async (_name: string, _options: object, callback: (lock: object | null) => Promise<void>) => {
      if (heldElsewhere) { heldElsewhere = false; return callback(null); }
      return callback({});
    },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { sessionStorage: { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } } } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks } });
  try {
    let stop = await acquirePlace("account");
    const first = nextPlaceInput();
    assert.equal(first.id, id);
    assert.equal(first.seq, 13);
    assert.equal(first.surface, "node");
    assert.deepEqual(placeHeaders(), { "x-ensemble-place": id, "x-ensemble-place-account": "account", "x-ensemble-place-surface": "node" });
    assert.equal(new URLSearchParams(placeQuery()).get("place"), id);
    setPlaceAllowed(false);
    assert.equal(placeAllowed(), false);
    stop();
    stop = await acquirePlace("account");
    assert.equal(nextPlaceInput().seq, 14);
    stop();
    heldElsewhere = true;
    stop = await acquirePlace("account");
    const duplicate = nextPlaceInput();
    assert.notEqual(duplicate.id, id);
    assert.equal(duplicate.seq, 1);
    stop();
    assert.deepEqual(placeHeaders(), {});
    assert.equal(placeAllowed(), true);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("Node is live in one place: another window's or a lost place shows the screen, a lapsed lease rejoins, a new account reloads", () => {
  assert.equal(placeRefusal("PLACE_LIMIT"), "elsewhere", "another window holds the place (or, while the server still allows three, three do)");
  assert.equal(placeRefusal("PLACE_REPLACED"), "elsewhere", "another window took it with Use here");
  assert.equal(placeRefusal("PLACE_WRONG_SURFACE"), "elsewhere");
  assert.equal(placeRefusal(undefined), "elsewhere");
  assert.equal(placeRefusal("PLACE_EXPIRED"), "rejoin", "a computer that slept rejoins without asking when the place is free");
  assert.equal(placeRefusal("PLACE_ACCOUNT_CHANGED"), "account");
});

test("Open in a new window hands this window's place to the gate to release", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events: string[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: { dispatchEvent: (event: Event) => { events.push(event.type); return true; } } });
  try {
    handOffPlace();
    assert.deepEqual(events, [PLACE_HANDOFF_EVENT]);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("only the live window heartbeats on its timer; a waiting window rejoins only when someone looks at it, or on Use here", () => {
  const triggers: PlaceTrigger[] = ["start", "timer", "seen", "lapsed", "use-here"];
  const table = (status: PlaceStatus) => Object.fromEntries(triggers.map(trigger => [trigger, placeAsk(status, trigger)]));
  assert.deepEqual(table("joining"), { start: {}, timer: {}, seen: {}, lapsed: {}, "use-here": { replace: "oldest" } });
  assert.deepEqual(table("live"), { start: {}, timer: {}, seen: {}, lapsed: {}, "use-here": { replace: "oldest" } });
  assert.deepEqual(table("waiting"), { start: null, timer: null, seen: {}, lapsed: null, "use-here": { replace: "oldest" } });
  assert.deepEqual(table("handed-off"), { start: null, timer: null, seen: null, lapsed: null, "use-here": { replace: "oldest" } });
  assert.deepEqual(table("signed-out"), { start: null, timer: null, seen: null, lapsed: null, "use-here": null });
  assert.equal(placeAsk("waiting", "seen")?.replace, undefined, "looking at a waiting window is a plain join: it succeeds only if the place is free");
});

test("a live window reloading keeps its place: the waiting window's timer never asks in the gap", () => {
  // The server: one place; a released one is free; a plain join takes only a free place.
  let holder: string | null = "live";
  const join = (id: string, plan: { replace?: "oldest" } | null) => {
    if (!plan) return false;
    if (plan.replace || holder === null || holder === id) { holder = id; return true; }
    return false;
  };
  const waiting: PlaceStatus = "waiting";
  holder = null; // the live window's pagehide released it; its new document has not asked yet
  for (let tick = 0; tick < 3; tick += 1) assert.equal(join("hidden", placeAsk(waiting, "timer")), false, "the hidden window's 10 s timer stays quiet");
  assert.equal(join("live", placeAsk("joining", "start")), true, "the reloaded window gets its place back");
  assert.equal(holder, "live");
  assert.equal(join("hidden", placeAsk(waiting, "seen")), false, "looked at, the waiting window still waits while the place is held");
  assert.equal(join("hidden", placeAsk(waiting, "use-here")), true, "Use here takes it");
  assert.equal(holder, "hidden");
  assert.equal(join("frame", placeAsk("handed-off", "seen")), false, "a frame that handed Node to a new window does not take it back by being shown");
});

test("an answer already on its way cannot undo a hand-off, a sign-out or a replacement", () => {
  // A heartbeat sent in epoch 3; then Open in a new window (epoch 4) before its allowed answer arrives.
  assert.equal(joinStillCounts({ epoch: 3 }, { epoch: 4, status: "handed-off" }), false, "the frame stays handed off");
  assert.equal(joinStillCounts({ epoch: 3 }, { epoch: 4, status: "waiting" }), false, "another window took the place meanwhile");
  assert.equal(joinStillCounts({ epoch: 3 }, { epoch: 4, status: "signed-out" }), false);
  assert.equal(joinStillCounts({ epoch: 3 }, { epoch: 3, status: "live" }), true, "an ordinary heartbeat");
  assert.equal(joinStillCounts({ epoch: 3 }, { epoch: 3, status: "waiting" }), true, "a waiting window that was looked at joins a free place");
  assert.equal(joinStillCounts({ epoch: 3, replace: "oldest" }, { epoch: 4, status: "handed-off" }), true, "Use here takes the place back");
  assert.equal(joinStillCounts({ epoch: 3, replace: "oldest" }, { epoch: 4, status: "signed-out" }), false);
  assert.equal(joinStillCounts({ epoch: 3 }, { epoch: 3, status: "handed-off" }), false);
});

test("a gate mounted again keeps its own lease when the earlier mount lets go of its lock", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const held = new Set<string>();
  const locks = {
    request: async (name: string, _options: object, callback: (lock: object | null) => Promise<void>) => {
      if (held.has(name)) return callback(null);
      held.add(name);
      try { await callback({}); } finally { held.delete(name); }
    },
  };
  let saved = JSON.stringify({ id: "08857d82-5895-4e84-a8fc-c26512294764", seq: 3, accountId: "account" });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { sessionStorage: { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } } } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks } });
  try {
    // React's dev double effect: the first mount holds the tab's lock while the second asks, so the second takes a new id.
    const first = await acquirePlace("account");
    const second = await acquirePlace("account");
    const mine = placeHeaders()["x-ensemble-place"];
    assert.ok(mine);
    first();
    assert.equal(placeHeaders()["x-ensemble-place"], mine, "the earlier mount's clean-up leaves the live lease alone");
    assert.equal(nextPlaceInput().id, mine, "so its heartbeats and its release on pagehide still work");
    second();
    assert.deepEqual(placeHeaders(), {});
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});
