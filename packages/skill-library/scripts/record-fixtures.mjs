#!/usr/bin/env node
/**
 * Records the repositories the discovery tests read (src/fixtures/*.json): each one's file tree at
 * its current commit, cut to what discovery looks at (SKILL.md folders, manifests, licences and the
 * folders above them; at most 40 skill folders, every file only for the first 8), and the texts of its manifests,
 * licences and SKILL.md files (front matter and the first lines), by blob id. Tests read these instead of the network.
 *
 *   node --import tsx scripts/record-fixtures.mjs [owner/repo …]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LICENSE_FILE } from "../src/license.ts";
import { rawFile, repoInfo, resolveCommit } from "../src/github.ts";
import { repoTree } from "../src/import.ts";

const REPOS = ["obra/superpowers", "mattpocock/skills", "vercel-labs/agent-skills", "pbakaus/impeccable", "blader/humanizer", "alibaba/open-code-review", "trailofbits/skills", "anthropics/skills"];
const MANIFESTS = /(?:^|\/)(?:skills\.sh\.json|skills-lock\.json|\.claude-plugin\/(?:marketplace|plugin)\.json|\.agents\/plugins\/marketplace\.json|\.cursor-plugin\/plugin\.json)$/;
const BODY_LINES = 6;
const FOLDERS_WITH_FILES = 8;
const SKILL_FOLDERS = 40;
const DIR = fileURLToPath(new URL("../src/fixtures/", import.meta.url));

const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
const gh = { fetch: globalThis.fetch, token };
mkdirSync(DIR, { recursive: true });

/** Front matter and the first lines after it: enough to parse, small enough to keep in the repository. */
function cut(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const close = lines[0]?.trim() === "---" ? lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) : -1;
  return lines.slice(0, (close >= 0 ? close + 1 : 0) + BODY_LINES).join("\n");
}

for (const repo of process.argv.slice(2).length ? process.argv.slice(2) : REPOS) {
  const info = await repoInfo(repo, gh);
  const commit = await resolveCommit(repo, info.defaultBranch, gh);
  const tree = await repoTree(repo, commit, "", gh);
  // At most 40 skill folders, plus those in tests, fixtures and examples (discovery must leave them out).
  const allFolders = [...new Set(tree.filter((entry) => entry.type === "blob" && /(?:^|\/)SKILL\.md$/i.test(entry.path)).map((entry) => entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/")))))].sort();
  const skillFolders = new Set([...allFolders.slice(0, SKILL_FOLDERS), ...allFolders.filter((folder) => /(?:^|\/)(?:tests?|fixtures|examples?)(?:\/|$)/.test(folder))]);
  const isSkillMd = (path) => /(?:^|\/)SKILL\.md$/i.test(path) && skillFolders.has(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
  // Every file of the first skill folders (and of the root's); the others keep their SKILL.md only, to keep fixtures small.
  const withFiles = new Set([...skillFolders].sort().slice(0, FOLDERS_WITH_FILES));
  const inSkill = (path) => [...withFiles].some((folder) => (folder === "" ? !path.includes("/") : path.startsWith(`${folder}/`)));
  const keptBlobs = tree.filter((entry) => entry.type === "blob" && (isSkillMd(entry.path) || inSkill(entry.path) || MANIFESTS.test(entry.path) || LICENSE_FILE.test(entry.path.slice(entry.path.lastIndexOf("/") + 1)) || entry.path === "agents/openai.yaml"));
  const keptSet = new Set(keptBlobs);
  const folders = new Set();
  for (const entry of keptBlobs) for (let at = entry.path.lastIndexOf("/"); at > 0; at = entry.path.lastIndexOf("/", at - 1)) folders.add(entry.path.slice(0, at));
  for (const folder of skillFolders) if (folder) folders.add(folder);
  const kept = tree.filter((entry) => (entry.type === "blob" ? keptSet.has(entry) : folders.has(entry.path)));
  // Texts by blob id: the copies of one file are kept once.
  const files = {};
  for (const entry of keptBlobs) {
    if (files[entry.sha] !== undefined) continue;
    const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
    if (/^SKILL\.md$/i.test(name)) files[entry.sha] = cut(await rawFile(repo, commit, entry.path, gh));
    else if (MANIFESTS.test(entry.path) || name === "openai.yaml") files[entry.sha] = await rawFile(repo, commit, entry.path, gh);
    else if (LICENSE_FILE.test(name)) files[entry.sha] = (await rawFile(repo, commit, entry.path, gh)).split("\n").slice(0, 30).join("\n");
  }
  const fixture = {
    repo,
    commit,
    defaultBranch: info.defaultBranch,
    license: info.license,
    tree: kept.map((entry) => [entry.path, entry.type[0], entry.sha, ...(entry.type === "blob" ? [entry.size ?? 0, entry.mode ?? "100644"] : [])]),
    files,
  };
  writeFileSync(`${DIR}${repo.replace("/", "__")}.json`, `${JSON.stringify(fixture)}\n`);
  console.log(`${repo}: ${kept.length} of ${tree.length} entries, ${Object.keys(files).length} files`);
}
