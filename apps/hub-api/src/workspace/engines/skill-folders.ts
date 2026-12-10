/**
 * Skills in the coding agent's own skill folder (docs/30 §10): for a Code tab turn, Ensemble's bundled
 * skills (root `skills/`, embedded by packages/prompts) and the owner's skills linked to the thread go
 * into the one project skill folder the agent that runs reads (`.claude/skills` for Claude Code,
 * `.agents/skills` for Codex, …; research/12 §2), inside the run's folder only: `ensemble-<name>`,
 * `owner-<name>` and `library-<name>` folders with a portable SKILL.md each, kept out of git through
 * `.git/info/exclude`. A library skill keeps its own front matter (its name made the folder's).
 * Never the owner's own skill folders (their home's), which every session of theirs loads.
 *
 * The folder is shared with the repository and the owner, who may keep skills of their own there under
 * the same kind of name (a repository's tracked `ensemble-context`). So Ensemble keeps a record of what
 * it wrote (`.ensemble/skills.json`, out of git) and touches only those folders, while they are as it
 * left them; never a folder git tracks, a link, or anything on a read-only turn.
 *
 * A library skill also gets the files beside its SKILL.md (references, prompts, scripts) when this
 * computer's copy of the owner's skills has them (`withStoredFiles`, docs/26 §3.1), each checked
 * against its git blob id and recorded with it.
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, rm, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { SKILLS, type BundledSkill } from "@ensemble/prompts";
import { frontMatterOf, skillMdForFolder } from "@ensemble/skill-library/skill-md";
import type { CodeEngine } from "@ensemble/shared-types";
import { gitBlobSha, shaAlgorithm } from "@ensemble/skill-library/github";
import { readLocalCopy, skillFolderPath } from "@ensemble/skill-library/local";
import { git } from "../../lib/git.js";
import { skillInstructions } from "../../lib/skill-body.js";
import { within } from "../guard.js";
import { excludeInGit, folderIn, isFolder, readRegular, repositoryOf, writeSafely } from "../run-files.js";
import type { OwnerSkill } from "../turn-packet.js";
import { skillRootsHere } from "./skills.js";

/** The project skill folder each agent reads in the folder it works in (research/12 §2). */
export const SKILL_FOLDERS: Record<CodeEngine, readonly string[]> = {
  "claude-code": [".claude", "skills"],
  codex: [".agents", "skills"],
  "copilot-cli": [".github", "skills"],
  "cursor-agent": [".cursor", "skills"],
  "gemini-cli": [".gemini", "skills"],
  opencode: [".opencode", "skills"],
  "grok-cli": [".grok", "skills"],
  antigravity: [".agents", "skills"],
  "qwen-code": [".qwen", "skills"],
  "mistral-vibe": [".vibe", "skills"],
  "kimi-code": [".agents", "skills"],
};

export const skillFolderOf = (engine: string): readonly string[] => SKILL_FOLDERS[engine as CodeEngine] ?? [".agents", "skills"];

/**
 * At most this many bundled skills go to a coding agent. Every one it is given fits today (8 of 12): a test fails
 * before one would be pushed out, so adding a skill is a decision about the limit, not a silent drop.
 */
export const MAX_BUNDLED = 12;

/**
 * The bundled skills a Code tab agent gets in its folder, by name: the ones it has had since they were the
 * tool-free skills, so a new skill of Ensemble's (`block-diagrams`, `ensemble`) does not join by itself.
 */
export const CODE_TAB_SKILLS: ReadonlySet<string> = new Set(["clarify-intent", "connected-apps", "debugging", "planning", "stuck-recovery", "verify-before-done", "web-research", "writing"]);

/**
 * The bundled skills a coding agent can follow: the Code tab's (`CODE_TAB_SKILLS`) that need none of Ensemble
 * Node's own tools, process skills (p0) first. The same for every turn, so a session's skill folder stays as it is.
 */
export function codingSkills(all: readonly BundledSkill[] = Object.values(SKILLS)): BundledSkill[] {
  const rank = (skill: BundledSkill) => (skill.priority === "p0" ? 0 : skill.priority === "p1" ? 1 : 2);
  return all
    .filter((skill) => CODE_TAB_SKILLS.has(skill.name) && skill.tools.length === 0)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, MAX_BUNDLED);
}

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "") || "skill";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A file beside a skill's SKILL.md: its path in the skill, its git blob id, and the file it is copied from. */
export type SkillSibling = { path: string; sha: string; from: string };

/** One skill as written: its folder's name (also its `name`), where it came from, its SKILL.md and the files beside it. */
export type WrittenSkill = {
  name: string;
  source: "ensemble" | "owner" | "library";
  id: string | null;
  description: string;
  sha256: string;
  text: string;
  files?: readonly SkillSibling[];
  /** A library skill's source: where its other files are (`.ensemble/skills.json` keeps it). */
  origin?: { repo: string; commit: string; path: string };
};

/** SKILL.md with only the frontmatter every agent accepts: name (the folder's), description, license, manual-only, metadata. */
function skillFile(input: { name: string; description: string; license?: string; manualOnly?: boolean; metadata: Record<string, string>; body: string }): string {
  const meta = Object.entries(input.metadata).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`);
  return [
    "---",
    `name: ${input.name}`,
    `description: ${JSON.stringify(input.description.replace(/\s+/g, " ").trim().slice(0, 1024))}`,
    ...(input.license ? [`license: ${JSON.stringify(input.license)}`] : []),
    ...(input.manualOnly ? ["disable-model-invocation: true"] : []),
    ...(meta.length ? ["metadata:", ...meta] : []),
    "---",
    "",
    input.body.trim(),
    "",
  ].join("\n");
}

/** A bundled skill's folder name: `ensemble-<name>`. */
export const bundledSkillName = (skill: Pick<BundledSkill, "name">): string => `ensemble-${slug(skill.name)}`;

/** The skills to write for a turn: the bundled ones as `ensemble-<name>`, the owner's as `owner-<name>`, library ones as `library-<name>`. */
export function skillsToWrite(bundled: readonly BundledSkill[], owner: readonly OwnerSkill[]): WrittenSkill[] {
  const out: WrittenSkill[] = [];
  const taken = new Set<string>();
  for (const skill of bundled) {
    const name = bundledSkillName(skill);
    if (taken.has(name)) continue;
    taken.add(name);
    const text = skillFile({ name, description: skill.description, license: skill.license, metadata: { "ensemble.source": "bundled", "ensemble.sha256": skill.sha256 }, body: skill.body });
    out.push({ name, source: "ensemble", id: null, description: skill.description, sha256: skill.sha256 || sha256(text), text });
  }
  for (const skill of owner) {
    const library = skill.kind === "library";
    let name = `${library ? "library" : "owner"}-${slug(skill.slug || skill.name)}`;
    if (taken.has(name)) name = `${name.slice(0, 55)}-${skill.id.slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    if (taken.has(name)) continue;
    taken.add(name);
    const description = skill.description.trim() || `Use when the request fits ${skill.name}.`;
    if (library) {
      const metadata = { "ensemble.source": "library", "ensemble.id": skill.id, ...(skill.source ? { "ensemble.repo": skill.source.repo, "ensemble.commit": skill.source.commit, "ensemble.path": skill.source.path } : {}) };
      // Its own front matter (manual-only, licence…) cut to what describes it, named after the folder; Ensemble's when the text has none left.
      const manualOnly = skill.manualOnly === true;
      const text = skillMdForFolder(skill.body, name, metadata, { manualOnly }) ?? skillFile({ name, description, ...(skill.license ? { license: skill.license } : {}), manualOnly, metadata, body: skillInstructions(skill.body) });
      out.push({ name, source: "library", id: skill.id, description, sha256: sha256(text), text, ...(skill.source ? { origin: skill.source } : {}) });
      continue;
    }
    // One front matter block, Ensemble's: an old one in the owner's body would be a second.
    const text = skillFile({ name, description, metadata: { "ensemble.source": "owner", "ensemble.id": skill.id }, body: skillInstructions(skill.body) });
    out.push({ name, source: "owner", id: skill.id, description, sha256: sha256(text), text });
  }
  return out;
}

export type SkillFolder = {
  /** The folder, absolute, and as the agent finds it from the run's folder (`.claude/skills`). */
  folder: string;
  rel: string;
  /** The skills in place for the turn: written now or left as they were. */
  skills: WrittenSkill[];
  /** The lines in the repository's exclude file that keep them out of git; empty outside a repository. */
  excluded: string[];
};

const MANIFEST_DIR = [".ensemble"] as const;
const MANIFEST_FILE = "skills.json";
const MANIFEST_SCHEMA = "ensemble.skills.v1";
const SKILL_NAME = /^(?:ensemble|owner|library)-[a-z0-9-]{1,80}$/;
/** Each skill folder (`.claude/skills`) → the folders Ensemble wrote there → the SHA-256 of the SKILL.md it wrote. */
type Manifest = Record<string, Record<string, string>>;
/** Each skill folder → its library skills' marks: `ensemble.source: "library"`, the skill's id and where its other files are. */
type LibraryMarks = Record<string, Record<string, { "ensemble.source": "library"; id: string | null; repo?: string; commit?: string; path?: string }>>;
/** The same folders → the files Ensemble wrote beside each SKILL.md → their git blob ids. */
type Siblings = Record<string, Record<string, Record<string, string>>>;

/** A path inside the skill folder: relative, `/` separated, no `.` or `..` part. */
const SIBLING_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\]{1,1024}$/;

/** Ensemble's record of the skill folders it wrote here; null when there is none (or it cannot be read). */
async function readManifest(root: string): Promise<{ folders: Manifest; files: Siblings; library: LibraryMarks } | null> {
  if (!(await isFolder(join(root, ...MANIFEST_DIR)))) return null;
  const text = await readRegular(join(root, ...MANIFEST_DIR, MANIFEST_FILE));
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text) as { schema?: unknown; folders?: unknown; files?: unknown; library?: unknown };
    if (parsed.schema !== MANIFEST_SCHEMA || typeof parsed.folders !== "object" || parsed.folders === null) return null;
    const out: Manifest = {};
    for (const [rel, names] of Object.entries(parsed.folders)) {
      if (typeof names !== "object" || names === null) continue;
      const kept = Object.entries(names).filter((entry): entry is [string, string] => SKILL_NAME.test(entry[0]) && typeof entry[1] === "string" && /^[0-9a-f]{64}$/.test(entry[1]));
      if (kept.length) out[rel] = Object.fromEntries(kept);
    }
    const files: Siblings = {};
    for (const [rel, names] of Object.entries(typeof parsed.files === "object" && parsed.files !== null ? parsed.files : {})) {
      for (const [name, paths] of Object.entries(typeof names === "object" && names !== null ? names : {})) {
        if (!out[rel]?.[name] || typeof paths !== "object" || paths === null) continue;
        const kept = Object.entries(paths).filter((entry): entry is [string, string] => SIBLING_PATH.test(entry[0]) && entry[0] !== "SKILL.md" && typeof entry[1] === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(entry[1]));
        if (kept.length) (files[rel] ??= {})[name] = Object.fromEntries(kept);
      }
    }
    const library = typeof parsed.library === "object" && parsed.library !== null && !Array.isArray(parsed.library) ? (parsed.library as LibraryMarks) : {};
    return { folders: out, files, library };
  } catch {
    return null;
  }
}

async function writeManifest(root: string, manifest: Manifest, files: Siblings, library: LibraryMarks): Promise<void> {
  const dir = await folderIn(root, MANIFEST_DIR);
  if (!dir) return;
  await writeSafely(dir, MANIFEST_FILE, `${JSON.stringify({ schema: MANIFEST_SCHEMA, folders: manifest, ...(Object.keys(files).length ? { files } : {}), ...(Object.keys(library).length ? { library } : {}) }, null, 2)}\n`);
  await excludeInGit(root, [`${MANIFEST_DIR.join("/")}/${MANIFEST_FILE}`], "Ensemble's record of the skills it wrote (Code tab)").catch(() => []);
}

/** The folders in the skill folder git tracks a file in, by name; null when git cannot tell. */
async function trackedIn(root: string, rel: string): Promise<Set<string> | null> {
  if (!(await repositoryOf(root))) return new Set();
  const listed = await git(root, ["-c", "core.fsmonitor=false", "ls-files", "-z", "--", rel]).catch(() => null);
  if (listed === null) return null;
  const names = new Set<string>();
  for (const path of listed.split("\0")) {
    if (path.startsWith(`${rel}/`)) names.add(path.slice(rel.length + 1).split("/")[0]!);
  }
  return names;
}

/** Ensemble's mark in the front matter of a SKILL.md it wrote (`skillFile`, `skillMdForFolder`). */
const MARK = /^ {2}ensemble\.source: "(?:bundled|owner|library)"$/m;

/** Whether a SKILL.md carries Ensemble's mark (and, given `id`, that skill's id) in its front matter. */
function marked(text: string, id: string | null): boolean {
  const yaml = frontMatterOf(text)?.yaml;
  return Boolean(yaml && MARK.test(yaml) && (!id || yaml.includes(`\n  ensemble.id: ${JSON.stringify(id)}`)));
}

/** A file's bytes, never through a link; null when it is not a regular file. */
async function readBytes(path: string): Promise<Buffer | null> {
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
  if (!handle) return null;
  try {
    return (await handle.stat()).isFile() ? await handle.readFile() : null;
  } finally {
    await handle.close();
  }
}

const blobOf = (bytes: Uint8Array, sha: string) => gitBlobSha(bytes, shaAlgorithm(sha));

/** Every file under `dir` by path, or null when a link is among them. */
async function filesUnder(dir: string, prefix = ""): Promise<string[] | null> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return null;
  const out: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) return null;
    if (entry.isDirectory()) {
      const inner = await filesUnder(join(dir, entry.name), rel);
      if (!inner) return null;
      out.push(...inner);
    } else out.push(rel);
  }
  return out;
}

/**
 * A skill folder as Ensemble left it, with its SKILL.md text: a real folder holding that file, with the
 * text Ensemble recorded writing (`sha`) or Ensemble's mark when there is no record at all, and only the
 * files beside it Ensemble recorded (`siblings`), each as it wrote it. Null for anything else: someone's
 * own, or Ensemble's changed since.
 */
async function asLeft(dir: string, sha: string | undefined, markCounts: boolean, siblings: Record<string, string> = {}, markedId: string | null = null): Promise<string | null> {
  if (!(await isFolder(dir))) return null;
  const entries = await filesUnder(dir);
  if (!entries) return null;
  for (const path of entries) {
    if (path === "SKILL.md" || /(?:^|\/)\.[^/]+\.[0-9a-f]+\.tmp$/.test(path)) continue;
    const want = siblings[path];
    const bytes = want ? await readBytes(join(dir, ...path.split("/"))) : null;
    if (!want || !bytes || (await blobOf(bytes, want)) !== want) return null;
  }
  const text = await readRegular(join(dir, "SKILL.md"));
  if (text === null) return null;
  if (sha) return sha256(text) === sha ? text : null;
  return markCounts ? (marked(text, null) ? text : null) : markedId && marked(text, markedId) ? text : null;
}

/**
 * The files beside a skill's SKILL.md, from this computer's copy of the owner's skills: each the bytes its
 * git blob id names, or left out. Files Ensemble wrote for an earlier turn and not wanted now go.
 */
async function writeSiblings(dir: string, wanted: readonly SkillSibling[], before: Record<string, string>): Promise<Record<string, string>> {
  const written: Record<string, string> = {};
  for (const file of wanted) {
    const parts = file.path.split("/");
    if (file.path === "SKILL.md" || !SIBLING_PATH.test(file.path)) continue;
    const parent = await folderIn(dir, parts.slice(0, -1));
    if (!parent) continue;
    const target = join(parent, parts[parts.length - 1]!);
    const current = await readBytes(target);
    if (current && (await blobOf(current, file.sha)) === file.sha) {
      written[file.path] = file.sha;
      continue;
    }
    if (current === null && (await lstat(target).then(() => true, () => false))) continue;
    const bytes = await readBytes(file.from);
    if (!bytes || (await blobOf(bytes, file.sha)) !== file.sha) continue;
    await writeSafely(parent, parts[parts.length - 1]!, bytes);
    written[file.path] = file.sha;
  }
  for (const path of Object.keys(before)) {
    if (path in written) continue;
    const parts = path.split("/");
    await rm(join(dir, ...parts), { force: true }).catch(() => undefined);
    // Folders it leaves empty go too; one with anything else in it stays.
    for (let depth = parts.length - 1; depth > 0; depth -= 1) {
      if (!(await rmdir(join(dir, ...parts.slice(0, depth))).then(() => true, () => false))) break;
    }
  }
  return written;
}

/**
 * Codex's settings for a skill (`agents/openai.yaml`: its card, its MCP servers): never copied into an
 * agent's folder. The manual-only policy it may hold is written into the SKILL.md instead.
 */
const NOT_FOR_AGENTS = /^agents\/openai\.ya?ml$/i;

/**
 * Gives each library skill of a turn the files beside its SKILL.md that this computer's copy of the
 * owner's skills in `root` holds (remote/skills.ts), by the skill's id, but `agents/openai.yaml`.
 * Skills without any are left as they are.
 */
export async function withStoredFiles(skills: readonly WrittenSkill[], root: string): Promise<WrittenSkill[]> {
  if (!skills.some((skill) => skill.id)) return [...skills];
  const copy = await readLocalCopy(root).catch(() => null);
  if (!copy?.spaces.size) return [...skills];
  return skills.map((skill) => {
    if (!skill.id) return skill;
    for (const space of copy.spaces.values()) {
      const stored = space.skills.find((row) => row.id === skill.id);
      const files = stored?.files?.filter((file) => file.ok && !NOT_FOR_AGENTS.test(file.path)) ?? [];
      if (!stored || !files.length) continue;
      const folder = skillFolderPath(copy, space, stored);
      return { ...skill, files: files.map((file) => ({ path: file.path, sha: file.sha, from: join(folder, ...file.path.split("/")) })) };
    }
    return skill;
  });
}

/**
 * Writes the skills into the agent's skill folder in `root` and keeps them out of git. A folder there
 * Ensemble did not write (by its record), one changed since, one git tracks and a link are left as they
 * are, and a skill whose name they hold is not given. Folders Ensemble wrote for an earlier turn that
 * are not wanted now are removed while they are as it left them. Nothing is written when nothing
 * changed, and nothing at all on a read-only turn. Null when the folder cannot take them here (a link
 * on the way, or the owner's own skill folder).
 */
export async function writeSkillFolder(root: string, engine: string, skills: readonly WrittenSkill[], options: { home?: string; readOnly?: boolean } = {}): Promise<SkillFolder | null> {
  if (options.readOnly) return null;
  const home = options.home ?? homedir();
  const parts = skillFolderOf(engine);
  const real = await realpath(root).catch(() => null);
  if (!real) return null;
  const target = join(real, ...parts);
  if (real === resolve(home) || skillRootsHere(home).some((own) => within(own, target))) return null;
  const rel = parts.join("/");
  const record = await readManifest(real);
  const manifest = record?.folders ?? null;
  const before = manifest?.[rel] ?? {};
  const filesBefore = record?.files[rel] ?? {};
  if (!skills.length && !Object.keys(before).length) return null;
  const folder = await folderIn(real, parts);
  if (!folder) return null;
  // When git cannot tell what it tracks, Ensemble changes no folder that is there.
  const tracked = await trackedIn(real, rel);
  const wanted = new Set(skills.map((skill) => skill.name));
  const now: Record<string, string> = {};
  const filesNow: Record<string, Record<string, string>> = {};
  for (const [name, sha] of Object.entries(before)) {
    if (wanted.has(name) || !tracked || tracked.has(name)) continue;
    if ((await asLeft(join(folder, name), sha, false, filesBefore[name])) !== null) await rm(join(folder, name), { recursive: true, force: true });
  }
  const written: WrittenSkill[] = [];
  for (const skill of skills) {
    if (!SKILL_NAME.test(skill.name) || tracked?.has(skill.name)) continue;
    let dir = join(folder, skill.name);
    if (await lstat(dir).then(() => true, () => false)) {
      // A library skill's folder an older runtime left out of the record (it knew only ensemble- and owner- folders) is
      // still Ensemble's when it carries the mark and this skill's id.
      const markedId = skill.source === "library" && !before[skill.name] ? skill.id : null;
      const text = tracked ? await asLeft(dir, before[skill.name], manifest === null, filesBefore[skill.name], markedId) : null;
      if (text === null) continue;
      if (text !== skill.text) await writeSafely(dir, "SKILL.md", skill.text);
    } else {
      const made = await folderIn(folder, [skill.name]);
      if (!made) continue;
      dir = made;
      await writeSafely(made, "SKILL.md", skill.text);
    }
    now[skill.name] = sha256(skill.text);
    const siblings = skill.files?.length || filesBefore[skill.name] ? await writeSiblings(dir, skill.files ?? [], filesBefore[skill.name] ?? {}) : {};
    if (Object.keys(siblings).length) filesNow[skill.name] = siblings;
    written.push(skill);
  }
  const marks: LibraryMarks[string] = {};
  for (const skill of written) {
    if (skill.source === "library") marks[skill.name] = { "ensemble.source": "library", id: skill.id, ...(skill.origin ?? {}) };
  }
  const library: LibraryMarks = { ...(record?.library ?? {}) };
  if (Object.keys(marks).length) library[rel] = marks;
  else delete library[rel];
  if (JSON.stringify(now) !== JSON.stringify(before) || JSON.stringify(filesNow) !== JSON.stringify(filesBefore) || JSON.stringify(library) !== JSON.stringify(record?.library ?? {})) {
    const next: Manifest = { ...(manifest ?? {}) };
    const nextFiles: Siblings = { ...(record?.files ?? {}) };
    if (Object.keys(now).length) next[rel] = now;
    else delete next[rel];
    if (Object.keys(filesNow).length) nextFiles[rel] = filesNow;
    else delete nextFiles[rel];
    await writeManifest(real, next, nextFiles, library);
  }
  const excluded = written.length ? await excludeInGit(real, written.map((skill) => `${rel}/${skill.name}/`), "Ensemble's skills for the agent (Code tab)").catch(() => []) : [];
  return { folder, rel, skills: written, excluded };
}
