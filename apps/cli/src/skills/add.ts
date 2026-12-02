/**
 * `ensemble skills add <source>` (docs/26 §2.2): library skills read from their source on this computer,
 * then added to Ensemble with the login key. GitHub is read with this computer's own credentials
 * (`GITHUB_TOKEN`, `GH_TOKEN`, else `gh auth token`), so private repositories work; they go only to
 * GitHub, never to Ensemble. After adding, the computer's copy of the skills is brought up to date.
 */
import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { promisify } from "node:util";
import { matchesFilter, readSkillSource, type SkillCandidate, type SourceRead } from "@ensemble/skill-library";

const run = promisify(execFile);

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

/** This computer's GitHub token, if it has one: `GITHUB_TOKEN`, `GH_TOKEN`, else the GitHub CLI's. */
export async function githubToken(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const fromEnv = env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const { stdout } = await run("gh", ["auth", "token"], { timeout: 5_000 });
    return stdout.trim() || null;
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

/** Reads `source`, shows what it holds, adds the chosen skills to the key's space and returns what Ensemble did. */
export async function addSkills(source: string, options: AddOptions): Promise<AddResult | null> {
  if (!options.token) throw new Error("Run `ensemble login` first: skills are added with your Ensemble key.");
  const token = options.githubToken === undefined ? await githubToken() : options.githubToken;
  if (!options.json) options.print(`Reading ${source}…`);
  const read = await readSkillSource(source, { fetch: globalThis.fetch, ...(token ? { token } : {}) });
  if (!options.json) {
    options.print(`${read.label}${read.commit ? ` · ${read.commit.slice(0, 7)}` : ""}: ${plural(read.candidates.length, "skill")}${read.more ? ` (and ${read.more} more not read)` : ""}`);
    read.candidates.forEach((candidate, index) => describe(candidate, index).forEach((line) => options.print(line)));
    for (const row of read.skipped.slice(0, 5)) options.print(`  Not a skill: ${row.path}: ${row.reason}`);
  }
  const chosen = await choose(read, options);
  if (!options.yes && options.ask && !options.json) {
    const answer = (await options.ask(`Add ${chosen.map((candidate) => candidate.name).join(", ")}? [y/N] `)).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      options.print("Nothing added.");
      return null;
    }
  }
  const response = await fetch(`${options.apiBase}/api/bridge/write/skills`, {
    method: "POST",
    headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json", ...(options.space ? { "x-ensemble-space": options.space } : {}) },
    body: JSON.stringify({ items: chosen.map((candidate) => ({ body: candidate.body, source: candidate.source, license: candidate.license })) }),
  });
  const body = (await response.json().catch(() => null)) as (AddResult & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error ?? `Ensemble answered ${response.status}.`);
  const result: AddResult = { added: body.added.map((row) => ({ id: row.id, name: row.name })), already: body.already, errors: body.errors };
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
