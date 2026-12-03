/**
 * `ensemble skills add <source>` (docs/26 §2.2): library skills read from their source on this computer,
 * then added to Ensemble with the login key. GitHub is read with this computer's own credentials
 * (`GITHUB_TOKEN`, `GH_TOKEN`, else `gh auth token` for github.com), so private repositories work; they
 * go only to GitHub, never to Ensemble. Nothing is added without a yes: the answer to a question on
 * the terminal, or `--yes`. After adding, the computer's copy of the skills is brought up to date.
 */
import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { promisify } from "node:util";
import { matchesFilter, nameKey, readSkillSource, type SkillCandidate, type SourceRead } from "@ensemble/skill-library";

const execFileAsync = promisify(execFile);
type RunGh = (args: string[]) => Promise<string>;
const runGh: RunGh = async (args) => (await execFileAsync("gh", args, { timeout: 5_000 })).stdout;

/** One request's items and size: under the server's 50 items and 4 MiB (`skills/library.ts`). */
const BATCH_ITEMS = 50;
const BATCH_BYTES = 3.5 * 1024 * 1024;

export type AddOptions = {
  apiBase: string;
  token: string | null;
  /** Skill names to add; none: ask, or the only one. */
  skills: string[];
  all: boolean;
  yes: boolean;
  json: boolean;
  space?: string;
  print: (line: string) => void;
  /** Asks a question on the terminal; null when there is none to ask on. */
  ask?: ((question: string) => Promise<string>) | null;
  /** This computer's GitHub token; looked up when not given. */
  githubToken?: string | null;
};

export type AddResult = {
  added: Array<{ id: string; name: string }>;
  already: Array<{ index: number; id: string; name: string }>;
  errors: Array<{ index: number; error: string }>;
};

/**
 * This computer's GitHub token, if it has one: `GITHUB_TOKEN`, `GH_TOKEN`, else the GitHub CLI's for
 * github.com (never the `GH_HOST` one: the token goes to api.github.com).
 */
export async function githubToken(env: NodeJS.ProcessEnv = process.env, gh: RunGh = runGh): Promise<string | null> {
  const fromEnv = env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    return (await gh(["auth", "token", "-h", "github.com"])).trim() || null;
  } catch {
    return null;
  }
}

/** A terminal question, when there is a terminal. */
export function terminalAsk(): ((question: string) => Promise<string>) | null {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  return async (question) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await prompt.question(question);
    } finally {
      prompt.close();
    }
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** One line about a skill found: its name, where it is, its licence and what to look at. */
function describe(candidate: SkillCandidate, index: number): string[] {
  const flags = candidate.flags.map((flag) => flag.label.toLowerCase());
  return [
    `  ${index + 1}. ${candidate.name}  ${candidate.path}  ${candidate.license ?? "No licence"}${candidate.manualOnly ? "  run by hand" : ""}`,
    `     ${candidate.description.replace(/\s+/g, " ").slice(0, 160)}`,
    ...(flags.length ? [`     Look at: ${flags.join("; ")}`] : []),
  ];
}

/** Which of the skills found to add: named ones, all, the only one, or the person's answer. */
async function choose(read: SourceRead, options: AddOptions): Promise<SkillCandidate[]> {
  const { candidates } = read;
  if (options.all) return candidates;
  if (options.skills.length) {
    const chosen = candidates.filter((candidate) => matchesFilter(candidate.name, options.skills) || matchesFilter(candidate.slug, options.skills));
    if (!chosen.length) throw new Error(`No skill named ${options.skills.join(", ")} there. Found: ${candidates.map((candidate) => candidate.name).join(", ")}.`);
    return chosen;
  }
  if (candidates.length === 1) return candidates;
  if (!options.ask) throw new Error(`${plural(candidates.length, "skill")} there: name the ones to add with --skill, or add every one with --all.`);
  const answer = (await options.ask(`Add which? Numbers with commas, or "all": `)).trim().toLowerCase();
  if (answer === "all") return candidates;
  const picked = answer.split(/[\s,]+/).filter(Boolean).map((part) => Number(part) - 1);
  if (!picked.length || picked.some((index) => !Number.isInteger(index) || !candidates[index])) throw new Error("Nothing added: answer with the numbers listed.");
  return [...new Set(picked)].map((index) => candidates[index]!);
}

/**
 * The id of the space `wanted` names (its id or its name, as `skills list` takes it) among the spaces
 * this key's account can open; refused when the key may not act there. An Ensemble too old to list
 * them gets `wanted` as it is.
 */
async function spaceIdFor(options: AddOptions & { token: string }, wanted: string): Promise<string> {
  const response = await fetch(`${options.apiBase}/api/bridge/spaces`, { headers: { authorization: `Bearer ${options.token}` } });
  if (response.status === 404) return wanted;
  const body = (await response.json().catch(() => null)) as { spaces?: Array<{ id: string; name: string; usable: boolean; refusal?: string }>; note?: string; error?: string } | null;
  if (!response.ok || !body?.spaces) throw new Error(body?.error ?? `Ensemble answered ${response.status}.`);
  const space = body.spaces.find((row) => row.id === wanted) ?? body.spaces.find((row) => nameKey(row.name) === nameKey(wanted));
  if (!space) throw new Error(`This key has no space “${wanted}”. Its spaces: ${body.spaces.map((row) => row.name).join(", ")}.${body.note ? ` ${body.note}` : ""}`);
  if (!space.usable) throw new Error(space.refusal ?? `This key cannot add skills to “${space.name}”.`);
  return space.id;
}

/** `items` in requests of at most 50 and about 3.5 MiB each, in order. */
export function batches<T>(items: readonly T[], bytes: (item: T) => number): T[][] {
  const out: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const item of items) {
    const itemBytes = bytes(item);
    if (current.length && (current.length >= BATCH_ITEMS || size + itemBytes > BATCH_BYTES)) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += itemBytes;
  }
  if (current.length) out.push(current);
  return out;
}

/** Reads `source`, shows what it holds, adds the chosen skills to the key's space and returns what Ensemble did. */
export async function addSkills(source: string, options: AddOptions): Promise<AddResult | null> {
  if (!options.token) throw new Error("Run `ensemble login` first: skills are added with your Ensemble key.");
  // Third-party skills turned on are offered to every editor: never added without a yes.
  if (!options.yes && options.json) throw new Error("Nothing added: with --json nothing is asked, so add --yes to add the skills named.");
  if (!options.yes && !options.ask) throw new Error("Nothing added: there is no terminal to ask on. Add --yes to add without asking.");
  const space = options.space ? await spaceIdFor({ ...options, token: options.token }, options.space) : undefined;
  const token = options.githubToken === undefined ? await githubToken() : options.githubToken;
  if (!options.json) options.print(`Reading ${source}…`);
  const read = await readSkillSource(source, { fetch: globalThis.fetch, client: "cli", ...(token ? { token } : {}) });
  if (!options.json) {
    if (read.tokenRefused) options.print("GitHub refused your token (GITHUB_TOKEN, GH_TOKEN or `gh auth token`); read without it.");
    options.print(`${read.label}${read.commit ? ` · ${read.commit.slice(0, 7)}` : ""}: ${plural(read.candidates.length, "skill")}${read.more ? ` (and ${read.more} more not read)` : ""}`);
    read.candidates.forEach((candidate, index) => describe(candidate, index).forEach((line) => options.print(line)));
    for (const row of read.skipped.slice(0, 5)) options.print(`  Not a skill: ${row.path}: ${row.reason}`);
  }
  const chosen = await choose(read, options);
  if (!options.yes && options.ask) {
    const answer = (await options.ask(`Add ${chosen.map((candidate) => candidate.name).join(", ")}? [y/N] `)).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      options.print("Nothing added.");
      return null;
    }
  }
  const items = chosen.map((candidate) => ({ body: candidate.body, source: candidate.source, license: candidate.license }));
  const result: AddResult = { added: [], already: [], errors: [] };
  let offset = 0;
  for (const batch of batches(items, (item) => Buffer.byteLength(JSON.stringify(item)) + 1)) {
    const response = await fetch(`${options.apiBase}/api/bridge/write/skills`, {
      method: "POST",
      headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json", ...(space ? { "x-ensemble-space": space } : {}) },
      body: JSON.stringify({ items: batch }),
    });
    const body = (await response.json().catch(() => null)) as (AddResult & { error?: string }) | null;
    if (!response.ok || !body) {
      const refused = body?.error ?? `Ensemble answered ${response.status}.`;
      throw new Error(result.added.length ? `${refused} Added before that: ${result.added.map((row) => row.name).join(", ")}.` : refused);
    }
    result.added.push(...body.added.map((row) => ({ id: row.id, name: row.name })));
    result.already.push(...body.already.map((row) => ({ ...row, index: row.index + offset })));
    result.errors.push(...body.errors.map((row) => ({ ...row, index: row.index + offset })));
    offset += batch.length;
  }
  if (options.json) {
    options.print(JSON.stringify(result, null, 2));
    return result;
  }
  if (result.added.length) options.print(`Added ${result.added.map((row) => row.name).join(", ")}, turned on.`);
  for (const row of result.already) options.print(`Already in your skills: ${row.name}.`);
  for (const row of result.errors) options.print(`Not added: ${chosen[row.index]?.name ?? `item ${row.index + 1}`}: ${row.error}`);
  if (result.errors.length && !result.added.length) process.exitCode = 1;
  return result;
}
