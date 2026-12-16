/**
 * Keeps the local copy in step with Ensemble (docs/26 §3.1) with one conditional request: the manifest
 * with `If-None-Match`, answered `304` when nothing changed. Only bodies whose SHA-256 changed are
 * fetched, one request each; a library skill's other files come from raw.githubusercontent.com at
 * the skill's pinned commit, each checked against its git blob id (never from Ensemble's server).
 */
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { SKILL_BODY_MAX, SKILL_FILES_BYTES_MAX, SKILL_FILES_MAX, SkillManifest, type SkillManifestEntry } from "@ensemble/shared-types/skills";
import { gitBlobSha, shaAlgorithm } from "../github.js";
import {
  folderName,
  INDEX_FILE,
  isFile,
  KINDS,
  LOCK_FILE,
  openRoot,
  pruneTree,
  readJson,
  sha256Text,
  SPACE_ID,
  SPACE_MANIFEST,
  STORE_SCHEMA,
  takeSyncLock,
  unwritablePath,
  writeInStore,
  writeJsonInStore,
  CREDENTIAL_TTL_MS,
  credentialKey,
  type LocalCredential,
  type LocalFile,
  type LocalIndex,
  type LocalSkill,
  type LocalSpace,
  type SyncVia,
  USAGE_FILE,
  USAGE_REPORT_FILE,
} from "./store.js";

export const RAW_BASE = "https://raw.githubusercontent.com";
/** A file that failed for a reason that may pass is tried again after this long. */
const RETRY_FILE_MS = 30 * 60_000;
const BODY_PARALLEL = 4;
const FILE_PARALLEL = 6;

export const SYNC_PATHS: Record<SyncVia, { manifest: string; body: (id: string) => string }> = {
  bridge: { manifest: "/api/bridge/skills/manifest", body: (id) => `/api/bridge/skills/${encodeURIComponent(id)}/body` },
  device: { manifest: "/api/devices/self/skills/manifest", body: (id) => `/api/devices/self/skills/${encodeURIComponent(id)}/body` },
};

export type SyncOptions = {
  /** `<data>/skills`. */
  root: string;
  apiBase: string;
  via: SyncVia;
  /** The credential: `{ authorization: "Bearer …" }`. */
  headers: Record<string, string>;
  fetch?: typeof fetch;
  rawBase?: string;
  now?: () => Date;
  timeoutMs?: number;
};

export type SyncResult = {
  /** `unavailable`: this Ensemble has no skills manifest for this credential (an older server, or Skills off). */
  status: "unchanged" | "updated" | "busy" | "unavailable" | "failed";
  skills: number;
  /** Bodies fetched from Ensemble. */
  bodies: number;
  removed: number;
  files: { fetched: number; failed: number };
  findSkills?: boolean;
  error?: string;
  /** Ensemble refused the credential (401 or 403): a key revoked or made for less. */
  refused?: true;
};

class SyncError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function pool<T>(items: readonly T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  }));
}

/** Up to `max` bytes of a response; more is refused before it is all read. */
async function boundedBytes(response: Response, max: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw new Error("It is larger than its listed size.");
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error("It is larger than its listed size.");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

function rawUrl(base: string, source: { repo: string; commit: string; path: string }, file: string): string {
  const path = [...(source.path === "." ? [] : source.path.split("/")), ...file.split("/")].map(encodeURIComponent).join("/");
  return `${base}/${source.repo}/${source.commit}/${path}`;
}

type Github = Extract<NonNullable<SkillManifestEntry["source"]>, { kind: "github" }>;
const githubOf = (entry: SkillManifestEntry): Github | null => (entry.source?.kind === "github" ? entry.source : null);

/**
 * Every space this credential listed is on disk with its manifest and every SKILL.md; one missing means
 * the copy is fetched again in full rather than trusted on a `304`.
 */
async function wholeCopy(root: string, ids: readonly string[], spaces: ReadonlyMap<string, LocalSpace>): Promise<boolean> {
  for (const id of ids) {
    const space = spaces.get(id);
    if (!space) return false;
    for (const skill of space.skills) if (!(await isFile(join(root, space.spaceId, ...skill.folder.split("/"), "SKILL.md")))) return false;
  }
  return true;
}

/** The index as this server's, with credentials that synced lately; null when it is another server's or older. */
function indexOf(index: LocalIndex | null, apiBase: string, now: number): LocalIndex | null {
  if (index?.schema !== STORE_SCHEMA || index.apiBase !== apiBase || typeof index.credentials !== "object" || index.credentials === null) return null;
  const credentials = Object.fromEntries(Object.entries(index.credentials).filter(([, row]) => Array.isArray(row?.spaces) && now - Date.parse(row.at) < CREDENTIAL_TTL_MS));
  return { ...index, credentials };
}

/** The spaces any credential lists, in order. */
const listedBy = (credentials: Record<string, LocalCredential>) => [...new Set(Object.values(credentials).flatMap((row) => row.spaces))];

export async function readLocalSpaces(root: string, ids: readonly string[]): Promise<Map<string, LocalSpace>> {
  const out = new Map<string, LocalSpace>();
  for (const id of ids) {
    if (!SPACE_ID.test(id)) continue;
    const space = await readJson<LocalSpace>(join(root, id, SPACE_MANIFEST));
    if (space?.schema === STORE_SCHEMA && space.spaceId === id && Array.isArray(space.skills)) out.set(id, space);
  }
  return out;
}

/** Copies the owner's enabled skills here, or brings the copy up to date. Never throws. */
export async function syncSkills(options: SyncOptions): Promise<SyncResult> {
  const result: SyncResult = { status: "failed", skills: 0, bodies: 0, removed: 0, files: { fetched: 0, failed: 0 } };
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const timeout = options.timeoutMs ?? 15_000;
  const paths = SYNC_PATHS[options.via];
  const root = options.root;
  let release: (() => Promise<void>) | null = null;
  try {
    await openRoot(root);
    release = await takeSyncLock(root, now().getTime());
    if (!release) return { ...result, status: "busy" };
    const ours = indexOf(await readJson<LocalIndex>(join(root, INDEX_FILE)), options.apiBase, now().getTime());
    const me = credentialKey(options.via, options.headers.authorization);
    const mine = ours?.credentials[me];
    const before = ours ? await readLocalSpaces(root, listedBy(ours.credentials)) : new Map<string, LocalSpace>();
    let etag = mine?.etag;
    if (etag && !(await wholeCopy(root, mine!.spaces, before))) etag = undefined;

    const api = async (path: string, extra: Record<string, string> = {}) => {
      try {
        return await fetcher(`${options.apiBase}${path}`, { headers: { ...options.headers, ...extra }, signal: AbortSignal.timeout(timeout), redirect: "error" });
      } catch {
        throw new SyncError(`Ensemble could not be reached at ${options.apiBase}.`, 0);
      }
    };
    const response = await api(paths.manifest, { accept: "application/json", ...(etag ? { "if-none-match": etag } : {}) });
    if (response.status === 304 && ours && mine && etag) {
      const own = new Map([...before].filter(([id]) => mine.spaces.includes(id)));
      result.files = await retryFiles(root, own, options.rawBase ?? RAW_BASE, fetcher, now);
      const at = now().toISOString();
      await writeJsonInStore(root, [INDEX_FILE], { ...ours, credentials: { ...ours.credentials, [me]: { ...mine, at } }, checkedAt: at } satisfies LocalIndex);
      return { ...result, status: "unchanged", skills: [...own.values()].reduce((sum, space) => sum + space.skills.length, 0), findSkills: findOf(own, mine.home) };
    }
    if (response.status === 404) return { ...result, status: "unavailable" };
    if (!response.ok) throw new SyncError(await errorOf(response), response.status);
    const parsed = SkillManifest.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new SyncError("Ensemble's skills list could not be read.", 502);
    const manifest = parsed.data;
    const newTag = response.headers.get("etag") ?? `"${manifest.etag}"`;

    let whole = true;
    const after = new Map<string, LocalSpace>();
    for (const space of manifest.spaces) {
      if (!SPACE_ID.test(space.spaceId)) continue;
      const prior = before.get(space.spaceId);
      const priorById = new Map((prior?.skills ?? []).map((skill) => [skill.id, skill]));
      const taken = new Map(KINDS.map((kind) => [kind, new Set<string>()]));
      // A skill keeps its folder while its kind and slug stay; new ones get theirs after.
      const plan = space.skills.map((entry) => {
        const old = priorById.get(entry.id);
        const keep = old && old.kind === entry.kind && old.slug === entry.slug && old.folder.startsWith(`${entry.kind}/`) ? old.folder.slice(entry.kind.length + 1) : null;
        if (keep && !taken.get(entry.kind)!.has(keep)) {
          taken.get(entry.kind)!.add(keep);
          return { entry, old, folder: `${entry.kind}/${keep}` };
        }
        return { entry, old, folder: "" };
      });
      for (const row of plan) {
        if (row.folder) continue;
        const name = folderName(row.entry.slug, row.entry.id, taken.get(row.entry.kind)!);
        taken.get(row.entry.kind)!.add(name);
        row.folder = `${row.entry.kind}/${name}`;
      }
      const skills: LocalSkill[] = [];
      await pool(plan, BODY_PARALLEL, async ({ entry, old, folder }) => {
        const parts = [space.spaceId, ...folder.split("/")];
        const onDisk = old && old.folder === folder && old.sha256 === entry.sha256 && (await isFile(join(root, ...parts, "SKILL.md")));
        if (!onDisk) {
          try {
            const body = await api(paths.body(entry.id), { accept: "text/markdown" });
            if (!body.ok) throw new SyncError(await errorOf(body), body.status);
            // A leading BOM is part of the text Ensemble hashed: a default decoder drops it, and the hash would never match.
            const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await boundedBytes(body, SKILL_BODY_MAX * 4));
            if (text.length > SKILL_BODY_MAX || sha256Text(text) !== entry.sha256) throw new SyncError("A skill changed while it was copied.", 409);
            await writeInStore(root, [...parts, "SKILL.md"], text);
            result.bodies += 1;
          } catch (error) {
            whole = false;
            if (error instanceof SyncError && (error.status === 401 || error.status === 403)) throw error;
            // The earlier text stays until the next sync brings this one.
            if (old && old.folder === folder && (await isFile(join(root, ...parts, "SKILL.md")))) skills.push(old);
            return;
          }
        }
        const files = await syncFiles(root, parts, entry, old, options.rawBase ?? RAW_BASE, fetcher, now, result);
        skills.push({ ...entry, folder, ...(files ? { files } : {}) });
      });
      skills.sort((a, b) => a.folder.localeCompare(b.folder));
      after.set(space.spaceId, {
        schema: STORE_SCHEMA,
        spaceId: space.spaceId,
        ...(space.name ? { name: space.name } : {}),
        findSkills: space.findSkills !== false,
        ...(space.default ? { default: true } : {}),
        syncedAt: now().toISOString(),
        skills,
      });
    }
    const at = now().toISOString();
    const home = manifest.spaces.find((space) => space.default)?.spaceId;
    // This credential's spaces are replaced; another's stay as it last left them until it syncs. One that
    // lists a space rewritten here no longer trusts a 304: its ETag may stand for the earlier copy.
    const rewritten = new Set([...after.keys()].filter((id) => contentOf(before.get(id)) !== contentOf(after.get(id))));
    const others = Object.entries(ours?.credentials ?? {}).map(([key, row]): [string, LocalCredential] => {
      if (key === me || !row.etag || !row.spaces.some((id) => rewritten.has(id))) return [key, row];
      const rest = { ...row };
      delete rest.etag;
      return [key, rest];
    });
    const credentials: Record<string, LocalCredential> = {
      ...Object.fromEntries(others),
      [me]: { ...(whole ? { etag: newTag } : {}), spaces: [...after.keys()], ...(home ? { home } : {}), at },
    };
    const kept = listedBy(credentials).filter((id) => after.has(id) || before.has(id));
    result.removed = await prune(root, before, after, new Set(kept));
    for (const space of after.values()) await writeJsonInStore(root, [space.spaceId, SPACE_MANIFEST], space);
    await writeJsonInStore(root, [INDEX_FILE], { schema: STORE_SCHEMA, apiBase: options.apiBase, credentials, spaces: kept, syncedAt: at, checkedAt: at } satisfies LocalIndex);
    return { ...result, status: "updated", skills: [...after.values()].reduce((sum, space) => sum + space.skills.length, 0), findSkills: findOf(after, home), ...(whole ? {} : { error: "Some skills could not be copied; the next sync tries again." }) };
  } catch (error) {
    const refused = error instanceof SyncError && (error.status === 401 || error.status === 403);
    return { ...result, status: "failed", error: error instanceof Error ? error.message : String(error), ...(refused ? { refused: true as const } : {}) };
  } finally {
    await release?.().catch(() => undefined);
  }
}

/** What a space holds as another credential's ETag would see it: its skills, their text and the find-skill switch. */
function contentOf(space: LocalSpace | undefined): string {
  if (!space) return "";
  const skills = space.skills.map((skill) => `${skill.id}:${skill.sha256}:${skill.folder}`).sort();
  return JSON.stringify([space.findSkills, space.name ?? null, skills]);
}

function findOf(spaces: ReadonlyMap<string, LocalSpace>, home: string | undefined): boolean {
  return (home ? spaces.get(home) : [...spaces.values()][0])?.findSkills ?? true;
}

async function errorOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `Ensemble answered ${response.status}.`;
}

/** The files of a library skill's GitHub source beside its SKILL.md: kept, fetched, or recorded as failed. */
async function syncFiles(
  root: string,
  parts: readonly string[],
  entry: SkillManifestEntry,
  old: LocalSkill | undefined,
  rawBase: string,
  fetcher: typeof fetch,
  now: () => Date,
  result: SyncResult,
): Promise<LocalFile[] | null> {
  const source = githubOf(entry);
  const dir = join(root, ...parts);
  if (!source) {
    await pruneTree(dir, new Set(["SKILL.md"]));
    return null;
  }
  const oldSource = old ? githubOf(old) : null;
  const same = oldSource && oldSource.repo === source.repo && oldSource.commit === source.commit && oldSource.path === source.path;
  const known = new Map((same ? old!.files ?? [] : []).map((file) => [`${file.path}\0${file.sha}`, file]));
  const listed = source.files.filter((file) => file.path !== "SKILL.md").slice(0, SKILL_FILES_MAX);
  const out: LocalFile[] = [];
  let bytes = 0;
  await pool(listed, FILE_PARALLEL, async (file) => {
    const record = (ok: boolean, reason?: string, retry?: boolean): void => {
      out.push({ path: file.path, sha: file.sha, size: file.size, ok, ...(reason ? { reason } : {}), ...(retry ? { retry } : {}), at: now().toISOString() });
    };
    const before = known.get(`${file.path}\0${file.sha}`);
    if (before?.ok && (await isFile(join(dir, ...file.path.split("/"))))) return void out.push(before);
    if (before && !before.ok && !(before.retry && now().getTime() - Date.parse(before.at ?? "") > RETRY_FILE_MS)) return void out.push(before);
    const refused = unwritablePath(file.path);
    if (refused) return record(false, refused);
    bytes += file.size;
    if (bytes > SKILL_FILES_BYTES_MAX) return record(false, "The skill's files are larger than 16 MiB together.");
    const fetched = await rawFile(rawBase, source, file, fetcher);
    if ("reason" in fetched) {
      result.files.failed += 1;
      return record(false, fetched.reason, fetched.retry);
    }
    await writeInStore(root, [...parts, ...file.path.split("/")], fetched.bytes, 0o644);
    result.files.fetched += 1;
    record(true);
  });
  out.sort((a, b) => a.path.localeCompare(b.path));
  await pruneTree(dir, new Set(["SKILL.md", ...out.filter((file) => file.ok).map((file) => file.path)]));
  return out;
}

async function rawFile(
  base: string,
  source: Github,
  file: { path: string; size: number; sha: string },
  fetcher: typeof fetch,
): Promise<{ bytes: Uint8Array } | { reason: string; retry: boolean }> {
  let response: Response;
  try {
    response = await fetcher(rawUrl(base, source, file.path), { signal: AbortSignal.timeout(20_000), redirect: "follow" });
  } catch {
    return { reason: "GitHub could not be reached.", retry: true };
  }
  if (!response.ok) return { reason: `GitHub answered ${response.status}.`, retry: response.status === 429 || response.status >= 500 };
  let bytes: Uint8Array;
  try {
    bytes = await boundedBytes(response, file.size);
  } catch (error) {
    return { reason: error instanceof Error ? error.message : "It could not be read.", retry: false };
  }
  if (bytes.byteLength !== file.size || (await gitBlobSha(bytes, shaAlgorithm(file.sha))) !== file.sha) {
    return { reason: "It does not match the file listed at that commit.", retry: false };
  }
  return { bytes };
}

/** On a `304`, files that failed for a reason that may pass are tried again: GitHub only, never Ensemble. */
async function retryFiles(root: string, spaces: Map<string, LocalSpace>, rawBase: string, fetcher: typeof fetch, now: () => Date): Promise<SyncResult["files"]> {
  const counts = { fetched: 0, failed: 0 };
  for (const space of spaces.values()) {
    let changed = false;
    for (const skill of space.skills) {
      const source = githubOf(skill);
      if (!source || !skill.files?.some((file) => !file.ok && file.retry && now().getTime() - Date.parse(file.at ?? "") > RETRY_FILE_MS)) continue;
      const result: SyncResult = { status: "updated", skills: 0, bodies: 0, removed: 0, files: { fetched: 0, failed: 0 } };
      skill.files = (await syncFiles(root, [space.spaceId, ...skill.folder.split("/")], skill, skill, rawBase, fetcher, now, result)) ?? undefined;
      counts.fetched += result.files.fetched;
      counts.failed += result.files.failed;
      changed = true;
    }
    if (changed) await writeJsonInStore(root, [space.spaceId, SPACE_MANIFEST], space);
  }
  return counts;
}

/**
 * Removes the spaces no credential lists any more, the skills gone from the spaces this manifest listed,
 * and anything else in the store that is not Ensemble's. Spaces only another credential lists stay as they are.
 */
async function prune(root: string, before: ReadonlyMap<string, LocalSpace>, after: ReadonlyMap<string, LocalSpace>, kept: ReadonlySet<string>): Promise<number> {
  let removed = 0;
  for (const space of before.values()) {
    if (!kept.has(space.spaceId)) removed += space.skills.length;
    else if (after.has(space.spaceId)) removed += space.skills.filter((skill) => !after.get(space.spaceId)!.skills.some((row) => row.id === skill.id)).length;
  }
  const keepTop = new Set([INDEX_FILE, USAGE_FILE, USAGE_REPORT_FILE, LOCK_FILE, `${LOCK_FILE}.takeover`, ...kept]);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!keepTop.has(entry.name)) await rm(join(root, entry.name), { recursive: true, force: true });
  }
  for (const space of after.values()) {
    const keep = new Set<string>([SPACE_MANIFEST]);
    for (const skill of space.skills) keep.add(skill.folder.split("/")[0]!);
    const dir = join(root, space.spaceId);
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!keep.has(entry.name) || (entry.name !== SPACE_MANIFEST && !entry.isDirectory())) await rm(join(dir, entry.name), { recursive: true, force: true });
    }
    for (const kind of KINDS) {
      const folders = new Set(space.skills.filter((skill) => skill.kind === kind).map((skill) => skill.folder.slice(kind.length + 1)));
      for (const entry of await readdir(join(dir, kind), { withFileTypes: true }).catch(() => [])) {
        if (!folders.has(entry.name) || !entry.isDirectory()) await rm(join(dir, kind, entry.name), { recursive: true, force: true });
      }
    }
  }
  return removed;
}
