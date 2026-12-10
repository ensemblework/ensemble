/**
 * The skill folders older releases wrote into run folders (docs/04 §9.4) go, and nothing else: fixtures shaped like the
 * leftovers found on people's computers (`.claude/skills` and `.github/skills` sets with an `.ensemble/skills.json`
 * record and `.git/info/exclude` lines), with folders the person changed, committed, made themselves or reached by a link.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";

process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ensemble-leftovers-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
const home = join(scratch, "home");
mkdirSync(home, { recursive: true });

const { knownRunFolders, pruneKnownLeftovers, pruneSkillLeftovers } = await import("./skill-leftovers.js");

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", ...args], { cwd, encoding: "utf8" });

/** A SKILL.md as the old writer made it: Ensemble's front matter with its mark. */
const skillMd = (name: string, source = "bundled") => `---\nname: ${name}\ndescription: "Use when ${name}."\nmetadata:\n  ensemble.source: "${source}"\n---\n\nThe ${name} skill.\n`;

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Writes skills the way an older release did, with its record; returns what the record says. */
function leftovers(root: string, sets: Record<string, string[]>, extra: { files?: Record<string, Record<string, Record<string, string>>> } = {}) {
  const folders: Record<string, Record<string, string>> = {};
  for (const [rel, names] of Object.entries(sets)) {
    for (const name of names) {
      const text = skillMd(name, name.startsWith("library-") ? "library" : name.startsWith("owner-") ? "owner" : "bundled");
      write(join(root, rel, name, "SKILL.md"), text);
      (folders[rel] ??= {})[name] = sha(text);
    }
  }
  write(join(root, ".ensemble", "skills.json"), `${JSON.stringify({ schema: "ensemble.skills.v1", folders, ...(extra.files ? { files: extra.files } : {}) }, null, 2)}\n`);
  return folders;
}

function excludeLines(top: string, prefix: string, sets: Record<string, string[]>) {
  const path = join(top, ".git", "info", "exclude");
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const at = prefix ? `/${prefix}/` : "/";
  const blocks = Object.entries(sets).map(([rel, names]) => `# Ensemble's skills for the agent (Code tab)\n${names.map((name) => `${at}${rel}/${name}/`).join("\n")}\n`);
  writeFileSync(path, `${before}${blocks.join("")}# Ensemble's record of the skills it wrote (Code tab)\n${at}.ensemble/skills.json\n`);
}

test("a repository's leftover sets go while they are as Ensemble left them; changed, committed, unrecorded and extra files stay", async () => {
  const root = join(scratch, "codes");
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q");
  writeFileSync(join(root, ".git", "info", "exclude"), "# git ls-files --others --exclude-from=.git/info/exclude\n*.log\n");
  const claude = ["ensemble-clarify-intent", "ensemble-debugging", "ensemble-planning", "owner-house-style", "library-review"];
  const copilot = ["ensemble-planning", "ensemble-writing", "ensemble-web-research"];
  // A library skill's file beside its SKILL.md, recorded with its git blob id.
  write(join(root, ".claude/skills/library-review/references/checklist.md"), "- Read the diff.\n");
  const blob = execFileSync("git", ["hash-object", join(root, ".claude/skills/library-review/references/checklist.md")], { encoding: "utf8" }).trim();
  const record = leftovers(root, { ".claude/skills": claude, ".github/skills": copilot }, { files: { ".claude/skills": { "library-review": { "references/checklist.md": blob } } } });
  excludeLines(root, "", { ".claude/skills": claude, ".github/skills": copilot });
  // The person's own skill beside Ensemble's, one they changed, one with a file of theirs added, one they committed.
  write(join(root, ".claude/skills/my-own/SKILL.md"), "mine");
  writeFileSync(join(root, ".claude/skills/ensemble-debugging/SKILL.md"), `${skillMd("ensemble-debugging")}My note.\n`);
  write(join(root, ".claude/skills/owner-house-style/notes.md"), "mine too");
  git(root, "add", "-f", ".github/skills/ensemble-writing/SKILL.md");
  git(root, "commit", "-q", "-m", "keep it");

  const report = await pruneSkillLeftovers(root, { home });
  assert.ok(report);
  assert.deepEqual(report.removed.sort(), [".claude/skills/ensemble-clarify-intent", ".claude/skills/ensemble-planning", ".claude/skills/library-review", ".github/skills/ensemble-planning", ".github/skills/ensemble-web-research"]);
  assert.deepEqual(report.kept.sort(), [".claude/skills/ensemble-debugging", ".claude/skills/owner-house-style", ".github/skills/ensemble-writing"]);
  assert.equal(report.record, "kept");
  for (const gone of report.removed) assert.ok(!existsSync(join(root, gone)), gone);
  for (const stays of [...report.kept, ".claude/skills/my-own/SKILL.md", ".claude/skills/owner-house-style/notes.md"]) assert.ok(existsSync(join(root, stays)), stays);
  // The record lists what stayed; the exclude file keeps their lines and the person's own, and loses the rest.
  const left = JSON.parse(readFileSync(join(root, ".ensemble/skills.json"), "utf8"));
  assert.deepEqual(left.folders, { ".claude/skills": { "ensemble-debugging": record[".claude/skills"]!["ensemble-debugging"], "owner-house-style": record[".claude/skills"]!["owner-house-style"] }, ".github/skills": { "ensemble-writing": record[".github/skills"]!["ensemble-writing"] } });
  assert.equal(left.files, undefined, "the removed skill's files go from the record with it");
  const exclude = readFileSync(join(root, ".git", "info", "exclude"), "utf8");
  assert.match(exclude, /^\*\.log$/m);
  assert.match(exclude, /^\/\.claude\/skills\/ensemble-debugging\/$/m);
  assert.match(exclude, /^\/\.ensemble\/skills\.json$/m);
  assert.doesNotMatch(exclude, /ensemble-planning|ensemble-clarify-intent|library-review|ensemble-web-research/);
  // Again: nothing more goes.
  assert.deepEqual((await pruneSkillLeftovers(root, { home }))!.removed, []);
});

test("a run folder whose leftovers are all as left loses them, the record, the folders Ensemble made and its exclude lines", async () => {
  const top = join(scratch, "project");
  mkdirSync(top, { recursive: true });
  git(top, "init", "-q");
  writeFileSync(join(top, ".git", "info", "exclude"), "*.tmp\n");
  // A run folder inside the repository: its lines carry the folder's path.
  const root = join(top, "packages", "web");
  const names = ["ensemble-planning", "ensemble-debugging", "owner-release-notes"];
  leftovers(root, { ".github/skills": names });
  excludeLines(top, "packages/web", { ".github/skills": names });
  write(join(root, "src", "app.ts"), "app");
  const report = await pruneSkillLeftovers(root, { home });
  assert.deepEqual([report!.removed.length, report!.kept, report!.record], [3, [], "removed"]);
  assert.ok(!existsSync(join(root, ".ensemble")) && !existsSync(join(root, ".github")), "the record and the folders made for the skills");
  assert.ok(existsSync(join(root, "src", "app.ts")));
  assert.equal(readFileSync(join(top, ".git", "info", "exclude"), "utf8"), "*.tmp\n");
  // A folder that is not a repository, the old 7-skill set: the same.
  const runs = join(scratch, "ensemble-workspace", "runs", "uh-giving");
  leftovers(runs, { ".github/skills": ["ensemble-planning", "ensemble-writing"] });
  assert.equal((await pruneSkillLeftovers(runs, { home }))!.record, "removed");
  assert.ok(!existsSync(join(runs, ".github")));
  assert.equal(await pruneSkillLeftovers(runs, { home }), null, "no record, nothing to do");
});

test("a record git tracks is the repository's: it, its folders and the exclude file stay as they are", async () => {
  const root = join(scratch, "committed");
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q");
  const set = { ".claude/skills": ["ensemble-planning", "ensemble-debugging"] };
  leftovers(root, set);
  excludeLines(root, "", set);
  // One folder the record lists is gone; the record itself is committed.
  rmSync(join(root, ".claude/skills/ensemble-debugging"), { recursive: true });
  git(root, "add", "-f", ".ensemble/skills.json");
  git(root, "commit", "-q", "-m", "a record");
  const exclude = readFileSync(join(root, ".git/info/exclude"), "utf8");
  assert.equal(await pruneSkillLeftovers(root, { home }), null);
  assert.ok(existsSync(join(root, ".claude/skills/ensemble-planning/SKILL.md")));
  assert.equal(git(root, "status", "--porcelain", "--", ".ensemble"), "", "the committed record is untouched");
  assert.equal(readFileSync(join(root, ".git/info/exclude"), "utf8"), exclude);
});

test("under a .git that cannot be followed (a worktree whose repository moved), git cannot tell: nothing is touched", async () => {
  const root = join(scratch, "broken-worktree");
  const set = { ".claude/skills": ["ensemble-planning"] };
  leftovers(root, set);
  writeFileSync(join(root, ".git"), "gitdir: /nonexistent/repo/.git/worktrees/broken\n");
  assert.equal(await pruneSkillLeftovers(root, { home }), null);
  assert.ok(existsSync(join(root, ".claude/skills/ensemble-planning/SKILL.md")) && existsSync(join(root, ".ensemble/skills.json")));
});

test("never through a link, never the home folder, never a folder the record should not name, never a record Ensemble did not write", async () => {
  const outside = join(scratch, "agent-home");
  const linked = join(scratch, "linked");
  mkdirSync(linked, { recursive: true });
  const set = { ".claude/skills": ["ensemble-planning"] };
  leftovers(outside, set);
  // `.claude` in the run folder is a link to another folder holding a set as Ensemble left it.
  symlinkSync(join(outside, ".claude"), join(linked, ".claude"));
  write(join(linked, ".ensemble", "skills.json"), readFileSync(join(outside, ".ensemble", "skills.json"), "utf8"));
  const report = await pruneSkillLeftovers(linked, { home });
  assert.deepEqual([report!.removed, report!.kept], [[], [".claude/skills/ensemble-planning"]]);
  assert.ok(existsSync(join(outside, ".claude/skills/ensemble-planning/SKILL.md")));

  leftovers(home, set);
  assert.equal(await pruneSkillLeftovers(home, { home }), null, "the home folder's skills are the agents' own");
  assert.ok(existsSync(join(home, ".claude/skills/ensemble-planning")));
  // A home folder reached through a link is still the home folder.
  symlinkSync(home, join(scratch, "home-link"));
  assert.equal(await pruneSkillLeftovers(home, { home: join(scratch, "home-link") }), null);
  assert.equal(await pruneSkillLeftovers(join(scratch, "home-link"), { home }), null);

  const odd = join(scratch, "odd");
  leftovers(odd, { src: ["ensemble-planning"] });
  assert.deepEqual((await pruneSkillLeftovers(odd, { home }))!.removed, []);
  assert.ok(existsSync(join(odd, "src/ensemble-planning/SKILL.md")));

  const foreign = join(scratch, "foreign");
  write(join(foreign, ".claude/skills/ensemble-planning/SKILL.md"), skillMd("ensemble-planning"));
  write(join(foreign, ".ensemble/skills.json"), JSON.stringify({ schema: "something.else", folders: { ".claude/skills": { "ensemble-planning": sha(skillMd("ensemble-planning")) } } }));
  assert.equal(await pruneSkillLeftovers(foreign, { home }), null);
  assert.ok(existsSync(join(foreign, ".claude/skills/ensemble-planning/SKILL.md")));
});

test("as the runtime starts, every folder its runs used that holds a record is cleaned up once", async () => {
  const one = join(scratch, "start-one");
  const two = join(scratch, "start-two");
  leftovers(one, { ".agents/skills": ["ensemble-planning"] });
  mkdirSync(two, { recursive: true });
  const db = { workspaceJob: { findMany: async () => [{ repoPath: one }, { repoPath: two }, { repoPath: one }, { repoPath: join(scratch, "gone") }] } } as never;
  assert.deepEqual(await knownRunFolders(db), [one, two, join(scratch, "gone")]);
  const reports = await pruneKnownLeftovers(db, { home });
  assert.deepEqual(reports.map((row) => [row.folder, row.removed]), [[one, [".agents/skills/ensemble-planning"]]]);
  assert.ok(!existsSync(join(one, ".agents")));
});
