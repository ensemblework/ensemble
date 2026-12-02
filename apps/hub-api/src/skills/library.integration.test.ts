import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { DEFAULT_SETTINGS, FULL_MODULE_SET } from "@ensemble/shared-types";
import { createHttpHarness, type HttpUser } from "../test/http.js";
import type { ToolContext } from "../assistant/types.js";

const h = await createHttpHarness();
const scratch = mkdtempSync(join(tmpdir(), "ensemble-library-"));
after(async () => {
  rmSync(scratch, { recursive: true, force: true });
  await h.close();
});
const { getTool } = await import("../assistant/registry.js");
const { buildHubState, loadOpenPage } = await import("../assistant/state.js");
const { resolveTypedMentions } = await import("../assistant/mentions.js");
const { applyMinedSkills } = await import("../jobs/skill-mining.js");
const { ownerSkills, skillTool } = await import("../node/skills.js");
const { listSkills, readItem } = await import("../bridge/service.js");
const { packetSource } = await import("../workspace/turn-packet.js");
const { skillsToWrite, writeSkillFolder } = await import("../workspace/engines/skill-folders.js");
const { keepRunContext } = await import("../workspace/run-context.js");
const { addLibrarySkills } = await import("./library.js");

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
  url: `https://github.com/obra/superpowers/tree/${COMMIT}/${path}`,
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
  assert.equal(summary!.source.files, undefined, "the list leaves the file list out");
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
  const tooMany = await user.inject({ method: "POST", url: "/api/skills/library", payload: { items: Array.from({ length: 51 }, () => ({})) } });
  assert.equal(tooMany.statusCode, 400);
  const empty = await user.inject({ method: "POST", url: "/api/skills/library", payload: { items: [] } });
  assert.equal(empty.statusCode, 400);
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
  const notSkill = await user.inject({ method: "POST", url: `/api/skills/${id}/update`, payload: { body: "plain text", source: github("skills/writing-plans"), expectedVersion: 2 } });
  assert.equal(notSkill.statusCode, 400);
  assert.match(notSkill.json().error, /not a skill/);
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

test("the list view: no bodies or versions, kinds, sources without files; the full list still has bodies", async () => {
  const user = await h.asUser();
  await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Learned one" } });
  await add(user, [{ body: skillMd("library-one"), source: github("skills/library-one") }]);
  const list = (await user.inject({ method: "GET", url: "/api/skills?view=list" })).json().skills as Array<Record<string, any>>;
  assert.deepEqual(list.map((row) => [row.name, row.kind]).sort(), [["Learned one", "learned"], ["library-one", "library"]]);
  for (const row of list) {
    assert.equal(row.body, undefined);
    assert.equal(row.versions, undefined);
  }
  const library = list.find((row) => row.kind === "library")!;
  assert.deepEqual([library.source.repo, library.source.files, library.fileCount, library.license], ["obra/superpowers", undefined, 2, "MIT"]);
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
  const mentions = await resolveTypedMentions(h.prisma, user.id, FULL_MODULE_SET, "Use @skill:frontend-design and @skill:Release notes", []);
  assert.deepEqual(mentions.map((mention) => mention.id), [learned.id]);
  const task = await h.prisma.task.create({ data: { userId: user.id, title: "Ship the page", createdBy: "me", skillIds: [learned.id, library!.id] } });
  const open = await loadOpenPage(h.prisma, user.id, { path: `/tasks/${task.id}` }, "UTC", "2026-12-02", "Wednesday", FULL_MODULE_SET);
  assert.deepEqual(open?.open?.skills, ["Release notes"], "the open task names its learned skills only");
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
  await user.inject({ method: "POST", url: "/api/skills", payload: { name: "Mine" } });
  const [library] = (await add(user, [{ body: skillMd("diagram-design"), source: github("skills/diagram-design") }])).added;
  const listed = await listSkills(h.prisma, user.id, { limit: 10, includeDisabled: false });
  const row = listed.skills.find((skill) => skill.id === library!.id)!;
  assert.deepEqual([row.kind, row.skillKind, row.license], ["skill", "library", "MIT"]);
  assert.deepEqual(row.source, { kind: "github", repo: "obra/superpowers", commit: COMMIT, path: "skills/diagram-design", url: `https://github.com/obra/superpowers/tree/${COMMIT}/skills/diagram-design` });
  assert.match(row.trustLabel, /added from a source/);
  assert.deepEqual(listed.skills.find((skill) => skill.name === "Mine")!.source, null);
  assert.equal(listed.skills.find((skill) => skill.name === "Mine")!.skillKind, "learned");
  const item = await readItem(h.prisma, user.id, "skill", library!.id, 0, 8000, FULL_MODULE_SET);
  assert.ok(item.found);
  const shown = item.item as Record<string, any>;
  assert.deepEqual([shown.kind, shown.skillKind, shown.source.commit, shown.license], ["skill", "library", COMMIT, "MIT"]);
  assert.equal(shown.source.files, undefined);
});

test("Code tab: a library skill linked or mentioned is written as library-<slug>, with its own front matter, marked, and recorded as library", async () => {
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

  const root = join(scratch, "run");
  execFileSync("git", ["init", "-q", root]);
  const written = await writeSkillFolder(root, "claude-code", skillsToWrite([], source.skills), { home: join(scratch, "home") });
  assert.deepEqual(written!.skills.map((skill) => [skill.name, skill.source]).sort(), [["library-systematic-debugging", "library"], ["owner-house-style", "owner"]]);
  const text = readFileSync(join(root, ".claude/skills/library-systematic-debugging/SKILL.md"), "utf8");
  assert.match(text, /^---\nname: library-systematic-debugging\ndescription: "Use when a bug needs its cause\."\nlicense: "MIT"\nallowed-tools: "Bash\(git:\*\) Read"\ndisable-model-invocation: true\nmetadata:\n {2}ensemble\.source: "library"\n {2}ensemble\.id: "[^"]+"\n {2}ensemble\.repo: "obra\/superpowers"\n {2}ensemble\.commit: "22f0b46[0-9a-f]+"\n {2}ensemble\.path: "skills\/systematic-debugging"\n---\n\n# systematic-debugging/);
  const record = JSON.parse(readFileSync(join(root, ".ensemble/skills.json"), "utf8"));
  assert.ok(record.folders[".claude/skills"]["library-systematic-debugging"]);
  assert.deepEqual(record.library[".claude/skills"]["library-systematic-debugging"], { "ensemble.source": "library", id: library!.id, repo: "obra/superpowers", commit: COMMIT, path: "skills/systematic-debugging" });

  const run = await h.prisma.run.create({ data: { userId: user.id, taskId: task.id, worker: "workspace" } });
  await keepRunContext(h.prisma, run.id, { schema: "ensemble.run-context/1", promptVersion: "a".repeat(12), skills: written!.skills.map(({ id, name, source: kind, sha256 }) => ({ id, name, source: kind, sha256 })), parts: [] });
  const kept = await h.prisma.run.findUniqueOrThrow({ where: { id: run.id } });
  assert.deepEqual((kept.skillSignatures as Array<{ name: string; source: string }>).map((row) => `${row.source}:${row.name}`).sort(), ["library:library-systematic-debugging", "owner:owner-house-style"]);
  assert.ok((await h.prisma.skill.findUniqueOrThrow({ where: { id: library!.id } })).lastUsedAt, "Last used is written for library skills too");
});

test("the service is reusable outside the route (P2's bridge): it adds for the given space and actor", async () => {
  const user = await h.asUser();
  const result = await addLibrarySkills(h.prisma, { spaceId: user.id, actor: "agent" }, [{ body: skillMd("from-cli"), source: github("skills/from-cli") }]);
  assert.equal(result.added.length, 1);
  const ledger = await h.prisma.auditLedger.findFirstOrThrow({ where: { userId: user.id, action: "skill.add" } });
  assert.equal(ledger.actor, "agent");
});
