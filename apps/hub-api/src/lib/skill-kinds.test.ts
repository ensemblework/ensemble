import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isLearned, LEARNED_ONLY } from "./skill-kinds.js";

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

test("the rule: every provenance but library is learned", () => {
  assert.deepEqual(LEARNED_ONLY, { provenance: { not: "library" } });
  assert.equal(isLearned({ provenance: "library" }), false);
  for (const provenance of ["declared", "mined", "bootstrap", "provisional"]) assert.ok(isLearned({ provenance }), provenance);
});

/**
 * The Hub assistant, the miner and Ensemble Node never see a library skill (docs/04 §9): each of their
 * skill queries filters with LEARNED_ONLY, or checks the row it found with isLearned. A new query in
 * these files has to do the same, or be named here with why it may see every kind.
 */
const SITES: Record<string, { learnedOnly: number; checked?: number; everyKind?: number }> = {
  // The instructions' skill list and the open task's skills.
  "assistant/state.ts": { learnedOnly: 2 },
  // hub_list_skills filters; hub_read_skill reads by id and refuses a library one; hub_manage_skill refuses one at preview and at Apply.
  "assistant/tools/skills.ts": { learnedOnly: 1, checked: 3, everyKind: 3 },
  // @skill:Name typed in a message.
  "assistant/mentions.ts": { learnedOnly: 1 },
  // The existing skills the model reads; a draft's slug match gets a new slug when it is a library skill's or one the model was not shown.
  "jobs/skill-mining.ts": { learnedOnly: 1, checked: 1, everyKind: 2 },
  // The Node's catalogue of the owner's skills and node_skill.
  "node/skills.ts": { learnedOnly: 2 },
  // Ranked search: learned skills only when asked (`learnedSkillsOnly`), else library hits marked as such.
  "context/graph/search.ts": { learnedOnly: 1, checked: 1 },
  // The bridge brief's howIWork reads learned skills only; ensemble_skills lists and reads both kinds, labelled.
  "bridge/service.ts": { learnedOnly: 1, everyKind: 2 },
};

test("each learned-only consumer uses the rule in every skill query", () => {
  for (const [path, expected] of Object.entries(SITES)) {
    const text = source(path);
    assert.match(text, /from "(?:\.\.\/)+lib\/skill-kinds\.js"/, `${path} imports the rule`);
    const queries = skillQueries(text);
    const filtered = queries.filter((query) => query.includes("LEARNED_ONLY"));
    assert.equal(filtered.length, expected.learnedOnly, `${path}: queries with LEARNED_ONLY\n${queries.join("\n---\n")}`);
    assert.equal(queries.length - filtered.length, expected.everyKind ?? 0, `${path}: queries that see every kind must check what they found\n${queries.join("\n---\n")}`);
    assert.equal((text.match(/\bisLearned\(/g) ?? []).length, expected.checked ?? 0, `${path}: rows checked with isLearned`);
  }
});

test("the assistant's and Node's search asks for learned skills only; tools that take any record's id refuse a library skill", () => {
  const context = source("assistant/tools/context.ts");
  assert.equal((context.match(/rankedSearch\(/g) ?? []).length, (context.match(/learnedSkillsOnly: true/g) ?? []).length, "every hub_search_work search");
  assert.equal((source("assistant/tools/graph.ts").match(/refuseLibrarySkill\(/g) ?? []).length, 2, "hub_delete_entity and hub_restore_entity");
  assert.equal((source("assistant/tools/record-actions.ts").match(/refuseLibrarySkill\(/g) ?? []).length, 2, "hub_manage_record, at the preview and at Apply");
});
