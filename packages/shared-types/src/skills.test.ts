import assert from "node:assert/strict";
import test from "node:test";
import {
  AgentRole,
  AgentRoleInput,
  AgentRolePatch,
  AgentRoleRecord,
  isSkillPath,
  ROLE_INSTRUCTIONS_MAX,
  ROLE_SKILLS_MAX,
  SKILL_FILES_MAX,
  SkillManifest,
  SkillProvenance,
  SkillSource,
  SkillUpstream,
  skillKind,
  TEAM_ROLES_MAX,
  TeamChoice,
} from "./skills.js";
import { CodeSettingsShape, RunProfile } from "./assistant.js";

const commit = "22f0b46f4a1c3d5e6f708192a3b4c5d6e7f80912";
const blob = "0123456789abcdef0123456789abcdef01234567";
const github = {
  kind: "github",
  repo: "obra/superpowers",
  ref: "main",
  commit,
  path: "skills/systematic-debugging",
  url: "https://github.com/obra/superpowers/tree/main/skills/systematic-debugging",
  files: [
    { path: "SKILL.md", size: 1200, sha: blob },
    { path: "scripts/find.sh", size: 300, sha: blob, exec: true },
  ],
  catalogId: "systematic-debugging",
};

test("library is the only provenance that is not learned, asked of a provenance or a row", () => {
  assert.deepEqual(
    SkillProvenance.options.map((provenance) => [provenance, skillKind(provenance), skillKind({ provenance })]),
    [["bootstrap", "learned", "learned"], ["provisional", "learned", "learned"], ["mined", "learned", "learned"], ["declared", "learned", "learned"], ["library", "library", "library"]],
  );
});

test("a GitHub source keeps its pinned commit, path and files", () => {
  const parsed = SkillSource.parse(github);
  assert.equal(parsed.kind, "github");
  assert.deepEqual(parsed, github);
  assert.ok(SkillSource.safeParse({ ...github, path: ".", treeSha: blob, manualOnly: true }).success);
});

test("a GitHub source refuses a bad repo, commit, path or file list", () => {
  for (const repo of ["obra", "obra/superpowers/extra", "-obra/x", "obra/", "obra/.", "obra/.."]) assert.equal(SkillSource.safeParse({ ...github, repo }).success, false, repo);
  for (const value of ["main", "22f0b46", commit.toUpperCase()]) assert.equal(SkillSource.safeParse({ ...github, commit: value }).success, false, value);
  for (const path of ["/skills/x", "skills/../x", "../x", "skills//x", "skills/x/", "skills\\x", ""]) assert.equal(SkillSource.safeParse({ ...github, path }).success, false, path);
  assert.equal(SkillSource.safeParse({ ...github, url: "javascript:alert(1)" }).success, false);
  assert.equal(SkillSource.safeParse({ ...github, files: [{ path: "../SKILL.md", size: 1, sha: blob }] }).success, false);
  assert.equal(SkillSource.safeParse({ ...github, files: [{ path: ".", size: 1, sha: blob }] }).success, false, "a file is never the folder itself");
  assert.ok(SkillSource.safeParse({ ...github, repo: "obra/.github", url: "https://github.com/obra/.github/tree/main/x" }).success, "a name may start with a dot");
  for (const url of ["https://evil.example/obra/superpowers", "https://github.com/obra/superpowers-fork", "https://github.com/other/superpowers"]) {
    assert.equal(SkillSource.safeParse({ ...github, url }).success, false, url);
  }
  assert.ok(SkillSource.safeParse({ ...github, url: "https://github.com/OBRA/superpowers" }).success, "the repository link, any case");
  assert.equal(SkillSource.safeParse({ ...github, files: [github.files[0], github.files[0]] }).success, false, "duplicate file");
  assert.equal(SkillSource.safeParse({ ...github, files: [{ path: "big.bin", size: 16 * 1024 * 1024 + 1, sha: blob }] }).success, false, "over 16 MiB");
  const many = Array.from({ length: SKILL_FILES_MAX + 1 }, (_, index) => ({ path: `f${index}.md`, size: 1, sha: blob }));
  assert.equal(SkillSource.safeParse({ ...github, files: many }).success, false, "too many files");
});

test("url and text sources", () => {
  assert.ok(SkillSource.safeParse({ kind: "url", url: "https://example.com/SKILL.md", sha256: "a".repeat(64) }).success);
  assert.equal(SkillSource.safeParse({ kind: "url", url: "https://example.com/SKILL.md", sha256: "abc" }).success, false);
  assert.deepEqual(SkillSource.parse({ kind: "text" }), { kind: "text" });
  assert.equal(SkillSource.safeParse({ kind: "zip" }).success, false);
});

test("skill paths stay inside their folder", () => {
  for (const path of [".", "SKILL.md", "references/a.md", ".agents/skills/research"]) assert.ok(isSkillPath(path), path);
  for (const path of ["", "/", "./x", "x/.", "a/../b", "C:\\x"]) assert.equal(isSkillPath(path), false, path);
});

test("upstream needs a commit and when it was checked", () => {
  assert.ok(SkillUpstream.safeParse({ commit, checkedAt: "2026-12-02T10:00:00.000Z" }).success);
  assert.equal(SkillUpstream.safeParse({ commit, checkedAt: "yesterday" }).success, false);
});

test("role input limits", () => {
  assert.deepEqual(AgentRoleInput.parse({ name: "  Reviewer  " }), { name: "Reviewer" });
  assert.equal(AgentRoleInput.safeParse({ name: " " }).success, false);
  assert.equal(AgentRoleInput.safeParse({ name: "x".repeat(81) }).success, false);
  assert.equal(AgentRoleInput.safeParse({ name: "R", summary: "x".repeat(201) }).success, false);
  assert.equal(AgentRoleInput.safeParse({ name: "R", instructions: "x".repeat(ROLE_INSTRUCTIONS_MAX + 1) }).success, false);
  assert.equal(AgentRoleInput.safeParse({ name: "R", skillIds: Array.from({ length: ROLE_SKILLS_MAX + 1 }, (_, i) => `s${i}`) }).success, false);
  assert.equal(AgentRoleInput.safeParse({ name: "R", mode: "never" }).success, false);
  assert.ok(AgentRoleInput.safeParse({ name: "R", agent: null, model: "openai::gpt-6", effort: "medium", mode: "always", canEdit: false }).success);
  assert.deepEqual(AgentRolePatch.parse({ mode: "always", leads: true }), { mode: "always", leads: true });
  assert.deepEqual(AgentRolePatch.parse({}), {});
});

test("a role as the API returns it", () => {
  const role = {
    id: "r1", slug: "reviewer", name: "Reviewer", summary: "Reviews changes and reports findings", instructions: "", skillIds: ["s1"],
    agent: null, model: null, effort: null, mode: "prefer", canEdit: false, leads: false, templateId: "reviewer", position: 0,
    createdAt: "2026-12-02T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z",
  };
  assert.deepEqual(AgentRole.parse(role), role);
  assert.equal(AgentRole.safeParse({ ...role, mode: "sometimes" }).success, false);
  const record = { ...role, skills: [{ id: "s1", name: "Code review", kind: "library", enabled: true }] };
  assert.deepEqual(AgentRoleRecord.parse(record), record);
  assert.equal(AgentRoleRecord.safeParse({ ...record, skills: [{ id: "s1", name: "Code review", kind: "bundled", enabled: true }] }).success, false);
});

test("a team names at most twelve roles", () => {
  assert.ok(TeamChoice.safeParse({ on: true, roleIds: ["a", "b"] }).success);
  assert.ok(TeamChoice.safeParse({ on: false, roleIds: [] }).success);
  assert.equal(TeamChoice.safeParse({ on: true, roleIds: Array.from({ length: TEAM_ROLES_MAX + 1 }, (_, i) => `r${i}`) }).success, false);
});

test("a Code project and a run profile can keep a team", () => {
  const id = "0b8a9c1e-2f3d-4a5b-8c6d-7e8f9a0b1c2d";
  const team = { on: true, roleIds: ["r1", "r2"] };
  assert.deepEqual(CodeSettingsShape.parse({ projects: [{ id, team }] }).projects[0], { id, folder: null, deviceId: null, team });
  assert.equal(CodeSettingsShape.parse({ projects: [{ id }] }).projects[0]!.team, undefined);
  assert.equal(CodeSettingsShape.safeParse({ projects: [{ id, team: { on: "yes", roleIds: [] } }] }).success, false);
  assert.deepEqual(RunProfile.parse({ id: "p1", name: "Team", team }).team, team);
  assert.equal(RunProfile.parse({ id: "p1", name: "Solo" }).team, undefined);
});

test("a manifest lists each space's skills", () => {
  const manifest = {
    etag: "\"abc\"",
    spaces: [{
      spaceId: "space-1",
      name: "Fieldnote",
      findSkills: false,
      default: true,
      skills: [
        { id: "s1", slug: "digest", name: "Digest", description: "", kind: "learned", enabled: true, version: 2, sha256: "b".repeat(64) },
        { id: "s2", slug: "systematic-debugging", name: "Systematic debugging", description: "Find the root cause.", kind: "library", enabled: false, version: 1, sha256: "c".repeat(64), size: 1200, manualOnly: true, source: github, license: "MIT" },
      ],
    }],
  };
  assert.deepEqual(SkillManifest.parse(manifest), manifest);
  assert.equal(SkillManifest.safeParse({ ...manifest, spaces: [{ spaceId: "x", skills: [{ ...manifest.spaces[0]!.skills[0], kind: "bundled" }] }] }).success, false);
});
