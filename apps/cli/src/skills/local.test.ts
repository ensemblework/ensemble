import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { SkillManifestEntry, SkillManifestSpace } from "@ensemble/shared-types";
import { readUsage, syncSkills } from "@ensemble/skill-library/local";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import type { HubClient } from "@ensemble/context-bridge/hub";
import { buildMcp } from "../mcp.js";
import { FIND_OFF, localSkills } from "./local.js";

const temps: string[] = [];
after(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true });
});

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
/** Git's blob id of a text, as a GitHub tree lists it. */
const blobSha = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");
const COMMIT = "d".repeat(40);
const DEBUG = "---\nname: systematic-debugging\ndescription: Use when a test fails\n---\n\n# Systematic debugging\n\nFind the root cause first.\n";
const TRACING = "# Root cause tracing\n";
const DIGEST = "## When to use\n\nThe weekly digest for the team.\n";

/** Ensemble's manifest and body routes, and GitHub's raw host, counting what each was asked. */
function world() {
  const spaces: SkillManifestSpace[] = [{
    spaceId: "space-1",
    name: "Fieldnote",
    findSkills: true,
    default: true,
    skills: [
      {
        id: "s1", slug: "systematic-debugging", name: "systematic-debugging", description: "Use when a test fails or a bug appears, before proposing fixes", kind: "library", enabled: true, version: 1, sha256: sha256(DEBUG), size: DEBUG.length, license: "MIT",
        source: { kind: "github", repo: "obra/superpowers", ref: "main", commit: COMMIT, path: "skills/systematic-debugging", url: "https://github.com/obra/superpowers", files: [{ path: "root-cause-tracing.md", size: TRACING.length, sha: blobSha(TRACING) }] },
      } satisfies SkillManifestEntry,
      { id: "s2", slug: "weekly-digest", name: "Weekly digest", description: "The Friday summary.", kind: "learned", enabled: true, version: 1, sha256: sha256(DIGEST), size: DIGEST.length },
    ],
  }];
  const bodies: Record<string, string> = { s1: DEBUG, s2: DIGEST };
  const asked = { api: [] as string[], raw: 0 };
  const tag = () => `"${sha256(JSON.stringify(spaces))}"`;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.host === "raw.test") {
      asked.raw += 1;
      return new Response(TRACING);
    }
    asked.api.push(url.pathname);
    if (url.pathname === "/api/bridge/skills/manifest" || url.pathname === "/api/devices/self/skills/manifest") {
      if (new Headers(init?.headers).get("if-none-match") === tag()) return new Response(null, { status: 304 });
      return Response.json({ etag: tag().slice(1, -1), spaces }, { headers: { etag: tag() } });
    }
    const id = /\/skills\/([^/]+)\/body$/.exec(url.pathname)?.[1];
    return id && bodies[id] ? new Response(bodies[id]) : Response.json({ error: "Not found" }, { status: 404 });
  };
  return { spaces, asked, fetcher };
}

async function setup(clock = { at: new Date("2026-12-02T10:00:00Z") }) {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-skills-"));
  temps.push(dir);
  const fake = world();
  const skills = localSkills({ root: join(dir, "skills"), apiBase: "https://api.test", token: "ens_test", spaceId: "space-1", fetch: fake.fetcher, rawBase: "https://raw.test", now: () => clock.at });
  return { ...fake, skills, root: join(dir, "skills"), clock };
}

test("the first find waits for the copy, then answers from it with no server call per find", async () => {
  const { skills, asked, root } = await setup();
  const answer = (await skills.find({ task: "debug why the test fails" }, undefined)) as { matches: Array<{ id: string }>; loadedAutomatically: string[]; skills: Array<{ folder: string; resources: string[]; content: string }> };
  assert.equal(answer.matches[0]!.id, "s1");
  assert.deepEqual(answer.loadedAutomatically, ["s1"]);
  assert.equal(answer.skills[0]!.folder, join(root, "space-1", "library", "systematic-debugging"));
  assert.deepEqual(answer.skills[0]!.resources, ["root-cause-tracing.md"]);
  assert.match(answer.skills[0]!.content, /source="obra\/superpowers@ddddddd" license="MIT">\n# Systematic debugging/);
  assert.deepEqual(asked.api.sort(), ["/api/bridge/skills/manifest", "/api/bridge/skills/s1/body", "/api/bridge/skills/s2/body"]);
  assert.equal(asked.raw, 1);

  asked.api.length = 0;
  await skills.find({ task: "write the weekly digest" }, undefined);
  const loaded = (await skills.load({ id: "Weekly digest" }, undefined)) as { content: string };
  assert.match(loaded.content, /^<skill_content name="Weekly digest" kind="learned">/);
  const file = (await skills.load({ id: "s1", resource: "root-cause-tracing.md" }, undefined)) as { resource: { text: string } };
  assert.equal(file.resource.text, TRACING);
  await assert.rejects(skills.load({ id: "s1", resource: "../../index.json" }, undefined), /not one of this skill's files/);
  await assert.rejects(skills.load({ id: "nope" }, undefined), /Call ensemble_find_skill/);
  assert.deepEqual(asked.api, [], "finds and loads never ask Ensemble");
  const usage = await readUsage(root);
  assert.equal(usage.s1?.count, 1);
  assert.equal(usage.s2?.count, 2, "loaded with the find, then by name");
});

test("a copy half an hour old is checked again in the background: one conditional request", async () => {
  const { skills, asked, clock } = await setup();
  await skills.sync();
  asked.api.length = 0;
  clock.at = new Date("2026-12-02T10:10:00Z");
  await skills.find({ task: "debug a failing test" }, undefined);
  assert.deepEqual(asked.api, []);
  clock.at = new Date("2026-12-02T10:45:00Z");
  await skills.find({ task: "debug a failing test" }, undefined);
  await skills.sync();
  assert.deepEqual(asked.api, ["/api/bridge/skills/manifest"], "answered 304; the sync asked for meanwhile joins it");
  await skills.find({ task: "debug a failing test" }, undefined);
  assert.equal(asked.api.length, 1, "checked again only after another half hour");
});

test("turning the switch off reaches the copy: find refuses and the tools are told to go", async () => {
  const { skills, spaces } = await setup();
  const told: boolean[] = [];
  skills.onChange((on) => told.push(on));
  await skills.sync();
  assert.equal(await skills.findSkills(), true);
  spaces[0]!.findSkills = false;
  await skills.sync();
  assert.deepEqual(told, [true, false]);
  assert.equal(await skills.findSkills(), false);
  await assert.rejects(skills.find({ task: "debug" }, undefined), (error: Error) => error.message === FIND_OFF);
});

test("switched off, then on: the next look at the copy brings the tools back, with no call to them", async () => {
  const { skills, spaces, clock, asked } = await setup();
  spaces[0]!.findSkills = false;
  const told: boolean[] = [];
  skills.onChange((on) => told.push(on));
  await skills.sync();
  assert.deepEqual(told, [false]);
  spaces[0]!.findSkills = true;
  asked.api.length = 0;
  await skills.check();
  assert.deepEqual(asked.api, [], "a fresh copy is only looked at");
  clock.at = new Date("2026-12-02T10:31:00Z");
  await skills.check();
  assert.deepEqual(asked.api, ["/api/bridge/skills/manifest"], "an old one is checked with one conditional request");
  assert.deepEqual(told, [false, true]);
});

test("while syncing fails the checks back off up to an hour; an Ensemble without the manifest is not asked again", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-skills-"));
  temps.push(dir);
  const fake = world();
  const clock = { at: Date.parse("2026-12-02T10:00:00Z") };
  let answer: "offline" | "older" | "ok" = "offline";
  let asked = 0;
  const fetcher: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname.endsWith("/manifest")) asked += 1;
    if (answer === "offline") throw new TypeError("fetch failed");
    if (answer === "older") return Response.json({ error: "Not found" }, { status: 404 });
    return fake.fetcher(input, init);
  };
  const skills = localSkills({ root: join(dir, "skills"), apiBase: "https://api.test", token: "ens_test", spaceId: "space-1", fetch: fetcher, rawBase: "https://raw.test", now: () => new Date(clock.at) });
  // Every 5 minutes for 4 hours: tries after 0, 10, 30, 70, 130, 190 minutes (the wait doubles to an hour).
  const tried: number[] = [];
  for (let minute = 0; minute <= 240; minute += 5) {
    clock.at = Date.parse("2026-12-02T10:00:00Z") + minute * 60_000;
    const before = asked;
    await skills.check();
    if (asked > before) tried.push(minute);
  }
  assert.deepEqual(tried, [0, 10, 30, 70, 130, 190]);
  await assert.rejects(skills.find({ task: "debug" }, undefined), /has not copied/, "a find does not ask again before the wait is over");
  assert.equal(tried.length, asked);

  // Back online: the next due check syncs, and the waits start over.
  answer = "ok";
  clock.at += 60 * 60_000;
  await skills.check();
  assert.equal(asked, 7);
  assert.equal(await skills.findSkills(), true);

  // An older Ensemble answers 404: the checks stop for this process; an explicit sync still asks.
  answer = "older";
  clock.at += 31 * 60_000;
  await skills.check();
  assert.equal(asked, 8);
  for (let hour = 1; hour <= 5; hour += 1) {
    clock.at += 60 * 60_000;
    await skills.check();
    await skills.find({ task: "debug a failing test" }, undefined);
  }
  assert.equal(asked, 8);
  assert.equal((await skills.sync()).status, "unavailable");
  assert.equal(asked, 9);
});

test("the runtime's own sync of the copy is noticed without a request of this key", async () => {
  const { skills, spaces, root, asked, fetcher } = await setup();
  const told: boolean[] = [];
  skills.onChange((on) => told.push(on));
  await skills.sync();
  spaces[0]!.findSkills = false;
  await syncSkills({ root, apiBase: "https://api.test", via: "device", headers: { authorization: "Bearer device" }, fetch: fetcher, rawBase: "https://raw.test", now: () => new Date("2026-12-02T10:01:00Z") });
  asked.api.length = 0;
  await skills.check();
  assert.deepEqual(told, [true, false]);
  assert.deepEqual(asked.api, []);
});

test("ensemble mcp: tools off at start come back when the owner turns find-skill on, and the session was told to use them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-mcp-"));
  temps.push(dir);
  const fake = world();
  fake.spaces[0]!.findSkills = false;
  const clock = { at: new Date("2026-12-02T10:00:00Z") };
  const hub: HubClient = { get: async (path) => (path === "/api/bridge/whoami" ? { canWrite: false, canUseApps: false, apps: [], spaceId: "space-1", findSkills: false } : {}) };
  const built = await buildMcp({ hub, dataHome: dir, apiBase: "https://api.test", token: "ens_test", skills: { fetch: fake.fetcher, rawBase: "https://raw.test", now: () => clock.at }, checkMs: 60 * 60_000 });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await built.server.connect(serverTransport);
  const client = new Client({ name: "ensemble-cli-mcp-test", version: "0" });
  await client.connect(clientTransport);
  try {
    await built.skills!.sync();
    const names = async () => (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(!(await names()).includes("ensemble_find_skill"));
    assert.match(client.getInstructions() ?? "", /When ensemble_find_skill is offered, call it before starting a task/);
    fake.spaces[0]!.findSkills = true;
    const changed = new Promise<void>((resolve) => client.setNotificationHandler(ToolListChangedNotificationSchema, () => resolve()));
    clock.at = new Date("2026-12-02T10:31:00Z");
    await built.skills!.check();
    await changed;
    assert.ok((await names()).includes("ensemble_find_skill"));
    const found = await client.callTool({ name: "ensemble_find_skill", arguments: { task: "debug why the test fails" } });
    assert.equal((found.structuredContent as { matches: Array<{ id: string }> }).matches[0]!.id, "s1");
  } finally {
    built.stop();
    await client.close();
  }
});
