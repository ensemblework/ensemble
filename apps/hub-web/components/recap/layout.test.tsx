import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { createRequire } from "node:module";
import type { WeeklyRecap } from "@/lib/api";
import { hideTile } from "@/components/desk/layout";
import { RECAP_LAYOUT_KEY, RECAP_TILES, closeRowGap, recapArrangement, recapPlaces } from "./layout";
import { RecapTilesSection } from "./settings-section";

(globalThis as { React?: typeof React }).React = React;
// Next's Link prefetches when idle, through `self`.
(globalThis as { self?: unknown }).self ??= globalThis;
createRequire(import.meta.url).extensions[".css"] = () => undefined;
/** Loaded after the CSS stub: the recap imports its style sheets. */
const recapView = async () => (await import("./recap-view")).RecapView;

// Only strings and booleans are compared: a failing assert on a rendered element formats its whole React tree.
const keys = (rows: Array<{ key: string }>) => rows.map((row) => row.key).join(",");

test("the recap shows every tile by default and keeps the person's order, widths and removed tiles", () => {
  assert.equal(keys(recapArrangement(undefined).shown), keys(RECAP_TILES));
  assert.equal(recapArrangement(undefined).hidden.length, 0);
  const saved = recapArrangement({ v: 1, tiles: [{ key: "record", c: 6, r: 3 }, { key: "rhythm", c: 2, r: 3 }, { key: "gone", c: 4, r: 3 }, { key: "highlights", c: 40, r: 3 }], hidden: ["agents"] });
  // Tiles the layout does not mention yet come after the saved ones; removed ones stay out.
  assert.equal(keys(saved.shown), "record,rhythm,highlights,when,time,projects,ahead");
  assert.equal(keys(saved.hidden), "agents");
  assert.equal(saved.shown.map((spec) => spec.c).slice(0, 3).join(","), "6,6,12", "widths stay within 6 to 12 for Daily rhythm and 3 to 12 for the rest");
});

test("Settings › Weekly recap switches tiles off and on, and Reset layout clears the saved arrangement", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(["preferences"], { preferences: [] });
  const oldPut = api.putPreference, oldDelete = api.deletePreference;
  const writes: string[] = [];
  api.putPreference = async (key, value) => {
    writes.push(`put ${key} hidden=${(value as { hidden: string[] }).hidden.join(",")}`);
    return { preference: { id: key, key, value, source: "me", confidence: 1, evidence: [] } };
  };
  api.deletePreference = async (key) => { writes.push(`delete ${key}`); return undefined as never; };
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const flip = async (label: string) => {
    const toggle = host.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`);
    assert.equal(Boolean(toggle), true, `no switch "${label}"`);
    await act(async () => toggle!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  };
  const checked = (label: string) => host.querySelector(`[role="switch"][aria-label="${label}"]`)?.getAttribute("aria-checked");
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RecapTilesSection /></QueryClientProvider>));
    assert.equal(host.querySelectorAll('[role="switch"]').length, RECAP_TILES.length);
    assert.equal(checked("Show Highlights"), "true");
    assert.equal([...host.querySelectorAll("button")].some((node) => node.textContent === "Reset layout"), false);
    await flip("Show Highlights");
    assert.equal(checked("Show Highlights"), "false");
    await flip("Show Agent work");
    await flip("Show Highlights");
    assert.equal(checked("Show Highlights"), "true");
    assert.deepEqual(writes, [`put ${RECAP_LAYOUT_KEY} hidden=highlights`, `put ${RECAP_LAYOUT_KEY} hidden=highlights,agents`, `put ${RECAP_LAYOUT_KEY} hidden=agents`]);
    const reset = [...host.querySelectorAll("button")].find((node) => node.textContent === "Reset layout");
    assert.equal(Boolean(reset), true);
    await act(async () => reset!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    assert.equal(writes.at(-1), `delete ${RECAP_LAYOUT_KEY}`);
    assert.equal(checked("Show Agent work"), "true");
  } finally {
    await act(async () => root.unmount()); host.remove(); client.clear();
    api.putPreference = oldPut; api.deletePreference = oldDelete;
  }
});

test("recap tiles keep the original tablet widths until arranged, and a tile left out or removed leaves no hole", () => {
  const places = (layout: unknown, without: string[] = []) => {
    const { layout: saved, shown } = recapArrangement(layout);
    const drawn = new Set(shown.map((spec) => spec.key).filter((key) => !without.includes(key)));
    const map = recapPlaces(shown, drawn, Boolean(saved));
    return shown.filter((spec) => drawn.has(spec.key)).map((spec) => { const where = map.get(spec.key)!; return `${spec.key}:${where.c}/${where.md ?? "full"}${where.corner ? "" : "/stretched"}`; }).join(" ");
  };
  // Default: Daily rhythm and Highlights full width on a tablet; the four middle tiles in pairs.
  assert.equal(places(undefined), "rhythm:8/full highlights:4/full when:7/6 time:5/6 projects:6/6 agents:6/6 ahead:12/full record:12/full");
  // Arranged by the person: any tile of 6 columns or fewer is half a row on a tablet.
  assert.equal(places({ v: 1, tiles: [{ key: "highlights", c: 4, r: 3 }, { key: "when", c: 8, r: 3 }], hidden: [] }).split(" ").slice(0, 2).join(" "), "highlights:4/6 when:8/full");
  // No active time this week: When you worked and Where time went are left out, nothing else moves.
  assert.equal(places(undefined, ["when", "time"]), "rhythm:8/full highlights:4/full projects:6/6 agents:6/6 ahead:12/full record:12/full");
  // Agent work left out this week: Projects moved takes its columns and offers no width of its own.
  assert.equal(places(undefined, ["agents"]).split(" ").find((row) => row.startsWith("projects")), "projects:12/full/stretched");
  // A short row the person made stays as it is, and every tile in it keeps its own width.
  const widened = places({ v: 1, tiles: [{ key: "rhythm", c: 8, r: 3 }, { key: "highlights", c: 5, r: 3 }, { key: "when", c: 7, r: 3 }, { key: "time", c: 5, r: 3 }], hidden: [] });
  assert.equal(widened.split(" ").slice(0, 2).join(" "), "rhythm:8/full highlights:5/6");
  assert.doesNotMatch(widened, /stretched/);
});

test("removing a recap tile gives its columns to its row neighbour in the saved layout", () => {
  const { shown } = recapArrangement(undefined);
  const next = closeRowGap(shown, hideTile({ shown, hidden: [] }, "agents"));
  assert.equal(next.tiles.find((tile) => tile.key === "projects")?.c, 12, "Projects moved fills the row, as its own width");
  assert.deepEqual(next.hidden, ["agents"]);
  const last = closeRowGap(shown, hideTile({ shown, hidden: [] }, "ahead"));
  assert.equal(last.tiles.find((tile) => tile.key === "record")?.c, 12, "a tile alone on its row leaves no gap to fill");
});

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

// TanStack v5 keeps no placeholder data once the new week's request fails, so the error shows (guards finding 7).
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
