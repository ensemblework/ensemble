/**
 * The Hub's web search and page reads on the person's own computer first (assistant/tools/computer-web.ts,
 * device-tools/web-request.ts): the computer's answer when it gives one, the Hub's own path otherwise, and only
 * the computer in a run that keeps searches there. The computer and the network are faked.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../../runtime/test-env.js";
import { DEFAULT_SETTINGS } from "@ensemble/shared-types";
import { fakeNetwork, text, type FakeNetwork } from "../../research/testing.js";
import { agentOwnWeb, computerSearchInput, setComputerWebForTests } from "./computer-web.js";

const { graphTools } = await import("./graph.js");
const { webPageTools } = await import("./web-page.js");
const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
const read = webPageTools.find((tool) => tool.name === "hub_read_web_page")!;
const ctx = { app: { log: { warn() {}, error() {} } }, userId: "user-1", settings: DEFAULT_SETTINGS, ownPlan: true } as never;

let network: FakeNetwork | null = null;
afterEach(() => {
  network?.restore();
  network = null;
  setComputerWebForTests(null);
  delete process.env.ENSEMBLE_WEB_LOCAL_ONLY;
});

test("hub_web_search's input as the computer's web_search takes it: news and a past range stay on the Hub's path; a range that ends today is a freshness", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  assert.equal(computerSearchInput({ query: "tech news", news: true }, now), null);
  assert.equal(computerSearchInput({ query: "x", date_after: "2026-10-01", date_before: "2026-10-31" }, now), null);
  assert.deepEqual(computerSearchInput({ query: "node lts", date_after: "2026-11-27", site: "nodejs.org", market: "en-US" }, now), { query: "node lts", sites: ["nodejs.org"], freshness: "week", market: "en-US" });
  assert.deepEqual(computerSearchInput({ query: "node lts", date_after: "2026-11-30", date_before: "2026-11-30" }, now), { query: "node lts", freshness: "day" });
  assert.deepEqual(computerSearchInput({ query: "node lts", freshness: "month", site: ["a.org", "b.org"] }, now), { query: "node lts", sites: ["a.org", "b.org"], freshness: "month" });
});

test("hub_web_search: the computer's results when it gives some; the Hub's own search when no computer answers; only the computer in a run that keeps searches there", async () => {
  const asked: Array<[string, Record<string, unknown>]> = [];
  setComputerWebForTests(async (name, input) => {
    asked.push([name, input]);
    return { computer: "Mira's laptop", summary: "1 results.", result: { hits: [{ title: "Node.js 24 (LTS)", url: "https://nodejs.org/en/blog/release/v24.11.0", snippet: "LTS.", source: "nodejs.org", engine: "duckduckgo" }], tried: [{ engine: "duckduckgo", status: "ok" }] } };
  });
  const found = await search.run(ctx, search.input.parse({ query: "node.js 24 lts", site: "nodejs.org" }));
  assert.deepEqual(asked, [["web_search", { query: "node.js 24 lts", sites: ["nodejs.org"] }]]);
  const data = found.data as { provider: string; computer: string; results: Array<{ url: string }>; trust: string };
  assert.equal(data.provider, "computer");
  assert.equal(data.computer, "Mira's laptop");
  assert.deepEqual(data.results.map((row) => row.url), ["https://nodejs.org/en/blog/release/v24.11.0"]);
  assert.equal(data.trust, "untrusted");

  // No computer: the Hub's free search, as before.
  setComputerWebForTests(async () => null);
  network = fakeNetwork([{ at: "www.bing.com/search", replies: [text(`<?xml version="1.0"?><rss><channel><item><title>Node.js 24 LTS</title><link>https://nodejs.org/en/blog/release/v24.11.0</link><description>LTS.</description></item><item><title>Node.js releases</title><link>https://nodejs.org/en/about/previous-releases</link><description>Releases.</description></item><item><title>Node 24</title><link>https://example.org/node-24</link><description>Node 24.</description></item></channel></rss>`, 200, "application/rss+xml")] }]);
  const fallback = await search.run(ctx, search.input.parse({ query: "node.js 24 lts" }));
  assert.notEqual((fallback.data as { provider: string }).provider, "computer");

  // A run that keeps searches to the computer says none answered.
  process.env.ENSEMBLE_WEB_LOCAL_ONLY = "1";
  const local = await search.run(ctx, search.input.parse({ query: "node.js 24 lts" }));
  assert.match(local.summary, /No computer of yours answered this search/);

  // The computer answered, but no engine there could: its own words say where else to look.
  const none = "No search engine is available on this computer right now (duckduckgo: challenge). Don't search here again for a while. Go to the sources for this kind of question and read them with web_read.";
  setComputerWebForTests(async () => ({ computer: "Mira's laptop", summary: none, result: { hits: [], tried: [{ engine: "duckduckgo", status: "challenge" }] } }));
  assert.equal((await search.run(ctx, search.input.parse({ query: "node.js 24 lts" }))).summary, none);
  setComputerWebForTests(async () => ({ computer: "Mira's laptop", summary: "No results about “node.js 24 lts”.", result: { hits: [], tried: [{ engine: "duckduckgo", status: "ok" }] } }));
  assert.match((await search.run(ctx, search.input.parse({ query: "node.js 24 lts" }))).summary, /found nothing about it/);
});

test("hub_read_web_page: the computer reads the page (its browser when the page needs it) when it can; archive: true stays on the Hub", async () => {
  const asked: string[] = [];
  setComputerWebForTests(async (name, input) => {
    asked.push(`${name} ${String(input.url)}`);
    return { computer: "Mira's laptop", summary: "Read 1 page.", result: { pages: [{ url: input.url, landed: input.url, title: "Foundation Models", markdown: "# Foundation Models", truncated: false, chars: 19, metadata: {}, via: "browser" }], failed: [] } };
  });
  const page = await read.run(ctx, read.input.parse({ url: "https://developer.apple.com/documentation/foundationmodels", focus: "availability" }));
  assert.equal(page.summary, "Read “Foundation Models” on Mira's laptop (browser).");
  assert.equal((page.data as { text: string }).text, "# Foundation Models");
  assert.deepEqual(asked, ["web_read https://developer.apple.com/documentation/foundationmodels"]);
});

test("the computer answers a web.request with web_search, web_read or web_map only, and says when its browser is not running", async () => {
  const { answerWebRequest } = await import("../../device-tools/web-request.js");
  const answers: Array<[string, { status: number; body: Record<string, unknown> }]> = [];
  const client = { answerCode: async (id: string, answer: { status: number; body: Record<string, unknown> }) => void answers.push([id, answer]) };
  await answerWebRequest(client, { id: "r1", name: "browser_open", input: { url: "https://example.org" } }, null);
  await answerWebRequest(client, { id: "r2", name: "web_search", input: { query: "x" } }, null);
  assert.deepEqual(answers.map(([id, answer]) => [id, answer.status]), [["r1", 400], ["r2", 503]]);
});

test("a run that keeps the web to the computer turns the agent's own web tools off too", () => {
  assert.equal(agentOwnWeb(true), true);
  assert.equal(agentOwnWeb(false), false);
  process.env.ENSEMBLE_WEB_LOCAL_ONLY = "1";
  assert.equal(agentOwnWeb(true), false);
});
