import assert from "node:assert/strict";
import test from "node:test";
import { sseHub } from "../lib/sse.js";
import { nodeChannel, publishTo, rememberStatuses, statusSnapshot } from "./events.js";

const everyone = { turn: () => true, node: () => true };

test("a new Node stream learns who is thinking or waiting now, as the last status said", () => {
  rememberStatuses();
  rememberStatuses();
  publishTo(["owner", "guest"], "node.status", { roomId: "room", nodeId: "scout", state: "thinking", private: false, threadRootId: "m1", turnId: "t1" });
  publishTo(["owner"], "node.status", { roomId: "dm", nodeId: "writer", state: "waiting", cardId: "card", turnId: "t2" });
  assert.deepEqual(statusSnapshot("owner", { running: everyone }), [
    { roomId: "room", nodeId: "scout", state: "thinking", private: false, threadRootId: "m1" },
    { roomId: "dm", nodeId: "writer", state: "waiting", cardId: "card" },
  ]);
  assert.deepEqual(statusSnapshot("guest", { running: everyone }).map((row) => row.nodeId), ["scout"], "each person hears their own");

  publishTo(["owner"], "node.status", { roomId: "dm", nodeId: "writer", state: "thinking", turnId: "t2" });
  assert.equal(statusSnapshot("owner", { running: everyone }).find((row) => row.nodeId === "writer")?.state, "thinking", "answered: thinking again");
  publishTo(["owner", "guest"], "node.status", { roomId: "room", nodeId: "scout", state: "idle", turnId: "t1" });
  assert.deepEqual(statusSnapshot("owner", { running: everyone }).map((row) => row.nodeId), ["writer"], "idle forgets it");
  assert.deepEqual(statusSnapshot("guest", { running: everyone }), []);

  // Other frames and channels are not statuses.
  publishTo(["owner"], "node.frame", { roomId: "dm", nodeId: "scout", frame: { type: "delta", text: "hi" } });
  sseHub.publish("someone", { event: "node.status", data: { roomId: "dm", nodeId: "scout", state: "thinking" } });
  assert.deepEqual(statusSnapshot("owner", { running: everyone }).map((row) => row.nodeId), ["writer"]);
  assert.deepEqual(statusSnapshot("owner", { now: Date.now() + 7 * 60 * 60 * 1000, running: everyone }), [], "stale after six hours");
  assert.deepEqual(statusSnapshot("owner", { running: everyone }), [], "and forgotten");
  assert.equal(nodeChannel("owner"), "node:owner");
});

test("a status whose turn no longer runs is never replayed: stopped, paused, failed or thrown without an idle", () => {
  rememberStatuses();
  publishTo(["a"], "node.status", { roomId: "r", nodeId: "n", state: "thinking", turnId: "gone" });
  // A task's grace says thinking before its turn exists; stopped in the grace, nothing says idle.
  publishTo(["a"], "node.status", { roomId: "r2", nodeId: "n", state: "thinking" });
  const running = { turn: (id: string) => id === "still", node: () => false };
  assert.deepEqual(statusSnapshot("a", { running }), [], "neither turn runs: nothing replays");
  assert.deepEqual(statusSnapshot("a", { running: everyone }), [], "and they are forgotten");
});

test("one lane's idle does not hide another lane of the same node still working in the room", () => {
  rememberStatuses();
  publishTo(["b"], "node.status", { roomId: "crew", nodeId: "lead", state: "thinking", turnId: "chat" });
  publishTo(["b"], "node.status", { roomId: "crew", nodeId: "lead", state: "thinking", turnId: "step" });
  publishTo(["b"], "node.status", { roomId: "crew", nodeId: "lead", state: "idle", turnId: "chat" });
  assert.deepEqual(statusSnapshot("b", { running: { turn: (id) => id === "step", node: () => true } }), [{ roomId: "crew", nodeId: "lead", state: "thinking" }]);
  // Waiting on a card wins over thinking for the same node and room.
  publishTo(["b"], "node.status", { roomId: "crew", nodeId: "lead", state: "waiting", cardId: "c", turnId: "chat2" });
  assert.equal(statusSnapshot("b", { running: everyone })[0]?.state, "waiting");
});
