import assert from "node:assert/strict";
import test from "node:test";
import { isVersionPin, parseSkillInput, shellWords, type SkillInput } from "./input.js";

const ok = (text: string): SkillInput => {
  const result = parseSkillInput(text);
  assert.ok(result.ok, `${text}: ${result.ok ? "" : result.message}`);
  return result.input;
};
const error = (text: string) => {
  const result = parseSkillInput(text);
  assert.equal(result.ok, false, text);
  return result.ok ? null : result.error;
};

test("owner/repo, with a skill, a version pin, a folder or a #ref", () => {
  assert.deepEqual(ok("obra/superpowers"), { kind: "github", repo: "obra/superpowers", skills: [] });
  assert.deepEqual(ok("obra/superpowers@systematic-debugging"), { kind: "github", repo: "obra/superpowers", skills: ["systematic-debugging"] });
  assert.deepEqual(ok("vercel-labs/skills@v1.10.0"), { kind: "github", repo: "vercel-labs/skills", ref: "v1.10.0", skills: [] });
  const sha = "22f0b463e7a5e579904dd6211a520321035526f7";
  assert.deepEqual(ok(`obra/superpowers@${sha}`), { kind: "github", repo: "obra/superpowers", ref: sha, skills: [] });
  assert.deepEqual(ok("mattpocock/skills/skills/engineering/tdd"), { kind: "github", repo: "mattpocock/skills", path: "skills/engineering/tdd", skills: [] });
  assert.deepEqual(ok("obra/superpowers/skills@brainstorming"), { kind: "github", repo: "obra/superpowers", path: "skills", skills: ["brainstorming"] });
  assert.deepEqual(ok("obra/superpowers#dev"), { kind: "github", repo: "obra/superpowers", ref: "dev", skills: [] });
  assert.deepEqual(ok("obra/superpowers#dev@writing-plans"), { kind: "github", repo: "obra/superpowers", ref: "dev", skills: ["writing-plans"] });
  assert.deepEqual(ok("github:obra/superpowers@brainstorming"), { kind: "github", repo: "obra/superpowers", skills: ["brainstorming"] });
  assert.deepEqual(ok("  `blader/humanizer`  "), { kind: "github", repo: "blader/humanizer", skills: [] }, "quotes and spaces around it");
  assert.deepEqual(ok("acme/skills/docs/guide.md"), { kind: "github", repo: "acme/skills", path: "docs", file: "guide.md", skills: [] });
});

test("a version pin is a tag or a full commit, not a skill name", () => {
  for (const pin of ["v1.2.3", "1.2", "v2.0.0-beta.1", "a".repeat(40)]) assert.ok(isVersionPin(pin), pin);
  for (const name of ["v2", "frontend-design", "abc1234", "1"]) assert.equal(isVersionPin(name), false, name);
});

test("GitHub links: repository, tree, blob, commit, .git, raw", () => {
  assert.deepEqual(ok("https://github.com/obra/superpowers"), { kind: "github", repo: "obra/superpowers", skills: [] });
  assert.deepEqual(ok("https://github.com/obra/superpowers.git"), { kind: "github", repo: "obra/superpowers", skills: [] });
  assert.deepEqual(ok("github.com/obra/superpowers/"), { kind: "github", repo: "obra/superpowers", skills: [] });
  assert.deepEqual(ok("https://github.com/obra/superpowers/tree/main/skills/brainstorming"), {
    kind: "github",
    repo: "obra/superpowers",
    ref: "main",
    refPath: ["main", "skills", "brainstorming"],
    path: "skills/brainstorming",
    skills: [],
  });
  assert.deepEqual(ok("https://github.com/obra/superpowers/tree/main"), { kind: "github", repo: "obra/superpowers", ref: "main", skills: [] });
  assert.deepEqual(ok("https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md"), {
    kind: "github",
    repo: "obra/superpowers",
    ref: "main",
    refPath: ["main", "skills", "brainstorming"],
    path: "skills/brainstorming",
    file: "SKILL.md",
    skills: [],
  });
  assert.deepEqual(ok("https://github.com/blader/humanizer/blob/main/SKILL.md?plain=1#L3"), { kind: "github", repo: "blader/humanizer", ref: "main", file: "SKILL.md", skills: [] });
  assert.deepEqual(ok("https://github.com/obra/superpowers/commit/22f0b46"), { kind: "github", repo: "obra/superpowers", ref: "22f0b46", skills: [] });
  assert.deepEqual(ok("https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md"), {
    kind: "github",
    repo: "obra/superpowers",
    ref: "main",
    refPath: ["main", "skills", "brainstorming"],
    path: "skills/brainstorming",
    file: "SKILL.md",
    skills: [],
  });
  assert.deepEqual(ok("https://raw.githubusercontent.com/blader/humanizer/refs/heads/main/SKILL.md"), { kind: "github", repo: "blader/humanizer", ref: "main", file: "SKILL.md", skills: [] });
  assert.deepEqual(ok("git@github.com:obra/superpowers.git"), { kind: "github", repo: "obra/superpowers", skills: [] });
  assert.equal(error("obra/superpowers/skills/../../etc"), "not_understood", "a folder that climbs out");
});

test("skills.sh links point at GitHub; a site's own skills are read from the site", () => {
  assert.deepEqual(ok("https://skills.sh/obra/superpowers/systematic-debugging"), { kind: "github", repo: "obra/superpowers", skills: ["systematic-debugging"] });
  assert.deepEqual(ok("https://www.skills.sh/vercel-labs/agent-skills"), { kind: "github", repo: "vercel-labs/agent-skills", skills: [] });
  assert.deepEqual(ok("skills.sh/anthropics/skills/frontend-design"), { kind: "github", repo: "anthropics/skills", skills: ["frontend-design"] });
  assert.deepEqual(ok("https://skills.sh/uizze.sh/ui-taste"), { kind: "url", url: "https://uizze.sh", skills: ["ui-taste"] });
  assert.equal(error("https://skills.sh/p/frontend-pack"), "skills_sh_pack");
});

test("npx, bunx, pnpm dlx and add-skill commands, with -s and --skill", () => {
  assert.deepEqual(ok("npx skills add obra/superpowers"), { kind: "github", repo: "obra/superpowers", skills: [] });
  assert.deepEqual(ok("npx skills add obra/superpowers -s brainstorming -s writing-plans -g -y"), { kind: "github", repo: "obra/superpowers", skills: ["brainstorming", "writing-plans"] });
  assert.deepEqual(ok("npx skills@latest add vercel-labs/agent-skills --skill web-design-guidelines vercel-react-best-practices -a claude-code"), {
    kind: "github",
    repo: "vercel-labs/agent-skills",
    skills: ["web-design-guidelines", "vercel-react-best-practices"],
  });
  assert.deepEqual(ok("npx -y skills add https://github.com/anthropics/skills --skill=frontend-design"), { kind: "github", repo: "anthropics/skills", skills: ["frontend-design"] });
  assert.deepEqual(ok("bunx skills add mattpocock/skills -s '*'"), { kind: "github", repo: "mattpocock/skills", skills: [] }, "* is every skill");
  assert.deepEqual(ok("pnpm dlx skills add blader/humanizer"), { kind: "github", repo: "blader/humanizer", skills: [] });
  assert.deepEqual(ok("npx add-skill trailofbits/skills -s differential-review"), { kind: "github", repo: "trailofbits/skills", skills: ["differential-review"] });
  assert.deepEqual(ok("npx skills add obra/superpowers@brainstorming -a codex -a claude-code"), { kind: "github", repo: "obra/superpowers", skills: ["brainstorming"] });
  assert.deepEqual(ok("npx skills use obra/superpowers@brainstorming"), { kind: "github", repo: "obra/superpowers", skills: ["brainstorming"] });
  assert.equal(error("npx skills list"), "not_understood");
  assert.equal(error("npm install left-pad"), "not_understood");
});

test("shell words keep quoted text together", () => {
  assert.deepEqual(shellWords(`npx skills add "a b/c" -s 'x y' z\\ w`), ["npx", "skills", "add", "a b/c", "-s", "x y", "z w"]);
});

test("other addresses are read as a SKILL.md or a site's skill list", () => {
  assert.deepEqual(ok("https://example.com/skills/release-notes/SKILL.md"), { kind: "url", url: "https://example.com/skills/release-notes/SKILL.md", skills: [] });
  assert.deepEqual(ok("https://uizze.sh"), { kind: "url", url: "https://uizze.sh/", skills: [] });
});

test("what cannot be read says why", () => {
  assert.equal(error(""), "empty");
  assert.equal(error("   "), "empty");
  assert.equal(error("write better release notes"), "not_understood");
  assert.equal(error("./skills/mine"), "local_path");
  assert.equal(error("~/skills"), "local_path");
  assert.equal(error("C:\\skills"), "local_path");
  assert.equal(error("https://gitlab.com/acme/skills"), "unsupported_host");
  assert.equal(error("gitlab:acme/skills"), "unsupported_host");
  assert.equal(error("git@gitlab.com:acme/skills.git"), "unsupported_host");
  assert.equal(error("https://github.com/acme/app/blob/main/AGENTS.md"), "project_guidance");
  assert.equal(error("https://example.com/CLAUDE.md"), "project_guidance");
  assert.equal(error("ftp://example.com/SKILL.md"), "not_understood");
  assert.equal(error("obra/./x"), "not_understood");
  assert.equal(error("-bad/repo"), "not_understood");
  const result = parseSkillInput("");
  assert.equal(result.ok ? "" : result.message, "Paste a GitHub or skills.sh link, or an npx skills command.");
});

test("a malformed escape in a link is a refusal, never an exception", () => {
  assert.doesNotThrow(() => parseSkillInput("https://skills.sh/obra/superpowers/%E0%A4%A"));
  const result = parseSkillInput("https://skills.sh/obra/superpowers/%E0%A4%A");
  assert.equal(result.ok ? "" : result.error, "not_understood");
  assert.equal(parseSkillInput("a".repeat(5_000)).ok, false, "longer than anything pasted");
});
