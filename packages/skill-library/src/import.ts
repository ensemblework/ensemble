/**
 * Reading skills from where a person points (owner side: the browser or the CLI; the server never
 * fetches): list a GitHub repository at a pinned commit, find its skills, read each SKILL.md, licence,
 * flags and file list, and build the `SkillSource` the server stores. Also the update check (one
 * commit lookup per repository, its tree only when it moved) and a line diff for the update review.
 */
import type { SkillFile, SkillSource, SkillUpstream } from "@ensemble/shared-types";
import { reviewedCommit } from "./catalog.js";
import type { CatalogSkill } from "./types.js";
import { discoverSkills, keepPreferred, manifestPaths, matchesFilter, nameKey, skillFiles, skillGroupings, type DiscoveredSkill, type TreeEntry } from "./discover.js";
import { skillFlags, type SkillFlag } from "./flags.js";
import { cappedBytes, GithubError, listTree, rawFile, repoInfo, resolveCommit, sha256Hex, type Fetch, type GithubErrorKind, type GithubOptions, type GithubTree, type RepoInfo } from "./github.js";
import { parseSkillInput, type GithubInput, type SkillInput, type SkillInputErrorKind, type UrlInput } from "./input.js";
import { LICENSE_FILE, spdxFromText, spdxId } from "./license.js";
import { parseSkillMd, type ParsedSkillMd } from "./skill-md.js";
import { singleFileOf, skillFileOf, updateAvailable } from "./upstream.js";

export { skillFileOf, updateAvailable } from "./upstream.js";

/** Limits a source must keep (`packages/shared-types` skills.ts); a test checks they match. */
export const FILES_MAX = 512;
export const FILES_BYTES_MAX = 16 * 1024 * 1024;
/** Skills read from one source at most; the rest are counted in `more`. */
const READ_MAX = 300;
const PARALLEL = 6;
/** The most read from a web address, per file: a SKILL.md (100,000 characters at most) or a skills list is far smaller. */
export const URL_BYTES_MAX = 1024 * 1024;

export type SkillImportErrorKind = SkillInputErrorKind | GithubErrorKind | "no_skills" | "not_a_skill";

export class SkillImportError extends Error {
  constructor(
    readonly kind: SkillImportErrorKind,
    message: string,
    readonly resetAt?: string,
  ) {
    super(message);
    this.name = "SkillImportError";
  }
}

/** Who reads: the browser (no token; private repositories and some sites need the CLI) or the CLI. */
export type ReadClient = "browser" | "cli";

const COPY: Partial<Record<SkillImportErrorKind | "url_unreadable" | "url_too_large", string>> = {
  not_found: "Nothing was found at this link.",
  private_or_missing: "This repository is private or does not exist. Private repositories can be added from the Ensemble CLI.",
  bad_token: "GitHub refused the token, and without it this repository is private or does not exist.",
  rate_limited: "GitHub is busy. Try again in a minute.",
  too_large: "This repository is too large to read here.",
  network: "GitHub could not be reached.",
  bad_response: "GitHub answered with something unexpected. Try again.",
  no_skills: "No SKILL.md found at this link.",
  url_unreadable: "That address could not be read. The site may not allow it from a browser; the Ensemble CLI can read it.",
  url_too_large: "That address gives more than 1 MiB, more than a skill can be.",
};

/** The CLI's own lines where the browser's would send the person to the CLI. */
const CLI_COPY: typeof COPY = {
  private_or_missing: "This repository is private or does not exist. For a private one, set GITHUB_TOKEN or sign in with `gh auth login`.",
  bad_token: "GitHub refused the token (GITHUB_TOKEN, GH_TOKEN or `gh auth token`), and without it this repository is private or does not exist. Set a working token or run `gh auth login`.",
  url_unreadable: "That address could not be read.",
};

const copy = (kind: keyof typeof COPY, client: ReadClient | undefined): string | undefined => (client === "cli" ? (CLI_COPY[kind] ?? COPY[kind]) : COPY[kind]);

export type SkillCandidate = {
  /** The folder in the repository (`.` the root), or the address read. */
  path: string;
  name: string;
  slug: string;
  description: string;
  /** Codex's one-line card text (`agents/openai.yaml`), when the skill has it. */
  shortDescription?: string;
  /** The SKILL.md exactly as fetched, front matter included: what `POST /api/skills/library` stores. */
  body: string;
  /** SPDX id, or the source's own words when they name none; null: no licence found. */
  license: string | null;
  files: SkillFile[];
  treeSha?: string;
  flags: SkillFlag[];
  warnings: string[];
  manualOnly: boolean;
  /** A label to group a pick list by. */
  group?: string;
  /** Other places in the repository with the same skill. */
  copies: string[];
  /** Ready for `POST /api/skills/library`. */
  source: SkillSource;
};

export type SourceRead = {
  kind: "github" | "url";
  /** `owner/name`, or the site's host. */
  label: string;
  repo: string | null;
  ref: string | null;
  commit: string | null;
  candidates: SkillCandidate[];
  /** SKILL.md files that are not usable skills, with why. */
  skipped: Array<{ path: string; reason: string }>;
  /** Skills found but not read (over 300 in one repository). */
  more: number;
  /** GitHub refused the token given (401), and the source was read without it. */
  tokenRefused?: true;
};

export type ReadOptions = {
  fetch: Fetch;
  token?: string;
  signal?: AbortSignal;
  /** Stamped on every candidate's source (`SkillSource.catalogId`). */
  catalogId?: string;
  /** Whose words the errors use; the browser's by default. */
  client?: ReadClient;
  /** Shared by several reads from the same repositories (a template's catalog skills): each tree and repository answer once. */
  cache?: ReadCache;
  /** For tests. */
  api?: string;
  raw?: string;
};

/** What reads sharing it have asked GitHub's API: a repository's tree at a commit, and its info. */
export type ReadCache = { trees: Map<string, Promise<GithubTree>>; info: Map<string, Promise<RepoInfo | null>> };

export const readCache = (): ReadCache => ({ trees: new Map(), info: new Map() });

/** `cache`'s answer for `key`, asking once; a failed answer is not kept. */
function once<T>(cache: Map<string, Promise<T>> | undefined, key: string, ask: () => Promise<T>): Promise<T> {
  if (!cache) return ask();
  const known = cache.get(key);
  if (known) return known;
  const asked = ask();
  cache.set(key, asked);
  asked.catch(() => cache.delete(key));
  return asked;
}

const short = (commit: string) => commit.slice(0, 7);

function asImportError(error: unknown, client?: ReadClient): never {
  if (error instanceof SkillImportError) throw error;
  if (error instanceof GithubError) throw new SkillImportError(error.kind, copy(error.kind, client) ?? error.message, error.details.resetAt);
  throw error;
}

/** Runs `work` over `items`, `PARALLEL` at a time, keeping their order. */
async function inParallel<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await work(items[index]!);
    }
  });
  await Promise.all(lanes);
  return out;
}

/** The input for a catalog skill: its folder at the commit the catalog pins (its updates follow the pin: `reviewedCommit`). */
export function catalogInput(skill: CatalogSkill): GithubInput {
  return { kind: "github", repo: skill.source.repo, ref: skill.source.ref, ...(skill.source.commit ? { commit: skill.source.commit } : {}), ...(skill.source.path !== "." ? { path: skill.source.path } : {}), skills: [] };
}

/**
 * Reads the skills at `input` (what a person pasted, or a parsed input). Throws `SkillImportError`,
 * whose `kind` is the reason and `message` one line to show.
 */
export async function readSkillSource(input: string | SkillInput, options: ReadOptions): Promise<SourceRead> {
  let parsed: SkillInput;
  if (typeof input === "string") {
    const result = parseSkillInput(input);
    if (!result.ok) throw new SkillImportError(result.error, result.message);
    parsed = result.input;
  } else parsed = input;
  try {
    return parsed.kind === "github" ? await readGithub(parsed, options) : await readUrl(parsed, options);
  } catch (error) {
    asImportError(error, options.client);
  }
}

/** The commit for `input`'s ref, trying `a`, `a/b`… of a link's segments as the ref (branch names may have slashes). */
async function pinned(input: GithubInput, gh: GithubOptions): Promise<{ ref: string; commit: string; path?: string; info: RepoInfo | null }> {
  const at = (ref: string, commit: string, path: string | undefined, info: RepoInfo | null) => ({ ref, commit, ...(path ? { path } : {}), info });
  if (!input.ref) {
    const info = await repoInfo(input.repo, gh);
    return at(info.defaultBranch, input.commit ?? (await resolveCommit(input.repo, info.defaultBranch, gh)), input.path, info);
  }
  if (input.commit) return at(input.ref, input.commit, input.path, null);
  const segments = input.refPath && input.refPath.length > 1 ? input.refPath : null;
  if (!segments) return at(input.ref, await resolveCommit(input.repo, input.ref, gh), input.path, null);
  let last: unknown;
  for (let take = 1; take <= Math.min(segments.length, 4); take += 1) {
    const ref = segments.slice(0, take).join("/");
    try {
      return at(ref, await resolveCommit(input.repo, ref, gh), segments.slice(take).join("/") || undefined, null);
    } catch (error) {
      if (!(error instanceof GithubError) || error.kind !== "not_found") throw error;
      last = error;
    }
  }
  throw last;
}

/**
 * The whole tree at `commit`. When GitHub cuts a listing short (a very large repository), the folders
 * that can hold skills are listed one by one instead: the link's folder, else `skills`, `plugins` and
 * the agents' folders, at most 8 listings.
 */
export async function repoTree(repo: string, commit: string, root: string, gh: GithubOptions, cache?: ReadCache): Promise<TreeEntry[]> {
  const listed = await once(cache?.trees, `${repo.toLowerCase()}@${commit}`, () => listTree(repo, commit, gh));
  if (!listed.truncated) return listed.entries;
  const top = await listTree(repo, commit, { ...gh, recursive: false });
  const entries: TreeEntry[] = [...top.entries];
  const rank = (path: string) => ["skills", "plugins", ".agents", ".claude"].indexOf(path) + 1 || 5;
  const wanted = (path: string) => (root ? root === path || root.startsWith(`${path}/`) || path.startsWith(`${root}/`) : path === "skills" || path === "plugins" || /^\.[^/]+$/.test(path));
  let budget = 8;
  const walk = async (folders: readonly TreeEntry[]) => {
    for (const folder of [...folders].filter((entry) => entry.type === "tree" && wanted(entry.path)).sort((a, b) => rank(a.path) - rank(b.path))) {
      if (budget <= 0) return;
      budget -= 1;
      // Above the link's folder, one level at a time; from it down, everything.
      const deep = !root || folder.path === root || folder.path.startsWith(`${root}/`);
      const sub = await listTree(repo, folder.sha, { ...gh, recursive: deep, prefix: folder.path });
      entries.push(...sub.entries);
      if (!deep) await walk(sub.entries);
    }
  };
  await walk(top.entries);
  return entries;
}

/** The licence for a skill: its front matter (an id, or a file it names), a licence file in its folder or the repository's, then GitHub's. */
async function licenseOf(parsed: ParsedSkillMd, folder: string, tree: readonly TreeEntry[], read: (path: string) => Promise<string | null>, repoLicense: () => Promise<string | null>): Promise<string | null> {
  const given = parsed.license;
  const id = spdxId(given);
  if (id) return id;
  const base = folder === "." ? "" : folder;
  const blobs = new Set(tree.filter((entry) => entry.type === "blob").map((entry) => entry.path));
  const inFolder = (dir: string) => [...blobs].find((path) => (dir ? path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/") : !path.includes("/")) && LICENSE_FILE.test(path.slice(path.lastIndexOf("/") + 1)));
  const candidates: string[] = [];
  if (parsed.licenseFile) {
    const named = [base ? `${base}/${parsed.licenseFile}` : parsed.licenseFile, parsed.licenseFile].find((path) => blobs.has(path));
    if (named) candidates.push(named);
  }
  if (!given) {
    const own = inFolder(base);
    if (own) candidates.push(own);
    const top = base ? inFolder("") : undefined;
    if (top) candidates.push(top);
  }
  for (const path of candidates) {
    const text = await read(path);
    const detected = text ? spdxFromText(text) : null;
    if (detected) return detected;
  }
  if (given) return given.slice(0, 200);
  return repoLicense();
}

async function readGithub(input: GithubInput, options: ReadOptions): Promise<SourceRead> {
  const gh: GithubOptions = { fetch: options.fetch, ...(options.token ? { token: options.token } : {}), ...(options.signal ? { signal: options.signal } : {}), ...(options.api ? { api: options.api } : {}), ...(options.raw ? { raw: options.raw } : {}) };
  const { ref, commit, path, info } = await pinned(input, gh);
  const tree = await repoTree(input.repo, commit, path ?? "", gh, options.cache);
  // Each file once per read: a repository's LICENSE serves all its skills.
  const files = new Map<string, Promise<string | null>>();
  const read = (file: string) => {
    if (!files.has(file)) {
      files.set(
        file,
        rawFile(input.repo, commit, file, gh).catch((error: unknown) => {
          if (error instanceof GithubError && (error.kind === "not_found" || error.kind === "too_large")) return null;
          throw error;
        }),
      );
    }
    return files.get(file)!;
  };
  let infoRead: Promise<RepoInfo | null> | null = info ? Promise.resolve(info) : null;
  const repoLicense = async () => {
    infoRead ??= once(options.cache?.info, input.repo.toLowerCase(), () => repoInfo(input.repo, gh).catch(() => null));
    return (await infoRead)?.license ?? null;
  };
  const repoName = input.repo.slice(input.repo.indexOf("/") + 1);
  const base = { kind: "github" as const, label: input.repo, repo: input.repo, ref, commit };

  // A link to one file: the folder's skill when it is a SKILL.md, else that file read as a skill.
  const skipped: SourceRead["skipped"] = [];
  if (input.file && input.file.toLowerCase() !== "skill.md") {
    const filePath = path ? `${path}/${input.file}` : input.file;
    const entry = tree.find((row) => row.type === "blob" && row.path === filePath);
    if (!entry) throw new SkillImportError("not_found", COPY.not_found!);
    const text = await read(filePath);
    const parsed = text === null ? null : parseSkillMd(text, input.file.replace(/\.[^.]+$/, ""));
    if (!parsed || !parsed.ok) throw new SkillImportError("not_a_skill", parsed ? `This file is not a skill: ${parsed.reason}` : "This file could not be read.");
    const files: SkillFile[] = [{ path: input.file, size: entry.size ?? 0, sha: entry.sha }];
    const candidate = await candidateFrom({ repo: input.repo, ref, commit, folder: path ?? ".", treeSha: undefined, text: text!, parsed, files, warnings: [], options, license: await licenseOf(parsed, path ?? ".", tree, read, repoLicense) });
    return { ...base, candidates: [candidate], skipped, more: 0, ...(gh.tokenRefused ? { tokenRefused: true as const } : {}) };
  }
  const manifests: Record<string, string> = {};
  for (const file of manifestPaths(tree, path ?? "")) {
    const text = await read(file);
    if (text !== null) manifests[file] = text;
  }
  const discovered = discoverSkills(tree, { root: path, manifests });
  // A link to a SKILL.md: that skill only.
  const found = input.file ? discovered.filter((skill) => skill.path === (path ?? ".")) : discovered;
  if (!found.length) throw new SkillImportError("no_skills", COPY.no_skills!);
  const filter = input.skills;
  const byFolder = filter.length ? found.filter((skill) => matchesFilter(skill.folderName || repoName, filter)) : found;
  // A name typed that no folder has may be a skill's own name (a folder named otherwise): read them all, keep it after.
  const toRead = byFolder.length ? byFolder : found;
  const more = Math.max(0, toRead.length - READ_MAX);
  const groupings = skillGroupings(manifests, path ?? "");

  const fetched = await inParallel(toRead.slice(0, READ_MAX), async (skill) => {
    const text = await read(skill.skillMd);
    if (text === null) return { skill, error: "Its SKILL.md could not be read." } as const;
    const openaiYaml = skill.openaiYaml ? ((await read(skill.openaiYaml)) ?? undefined) : undefined;
    const parsed = parseSkillMd(text, skill.path === "." ? repoName : skill.folderName, openaiYaml ? { openaiYaml } : {});
    return { skill, text, parsed } as const;
  });

  type Ok = { skill: DiscoveredSkill; text: string; parsed: ParsedSkillMd; path: string; copies: string[] };
  const ok: Ok[] = [];
  for (const row of fetched) {
    if ("error" in row) {
      skipped.push({ path: row.skill.path, reason: row.error! });
      continue;
    }
    if (!row.parsed.ok) {
      skipped.push({ path: row.skill.path, reason: row.parsed.reason });
      continue;
    }
    if (row.parsed.internal && !(filter.length && matchesFilter(row.parsed.name, filter))) {
      skipped.push({ path: row.skill.path, reason: "Its authors mark it internal." });
      continue;
    }
    ok.push({ skill: row.skill, text: row.text, parsed: row.parsed, path: row.skill.path, copies: [...row.skill.copies] });
  }
  // Copies the folder names did not show: one skill by its own name, from the preferred place.
  let kept = keepPreferred(ok, path ?? "", (row) => [`name:${nameKey(row.parsed.slug)}`]);
  if (filter.length && !byFolder.length) kept = kept.filter((row) => matchesFilter(row.parsed.name, filter) || matchesFilter(row.parsed.slug, filter));
  if (!kept.length) {
    if (skipped.length && !filter.length) throw new SkillImportError("not_a_skill", `No usable skill here: ${skipped[0]!.reason}`);
    throw new SkillImportError("no_skills", filter.length ? `No skill named ${filter.join(", ")} at this link.` : COPY.no_skills!);
  }

  const candidates = await inParallel(kept, async (row) => {
    const warnings = [...row.parsed.warnings];
    let files = skillFiles(tree, row.skill.path, row.parsed.body);
    if (files.length > FILES_MAX) {
      warnings.push(`It has ${files.length} files; the first ${FILES_MAX} are listed.`);
      files = files.slice(0, FILES_MAX);
    }
    let total = 0;
    const within = files.filter((file) => (total += file.size) <= FILES_BYTES_MAX);
    if (within.length < files.length) warnings.push("Its files are over 16 MiB together; the rest are not listed.");
    if (row.copies.length) warnings.push(`${row.copies.length + 1} copies in this repository; this one is from ${row.skill.path}.`);
    const group = row.skill.group ?? groupings.get(nameKey(row.parsed.name)) ?? groupings.get(nameKey(row.parsed.slug));
    const candidate = await candidateFrom({
      repo: input.repo,
      ref,
      commit,
      folder: row.skill.path,
      treeSha: row.skill.treeSha,
      text: row.text,
      parsed: row.parsed,
      files: within,
      warnings,
      options,
      license: await licenseOf(row.parsed, row.skill.path, tree, read, repoLicense),
    });
    return { ...candidate, ...(group ? { group } : {}), copies: row.copies };
  });
  return { ...base, candidates, skipped, more, ...(gh.tokenRefused ? { tokenRefused: true as const } : {}) };
}

async function candidateFrom(row: { repo: string; ref: string; commit: string; folder: string; treeSha: string | undefined; text: string; parsed: ParsedSkillMd; files: SkillFile[]; warnings: string[]; options: ReadOptions; license: string | null }): Promise<SkillCandidate> {
  const { parsed } = row;
  const url = `https://github.com/${row.repo}/tree/${row.commit}${row.folder === "." ? "" : `/${row.folder.split("/").map(encodeURIComponent).join("/")}`}`;
  const source: SkillSource = {
    kind: "github",
    repo: row.repo,
    ref: row.ref,
    commit: row.commit,
    path: row.folder,
    ...(row.treeSha ? { treeSha: row.treeSha } : {}),
    url,
    files: row.files,
    ...(row.options.catalogId ? { catalogId: row.options.catalogId } : {}),
    ...(parsed.manualOnly ? { manualOnly: true } : {}),
  };
  return {
    path: row.folder,
    name: parsed.name,
    slug: parsed.slug,
    description: parsed.description,
    ...(parsed.display.description ? { shortDescription: parsed.display.description } : {}),
    body: row.text,
    license: row.license,
    files: row.files,
    ...(row.treeSha ? { treeSha: row.treeSha } : {}),
    flags: skillFlags(row.text, row.files),
    warnings: row.warnings,
    manualOnly: parsed.manualOnly,
    copies: [],
    source,
  };
}

/** A response's text, or null past `URL_BYTES_MAX`. */
async function cappedText(response: Response): Promise<string | null> {
  const bytes = await cappedBytes(response, URL_BYTES_MAX);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

/** A SKILL.md at a web address, or a site's `/.well-known/agent-skills` list (each entry a SKILL.md). Each file is read up to 1 MiB. */
async function readUrl(input: UrlInput, options: ReadOptions): Promise<SourceRead> {
  const url = new URL(input.url);
  const get = async (address: string): Promise<Response | null> => {
    try {
      const response = await options.fetch(address, { headers: { Accept: "text/markdown, text/plain, application/json, */*" }, ...(options.signal ? { signal: options.signal } : {}) });
      return response.ok ? response : null;
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") throw error;
      return null;
    }
  };
  const fromText = async (address: string, text: string, folderName: string): Promise<SkillCandidate | { reason: string }> => {
    const parsed = parseSkillMd(text, folderName);
    if (!parsed.ok) return { reason: parsed.reason };
    const source: SkillSource = { kind: "url", url: address, sha256: await sha256Hex(text) };
    return {
      path: address,
      name: parsed.name,
      slug: parsed.slug,
      description: parsed.description,
      body: text,
      license: spdxId(parsed.license) ?? parsed.license?.slice(0, 200) ?? null,
      files: [],
      flags: skillFlags(text, []),
      warnings: parsed.warnings,
      manualOnly: parsed.manualOnly,
      copies: [],
      source,
    };
  };
  const base = { kind: "url" as const, label: url.host, repo: null, ref: null, commit: null, more: 0 };
  const lastPart = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!/\.(?:md|markdown|txt)$/i.test(lastPart)) {
    const listed = await wellKnown(url, get);
    if (listed) {
      const picked = listed.filter((entry) => matchesFilter(entry.name, input.skills));
      if (!picked.length) throw new SkillImportError("no_skills", input.skills.length ? `No skill named ${input.skills.join(", ")} at this address.` : COPY.no_skills!);
      const skipped: SourceRead["skipped"] = [];
      const candidates: SkillCandidate[] = [];
      for (const entry of picked.slice(0, READ_MAX)) {
        const response = await get(entry.url);
        const text = response ? await cappedText(response) : null;
        const result = text !== null ? await fromText(entry.url, text, entry.name) : { reason: response ? "Its SKILL.md is over 1 MiB." : "Its SKILL.md could not be read." };
        if ("reason" in result) skipped.push({ path: entry.url, reason: result.reason });
        else candidates.push(result);
      }
      if (!candidates.length) throw new SkillImportError("not_a_skill", skipped[0]?.reason ?? COPY.no_skills!);
      return { ...base, candidates, skipped, more: Math.max(0, picked.length - READ_MAX) };
    }
  }
  const response = await get(url.toString());
  if (!response) throw new SkillImportError("network", copy("url_unreadable", options.client)!);
  const text = await cappedText(response);
  if (text === null) throw new SkillImportError("too_large", copy("url_too_large", options.client)!);
  const folder = lastPart.toLowerCase() === "skill.md" ? (url.pathname.split("/").filter(Boolean).at(-2) ?? url.hostname) : lastPart.replace(/\.[^.]+$/, "") || url.hostname;
  const result = await fromText(url.toString(), text, folder);
  if ("reason" in result) throw new SkillImportError(/^\s*</.test(text) ? "no_skills" : "not_a_skill", /^\s*</.test(text) ? COPY.no_skills! : `This file is not a skill: ${result.reason}`);
  return { ...base, candidates: [result], skipped: [] };
}

/** A site's well-known skills list: each `skill-md` entry's name and SKILL.md address; null when it has none. */
async function wellKnown(url: URL, get: (address: string) => Promise<Response | null>): Promise<Array<{ name: string; url: string }> | null> {
  const prefixes = [...new Set([url.pathname.replace(/\/+$/, ""), ""])];
  for (const prefix of prefixes) {
    for (const folder of [".well-known/agent-skills", ".well-known/skills"]) {
      const indexUrl = `${url.origin}${prefix}/${folder}/index.json`;
      const response = await get(indexUrl);
      if (!response) continue;
      let index: { $schema?: unknown; skills?: unknown };
      try {
        const text = await cappedText(response);
        if (text === null) continue;
        index = JSON.parse(text) as typeof index;
      } catch {
        continue;
      }
      if (!Array.isArray(index.skills)) continue;
      const out: Array<{ name: string; url: string }> = [];
      for (const raw of index.skills as Array<Record<string, unknown>>) {
        if (typeof raw.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw.name)) continue;
        if (typeof raw.url === "string" && raw.type === "skill-md") {
          const address = new URL(raw.url, indexUrl);
          if (address.origin === url.origin) out.push({ name: raw.name, url: address.toString() });
        } else if (Array.isArray(raw.files) && raw.files.some((file) => typeof file === "string" && file.toLowerCase() === "skill.md")) {
          out.push({ name: raw.name, url: `${url.origin}${prefix}/${folder}/${raw.name}/SKILL.md` });
        }
      }
      if (out.length) return out;
    }
  }
  return null;
}

type GithubSource = Extract<SkillSource, { kind: "github" }>;

const MOVED = "This skill moved or was removed upstream.";

/**
 * The newest text of a library skill from GitHub, for the update review: the same folder (and file, for
 * a single-file skill) at the head of its ref, or for a skill added from the catalog at the commit Ensemble
 * reviewed (`reviewedCommit`). Another skill is never offered in its place.
 */
export async function readLatest(source: GithubSource, options: ReadOptions): Promise<SkillCandidate> {
  const file = singleFileOf(source);
  const reviewed = reviewedCommit(source);
  const input: GithubInput = { kind: "github", repo: source.repo, ref: source.ref, ...(reviewed ? { commit: reviewed } : {}), ...(source.path !== "." ? { path: source.path } : {}), ...(file ? { file } : {}), skills: [] };
  let read: SourceRead;
  try {
    read = await readSkillSource(input, { ...options, ...(source.catalogId ? { catalogId: source.catalogId } : {}) });
  } catch (error) {
    if (error instanceof SkillImportError && (error.kind === "not_found" || error.kind === "no_skills" || error.kind === "not_a_skill")) throw new SkillImportError("not_found", MOVED);
    throw error;
  }
  const same = read.candidates.find((candidate) => candidate.path === source.path);
  if (!same) throw new SkillImportError("not_found", MOVED);
  return same;
}

export type UpstreamCheck =
  | {
      id: string;
      commit: string;
      /** Whether the skill has a newer version than it holds: `updateAvailable(source, upstream)`. */
      changed: boolean;
      /** Its folder or file is gone at the head of its ref. */
      missing?: boolean;
      /** `upstream` is newer than the one stored: send it to `PATCH /api/skills/:id/upstream`. */
      record: boolean;
      upstream: SkillUpstream;
    }
  | { id: string; error: SkillImportErrorKind; message: string; resetAt?: string };

/**
 * Whether GitHub skills changed upstream: one commit lookup per repository and ref, and a tree listing
 * only when that commit is not the newest one already seen (`upstream`, else the skill's own commit).
 * A skill added from the catalog is checked against the commit Ensemble reviewed for it instead
 * (`reviewedCommit`), with no lookup, so its update is always reviewed text.
 * A folder skill is compared by its folder's tree id, a root or single-file skill by its file's blob id,
 * the same rule as `updateAvailable`. Record `upstream` for the rows marked `record`, changed or not,
 * so the next check of an unchanged skill costs no tree listing.
 */
export async function checkUpstream(skills: ReadonlyArray<{ id: string; source: SkillSource | null | undefined; upstream?: SkillUpstream | null }>, options: ReadOptions): Promise<UpstreamCheck[]> {
  const gh: GithubOptions = { fetch: options.fetch, ...(options.token ? { token: options.token } : {}), ...(options.signal ? { signal: options.signal } : {}), ...(options.api ? { api: options.api } : {}), ...(options.raw ? { raw: options.raw } : {}) };
  const groups = new Map<string, { reviewed: string | undefined; rows: Array<{ id: string; source: GithubSource; upstream: SkillUpstream | null }> }>();
  for (const skill of skills) {
    if (skill.source?.kind !== "github") continue;
    const reviewed = reviewedCommit(skill.source);
    const key = reviewed ? `${skill.source.repo.toLowerCase()}@${reviewed}` : `${skill.source.repo.toLowerCase()}#${skill.source.ref}`;
    const group = groups.get(key) ?? { reviewed, rows: [] };
    group.rows.push({ id: skill.id, source: skill.source, upstream: skill.upstream ?? null });
    groups.set(key, group);
  }
  const out: UpstreamCheck[] = [];
  for (const { reviewed, rows } of groups.values()) {
    const { repo, ref } = rows[0]!.source;
    try {
      const commit = reviewed ?? (await resolveCommit(repo, ref, gh));
      const checkedAt = new Date().toISOString();
      const known = (row: (typeof rows)[number]) => row.upstream?.commit ?? row.source.commit;
      for (const row of rows.filter((one) => known(one) === commit)) {
        const upstream = row.upstream ?? { commit, ...(row.source.treeSha ? { treeSha: row.source.treeSha } : {}), checkedAt };
        out.push({ id: row.id, commit, changed: updateAvailable(row.source, upstream), record: false, upstream });
      }
      // Back at the commit it holds (a newer one seen before is not the reviewed one, or the ref moved back): its own ids, no tree listing.
      for (const row of rows.filter((one) => known(one) !== commit && one.source.commit === commit)) {
        const own = row.source.treeSha ? undefined : skillFileOf(row.source)?.sha;
        const upstream: SkillUpstream = { commit, ...(row.source.treeSha ? { treeSha: row.source.treeSha } : {}), ...(own ? { blobSha: own } : {}), checkedAt };
        out.push({ id: row.id, commit, changed: false, record: true, upstream });
      }
      const moved = rows.filter((row) => known(row) !== commit && row.source.commit !== commit);
      if (!moved.length) continue;
      const tree = await repoTree(repo, commit, "", gh);
      const byPath = new Map(tree.map((entry) => [entry.path, entry]));
      for (const row of moved) {
        const folder = row.source.path === "." ? "" : row.source.path;
        const own = skillFileOf(row.source);
        const folderEntry = folder ? byPath.get(folder) : undefined;
        const treeSha = row.source.treeSha && folderEntry?.type === "tree" ? folderEntry.sha : undefined;
        const fileEntry = own ? byPath.get(folder ? `${folder}/${own.path}` : own.path) : undefined;
        const blobSha = !row.source.treeSha && fileEntry?.type === "blob" ? fileEntry.sha : undefined;
        const missing = row.source.treeSha ? !treeSha : !blobSha;
        const upstream: SkillUpstream = { commit, ...(treeSha ? { treeSha } : {}), ...(blobSha ? { blobSha } : {}), checkedAt };
        out.push({ id: row.id, commit, changed: updateAvailable(row.source, upstream), ...(missing ? { missing } : {}), record: true, upstream });
      }
    } catch (error) {
      const kind: SkillImportErrorKind = error instanceof GithubError ? error.kind : "network";
      const resetAt = error instanceof GithubError ? error.details.resetAt : undefined;
      for (const row of rows) out.push({ id: row.id, error: kind, message: copy(kind, options.client) ?? "The source could not be checked.", ...(resetAt ? { resetAt } : {}) });
    }
  }
  return out;
}

export type DiffLine = { kind: "same" | "add" | "remove"; text: string; /** 1-based, in the old text */ old?: number; /** 1-based, in the new text */ new?: number };

/** A line diff of `before` and `after` (Myers), for the update review: every line once, in order. */
export function diffLines(before: string, after: string): { lines: DiffLine[]; added: number; removed: number } {
  const a = before.replace(/\r\n?/g, "\n").split("\n");
  const b = after.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const middle = myers(a.slice(start, endA), b.slice(start, endB));
  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i += 1) lines.push({ kind: "same", text: a[i]!, old: i + 1, new: i + 1 });
  let oldLine = start;
  let newLine = start;
  for (const step of middle) {
    if (step.kind === "same") lines.push({ kind: "same", text: step.text, old: ++oldLine, new: ++newLine });
    else if (step.kind === "remove") lines.push({ kind: "remove", text: step.text, old: ++oldLine });
    else lines.push({ kind: "add", text: step.text, new: ++newLine });
  }
  for (let i = endA; i < a.length; i += 1) lines.push({ kind: "same", text: a[i]!, old: ++oldLine, new: ++newLine });
  return { lines, added: lines.filter((line) => line.kind === "add").length, removed: lines.filter((line) => line.kind === "remove").length };
}

/** Edits past this many make the diff "remove all, add all": the search's memory grows with their square. */
const DIFF_EDITS_MAX = 2000;

/** Myers' O(ND) shortest edit script. */
function myers(a: string[], b: string[]): Array<{ kind: DiffLine["kind"]; text: string }> {
  const n = a.length;
  const m = b.length;
  const replaceAll = () => [...a.map((text) => ({ kind: "remove" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  if (!n || !m) return replaceAll();
  const max = Math.min(n + m, DIFF_EDITS_MAX);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 4);
  // Each round keeps only the diagonals it can reach: rounds d keeps v[-d-1 .. d+1].
  const trace: Int32Array[] = [];
  let done = false;
  for (let d = 0; d <= max && !done; d += 1) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        done = true;
        break;
      }
    }
  }
  if (!done) return replaceAll();
  const steps: Array<{ kind: DiffLine["kind"]; text: string }> = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const snapshot = trace[d]!;
    const at = (k: number) => snapshot[k + d + 1]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      steps.push({ kind: "same", text: a[x - 1]! });
      x -= 1;
      y -= 1;
    }
    if (d > 0) {
      if (x === prevX) steps.push({ kind: "add", text: b[y - 1]! });
      else steps.push({ kind: "remove", text: a[x - 1]! });
      x = prevX;
      y = prevY;
    }
  }
  return steps.reverse();
}
