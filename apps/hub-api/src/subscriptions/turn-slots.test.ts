import assert from "node:assert/strict";
import test from "node:test";

// subscriptions/relay.ts loads the server's config, which wants a database address; these tests never use one.
process.env.DATABASE_URL ??= "postgresql://localhost/unused";
const { busyRefusal, COMPUTER_TURNS_AT_ONCE, isWaitingLine, SlotTimeout, TurnSlots, waitingLine } = await import("./turn-slots.js");
const relay = await import("./relay.js");

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("a computer's turns beyond its cap wait their turn in order, and start as one ends", async () => {
  const slots = new TurnSlots(3);
  const far = Date.now() + 60_000;
  const held = await Promise.all([0, 1, 2].map(() => slots.take("laptop", undefined, far)));
  let waited = 0;
  const order: string[] = [];
  const fourth = slots.take("laptop", undefined, far, () => (waited += 1)).then((release) => (order.push("fourth"), release));
  const fifth = slots.take("laptop", undefined, far).then((release) => (order.push("fifth"), release));
  const other = await slots.take("desktop", undefined, far);
  await tick();
  assert.equal(waited, 1, "it says it waits, once");
  assert.deepEqual(order, [], "nothing starts while three run");
  assert.deepEqual([slots.running("laptop"), slots.waiting("laptop")], [3, 2]);
  held[0]!();
  held[0]!();
  await tick();
  assert.deepEqual(order, ["fourth"], "first come, first started; a release twice frees one slot");
  held[1]!();
  await fifth;
  assert.deepEqual(order, ["fourth", "fifth"]);
  other();
  (await fourth)();
  assert.equal(slots.running("desktop"), 0);
});

test("a waiting turn stops with its signal, and gives up past its deadline", async () => {
  const slots = new TurnSlots(1);
  const release = await slots.take("laptop", undefined, Date.now() + 60_000);
  const stop = new AbortController();
  const stopped = slots.take("laptop", stop.signal, Date.now() + 60_000);
  stop.abort();
  await assert.rejects(stopped, { name: "AbortError" });
  await assert.rejects(slots.take("laptop", undefined, Date.now() + 20), SlotTimeout);
  assert.equal(slots.waiting("laptop"), 0);
  release();
  assert.equal(slots.running("laptop"), 0);
});

test("a computer that refuses one turn too many is known by its word, or by the words of an older one", () => {
  assert.equal(COMPUTER_TURNS_AT_ONCE, 3);
  assert.equal(busyRefusal("busy", "anything"), true);
  assert.equal(busyRefusal("failed", "This computer is already answering 3 assistant messages. Try again in a moment."), true);
  assert.equal(busyRefusal("failed", "The agent stopped."), false);
  assert.equal(busyRefusal(undefined, undefined), false);
  assert.equal(isWaitingLine(waitingLine("Mira's laptop")), true, "a node shows its wait where its owner looks");
  assert.equal(isWaitingLine("Asking Copilot on Laptop…"), false);
});

test("the web hands a computer at most its cap of turns: the fourth waits, says so, and starts when one ends; a refusal is tried again", async () => {
  const device = { id: `dev-${Math.random().toString(36).slice(2)}`, name: "Laptop" };
  const stop = new AbortController();
  const statuses: string[] = [];
  const turn = () => relay.runOnComputer({ device, spec: { system: "", prompt: "hi", tools: [] } as never, call: async () => ({ text: "" }), onDelta: () => undefined, signal: stop.signal, onStatus: (text) => statuses.push(text) });
  const runs = [turn(), turn(), turn(), turn()];
  for (const run of runs) run.catch(() => undefined);
  await tick();
  assert.equal(relay.liveTurnIdsForTests(device.id).length, 3, "three handed over");
  assert.deepEqual(statuses, ["Waiting for Laptop to finish another message; this one starts when it does."]);
  const [first] = relay.liveTurnIdsForTests(device.id);
  relay.finishTurn(relay.liveTurn(first!, device.id)!, { result: { text: "done" } as never });
  assert.equal((await runs[0]) .text, "done");
  await tick();
  assert.equal(relay.liveTurnIdsForTests(device.id).length, 3, "the fourth is handed over as one ends");
  // A computer that still says it is busy (turns the web did not count): the turn waits and goes again, never an error.
  const fourth = relay.liveTurnIdsForTests(device.id).at(-1)!;
  relay.setRelayTimingForTests({ busyRetryMs: 10 });
  relay.finishTurn(relay.liveTurn(fourth, device.id)!, { error: { problem: "busy", message: "This computer is already answering 3 assistant messages. Try again in a moment." } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const again = relay.liveTurnIdsForTests(device.id).filter((id) => id !== fourth);
  assert.equal(again.length, 3, "handed over again under a new id");
  relay.setRelayTimingForTests(null);
  stop.abort();
  await Promise.allSettled(runs);
  assert.equal(relay.liveTurnIdsForTests(device.id).length, 0);
});
