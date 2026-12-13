import assert from "node:assert/strict";
import test from "node:test";
import { CLOUD_AGENTS, CODE_ENGINES, ENGINE_LABELS } from "@ensemble/shared-types";

// The module pulls in the API config. A unit run has no .env; the value is never connected to.
process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const { cloudOf, jobFacts } = await import("./runs.js");
const { cloudTotals } = await import("../cloud/computer/run.js");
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

test("every coding agent's run separates the model it was asked for from the one it reported", () => {
  for (const engine of CODE_ENGINES) {
    const asked = { ...row("code", engine), model: "gpt-6", reasoningEffort: "high" };
    const silent = jobFacts({ ...asked, events: [{ kind: "engine", data: { model: null, requested: "gpt-6", observed: {} } }] });
    assert.deepEqual(silent.requested, { model: "gpt-6", effort: "high", context: null, fast: false }, engine);
    assert.equal(silent.reported.model, null, `${engine}: an agent that reported nothing reports no model`);
    assert.equal(silent.modelUsed, null, `${engine}: the asked-for model is never the answer`);
    const told = jobFacts({ ...asked, events: [{ kind: "engine", data: { model: "gpt-6-1201", observed: { model: "gpt-6-1201", effort: "medium" } } }] });
    assert.equal(told.reported.model, "gpt-6-1201", engine);
    assert.equal(told.reported.effort, "medium", engine);
    assert.equal(told.modelUsed, "gpt-6-1201", engine);
    // A paired computer's report on the job wins over the events.
    assert.equal(jobFacts({ ...asked, observedSettings: { model: "gpt-6-mini" } }).reported.model, "gpt-6-mini", engine);
  }
  const fromDefault = jobFacts(row("code", "codex"));
  assert.equal(fromDefault.requested.model, null, "the agent's own default is no requested model");
});

test("a cloud run says which cloud, how it stands and the model it skipped, for every cloud agent", () => {
  const started = "2026-12-01T09:00:00Z";
  for (const agent of CLOUD_AGENTS) {
    const state = { agent, ref: "r1", url: "https://example.com/run", status: "finished", repo: "o/r", branch: "fix", pullRequest: null, model: null, modelSkipped: "gpt-6", startedAt: started, syncedAt: started };
    const facts = jobFacts({ ...row("code", agent), model: "gpt-6", cloud: state, tokensIn: 0, tokensOut: 0 });
    assert.equal(facts.cloud?.agent, agent);
    assert.equal(facts.cloud?.status, "finished");
    assert.equal(facts.cloud?.modelSkipped, "gpt-6");
    assert.equal(facts.reported.model, null, `${agent}: a skipped model was not run`);
    assert.equal(facts.usage.tokensIn, null, `${agent}: a cloud vendor reports no tokens`);
    assert.equal(facts.usage.tokensFrom, null);
    const took = jobFacts({ ...row("code", agent), cloud: { ...state, model: "gpt-6", modelSkipped: null } });
    assert.equal(took.reported.model, "gpt-6", `${agent}: the model the vendor took is reported`);
    // Before its computer read any state, the assignment still names the cloud.
    assert.deepEqual(cloudOf({ cloud: null, context: { cloudRun: { agent } } })?.status, null);
    assert.equal(cloudOf({ cloud: null, context: { cloudRun: { agent } } })?.agent, agent);
  }
  assert.equal(cloudOf({ cloud: null, context: null }), null);
});

test("cloud completion carries the vendor's model and says tokens were not read", () => {
  const state = { agent: "codex" as const, ref: "r1", url: null, status: "finished" as const, model: "gpt-6", startedAt: "x", syncedAt: "x" };
  assert.deepEqual(cloudTotals(state, undefined), { files: [], model: "gpt-6", tokensReported: false });
  assert.deepEqual(cloudTotals({ ...state, model: null }, [{ path: "a.ts", added: 1, removed: 0 }]), { files: [{ path: "a.ts", added: 1, removed: 0 }], model: null, tokensReported: false });
});

test("token counts: zero read is zero, nothing read is null, and older runs count zero as nothing read", () => {
  const engine = row("code", "claude-code");
  assert.deepEqual([jobFacts({ ...engine, tokensIn: 0, tokensOut: 0, evidence: { tokensReported: true } }).usage.tokensIn, jobFacts({ ...engine, tokensIn: 0, tokensOut: 0, evidence: { tokensReported: true } }).usage.tokensFrom], [0, "agent"]);
  assert.equal(jobFacts({ ...engine, tokensIn: 0, tokensOut: 0, evidence: { tokensReported: false } }).usage.tokensIn, null);
  assert.equal(jobFacts({ ...engine, tokensIn: 0, tokensOut: 0 }).usage.tokensIn, null);
  assert.equal(jobFacts(engine).usage.tokensIn, 10);
  assert.equal(jobFacts(row("code", "openai")).usage.tokensFrom, "model");
});

test("billing: plans, API keys, Ensemble credits, this computer, and agents Ensemble cannot tell", () => {
  const billing = (kind: string, provider: string) => jobFacts(row(kind, provider)).usage.billing;
  for (const engine of ["claude-code", "codex", "copilot-cli", "cursor-agent", "antigravity", "kimi-code"]) assert.equal(billing("code", engine), "plan", engine);
  for (const engine of ["grok-cli", "opencode", "gemini-cli", "mistral-vibe", "qwen-code"].filter((id) => (CODE_ENGINES as readonly string[]).includes(id))) assert.equal(billing("code", engine), "unknown", engine);
  assert.equal(billing("research", "openai"), "api");
  assert.equal(billing("research", "ensemble"), "ensemble");
  assert.equal(billing("research", "ollama"), "local");
  assert.equal(jobFacts({ ...row("code", "claude-code"), evidence: { costUsd: 0.4 } }).usage.costFrom, "agent");
  assert.equal(jobFacts({ ...row("research", "openai"), evidence: { costUsd: 0.4 } }).usage.costFrom, "estimate");
});
