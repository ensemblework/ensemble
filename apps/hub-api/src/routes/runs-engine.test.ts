import assert from "node:assert/strict";
import test from "node:test";
import { CLOUD_AGENTS, CODE_ENGINES, ENGINE_LABELS } from "@ensemble/shared-types";

// The module pulls in the API config. A unit run has no .env; the value is never connected to.
process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const { jobFacts } = await import("./runs.js");
type JobFactsRow = Parameters<typeof jobFacts>[0];

const at = new Date("2026-12-01T09:00:00Z");
const row = (kind: string, provider: string | null): JobFactsRow => ({
  context: null,
  id: "job-1",
  kind,
  status: "succeeded",
  userId: "space-1",
  runnerAccountId: null,
  provider,
  model: "default",
  reasoningEffort: null,
  executionMode: "native",
  networkAccess: true,
  delivery: "local_only",
  accessMode: "workspace_write",
  unattended: false,
  folderLabel: null,
  repoPath: "",
  externalRoot: null,
  events: [],
  repoUrl: null,
  branch: "",
  turns: 1,
  toolCalls: 0,
  tokensIn: 10,
  tokensOut: 2,
  maxTurns: null,
  maxToolCalls: 0,
  maxMinutes: null,
  evidence: {},
  results: [],
  deviceId: "device-1",
  device: { name: "Studio" },
  parentJobId: null,
  createdAt: at,
  startedAt: at,
  finishedAt: at,
});

test("a code job names every coding agent as its engine, with the agent's own label", () => {
  for (const engine of CODE_ENGINES) {
    const facts = jobFacts(row("code", engine));
    assert.equal(facts.engine, engine, engine);
    assert.equal(facts.engineName, ENGINE_LABELS[engine], engine);
    assert.equal(facts.provider, null, `${engine} is the engine, not a provider of Ensemble's agent`);
  }
});

test("a cloud run's agent is named the same way", () => {
  for (const agent of CLOUD_AGENTS) assert.equal(jobFacts(row("code", agent)).engine, agent);
});

test("Ensemble's own agent keeps its model provider", () => {
  const code = jobFacts(row("code", "openai"));
  assert.deepEqual({ engine: code.engine, engineName: code.engineName, provider: code.provider }, { engine: "ensemble", engineName: "Ensemble agent", provider: "openai" });
  const none = jobFacts(row("code", null));
  assert.deepEqual({ engine: none.engine, provider: none.provider }, { engine: "ensemble", provider: null });
});

test("research is Ensemble's agent even when its provider shares an engine's id", () => {
  const facts = jobFacts(row("research", "gemini-cli"));
  assert.deepEqual({ engine: facts.engine, engineName: facts.engineName, provider: facts.provider }, { engine: "ensemble", engineName: "Ensemble agent", provider: "gemini-cli" });
});
