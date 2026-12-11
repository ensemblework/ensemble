/**
 * Clean-up of the skill folders older releases wrote into run folders (docs/04 §2.3): a Code tab turn once copied
 * Ensemble's skills and the thread's into the agent's skill folder there (`.claude/skills/ensemble-planning`,
 * `.github/skills/owner-…`, `library-…`), kept a record of them in `.ensemble/skills.json` and kept them out of git
 * with lines in `.git/info/exclude`. Agents are now pointed to the skills where they are (workspace/run-skills.ts), so
 * those folders go: as a Code tab turn starts in its folder, as the runtime starts for every folder its runs used, and
 * with `ensemble skills prune` (docs/26).
 *
 * Only a folder the record lists goes, and only while it is as Ensemble left it: its SKILL.md with the text the record
 * hashed and no file beside it but those it recorded, each with its git blob id. A folder someone changed since, one git
 * tracks, a link, a skill folder of the agents' own (the home folder's) and anything the record does not list stay as they
 * are. Then the record and the exclude lines Ensemble added for what went. A record git tracks is the repository's, not
 * Ensemble's: it and everything it lists stay as they are.
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, rm, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Prisma, PrismaClient } from "@prisma/client";
import { gitBlobSha, shaAlgorithm } from "@ensemble/skill-library/github";
import { git } from "../lib/git.js";
import { within } from "./guard.js";
import { isFolder, readRegular, repositoryOf, writeSafely } from "./run-files.js";
import { skillRootsHere } from "./engines/skills.js";

/** The agents' project skill folders a turn wrote into, by engine (research/12 §2): the only ones a record may name. */
export const SKILL_FOLDERS: readonly string[] = [".claude/skills", ".agents/skills", ".github/skills", ".cursor/skills", ".gemini/skills", ".opencode/skills", ".grok/skills", ".qwen/skills", ".vibe/skills"];

const RECORD_DIR = ".ensemble";
const RECORD_FILE = "skills.json";
const RECORD_SCHEMA = "ensemble.skills.v1";
/** The folder names Ensemble gave the skills it wrote. */
const SKILL_NAME = /^(?:ensemble|owner|library)-[a-z0-9-]{1,80}$/;
/** A path inside a skill folder: relative, `/` separated, no `.` or `..` part. */
const SIBLING_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\]{1,1024}$/;
/** The headings Ensemble wrote above its lines in `.git/info/exclude`. */
const EXCLUDE_HEADINGS = new Set(["# Ensemble's skills for the agent (Code tab)", "# Ensemble's record of the skills it wrote (Code tab)"]);

/** Each skill folder (`.claude/skills`) → the folders Ensemble wrote there → the SHA-256 of the SKILL.md it wrote. */
type Folders = Record<string, Record<string, string>>;
/** The same folders → the files Ensemble wrote beside each SKILL.md → their git blob ids. */
type Siblings = Record<string, Record<string, Record<string, string>>>;
type SkillRecord = { folders: Folders; files: Siblings; library: Record<string, Record<string, unknown>> };

/** What one folder's clean-up did: the skill folders that went (`.claude/skills/ensemble-planning`), those that stayed, and the record. */
export type LeftoverReport = { folder: string; removed: string[]; kept: string[]; record: "removed" | "kept" };

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The record of what Ensemble wrote in `root`; null when there is none, or it is not one Ensemble wrote. */
async function readRecord(root: string): Promise<SkillRecord | null> {
  if (!(await isFolder(join(root, RECORD_DIR)))) return null;
  const text = await readRegular(join(root, RECORD_DIR, RECORD_FILE));
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text) as { schema?: unknown; folders?: unknown; files?: unknown; library?: unknown };
    if (parsed.schema !== RECORD_SCHEMA || typeof parsed.folders !== "object" || parsed.folders === null) return null;
    const folders: Folders = {};
    for (const [rel, names] of Object.entries(parsed.folders)) {
      if (typeof names !== "object" || names === null) continue;
      const kept = Object.entries(names).filter((entry): entry is [string, string] => SKILL_NAME.test(entry[0]) && typeof entry[1] === "string" && /^[0-9a-f]{64}$/.test(entry[1]));
      if (kept.length) folders[rel] = Object.fromEntries(kept);
    }
    const files: Siblings = {};
    for (const [rel, names] of Object.entries(typeof parsed.files === "object" && parsed.files !== null ? parsed.files : {})) {
      for (const [name, paths] of Object.entries(typeof names === "object" && names !== null ? names : {})) {
        if (!folders[rel]?.[name] || typeof paths !== "object" || paths === null) continue;
        const kept = Object.entries(paths).filter((entry): entry is [string, string] => SIBLING_PATH.test(entry[0]) && entry[0] !== "SKILL.md" && typeof entry[1] === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(entry[1]));
        if (kept.length) (files[rel] ??= {})[name] = Object.fromEntries(kept);
      }
    }
    const library = typeof parsed.library === "object" && parsed.library !== null && !Array.isArray(parsed.library) ? (parsed.library as SkillRecord["library"]) : {};
    return { folders, files, library };
  } catch {
    return null;
  }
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

/** Whether a skill folder is as Ensemble left it: its SKILL.md with the recorded text, and only the recorded files beside it, unchanged. */
async function asLeft(dir: string, sha: string, siblings: Record<string, string> = {}): Promise<boolean> {
  if (!(await isFolder(dir))) return false;
  const entries = await filesUnder(dir);
  if (!entries) return false;
  for (const path of entries) {
    // A file the old writer left half written (`.SKILL.md.<hex>.tmp`) is its own.
    if (path === "SKILL.md" || /(?:^|\/)\.[^/]+\.[0-9a-f]+\.tmp$/.test(path)) continue;
    const want = siblings[path];
    const bytes = want ? await readBytes(join(dir, ...path.split("/"))) : null;
    if (!want || !bytes || (await gitBlobSha(bytes, shaAlgorithm(want))) !== want) return false;
  }
  const text = await readRegular(join(dir, "SKILL.md"));
  return text !== null && sha256(text) === sha;
}

/**
 * Whether `root` is in a repository git can read ("repo"), in none ("none"), or under a `.git` that cannot be followed
 * (a worktree whose repository moved, a broken `gitdir:` line): "unknown", where nothing is touched.
 */
async function gitStateOf(root: string): Promise<"repo" | "none" | "unknown"> {
  if (await repositoryOf(root)) return "repo";
  for (let at = resolve(root); ; at = dirname(at)) {
    if (await lstat(join(at, ".git")).then(() => true, () => false)) return "unknown";
    if (dirname(at) === at) return "none";
  }
}

/** The folders in the skill folder git tracks a file in, by name; null when git cannot tell. */
async function trackedIn(root: string, rel: string): Promise<Set<string> | null> {
  const state = await gitStateOf(root);
  if (state !== "repo") return state === "none" ? new Set() : null;
  const listed = await git(root, ["-c", "core.fsmonitor=false", "ls-files", "-z", "--", rel]).catch(() => null);
  if (listed === null) return null;
  const names = new Set<string>();
  for (const path of listed.split("\0")) if (path.startsWith(`${rel}/`)) names.add(path.slice(rel.length + 1).split("/")[0]!);
  return names;
}

/** Whether git tracks the record in `root` (someone committed it), or cannot tell (`gitStateOf`): then it is not Ensemble's to change. */
async function recordTracked(root: string): Promise<boolean> {
  const state = await gitStateOf(root);
  if (state !== "repo") return state === "unknown";
  const listed = await git(root, ["-c", "core.fsmonitor=false", "ls-files", "-z", "--", `${RECORD_DIR}/${RECORD_FILE}`]).catch(() => null);
  return listed === null || listed.length > 0;
}

/** `root/<rel>` when every part of it is a real folder (never a link); "missing" when it is not there; null for anything else. */
async function realFolder(root: string, rel: string): Promise<string | "missing" | null> {
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    const info = await lstat(at).catch(() => null);
    if (!info) return "missing";
    if (!info.isDirectory() || info.isSymbolicLink()) return null;
  }
  return at;
}

/** Takes the lines Ensemble added for these patterns out of the repository's exclude file, with a heading left with none. */
async function unexclude(root: string, patterns: readonly string[]): Promise<void> {
  if (!patterns.length) return;
  const repo = await repositoryOf(root);
  if (!repo) return;
  const prefix = relative(repo.top, resolve(root)).split(sep).filter(Boolean).join("/");
  const gone = new Set(patterns.map((pattern) => `/${prefix ? `${prefix}/` : ""}${pattern}`));
  const info = join(repo.common, "info");
  const text = await readRegular(join(info, "exclude"));
  if (text === null) return;
  const lines = text.split("\n").filter((line) => !gone.has(line.trim()));
  const kept = lines.filter((line, at) => {
    if (!EXCLUDE_HEADINGS.has(line.trim())) return true;
    const next = lines[at + 1]?.trim() ?? "";
    return next !== "" && !next.startsWith("#");
  });
  const out = kept.join("\n");
  if (out !== text) await writeSafely(info, "exclude", out);
}

/**
 * Takes out the skill folders an older Ensemble wrote in `root` that are still as it left them, then their lines in the
 * record and the exclude file; the record goes when nothing it lists is left. Null when `root` has no record Ensemble wrote.
 */
export async function pruneSkillLeftovers(root: string, options: { home?: string } = {}): Promise<LeftoverReport | null> {
  const given = resolve(options.home ?? homedir());
  const home = await realpath(given).catch(() => given);
  const real = await realpath(root).catch(() => null);
  if (!real || real === home || real === given) return null;
  const record = await readRecord(real);
  if (!record || (await recordTracked(real))) return null;
  const own = skillRootsHere(home);
  const removed: string[] = [];
  const kept: string[] = [];
  /** Exclude patterns of what is gone: removed now, or no longer there. */
  const gone: string[] = [];
  const folders: Folders = {};
  for (const [rel, names] of Object.entries(record.folders)) {
    const folder = SKILL_FOLDERS.includes(rel) ? await realFolder(real, rel) : null;
    // A folder the record should not name, one reached through a link, or an agent's own skill folder: left as it is.
    if (folder === null || (folder !== "missing" && own.some((path) => within(path, folder)))) {
      folders[rel] = names;
      kept.push(...Object.keys(names).map((name) => `${rel}/${name}`));
      continue;
    }
    const tracked = folder === "missing" ? new Set<string>() : await trackedIn(real, rel);
    for (const [name, sha] of Object.entries(names)) {
      const dir = folder === "missing" ? null : join(folder, name);
      const there = dir ? await lstat(dir).then(() => true, () => false) : false;
      if (!there) {
        gone.push(`${rel}/${name}/`);
        continue;
      }
      // Git tracks it (someone committed it), or git cannot tell: it is not Ensemble's to take out.
      if (!tracked || tracked.has(name) || !(await asLeft(dir!, sha, record.files[rel]?.[name]))) {
        (folders[rel] ??= {})[name] = sha;
        kept.push(`${rel}/${name}`);
        continue;
      }
      await rm(dir!, { recursive: true, force: true });
      removed.push(`${rel}/${name}`);
      gone.push(`${rel}/${name}/`);
    }
    // The skill folder and the folder above it go when nothing is left in them (Ensemble made them for its skills).
    if (folder !== "missing" && !folders[rel]) {
      const parts = rel.split("/");
      for (let depth = parts.length; depth > 0; depth -= 1) {
        if (!(await rmdir(join(real, ...parts.slice(0, depth))).then(() => true, () => false))) break;
      }
    }
  }
  const recordGone = !Object.keys(folders).length;
  if (recordGone) {
    await rm(join(real, RECORD_DIR, RECORD_FILE), { force: true });
    await rmdir(join(real, RECORD_DIR)).catch(() => undefined);
  } else if (removed.length || gone.length) {
    const files = Object.fromEntries(Object.entries(record.files).flatMap(([rel, names]) => {
      const left = Object.fromEntries(Object.entries(names).filter(([name]) => folders[rel]?.[name]));
      return Object.keys(left).length ? [[rel, left]] : [];
    }));
    const library = Object.fromEntries(Object.entries(record.library).flatMap(([rel, marks]) => {
      const left = Object.fromEntries(Object.entries(typeof marks === "object" && marks !== null ? marks : {}).filter(([name]) => folders[rel]?.[name]));
      return Object.keys(left).length ? [[rel, left]] : [];
    }));
    await writeSafely(join(real, RECORD_DIR), RECORD_FILE, `${JSON.stringify({ schema: RECORD_SCHEMA, folders, ...(Object.keys(files).length ? { files } : {}), ...(Object.keys(library).length ? { library } : {}) }, null, 2)}\n`);
  }
  await unexclude(real, [...gone, ...(recordGone ? [`${RECORD_DIR}/${RECORD_FILE}`] : [])]).catch(() => undefined);
  return { folder: real, removed, kept, record: recordGone ? "removed" : "kept" };
}

type Db = PrismaClient | Prisma.TransactionClient;

/** At most this many folders are looked at as the runtime starts: those of its newest runs. */
const KNOWN_FOLDERS = 5000;

/** The folders this computer's runs used (`WorkspaceJob.repoPath`), newest first, each once. */
export async function knownRunFolders(db: Db): Promise<string[]> {
  const rows = await db.workspaceJob.findMany({ where: { repoPath: { not: "" } }, orderBy: { createdAt: "desc" }, select: { repoPath: true }, take: KNOWN_FOLDERS * 4 });
  return [...new Set(rows.map((row) => row.repoPath!).filter(Boolean))].slice(0, KNOWN_FOLDERS);
}

/** Every folder this computer's runs used that holds a record of skills Ensemble wrote: each cleaned up (`pruneSkillLeftovers`). */
export async function pruneKnownLeftovers(db: Db, options: { home?: string } = {}): Promise<LeftoverReport[]> {
  const reports: LeftoverReport[] = [];
  const seen = new Set<string>();
  for (const folder of await knownRunFolders(db)) {
    if (!(await stat(join(folder, RECORD_DIR, RECORD_FILE)).then((info) => info.isFile(), () => false))) continue;
    const real = await realpath(folder).catch(() => null);
    if (!real || seen.has(real)) continue;
    seen.add(real);
    const report = await pruneSkillLeftovers(real, options).catch(() => null);
    if (report) reports.push(report);
  }
  return reports;
}
