#!/usr/bin/env node
/**
 * Keeps the curated catalog (src/catalog.json) true to its sources: for each skill, whether it has
 * scripts and how many files it has at its pinned commit (from the GitHub tree, with the package's own
 * discovery), and the repository's stars. A reviewed pin stays where it is; a skill without one is
 * pinned to the commit its ref points at, and `--refresh` moves every pin there (review the text first).
 * A pin that moves joins the entry's `earlier` list, so a skill added at it is offered the new one as an update.
 * Installs stay as they are unless `--installs` is given (skills.sh search, at most 30 requests a
 * minute). Only the `skills` entries and `generatedAt` are rewritten; every other byte of the file,
 * the roles included, stays as it is.
 *
 *   node --import tsx scripts/build-skill-catalog.mjs            rewrite src/catalog.json, pins kept
 *   node --import tsx scripts/build-skill-catalog.mjs --refresh  move every pin to the head of its ref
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
const refresh = args.has("--refresh");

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
  const repo = skill.source.repo.toLowerCase();
  const hit = (body.skills ?? []).find((row) => String(row.source).toLowerCase() === repo && (row.skillId === skill.id || row.name === skill.id));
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
  const [head, info] = await Promise.all([resolveCommit(repo, ref, gh), repoInfo(repo, gh)]);
  const trees = new Map();
  const treeAt = async (commit) => {
    if (!trees.has(commit)) trees.set(commit, await repoTree(repo, commit, "", gh).catch(() => null));
    return trees.get(commit);
  };
  for (const skill of skills) {
    const pin = refresh || !skill.source.commit ? head : skill.source.commit;
    const folder = skill.source.path === "." ? "" : skill.source.path;
    const tree = await treeAt(pin);
    const own = tree ? discoverSkills(tree, { root: folder }).find((row) => row.path === (folder || ".")) : undefined;
    if (!own) {
      drift.push(`${skill.id}: no SKILL.md at ${repo}/${skill.source.path} (${pin.slice(0, 7)})`);
      next.set(skill.id, skill);
      continue;
    }
    const body = await rawFile(repo, pin, own.skillMd, gh);
    const parsed = parseSkillMd(body, own.path === "." ? repo.split("/")[1] : own.folderName);
    if (!parsed.ok) drift.push(`${skill.id}: its SKILL.md is not a usable skill: ${parsed.reason}`);
    const text = parsed.ok ? parsed.body : body;
    const files = skillFiles(tree, own.path, text);
    const hasScripts = files.some((file) => file.exec);
    const changes = [];
    if (pin !== head) {
      // Its ref moved on: say whether the skill's own files changed since the reviewed pin.
      const now = await treeAt(head);
      const signature = (list) => list.map((file) => `${file.path}:${file.sha}`).join("\n");
      if (!now || signature(skillFiles(now, own.path, text)) !== signature(files)) changes.push(`changed upstream since ${pin.slice(0, 7)} (--refresh moves the pin after a review)`);
    }
    if (!skill.source.commit) changes.push("not pinned");
    if (skill.hasScripts !== hasScripts) changes.push(`hasScripts ${skill.hasScripts} → ${hasScripts}`);
    if (skill.fileCount !== undefined && skill.fileCount !== files.length) changes.push(`files ${skill.fileCount} → ${files.length}`);
    if (changes.length) drift.push(`${skill.id}: ${changes.join(", ")}`);
    const installCount = installs ? ((await installsOf(skill)) ?? skill.popularity?.installs ?? 0) : (skill.popularity?.installs ?? 0);
    const { commit: old, ...source } = skill.source;
    const earlier = old && old !== pin ? [...new Set([...(source.earlier ?? []), old])].slice(-20) : source.earlier;
    const { fileCount: _count, ...rest } = skill;
    next.set(skill.id, {
      ...rest,
      source: { ...source, ...(earlier?.length ? { earlier } : {}), commit: pin },
      popularity: { stars: info.stars, installs: installCount },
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
