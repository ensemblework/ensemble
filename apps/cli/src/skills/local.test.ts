import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { SKILL_TRUST, type SkillManifestEntry, type SkillManifestSpace } from "@ensemble/shared-types";
import { readUsage, syncSkills } from "@ensemble/skill-library/local";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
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
        id: "s1", slug: "systematic-debugging", name: "systematic-debugging", description: "Use when a test fails or a bug appears, before proposing fixes", kind: "library", provenance: "library", url: "https://app.test/skills?skill=s1", enabled: true, version: 1, sha256: sha256(DEBUG), size: DEBUG.length, license: "MIT",
        source: { kind: "github", repo: "obra/superpowers", ref: "main", commit: COMMIT, path: "skills/systematic-debugging", url: "https://github.com/obra/superpowers", files: [{ path: "root-cause-tracing.md", size: TRACING.length, sha: blobSha(TRACING) }] },
      } satisfies SkillManifestEntry,
      { id: "s2", slug: "weekly-digest", name: "Weekly digest", description: "The Friday summary.", kind: "learned", provenance: "declared", url: "https://app.test/skills?skill=s2", enabled: true, version: 1, sha256: sha256(DIGEST), size: DIGEST.length },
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
  return { spaces, asked, fetcher, bodies };
}

async function setup(clock = { at: new Date("2026-12-02T10:00:00Z") }, shared?: string | null) {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-skills-"));
  temps.push(dir);
  const fake = world();
  const skills = localSkills({ root: join(dir, "skills"), apiBase: "https://api.test", token: "ens_test", spaceId: "space-1", fetch: fake.fetcher, rawBase: "https://raw.test", now: () => clock.at, ...(shared === undefined ? {} : { shared }) });
  return { ...fake, skills, root: join(dir, "skills"), clock };
}

const DIAGRAMS = "---\nname: block-diagrams\ndescription: Draw and edit Ensemble block diagrams. Use when the person asks for a diagram or flowchart.\nlicense: FSL-1.1-MIT\nmetadata:\n  audience: assistant, agent\n  keywords: diagram, flowchart, architecture\n---\n\n# Block diagrams\n\nDraw only what the facts name.\n";
const DSL = "The diagram language.\n";
const PLANNING = "---\nname: planning\ndescription: Use when a request needs three or more steps.\nlicense: FSL-1.1-MIT\nmetadata:\n  audience: node\n  keywords: plan, steps\n---\n\nSize the work before you plan it.\n";

/** An install's share/skills as packages/prompts writes it: one skill for agents with a reference, one for nodes only. */
async function sharedSkills(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-share-"));
  temps.push(dir);
  const file = async (path: string, text: string) => {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), text);
    return { path: path.split("/").slice(1).join("/"), size: Buffer.byteLength(text), sha256: sha256(text) };
  };
  const skills = [
    { name: "block-diagrams", description: "Draw and edit Ensemble block diagrams. Use when the person asks for a diagram or flowchart.", audience: ["assistant", "agent"], keywords: ["diagram", "flowchart", "architecture"], sha256: "a".repeat(64), files: [await file("block-diagrams/SKILL.md", DIAGRAMS), await file("block-diagrams/references/dsl.md", DSL)] },
    { name: "planning", description: "Use when a request needs three or more steps.", audience: ["node"], keywords: ["plan", "steps"], sha256: "b".repeat(64), files: [await file("planning/SKILL.md", PLANNING)] },
  ];
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ schema: "ensemble.skills.share.v1", release: "0.9.20", skills }));
  return dir;
}

test("Ensemble's own skills for agents are found and loaded beside the owner's, from this install's share/skills, with no server call", async () => {
  const shared = await sharedSkills();
  const { skills, asked } = await setup(undefined, shared);
  await skills.sync();
  asked.api.length = 0;
  type Answer = { matches: Array<{ id: string; kind: string }>; loadedAutomatically: string[]; skills: Array<{ folder: string; resources: string[]; content: string }> };
  const answer = (await skills.find({ task: "draw a flowchart diagram of the architecture" }, undefined)) as Answer;
  assert.deepEqual(answer.matches.map((match) => [match.id, match.kind]), [["ensemble:block-diagrams", "ensemble"]]);
  assert.deepEqual(answer.loadedAutomatically, ["ensemble:block-diagrams"]);
  assert.equal(answer.skills[0]!.folder, join(shared, "block-diagrams"));
  assert.deepEqual(answer.skills[0]!.resources, ["references/dsl.md"]);
  assert.match(answer.skills[0]!.content, /^<skill_content name="block-diagrams" kind="ensemble">\n# Block diagrams\n\nDraw only what the facts name\.\n<\/skill_content>/);
  // The owner's skills rank beside them as before.
  assert.equal(((await skills.find({ task: "debug why the test fails" }, undefined)) as Answer).matches[0]!.id, "s1");
  assert.deepEqual(((await skills.find({ task: "draw a flowchart diagram", kinds: ["learned", "library"] }, undefined)) as Answer).matches, [], "only the kinds asked for");

  const loaded = (await skills.load({ id: "block-diagrams" }, undefined)) as { id: string; kind: string; paths: string[] };
  assert.equal(loaded.id, "ensemble:block-diagrams");
  assert.deepEqual(loaded.paths, [join(shared, "block-diagrams", "references", "dsl.md")], "its references as paths on this computer");
  assert.equal(((await skills.load({ id: "ensemble:block-diagrams", resource: "references/dsl.md" }, undefined)) as { resource: { text: string } }).resource.text, DSL);
  // A skill only Ensemble Node reads is not an agent's.
  assert.ok(!((await skills.find({ task: "plan the steps" }, undefined)) as Answer).matches.some((match) => match.kind === "ensemble"));
  assert.deepEqual(asked.api, [], "finds and loads never ask Ensemble");
  assert.equal(await skills.load({ id: "planning" }, undefined), null, "not here: the copy looks again once, then Ensemble answers");
});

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
  assert.deepEqual(asked.api, [], "finds and loads never ask Ensemble");
  assert.equal(await skills.load({ id: "nope" }, undefined), null, "not in the copy even after a sync: Ensemble's to answer");
  assert.deepEqual(asked.api, ["/api/bridge/skills/manifest"], "an id the copy lacks: one conditional request");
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

test("ensemble mcp asks Ensemble once at start, unless this key synced a moment ago and its copy agrees about the switch", async () => {
  const { skills, asked, clock } = await setup();
  await skills.start({ findSkills: true });
  assert.deepEqual(asked.api.filter((path) => path.endsWith("/manifest")), ["/api/bridge/skills/manifest"], "no copy yet: one sync");
  asked.api.length = 0;
  clock.at = new Date("2026-12-02T10:01:30Z");
  await skills.start({ findSkills: true });
  await skills.start();
  assert.deepEqual(asked.api, [], "synced 90 seconds ago (sessions starting together): no request");
  await skills.start({ findSkills: false });
  assert.deepEqual(asked.api, ["/api/bridge/skills/manifest"], "Ensemble says otherwise about the switch: one conditional request");
  asked.api.length = 0;
  clock.at = new Date("2026-12-02T10:05:00Z");
  await skills.start({ findSkills: true });
  assert.deepEqual(asked.api, ["/api/bridge/skills/manifest"], "a few minutes old: one conditional request, so a new session sees today's skills");
});

test("ensemble_skills leaves the answer to Ensemble when it refused the key, or says otherwise about the switch than the copy", async () => {
  const { spaces, fetcher, clock, root } = await setup();
  let offline = false;
  const skills = localSkills({ root, apiBase: "https://api.test", token: "ens_test", spaceId: "space-1", fetch: (input, init) => (offline ? Promise.reject(new TypeError("fetch failed")) : fetcher(input, init)), rawBase: "https://raw.test", now: () => clock.at });
  await skills.sync();
  assert.ok(await skills.list({}, undefined), "the copy answers");
  // whoami says the switch is off, and the copy cannot be brought in step.
  offline = true;
  await skills.start({ findSkills: false });
  assert.equal(await skills.list({}, undefined), null, "Ensemble says otherwise than the copy: Ensemble answers");
  assert.equal(await skills.read("s2", undefined), null);
  // In step again, both off: refused here with Ensemble's own words.
  offline = false;
  spaces[0]!.findSkills = false;
  await skills.sync();
  await assert.rejects(skills.list({}, undefined), (error: Error) => error.message === FIND_OFF);

  const revoked = localSkills({ root, apiBase: "https://api.test", token: "ens_revoked", spaceId: "space-1", fetch: async () => Response.json({ error: "This key was revoked." }, { status: 401 }), rawBase: "https://raw.test", now: () => clock.at });
  await revoked.start({ refused: true });
  assert.equal(await revoked.list({}, undefined), null, "a revoked key: Ensemble answers with its refusal");
  assert.equal(await revoked.read("s2", undefined), null);
  assert.equal(await revoked.findSkills(), false, "and find-skill is offered to it no more");
});

test("ensemble_skills lists and reads from the copy with no request; turned-off skills and others go to Ensemble; refused while the switch is off", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-mcp-"));
  temps.push(dir);
  const fake = world();
  const hubAsked: string[] = [];
  const hub: HubClient = {
    get: async (path) => {
      hubAsked.push(path);
      return path === "/api/bridge/whoami" ? { canWrite: false, canUseApps: false, apps: [], spaceId: "space-1", findSkills: true } : { skills: [], from: "Ensemble" };
    },
  };
  const built = await buildMcp({ hub, dataHome: dir, apiBase: "https://api.test", token: "ens_test", skills: { fetch: fake.fetcher, rawBase: "https://raw.test", now: () => new Date("2026-12-02T10:00:00Z") }, checkMs: 60 * 60_000 });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await built.server.connect(serverTransport);
  const client = new Client({ name: "ensemble-cli-mcp-test", version: "0" });
  await client.connect(clientTransport);
  try {
    assert.deepEqual(built.live, { findSkills: true });
    await built.skills!.start(built.live);
    hubAsked.length = 0;
    fake.asked.api.length = 0;
    const call = async (args: Record<string, unknown>) => (await client.callTool({ name: "ensemble_skills", arguments: args })) as { structuredContent?: Record<string, any>; isError?: boolean; content: Array<{ text: string }> };
    const list = (await call({})).structuredContent!;
    assert.deepEqual(list.skills.map((skill: { name: string; skillKind: string; provenance: string; url: string; trust: string }) => [skill.name, skill.skillKind, skill.provenance, skill.url, skill.trust]), [["systematic-debugging", "library", "library", "https://app.test/skills?skill=s1", "untrusted"], ["Weekly digest", "learned", "declared", "https://app.test/skills?skill=s2", "trusted"]]);
    assert.deepEqual(Object.keys(list.skills[0]).sort(), ["description", "enabled", "folder", "id", "kind", "license", "name", "provenance", "skillKind", "slug", "source", "trust", "trustLabel", "url", "version"], "Ensemble's fields and the folder on this computer");
    assert.equal(list.gaps, undefined, "the copy names no gaps");
    assert.deepEqual(list.skills[0].source, { kind: "github", repo: "obra/superpowers", commit: COMMIT, path: "skills/systematic-debugging", url: "https://github.com/obra/superpowers" });
    assert.equal(list.notes, SKILL_TRUST.listNote, "the trust wording every surface uses");
    assert.deepEqual((await call({ query: "friday" })).structuredContent!.skills.map((skill: { id: string }) => skill.id), ["s2"]);
    const digest = (await call({ id: "s2" })).structuredContent!;
    assert.deepEqual([digest.body.text, digest.body.totalCharacters, digest.trustLabel], [DIGEST, DIGEST.length, SKILL_TRUST.learnedRead]);
    assert.match((await call({ id: "s1" })).structuredContent!.trustLabel, /Current text only\.$/);
    assert.deepEqual([hubAsked, fake.asked.api], [[], []], "answered here: no call to Ensemble");

    assert.equal((await call({ includeDisabled: true })).structuredContent!.from, "Ensemble", "turned-off skills are Ensemble's to list");
    assert.equal((await call({ id: "not-in-the-copy" })).structuredContent!.from, "Ensemble");
    assert.deepEqual(hubAsked, ["/api/bridge/skills", "/api/bridge/skills/not-in-the-copy"]);

    fake.spaces[0]!.findSkills = false;
    await built.skills!.sync();
    const refused = await call({});
    assert.equal(refused.isError, true);
    assert.equal(refused.content[0]!.text, FIND_OFF, "as find refuses");
  } finally {
    built.stop();
    await client.close();
  }
});

test("ensemble_load_skill for a skill the copy lacks: one sync and the copy answers; one it never lists, Ensemble answers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-mcp-"));
  temps.push(dir);
  const fake = world();
  const hubAsked: string[] = [];
  const hub: HubClient = {
    get: async (path) => {
      hubAsked.push(path);
      return path === "/api/bridge/whoami" ? { canWrite: false, canUseApps: false, apps: [], spaceId: "space-1", findSkills: true } : { id: "s9", content: "<skill_content>From Ensemble</skill_content>", from: "Ensemble" };
    },
  };
  const built = await buildMcp({ hub, dataHome: dir, apiBase: "https://api.test", token: "ens_test", skills: { fetch: fake.fetcher, rawBase: "https://raw.test", now: () => new Date("2026-12-02T10:00:00Z") }, checkMs: 60 * 60_000 });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await built.server.connect(serverTransport);
  const client = new Client({ name: "ensemble-cli-mcp-test", version: "0" });
  await client.connect(clientTransport);
  try {
    await built.skills!.start(built.live);
    // Made a moment ago, after this key's copy: the brief names it.
    const NEW = "## When to use\n\nRelease days.\n";
    fake.bodies.s3 = NEW;
    fake.spaces[0]!.skills.push({ id: "s3", slug: "release-day", name: "Release day", description: "Release days.", kind: "learned", enabled: true, version: 1, sha256: sha256(NEW), size: NEW.length });
    hubAsked.length = 0;
    fake.asked.api.length = 0;
    const load = async (id: string) => (await client.callTool({ name: "ensemble_load_skill", arguments: { id } })) as { structuredContent?: Record<string, any>; isError?: boolean };
    const fresh = await load("s3");
    assert.notEqual(fresh.isError, true);
    assert.match(fresh.structuredContent!.content, /^<skill_content name="Release day" kind="learned">\n## When to use/);
    assert.deepEqual(fake.asked.api.sort(), ["/api/bridge/skills/manifest", "/api/bridge/skills/s3/body"], "one sync brought it");
    assert.deepEqual(hubAsked, []);
    fake.asked.api.length = 0;
    const elsewhere = await load("s9");
    assert.equal(elsewhere.structuredContent!.from, "Ensemble", "still missing after a sync: Ensemble loads it");
    assert.deepEqual([fake.asked.api, hubAsked], [["/api/bridge/skills/manifest"], ["/api/bridge/skills/s9/load"]]);
  } finally {
    built.stop();
    await client.close();
  }
});

test("ensemble mcp serves the MCP skills extension from the copy and share/skills, and serves none while find-skill is off", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-cli-mcp-ext-"));
  temps.push(dir);
  const shared = await sharedSkills();
  const fake = world();
  const clock = { at: new Date("2026-12-02T10:00:00Z") };
  const hub: HubClient = { get: async (path) => (path === "/api/bridge/whoami" ? { canWrite: false, canUseApps: false, apps: [], spaceId: "space-1", findSkills: true } : {}) };
  const built = await buildMcp({ hub, dataHome: dir, apiBase: "https://api.test", token: "ens_test", skills: { fetch: fake.fetcher, rawBase: "https://raw.test", now: () => clock.at, shared }, checkMs: 60 * 60_000 });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await built.server.connect(serverTransport);
  const client = new Client({ name: "ensemble-cli-mcp-test", version: "0" });
  await client.connect(clientTransport);
  const Listed = z.object({ skills: z.array(z.object({ uri: z.string(), frontmatter: z.record(z.unknown()), resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })) })) }).passthrough();
  try {
    await built.skills!.sync();
    assert.ok(client.getServerCapabilities()?.extensions?.["io.modelcontextprotocol/skills"]);
    const list = await client.request({ method: "skills/list", params: {} }, Listed);
    assert.deepEqual(
      list.skills.map((entry) => [entry.uri, entry.resources.map((row) => row.uri)]),
      [
        ["skill://learned/weekly-digest/SKILL.md", ["skill://learned/weekly-digest/SKILL.md"]],
        ["skill://library/systematic-debugging/SKILL.md", ["skill://library/systematic-debugging/SKILL.md", "skill://library/systematic-debugging/root-cause-tracing.md"]],
        ["skill://ensemble/block-diagrams/SKILL.md", ["skill://ensemble/block-diagrams/SKILL.md", "skill://ensemble/block-diagrams/references/dsl.md"]],
      ],
      "the owner's skills, then Ensemble's own for agents (not one only nodes read)",
    );
    assert.equal(list.skills[0]!.frontmatter.description, "The Friday summary.");
    for (const entry of list.skills) {
      for (const resource of entry.resources) {
        const [content] = (await client.readResource({ uri: resource.uri })).contents;
        assert.equal(resource.digest, `sha256:${sha256((content as { text: string }).text)}`, resource.uri);
      }
    }
    const [tracing] = (await client.readResource({ uri: "skill://library/systematic-debugging/root-cause-tracing.md" })).contents;
    assert.equal((tracing as { text: string }).text, TRACING);

    fake.spaces[0]!.findSkills = false;
    await built.skills!.sync();
    assert.deepEqual((await client.request({ method: "skills/list", params: {} }, Listed)).skills, [], "switched off: none listed");
    await assert.rejects(client.request({ method: "skills/get", params: { uri: "skill://learned/weekly-digest/SKILL.md" } }, z.object({}).passthrough()), /Unknown skill/);
  } finally {
    built.stop();
    await client.close();
  }
});
