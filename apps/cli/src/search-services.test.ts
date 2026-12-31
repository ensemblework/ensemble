import assert from "node:assert/strict";
import test from "node:test";
import { formatEngines, formatSearchServices, formatSearchTests, parseSearchArgs, searchDoctorLines } from "./search-services.js";

test("ensemble search: status, set brave, set searxng <address>, remove, test; anything else shows the usage", () => {
  assert.deepEqual(parseSearchArgs([]), { subcommand: "status" });
  assert.deepEqual(parseSearchArgs(["status"]), { subcommand: "status" });
  assert.deepEqual(parseSearchArgs(["test"]), { subcommand: "test" });
  assert.deepEqual(parseSearchArgs(["set", "brave"]), { subcommand: "set", service: "brave" });
  assert.deepEqual(parseSearchArgs(["set", "searxng", "http://localhost:8888"]), { subcommand: "set", service: "searxng", address: "http://localhost:8888" });
  assert.deepEqual(parseSearchArgs(["remove", "searxng"]), { subcommand: "remove", service: "searxng" });
  // A key is never taken from the command line, where the shell's history would keep it.
  assert.match((parseSearchArgs(["set", "brave", "BSA-secret-key"]) as { error: string }).error, /set brave \| set searxng <address>/);
  assert.match((parseSearchArgs(["set", "searxng"], "ensemble-test") as { error: string }).error, /^Usage: ensemble-test search set searxng <address>/);
  assert.match((parseSearchArgs(["set", "google"]) as { error: string }).error, /set brave/);
  assert.match((parseSearchArgs(["remove", "google"]) as { error: string }).error, /remove brave\|searxng/);
  assert.match((parseSearchArgs(["keys"]) as { error: string }).error, /search \[status\] \| set brave/);
});

test("search services are listed by name and hint, never a key, and none says how to add one", () => {
  assert.match(formatSearchServices([], "ensemble-test"), /free engines .*`ensemble-test search set brave`.*`ensemble-test search set searxng <address>`/);
  const text = formatSearchServices([
    { service: "brave", name: "Brave Search", hint: "BSA…yz", from: "computer", updatedAt: "2026-12-01T10:00:00.000Z" },
    { service: "searxng", name: "SearXNG", hint: "search.example.com", from: "environment", updatedAt: null },
  ]);
  assert.match(text, /^Brave Search {2}BSA…yz {2}saved 2026-12-01$/m);
  assert.match(text, /^SearXNG {2}search\.example\.com {2}from the environment$/m);
  assert.match(text, /asks them first/);
});

test("a test says how many results each service gave, or why none; doctor only reports", () => {
  assert.equal(
    formatSearchTests([
      { service: "brave", name: "Brave Search", ok: true, found: 1 },
      { service: "searxng", name: "SearXNG", ok: false, found: 0, error: "SearXNG refused the search (403)" },
    ]),
    "ok    Brave Search: answered with 1 result\nfail  SearXNG: SearXNG refused the search (403)",
  );
  assert.match(formatSearchTests([]), /^No search service to test\./);
  assert.deepEqual(searchDoctorLines([], "ensemble-test"), ["info  Web search: the free engines only. Add a Brave key or your own SearXNG with `ensemble-test search set` for steadier results."]);
  assert.match(searchDoctorLines([{ service: "brave", name: "Brave Search", hint: "BSA…yz", from: "computer", updatedAt: null }])[0]!, /^ok {4}Web search: Brave Search \(BSA…yz\)\. Check it/);
});

test("status shows each free engine: answering or paused with why and the checks in a row, and the week's searches and checks", () => {
  assert.deepEqual(formatEngines([]), [], "an older runtime reports no engines");
  const lines = formatEngines([
    { family: "duckduckgo", name: "DuckDuckGo", pausedUntil: null, why: null, strikes: 0, week: { asked: 12, checks: 0 } },
    { family: "mojeek", name: "Mojeek", pausedUntil: "2026-12-31T15:00:00.000Z", why: "a captcha", strikes: 2, week: { asked: 1, checks: 2 } },
  ]);
  assert.equal(lines[0], "Free engines on this computer:");
  assert.equal(lines[1], "DuckDuckGo  answering. Last 7 days: 12 searches, 0 checks.");
  assert.match(lines[2]!, /^Mojeek {2}paused until .+ after 2 checks in a row \(a captcha\)\. Last 7 days: 1 search, 2 checks\.$/);
});
