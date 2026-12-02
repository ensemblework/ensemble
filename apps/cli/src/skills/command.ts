/**
 * `ensemble skills` (docs/26 §2.2): the copy of the owner's skills on this computer, which editors find
 * and load through `ensemble mcp`. `list`, `sync`, `where` and `get` read or refresh the copy in
 * `<data>/skills`; `add` adds library skills to Ensemble from a source this computer reads (add.ts).
 */
import { readFile } from "node:fs/promises";
import { addSkills, terminalAsk } from "./add.js";
import { join } from "node:path";
import { cardFor, skillFinder, withoutFrontMatter } from "@ensemble/skill-library";
import { credentialIn, credentialKey, localCards, readLocalCopy, skillFolderPath, skillsRoot, spaceOf, syncSkills, type LocalCopy, type LocalSpace, type SyncResult } from "@ensemble/skill-library/local";

export type SkillsCommandOptions = {
  dataHome: string;
  apiBase: string;
  token: string | null;
  json?: boolean;
  space?: string;
  print?: (line: string) => void;
  /** `add`: the skills to add by name, every one found, no question before adding. */
  skills?: string[];
  all?: boolean;
  yes?: boolean;
  /** `add`: a question on the terminal (tests answer it); this computer's GitHub token. */
  ask?: ((question: string) => Promise<string>) | null;
  githubToken?: string | null;
};

export const SKILLS_USAGE = "Usage: ensemble skills [list] [--space S] [--json] | sync [--json] | where [name] [--space S] | get <name> [--space S] | add <source> [--skill NAME]… [--all] [--yes] [--space S] [--json]";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** One space of the copy: with a key that synced it, among that key's spaces and its own by default. */
function pick(copy: LocalCopy, token: string | null, wanted?: string): LocalSpace | undefined {
  const mine = token ? credentialIn(copy, credentialKey("bridge", `Bearer ${token}`)) : null;
  return mine ? spaceOf(copy, wanted, wanted ? undefined : mine.home, mine.spaces) : spaceOf(copy, wanted);
}

/** The spaces `list` shows: with a key that synced, only that key's (never another account's on this computer). */
function listed(copy: LocalCopy, token: string | null): LocalSpace[] {
  const mine = token ? credentialIn(copy, credentialKey("bridge", `Bearer ${token}`)) : null;
  return mine ? [...copy.spaces.values()].filter((space) => mine.spaces.includes(space.spaceId)) : [...copy.spaces.values()];
}

function noCopy(copy: LocalCopy): string | null {
  return copy.index ? null : "No skills on this computer yet. Run `ensemble skills sync` (needs `ensemble login`).";
}

/** One line on what a sync did. */
export function syncLine(result: SyncResult): string {
  switch (result.status) {
    case "unchanged":
      return `Up to date: ${plural(result.skills, "skill")}.${result.files.fetched ? ` Fetched ${plural(result.files.fetched, "file")} from GitHub.` : ""}`;
    case "updated": {
      const parts = [`${plural(result.skills, "skill")} on this computer`];
      if (result.bodies) parts.push(`${result.bodies} copied`);
      if (result.removed) parts.push(`${result.removed} removed`);
      if (result.files.fetched) parts.push(`${plural(result.files.fetched, "file")} from GitHub`);
      if (result.files.failed) parts.push(`${result.files.failed} not fetched (see ensemble skills list)`);
      return `${parts.join(", ")}.${result.error ? ` ${result.error}` : ""}`;
    }
    case "busy":
      return "Another Ensemble on this computer is updating the skills right now; try again in a moment.";
    case "unavailable":
      return "This Ensemble does not offer skills to this key: Skills may be off for this space, or the server is older than this CLI.";
    default:
      return `Could not update the skills: ${result.error ?? "unknown error"}`;
  }
}

export async function runSkillsCommand(args: string[], options: SkillsCommandOptions): Promise<void> {
  const print = options.print ?? ((line: string) => console.log(line));
  const root = skillsRoot(options.dataHome);
  const [subcommand = "list", ...rest] = args;

  if (subcommand === "add") {
    const source = rest.join(" ").trim();
    if (!source) throw new Error(SKILLS_USAGE);
    const added = await addSkills(source, {
      apiBase: options.apiBase,
      token: options.token,
      skills: options.skills ?? [],
      all: options.all === true,
      yes: options.yes === true,
      json: options.json === true,
      ...(options.space ? { space: options.space } : {}),
      print,
      ask: options.ask === undefined ? terminalAsk() : options.ask,
      ...(options.githubToken !== undefined ? { githubToken: options.githubToken } : {}),
    });
    // Bring this computer's copy in step at once, so editors find the new skills now.
    if (added?.added.length && options.token) {
      const synced = await syncSkills({ root, apiBase: options.apiBase, via: "bridge", headers: { authorization: `Bearer ${options.token}` } });
      if (!options.json) print(syncLine(synced));
    }
    return;
  }

  if (subcommand === "sync") {
    if (!options.token) throw new Error("Run `ensemble login` first: the copy is fetched with your Ensemble key.");
    const result = await syncSkills({ root, apiBase: options.apiBase, via: "bridge", headers: { authorization: `Bearer ${options.token}` } });
    if (options.json) return print(JSON.stringify(result, null, 2));
    print(syncLine(result));
    if (result.status === "failed") process.exitCode = 1;
    return;
  }

  const copy = await readLocalCopy(root);
  if (subcommand === "where") {
    const name = rest[0];
    if (!name) return print(root);
    const space = pick(copy, options.token, options.space);
    const skill = space ? cardFor(skillFinder(await localCards(copy, space)), name) : undefined;
    if (!space || !skill?.folder) throw new Error(`No skill “${name}” on this computer.${noCopy(copy) ? ` ${noCopy(copy)}` : ""}`);
    return print(skill.folder);
  }

  if (subcommand === "get") {
    const name = rest[0];
    if (!name) throw new Error(SKILLS_USAGE);
    const space = pick(copy, options.token, options.space);
    const card = space ? cardFor(skillFinder(await localCards(copy, space)), name) : undefined;
    if (!card?.folder) throw new Error(`No skill “${name}” on this computer.${noCopy(copy) ? ` ${noCopy(copy)}` : ""}`);
    return print(withoutFrontMatter(await readFile(join(card.folder, "SKILL.md"), "utf8")).trimEnd());
  }

  if (subcommand !== "list") throw new Error(SKILLS_USAGE);
  const spaces = options.space ? [pick(copy, options.token, options.space)].filter((space) => space !== undefined) : listed(copy, options.token);
  if (options.json) {
    return print(JSON.stringify({ folder: root, syncedAt: copy.index?.syncedAt ?? null, checkedAt: copy.index?.checkedAt ?? null, spaces: spaces.map((space) => ({ ...space, folder: join(root, space.spaceId) })) }, null, 2));
  }
  const missing = noCopy(copy);
  if (missing) return print(missing);
  for (const space of spaces) {
    print(`${space.name ?? space.spaceId}${space.default ? " (default)" : ""}: ${plural(space.skills.length, "skill")}${space.findSkills ? "" : ", editors may not find them (Settings › Connections)"}`);
    for (const skill of space.skills) {
      const failed = (skill.files ?? []).filter((file) => !file.ok);
      const files = skill.files?.length ? ` · ${plural(skill.files.length - failed.length, "file")}` : "";
      const manual = skill.manualOnly ? " · run by hand" : "";
      print(`  ${skill.kind === "library" ? "library" : "learned"}  ${skill.name}${files}${manual}  ${skillFolderPath(copy, space, skill)}`);
      for (const file of failed.slice(0, 5)) print(`      not fetched: ${file.path}: ${file.reason ?? "unknown"}`);
    }
  }
  print(`Checked ${copy.index?.checkedAt ?? "never"}. Folder: ${root}`);
}
