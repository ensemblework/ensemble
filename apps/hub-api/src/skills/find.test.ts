/**
 * Hosted find-skill's index (skills/find.ts) without a database: what SQL gives of a text reduces to what the
 * ranker reads of the whole text, each space's index holds its own skills only, the kept indexes stay within their
 * count, size and idle limits and are built again when a space's skills change, and a load reads one skill.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma, PrismaClient } from "@prisma/client";
import { buildSkillIndex, indexedText, rankSkills } from "@ensemble/skill-library";
import { hostedFinders, hostedLoad, indexedFromParts } from "./find.js";

const HEADING = /^(#{1,6}[ \t\r\f\v][^\n]*)/gm;
/** The parts the cards query reads: the text's start and its heading lines, as SQL gives them. */
const parts = (text: string) => ({ head: text.slice(0, 18_500), headings: [...text.matchAll(HEADING)].map((match) => match[1]).join("\n") });

test("the parts SQL reads of a text are what the ranker reads of the whole text, front matter left out", () => {
  const texts = [
    "## When to use\n\nThe weekly digest.\n",
    `---\nname: deploy\ndescription: Ship it\n# a YAML comment, not a heading\nwhen_to_use: when a release goes out\n---\n\n# Deploying\n\n${"Roll out slowly. ".repeat(400)}\n\n## Kubernetes rollouts\n\nOne region first.\n### Rollback\n`,
    `No headings at all, ${"just words ".repeat(300)}`,
  ];
  for (const text of texts) {
    const { head, headings } = parts(text);
    assert.deepEqual(indexedFromParts(head, headings), indexedText(text), text.slice(0, 40));
  }
  // Ranked the same way from the parts as from the whole text.
  const text = texts[1]!;
  // As the CLI's local copy reads it: the whole text, and when_to_use from its front matter.
  const whole = buildSkillIndex([{ id: "a", name: "Deploy", kind: "learned", body: text, whenToUse: indexedText(text).whenToUse }]);
  const fromParts = buildSkillIndex([{ id: "a", name: "Deploy", kind: "learned", ...indexedFromParts(parts(text).head, parts(text).headings) }]);
  for (const task of ["kubernetes rollouts", "rollback a release", "roll out slowly"]) assert.deepEqual(rankSkills(fromParts, { task }), rankSkills(whole, { task }), task);
});

type Row = { id: string; slug: string; name: string; description: string; provenance: string; scope: unknown; source: unknown; license: null; size: number; body: string };

/** A database of skills per space that answers the queries skills/find.ts makes, and counts them. */
function fakeDb(spaces: Record<string, Array<Pick<Row, "id" | "name" | "body">>>) {
  const asked: string[] = [];
  const versions: Record<string, number> = {};
  const rowsOf = (spaceId: string): Row[] =>
    (spaces[spaceId] ?? []).map((skill) => ({ ...skill, slug: skill.name.toLowerCase().replace(/\s+/g, "-"), description: `${skill.name}.`, provenance: "declared", scope: {}, source: null, license: null, size: skill.body.length }));
  const db = {
    async $queryRaw(query: Prisma.Sql) {
      const space = query.values.find((value) => typeof value === "string" && value in spaces) as string | undefined;
      const rows = space ? rowsOf(space) : [];
      if (query.sql.includes("md5(")) {
        asked.push(`fingerprint ${space}`);
        return [{ count: rows.length, sum: `${versions[space ?? ""] ?? 0}:${rows.map((row) => `${row.id}${row.body.length}`).join(",")}` }];
      }
      if (query.sql.includes("regexp_matches")) {
        asked.push(`cards ${space}`);
        return rows.map(({ body, ...row }) => ({ ...row, ...parts(body) }));
      }
      asked.push(`load ${space}`);
      const wanted = query.values.slice(1).map(String);
      return rows.filter((row) => wanted.includes(row.id) || wanted.includes(row.slug) || wanted.includes(row.name.toLowerCase())).slice(0, 3);
    },
  } as unknown as Pick<PrismaClient, "$queryRaw">;
  return { db, asked, touch: (space: string) => void (versions[space] = (versions[space] ?? 0) + 1) };
}

test("each space's index holds its own skills, is kept while they stay the same, and is built again when they change", async () => {
  const spaces = { a: [{ id: "a1", name: "Release notes", body: "## How\n\nShort.\n" }], b: [{ id: "b1", name: "Code review", body: "## How\n\nRead the diff.\n" }] };
  const { db, asked, touch } = fakeDb(spaces);
  const finders = hostedFinders({ spaces: 10, chars: 1_000_000, idleMs: 60_000 });
  const a = await finders.get(db, "a", 0);
  const b = await finders.get(db, "b", 0);
  assert.ok(a.cards.has("a1") && !a.cards.has("b1"), "a space's own skills only");
  assert.ok(b.cards.has("b1") && !b.cards.has("a1"));
  assert.ok(a.cards.has("ensemble:ensemble") && b.cards.has("ensemble:ensemble"), "Ensemble's skills in every space");
  assert.ok(![...a.cards.values()].some((card) => card.body !== undefined), "no text kept but what the index reads");
  asked.length = 0;
  assert.equal(await finders.get(db, "a", 1), a, "unchanged: the same index");
  assert.deepEqual(asked, ["fingerprint a"], "one small read");
  spaces.a.push({ id: "a2", name: "Diagram style", body: "Left to right." });
  touch("a");
  const again = await finders.get(db, "a", 2);
  assert.notEqual(again, a);
  assert.ok(again.cards.has("a2"));
  assert.equal(await finders.get(db, "b", 2), b, "another space's change leaves this one's");
});

test("kept indexes stay within their count and their size, the least recently used going first, and none unused past its time", async () => {
  const spaces = Object.fromEntries(["a", "b", "c", "d"].map((id) => [id, [{ id: `${id}1`, name: `Skill ${id}`, body: `${id} `.repeat(500) }]]));
  const { db } = fakeDb(spaces);
  const counted = hostedFinders({ spaces: 2, chars: 1_000_000, idleMs: 60_000 });
  await counted.get(db, "a", 0);
  await counted.get(db, "b", 1);
  await counted.get(db, "a", 2);
  await counted.get(db, "c", 3);
  assert.deepEqual(counted.stats().ids, ["a", "c"], "b was used least recently");

  const one = hostedFinders({ spaces: 10, chars: 1_000_000, idleMs: 60_000 });
  await one.get(db, "a", 0);
  const size = one.stats().chars;
  assert.ok(size > 1_000, `${size} characters`);
  const sized = hostedFinders({ spaces: 10, chars: Math.floor(size * 2.5), idleMs: 60_000 });
  for (const [at, id] of ["a", "b", "c", "d"].entries()) await sized.get(db, id, at);
  assert.deepEqual(sized.stats().ids, ["c", "d"], "within the size, the newest kept");
  assert.ok(sized.stats().chars <= size * 2.5);
  const alone = hostedFinders({ spaces: 10, chars: 10, idleMs: 60_000 });
  await alone.get(db, "a", 0);
  assert.deepEqual(alone.stats().ids, ["a"], "the index just asked for stays, even over the size");

  const idle = hostedFinders({ spaces: 10, chars: 1_000_000, idleMs: 60_000 });
  await idle.get(db, "a", 0);
  await idle.get(db, "b", 30_000);
  await idle.get(db, "c", 70_000);
  assert.deepEqual(idle.stats().ids, ["b", "c"], "a was unused for over a minute");
});

test("a load reads the one skill it names, never the space's index; a name is the space's own skill first", async () => {
  const { db, asked } = fakeDb({ a: [{ id: "a1", name: "web-research", body: "My own way of searching." }, { id: "a2", name: "Digest", body: "Weekly." }] });
  const own = (await hostedLoad(db, "a", "web-research")) as { id: string; kind: string };
  assert.deepEqual([own.id, own.kind], ["a1", "learned"], "the owner's skill of that name");
  const ours = (await hostedLoad(db, "a", "ensemble:web-research")) as { id: string; kind: string; content: string };
  assert.deepEqual([ours.id, ours.kind], ["ensemble:web-research", "ensemble"], "ensemble:<name> is always Ensemble's");
  assert.match(ours.content, /^<skill_content name="web-research" kind="ensemble">/);
  assert.equal(((await hostedLoad(db, "a", "block-diagrams")) as { id: string }).id, "ensemble:block-diagrams", "Ensemble's by its name when the space has none");
  assert.equal(((await hostedLoad(db, "a", "a2")) as { id: string }).id, "a2");
  assert.equal(await hostedLoad(db, "a", "planning"), null, "a node's own skill is not an agent's");
  assert.ok(asked.every((query) => query.startsWith("load")), asked.join(", "));
});
