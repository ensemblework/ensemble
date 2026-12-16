import assert from "node:assert/strict";
import test from "node:test";
import { COMPOSE_TTL_MS, MAX_COMPOSE, chatHref, chatOf, composeText, onCompose, requestCompose, resetCompose, takeCompose } from "./node-compose";
import { hostMessage } from "./node-bridge";
import { GROUP_TITLE, NODE_CHAT_ROWS, PALETTE_GROUPS, hitKind, nodeChatRows } from "../components/shell/palette-items";

test("Ask a node's draft: the record as a link the node can open, the board by name, one line and no longer than Node takes", () => {
  assert.equal(composeText({ kind: "task", id: "t1", title: "Ship the  launch\nplan" }), "About [Ship the launch plan](ensemble://task/t1): ");
  assert.equal(composeText({ kind: "page", id: "p 1", title: "Notes" }), "About [Notes](ensemble://page/p%201): ");
  assert.equal(composeText({ kind: "meeting", id: "m1", title: "" }), "About [Untitled](ensemble://meeting/m1): ");
  assert.equal(composeText({ kind: "file", id: "f1", title: "deck.pdf" }), "About [deck.pdf](ensemble://file/f1): ");
  assert.equal(composeText({ kind: "board", id: "space-1", title: "Roadmap" }), "About my board in Ensemble, Roadmap: ");
  assert.ok(composeText({ kind: "task", id: "t1", title: "x".repeat(MAX_COMPOSE * 2) }).length <= MAX_COMPOSE);
  assert.equal(chatHref("room 1"), "/nodes/r/room%201");
});

test("the draft waits for its own chat, is taken once, and goes stale", () => {
  resetCompose();
  let heard = 0;
  const stop = onCompose(() => heard++);
  try {
    assert.equal(chatOf("/r/abc?tab=crew#m-1"), "abc");
    assert.equal(chatOf("/r/room%201"), "room 1");
    assert.equal(chatOf("/settings"), null);
    assert.equal(chatOf("/r/%E0"), null);

    requestCompose("abc", "About x: ", 1_000);
    assert.equal(heard, 1, "the frame host hears of it at once");
    assert.equal(takeCompose("/r/other", 1_000), null, "another chat does not take it");
    assert.equal(takeCompose("/settings", 1_000), null);
    assert.deepEqual(takeCompose("/r/abc", 2_000), { roomId: "abc", text: "About x: " });
    assert.equal(takeCompose("/r/abc", 2_000), null, "sent once");

    requestCompose("abc", "old", 1_000);
    requestCompose("xyz", "new", 1_000);
    assert.equal(takeCompose("/r/abc", 1_000), null, "a newer ask replaces an older one");
    assert.deepEqual(takeCompose("/r/xyz", 1_000), { roomId: "xyz", text: "new" });

    requestCompose("abc", "late", 1_000);
    assert.equal(takeCompose("/r/abc", 1_000 + COMPOSE_TTL_MS + 1), null, "a chat that opens much later does not get it");
    assert.equal(takeCompose("/r/abc", 1_000), null, "and it is gone");

    requestCompose("abc", "y".repeat(MAX_COMPOSE + 10), 1_000);
    assert.equal(takeCompose("/r/abc", 1_000)?.text.length, MAX_COMPOSE);
  } finally {
    stop();
    resetCompose();
  }
  requestCompose("abc", "after", 1_000);
  assert.equal(heard, 5, "an unsubscribed listener hears nothing more");
  resetCompose();
});

test("the bridge carries compose like any message to the frame", () => {
  assert.deepEqual(hostMessage({ type: "compose", roomId: "abc", text: "About x: " }), { source: "ensemble-hub", v: 1, type: "compose", roomId: "abc", text: "About x: " });
});

test("⌘K lists my Node chats under Nodes as I type: a node by name or handle, crews and rooms by title, never for an empty query", () => {
  assert.deepEqual(PALETTE_GROUPS, ["recent", "work", "nodes", "go", "actions"]);
  assert.equal(GROUP_TITLE.nodes, "Nodes");
  assert.equal(hitKind("node").label, "Node");
  assert.equal(hitKind("crew").label, "Crew");
  assert.equal(hitKind("room").label, "Room");
  const chats = [
    { roomId: "d1", kind: "dm" as const, title: "Atlas", node: { slug: "atlas" } },
    { roomId: "d2", kind: "dm" as const, title: "Tester", node: { slug: "qa-bot" } },
    { roomId: "c1", kind: "crew" as const, title: "Launch crew", node: null },
    { roomId: "r1", kind: "room" as const, title: "Atlas and friends", node: null },
  ];
  assert.deepEqual(nodeChatRows("", chats, chatHref), []);
  assert.deepEqual(nodeChatRows("atlas", chats, chatHref).map((row) => [row.roomId, row.kind, row.hint, row.href]), [
    ["d1", "node", "@atlas", "/nodes/r/d1"],
    ["r1", "room", "", "/nodes/r/r1"],
  ]);
  assert.deepEqual(nodeChatRows("qa", chats, chatHref).map((row) => row.roomId), ["d2"], "a node by its handle");
  assert.deepEqual(nodeChatRows("launch", chats, chatHref).map((row) => [row.roomId, row.kind]), [["c1", "crew"]]);
  assert.deepEqual(nodeChatRows("crew", chats, chatHref).map((row) => row.roomId), ["c1"], "by kind too");
  const many = Array.from({ length: 10 }, (_, index) => ({ roomId: `n${index}`, kind: "dm" as const, title: `Node ${index}`, node: { slug: `n${index}` } }));
  assert.equal(nodeChatRows("node", many, chatHref).length, NODE_CHAT_ROWS);
});
