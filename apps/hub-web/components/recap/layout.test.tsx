import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { createRequire } from "node:module";
import type { WeeklyRecap } from "@/lib/api";
import { hideTile, type DeskLayout } from "@/components/desk/layout";
import { RECAP_LAYOUT_KEY, RECAP_TILES, closeRowGap, recapArrangement, recapPlaces } from "./layout";
import { ToastProvider } from "../toast";

(globalThis as { React?: typeof React }).React = React;
// The tile controls use CSS.escape in the browser. Our fixture keys are plain words.
(globalThis as { CSS?: { escape: (value: string) => string } }).CSS ??= { escape: (value) => value };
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

async function renderWeek(data: WeeklyRecap, layout: DeskLayout | null, guest = false) {
  const RecapView = await recapView();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(["weekly-recap"], data);
  client.setQueryData(["shell"], { space: guest ? { shared: { role: "editor", owner: { name: "Owner" } } } : null });
  client.setQueryData(["preferences"], { preferences: layout ? [{ key: RECAP_LAYOUT_KEY, value: layout }] : [] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><RecapView date={null} /></ToastProvider></QueryClientProvider>));
  return {
    host,
    async close() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

async function pressButton(label: string) {
  const button = [...document.querySelectorAll("button")].find((node) => (node.getAttribute("aria-label") ?? node.textContent) === label);
  assert.ok(button, `button "${label}"`);
  await act(async () => button.click());
  await settle();
}

test("the recap restores a hidden tile, preserves the other widths, and resets its own preference", async () => {
  const oldPut = api.putPreference, oldDelete = api.deletePreference;
  const writes: DeskLayout[] = [];
  const deleted: string[] = [];
  api.putPreference = async (key, value) => {
    assert.equal(key, RECAP_LAYOUT_KEY);
    writes.push(value as DeskLayout);
    return { preference: { id: key, key, value, source: "me", confidence: 1, evidence: [] } };
  };
  api.deletePreference = async (key) => { deleted.push(key); return undefined as never; };
  const hidden = RECAP_TILES.filter((spec) => spec.key !== "record").map((spec) => spec.key);
  const view = await renderWeek(pastWeek(), { v: 1, tiles: [{ key: "record", c: 7, r: 3 }], hidden });
  try {
    await pressButton("Tiles");
    const menu = document.querySelector('[aria-label="Recap tiles"]')!;
    assert.match(menu.textContent!, /When you workedNo data this week/);
    await pressButton("Daily rhythm");
    assert.deepEqual(writes.at(-1)?.tiles, [{ key: "record", c: 7, r: 3 }, { key: "rhythm", c: 8, r: 3 }]);
    assert.deepEqual([...view.host.querySelectorAll(".recap-grid > section")].map((node) => node.getAttribute("data-desk-key")), ["record", "rhythm"]);

    await pressButton("Tiles");
    await pressButton("Reset layout");
    assert.deepEqual(deleted, [RECAP_LAYOUT_KEY]);
    assert.equal(view.host.querySelector(".recap-grid > section")?.getAttribute("data-desk-key"), "rhythm");
    const actions = () => [...view.host.querySelectorAll(".recap-actions button")].map((node) => node.textContent);
    assert.deepEqual(actions(), ["Export"]);
    await pressButton("Options for The week, item by item");
    await pressButton("Narrower: The week, item by item");
    assert.equal(writes.at(-1)?.hidden.length, 0);
    assert.deepEqual(actions(), ["Reset layout", "Export"]);
  } finally {
    await view.close();
    api.putPreference = oldPut;
    api.deletePreference = oldDelete;
  }
});

test("removing the last tile leaves the chooser within reach, including tiles without data this week", async () => {
  const oldPut = api.putPreference;
  api.putPreference = async (key, value) => ({ preference: { id: key, key, value, source: "me", confidence: 1, evidence: [] } });
  const hidden = RECAP_TILES.filter((spec) => spec.key !== "record").map((spec) => spec.key);
  const view = await renderWeek(pastWeek(), { v: 1, tiles: [{ key: "record", c: 12, r: 3 }], hidden });
  try {
    await pressButton("Options for The week, item by item");
    await pressButton("Remove tile");
    assert.match(view.host.textContent!, /All recap tiles are hidden/);
    assert.match(document.body.textContent!, /Add it back from Tiles/);
    await pressButton("Undo");
    assert.equal(view.host.querySelectorAll(".recap-grid > section").length, 1);
    await pressButton("Options for The week, item by item");
    await pressButton("Remove tile");
    await pressButton("Add a tile");
    await pressButton("When you workedNo data this week");
    assert.match(view.host.textContent!, /No visible tiles have data this week/);
    await pressButton("Add a tile");
    await pressButton("Daily rhythm");
    assert.equal(view.host.querySelectorAll(".recap-grid > section").length, 1);
  } finally {
    await view.close();
    api.putPreference = oldPut;
  }
});

test("a shared-space guest can read the recap without changing the owner's tiles", async () => {
  const view = await renderWeek(pastWeek(), null, true);
  try {
    assert.equal(view.host.querySelectorAll("[data-tile-options], .tgrip, .tresize").length, 0);
    assert.ok(![...view.host.querySelectorAll("button")].some((button) => button.textContent === "Tiles"));
    assert.ok(view.host.querySelector('[aria-label="Weeks"]'));
    assert.match(view.host.textContent!, /Export/);
  } finally { await view.close(); }
});

test("the heatmap keeps exact hourly readings, distinguishes future days and finds a peak across midnight", async () => {
  const week = pastWeek();
  week.days[0]!.activeMinutes = 83;
  week.stats.activeMinutes = 83;
  for (const day of week.days.slice(4)) day.future = true;
  Object.assign(week.rhythm[0]!, { 0: 46, 22: 2, 23: 35 });
  const view = await renderWeek(week, null);
  try {
    const chart = view.host.querySelector('[aria-label="Active minutes by day and hour, UTC"]')!;
    const monday = chart.querySelector("details")!;
    assert.match(monday.querySelector("summary")!.getAttribute("aria-label")!, /Monday 16 Nov, 1 h 23 min/);
    await act(async () => monday.querySelector("summary")!.click());
    assert.equal(monday.open, true);
    assert.deepEqual([...monday.querySelectorAll("dl > div")].map((row) => row.textContent), ["12 am to 1 am46 min", "10 pm to 11 pm2 min", "11 pm to 12 am35 min"]);
    const bands = [...monday.querySelectorAll("summary i")];
    assert.equal(bands.length, 24);
    assert.deepEqual([0, 1, 22, 23].map((hour) => bands[hour]?.getAttribute("data-level")), ["4", "0", "1", "3"]);
    assert.match(chart.textContent!, /Minutes per hour01–1415–2930–4445\+/);
    assert.match(chart.textContent!, /Other hours rounded to 0 min/);
    assert.equal(chart.querySelectorAll("details").length, 4, "every elapsed day, even with zero minutes, can be inspected");
    assert.equal(chart.querySelectorAll(".recap-heat-upcoming").length, 1);
    const upcoming = chart.querySelector(".recap-heat-upcoming")!;
    assert.equal(upcoming.querySelector(".sr-only")?.textContent, "Upcoming: Friday 20 Nov, Saturday 21 Nov, Sunday 22 Nov.");
    assert.match(upcoming.textContent!, /Fri–SunUpcoming$/);
    assert.match(view.host.textContent!, /Peak hours 10 pm to 1 am, with 1 h 23 min across the week/);
    assert.doesNotMatch(view.host.querySelector(".recap-head")!.textContent!, /Weekly recap/i);
  } finally { await view.close(); }
});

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
