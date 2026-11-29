import "../ui-test-dom";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: typeof React }).React = React;
const load = createRequire(import.meta.url);
load.extensions[".css"] = () => undefined;
const MetricsPage = (load("../../app/(hub)/metrics/page") as typeof import("../../app/(hub)/metrics/page")).default;

const day = (offset: number) => new Date(Date.UTC(2026, 10, 28 - offset)).toISOString().slice(0, 10);
const call = (index: number) => ({ title: `Call ${index}`, purpose: "Hub chat", provider: "google", model: "gemini-2.5-flash", tokensIn: 100, tokensOut: 10, estimatedUsd: 0.0001, credits: null, at: new Date(Date.UTC(2026, 10, 28, 10, index)).toISOString() });
const summary = {
  days: Array.from({ length: 30 }, (_, index) => ({ day: day(29 - index), calls: index === 29 ? 52 : 0, tokensIn: 0, tokensOut: 0, estimatedUsd: null, credits: null, unpriced: 0 })),
  byModel: [{ model: "gemini-2.5-flash", provider: "google", calls: 52, tokensIn: 5200, tokensOut: 520, estimatedUsd: 0.0052, credits: null, unpriced: 0 }],
  byPurpose: [{ purpose: "Hub chat", calls: 52, tokensIn: 5200, tokensOut: 520, estimatedUsd: 0.004, credits: null, unpriced: 2 }],
  recent: Array.from({ length: 40 }, (_, index) => call(index)),
  recentTotal: 52,
  providers: ["google", "claude-code"],
  baselines: [],
  events: [],
};

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
}

test("Metrics keeps its view in the address, says when loading failed, sends the person's zone, and says the recent list is partial", async () => {
  const original = globalThis.fetch;
  const asked: string[] = [];
  let fail = true;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/metrics/summary") {
      asked.push(url.search);
      return fail ? json({ error: "The server is restarting." }, 503) : json(summary);
    }
    if (url.pathname === "/api/metrics/credits") return json({ available: false });
    return json({});
  }) as typeof fetch;
  window.history.replaceState(null, "", "/metrics?provider=google&days=30");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MetricsPage /></QueryClientProvider>));
    for (let tries = 0; tries < 40 && !host.textContent?.includes("Usage did not load"); tries += 1) await settle();
    const query = new URLSearchParams(asked[0]);
    assert.equal(query.get("provider"), "google");
    assert.equal(query.get("days"), "30");
    assert.equal(query.get("tz"), Intl.DateTimeFormat().resolvedOptions().timeZone, "days are counted in this computer's zone");
    assert.match(host.textContent ?? "", /Usage did not load/);
    assert.doesNotMatch(host.textContent ?? "", /No model calls recorded|No calls recorded/, "a failure does not read as no usage");
    assert.match(host.textContent ?? "", /Not loaded/);

    fail = false;
    const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Retry")!;
    await act(async () => retry.click());
    for (let tries = 0; tries < 40 && !host.querySelector("[data-recent-limit]"); tries += 1) await settle();
    assert.equal(host.querySelector("[data-recent-limit]")?.textContent, "The latest 40 of 52 calls");
    assert.doesNotMatch(host.textContent ?? "", /Dates are in UTC/);
    assert.match(host.textContent ?? "", /\$0\.004 \+ 2 unpriced/);

    const period = host.querySelector<HTMLSelectElement>('select[aria-label="Usage period"]')!;
    assert.equal(period.value, "30");
    await act(async () => {
      period.value = "90";
      period.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.equal(new URLSearchParams(window.location.search).get("days"), "90");
    assert.equal(new URLSearchParams(window.location.search).get("provider"), "google");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.fetch = original;
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});

test("Ensemble's credits card shows for all providers and for Ensemble's own models, not for another provider's credits", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/metrics/summary") return json({ ...summary, providers: ["ensemble", "copilot-cli", "google"] });
    if (url.pathname === "/api/metrics/credits") {
      return json({ available: true, models: [], period: "2026-11", resetsAt: "2026-12-01T00:00:00.000Z", limit: 20_000, used: 120, remaining: 19_880, paused: false, totals: { calls: 3, inputTokens: 1000, cachedTokens: 0, outputTokens: 100, inputCredits: 100, outputCredits: 20, credits: 120 }, byModel: [], byPurpose: [], days: [] });
    }
    return json({});
  }) as typeof fetch;
  window.history.replaceState(null, "", "/metrics?provider=copilot-cli");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const card = () => host.querySelector('[data-testid="ensemble-credits"]');
  const pick = async (provider: string) => {
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Provider"]')!;
    await act(async () => {
      select.value = provider;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (let tries = 0; tries < 20; tries += 1) await settle();
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MetricsPage /></QueryClientProvider>));
    for (let tries = 0; tries < 40 && !host.querySelector("[data-recent-limit]"); tries += 1) await settle();
    assert.equal(card(), null, "GitHub Copilot counts its own credits: Ensemble's card stays away");
    await pick("all");
    assert.ok(card(), "all providers include Ensemble's credits");
    await pick("ensemble");
    assert.ok(card(), "Ensemble's own models show their credits");
    await pick("google");
    assert.equal(card(), null);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.fetch = original;
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});
