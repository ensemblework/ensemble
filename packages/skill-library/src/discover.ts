/**
 * Which folders of a repository hold skills, from its file tree alone (the `npx skills` discovery,
 * Agent Skills layouts in the wild): a root `SKILL.md`, the usual containers to depth 3, folders
 * `skills.sh.json` and Claude plugin manifests name, else any `SKILL.md` to depth 5. Copies of one
 * skill (the same skill in a dozen agent folders) come back once, from the preferred place.
 */
import { LICENSE_FILE } from "./license.js";

/** One entry of a GitHub tree listing (`git/trees/<sha>?recursive=1`). */
export type TreeEntry = { path: string; type: "blob" | "tree" | "commit"; sha: string; size?: number; mode?: string };

export type DiscoveredSkill = {
  /** The skill's folder in the repository; `.` is the root. */
  path: string;
  /** The folder's name (the repository's name for a root skill is given by the caller). */
  folderName: string;
  /** The `SKILL.md` path, as the tree spells it. */
  skillMd: string;
  /** The `SKILL.md` blob id. */
  blobSha: string;
  /** The folder's tree id; none for the root (it changes with every file in the repository). */
  treeSha?: string;
  /** `agents/openai.yaml` in the folder, when there is one. */
  openaiYaml?: string;
  /** A label to group a pick list by: the plugin, the `skills.sh.json` grouping or the category folder. */
  group?: string;
  /** Other folders with the same skill. */
  copies: string[];
};

export type DiscoverOptions = {
  /** The folder to look in (a link's folder); none: the repository. */
  root?: string;
  /** Skill names to keep (folder names compared as slugs, `*` globs); empty: every skill. */
  filter?: readonly string[];
  /** JSON files read for discovery (`manifestPaths`), by path. */
  manifests?: Readonly<Record<string, string>>;
};

const CONTAINER_DEPTH = 3;
const FALLBACK_DEPTH = 5;
/**
 * Folders never searched below: build output, tests and examples (their fixtures hold SKILL.md files),
 * retired skills, templates. A skill's own folder may have one of these names (`skills/build`), unless it
 * sits right in the folder searched (`dist/SKILL.md`, a `template/` to copy) or is a test fixture.
 */
const OWN_SKIPPED = new Set(["node_modules", ".git", "__pycache__", "fixtures", "__fixtures__", "testdata", "__tests__"]);
const SKIPPED = new Set(["node_modules", ".git", "dist", "build", "out", "__pycache__", ".venv", "venv", "vendor", "test", "tests", "__tests__", "spec", "fixtures", "__fixtures__", "testdata", "examples", "example", "deprecated", "archive", "archived", "in-progress", "template", "templates"]);

const lower = (text: string) => text.toLowerCase();
const join = (...parts: string[]) => parts.filter((part) => part && part !== ".").join("/");
const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const depthBelow = (path: string, root: string) => (root ? path.slice(root.length + 1) : path).split("/").filter(Boolean).length;
const inside = (path: string, root: string) => !root || path === root || path.startsWith(`${root}/`);

/** Lower-case words joined by hyphens, for comparing a name typed with a folder's or a skill's. */
export const nameKey = (name: string) => lower(name).replace(/[\s_]+/g, "-");

/** True when `name` is one of `filter` (exact, by slug, or a `*` glob). */
export function matchesFilter(name: string, filter: readonly string[]): boolean {
  if (!filter.length) return true;
  const key = nameKey(name);
  return filter.some((wanted) => {
    const want = nameKey(wanted.trim());
    if (!want.includes("*")) return want === key;
    const pattern = new RegExp(`^${want.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return pattern.test(key);
  });
}

/** The JSON files discovery reads when the tree has them: `skills.sh.json`, plugin manifests, `skills-lock.json`. */
export function manifestPaths(tree: readonly TreeEntry[], root = ""): string[] {
  const wanted = new Set(["skills.sh.json", "skills-lock.json", ".claude-plugin/marketplace.json", ".claude-plugin/plugin.json", ".agents/plugins/marketplace.json", ".cursor-plugin/plugin.json"].map((path) => join(root, path)));
  return tree.filter((entry) => entry.type === "blob" && wanted.has(entry.path)).map((entry) => entry.path);
}

function json(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A manifest's `./relative` path resolved from `base`; null for anything else (remote sources, `..`, absolute). */
function localPath(base: string, value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("./")) return null;
  const parts: string[] = base ? base.split("/") : [];
  for (const part of value.slice(2).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") return null;
    parts.push(part);
  }
  return parts.join("/");
}

type Declared = { containers: Array<{ path: string; group?: string; depth: number }>; groups: Map<string, string>; installed: Set<string> };

/** What the repository's manifests say: folders to search, group labels, and skills it only installed for itself. */
function declared(root: string, manifests: Readonly<Record<string, string>>): Declared {
  const out: Declared = { containers: [], groups: new Map(), installed: new Set() };
  const skillsSh = json(manifests[join(root, "skills.sh.json")]);
  if (skillsSh) {
    for (const path of Array.isArray(skillsSh.paths) ? skillsSh.paths : []) {
      const resolved = localPath(root, path);
      if (resolved !== null) out.containers.push({ path: resolved, depth: CONTAINER_DEPTH });
    }
    for (const grouping of Array.isArray(skillsSh.groupings) ? skillsSh.groupings : []) {
      const row = grouping as { title?: unknown; skills?: unknown };
      if (typeof row.title !== "string" || !Array.isArray(row.skills)) continue;
      for (const name of row.skills) if (typeof name === "string") out.groups.set(nameKey(name), row.title);
    }
  }
  /** A plugin's skills: the folders it lists and its `skills/` folder. Its name labels them in a marketplace of several. */
  const plugin = (base: string, manifest: Record<string, unknown>, labelled: boolean) => {
    const name = labelled && typeof manifest.name === "string" ? manifest.name : undefined;
    for (const skill of Array.isArray(manifest.skills) ? manifest.skills : []) {
      const path = localPath(base, skill);
      if (path !== null) out.containers.push({ path, group: name, depth: 1 });
    }
    out.containers.push({ path: join(base, "skills"), group: base !== root ? name : undefined, depth: 1 });
  };
  for (const file of [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]) {
    const marketplace = json(manifests[join(root, file)]);
    if (!marketplace) continue;
    const metadata = marketplace.metadata as { pluginRoot?: unknown } | undefined;
    const pluginRoot = metadata?.pluginRoot === undefined ? root : localPath(root, metadata.pluginRoot);
    if (pluginRoot === null) continue;
    const plugins = Array.isArray(marketplace.plugins) ? marketplace.plugins : [];
    for (const entry of plugins) {
      const row = entry as Record<string, unknown>;
      const base = row.source === undefined ? pluginRoot : localPath(pluginRoot, row.source);
      if (base !== null) plugin(base, row, plugins.length > 1);
    }
  }
  for (const file of [".claude-plugin/plugin.json", ".cursor-plugin/plugin.json"]) {
    const manifest = json(manifests[join(root, file)]);
    if (manifest) plugin(root, manifest, false);
  }
  const lock = json(manifests[join(root, "skills-lock.json")]);
  if (lock && lock.skills && typeof lock.skills === "object") {
    for (const name of Object.keys(lock.skills as object)) out.installed.add(nameKey(name));
  }
  return out;
}

/** `skills.sh.json` groupings: a section title by skill name (`nameKey`). */
export function skillGroupings(manifests: Readonly<Record<string, string>>, root = ""): Map<string, string> {
  return declared(root && root !== "." ? root : "", manifests).groups;
}

/** Where a copy sits, lower first: `skills/`, plugin skills, `.agents/skills`, `.claude/skills`, other agent folders, the rest. */
function placeRank(path: string, root: string): number {
  const rel = root ? path.slice(root.length + 1) : path;
  if (rel === "" || rel === ".") return 0;
  if (rel.startsWith("skills/")) return 1;
  if (/^plugins\/[^/]+\/skills\//.test(rel)) return 2;
  if (rel.startsWith(".agents/skills/")) return 3;
  if (rel.startsWith(".claude/skills/")) return 4;
  if (/^\.[^/]+\/skills\//.test(rel)) return 5;
  return 6;
}

/** An agent's own skill folder at the root (`.claude/skills`, `.agents/skills`, `.github/skills`…). */
const AGENT_FOLDER = /^\.[^/]+\/skills$/;

/**
 * The skills in `tree` under `root`. One per folder holding a `SKILL.md`; copies of one skill (same
 * folder name or same `SKILL.md`) are kept once, from the preferred place, with the others in `copies`.
 */
export function discoverSkills(tree: readonly TreeEntry[], options: DiscoverOptions = {}): DiscoveredSkill[] {
  const root = options.root && options.root !== "." ? options.root.replace(/\/+$/, "") : "";
  const filter = options.filter ?? [];
  const blobs = new Map<string, TreeEntry>();
  const folders = new Map<string, TreeEntry>();
  const skillMds = new Map<string, TreeEntry>();
  for (const entry of tree) {
    if (!inside(entry.path, root)) continue;
    if (entry.type === "tree") folders.set(entry.path, entry);
    if (entry.type !== "blob") continue;
    blobs.set(entry.path, entry);
    if (lower(baseOf(entry.path)) === "skill.md") skillMds.set(parentOf(entry.path), entry);
  }
  const skipped = (folder: string) => {
    const below = (root ? folder.slice(root.length + 1) : folder).split("/").filter(Boolean);
    const own = below.pop();
    if (below.some((part) => SKIPPED.has(lower(part)))) return true;
    return own !== undefined && (OWN_SKIPPED.has(lower(own)) || (!below.length && SKIPPED.has(lower(own))));
  };
  const { containers, groups, installed } = declared(root, options.manifests ?? {});

  const found = new Map<string, { group?: string }>();
  const take = (folder: string, group?: string) => {
    if (!skillMds.has(folder) || skipped(folder)) return;
    if (!found.has(folder)) found.set(folder, { group });
    else if (group && !found.get(folder)!.group) found.get(folder)!.group = group;
  };
  /** Folders below `base` to `depth` levels that hold a SKILL.md, not looking below one that does. */
  const search = (base: string, depth: number, group?: string) => {
    if (base && !folders.has(base) && !skillMds.has(base)) return;
    if (skillMds.has(base)) {
      take(base, group);
      return;
    }
    for (const folder of skillMds.keys()) {
      if (!inside(folder, base) || folder === base) continue;
      const levels = depthBelow(folder, base);
      if (levels > depth) continue;
      // Stop below a folder that is itself a skill.
      let parent = parentOf(folder);
      let nested = false;
      while (parent && inside(parent, base) && parent !== base) {
        if (skillMds.has(parent)) nested = true;
        parent = parentOf(parent);
      }
      if (!nested) take(folder, group);
    }
  };

  // A link straight to a skill's folder: that skill alone.
  if (root && skillMds.has(root)) take(root);
  else {
    const rootSkill = skillMds.has(root);
    if (rootSkill) take(root);
    const standard = [join(root, "skills"), ...[...folders.keys()].filter((path) => inside(path, root) && AGENT_FOLDER.test(root ? path.slice(root.length + 1) : path)), ...[...folders.keys()].filter((path) => /^plugins\/[^/]+\/skills$/.test(root ? path.slice(root.length + 1) : path))];
    for (const container of standard) search(container, CONTAINER_DEPTH);
    for (const container of containers) search(container.path, container.depth, container.group);
    // The root itself, one level deep.
    if (!rootSkill) for (const folder of skillMds.keys()) if (parentOf(folder) === root && folder !== root) take(folder);
    if (!found.size) search(root, FALLBACK_DEPTH);
  }

  // Skills the repository installed for its own agents (its skills-lock.json) are someone else's.
  for (const folder of [...found.keys()]) {
    if (installed.has(nameKey(baseOf(folder))) && AGENT_FOLDER.test(parentOf(root ? folder.slice(root.length + 1) : folder))) found.delete(folder);
  }

  const candidates = [...found.entries()].map(([folder, meta]): DiscoveredSkill => {
    const skillMd = skillMds.get(folder)!;
    const rel = root ? folder.slice(root.length + 1) : folder;
    const category = /^skills\/([^/]+)\/[^/]+$/.exec(rel)?.[1];
    const openai = blobs.get(join(folder, "agents/openai.yaml"));
    return {
      path: folder || ".",
      folderName: baseOf(folder),
      skillMd: skillMd.path,
      blobSha: skillMd.sha,
      ...(folder && folders.get(folder) ? { treeSha: folders.get(folder)!.sha } : {}),
      ...(openai ? { openaiYaml: openai.path } : {}),
      ...(meta.group || groups.get(nameKey(baseOf(folder))) || category ? { group: meta.group ?? groups.get(nameKey(baseOf(folder))) ?? category } : {}),
      copies: [],
    };
  });
  const kept = keepPreferred(candidates, root, (skill) => [nameKey(skill.folderName || "."), skill.blobSha]);
  return filter.length ? kept.filter((skill) => matchesFilter(skill.folderName, filter)) : kept;
}

/**
 * One of each skill: candidates that share any key (a name, a SKILL.md blob id) are one skill, kept
 * from the preferred place (`skills/` first, other copies last); the rest go in its `copies`.
 */
export function keepPreferred<T extends { path: string; copies: string[] }>(skills: readonly T[], root: string, keys: (skill: T) => string[]): T[] {
  const sorted = [...skills].sort((a, b) => placeRank(a.path === "." ? "" : a.path, root) - placeRank(b.path === "." ? "" : b.path, root) || a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  const owner = new Map<string, T>();
  const out: T[] = [];
  for (const skill of sorted) {
    const first = keys(skill).map((key) => owner.get(key)).find(Boolean);
    if (first) {
      first.copies.push(skill.path);
      for (const key of keys(skill)) if (!owner.has(key)) owner.set(key, first);
      continue;
    }
    for (const key of keys(skill)) owner.set(key, skill);
    out.push(skill);
  }
  return out;
}

const SCRIPT = /\.(?:sh|bash|zsh|fish|py|js|cjs|mjs|ts|ps1|psm1|rb|pl|php|bat|cmd)$/i;
/** Beside a root SKILL.md: text a skill reads, not the repository's own files (manifests, guidance for agents, contributing notes). */
const TEXT_RESOURCE = /\.(?:md|mdx|txt|markdown|rst)$/i;
const REPOSITORY_DOCS = /^(?:AGENTS|CLAUDE|GEMINI|CONTRIBUTING|CHANGELOG|CHANGES|HISTORY|CODE_OF_CONDUCT|SECURITY|SUPPORT|CODEOWNERS)(?:\.\w+)?$/i;

/** A file an agent may run: executable in git (`100755`) or a script by its extension. */
export const isScript = (path: string, mode?: string) => mode === "100755" || SCRIPT.test(path);

export type SkillFileEntry = { path: string; size: number; sha: string; exec?: boolean };

/**
 * The files of the skill in `folder`, relative to it: everything in the folder except other skills'
 * folders below it. For a skill at the repository's root (`.`), only what is the skill's own: the
 * text files beside SKILL.md and the files and folders its text points to, never repository tooling.
 */
export function skillFiles(tree: readonly TreeEntry[], folder: string, body = ""): SkillFileEntry[] {
  const base = folder === "." ? "" : folder;
  const blobs = tree.filter((entry) => entry.type === "blob" && inside(entry.path, base) && entry.path !== base);
  const nestedSkills = new Set(blobs.filter((entry) => lower(baseOf(entry.path)) === "skill.md" && parentOf(entry.path) !== base).map((entry) => parentOf(entry.path)));
  const underNested = (path: string) => [...nestedSkills].some((nested) => path.startsWith(`${nested}/`));
  const relative = (path: string) => (base ? path.slice(base.length + 1) : path);
  let kept = blobs.filter((entry) => !underNested(entry.path));
  if (!base) {
    const referenced = referencedPaths(body);
    kept = kept.filter((entry) => {
      const rel = relative(entry.path);
      if (lower(rel) === "skill.md" || rel === "agents/openai.yaml") return true;
      if (!rel.includes("/")) return !rel.startsWith(".") && !REPOSITORY_DOCS.test(rel) && (TEXT_RESOURCE.test(rel) || LICENSE_FILE.test(rel));
      return [...referenced].some((ref) => rel === ref || rel.startsWith(`${ref.replace(/\/$/, "")}/`));
    });
  }
  return kept
    .map((entry) => ({ path: relative(entry.path), size: entry.size ?? 0, sha: entry.sha, ...(isScript(entry.path, entry.mode) ? { exec: true } : {}) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

const PATH_MAX = 300;

/** Relative paths a SKILL.md's text points to: link targets, code spans and bare paths with a folder in them. */
export function referencedPaths(body: string): Set<string> {
  const out = new Set<string>();
  const add = (raw: string) => {
    if (raw.length > PATH_MAX) return;
    const path = raw.trim().replace(/^<|>$/g, "").replace(/[#?].*$/, "").replace(/^\.\//, "").replace(/[.,;:)]+$/, "");
    if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..")) return;
    if (!/^[\w.@-]+(?:\/[\w.@-]+)*\/?$/.test(path)) return;
    out.add(path);
  };
  // Link targets, `](target)`: up to the `)` or a space. Each scan is bounded, as the text comes from anywhere.
  const target = /[^\s)]{0,302}/y;
  for (let at = body.indexOf("]("); at >= 0; ) {
    target.lastIndex = at + 2;
    const found = target.exec(body)![0];
    add(found);
    // Links do not nest: the next one starts after this one.
    at = body.indexOf("](", at + 2 + Math.max(found.length, 0));
  }
  for (const match of body.matchAll(/`([^`\n]{1,300})`/g)) for (const word of match[1]!.split(/\s+/)) if (word.includes("/") || /\.\w{1,5}$/.test(word)) add(word);
  // Bare paths: words with a folder in them.
  for (const word of body.split(/[\s()<>"'`[\]{},;]+/)) if (word.includes("/")) add(word);
  return out;
}
