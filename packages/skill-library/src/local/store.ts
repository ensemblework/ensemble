/**
 * The local copy of the owner's skills (docs/26 §3): `<data>/skills/`, shared by the CLI and the desktop
 * app's runtime. Per space a `manifest.json`, each skill's `SKILL.md` in `<kind>/<slug>/` and, for a
 * library skill, the files of its source fetched from GitHub at its commit. Only Ensemble writes here.
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import type { SkillKind, SkillManifestEntry } from "@ensemble/shared-types/skills";

export const STORE_SCHEMA = "ensemble.skills.v1";
export const STORE_FOLDER = "skills";
export const INDEX_FILE = "index.json";
export const SPACE_MANIFEST = "manifest.json";
export const USAGE_FILE = "usage.json";
export const LOCK_FILE = ".sync.lock";
/** A lock written on another computer (a shared home folder) older than this is from a sync that died. */
const LOCK_STALE_MS = 10 * 60_000;
/** No sync runs this long: a lock this old is taken over even when its pid is alive (a pid reused since). */
const LOCK_MAX_MS = 60 * 60_000;
/** Taking over a stale lock takes milliseconds; a marker older than this is from a process that died doing it. */
const TAKEOVER_STALE_MS = 30_000;

/** `bridge`: an editor key (`ensemble mcp`); `device`: this computer's runtime. */
export type SyncVia = "bridge" | "device";

/** One file of a library skill's source as it is on this computer. */
export type LocalFile = {
  path: string;
  /** The git blob id it must have. */
  sha: string;
  size: number;
  ok: boolean;
  reason?: string;
  /** A failure that may pass later (the network, GitHub busy): tried again on a later sync. */
  retry?: boolean;
  at?: string;
};

export type LocalSkill = SkillManifestEntry & {
  /** `<kind>/<folder>`, inside the space's folder. */
  folder: string;
  files?: LocalFile[];
};

export type LocalSpace = {
  schema: typeof STORE_SCHEMA;
  spaceId: string;
  name?: string;
  findSkills: boolean;
  default?: boolean;
  syncedAt: string;
  skills: LocalSkill[];
};

/** What one credential (this computer's device token, or one editor key) last listed. */
export type LocalCredential = {
  /** The manifest's ETag, saved only when every body arrived. */
  etag?: string;
  /** The spaces its manifest listed: the copy keeps a space while any credential lists it. */
  spaces: string[];
  /** The space its manifest marked as its own. */
  home?: string;
  /** When it last synced or was told nothing changed. */
  at: string;
};

export type LocalIndex = {
  schema: typeof STORE_SCHEMA;
  apiBase: string;
  /** By `credentialKey`. */
  credentials: Record<string, LocalCredential>;
  /** Every space the copy holds: those the credentials list. */
  spaces: string[];
  syncedAt: string;
  checkedAt: string;
};

/** A credential that has not synced for this long no longer keeps its spaces in the copy. */
export const CREDENTIAL_TTL_MS = 30 * 24 * 60 * 60_000;

/**
 * Which credential a sync is for: `device` for this computer's runtime (one pairing per computer), else
 * `bridge:` and a hash of the editor key, so keys of different reach or accounts keep their own spaces.
 */
export function credentialKey(via: SyncVia, authorization: string | undefined): string {
  return via === "device" ? "device" : `bridge:${createHash("sha256").update(authorization ?? "", "utf8").digest("hex").slice(0, 16)}`;
}

export type LocalUsage = Record<string, { count: number; lastAt: string }>;

export const SPACE_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const KINDS: readonly SkillKind[] = ["learned", "library"];

export const skillsRoot = (dataHome: string) => join(dataHome, STORE_FOLDER);

/** A folder name for a skill: its slug as safe characters, made unique with its id when two collide. */
export function folderName(slug: string, id: string, taken: ReadonlySet<string>): string {
  const base = slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "skill";
  if (!taken.has(base)) return base;
  const suffix = id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "x";
  let name = `${base.slice(0, 70)}-${suffix}`;
  for (let n = 2; taken.has(name); n += 1) name = `${base.slice(0, 66)}-${suffix}-${n}`;
  return name;
}

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;

/** Why a file of a skill's source cannot be written here, or null. Paths are already relative and inside it. */
export function unwritablePath(path: string): string | null {
  for (const part of path.split("/")) {
    if (/[<>:"|?*\\]/.test(part) || /[\u0000-\u001f]/.test(part)) return "Its name has characters this computer does not allow.";
    if (RESERVED.test(part) || /[. ]$/.test(part)) return "Its name is reserved on some computers.";
  }
  return null;
}

/** The git blob id of a file's bytes (SHA-1, or SHA-256 for a repository that uses it). */
export function blobSha(bytes: Uint8Array, algorithm: "sha1" | "sha256" = "sha1"): string {
  return createHash(algorithm).update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");
}

export const sha256Text = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

async function kindOf(path: string): Promise<"dir" | "file" | "link" | "other" | null> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return "link";
    if (info.isDirectory()) return "dir";
    return info.isFile() ? "file" : "other";
  } catch {
    return null;
  }
}

/**
 * The store's folder, made when missing. Refused when it is a link: Ensemble writes only into a real
 * folder of its own.
 */
export async function openRoot(root: string): Promise<void> {
  const kind = await kindOf(root);
  if (kind === "link" || kind === "file" || kind === "other") throw new Error(`${root} is not a folder Ensemble made: skills are not saved through it.`);
  if (!kind) await mkdir(root, { recursive: true, mode: 0o700 });
}

/**
 * A folder inside the store, each part a real folder: a link or a file in the way is removed (the store
 * is Ensemble's own), so nothing is ever written through a link out of it.
 */
export async function safeDir(root: string, parts: readonly string[]): Promise<string> {
  let at = root;
  for (const part of parts) {
    if (!part || part === "." || part === "..") throw new Error("A path inside the skills folder was not valid.");
    at = join(at, part);
    const kind = await kindOf(at);
    if (kind === "dir") continue;
    if (kind) await rm(at, { force: true });
    try {
      await mkdir(at, { mode: 0o700 });
    } catch (error) {
      // Made by another write a moment ago.
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || (await kindOf(at)) !== "dir") throw error;
    }
  }
  return at;
}

/** Writes a file inside the store in one step: a reader sees the old text or the new, never half. */
export async function writeInStore(root: string, parts: readonly string[], data: string | Uint8Array, mode = 0o600): Promise<void> {
  const dir = await safeDir(root, parts.slice(0, -1));
  const name = parts[parts.length - 1]!;
  const target = join(dir, name);
  if ((await kindOf(target)) === "dir") await rm(target, { recursive: true, force: true });
  const temp = join(dir, `.${name}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`);
  await writeFile(temp, data, { mode });
  try {
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

export async function writeJsonInStore(root: string, parts: readonly string[], value: unknown): Promise<void> {
  await writeInStore(root, parts, `${JSON.stringify(value, null, 2)}\n`);
}

/** True when the file is there and a regular file. */
export async function isFile(path: string): Promise<boolean> {
  return (await kindOf(path)) === "file";
}

/** Removes what is in `dir` and not kept (paths relative to it), without following links; empty folders go too. */
export async function pruneTree(dir: string, keep: ReadonlySet<string>, prefix = ""): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return false;
  let left = 0;
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      if (await pruneTree(path, keep, rel)) left += 1;
      else await rm(path, { recursive: true, force: true });
    } else if (entry.isFile() && keep.has(rel)) {
      left += 1;
    } else {
      await rm(path, { force: true });
    }
  }
  return left > 0;
}

type LockRecord = { pid: number; host: string; at: number };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * One sync at a time per computer (the runtime, and each editor's `ensemble mcp`). Null when another is
 * under way. A lock of this computer is taken over only once its process is gone (or after an hour); one
 * written elsewhere, or that cannot be read, after it is old.
 */
export async function takeSyncLock(root: string, now = Date.now()): Promise<(() => Promise<void>) | null> {
  const path = join(root, LOCK_FILE);
  const mine: LockRecord = { pid: process.pid, host: hostname(), at: now };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, "wx", 0o600);
      await handle.writeFile(JSON.stringify(mine));
      await handle.close();
      return async () => {
        const held = await readJson<LockRecord>(path);
        if (held?.pid === mine.pid && held.at === mine.at) await rm(path, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const text = await readFile(path, "utf8").catch(() => null);
      if (text === null) continue;
      const held = parseLock(text);
      const age = held ? now - held.at : now - (await stat(path).then((info) => info.mtimeMs, () => now));
      const stale = !held ? age > 10_000 : held.host === mine.host ? !alive(held.pid) || age > LOCK_MAX_MS : age > LOCK_STALE_MS;
      if (!stale || !(await takeOver(path, text))) return null;
    }
  }
  return null;
}

function parseLock(text: string): LockRecord | null {
  try {
    const held = JSON.parse(text) as LockRecord | null;
    return typeof held?.pid === "number" && typeof held.at === "number" ? held : null;
  } catch {
    return null;
  }
}

/**
 * Removes a stale lock for one process only: the one that creates the takeover marker, and only while the
 * lock is still the text it judged stale (not one another process wrote since). False when another is taking over.
 */
async function takeOver(path: string, judged: string): Promise<boolean> {
  const marker = `${path}.takeover`;
  try {
    await (await open(marker, "wx", 0o600)).close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // A takeover that died part way is cleared for the next attempt.
    const age = Date.now() - (await stat(marker).then((info) => info.mtimeMs, () => Date.now()));
    if (age > TAKEOVER_STALE_MS) await rm(marker, { force: true });
    return false;
  }
  try {
    const text = await readFile(path, "utf8").catch(() => null);
    if (text !== judged) return text === null;
    await rm(path, { force: true });
    return true;
  } finally {
    await rm(marker, { force: true });
  }
}
