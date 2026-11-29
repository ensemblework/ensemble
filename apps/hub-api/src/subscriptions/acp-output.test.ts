/**
 * The reply of an ACP agent's turn (Cursor's agent, the other ACP agents): chunks carry no message
 * boundaries, so a tool call between them starts a new message, and the reply is the last one.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { acpReply } from "./acp-output.js";

test("what the agent wrote before a tool call is commentary: the reply is its last message", () => {
  const reply = acpReply();
  assert.equal(reply.chunk("Reading the "), false);
  reply.chunk("files…");
  reply.tool();
  reply.tool();
  assert.equal(reply.chunk("Checking the tests."), true, "a new message: the live row sets it apart");
  reply.tool();
  reply.chunk("All 12 tests pass ");
  assert.equal(reply.chunk("on main."), false);
  assert.equal(reply.text(), "All 12 tests pass on main.");
});

test("a turn that ends on a tool call keeps its last message with words; one without tools is one message", () => {
  const ended = acpReply();
  ended.chunk("Done: the page is updated.");
  ended.tool();
  assert.equal(ended.text(), "Done: the page is updated.");

  const plain = acpReply();
  plain.tool();
  plain.chunk("Hello ");
  plain.chunk("there.");
  assert.equal(plain.text(), "Hello there.");

  assert.equal(acpReply().text(), "");
});
