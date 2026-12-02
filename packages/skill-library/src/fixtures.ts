/** Test helpers: recorded repositories (src/fixtures, scripts/record-fixtures.mjs) and a GitHub that serves them. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TreeEntry } from "./discover.js";
import type { Fetch } from "./github.js";

export type Fixture = { repo: string; commit: string; defaultBranch: string; license: string | null; tree: TreeEntry[]; files: Record<string, string> };

type Recorded = { repo: string; commit: string; defaultBranch: string; license: string | null; tree: Array<[string, string, string, number?, string?]>; files: Record<string, string> };

const TYPES = { b: "blob", t: "tree", c: "commit" } as const;

/** A recorded repository: its tree (cut to what discovery reads) and file texts by blob id. */
export function fixture(repo: string): Fixture {
  const recorded = JSON.parse(readFileSync(new URL(`./fixtures/${repo.replace("/", "__")}.json`, import.meta.url), "utf8")) as Recorded;
  return {
    ...recorded,
    tree: recorded.tree.map(([path, type, sha, size, mode]) => ({ path, type: TYPES[type as keyof typeof TYPES], sha, ...(size !== undefined ? { size } : {}), ...(mode ? { mode } : {}) })),
  };
}

const sha1 = (text: string) => createHash("sha1").update(text).digest("hex");
export const blobSha = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

/** A repository made from file texts: its blobs, and folders with ids that change when anything inside does. */
export function repoOf(repo: string, files: Record<string, string | { text: string; mode: string }>, options: { commit?: string; defaultBranch?: string; license?: string | null } = {}): Fixture {
  const tree: TreeEntry[] = [];
  const texts: Record<string, string> = {};
  for (const [path, value] of Object.entries(files)) {
    const text = typeof value === "string" ? value : value.text;
    const sha = blobSha(text);
    texts[sha] = text;
    tree.push({ path, type: "blob", sha, size: Buffer.byteLength(text), mode: typeof value === "string" ? "100644" : value.mode });
  }
  const folders = new Set<string>();
  for (const entry of tree) for (let at = entry.path.lastIndexOf("/"); at > 0; at = entry.path.lastIndexOf("/", at - 1)) folders.add(entry.path.slice(0, at));
  for (const folder of folders) {
    const inside = tree.filter((entry) => entry.type === "blob" && entry.path.startsWith(`${folder}/`)).map((entry) => `${entry.path}:${entry.sha}`).sort();
    tree.push({ path: folder, type: "tree", sha: sha1(inside.join("\n")) });
  }
  tree.sort((a, b) => a.path.localeCompare(b.path));
  return { repo, commit: options.commit ?? sha1(`${repo}:${JSON.stringify(texts)}`), defaultBranch: options.defaultBranch ?? "main", license: options.license === undefined ? "MIT" : options.license, tree, files: texts };
}

export type FakeGithub = { fetch: Fetch; calls: string[]; api: string; raw: string };

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });

/**
 * A GitHub that answers for `repos`: repository info, a ref's commit (a branch name, `HEAD` or the
 * commit), recursive trees, and raw files (a SKILL.md not recorded gets a made-up one). `refs` adds
 * branches pointing at other recorded states of a repository.
 */
export function fakeGithub(repos: Fixture[], options: { refs?: Record<string, Fixture>; private?: string[]; rateLimited?: boolean; truncated?: boolean } = {}): FakeGithub {
  const api = "https://api.test";
  const raw = "https://raw.test";
  const calls: string[] = [];
  const byRepo = new Map(repos.map((repo) => [repo.repo.toLowerCase(), repo]));
  const states = [...repos, ...Object.values(options.refs ?? {})];
  const atCommit = (commit: string) => states.find((state) => state.commit === commit);
  const fetch: Fetch = async (input) => {
    calls.push(input);
    const url = new URL(input);
    if (url.origin === api && options.rateLimited) return json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1893456000" });
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (url.origin === api && parts[0] === "repos") {
      const name = `${parts[1]}/${parts[2]}`.toLowerCase();
      const repo = byRepo.get(name);
      if (!repo || options.private?.includes(name)) return json({ message: "Not Found" }, 404);
      if (parts.length === 3) return json({ default_branch: repo.defaultBranch, license: repo.license ? { spdx_id: repo.license } : null, private: false, stargazers_count: 42 });
      if (parts[3] === "commits") {
        const ref = parts.slice(4).join("/");
        const branch = options.refs?.[`${name}#${ref}`];
        if (branch) return new Response(branch.commit);
        if (ref === repo.defaultBranch || ref === "HEAD" || ref === repo.commit || atCommit(ref)) return new Response(atCommit(ref)?.commit ?? repo.commit);
        return json({ message: "No commit found for SHA" }, 422);
      }
      if (parts[3] === "git" && parts[4] === "trees") {
        const state = atCommit(parts[5]!);
        if (state) {
          if (options.truncated && url.searchParams.get("recursive")) return json({ sha: `${state.commit.slice(0, 30)}0000000000`, tree: state.tree.slice(0, 3), truncated: true });
          if (!url.searchParams.get("recursive")) return json({ sha: state.commit, tree: state.tree.filter((entry) => !entry.path.includes("/")), truncated: false });
          return json({ sha: state.commit, tree: state.tree, truncated: false });
        }
        // A folder's own tree, by its id: its entries relative to it.
        for (const candidate of states) {
          const folder = candidate.tree.find((entry) => entry.type === "tree" && entry.sha === parts[5]);
          if (!folder) continue;
          const below = candidate.tree.filter((entry) => entry.path.startsWith(`${folder.path}/`)).map((entry) => ({ ...entry, path: entry.path.slice(folder.path.length + 1) }));
          const recursive = Boolean(url.searchParams.get("recursive"));
          return json({ sha: folder.sha, tree: recursive ? below : below.filter((entry) => !entry.path.includes("/")), truncated: false });
        }
        return json({ message: "Not Found" }, 404);
      }
    }
    if (url.origin === raw) {
      const state = atCommit(parts[2]!);
      const path = parts.slice(3).join("/");
      const entry = state?.tree.find((row) => row.type === "blob" && row.path === path);
      if (!state || !entry) return new Response("404: Not Found", { status: 404 });
      const text = state.files[entry.sha];
      if (text !== undefined) return new Response(text);
      if (/(?:^|\/)SKILL\.md$/i.test(path)) {
        const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")).split("/").pop()! : state.repo.split("/")[1]!;
        return new Response(`---\nname: ${folder}\ndescription: Use when testing ${folder}.\n---\n\n# ${folder}\n`);
      }
      return new Response(`Contents of ${path}\n`);
    }
    return new Response("Not Found", { status: 404 });
  };
  return { fetch, calls, api, raw };
}
