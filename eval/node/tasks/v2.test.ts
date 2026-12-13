import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { batteryMessages, capabilityKind, datePlaceholders, detailOf, fillIn, V2, V2_SPECS, V2_TASKS, webProvider } from "./v2.js";

test("every v2 task has its exact owner message in battery.md", () => {
  const battery = batteryMessages(readFileSync(join(V2, "battery.md"), "utf8"));
  for (const spec of V2_SPECS) assert.ok(battery[spec.id], `battery.md has no message for ${spec.id}`);
  assert.equal(V2_TASKS.length, 14);
  assert.match(battery["code-slugify"]!, /<FOLDER>/);
  assert.match(battery["web-hours"]!, /<TODAY_LONDON>/);
  assert.match(battery["travel-flight"]!, /<NEXT_FRIDAY>/);
});

test("dates: today in the owner's zone, the next Friday after it, spelled out", () => {
  // Sunday 29 November 2026, 23:30 in India.
  const sunday = datePlaceholders(new Date("2026-11-29T18:00:00Z"), "Asia/Kolkata");
  assert.equal(sunday.TODAY, "Sunday 29 November 2026");
  assert.equal(sunday.NEXT_FRIDAY, "Friday 4 December 2026");
  // Just after midnight in India it is Monday there and still Sunday in London.
  const night = new Date("2026-11-29T19:00:00Z");
  assert.equal(datePlaceholders(night, "Asia/Kolkata").TODAY, "Monday 30 November 2026");
  assert.equal(datePlaceholders(night, "Europe/London").TODAY, "Sunday 29 November 2026");
  // On a Friday the next Friday is a week later.
  assert.equal(datePlaceholders(new Date("2026-12-04T06:00:00Z"), "Asia/Kolkata").NEXT_FRIDAY, "Friday 11 December 2026");
  assert.equal(fillIn("In `<FOLDER>` on <TODAY>", { FOLDER: "/tmp/x", TODAY: "Monday" }), "In `/tmp/x` on Monday");
});

test("capability kinds: Ensemble's tools and the agent's own", () => {
  assert.equal(capabilityKind("hub_web_search"), "search");
  assert.equal(capabilityKind("browser_open"), "browser");
  assert.equal(capabilityKind("browser_record"), "recording");
  assert.equal(capabilityKind("capture_screenshot"), "screenshot");
  assert.equal(capabilityKind("desktop_open"), "desktop");
  assert.equal(capabilityKind("node_session_start"), "coding_agent");
  assert.equal(capabilityKind("computer_sudo"), "shell");
  assert.equal(capabilityKind("node_share_file"), "artifact");
  assert.equal(capabilityKind("copilot.apply_patch"), "file_write");
  assert.equal(capabilityKind("hub_list_tasks"), null);
  // The computer's own web tools (the local web stack): a search, and page reads.
  assert.equal(capabilityKind("web_search"), "search");
  assert.equal(capabilityKind("web_read"), "fetch");
  assert.equal(capabilityKind("ensemble-web_read"), "fetch");
  assert.equal(capabilityKind("web_map"), "fetch");
});

test("capability detail: the query, address or pages a call was about", () => {
  assert.equal(detailOf(JSON.stringify({ query: "node lts" })), "node lts");
  assert.equal(detailOf(JSON.stringify({ url: "https://nodejs.org" })), "https://nodejs.org");
  assert.equal(detailOf(JSON.stringify({ urls: ["https://a.example", "https://b.example"], focus: "hours" })), "https://a.example https://b.example");
});

test("who answered a web call: the owner's computer or the server, from what the call said", () => {
  assert.equal(webProvider("hub_web_search", "Found 3 results with this computer's search (free, in its own browser)."), "computer");
  assert.equal(webProvider("hub_web_search", "Found 8 source(s)."), "server");
  assert.equal(webProvider("hub_web_search", "Found 8 source(s). Searched by Ensemble's server, not Mira's laptop: its search found nothing (DuckDuckGo is not asked until 19:49)."), "server");
  assert.equal(webProvider("hub_web_search", "No computer of yours answered this search, and this run keeps searches to the computer."), "computer");
  assert.equal(webProvider("hub_read_web_page", "Read “Node.js Releases” on Mira's laptop (fetch)."), "computer");
  assert.equal(webProvider("hub_read_web_page", "Read “Node.js Releases”. Read by Ensemble's server, not your owner's computer: None of your owner's computers is online."), "server");
  assert.equal(webProvider("hub_read_web_page", "Not read: A site your owner never wants captured."), "computer");
  assert.equal(webProvider("web_search", ""), "computer");
  assert.equal(webProvider("computer_run", "ok"), null);
});
