import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { DEFAULT_SETTINGS, FULL_MODULE_SET, SKILL_TRUST } from "@ensemble/shared-types";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { ToolContext } from "../assistant/types.js";

const h = await createHttpHarness();
const scratch = mkdtempSync(join(tmpdir(), "ensemble-library-"));
after(async () => {
  rmSync(scratch, { recursive: true, force: true });
  await h.close({ endRuns: true });
});
const { getTool } = await import("../assistant/registry.js");
const { buildHubState, loadOpenPage } = await import("../assistant/state.js");
const { resolveTypedMentions } = await import("../assistant/mentions.js");
const { applyMinedSkills } = await import("../jobs/skill-mining.js");
const { ownerSkills, skillTool } = await import("../node/skills.js");
const { buildBrief, listSkills, readItem, searchHub } = await import("../bridge/service.js");
const { packetSource } = await import("../workspace/turn-packet.js");
const { ownerSkillsHere } = await import("../workspace/run-skills.js");
const { keepRunContext } = await import("../workspace/run-context.js");
const { addLibrarySkills } = await import("./library.js");
const { catalogSkill } = await import("@ensemble/skill-library/catalog");
const { saveSettings } = await import("../lib/settings.js");

const COMMIT = "22f0b463e7a5e579904dd6211a520321035526f7";
const NEWER = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const BLOB = "0123456789abcdef0123456789abcdef01234567";
const TREE = "89abcdef0123456789abcdef0123456789abcdef";

const skillMd = (name: string, description = `Use when ${name} fits.`, extra = "") => `---\nname: ${name}\ndescription: ${description}\nlicense: MIT\n${extra}---\n\n# ${name}\n\nFollow the steps.\n`;
const github = (path: string, over: Record<string, unknown> = {}) => ({
  kind: "github",
  repo: "obra/superpowers",
  ref: "main",
  commit: COMMIT,
  path,
  treeSha: TREE,
  url: `https://github.com/${typeof over.repo === "string" ? over.repo : "obra/superpowers"}/tree/${COMMIT}/${path}`,
  files: [
    { path: "SKILL.md", size: 120, sha: BLOB },
    { path: "scripts/find.sh", size: 30, sha: BLOB, exec: true },
  ],
  ...over,
});

async function add(user: HttpUser, items: unknown[]) {
  const response = await user.inject({ method: "POST", url: "/api/skills/library", payload: { items } });
  assert.equal(response.statusCode, 200, response.body);
  return response.json() as { added: Array<Record<string, any>>; already: Array<{ index: number; id: string; name: string }>; errors: Array<{ index: number; error: string }> };
}
const read = async (user: HttpUser, id: string) => (await user.inject({ method: "GET", url: `/api/skills/${id}` })).json().skill;
const context = (u: HttpUser): ToolContext => ({ app: h.app, prisma: h.prisma, userId: u.id, actor: "agent", settings: { ...DEFAULT_SETTINGS }, requestHeaders: { cookie: u.cookie } }) as ToolContext;
async function tool(u: HttpUser, name: string, input: unknown) {
  const found = getTool(name)!;
  return found.run(context(u), found.input.parse(input));
}

test("adding from a source: turned on, provenance library, the text as fetched, its source, licence and first version", async () => {
  const user = await h.asUser();
  const body = skillMd("systematic-debugging", "Use when a bug needs its root cause.");
  const result = await add(user, [{ body, source: github("skills/systematic-debugging") }]);
  assert.deepEqual([result.already, result.errors], [[], []]);
  const [summary] = result.added;
  assert.equal(summary!.kind, "library");
  assert.equal(summary!.slug, "systematic-debugging");
  assert.equal(summary!.fileCount, 2);
  assert.deepEqual(summary!.source.files.map((file: { path: string }) => file.path), ["SKILL.md"], "the list keeps only the skill's own file");
  assert.equal(summary!.catalogName, null, "not added from the catalog");
  const skill = await read(user, summary!.id);
  assert.deepEqual(
    { provenance: skill.provenance, kind: skill.kind, enabled: skill.enabled, body: skill.body, name: skill.name, description: skill.description, license: skill.license, edited: skill.edited },
    { provenance: "library", kind: "library", enabled: true, body, name: "systematic-debugging", description: "Use when a bug needs its root cause.", license: "MIT", edited: false },
  );
  assert.ok(skill.fetchedAt);
  assert.equal(skill.source.commit, COMMIT);
  assert.deepEqual(skill.versions.map((row: any) => [row.version, row.note, row.source?.commit]), [[1, "Added from obra/superpowers · 22f0b46", COMMIT]]);
  const ledger = await h.prisma.auditLedger.findFirstOrThrow({ where: { userId: user.id, action: "skill.add" } });
  assert.deepEqual(ledger.payload, { id: skill.id, source: "github", repo: "obra/superpowers", path: "skills/systematic-debugging", commit: COMMIT });
});

test("the same source twice comes back as already there; a name in use gets a number; bad items say why", async () => {
  const user = await h.asUser();
  await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Brainstorming" } });
  const first = await add(user, [
    { body: skillMd("brainstorming"), source: github("skills/brainstorming") },
    { body: skillMd("brainstorming", "Another repository's."), source: github("skills/brainstorming", { repo: "acme/skills" }) },
    { body: skillMd("brainstorming"), source: github("skills/brainstorming") },
    { body: "no front matter", source: github("skills/x") },
    { body: skillMd("bad"), source: { kind: "github", repo: "obra/.." } },
    { body: "x".repeat(100_001), source: { kind: "text" } },
  ]);
  assert.deepEqual(first.added.map((row) => row.slug), ["brainstorming-2", "brainstorming-3"], "the learned one keeps its slug");
  assert.deepEqual(first.already, [{ index: 2, id: first.added[0]!.id, name: "brainstorming" }], "a repeat in one request is the one just added");
  assert.deepEqual(first.errors.map((row) => row.index), [3, 4, 5]);
  assert.match(first.errors[0]!.error, /no front matter/);
  assert.match(first.errors[2]!.error, /over 100,000 characters/);
  const again = await add(user, [{ body: skillMd("brainstorming"), source: github("skills/brainstorming", { repo: "OBRA/superpowers", commit: NEWER }) }]);
  assert.deepEqual(again.already, [{ index: 0, id: first.added[0]!.id, name: "brainstorming" }], "the same repository and folder, at any commit");
  const text = await add(user, [{ body: skillMd("pasted"), source: { kind: "text" }, name: "My pasted skill", license: null }]);
  assert.equal(text.added[0]!.name, "My pasted skill");
  assert.equal(text.added[0]!.license, null);
  const url = await add(user, [{ body: skillMd("release"), source: { kind: "url", url: "https://example.com/skills/release/SKILL.md", sha256: "a".repeat(64) } }]);
  assert.equal((await read(user, url.added[0]!.id)).versions[0].note, "Added from example.com");
  const checked = await add(user, [
    { body: skillMd("systematic-debugging"), source: github("skills/systematic-debugging", { catalogId: "systematic-debugging", url: `https://github.com/obra/superpowers/tree/${COMMIT}/skills/systematic-debugging` }) },
    { body: skillMd("fake"), source: github("skills/fake", { catalogId: "systematic-debugging" }) },
    { body: skillMd("unknown"), source: github("skills/unknown", { catalogId: "no-such-skill" }) },
    { body: skillMd("elsewhere"), source: github("skills/elsewhere", { url: "https://evil.example/obra/superpowers" }) },
  ]);
  assert.equal(checked.added.length, 1, "the catalog's own skill");
  assert.deepEqual(checked.errors.map((row) => [row.index, row.error]), [
    [1, "That is not where the catalog's skill is."],
    [2, "That skill is not in the catalog."],
    [3, "Expected a link to the repository on github.com."],
  ]);
  const hostile = await add(user, [{ body: `---\nname: x\ndescription: d\na${" ".repeat(99_900)}x\n---\n`, source: { kind: "text" } }]);
  assert.match(hostile.errors[0]!.error, /over 16,384 characters/, "refused before it is read");
  const tooMany = await user.inject({ method: "POST", url: "/api/skills/library", payload: { items: Array.from({ length: 51 }, () => ({})) } });
  assert.equal(tooMany.statusCode, 400);
  const empty = await user.inject({ method: "POST", url: "/api/skills/library", payload: { items: [] } });
  assert.equal(empty.statusCode, 400);
});

test("adding a source whose copy is in Trash brings that copy back, with its id and the new text, never a second one", async () => {
  const user = await h.asUser();
  const [first] = (await add(user, [{ body: skillMd("triage"), source: github("skills/triage") }])).added;
  const trashed = await user.inject({ method: "DELETE", url: `/api/skills/${first!.id}` });
  assert.equal(trashed.statusCode, 200, trashed.body);
  const newer = skillMd("triage", "Use when a bug needs sorting.");
  const again = await add(user, [{ body: newer, source: github("skills/triage", { commit: "d".repeat(40) }) }]);
  assert.deepEqual([again.added.map((row) => row.id), again.already], [[first!.id], []], "the same skill, added again");
  const back = await h.prisma.skill.findUniqueOrThrow({ where: { id: first!.id } });
  assert.deepEqual([back.deletedAt, back.slug, back.body, back.version, back.description], [null, first!.slug, newer, 2, "Use when a bug needs sorting."]);
  assert.equal(await h.prisma.skill.count({ where: { userId: user.id } }), 1, "no triage-2 beside it");
  const same = await add(user, [{ body: newer, source: github("skills/triage", { commit: "d".repeat(40) }) }]);
  assert.deepEqual(same.already.map((row) => row.id), [first!.id], "once back, it is already there");
});

test("update from the source: a new version with its source, a stale screen is refused, learned skills are not updated", async () => {
  const user = await h.asUser();
  const [added] = (await add(user, [{ body: skillMd("writing-plans"), source: github("skills/writing-plans") }])).added;
  const id = added!.id;
  await user.inject({ method: "PATCH", url: `/api/skills/${id}/upstream`, payload: { upstream: { commit: NEWER, treeSha: BLOB, checkedAt: "2026-12-02T10:00:00.000Z" } } });
  const newer = skillMd("writing-plans", "Use when a plan is needed.");
  const stale = await user.inject({ method: "POST", url: `/api/skills/${id}/update`, payload: { body: newer, source: github("skills/writing-plans", { commit: NEWER }), expectedVersion: 2 } });
  assert.equal(stale.statusCode, 409);
  const updated = await user.inject({ method: "POST", url: `/api/skills/${id}/update`, payload: { body: newer, source: github("skills/writing-plans", { commit: NEWER }), expectedVersion: 1 } });
  assert.equal(updated.statusCode, 200, updated.body);
  const skill = updated.json().skill;
  assert.deepEqual([skill.version, skill.body, skill.description, skill.source.commit, skill.upstream, skill.edited], [2, newer, "Use when a plan is needed.", NEWER, null, false]);
  assert.deepEqual(skill.versions.map((row: any) => [row.version, row.note, row.source.commit]), [
    [2, "Updated from obra/superpowers · a1b2c3d", NEWER],
    [1, "Added from obra/superpowers · 22f0b46", COMMIT],
  ]);
  assert.ok(await h.prisma.auditLedger.findFirst({ where: { userId: user.id, action: "skill.update" } }));
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Mine" } })).json().skill;
  const refused = await user.inject({ method: "POST", url: `/api/skills/${learned.id}/update`, payload: { body: newer, source: github("skills/writing-plans"), expectedVersion: 1 } });
  assert.equal(refused.statusCode, 400);
  for (const other of [github("skills/other"), github("skills/writing-plans", { repo: "acme/fork" }), { kind: "url", url: "https://example.com/SKILL.md", sha256: "a".repeat(64) }]) {
    const moved = await user.inject({ method: "POST", url: `/api/skills/${id}/update`, payload: { body: newer, source: other, expectedVersion: 2 } });
    assert.equal(moved.statusCode, 400, "an update never comes from another source");
    assert.match(moved.json().error, /another source/);
  }
  const notSkill = await user.inject({ method: "POST", url: `/api/skills/${id}/update`, payload: { body: "plain text", source: github("skills/writing-plans"), expectedVersion: 2 } });
  assert.equal(notSkill.statusCode, 400);
  assert.match(notSkill.json().error, /not a skill/);
});

test("upstream: a skill added from the catalog keeps only the commit Ensemble reviewed, never where main moved since", async () => {
  const user = await h.asUser();
  // COMMIT is the catalog's reviewed commit for writing-plans; NEWER is where main moved since.
  const [pinned] = (await add(user, [{ body: skillMd("writing-plans"), source: github("skills/writing-plans", { catalogId: "writing-plans" }) }])).added;
  const head = await user.inject({ method: "PATCH", url: `/api/skills/${pinned!.id}/upstream`, payload: { upstream: { commit: NEWER, treeSha: BLOB, checkedAt: "2026-12-02T10:00:00.000Z" } } });
  assert.equal(head.statusCode, 200, head.body);
  assert.equal(head.json().skill.upstream, null, "unreviewed text is never offered as an update");
  const older = "b".repeat(40);
  const [behind] = (await add(user, [{ body: skillMd("test-driven-development"), source: github("skills/test-driven-development", { catalogId: "test-driven-development", commit: older }) }])).added;
  const record = () => user.inject({ method: "PATCH", url: `/api/skills/${behind!.id}/upstream`, payload: { upstream: { commit: COMMIT, treeSha: BLOB, checkedAt: "2026-12-02T10:00:00.000Z" } } });
  assert.equal((await record()).json().skill.upstream, null, "a commit the entry was never pinned to gets no update, not even the reviewed one");
  const entry = catalogSkill("test-driven-development")!;
  entry.source.earlier = [older];
  try {
    assert.equal((await record()).json().skill.upstream?.commit, COMMIT, "added at an earlier pin: the catalog's reviewed commit is its update");
  } finally {
    delete entry.source.earlier;
  }
});

test("upstream: library skills only, a valid commit and time", async () => {
  const user = await h.asUser();
  const [added] = (await add(user, [{ body: skillMd("tdd"), source: github("skills/tdd") }])).added;
  const ok = await user.inject({ method: "PATCH", url: `/api/skills/${added!.id}/upstream`, payload: { upstream: { commit: NEWER, checkedAt: "2026-12-02T10:00:00.000Z" } } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json().skill.upstream, { commit: NEWER, checkedAt: "2026-12-02T10:00:00.000Z" });
  assert.equal(ok.json().skill.version, 1, "no new version");
  const bad = await user.inject({ method: "PATCH", url: `/api/skills/${added!.id}/upstream`, payload: { upstream: { commit: "main" } } });
  assert.equal(bad.statusCode, 400);
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Mine" } })).json().skill;
  const refused = await user.inject({ method: "PATCH", url: `/api/skills/${learned.id}/upstream`, payload: { upstream: { commit: NEWER, checkedAt: "2026-12-02T10:00:00.000Z" } } });
  assert.equal(refused.statusCode, 400);
});

test("a person's edit marks a library skill edited; restoring a fetched version brings back its source and clears it", async () => {
  const user = await h.asUser();
  const [added] = (await add(user, [{ body: skillMd("review"), source: github("skills/review") }])).added;
  const id = added!.id;
  const edited = await user.inject({ method: "PATCH", url: `/api/skills/${id}`, payload: { body: `${skillMd("review")}\nMy own rule.\n` } });
  assert.equal(edited.json().skill.edited, true);
  assert.equal(edited.json().skill.kind, "library");
  const editVersion = await h.prisma.skillVersion.findFirstOrThrow({ where: { skillId: id, version: 2 } });
  assert.equal((editVersion.source as { commit: string }).commit, COMMIT, "an edit keeps the source its text came from");
  const renamed = await user.inject({ method: "PATCH", url: `/api/skills/${id}`, payload: { name: "Review (mine)" } });
  assert.equal(renamed.json().skill.version, 2, "a rename is not a body change");
  await user.inject({ method: "POST", url: `/api/skills/${id}/update`, payload: { body: skillMd("review", "Newer."), source: github("skills/review", { commit: NEWER }), expectedVersion: 2 } });
  const restored = await user.inject({ method: "POST", url: `/api/skills/${id}/restore`, payload: { version: 2, expectedVersion: 3 } });
  assert.equal(restored.statusCode, 200, restored.body);
  assert.deepEqual([restored.json().skill.source.commit, restored.json().skill.edited], [COMMIT, true], "the edited version: its source, still edited");
  const back = await user.inject({ method: "POST", url: `/api/skills/${id}/restore`, payload: { version: 3, expectedVersion: 4 } });
  assert.deepEqual([back.json().skill.source.commit, back.json().skill.edited, back.json().skill.versions[0].source.commit], [NEWER, false, NEWER], "a fetched version: its source, not edited");
});

test("PATCH has the same size limits as create", async () => {
  const user = await h.asUser();
  const skill = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Limits" } })).json().skill;
  for (const payload of [{ name: "x".repeat(201) }, { description: "x".repeat(2001) }, { body: "x".repeat(100_001) }, { name: "" }]) {
    const response = await user.inject({ method: "PATCH", url: `/api/skills/${skill.id}`, payload });
    assert.equal(response.statusCode, 400, JSON.stringify(payload).slice(0, 40));
  }
  const fits = await user.inject({ method: "PATCH", url: `/api/skills/${skill.id}`, payload: { name: "x".repeat(200), description: "x".repeat(2000), body: "x".repeat(100_000) } });
  assert.equal(fits.statusCode, 200);
  assert.equal(fits.json().skill.edited, false, "a learned skill is never marked edited");
});

test("the list view: no bodies or versions, kinds, sources with only the skill's own file; the full list still has bodies", async () => {
  const user = await h.asUser();
  await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Learned one" } });
  await add(user, [
    { body: skillMd("library-one"), source: github("skills/library-one") },
    { body: skillMd("systematic-debugging"), source: github("skills/systematic-debugging", { catalogId: "systematic-debugging" }) },
  ]);
  const list = (await user.inject({ method: "GET", url: "/api/skills?view=list" })).json().skills as Array<Record<string, any>>;
  assert.deepEqual(list.map((row) => [row.name, row.kind]).sort(), [["Learned one", "learned"], ["library-one", "library"], ["systematic-debugging", "library"]]);
  for (const row of list) {
    assert.equal(row.body, undefined);
    assert.equal(row.versions, undefined);
  }
  const library = list.find((row) => row.name === "library-one")!;
  assert.deepEqual([library.source.repo, library.source.files, library.fileCount, library.license, library.catalogName], ["obra/superpowers", [{ path: "SKILL.md", size: 120, sha: BLOB }], 2, "MIT", null]);
  assert.equal(list.find((row) => row.name === "systematic-debugging")!.catalogName, "Systematic debugging", "the catalog's name for a catalog skill");
  assert.equal(list.find((row) => row.kind === "learned")!.source, null);
  const full = (await user.inject({ method: "GET", url: "/api/skills" })).json().skills as Array<Record<string, any>>;
  assert.ok(full.every((row) => typeof row.body === "string" && Array.isArray(row.versions) && row.kind));
  assert.equal((await user.inject({ method: "GET", url: "/api/skills?view=everything" })).statusCode, 400);
});

test("the Hub assistant uses learned skills only: state, task state, mentions and its tools", async () => {
  const user = await h.asUser();
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Release notes" } })).json().skill;
  const [library] = (await add(user, [{ body: skillMd("frontend-design"), source: github("skills/frontend-design") }])).added;
  const state = await buildHubState(h.prisma, user.id, FULL_MODULE_SET);
  assert.deepEqual(state.skills.map((skill) => skill.id), [learned.id]);
  const listed = (await tool(user, "hub_list_skills", { includeDisabled: true })).data as { skills: Array<{ id: string }> };
  assert.deepEqual(listed.skills.map((skill) => skill.id), [learned.id]);
  await assert.rejects(tool(user, "hub_read_skill", { skillId: library!.id }), /library skill/);
  const manage = getTool("hub_manage_skill")!;
  for (const input of [{ action: "update", skillId: library!.id, expectedVersion: 1, body: "x" }, { action: "delete", skillId: library!.id }, { action: "restore", skillId: library!.id, version: 1 }]) {
    await assert.rejects(async () => manage.preview!(context(user), manage.input.parse(input)), /library skill/);
    await assert.rejects(manage.run(context(user), manage.input.parse(input)), /library skill/);
  }
  assert.ok(await h.prisma.skill.findUnique({ where: { id: library!.id } }), "nothing was changed");
  const searched = (await tool(user, "hub_search_work", { query: "frontend design release notes" })).data as { hits?: Array<{ id: string }> };
  assert.ok(!JSON.stringify(searched).includes(library!.id), "hub_search_work (the assistant's and Node's) never finds a library skill");
  await assert.rejects(tool(user, "hub_delete_entity", { kind: "skill", id: library!.id }), /library skill/);
  await assert.rejects(tool(user, "hub_restore_entity", { kind: "skill", id: library!.id }), /library skill/);
  const record = getTool("hub_manage_record")!;
  await assert.rejects(async () => record.preview!(context(user), record.input.parse({ action: "restore", kind: "skill", id: library!.id })), /library skill/);
  const mentions = await resolveTypedMentions(h.prisma, user.id, FULL_MODULE_SET, "Use @skill:frontend-design and @skill:Release notes", []);
  assert.deepEqual(mentions.map((mention) => mention.id), [learned.id]);
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Ship the page", createdBy: "me", skillIds: [learned.id, library!.id] } });
  const open = await loadOpenPage(h.prisma, user.id, { path: `/tasks/${task.id}` }, "UTC", "2026-12-02", "Wednesday", FULL_MODULE_SET);
  assert.deepEqual(open?.open?.skills, ["Release notes"], "the open task names its learned skills only");
});

test("the open task never names a linked skill that is in Trash", async () => {
  const user = await h.asUser();
  const kept = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Release notes" } })).json().skill;
  const gone = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Old checklist" } })).json().skill;
  assert.equal((await user.inject({ method: "DELETE", url: `/api/skills/${gone.id}` })).statusCode, 200);
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Ship the page", createdBy: "me", skillIds: [kept.id, gone.id] } });
  const open = await loadOpenPage(h.prisma, user.id, { path: `/tasks/${task.id}` }, "UTC", "2026-12-02", "Wednesday", FULL_MODULE_SET);
  assert.deepEqual(open?.open?.skills, ["Release notes"]);
});

test("the miner neither reads nor writes a library skill: a draft with its slug becomes a skill of its own", async () => {
  const user = await h.asUser();
  const [library] = (await add(user, [{ body: skillMd("pr-summaries"), source: github("skills/pr-summaries") }])).added;
  await h.prisma.$transaction((tx) =>
    applyMinedSkills(tx, user.id, { tasks: ["t1"], deliverables: [], drafts: [{ slug: "pr-summaries", name: "PR summaries", description: "Weekly", body: "Bullets with links." }], versions: {}, learned: true, fallback: null }),
  );
  const kept = await h.prisma.skill.findUniqueOrThrow({ where: { id: library!.id } });
  assert.deepEqual([kept.version, kept.body, kept.provenance], [1, skillMd("pr-summaries"), "library"]);
  const mined = await h.prisma.skill.findFirstOrThrow({ where: { userId: user.id, provenance: "mined" } });
  assert.equal(mined.slug, "pr-summaries-2");
});

test("Ensemble Node leaves library skills out, in its catalogue and node_skill", async () => {
  const user = await h.asUser();
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "House style", body: "Short sentences." } })).json().skill;
  await add(user, [{ body: skillMd("impeccable"), source: github("skills/impeccable") }]);
  assert.deepEqual((await ownerSkills(h.prisma, user.id, FULL_MODULE_SET)).map((skill) => skill.id), [learned.id]);
  const nodeSkill = skillTool({ prisma: h.prisma, node: { userId: user.id }, ownerOnly: true, lineage: { fromNonOwner: false } });
  await assert.rejects(nodeSkill.run({} as never, { name: "impeccable" }), /no skill called/);
  const own = await nodeSkill.run({} as never, { name: "House style" });
  assert.equal((own.data as { name: string }).name, "House style");
});

test("the Context Bridge says which kind a skill is, where it came from and its licence", async () => {
  const user = await h.asUser();
  const mine = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Mine" } })).json().skill;
  const [library] = (await add(user, [{ body: skillMd("diagram-design"), source: github("skills/diagram-design") }])).added;
  const listed = await listSkills(h.prisma, user.id, { limit: 10, includeDisabled: false });
  const row = listed.skills.find((skill) => skill.id === library!.id)!;
  assert.deepEqual([row.kind, row.skillKind, row.license], ["skill", "library", "MIT"]);
  assert.deepEqual(row.source, { kind: "github", repo: "obra/superpowers", commit: COMMIT, path: "skills/diagram-design", url: `https://github.com/obra/superpowers/tree/${COMMIT}/skills/diagram-design` });
  assert.equal(row.trustLabel, SKILL_TRUST.library, "the wording every surface uses: someone else's text, the task and the person's instructions first");
  assert.equal(row.trust, "untrusted", "third-party text");
  assert.deepEqual(listed.skills.find((skill) => skill.name === "Mine")!.source, null);
  assert.equal(listed.skills.find((skill) => skill.name === "Mine")!.skillKind, "learned");
  const item = await readItem(h.prisma, user.id, "skill", library!.id, 0, 8000, FULL_MODULE_SET);
  assert.ok(item.found);
  const shown = item.item as Record<string, any>;
  assert.deepEqual([shown.kind, shown.skillKind, shown.source.commit, shown.license, shown.trust], ["skill", "library", COMMIT, "MIT", "untrusted"]);
  const found = await searchHub(h.prisma, user.id, "diagram", 5, FULL_MODULE_SET);
  const hit = found.results.find((result) => result.id === library!.id)!;
  assert.deepEqual([hit.trust, hit.trustLabel], ["untrusted", SKILL_TRUST.library]);
  // howIWork: learned skills only, so a full library never pushes them out.
  await add(user, Array.from({ length: 45 }, (_, index) => ({ body: skillMd(`extra-${index}`), source: github(`skills/extra-${index}`) })));
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Draw the pipeline", createdBy: "me", skillIds: [mine.id, library!.id] } });
  const brief = await buildBrief(h.prisma, user.id, { task: task.id, limit: 8 }, FULL_MODULE_SET);
  const howIWork = (brief as { howIWork: Array<{ skill: string; skillKind: string }> }).howIWork;
  assert.ok(howIWork.length > 0 && howIWork.every((row) => row.skillKind === "learned"), JSON.stringify(howIWork.map((row) => row.skill)));
  assert.equal(shown.source.files, undefined);
});

test("the brief's howIWork: linked skills, then find-skill's best matches for the task from names and descriptions, no body read; none when editors may not find skills", async () => {
  const user = await h.asUser();
  const made = (name: string, description: string, at: number, extra: { scope?: object } = {}) =>
    h.prisma.skill.create({ data: { userId: user.id, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, description, body: `## How\n\n${"Long instructions. ".repeat(2_000)}`, provenance: "declared", updatedAt: new Date(Date.UTC(2026, 11, 1) + at * 1000), ...extra } });
  const old = await made("House style", "Short sentences, no jargon.", 0);
  const feature = await made("Morning brief", "For the morning brief only.", 1, { scope: { purpose: "morning-brief" } });
  for (let n = 0; n < 200; n += 1) await made(`Filler ${n}`, `Notes about topic ${n}.`, 10 + n);
  const deploy = await made("Deploy checklist", "Use when you deploy the web app to production.", 500);
  await made("Weekly digest", "The Friday summary.", 501);
  await add(user, [{ body: skillMd("deploy-to-production", "Use when you deploy the web app to production."), source: github("skills/deploy-to-production") }]);
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Deploy the web app to production", createdBy: "me", skillIds: [old.id, feature.id] } });

  const asked: Array<{ select?: Record<string, unknown> }> = [];
  const db = new Proxy(h.prisma, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (key !== "skill") return value;
      return new Proxy(value, { get: (skill, name) => (name === "findMany" ? (args: { select?: Record<string, unknown> }) => (asked.push(args), skill.findMany(args)) : Reflect.get(skill, name)) });
    },
  });
  const brief = (await buildBrief(db, user.id, { task: task.id, limit: 8 }, FULL_MODULE_SET)) as { howIWork: Array<Record<string, unknown>> };
  assert.deepEqual(brief.howIWork.map((row) => [row.skill, row.why]), [["House style", "linked on the task"], ["Deploy checklist", "matches the work (name: deploy; description: web, app, production)"]], JSON.stringify(brief.howIWork));
  assert.ok(asked.length >= 2 && asked.every((args) => !args.select?.body), "no body read");
  const row = brief.howIWork[1]!;
  assert.deepEqual([row.id, row.description, row.load, row.skillKind, row.body], [deploy.id, "Use when you deploy the web app to production.", { tool: "ensemble_load_skill", id: deploy.id }, "learned", undefined]);

  await saveSettings(h.prisma, user.id, { skills: { findInEditors: false } });
  const { editorModules } = await import("./manifest.js");
  const modules = await editorModules(h.prisma, user.id, FULL_MODULE_SET);
  assert.deepEqual(((await buildBrief(h.prisma, user.id, { task: task.id, limit: 8 }, modules)) as { howIWork: unknown[] }).howIWork, [], "the owner keeps their skills from editors: the route passes no Skills");
});

test("an Agents-tab turn in the agent's cloud is claimed without the packet it would never read; on the computer it gets one", async () => {
  const user = await h.asUser();
  const token = await h.asToken(user, "device");
  const device = await h.prisma.device.create({ data: { userId: user.id, tokenId: token.id, name: "Studio", platform: "linux", appVersion: "0.9.20", lastSeenAt: new Date(), capabilities: { codeAgent: 2, cloudRuns: 2, engines: ["codex"] } } });
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "House style", body: "Short sentences." } })).json().skill;
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Fix the login bug", createdBy: "me", skillIds: [learned.id] } });
  const turn = { userId: user.id, taskId: task.id, deviceId: device.id, kind: "code" as const, status: "queued" as const, executionMode: "native" as const, model: "default", provider: "codex", instructions: "Fix it" };
  const cloud = await h.prisma.workspaceJob.create({ data: { ...turn, context: { chat: true, surface: "code", cloudRun: { agent: "codex" } } } });
  const here = await h.prisma.workspaceJob.create({ data: { ...turn, context: { chat: true, surface: "code" } } });
  const claimed = new Map<string, { cloud?: unknown; packet?: { skills?: Array<{ name: string }> } }>();
  for (let tries = 0; tries < 4 && claimed.size < 2; tries += 1) {
    const response = await token.inject({ method: "POST", url: "/api/devices/self/claim", payload: {} });
    if (response.statusCode !== 200) break;
    const spec = response.json<{ id: string; cloud?: unknown; packet?: { skills?: Array<{ name: string }> } }>();
    claimed.set(spec.id, spec);
  }
  assert.ok(claimed.get(cloud.id)?.cloud, "the cloud turn was claimed as one");
  assert.equal(claimed.get(cloud.id)?.packet, undefined, "and carries no packet");
  assert.deepEqual(claimed.get(here.id)?.packet?.skills?.map((skill) => skill.name), ["House style"], "the same turn on the computer gets its packet");
});

test("Code tab: a library skill linked or mentioned is pointed to with its own SKILL.md as fetched, and recorded as library", async () => {
  const user = await h.asUser();
  const body = skillMd("systematic-debugging", "Use when a bug needs its cause.", "allowed-tools: Bash(git:*) Read\ndisable-model-invocation: true\n");
  const [library] = (await add(user, [{ body, source: github("skills/systematic-debugging") }])).added;
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "House style", body: "Short sentences." } })).json().skill;
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Fix the flaky test", createdBy: "me", skillIds: [learned.id] } });
  const source = await packetSource(h.prisma, user.id, { taskId: task.id, instructions: `Use it here.\n\n(Mentioned in Ensemble: @systematic-debugging [skill] ensemble://skill/${library!.id})` });
  const packet = source.skills.find((skill) => skill.id === library!.id)!;
  assert.deepEqual([packet.kind, packet.license, packet.source], ["library", "MIT", { repo: "obra/superpowers", commit: COMMIT, path: "skills/systematic-debugging" }]);
  assert.equal(packet.body, body, "the SKILL.md as fetched");
  assert.equal(source.skills.find((skill) => skill.id === learned.id)!.kind, undefined);

  // This computer's copy does not hold them (its own database): each text is kept for the run, outside its folder.
  const written = await ownerSkillsHere(source.skills.map((skill) => ({ ...skill, kind: skill.kind ?? "learned" })), { copy: join(scratch, "copy"), kept: join(scratch, "run-skills"), sync: async () => false, body: async () => null });
  assert.deepEqual(written.map((skill) => [skill.name, skill.run.source]).sort(), [["House style", "owner"], ["systematic-debugging", "library"]]);
  const text = readFileSync(written.find((skill) => skill.run.source === "library")!.path, "utf8");
  assert.equal(text, body, "the library skill's own text, never edited");
  assert.ok(written.every((skill) => skill.path.startsWith(join(scratch, "run-skills"))));

  const run = await h.prisma.run.create({ data: { userId: user.id, taskId: task.id, worker: "workspace" } });
  await keepRunContext(h.prisma, run.id, { schema: "ensemble.run-context/1", promptVersion: "a".repeat(12), skills: written.map((skill) => skill.run), parts: [] });
  const kept = await h.prisma.run.findUniqueOrThrow({ where: { id: run.id } });
  assert.deepEqual((kept.skillSignatures as Array<{ name: string; source: string }>).map((row) => `${row.source}:${row.name}`).sort(), ["library:systematic-debugging", "owner:House style"]);
  assert.ok((await h.prisma.skill.findUniqueOrThrow({ where: { id: library!.id } })).lastUsedAt, "Last used is written for library skills too");

  // Run only by hand, as its source's agents/openai.yaml says: the packet carries it, and so does what the agent is pointed to.
  const [codexOnly] = (await add(user, [{ body: skillMd("codex-only"), source: github("skills/codex-only", { manualOnly: true }) }])).added;
  const manual = (await packetSource(h.prisma, user.id, { taskId: task.id, instructions: `Go.\n\n(Mentioned in Ensemble: @codex-only [skill] ensemble://skill/${codexOnly!.id})` })).skills.find((skill) => skill.id === codexOnly!.id)!;
  assert.equal(manual.manualOnly, true);
  assert.equal((await ownerSkillsHere([manual], { copy: join(scratch, "copy"), kept: join(scratch, "run-skills"), sync: async () => false }))[0]!.manualOnly, true);

  // A library skill longer than the packet carries is cut there, and says so with its source link.
  const long = `${skillMd("long-skill")}${"Step.\n".repeat(8_000)}`;
  const [big] = (await add(user, [{ body: long, source: github("skills/long-skill") }])).added;
  const cut = (await packetSource(h.prisma, user.id, { taskId: task.id, instructions: `Go.\n\n(Mentioned in Ensemble: @long-skill [skill] ensemble://skill/${big!.id})` })).skills.find((skill) => skill.id === big!.id)!;
  assert.ok(cut.body !== undefined && cut.body.length <= 40_000, "an older computer's packet carries the text");
  assert.match(cut.body, /\(This skill is cut at 40,000 of its 48,\d{3} characters\. The whole skill: https:\/\/github\.com\/obra\/superpowers\/tree\/22f0b46[0-9a-f]+\/skills\/long-skill\)\n$/);
});

test("the service is reusable outside the route (P2's bridge): it adds for the given space and actor", async () => {
  const user = await h.asUser();
  const result = await addLibrarySkills(h.prisma, { spaceId: user.id, actor: "agent" }, [{ body: skillMd("from-cli"), source: github("skills/from-cli") }]);
  assert.equal(result.added.length, 1);
  const ledger = await h.prisma.auditLedger.findFirstOrThrow({ where: { userId: user.id, action: "skill.add" } });
  assert.equal(ledger.actor, "agent");
});

test("ensemble skills add: a key that may make changes adds library skills to its space; a read-only key cannot", async () => {
  const user = await h.asUser();
  const key = await h.asToken(user, "bridge");
  const payload = { items: [{ body: skillMd("from-cli-key"), source: github("skills/from-cli-key") }] };
  const readOnly = await key.inject({ method: "POST", url: "/api/bridge/write/skills", payload });
  assert.equal(readOnly.statusCode, 403, readOnly.body);
  await h.prisma.apiToken.update({ where: { id: key.id }, data: { canWrite: true } });
  const added = await key.inject({ method: "POST", url: "/api/bridge/write/skills", payload });
  assert.equal(added.statusCode, 200, added.body);
  assert.deepEqual(added.json().added.map((row: { name: string; kind: string }) => [row.name, row.kind]), [["from-cli-key", "library"]]);
  const again = await key.inject({ method: "POST", url: "/api/bridge/write/skills", payload });
  assert.equal(again.json().already.length, 1);
  const ledger = await h.prisma.auditLedger.findFirstOrThrow({ where: { userId: user.id, action: "skill.add" } });
  assert.equal(ledger.actor, "agent", "as other bridge writes");
  assert.equal((ledger.payload as { key?: string }).key, "HTTP bridge test", "with the key's name");
  const tooMany = await key.inject({ method: "POST", url: "/api/bridge/write/skills", payload: { items: Array.from({ length: 51 }, () => ({})) } });
  assert.equal(tooMany.statusCode, 400);
});

test("a guest's update or replace says who did it, in the version note and the ledger", async () => {
  const owner = await h.asUser();
  const guest = await h.asUser();
  await h.prisma.user.update({ where: { id: guest.id }, data: { name: "Ana Guest" } });
  const [skill] = (await add(owner, [{ body: skillMd("review"), source: github("skills/review") }])).added;
  const shares = (await owner.inject({ method: "POST", url: "/api/sharing/items", payload: { kind: "skill", resourceId: skill!.id, personId: guest.id, role: "edit" } })).json().shares as Array<{ id: string; person: { id: string } }>;
  const share = shares.find((row) => row.person.id === guest.id)!.id;
  const asGuest = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, headers: { cookie: guest.cookie, "x-ensemble-share": share }, payload: payload as Record<string, unknown> });
  const updated = await asGuest(`/api/skills/${skill!.id}/update`, { body: skillMd("review", "Newer."), source: github("skills/review", { commit: NEWER }), expectedVersion: 1 });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.deepEqual([updated.json().skill.versions[0].note, updated.json().skill.edited], ["Updated from obra/superpowers · a1b2c3d by Ana Guest", false]);
  const replaced = await asGuest(`/api/skills/${skill!.id}/replace`, { body: skillMd("review", "Theirs."), source: github("skills/review", { repo: "acme/skills", commit: NEWER }), expectedVersion: 2 });
  assert.equal(replaced.statusCode, 200, replaced.body);
  assert.deepEqual([replaced.json().skill.versions[0].note, replaced.json().skill.edited], ["Replaced with acme/skills · a1b2c3d by Ana Guest", false]);
  for (const action of ["skill.update", "skill.replace"]) {
    const ledger = await h.prisma.auditLedger.findFirstOrThrow({ where: { userId: owner.id, action } });
    assert.equal((ledger.payload as { byAccountId?: string }).byAccountId, guest.id, action);
  }
  // The owner's own update says nothing more.
  await owner.inject({ method: "PATCH", url: `/api/skills/${skill!.id}`, payload: { body: `${skillMd("review", "Theirs.")}\nMine.\n` } });
  const own = await owner.inject({ method: "POST", url: `/api/skills/${skill!.id}/update`, payload: { body: skillMd("review", "Theirs, newer."), source: github("skills/review", { repo: "acme/skills", commit: NEWER }), expectedVersion: 4 } });
  assert.equal(own.json().skill.versions[0].note, "Updated from acme/skills · a1b2c3d");
  // A replaced version is text as fetched: restoring it is not an edit.
  const restored = await owner.inject({ method: "POST", url: `/api/skills/${skill!.id}/restore`, payload: { version: 3, expectedVersion: 5 } });
  assert.equal(restored.statusCode, 200, restored.body);
  assert.equal(restored.json().skill.edited, false);
});

test("50 items of front matter that warns on every line, filled to the cap, are read in under a second in all", async () => {
  const user = await h.asUser();
  const frontMatter = Array.from({ length: 3_250 }, () => "a: @").join("\n");
  // No description: each is read whole, then refused, so only the reading is timed.
  const body = `---\nname: x\n${frontMatter}\n---\n\nBody\n`;
  assert.ok(body.length > 16_000 && body.length < 16_384 + 30);
  const items = Array.from({ length: 50 }, (_, index) => ({ body, source: github(`skills/hostile-${index}`) }));
  const started = performance.now();
  const result = await addLibrarySkills(h.prisma, { spaceId: user.id, actor: "me" }, items);
  const took = performance.now() - started;
  assert.equal(result.errors.length, 50);
  assert.match(result.errors[0]!.error, /no description/);
  assert.ok(took < 1_000, `${Math.round(took)} ms for 50 items`);
});

test("replace (a name in use): a library skill takes another source's text, never one another skill has", async () => {
  const user = await h.asUser();
  const [mine, other] = (await add(user, [{ body: skillMd("review"), source: github("skills/review") }, { body: skillMd("audit"), source: github("skills/audit") }])).added;
  await user.inject({ method: "PATCH", url: `/api/skills/${mine!.id}`, payload: { body: `${skillMd("review")}\nMine.\n` } });
  const newer = skillMd("review", "Their review.", "license: Apache-2.0\n");
  const source = github("skills/review", { repo: "acme/skills", commit: NEWER });
  const stale = await user.inject({ method: "POST", url: `/api/skills/${mine!.id}/replace`, payload: { body: newer, source, expectedVersion: 1 } });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().id, undefined, "a stale screen, not a clash");
  const taken = await user.inject({ method: "POST", url: `/api/skills/${mine!.id}/replace`, payload: { body: newer, source: github("skills/audit"), expectedVersion: 2 } });
  assert.equal(taken.statusCode, 409);
  assert.equal(taken.json().id, other!.id, "the skill that already has that source");
  const replaced = await user.inject({ method: "POST", url: `/api/skills/${mine!.id}/replace`, payload: { body: newer, source, expectedVersion: 2 } });
  assert.equal(replaced.statusCode, 200, replaced.body);
  const skill = replaced.json().skill;
  assert.deepEqual([skill.version, skill.body, skill.source.repo, skill.license, skill.edited, skill.upstream, skill.name], [3, newer, "acme/skills", "Apache-2.0", false, null, "review"]);
  assert.equal(skill.versions[0].note, "Replaced with acme/skills · a1b2c3d");
  assert.ok(await h.prisma.auditLedger.findFirst({ where: { userId: user.id, action: "skill.replace" } }));
  const learned = (await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Mine" } })).json().skill;
  const refused = await user.inject({ method: "POST", url: `/api/skills/${learned.id}/replace`, payload: { body: newer, source, expectedVersion: 1 } });
  assert.equal(refused.statusCode, 400);
});
