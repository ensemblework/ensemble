#!/usr/bin/env node
/**
 * Writes src/sections.generated.ts from sections/<folder>/<NN-name>.md: each section's text (notes in
 * <!-- --> removed, trimmed), the {{variables}} it uses and the SHA-256 of that text. Writes
 * src/skills.generated.ts from Ensemble's own skills at the repository root (skills/<name>/SKILL.md and its
 * references/*.md): each skill's frontmatter (name, description, license, metadata), who it is for
 * (`metadata.audience`), its instructions and its references, with a guide's routing compiled (`parseGuide`).
 * The API and the sidecar's API import the generated modules, never the Markdown files.
 *
 * `writeSharedSkills` writes the same skills as real files for a release (share/skills/<name>/SKILL.md,
 * references/ and manifest.json): the CLI's build, its archives and the sidecar carry them (docs/04 §2.1).
 *
 *   node scripts/generate.mjs                 write the modules
 *   node scripts/generate.mjs --check         fail when a module is out of date
 *   node scripts/generate.mjs --share <dir>   write the skills as files for this release into <dir>
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const OUTPUT = join(root, "src", "sections.generated.ts");
export const SKILLS_OUTPUT = join(root, "src", "skills.generated.ts");
export const SKILLS_DIR = join(root, "..", "..", "skills");
const RELEASE_FILE = join(root, "..", "..", "release.json");
const FILE = /^\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const VARIABLE = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;
// People read every prompt (Settings → Prompts, traces), and the model copies what it is shown.
const FORBIDDEN = [
  ["\u2014", "an em dash"],
  ["\u2013", "an en dash"],
  ["--", "a double hyphen"],
];
// The portable frontmatter every agent harness accepts (Agent Skills): nothing else, so a skill loads anywhere.
const SKILL_FIELDS = new Set(["name", "description", "license", "metadata"]);
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKILL_PRIORITIES = new Set(["p0", "p1", "p2"]);
// A description says when to use the skill, never what it does: models followed a summary instead of the body.
const DESCRIPTION_MAX = 500;
// Who reads a skill: Ensemble Node (node/skills.ts), the Hub assistant, the agents Ensemble starts or serves (find-skill).
export const AUDIENCES = ["node", "assistant", "agent"];
// The Agent Skills limit, for a skill no node reads.
const DOCUMENT_DESCRIPTION_MAX = 1024;
const REFERENCE_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
// The skill whose references with routing frontmatter are the Hub assistant's guides (assistant/skills/index.ts reads no other).
const GUIDES_SKILL = "ensemble";
// A guide's routing frontmatter (assistant/skills/index.ts `Playbook`): nothing else.
const GUIDE_FIELDS = new Set(["name", "title", "when", "tools", "requires", "appTools", "module", "match", "paths", "mentions", "include"]);
/** The shape of share/skills/manifest.json; a reader refuses any other. */
export const SHARE_SCHEMA = "ensemble.skills.share.v1";

/** A section's text as sent: notes for people removed, trailing spaces and outer blank lines dropped. */
export function sectionText(source) {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->[ \t]*\n?/g, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Text people may read: never a dash the copy rules refuse, never a Markdown heading. A document may keep `--` (code, tables) and headings. */
function checkText(where, text, { headings = true, hyphens = true } = {}) {
  for (const [sequence, label] of FORBIDDEN) {
    if (!hyphens && sequence === "--") continue;
    if (text.includes(sequence)) throw new Error(`${where} has ${label}: use a period, comma or colon.`);
  }
  // A heading reads as a label to repeat: models have copied one into their replies.
  if (headings && /^#/m.test(text)) throw new Error(`${where} has a Markdown heading: write the rule as what to do.`);
}

/** Every section file under sections/, in folder then file order. */
export function readSections(dir = join(root, "sections")) {
  const sections = [];
  for (const folder of readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    for (const file of readdirSync(join(dir, folder)).sort()) {
      if (!file.endsWith(".md")) continue;
      if (!FILE.test(file)) throw new Error(`sections/${folder}/${file}: a section file is named NN-name.md (two digits, then lower-case words joined by hyphens).`);
      const name = `${folder}/${file.slice(0, -3)}`;
      const text = sectionText(readFileSync(join(dir, folder, file), "utf8"));
      checkText(`sections/${name}.md`, text);
      const vars = [...new Set([...text.matchAll(VARIABLE)].map((match) => match[1]))].sort();
      sections.push({ name, folder, text, vars, sha256: createHash("sha256").update(text).digest("hex") });
    }
  }
  return sections;
}

/**
 * One of the Hub assistant's guides: a reference of the `ensemble` skill routed by its frontmatter (`key: value`
 * lines between `---` fences, read as the assistant always read them: split at the first colon, trimmed), then its
 * steps, which start at `bodyFrom` in its text. Null for a reference without frontmatter. Throws when the
 * frontmatter breaks a rule.
 */
export function parseGuide(source, where, stem) {
  const fence = /^---\n([\s\S]*?)\n---\n?/.exec(source);
  if (!fence) return null;
  const meta = {};
  for (const line of fence[1].split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    if (!GUIDE_FIELDS.has(key)) throw new Error(`${where}: a guide's frontmatter has ${key}; it has only ${[...GUIDE_FIELDS].join(", ")}.`);
    meta[key] = line.slice(colon + 1).trim();
  }
  if (!meta.name || !meta.title || !meta.when) throw new Error(`${where}: a guide needs name, title and when.`);
  if (meta.name !== stem) throw new Error(`${where}: name is “${meta.name}”; a guide is named as its file.`);
  if (!source.slice(fence[0].length).trim() && !meta.include) throw new Error(`${where}: a guide has steps after its frontmatter, or includes a skill.`);
  if (meta.match) {
    try {
      new RegExp(meta.match, "gi");
    } catch (error) {
      throw new Error(`${where}: match is not a regular expression: ${error.message}`);
    }
  }
  return {
    name: meta.name,
    title: meta.title,
    when: meta.when,
    tools: list(meta.tools),
    requires: list(meta.requires),
    appTools: meta.appTools === "true",
    ...(meta.module ? { module: meta.module } : {}),
    ...(meta.match ? { match: meta.match } : {}),
    paths: list(meta.paths),
    mentions: list(meta.mentions),
    include: list(meta.include),
    bodyFrom: fence[0].length,
  };
}

const unquote = (value) => {
  const trimmed = value.trim();
  return /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
};
const list = (value) => (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);

/**
 * One SKILL.md: frontmatter between `---` lines with `name` (the folder's name), `description`, `license`
 * and `metadata` (indented `key: value` lines: `audience`, `keywords` and `tools` are comma-separated lists,
 * `priority` is p0, p1 or p2), then the instructions; `references` are the skill's references/*.md files
 * (`{ file, source }`). `audience` names who reads it: `node`, `assistant`, `agent`.
 *
 * A skill a node reads is a prompt: its description starts "Use when" in at most 500 characters, it has
 * keywords (node/skills.ts scores them), no reference files (node_skill reads SKILL.md alone), and its text
 * follows the sections' rules (no dash, no `--`, no heading). Any other skill is a document an agent opens:
 * a description of at most 1,024 characters, headings, tables and code with `--` allowed, never an em or en
 * dash. The `ensemble` skill's references with routing frontmatter are the Hub assistant's guides (`parseGuide`):
 * kept as written, byte for byte, under the same copy rules as any reference. Throws with the reason when the file
 * breaks a rule.
 */
export function parseSkill(source, folder, references = []) {
  const where = `skills/${folder}/SKILL.md`;
  const found = /^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/.exec(source.replace(/\r\n/g, "\n"));
  if (!found) throw new Error(`${where} starts with its frontmatter between two --- lines.`);
  const fields = {};
  const metadata = {};
  let inMetadata = false;
  for (const line of found[1].split("\n")) {
    if (!line.trim()) continue;
    const nested = /^\s+([A-Za-z0-9_.-]+):(.*)$/.exec(line);
    if (nested) {
      if (!inMetadata) throw new Error(`${where}: “${line.trim()}” is indented outside metadata.`);
      metadata[nested[1]] = unquote(nested[2]);
      continue;
    }
    const top = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
    if (!top) throw new Error(`${where}: “${line}” is not a key: value line.`);
    const [, key, value] = top;
    if (!SKILL_FIELDS.has(key)) throw new Error(`${where}: frontmatter has ${key}; a skill has only name, description, license and metadata.`);
    inMetadata = key === "metadata";
    if (inMetadata) {
      if (value.trim()) throw new Error(`${where}: metadata holds indented key: value lines.`);
      continue;
    }
    fields[key] = unquote(value);
  }
  const name = fields.name ?? "";
  if (name !== folder) throw new Error(`${where}: name is “${name}”; it must be the folder's name.`);
  if (!SKILL_NAME.test(name) || name.length > 64) throw new Error(`${where}: a name is lower-case words joined by hyphens, at most 64 characters.`);
  const audience = list(metadata.audience);
  if (!audience.length || audience.some((reader) => !AUDIENCES.includes(reader)) || new Set(audience).size !== audience.length) {
    throw new Error(`${where}: metadata audience lists who reads the skill, once each: ${AUDIENCES.join(", ")}.`);
  }
  const prompt = audience.includes("node");
  const description = fields.description ?? "";
  if (prompt && !description.startsWith("Use when")) throw new Error(`${where}: the description says when to use the skill and starts “Use when”.`);
  if (!description) throw new Error(`${where}: frontmatter needs a description that says when to use the skill.`);
  const max = prompt ? DESCRIPTION_MAX : DOCUMENT_DESCRIPTION_MAX;
  if (description.length > max) throw new Error(`${where}: the description has ${description.length} characters; keep it to ${max}.`);
  if (!fields.license) throw new Error(`${where}: frontmatter needs a license.`);
  const keywords = list(metadata.keywords);
  if (prompt && !keywords.length) throw new Error(`${where}: metadata needs keywords, the words and phrases that call for the skill.`);
  const priority = metadata.priority ?? "p1";
  if (!SKILL_PRIORITIES.has(priority)) throw new Error(`${where}: metadata priority is p0, p1 or p2.`);
  const body = sectionText(found[2] ?? "");
  if (!body) throw new Error(`${where} has no instructions after its frontmatter.`);
  checkText(where, [description, ...Object.values(metadata)].join("\n"), { headings: false });
  checkText(where, body, prompt ? {} : { headings: false, hyphens: false });
  if (prompt && references.length) throw new Error(`${where}: a skill a node reads keeps everything in SKILL.md (node_skill reads it alone), not in references/.`);
  const refs = references
    .map(({ file, source: text }) => {
      const path = `references/${file}`;
      const at = `skills/${folder}/${path}`;
      if (!REFERENCE_FILE.test(file)) throw new Error(`${at}: a reference is a Markdown file named in lower-case words joined by hyphens.`);
      if (folder === GUIDES_SKILL) {
        // A Windows checkout's line endings, as the assistant's reader always took them.
        const written = text.replace(/\r\n?/g, "\n");
        const guide = parseGuide(written, at, file.slice(0, -3));
        if (guide) {
          checkText(at, written, { headings: false, hyphens: false });
          return { path, text: written, guide, file: written };
        }
      }
      const body = sectionText(text);
      if (!body) throw new Error(`${at} is empty.`);
      checkText(at, body, { headings: false, hyphens: false });
      return { path, text: body, file: `${body}\n` };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  const text = `${JSON.stringify({ name, description, license: fields.license, metadata })}\n${body}${refs.map((ref) => `\n${ref.path}\n${ref.text}`).join("")}`;
  return {
    name,
    description,
    license: fields.license,
    priority,
    keywords,
    tools: list(metadata.tools),
    audience,
    metadata,
    body,
    references: refs,
    sha256: createHash("sha256").update(text).digest("hex"),
    // SKILL.md as it ships (writeSharedSkills): its frontmatter as written, then the instructions as compiled.
    file: `---\n${found[1]}\n---\n\n${body}\n`,
  };
}

/** A skill's references/*.md files as `{ file, source }`; anything else in references/ is refused. */
function readReferences(dir, folder) {
  const at = join(dir, folder, "references");
  if (!existsSync(at)) return [];
  return readdirSync(at, { withFileTypes: true })
    .map((entry) => {
      if (!entry.isFile() || !entry.name.endsWith(".md")) throw new Error(`skills/${folder}/references/${entry.name}: references/ holds Markdown files only.`);
      return { file: entry.name, source: readFileSync(join(at, entry.name), "utf8") };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

/** Every one of Ensemble's skills (a folder with a SKILL.md under skills/), by name. */
export function readSkills(dir = SKILLS_DIR) {
  if (!existsSync(dir)) return [];
  const skills = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .filter((folder) => existsSync(join(dir, folder, "SKILL.md")))
    .map((folder) => parseSkill(readFileSync(join(dir, folder, "SKILL.md"), "utf8"), folder, readReferences(dir, folder)));
  // A guide's `include` appends one of these skills, or one of its references (`diagrams/dsl`), to its steps (assistant/skills/index.ts).
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  for (const skill of skills) {
    for (const ref of skill.references) {
      for (const name of ref.guide?.include ?? []) {
        const [included, reference] = name.split("/");
        const found = byName.get(included);
        if (!found) throw new Error(`skills/${skill.name}/${ref.path}: include names ${name}, which is not one of these skills.`);
        const target = reference ? found.references.find((row) => row.path === `references/${reference}.md`) : undefined;
        if (reference && !target) throw new Error(`skills/${skill.name}/${ref.path}: include names ${name}, which is not one of ${included}'s references.`);
        // A guide's text keeps its front matter: include the skill it covers, or a plain reference.
        if (target?.guide) throw new Error(`skills/${skill.name}/${ref.path}: include names ${name}, which is a guide; include a skill or a plain reference.`);
      }
    }
  }
  return skills;
}

/** The release number the skills ship with (release.json). */
export function releaseOf(file = RELEASE_FILE) {
  return JSON.parse(readFileSync(file, "utf8")).version;
}

const fileSha = (text) => createHash("sha256").update(text).digest("hex");

/** share/skills/manifest.json: every skill with who reads it, its identity and its files, for one release. */
export function shareManifest(skills, release) {
  return {
    schema: SHARE_SCHEMA,
    release,
    skills: skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      audience: skill.audience,
      keywords: skill.keywords,
      sha256: skill.sha256,
      files: [
        { path: "SKILL.md", text: skill.file },
        ...skill.references.map((ref) => ({ path: ref.path, text: ref.file })),
      ].map(({ path, text }) => ({ path, size: Buffer.byteLength(text), sha256: fileSha(text) })),
    })),
  };
}

/**
 * Writes the skills as real files into `dest` (a release's share/skills): <name>/SKILL.md, <name>/references/*.md
 * and manifest.json. `dest` is replaced whole, so it must be missing, empty, or an earlier copy (its manifest).
 */
export function writeSharedSkills(dest, { release = releaseOf(), skills = readSkills() } = {}) {
  const target = resolve(dest);
  if (existsSync(target) && readdirSync(target).length) {
    let earlier = null;
    try {
      earlier = JSON.parse(readFileSync(join(target, "manifest.json"), "utf8"));
    } catch {
      // Not a copy of the skills: refused below.
    }
    if (earlier?.schema !== SHARE_SCHEMA) throw new Error(`${target} holds other files; Ensemble's skills go into a folder of their own.`);
    rmSync(target, { recursive: true, force: true });
  }
  mkdirSync(target, { recursive: true });
  for (const skill of skills) {
    mkdirSync(join(target, skill.name, "references"), { recursive: true });
    writeFileSync(join(target, skill.name, "SKILL.md"), skill.file);
    for (const ref of skill.references) writeFileSync(join(target, skill.name, ...ref.path.split("/")), ref.file);
    if (!skill.references.length) rmSync(join(target, skill.name, "references"), { recursive: true });
  }
  const manifest = shareManifest(skills, release);
  writeFileSync(join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

const HEADER = (from) => [
  `// Generated by packages/prompts/scripts/generate.mjs from ${from}. Edit the Markdown, then run`,
  "// `pnpm --filter @ensemble/prompts build:sections`.",
  "",
];

/** The generated sections module's source. */
export function generatedSource(sections = readSections()) {
  const lines = [
    ...HEADER("sections/*/*.md"),
    'import type { GeneratedSection } from "./types.js";',
    "",
    "export const SECTIONS = {",
    ...sections.map((section) =>
      [
        `  ${JSON.stringify(section.name)}: {`,
        `    folder: ${JSON.stringify(section.folder)},`,
        `    text: ${JSON.stringify(section.text)},`,
        `    vars: ${JSON.stringify(section.vars)},`,
        `    sha256: ${JSON.stringify(section.sha256)},`,
        "  },",
      ].join("\n"),
    ),
    "} as const satisfies Record<string, GeneratedSection>;",
    "",
    "export type SectionName = keyof typeof SECTIONS;",
    "",
  ];
  return lines.join("\n");
}

/** The generated skills module's source. */
export function generatedSkillsSource(skills = readSkills()) {
  const lines = [
    ...HEADER("skills/*/SKILL.md at the repository root"),
    'import type { BundledSkill } from "./types.js";',
    "",
    "export const SKILLS = {",
    ...skills.map((skill) =>
      [
        `  ${JSON.stringify(skill.name)}: {`,
        `    name: ${JSON.stringify(skill.name)},`,
        `    description: ${JSON.stringify(skill.description)},`,
        `    license: ${JSON.stringify(skill.license)},`,
        `    priority: ${JSON.stringify(skill.priority)},`,
        `    keywords: ${JSON.stringify(skill.keywords)},`,
        `    tools: ${JSON.stringify(skill.tools)},`,
        `    audience: ${JSON.stringify(skill.audience)},`,
        `    metadata: ${JSON.stringify(skill.metadata)},`,
        `    body: ${JSON.stringify(skill.body)},`,
        `    references: ${JSON.stringify(skill.references.map(({ file: _file, ...ref }) => ref))},`,
        `    sha256: ${JSON.stringify(skill.sha256)},`,
        "  },",
      ].join("\n"),
    ),
    "} as const satisfies Record<string, BundledSkill>;",
    "",
    "export type SkillName = keyof typeof SKILLS;",
    "",
  ];
  return lines.join("\n");
}

function main() {
  const share = process.argv.indexOf("--share");
  if (share >= 0) {
    const dest = process.argv[share + 1];
    if (!dest) throw new Error("--share needs the folder to write the skills into.");
    const manifest = writeSharedSkills(dest);
    console.log(`Wrote ${manifest.skills.length} skills for ${manifest.release} into ${resolve(dest)}.`);
    return;
  }
  const outputs = [
    [OUTPUT, generatedSource()],
    [SKILLS_OUTPUT, generatedSkillsSource()],
  ];
  if (process.argv.includes("--check")) {
    const stale = outputs.filter(([file, source]) => {
      try {
        return readFileSync(file, "utf8") !== source;
      } catch {
        // A missing module is out of date too.
        return true;
      }
    });
    if (stale.length) {
      for (const [file] of stale) console.error(`packages/prompts/${file.slice(root.length + 1)} is out of date. Run \`pnpm --filter @ensemble/prompts build:sections\` and commit it.`);
      process.exit(1);
    }
    console.log("Prompt sections and bundled skills are up to date.");
    return;
  }
  for (const [file, source] of outputs) {
    writeFileSync(file, source);
    console.log(`Wrote ${file.slice(root.length + 1)}.`);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
