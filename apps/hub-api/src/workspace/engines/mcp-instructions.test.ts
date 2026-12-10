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
    // A Code tab turn's packet says it already (constitution/01-authority).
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
