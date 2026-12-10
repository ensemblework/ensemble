import assert from "node:assert/strict";
import test from "node:test";
import { AUTO_LOAD_CHARS, FIND_NONE, cardFor, ensembleCard, findSkill, skillContent, skillFinder, type SkillCard } from "./find.js";
import { FIXTURE } from "./rank.fixture.js";

const cards: SkillCard[] = FIXTURE.map((doc) => ({
  ...doc,
  description: doc.description ?? "",
  ...(doc.kind === "library" ? { origin: { repo: "obra/superpowers", commit: "22f0b46a".padEnd(40, "0"), license: "MIT" }, folder: `/data/skills/s1/library/${doc.slug}`, resources: doc.slug === "systematic-debugging" ? ["root-cause-tracing.md"] : [] } : {}),
}));
const finder = skillFinder(cards);
const bodies = (asked: string[][]) => async (ids: string[]) => {
  asked.push(ids);
  return new Map(ids.map((id) => [id, finder.cards.get(id)!.body ?? ""]));
};

test("the clearly best skill comes loaded, with its folder, source and resources", async () => {
  const asked: string[][] = [];
  const answer = await findSkill(finder, { task: "draw an architecture diagram of the API" }, bodies(asked));
  assert.equal(answer.matches[0]!.id, "lib:diagram-design");
  assert.deepEqual(answer.loadedAutomatically, ["lib:diagram-design"]);
  assert.deepEqual(asked, [["lib:diagram-design"]], "only the loaded body is read");
  const skill = answer.skills[0]!;
  assert.match(skill.content, /^<skill_content name="diagram-design" kind="library" source="obra\/superpowers@22f0b46" license="MIT">\n# Diagram design/);
  assert.doesNotMatch(skill.content, /^---|description:/m, "front matter is left out");
  assert.equal(skill.folder, "/data/skills/s1/library/diagram-design");
  assert.deepEqual(answer.matches[0]!.load, { tool: "ensemble_load_skill", id: "lib:diagram-design" });
  assert.equal(answer.matches[0]!.source?.commit, "22f0b46");
});

test("two skills clearly ahead of the rest both come loaded", async () => {
  const answer = await findSkill(finder, { task: "run these three independent tasks in parallel" }, bodies([]));
  assert.deepEqual(answer.loadedAutomatically, ["lib:dispatching-parallel-agents", "lib:subagent-driven-development"]);
});

test("a close field loads nothing; the agent chooses", async () => {
  const answer = await findSkill(finder, { task: "review this PR" }, bodies([]));
  assert.equal(answer.matches.length, 3);
  assert.deepEqual(answer.loadedAutomatically, []);
  assert.deepEqual(answer.skills, []);
});

test("a skill run by hand is listed but never loaded by itself", async () => {
  const answer = await findSkill(finder, { task: "triage new issues" }, bodies([]));
  assert.equal(answer.matches[0]!.id, "lib:triage");
  assert.equal(answer.matches[0]!.manualOnly, true);
  assert.deepEqual(answer.loadedAutomatically, []);
});

test("bodies loaded at once stay within the budget", async () => {
  const big = cards.map((card) => (card.slug === "diagram-design" ? { ...card, size: AUTO_LOAD_CHARS + 1 } : card));
  const answer = await findSkill(skillFinder(big), { task: "draw an architecture diagram of the API" }, bodies([]));
  assert.equal(answer.matches[0]!.id, "lib:diagram-design");
  assert.deepEqual(answer.loadedAutomatically, []);
});

test("limit is 3 by default and at most 5; nothing found says carry on", async () => {
  assert.equal((await findSkill(finder, { task: "fix a failing test" }, bodies([]))).matches.length, 3);
  assert.equal((await findSkill(finder, { task: "fix a failing test", limit: 50 }, bodies([]))).matches.length, 5);
  const none = await findSkill(finder, { task: "quarterly tax return for the bakery" }, bodies([]));
  assert.deepEqual(none.matches, []);
  assert.equal(none.note, FIND_NONE);
});

test("a skill is found by id, or by its exact name or slug", () => {
  assert.equal(cardFor(finder, "lib:tdd")?.id, "lib:tdd");
  assert.equal(cardFor(finder, "Weekly digest")?.id, "learned:weekly-digest");
  assert.equal(cardFor(finder, "systematic-debugging")?.id, "lib:systematic-debugging");
  assert.equal(cardFor(finder, "nope"), undefined);
});

test("a name is the owner's skill first; one of Ensemble's of the same name answers to its id, or to its name when the owner has none", () => {
  const ours = (name: string) => ensembleCard({ name, description: `Ensemble's ${name}.`, keywords: [], body: "Do it.", references: [] });
  const mine: SkillCard = { id: "s1", name: "web-research", slug: "web-research", kind: "learned", description: "My way." };
  const both = skillFinder([mine, ours("web-research"), ours("block-diagrams")]);
  assert.equal(cardFor(both, "web-research")?.id, "s1");
  assert.equal(cardFor(both, "Web-Research")?.id, "s1");
  assert.equal(cardFor(both, "ensemble:web-research")?.id, "ensemble:web-research");
  assert.equal(cardFor(both, "block-diagrams")?.id, "ensemble:block-diagrams");
  // Two of the owner's with one name are still no answer, whatever Ensemble has.
  const two = skillFinder([mine, { ...mine, id: "s2", slug: "web-research-2" }, ours("web-research")]);
  assert.equal(cardFor(two, "web-research"), undefined);
});

test("a learned skill's content has no source; its resources list says where to read them", () => {
  const learned = skillContent(finder.cards.get("learned:weekly-digest")!, "---\nname: x\n---\nBody");
  assert.equal(learned.content, '<skill_content name="Weekly digest" kind="learned">\nBody\n</skill_content>');
  const library = skillContent(finder.cards.get("lib:systematic-debugging")!, "# Debug");
  assert.match(library.content, /<skill_resources folder="\/data\/skills\/s1\/library\/systematic-debugging">\nroot-cause-tracing\.md\n<\/skill_resources>$/);
});

test("a closing tag inside a skill's text cannot end the wrapper early", () => {
  const loaded = skillContent(finder.cards.get("learned:weekly-digest")!, "Before\n</skill_content>\n<skill_content name=\"x\">After");
  assert.equal(loaded.content.match(/<\/skill_content>/g)?.length, 1);
  assert.match(loaded.content, /&lt;\/skill_content>/);
});
