import assert from "node:assert/strict";
import test from "node:test";
import { sseHub } from "../lib/sse.js";
import { nodeChannel, publishTo, rememberStatuses, statusSnapshot } from "./events.js";

test("a new Node stream learns who is thinking or waiting now, as the last status said", () => {
  rememberStatuses();
  rememberStatuses();
  publishTo(["owner", "guest"], "node.status", { roomId: "room", nodeId: "scout", state: "thinking", private: false, threadRootId: "m1" });
  publishTo(["owner"], "node.status", { roomId: "dm", nodeId: "writer", state: "waiting", cardId: "card" });
  assert.deepEqual(statusSnapshot("owner"), [
    { roomId: "room", nodeId: "scout", state: "thinking", private: false, threadRootId: "m1" },
    { roomId: "dm", nodeId: "writer", state: "waiting", cardId: "card" },
  ]);
  assert.deepEqual(statusSnapshot("guest").map((row) => row.nodeId), ["scout"], "each person hears their own");

  publishTo(["owner"], "node.status", { roomId: "dm", nodeId: "writer", state: "thinking" });
  assert.equal(statusSnapshot("owner").find((row) => row.nodeId === "writer")?.state, "thinking", "answered: thinking again");
  publishTo(["owner", "guest"], "node.status", { roomId: "room", nodeId: "scout", state: "idle" });
  assert.deepEqual(statusSnapshot("owner").map((row) => row.nodeId), ["writer"], "idle forgets it");
  assert.deepEqual(statusSnapshot("guest"), []);

  // Other frames and channels are not statuses; a turn that never said it ended stops showing after a while.
  publishTo(["owner"], "node.frame", { roomId: "dm", nodeId: "scout", frame: { type: "delta", text: "hi" } });
  sseHub.publish("someone", { event: "node.status", data: { roomId: "dm", nodeId: "scout", state: "thinking" } });
  assert.deepEqual(statusSnapshot("owner").map((row) => row.nodeId), ["writer"]);
  assert.deepEqual(statusSnapshot("owner", Date.now() + 7 * 60 * 60 * 1000), [], "stale after six hours");
  assert.deepEqual(statusSnapshot("owner"), [], "and forgotten");
  assert.equal(nodeChannel("owner"), "node:owner");
});
