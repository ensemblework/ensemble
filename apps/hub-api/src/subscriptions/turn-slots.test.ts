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

test("a conversation turn waiting for a computer goes before the work turns waiting for it", async () => {
  const slots = new TurnSlots(1);
  const far = Date.now() + 60_000;
  const held = await slots.take("laptop", undefined, far);
  const order: string[] = [];
  const granted: Array<() => void> = [];
  const take = (label: string, priority: "talk" | "work") => slots.take("laptop", undefined, far, undefined, priority).then((release) => (order.push(label), granted.push(release)));
  const queued = [take("work 1", "work"), take("work 2", "work"), take("talk", "talk")];
  held();
  for (let index = 0; index < 3; index += 1) {
    await tick();
    granted.shift()?.();
  }
  await Promise.all(queued);
  assert.deepEqual(order, ["talk", "work 1", "work 2"]);
});

const until = async (check: () => boolean, what: string) => {
  for (let tries = 0; tries < 400; tries += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${what}`);
};

/** This server's turns at once, as node/queue.ts gives and takes them: one place, for these tests. */
function serverPlaces(size: number) {
  let free = size;
  const waiting: Array<() => void> = [];
  const acquire = () => (free > 0 ? ((free -= 1), Promise.resolve()) : new Promise<void>((resolve) => waiting.push(resolve)));
  const release = () => (waiting.length ? waiting.shift()!() : (free += 1));
  const slot = () => {
    let held = false;
    return {
      take: async () => {
        if (held) return;
        await acquire();
        held = true;
      },
      give: () => {
        if (!held) return;
        held = false;
        release();
      },
      held: () => held,
    };
  };
  return { slot, free: () => free };
}

const spec = (prompt: string) => ({ system: "", prompt, tools: [] }) as never;
const device = (name: string) => ({ id: `dev-${Math.random().toString(36).slice(2)}`, name });

test("a turn waiting for its busy computer gives its place on this server back: another computer's turn runs meanwhile, and it takes the place again before it starts", async () => {
  const laptop = device("Laptop");
  const desktop = device("Desktop");
  const stop = new AbortController();
  const busy = [0, 1, 2].map((index) => relay.runOnComputer({ device: laptop, spec: spec(`busy ${index}`), call: async () => ({ text: "" }), onDelta: () => undefined, signal: stop.signal }));
  for (const run of busy) run.catch(() => undefined);
  const server = serverPlaces(1);
  const waiting = server.slot();
  await waiting.take();
  const queued = relay.withComputerWait({ give: waiting.give, take: waiting.take, priority: "talk" }, () => relay.runOnComputer({ device: laptop, spec: spec("waits"), call: async () => ({ text: "" }), onDelta: () => undefined, signal: stop.signal }));
  queued.catch(() => undefined);
  await tick();
  assert.equal(waiting.held(), false, "its place is given back while it waits");
  // Another computer's turn takes the place and runs.
  const other = server.slot();
  await other.take();
  const elsewhere = relay.runOnComputer({ device: desktop, spec: spec("elsewhere"), call: async () => ({ text: "" }), onDelta: () => undefined, signal: stop.signal });
  await tick();
  const [running] = relay.liveTurnIdsForTests(desktop.id);
  assert.ok(running, "the desktop's turn was handed over");
  relay.finishTurn(relay.liveTurn(running!, desktop.id)!, { result: { text: "done" } as never });
  assert.equal((await elsewhere).text, "done");
  other.give();
  // One of the laptop's turns ends: the waiting turn takes its place on the server again, then starts.
  const [first] = relay.liveTurnIdsForTests(laptop.id);
  relay.finishTurn(relay.liveTurn(first!, laptop.id)!, { result: { text: "done" } as never });
  await until(() => relay.liveTurnIdsForTests(laptop.id).some((id) => relay.liveTurn(id, laptop.id)!.spec.prompt === "waits"), "the waiting turn's start");
  assert.equal(waiting.held(), true, "it holds its place on the server again");
  stop.abort();
  await Promise.allSettled([...busy, queued]);
});

test("a conversation turn is handed to a busy computer before the work turns that waited longer", async () => {
  const laptop = device("Laptop");
  const stop = new AbortController();
  const run = (prompt: string) => relay.runOnComputer({ device: laptop, spec: spec(prompt), call: async () => ({ text: "" }), onDelta: () => undefined, signal: stop.signal });
  const busy = [0, 1, 2].map((index) => run(`busy ${index}`));
  const work = relay.withComputerWait({ give: () => undefined, take: async () => undefined, priority: "work" }, () => run("work"));
  await tick();
  const talk = relay.withComputerWait({ give: () => undefined, take: async () => undefined, priority: "talk" }, () => run("talk"));
  for (const turn of [...busy, work, talk]) turn.catch(() => undefined);
  await tick();
  const [first] = relay.liveTurnIdsForTests(laptop.id);
  relay.finishTurn(relay.liveTurn(first!, laptop.id)!, { result: { text: "done" } as never });
  await until(() => relay.liveTurnIdsForTests(laptop.id).length === 3, "a turn handed over");
  const prompts = relay.liveTurnIdsForTests(laptop.id).map((id) => relay.liveTurn(id, laptop.id)!.spec.prompt);
  assert.ok(prompts.includes("talk"), prompts.join(", "));
  assert.ok(!prompts.includes("work"));
  stop.abort();
  await Promise.allSettled([...busy, work, talk]);
});

test("a turn its computer refuses as busy keeps its place in line and goes again later each time, for at most the offline wait", async () => {
  const laptop = device("Laptop");
  const stop = new AbortController();
  relay.setRelayTimingForTests({ busyRetryMs: 20, busyMaxMs: 60, slotWaitMs: 400 });
  try {
    const refuse = () => {
      const id = relay.liveTurnIdsForTests(laptop.id).find((row) => relay.liveTurn(row, laptop.id)!.spec.prompt === "refused");
      if (id) relay.finishTurn(relay.liveTurn(id, laptop.id)!, { error: { problem: "busy", message: "This computer is already answering 3 assistant messages." } });
      return Boolean(id);
    };
    const run = (prompt: string) => relay.runOnComputer({ device: laptop, spec: spec(prompt), call: async () => ({ text: "" }), onDelta: () => undefined, signal: stop.signal });
    const others = [run("a"), run("b")];
    const refused = run("refused");
    const later = run("later");
    for (const turn of [...others, refused, later]) turn.catch(() => undefined);
    await tick();
    // Refused three times: the next try waits 20, 40, then 60 ms (no more), and the turn that came later never takes its place.
    const tries: number[] = [];
    for (let index = 0; index < 4; index += 1) {
      const until = Date.now() + 300;
      while (!refuse()) {
        assert.ok(Date.now() < until, `try ${index + 1}`);
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      tries.push(Date.now());
      const prompts = relay.liveTurnIdsForTests(laptop.id).map((id) => relay.liveTurn(id, laptop.id)!.spec.prompt);
      assert.ok(!prompts.includes("later"), "the turn behind it waits");
    }
    const gaps = tries.slice(1).map((at, index) => at - tries[index]!);
    assert.ok(gaps[0]! >= 18 && gaps[1]! >= 38 && gaps[2]! >= 58, gaps.join(", "));
    assert.ok(gaps[2]! < 150, "never more than the longest wait");
    // Past the offline wait it ends, saying why.
    while (refuse() || Date.now() < tries[0]! + 450) await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(refused, (error: Error) => error instanceof relay.ComputerBusy && /was answering other messages for/.test(error.message));
  } finally {
    relay.setRelayTimingForTests(null);
    stop.abort();
  }
});

test("a turn waits for its busy computer as long as a node waits for an offline one", async () => {
  const { resetHeuristicsCache } = await import("../node/heuristics.js");
  assert.equal(relay.computerWaitMs(), 30 * 60_000);
  process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG = JSON.stringify({ offline: { waitMinutes: 5 } });
  resetHeuristicsCache();
  try {
    assert.equal(relay.computerWaitMs(), 5 * 60_000);
  } finally {
    delete process.env.ENSEMBLE_NODE_HEURISTICS_CONFIG;
    resetHeuristicsCache();
  }
});
