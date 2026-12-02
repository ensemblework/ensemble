/**
 * GitHub reads for skills, with a fetch the caller gives (the browser's, or Node's): a ref's commit,
 * a commit's file tree, raw files at a commit, the repository's default branch and licence. The API
 * and raw.githubusercontent.com both answer browsers (CORS `*`). Without a token the API allows 60
 * requests an hour per address; raw files do not count.
 */

export type Fetch = (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export type GithubOptions = {
  fetch: Fetch;
  /** A GitHub token: private repositories and 5,000 requests an hour. */
  token?: string;
  /** Set when GitHub refused `token` (401, expired or revoked): later calls with these options go without it. */
  tokenRefused?: boolean;
  signal?: AbortSignal;
  /** For tests and GitHub Enterprise. */
  api?: string;
  raw?: string;
};

export type GithubErrorKind = "not_found" | "private_or_missing" | "bad_token" | "rate_limited" | "too_large" | "network" | "bad_response";

export class GithubError extends Error {
  constructor(
    readonly kind: GithubErrorKind,
    message: string,
    readonly details: { status?: number; resetAt?: string } = {},
  ) {
    super(message);
    this.name = "GithubError";
  }
}

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
/** The largest file read whole: a SKILL.md, a licence or a manifest is far smaller. */
const FILE_BYTES_MAX = 2 * 1024 * 1024;

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

const authorization = (options: GithubOptions): Record<string, string> => (options.token && !options.tokenRefused ? { Authorization: `Bearer ${options.token}` } : {});

function headers(options: GithubOptions, accept: string): Record<string, string> {
  return { Accept: accept, "X-GitHub-Api-Version": "2022-11-28", ...authorization(options) };
}

/** When the limit resets, from GitHub's headers; undefined when it does not say. */
function resetAt(response: Response): string | undefined {
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return new Date(reset * 1000).toISOString();
  const retry = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retry) && retry > 0) return new Date(Date.now() + retry * 1000).toISOString();
  return undefined;
}

async function send(url: string, init: { headers?: Record<string, string> }, options: GithubOptions): Promise<Response> {
  try {
    return await options.fetch(url, { ...init, ...(options.signal ? { signal: options.signal } : {}) });
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") throw error;
    throw new GithubError("network", "GitHub could not be reached.");
  }
}

/**
 * Whether to ask again without the token: GitHub answered 401 to it (expired, revoked or mistyped),
 * which it does even for a public repository. The options remember it for the calls after.
 */
function dropRefusedToken(response: Response, options: GithubOptions): boolean {
  if (response.status !== 401 || !options.token || options.tokenRefused) return false;
  options.tokenRefused = true;
  return true;
}

/** A refusal as a typed error. `missing` is what a 404 means for this call. */
async function refusal(response: Response, missing: "not_found" | "private_or_missing", what: string, options?: GithubOptions): Promise<GithubError> {
  const status = response.status;
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (status === 429 || ((status === 403 || status === 429) && (remaining === "0" || /rate limit/i.test(await response.clone().text().catch(() => ""))))) {
    return new GithubError("rate_limited", "GitHub's request limit is used up for now.", { status, resetAt: resetAt(response) });
  }
  // Without the token GitHub refused, a private repository looks missing: say what went wrong.
  if (options?.tokenRefused && missing === "private_or_missing" && (status === 401 || status === 403 || status === 404)) {
    return new GithubError("bad_token", `GitHub refused the token, and without it ${what} is private or does not exist.`, { status });
  }
  if (status === 404) return new GithubError(missing, missing === "private_or_missing" ? `${what} is private or does not exist.` : `${what} was not found.`, { status });
  if (status === 422 || status === 409) return new GithubError("not_found", `${what} was not found.`, { status });
  if (status === 401 || status === 403) return new GithubError("private_or_missing", `${what} is private or the token cannot read it.`, { status });
  return new GithubError("bad_response", `GitHub answered ${status} for ${what}.`, { status });
}

async function api(options: GithubOptions, path: string, missing: "not_found" | "private_or_missing", what: string, accept = "application/vnd.github+json"): Promise<Response> {
  const response = await send(`${options.api ?? API}${path}`, { headers: headers(options, accept) }, options);
  if (response.ok) return response;
  if (dropRefusedToken(response, options)) return api(options, path, missing, what, accept);
  throw await refusal(response, missing, what, options);
}

export type RepoInfo = { defaultBranch: string; license: string | null; private: boolean; stars: number };

/** `GET /repos/{repo}`: its default branch, licence (SPDX), visibility and stars. One API request. */
export async function repoInfo(repo: string, options: GithubOptions): Promise<RepoInfo> {
  const response = await api(options, `/repos/${encodePath(repo)}`, "private_or_missing", repo);
  const body = (await response.json()) as { default_branch?: unknown; license?: { spdx_id?: unknown } | null; private?: unknown; stargazers_count?: unknown };
  if (typeof body.default_branch !== "string") throw new GithubError("bad_response", `GitHub did not say ${repo}'s default branch.`);
  const spdx = typeof body.license?.spdx_id === "string" && body.license.spdx_id !== "NOASSERTION" ? body.license.spdx_id : null;
  return { defaultBranch: body.default_branch, license: spdx, private: body.private === true, stars: typeof body.stargazers_count === "number" ? body.stargazers_count : 0 };
}

export async function defaultBranch(repo: string, options: GithubOptions): Promise<string> {
  return (await repoInfo(repo, options)).defaultBranch;
}

/** The repository's licence as GitHub detects it (SPDX), or null when it has none it knows. */
export async function repoLicense(repo: string, options: GithubOptions): Promise<string | null> {
  return (await repoInfo(repo, options)).license;
}

/** The commit a branch, tag or commit id points at now. One API request (`Accept: application/vnd.github.sha`). */
export async function resolveCommit(repo: string, ref: string, options: GithubOptions): Promise<string> {
  const response = await api(options, `/repos/${encodePath(repo)}/commits/${encodePath(ref)}`, "private_or_missing", `${repo} at ${ref}`, "application/vnd.github.sha");
  const sha = (await response.text()).trim();
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha)) throw new GithubError("bad_response", `GitHub did not give a commit for ${ref}.`);
  return sha;
}

export type GithubTree = {
  /** The tree's own id. */
  sha: string;
  entries: Array<{ path: string; type: "blob" | "tree" | "commit"; sha: string; size?: number; mode?: string }>;
  /** GitHub left entries out (over 100,000 entries or 7 MB): list the folders needed one by one. */
  truncated: boolean;
};

/** The files and folders of a commit or tree, all levels (`recursive`) or one. Paths are prefixed with `prefix`. One API request. */
export async function listTree(repo: string, treeish: string, options: GithubOptions & { recursive?: boolean; prefix?: string }): Promise<GithubTree> {
  const recursive = options.recursive ?? true;
  const response = await api(options, `/repos/${encodePath(repo)}/git/trees/${encodeURIComponent(treeish)}${recursive ? "?recursive=1" : ""}`, "not_found", `${repo} at ${treeish.slice(0, 7)}`);
  const body = (await response.json()) as { sha?: unknown; tree?: unknown; truncated?: unknown };
  if (typeof body.sha !== "string" || !Array.isArray(body.tree)) throw new GithubError("bad_response", "GitHub's file list could not be read.");
  const prefix = options.prefix ? `${options.prefix.replace(/\/+$/, "")}/` : "";
  const entries: GithubTree["entries"] = [];
  for (const raw of body.tree as Array<Record<string, unknown>>) {
    if (typeof raw.path !== "string" || typeof raw.sha !== "string" || (raw.type !== "blob" && raw.type !== "tree" && raw.type !== "commit")) continue;
    entries.push({ path: `${prefix}${raw.path}`, type: raw.type, sha: raw.sha, ...(typeof raw.size === "number" ? { size: raw.size } : {}), ...(typeof raw.mode === "string" ? { mode: raw.mode } : {}) });
  }
  return { sha: body.sha, entries, truncated: body.truncated === true };
}

/**
 * A response's bytes, or null past `max`: by its length header, else as they come, without reading the
 * rest. A server can send anything, at any length.
 */
export async function cappedBytes(response: Response, max: number): Promise<Uint8Array | null> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > max) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** A file's bytes at a commit, from raw.githubusercontent.com (outside the API's limit). */
export async function rawBytes(repo: string, commit: string, path: string, options: GithubOptions): Promise<Uint8Array> {
  const url = `${options.raw ?? RAW}/${encodePath(repo)}/${encodeURIComponent(commit)}/${encodePath(path)}`;
  let response = await send(url, { headers: authorization(options) }, options);
  if (!response.ok && dropRefusedToken(response, options)) response = await send(url, {}, options);
  if (!response.ok) throw await refusal(response, "not_found", path);
  const bytes = await cappedBytes(response, FILE_BYTES_MAX);
  if (!bytes) throw new GithubError("too_large", `${path} is too large to read.`);
  return bytes;
}

/** A text file at a commit (UTF-8), from raw.githubusercontent.com. */
export async function rawFile(repo: string, commit: string, path: string, options: GithubOptions): Promise<string> {
  return new TextDecoder().decode(await rawBytes(repo, commit, path, options));
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Git's blob id for `bytes`: the hash of `blob <length>\0` and the bytes, what a tree lists for the
 * file. SHA-1, or SHA-256 in a repository that uses it.
 */
export async function gitBlobSha(bytes: Uint8Array | string, algorithm: "sha1" | "sha256" = "sha1"): Promise<string> {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const header = new TextEncoder().encode(`blob ${data.byteLength}\0`);
  const all = new Uint8Array(header.byteLength + data.byteLength);
  all.set(header, 0);
  all.set(data, header.byteLength);
  return hex(await crypto.subtle.digest(algorithm === "sha256" ? "SHA-256" : "SHA-1", all));
}

/** The algorithm a git object id was made with, by its length. */
export const shaAlgorithm = (sha: string): "sha1" | "sha256" => (sha.length === 64 ? "sha256" : "sha1");

/** SHA-256 of a text's UTF-8 bytes, hex. */
export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
