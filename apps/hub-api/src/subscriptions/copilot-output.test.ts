/**
 * Reading `copilot -p --output-format json` for a chat turn. The events are from a real Copilot CLI 1.0.109 run
 * (ids shortened) whose turn started a sub-agent with its task tool: the sub-agent's messages carry its agent id.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { copilotOutput } from "./copilot-output.js";

test("a sub-agent's messages are not the chat's reply", () => {
  const streamed: string[] = [];
  const output = copilotOutput("claude-haiku-5.5", (text) => streamed.push(text));
  for (const event of [
    { type: "assistant.message", data: { content: "" } },
    { type: "assistant.message_delta", agentId: "7ec2f61b", data: { deltaContent: "PL", parentToolCallId: "toolu_01EDS" } },
    { type: "assistant.message_delta", agentId: "7ec2f61b", data: { deltaContent: "UM", parentToolCallId: "toolu_01EDS" } },
    { type: "assistant.message", agentId: "7ec2f61b", data: { content: "PLUM", parentToolCallId: "toolu_01EDS" } },
    { type: "assistant.message_delta", data: { deltaContent: "DONE" } },
    { type: "assistant.message", data: { content: "DONE" } },
  ]) output.line(JSON.stringify(event));
  assert.equal(output.finish().text, "DONE");
  assert.equal(streamed.join(""), "DONE");
});

test("the reply is the last message: what the agent wrote before its tool calls is commentary, shown live only", () => {
  const streamed: string[] = [];
  const output = copilotOutput(null, (text) => streamed.push(text));
  // A real shape: narration, a tool call, more narration glued to nothing, a tool call, then the answer.
  for (const event of [
    { type: "assistant.message_delta", data: { deltaContent: "Reading the pages of the likeliest candidates." } },
    { type: "assistant.message", data: { content: "Reading the pages of the likeliest candidates." } },
    { type: "tool.execution_start", data: { toolCallId: "t1", toolName: "hub_read_page", arguments: {} } },
    { type: "tool.execution_complete", data: { toolCallId: "t1", success: true, result: { content: "…" } } },
    { type: "assistant.message", data: { content: "Pulling the board." } },
    { type: "assistant.message_delta", data: { deltaContent: "The two easiest are " } },
    { type: "assistant.message_delta", data: { deltaContent: "#12 and #31." } },
    { type: "assistant.message", data: { content: "The two easiest are #12 and #31." } },
  ]) output.line(JSON.stringify(event));
  assert.equal(output.finish().text, "The two easiest are #12 and #31.");
  // The working row still shows every message as it came, each apart from the one before.
  assert.equal(streamed.join(""), "Reading the pages of the likeliest candidates.\n\nPulling the board.\n\nThe two easiest are #12 and #31.");
});

test("an empty last message leaves the last one with words; words streamed after the last message are the reply", () => {
  const empty = copilotOutput(null, () => undefined);
  empty.line(JSON.stringify({ type: "assistant.message", data: { content: "Done: the plan is open." } }));
  empty.line(JSON.stringify({ type: "assistant.message", data: { content: "  " } }));
  assert.equal(empty.finish().text, "Done: the plan is open.");

  const cut = copilotOutput(null, () => undefined);
  cut.line(JSON.stringify({ type: "assistant.message", data: { content: "Checking the plan…" } }));
  cut.line(JSON.stringify({ type: "assistant.message_delta", data: { deltaContent: "Blocked: the computer went offline" } }));
  assert.equal(cut.finish().text, "Blocked: the computer went offline");

  const deltasOnly = copilotOutput(null, () => undefined);
  deltasOnly.line(JSON.stringify({ type: "assistant.message_delta", data: { deltaContent: "Only streamed." } }));
  deltasOnly.line(JSON.stringify({ type: "assistant.message", data: { content: "" } }));
  assert.equal(deltasOnly.finish().text, "Only streamed.");
});

test("a bare closing message after a substantive one keeps that one with it", () => {
  const output = copilotOutput(null, () => undefined);
  const long = "I compared the three vendors: Fieldnote is cheapest at 41 euros a month, Ledgerly costs 55 and Tallybook 63, all with the same seats and support, and Fieldnote's annual plan saves another 10 percent.";
  for (const event of [
    { type: "assistant.message", data: { content: long } },
    { type: "tool.execution_start", data: { toolName: "bash" } },
    { type: "assistant.message", data: { content: "Done." } },
  ]) output.line(JSON.stringify(event));
  assert.equal(output.finish().text, `${long}\n\nDone.`);
});
