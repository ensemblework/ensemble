import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRequire } from "node:module";
import { api, type WeeklyRecap } from "@/lib/api";

createRequire(import.meta.url).extensions[".css"] = () => undefined;
/** Loaded after the CSS stub: the recap imports its style sheets. */
const recapView = async () => (await import("./recap-view")).RecapView;

(globalThis as { React?: typeof React }).React = React;
// Next's Link prefetches when idle, through `self`.
(globalThis as { self?: unknown }).self ??= globalThis;

const zero = { completed: 0, completedByAgents: 0, created: 0, agentRuns: 0, agentSucceeded: 0, activeMinutes: 0, meetings: 0, decisions: 0, pagesEdited: 0 };
const days = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"];

/** A finished week with one task done and nothing else: no runs, no screen time, no highlights, no project work. */
function pastWeek(): WeeklyRecap {
  return {
    label: "16 Nov – 22 Nov",
    start: "2026-11-16",
    end: "2026-11-23",
    markdown: "",
    done: [{ title: "Write the retry budget", href: "/tasks/t1" }],
    decided: [],
    slipped: [],
    meetings: [],
    today: "2026-11-29",
    timeZone: "UTC",
    current: false,
    compare: "full",
    narrative: "You finished 1 task, up from none the week before.",
    stats: { ...zero, completed: 1 },
    previous: zero,
    days: days.map((date) => ({ date, completedByYou: date === "2026-11-18" ? 1 : 0, completedByAgents: 0, created: 0, activeMinutes: 0, future: false })),
    rhythm: days.map(() => Array.from({ length: 24 }, () => 0)),
    surfaces: [],
    projects: [],
    highlights: [],
    ahead: { dueNextWeek: [], dueRange: { from: "2026-11-29", until: "2026-12-06" }, overdue: [], overdueTotal: 0, waiting: { count: 0, href: "/needs-me" } },
    agents: { runs: 0, succeeded: 0, failed: 0, byAgent: [] },
  };
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
}

test("a past week leaves out tiles with nothing to show and reads in the past tense", async () => {
  const original = { weeklyRecap: api.weeklyRecap, preferences: api.preferences, shell: api.shell };
  Object.assign(api, { weeklyRecap: async () => pastWeek(), preferences: async () => ({ preferences: [] }), shell: async () => ({ space: null }) });
  const RecapView = await recapView();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RecapView date="2026-11-16" /></QueryClientProvider>));
    await settle();
    const titles = [...host.querySelectorAll(".recap-tile-head h2")].map((node) => node.textContent).join(",");
    assert.equal(titles, "Daily rhythm,The week, item by item");
    const text = host.textContent ?? "";
    assert.match(text, /No screen time that week/);
    assert.match(text, /None finished|1 by you/);
    assert.doesNotMatch(text, /this week\./i, "no present-tense empty line on a finished week");
    assert.doesNotMatch(text, /Assign a task|show up as you finish|Open the board/, "no instructions in place of a summary");
    assert.doesNotMatch(text, /busiest day/i, "the busiest day is said under Daily rhythm only");
    assert.equal(host.querySelectorAll('[aria-label="About active time"]').length, 1, "one note on active time");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    Object.assign(api, original);
  }
});

test("a failed change of week shows the error, not the previous week under the new address", async () => {
  const original = { weeklyRecap: api.weeklyRecap, preferences: api.preferences, shell: api.shell };
  Object.assign(api, {
    weeklyRecap: async (date?: string) => {
      if (date === "2026-11-09") throw new Error("The Hub could not be reached.");
      return pastWeek();
    },
    preferences: async () => ({ preferences: [] }),
    shell: async () => ({ space: null }),
  });
  const RecapView = await recapView();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RecapView date="2026-11-16" /></QueryClientProvider>));
    await settle();
    assert.match(host.textContent ?? "", /16 Nov – 22 Nov/);
    await act(async () => root.render(<QueryClientProvider client={client}><RecapView date="2026-11-09" /></QueryClientProvider>));
    await settle();
    const text = host.textContent ?? "";
    assert.doesNotMatch(text, /16 Nov – 22 Nov/, "the old week is not shown as this one");
    assert.match(text, /could not be reached/i);
    assert.equal([...host.querySelectorAll("button")].some((button) => /Retry|Try again/.test(button.textContent ?? "")), true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    Object.assign(api, original);
  }
});
