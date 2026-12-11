import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { SkillManifestEntry, SkillManifestSpace } from "@ensemble/shared-types/skills";
import { credentialKey, INDEX_FILE, takeSyncLock, type LocalIndex, type LocalSpace } from "./store.js";
import { blobSha } from "../fixtures.js";
import { syncSkills } from "./sync.js";
import { localFinder, localResource, readLocalCopy, recordUse, readUsage, spaceOf } from "./read.js";
import { findSkill } from "../find.js";

const temps: string[] = [];
after(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true });
});
async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ensemble-skills-"));
  temps.push(dir);
  return join(dir, "skills");
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const COMMIT = "a".repeat(40);
const API = "https://api.test";
const RAW = "https://raw.test";

type RawFile = { path: string; text: string };

function libraryEntry(id: string, slug: string, body: string, files: RawFile[], extra: Partial<SkillManifestEntry> = {}): SkillManifestEntry {
  return {
    id, slug, name: slug, description: `${slug} skill`, kind: "library", enabled: true, version: 1, sha256: sha256(body), size: body.length,
    source: {
      kind: "github", repo: "obra/superpowers", ref: "main", commit: COMMIT, path: `skills/${slug}`, url: `https://github.com/obra/superpowers/tree/main/skills/${slug}`,
      files: [{ path: "SKILL.md", size: Buffer.byteLength(body), sha: blobSha(body) }, ...files.map((file) => ({ path: file.path, size: Buffer.byteLength(file.text), sha: blobSha(file.text) }))],
    },
    license: "MIT",
    ...extra,
  };
}

function learnedEntry(id: string, slug: string, body: string): SkillManifestEntry {
  return { id, slug, name: slug.replace(/-/g, " "), description: `How I do ${slug}`, kind: "learned", enabled: true, version: 1, sha256: sha256(body), size: body.length };
}

/** Ensemble's manifest and body routes, and raw.githubusercontent.com, in one fetch. */
function fakeWorld() {
  const state = {
    spaces: [] as SkillManifestSpace[],
    bodies: new Map<string, string>(),
    raw: new Map<string, { status: number; text?: string }>(),
    calls: { manifest: 0, notModified: 0, body: [] as string[], raw: [] as string[] },
    /** A body that differs from the manifest's hash, as when a skill changes mid-sync. */
    wrongBody: new Set<string>(),
  };
  const etag = () => `"${sha256(JSON.stringify(state.spaces))}"`;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (url.origin === RAW) {
      state.calls.raw.push(url.pathname);
      const file = state.raw.get(url.pathname);
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(file.text ?? "", { status: file.status });
    }
    assert.equal(headers.get("authorization"), "Bearer ens_test");
    if (url.pathname === "/api/bridge/skills/manifest") {
      state.calls.manifest += 1;
      if (headers.get("if-none-match") === etag()) {
        state.calls.notModified += 1;
        return new Response(null, { status: 304, headers: { etag: etag() } });
      }
      return Response.json({ etag: etag().slice(1, -1), spaces: state.spaces }, { headers: { etag: etag() } });
    }
    const body = /^\/api\/bridge\/skills\/([^/]+)\/body$/.exec(url.pathname);
    if (body) {
      const id = decodeURIComponent(body[1]!);
      state.calls.body.push(id);
      const text = state.bodies.get(id);
      if (text === undefined) return Response.json({ error: "Skill not found." }, { status: 404 });
      return new Response(state.wrongBody.has(id) ? `${text} (changed)` : text, { headers: { "content-type": "text/markdown; charset=utf-8", etag: `"${sha256(text)}"` } });
    }
    return Response.json({ error: "No such route." }, { status: 404 });
  };
  const put = (spaceId: string, entries: Array<{ entry: SkillManifestEntry; body: string; files?: RawFile[] }>, extra: Partial<SkillManifestSpace> = {}) => {
    state.spaces = [...state.spaces.filter((space) => space.spaceId !== spaceId), { spaceId, findSkills: true, ...extra, skills: entries.map((row) => row.entry) }];
    for (const row of entries) {
      state.bodies.set(row.entry.id, row.body);
      for (const file of row.files ?? []) {
        const source = row.entry.source as { path: string };
        state.raw.set(`/obra/superpowers/${COMMIT}/${source.path}/${file.path}`, { status: 200, text: file.text });
      }
    }
  };
  const reset = () => {
    state.calls = { manifest: 0, notModified: 0, body: [], raw: [] };
  };
  return { state, fetcher, put, reset };
}

const readIndex = async (root: string) => JSON.parse(await readFile(join(root, INDEX_FILE), "utf8")) as LocalIndex;
const keyTag = (index: LocalIndex) => index.credentials[credentialKey("bridge", "Bearer ens_test")]?.etag;

const options = (root: string, fetcher: typeof fetch, now = () => new Date("2026-12-02T10:00:00Z")) => ({ root, apiBase: API, via: "bridge" as const, headers: { authorization: "Bearer ens_test" }, fetch: fetcher, rawBase: RAW, now });

const DEBUG_BODY = "---\nname: systematic-debugging\ndescription: Use when a test fails\n---\n\n# Systematic debugging\n\nFind the root cause first.\n";
const DEBUG_FILES: RawFile[] = [
  { path: "root-cause-tracing.md", text: "# Root cause tracing\n" },
  { path: "references/defense-in-depth.md", text: "# Defense in depth\n" },
];
const DIGEST_BODY = "## When to use\n\nThe weekly digest.\n";

async function listTree(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listTree(join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out.sort();
}

test("the first sync copies bodies and a library skill's files, each checked; the next costs one 304", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  world.put("space-1", [
    { entry: libraryEntry("s1", "systematic-debugging", DEBUG_BODY, DEBUG_FILES), body: DEBUG_BODY, files: DEBUG_FILES },
    { entry: learnedEntry("s2", "weekly-digest", DIGEST_BODY), body: DIGEST_BODY },
  ], { name: "Fieldnote", default: true });

  const first = await syncSkills(options(root, world.fetcher));
  assert.equal(first.status, "updated", first.error);
  assert.deepEqual({ skills: first.skills, bodies: first.bodies, files: first.files }, { skills: 2, bodies: 2, files: { fetched: 2, failed: 0 } });
  assert.deepEqual(await listTree(root), [
    "index.json",
    "space-1/learned/weekly-digest/SKILL.md",
    "space-1/library/systematic-debugging/SKILL.md",
    "space-1/library/systematic-debugging/references/defense-in-depth.md",
    "space-1/library/systematic-debugging/root-cause-tracing.md",
    "space-1/manifest.json",
  ]);
  assert.equal(await readFile(join(root, "space-1/library/systematic-debugging/SKILL.md"), "utf8"), DEBUG_BODY);
  assert.deepEqual(world.state.calls.raw.sort(), [`/obra/superpowers/${COMMIT}/skills/systematic-debugging/references/defense-in-depth.md`, `/obra/superpowers/${COMMIT}/skills/systematic-debugging/root-cause-tracing.md`], "SKILL.md comes from Ensemble, never from GitHub");
  const space = JSON.parse(await readFile(join(root, "space-1/manifest.json"), "utf8")) as LocalSpace;
  assert.equal(space.name, "Fieldnote");
  assert.equal(space.findSkills, true);
  assert.ok(space.skills.find((skill) => skill.id === "s1")!.files!.every((file) => file.ok));

  world.reset();
  const second = await syncSkills(options(root, world.fetcher));
  assert.equal(second.status, "unchanged");
  assert.deepEqual(world.state.calls, { manifest: 1, notModified: 1, body: [], raw: [] }, "one conditional request, nothing else");
});

test("only changed bodies move; removed skills and spaces are pruned; a renamed skill moves folder", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  const other = "## When to use\n\nStand-ups.\n";
  world.put("space-1", [
    { entry: libraryEntry("s1", "systematic-debugging", DEBUG_BODY, DEBUG_FILES), body: DEBUG_BODY, files: DEBUG_FILES },
    { entry: learnedEntry("s2", "weekly-digest", DIGEST_BODY), body: DIGEST_BODY },
    { entry: learnedEntry("s3", "standup", other), body: other },
  ]);
  world.put("space-2", [{ entry: learnedEntry("s4", "standup", other), body: other }]);
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "updated");

  const edited = `${DIGEST_BODY}\nShort lines.\n`;
  world.state.spaces = [];
  world.put("space-1", [
    { entry: libraryEntry("s1", "systematic-debugging", DEBUG_BODY, DEBUG_FILES), body: DEBUG_BODY, files: DEBUG_FILES },
    { entry: { ...learnedEntry("s2", "weekly-summary", edited) }, body: edited },
  ]);
  world.reset();
  const result = await syncSkills(options(root, world.fetcher));
  assert.equal(result.status, "updated", result.error);
  assert.deepEqual(world.state.calls.body, ["s2"], "the unchanged skill is not fetched again");
  assert.deepEqual(world.state.calls.raw, [], "nor are its files");
  assert.equal(result.removed, 2);
  assert.deepEqual(await listTree(root), [
    "index.json",
    "space-1/learned/weekly-summary/SKILL.md",
    "space-1/library/systematic-debugging/SKILL.md",
    "space-1/library/systematic-debugging/references/defense-in-depth.md",
    "space-1/library/systematic-debugging/root-cause-tracing.md",
    "space-1/manifest.json",
  ]);
});

test("a file that does not match its blob id is not written; one GitHub could not send is tried again later", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  world.put("space-1", [{ entry: libraryEntry("s1", "systematic-debugging", DEBUG_BODY, DEBUG_FILES), body: DEBUG_BODY, files: DEBUG_FILES }]);
  const base = `/obra/superpowers/${COMMIT}/skills/systematic-debugging`;
  world.state.raw.set(`${base}/root-cause-tracing.md`, { status: 200, text: "# Something else\n" });
  world.state.raw.set(`${base}/references/defense-in-depth.md`, { status: 503 });
  const first = await syncSkills(options(root, world.fetcher));
  assert.equal(first.status, "updated");
  assert.deepEqual(first.files, { fetched: 0, failed: 2 });
  const space = JSON.parse(await readFile(join(root, "space-1/manifest.json"), "utf8")) as LocalSpace;
  const files = Object.fromEntries(space.skills[0]!.files!.map((file) => [file.path, file]));
  assert.equal(files["root-cause-tracing.md"]!.ok, false);
  assert.match(files["root-cause-tracing.md"]!.reason!, /does not match/);
  assert.equal(files["root-cause-tracing.md"]!.retry, undefined);
  assert.equal(files["references/defense-in-depth.md"]!.retry, true);
  assert.equal(existsSync(join(root, "space-1/library/systematic-debugging/root-cause-tracing.md")), false);
  assert.ok(keyTag(await readIndex(root)), "files that fail do not hold back the manifest");

  world.state.raw.set(`${base}/references/defense-in-depth.md`, { status: 200, text: DEBUG_FILES[1]!.text });
  world.reset();
  const soon = await syncSkills(options(root, world.fetcher, () => new Date("2026-12-02T10:10:00Z")));
  assert.equal(soon.status, "unchanged");
  assert.deepEqual(world.state.calls.raw, [], "not before half an hour");
  world.reset();
  const later = await syncSkills(options(root, world.fetcher, () => new Date("2026-12-02T11:00:00Z")));
  assert.equal(later.status, "unchanged");
  assert.deepEqual(world.state.calls.raw, [`${base}/references/defense-in-depth.md`], "only the file that may pass, from GitHub");
  assert.equal(world.state.calls.body.length, 0);
  assert.ok(existsSync(join(root, "space-1/library/systematic-debugging/references/defense-in-depth.md")));
});

test("a body that changed while copying keeps the manifest from being saved, so the next sync asks in full", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  world.put("space-1", [{ entry: learnedEntry("s2", "weekly-digest", DIGEST_BODY), body: DIGEST_BODY }]);
  world.state.wrongBody.add("s2");
  const first = await syncSkills(options(root, world.fetcher));
  assert.equal(first.status, "updated");
  assert.match(first.error ?? "", /next sync/);
  assert.equal(existsSync(join(root, "space-1/learned/weekly-digest/SKILL.md")), false);
  assert.equal(keyTag(await readIndex(root)), undefined);
  world.state.wrongBody.clear();
  world.reset();
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "updated");
  assert.equal(world.state.calls.notModified, 0);
  assert.deepEqual(world.state.calls.body, ["s2"]);
});

test("a body that starts with a BOM is copied as it is, BOM included, and matches its hash", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  const body = `\uFEFF${DIGEST_BODY}`;
  world.put("space-1", [{ entry: learnedEntry("s2", "weekly-digest", body), body }]);
  const first = await syncSkills(options(root, world.fetcher));
  assert.equal(first.status, "updated", first.error);
  assert.equal(first.error, undefined);
  const copied = await readFile(join(root, "space-1/learned/weekly-digest/SKILL.md"));
  assert.deepEqual([...copied.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(sha256(copied.toString("utf8")), sha256(body));
  world.reset();
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "unchanged", "the next sync is one 304");
});

test("a SKILL.md removed by hand is fetched again", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  world.put("space-1", [{ entry: learnedEntry("s2", "weekly-digest", DIGEST_BODY), body: DIGEST_BODY }]);
  await syncSkills(options(root, world.fetcher));
  await rm(join(root, "space-1/learned/weekly-digest/SKILL.md"));
  world.reset();
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "updated");
  assert.deepEqual(world.state.calls.body, ["s2"]);
  assert.equal(world.state.calls.notModified, 0);
});

test("links planted in the copy are replaced, never written through; nothing temporary is left", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  world.put("space-1", [{ entry: libraryEntry("s1", "systematic-debugging", DEBUG_BODY, DEBUG_FILES), body: DEBUG_BODY, files: DEBUG_FILES }]);
  const outside = await mkdtemp(join(tmpdir(), "ensemble-outside-"));
  temps.push(outside);
  await mkdir(join(root, "space-1", "library"), { recursive: true });
  await symlink(outside, join(root, "space-1", "library", "systematic-debugging"));
  const result = await syncSkills(options(root, world.fetcher));
  assert.equal(result.status, "updated", result.error);
  assert.deepEqual(await readdir(outside), [], "nothing was written outside the copy");
  assert.ok((await lstat(join(root, "space-1", "library", "systematic-debugging"))).isDirectory());
  assert.ok(!(await listTree(root)).some((path) => path.endsWith(".tmp")));

  const linkedRoot = await tempRoot();
  await mkdir(join(linkedRoot, ".."), { recursive: true });
  await symlink(outside, linkedRoot);
  const refused = await syncSkills(options(linkedRoot, world.fetcher));
  assert.equal(refused.status, "failed");
  assert.match(refused.error!, /not a folder Ensemble made/);
});

test("names a computer cannot hold are recorded, not written", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  const files = [{ path: "notes/what?.md", text: "x" }];
  world.put("space-1", [{ entry: libraryEntry("s1", "odd", DEBUG_BODY, files), body: DEBUG_BODY, files }]);
  await syncSkills(options(root, world.fetcher));
  const space = JSON.parse(await readFile(join(root, "space-1/manifest.json"), "utf8")) as LocalSpace;
  assert.equal(space.skills[0]!.files![0]!.ok, false);
  assert.match(space.skills[0]!.files![0]!.reason!, /characters/);
  assert.deepEqual(world.state.calls.raw, []);
});

test("one sync at a time: another one is told the copy is busy", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  await mkdir(root, { recursive: true });
  const release = await takeSyncLock(root);
  assert.ok(release);
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "busy");
  await release!();
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "updated");
  await writeFile(join(root, ".sync.lock"), JSON.stringify({ pid: 999_999_999, host: (await import("node:os")).hostname(), at: Date.now() }));
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "unchanged", "a lock whose process is gone is taken over");
});

test("an older Ensemble without the manifest leaves the copy alone; a refused key is a failure", async () => {
  const root = await tempRoot();
  const none: typeof fetch = async () => Response.json({ error: "Not found" }, { status: 404 });
  assert.equal((await syncSkills(options(root, none))).status, "unavailable");
  const refused: typeof fetch = async () => Response.json({ error: "Sign in to Ensemble first." }, { status: 401 });
  const failed = await syncSkills(options(root, refused));
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "Sign in to Ensemble first.");
});

test("the copy answers find-skill, its files and usage without the network", async () => {
  const root = await tempRoot();
  const world = fakeWorld();
  world.put("space-1", [
    { entry: libraryEntry("s1", "systematic-debugging", DEBUG_BODY, DEBUG_FILES, { manualOnly: false }), body: DEBUG_BODY, files: DEBUG_FILES },
    { entry: learnedEntry("s2", "weekly-digest", DIGEST_BODY), body: DIGEST_BODY },
  ], { name: "Fieldnote", default: true });
  world.put("space-2", [], { name: "Home", findSkills: false });
  await syncSkills(options(root, world.fetcher));
  const copy = await readLocalCopy(root);
  assert.equal(spaceOf(copy)!.spaceId, "space-1");
  assert.equal(spaceOf(copy, "home")!.spaceId, "space-2");
  assert.equal(spaceOf(copy, "Home")!.findSkills, false);
  const finder = await localFinder(copy, spaceOf(copy)!);
  const card = finder.cards.get("s1")!;
  assert.equal(card.folder, join(root, "space-1/library/systematic-debugging"));
  assert.deepEqual(card.resources, ["references/defense-in-depth.md", "root-cause-tracing.md"]);
  const answer = await findSkill(finder, { task: "debug why the test fails" }, async (ids) => new Map(ids.map((id) => [id, DEBUG_BODY])));
  assert.equal(answer.matches[0]!.id, "s1");
  const file = await localResource(card, "root-cause-tracing.md");
  assert.deepEqual(file, { text: "# Root cause tracing\n", truncated: false });
  assert.match((await localResource(card, "../index.json") as { error: string }).error, /not one of this skill's files/);
  await recordUse(root, ["s1"], new Date("2026-12-02T12:00:00Z"));
  await recordUse(root, ["s1"], new Date("2026-12-02T13:00:00Z"));
  assert.deepEqual((await readUsage(root)).s1, { count: 2, lastAt: "2026-12-02T13:00:00.000Z" });
  world.reset();
  assert.equal((await syncSkills(options(root, world.fetcher))).status, "unchanged", "usage.json is kept by a sync");
  assert.ok(existsSync(join(root, "usage.json")));
});

/** One Ensemble answering several credentials, each with the spaces it reaches. */
function sharedWorld(bodies: Record<string, string>, reach: Record<string, { via: "bridge" | "device"; spaces: SkillManifestSpace[] }>) {
  const asked: string[] = [];
  const tagOf = (spaces: SkillManifestSpace[]) => `"${sha256(JSON.stringify(spaces))}"`;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    const who = reach[auth];
    if (!who) return Response.json({ error: "Sign in to Ensemble first." }, { status: 401 });
    asked.push(`${auth} ${url.pathname}`);
    if (url.pathname.endsWith("/skills/manifest")) {
      const tag = tagOf(who.spaces);
      if (new Headers(init?.headers).get("if-none-match") === tag) return new Response(null, { status: 304 });
      return Response.json({ etag: tag.slice(1, -1), spaces: who.spaces }, { headers: { etag: tag } });
    }
    const id = /\/skills\/([^/]+)\/body$/.exec(url.pathname)?.[1];
    return id && bodies[id] ? new Response(bodies[id]) : Response.json({ error: "Skill not found." }, { status: 404 });
  };
  const run = (root: string, auth: string, at = "2026-12-02T10:00:00Z") =>
    syncSkills({ root, apiBase: API, via: reach[auth]!.via, headers: { authorization: auth }, fetch: fetcher, rawBase: RAW, now: () => new Date(at) });
  return { asked, run };
}

const space = (spaceId: string, skills: SkillManifestEntry[], extra: Partial<SkillManifestSpace> = {}): SkillManifestSpace => ({ spaceId, name: spaceId, findSkills: true, ...extra, skills });

test("the runtime and an editor key share the copy: each keeps the spaces it lists, and neither trusts a 304 on a copy missing them", async () => {
  const root = await tempRoot();
  const a = learnedEntry("a1", "standup", "## A\n");
  const b = learnedEntry("b1", "digest", "## B\n");
  const world = sharedWorld({ a1: "## A\n", b1: "## B\n" }, {
    "Bearer dev_token": { via: "device", spaces: [space("space-a", [a], { default: true }), space("space-b", [b])] },
    // A key made inside space B reaches only B.
    "Bearer ens_narrow": { via: "bridge", spaces: [space("space-b", [b], { default: true })] },
  });
  assert.equal((await world.run(root, "Bearer dev_token")).status, "updated");
  assert.equal((await world.run(root, "Bearer ens_narrow")).status, "updated");
  assert.ok(existsSync(join(root, "space-a/learned/standup/SKILL.md")), "the key's sync leaves the runtime's other space");
  const device = await world.run(root, "Bearer dev_token");
  assert.equal(device.status, "unchanged");
  assert.ok(existsSync(join(root, "space-a/manifest.json")));

  const index = await readIndex(root);
  assert.deepEqual(index.spaces.sort(), ["space-a", "space-b"]);
  assert.deepEqual(index.credentials.device!.spaces, ["space-a", "space-b"]);
  assert.deepEqual(index.credentials[credentialKey("bridge", "Bearer ens_narrow")]!.spaces, ["space-b"]);
  assert.equal(index.credentials[credentialKey("bridge", "Bearer ens_narrow")]!.home, "space-b");

  // A space whose manifest went missing is fetched again in full, not trusted on a 304.
  await rm(join(root, "space-a", "manifest.json"));
  world.asked.length = 0;
  assert.equal((await world.run(root, "Bearer dev_token")).status, "updated");
  assert.ok(world.asked.includes("Bearer dev_token /api/devices/self/skills/a1/body"));
  assert.ok(existsSync(join(root, "space-a/manifest.json")));
});

test("a space another credential rewrote is not trusted on a 304, even once the server is back to what this one saw", async () => {
  const root = await tempRoot();
  const a = learnedEntry("a1", "standup", "## A\n");
  const b = learnedEntry("b1", "digest", "## B\n");
  const reach = {
    "Bearer dev_token": { via: "device" as const, spaces: [space("s1", [a, b], { default: true })] },
    "Bearer ens_key": { via: "bridge" as const, spaces: [space("s1", [a, b], { default: true })] },
  };
  const world = sharedWorld({ a1: "## A\n", b1: "## B\n" }, reach);
  assert.equal((await world.run(root, "Bearer dev_token")).status, "updated");
  // b is switched off; the key's sync removes it from the shared copy.
  reach["Bearer dev_token"].spaces = reach["Bearer ens_key"].spaces = [space("s1", [a], { default: true })];
  assert.equal((await world.run(root, "Bearer ens_key")).status, "updated");
  assert.ok(!existsSync(join(root, "s1/learned/digest")));
  assert.equal((await readIndex(root)).credentials.device!.etag, undefined, "the device's ETag stood for the copy with b");
  // b is back: the device's manifest is byte for byte what it last saw.
  reach["Bearer dev_token"].spaces = reach["Bearer ens_key"].spaces = [space("s1", [a, b], { default: true })];
  world.asked.length = 0;
  const device = await world.run(root, "Bearer dev_token");
  assert.equal(device.status, "updated");
  assert.equal(device.skills, 2);
  assert.ok(existsSync(join(root, "s1/learned/digest/SKILL.md")));
  assert.deepEqual(world.asked, ["Bearer dev_token /api/devices/self/skills/manifest", "Bearer dev_token /api/devices/self/skills/b1/body"], "a's body on disk is reused");
  // The key's ETag went the same way, and an unchanged space keeps both.
  assert.equal((await world.run(root, "Bearer ens_key")).status, "updated");
  assert.equal((await world.run(root, "Bearer dev_token")).status, "unchanged");
  assert.equal((await world.run(root, "Bearer ens_key")).status, "unchanged");
});

test("keys of two accounts on one computer never remove each other's spaces, and each answers only from its own", async () => {
  const root = await tempRoot();
  const mira = learnedEntry("m1", "release-notes", "## Mira\n");
  const ben = learnedEntry("n1", "release-notes", "## Ben\n");
  const world = sharedWorld({ m1: "## Mira\n", n1: "## Ben\n" }, {
    "Bearer ens_mira": { via: "bridge", spaces: [space("mira-home", [mira], { default: true })] },
    "Bearer ens_ben": { via: "bridge", spaces: [space("ben-home", [ben], { default: true })] },
  });
  await world.run(root, "Bearer ens_mira");
  await world.run(root, "Bearer ens_ben");
  assert.equal((await world.run(root, "Bearer ens_mira")).status, "unchanged");
  assert.ok(existsSync(join(root, "mira-home/learned/release-notes/SKILL.md")) && existsSync(join(root, "ben-home/learned/release-notes/SKILL.md")));

  const copy = await readLocalCopy(root);
  const miraKey = copy.index!.credentials[credentialKey("bridge", "Bearer ens_mira")]!;
  assert.equal(spaceOf(copy, undefined, miraKey.home, miraKey.spaces)!.spaceId, "mira-home");
  assert.equal(spaceOf(copy, "ben-home", undefined, miraKey.spaces), undefined, "another account's space is out of reach");
  assert.equal(spaceOf(copy, undefined, "space-not-synced", miraKey.spaces), undefined, "the key's own space, not synced yet, is not replaced by another");

  // A key nobody has synced with for a month no longer keeps its spaces.
  await world.run(root, "Bearer ens_mira", "2027-01-10T10:00:00Z");
  assert.ok(!existsSync(join(root, "ben-home")));
});

test("a lock held by a running sync on this computer is never taken over, however long it takes", async () => {
  const root = await tempRoot();
  await mkdir(root, { recursive: true });
  const { hostname } = await import("node:os");
  await writeFile(join(root, ".sync.lock"), JSON.stringify({ pid: process.pid, host: hostname(), at: Date.now() - 20 * 60_000 }));
  assert.equal(await takeSyncLock(root), null);
  await writeFile(join(root, ".sync.lock"), JSON.stringify({ pid: process.pid, host: "other-computer", at: Date.now() - 20 * 60_000 }));
  const taken = await takeSyncLock(root);
  assert.ok(taken, "one written elsewhere and old is taken over");
  await taken!();
});

test("a stale lock is taken over by one process only, never by two at once", async () => {
  const { hostname } = await import("node:os");
  for (let round = 0; round < 5; round += 1) {
    const root = await tempRoot();
    await mkdir(root, { recursive: true });
    await writeFile(join(root, ".sync.lock"), JSON.stringify({ pid: process.pid, host: "other-computer", at: Date.now() - 20 * 60_000 }));
    const taken = await Promise.all(Array.from({ length: 6 }, () => takeSyncLock(root)));
    assert.equal(taken.filter(Boolean).length, 1, `round ${round}`);
    assert.equal(JSON.parse(await readFile(join(root, ".sync.lock"), "utf8")).host, hostname());
    assert.ok(!existsSync(join(root, ".sync.lock.takeover")));
  }
  // A takeover that died part way leaves its marker; once it is old it no longer blocks one.
  const root = await tempRoot();
  await mkdir(root, { recursive: true });
  await writeFile(join(root, ".sync.lock"), JSON.stringify({ pid: process.pid, host: "other-computer", at: Date.now() - 20 * 60_000 }));
  await writeFile(join(root, ".sync.lock.takeover"), "");
  assert.equal(await takeSyncLock(root), null, "a takeover under way is left to finish");
  const old = new Date(Date.now() - 60_000);
  await utimes(join(root, ".sync.lock.takeover"), old, old);
  assert.equal(await takeSyncLock(root), null);
  const release = await takeSyncLock(root);
  assert.ok(release);
  await release!();
});
