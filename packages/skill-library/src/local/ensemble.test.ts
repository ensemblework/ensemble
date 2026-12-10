import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { readSharedSkills, sharedSkillsDir, SHARED_SKILLS_SCHEMA } from "./ensemble.js";

const scratch = mkdtempSync(join(tmpdir(), "ensemble-shared-skills-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const file = (path: string, text = "") => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
const manifest = (skills: unknown[] = [], schema = SHARED_SKILLS_SCHEMA) => JSON.stringify({ schema, release: "1.2.3", skills });

test("an install finds its own share/skills from where its code runs: an archive, the npm package, a sidecar", () => {
  const archive = join(scratch, "ensemble");
  file(join(archive, "lib", "ensemble.mjs"));
  file(join(archive, "share", "skills", "manifest.json"), manifest());
  file(join(archive, "sidecar", "app", "src", "workspace", "engines", "skill-folders.ts"));
  file(join(archive, "sidecar", "share", "skills", "manifest.json"), manifest());
  assert.equal(sharedSkillsDir(pathToFileURL(join(archive, "lib", "ensemble.mjs"))), join(archive, "share", "skills"));
  assert.equal(sharedSkillsDir(join(archive, "lib", "ensemble.mjs")), join(archive, "share", "skills"), "a path works as well as a file URL");
  assert.equal(sharedSkillsDir(pathToFileURL(join(archive, "sidecar", "app", "src", "workspace", "engines", "skill-folders.ts")).href), join(archive, "sidecar", "share", "skills"), "the sidecar's own copy first");

  const npm = join(scratch, "node_modules", "ensemblework");
  file(join(npm, "dist", "ensemble.mjs"));
  file(join(npm, "share", "skills", "manifest.json"), manifest());
  assert.equal(sharedSkillsDir(pathToFileURL(join(npm, "dist", "ensemble.mjs"))), join(npm, "share", "skills"));

  // A folder of the same name that is not Ensemble's skills is passed over.
  const other = join(scratch, "other");
  file(join(other, "a", "b", "code.mjs"));
  file(join(other, "a", "share", "skills", "manifest.json"), manifest([], "something-else"));
  file(join(other, "share", "skills", "manifest.json"), manifest());
  assert.equal(sharedSkillsDir(pathToFileURL(join(other, "a", "b", "code.mjs"))), join(other, "share", "skills"));
});

test("the manifest is read as written, with nothing that leaves a skill's folder", async () => {
  const dir = join(scratch, "read", "share", "skills");
  file(
    join(dir, "manifest.json"),
    manifest([
      { name: "ensemble", description: "Read the workspace.", audience: ["agent"], keywords: ["brief"], sha256: "a".repeat(64), files: [{ path: "SKILL.md", size: 10, sha256: "b".repeat(64) }, { path: "references/tasks.md", size: 5, sha256: "c".repeat(64) }, { path: "../x.md", size: 1, sha256: "d".repeat(64) }] },
      { name: "../escape", description: "x", audience: ["agent"], keywords: [], sha256: "e".repeat(64), files: [{ path: "SKILL.md", size: 1, sha256: "f".repeat(64) }] },
      { name: "no-skill-md", description: "x", audience: ["agent"], keywords: [], sha256: "e".repeat(64), files: [] },
    ]),
  );
  const read = await readSharedSkills(dir);
  assert.equal(read?.release, "1.2.3");
  assert.deepEqual(read?.skills.map((skill) => [skill.name, skill.files.map((row) => row.path)]), [["ensemble", ["SKILL.md", "references/tasks.md"]]]);
  assert.equal(await readSharedSkills(join(scratch, "missing")), null);
});
