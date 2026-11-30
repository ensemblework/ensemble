/**
 * The research tools on a shared server address (research/http.ts): an honest user agent for the APIs (a browser's
 * only where a site needs one), the services' own pace (arXiv one request every 3 seconds, Semantic Scholar about
 * one a second) across every turn on the server, a small cache, an optional server GITHUB_TOKEN that never shows
 * in an answer, and Retry-After honoured or given up on. The services are faked; time is faked; no network.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../runtime/test-env.js";
import { json, text } from "./testing.js";

const { researchGet, setResearchFetchForTests } = await import("./http.js");
const { researchTools } = await import("../assistant/tools/research.js");
const { newsSearch } = await import("../workspace/research.js");

type Seen = { url: URL; headers: Headers };

/** Answers every request with `reply`, records what was asked and every wait, on a clock that moves only when the test advances it. */
function fake(reply: (url: URL) => Response, options: { pacing?: boolean } = {}) {
  const seen: Seen[] = [];
  const waits: number[] = [];
  let clock = 1_800_000_000_000;
  setResearchFetchForTests(
    async (input, init) => {
      const url = new URL(String(input));
      seen.push({ url, headers: new Headers(init?.headers) });
      return reply(url);
    },
    {
      pacing: options.pacing ?? false,
      now: () => clock,
      // Waits are recorded, not slept: the clock moves only when a test says.
      sleep: async (ms) => void waits.push(ms),
    },
  );
  return { seen, waits, advance: (ms: number) => void (clock += ms) };
}

afterEach(() => {
  setResearchFetchForTests(null);
  delete process.env.GITHUB_TOKEN;
});

test("the APIs are asked as Ensemble-Research with its address; Bing keeps a browser's user agent, which it needs", async () => {
  const net = fake((url) => (url.hostname === "www.bing.com" ? text(`<rss><channel></channel></rss>`, 200, "application/rss+xml") : json({})));
  for (const url of ["https://export.arxiv.org/api/query?id_list=1", "https://api.semanticscholar.org/graph/v1/paper/x", "https://api.github.com/repos/a/b", "https://query1.finance.yahoo.com/v8/finance/chart/NVDA", "https://huggingface.co/api/papers/1"]) await researchGet(url, { service: "x" });
  for (const row of net.seen) assert.equal(row.headers.get("user-agent"), "Ensemble-Research/1 (+https://ensemblework.com)", row.url.hostname);
  await newsSearch("tech", { freshness: "day" }).catch(() => null);
  const bing = net.seen.find((row) => row.url.hostname === "www.bing.com")!;
  assert.match(bing.headers.get("user-agent")!, /Mozilla\/5\.0 .*Chrome/);
});

test("arXiv is asked at most once every 3 seconds and Semantic Scholar about once a second, across every call on the server; a queue too long is refused", async () => {
  const net = fake(() => json({}), { pacing: true });
  await researchGet("https://export.arxiv.org/api/query?id_list=1", { service: "arXiv" });
  await researchGet("https://arxiv.org/abs/2407.08608", { service: "arXiv" });
  assert.deepEqual(net.waits, [3_000], "the arXiv page and its API share arXiv's pace");
  await researchGet("https://api.semanticscholar.org/graph/v1/paper/a", { service: "Semantic Scholar" });
  await researchGet("https://api.semanticscholar.org/graph/v1/paper/b", { service: "Semantic Scholar" });
  assert.equal(net.waits.length, 2);
  assert.ok(net.waits[1]! >= 1_000 && net.waits[1]! < 1_500, `Semantic Scholar waits about a second: ${net.waits[1]}`);
  await researchGet("https://api.github.com/repos/a/b", { service: "GitHub" });
  assert.equal(net.waits.length, 2, "GitHub has no pace of its own here");
  // Many at once: they queue, and the ones that would wait too long are refused instead.
  const many = await Promise.allSettled(Array.from({ length: 12 }, (_, index) => researchGet(`https://export.arxiv.org/api/query?id_list=${index + 10}`, { service: "arXiv" })));
  assert.ok(many.some((row) => row.status === "fulfilled"));
  const refused = many.filter((row): row is PromiseRejectedResult => row.status === "rejected");
  assert.ok(refused.length > 0, "a long queue is refused");
  assert.match(String(refused[0]!.reason.message), /arXiv is busy with other requests from this server/);
});

test("answers are kept a while: a repository an hour, papers a day; quotes and news never", async () => {
  const net = fake(() => json({ ok: true }));
  const twice = async (url: string) => {
    await researchGet(url, { service: "x" });
    await researchGet(url, { service: "x" });
  };
  await twice("https://api.github.com/repos/a/b");
  await twice("https://export.arxiv.org/api/query?id_list=2407.08608");
  await twice("https://query1.finance.yahoo.com/v8/finance/chart/NVDA");
  const count = (host: string) => net.seen.filter((row) => row.url.hostname === host).length;
  assert.deepEqual([count("api.github.com"), count("export.arxiv.org"), count("query1.finance.yahoo.com")], [1, 1, 2]);
  net.advance(61 * 60_000);
  await researchGet("https://api.github.com/repos/a/b", { service: "x" });
  await researchGet("https://export.arxiv.org/api/query?id_list=2407.08608", { service: "x" });
  assert.deepEqual([count("api.github.com"), count("export.arxiv.org")], [2, 1], "after an hour the repository is read again, the paper is not");
  // A refusal is never kept.
  const refusing = fake(() => json({}, 503));
  await researchGet("https://api.github.com/repos/c/d", { service: "x" });
  await researchGet("https://api.github.com/repos/c/d", { service: "x" });
  assert.equal(refusing.seen.length, 4, "each call tried twice, nothing kept");
});

test("a server GITHUB_TOKEN goes to GitHub's API only, and never into an answer", async () => {
  process.env.GITHUB_TOKEN = "ghp_secret_value_for_tests";
  const net = fake((url) => (url.pathname.includes("limited") ? json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "5000", "x-ratelimit-reset": "1795977771" }) : json({ full_name: "a/b", html_url: "https://github.com/a/b", license: null })));
  await researchGet("https://api.github.com/repos/a/b", { service: "GitHub" });
  await researchGet("https://raw.githubusercontent.com/a/b/HEAD/README.md", { service: "GitHub" });
  await researchGet("https://huggingface.co/api/papers/1", { service: "Hugging Face" });
  assert.equal(net.seen[0]!.headers.get("authorization"), "Bearer ghp_secret_value_for_tests");
  assert.equal(net.seen[1]!.headers.get("authorization"), null);
  assert.equal(net.seen[2]!.headers.get("authorization"), null);
  const tool = researchTools.find((row) => row.name === "hub_github_repo")!;
  const error = await tool.run({} as never, { repo: "a/limited" }).then(() => null, (failure: Error & { remedy?: string }) => failure);
  assert.ok(error);
  assert.match(error.message, /limit of 5000 requests an hour/);
  assert.doesNotMatch(`${error.message} ${error.remedy ?? ""}`, /ghp_secret/);
});

test("on the owner's computer only a token configured for Ensemble goes to GitHub, never a GITHUB_TOKEN from their shell", async () => {
  const before = { desktop: process.env.ENSEMBLE_DESKTOP, own: process.env.ENSEMBLE_GITHUB_TOKEN };
  process.env.ENSEMBLE_DESKTOP = "1";
  process.env.GITHUB_TOKEN = "ghp_the_owners_own_token";
  try {
    const net = fake(() => json({ items: [] }));
    await researchGet("https://api.github.com/search/repositories?q=x", { service: "GitHub" });
    assert.equal(net.seen[0]!.headers.get("authorization"), null, "the shell's token is theirs");
    process.env.ENSEMBLE_GITHUB_TOKEN = "ghp_for_ensemble";
    await researchGet("https://api.github.com/search/repositories?q=y", { service: "GitHub" });
    assert.equal(net.seen[1]!.headers.get("authorization"), "Bearer ghp_for_ensemble");
  } finally {
    if (before.desktop === undefined) delete process.env.ENSEMBLE_DESKTOP;
    else process.env.ENSEMBLE_DESKTOP = before.desktop;
    if (before.own === undefined) delete process.env.ENSEMBLE_GITHUB_TOKEN;
    else process.env.ENSEMBLE_GITHUB_TOKEN = before.own;
    delete process.env.GITHUB_TOKEN;
  }
});

test("Retry-After is honoured up to 3 seconds; a longer one is not waited for, and the answer says how long", async () => {
  const short = fake(() => json({}, 429, { "retry-after": "2" }));
  await researchGet("https://api.semanticscholar.org/graph/v1/paper/a", { service: "Semantic Scholar" });
  assert.equal(short.seen.length, 2);
  assert.deepEqual(short.waits, [2_000]);
  const long = fake(() => json({}, 429, { "retry-after": "30" }));
  const reply = await researchGet("https://api.semanticscholar.org/graph/v1/paper/b", { service: "Semantic Scholar" });
  assert.equal(long.seen.length, 1, "not tried again");
  assert.deepEqual(long.waits, []);
  const { refusal } = await import("./http.js");
  assert.match(refusal("Semantic Scholar", reply), /asks to wait 30 seconds/);
});

test("the tools that read arXiv run one at a time; they only look", () => {
  for (const name of ["hub_search_papers", "hub_paper_code", "hub_related_papers"]) {
    const tool = researchTools.find((row) => row.name === name)!;
    assert.equal(tool.parallelSafe, false, name);
    assert.equal(tool.readOnly, true, name);
  }
  for (const name of ["hub_github_repo", "hub_stock_quote"]) assert.equal(researchTools.find((row) => row.name === name)!.parallelSafe, true, name);
});
