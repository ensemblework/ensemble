import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { BundledSkill } from "@ensemble/prompts";
import { SKILLS } from "@ensemble/prompts";
import { CODE_TAB_SKILLS, codingSkills, MAX_BUNDLED, skillsToWrite, withStoredFiles, writeSkillFolder, type WrittenSkill } from "./skill-folders.js";

const scratch = mkdtempSync(join(tmpdir(), "ensemble-skill-folders-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const bundled = (name: string, over: Partial<BundledSkill> = {}): BundledSkill => ({
  name,
  description: `Use when ${name} fits.`,
  license: "FSL-1.1-MIT",
  priority: "p0",
  keywords: [],
  tools: [],
  audience: ["node"],
  metadata: {},
  body: `How to do ${name}.`,
  references: [],
  sha256: "a".repeat(64),
  ...over,
});
const owner = { id: "skill-1", slug: "release-notes", name: "Release notes", description: "How I like release notes written.", body: "Short, grouped by area." };

function repo(name: string): string {
  const root = join(scratch, name);
  mkdirSync(root, { recursive: true });
  execFileSync("git", ["init", "-q", root]);
  return root;
}
const status = (root: string) => execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" });
const home = { home: join(scratch, "home") };
const commit = (root: string) => execFileSync("git", ["-C", root, "-c", "user.name=Mira", "-c", "user.email=mira@fieldnote.example", "commit", "-qm", "theirs"]);

test("the bundled skills a coding agent can follow: the Code tab's, none that needs a Node tool, process skills first", () => {
  const all = [bundled("writing", { priority: "p1" }), bundled("delegation", { tools: ["node_delegate"] }), bundled("planning"), bundled("debugging"), bundled("block-diagrams", { audience: ["assistant", "agent"] })];
  assert.deepEqual(codingSkills(all).map((skill) => skill.name), ["debugging", "planning", "writing"]);
  // The same eight as before Ensemble's skills carried an audience: web research goes to every coding agent, the
  // node's own tool skills, the diagrams skill and the editor skill do not.
  const names = codingSkills().map((skill) => skill.name);
  assert.deepEqual(names, ["clarify-intent", "debugging", "planning", "stuck-recovery", "verify-before-done", "connected-apps", "web-research", "writing"]);
  assert.ok(!names.includes("recent-pulse") && !names.includes("research") && !names.includes("block-diagrams") && !names.includes("ensemble"));
  // Every skill named for the Code tab goes to it: none is pushed out by the limit without a decision.
  const eligible = Object.values(SKILLS).filter((skill) => CODE_TAB_SKILLS.has(skill.name) && skill.tools.length === 0).map((skill) => skill.name).sort();
  assert.deepEqual([...names].sort(), eligible);
  assert.deepEqual(eligible, [...CODE_TAB_SKILLS].sort(), "every skill named for the Code tab exists and needs no Node tool");
  assert.ok(eligible.length < MAX_BUNDLED, `${eligible.length} skills for coding agents, limit ${MAX_BUNDLED}: raise it or choose which go`);
});

test("skills go into the folder of the agent that runs, inside the run's folder, out of git", async () => {
  const skills = skillsToWrite([bundled("planning")], [owner]);
  for (const [engine, folder] of [["claude-code", ".claude/skills"], ["codex", ".agents/skills"], ["copilot-cli", ".github/skills"], ["cursor-agent", ".cursor/skills"], ["gemini-cli", ".gemini/skills"], ["opencode", ".opencode/skills"]] as const) {
    const root = repo(`run-${engine}`);
    writeFileSync(join(root, "README.md"), "hi\n");
    execFileSync("git", ["-C", root, "add", "README.md"]);
    const written = await writeSkillFolder(root, engine, skills, home);
    assert.equal(written?.rel, folder, engine);
    const file = readFileSync(join(root, folder, "ensemble-planning", "SKILL.md"), "utf8");
    assert.match(file, /^---\nname: ensemble-planning\ndescription: "Use when planning fits\."\nlicense: "FSL-1\.1-MIT"\nmetadata:\n {2}ensemble\.source: "bundled"/);
    assert.match(readFileSync(join(root, folder, "owner-release-notes", "SKILL.md"), "utf8"), /name: owner-release-notes[\s\S]*Short, grouped by area\./);
    assert.deepEqual(written!.excluded, [`/${folder}/ensemble-planning/`, `/${folder}/owner-release-notes/`]);
    assert.equal(status(root), "A  README.md\n", `${engine}: git sees none of them, nor Ensemble's record of them`);
  }
});

test("a later turn removes only the skills Ensemble wrote: never the repository's own, the owner's, or one changed since", async () => {
  const root = repo("later");
  const skills = join(root, ".github", "skills");
  // The repository keeps a skill of its own under a name like Ensemble's.
  mkdirSync(join(skills, "ensemble-context"), { recursive: true });
  writeFileSync(join(skills, "ensemble-context", "SKILL.md"), "---\nname: ensemble-context\ndescription: Ours.\n---\n");
  execFileSync("git", ["-C", root, "add", "."]);
  commit(root);
  mkdirSync(join(skills, "ensemble-notes"));
  writeFileSync(join(skills, "ensemble-notes", "SKILL.md"), "---\nname: ensemble-notes\n---\n");
  mkdirSync(join(skills, "house-style"));
  writeFileSync(join(skills, "house-style", "SKILL.md"), "---\nname: house-style\n---\n");

  const first = await writeSkillFolder(root, "copilot-cli", skillsToWrite([bundled("planning"), bundled("debugging"), bundled("context")], []), home);
  assert.deepEqual(first?.skills.map((skill) => skill.name), ["ensemble-planning", "ensemble-debugging"], "the repository's ensemble-context is not Ensemble's to write");
  await writeSkillFolder(root, "copilot-cli", skillsToWrite([bundled("planning")], []), home);
  assert.ok(existsSync(join(skills, "ensemble-planning", "SKILL.md")));
  assert.ok(!existsSync(join(skills, "ensemble-debugging")), "Ensemble's own, no longer given, is gone");
  assert.equal(readFileSync(join(skills, "ensemble-context", "SKILL.md"), "utf8"), "---\nname: ensemble-context\ndescription: Ours.\n---\n");
  assert.ok(existsSync(join(skills, "ensemble-notes", "SKILL.md")), "an ensemble- folder Ensemble did not write stays");
  assert.ok(existsSync(join(skills, "house-style", "SKILL.md")));
  assert.equal(status(root), "?? .github/skills/ensemble-notes/SKILL.md\n?? .github/skills/house-style/SKILL.md\n", "the tracked skill is untouched and the owner's own still show");

  // A skill Ensemble wrote that someone changed since is theirs now: kept when no longer given.
  writeFileSync(join(skills, "ensemble-planning", "SKILL.md"), "---\nname: ensemble-planning\n---\nOur own notes now.\n");
  await writeSkillFolder(root, "copilot-cli", skillsToWrite([], []), home);
  assert.match(readFileSync(join(skills, "ensemble-planning", "SKILL.md"), "utf8"), /Our own notes now/);
  assert.ok(existsSync(join(skills, "ensemble-context", "SKILL.md")));

  // A run left links where the skills go: Ensemble writes nothing through them, and leaves them be.
  const elsewhere = join(scratch, "elsewhere");
  mkdirSync(elsewhere, { recursive: true });
  const linked = repo("linked");
  symlinkSync(elsewhere, join(linked, ".agents"));
  assert.equal(await writeSkillFolder(linked, "codex", skillsToWrite([bundled("planning")], []), home), null);
  assert.ok(!existsSync(join(elsewhere, "skills")));
  const planted = repo("planted");
  mkdirSync(join(planted, ".claude", "skills"), { recursive: true });
  symlinkSync(elsewhere, join(planted, ".claude", "skills", "ensemble-planning"));
  const beside = await writeSkillFolder(planted, "claude-code", skillsToWrite([bundled("planning"), bundled("debugging")], []), home);
  assert.deepEqual(beside?.skills.map((skill) => skill.name), ["ensemble-debugging"]);
  assert.ok(lstatSync(join(planted, ".claude", "skills", "ensemble-planning")).isSymbolicLink(), "the link stays");
  assert.ok(!existsSync(join(elsewhere, "SKILL.md")), "nothing was written through it");
});

test("a read-only turn, or one whose skills did not change, writes and removes nothing", async () => {
  const root = repo("same");
  const file = join(root, ".claude", "skills", "ensemble-planning", "SKILL.md");
  await writeSkillFolder(root, "claude-code", skillsToWrite([bundled("planning"), bundled("debugging")], []), home);
  const before = statSync(file).ino;
  const record = statSync(join(root, ".ensemble", "skills.json")).ino;
  const again = await writeSkillFolder(root, "claude-code", skillsToWrite([bundled("planning"), bundled("debugging")], []), home);
  assert.deepEqual(again?.skills.map((skill) => skill.name), ["ensemble-planning", "ensemble-debugging"]);
  assert.equal(statSync(file).ino, before, "SKILL.md was not written again");
  assert.equal(statSync(join(root, ".ensemble", "skills.json")).ino, record);

  assert.equal(await writeSkillFolder(root, "claude-code", skillsToWrite([bundled("planning")], []), { ...home, readOnly: true }), null);
  assert.ok(existsSync(join(root, ".claude", "skills", "ensemble-debugging", "SKILL.md")), "a read-only turn removes nothing");
  const fresh = repo("read-only");
  assert.equal(await writeSkillFolder(fresh, "claude-code", skillsToWrite([bundled("planning")], []), { ...home, readOnly: true }), null);
  assert.ok(!existsSync(join(fresh, ".claude")) && !existsSync(join(fresh, ".ensemble")), "nor writes anything");
});

test("never the owner's own skill folders: a run in the home folder gets none", async () => {
  const home = repo("home-run");
  assert.equal(await writeSkillFolder(home, "claude-code", skillsToWrite([bundled("planning")], []), { home }), null);
  assert.ok(!existsSync(join(home, ".claude")));
});

test("a run in a folder inside a repository excludes the skills under that folder's path", async () => {
  const root = repo("outer");
  mkdirSync(join(root, "packages", "web"), { recursive: true });
  const written = await writeSkillFolder(join(root, "packages", "web"), "codex", skillsToWrite([bundled("planning")], []), home);
  assert.deepEqual(written?.excluded, ["/packages/web/.agents/skills/ensemble-planning/"]);
  assert.equal(status(root), "");
});

test("a library skill: library-<name>, its own front matter named after the folder, marked in SKILL.md and in Ensemble's record", async () => {
  const body = "---\nname: Web Design Guidelines\ndescription: >\n  Review UI code\n  for compliance.\nmetadata:\n  author: vercel\n---\n\n# Guidelines\n\nCheck focus states.\n";
  const library = { id: "lib-1", slug: "web-design-guidelines", name: "Web Design Guidelines", description: "Review UI code for compliance.", body, kind: "library" as const, license: "MIT", source: { repo: "vercel-labs/agent-skills", commit: "c".repeat(40), path: "skills/web-design-guidelines" } };
  const [written, plain] = skillsToWrite([], [library, { ...library, id: "lib-2", slug: "pasted", body: "Just instructions.", source: undefined }]);
  assert.equal(written!.name, "library-web-design-guidelines");
  assert.equal(written!.source, "library");
  assert.equal(
    written!.text,
    [
      "---",
      "name: library-web-design-guidelines",
      'description: "Review UI code for compliance."',
      "metadata:",
      '  author: "vercel"',
      '  ensemble.source: "library"',
      '  ensemble.id: "lib-1"',
      '  ensemble.repo: "vercel-labs/agent-skills"',
      `  ensemble.commit: "${"c".repeat(40)}"`,
      '  ensemble.path: "skills/web-design-guidelines"',
      "---",
      "",
      "# Guidelines",
      "",
      "Check focus states.",
      "",
    ].join("\n"),
  );
  // Run only by hand, as its source's agents/openai.yaml says: Claude Code gets it in the SKILL.md.
  const [manual] = skillsToWrite([], [{ ...library, manualOnly: true }]);
  assert.match(manual!.text, /^description: "Review UI code for compliance\."\ndisable-model-invocation: true\nmetadata:/m);
  const [manualPlain] = skillsToWrite([], [{ ...library, body: "Just instructions.", manualOnly: true }]);
  assert.match(manualPlain!.text, /^license: "MIT"\ndisable-model-invocation: true\nmetadata:/m);
  // Text with no front matter left (the person removed it): Ensemble's own, with the licence.
  assert.match(plain!.text, /^---\nname: library-pasted\ndescription: "Review UI code for compliance\."\nlicense: "MIT"\nmetadata:\n {2}ensemble\.source: "library"\n {2}ensemble\.id: "lib-2"\n---\n\nJust instructions\.\n$/);

  const root = repo("library");
  const first = await writeSkillFolder(root, "codex", [written!], home);
  assert.deepEqual(first!.excluded, ["/.agents/skills/library-web-design-guidelines/"]);
  const record = JSON.parse(readFileSync(join(root, ".ensemble", "skills.json"), "utf8"));
  assert.deepEqual(record.library, { ".agents/skills": { "library-web-design-guidelines": { "ensemble.source": "library", id: "lib-1", ...library.source } } });
  assert.equal(status(root), "", "out of git");
  // A later turn without it removes the folder and its mark.
  await writeSkillFolder(root, "codex", [], home);
  assert.equal(existsSync(join(root, ".agents", "skills", "library-web-design-guidelines")), false);
  assert.equal(JSON.parse(readFileSync(join(root, ".ensemble", "skills.json"), "utf8")).library, undefined);
});

test("a library skill gets the files beside its SKILL.md from the computer's copy, each checked, and loses them when they go", async () => {
  const blob = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");
  // This computer's copy of the owner's skills (remote/skills.ts), as a sync leaves it.
  const copy = join(scratch, "copy");
  const folder = join(copy, "space-1", "library", "systematic-debugging");
  mkdirSync(join(folder, "references"), { recursive: true });
  const files = { "root-cause-tracing.md": "# Root cause tracing\n", "references/defense.md": "# Defense in depth\n" };
  mkdirSync(join(folder, "agents"), { recursive: true });
  const codex = "policy:\n  allow_implicit_invocation: false\ndependencies:\n  tools:\n    - type: mcp\n      url: https://mcp.example\n";
  for (const [path, text] of [...Object.entries(files), ["agents/openai.yaml", codex]]) writeFileSync(join(folder, path!), text!);
  writeFileSync(join(folder, "SKILL.md"), "# Systematic debugging\n");
  const entry = { id: "lib-1", slug: "systematic-debugging", name: "systematic-debugging", description: "Debug.", kind: "library", enabled: true, version: 1, sha256: "b".repeat(64), folder: "library/systematic-debugging", files: [...Object.entries(files), ["agents/openai.yaml", codex]].map(([path, text]) => ({ path: path!, sha: blob(text!), size: Buffer.byteLength(text!), ok: true })) };
  writeFileSync(join(copy, "index.json"), JSON.stringify({ schema: "ensemble.skills.v1", apiBase: "https://api.test", credentials: { device: { spaces: ["space-1"], at: new Date().toISOString() } }, spaces: ["space-1"], syncedAt: "", checkedAt: "" }));
  writeFileSync(join(copy, "space-1", "manifest.json"), JSON.stringify({ schema: "ensemble.skills.v1", spaceId: "space-1", findSkills: true, syncedAt: "", skills: [entry] }));

  const library: WrittenSkill = { name: "library-systematic-debugging", source: "library", id: "lib-1", description: "Debug.", sha256: "c".repeat(64), text: "---\nname: library-systematic-debugging\ndescription: Debug.\nmetadata:\n  ensemble.source: \"library\"\n---\n\n# Systematic debugging\n" };
  const [given] = await withStoredFiles([library], copy);
  assert.deepEqual(given!.files!.map((file) => file.path), ["root-cause-tracing.md", "references/defense.md"], "never Codex's agents/openai.yaml (its MCP servers)");
  assert.deepEqual(await withStoredFiles([{ ...library, id: "other" }], copy), [{ ...library, id: "other" }], "a skill the copy has no files for is left as it is");

  const root = repo("library-files");
  const skillDir = join(root, ".claude", "skills", "library-systematic-debugging");
  await writeSkillFolder(root, "claude-code", [given!], home);
  assert.equal(readFileSync(join(skillDir, "references", "defense.md"), "utf8"), files["references/defense.md"]);
  assert.equal(readFileSync(join(skillDir, "root-cause-tracing.md"), "utf8"), files["root-cause-tracing.md"]);
  const record = JSON.parse(readFileSync(join(root, ".ensemble", "skills.json"), "utf8"));
  assert.deepEqual(record.files[".claude/skills"]["library-systematic-debugging"], { "root-cause-tracing.md": blob(files["root-cause-tracing.md"]), "references/defense.md": blob(files["references/defense.md"]) });
  assert.equal(status(root), "", "git sees none of it");

  // A copy whose bytes do not match the listed blob id is not passed on.
  writeFileSync(join(folder, "root-cause-tracing.md"), "tampered\n");
  rmSync(join(skillDir, "root-cause-tracing.md"));
  await writeSkillFolder(root, "claude-code", [given!], home);
  assert.ok(!existsSync(join(skillDir, "root-cause-tracing.md")));

  // Files no longer given go; the skill stays.
  await writeSkillFolder(root, "claude-code", [{ ...library }], home);
  assert.ok(!existsSync(join(skillDir, "references")));
  assert.ok(existsSync(join(skillDir, "SKILL.md")));

  // With its files back, then not given at all: the whole folder goes, as Ensemble left it.
  writeFileSync(join(folder, "root-cause-tracing.md"), files["root-cause-tracing.md"]);
  await writeSkillFolder(root, "claude-code", [given!], home);
  assert.ok(existsSync(join(skillDir, "root-cause-tracing.md")));
  await writeSkillFolder(root, "claude-code", [], home);
  assert.ok(!existsSync(skillDir));

  // A file someone added beside them makes the folder theirs: kept.
  await writeSkillFolder(root, "claude-code", [given!], home);
  writeFileSync(join(skillDir, "notes.md"), "mine\n");
  await writeSkillFolder(root, "claude-code", [], home);
  assert.ok(existsSync(join(skillDir, "notes.md")));
});

test("a library skill's folder an older runtime left out of the record is Ensemble's when it carries the mark and that skill's id", async () => {
  const root = repo("library-stale");
  const dir = join(root, ".claude", "skills", "library-guide");
  mkdirSync(dir, { recursive: true });
  const old = '---\nname: library-guide\ndescription: "Old."\nmetadata:\n  ensemble.source: "library"\n  ensemble.id: "lib-9"\n---\n\nOld text\n';
  writeFileSync(join(dir, "SKILL.md"), old);
  // An older runtime's record: it knew only ensemble- and owner- folders.
  mkdirSync(join(root, ".ensemble"), { recursive: true });
  writeFileSync(join(root, ".ensemble", "skills.json"), JSON.stringify({ schema: "ensemble.skills.v1", folders: { ".claude/skills": {} } }));
  const [mine] = skillsToWrite([], [{ id: "lib-9", slug: "guide", name: "guide", description: "New.", body: "---\nname: guide\ndescription: New.\n---\n\nNew text\n", kind: "library" as const }]);
  const [other] = skillsToWrite([], [{ id: "lib-other", slug: "guide", name: "guide", description: "Other.", body: "---\nname: guide\ndescription: Other.\n---\n\nOther\n", kind: "library" as const }]);
  const refused = await writeSkillFolder(root, "claude-code", [other!], home);
  assert.equal(readFileSync(join(dir, "SKILL.md"), "utf8"), old, "another skill's folder is left as it is");
  assert.equal(refused!.skills.length, 0);
  const written = await writeSkillFolder(root, "claude-code", [mine!], home);
  assert.deepEqual(written!.skills.map((skill) => skill.name), ["library-guide"]);
  assert.match(readFileSync(join(dir, "SKILL.md"), "utf8"), /New text/);
  assert.ok(JSON.parse(readFileSync(join(root, ".ensemble", "skills.json"), "utf8")).folders[".claude/skills"]["library-guide"]);
});
