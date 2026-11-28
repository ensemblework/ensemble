import assert from "node:assert/strict";
import test from "node:test";
import { costText, money, spentText } from "./usage-cost";

test("one precision rule: cents from a cent up, two significant digits below", () => {
  assert.equal(money(0.0123), "$0.01");
  assert.equal(money(1.5), "$1.50");
  assert.equal(money(0.00333), "$0.0033");
  assert.equal(money(0.0005), "$0.0005");
  assert.equal(money(0), "$0");
  assert.equal(money(0.00000004), "under $0.0001");
});

test("a missing price is named as such, and a partly priced total says so", () => {
  assert.equal(costText("openai", { estimatedUsd: null }), "No price for this model");
  assert.equal(costText("google", { estimatedUsd: 0.05 }), "$0.05");
  assert.equal(spentText({ estimatedUsd: 0.05, unpriced: 3 }, false), "$0.05 + 3 unpriced");
  assert.equal(spentText({ estimatedUsd: null, unpriced: 1 }, false), "1 unpriced call");
  assert.equal(spentText({ estimatedUsd: null, unpriced: 0 }, false), "No dollar cost");
});

test("plans, local and included models are never priced; credits only where they count", () => {
  assert.equal(costText("claude-code", { estimatedUsd: null, credits: 4 }), "Your AI plan");
  assert.equal(costText("copilot-cli", { estimatedUsd: null, credits: 1 }), "1 credit");
  assert.equal(costText("ollama", { estimatedUsd: null }), "Local model");
  assert.equal(costText("ensemble", { estimatedUsd: null, credits: 12 }), "12 credits");
  assert.equal(spentText({ estimatedUsd: 0.1, credits: 12 }, false), "$0.10");
  assert.equal(spentText({ estimatedUsd: 0.1, credits: 12 }, true), "$0.10 · 12 credits");
});
