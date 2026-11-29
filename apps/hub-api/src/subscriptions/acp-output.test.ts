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

test("a late update of a finished tool call does not split the final message; only a call starting does", () => {
  const reply = acpReply();
  reply.chunk("Reading the files.");
  reply.tool({ sessionUpdate: "tool_call", status: "pending" });
  reply.chunk("The build passes; ");
  // The earlier call's completion arrives between chunks of the answer.
  reply.tool({ sessionUpdate: "tool_call_update", status: "completed" });
  reply.chunk("all 12 tests are green.");
  assert.equal(reply.text(), "The build passes; all 12 tests are green.");
  reply.tool({ sessionUpdate: "tool_call_update", status: "in_progress" });
  reply.chunk("One more check: lint is clean.");
  assert.equal(reply.text(), "One more check: lint is clean.");
});

test("a bare closing line after a substantive message keeps that message with it", () => {
  const reply = acpReply();
  reply.chunk("I compared the three vendors: Fieldnote is cheapest at 41 euros a month, Ledgerly costs 55 and Tallybook 63, all with the same seats and support, and Fieldnote's annual plan saves another 10 percent.");
  reply.tool({ sessionUpdate: "tool_call" });
  reply.chunk("Done.");
  assert.match(reply.text(), /^I compared the three vendors[\s\S]*\n\nDone\.$/);
  const narrated = acpReply();
  narrated.chunk("Reading the pages of the vendors.");
  narrated.tool({ sessionUpdate: "tool_call" });
  narrated.chunk("Fieldnote is cheapest at 41 euros a month.");
  assert.equal(narrated.text(), "Fieldnote is cheapest at 41 euros a month.");
});
