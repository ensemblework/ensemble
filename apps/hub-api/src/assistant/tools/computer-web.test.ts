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
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInScope } from "../../sharing/context.js";
import { agentOwnWeb, askComputerWeb, computerNothingWhy, computerSearchInput, computerSearchResults, fellBack, setComputerWebForTests } from "./computer-web.js";

const { graphTools } = await import("./graph.js");
const { webPageTools } = await import("./web-page.js");
const search = graphTools.find((tool) => tool.name === "hub_web_search")!;
const read = webPageTools.find((tool) => tool.name === "hub_read_web_page")!;
// Ensemble's web beta on (node/web-beta.ts): off, the Hub never asks the computer (tested below).
const ctx = { app: { log: { warn() {}, error() {} } }, userId: "user-1", settings: { ...DEFAULT_SETTINGS, node: { ...DEFAULT_SETTINGS.node, ensembleWeb: true } }, ownPlan: true } as never;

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
  const app = { prisma: { decisionRule: { findMany: async () => [], findFirst: async () => null, create: async () => ({}) } } } as never;
  await answerWebRequest(app, client, { id: "r1", name: "browser_open", input: { url: "https://example.org" } }, () => null);
  await answerWebRequest(app, client, { id: "r2", name: "web_search", input: { query: "x" } }, () => null);
  assert.deepEqual(answers.map(([id, answer]) => [id, answer.status]), [["r1", 400], ["r2", 503]]);

  // The owner's rules on this computer, as for a node's call: one who asks before browsing is not browsed for by a chat,
  // which cannot ask; nor is an address on this computer's network. Neither starts the browser.
  const dir = mkdtempSync(join(tmpdir(), "ensemble-web-request-"));
  const before = process.env.ENSEMBLE_REMOTE_STATE_DIR;
  process.env.ENSEMBLE_REMOTE_STATE_DIR = dir;
  try {
    const { updateSettings } = await import("../../remote/store.js");
    let started = 0;
    const broker = () => (started++, null);
    await answerWebRequest(app, client, { id: "r3", name: "web_read", input: { url: "http://192.168.1.1/admin" } }, broker);
    updateSettings({ askBeforeBrowsing: true });
    await answerWebRequest(app, client, { id: "r4", name: "web_search", input: { query: "x" } }, broker);
    assert.deepEqual(answers.slice(2).map(([id, answer]) => [id, answer.status]), [["r3", 428], ["r4", 428]]);
    assert.match(String(answers[3]![1].body.error), /asks before it opens search engines/);
    assert.equal(started, 0);
  } finally {
    if (before === undefined) delete process.env.ENSEMBLE_REMOTE_STATE_DIR;
    else process.env.ENSEMBLE_REMOTE_STATE_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("in a space shared with someone, the Hub asks only that person's own computer, never the space owner's; the owner's own, in any space of theirs", async () => {
  const asked: unknown[] = [];
  const shared = { ...(ctx as object), userId: "space-alice", app: { log: { warn() {} }, redis: {} }, prisma: { device: { findMany: async (args: { where: { userId: unknown } }) => (asked.push(args.where.userId), []) } } } as never;
  assert.equal(await runInScope({ spaceId: "space-alice", accountId: "bob", access: { kind: "member", role: "editor", ownerId: "alice" } }, () => askComputerWeb(shared, "web_search", { query: "x" })), null);
  await runInScope({ spaceId: "space-alice", accountId: "alice", access: { kind: "owner" } }, () => askComputerWeb(shared, "web_read", { url: "https://example.org" }));
  assert.deepEqual(asked, [{ in: ["bob"] }, { in: ["space-alice", "alice"] }]);
});

test("a page the computer did not read is not read on the Hub instead: an owner's refusal is final, and any other reason is shown", async () => {
  network = fakeNetwork([]);
  setComputerWebForTests(async (_name, input) => ({ computer: "Mira's laptop", summary: "Read 0 pages.", result: { pages: [], failed: [{ url: input.url, why: "A site your owner never wants captured: not read.", refused: true }] } }));
  await assert.rejects(read.run(ctx, read.input.parse({ url: "https://private.example/notes" })), (error: Error & { remedy?: string }) => {
    assert.equal(error.message, "Not read: A site your owner never wants captured: not read.");
    assert.match(error.remedy ?? "", /do not read it another way/);
    return true;
  });
  setComputerWebForTests(async (_name, input) => ({ computer: "Mira's laptop", summary: "Read 0 pages.", result: { pages: [], failed: [{ url: input.url, why: "It showed an hCaptcha." }] } }));
  await assert.rejects(read.run(ctx, read.input.parse({ url: "https://ticketing.example/overview" })), /Mira's laptop could not read that page: It showed an hCaptcha\./);
  assert.equal(network.seen.length, 0, "nothing was fetched on the Hub");
});

test("the computer's results keep to the days asked: a result dated outside them is dropped, an undated one kept", () => {
  const result = { hits: [{ title: "a", url: "https://a.example", snippet: "", published: "2026-09-02" }, { title: "b", url: "https://b.example", snippet: "", published: "2026-11-20" }, { title: "c", url: "https://c.example", snippet: "" }, { title: "d", url: "https://d.example", snippet: "", published: "2026-11-29" }] };
  assert.deepEqual(computerSearchResults(result, { date_after: "2026-11-01", date_before: "2026-11-25" }).map((row) => row.title), ["b", "c"]);
  assert.deepEqual(computerSearchResults(result).map((row) => row.title), ["a", "b", "c", "d"]);
});

test("deep research searches and reads on the computer first, and in a run that keeps the web there, nowhere else", async () => {
  const { researchTools } = await import("./research.js");
  const deep = researchTools.find((tool) => tool.name === "hub_deep_research")!;
  network = fakeNetwork([]);
  process.env.ENSEMBLE_WEB_LOCAL_ONLY = "1";
  const asked: string[] = [];
  setComputerWebForTests(async (name, input) => {
    asked.push(`${name} ${String(input.query ?? input.url)}`);
    return name === "web_search"
      ? { computer: "Mira's laptop", summary: "1 results.", result: { hits: [{ title: "Gemini Nano on Android", url: "https://developer.android.com/ai/gemini-nano", snippet: "Gemini Nano runs on device." }], tried: [] } }
      : { computer: "Mira's laptop", summary: "Read 1 page.", result: { pages: [{ url: input.url, landed: input.url, title: "Gemini Nano", markdown: "Gemini Nano runs on device. Gemini Nano limits: it needs a supported phone.", truncated: false, chars: 70, metadata: {}, via: "fetch" }], failed: [] } };
  });
  const found = await deep.run(ctx, deep.input.parse({ question: "Gemini Nano limits", queries: ["gemini nano limits android"], perQuery: 1 }));
  assert.deepEqual(asked, ["web_search gemini nano limits android", "web_read https://developer.android.com/ai/gemini-nano"]);
  assert.deepEqual((found.data as { sources: Array<{ url: string }> }).sources.map((row) => row.url), ["https://developer.android.com/ai/gemini-nano"]);
  // No computer: nothing on the Hub either.
  setComputerWebForTests(async () => null);
  const none = await deep.run({ ...(ctx as object) } as never, deep.input.parse({ question: "Gemini Nano limits", queries: ["gemini nano limits"] }));
  assert.deepEqual((none.data as { sources: unknown[] }).sources, []);
  assert.equal(network.seen.length, 0, "the Hub searched and read nothing");
});

test("a run that keeps the web to the computer turns the agent's own web tools off too", () => {
  assert.equal(agentOwnWeb(true), true);
  assert.equal(agentOwnWeb(false), false);
  process.env.ENSEMBLE_WEB_LOCAL_ONLY = "1";
  assert.equal(agentOwnWeb(true), false);
});

test("a search the server answered after the computer says so and why: the computer's reason, or its engines' notes", () => {
  const tried = [
    { engine: "duckduckgo", status: "paused", note: "DuckDuckGo is not asked until 19:49 (this computer's time), after a check" },
    { engine: "mojeek", status: "challenge", note: "Mojeek showed a check; it is not asked again until 19:52 (this computer's time)" },
    { engine: "wikipedia", status: "ok", found: 3, about: 0, note: "3 not about the query" },
  ];
  assert.equal(computerNothingWhy("No search engine is available on this computer right now.", tried), "its search found nothing (DuckDuckGo is not asked until 19:49 (this computer's time), after a check; Mojeek showed a check; it is not asked again until 19:52 (this computer's time)).");
  assert.equal(computerNothingWhy("No search engine is available on this computer right now (duckduckgo: challenge). Don't search here again for a while.", []), "No search engine is available on this computer right now (duckduckgo: challenge).");
  assert.equal(computerNothingWhy("No results about “x”.", [{ engine: "duckduckgo", status: "ok", found: 0 }]), "its search found nothing about it.");

  const server = { summary: "Found 8 source(s).", data: { results: [{ url: "https://example.org" }], provider: "fallback" } };
  const after = fellBack(server, "searched", "Mira's laptop", computerNothingWhy("", tried), tried);
  assert.equal(after.summary, "Found 8 source(s). Searched by Ensemble's server, not Mira's laptop: its search found nothing (DuckDuckGo is not asked until 19:49 (this computer's time), after a check; Mojeek showed a check; it is not asked again until 19:52 (this computer's time)).");
  const data = after.data as { provider: string; results: unknown[]; fellBack: { computer?: string; why: string; tried?: unknown[] } };
  assert.equal(data.provider, "fallback", "who answered stays the server's");
  assert.equal(data.results.length, 1);
  assert.deepEqual({ computer: data.fellBack.computer, tried: data.fellBack.tried?.length }, { computer: "Mira's laptop", tried: 3 });
  const none = fellBack({ summary: "Read “Docs”." }, "read", null, "None of your owner's computers is online.");
  assert.equal(none.summary, "Read “Docs”. Read by Ensemble's server, not your owner's computer: None of your owner's computers is online.");
  assert.deepEqual(none.data, { fellBack: { why: "None of your owner's computers is online." } });
});
