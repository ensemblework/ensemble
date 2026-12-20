import "../ui-test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AgentPicker, agentOptions } from "../agent/agent-picker";
import type { PlanUsageView } from "@/lib/api";
import { countText, percentText, resetIn, resetWhen } from "@/lib/plan-usage";
import { PlanCard, PlanUsageSection, PlanUsageStrip, runUsageText } from "./plan-usage";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

function view(checkedAt: string): PlanUsageView {
  const cursorReset = at(2 * 24 * HOUR);
  return {
    computers: [
      { id: "mac", name: "Studio Mac", refresh: true },
      { id: "old", name: "Old laptop", refresh: false },
    ],
    plans: [
      {
        agent: "claude-code",
        label: "Claude",
        plan: "max",
        account: null,
        computer: { id: "mac", name: "Studio Mac" },
        checkedAt,
        usagePage: "https://claude.ai/settings/usage",
        note: null,
        windows: [
          { id: "five_hour", label: "5-hour limit", usedPercent: 42, kind: "session", minutes: 300, resetsAt: at(2 * HOUR + 48 * 60_000 + 30_000), ensemble: { points: 6, runs: 2 } },
          { id: "seven_day", label: "Weekly limit", usedPercent: 59, kind: "weekly", minutes: 10_080, resetsAt: at(4 * 24 * HOUR + 6 * HOUR + 30_000), ensemble: { points: 0, runs: 0 } },
        ],
      },
      {
        agent: "copilot-cli",
        label: "GitHub Copilot",
        plan: null,
        account: "mira",
        computer: { id: "old", name: "Old laptop" },
        checkedAt,
        usagePage: "https://github.com/settings/billing",
        note: null,
        windows: [{ id: "premium_interactions", label: "Monthly premium requests", usedPercent: 91, kind: "monthly", resetsAt: at(10 * 24 * HOUR), used: 273, limit: 300, unit: "premium requests", ensemble: null }],
      },
      { agent: "gemini-cli", label: "Gemini", plan: null, account: null, computer: { id: "mac", name: "Studio Mac" }, checkedAt: null, usagePage: null, note: "Gemini CLI does not report its plan's usage to other apps.", windows: [] },
      {
        agent: "cursor-agent", label: "Cursor", plan: null, account: null, computer: { id: "mac", name: "Studio Mac" },
        checkedAt, usagePage: null, note: null,
        windows: [
          { id: "overall", label: "Weekly limit", usedPercent: 0.4, kind: "weekly", resetsAt: cursorReset, ensemble: null },
          { id: "auto", label: "Weekly · Cursor models", scope: "Cursor models", usedPercent: 85, kind: "weekly", resetsAt: cursorReset, ensemble: null },
        ],
      },
      { agent: "codex", label: "ChatGPT", plan: "own model provider", account: null, computer: { id: "mac", name: "Studio Mac" }, checkedAt, usagePage: "https://chatgpt.com/codex/settings/usage", note: "Codex runs on an API key or its own model provider here: no plan limits.", windows: [] },
    ],
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  return {
    host,
    render: () => act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)),
    done: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

test("words for plan usage: time left, when it resets, a sliver, counts and a run's share", () => {
  const now = Date.parse("2026-11-30T13:00:00Z");
  assert.equal(resetIn("2026-11-30T15:48:00Z", now), "2h 48m");
  assert.equal(resetIn("2026-12-04T19:00:00Z", now), "4d 6h");
  assert.equal(resetIn("2026-11-30T13:35:00Z", now), "35m");
  assert.equal(resetIn("2026-11-30T12:00:00Z", now), "now");
  assert.equal(resetIn(undefined, now), null);
  assert.match(resetWhen("2026-11-30T15:48:00Z", now) ?? "", /^today /);
  assert.equal(percentText(0.4), "<1%");
  assert.equal(percentText(41.6), "42%");
  assert.equal(countText({ used: 538_000, limit: 1_000_000, unit: "AI credits" }), "538K of 1M AI credits");
  assert.equal(
    runUsageText({ agent: "claude-code", startedAt: "", endedAt: "", changes: [{ id: "a", label: "5-hour limit", kind: "session", points: 3, startedOver: false }, { id: "b", label: "Weekly limit", kind: "weekly", points: 0.4, startedOver: false }] }),
    "5-hour 3% · Weekly <1%",
  );
  assert.equal(runUsageText({ agent: "copilot-cli", startedAt: "", endedAt: "", changes: [{ id: "p", label: "Monthly premium requests", kind: "monthly", points: 2, startedOver: false, used: 6, unit: "premium requests" }] }), "6 premium requests");
});

test("the strip pairs each plan with its most-used window and opens the full roster", async () => {
  const original = globalThis.fetch;
  const asked: string[] = [];
  const refreshed: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/subscriptions/usage") {
      asked.push(url.search);
      return json(view(at(-20 * 60_000)));
    }
    if (url.pathname === "/api/subscriptions/usage/refresh") {
      refreshed.push((JSON.parse(String(init?.body)) as { deviceId: string }).deviceId);
      return json({ sent: true }, 202);
    }
    return json({});
  }) as typeof fetch;
  const app = mount(<PlanUsageStrip deviceId="mac" />);
  try {
    await app.render();
    for (let tries = 0; tries < 40 && !app.host.querySelector('[data-testid="plan-usage-strip"]'); tries += 1) await settle();
    assert.equal(asked[0], "?deviceId=mac", "the strip reads the computer the tab shows");
    const strip = app.host.querySelector('[data-testid="plan-usage-strip"]')!;
    const claude = strip.querySelector('[data-plan="claude-code"]')!;
    assert.equal(claude.textContent, "Claude59%");
    assert.equal(claude.querySelector('[role="meter"]')?.getAttribute("aria-valuenow"), "59");
    assert.ok(!strip.querySelector('[data-plan="gemini-cli"]'), "a plan without usage is not in the strip");
    assert.match(strip.getAttribute("aria-label") ?? "", /Claude, Weekly limit, 59% used/);
    assert.match(strip.getAttribute("aria-label") ?? "", /Cursor, Weekly · Cursor models, 85% used/);
    await settle();
    assert.deepEqual(refreshed, ["mac"], "a reading older than five minutes is read again where the computer can, never on an older one");
    await act(async () => (strip as HTMLButtonElement).click());
    await settle();
    const roster = document.querySelector('[data-testid="plan-usage-roster"]')!;
    assert.equal(roster.getAttribute("role"), "dialog");
    assert.equal(strip.getAttribute("aria-expanded"), "true");
    assert.equal(document.activeElement, roster.querySelector('[data-testid="plan-usage-refresh"]'));
    const session = roster.querySelector('[data-usage-window="five_hour"]')!;
    assert.match(session.querySelector("time")?.textContent ?? "", /Resets (today|tomorrow) /);
    assert.equal(session.querySelector("time")?.title, "In 2h 48m");
    assert.equal(roster.querySelectorAll('[data-plan="claude-code"] time').length, 2, "distinct reset times stay with their windows");
    assert.match(session.textContent ?? "", /6% through Ensemble/);
    assert.ok(session.querySelector("[data-usage-ensemble]"), "the part through Ensemble is drawn apart");
    const copilot = roster.querySelector('[data-plan="copilot-cli"]')!;
    assert.match(copilot.textContent ?? "", /273 of 300 premium requests/);
    assert.ok(copilot.querySelector(".text-danger"), "over 90% reads as nearly spent");
    const cursor = roster.querySelector('[data-plan="cursor-agent"]')!;
    assert.equal(cursor.querySelectorAll("time").length, 1, "a shared deadline appears once for the whole plan");
    assert.ok(!cursor.querySelector("[data-usage-window] time"));
    assert.equal(cursor.querySelector('[aria-label="Weekly limit"]')?.getAttribute("aria-valuetext"), "<1% used");
    assert.ok(cursor.querySelector(".text-warn"));
    const gemini = roster.querySelector('[data-plan="gemini-cli"]')!;
    assert.match(gemini.textContent ?? "", /does not report its plan's usage to other apps/);
    const chatgpt = roster.querySelector('[data-plan="codex"]')!;
    assert.equal(chatgpt.querySelector("[data-plan-note]")?.textContent, "Own model provider · No plan limits");
    assert.doesNotMatch(chatgpt.querySelector("header")?.textContent ?? "", /Own model provider/);
    assert.equal(chatgpt.querySelector("button"), null);
    assert.equal(chatgpt.querySelector("a")?.getAttribute("href"), "https://chatgpt.com/codex/settings/usage");
    assert.equal(roster.querySelector('a[href="/metrics"]')?.textContent, "All plans in Metrics");
    await act(async () => roster.querySelector<HTMLButtonElement>('[data-testid="plan-usage-refresh"]')!.click());
    assert.deepEqual(refreshed, ["mac", "mac", "old"], "manual refresh still asks every computer in the reading");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(strip.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, strip);
  } finally {
    app.done();
    globalThis.fetch = original;
  }
});

test("the compact agent picker shows both Cursor windows under its chip with one shared reset", async () => {
  const checkedAt = new Date().toISOString();
  const cursor = view(checkedAt).plans.find((plan) => plan.agent === "cursor-agent")!;
  const found = { signedIn: true, via: "cli", version: null, models: [], checkedAt };
  const agents = agentOptions({ capabilities: { agents: [
    { ...found, id: "cursor-agent", limits: cursor.windows },
    { ...found, id: "claude-code", plan: "max" },
  ] } });
  const app = mount(<AgentPicker compact label="Agent and model" agents={agents} value={{ provider: "cursor-agent", model: "", effort: "default" }} onChange={() => {}} />);
  try {
    await app.render();
    await act(async () => app.host.querySelector<HTMLButtonElement>('[data-picker="agent"]')!.click());
    const picker = document.querySelector("[data-agent-picker]")!;
    assert.equal(picker.querySelector('[role="radio"][aria-checked="true"]')?.textContent, "Cursor");
    assert.doesNotMatch(picker.textContent ?? "", /Cursor plan/i);
    const usage = picker.querySelector('[data-testid="agent-usage"]')!;
    const meters = [...usage.querySelectorAll('[role="meter"]')];
    assert.deepEqual(meters.map((meter) => [meter.getAttribute("aria-label"), meter.getAttribute("aria-valuenow")]), [
      ["Weekly limit", "0.4"], ["Weekly · Cursor models", "85"],
    ]);
    assert.equal(usage.querySelectorAll("time").length, 1);
    await act(async () => picker.querySelector<HTMLButtonElement>('[role="radio"][title="Max"]')!.click());
    assert.equal(picker.querySelector('[role="radio"][aria-checked="true"]')?.textContent, "Claude Code");
    assert.match(picker.textContent ?? "", /Max/);
    assert.equal(picker.querySelector('[data-testid="agent-usage"]'), null);
  } finally {
    app.done();
  }
});

test("no-limit readings use the reported sign-in, and other notes keep their full explanation", async () => {
  const { plans } = view(new Date().toISOString());
  const claude = plans.find((plan) => plan.agent === "claude-code")!;
  const codex = plans.find((plan) => plan.agent === "codex")!;
  const claudeNote = "Claude reports no plan limits for this sign-in (an API key or a cloud provider has none).";
  const errorNote = "Claude Code did not report the plan's usage. Update Claude Code to see it here.";
  for (const [plan, expected] of [
    [{ ...codex, plan: "API key" }, "API key · No plan limits"],
    [{ ...claude, plan: null, note: claudeNote }, "No plan limits for this sign-in"],
    [{ ...claude, plan: "max", note: errorNote }, errorNote],
    [{ ...claude, plan: "Custom endpoint", note: "Claude Code runs through its own endpoint here: no plan limits.", usagePage: null }, "Custom endpoint · No plan limits"],
  ] as const) {
    const app = mount(<PlanCard plan={{ ...plan, windows: [] }} now={Date.now()} />);
    try {
      await app.render();
      assert.equal(app.host.querySelector("[data-plan-note]")?.textContent, expected);
      assert.equal(app.host.querySelector("a")?.getAttribute("href") ?? null, plan.usagePage);
      assert.equal(app.host.querySelector("button"), null);
    } finally {
      app.done();
    }
  }
});

test("Metrics shows every plan, only the plan the provider filter names, and nothing for a provider without a plan", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    return url.pathname === "/api/subscriptions/usage" ? json(view(new Date().toISOString())) : json({ sent: false });
  }) as typeof fetch;
  try {
    for (const [provider, expected] of [["all", ["claude-code", "copilot-cli", "gemini-cli", "cursor-agent", "codex"]], ["copilot-cli", ["copilot-cli"]], ["google", []]] as const) {
      const app = mount(<PlanUsageSection provider={provider} />);
      await app.render();
      for (let tries = 0; tries < 20 && expected.length && !app.host.querySelector("[data-plan]"); tries += 1) await settle();
      await settle();
      assert.deepEqual([...app.host.querySelectorAll("section[data-plan]")].map((node) => node.getAttribute("data-plan")), [...expected], provider);
      if (provider === "all") assert.match(app.host.textContent ?? "", /Studio Mac · checked/, "with plans on two computers, each names its computer");
      app.done();
    }
  } finally {
    globalThis.fetch = original;
  }
});
