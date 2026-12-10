import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { ensembleCard } from "../find.js";
import { readSharedSkills, sharedSkillCards, sharedSkillsDir, SHARED_SKILLS_SCHEMA } from "./ensemble.js";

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

  const checkout = join(scratch, "repo", "apps", "cli");
  file(join(checkout, "src", "skills", "local.ts"));
  assert.equal(sharedSkillsDir(pathToFileURL(join(checkout, "src", "skills", "local.ts"))), null, "a checkout before the CLI is built has none");
  file(join(checkout, "share", "skills", "manifest.json"), manifest());
  assert.equal(sharedSkillsDir(pathToFileURL(join(checkout, "src", "skills", "local.ts"))), join(checkout, "share", "skills"), "and its build's once built");
  // The API run from the same checkout reads the CLI build's folder; another app's code reads none.
  file(join(scratch, "repo", "apps", "hub-api", "src", "workspace", "run-skills.ts"));
  assert.equal(sharedSkillsDir(pathToFileURL(join(scratch, "repo", "apps", "hub-api", "src", "workspace", "run-skills.ts"))), join(checkout, "share", "skills"));
  file(join(scratch, "repo", "apps", "hub-web", "src", "page.ts"));
  assert.equal(sharedSkillsDir(pathToFileURL(join(scratch, "repo", "apps", "hub-web", "src", "page.ts"))), null);
});

test("only the install's own folder: never another install's above it, and a broken one is still the answer", async () => {
  // An install without share/skills (an older release) inside a folder that has another one's.
  const outer = join(scratch, "outer");
  file(join(outer, "share", "skills", "manifest.json"), manifest());
  file(join(outer, "ensemble", "lib", "ensemble.mjs"));
  file(join(outer, "ensemble", "sidecar", "app", "src", "main.ts"));
  assert.equal(sharedSkillsDir(pathToFileURL(join(outer, "ensemble", "lib", "ensemble.mjs"))), null);
  assert.equal(sharedSkillsDir(pathToFileURL(join(outer, "ensemble", "sidecar", "app", "src", "main.ts"))), null);
  // Code in no known layout finds nothing, whatever lies above it.
  file(join(outer, "tools", "code.mjs"));
  assert.equal(sharedSkillsDir(pathToFileURL(join(outer, "tools", "code.mjs"))), null);
  // The install's own folder with a manifest that cannot be read: that folder, which reads as no skills.
  const broken = join(outer, "broken");
  file(join(broken, "lib", "ensemble.mjs"));
  file(join(broken, "share", "skills", "manifest.json"), manifest([], "something-else"));
  assert.equal(sharedSkillsDir(pathToFileURL(join(broken, "lib", "ensemble.mjs"))), join(broken, "share", "skills"));
  assert.equal(await readSharedSkills(join(broken, "share", "skills")), null);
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

test("the skills agents read become find-skill cards from their files, the same fields as the compiled module gives", async () => {
  const dir = join(scratch, "cards", "share", "skills");
  const body = "# Block diagrams\n\nDraw only what the facts name.";
  file(join(dir, "block-diagrams", "SKILL.md"), `---\nname: block-diagrams\ndescription: Draw diagrams.\nlicense: MIT\nmetadata:\n  audience: assistant, agent\n---\n\n${body}\n`);
  file(join(dir, "planning", "SKILL.md"), "---\nname: planning\n---\n\nPlan.\n");
  file(
    join(dir, "manifest.json"),
    manifest([
      { name: "block-diagrams", description: "Draw diagrams.", audience: ["assistant", "agent"], keywords: ["diagram"], sha256: "a".repeat(64), files: [{ path: "SKILL.md", size: 1, sha256: "b".repeat(64) }, { path: "references/dsl.md", size: 1, sha256: "c".repeat(64) }] },
      { name: "planning", description: "Use when planning.", audience: ["node"], keywords: ["plan"], sha256: "d".repeat(64), files: [{ path: "SKILL.md", size: 1, sha256: "e".repeat(64) }] },
    ]),
  );
  const cards = await sharedSkillCards((await readSharedSkills(dir))!);
  assert.deepEqual(cards, [{ ...ensembleCard({ name: "block-diagrams", description: "Draw diagrams.", keywords: ["diagram"], body, references: ["references/dsl.md"] }), folder: join(dir, "block-diagrams") }]);
  assert.deepEqual(
    { id: cards[0]!.id, kind: cards[0]!.kind, body: cards[0]!.body, indexed: cards[0]!.indexed, size: cards[0]!.size, resources: cards[0]!.resources },
    { id: "ensemble:block-diagrams", kind: "ensemble", body: undefined, indexed: { headings: "Block diagrams", start: body }, size: body.length, resources: ["references/dsl.md"] },
    "what the index reads of the body without front matter, as the hosted find reads it from the module; the text itself is read on load",
  );
  assert.deepEqual(await sharedSkillCards((await readSharedSkills(dir))!, "node").then((rows) => rows.map((row) => row.name)), ["planning"]);
});
