/**
 * Ensemble Node reads its owner's skills with less (node/skills.ts): the catalogue from the start of each body, the
 * text it inlines and node_skill's text for that one skill alone. Its prompts stay as they were: this compares what
 * the earlier reads gave (kept here as they were) with what the new ones give, for owner skills of every shape,
 * long ones included, under the default config and wider ones.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { FULL_MODULE_SET } from "@ensemble/shared-types";
import { DEFAULT_CONTEXT_CONFIG, type SkillsConfig } from "../context/config.js";
import { createHttpHarness } from "../test/http.js";
import type { CatalogueSkill, SkillChoice } from "./skills.js";

const h = await createHttpHarness();
after(() => h.close());
const { BUNDLED_SKILLS, chooseSkills, inlineGuidance, ownerSkills, skillTool, withOwnerText } = await import("./skills.js");
const { toolOk } = await import("../assistant/types.js");
const { purposeOf } = await import("../lib/skill-purpose.js");
const { skillInstructions } = await import("../lib/skill-body.js");

/** `ownerSkills` as it was: the 50 changed last, whole bodies. */
async function ownerSkillsBefore(prisma: PrismaClient, spaceId: string): Promise<CatalogueSkill[]> {
  const rows = await prisma.skill.findMany({
    where: { userId: spaceId, deletedAt: null, enabled: true, provenance: { not: "library" } },
    select: { id: true, name: true, description: true, body: true, scope: true },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return rows
    .filter((row) => !purposeOf(row.scope))
    .map((row) => ({
      name: row.name.trim() || "Untitled skill",
      source: "owner" as const,
      id: row.id,
      description: row.description.trim() || (skillInstructions(row.body).split("\n").find((line) => line.trim() && !line.trim().startsWith("#"))?.trim() ?? ""),
      keywords: [],
      tools: [],
      priority: "p1",
      body: row.body.slice(0, 1_000),
      text: row.body.slice(0, 20_000),
    }));
}

/** node_skill's answer for an owner's skill as it was: up to 200 whole bodies, then the one named. */
async function ownerReadBefore(prisma: PrismaClient, userId: string, name: string) {
  const wanted = name.trim().replace(/^[“"']|[”"']$/g, "").trim();
  const lower = wanted.toLowerCase();
  const rows = await prisma.skill.findMany({ where: { userId, deletedAt: null, enabled: true, provenance: { not: "library" } }, select: { id: true, name: true, slug: true, description: true, body: true, scope: true }, take: 200 });
  const own = rows.filter((row) => !purposeOf(row.scope)).find((row) => row.name.trim().toLowerCase() === lower || row.slug.toLowerCase() === lower || row.id === wanted);
  if (!own) return null;
  return toolOk(
    `Read your owner's skill “${own.name}”.`,
    {
      name: own.name,
      source: "your owner's skill",
      description: own.description,
      text: own.body.slice(0, 12_000),
      ...(own.body.length > 12_000 ? { more: `The rest: hub_read_skill with skillId ${own.id} and offset 12000.` } : {}),
    },
    { href: `/skills?skill=${own.id}` },
  );
}

/** The database as these reads see it, counting the characters (as Postgres counts them) of skill text each read returned. */
function counting(prisma: PrismaClient) {
  const read = { queries: 0, chars: 0, wholeBodies: 0 };
  const text = (rows: unknown) => {
    read.queries += 1;
    for (const row of rows as Array<Record<string, unknown>>) {
      for (const key of ["body", "head", "text"]) if (typeof row[key] === "string") read.chars += [...(row[key] as string)].length;
      if (typeof row.body === "string") read.wholeBodies += 1;
    }
    return rows;
  };
  const db = {
    $queryRaw: (...args: unknown[]) => (prisma.$queryRaw as (...a: unknown[]) => Promise<unknown>)(...args).then(text),
    skill: { findMany: (args: Parameters<PrismaClient["skill"]["findMany"]>[0]) => prisma.skill.findMany(args).then(text) },
    user: prisma.user,
  } as unknown as PrismaClient;
  return { db, read };
}

const lines = (count: number, width: number, letter: string) => Array.from({ length: count }, (_, at) => `${letter.repeat(width)} ${at}`).join("\n");

/** Owner skills of every shape the reads must agree on; the first ones are the newest. */
const SHAPES: Array<{ name: string; description?: string; body: string; slug?: string }> = [
  { name: "Release runbook", body: `${lines(260, 90, "r")}\nThe end.\n` },
  { name: "Weekly digest", description: "The Friday summary of the team's work.", body: "## When to use\n\nFridays.\n" },
  { name: "Front matter notes", body: "﻿---\r\nname: notes\r\ndescription: y\r\n---\r\n\r\n# Title\r\nFirst line here.\r\nMore.\r\n" },
  { name: "Late first line", body: `${"# Heading\n\n".repeat(150)}The real first line.\nAfter.\n` },
  { name: "Straddling line", body: `${"x".repeat(990)} the first line ends past the start\nnext\n` },
  { name: "Long front matter", body: `---\n${"key: value\n".repeat(150)}---\nFirst after the front matter.\n` },
  { name: "Open front matter", body: `---\n${"key: value\n".repeat(150)}` },
  { name: "Emoji at a thousand", description: "Emoji right where the start is cut.", body: `${"a".repeat(999)}😀${"b".repeat(100)}\n` },
  { name: "Emoji at twelve thousand", description: "Long, with an emoji where node_skill cuts it.", body: `${"c".repeat(11_999)}😀${"d".repeat(50)}` },
  { name: "Exactly twelve thousand", description: "As long as node_skill reads.", body: "e".repeat(12_000) },
  { name: "Twelve thousand and one", description: "One past what node_skill reads.", body: "e".repeat(12_001) },
  // 19,999 UTF-16 units, then an emoji across the 20,000 cut: `left(body, 20000)` gives one unit more, which the read cuts off.
  { name: "Emoji at twenty thousand", description: "Long enough to be cut where it is inlined.", body: `${`${"f".repeat(99)}\n`.repeat(199)}${"f".repeat(99)}😀${"g".repeat(50)}\n${lines(30, 99, "h")}` },
  { name: "  ", body: "\n\n   Indented first line.\nSecond.\n" },
  { name: "Empty", body: "" },
  { name: "Exactly a thousand", body: "g".repeat(1_000) },
  { name: "A thousand and one", body: "h".repeat(1_001) },
  { name: "Planning", description: "My own way to plan a release.", body: "Small steps, each with a check.\n" },
  { name: "Résumé écrit", slug: "resume-ecrit", description: "Écrire un résumé.", body: "Court.\n" },
];

test("Node's catalogue, inlined guidance and node_skill answers are byte for byte what they were, from far less of each body", async (t) => {
  const user = await h.asUser();
  const db = h.prisma;
  const base = Date.parse("2026-12-01T00:00:00Z");
  let at = 0;
  const made = async (data: { name: string; description?: string; body: string; slug?: string; provenance?: "declared" | "mined" | "library"; enabled?: boolean; deletedAt?: Date; scope?: object }) =>
    db.skill.create({
      data: { userId: user.id, slug: data.slug ?? `${data.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "untitled"}-${at}`, name: data.name, description: data.description ?? "", body: data.body, provenance: data.provenance ?? "declared", ...(data.enabled === false ? { enabled: false } : {}), ...(data.deletedAt ? { deletedAt: data.deletedAt } : {}), ...(data.scope ? { scope: data.scope } : {}), updatedAt: new Date(base - (at += 1) * 60_000) },
    });
  for (const shape of SHAPES) await made(shape);
  await made({ name: "Morning brief", body: "For the brief only.", scope: { purpose: "morning-brief" } });
  await made({ name: "Library one", description: "Use when a library skill fits.", body: "---\nname: library-one\ndescription: x\n---\nText.\n", provenance: "library" });
  await made({ name: "Turned off", body: "Off.", enabled: false });
  await made({ name: "In Trash", body: "Gone.", deletedAt: new Date() });
  // More than 50: the oldest are left out alike.
  for (let n = 0; n < 40; n += 1) await made({ name: `Filler ${n}`, description: n % 3 ? `Filler number ${n} for the team.` : "", body: `${n % 2 ? "# Filler\n\n" : ""}Filler body ${n}.\n${"z".repeat(n * 50)}` });

  const before = counting(db);
  const after = counting(db);
  const old = await ownerSkillsBefore(before.db, user.id);
  const now = await ownerSkills(after.db, user.id, FULL_MODULE_SET);
  assert.equal(old.length, 49, "50 changed last, less the one made for the morning brief");
  assert.deepEqual(now, old.map(({ text: _text, ...rest }) => rest), "the same entries, in the same order");
  t.diagnostic(`one turn's catalogue: before ${before.read.queries} read, ${before.read.wholeBodies} whole bodies, ${before.read.chars} characters; now ${after.read.queries} reads, ${after.read.wholeBodies} whole bodies, ${after.read.chars} characters`);
  assert.equal(after.read.wholeBodies, 5, "only the five without a description whose first line does not end in the first 1,000 characters");
  assert.ok(after.read.chars * 2 < before.read.chars, `${after.read.chars} of ${before.read.chars} characters`);

  const configs: SkillsConfig[] = [
    DEFAULT_CONTEXT_CONFIG.skills,
    { ...DEFAULT_CONTEXT_CONFIG.skills, inline: { minScore: 3, chars: 20_000 } },
    { ...DEFAULT_CONTEXT_CONFIG.skills, max: 50, budgetChars: 20_000, lineChars: 1_000, inline: { minScore: 0, chars: 1_500 } },
  ];
  const requests = [
    ...SHAPES.map((shape) => `use my ${shape.name.trim() || "untitled skill"} skill for this`),
    "the build fails with this error",
    "how much is a PS5?",
    "plan the release of the app",
    "write the Friday summary of the team's work",
    "filler number 7 for the team",
    "hello",
  ];
  const inlined = { owner: 0, cut: 0, text: 0 };
  for (const config of configs) {
    for (const text of requests) {
      const choose = (skills: readonly CatalogueSkill[]) => chooseSkills({ text, skills: [...BUNDLED_SKILLS, ...skills], has: () => true, config });
      const shown = (choices: SkillChoice[]) => choices.map((choice) => [choice.line, choice.score, choice.strength, choice.why]);
      const was = choose(old);
      const is = choose(now);
      assert.deepEqual(shown(is), shown(was), `catalogue for “${text}”`);
      const reads = after.read.queries;
      const guidance = inlineGuidance(await withOwnerText(after.db, user.id, is, config), config);
      assert.deepEqual(guidance, inlineGuidance(was, config), `inlined for “${text}”`);
      if (after.read.queries > reads) inlined.text += 1;
      if (guidance?.source === "owner") inlined.owner += 1;
      if (guidance?.source === "owner" && guidance.cut) inlined.cut += 1;
    }
  }
  t.diagnostic(`an owner's skill inlined ${inlined.owner} times (${inlined.cut} cut); its text read ${inlined.text} times, one skill each`);
  assert.ok(inlined.owner >= 10 && inlined.cut >= 2, JSON.stringify(inlined));

  const tool = skillTool({ prisma: after.db, node: { userId: user.id }, ownerOnly: true, lineage: { fromNonOwner: false } });
  const rows = await db.skill.findMany({ where: { userId: user.id }, select: { id: true, name: true, slug: true } });
  const names = [...rows.flatMap((row) => [row.name, row.slug, row.id, `“${row.name}”`, row.name.toUpperCase()]), "planning", "debugging", "juggling", "RÉSUMÉ ÉCRIT"];
  const node = { reads: 0, chars: 0 };
  for (const name of names) {
    const wanted = await ownerReadBefore(db, user.id, name);
    const start = { ...after.read };
    const answer = await tool.run({} as never, tool.input.parse({ name })).catch((error: Error) => ({ error: error.message }));
    if (wanted) {
      assert.deepEqual(answer, wanted, `node_skill “${name}”`);
      node.reads += 1;
      node.chars = Math.max(node.chars, after.read.chars - start.chars);
      assert.equal(after.read.wholeBodies, start.wholeBodies, "no whole body read");
    } else {
      assert.ok("error" in answer || (answer.data as { source?: string }).source === "Ensemble", `“${name}” is not the owner's: ${JSON.stringify(answer).slice(0, 200)}`);
    }
  }
  t.diagnostic(`node_skill read ${node.reads} owner skills, at most ${node.chars} characters each (12,001 at most)`);
  assert.ok(node.reads >= SHAPES.length * 3 && node.chars <= 12_001);
});
