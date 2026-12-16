/**
 * Skills as the MCP skills extension serves them (`io.modelcontextprotocol/skills`, SEP-2640; docs/CONTEXT_BRIDGE.md
 * §5.6): each skill a folder of files with their bytes and SHA-256, its SKILL.md written as an agent's skill folder
 * gets it (`skillMdForFolder`: `name` set to the folder's, keys that run something left out, a manual-only skill
 * marked `disable-model-invocation`). Read from the computer's copy of the owner's skills and from this install's
 * `share/skills`, with no network.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { frontMatterOf, manualOnlyIn, readFrontMatter, skillMdForFolder, type YamlMap } from "../skill-md.js";
import { skillFolderPath, type LocalCopy } from "./read.js";
import { sharedSkillFolder, type SharedSkills } from "./ensemble.js";
import type { LocalSpace } from "./store.js";

/** At most this many files in one skill, the extension's limit. */
export const SERVED_FILES_MAX = 512;
/** At most this many bytes in one skill, all its files together, the extension's limit. */
export const SERVED_BYTES_MAX = 16 * 1024 * 1024;

export type ServedFile = {
  /** Relative to the skill's folder, with `/`. */
  path: string;
  mimeType: string;
  bytes: Uint8Array;
  /** Lower-case hex SHA-256 of `bytes`. */
  sha256: string;
};

export type ServedSkill = {
  /**
   * Where the skill is under `skill://`: `<kind>/<folder>` for the owner's (`learned/…`, `library/…`, the folder its
   * copy keeps it in), `ensemble/<name>` for Ensemble's own. The last part is its `name`.
   */
  path: string;
  name: string;
  /** Its front matter as read back from the SKILL.md served. */
  frontmatter: YamlMap;
  kind: "learned" | "library" | "ensemble";
  /** SKILL.md first. */
  files: ServedFile[];
};

const TEXT_TYPES: Readonly<Record<string, string>> = {
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".csv": "text/csv",
  ".html": "text/html",
  ".xml": "application/xml",
  ".py": "text/x-python",
  ".sh": "text/x-shellscript",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".ts": "text/x-typescript",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

/** The media type a file is served with, from its extension; `application/octet-stream` when unknown. */
export function servedMimeType(path: string): string {
  return TEXT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const served = (path: string, bytes: Uint8Array): ServedFile => ({ path, mimeType: servedMimeType(path), bytes, sha256: sha256(bytes) });

/**
 * The SKILL.md served for a skill in the folder `name`: its own front matter kept as an agent's folder keeps it, or,
 * for a text without front matter (most learned skills), the skill's name and description from Ensemble put on top.
 * Null when neither gives a description.
 */
export function servedSkillMd(source: string, name: string, description: string, options: { kind: ServedSkill["kind"]; manualOnly?: boolean }): string | null {
  const extra = { "ensemble-kind": options.kind };
  const manualOnly = options.manualOnly === true || manualOnlyIn(source);
  const own = skillMdForFolder(source, name, extra, { manualOnly });
  if (own !== null) return own;
  if (!description.trim()) return null;
  const body = frontMatterOf(source)?.body ?? source.replace(/^﻿/, "");
  return skillMdForFolder(["---", `name: ${JSON.stringify(name)}`, `description: ${JSON.stringify(description)}`, "---", "", body].join("\n"), name, extra, { manualOnly });
}

function skillOf(path: string, kind: ServedSkill["kind"], text: string, others: ServedFile[]): ServedSkill | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const frontmatter = readFrontMatter(text)?.map;
  if (!frontmatter) return null;
  const files = [served("SKILL.md", new TextEncoder().encode(text)), ...others];
  if (files.length > SERVED_FILES_MAX || files.reduce((sum, file) => sum + file.bytes.byteLength, 0) > SERVED_BYTES_MAX) return null;
  return { path, name, frontmatter, kind, files };
}

async function bytesOf(path: string): Promise<Uint8Array | null> {
  return readFile(path).then((buffer) => new Uint8Array(buffer), () => null);
}

/**
 * The owner's skills of one space of the copy, by path (a listing pages in a steady order), with a library skill's
 * files that arrived. A skill whose SKILL.md is missing is left out.
 */
export async function servedLocalSkills(copy: LocalCopy, space: LocalSpace): Promise<ServedSkill[]> {
  const out: ServedSkill[] = [];
  for (const skill of space.skills) {
    const folder = skillFolderPath(copy, space, skill);
    const source = await readFile(join(folder, "SKILL.md"), "utf8").catch(() => null);
    if (source === null) continue;
    const name = skill.folder.slice(skill.folder.lastIndexOf("/") + 1);
    const text = servedSkillMd(source, name, skill.description, { kind: skill.kind, manualOnly: skill.manualOnly });
    if (text === null) continue;
    const others: ServedFile[] = [];
    for (const file of (skill.files ?? []).filter((row) => row.ok && row.path !== "SKILL.md")) {
      const bytes = await bytesOf(join(folder, ...file.path.split("/")));
      if (bytes) others.push(served(file.path, bytes));
    }
    const read = skillOf(skill.folder, skill.kind, text, others);
    if (read) out.push(read);
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Ensemble's own skills of `shared` that `reader` reads (`agent`), with their references. */
export async function servedSharedSkills(shared: SharedSkills, reader = "agent"): Promise<ServedSkill[]> {
  const out: ServedSkill[] = [];
  for (const skill of shared.skills.filter((row) => row.audience.includes(reader))) {
    const folder = sharedSkillFolder(shared, skill);
    const source = await readFile(join(folder, "SKILL.md"), "utf8").catch(() => null);
    if (source === null) continue;
    const text = servedSkillMd(source, skill.name, skill.description, { kind: "ensemble" });
    if (text === null) continue;
    const others: ServedFile[] = [];
    for (const file of skill.files.filter((row) => row.path !== "SKILL.md")) {
      const bytes = await bytesOf(join(folder, ...file.path.split("/")));
      if (bytes) others.push(served(file.path, bytes));
    }
    const read = skillOf(`ensemble/${skill.name}`, "ensemble", text, others);
    if (read) out.push(read);
  }
  return out;
}
