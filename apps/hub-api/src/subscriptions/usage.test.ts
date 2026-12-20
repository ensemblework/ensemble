import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SubscriptionAgent, type UsageWindow } from "@ensemble/shared-types";
import { copilotLimits } from "./copilot.js";
import { cursorCliToken, cursorLimits } from "./usage-cursor.js";
import { grokLimits, grokSignIn } from "./usage-grok.js";
import { kimiAuth, kimiLimits } from "./usage-kimi.js";
import { openCodeGoKeys, openCodeGoLimits, storedGoKey } from "./usage-opencode.js";
import { tokenClaims, windowLabel } from "./usage-signin.js";
import { planUsageView, runSpans } from "./usage-view.js";
import { cleanUsage, usageFields } from "./detect.js";
import { watchPlanUsage } from "../workspace/plan-usage.js";

const NOW = new Date("2026-11-30T13:00:00Z");

test("Copilot's quotas: premium requests (or AI credits) for the month with their counts, unlimited ones left out, a reset that is not ahead read from GitHub's rule", () => {
  const windows = copilotLimits(
    {
      quotaSnapshots: {
        chat: { isUnlimitedEntitlement: true, entitlementRequests: 0, usedRequests: 0, remainingPercentage: 100 },
        premium_interactions: { isUnlimitedEntitlement: false, entitlementRequests: 300, usedRequests: 156, remainingPercentage: 48, resetDate: "2026-11-30T12:59:00Z" },
      },
    },
    NOW,
  );
  assert.deepEqual(windows, [{ id: "premium_interactions", label: "Monthly premium requests", kind: "monthly", usedPercent: 52, resetsAt: "2026-12-01T00:00:00.000Z", used: 156, limit: 300, unit: "premium requests" }]);
  const credits = copilotLimits({ quotaSnapshots: { premium_interactions: { entitlementRequests: 1_000_000, usedRequests: 538_000, remainingPercentage: 46.2, tokenBasedBilling: true, resetDate: "2026-11-30T12:00:00Z" } } }, NOW);
  assert.equal(credits[0]!.label, "Monthly AI credits");
  assert.equal(credits[0]!.unit, "AI credits");
  assert.equal(credits[0]!.resetsAt, undefined, "a credit-billed plan's reset is not guessed");
  const free = copilotLimits({ quotaSnapshots: { chat: { entitlementRequests: 50, usedRequests: 50, resetDate: "2026-12-14T00:00:00Z" }, completions: { entitlementRequests: 2000, usedRequests: 100 } } }, NOW);
  assert.deepEqual(free.map((row) => [row.id, row.usedPercent, row.resetsAt]), [["chat", 100, "2026-12-14T00:00:00.000Z"], ["completions", 5, "2026-12-01T00:00:00.000Z"]]);
  assert.deepEqual(copilotLimits(null), []);
});

test("Grok: xAI's own sign-in from auth.json, then its billing period as one window", () => {
  const fresh = new Date(Date.now() + 3_600_000).toISOString();
  const file = JSON.stringify({ "https://other.example::x": { key: "other" }, "https://auth.x.ai::b1a00492": { key: "xai-token", user_id: "u1", expires_at: fresh }, "https://auth.x.ai::api": { key: "k", auth_mode: "api_key" } });
  assert.deepEqual(grokSignIn(file), { token: "xai-token", userId: "u1", expiresAtMs: Date.parse(fresh) });
  assert.equal(grokSignIn(JSON.stringify({ "https://auth.x.ai": {} , "https://other.example": { key: "other" } })), null, "another issuer only when xAI's own is absent");
  assert.equal(grokSignIn("not json"), null);
  const weekly = grokLimits({ config: { creditUsagePercent: 37, subscriptionTier: "SuperGrok", currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", start: "2026-11-28T00:00:00Z", end: "2026-12-05T00:00:00Z" } } });
  assert.deepEqual(weekly, { plan: "SuperGrok", limits: [{ id: "credits", label: "Weekly limit", kind: "weekly", usedPercent: 37, resetsAt: "2026-12-05T00:00:00.000Z", minutes: 10_080 }] });
  assert.equal(grokLimits({ config: { currentPeriod: { type: "USAGE_PERIOD_TYPE_MONTHLY", start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" } } }).limits[0]!.usedPercent, 0, "Grok leaves a zero out");
  assert.equal(grokLimits({ monthlyLimit: { val: "50" }, used: { val: "12.5" }, billingPeriodEnd: "2026-12-01T00:00:00Z" }).limits[0]!.usedPercent, 25, "a monthly spend against its limit");
  assert.deepEqual(grokLimits({}).limits, []);
});

test("Kimi: the default sign-in file or the one the CLI names for its own address, and the 5-hour, weekly and monthly windows", () => {
  assert.deepEqual(kimiAuth("", {}), { tokenName: "kimi-code", usageUrl: "https://api.kimi.com/coding/v1/usages" });
  const own = kimiAuth('[providers."managed:kimi-code"]\nbase_url = "https://kimi.example/v1/"\n', {});
  assert.match(own.tokenName, /^kimi-code-env-[0-9a-f]{16}$/);
  assert.equal(own.usageUrl, "https://kimi.example/v1/usages");
  const windows = kimiLimits({
    usage: { limit: "100", remaining: "60", resetTime: "2026-12-04T00:00:00Z" },
    limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { limit: 50, used: 10, resetTime: "2026-11-30T15:00:00Z" } }],
    usages: { limit_month_total: { used_ratio: "0.125", reset_time: "2026-12-01T00:00:00Z" } },
  });
  assert.deepEqual(windows.map((row) => [row.label, row.kind, row.usedPercent]), [["5-hour limit", "session", 20], ["Weekly limit", "weekly", 40], ["Monthly limit", "monthly", 12.5]]);
});

test("OpenCode Go: keys for OpenCode's own console only, and the 5-hour, weekly and monthly windows", async () => {
  assert.equal(storedGoKey(JSON.stringify({ type: "key", key: " go-1 ", metadata: { server: "https://opencode.ai/console/" } })), "go-1");
  assert.equal(storedGoKey(JSON.stringify({ type: "key", key: "self", metadata: { server: "https://console.example.com" } })), null, "a self-hosted console's key is not OpenCode's");
  assert.equal(storedGoKey(JSON.stringify({ type: "oauth", key: "x" })), null);
  const home = mkdtempSync(join(tmpdir(), "ens-opencode-"));
  try {
    mkdirSync(join(home, ".local", "share", "opencode"), { recursive: true });
    writeFileSync(join(home, ".local", "share", "opencode", "auth.json"), JSON.stringify({ "opencode-go": { type: "api", key: "go-file" }, anthropic: { type: "oauth" } }));
    assert.deepEqual(await openCodeGoKeys({}, home), ["go-file"]);
    assert.deepEqual(await openCodeGoKeys({ OPENCODE_API_KEY: "env" }, join(home, "nowhere")), ["env"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  const windows = openCodeGoLimits({ usage: { rolling: { percent: 12, resetsAt: "2026-11-30T17:00:00Z" }, weekly: { percent: 40, resetsAt: "2026-12-04T00:00:00Z" }, monthly: { percent: 8, resetsAt: "2026-12-15T00:00:00Z" } } });
  assert.deepEqual(windows.map((row) => [row.id, row.kind, row.usedPercent]), [["rolling", "session", 12], ["weekly", "weekly", 40], ["monthly", "monthly", 8]]);
});

test("Cursor: the token from cursor-agent's file (or the keyring it names), and the billing cycle overall and per pool", () => {
  assert.equal(cursorCliToken(JSON.stringify({ accessToken: "tok" })), "tok");
  assert.equal(cursorCliToken(JSON.stringify({ storedIn: "os-secret-store" })), "keyring");
  assert.equal(cursorCliToken("{"), null);
  const start = Date.parse("2026-11-15T00:00:00Z");
  const end = Date.parse("2026-12-15T00:00:00Z");
  const windows = cursorLimits({ billingCycleStart: String(start), billingCycleEnd: String(end), planUsage: { totalPercentUsed: 33, autoPercentUsed: 20, apiPercentUsed: 61 } });
  assert.deepEqual(windows.map((row) => [row.id, row.label, row.scope ?? null, row.usedPercent, row.resetsAt]), [
    ["total", "Monthly limit", null, 33, "2026-12-15T00:00:00.000Z"],
    ["auto", "Monthly · Cursor models", "Cursor models", 20, "2026-12-15T00:00:00.000Z"],
    ["api", "Monthly · Other models", "Other models", 61, "2026-12-15T00:00:00.000Z"],
  ]);
  const claims = Buffer.from(JSON.stringify({ sub: "auth0|1", exp: 1_900_000_000 })).toString("base64url");
  assert.deepEqual(tokenClaims(`h.${claims}.s`), { exp: 1_900_000_000, sub: "auth0|1" });
  assert.equal(windowLabel(300), "5-hour limit");
  assert.equal(windowLabel(24 * 60), "Daily limit");
});

test("a reader's answer as the agent's fields: windows, or why there are none; agents with no source say so", () => {
  const window: UsageWindow = { id: "w", label: "Weekly limit", usedPercent: 3, kind: "weekly" };
  assert.deepEqual(Object.keys(usageFields({ limits: [window], usageNote: null, plan: "Go" })).sort(), ["limits", "limitsAt", "plan", "usageNote"]);
  assert.equal(usageFields({ limits: [], usageNote: "Switch your xAI account to Privacy Mode to see Grok's usage." }).usageNote, "Switch your xAI account to Privacy Mode to see Grok's usage.");
  assert.match(usageFields(null, "gemini-cli").usageNote ?? "", /Gemini CLI does not report/);
  // One odd window never costs the agent its place in the computer's list: the web drops an agent that does not parse.
  const odd = cleanUsage([{ id: "w", label: "Weekly limit", usedPercent: 3, minutes: 9_000_000 }, { id: "", label: "", usedPercent: 400 }], "x".repeat(300));
  assert.deepEqual(odd.limits, [{ id: "w", label: "Weekly limit", usedPercent: 3 }]);
  assert.equal(odd.usageNote?.length, 200);
  assert.ok(SubscriptionAgent.safeParse(agent({ ...odd, limitsAt: "now" })).success);
  const many = cleanUsage([
    { id: "five_hour", label: "5-hour limit", usedPercent: 10 },
    ...["A", "B", "C", "D", "E"].map((name, index) => ({ id: `m${name}`, label: `Weekly ${name} limit`, usedPercent: index * 10, scope: name })),
    { id: "seven_day", label: "Weekly limit", usedPercent: 20 },
  ], null);
  assert.deepEqual(many.limits!.map((row) => row.id), ["five_hour", "mB", "mC", "mD", "mE", "seven_day"], "at most six, plan-wide first and then the most used, in the agent's order");
});

const agent = (over: Partial<SubscriptionAgent>): SubscriptionAgent => ({ id: "claude-code", via: "cli", version: "2.1", signedIn: true, models: [], checkedAt: "2026-11-30T12:00:00.000Z", ...over });

test("the web's view: one entry per plan account (the freshest reading), the most used first, with Ensemble's runs' share", () => {
  const session = (usedPercent: number): UsageWindow => ({ id: "five_hour", label: "5-hour limit", usedPercent, kind: "session", minutes: 300, resetsAt: "2026-11-30T15:00:00.000Z" });
  const computers = [
    { id: "mac", name: "Mac", agents: [agent({ limits: [session(40)], limitsAt: "2026-11-30T12:00:00.000Z" }), agent({ id: "gemini-cli", usageNote: "Gemini CLI does not report its plan's usage to other apps." }), agent({ id: "codex", signedIn: false })] },
    // The same Claude account on a second computer, read later: it wins, once.
    { id: "pc", name: "PC", agents: [agent({ limits: [session(44)], limitsAt: "2026-11-30T12:30:00.000Z", plan: "max" }), agent({ id: "copilot-cli", account: "mira", limits: [{ id: "premium_interactions", label: "Monthly premium requests", usedPercent: 90, kind: "monthly", resetsAt: "2026-12-01T00:00:00.000Z", used: 270, limit: 300, unit: "premium requests" }] })] },
  ];
  const copilotRun = (account: string, deviceId: string) => ({ deviceId, planUsage: { agent: "copilot-cli", account, before: [{ id: "premium_interactions", label: "Monthly premium requests", usedPercent: 80, resetsAt: "2026-12-01T00:00:00.000Z", used: 240 }], after: [{ id: "premium_interactions", label: "Monthly premium requests", usedPercent: 82, resetsAt: "2026-12-01T00:00:00.000Z", used: 246 }], startedAt: "2026-11-30T09:00:00.000Z", endedAt: "2026-11-30T09:10:00.000Z" } });
  const runs = runSpans([
    { deviceId: "mac", planUsage: { agent: "claude-code", before: [session(30)], after: [session(36)], startedAt: "2026-11-30T11:00:00.000Z", endedAt: "2026-11-30T11:20:00.000Z" } },
    // Another Copilot account, on this computer and on one not listed: never this plan's.
    copilotRun("someone-else", "pc"),
    copilotRun("mira", "elsewhere"),
    copilotRun("mira", "pc"),
    { deviceId: "mac", planUsage: null },
    { deviceId: null, planUsage: { agent: "claude-code", before: [session(1)], after: [session(99)], startedAt: "2026-11-30T11:00:00.000Z", endedAt: "2026-11-30T11:20:00.000Z" } },
  ]);
  const plans = planUsageView(computers, runs);
  assert.deepEqual(plans.map((plan) => [plan.agent, plan.computer.id]), [["copilot-cli", "pc"], ["claude-code", "pc"], ["gemini-cli", "mac"]], "the most used first; a signed-out agent is left out");
  const claude = plans.find((plan) => plan.agent === "claude-code")!;
  assert.equal(claude.plan, "max");
  assert.deepEqual(claude.windows[0]!.ensemble, { points: 6, runs: 1 });
  assert.equal(plans.find((plan) => plan.agent === "gemini-cli")!.note, "Gemini CLI does not report its plan's usage to other apps.");
  assert.equal(plans.find((plan) => plan.agent === "copilot-cli")!.usagePage, "https://github.com/settings/billing");
  assert.deepEqual(plans.find((plan) => plan.agent === "copilot-cli")!.windows[0]!.ensemble, { points: 2, used: 6, runs: 1 }, "only this account's runs on its own computers");
});

test("a Claude Code on its own endpoint, or a Codex on its own model provider, links to no plan usage page", () => {
  const plans = planUsageView([{ id: "mac", name: "Mac", agents: [
    agent({ plan: "Custom endpoint", endpoint: "gateway", usageNote: "Claude Code runs through its own endpoint here: no plan limits." }),
    agent({ id: "codex", plan: "own model provider", usageNote: "Codex runs on an API key or its own model provider here: no plan limits." }),
  ] }], runSpans([]));
  assert.deepEqual(plans.map((plan) => [plan.agent, plan.plan, plan.usagePage]), [["codex", "own model provider", null], ["claude-code", "Custom endpoint", null]]);
});

test("a run's plan readings: one as it starts and one as it ends; none for an agent without a source, or when a reading is missing", async () => {
  const readings = [[{ id: "five_hour", label: "5-hour limit", usedPercent: 10, resetsAt: "2026-11-30T15:00:00.000Z" }], [{ id: "five_hour", label: "5-hour limit", usedPercent: 14, resetsAt: "2026-11-30T15:00:00.000Z" }]];
  const asked: string[] = [];
  const watch = watchPlanUsage("claude-code", async (id) => {
    asked.push(id);
    return readings.shift() ?? null;
  })!;
  const usage = await watch.finish();
  assert.deepEqual(asked, ["claude-code", "claude-code"]);
  assert.equal(usage?.before[0]!.usedPercent, 10);
  assert.equal(usage?.after[0]!.usedPercent, 14);
  assert.equal(await watch.finish(), usage, "the reading after is taken once");
  assert.equal(watchPlanUsage("gemini-cli"), null);
  assert.equal(watchPlanUsage("ensemble"), null);
  assert.equal(await watchPlanUsage("codex", async () => null)!.finish(), null);
});

test("sign-in readers send the token only to their vendor and refuse to follow a redirect", async () => {
  const { askVendor } = await import("./usage-signin.js");
  const seen: IncomingMessage[] = [];
  const server: Server = createServer((request, response) => {
    seen.push(request);
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "/elsewhere" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const answer = await askVendor(`http://127.0.0.1:${port}/usage`, { headers: { Authorization: "Bearer secret" } });
    assert.deepEqual(answer, { status: 200, body: { ok: true } });
    await assert.rejects(askVendor(`http://127.0.0.1:${port}/redirect`, { headers: { Authorization: "Bearer secret" } }));
    assert.deepEqual(seen.map((request) => request.url), ["/usage", "/redirect"], "the redirect was not followed with the token");
  } finally {
    server.close();
  }
});
