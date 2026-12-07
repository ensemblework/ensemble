import assert from "node:assert/strict";
import test from "node:test";
import { SETTINGS_DESTINATION_BY_ID } from "./navigation.js";
import { searchSettings, settingsScore } from "./settings-search.js";
import { parseSettingsLocation } from "./url-state.js";

test("a few words find the row, with where it is and what it does", () => {
  const quiet = searchSettings("quiet hours")[0]!;
  assert.equal(quiet.label, "Quiet hours");
  assert.equal(quiet.tab, "notifications");
  assert.equal(quiet.anchor, "jump-quiet-quiet-hours");
  assert.match(quiet.about ?? "", /Notifications wait/);

  assert.equal(searchSettings("dark")[0]?.anchor, "jump-appearance-theme");
  assert.equal(searchSettings("sandbox")[0]?.tab, "agents");
  assert.equal(searchSettings("api keys")[0]?.dialog, "keys");
  assert.equal(searchSettings("colour")[0]?.place.startsWith("Appearance"), true, "British spelling finds colour settings");
  assert.equal(searchSettings("agents")[0]?.key, "tab-agents", "a tab by its name comes first");
  assert.deepEqual(searchSettings("   "), []);
  assert.deepEqual(searchSettings("zzzz"), []);
});

test("every hit opens the tab it names, and hidden tabs and owner-only rows stay out", () => {
  for (const query of ["time", "model", "delete", "folder", "sync", "notification", "theme"]) {
    for (const hit of searchSettings(query, { limit: 50 })) {
      if (!hit.anchor) continue;
      assert.equal(parseSettingsLocation(`?tab=${hit.tab}`, `#${hit.anchor}`).tab, hit.tab, hit.key);
      assert.ok(SETTINGS_DESTINATION_BY_ID.has(hit.anchor), hit.key);
    }
  }
  assert.ok(searchSettings("trash").some((hit) => hit.tab === "data"));
  assert.ok(!searchSettings("trash", { guest: true }).some((hit) => hit.tab === "data"));
  assert.ok(!searchSettings("shortcuts", { hidden: ["shortcuts"] }).some((hit) => hit.tab === "shortcuts"));
  const labels = searchSettings("model", { limit: 50 }).map((hit) => `${hit.tab}:${hit.label.toLowerCase()}`);
  assert.equal(new Set(labels).size, labels.length, "no repeats");
});

test("the score prefers the label, then its start, then any word", () => {
  assert.equal(settingsScore("accent", "Accent", "Appearance › Theme"), 100);
  assert.equal(settingsScore("acc", "Accent", "Appearance › Theme"), 80);
  assert.equal(settingsScore("theme", "Accent", "Appearance › Theme"), 20);
  assert.equal(settingsScore("purple", "Accent", "Appearance › Theme"), 0);
});

test("search leads only to what Settings draws: no morning brief, real tier pickers, and sections that are there", () => {
  assert.equal(searchSettings("morning brief").length, 0, "Notifications has no brief");
  assert.equal(searchSettings("weekly recap").length, 0);
  assert.ok(![...SETTINGS_DESTINATION_BY_ID.values()].some((row) => row.section === "recap-tiles"));
  for (const hash of ["#recap-tiles", "#jump-recap-tiles-weekly-recap"]) {
    assert.equal(parseSettingsLocation("", hash).tab, "account");
  }
  const thinking = searchSettings("low model thinking")[0]!;
  assert.equal(SETTINGS_DESTINATION_BY_ID.get(thinking.anchor!)?.target, "Low model: thinking and context", "the picker's own label");
  assert.equal(SETTINGS_DESTINATION_BY_ID.get(searchSettings("max model")[0]!.anchor!)?.target, "Max model: agent and model");
  assert.equal(searchSettings("write policy")[0]?.label, "Change approval");
  assert.equal(searchSettings("default model preset")[0]?.label, "Default chat model");
  assert.equal(searchSettings("model tiers")[0]?.anchor, "jump-models-which-model-each-tier-uses");
  assert.equal(searchSettings("tools for agents")[0]?.tab, "connections");
  const missing = new Set(["desktop", "watchers", "imports", "meetings", "zoom"] as const);
  for (const [query, label] of [["remote tasks", "Allow remote tasks"], ["watching for you", "Watching for you"], ["recent imports", "Recent imports"], ["brief before a meeting", "Brief before a meeting"], ["zoom", "Zoom"]] as const) {
    assert.ok(searchSettings(query).some((hit) => hit.label === label), `${label} when it is drawn`);
    assert.ok(!searchSettings(query, { missing }).some((hit) => hit.label === label), `${label} left out when it is not`);
  }
  assert.ok(searchSettings("connected computers", { guest: true }).some((hit) => hit.tab === "connections"), "a guest finds their own computers");
  assert.ok(!searchSettings("calendars on today", { guest: true }).some((hit) => hit.tab === "connections"), "the owner's apps stay out");
  assert.equal(searchSettings("node browsing")[0]?.tab, "nodes");
  assert.ok(!searchSettings("nodes", { hidden: ["nodes"] }).some((hit) => hit.tab === "nodes"));
  assert.ok(!searchSettings("nodes", { guest: true }).some((hit) => hit.tab === "nodes"));
});
