/**
 * The skills a run is pointed to on this computer (docs/04 §2.3): Ensemble's from this install's share/skills (or the
 * compiled module's text kept in <data>/run-skills), the owner's from the copy in <data>/skills by id and text, synced
 * once when one is missing or older there, else kept by its text's hash; the Skills block's order and limits; and the run
 * MCP's ensemble_find_skill and ensemble_load_skill answered from those files.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const scratch = mkdtempSync(join(tmpdir(), "ensemble-run-skills-"));
process.env.ENSEMBLE_REMOTE_STATE_DIR = join(scratch, "state");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { SKILLS } = await import("@ensemble/prompts");
const { answerSkillTool, ensembleSkillsHere, ownerSkillsHere, pruneRunSkills, recordLabel, skillBlock, skillLines, skillReadsOf, SkillToolError } = await import("./run-skills.js");
const { toolsFor } = await import("../../../../scripts/ensemble-ask-mcp.mjs");

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const NOW = new Date().toISOString();

type Fixture = { id: string; slug: string; name: string; description: string; kind: "learned" | "library"; text: string; manualOnly?: boolean };

/** A copy of the owner's skills as the sync writes it: index.json with the device's spaces, each space's manifest and files. */
function copyOf(root: string, spaces: Array<{ id: string; findSkills?: boolean; skills: Fixture[] }>, home = spaces[0]?.id) {
  mkdirSync(root, { recursive: true });
  for (const space of spaces) {
    const rows = space.skills.map((skill) => {
      const folder = `${skill.kind}/${skill.slug}`;
      mkdirSync(join(root, space.id, folder), { recursive: true });
      writeFileSync(join(root, space.id, folder, "SKILL.md"), skill.text);
      return { id: skill.id, slug: skill.slug, name: skill.name, description: skill.description, kind: skill.kind, enabled: true, version: 1, sha256: sha(skill.text), size: skill.text.length, folder, ...(skill.manualOnly ? { manualOnly: true } : {}) };
    });
    writeFileSync(join(root, space.id, "manifest.json"), JSON.stringify({ schema: "ensemble.skills.v1", spaceId: space.id, findSkills: space.findSkills ?? true, syncedAt: NOW, skills: rows }));
  }
  writeFileSync(join(root, "index.json"), JSON.stringify({ schema: "ensemble.skills.v1", apiBase: "https://ensemble.test", credentials: { device: { spaces: spaces.map((space) => space.id), home, at: NOW } }, spaces: spaces.map((space) => space.id), syncedAt: NOW, checkedAt: NOW }));
}

const RELEASE = "## Release notes\n\nGroup the changes by area, newest first, and link each pull request.\n";
const release: Fixture = { id: "s-release", slug: "release-notes", name: "release-notes", description: "Use when writing the release notes for a version.", kind: "learned", text: RELEASE };
const deploy: Fixture = { id: "s-deploy", slug: "deploy-release", name: "deploy-release", description: "Use when shipping a release to production.", kind: "library", text: "## Release\n\nDeploy the release.\n", manualOnly: true };

test("Ensemble's skills for agents come from this install's share/skills; a runtime without one keeps the compiled text in run-skills", async () => {
  const shared = join(scratch, "share", "skills");
  const files = { ensemble: "---\nname: ensemble\ndescription: Use when the work depends on the person's Ensemble.\n---\n\nCall ensemble_context first.\n", planning: "---\nname: planning\ndescription: Use when planning.\n---\n\nPlan.\n" };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(shared, name), { recursive: true });
    writeFileSync(join(shared, name, "SKILL.md"), text);
  }
  const listed = (name: keyof typeof files, audience: string[]) => ({ name, description: `Use when ${name}.`, audience, keywords: [name], sha256: sha(files[name]), files: [{ path: "SKILL.md", size: files[name].length, sha256: sha(files[name]) }] });
  writeFileSync(join(shared, "manifest.json"), JSON.stringify({ schema: "ensemble.skills.share.v1", release: "0.9.20", skills: [listed("ensemble", ["agent"]), listed("planning", ["node"])] }));
  const fromShare = await ensembleSkillsHere({ shared, root: join(scratch, "kept-a") });
  assert.deepEqual([...fromShare.skills.keys()], ["ensemble"], "a skill only Ensemble Node reads is never handed to an agent");
  assert.deepEqual(fromShare.skills.get("ensemble"), { name: "ensemble", slug: "ensemble", description: "Use when ensemble.", path: join(shared, "ensemble", "SKILL.md"), run: { id: null, name: "ensemble", source: "ensemble", sha256: sha(files.ensemble) } });
  assert.ok(!existsSync(join(scratch, "kept-a")), "nothing is written when the install has them");

  const compiled = await ensembleSkillsHere({ shared: null, root: join(scratch, "kept-b") });
  const forAgents = Object.values(SKILLS).filter((skill) => (skill.audience as readonly string[]).includes("agent")).map((skill) => skill.name).sort();
  assert.deepEqual([...compiled.skills.keys()].sort(), forAgents);
  assert.ok(forAgents.includes("ensemble") && !forAgents.includes("planning"));
  for (const skill of compiled.skills.values()) {
    assert.ok(skill.path.startsWith(join(scratch, "kept-b")), skill.path);
    assert.match(readFileSync(skill.path, "utf8"), new RegExp(`^---\\nname: ${skill.name}\\n`));
    assert.equal(skill.run.sha256, SKILLS[skill.name as keyof typeof SKILLS].sha256);
  }
});

test("a skill the run names is pointed to in the copy by id and text, synced once when older there, else kept by its hash outside the run's folder", async () => {
  const copy = join(scratch, "copy-a");
  const kept = join(scratch, "kept-c");
  copyOf(copy, [{ id: "space-1", skills: [release] }]);
  let syncs = 0;
  const fetched: string[] = [];
  const options = { copy, kept, sync: async () => (syncs += 1, true), body: async (id: string) => (fetched.push(id), id === "s-shared" ? "## Shared\n\nFrom a space shared with the person.\n" : null) };
  const inCopy = join(copy, "space-1", "learned", "release-notes", "SKILL.md");

  // A reference (id and hash) the copy holds.
  const [byRef] = await ownerSkillsHere([{ id: "s-release", name: "release-notes", description: "", sha256: sha(RELEASE) }], options);
  assert.deepEqual(byRef, { name: "release-notes", slug: "release-notes", description: "Use when writing the release notes for a version.", path: inCopy, run: { id: "s-release", name: "release-notes", source: "owner", sha256: sha(RELEASE) } });
  // An older server's claim with the text: found by its hash, with no sync or request.
  const [byText] = await ownerSkillsHere([{ id: "s-release", name: "release-notes", description: "Notes.", body: RELEASE }], options);
  assert.equal(byText!.path, inCopy);
  assert.deepEqual([syncs, fetched], [0, []]);

  // A newer text than the copy holds: one sync, which brings it.
  const newer = `${RELEASE}Name who reviewed it.\n`;
  const syncing = { ...options, sync: async () => {
    syncs += 1;
    copyOf(copy, [{ id: "space-1", skills: [{ ...release, text: newer }] }]);
    return true;
  } };
  const [synced] = await ownerSkillsHere([{ id: "s-release", name: "release-notes", description: "", sha256: sha(newer) }, { id: "s-release", name: "release-notes", description: "" }], syncing);
  assert.equal(synced!.path, inCopy);
  assert.equal(readFileSync(synced!.path, "utf8"), newer);
  assert.equal(syncs, 1, "once for the whole turn");

  // One the copy cannot hold: its text from Ensemble, kept by its hash; the same text keeps the same path.
  syncs = 0;
  const [shared] = await ownerSkillsHere([{ id: "s-shared", slug: "shared", name: "Shared", description: "Use when shared.", kind: "library" }], options);
  assert.equal(syncs, 1);
  assert.deepEqual(fetched, ["s-shared"]);
  assert.ok(shared!.path.startsWith(join(kept, "shared-")) && shared!.path.endsWith("SKILL.md"));
  assert.equal(shared!.run.source, "library");
  const [again] = await ownerSkillsHere([{ id: "s-shared", slug: "shared", name: "Shared", description: "", body: "## Shared\n\nFrom a space shared with the person.\n" }], options);
  assert.equal(again!.path, shared!.path);
  // A sync that takes long (a library skill's files from GitHub) is not waited for: the one text comes from Ensemble.
  const slow = { ...options, sync: () => new Promise<boolean>(() => undefined), syncWaitMs: 50 };
  const started = Date.now();
  const [quick] = await ownerSkillsHere([{ id: "s-shared", slug: "shared", name: "Shared", description: "" }], slow);
  assert.ok(Date.now() - started < 2000, "the turn does not wait for the whole sync");
  assert.equal(quick!.path, shared!.path);
  // A long name is kept on the run at the length a paired computer sends of it.
  const [named] = await ownerSkillsHere([{ id: "s-long", name: "n".repeat(180), description: "", body: "Long." }], options);
  assert.equal(named!.run.name.length, 100);
  // Nothing to be had: left out, the rest kept in order.
  const order = await ownerSkillsHere([{ id: "s-gone", name: "Gone", description: "" }, { id: "s-release", name: "release-notes", description: "" }], options);
  assert.deepEqual(order.map((skill) => skill.name), ["release-notes"]);
});

test("a skill another credential's space holds in the same copy is never pointed to, by id or by its text", async () => {
  const copy = join(scratch, "copy-shared");
  const other: Fixture = { id: "s-other", slug: "other", name: "other", description: "Use when.", kind: "library", text: "## Other\n\nSomeone else's skill.\n" };
  copyOf(copy, [{ id: "space-1", skills: [release] }, { id: "space-x", skills: [other] }]);
  mkdirSync(join(copy, "space-x", "library", "other", "references"), { recursive: true });
  writeFileSync(join(copy, "space-x", "library", "other", "references", "private.md"), "private");
  // The device synced space-1; an editor's key of another account synced space-x into the same copy.
  const index = JSON.parse(readFileSync(join(copy, "index.json"), "utf8"));
  index.credentials = { device: { spaces: ["space-1"], home: "space-1", at: NOW }, "bridge:0123456789abcdef": { spaces: ["space-x"], home: "space-x", at: NOW } };
  writeFileSync(join(copy, "index.json"), JSON.stringify(index));
  const kept = join(scratch, "kept-shared");
  const options = { copy, kept, sync: async () => false, body: async () => null };
  assert.deepEqual(await ownerSkillsHere([{ id: "s-other", name: "other", description: "", sha256: sha(other.text) }], options), [], "by id or hash: not this computer's own");
  const [byText] = await ownerSkillsHere([{ id: "s-shared-y", name: "other", description: "", body: other.text }], options);
  assert.ok(byText!.path.startsWith(kept), "the same text is kept for the run instead, without the other space's files");
  const reads = await skillReadsOf([byText!], { fromWeb: false }, copy);
  assert.ok(!reads.some((folder) => folder.includes("space-x")), JSON.stringify(reads));
});

test("the block lists the named skills, then ensemble for an agent with Ensemble's tools, then the finder's best few, never a manual-only one", async () => {
  const copy = join(scratch, "copy-b");
  copyOf(copy, [
    { id: "space-1", skills: [release, deploy, { id: "s-csv", slug: "csv-export", name: "csv-export", description: "Use when exporting tables to CSV.", kind: "learned", text: "## CSV\n\nKeep the column order.\n" }] },
    { id: "space-2", findSkills: false, skills: [{ ...release, id: "s-release-2" }] },
  ]);
  const named = await ownerSkillsHere([{ id: "s-csv", name: "csv-export", description: "Use when exporting tables to CSV.", sha256: sha("## CSV\n\nKeep the column order.\n") }], { copy, sync: async () => false });
  const block = await skillBlock({ named, work: "Write the release notes for the next release", fromWeb: false, ensembleTools: true, root: copy });
  const names = block.map((skill) => skill.name);
  assert.deepEqual(names.slice(0, 3), ["csv-export", "ensemble", "release-notes"]);
  assert.ok(!names.includes("deploy-release"), "a manual-only skill runs only when the person asks for it");
  assert.equal(new Set(block.map((skill) => skill.path)).size, block.length);
  for (const skill of block) assert.ok(existsSync(skill.path), skill.path);
  const [line] = skillLines(block);
  // The packet record names them as the session panel links them: by source and slug.
  assert.deepEqual(block.slice(0, 3).map(recordLabel), ["owner-csv-export", "ensemble-ensemble", "owner-release-notes"]);
  assert.match(line!, /^- csv-export: Use when exporting tables to CSV\. → \/.+\/space-1\/learned\/csv-export\/SKILL\.md$/);

  // The run's own space only: one the copy does not hold (shared with the person) or one that keeps its skills from agents gets none of the owner's.
  for (const run of [{ space: "space-9", fromWeb: true }, { space: "space-2", fromWeb: true }, { fromWeb: true }]) {
    const others = await skillBlock({ named: [], work: "Write the release notes", ensembleTools: true, root: copy, ...run });
    assert.ok(!others.some((skill) => skill.run.source !== "ensemble"), JSON.stringify(run));
  }
  const capped = await skillBlock({ named: [], work: "release notes csv export", fromWeb: false, ensembleTools: false, root: copy, limit: 1 });
  assert.equal(capped.length, 1);
  assert.equal((await skillBlock({ named: [], work: "", fromWeb: false, ensembleTools: false, root: copy })).length, 0);
});

test("the run MCP's find and load answer from files here, each skill with the path of its SKILL.md", async () => {
  const copy = join(scratch, "copy-c");
  copyOf(copy, [{ id: "space-1", skills: [release, deploy] }]);
  const run = { fromWeb: false };
  const found = JSON.parse(await answerSkillTool("ensemble_find_skill", { task: "write the release notes" }, run, copy)) as { matches: Array<{ id: string; name: string; path?: string; manualOnly: boolean }>; skills: Array<{ id: string; content: string }> };
  const notes = found.matches.find((match) => match.name === "release-notes")!;
  assert.equal(notes.path, join(copy, "space-1", "learned", "release-notes", "SKILL.md"));
  assert.ok(!found.skills.some((skill) => skill.id === deploy.id), "never loaded by find");
  const loaded = JSON.parse(await answerSkillTool("ensemble_load_skill", { id: "release-notes" }, run, copy)) as { content: string; path: string };
  assert.match(loaded.content, /Group the changes by area/);
  assert.equal(loaded.path, notes.path);
  const own = JSON.parse(await answerSkillTool("ensemble_load_skill", { id: "ensemble:ensemble" }, run, copy)) as { kind: string; path: string };
  assert.equal(own.kind, "ensemble");
  assert.ok(existsSync(own.path));
  await assert.rejects(answerSkillTool("ensemble_load_skill", { id: "nothing-like-it" }, run, copy), SkillToolError);
  await assert.rejects(answerSkillTool("ensemble_find_skill", {}, run, copy), SkillToolError);
  // A run from the web whose space the copy does not hold finds only Ensemble's.
  const elsewhere = JSON.parse(await answerSkillTool("ensemble_find_skill", { task: "write the release notes" }, { space: "space-9", fromWeb: true }, copy)) as { matches: Array<{ kind: string }> };
  assert.ok(elsewhere.matches.every((match) => match.kind === "ensemble"));
});

test("a thread's skills choice keeps off skills out of the block and of find and load; the ones it names stay", async () => {
  const copy = join(scratch, "copy-d");
  copyOf(copy, [{ id: "space-1", skills: [release, { id: "s-csv", slug: "csv-export", name: "csv-export", description: "Use when exporting tables to CSV.", kind: "learned", text: "## CSV\n\nKeep the column order.\n" }] }]);
  const work = "Write the release notes for the next release";
  const all = await skillBlock({ named: [], work, fromWeb: false, ensembleTools: true, root: copy });
  assert.deepEqual(all.slice(0, 2).map((skill) => skill.name), ["ensemble", "release-notes"]);

  // Ensemble's by name, the owner's by id.
  const off = await skillBlock({ named: [], work, fromWeb: false, ensembleTools: true, root: copy, choice: { off: ["ensemble", "s-release"] } });
  assert.ok(!off.some((skill) => skill.name === "ensemble" || skill.run.id === "s-release"), JSON.stringify(off.map((skill) => skill.name)));
  // A skill the thread names is listed even when off.
  const named = await ownerSkillsHere([{ id: "s-release", name: "release-notes", description: release.description, sha256: sha(RELEASE) }], { copy, sync: async () => false });
  const kept = await skillBlock({ named, work, fromWeb: false, ensembleTools: true, root: copy, choice: { off: ["s-release"] } });
  assert.equal(kept[0]!.run.id, "s-release");
  // No suggestions: the named ones and ensemble only.
  const quiet = await skillBlock({ named: [], work, fromWeb: false, ensembleTools: true, root: copy, choice: { suggest: false } });
  assert.deepEqual(quiet.map((skill) => skill.name), ["ensemble"]);

  const run = { fromWeb: false, off: { off: ["s-release", "ensemble"] } };
  const found = JSON.parse(await answerSkillTool("ensemble_find_skill", { task: "write the release notes" }, run, copy)) as { matches: Array<{ id: string; name: string }> };
  assert.ok(!found.matches.some((match) => match.id === "s-release" || match.name === "ensemble"), "find never offers an off skill");
  await assert.rejects(answerSkillTool("ensemble_load_skill", { id: "release-notes" }, run, copy), /switched off for this thread/);
  await assert.rejects(answerSkillTool("ensemble_load_skill", { id: "ensemble:ensemble" }, run, copy), /switched off for this thread/);
  const csv = JSON.parse(await answerSkillTool("ensemble_load_skill", { id: "csv-export" }, run, copy)) as { content: string };
  assert.match(csv.content, /Keep the column order/);
});

test("every run's MCP server lists find and load; texts kept for runs that nothing pointed to for a month go, Ensemble's own stay", async () => {
  for (const env of [{}, { ENSEMBLE_CHAT: "1" }, { ENSEMBLE_CHAT: "1", ENSEMBLE_CODE_AGENT: "1" }]) {
    const names = toolsFor(env).map((tool) => tool.name);
    assert.ok(names.includes("ensemble_find_skill") && names.includes("ensemble_load_skill"), JSON.stringify(env));
  }
  const root = join(scratch, "kept-d");
  const old = join(root, "notes-0123456789ab");
  const fresh = join(root, "review-0123456789ab");
  const own = Object.values(SKILLS)[0]!;
  const ours = join(root, `${own.name}-${own.sha256.slice(0, 12)}`);
  for (const folder of [old, fresh, ours]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "x");
  }
  const month = new Date(Date.now() - 40 * 86_400_000);
  utimesSync(old, month, month);
  utimesSync(ours, month, month);
  assert.equal(await pruneRunSkills(root), 1);
  assert.deepEqual([existsSync(old), existsSync(fresh), existsSync(ours)], [false, true, true]);
});
