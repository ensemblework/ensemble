/**
 * The run MCP server's instructions (workspace/engines/registry.ts `runMcpInstructions`, given to
 * scripts/ensemble-ask-mcp.mjs as ENSEMBLE_INSTRUCTIONS): one line of its own, then the sentences every Ensemble
 * MCP server shares (@ensemble/shared-types mcp-text), with no persona, tool list or run rule of its own.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { MCP_TEXT } from "@ensemble/shared-types";

process.env.DATABASE_URL ??= "postgresql://x";
const { mcpEnv, runMcpInstructions, setLocalPort } = await import("./registry.js");

test("a run's MCP instructions are one line of its own and the shared sentences, with no persona or rule the packet or a tool already says", () => {
  for (const kind of ["task", "chat", "code"] as const) {
    const text = runMcpInstructions(kind);
    for (const line of [MCP_TEXT.apps, MCP_TEXT.noWebApp, MCP_TEXT.skill]) assert.ok(text.includes(line), `${kind}: ${line}`);
    // A Code tab turn's packet says it already (code/05-authority).
    assert.equal(text.includes(MCP_TEXT.data), kind !== "code", kind);
    assert.doesNotMatch(text, /You are|You're|Code tab|report_result|ask_person|end your turn|ensemble_create_task/, kind);
    assert.ok(text.length < 800, `${kind}: ${text.length} characters`);
  }
  // A chat has the person's board but no ensemble_act: nothing to say of changes.
  assert.ok(!runMcpInstructions("chat").includes(MCP_TEXT.changes));
  assert.ok(runMcpInstructions("code").includes(MCP_TEXT.changes));
  assert.match(runMcpInstructions("task"), /^Your brief has the work/);
});

test("the run MCP server gets its instructions with its environment, by the kind of turn", () => {
  setLocalPort(9);
  assert.equal(mcpEnv("credential", false).ENSEMBLE_INSTRUCTIONS, runMcpInstructions("task"));
  assert.equal(mcpEnv("credential", true).ENSEMBLE_INSTRUCTIONS, runMcpInstructions("chat"));
  assert.equal(mcpEnv("credential", true, { chat: true, surface: "code" }).ENSEMBLE_INSTRUCTIONS, runMcpInstructions("code"));
});

test("an agent with its own MCP time limit gets ask_person in slices: its limit in the environment, waiting_for in the tool, and the id to call again with", async () => {
  const { ASK_SLICE_MS } = await import("./ask-slices.js");
  const server = (await import("../../../../../scripts/ensemble-ask-mcp.mjs")) as unknown as {
    askTool: (env: Record<string, string>) => { description: string; inputSchema: { properties: Record<string, unknown>; required: string[] } };
    toolsFor: (env: Record<string, string>) => Array<{ name: string; inputSchema: { required: string[] } }>;
    answerText: (input: { questions: Array<{ question: string }> }, verdict: Record<string, unknown>) => string;
  };
  setLocalPort(9);
  assert.equal(mcpEnv("credential", false).ENSEMBLE_ASK_SLICE_MS, undefined, "Claude Code, Codex and Copilot wait a day");
  assert.equal(mcpEnv("credential", false, undefined, ASK_SLICE_MS.cursor).ENSEMBLE_ASK_SLICE_MS, "45000");
  assert.ok(ASK_SLICE_MS["gemini-cli"]! < 10 * 60_000, "under Gemini CLI's 10 minutes");
  for (const limit of Object.values(ASK_SLICE_MS)) assert.ok(limit < 10 * 60_000);

  assert.deepEqual(server.askTool({}).inputSchema.required, ["question", "options"]);
  const sliced = server.askTool({ ENSEMBLE_ASK_SLICE_MS: "45000" });
  assert.ok("waiting_for" in sliced.inputSchema.properties);
  assert.deepEqual(sliced.inputSchema.required, []);
  assert.match(sliced.description, /call it again with only waiting_for/);
  assert.equal(server.toolsFor({ ENSEMBLE_ASK_SLICE_MS: "45000" })[0]?.name, "ask_person");

  const id = "8b0c1a52-5b8e-4b8f-9a27-2c1d2f6c9e10";
  const waiting = server.answerText({ questions: [] }, { decision: "deny", message: "The person has not answered yet.", waitingFor: id });
  assert.match(waiting, new RegExp(`\\{"waiting_for": "${id}"\\}`));
  assert.match(waiting, /Do not ask the question again/);
  // A later call carries no question: the answer names it.
  assert.equal(server.answerText({ questions: [] }, { decision: "allow", updatedInput: { answers: { "Keep it?": "Yes" } }, question: "Keep it?" }), "The person answered: Yes");
  assert.equal(server.answerText({ questions: [] }, { decision: "deny", message: "That question is no longer open." }), "No answer: That question is no longer open.");
});
