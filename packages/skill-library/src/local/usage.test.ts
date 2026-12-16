import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { recordUse } from "./read.js";
import { reportUsage, USAGE_PATHS, usageRows } from "./usage.js";

const dirs: string[] = [];
after(async () => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
async function root() {
  const dir = await mkdtemp(join(tmpdir(), "skill-usage-"));
  dirs.push(dir);
  return dir;
}

const A = "11111111-2222-4333-8444-555555555555";
const B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function server(status = 200) {
  const sent: Array<{ url: string; auth: string | null; body: { computer: string; uses: Array<{ id: string; count: number; lastAt: string }> } }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    sent.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
    return Response.json({ saved: 1 }, { status });
  };
  return { sent, fetcher };
}

test("usageRows keeps the owner's skills with a use, most recent first, and leaves Ensemble's own out", () => {
  assert.deepEqual(usageRows({
    [A]: { count: 2, lastAt: "2026-12-15T09:00:00Z" },
    [B]: { count: 5, lastAt: "2026-12-16T09:00:00Z" },
    "ensemble:diagrams": { count: 9, lastAt: "2026-12-16T10:00:00Z" },
    "not-a-skill": { count: 1, lastAt: "2026-12-16T10:00:00Z" },
    ["cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee"]: { count: 0, lastAt: "2026-12-16T10:00:00Z" },
    ["dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee"]: { count: 1, lastAt: "yesterday" },
  }), [
    { id: B, count: 5, lastAt: "2026-12-16T09:00:00.000Z" },
    { id: A, count: 2, lastAt: "2026-12-15T09:00:00.000Z" },
  ]);
});

test("reportUsage sends the counts once per credential with one id for the copy, and again only when they change", async () => {
  const dir = await root();
  const api = server();
  const options = { root: dir, apiBase: "https://api.test", via: "device" as const, headers: { authorization: "Bearer device" }, fetch: api.fetcher };
  assert.equal(await reportUsage(options), "none", "nothing used here yet: nothing sent");
  assert.equal(api.sent.length, 0);

  await recordUse(dir, [A, A, B], new Date("2026-12-16T09:00:00Z"));
  assert.equal(await reportUsage(options), "sent");
  assert.equal(api.sent[0]!.url, `https://api.test${USAGE_PATHS.device}`);
  assert.equal(api.sent[0]!.auth, "Bearer device");
  const computer = api.sent[0]!.body.computer;
  assert.match(computer, /^[A-Za-z0-9_-]{8,64}$/);
  assert.deepEqual(api.sent[0]!.body.uses.map((use) => [use.id, use.count]), [[A, 2], [B, 1]]);
  assert.equal(await reportUsage(options), "unchanged");
  assert.equal(api.sent.length, 1);

  // An editor key on the same computer sends the same counts under the same id: they replace, not add up.
  const bridge = { ...options, via: "bridge" as const, headers: { authorization: "Bearer ens_key" } };
  assert.equal(await reportUsage(bridge), "sent");
  assert.equal(api.sent[1]!.url, `https://api.test${USAGE_PATHS.bridge}`);
  assert.equal(api.sent[1]!.body.computer, computer);

  await recordUse(dir, [B], new Date("2026-12-16T10:00:00Z"));
  assert.equal(await reportUsage(options), "sent");
  assert.deepEqual(api.sent[2]!.body.uses.map((use) => [use.id, use.count]), [[B, 2], [A, 2]]);
  assert.equal(JSON.parse(await readFile(join(dir, "usage-report.json"), "utf8")).computer, computer);
});

test("a report Ensemble refuses or cannot take is sent again next time", async () => {
  const dir = await root();
  await recordUse(dir, [A]);
  const down = server(500);
  const options = { root: dir, apiBase: "https://api.test", via: "device" as const, headers: { authorization: "Bearer device" } };
  assert.equal(await reportUsage({ ...options, fetch: down.fetcher }), "failed");
  assert.equal(await reportUsage({ ...options, fetch: async () => Promise.reject(new TypeError("fetch failed")) }), "failed");
  const up = server();
  assert.equal(await reportUsage({ ...options, fetch: up.fetcher }), "sent");
  assert.equal(up.sent[0]!.body.computer, down.sent[0]!.body.computer, "the copy keeps its id");
});

test("a damaged report file gets a new id rather than failing", async () => {
  const dir = await root();
  await recordUse(dir, [A]);
  await writeFile(join(dir, "usage-report.json"), "{not json");
  const api = server();
  assert.equal(await reportUsage({ root: dir, apiBase: "https://api.test", via: "device", headers: { authorization: "Bearer d" }, fetch: api.fetcher }), "sent");
});
