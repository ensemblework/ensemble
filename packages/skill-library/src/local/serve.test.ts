import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { readFrontMatter } from "../skill-md.js";
import { SERVED_FILES_MAX, servedLocalSkills, servedMimeType, servedSkillMd } from "./serve.js";
import { STORE_SCHEMA, type LocalSpace } from "./store.js";

const scratch = mkdtempSync(join(tmpdir(), "ensemble-served-skills-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("a learned text without front matter gets Ensemble's name and description on top", () => {
  const text = servedSkillMd("## When to use\n\nOn Fridays.\n", "weekly-digest", "The Friday summary: \"quoted\".", { kind: "learned" })!;
  const read = readFrontMatter(text)!;
  assert.deepEqual(read.map, { name: "weekly-digest", description: "The Friday summary: \"quoted\".", metadata: { "ensemble-kind": "learned" } });
  assert.match(text, /\n---\n\n## When to use\n\nOn Fridays\.\n$/);
});

test("a skill's own front matter is kept as an agent's folder keeps it: named after the folder, nothing that runs something", () => {
  const text = servedSkillMd("---\nname: PDF forms\ndescription: Fill PDF forms\nallowed-tools: Bash\nhooks: run.sh\nlicense: MIT\n---\n\nUse the script.\n", "pdf-forms", "ignored", { kind: "library" })!;
  assert.deepEqual(readFrontMatter(text)!.map, { name: "pdf-forms", description: "Fill PDF forms", license: "MIT", metadata: { "ensemble-kind": "library" } });
});

test("manual-only, from Ensemble or from the text, becomes disable-model-invocation; no description at all is no skill", () => {
  assert.equal(readFrontMatter(servedSkillMd("Text.", "a", "A.", { kind: "learned", manualOnly: true })!)!.map["disable-model-invocation"], true);
  assert.equal(readFrontMatter(servedSkillMd("---\nname: b\ndescription: B.\ndisable-model-invocation: true\n---\nText.", "b", "B.", { kind: "learned" })!)!.map["disable-model-invocation"], true);
  assert.equal(servedSkillMd("Text.", "c", "  ", { kind: "learned" }), null);
});

test("servedMimeType: markdown, scripts, pictures; anything else as bytes", () => {
  assert.equal(servedMimeType("SKILL.md"), "text/markdown");
  assert.equal(servedMimeType("scripts/run.PY"), "text/x-python");
  assert.equal(servedMimeType("assets/logo.png"), "image/png");
  assert.equal(servedMimeType("bin/tool"), "application/octet-stream");
});

test("the copy's skills with their files that arrived; a skill over the extension's limits is left out", async () => {
  const root = join(scratch, "skills");
  const put = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put("space-1/library/pdf-forms/SKILL.md", "---\nname: pdf-forms\ndescription: Fill PDF forms\n---\nUse it.\n");
  put("space-1/library/pdf-forms/scripts/fill.py", "print(1)\n");
  put("space-1/learned/too-many/SKILL.md", "Text.\n");
  const entry = { enabled: true, version: 1, sha256: "a".repeat(64) };
  const space: LocalSpace = {
    schema: STORE_SCHEMA,
    spaceId: "space-1",
    findSkills: true,
    syncedAt: "2026-12-16T00:00:00Z",
    skills: [
      { ...entry, id: "s1", slug: "pdf-forms", name: "pdf-forms", description: "Fill PDF forms", kind: "library", folder: "library/pdf-forms", files: [{ path: "scripts/fill.py", sha: "x", size: 9, ok: true }, { path: "scripts/missing.py", sha: "y", size: 1, ok: false }] },
      { ...entry, id: "s2", slug: "too-many", name: "Too many", description: "Many files", kind: "learned", folder: "learned/too-many", files: Array.from({ length: SERVED_FILES_MAX }, (_, at) => ({ path: `f${at}.md`, sha: "z", size: 1, ok: true })) },
      { ...entry, id: "s3", slug: "gone", name: "Gone", description: "Not on disk", kind: "learned", folder: "learned/gone" },
    ],
  };
  for (let at = 0; at < SERVED_FILES_MAX; at += 1) put(`space-1/learned/too-many/f${at}.md`, "x");
  const served = await servedLocalSkills({ root, index: null, spaces: new Map([["space-1", space]]), stamp: "" }, space);
  assert.deepEqual(served.map((skill) => [skill.path, skill.files.map((file) => file.path)]), [["library/pdf-forms", ["SKILL.md", "scripts/fill.py"]]]);
});
