import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { SKILLS } from "./skills.generated.js";

const SKILLS_DIR = fileURLToPath(new URL("../../../skills/", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../scripts/generate.mjs", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "ensemble-prompts-skills-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const all = Object.values(SKILLS);
const forNodes = all.filter((skill) => (skill.audience as readonly string[]).includes("node"));

test("every skill folder at the repository root is embedded, its instructions word for word", () => {
  const folders = readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.deepEqual(Object.keys(SKILLS).sort(), folders);
  for (const folder of folders) {
    const source = readFileSync(`${SKILLS_DIR}${folder}/SKILL.md`, "utf8");
    const body = source.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
    const skill = SKILLS[folder as keyof typeof SKILLS];
    assert.equal(skill.name, folder);
    assert.equal(skill.body, body, `${folder}'s instructions`);
    assert.ok(source.includes(`description: ${skill.description}\n`), `${folder}'s description`);
  }
});

test("every skill says who reads it: Ensemble Node's 22, the agents' and the assistant's", () => {
  for (const skill of all) assert.ok(skill.audience.length && skill.audience.every((reader) => ["node", "assistant", "agent"].includes(reader)), skill.name);
  assert.equal(forNodes.length, 22);
  assert.deepEqual(
    all.filter((skill) => !forNodes.includes(skill)).map((skill) => [skill.name, skill.audience]),
    [
      ["diagrams", ["assistant", "agent"]],
      ["ensemble", ["assistant", "agent"]],
      ["plots", ["assistant", "agent"]],
      ["web-research", ["agent"]],
    ],
  );
  // Node's own skills the assistant's guides include (their text unchanged).
  assert.deepEqual(forNodes.filter((skill) => (skill.audience as readonly string[]).includes("assistant")).map((skill) => skill.name), ["research"]);
});

test("a node's skills: the process skills are p0, and each description says when to use it in under 500 characters", () => {
  const p0 = forNodes.filter((skill) => skill.priority === "p0").map((skill) => skill.name).sort();
  assert.deepEqual(p0, ["clarify-intent", "debugging", "delegation", "independent-review", "planning", "stuck-recovery", "verify-before-done"]);
  for (const skill of forNodes) {
    assert.match(skill.description, /^Use when /, skill.name);
    assert.ok(skill.description.length <= 500, `${skill.name}: ${skill.description.length} characters`);
    assert.ok(skill.keywords.length >= 5, `${skill.name} has keywords`);
    assert.doesNotMatch(`${skill.description}\n${skill.body}`, /\u2014|\u2013|--|^#/m, skill.name);
    assert.deepEqual(skill.references, [], `${skill.name} keeps everything in SKILL.md`);
  }
  for (const name of ["shopping", "screenshots", "web-files", "sign-in", "web-task", "research"] as const) assert.ok(SKILLS[name].tools.length, `${name} names the tools it needs`);
  for (const skill of all) assert.doesNotMatch(`${skill.description}\n${skill.body}`, /\u2014|\u2013/, `${skill.name} has no em or en dash`);
});

/** A function of the generator, run on JSON arguments: its result, or its error's message. */
function generator(name: string, ...args: unknown[]): unknown {
  const program = `import * as gen from ${JSON.stringify(SCRIPT)}; try { console.log(JSON.stringify(gen.${name}(...${JSON.stringify(args)}) ?? null)); } catch (error) { console.log(JSON.stringify({ error: error.message })); }`;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", program], { encoding: "utf8" }).trim());
}

/** parseSkill from the generator, run on one SKILL.md text: its error, or "ok". */
function parsed(source: string, folder = "demo", references: Array<{ file: string; source: string }> = []): string {
  const result = generator("parseSkill", source, folder, references) as { error?: string };
  return result.error ?? "ok";
}

test("the generator refuses a skill that breaks the frontmatter or copy rules", () => {
  const skill = (head: string, body = "Do the thing.") => `---\n${head}\n---\n${body}\n`;
  const good = "name: demo\ndescription: Use when a demo is asked for.\nlicense: MIT\nmetadata:\n  audience: node\n  keywords: demo, example";
  assert.equal(parsed(skill(good)), "ok");
  assert.match(parsed(skill(good), "other"), /must be the folder's name/);
  assert.match(parsed(skill(good.replace("Use when a demo", "Makes a demo"))), /starts “Use when”/);
  assert.match(parsed(skill(good.replace("a demo is asked for", "x".repeat(500)))), /keep it to 500/);
  assert.match(parsed(skill(`${good}\nallowed-tools: Bash`)), /only name, description, license and metadata/);
  assert.match(parsed(skill(good.replace("  keywords: demo, example", "  tools: browser_open"))), /needs keywords/);
  assert.match(parsed(skill(good, "# Steps\nDo it.")), /Markdown heading/);
  assert.match(parsed(skill(good, "Do it \u2014 now.")), /em dash/);
  assert.match(parsed(skill(good, "Run `a -- b`.")), /double hyphen/);
  assert.match(parsed("name: demo\n"), /frontmatter between two --- lines/);
  // Who reads it is said, from the three readers, once each.
  assert.match(parsed(skill(good.replace("  audience: node\n", ""))), /audience lists who reads the skill/);
  assert.match(parsed(skill(good.replace("audience: node", "audience: coding-agents"))), /audience lists who reads the skill/);
  assert.match(parsed(skill(good.replace("audience: node", "audience: agent, agent"))), /once each/);
  // A node's skill keeps everything in SKILL.md.
  assert.match(parsed(skill(good), "demo", [{ file: "more.md", source: "More." }]), /keeps everything in SKILL.md/);
});

test("a skill no node reads is a document: headings, tables and code with -- allowed, a longer description, references", () => {
  const skill = (head: string, body = "# Steps\n\n| a | b |\n|---|---|\n\n`edge a -- b` has no arrowhead.") => `---\n${head}\n---\n${body}\n`;
  const doc = "name: demo\ndescription: Draw a demo. Use when a demo is asked for.\nlicense: MIT\nmetadata:\n  audience: agent";
  assert.equal(parsed(skill(doc)), "ok");
  assert.equal(parsed(skill(doc.replace("Draw a demo.", "x".repeat(900)))), "ok");
  assert.match(parsed(skill(doc.replace("Draw a demo.", "x".repeat(1100)))), /keep it to 1024/);
  assert.match(parsed(skill(doc, "Do it \u2013 now.")), /en dash/);
  assert.match(parsed(skill(doc.replace("Draw a demo.", "Draw -- a demo."))), /double hyphen/, "the description and metadata keep the copy rules");
  assert.match(parsed(skill(doc.replace("license: MIT\n", ""))), /needs a license/);
  const withRef = generator("parseSkill", skill(doc), "demo", [{ file: "dsl.md", source: "# The language\r\n\r\n`a -- b`\r\n" }]) as { references: unknown; sha256: string };
  assert.deepEqual(withRef.references, [{ path: "references/dsl.md", text: "# The language\n\n`a -- b`", file: "# The language\n\n`a -- b`\n" }]);
  const alone = generator("parseSkill", skill(doc), "demo") as { sha256: string };
  assert.notEqual(withRef.sha256, alone.sha256, "its references are part of its identity");
  assert.match(parsed(skill(doc), "demo", [{ file: "The DSL.md", source: "x" }]), /lower-case words joined by hyphens/);
  assert.match(parsed(skill(doc), "demo", [{ file: "dsl.md", source: "a \u2014 b" }]), /references\/dsl\.md has an em dash/);
});

test("the ensemble skill's references with routing frontmatter are the assistant's guides: kept as written, routing compiled", () => {
  const head = "---\nname: ensemble\ndescription: Ensemble's own guides. Use when the assistant works in an area.\nlicense: MIT\nmetadata:\n  audience: assistant, agent\n---\nThe guides.\n";
  const tasks = "---\nname: tasks\ntitle: Tasks and todos\nwhen: todos and tasks\ntools: hub_list_tasks, hub_create_tasks\nmodule: workspace\nmatch: \\b(todo|task)s?\\b\npaths: /board, /tasks\nmentions: task\ninclude: ensemble\n---\nSteps, written as they are.\n\n\n  \n";
  const map = "Map of Ensemble:\n- Today /today.\n";
  const unix = generator("parseSkill", head, "ensemble", [{ file: "tasks.md", source: tasks }, { file: "map.md", source: map }]) as { references: Array<Record<string, unknown>> };
  const windows = generator("parseSkill", head, "ensemble", [{ file: "tasks.md", source: tasks.replace(/\n/g, "\r\n") }, { file: "map.md", source: map.replace(/\n/g, "\r\n") }]);
  const mac = generator("parseSkill", head, "ensemble", [{ file: "tasks.md", source: tasks.replace(/\n/g, "\r") }, { file: "map.md", source: map }]);
  assert.deepEqual(windows, unix, "a Windows checkout compiles the same");
  assert.deepEqual(mac, unix, "lone carriage returns too, as the assistant always read them");
  assert.deepEqual(unix.references.find((ref) => ref.path === "references/map.md"), { path: "references/map.md", text: "Map of Ensemble:\n- Today /today.", file: map }, "a reference that is not a guide follows the copy rules, and ships as it was");
  const guide = unix.references.find((ref) => ref.path === "references/tasks.md")!;
  assert.equal(guide.text, tasks, "a guide byte for byte");
  assert.equal(guide.file, tasks);
  assert.deepEqual(guide.guide, {
    name: "tasks",
    title: "Tasks and todos",
    when: "todos and tasks",
    tools: ["hub_list_tasks", "hub_create_tasks"],
    requires: [],
    appTools: false,
    module: "workspace",
    match: "\\b(todo|task)s?\\b",
    paths: ["/board", "/tasks"],
    mentions: ["task"],
    include: ["ensemble"],
    bodyFrom: tasks.indexOf("\n---\n") + 5,
  });
  assert.equal(tasks.slice((guide.guide as { bodyFrom: number }).bodyFrom).trim(), "Steps, written as they are.", "its steps, stored once, in its text");
  // Every reference keeps the copy rules, a guide too; a guide's frontmatter has its own.
  assert.match(parsed(head, "ensemble", [{ file: "map.md", source: "a \u2014 b" }]), /references\/map\.md has an em dash/);
  assert.match(parsed(head, "ensemble", [{ file: "tasks.md", source: tasks.replace("Steps,", "Steps \u2014") }]), /references\/tasks\.md has an em dash/);
  assert.match(parsed(head, "ensemble", [{ file: "tasks.md", source: "---\nname: tasks\ntitle: Tasks\nwhen: todos\n---\n" }]), /has steps after its frontmatter, or includes a skill/);
  assert.equal(parsed(head, "ensemble", [{ file: "tasks.md", source: "---\nname: tasks\ntitle: Tasks\nwhen: todos\ninclude: ensemble\n---\n" }]), "ok", "a guide that is another skill's text");
  assert.match(parsed(head, "ensemble", [{ file: "tasks.md", source: tasks.replace("mentions:", "colour: blue\nmentions:") }]), /frontmatter has colour/);
  assert.match(parsed(head, "ensemble", [{ file: "tasks.md", source: tasks.replace(/when: .*\n/, "") }]), /needs name, title and when/);
  assert.match(parsed(head, "ensemble", [{ file: "todos.md", source: tasks }]), /named as its file/);
  assert.match(parsed(head, "ensemble", [{ file: "tasks.md", source: tasks.replace(/match: .*\n/, "match: (todo\n") }]), /not a regular expression/);
  // Another skill has no guides: a reference with frontmatter there is compiled as text, notes and outer blank lines dropped.
  const other = head.replace("name: ensemble", "name: area");
  const plain = generator("parseSkill", other, "area", [{ file: "tasks.md", source: tasks }]) as { references: Array<Record<string, unknown>> };
  assert.equal(plain.references[0]!.guide, undefined);
});

test("a guide includes only a skill of the registry, and ships byte for byte", () => {
  const dir = join(scratch, "guides");
  mkdirSync(join(dir, "ensemble", "references"), { recursive: true });
  const head = "---\nname: ensemble\ndescription: Ensemble's own guides. Use when the assistant works in an area.\nlicense: MIT\nmetadata:\n  audience: assistant, agent\n---\nThe guides.\n";
  const guide = "---\nname: pages\ntitle: Pages\nwhen: pages and notes\ninclude: missing\n---\n\nSteps.\n";
  writeFileSync(join(dir, "ensemble", "SKILL.md"), head);
  writeFileSync(join(dir, "ensemble", "references", "pages.md"), guide);
  const read = `import { readSkills } from ${JSON.stringify(SCRIPT)}; try { readSkills(${JSON.stringify(dir)}); console.log("ok"); } catch (error) { console.log(error.message); }`;
  assert.match(execFileSync(process.execPath, ["--input-type=module", "-e", read], { encoding: "utf8" }), /include names missing, which is not one of these skills/);
  writeFileSync(join(dir, "ensemble", "references", "pages.md"), guide.replace("include: missing", "include: ensemble/nothing"));
  assert.match(execFileSync(process.execPath, ["--input-type=module", "-e", read], { encoding: "utf8" }), /include names ensemble\/nothing, which is not one of ensemble's references/);
  // A guide's text keeps its front matter: another guide is never included, a skill or a plain reference is.
  writeFileSync(join(dir, "ensemble", "references", "tasks.md"), "---\nname: tasks\ntitle: Tasks\nwhen: todos\n---\n\nSteps.\n");
  writeFileSync(join(dir, "ensemble", "references", "pages.md"), guide.replace("include: missing", "include: ensemble/tasks"));
  assert.match(execFileSync(process.execPath, ["--input-type=module", "-e", read], { encoding: "utf8" }), /include names ensemble\/tasks, which is a guide/);
  rmSync(join(dir, "ensemble", "references", "tasks.md"));
  writeFileSync(join(dir, "ensemble", "references", "pages.md"), guide.replace("include: missing", "include: ensemble"));
  const out = join(scratch, "guides-share");
  const write = `import { readSkills, writeSharedSkills } from ${JSON.stringify(SCRIPT)}; writeSharedSkills(${JSON.stringify(out)}, { release: "1.2.3", skills: readSkills(${JSON.stringify(dir)}) });`;
  execFileSync(process.execPath, ["--input-type=module", "-e", write]);
  const shipped = readFileSync(join(out, "ensemble", "references", "pages.md"), "utf8");
  assert.equal(shipped, guide.replace("include: missing", "include: ensemble"));
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.skills[0].files.map((file: { path: string }) => file.path), ["SKILL.md", "references/pages.md"]);
});

test("the assistant's guides are the ensemble skill's references, each file as written", () => {
  const dir = `${SKILLS_DIR}ensemble/references/`;
  const files = readdirSync(dir).sort();
  assert.ok(files.length >= 22 && !files.includes("map.md"), `${files.length} guides; the map is the skill's own instructions`);
  const references = SKILLS.ensemble.references;
  assert.deepEqual(references.map((ref) => ref.path).sort(), files.map((file) => `references/${file}`));
  for (const ref of references) {
    const file = readFileSync(`${dir}${ref.path.slice("references/".length)}`, "utf8");
    const guide = "guide" in ref ? ref.guide : undefined;
    assert.equal(ref.text, file, ref.path);
    assert.ok(guide, `${ref.path} is a guide`);
    for (const name of guide.include) assert.ok(name.split("/")[0]! in SKILLS, `${ref.path} includes ${name}`);
  }
});

test("the skills ship as files with a manifest: who reads each, its identity and every file's hash, for one release", () => {
  const dir = join(scratch, "skills");
  mkdirSync(join(dir, "demo", "references"), { recursive: true });
  mkdirSync(join(dir, "plain"), { recursive: true });
  writeFileSync(join(dir, "demo", "SKILL.md"), "---\nname: demo\ndescription: Use when a demo is asked for.\nlicense: MIT\nmetadata:\n  audience: agent\n  keywords: demo\n---\n\n# Demo\n\n<!-- a note for people -->\nRead references/dsl.md.\n");
  writeFileSync(join(dir, "demo", "references", "dsl.md"), "The language.\n");
  writeFileSync(join(dir, "plain", "SKILL.md"), "---\nname: plain\ndescription: Use when plain.\nlicense: MIT\nmetadata:\n  audience: node\n  keywords: plain\n---\nBe plain.\n");
  const out = join(scratch, "share", "skills");
  const program = `import { readSkills, writeSharedSkills } from ${JSON.stringify(SCRIPT)}; writeSharedSkills(${JSON.stringify(out)}, { release: "1.2.3", skills: readSkills(${JSON.stringify(dir)}) });`;
  execFileSync(process.execPath, ["--input-type=module", "-e", program]);
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  assert.equal(manifest.schema, "ensemble.skills.share.v1");
  assert.equal(manifest.release, "1.2.3");
  assert.deepEqual(manifest.skills.map((skill: { name: string; audience: string[] }) => [skill.name, skill.audience]), [["demo", ["agent"]], ["plain", ["node"]]]);
  const demo = readFileSync(join(out, "demo", "SKILL.md"), "utf8");
  assert.equal(demo, "---\nname: demo\ndescription: Use when a demo is asked for.\nlicense: MIT\nmetadata:\n  audience: agent\n  keywords: demo\n---\n\n# Demo\n\nRead references/dsl.md.\n", "the instructions as compiled, notes for people removed");
  assert.equal(readFileSync(join(out, "demo", "references", "dsl.md"), "utf8"), "The language.\n");
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  assert.deepEqual(manifest.skills[0].files, [
    { path: "SKILL.md", size: Buffer.byteLength(demo), sha256: sha(demo) },
    { path: "references/dsl.md", size: 14, sha256: sha("The language.\n") },
  ]);
  assert.deepEqual(readdirSync(join(out, "plain")), ["SKILL.md"]);
  // Written again over an earlier copy; never over a folder that holds anything else.
  execFileSync(process.execPath, ["--input-type=module", "-e", program]);
  writeFileSync(join(scratch, "share", "notes.txt"), "mine");
  const other = `import { readSkills, writeSharedSkills } from ${JSON.stringify(SCRIPT)}; try { writeSharedSkills(${JSON.stringify(join(scratch, "share"))}, { release: "1.2.3", skills: readSkills(${JSON.stringify(dir)}) }); } catch (error) { console.log(error.message); }`;
  assert.match(execFileSync(process.execPath, ["--input-type=module", "-e", other], { encoding: "utf8" }), /holds other files/);
  assert.equal(readFileSync(join(scratch, "share", "notes.txt"), "utf8"), "mine");
});

test("the repository's skills ship with this release: every skill, its files hashed as written", () => {
  const out = join(scratch, "release", "skills");
  execFileSync(process.execPath, [SCRIPT, "--share", out], { encoding: "utf8" });
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  const release = JSON.parse(readFileSync(fileURLToPath(new URL("../../../release.json", import.meta.url)), "utf8")).version;
  assert.equal(manifest.release, release);
  assert.deepEqual(manifest.skills.map((skill: { name: string }) => skill.name), Object.keys(SKILLS).sort());
  for (const entry of manifest.skills as Array<{ name: keyof typeof SKILLS; sha256: string; audience: string[]; files: Array<{ path: string; sha256: string }> }>) {
    const skill = SKILLS[entry.name];
    assert.equal(entry.sha256, skill.sha256, entry.name);
    assert.deepEqual(entry.audience, skill.audience, entry.name);
    for (const file of entry.files) assert.equal(createHash("sha256").update(readFileSync(join(out, entry.name, file.path))).digest("hex"), file.sha256, `${entry.name}/${file.path}`);
    assert.ok(readFileSync(join(out, entry.name, "SKILL.md"), "utf8").endsWith(`\n---\n\n${skill.body}\n`), `${entry.name}'s SKILL.md`);
  }
});
