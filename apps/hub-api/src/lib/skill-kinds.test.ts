import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { LIBRARY_PROVENANCE, skillKind } from "@ensemble/shared-types";
import { LEARNED_ONLY, LEARNED_ONLY_SQL, LIBRARY_ONLY } from "./skill-kinds.js";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Every `skill.findMany/findFirst/findUnique(` call in `text`, as written up to its closing parenthesis. */
function skillQueries(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/\bskill\.find(?:Many|First|Unique)(?:OrThrow)?\(/g)) {
    let depth = 0;
    let end = match.index!;
    for (let at = match.index! + match[0].length - 1; at < text.length; at += 1) {
      if (text[at] === "(") depth += 1;
      if (text[at] === ")") depth -= 1;
      if (depth === 0) {
        end = at + 1;
        break;
      }
    }
    out.push(text.slice(match.index!, end));
  }
  return out;
}

/** Every raw read of `skills` in `text` (a `$queryRaw` template that names the table). */
function rawSkillQueries(text: string): string[] {
  return [...text.matchAll(/\$queryRaw(?:<[^`]*?>)?`([^`]*)`/g)].map((match) => match[1]!).filter((sql) => /\bFROM skills\b/.test(sql));
}

test("the rule: every provenance but library is learned, in a read as in skillKind", () => {
  assert.deepEqual(LEARNED_ONLY, { provenance: { not: LIBRARY_PROVENANCE } });
  assert.deepEqual(LIBRARY_ONLY, { provenance: LIBRARY_PROVENANCE });
  assert.equal(LEARNED_ONLY_SQL.sql, `provenance <> '${LIBRARY_PROVENANCE}'`);
  assert.equal(skillKind({ provenance: "library" }), "library");
  for (const provenance of ["declared", "mined", "bootstrap", "provisional"]) assert.equal(skillKind({ provenance }), "learned", provenance);
});

/** Files another open change rewrites; they ask `skillKind` once it lands. */
const NOT_YET = new Set(["apps/hub-api/src/workspace/agent.ts", "apps/hub-api/src/workspace/turn-packet.ts", "apps/hub-web/components/skills/skills-page.tsx"]);

/** The source files under `dir` (repo relative), tests and generated files left out. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(new URL(dir, REPO), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory() && !["node_modules", ".next", "dist", "out"].includes(entry.name)) out.push(...sources(path));
    else if (entry.isFile() && /\.(ts|tsx|mts|mjs)$/.test(entry.name) && !/\.test\.|\.generated\./.test(entry.name)) out.push(path);
  }
  return out;
}
const REPO = new URL("../../../../", import.meta.url);

test("only skillKind works out a skill's kind: no code compares a provenance with library itself", () => {
  const own = /\bprovenance\s*[!=]==?\s*["']library["']|["']library["']\s*[!=]==?\s*[\w.?]*provenance\b|\bisLearned\b/;
  const found: string[] = [];
  for (const path of ["apps/hub-api/src", "apps/hub-web/app", "apps/hub-web/components", "apps/hub-web/lib", "apps/cli/src", "apps/context-bridge/src", "packages"].flatMap(sources)) {
    if (NOT_YET.has(path)) continue;
    readFileSync(new URL(path, REPO), "utf8").split("\n").forEach((line, index) => {
      if (own.test(line)) found.push(`${path}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, [], "use skillKind(skill) from @ensemble/shared-types (or LEARNED_ONLY / LIBRARY_ONLY in a read)");
});

test("only lib/skill-purpose.ts reads a skill's scope.purpose: everyone else asks purposeOf or NO_PURPOSE_SQL", () => {
  const own = /scope->>'purpose'|\{ purpose\?: unknown \}/;
  const found = sources("apps/hub-api/src").filter((path) => path !== "apps/hub-api/src/lib/skill-purpose.ts" && own.test(readFileSync(new URL(path, REPO), "utf8")));
  assert.deepEqual(found, []);
});

/**
 * The Hub assistant, the miner and Ensemble Node never see a library skill (docs/04 §9): each of their
 * skill queries filters with LEARNED_ONLY, or checks the row it found with skillKind. A new query in
 * these files has to do the same, or be named here with why it may see every kind.
 */
const SITES: Record<string, { learnedOnly: number; checked?: number; everyKind?: number; raw?: number }> = {
  // The open task's skills, and the skills ranked for a message (one raw read).
  "assistant/state.ts": { learnedOnly: 1, raw: 1 },
  // hub_list_skills filters; hub_read_skill reads by id and refuses a library one; hub_manage_skill refuses one at preview and at Apply.
  "assistant/tools/skills.ts": { learnedOnly: 1, checked: 3, everyKind: 3 },
  // @skill:Name typed in a message.
  "assistant/mentions.ts": { learnedOnly: 1 },
  // The existing skills the model reads; a draft's slug match gets a new slug when it is a library skill's.
  "jobs/skill-mining.ts": { learnedOnly: 1, checked: 1, everyKind: 2 },
  // The Node's catalogue of the owner's skills (the start of each, a whole body when its first line needs it, the inlined one's text) and node_skill (names, then the one text).
  "node/skills.ts": { learnedOnly: 2, raw: 3 },
  // Ranked search: learned skills only when asked (`learnedSkillsOnly`), else library hits marked as such.
  "context/graph/search.ts": { learnedOnly: 1, checked: 1 },
  // The bridge brief's howIWork ranks learned skills only (and reads a linked one older than those); ensemble_skills lists and reads both kinds, labelled.
  "bridge/service.ts": { learnedOnly: 2, checked: 2, everyKind: 2 },
};

test("each learned-only consumer uses the rule in every skill query", () => {
  for (const [path, expected] of Object.entries(SITES)) {
    const text = source(path);
    assert.match(text, /from "(?:\.\.\/)+lib\/skill-kinds\.js"/, `${path} imports the rule`);
    const queries = skillQueries(text);
    const filtered = queries.filter((query) => query.includes("LEARNED_ONLY"));
    assert.equal(filtered.length, expected.learnedOnly, `${path}: queries with LEARNED_ONLY\n${queries.join("\n---\n")}`);
    assert.equal(queries.length - filtered.length, expected.everyKind ?? 0, `${path}: queries that see every kind must check what they found\n${queries.join("\n---\n")}`);
    assert.equal((text.match(/\bskillKind\(\w+\) [!=]== "/g) ?? []).length, expected.checked ?? 0, `${path}: rows checked with skillKind`);
    const raw = rawSkillQueries(text);
    assert.equal(raw.length, expected.raw ?? 0, `${path}: raw reads of skills\n${raw.join("\n---\n")}`);
    for (const sql of raw) assert.match(sql, /\$\{LEARNED_ONLY_SQL\}/, `${path}: a raw read of skills filters with LEARNED_ONLY_SQL\n${sql}`);
  }
});

test("the assistant's and Node's search asks for learned skills only; tools that take any record's id refuse a library skill", () => {
  const context = source("assistant/tools/context.ts");
  assert.equal((context.match(/rankedSearch\(/g) ?? []).length, (context.match(/learnedSkillsOnly: true/g) ?? []).length, "every hub_search_work search");
  assert.equal((source("assistant/tools/graph.ts").match(/refuseLibrarySkill\(/g) ?? []).length, 2, "hub_delete_entity and hub_restore_entity");
  assert.equal((source("assistant/tools/record-actions.ts").match(/refuseLibrarySkill\(/g) ?? []).length, 2, "hub_manage_record, at the preview and at Apply");
});

