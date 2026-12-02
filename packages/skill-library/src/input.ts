/**
 * What a person pastes to add skills, read into a source: a GitHub repository (with a branch, tag or
 * commit, a folder and skill names), or a web address. skills.sh links and `npx skills add` commands
 * point at GitHub and are read as such; skills.sh itself is never asked (it sends no CORS headers).
 */

export type GithubInput = {
  kind: "github";
  /** `owner/name`. */
  repo: string;
  /** A branch, tag or commit; none: the default branch. */
  ref?: string;
  /** Read at this commit while `ref` stays what updates follow (a catalog skill's reviewed commit). */
  commit?: string;
  /**
   * A link's `tree/<ref>/<path>` read as segments: a branch name may have slashes, so the reader tries
   * `a`, then `a/b`… as the ref, the rest as the folder.
   */
  refPath?: string[];
  /** A folder in the repository. */
  path?: string;
  /** A file the link points at (`SKILL.md`, or another Markdown file), in `path`. */
  file?: string;
  /** Skill names to keep; empty: every skill found. */
  skills: string[];
};

export type UrlInput = {
  kind: "url";
  /** An http(s) address outside GitHub: a SKILL.md, or a site that lists skills under `/.well-known`. */
  url: string;
  skills: string[];
};

export type SkillInput = GithubInput | UrlInput;

export type SkillInputErrorKind =
  /** Nothing pasted. */
  | "empty"
  /** Words that are no link, repository or command. */
  | "not_understood"
  /** A folder on this computer: only the CLI reads those. */
  | "local_path"
  /** GitLab, Bitbucket, Azure Repos and other git hosts. */
  | "unsupported_host"
  /** A skills.sh pack: its list is on skills.sh only. */
  | "skills_sh_pack"
  /** AGENTS.md, CLAUDE.md, copilot-instructions.md: project guidance, not a skill. */
  | "project_guidance";

export type SkillInputResult = { ok: true; input: SkillInput } | { ok: false; error: SkillInputErrorKind; message: string };

const MESSAGES: Record<SkillInputErrorKind, string> = {
  empty: "Paste a GitHub or skills.sh link, or an npx skills command.",
  not_understood: "That is not a GitHub or skills.sh link, an owner/repo name or an npx skills command.",
  local_path: "A folder on your computer can be added from the Ensemble CLI.",
  unsupported_host: "Only GitHub repositories can be read for now.",
  skills_sh_pack: "skills.sh packs cannot be read here. Paste the repository of a skill in it.",
  project_guidance: "This is project guidance for agents, not a skill.",
};

const fail = (error: SkillInputErrorKind): SkillInputResult => ({ ok: false, error, message: MESSAGES[error] });

/** Longer than any link or command a person pastes. */
const INPUT_MAX = 4_000;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const GUIDANCE = /^(?:AGENTS|CLAUDE|GEMINI|copilot-instructions)\.md$/i;
const OTHER_GIT_HOSTS = /^(?:www\.)?(?:gitlab\.com|bitbucket\.org|dev\.azure\.com|[\w-]+\.visualstudio\.com|codeberg\.org|gitea\.com|sr\.ht|git\.sr\.ht)$/i;

/** A version tag (`v1.2.3`, `1.2`) or a full commit id: a pin, not a skill name, after `@`. */
export function isVersionPin(value: string): boolean {
  return /^v?\d+(?:\.\d+)+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value) || /^[0-9a-f]{40}$/i.test(value);
}

/** A link's path part decoded; null when its `%` escapes are not valid. */
function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** The folder parts of a path, without empty, `.` and `..` parts; null when it climbs out. */
function cleanPath(path: string): string | undefined | null {
  const parts: string[] = [];
  for (const raw of path.split("/")) {
    let part: string;
    try {
      part = decodeURIComponent(raw);
    } catch {
      part = raw;
    }
    if (!part || part === ".") continue;
    if (part === ".." || part.includes("\\")) return null;
    parts.push(part);
  }
  return parts.length ? parts.join("/") : undefined;
}

function repoOf(owner: string, name: string): string | null {
  const repo = name.replace(/\.git$/i, "");
  return OWNER.test(owner) && REPO.test(repo) && repo !== "." && repo !== ".." ? `${owner}/${repo}` : null;
}

/** Splits a command line like a shell: quotes group words, a backslash escapes the next character. */
export function shellWords(line: string): string[] {
  const words: string[] = [];
  let current = "";
  let quote: string | null = null;
  let started = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]!;
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && i + 1 < line.length) current += line[++i];
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === "\\" && i + 1 < line.length) {
      current += line[++i];
      started = true;
    } else if (/\s/.test(char)) {
      if (started) words.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) words.push(current);
  return words;
}

/** Flags of `skills add` that take values; every other flag stands alone. */
const VALUE_FLAGS = new Set(["-a", "--agent", "--rename"]);
const SKILL_FLAGS = new Set(["-s", "--skill"]);
const SUBCOMMANDS = new Set(["add", "a", "install", "i", "use"]);

/** `npx skills add <source> -s a -s b …` (npx, bunx, pnpm dlx, yarn dlx; `add-skill`): its source and skill names. */
function fromCommand(words: string[]): { source: string; skills: string[] } | null {
  let at = 0;
  if (words[at] === "npx" || words[at] === "bunx" || words[at] === "pnpx") at += 1;
  else if ((words[at] === "pnpm" || words[at] === "yarn" || words[at] === "bun") && words[at + 1] === "dlx") at += 2;
  else if (words[at] === "bun" && words[at + 1] === "x") at += 2;
  else return null;
  while (words[at]?.startsWith("-")) at += 1;
  const tool = words[at]?.replace(/@[^/]*$/, "");
  if (tool === "add-skill") at += 1;
  else if (tool === "skills") {
    at += 1;
    if (!SUBCOMMANDS.has(words[at] ?? "")) return null;
    at += 1;
  } else return null;
  let source: string | null = null;
  const skills: string[] = [];
  let all = false;
  for (; at < words.length; at += 1) {
    const word = words[at]!;
    const [flag, inline] = word.startsWith("--") && word.includes("=") ? [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)] : [word, null];
    if (SKILL_FLAGS.has(flag)) {
      const values = inline !== null ? [inline] : [];
      if (inline === null) while (at + 1 < words.length && !words[at + 1]!.startsWith("-")) values.push(words[++at]!);
      for (const value of values.flatMap((item) => item.split(","))) {
        if (value.trim() === "*") all = true;
        else if (value.trim()) skills.push(value.trim());
      }
    } else if (VALUE_FLAGS.has(flag)) {
      if (inline === null) while (at + 1 < words.length && !words[at + 1]!.startsWith("-")) at += 1;
    } else if (word === "--all") all = true;
    else if (word.startsWith("-")) continue;
    else if (source === null) source = word;
  }
  return source ? { source, skills: all ? [] : skills } : null;
}

/** `ref` and folder from `tree/<ref>/<path>` segments: the first segment is the ref, the rest a folder. */
function treeParts(segments: string[]): Pick<GithubInput, "ref" | "refPath" | "path"> | null {
  if (!segments.length) return {};
  const path = cleanPath(segments.slice(1).join("/"));
  if (path === null) return null;
  return { ref: segments[0], ...(segments.length > 1 ? { refPath: segments } : {}), ...(path ? { path } : {}) };
}

/** A file in a folder: the folder and the file's name. */
function fileParts(path: string | undefined): { path?: string; file?: string } {
  if (!path) return {};
  const at = path.lastIndexOf("/");
  const file = path.slice(at + 1);
  const folder = at > 0 ? path.slice(0, at) : undefined;
  return { ...(folder ? { path: folder } : {}), file };
}

function github(repo: string, parts: Omit<GithubInput, "kind" | "repo" | "skills">, skills: string[]): SkillInputResult {
  if (parts.file && GUIDANCE.test(parts.file)) return fail("project_guidance");
  return { ok: true, input: { kind: "github", repo, ...parts, skills } };
}

function fromUrl(url: URL, skills: string[]): SkillInputResult {
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);
  if (host === "github.com" || host === "www.github.com") {
    const repo = segments.length >= 2 ? repoOf(segments[0]!, segments[1]!) : null;
    if (!repo) return fail("not_understood");
    const view = segments[2];
    if (!view) return github(repo, {}, skills);
    if (view === "tree" || view === "blob") {
      const tree = treeParts(segments.slice(3));
      if (!tree) return fail("not_understood");
      if (view === "tree") return github(repo, tree, skills);
      // A file: its folder is the skill when it is a SKILL.md; another Markdown file is read on its own.
      const file = fileParts(tree.path);
      const refPath = tree.refPath?.slice(0, -1);
      return github(repo, { ref: tree.ref, ...(refPath && refPath.length > 1 ? { refPath } : {}), ...file }, skills);
    }
    if (view === "commit" && segments[3]) return github(repo, { ref: segments[3] }, skills);
    return github(repo, {}, skills);
  }
  if (host === "raw.githubusercontent.com") {
    const repo = segments.length >= 3 ? repoOf(segments[0]!, segments[1]!) : null;
    if (!repo) return fail("not_understood");
    let rest = segments.slice(2);
    if (rest[0] === "refs" && (rest[1] === "heads" || rest[1] === "tags") && rest.length > 2) rest = rest.slice(2);
    const tree = treeParts(rest);
    if (!tree) return fail("not_understood");
    const refPath = tree.refPath?.slice(0, -1);
    return github(repo, { ref: tree.ref, ...(refPath && refPath.length > 1 ? { refPath } : {}), ...fileParts(tree.path) }, skills);
  }
  if (host === "skills.sh" || host === "www.skills.sh") {
    if (segments[0] === "p") return fail("skills_sh_pack");
    if (segments.length >= 2 && segments[0]!.includes(".")) {
      // skills.sh/<domain>/<skill>: a site that lists its own skills.
      return { ok: true, input: { kind: "url", url: `https://${segments[0]}`, skills: [...skills, ...segments.slice(1, 2)] } };
    }
    const repo = segments.length >= 2 ? repoOf(segments[0]!, segments[1]!) : null;
    if (!repo) return fail("not_understood");
    const skill = segments[2] ? decoded(segments[2]) : undefined;
    if (skill === null) return fail("not_understood");
    return github(repo, {}, [...skills, ...(skill ? [skill] : [])]);
  }
  if (OTHER_GIT_HOSTS.test(host)) return fail("unsupported_host");
  if (url.protocol !== "https:" && url.protocol !== "http:") return fail("not_understood");
  if (segments.length && GUIDANCE.test(segments.at(-1)!)) return fail("project_guidance");
  url.hash = "";
  return { ok: true, input: { kind: "url", url: url.toString(), skills } };
}

/** `owner/repo`, `owner/repo@skill`, `owner/repo@v1.2.0`, `owner/repo/folder`, with an optional `#ref` or `#ref@skill`. */
function fromShorthand(text: string, skills: string[]): SkillInputResult {
  let rest = text;
  let ref: string | undefined;
  const hash = rest.indexOf("#");
  if (hash >= 0) {
    const fragment = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
    const at = fragment.indexOf("@");
    ref = (at >= 0 ? fragment.slice(0, at) : fragment) || undefined;
    if (at >= 0 && fragment.slice(at + 1)) skills = [...skills, fragment.slice(at + 1)];
  }
  const pinned = /^([^/@\s]+)\/([^/@\s]+)@([^/\s]+)$/.exec(rest);
  if (pinned) {
    const repo = repoOf(pinned[1]!, pinned[2]!);
    if (!repo) return fail("not_understood");
    if (!ref && isVersionPin(pinned[3]!)) return github(repo, { ref: pinned[3]! }, skills);
    return github(repo, ref ? { ref } : {}, [...skills, pinned[3]!]);
  }
  const plain = /^([^/\s]+)\/([^/\s]+)(?:\/(.+?))?\/?$/.exec(rest);
  if (!plain) return fail("not_understood");
  const repo = repoOf(plain[1]!, plain[2]!);
  if (!repo) return fail("not_understood");
  let path: string | undefined;
  let skill: string | undefined;
  if (plain[3]) {
    const at = plain[3].lastIndexOf("@");
    const folder = at >= 0 ? plain[3].slice(0, at) : plain[3];
    if (at >= 0) skill = plain[3].slice(at + 1);
    const cleaned = cleanPath(folder);
    if (cleaned === null) return fail("not_understood");
    path = cleaned;
  }
  const file = path && /\.mdc?$/i.test(path) ? fileParts(path) : path ? { path } : {};
  return github(repo, { ...(ref ? { ref } : {}), ...file }, skill ? [...skills, skill] : skills);
}

/** Reads what a person pasted: a link, an `owner/repo` name or an `npx skills add` command. */
export function parseSkillInput(raw: string): SkillInputResult {
  if (raw.length > INPUT_MAX) return fail("not_understood");
  let text = raw.trim().replace(/^[<`'"]+|[>`'"]+$/g, "").trim();
  if (!text) return fail("empty");
  let skills: string[] = [];
  const words = shellWords(text);
  if (words.length > 1 || /^(?:npx|bunx|pnpx|pnpm|yarn|bun)$/.test(words[0] ?? "")) {
    const command = fromCommand(words);
    if (!command) return fail("not_understood");
    text = command.source;
    skills = command.skills;
  }
  if (/^(?:\.{1,2}[\\/]|[\\/]|~[\\/]?|[A-Za-z]:[\\/])/.test(text) || text === "." || text === "..") return fail("local_path");
  if (/^github:/i.test(text)) return fromShorthand(text.slice(7), skills);
  if (/^(?:gitlab|bitbucket):/i.test(text)) return fail("unsupported_host");
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/]([^/]+)\/([^/#]+?)(?:\.git)?(?:#(.+))?$/.exec(text);
  if (ssh) {
    if (!/^(?:www\.)?github\.com$/i.test(ssh[1]!)) return fail("unsupported_host");
    const repo = repoOf(ssh[2]!, ssh[3]!);
    return repo ? github(repo, ssh[4] ? { ref: ssh[4] } : {}, skills) : fail("not_understood");
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(?:www\.)?(?:github\.com|skills\.sh|raw\.githubusercontent\.com)\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
      return fail("not_understood");
    }
    return fromUrl(url, skills);
  }
  if (/\s/.test(text)) return fail("not_understood");
  return fromShorthand(text, skills);
}
