import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { IncludedUsage } from "@ensemble/shared-types";
import { IncludedCreditsCard, monthDays } from "./included-credits.js";
import MetricsPage from "../../app/(hub)/metrics/page.js";

(globalThis as { React?: typeof React }).React = React;

const USAGE: IncludedUsage = {
  available: true,
  models: [],
  period: "2026-10",
  resetsAt: "2026-11-01T00:00:00.000Z",
  limit: 20_000,
  used: 5_740.4,
  remaining: 14_259.6,
  paused: false,
  totals: { calls: 42, inputTokens: 1_234_000, cachedTokens: 300_000, outputTokens: 85_000, inputCredits: 4_210.3, outputCredits: 1_530.1, credits: 5_740.4 },
  byModel: [
    { model: "gpt-6-luna", label: "GPT-6 Luna", calls: 40, inputTokens: 1_000_000, cachedTokens: 300_000, outputTokens: 60_000, inputCredits: 1_210.3, outputCredits: 530.1, credits: 1_740.4 },
    { model: "gpt-6.1-sol", label: "GPT-6.1 Sol", calls: 2, inputTokens: 234_000, cachedTokens: 0, outputTokens: 25_000, inputCredits: 3_000, outputCredits: 1_000, credits: 4_000 },
  ],
  byPurpose: [
    { purpose: "Hub chat", calls: 38, credits: 5_700 },
    { purpose: "Meeting extraction", calls: 4, credits: 40.4 },
  ],
  days: [
    { day: "2026-10-03", credits: 120, calls: 4 },
    { day: "2026-10-16", credits: 0.4, calls: 1 },
  ],
};

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("the credits card: what is left, the reset day, input and output with cached tokens, models, purposes and days", async () => {
  const view = await render(<IncludedCreditsCard usage={USAGE} />);
  try {
    const card = view.host.querySelector<HTMLElement>('[data-testid="ensemble-credits"]')!;
    assert.equal(card.dataset.state, "ok");
    assert.match(card.textContent ?? "", /Ensemble credits/);
    assert.match(card.textContent ?? "", /resets Nov 1/);
    assert.match(card.textContent ?? "", /14,259of 20,000 credits left this month/);
    assert.equal(card.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"), "5740");
    assert.equal(card.querySelector('[data-testid="credits-notice"]'), null);
    const split = card.querySelector('[data-testid="credits-split"]')!.textContent ?? "";
    assert.match(split, /Input · 1\.2M tokens \(300K cached\) · 4,210 credits/);
    assert.match(split, /Output · 85K tokens · 1,530 credits/);
    const rows = Array.from(card.querySelectorAll('[data-testid="credits-by-model"] tbody tr')).map((row) => Array.from(row.children).map((cell) => cell.textContent));
    assert.deepEqual(rows, [
      ["GPT-6 Luna (2026-09-22)", "40", "1,210 credits", "530 credits", "1,740 credits"],
      ["GPT-6.1 Sol (2026-09-29)", "2", "3,000 credits", "1,000 credits", "4,000 credits"],
    ]);
    assert.match(card.querySelector('[data-testid="credits-by-purpose"]')?.textContent ?? "", /Meeting extraction4 calls · 40 credits/);
    const days = card.querySelectorAll('[data-testid="credits-per-day"] [data-day]');
    assert.equal(days.length, 31, "every day of October");
    assert.match(card.querySelector('[data-day="2026-10-16"]')?.textContent ?? "", /Oct 16: 0\.4 credits · 1 call/);
    assert.doesNotMatch(card.textContent ?? "", /\$/, "never dollars");
  } finally {
    await view.done();
  }
});

test("credits per day: only the hovered bar shows its label, a click adds none, leaving the chart hides it", async () => {
  const view = await render(<IncludedCreditsCard usage={USAGE} />);
  try {
    const chart = view.host.querySelector<HTMLElement>('[data-testid="credits-per-day"]')!;
    const bar = (day: string) => chart.querySelector<HTMLElement>(`[data-day="${day}"]`)!;
    const visible = () => Array.from(chart.querySelectorAll<HTMLElement>('[data-testid="credits-day-label"]')).filter((label) => label.classList.contains("block")).map((label) => label.parentElement!.dataset.day);
    const Pointer = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const move = (from: Element, to: Element) => act(async () => {
      from.dispatchEvent(new Pointer("pointerout", { bubbles: true, relatedTarget: to }));
      to.dispatchEvent(new Pointer("pointerover", { bubbles: true, relatedTarget: from }));
    });
    assert.deepEqual(visible(), []);
    await move(document.body, bar("2026-10-16"));
    assert.deepEqual(visible(), ["2026-10-16"]);
    await act(async () => { bar("2026-10-16").focus(); bar("2026-10-16").click(); });
    assert.deepEqual(visible(), ["2026-10-16"]);
    // Left to right and back: the clicked bar keeps no label of its own.
    await move(bar("2026-10-16"), bar("2026-10-17"));
    assert.deepEqual(visible(), ["2026-10-17"]);
    await move(bar("2026-10-17"), bar("2026-10-15"));
    assert.deepEqual(visible(), ["2026-10-15"]);
    await act(async () => { bar("2026-10-15").focus(); bar("2026-10-15").click(); });
    await move(bar("2026-10-15"), bar("2026-10-16"));
    assert.deepEqual(visible(), ["2026-10-16"]);
    await move(bar("2026-10-16"), document.body);
    assert.deepEqual(visible(), []);
  } finally {
    await view.done();
  }
});

test("credits per day on touch: the last tapped bar keeps its label until a tap elsewhere", async () => {
  const view = await render(<IncludedCreditsCard usage={USAGE} />);
  try {
    const chart = view.host.querySelector<HTMLElement>('[data-testid="credits-per-day"]')!;
    const bar = (day: string) => chart.querySelector<HTMLElement>(`[data-day="${day}"]`)!;
    const visible = () => Array.from(chart.querySelectorAll<HTMLElement>('[data-testid="credits-day-label"]')).filter((label) => label.classList.contains("block")).map((label) => label.parentElement!.dataset.day);
    const Pointer = (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent;
    // A tap: the finger arrives on the bar, presses, and lifts away (the browser sends leave events on lift).
    const tap = (target: Element, from: Element) => act(async () => {
      target.dispatchEvent(new Pointer("pointerover", { bubbles: true, relatedTarget: from, pointerType: "touch" } as PointerEventInit));
      target.dispatchEvent(new Pointer("pointerdown", { bubbles: true, pointerType: "touch" } as PointerEventInit));
      target.dispatchEvent(new Pointer("pointerout", { bubbles: true, relatedTarget: document.body, pointerType: "touch" } as PointerEventInit));
    });
    await tap(bar("2026-10-16"), document.body);
    assert.deepEqual(visible(), ["2026-10-16"], "the label stays after the finger lifts");
    await tap(bar("2026-10-03"), document.body);
    assert.deepEqual(visible(), ["2026-10-03"]);
    await act(async () => { document.body.dispatchEvent(new Pointer("pointerdown", { bubbles: true, pointerType: "touch" } as PointerEventInit)); });
    assert.deepEqual(visible(), []);
  } finally {
    await view.done();
  }
});

test("used up and paused each say why included calls stop and that people's own keys still work", async () => {
  const used = await render(<IncludedCreditsCard usage={{ ...USAGE, used: 20_000, remaining: 0 }} />);
  try {
    const card = used.host.querySelector<HTMLElement>('[data-testid="ensemble-credits"]')!;
    assert.equal(card.dataset.state, "used");
    assert.match(card.querySelector('[data-testid="credits-notice"]')?.textContent ?? "", /You've used this month's credits\. They reset on Nov 1\. Your own keys and plans still work\./);
    assert.equal(card.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"), "20000");
  } finally {
    await used.done();
  }
  const paused = await render(<IncludedCreditsCard usage={{ ...USAGE, paused: true }} />);
  try {
    const card = paused.host.querySelector<HTMLElement>('[data-testid="ensemble-credits"]')!;
    assert.equal(card.dataset.state, "paused");
    assert.match(
      card.querySelector('[data-testid="credits-notice"]')?.textContent ?? "",
      /Included AI is paused for everyone until Nov 1 because this month's shared budget is used up\. Your own keys and plans still work\./,
    );
    assert.match(card.textContent ?? "", /14,259of 20,000 credits left/, "credits left are still shown");
  } finally {
    await paused.done();
  }
  assert.equal(monthDays({ period: "2026-02", days: [] }).length, 28);
});

const SUMMARY = {
  days: [
    { day: "2026-10-16", calls: 3, tokensIn: 3000, tokensOut: 300, estimatedUsd: 0.12, credits: 12.4 },
    { day: "2026-10-17", calls: 1, tokensIn: 1000, tokensOut: 100, estimatedUsd: null, credits: 0.4 },
  ],
  byModel: [
    { model: "gpt-6-luna", provider: "ensemble", calls: 2, tokensIn: 2000, tokensOut: 200, estimatedUsd: null, credits: 12.8 },
    { model: "gpt-6-luna", provider: "openai", calls: 2, tokensIn: 2000, tokensOut: 200, estimatedUsd: 0.12, credits: null },
  ],
  byPurpose: [{ purpose: "Hub chat", calls: 4, tokensIn: 4000, tokensOut: 400, estimatedUsd: 0.12, credits: 12.8 }],
  recent: [
    { title: "Plan my day", purpose: "Hub chat", provider: "ensemble", model: "gpt-6-luna", tokensIn: 1000, tokensOut: 100, estimatedUsd: null, credits: 0.4, at: "2026-10-17T09:00:00.000Z" },
    { title: "Draft the launch note", purpose: "Hub chat", provider: "openai", model: "gpt-6-luna", tokensIn: 1000, tokensOut: 100, estimatedUsd: 0.06, credits: null, at: "2026-10-16T09:00:00.000Z" },
  ],
  providers: ["ensemble", "openai"],
  baselines: [],
  events: [],
  throughput: { completed: 0, failed: 0, medianMinutes: null, waitingOnYou: 0 },
  trust: { approved: 0, edited: 0, rejected: 0 },
  governance: { ledgerEntries: 0 },
};

async function mountPage(credits: IncludedUsage, summaryFor: (url: URL) => object = () => SUMMARY) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    const body = path.startsWith("/api/metrics/summary") ? summaryFor(new URL(path, "http://localhost")) : path === "/api/metrics/credits" ? credits : { error: "not found" };
    return new Response(JSON.stringify(body), { status: body && typeof body === "object" && "error" in body ? 404 : 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <MetricsPage />
    </QueryClientProvider>,
  );
  for (let i = 0; i < 40 && (!view.host.querySelector("[data-model-row]") || (credits.available && !view.host.querySelector('[data-testid="ensemble-credits"]'))); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  return {
    host: view.host,
    done: async () => {
      await view.done();
      client.clear();
      globalThis.fetch = realFetch;
    },
  };
}

test("model and purpose lists show the top five with independent show-all toggles", async () => {
  const summary = {
    ...SUMMARY,
    byModel: Array.from({ length: 8 }, (_, index) => ({ ...SUMMARY.byModel[0]!, model: `model-${index}`, calls: index + 1 })),
    byPurpose: Array.from({ length: 7 }, (_, index) => ({ ...SUMMARY.byPurpose[0]!, purpose: `Purpose ${index}`, calls: index })),
  };
  const view = await mountPage({ ...USAGE, available: false }, () => summary);
  try {
    const models = () => [...view.host.querySelectorAll("[data-model-row]")].map(row => row.getAttribute("data-model-row"));
    const purposes = () => [...view.host.querySelectorAll("[data-purpose-row]")].map(row => row.getAttribute("data-purpose-row"));
    const toggle = (id: string) => view.host.querySelector<HTMLButtonElement>(`[aria-controls="${id}"]`)!;
    assert.deepEqual(models(), [7, 6, 5, 4, 3].map(index => `ensemble:model-${index}`));
    assert.deepEqual(purposes(), [6, 5, 4, 3, 2].map(index => `Purpose ${index}`));
    await act(async () => toggle("usage-models").click());
    assert.equal(models().length, 8);
    assert.equal(purposes().length, 5);
    assert.equal(toggle("usage-models").getAttribute("aria-expanded"), "true");
    await act(async () => toggle("usage-purposes").click());
    assert.equal(purposes().length, 6, "zero-call purposes stay out of both the list and the total");
    await act(async () => toggle("usage-models").click());
    assert.equal(models().length, 5);
    assert.equal(purposes().length, 6);
  } finally { await view.done(); }
});

test("the Metrics page leads with the credits card and shows credits, not dollars, for included calls", async () => {
  const view = await mountPage(USAGE);
  try {
    const text = view.host.textContent ?? "";
    assert.ok(view.host.querySelector('[data-testid="ensemble-credits"]'), "the credits card");
    const included = view.host.querySelector('[data-model-row="ensemble:gpt-6-luna"]')!;
    const own = view.host.querySelector('[data-model-row="openai:gpt-6-luna"]')!;
    assert.match(included.textContent ?? "", /GPT-6 Luna \(2026-09-22\).*2 calls · 13 credits/);
    assert.doesNotMatch(included.textContent ?? "", /\$/);
    assert.match(own.textContent ?? "", /gpt-6-luna.*2 calls · \$0\.12/);
    const calls = Array.from(view.host.querySelectorAll("[data-call-provider]"));
    assert.match(calls[0]!.textContent ?? "", /Included with Ensemble · GPT-6 Luna \(2026-09-22\).*0\.4 credits$/);
    assert.match(calls[1]!.textContent ?? "", /OpenAI · gpt-6-luna.*\$0\.06$/);
    // No expander: the purpose and time are on the row's second line.
    assert.equal(view.host.querySelector("[data-call-provider] summary, details[data-call-provider]"), null);
    assert.match(calls[0]!.querySelector("[data-call-line]")?.textContent ?? "", /^Hub chat · .+ · Included with Ensemble · GPT-6 Luna/);
    assert.ok(view.host.querySelector('[aria-label="Daily AI activity"]'));
    assert.match(text, /Input tokens/);
    assert.match(text, /Output tokens/);
    assert.doesNotMatch(text, /Verify hash chain|Baselines are|eval\/baseline/);
    assert.ok(Array.from(view.host.querySelectorAll("option")).some((node) => node.textContent === "Included with Ensemble"), "the provider filter names it");
  } finally {
    await view.done();
  }
});

test("the Metrics page shows nothing about credits when included models are not set up", async () => {
  const view = await mountPage({ ...USAGE, available: false });
  try {
    assert.match(view.host.textContent ?? "", /Most recent calls/);
    assert.equal(view.host.querySelector('[data-testid="ensemble-credits"]'), null);
  } finally {
    await view.done();
  }
});

test("AI plan calls never show credits, and calls carry no repeated explanation", async () => {
  const PLAN = {
    ...SUMMARY,
    days: SUMMARY.days.map((day) => ({ ...day, estimatedUsd: null, credits: null })),
    byModel: [{ model: "claude-sonnet-5-5", provider: "claude-code", calls: 2, tokensIn: 2000, tokensOut: 200, estimatedUsd: null, credits: null }],
    byPurpose: [{ purpose: "Hub chat", calls: 2, tokensIn: 2000, tokensOut: 200, estimatedUsd: null, credits: null }],
    recent: [
      { title: "Plan my day", purpose: "Hub chat", provider: "claude-code", model: "claude-sonnet-5-5", tokensIn: 1000, tokensOut: 100, estimatedUsd: null, credits: null, at: "2026-10-17T09:00:00.000Z" },
      { title: "Draft the launch note", purpose: "Hub chat", provider: "codex", model: "gpt-6", tokensIn: 1000, tokensOut: 100, estimatedUsd: null, credits: null, at: "2026-10-16T09:00:00.000Z" },
    ],
    providers: ["claude-code", "codex"],
  };
  const view = await mountPage({ ...USAGE, available: false }, () => PLAN);
  try {
    const text = view.host.textContent ?? "";
    assert.doesNotMatch(text, /credit/i, "no credits anywhere without Ensemble credits");
    assert.match(view.host.querySelector('[data-model-row="claude-code:claude-sonnet-5-5"]')?.textContent ?? "", /2 calls · Your AI plan/);
    const calls = Array.from(view.host.querySelectorAll("[data-call-provider]"));
    assert.equal(calls.length, 2);
    for (const call of calls) assert.equal(call.querySelector("[data-call-cost]")?.textContent, "Your AI plan");
    assert.doesNotMatch(text, /Input is the context|This call used|Plan balance/);
    const measures = Array.from(view.host.querySelectorAll('[aria-label="Chart measure"] button')).map((node) => node.textContent);
    assert.deepEqual(measures, ["Calls", "Input tokens", "Output tokens"]);
  } finally {
    await view.done();
  }
});


test("erased call details are explained while monthly consumption stays visible", async () => {
  const view = await render(<IncludedCreditsCard usage={{ ...USAGE, erasedCredits: 500 }} />);
  try {
    assert.match(view.host.querySelector('[data-testid="erased-credits-notice"]')?.textContent ?? "", /500 credits used before/);
    assert.match(view.host.querySelector('[title*="deleted previous usage"]')?.getAttribute("title") ?? "", /credits already used still count/);
    assert.match(view.host.querySelector('[data-testid="credits-left"]')?.textContent ?? "", /14,259/);
  } finally { await view.done(); }
});


test("a selected provider remains selected when the refreshed period has no matching calls", async () => {
  const view = await mountPage({ ...USAGE, available: false }, url => url.searchParams.get("provider") === "openai" ? { ...SUMMARY, providers: [], days: [], byModel: [], byPurpose: [], recent: [] } : SUMMARY);
  try {
    const provider = view.host.querySelector<HTMLSelectElement>('[aria-label="Provider"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")!.set!.call(provider, "openai");
      provider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (let i = 0; i < 40 && view.host.querySelector("[data-model-row]"); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(view.host.querySelector("[data-model-row]"), null);
    assert.equal(provider.value, "openai", "the dropdown must not display All providers for an active OpenAI filter");
  } finally { await view.done(); }
});
