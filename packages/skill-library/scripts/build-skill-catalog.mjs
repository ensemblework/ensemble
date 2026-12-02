#!/usr/bin/env node
/**
 * Pins the curated catalog (src/catalog.json) to what its sources hold now: for each skill, the commit
 * its ref points at, whether it has scripts and how many files it has (from the GitHub tree, with the
 * package's own discovery), and the repository's stars. Installs stay as they are unless `--installs`
 * is given (skills.sh search, at most 30 requests a minute). Only the `skills` entries and
 * `generatedAt` are rewritten; every other byte of the file, the roles included, stays as it is.
 *
 *   node --import tsx scripts/build-skill-catalog.mjs            rewrite src/catalog.json
 *   node --import tsx scripts/build-skill-catalog.mjs --check    report drift only (exit 1 when there is some)
 *   node --import tsx scripts/build-skill-catalog.mjs --installs also refresh install counts
 *
 * A GitHub token (GITHUB_TOKEN, GH_TOKEN, or `gh auth token`) keeps it under the API's limit.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { discoverSkills, skillFiles } from "../src/discover.ts";
import { rawFile, repoInfo, resolveCommit } from "../src/github.ts";
import { repoTree } from "../src/import.ts";
import { parseSkillMd } from "../src/skill-md.ts";

const FILE = fileURLToPath(new URL("../src/catalog.json", import.meta.url));
const args = new Set(process.argv.slice(2));
const check = args.has("--check");
const installs = args.has("--installs");

function token() {
  if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN) return process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

const gh = { fetch: globalThis.fetch, token: token() };
const text = readFileSync(FILE, "utf8");
const catalog = JSON.parse(text);

/** The skills array's text in the file: from `  "skills": [` to its closing `  ],` line. */
function skillsSpan(source) {
  const start = source.indexOf('\n  "skills": [\n');
  const end = source.indexOf('\n  ],\n  "roles": [', start);
  if (start < 0 || end < 0) throw new Error("src/catalog.json does not have its skills array before its roles.");
  return { start: start + 1, end: end + "\n  ],".length };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** skills.sh's install count for a skill, by its repository and name (the CLI's public search; 30 a minute). */
async function installsOf(skill) {
  await sleep(2100);
  const response = await fetch(`https://skills.sh/api/search?q=${encodeURIComponent(skill.id)}&owner=${encodeURIComponent(skill.source.repo.split("/")[0])}`);
  if (!response.ok) return null;
  const body = await response.json();
  const hit = (body.skills ?? []).find((row) => row.source === skill.source.repo && (row.skillId === skill.id || row.name === skill.id));
  return typeof hit?.installs === "number" ? hit.installs : null;
}

const byRepo = new Map();
for (const skill of catalog.skills) {
  const key = `${skill.source.repo}#${skill.source.ref}`;
  byRepo.set(key, [...(byRepo.get(key) ?? []), skill]);
}

const drift = [];
const next = new Map();
for (const skills of byRepo.values()) {
  const { repo, ref } = skills[0].source;
  const [commit, info] = await Promise.all([resolveCommit(repo, ref, gh), repoInfo(repo, gh)]);
  const tree = await repoTree(repo, commit, "", gh);
  const before = new Map();
  for (const skill of skills) {
    const folder = skill.source.path === "." ? "" : skill.source.path;
    const found = discoverSkills(tree, { root: folder });
    const own = found.find((row) => row.path === (folder || "."));
    if (!own) {
      drift.push(`${skill.id}: no SKILL.md at ${repo}/${skill.source.path} (${ref})`);
      next.set(skill.id, skill);
      continue;
    }
    const body = await rawFile(repo, commit, own.skillMd, gh);
    const parsed = parseSkillMd(body, own.path === "." ? repo.split("/")[1] : own.folderName);
    if (!parsed.ok) drift.push(`${skill.id}: its SKILL.md is not a usable skill: ${parsed.reason}`);
    const files = skillFiles(tree, own.path, parsed.ok ? parsed.body : body);
    const hasScripts = files.some((file) => file.exec);
    const changes = [];
    if (skill.source.commit && skill.source.commit !== commit) {
      // Moved: compare the skill's own files with the pinned commit's.
      if (!before.has(skill.source.commit)) before.set(skill.source.commit, await repoTree(repo, skill.source.commit, "", gh).catch(() => null));
      const old = before.get(skill.source.commit);
      const was = old ? skillFiles(old, own.path, parsed.ok ? parsed.body : body).map((file) => `${file.path}:${file.sha}`).join("\n") : null;
      if (was !== files.map((file) => `${file.path}:${file.sha}`).join("\n")) changes.push(`changed upstream since ${skill.source.commit.slice(0, 7)}`);
    }
    if (!skill.source.commit) changes.push("not pinned");
    if (skill.hasScripts !== hasScripts) changes.push(`hasScripts ${skill.hasScripts} → ${hasScripts}`);
    if (skill.fileCount !== undefined && skill.fileCount !== files.length) changes.push(`files ${skill.fileCount} → ${files.length}`);
    if (changes.length) drift.push(`${skill.id}: ${changes.join(", ")}`);
    const stars = info.stars;
    const installCount = installs ? ((await installsOf(skill)) ?? skill.popularity?.installs ?? 0) : (skill.popularity?.installs ?? 0);
    const { commit: _old, ...source } = skill.source;
    const { fileCount: _count, ...rest } = skill;
    next.set(skill.id, {
      ...rest,
      source: { ...source, commit },
      popularity: { stars, installs: installCount },
      hasScripts,
      fileCount: files.length,
    });
  }
}

if (check) {
  if (drift.length) {
    console.log(`${drift.length} catalog skill(s) differ from their sources:`);
    for (const line of drift) console.log(`- ${line}`);
    process.exit(1);
  }
  console.log("The catalog matches its sources.");
  process.exit(0);
}

const skills = catalog.skills.map((skill) => next.get(skill.id) ?? skill);
const span = skillsSpan(text);
const skillsText = `  "skills": ${JSON.stringify(skills, null, 2).replace(/\n/g, "\n  ")},`;
const today = new Date().toISOString().slice(0, 10);
let out = `${text.slice(0, span.start)}${skillsText}${text.slice(span.end)}`;
out = out.replace(/^ {2}"generatedAt": "[^"]*",$/m, `  "generatedAt": "${today}",`);
const rolesBefore = text.slice(text.indexOf('\n  "roles": ['));
const rolesAfter = out.slice(out.indexOf('\n  "roles": ['));
if (rolesBefore !== rolesAfter) throw new Error("The roles would change; nothing was written.");
JSON.parse(out);
writeFileSync(FILE, out);
console.log(`Pinned ${next.size} skills.${drift.length ? ` Notes:\n${drift.map((line) => `- ${line}`).join("\n")}` : ""}`);
