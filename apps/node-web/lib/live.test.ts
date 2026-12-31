import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { answeredIn, busySnapshot, EXPECT_MS, expectSnapshot, live, roomSnapshot, subscribeBusy, subscribeRoom } from "./live";

test("reply text is applied once per frame, and only its own room hears about it", () => {
  live.reset();
  let roomA = 0;
  let roomB = 0;
  let busy = 0;
  const stops = [subscribeRoom("a", () => (roomA += 1)), subscribeRoom("b", () => (roomB += 1)), subscribeBusy(() => (busy += 1))];
  try {
    live.status("a", "n1", true);
    live.flush();
    assert.deepEqual([roomA, roomB, busy], [1, 0, 1]);
    assert.deepEqual([...busySnapshot()], ["n1"]);

    for (const piece of ["Hel", "lo", ", ", "world"]) live.delta("a", "n1", piece);
    const before = roomSnapshot("a");
    live.flush();
    assert.equal(roomA, 2, "four deltas, one update");
    assert.equal(busy, 1, "text never touches the busy list");
    assert.notEqual(roomSnapshot("a"), before);
    assert.equal(roomSnapshot("a")[0]!.text, "Hello, world");
    assert.equal(roomSnapshot("a"), roomSnapshot("a"), "the same array until the room changes");

    live.delta("a", "n1", "!");
    live.tool("a", "n1", { name: "search", state: "running" });
    live.flush();
    assert.equal(roomSnapshot("a")[0]!.text, "Hello, world!", "text buffered before a tool call is kept in order");
    assert.equal(roomSnapshot("a")[0]!.tools.length, 1);

    live.status("a", "n1", false);
    live.flush();
    assert.deepEqual(roomSnapshot("a"), []);
    assert.equal(busySnapshot().size, 0);
    assert.equal(busy, 2);
    assert.equal(roomB, 0);
  } finally {
    for (const stop of stops) stop();
  }
});

test("a node's first delta marks it busy", () => {
  live.reset();
  live.delta("r", "n2", "Hi");
  live.flush();
  assert.ok(busySnapshot().has("n2"));
});

test("a reply being written keeps the records of every call and of the turn", () => {
  live.reset();
  live.refs("r", "n3", [{ kind: "project", id: "p", label: "Launch" }], true);
  for (let index = 0; index < 8; index += 1) live.tool("r", "n3", { name: `t${index}`, refs: [{ kind: "task", id: `t${index}`, label: `Task ${index}` }] });
  live.flush();
  const row = roomSnapshot("r")[0]!;
  assert.equal(row.tools.length, 6, "only the last calls show");
  assert.equal(row.refs?.length, 9, "every record stays known");
  assert.equal(row.showIds, true);
  live.posted("r", "n3");
  live.flush();
  assert.deepEqual(roomSnapshot("r")[0]!.refs, []);
});

test("a reply being written says which thread it is for: My crew or the room's shared one", () => {
  live.reset();
  live.status("room", "lead", true, false);
  live.flush();
  assert.equal(roomSnapshot("room")[0]!.private, false);
  live.place("room", "lead", true);
  live.delta("room", "lead", "For you only");
  live.flush();
  assert.deepEqual([roomSnapshot("room")[0]!.private, roomSnapshot("room")[0]!.text], [true, "For you only"]);
  const before = roomSnapshot("room");
  live.place("room", "lead", true);
  live.flush();
  assert.equal(roomSnapshot("room"), before, "the same place changes nothing");
  live.status("room", "lead", false);
  live.flush();
  assert.deepEqual(roomSnapshot("room"), [], "done: nothing is being written");
  live.reset();
});

test("a node waiting for its owner's answer shows as waiting, not thinking, until it goes on", () => {
  live.reset();
  live.status("room", "web", true);
  live.tool("room", "web", { name: "computer_browse", state: "awaiting_approval" });
  live.status("room", "web", false, undefined, { cardId: "card-1" });
  live.flush();
  assert.deepEqual(roomSnapshot("room")[0]!.waiting, { cardId: "card-1" });
  assert.equal(roomSnapshot("room")[0]!.tools.length, 1, "what it was doing stays");
  assert.equal(busySnapshot().size, 0, "waiting is not thinking");
  live.status("room", "web", true);
  live.flush();
  assert.equal(roomSnapshot("room")[0]!.waiting, null, "answered: it goes on");
  live.status("room", "web", false);
  live.flush();
  assert.deepEqual(roomSnapshot("room"), []);
  live.reset();
});

test("a reply I wait for shows at once and ends when its node starts", () => {
  live.reset();
  let heard = 0;
  const stop = subscribeRoom("dm", () => (heard += 1));
  try {
    live.expect("dm", { nodeId: "n1", clientId: "c1", private: false });
    assert.equal(expectSnapshot("dm")?.nodeId, "n1");
    assert.equal(expectSnapshot("dm")?.busyAtSend, false);
    assert.ok(heard >= 1, "the room hears of it at once");
    live.sent("dm", "c1", "m1");
    assert.equal(expectSnapshot("dm")?.messageId, "m1");
    live.status("dm", "n1", true);
    assert.equal(expectSnapshot("dm"), null, "the stream's thinking takes over");
  } finally {
    stop();
  }
});

test("a reply I wait for ends on a reply or Ensemble's line, and only for its own message", () => {
  live.reset();
  live.expect("dm", { nodeId: "n1", clientId: "c1", private: false });
  live.arrived({ roomId: "dm", authorKind: "human", authorNodeId: null, rootMessageId: null });
  assert.ok(expectSnapshot("dm"), "my own message is not a reply");
  live.arrived({ roomId: "dm", authorKind: "node", authorNodeId: "n1", rootMessageId: "m1" });
  assert.equal(expectSnapshot("dm"), null);

  live.expect("dm", { nodeId: "n1", clientId: "c2", private: false });
  live.unexpect("dm", "other");
  assert.ok(expectSnapshot("dm"), "another message's failure leaves it");
  live.arrived({ roomId: "dm", authorKind: "system", authorNodeId: null, rootMessageId: null });
  assert.equal(expectSnapshot("dm"), null, "a stop or a brake line ends the wait");
});

test("sent while its node was working: its earlier answer does not end the wait, its next turn does", () => {
  live.reset();
  live.status("crew", "lead", true);
  live.expect("crew", { nodeId: "lead", clientId: "c1", private: false });
  live.sent("crew", "c1", "m2");
  assert.equal(expectSnapshot("crew")?.busyAtSend, true);
  live.delta("crew", "lead", "Still answering the first ask");
  live.arrived({ roomId: "crew", authorKind: "node", authorNodeId: "lead", rootMessageId: "m1" });
  assert.ok(expectSnapshot("crew"), "the answer to the earlier message leaves it waiting");
  live.status("crew", "lead", false);
  assert.equal(expectSnapshot("crew")?.busyAtSend, false, "the earlier turn ended: the next starts within moments");
  live.status("crew", "lead", true);
  assert.equal(expectSnapshot("crew"), null);

  live.status("crew", "lead", true);
  live.expect("crew", { nodeId: "lead", clientId: "c3", private: false });
  live.sent("crew", "c3", "m3");
  live.arrived({ roomId: "crew", authorKind: "node", authorNodeId: "lead", rootMessageId: "m3" });
  assert.equal(expectSnapshot("crew"), null, "a message that answers it ends the wait");
});

test("a reply read again with the room ends the wait", () => {
  const wait = { nodeId: "n1", clientId: "c1", private: false, since: 0, busyAtSend: false, messageId: "m2" };
  const mine = { id: "m2", seq: 2, authorKind: "human", authorNodeId: null, rootMessageId: null };
  assert.equal(answeredIn(wait, [mine]), false);
  assert.equal(answeredIn({ ...wait, messageId: null }, [mine, { id: "m3", seq: 3, authorKind: "node", authorNodeId: "n1", rootMessageId: "m2" }]), false, "not before the message is in");
  assert.equal(answeredIn(wait, [{ id: "m1", seq: 1, authorKind: "node", authorNodeId: "n1", rootMessageId: null }, mine]), false, "an earlier message is not the reply");
  assert.equal(answeredIn(wait, [mine, { id: "m3", seq: 3, authorKind: "node", authorNodeId: "n1", rootMessageId: null }]), true);
  assert.equal(answeredIn(wait, [mine, { id: "m3", seq: 3, authorKind: "node", authorNodeId: "someone-elses", rootMessageId: null }]), false, "another node's message is not the reply");
  assert.equal(answeredIn({ ...wait, busyAtSend: true }, [mine, { id: "m3", seq: 3, authorKind: "node", authorNodeId: "n1", rootMessageId: "m1" }]), false, "busy at send: only its own answer");
  assert.equal(answeredIn({ ...wait, busyAtSend: true }, [mine, { id: "m3", seq: 3, authorKind: "system", authorNodeId: null, rootMessageId: null }]), true);
});

test("the statuses a new stream sends replace what this window still shows", () => {
  live.reset();
  live.status("a", "n1", true);
  live.delta("a", "n1", "Half a reply");
  live.status("b", "n2", true);
  live.flush();
  live.replace([{ roomId: "a", nodeId: "n1", state: "thinking" }, { roomId: "c", nodeId: "n3", state: "waiting", cardId: "card" }]);
  live.flush();
  assert.equal(roomSnapshot("a")[0]!.text, "Half a reply", "a node still thinking keeps what it wrote");
  assert.deepEqual(roomSnapshot("b"), [], "a node that went quiet meanwhile stops");
  assert.deepEqual(roomSnapshot("c")[0]!.waiting, { cardId: "card" });
  assert.deepEqual([...busySnapshot()], ["n1"]);
});

test("another node's work never ends the wait for mine", () => {
  live.reset();
  live.expect("room", { nodeId: "mine", clientId: "c1", private: true });
  live.status("room", "bens-lead", true);
  live.delta("room", "bens-lead", "Hi");
  live.arrived({ roomId: "room", authorKind: "node", authorNodeId: "bens-lead", rootMessageId: null });
  assert.equal(expectSnapshot("room")?.nodeId, "mine", "someone else's node working or posting leaves it");
  live.status("room", "mine", true);
  assert.equal(expectSnapshot("room"), null);
});

test("with no sign at all, the wait ends after its limit, even once the message is in", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    live.reset();
    live.expect("dm", { nodeId: "n1", clientId: "c1", private: false });
    live.sent("dm", "c1", "m1");
    mock.timers.tick(EXPECT_MS - 1);
    assert.ok(expectSnapshot("dm"), "still waiting just before the limit");
    mock.timers.tick(1);
    assert.equal(expectSnapshot("dm"), null, "the limit ends it");
    live.expect("dm", { nodeId: "n1", clientId: "c2", private: false });
    live.expect("dm", { nodeId: "n1", clientId: "c3", private: false });
    mock.timers.tick(EXPECT_MS);
    assert.equal(expectSnapshot("dm"), null);
  } finally {
    mock.timers.reset();
  }
});

test("once a reply is posted its live row steps aside until the node does something new", () => {
  live.reset();
  live.status("dm", "n1", true);
  live.tool("dm", "n1", { name: "read_file", state: "ok" });
  live.tool("dm", "n1", { name: "bash", state: "ok" });
  live.delta("dm", "n1", "Done.");
  live.posted("dm", "n1");
  live.flush();
  const row = roomSnapshot("dm")[0]!;
  assert.equal(row.text, "", "the posted words leave the live row");
  assert.equal(row.steps, 0, "the reply has its own steps row");
  assert.equal(row.posted, true, "and the live row waits for something new");
  live.tool("dm", "n1", { name: "web_search", state: "ok" });
  live.flush();
  assert.equal(roomSnapshot("dm")[0]!.posted, false);
  assert.equal(roomSnapshot("dm")[0]!.steps, 1, "only what came after the reply");
});

test("waiting on my answer keeps the turn's time, and it goes on after the answer", () => {
  live.reset();
  live.status("dm", "n1", true);
  live.flush();
  const since = roomSnapshot("dm")[0]!.since;
  assert.ok(since);
  live.status("dm", "n1", false, undefined, { cardId: "c" });
  live.flush();
  assert.equal(roomSnapshot("dm")[0]!.since, since, "waiting keeps it");
  live.status("dm", "n1", true);
  live.flush();
  assert.equal(roomSnapshot("dm")[0]!.since, since, "answered: it does not start again");
});
