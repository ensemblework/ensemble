import assert from "node:assert/strict";
import test from "node:test";
import { CODE_ENGINES } from "@ensemble/shared-types";
import { billingOf, callCost, estimateUsd, shownCost } from "./pricing.js";

test("current Gemini flash-lite price is used for metrics", () => {
  const cost = estimateUsd("gemini-3.5-flash-lite", 1_000_000, 1_000_000);
  assert.equal(cost, 2.8);
});

test("unknown models stay unpriced", () => {
  assert.equal(estimateUsd("gemini-2.0-flash", 100, 100), null);
});

test("gemini 2.5 list prices used by the branch desk", () => {
  assert.equal(estimateUsd("gemini-2.5-flash", 1_000_000, 1_000_000), 0.75);
  assert.equal(estimateUsd("gemini-2.5-pro", 1_000_000, 0), 1.25);
});

test("only usage billed to an API key is priced in dollars; a plan run is never priced at list prices", () => {
  const usage = { model: "gemini-2.5-flash", tokensIn: 1_000_000, tokensOut: 1_000_000 };
  for (const engine of CODE_ENGINES) assert.notEqual(billingOf(engine), "api", `${engine} is no API key Ensemble holds`);
  assert.equal(shownCost({ ...usage, provider: "codex" }).estimatedUsd, null);
  assert.equal(shownCost({ ...usage, provider: "codex", reportedUsd: 2 }).estimatedUsd, null, "a plan run shows no dollars even when the agent reports some");
  assert.equal(shownCost({ ...usage, provider: "claude-code", reportedUsd: 2 }).estimatedUsd, null);
  assert.ok((shownCost({ ...usage, provider: "google" }).estimatedUsd ?? 0) > 0);
  assert.equal(shownCost({ ...usage, provider: "google", reportedUsd: 2 }).estimatedUsd, 2);
  assert.equal(callCost("cursor-agent", "gpt-5", 100, 100).estimatedUsd, null);
});

test("an agent Ensemble cannot tell the billing of gets its own reported dollars and never a list-price estimate", () => {
  for (const [provider, model] of [["gemini-cli", "gemini-2.5-flash"], ["qwen-code", "qwen-flash"]] as const) {
    assert.equal(billingOf(provider), "unknown");
    assert.equal(shownCost({ provider, model, tokensIn: 1_000_000, tokensOut: 1_000_000 }).estimatedUsd, null, provider);
    assert.equal(shownCost({ provider, model, tokensIn: 1_000_000, tokensOut: 1_000_000, reportedUsd: 0.3 }).estimatedUsd, 0.3, provider);
  }
  assert.equal(billingOf("ensemble"), "ensemble");
  assert.equal(billingOf("ollama"), "local");
  assert.equal(billingOf("anthropic"), "api");
});
