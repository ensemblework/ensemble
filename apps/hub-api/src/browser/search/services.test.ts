/**
 * The search services the owner brings for `web_search` on this computer (#453): a Brave key or their SearXNG,
 * kept encrypted in a 0600 file, listed by a hint and never by value, the environment's when none is saved, and
 * asked with the key only in its own header. The data folder's deny list keeps the file from every run.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { homeScratch, removeScratch } from "../../test/home-scratch.js";

const scratch = homeScratch(".ensemble-search-services-unit-");
process.env.ENSEMBLE_REMOTE_STATE_DIR = scratch;
process.env.ENSEMBLE_SECRET_KEY = randomBytes(32).toString("base64");

const { listSearchServices, ownSearchServices, removeSearchService, saveSearchService, searchServicesPath, SearchServiceError } = await import("./services.js");
const { setResearchFetchForTests } = await import("../../research/http.js");
const { ensembleDataDenies } = await import("../../workspace/data-denies.js");

after(() => removeScratch(scratch));

test("a Brave key and a SearXNG address: encrypted at rest in a 0600 file, listed by a hint, removed on request", () => {
  const key = `BSA${randomBytes(12).toString("hex")}`;
  assert.deepEqual(listSearchServices({}), []);
  const brave = saveSearchService("brave", ` ${key} `);
  assert.equal(brave.hint, `BSA…${key.slice(-2)}`);
  const searxng = saveSearchService("searxng", "https://owner:pw@search.example.com/search");
  assert.equal(searxng.hint, "search.example.com");
  const raw = readFileSync(searchServicesPath(), "utf8");
  assert.ok(!raw.includes(key) && !raw.includes("owner:pw"), "no value in the clear");
  if (process.platform !== "win32") assert.equal(statSync(searchServicesPath()).mode & 0o777, 0o600);
  assert.deepEqual(listSearchServices({}).map((row) => [row.service, row.hint, row.from]), [["brave", `BSA…${key.slice(-2)}`, "computer"], ["searxng", "search.example.com", "computer"]]);
  assert.ok(!JSON.stringify(listSearchServices({})).includes(key));
  assert.throws(() => saveSearchService("brave", "short"), SearchServiceError);
  assert.throws(() => saveSearchService("searxng", "ftp://search.example.com"), /http or https/);
  assert.throws(() => saveSearchService("searxng", "https://search.example.com/?q=x"), /without a query/);
  assert.equal(removeSearchService("searxng"), true);
  assert.equal(removeSearchService("searxng"), false);
  assert.equal(removeSearchService("brave"), true);
  // The environment's, when none is saved.
  assert.deepEqual(listSearchServices({ SEARXNG_URL: "http://localhost:8888" }).map((row) => [row.service, row.hint, row.from]), [["searxng", "localhost:8888", "environment"]]);
  const home = homeScratch(".ensemble-search-services-deny-");
  try {
    const denies = ensembleDataDenies({ env: { ENSEMBLE_REMOTE_STATE_DIR: join(home, "data"), ENSEMBLE_WORKSPACE_ROOT: join(home, "data", "workspace") }, home, platform: "linux" });
    assert.ok(denies.includes(join(home, "data", "search-services.json")), "no run reads the file, even before it exists");
  } finally {
    removeScratch(home);
  }
});

test("web search asks the saved Brave key's service with the key in its header only, and says why it failed without the key", async () => {
  const key = `BSA${randomBytes(12).toString("hex")}`;
  saveSearchService("brave", key);
  const seen: Array<{ url: string; token: string | null }> = [];
  let status = 200;
  setResearchFetchForTests(async (input, init) => {
    seen.push({ url: String(input), token: new Headers(init?.headers).get("x-subscription-token") });
    return new Response(JSON.stringify({ web: { results: [{ title: "Small models on phones", url: "https://docs.example.org/slm", description: "How they run.", page_age: "2026-10-02T08:00:00" }] } }), { status, headers: { "content-type": "application/json" } });
  });
  try {
    const [brave] = await ownSearchServices({});
    assert.equal(brave?.id, "brave");
    assert.deepEqual(await brave!.search("small models", {}, "en-US", AbortSignal.timeout(5_000)), [{ title: "Small models on phones", url: "https://docs.example.org/slm", snippet: "How they run.", published: "2026-10-02" }]);
    assert.equal(seen[0]!.token, key);
    assert.ok(seen[0]!.url.startsWith("https://api.search.brave.com/") && !seen[0]!.url.includes(key), "the key is in no address");
    status = 401;
    await assert.rejects(brave!.search("small models", {}, null, AbortSignal.timeout(5_000)), (error: Error) => /Brave/.test(error.message) && !error.message.includes(key));
  } finally {
    setResearchFetchForTests(null);
    removeSearchService("brave");
  }
});
