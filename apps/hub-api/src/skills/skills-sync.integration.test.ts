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

test("a 304 is one read of the spaces: the stored hash and each space's revision follow every write of what the manifest lists, and only that", async () => {
  const { mira, learned, lib, fieldnote } = await world();
  const { ownedScopes, manifestTag } = await import("./manifest.js");
  // The manifest's reads, counted: the route answers 304 from these alone.
  const reads: string[] = [];
  const counted = {
    $queryRaw: (...args: Parameters<typeof db.$queryRaw>) => (reads.push("raw"), db.$queryRaw(...args)),
    preference: { findMany: (...args: Parameters<typeof db.preference.findMany>) => (reads.push("preference"), db.preference.findMany(...args)) },
  } as never;
  const tag = async () => manifestTag(await ownedScopes(counted, mira.id));
  const first = await tag();
  assert.deepEqual(reads, ["raw"], "one read of the spaces, with their revision and switch");
  const key = await mint(mira);
  const listed = await key.get("/api/bridge/skills/manifest");
  assert.equal(listed.headers.etag, `"${first}"`);
  assert.equal((await key.get("/api/bridge/skills/manifest", { "if-none-match": `"${first}"` })).statusCode, 304);

  const stored = async (id: string) => (await db.$queryRaw<Array<{ hash: string }>>`SELECT body_sha256 AS hash FROM skills WHERE id = ${id}`)[0]!.hash;
  assert.equal(await stored(lib.id), sha256(DEBUG_BODY), "kept from the first write, even one made without the routes");
  const revision = async (space: string = mira.id) => (await db.skillRevision.findUnique({ where: { spaceId: space } }))?.revision ?? 0;

  // What the manifest does not hold leaves the tag alone.
  const before = await revision();
  await db.skill.updateMany({ where: { userId: mira.id }, data: { lastUsedAt: new Date(), minedFrom: { increment: 1 } } });
  await db.skill.update({ where: { id: learned.id }, data: { upstream: { commit: "e".repeat(40), checkedAt: new Date().toISOString() }, fetchedAt: new Date() } });
  assert.equal(await revision(), before);
  assert.equal(await tag(), first);
  assert.equal((await key.get("/api/bridge/skills/manifest", { "if-none-match": `"${first}"` })).statusCode, 304);

  // Each change to what it lists moves the space's revision, once per row, at commit: the next request gets the whole manifest.
  const changes: Array<[string, () => Promise<unknown>, number?]> = [
    ["a body written past the routes", () => db.skill.updateMany({ where: { id: learned.id }, data: { body: "## When to use\n\nMondays.\n" } })],
    ["turned off", () => db.skill.update({ where: { id: learned.id }, data: { enabled: false } })],
    ["turned on", () => db.skill.update({ where: { id: learned.id }, data: { enabled: true } })],
    ["described", () => db.skill.update({ where: { id: learned.id }, data: { description: "Mondays." } })],
    ["to Trash", () => db.skill.update({ where: { id: learned.id }, data: { deletedAt: new Date() } })],
    ["back", () => db.skill.update({ where: { id: learned.id }, data: { deletedAt: null } })],
    ["added", () => db.skill.create({ data: { userId: mira.id, slug: "new-one", name: "New one", body: "x", provenance: "declared" } })],
    ["deleted for good", () => db.skill.deleteMany({ where: { userId: mira.id, slug: "new-one" } })],
    ["all turned off in one statement: once per row it changed", () => db.skill.updateMany({ where: { userId: mira.id }, data: { enabled: false } }), await db.skill.count({ where: { userId: mira.id, enabled: true } })],
    ["and on again", () => db.skill.updateMany({ where: { userId: mira.id }, data: { enabled: true } }), await db.skill.count({ where: { userId: mira.id } })],
  ];
  let last = first;
  for (const [what, change, rows = 1] of changes) {
    const at = await revision();
    await change();
    assert.equal(await revision(), at + rows, what);
    const now = await tag();
    assert.notEqual(now, last, what);
    last = now;
  }
  assert.equal(await stored(learned.id), sha256("## When to use\n\nMondays.\n"));
  const elsewhere = await revision(fieldnote);
  await db.skill.update({ where: { id: learned.id }, data: { userId: fieldnote } });
  assert.deepEqual([await revision(fieldnote), await tag() !== last], [elsewhere + 1, true], "moved: both spaces");
  // The switch, the Skills module and a space's name are read with the spaces, not counted in the revision.
  for (const [what, change] of [
    ["find-skill off", () => mira.inject({ method: "PATCH", url: "/api/settings", payload: { skills: { findInEditors: false } } })],
    ["Skills off", () => mira.inject({ method: "PUT", url: "/api/settings/modules", payload: { id: "skills", on: false } })],
    ["a space renamed", () => mira.inject({ method: "PATCH", url: `/api/spaces/${fieldnote}`, payload: { name: "Fieldnote Labs" } })],
  ] as const) {
    const at = await tag();
    assert.equal((await change()).statusCode, 200, what);
    assert.notEqual(await tag(), at, what);
  }

  // A computer holding a tag Ensemble gave before (another form) gets the whole manifest, in the same shape.
  const old = await key.get("/api/bridge/skills/manifest", { "if-none-match": `"${"0".repeat(64)}"` });
  assert.equal(old.statusCode, 200);
  const manifest = SkillManifest.parse(old.json());
  assert.equal(old.headers.etag, `"${manifest.etag}"`);
  assert.equal(manifest.spaces.find((space) => space.spaceId === fieldnote)!.skills.find((skill) => skill.id === learned.id)!.sha256, sha256("## When to use\n\nMondays.\n"));
});

const MIGRATION = new URL("../../prisma/migrations/20261223100000_skills_manifest_revision/migration.sql", import.meta.url);
const AFTER_PUSH = new URL("../../prisma/after-db-push.sql", import.meta.url);
const TRIGGERS = ["skills_body_facts", "skills_manual_only", "skills_revision_added", "skills_revision_changed", "skills_revision_deleted"];

/** prisma/after-db-push.sql statement by statement, as `prisma db execute` runs it (its transaction left out). */
async function afterDbPush() {
  const { readFileSync } = await import("node:fs");
  const statements = readFileSync(AFTER_PUSH, "utf8").split(/;\n\n|;\n$/).map((part) => part.replace(/^(?:--[^\n]*\n|\n)+/, "").trim()).filter((part) => part && part !== "BEGIN" && part !== "COMMIT");
  for (const sql of statements) await db.$executeRawUnsafe(sql);
}

test("the skills triggers: the migration makes them, and after-db-push.sql makes the same ones on a pushed database and mends what was written without them", async () => {
  const { readFileSync } = await import("node:fs");
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const migration = flat(readFileSync(MIGRATION, "utf8"));
  const afterPush = readFileSync(AFTER_PUSH, "utf8");
  const statements = [...afterPush.matchAll(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$ LANGUAGE plpgsql(?: IMMUTABLE)?|CREATE (?:CONSTRAINT )?TRIGGER[\s\S]*?EXECUTE FUNCTION "\w+"\(\)/g)].map((match) => match[0]);
  assert.equal(statements.length, 5 + TRIGGERS.length);
  for (const sql of statements) assert.ok(migration.includes(flat(sql)), `the migration has: ${sql.slice(0, 80)}`);
  const present = async () => (await db.$queryRaw<Array<{ name: string }>>`SELECT tgname AS name FROM pg_trigger WHERE tgrelid = '"skills"'::regclass AND NOT tgisinternal`).map((row) => row.name).filter((name) => TRIGGERS.includes(name)).sort();
  assert.deepEqual(await present(), [...TRIGGERS].sort());

  // What db push leaves: the columns and the table, no triggers.
  const { mira, learned, lib } = await world();
  for (const name of TRIGGERS) await db.$executeRawUnsafe(`DROP TRIGGER "${name}" ON "skills"`);
  const revision = async () => (await db.skillRevision.findUnique({ where: { spaceId: mira.id } }))?.revision ?? 0;
  const before = await revision();
  const { bodySha256: was } = await db.skill.findUniqueOrThrow({ where: { id: learned.id }, select: { bodySha256: true } });
  await db.skill.update({ where: { id: learned.id }, data: { body: "Written while the triggers were gone." } });
  await db.skill.update({ where: { id: lib.id }, data: { manualOnly: null } });
  const stale = await db.skill.findUniqueOrThrow({ where: { id: learned.id }, select: { bodySha256: true } });
  assert.deepEqual([stale.bodySha256, await revision()], [was, before], "an old hash kept, nothing moved");

  await afterDbPush();
  assert.deepEqual(await present(), [...TRIGGERS].sort());
  const row = await db.skill.findUniqueOrThrow({ where: { id: learned.id }, select: { bodySha256: true, bodyChars: true } });
  assert.deepEqual([row.bodySha256, row.bodyChars], [sha256("Written while the triggers were gone."), 37], "a hash that no longer fits its text is mended");
  assert.equal((await db.skill.findUniqueOrThrow({ where: { id: lib.id } })).manualOnly, false);
  assert.ok((await revision()) > before, "and its computers get the whole manifest again");
  await afterDbPush();
  const moved = await revision();
  await db.skill.update({ where: { id: learned.id }, data: { description: "Back." } });
  assert.equal(await revision(), moved + 1, "run twice, the triggers work once");
});

test("before-db-push.sql drops exactly what the unused-columns migration drops, and runs on a database that no longer has them", async () => {
  const { readFileSync } = await import("node:fs");
  const before = readFileSync(new URL("../../prisma/before-db-push.sql", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../../prisma/migrations/20261224100000_skills_unused_columns/migration.sql", import.meta.url), "utf8");
  const dropped = (sql: string) => [...sql.matchAll(/DROP (?:TABLE|COLUMN) IF EXISTS "(\w+)"/g)].map((match) => match[1]).sort();
  assert.deepEqual(dropped(before), dropped(migration));
  for (const sql of before.split(/;\n/).map((part) => part.replace(/^(?:--[^\n]*\n|\n)+/, "").trim()).filter(Boolean)) await db.$executeRawUnsafe(sql);
});

test("the database's manual-only rule never says false where manualOnlyIn says true, and is unsure only when a front matter names a key", async () => {
  const { manualOnlyIn } = await import("@ensemble/skill-library/skill-md");
  const rule = async (body: string, source: object | null = null) => (await db.$queryRaw<Array<{ flag: boolean | null }>>`SELECT skills_manual_only_of(${body}, ${source === null ? null : JSON.stringify(source)}::jsonb) AS flag`)[0]!.flag;
  const front = (lines: string) => `---\nname: a\ndescription: b\n${lines}---\n\nBody\n`;
  const cases: Array<[string, boolean | null]> = [
    ["Plain text\ndisable-model-invocation: true\n", false],
    [front(""), false],
    [front("license: MIT\nmetadata:\n  tags: [docs]\n"), false],
    [front("disable-model-invocation: true\n"), null],
    [front("Disable_Model_Invocation: \"true\"\n"), null],
    [front("disable-model-invocation: false\n"), null],
    [front("policy:\n  allow_implicit_invocation: false\n"), null],
    [front("\"disable\\x2dmodel-invocation\": true\n"), null],
    [`\uFEFF${front("disable-model-invocation: true\n").replace(/\n/g, "\r\n")}`, null],
    ["---\ndisable-model-invocation: true\n...\nBody\n", null],
    ["---\ndisable-model-invocation: true\nno closing line\n", false],
    [`---\nx: ${"a".repeat(20_100)}\ndisable-model-invocation: true\n---\n`, false],
    [`${"\n".repeat(3)}${front("disable-model-invocation: true\n")}`, false],
  ];
  for (const [body, flag] of cases) {
    const said = await rule(body);
    assert.equal(said, flag, JSON.stringify(body.slice(0, 80)));
    if (said === false) assert.equal(manualOnlyIn(body), false, `never false where the text says true: ${JSON.stringify(body.slice(0, 80))}`);
  }
  assert.equal(await rule(front(""), { kind: "github", manualOnly: true }), true, "a GitHub source that says so");
  assert.equal(await rule(front("disable-model-invocation: true\n"), { kind: "text" }), null);
});

test("two writers of one space's skills neither wait on each other through its revision nor deadlock", { skip: process.env.ENSEMBLE_TEST_DATABASE_URL ? false : "needs Postgres (ENSEMBLE_TEST_DATABASE_URL): PGlite runs one transaction at a time" }, async () => {
  const { mira, learned, lib } = await world();
  const triage = await db.skill.findFirstOrThrow({ where: { userId: mira.id, slug: "triage" } });
  const revision = async () => (await db.skillRevision.findUnique({ where: { spaceId: mira.id } }))?.revision ?? 0;
  const before = await revision();
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // T1 changes one skill, works a while, then changes a second; meanwhile T2 changes that second skill and a third.
  const first = db.$transaction(async (tx) => {
    await tx.skill.update({ where: { id: learned.id }, data: { description: "One, first." } });
    await pause(1_500);
    await tx.skill.update({ where: { id: lib.id }, data: { description: "One, second." } });
  }, { timeout: 20_000, maxWait: 5_000 });
  await pause(300);
  const started = Date.now();
  await db.$transaction(async (tx) => {
    await tx.skill.update({ where: { id: lib.id }, data: { description: "Two, first." } });
    await tx.skill.update({ where: { id: triage.id }, data: { description: "Two, second." } });
  }, { timeout: 20_000, maxWait: 5_000 });
  const waited = Date.now() - started;
  await first;
  assert.ok(waited < 1_000, `the second writer waited ${waited} ms`);
  assert.equal(await revision(), before + 4, "both committed, each change counted");
});

test("an entry says what it said when its form was set: change MANIFEST_FORM with what an entry says, then this", async () => {
  const { mira } = await world();
  const { MANIFEST_FORM } = await import("./manifest.js");
  const key = await mint(mira);
  const entry = SkillManifest.parse((await key.get("/api/bridge/skills/manifest")).json()).spaces[0]!.skills.find((skill) => skill.slug === "triage")!;
  const shown = { ...entry, id: "<id>", url: entry.url?.replace(entry.id, "<id>"), source: { ...entry.source, files: entry.source?.kind === "github" ? entry.source.files.length : 0 } };
  assert.deepEqual([MANIFEST_FORM, shown], [2, {
    id: "<id>", slug: "triage", name: "triage", description: "Find the root cause before fixing a failing test or a bug.", kind: "library", provenance: "library", url: shown.url, enabled: true, version: 1,
    sha256: sha256("# Triage\n"), size: 9, manualOnly: true, source: { kind: "github", repo: "obra/superpowers", ref: "main", commit: COMMIT, path: "skills/triage", url: "https://github.com/obra/superpowers/tree/main/skills/triage", files: 2, manualOnly: true }, license: "MIT", repos: ["obra/superpowers"],
  }]);
  assert.match(shown.url ?? "", /\/skills\?skill=<id>$/);
  // The entries' url comes from the web origin: another origin is another tag.
  const { manifestTag, ownedScopes } = await import("./manifest.js");
  const scopes = await ownedScopes(db, mira.id);
  const origin = process.env.HUB_WEB_ORIGIN;
  const here = manifestTag(scopes);
  process.env.HUB_WEB_ORIGIN = "https://elsewhere.test";
  try {
    assert.notEqual(manifestTag(scopes), here);
  } finally {
    if (origin === undefined) delete process.env.HUB_WEB_ORIGIN;
    else process.env.HUB_WEB_ORIGIN = origin;
  }
});

test("find-skill never loads a manual-only skill by itself, whatever its source, and an edit of its text keeps that in step", async () => {
  const { mira } = await world();
  const key = await mint(mira);
  const manual = "---\nname: release-checklist\ndescription: Use when you cut a release of the app\ndisable-model-invocation: true\n---\n\n# Release checklist\n\nTag, build, publish.\n";
  const text = await db.skill.create({ data: { userId: mira.id, slug: "release-checklist", name: "release-checklist", description: "Use when you cut a release of the app", body: manual, provenance: "library", source: { kind: "text" } } });
  const own = (await mira.inject({ method: "POST", url: "/api/skills", payload: { name: "Release notes", description: "Use when you write the release notes of the app", body: "---\ndisable-model-invocation: true\n---\n\nShort, newest first.\n" } })).json<{ skill: { id: string } }>().skill;
  const github = await library(mira.id, "release-runbook", manual.replace(/release-checklist/g, "release-runbook"), { manualOnly: true });
  const codex = await library(mira.id, "release-codex", "---\nname: release-codex\ndescription: Use when you cut a release\n---\n\nCodex says by hand.\n", { manualOnly: true });
  // A GitHub skill whose front matter says it and whose source has agents/openai.yaml (which may say it too).
  const both = await db.skill.create({ data: { userId: mira.id, slug: "release-both", name: "release-both", description: "Use when you cut a release.", body: manual.replace(/release-checklist/g, "release-both"), provenance: "library", license: "MIT",
    source: { kind: "github", repo: "obra/superpowers", ref: "main", commit: COMMIT, path: "skills/release-both", url: "https://github.com/obra/superpowers/tree/main/skills/release-both", files: [{ path: "SKILL.md", size: 10, sha: "a".repeat(40) }, { path: "agents/openai.yaml", size: 10, sha: "d".repeat(40) }], manualOnly: true } } });
  const stored = async (ids: string[]) => {
    const rows = await db.skill.findMany({ where: { id: { in: ids } }, select: { id: true, manualOnly: true } });
    return ids.map((id) => rows.find((row) => row.id === id)!.manualOnly);
  };
  const ids = [text.id, own.id, github.id, codex.id, both.id];
  assert.deepEqual(await stored(ids), [null, null, true, true, true], "set when written; unsure only where a front matter names the key");
  const entries = async () => new Map(SkillManifest.parse((await key.get("/api/bridge/skills/manifest")).json()).spaces[0]!.skills.map((skill) => [skill.id, skill.manualOnly === true]));
  assert.deepEqual([...(await entries())].filter(([id]) => ids.includes(id)).map(([, on]) => on), [true, true, true, true, true]);
  assert.deepEqual(await stored(ids), [null, null, true, true, true], "a read writes nothing");
  // Hosted find reads the start of each text it indexes (when the space's revision moved); a card's flag is the stored one,
  // decided from that start only for the two it is unsure of.
  const { hostedCards } = await import("./find.js");
  const cards = new Map((await hostedCards(db, mira.id)).map((card) => [card.id, card.manualOnly === true]));
  assert.deepEqual(ids.map((id) => cards.get(id)), [true, true, true, true, true]);
  const found = (await key.get(`/api/bridge/skills/find?task=${encodeURIComponent("cut a release of the app")}&limit=5`)).json<{ matches: Array<{ id: string; manualOnly: boolean }>; loadedAutomatically: string[] }>();
  assert.ok(found.matches.some((match) => match.id === text.id && match.manualOnly), JSON.stringify(found.matches));
  assert.deepEqual(found.loadedAutomatically, [], "listed, never loaded by itself");

  // The person edits the line away: the text, the learned one and the GitHub one whose text said it follow; Codex's own policy stays.
  for (const [id, body] of [[text.id, manual.replace("disable-model-invocation: true\n", "")], [own.id, "Short, newest first.\n"], [github.id, manual.replace(/release-checklist/g, "release-runbook").replace("disable-model-invocation: true\n", "")], [codex.id, "---\nname: release-codex\ndescription: Use when you cut a release\n---\n\nStill Codex's.\n"], [both.id, manual.replace(/release-checklist/g, "release-both").replace("disable-model-invocation: true\n", "")]] as const) {
    const edited = await mira.inject({ method: "PATCH", url: `/api/skills/${id}`, payload: { body } });
    assert.equal(edited.statusCode, 200, edited.body);
  }
  const after = await entries();
  assert.deepEqual([after.get(text.id), after.get(own.id), after.get(github.id), after.get(codex.id), after.get(both.id)], [false, false, false, true, true], "its openai.yaml may still say it");
  const kept = await db.skill.findUniqueOrThrow({ where: { id: github.id }, select: { source: true, versions: { orderBy: { version: "desc" }, take: 1, select: { source: true } } } });
  assert.equal((kept.source as { manualOnly?: boolean }).manualOnly, undefined);
  assert.equal((kept.versions[0]!.source as { manualOnly?: boolean }).manualOnly, undefined, "its version keeps the source as it now is");
  // And back: writing the line in again makes it manual-only, whatever its source.
  await mira.inject({ method: "PATCH", url: `/api/skills/${github.id}`, payload: { body: manual.replace(/release-checklist/g, "release-runbook") } });
  assert.equal((await entries()).get(github.id), true);
  assert.equal(((await db.skill.findUniqueOrThrow({ where: { id: github.id } })).source as { manualOnly?: boolean }).manualOnly, true);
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
  assert.equal(trash.statusCode, 200, trash.body);
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 2);
  await mira.inject({ method: "PATCH", url: "/api/settings", payload: { skills: { findInEditors: false } } });
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 3, "turning editors' find-skill off changes the computers' copy too");
  await mira.inject({ method: "PATCH", url: "/api/settings", payload: { timezone: "Europe/London" } });
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 3, "other settings do not");
  const library = await db.skill.findFirstOrThrow({ where: { userId: mira.id, provenance: "library" } });
  const tag = (await deviceKey.inject({ method: "GET", url: "/api/devices/self/skills/manifest" })).headers.etag as string;
  const upstream = await mira.inject({ method: "PATCH", url: `/api/skills/${library.id}/upstream`, payload: { upstream: { commit: "e".repeat(40), checkedAt: new Date().toISOString() } } });
  assert.equal(upstream.statusCode, 200, upstream.body);
  await flushSkillsChanged();
  assert.equal(heard.heard.length, 3, "a newer commit at a source is not in the manifest: the computers are not told");
  assert.equal((await deviceKey.inject({ method: "GET", url: "/api/devices/self/skills/manifest", headers: { "if-none-match": tag } })).statusCode, 304);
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

test("with “Let editors find my skills” off, no editor surface gives a skill: list, read, search, brief, MCP tools or actions", async () => {
  const { mira, learned, lib } = await world();
  const key = await mint(mira);
  const act = (name: string, input: unknown) => h.app.inject({ method: "POST", url: `/api/bridge/act/${name}`, headers: { authorization: `Bearer ${key.token}` }, payload: { input } });
  const task = await db.task.create({ data: { userId: mira.id, title: "Send the weekly digest", status: "todo", createdBy: "me", skillIds: [learned.id] } });
  const surfaces = async () => {
    const brief = await key.get(`/api/bridge/brief?task=${task.id}`);
    assert.equal(brief.statusCode, 200, brief.body);
    const search = await key.get(`/api/bridge/search?q=${encodeURIComponent("weekly digest")}`);
    const actions = (await key.get("/api/bridge/actions")).json<{ actions: Array<{ name: string }> }>().actions.map((row) => row.name);
    const work = await act("hub_search_work", { query: "weekly digest" });
    return {
      list: await key.get("/api/bridge/skills"),
      one: await key.get(`/api/bridge/skills/${learned.id}`),
      read: await key.get(`/api/bridge/read?kind=skill&id=${lib.id}`),
      searchSkills: search.json<{ results: Array<{ kind: string }> }>().results.filter((row) => row.kind === "skill").length,
      howIWork: brief.json<{ howIWork: unknown[] }>().howIWork.length,
      actions: actions.filter((name) => ["hub_list_skills", "hub_read_skill", "hub_manage_skill"].includes(name)).length,
      readSkill: await act("hub_read_skill", { skillId: learned.id }),
      workSkills: work.json<{ data: { hits: Array<{ kind: string }> } }>().data.hits.filter((hit) => hit.kind === "skill").length,
      surface: await act("hub_read_surface", { path: "/skills" }),
    };
  };

  const on = await surfaces();
  assert.deepEqual([on.list.statusCode, on.one.statusCode, on.read.statusCode, on.readSkill.statusCode, on.surface.statusCode], [200, 200, 200, 200, 200]);
  assert.ok(on.searchSkills > 0 && on.howIWork > 0 && on.workSkills > 0, "each surface has the skill while the switch is on");
  assert.equal(on.actions, 3);

  await mira.inject({ method: "PATCH", url: "/api/settings", payload: { skills: { findInEditors: false } } });
  const off = await surfaces();
  for (const answer of [off.list, off.one, off.read, off.readSkill]) {
    assert.equal(answer.statusCode, 403, answer.body);
    assert.match(answer.json<{ error: string }>().error, /“Let editors find my skills” is off/);
  }
  assert.deepEqual([off.searchSkills, off.howIWork, off.actions, off.workSkills], [0, 0, 0, 0]);
  assert.notEqual(off.surface.statusCode, 200, "the Skills page is not read for an editor either");
  assert.doesNotMatch(off.surface.body, /The weekly digest/);

  // Through MCP: the tool and the resources answer with the switch, not the text.
  const client = new Client({ name: "skills-off-test", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { authorization: `Bearer ${key.token}` } } }));
  try {
    const listed = await client.callTool({ name: "ensemble_skills", arguments: {} });
    assert.equal(listed.isError, true);
    assert.doesNotMatch(JSON.stringify(listed.content), /Weekly digest/);
    await assert.rejects(client.readResource({ uri: `ensemble://skills/${learned.id}` }));
    await assert.rejects(client.readResource({ uri: `ensemble://items/skill/${learned.id}` }));
  } finally {
    await client.close();
  }
  // Ensemble's own copy on the person's computers is not an editor's: it keeps the skills (see the find-skill test).
});

test("hosted find-skill ranks Ensemble's own skills for agents beside the space's, over the same fields as the computer's copy, and keeps its index until the space's skills change", async () => {
  const { mira } = await world();
  const key = await mint(mira);
  type Answer = { matches: Array<{ id: string; kind: string; name: string }>; loadedAutomatically: string[]; skills: Array<{ content: string; resources: string[] }> };
  const find = async (task: string, extra = "") => {
    const found = await key.get(`/api/bridge/skills/find?task=${encodeURIComponent(task)}${extra}`);
    assert.equal(found.statusCode, 200, found.body);
    return found.json<Answer>();
  };
  const diagram = await find("draw an architecture diagram of the repository");
  assert.deepEqual([diagram.matches[0]?.id, diagram.matches[0]?.kind], ["ensemble:diagrams", "ensemble"]);
  assert.deepEqual(diagram.loadedAutomatically, ["ensemble:diagrams"], "the core fits a find answer; its language reference loads on demand");
  assert.ok((await find("draw an architecture diagram", "&kinds=learned,library")).matches.every((match) => match.kind !== "ensemble"), "only the kinds asked for");
  assert.ok((await find("draw an architecture diagram", "&kinds=ensemble")).matches.every((match) => match.kind === "ensemble"));

  const editor = await key.get(`/api/bridge/skills/${encodeURIComponent("ensemble:ensemble")}/load`);
  assert.equal(editor.statusCode, 200, editor.body);
  assert.match(editor.json<{ content: string }>().content, /^<skill_content name="ensemble" kind="ensemble">\nEnsemble is the person's workspace\./);
  const diagrams = (await key.get("/api/bridge/skills/diagrams/load")).json<{ id: string; content: string }>();
  assert.equal(diagrams.id, "ensemble:diagrams", "by its name too");
  assert.match(diagrams.content, /^<skill_content name="diagrams" kind="ensemble">\n# Diagrams\n/, "from the compiled module");
  // Only the skills agents read: a node's own is neither found nor loaded.
  assert.equal((await key.get("/api/bridge/skills/planning/load")).statusCode, 404);
  // The owner's skill of the same name comes first by name; ensemble:<name> is always Ensemble's.
  const mine = await db.skill.create({ data: { userId: mira.id, slug: "web-research", name: "web-research", description: "How I search.", body: "Primary sources only.\n", provenance: "declared" } });
  assert.equal((await key.get("/api/bridge/skills/web-research/load")).json<{ id: string }>().id, mine.id);
  assert.equal((await key.get(`/api/bridge/skills/${encodeURIComponent("ensemble:web-research")}/load`)).json<{ id: string; kind: string }>().kind, "ensemble");
  assert.deepEqual((await find("web research", "&limit=5")).matches.filter((match) => match.name === "web-research").map((match) => match.id).sort(), [mine.id, "ensemble:web-research"].sort(), "both found, each by its own id");
  assert.ok(!(await find("plan my day in steps", "&limit=5")).matches.some((match) => match.name === "planning"));

  // A word only in a skill's heading or text finds it, as on the computer (no longer name and description alone).
  const rollouts = await db.skill.create({ data: { userId: mira.id, slug: "release-checklist", name: "Release checklist", description: "Before a release.", body: "## Kubernetes rollouts\n\nOne region first.\n", provenance: "declared" } });
  assert.equal((await find("kubernetes rollouts")).matches[0]?.id, rollouts.id);

  // The index is built once per space and again only when the space's skills change.
  const { hostedFinder } = await import("./find.js");
  const first = await hostedFinder(db, mira.id);
  assert.equal(await hostedFinder(db, mira.id), first, "unchanged skills keep the index");
  const style = await db.skill.create({ data: { userId: mira.id, slug: "diagram-house-style", name: "Diagram house style", description: "How our diagrams look.", body: "Left to right.", provenance: "declared" } });
  const second = await hostedFinder(db, mira.id);
  assert.notEqual(second, first, "a new skill builds it again");
  assert.ok(second.cards.has(style.id));
  await db.skill.update({ where: { id: style.id }, data: { enabled: false } });
  assert.ok(!(await hostedFinder(db, mira.id)).cards.has(style.id), "a skill switched off leaves it");
  await db.skill.update({ where: { id: rollouts.id }, data: { body: "## Helm charts\n\nPin the chart version.\n" } });
  assert.notEqual((await find("helm charts")).matches[0]?.id, undefined);
  assert.equal((await find("helm charts")).matches[0]?.id, rollouts.id, "an edited text is found by its new words");
});

test("hosted find-skill answers from the key's own space only: another space's skills are never found, loaded or kept in its index", async () => {
  const { mira, fieldnote } = await world();
  const home = await mint(mira);
  const other = await mint(mira, fieldnote);
  type Answer = { matches: Array<{ id: string; name: string }> };
  const names = async (key: Awaited<ReturnType<typeof mint>>, task: string) => (await key.get(`/api/bridge/skills/find?task=${encodeURIComponent(task)}&limit=5`)).json<Answer>().matches.map((match) => match.name);
  assert.ok((await names(other, "write the release notes")).includes("Release notes"));
  assert.ok(!(await names(home, "write the release notes")).includes("Release notes"), "Fieldnote's skill is not the home space's");
  assert.ok((await names(home, "write the weekly digest")).includes("Weekly digest"));
  assert.ok(!(await names(other, "write the weekly digest")).includes("Weekly digest"));
  assert.equal((await home.get(`/api/bridge/skills/${encodeURIComponent("Release notes")}/load`)).statusCode, 404, "nor loaded by its name from another space");
  const { hostedFinder } = await import("./find.js");
  const kept = [...(await hostedFinder(db, mira.id)).cards.values()].map((card) => card.name);
  assert.ok(kept.includes("Weekly digest") && !kept.includes("Release notes"));
});

test("skills.changed also follows Trash, Undo, the Skills module and the account's spaces, once each is saved", async () => {
  const { mira, learned, fieldnote } = await world();
  const deviceKey = await h.asToken(mira, "device");
  const device = await db.device.create({ data: { userId: mira.id, name: "Studio Mac", platform: "macos", tokenId: deviceKey.id, lastSeenAt: new Date() } });
  await flushSkillsChanged();
  const heard = frames(device.id);
  const { softDelete } = await import("../services/records.js");
  const told = async (what: string, spaceId: string = mira.id) => {
    await flushSkillsChanged();
    assert.deepEqual(heard.heard.splice(0), [{ event: "skills.changed", data: { spaceId } }], what);
  };

  // To Trash as the assistant's hub_delete_entity does, in a transaction with its Undo entry.
  const trashed = await db.$transaction((tx) => softDelete(tx, mira.id, "skill", learned.id, "me"));
  assert.ok(trashed.label);
  await flushSkillsChanged();
  assert.deepEqual(heard.heard.splice(0), [], "nothing from inside the transaction");
  const undone = await mira.inject({ method: "POST", url: "/api/undo", payload: {} });
  assert.equal(undone.statusCode, 200, undone.body);
  await told("undo brings it back");
  const redone = await mira.inject({ method: "POST", url: "/api/redo", payload: {} });
  assert.equal(redone.statusCode, 200, redone.body);
  await told("redo puts it back in Trash");
  const restored = await mira.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "skill", id: learned.id } });
  assert.equal(restored.json<{ restored: number }>().restored, 1);
  await told("restore from the Trash page");
  await db.skill.update({ where: { id: learned.id }, data: { deletedAt: new Date() } });
  await mira.inject({ method: "POST", url: "/api/deleted/restore", payload: {} });
  await told("Restore all");

  const off = await mira.inject({ method: "PUT", url: "/api/settings/modules", payload: { id: "skills", on: false } });
  assert.equal(off.statusCode, 200, off.body);
  await told("Skills turned off");
  const key = await mint(mira);
  const manifest = await key.get("/api/bridge/skills/manifest");
  assert.equal(manifest.statusCode, 200, "a key's own space with Skills off still answers for the others");
  const spaces = SkillManifest.parse(manifest.json()).spaces;
  assert.deepEqual(spaces.map((space) => [space.spaceId, space.findSkills, space.skills.length]), [[mira.id, false, 0], [fieldnote, true, 1]]);
  await mira.inject({ method: "PUT", url: "/api/settings/modules", payload: { id: "skills", on: true } });
  await told("Skills on again");

  const renamed = await mira.inject({ method: "PATCH", url: `/api/spaces/${fieldnote}`, payload: { name: "Fieldnote Labs" } });
  assert.equal(renamed.statusCode, 200, renamed.body);
  await told("a space renamed", fieldnote);
  const gone = await mira.inject({ method: "DELETE", url: `/api/spaces/${fieldnote}`, payload: { confirmation: "Fieldnote Labs" } });
  assert.equal(gone.statusCode, 204, gone.body);
  await told("a space deleted", fieldnote);
  heard.stop();
});

test("the Skills page's delete puts a skill in Trash with Undo: the revision moves, the copy drops it, Undo brings it back", async () => {
  const { mira, learned } = await world();
  const key = await mint(mira);
  const revision = async () => (await db.skillRevision.findUnique({ where: { spaceId: mira.id } }))?.revision ?? 0;
  const listed = async () => SkillManifest.parse((await key.get("/api/bridge/skills/manifest")).json()).spaces[0]!.skills.map((skill) => skill.id);
  const before = await revision();
  const tag = (await key.get("/api/bridge/skills/manifest")).headers.etag as string;
  const trashed = await mira.inject({ method: "DELETE", url: `/api/skills/${learned.id}` });
  assert.equal(trashed.statusCode, 200, trashed.body);
  const { undoEntryId } = trashed.json<{ undoEntryId: string }>();
  assert.ok(undoEntryId);
  assert.ok((await db.skill.findUniqueOrThrow({ where: { id: learned.id } })).deletedAt, "in Trash");
  assert.equal(await revision(), before + 1);
  assert.equal((await key.get("/api/bridge/skills/manifest", { "if-none-match": tag })).statusCode, 200, "the copy asks again");
  assert.ok(!(await listed()).includes(learned.id));
  assert.equal((await key.get(`/api/bridge/skills/${learned.id}/body`)).statusCode, 404);

  const undone = await mira.inject({ method: "POST", url: "/api/undo", payload: { entryId: undoEntryId } });
  assert.equal(undone.statusCode, 200, undone.body);
  assert.equal(await revision(), before + 2);
  assert.ok((await listed()).includes(learned.id), "Undo brings it back to the copy");

  // The assistant's hub_manage_skill deletes through the same route: Trash, with Undo.
  const { getTool } = await import("../assistant/registry.js");
  const manage = getTool("hub_manage_skill")!;
  const ctx = { prisma: db, userId: mira.id, app: h.app, requestHeaders: { cookie: mira.cookie } } as never;
  const result = await manage.run(ctx, { action: "delete", skillId: learned.id } as never);
  assert.match(result.summary, /^Moved personal skill “Weekly digest” to Trash\.$/);
  assert.ok(result.undoEntryId, "the result names its Undo entry, so ensemble_act says it can be undone");
  assert.ok((await db.skill.findUniqueOrThrow({ where: { id: learned.id } })).deletedAt);
  assert.equal(await revision(), before + 3);
});

test("a body that starts with a BOM is stored, hashed, sent and copied to the computer as it is: the copy's sync does not refuse it", async () => {
  const { mkdtemp, readFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { syncSkills } = await import("@ensemble/skill-library/local");
  const mira = await h.asUser();
  const text = "\uFEFF---\nname: weekly-digest\ndescription: The Friday summary.\n---\n\nThe weekly digest.\n";
  const made = await mira.inject({ method: "POST", url: "/api/skills", payload: { name: "Weekly digest", body: text } });
  assert.equal(made.statusCode, 201, made.body);
  const id = made.json<{ skill: { id: string; body: string } }>().skill.id;
  // The text as stored: PGlite's reader drops a text value's leading BOM, so it is read here as bytes.
  const [bytes] = await db.$queryRaw<Array<{ head: string }>>`SELECT encode(substr(convert_to(body, 'UTF8'), 1, 3), 'hex') AS head FROM skills WHERE id = ${id}`;
  assert.equal(bytes!.head, "efbbbf", "the BOM is stored");
  const [stored] = await db.$queryRaw<Array<{ hash: string }>>`SELECT body_sha256 AS hash FROM skills WHERE id = ${id}`;
  assert.equal(stored!.hash, sha256(text), "the stored hash is the text's, BOM included");
  const key = await mint(mira);
  const entry = SkillManifest.parse((await key.get("/api/bridge/skills/manifest")).json()).spaces[0]!.skills.find((skill) => skill.id === id)!;
  assert.equal(entry.sha256, sha256(text));
  const body = await key.get(`/api/bridge/skills/${id}/body`);
  assert.deepEqual([...body.rawPayload.subarray(0, 3)], [0xef, 0xbb, 0xbf], "the body route sends the BOM");
  assert.equal(body.headers.etag, `"${sha256(text)}"`, "with the hash the manifest lists");

  const root = join(await mkdtemp(join(tmpdir(), "ensemble-bom-")), "skills");
  try {
    const synced = await syncSkills({ root, apiBase: `http://127.0.0.1:${address.port}`, via: "bridge", headers: { authorization: `Bearer ${key.token}` } });
    assert.equal(synced.status, "updated", synced.error);
    assert.equal(synced.error, undefined, "no skill refused for its hash");
    const [folder] = (await import("node:fs")).readdirSync(join(root, mira.id, "learned"));
    assert.equal(sha256(await readFile(join(root, mira.id, "learned", folder!, "SKILL.md"), "utf8")), sha256(text));
  } finally {
    await rm(join(root, ".."), { recursive: true, force: true });
  }
});

test("the Skills module switched by the assistant is told too; settings saved in a caller's transaction are left to the caller", async () => {
  const { mira } = await world();
  const deviceKey = await h.asToken(mira, "device");
  const device = await db.device.create({ data: { userId: mira.id, name: "Studio Mac", platform: "macos", tokenId: deviceKey.id, lastSeenAt: new Date() } });
  await flushSkillsChanged();
  const heard = frames(device.id);
  const after = async () => {
    await flushSkillsChanged();
    return heard.heard.splice(0);
  };
  const { setOwnModule } = await import("../lib/own-modules.js");
  const { saveSettings } = await import("../lib/settings.js");

  // hub_update_settings with features.skills calls setOwnModule, as PUT /api/settings/modules does.
  await setOwnModule(db, mira.id, "skills", false);
  assert.deepEqual(await after(), [{ event: "skills.changed", data: { spaceId: mira.id } }]);
  await setOwnModule(db, mira.id, "skills", false);
  assert.deepEqual(await after(), [], "nothing switched, nothing sent");
  await setOwnModule(db, mira.id, "skills", true);
  assert.deepEqual(await after(), [{ event: "skills.changed", data: { spaceId: mira.id } }]);
  await setOwnModule(db, mira.id, "code", false);
  assert.deepEqual(await after(), [], "another module is not the computers' business");

  await db.$transaction(async (tx) => {
    await saveSettings(tx, mira.id, { skills: { findInEditors: false } });
    assert.deepEqual(await after(), [], "nothing from inside the transaction");
  });
  assert.deepEqual(await after(), [], "the caller tells them after its commit");
  await saveSettings(db, mira.id, { skills: { findInEditors: true } });
  assert.deepEqual(await after(), [{ event: "skills.changed", data: { spaceId: mira.id } }], "saved on its own, it tells them");
  heard.stop();
});

test("a skill about the repository counts more there: its source or its scope names it", async () => {
  const { mira } = await world();
  await db.skill.create({ data: { userId: mira.id, slug: "fieldnote-debugging", name: "Fieldnote debugging", description: "Find the root cause of a bug before fixing it.", body: "## How\n\nReproduce first.\n", provenance: "declared", scope: { repos: ["fieldnote/app"] } } });
  const key = await mint(mira);
  const manifest = SkillManifest.parse((await key.get("/api/bridge/skills/manifest")).json());
  const entry = manifest.spaces[0]!.skills.find((skill) => skill.slug === "fieldnote-debugging")!;
  assert.deepEqual(entry.repos, ["fieldnote/app"]);
  assert.deepEqual(manifest.spaces[0]!.skills.find((skill) => skill.slug === "systematic-debugging")!.repos, ["obra/superpowers"]);
  const task = encodeURIComponent("find the root cause of a failing test");
  const score = async (repo: string, name: string) => (await key.get(`/api/bridge/skills/find?task=${task}&repo=${repo}&limit=5`)).json<{ matches: Array<{ name: string; score: number }> }>().matches.find((row) => row.name === name)!.score;
  assert.ok((await score("fieldnote/app", "Fieldnote debugging")) > (await score("acme/other", "Fieldnote debugging")) * 1.2, "named in its scope");
  assert.ok((await score("obra/superpowers", "systematic-debugging")) > (await score("acme/other", "systematic-debugging")) * 1.2, "a library skill's own repository");
});

test("a skill's scope names a repository under a repo key, in a GitHub link or after repo:, never as a path", async () => {
  const { reposOf } = await import("./manifest.js");
  assert.deepEqual(reposOf({ repos: ["fieldnote/app", "apps/web"] }, undefined), ["fieldnote/app", "apps/web"], "a repo key holds repositories");
  assert.deepEqual(reposOf({ repository: "acme/site.git" }, undefined), ["acme/site"]);
  assert.deepEqual(reposOf({ paths: ["apps/web", "src/lib"], area: "docs/guides" }, undefined), [], "paths are not repositories");
  assert.deepEqual(reposOf({ note: "Made from https://github.com/acme/api/pull/12 and for repo: acme/app." }, undefined), ["acme/api", "acme/app"]);
  assert.deepEqual(reposOf({ files: ["apps/web/page.tsx"] }, { kind: "github", repo: "obra/superpowers", ref: "main", commit: "c".repeat(40), path: ".", url: "https://github.com/obra/superpowers", files: [] }), ["obra/superpowers"]);
});

test("computers report how often they used each skill: counts replace that computer's, sum over computers, and stay the owner's to see", async () => {
  const { mira, learned, lib, fieldnote, bens } = await world();
  const deviceKey = await h.asToken(mira, "device");
  await db.device.create({ data: { userId: mira.id, name: "Studio Mac", platform: "macos", tokenId: deviceKey.id, lastSeenAt: new Date() } });
  const key = await mint(mira);
  const fieldnoteSkill = await db.skill.findFirstOrThrow({ where: { userId: fieldnote } });
  const bensSkill = await db.skill.findFirstOrThrow({ where: { userId: bens } });
  const at = "2026-12-15T09:00:00.000Z";
  const report = (inject: (body: unknown) => Promise<{ statusCode: number; body: string; json: <T>() => T }>, computer: string, uses: Array<{ id: string; count: number; lastAt?: string }>) =>
    inject({ computer, uses: uses.map((use) => ({ lastAt: at, ...use })) });
  const device = (body: unknown) => deviceKey.inject({ method: "POST", url: "/api/devices/self/skills/usage", payload: body as object });
  const bridge = (body: unknown) => h.app.inject({ method: "POST", url: "/api/bridge/skills/usage", headers: { authorization: `Bearer ${key.token}` }, payload: body as object });

  const first = await report(device, "studio-mac-copy", [{ id: learned.id, count: 3 }, { id: lib.id, count: 1 }, { id: fieldnoteSkill.id, count: 2 }, { id: bensSkill.id, count: 9 }]);
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(first.json(), { saved: 3 }, "a space the account does not own counts nothing");
  assert.deepEqual((await report(device, "studio-mac-copy", [{ id: learned.id, count: 3 }])).json(), { saved: 0 }, "the same counts again change nothing");
  // A read-only editor key on another computer reports its own counts; a later report replaces that computer's.
  assert.equal((await report(bridge, "laptop-copy-1", [{ id: learned.id, count: 2, lastAt: "2026-12-16T10:00:00.000Z" }])).statusCode, 200);
  assert.equal((await report(bridge, "laptop-copy-1", [{ id: learned.id, count: 4, lastAt: "2026-12-16T11:00:00.000Z" }])).statusCode, 200);
  assert.equal((await report(device, "x", [])).statusCode, 400, "a computer names itself with at least eight characters");
  assert.equal((await report(device, "studio-mac-copy", [{ id: "not-a-uuid", count: 1 }])).statusCode, 400);

  const list = await mira.inject({ method: "GET", url: "/api/skills?view=list" });
  assert.equal(list.statusCode, 200, list.body);
  const uses = new Map(list.json<{ skills: Array<{ id: string; computerUses: unknown }> }>().skills.map((row) => [row.id, row.computerUses]));
  assert.deepEqual(uses.get(learned.id), { count: 7, lastAt: "2026-12-16T11:00:00.000Z", computers: 2 });
  assert.deepEqual(uses.get(lib.id), { count: 1, lastAt: at, computers: 1 });
  const detail = await mira.inject({ method: "GET", url: `/api/skills/${learned.id}` });
  assert.deepEqual(detail.json<{ skill: { computerUses: unknown } }>().skill.computerUses, { count: 7, lastAt: "2026-12-16T11:00:00.000Z", computers: 2 });
  const untouched = list.json<{ skills: Array<{ slug: string; computerUses: unknown }> }>().skills.find((row) => row.slug === "triage");
  assert.equal(untouched?.computerUses, null);

  // Ben's own computer reports his skill; Mira, his guest, does not see his counts.
  const benId = (await db.user.findUniqueOrThrow({ where: { id: bens } })).ownerId!;
  const benKey = await h.asToken({ id: benId } as HttpUser, "device");
  await db.device.create({ data: { userId: benId, name: "Ben's PC", platform: "windows", tokenId: benKey.id, lastSeenAt: new Date() } });
  assert.deepEqual((await benKey.inject({ method: "POST", url: "/api/devices/self/skills/usage", payload: { computer: "bens-pc-copy", uses: [{ id: bensSkill.id, count: 5, lastAt: at }] } })).json(), { saved: 1 });
  const asGuest = await h.app.inject({ method: "GET", url: "/api/skills?view=list", headers: { cookie: `${mira.cookie}; ${SPACE_COOKIE}=${bens}` } });
  assert.equal(asGuest.statusCode, 200, asGuest.body);
  assert.deepEqual(asGuest.json<{ skills: Array<{ id: string; computerUses: unknown }> }>().skills.map((row) => [row.id, row.computerUses]), [[bensSkill.id, null]]);
});
