import assert from "node:assert/strict";
import { test } from "node:test";
import { planLimitText, usedUpWindow, type UsageWindow } from "./subscriptions.js";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const window = (over: Partial<UsageWindow> = {}): UsageWindow => ({ id: "five", label: "5-hour limit", usedPercent: 100, resetsAt: "2026-12-16T15:00:00Z", ...over });
const agent = (limits: UsageWindow[], limitsAt = "2026-12-16T11:50:00Z") => ({ limits, limitsAt, checkedAt: limitsAt });

test("a plan's limit in the agent's own words, and not a passing rate limit", () => {
  for (const said of ["Claude AI usage limit reached|1765897200", "You've hit your usage limit. Upgrade or try again later.", "You've hit your limit · resets 3pm", "Codex stopped: out of credits", "insufficient_quota", "Claude Code says your plan's limit is reached."]) assert.equal(planLimitText(said), true, said);
  for (const said of ["Rate limit exceeded, retrying", "HTTP 429 Too Many Requests", "Tests failed", "", null, undefined]) assert.equal(planLimitText(said), false, String(said));
});

test("a used-up window is one at 100% that has not started over, for the plan or the model named", () => {
  assert.equal(usedUpWindow(agent([window()]), null, NOW)?.label, "5-hour limit");
  assert.equal(usedUpWindow(agent([window({ usedPercent: 99.5 })]), null, NOW), null, "not used up yet");
  assert.equal(usedUpWindow(agent([window({ resetsAt: "2026-12-16T11:00:00Z" })]), null, NOW), null, "already started over");
  assert.equal(usedUpWindow(agent([window({ resetsAt: undefined })]), null, NOW)?.id, "five", "no reset time: a reading from the last hour counts");
  assert.equal(usedUpWindow(agent([window({ resetsAt: undefined })], "2026-12-16T09:00:00Z"), null, NOW), null, "an older reading with no reset time does not");
  const opus = window({ id: "opus", label: "Weekly Opus limit", scope: "Opus" });
  assert.equal(usedUpWindow(agent([opus]), "claude-code::claude-opus-4-6", NOW)?.id, "opus");
  assert.equal(usedUpWindow(agent([opus]), "claude-sonnet-4-6", NOW), null, "another model's window");
  assert.equal(usedUpWindow(agent([opus]), null, NOW), null, "the default model cannot be matched to one model's window");
  assert.equal(usedUpWindow(null, null, NOW), null);
  assert.equal(usedUpWindow({ checkedAt: "2026-12-16T11:50:00Z" }, null, NOW), null, "no readings");
});
