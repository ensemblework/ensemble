import assert from "node:assert/strict";
import test from "node:test";
import { SKILL_FILES_BYTES_MAX, SKILL_FILES_MAX, SkillSource, SkillUpstream } from "@ensemble/shared-types";
import { CATALOG } from "./catalog.js";
import { blobSha, fakeGithub, fixture, repoOf, type FakeGithub } from "./fixtures.js";
import type { Fetch } from "./github.js";
import { catalogInput, checkUpstream, diffLines, FILES_BYTES_MAX, FILES_MAX, readCache, readLatest, readSkillSource, SkillImportError, updateAvailable, URL_BYTES_MAX, type ReadOptions } from "./import.js";

const options = (gh: FakeGithub, extra: Partial<ReadOptions> = {}): ReadOptions => ({ fetch: gh.fetch, api: gh.api, raw: gh.raw, ...extra });
const apiCalls = (gh: FakeGithub) => gh.calls.filter((url) => url.startsWith(gh.api)).length;

async function refused(promise: Promise<unknown>): Promise<SkillImportError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof SkillImportError, String(error));
    return error;
  }
  assert.fail("expected a refusal");
}

test("the limits match the server's", () => {
  assert.equal(FILES_MAX, SKILL_FILES_MAX);
  assert.equal(FILES_BYTES_MAX, SKILL_FILES_BYTES_MAX);
});

test("a repository: every skill, pinned to a commit, with sources the server accepts, in three API requests", async () => {
  const repo = fixture("obra/superpowers");
  const gh = fakeGithub([repo]);
  const read = await readSkillSource("obra/superpowers", options(gh));
  assert.deepEqual([read.kind, read.label, read.repo, read.ref, read.commit], ["github", "obra/superpowers", "obra/superpowers", "main", repo.commit]);
  assert.equal(read.candidates.length, 15);
  assert.equal(apiCalls(gh), 3, "repository, commit, tree");
  for (const candidate of read.candidates) {
    const parsed = SkillSource.safeParse(candidate.source);
    assert.ok(parsed.success, `${candidate.path}: ${parsed.success ? "" : parsed.error.message}`);
    assert.equal(candidate.license, "MIT");
    assert.ok(candidate.body.startsWith("---\n"));
    assert.equal(candidate.source.kind === "github" && candidate.source.commit, repo.commit);
  }
  const debugging = read.candidates.find((candidate) => candidate.path === "skills/systematic-debugging")!;
  assert.equal(debugging.name, "systematic-debugging");
  assert.equal(debugging.source.kind === "github" && debugging.source.url, `https://github.com/obra/superpowers/tree/${repo.commit}/skills/systematic-debugging`);
  assert.ok(debugging.files.some((file) => file.path === "SKILL.md"));
});

test("a command with -s, a skills.sh link and @name read only those skills", async () => {
  const gh = fakeGithub([fixture("obra/superpowers")]);
  const command = await readSkillSource("npx skills add obra/superpowers -s systematic-debugging -s writing-plans", options(gh));
  assert.deepEqual(command.candidates.map((candidate) => candidate.path).sort(), ["skills/systematic-debugging", "skills/writing-plans"]);
  const link = await readSkillSource("https://skills.sh/obra/superpowers/brainstorming", options(gh));
  assert.deepEqual(link.candidates.map((candidate) => candidate.name), ["brainstorming"]);
});

test("a name that is not its folder's (vercel) is found by the skill's own name", async () => {
  const gh = fakeGithub([fixture("vercel-labs/agent-skills")]);
  const read = await readSkillSource("vercel-labs/agent-skills@vercel-react-best-practices", options(gh));
  assert.deepEqual(read.candidates.map((candidate) => [candidate.path, candidate.name]), [["skills/react-best-practices", "vercel-react-best-practices"]]);
  assert.match(read.candidates[0]!.warnings.join("\n"), /not its folder's name/);
  const missing = await refused(readSkillSource("vercel-labs/agent-skills@no-such-skill", options(gh)));
  assert.equal(missing.kind, "no_skills");
  assert.equal(missing.message, "No skill named no-such-skill at this link.");
});

test("impeccable's copies come back as one skill that says so", async () => {
  const gh = fakeGithub([fixture("pbakaus/impeccable")]);
  const read = await readSkillSource("pbakaus/impeccable", options(gh));
  assert.equal(read.candidates.length, 1);
  assert.equal(read.candidates[0]!.path, ".agents/skills/impeccable");
  assert.ok(read.candidates[0]!.copies.length >= 15);
  assert.match(read.candidates[0]!.warnings.join("\n"), /copies in this repository; this one is from \.agents\/skills\/impeccable/);
});

test("a root skill (humanizer): its own files, no folder id, its licence from the root", async () => {
  const repo = fixture("blader/humanizer");
  const gh = fakeGithub([repo]);
  const read = await readSkillSource("https://github.com/blader/humanizer", options(gh));
  const [skill] = read.candidates;
  assert.equal(skill!.path, ".");
  assert.equal(skill!.name, "humanizer");
  assert.equal(skill!.treeSha, undefined);
  assert.deepEqual(skill!.files.map((file) => file.path), ["agents/openai.yaml", "LICENSE", "README.md", "SKILL.md"]);
  assert.equal(skill!.license, "MIT");
  assert.equal(skill!.flags.some((flag) => flag.kind === "scripts"), false);
  assert.ok(SkillSource.safeParse(skill!.source).success);
  assert.equal(skill!.source.kind === "github" && skill!.source.url, `https://github.com/blader/humanizer/tree/${repo.commit}`);
});

test("alibaba's duplicate trees and trailofbits' plugins and test fixtures", async () => {
  const alibaba = await readSkillSource("alibaba/open-code-review", options(fakeGithub([fixture("alibaba/open-code-review")])));
  assert.deepEqual(alibaba.candidates.map((candidate) => candidate.path).sort(), ["skills/open-code-review", "skills/open-code-review-delegate"]);
  const trailofbits = await readSkillSource("trailofbits/skills", options(fakeGithub([fixture("trailofbits/skills")])));
  assert.ok(trailofbits.candidates.length >= 30);
  assert.ok(trailofbits.candidates.every((candidate) => !/\/(?:tests?|fixtures)\//.test(candidate.path)));
  assert.equal(trailofbits.candidates.find((candidate) => candidate.path.endsWith("/differential-review"))?.group, "differential-review");
  assert.equal(trailofbits.candidates[0]!.license, "CC-BY-SA-4.0");
});

test("a tree link whose branch has a slash, and a link to one SKILL.md", async () => {
  const main = fixture("obra/superpowers");
  const gh = fakeGithub([main], { refs: { "obra/superpowers#feature/x": main } });
  const read = await readSkillSource("https://github.com/obra/superpowers/tree/feature/x/skills/brainstorming", options(gh));
  assert.equal(read.ref, "feature/x");
  assert.deepEqual(read.candidates.map((candidate) => candidate.path), ["skills/brainstorming"]);
  const blob = await readSkillSource("https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md", options(fakeGithub([main])));
  assert.deepEqual(blob.candidates.map((candidate) => candidate.path), ["skills/writing-plans"]);
});

test("a very large repository's tree is listed folder by folder", async () => {
  const gh = fakeGithub([fixture("obra/superpowers")], { truncated: true });
  const read = await readSkillSource("obra/superpowers", options(gh));
  assert.equal(read.candidates.length, 15);
  assert.ok(apiCalls(gh) <= 3 + 1 + 8, `${apiCalls(gh)} API requests`);
});

test("licences: a file the front matter names, the folder's licence, GitHub's when there is none", async () => {
  const apache = "                                 Apache License\n                           Version 2.0, January 2004\n";
  const repo = repoOf(
    "acme/kit",
    {
      "skills/named/SKILL.md": "---\nname: named\ndescription: d\nlicense: Complete terms in LICENSE.txt\n---\n",
      "skills/named/LICENSE.txt": apache,
      "skills/own/SKILL.md": "---\nname: own\ndescription: d\n---\n",
      "skills/own/LICENSE": "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy",
      "skills/none/SKILL.md": "---\nname: none\ndescription: d\n---\n",
      "skills/words/SKILL.md": "---\nname: words\ndescription: d\nlicense: Proprietary\n---\n",
    },
    { license: "BSD-3-Clause" },
  );
  const gh = fakeGithub([repo]);
  const read = await readSkillSource({ kind: "github", repo: "acme/kit", ref: "main", skills: [] }, options(gh));
  const license = Object.fromEntries(read.candidates.map((candidate) => [candidate.name, candidate.license]));
  assert.deepEqual(license, { named: "Apache-2.0", own: "MIT", none: "BSD-3-Clause", words: "Proprietary" });
});

test("refusals say why, in one line", async () => {
  const gh = fakeGithub([fixture("obra/superpowers"), repoOf("acme/empty", { "README.md": "hi", "docs/guide.md": "# Guide" })], { private: ["acme/secret"] });
  const secret = await refused(readSkillSource("acme/secret", options(gh)));
  assert.equal(secret.kind, "private_or_missing");
  assert.match(secret.message, /private or does not exist/);
  const empty = await refused(readSkillSource("acme/empty", options(gh)));
  assert.deepEqual([empty.kind, empty.message], ["no_skills", "No SKILL.md found at this link."]);
  const notSkill = await refused(readSkillSource("https://github.com/acme/empty/blob/main/docs/guide.md", options(gh)));
  assert.equal(notSkill.kind, "not_a_skill");
  assert.equal((await refused(readSkillSource("acme/empty/AGENTS.md", options(gh)))).kind, "project_guidance");
  assert.equal((await refused(readSkillSource("obra/superpowers#no-such-branch", options(gh)))).kind, "not_found");
  assert.equal((await refused(readSkillSource("", options(gh)))).kind, "empty");
  const busy = await refused(readSkillSource("obra/superpowers", options(fakeGithub([fixture("obra/superpowers")], { rateLimited: true }))));
  assert.deepEqual([busy.kind, busy.message, busy.resetAt], ["rate_limited", "GitHub is busy. Try again in a minute.", "2030-01-01T00:00:00.000Z"]);
  const offline = await refused(readSkillSource("obra/superpowers", { fetch: async () => Promise.reject(new TypeError("fetch failed")) }));
  assert.equal(offline.kind, "network");
});

test("a catalog skill is read at its pinned commit", async () => {
  const repo = fixture("obra/superpowers");
  const entry = { ...CATALOG.skills.find((skill) => skill.id === "systematic-debugging")!, source: { repo: "obra/superpowers", path: "skills/systematic-debugging", ref: "main", commit: repo.commit } };
  const gh = fakeGithub([repo]);
  const read = await readSkillSource(catalogInput(entry), options(gh, { catalogId: entry.id }));
  const [skill] = read.candidates;
  assert.equal(skill!.source.kind === "github" && skill!.source.catalogId, "systematic-debugging");
  assert.equal(read.ref, "main");
  assert.equal(read.commit, repo.commit);
  assert.equal(apiCalls(gh), 1, "only the tree: the commit is the catalog's");
});

test("catalog skills of one repository read with a shared cache list its tree once", async () => {
  const repo = fixture("obra/superpowers");
  const entries = ["systematic-debugging", "writing-plans", "brainstorming"].map((name) => ({ ...CATALOG.skills[0]!, id: name, name, source: { repo: "obra/superpowers", path: `skills/${name}`, ref: "main", commit: repo.commit } }));
  const gh = fakeGithub([repo]);
  const cache = readCache();
  const reads = await Promise.all(entries.map((entry) => readSkillSource(catalogInput(entry), options(gh, { catalogId: entry.id, cache }))));
  assert.deepEqual(reads.map((read) => read.candidates[0]?.path), entries.map((entry) => entry.source.path));
  assert.equal(apiCalls(gh), 1, "one tree for the three");
  const apart = fakeGithub([repo]);
  await Promise.all(entries.map((entry) => readSkillSource(catalogInput(entry), options(apart, { catalogId: entry.id }))));
  assert.equal(apiCalls(apart), 3, "without the cache, a tree each");
});

test("updates: one commit lookup per repository, the tree only when it moved; changed skills only; then the newest text and a diff", async () => {
  const files = {
    "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: First.\n---\n\nStep one.\nStep two.\n",
    "skills/alpha/references/a.md": "a",
    "skills/beta/SKILL.md": "---\nname: beta\ndescription: Second.\n---\n\nBeta.\n",
  };
  const before = repoOf("acme/kit", files);
  const after = repoOf("acme/kit", { ...files, "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: First.\n---\n\nStep one.\nStep 1.5.\nStep two.\n" });
  const first = await readSkillSource("acme/kit", options(fakeGithub([before])));
  const sources = first.candidates.map((candidate, index) => ({ id: `s${index}`, name: candidate.name, source: candidate.source }));

  const same = fakeGithub([before]);
  const unchanged = await checkUpstream(sources, options(same));
  assert.equal(apiCalls(same), 1, "nothing moved: one request");
  assert.ok(unchanged.every((row) => "changed" in row && !row.changed));

  const moved = fakeGithub([after], { refs: { "acme/kit#old": before } });
  const checks = await checkUpstream([...sources, { id: "text", source: { kind: "text" } }, { id: "none", source: null }], options(moved));
  assert.equal(apiCalls(moved), 2, "the commit, then one tree for both skills");
  const by = Object.fromEntries(checks.map((row) => [row.id, row]));
  assert.deepEqual(Object.keys(by).sort(), ["s0", "s1"], "only GitHub sources are checked");
  const alpha = by[sources.find((row) => row.name === "alpha")!.id]!;
  const beta = by[sources.find((row) => row.name === "beta")!.id]!;
  assert.ok("changed" in alpha && alpha.changed && alpha.commit === after.commit);
  assert.ok("changed" in beta && !beta.changed);
  assert.ok("upstream" in alpha && SkillUpstream.safeParse(alpha.upstream).success);
  const alphaSource = sources.find((row) => row.name === "alpha")!.source;
  assert.equal(updateAvailable(alphaSource, "upstream" in alpha ? alpha.upstream : null), true);
  assert.equal(updateAvailable(alphaSource, "upstream" in beta ? { ...beta.upstream, treeSha: alphaSource.kind === "github" ? alphaSource.treeSha : undefined } : null), false);
  assert.equal(updateAvailable(alphaSource, null), false);

  assert.ok(alphaSource.kind === "github");
  const latest = await readLatest(alphaSource, options(fakeGithub([after])));
  assert.equal(latest.source.kind === "github" && latest.source.commit, after.commit);
  const diff = diffLines(first.candidates.find((candidate) => candidate.name === "alpha")!.body, latest.body);
  assert.deepEqual([diff.added, diff.removed], [1, 0]);
  assert.deepEqual(diff.lines.filter((line) => line.kind !== "same"), [{ kind: "add", text: "Step 1.5.", new: 7 }]);

  const gone = await checkUpstream(sources, options(fakeGithub([repoOf("acme/kit", { "skills/beta/SKILL.md": files["skills/beta/SKILL.md"] })])));
  assert.ok(gone.some((row) => "missing" in row && row.missing), "a skill no longer there is changed and missing");
  const limited = await checkUpstream(sources, options(fakeGithub([after], { rateLimited: true })));
  assert.ok(limited.every((row) => "error" in row && row.error === "rate_limited"));
});

test("a skill added from the catalog updates only to the commit Ensemble reviewed; a skill added by link follows its ref", async () => {
  const entry = CATALOG.skills.find((skill) => skill.id === "systematic-debugging")!;
  const folder = entry.source.path;
  const body = (text: string) => `---\nname: systematic-debugging\ndescription: Find the root cause first.\n---\n\n${text}\n`;
  const older = repoOf("obra/superpowers", { [`${folder}/SKILL.md`]: body("Old.") }, { commit: "1".repeat(40) });
  const reviewed = repoOf("obra/superpowers", { [`${folder}/SKILL.md`]: body("Reviewed.") }, { commit: entry.source.commit! });
  // main moved past the reviewed commit to text nobody reviewed.
  const head = repoOf("obra/superpowers", { [`${folder}/SKILL.md`]: body("Unreviewed.") }, { commit: "2".repeat(40) });
  const github = () => fakeGithub([head], { refs: { "obra/superpowers#older": older, "obra/superpowers#reviewed": reviewed } });
  const [atPin] = (await readSkillSource(catalogInput(entry), options(github(), { catalogId: entry.id }))).candidates;
  const [behind] = (await readSkillSource({ ...catalogInput(entry), commit: older.commit }, options(github(), { catalogId: entry.id }))).candidates;
  assert.ok(atPin!.source.kind === "github" && behind!.source.kind === "github");
  assert.deepEqual([atPin!.source.commit, behind!.source.commit], [reviewed.commit, older.commit]);

  // At the reviewed commit: nothing to offer, and no request to GitHub at all.
  const quiet = github();
  const [same] = await checkUpstream([{ id: "pinned", source: atPin!.source }], options(quiet));
  assert.ok(same && "changed" in same && !same.changed && same.commit === reviewed.commit);
  assert.equal(apiCalls(quiet), 0);

  // Added at an earlier pin of the entry: the reviewed text, never main's.
  entry.source.earlier = [older.commit];
  try {
    const [newer] = await checkUpstream([{ id: "behind", source: behind!.source }], options(github()));
    assert.ok(newer && "changed" in newer && newer.changed && newer.record && newer.upstream.commit === reviewed.commit);
    assert.equal(updateAvailable(behind!.source, newer.upstream), true);
    const latest = await readLatest(behind!.source, options(github()));
    assert.match(latest.body, /Reviewed\./);
    assert.equal(latest.source.kind === "github" && latest.source.commit, reviewed.commit);
  } finally {
    delete entry.source.earlier;
  }
  // Holding a commit the entry was never pinned to (taken from main before updates followed the catalog): no
  // update at all, never the reviewed commit, which may be older text than it holds.
  const [other] = await checkUpstream([{ id: "other", source: behind!.source }], options(quiet));
  assert.ok(other && "changed" in other && !other.changed && other.commit === older.commit);
  assert.equal(updateAvailable(behind!.source, { commit: reviewed.commit, treeSha: "f".repeat(40), checkedAt: new Date().toISOString() }), false);
  assert.equal(apiCalls(quiet), 0);

  // Added by link, the same folder follows main.
  const { catalogId: _catalogId, ...linked } = atPin!.source;
  const [moved] = await checkUpstream([{ id: "link", source: linked }], options(github()));
  assert.ok(moved && "changed" in moved && moved.changed && moved.upstream.commit === head.commit);
  assert.match((await readLatest(linked, options(github()))).body, /Unreviewed\./);

  // A catalog skill that saw main's head before: that is no update, and the next check puts back its own commit.
  assert.equal(updateAvailable(atPin!.source, moved.upstream), false);
  const cleared = github();
  const [back] = await checkUpstream([{ id: "pinned", source: atPin!.source, upstream: moved.upstream }], options(cleared));
  assert.ok(back && "record" in back && back.record && !back.changed && back.upstream.commit === reviewed.commit);
  assert.equal(apiCalls(cleared), 0);
});

test("a root skill's update compares its own files, not the whole repository", async () => {
  const base = { "SKILL.md": "---\nname: root\ndescription: d\n---\nBody\n", "README.md": "r", ".github/workflows/ci.yml": "a" };
  const before = repoOf("acme/root", base);
  const tooling = repoOf("acme/root", { ...base, ".github/workflows/ci.yml": "b" });
  const [skill] = (await readSkillSource("acme/root", options(fakeGithub([before])))).candidates;
  const [check] = await checkUpstream([{ id: "r", source: skill!.source }], options(fakeGithub([tooling])));
  assert.ok(check && "changed" in check && check.changed === false, "a CI change is not the skill's");
  const edited = repoOf("acme/root", { ...base, "SKILL.md": `${base["SKILL.md"]}More.\n` });
  const [again] = await checkUpstream([{ id: "r", source: skill!.source }], options(fakeGithub([edited])));
  assert.ok(again && "changed" in again && again.changed);
});

test("a web address: a SKILL.md, a well-known list (both versions), a page that is not a skill", async () => {
  const skill = "---\nname: ui-taste\ndescription: Better UI taste.\nlicense: MIT\n---\n\nBody\n";
  const pages: Record<string, { status?: number; body: string }> = {
    "https://example.com/skills/release/SKILL.md": { body: "---\nname: release\ndescription: Release notes.\n---\n" },
    "https://uizze.sh/.well-known/agent-skills/index.json": {
      body: JSON.stringify({ $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json", skills: [{ name: "ui-taste", type: "skill-md", description: "d", url: "/skills/ui-taste/SKILL.md", digest: "sha256:x" }, { name: "pack", type: "archive", description: "d", url: "/a.zip", digest: "x" }, { name: "elsewhere", type: "skill-md", description: "d", url: "https://evil.example/SKILL.md", digest: "x" }] }),
    },
    "https://uizze.sh/skills/ui-taste/SKILL.md": { body: skill },
    "https://old.example/.well-known/skills/index.json": { body: JSON.stringify({ skills: [{ name: "legacy", description: "d", files: ["SKILL.md", "ref.md"] }] }) },
    "https://old.example/.well-known/skills/legacy/SKILL.md": { body: "---\nname: legacy\ndescription: Old format.\n---\n" },
    "https://example.com/page": { body: "<!doctype html><html></html>" },
  };
  const fetch = async (url: string) => {
    const page = pages[url];
    return page ? new Response(page.body, { status: page.status ?? 200 }) : new Response("Not Found", { status: 404 });
  };
  const direct = await readSkillSource("https://example.com/skills/release/SKILL.md", { fetch });
  assert.equal(direct.kind, "url");
  assert.equal(direct.candidates[0]!.name, "release");
  assert.ok(SkillSource.safeParse(direct.candidates[0]!.source).success);
  assert.equal(direct.candidates[0]!.source.kind === "url" && direct.candidates[0]!.source.sha256.length, 64);
  const site = await readSkillSource("https://skills.sh/uizze.sh/ui-taste", { fetch });
  assert.deepEqual(site.candidates.map((candidate) => [candidate.name, candidate.license, candidate.path]), [["ui-taste", "MIT", "https://uizze.sh/skills/ui-taste/SKILL.md"]]);
  const all = await readSkillSource("https://uizze.sh", { fetch });
  assert.deepEqual(all.candidates.map((candidate) => candidate.name), ["ui-taste"], "archives and other sites' files are left out");
  const legacy = await readSkillSource("https://old.example", { fetch });
  assert.deepEqual(legacy.candidates.map((candidate) => candidate.name), ["legacy"]);
  assert.equal((await refused(readSkillSource("https://example.com/page", { fetch }))).kind, "no_skills");
  assert.equal((await refused(readSkillSource("https://example.com/missing/SKILL.md", { fetch }))).kind, "network");
});

test("diffLines: same, added, removed and replaced lines, with line numbers", () => {
  assert.deepEqual(diffLines("a\nb", "a\nb"), { lines: [{ kind: "same", text: "a", old: 1, new: 1 }, { kind: "same", text: "b", old: 2, new: 2 }], added: 0, removed: 0 });
  const replaced = diffLines("a\nb\nc\nd", "a\nB\nc\nd\ne");
  assert.deepEqual(replaced.lines.map((line) => `${line.kind[0]}${line.text}`), ["sa", "rb", "aB", "sc", "sd", "ae"]);
  assert.deepEqual([replaced.added, replaced.removed], [2, 1]);
  assert.deepEqual(diffLines("", "x").lines.map((line) => line.kind), ["remove", "add"]);
  const long = Array.from({ length: 3000 }, (_, index) => `line ${index}`);
  const shuffled = diffLines(long.join("\n"), [...long].reverse().join("\n"));
  assert.equal(shuffled.lines.filter((line) => line.kind === "remove").length, 3000, "past the edit limit it is all replaced");
  assert.equal(blobSha("x").length, 40);
});

test("an unchanged skill in a moved repository is recorded, so the next check costs one request", async () => {
  const files = { "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: First.\n---\nA\n", "README.md": "one" };
  const before = repoOf("acme/kit", files);
  const after = repoOf("acme/kit", { ...files, "README.md": "two" });
  const [alpha] = (await readSkillSource("acme/kit", options(fakeGithub([before])))).candidates;
  const moved = fakeGithub([after], { refs: { "acme/kit#old": before } });
  const [first] = await checkUpstream([{ id: "a", source: alpha!.source }], options(moved));
  assert.ok(first && "record" in first && first.record && !first.changed, "recorded, not changed");
  assert.equal(apiCalls(moved), 2);
  const again = fakeGithub([after], { refs: { "acme/kit#old": before } });
  const [second] = await checkUpstream([{ id: "a", source: alpha!.source, upstream: first.upstream }], options(again));
  assert.ok(second && "record" in second && !second.record && !second.changed);
  assert.equal(apiCalls(again), 1, "the head is the commit already seen: no tree");
});

test("a root skill's update is its SKILL.md's blob, the same in the check and in updateAvailable", async () => {
  const base = { "SKILL.md": "---\nname: root\ndescription: d\n---\nBody\n", "README.md": "r" };
  const [skill] = (await readSkillSource("acme/root", options(fakeGithub([repoOf("acme/root", base)])))).candidates;
  const readme = repoOf("acme/root", { ...base, "README.md": "changed" });
  const [check] = await checkUpstream([{ id: "r", source: skill!.source }], options(fakeGithub([readme])));
  assert.ok(check && "upstream" in check && check.upstream.blobSha && !check.changed);
  assert.equal(updateAvailable(skill!.source, check.upstream), false, "no false update without a tree id");
  const edited = repoOf("acme/root", { ...base, "SKILL.md": `${base["SKILL.md"]}More.\n` });
  const [moved] = await checkUpstream([{ id: "r", source: skill!.source }], options(fakeGithub([edited])));
  assert.ok(moved && "upstream" in moved && moved.changed && updateAvailable(skill!.source, moved.upstream));
});

test("updates follow the exact source: a single-file skill is read from its file, and a moved skill is never swapped for another", async () => {
  const one = { "docs/guide.md": "---\nname: guide\ndescription: The guide.\n---\nGuide\n", "docs/sub/SKILL.md": "---\nname: other\ndescription: Other.\n---\nOther\n" };
  const repo = repoOf("acme/single", one);
  const [guide] = (await readSkillSource("https://github.com/acme/single/blob/main/docs/guide.md", options(fakeGithub([repo])))).candidates;
  assert.ok(guide!.source.kind === "github");
  const newer = repoOf("acme/single", { ...one, "docs/guide.md": `${one["docs/guide.md"]}More\n` });
  const latest = await readLatest(guide!.source, options(fakeGithub([newer])));
  assert.equal(latest.name, "guide");
  assert.match(latest.body, /More/);
  const gone = repoOf("acme/single", { "docs/sub/SKILL.md": one["docs/sub/SKILL.md"] });
  const moved = await refused(readLatest(guide!.source, options(fakeGithub([gone]))));
  assert.equal(moved.message, "This skill moved or was removed upstream.");
  const folder = repoOf("acme/folder", { "skills/a/SKILL.md": "---\nname: a\ndescription: A.\n---\nA\n" });
  const [a] = (await readSkillSource("acme/folder/skills/a", options(fakeGithub([folder])))).candidates;
  assert.ok(a!.source.kind === "github");
  const replaced = repoOf("acme/folder", { "skills/a/b/SKILL.md": "---\nname: b\ndescription: B.\n---\nB\n" });
  assert.equal((await refused(readLatest(a!.source, options(fakeGithub([replaced]))))).message, "This skill moved or was removed upstream.");
});

test("a repository's licence file is read once for all its skills", async () => {
  const gh = fakeGithub([fixture("obra/superpowers")]);
  await readSkillSource("obra/superpowers", options(gh));
  assert.equal(gh.calls.filter((url) => url.startsWith(gh.raw) && /\/LICENSE$/.test(url)).length, 1);
});


test("an expired or wrong token: a public repository is read without it, a private one says GitHub refused the token", async () => {
  const gh = fakeGithub([fixture("obra/superpowers"), repoOf("acme/secret", { "SKILL.md": "---\nname: secret\ndescription: d\n---\n" })], { private: ["acme/secret"] });
  const sent: Array<string | undefined> = [];
  const fetch: Fetch = async (url, init) => {
    const auth = init?.headers?.Authorization;
    sent.push(auth);
    if (auth === "Bearer expired") return Response.json({ message: "Bad credentials" }, { status: 401 });
    return gh.fetch(url, init);
  };
  const read = await readSkillSource("obra/superpowers", { ...options(gh), fetch, token: "expired" });
  assert.equal(read.tokenRefused, true);
  assert.ok(read.candidates.length > 1);
  assert.equal(sent.filter((auth) => auth === "Bearer expired").length, 1, "asked once with the token, then without it");
  const secret = await refused(readSkillSource("acme/secret", { ...options(gh), fetch, token: "expired", client: "cli" }));
  assert.equal(secret.kind, "bad_token");
  assert.match(secret.message, /^GitHub refused the token \(GITHUB_TOKEN, GH_TOKEN or `gh auth token`\)/);
  const good = await readSkillSource("obra/superpowers", { ...options(gh), token: "fine" });
  assert.equal(good.tokenRefused, undefined);
});

test("the CLI's errors are its own: no word of the browser or of the Ensemble CLI", async () => {
  const gh = fakeGithub([fixture("obra/superpowers")], { private: ["acme/secret"] });
  const browser = await refused(readSkillSource("acme/secret", options(gh)));
  assert.match(browser.message, /can be added from the Ensemble CLI/);
  const cli = await refused(readSkillSource("acme/secret", options(gh, { client: "cli" })));
  assert.equal(cli.message, "This repository is private or does not exist. For a private one, set GITHUB_TOKEN or sign in with `gh auth login`.");
  const fetch = async () => new Response("Not Found", { status: 404 });
  assert.match((await refused(readSkillSource("https://example.com/missing/SKILL.md", { fetch }))).message, /from a browser/);
  assert.equal((await refused(readSkillSource("https://example.com/missing/SKILL.md", { fetch, client: "cli" }))).message, "That address could not be read.");
});

test("a web address is read up to 1 MiB per file: by its length header, else it stops reading past it", async () => {
  const skill = (name: string, filler = 0) => `---\nname: ${name}\ndescription: d\n---\n\n${"a".repeat(filler)}\n`;
  let pulled = 0;
  const endless = () =>
    new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 64 * 1024;
        controller.enqueue(new TextEncoder().encode("a".repeat(64 * 1024)));
      },
    });
  const fetch = async (url: string) => {
    if (url === "https://big.example/SKILL.md") return new Response(skill("big"), { headers: { "content-length": String(URL_BYTES_MAX + 1) } });
    if (url === "https://stream.example/SKILL.md") return new Response(endless());
    if (url === "https://fits.example/SKILL.md") return new Response(skill("fits", 90_000));
    if (url === "https://site.example/.well-known/agent-skills/index.json") return Response.json({ skills: [{ name: "small", type: "skill-md", url: "/small/SKILL.md" }, { name: "huge", type: "skill-md", url: "/huge/SKILL.md" }] });
    if (url === "https://site.example/small/SKILL.md") return new Response(skill("small"));
    if (url === "https://site.example/huge/SKILL.md") return new Response(endless());
    return new Response("Not Found", { status: 404 });
  };
  const big = await refused(readSkillSource("https://big.example/SKILL.md", { fetch }));
  assert.deepEqual([big.kind, big.message], ["too_large", "That address gives more than 1 MiB, more than a skill can be."]);
  assert.equal((await refused(readSkillSource("https://stream.example/SKILL.md", { fetch }))).kind, "too_large");
  assert.ok(pulled <= URL_BYTES_MAX + 4 * 64 * 1024, `read ${pulled} bytes`);
  assert.equal((await readSkillSource("https://fits.example/SKILL.md", { fetch })).candidates[0]!.name, "fits");
  const site = await readSkillSource("https://site.example", { fetch });
  assert.deepEqual(site.candidates.map((candidate) => candidate.name), ["small"]);
  assert.deepEqual(site.skipped, [{ path: "https://site.example/huge/SKILL.md", reason: "Its SKILL.md is over 1 MiB." }]);
});
