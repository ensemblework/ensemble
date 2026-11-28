import assert from "node:assert/strict";
import test from "node:test";
import { creditsFor, creditsShown } from "./usage-credits";

const days = (credits: Array<number | null>) => credits.map((value) => ({ credits: value }));

test("credits show only for providers that count them and reported some", () => {
  assert.equal(creditsShown("claude-code", ["claude-code", "ensemble"], days([3, null])), false, "Claude picked: no credits, whatever else is connected");
  assert.equal(creditsShown("codex", ["codex"], days([null])), false);
  assert.equal(creditsShown("all", ["claude-code", "cursor-agent"], days([null, null])), false, "no provider with credits: no credit measure");
  assert.equal(creditsShown("all", ["claude-code", "ensemble"], days([null, 4])), true, "Ensemble's own credits");
  assert.equal(creditsShown("copilot-cli", ["copilot-cli"], days([2])), true, "Copilot counts premium requests");
  assert.equal(creditsShown("copilot-cli", ["copilot-cli"], days([null])), false, "nothing reported, nothing shown");
});

test("a row keeps credits only for a provider that counts them", () => {
  assert.equal(creditsFor("ensemble", 12), 12);
  assert.equal(creditsFor("copilot", 1), 1);
  assert.equal(creditsFor("claude-code", 12), null);
  assert.equal(creditsFor("cursor", 5), null);
  assert.equal(creditsFor("openai", 5), null);
});
