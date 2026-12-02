import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { after } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SkillManifest } from "@ensemble/shared-types";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const db = h.prisma;
const { createSpaceUser, SPACE_COOKIE } = await import("../spaces/store.js");
const { sseHub } = await import("../lib/sse.js");
const { flushSkillsChanged } = await import("./notify.js");
await h.app.listen({ host: "127.0.0.1", port: 0 });
const address = h.app.server.address();
assert.ok(address && typeof address === "object");
const mcpUrl = `http://127.0.0.1:${address.port}/mcp`;
after(() => h.close());

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const COMMIT = "c".repeat(40);
const DEBUG_BODY = "---\nname: systematic-debugging\ndescription: Use when a test fails or a bug appears, before proposing fixes\n---\n\n# Systematic debugging\n\nFind the root cause first.\n";

/** A key minted the way Connect your apps mints one: from a signed-in page, in the space it has open. */
async function mint(user: HttpUser, openSpace?: string) {
  const cookie = openSpace ? `${user.cookie}; ${SPACE_COOKIE}=${openSpace}` : user.cookie;
  const made = await h.app.inject({ method: "POST", url: "/api/connect/token", headers: { cookie }, payload: { name: "Editor" } });
  assert.equal(made.statusCode, 200, made.body);
  const { token } = made.json<{ token: string }>();
  return { token, get: (url: string, headers: Record<string, string> = {}) => h.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}`, ...headers } }) };
}

async function library(spaceId: string, slug: string, body: string, extra: { manualOnly?: boolean } = {}) {
  return db.skill.create({
    data: {
      userId: spaceId, slug, name: slug, description: "Find the root cause before fixing a failing test or a bug.", body, provenance: "library", license: "MIT",
      source: { kind: "github", repo: "obra/superpowers", ref: "main", commit: COMMIT, path: `skills/${slug}`, url: `https://github.com/obra/superpowers/tree/main/skills/${slug}`, files: [{ path: "SKILL.md", size: body.length, sha: "a".repeat(40) }, { path: "root-cause-tracing.md", size: 20, sha: "b".repeat(40) }], ...(extra.manualOnly ? { manualOnly: true } : {}) },
    },
  });
}

function frames(deviceId: string) {
  const heard: Array<{ event: string; data: unknown }> = [];
  const stop = sseHub.onFrame(({ userId, frame }) => {
    if (userId === `device:${deviceId}`) heard.push({ event: frame.event, data: frame.data });
  });
  return { heard, stop };
}

async function world() {
  const mira = await h.asUser();
  await db.user.update({ where: { id: mira.id }, data: { emailVerifiedAt: new Date() } });
  const made = await mira.inject({ method: "POST", url: "/api/skills", payload: { name: "Weekly digest", description: "The Friday summary.", body: "## When to use\n\nThe weekly digest.\n" } });
  assert.equal(made.statusCode, 201, made.body);
  const learned = made.json<{ skill: { id: string; body: string } }>().skill;
  const lib = await library(mira.id, "systematic-debugging", DEBUG_BODY);
  await library(mira.id, "triage", "# Triage\n", { manualOnly: true });
  await db.skill.create({ data: { userId: mira.id, slug: "brief", name: "Morning brief", body: "x", provenance: "declared", scope: { purpose: "morning-brief" } } });
  await db.skill.create({ data: { userId: mira.id, slug: "old", name: "Old", body: "x", provenance: "declared", enabled: false } });
  await db.skill.create({ data: { userId: mira.id, slug: "gone", name: "Gone", body: "x", provenance: "declared", deletedAt: new Date() } });
  const fieldnote = await createSpaceUser(db, mira.id, { name: "Fieldnote", icon: null });
  await db.skill.create({ data: { userId: fieldnote, slug: "release-notes", name: "Release notes", body: "## How I like it\n\nShort.\n", provenance: "declared" } });
  const ben = await h.asUser();
  const bens = await createSpaceUser(db, ben.id, { name: "Ben's team", icon: null });
  await db.spaceMember.create({ data: { spaceId: bens, accountId: mira.id, role: "editor", addedBy: ben.id } });
  await db.skill.create({ data: { userId: bens, slug: "bens", name: "Ben's skill", body: "x", provenance: "declared" } });
  return { mira, learned, lib, fieldnote, bens };
}

test("the manifest lists the enabled skills of the spaces a key's account owns, with body hashes, and answers 304 when nothing changed", async () => {
  const { mira, learned, lib, fieldnote } = await world();
  const key = await mint(mira);
  const first = await key.get("/api/bridge/skills/manifest");
  assert.equal(first.statusCode, 200, first.body);
  const manifest = SkillManifest.parse(first.json());
  assert.equal(first.headers.etag, `"${manifest.etag}"`);
  assert.deepEqual(manifest.spaces.map((space) => [space.spaceId, space.default ?? false, space.findSkills]), [[mira.id, true, true], [fieldnote, false, true]], "a space shared with the account is not in it");
  const home = manifest.spaces[0]!;
  assert.deepEqual(home.skills.map((skill) => skill.slug), ["systematic-debugging", "triage", "weekly-digest"], "not turned off, deleted, or made for one feature");
  const debug = home.skills.find((skill) => skill.id === lib.id)!;
  assert.equal(debug.kind, "library");
  assert.equal(debug.sha256, sha256(DEBUG_BODY));
  assert.equal(debug.size, DEBUG_BODY.length);
  assert.equal(debug.license, "MIT");
  assert.equal(debug.source?.kind, "github");
  assert.equal(home.skills.find((skill) => skill.slug === "triage")!.manualOnly, true);
  const digest = home.skills.find((skill) => skill.id === learned.id)!;
  assert.equal(digest.kind, "learned");
  assert.equal(digest.sha256, sha256(learned.body));

  const again = await key.get("/api/bridge/skills/manifest", { "if-none-match": first.headers.etag as string });
  assert.equal(again.statusCode, 304);
  assert.equal(again.body, "");
  assert.equal((await key.get("/api/bridge/skills/manifest", { "if-none-match": `W/${first.headers.etag}` })).statusCode, 304, "a tag a proxy made weak still matches");

  const edited = await mira.inject({ method: "PATCH", url: `/api/skills/${learned.id}`, payload: { body: "## When to use\n\nFridays.\n" } });
  assert.equal(edited.statusCode, 200, edited.body);
  const changed = await key.get("/api/bridge/skills/manifest", { "if-none-match": first.headers.etag as string });
  assert.equal(changed.statusCode, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);

  const body = await key.get(`/api/bridge/skills/${lib.id}/body`);
  assert.equal(body.statusCode, 200);
  assert.equal(body.body, DEBUG_BODY);
  assert.match(String(body.headers["content-type"]), /^text\/markdown/);
  assert.equal(body.headers.etag, `"${sha256(DEBUG_BODY)}"`);
  assert.equal((await key.get(`/api/bridge/skills/${lib.id}/body`, { "if-none-match": `"${sha256(DEBUG_BODY)}"` })).statusCode, 304);
  const other = await db.skill.findFirstOrThrow({ where: { userId: fieldnote } });
  assert.equal((await key.get(`/api/bridge/skills/${other.id}/body`)).statusCode, 200, "any space the key's account owns");
  const purpose = await db.skill.findFirstOrThrow({ where: { userId: mira.id, slug: "brief" } });
  assert.equal((await key.get(`/api/bridge/skills/${purpose.id}/body`)).statusCode, 404);
});

test("a key made inside one space reaches only that space; another account's skills never", async () => {
  const { mira, fieldnote, bens } = await world();
  const narrow = await h.asToken({ ...mira, id: fieldnote } as HttpUser, "bridge");
  const manifest = SkillManifest.parse((await narrow.inject({ method: "GET", url: "/api/bridge/skills/manifest" })).json());
  assert.deepEqual(manifest.spaces.map((space) => space.spaceId), [fieldnote]);
  const theirs = await db.skill.findFirstOrThrow({ where: { userId: bens } });
  const key = await mint(mira);
  assert.equal((await key.get(`/api/bridge/skills/${theirs.id}/body`)).statusCode, 404);
});

test("the computer reads the same manifest with its device token, and hears skills.changed when a skill changes", async () => {
  const { mira, learned, fieldnote } = await world();
  const deviceKey = await h.asToken(mira, "device");
  const device = await db.device.create({ data: { userId: mira.id, name: "Studio Mac", platform: "macos", tokenId: deviceKey.id, lastSeenAt: new Date() } });
  const manifest = await deviceKey.inject({ method: "GET", url: "/api/devices/self/skills/manifest" });
  assert.equal(manifest.statusCode, 200, manifest.body);
  assert.deepEqual(SkillManifest.parse(manifest.json()).spaces.map((space) => space.spaceId), [mira.id, fieldnote]);
  assert.equal((await deviceKey.inject({ method: "GET", url: `/api/devices/self/skills/${learned.id}/body` })).statusCode, 200);
  const key = await mint(mira);
  assert.equal((await key.get("/api/devices/self/skills/manifest")).statusCode, 403, "an editor key is not the computer");
  assert.equal((await deviceKey.inject({ method: "GET", url: "/api/bridge/skills/manifest" })).statusCode, 403, "nor the computer an editor");

  const heard = frames(device.id);
  await mira.inject({ method: "PATCH", url: `/api/skills/${learned.id}`, payload: { enabled: false } });
  await mira.inject({ method: "PATCH", url: `/api/skills/${learned.id}`, payload: { enabled: true } });
  await flushSkillsChanged();
  assert.deepEqual(heard.heard, [{ event: "skills.changed", data: { spaceId: mira.id } }], "two changes close together are one event");
  const trash = await mira.inject({ method: "DELETE", url: `/api/skills/${learned.id}` });
  assert.equal(trash.statusCode, 204);
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 2);
  await mira.inject({ method: "PATCH", url: "/api/settings", payload: { skills: { findInEditors: false } } });
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 3, "turning editors' find-skill off changes the computers' copy too");
  await mira.inject({ method: "PATCH", url: "/api/settings", payload: { timezone: "Europe/London" } });
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 3, "other settings do not");
  heard.stop();
});

test("find-skill on the hosted /mcp ranks the space's skills, loads the clearly best, and goes away when the owner turns it off", async () => {
  const { mira, lib } = await world();
  const key = await mint(mira);
  const whoami = (await key.get("/api/bridge/whoami")).json<{ findSkills: boolean }>();
  assert.equal(whoami.findSkills, true);

  const found = await key.get(`/api/bridge/skills/find?task=${encodeURIComponent("debug why this test fails")}`);
  assert.equal(found.statusCode, 200, found.body);
  const answer = found.json<{ matches: Array<{ id: string; source?: { commit: string } }>; loadedAutomatically: string[]; skills: Array<{ content: string; resources: string[] }> }>();
  assert.equal(answer.matches[0]!.id, lib.id);
  assert.equal(answer.matches[0]!.source?.commit, "ccccccc");
  assert.deepEqual(answer.loadedAutomatically, [lib.id]);
  assert.match(answer.skills[0]!.content, /^<skill_content name="systematic-debugging" kind="library" source="obra\/superpowers@ccccccc" license="MIT">\n# Systematic debugging/);
  assert.deepEqual(answer.skills[0]!.resources, ["root-cause-tracing.md"]);

  const loaded = await key.get(`/api/bridge/skills/${encodeURIComponent("Weekly digest")}/load`);
  assert.equal(loaded.statusCode, 200, loaded.body);
  assert.match(loaded.json<{ content: string }>().content, /kind="learned">\n## When to use/);
  const file = await key.get(`/api/bridge/skills/${lib.id}/load?resource=root-cause-tracing.md`);
  assert.equal(file.json<{ resource: { url: string } }>().resource.url, `https://raw.githubusercontent.com/obra/superpowers/${COMMIT}/skills/systematic-debugging/root-cause-tracing.md`, "the file stays on GitHub; Ensemble links it");
  assert.equal((await key.get(`/api/bridge/skills/${lib.id}/load?resource=../secret`)).statusCode, 404);

  const client = new Client({ name: "skills-test", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { authorization: `Bearer ${key.token}` } } }));
  try {
    assert.ok((await client.listTools()).tools.some((tool) => tool.name === "ensemble_find_skill"));
    assert.match(client.getInstructions() ?? "", /call ensemble_find_skill/);
    const viaMcp = await client.callTool({ name: "ensemble_find_skill", arguments: { task: "debug why this test fails" } });
    assert.notEqual(viaMcp.isError, true);
    assert.equal((viaMcp.structuredContent as { matches: Array<{ id: string }> }).matches[0]!.id, lib.id);

    await mira.inject({ method: "PATCH", url: "/api/settings", payload: { skills: { findInEditors: false } } });
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(!names.includes("ensemble_find_skill") && !names.includes("ensemble_load_skill"));
    assert.ok(names.includes("ensemble_skills"), "the rest of the bridge stays");
  } finally {
    await client.close();
  }
  assert.equal((await key.get("/api/bridge/whoami")).json<{ findSkills: boolean }>().findSkills, false);
  assert.equal((await key.get(`/api/bridge/skills/find?task=debug`)).statusCode, 403);
  const off = SkillManifest.parse((await key.get("/api/bridge/skills/manifest")).json());
  assert.equal(off.spaces[0]!.findSkills, false, "the computer's copy carries the switch");
  assert.equal(off.spaces[0]!.skills.length, 3, "and still holds the skills, for the Agents tab");
});
