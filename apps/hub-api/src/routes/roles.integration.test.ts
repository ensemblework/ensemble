/**
 * Agent roles (docs/04 §8): the routes, their checks (skills of the space only, slugs, the one lead role,
 * agent and model together), save conflicts, Trash and Undo, order; the team a thread, a project and a
 * run keep; and how a team resolves for the lead.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { AgentRoleRecord, TeamChoice } from "@ensemble/shared-types";
import { catalogRole } from "@ensemble/skill-library";
import { createHttpHarness, type HttpUser } from "../test/http.js";

const h = await createHttpHarness();
const db = h.prisma;
const { resolveTeam, teamCatalogLines, jobTeam, roleRunsOn } = await import("../roles/team.js");
const { repeatAssignment } = await import("../workspace/repeat.js");
after(() => h.close());

type Role = AgentRoleRecord;

const skill = (user: HttpUser, name: string, extra: { provenance?: "declared" | "library"; enabled?: boolean } = {}) =>
  db.skill.create({ data: { userId: user.id, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, body: `# ${name}`, provenance: extra.provenance ?? "declared", enabled: extra.enabled ?? true } });

async function create(user: HttpUser, payload: Record<string, unknown>): Promise<Role> {
  const response = await user.inject({ method: "POST", url: "/api/roles", payload });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ role: Role }>().role;
}

const list = async (user: HttpUser) => (await user.inject({ method: "GET", url: "/api/roles" })).json<{ roles: Role[] }>().roles;

test("a blank role has plain defaults, a slug from its name and the next place in the list", async () => {
  const user = await h.asUser();
  const first = await create(user, { name: "Release checker", summary: "Checks a release before it ships." });
  assert.deepEqual(
    { slug: first.slug, mode: first.mode, canEdit: first.canEdit, leads: first.leads, agent: first.agent, model: first.model, effort: first.effort, templateId: first.templateId, skills: first.skills, instructions: first.instructions, position: first.position },
    { slug: "release-checker", mode: "prefer", canEdit: true, leads: false, agent: null, model: null, effort: null, templateId: null, skills: [], instructions: "", position: 0 },
  );
  const second = await create(user, { name: "Writer", mode: "always", canEdit: false, agent: "codex", model: "openai::gpt-6.1", effort: "high" });
  assert.equal(second.position, 1);
  assert.deepEqual([second.agent, second.model, second.effort, second.mode, second.canEdit], ["codex", "openai::gpt-6.1", "high", "always", false]);
  assert.deepEqual((await list(user)).map((role) => role.name), ["Release checker", "Writer"]);
  const ledger = await db.auditLedger.findFirst({ where: { userId: user.id, action: "role.create" } });
  assert.ok(ledger, "a new role is in the ledger");
});

test("bad input is refused", async () => {
  const user = await h.asUser();
  for (const payload of [
    {},
    { name: " " },
    { name: "x".repeat(81) },
    { name: "R", summary: "x".repeat(201) },
    { name: "R", instructions: "x".repeat(8_001) },
    { name: "R", mode: "never" },
    { name: "R", agent: "a-robot" },
    { name: "R", effort: "huge" },
    { name: "R", skillIds: "s1" },
    { templateId: "no-such-template" },
  ]) {
    const response = await user.inject({ method: "POST", url: "/api/roles", payload });
    assert.equal(response.statusCode, 400, JSON.stringify(payload));
  }
  assert.deepEqual(await list(user), []);
});

test("a role's skills are the space's own: another space's, a deleted one or a made-up id is refused", async () => {
  const mira = await h.asUser();
  const theo = await h.asUser();
  const mine = await skill(mira, "Code review");
  const library = await skill(mira, "Systematic debugging", { provenance: "library" });
  const theirs = await skill(theo, "Their review");
  const gone = await skill(mira, "Old notes");
  await db.skill.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
  for (const skillIds of [[theirs.id], [mine.id, theirs.id], [gone.id], ["not-a-skill"]]) {
    const response = await mira.inject({ method: "POST", url: "/api/roles", payload: { name: "Reviewer", skillIds } });
    assert.equal(response.statusCode, 400, JSON.stringify(skillIds));
    assert.match(response.json<{ error: string }>().error, /not one of this space's skills/);
  }
  const role = await create(mira, { name: "Reviewer", skillIds: [library.id, mine.id, library.id] });
  assert.deepEqual(role.skillIds, [library.id, mine.id], "each skill once, in the order given");
  assert.deepEqual(role.skills, [
    { id: library.id, name: "Systematic debugging", kind: "library", enabled: true },
    { id: mine.id, name: "Code review", kind: "learned", enabled: true },
  ]);
  const patched = await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { skillIds: [theirs.id] } });
  assert.equal(patched.statusCode, 400);

  // A skill turned off shows as off; one deleted later drops out of the role's list.
  await db.skill.update({ where: { id: mine.id }, data: { enabled: false } });
  await db.skill.update({ where: { id: library.id }, data: { deletedAt: new Date() } });
  const [after] = await list(mira);
  assert.deepEqual(after!.skillIds, [mine.id]);
  assert.deepEqual(after!.skills, [{ id: mine.id, name: "Code review", kind: "learned", enabled: false }]);
  assert.deepEqual((await db.agentRole.findUniqueOrThrow({ where: { id: role.id } })).skillIds, [library.id, mine.id], "the stored list is kept, so a restored skill comes back");
});

test("a template role takes the catalog's text and settings; a second one is numbered", async () => {
  const user = await h.asUser();
  const review = await skill(user, "Code review", { provenance: "library" });
  const template = catalogRole("reviewer")!;
  const reviewer = await create(user, { templateId: "reviewer", skillIds: [review.id] });
  assert.deepEqual(
    { name: reviewer.name, slug: reviewer.slug, summary: reviewer.summary, instructions: reviewer.instructions, mode: reviewer.mode, canEdit: reviewer.canEdit, templateId: reviewer.templateId, leads: reviewer.leads },
    { name: "Reviewer", slug: "reviewer", summary: template.summary, instructions: template.instructions, mode: "always", canEdit: false, templateId: "reviewer", leads: false },
  );
  assert.deepEqual(reviewer.skillIds, [review.id]);
  const again = await create(user, { templateId: "reviewer" });
  assert.deepEqual([again.name, again.slug], ["Reviewer 2", "reviewer-2"]);
  const custom = await create(user, { templateId: "tester", name: "Browser tester", mode: "always" });
  assert.deepEqual([custom.name, custom.mode, custom.instructions, custom.templateId], ["Browser tester", "always", catalogRole("tester")!.instructions, "tester"]);
});

test("one lead role per space: the Orchestrator template leads, a second one is a plain role", async () => {
  const user = await h.asUser();
  const orchestrator = await create(user, { templateId: "orchestrator" });
  assert.equal(orchestrator.leads, true);
  assert.equal(orchestrator.canEdit, false);
  const builder = await create(user, { templateId: "builder" });
  assert.deepEqual((await list(user)).map((role) => role.name), ["Orchestrator", "Builder"], "the lead first");
  const second = await create(user, { templateId: "orchestrator" });
  assert.deepEqual([second.name, second.leads], ["Orchestrator 2", false]);
  const refused = await user.inject({ method: "POST", url: "/api/roles", payload: { name: "Planner", leads: true } });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json<{ error: string }>().error, /Orchestrator already leads/);
  assert.equal((await user.inject({ method: "PATCH", url: `/api/roles/${builder.id}`, payload: { leads: true } })).statusCode, 409);
  // Once the lead stops leading, another role may.
  assert.equal((await user.inject({ method: "PATCH", url: `/api/roles/${orchestrator.id}`, payload: { leads: false } })).statusCode, 200);
  const promoted = await user.inject({ method: "PATCH", url: `/api/roles/${second.id}`, payload: { leads: true } });
  assert.equal(promoted.statusCode, 200, promoted.body);
  assert.equal(promoted.json<{ role: Role }>().role.leads, true);
});

test("slugs stay unique in the space, Trash included, and other spaces may reuse them", async () => {
  const mira = await h.asUser();
  const theo = await h.asUser();
  const one = await create(mira, { name: "Reviewer" });
  const two = await create(mira, { name: "reviewer!" });
  assert.deepEqual([one.slug, two.slug], ["reviewer", "reviewer-2"]);
  assert.equal((await mira.inject({ method: "DELETE", url: `/api/roles/${one.id}` })).statusCode, 200);
  assert.equal((await create(mira, { name: "Reviewer" })).slug, "reviewer-3", "a role in Trash keeps its slug");
  assert.equal((await create(theo, { name: "Reviewer" })).slug, "reviewer");
  const long = "Reviewer of every pull request the design partners open against the billing service";
  const slugs = [(await create(mira, { name: long.slice(0, 80) })).slug, (await create(mira, { name: long.slice(0, 80) })).slug];
  assert.ok(slugs.every((slug) => slug.length <= 60));
  assert.notEqual(slugs[0], slugs[1]);
});

test("same as the lead means no agent, model or effort", async () => {
  const user = await h.asUser();
  const loose = await create(user, { name: "Loose", model: "openai::gpt-6.1", effort: "high" });
  assert.deepEqual([loose.agent, loose.model, loose.effort], [null, null, null], "a model without an agent is not kept");
  const role = await create(user, { name: "Pinned", agent: "codex", model: "gpt-6.1", effort: "high" });
  const moved = (await user.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { model: "gpt-6.1-sol" } })).json<{ role: Role }>().role;
  assert.deepEqual([moved.agent, moved.model, moved.effort], ["codex", "gpt-6.1-sol", "high"]);
  const lead = (await user.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { agent: null } })).json<{ role: Role }>().role;
  assert.deepEqual([lead.agent, lead.model, lead.effort], [null, null, null]);
});

test("a backup is the person's own agent, model and effort; no backup agent keeps no backup model or effort", async () => {
  const user = await h.asUser();
  const none = await create(user, { name: "Plain", agent: "codex" });
  assert.deepEqual([none.backupAgent, none.backupModel, none.backupEffort], [null, null, null], "no backup unless the person sets one");
  const loose = await create(user, { name: "Loose backup", backupModel: "sonnet", backupEffort: "high" });
  assert.deepEqual([loose.backupAgent, loose.backupModel, loose.backupEffort], [null, null, null], "a backup model without a backup agent is not kept");
  const role = await create(user, { name: "Covered", agent: "codex", model: "gpt-6.1", backupAgent: "claude-code", backupModel: "sonnet", backupEffort: "medium" });
  assert.deepEqual([role.backupAgent, role.backupModel, role.backupEffort], ["claude-code", "sonnet", "medium"]);
  const moved = (await user.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { backupModel: "opus" } })).json<{ role: Role }>().role;
  assert.deepEqual([moved.agent, moved.model, moved.backupAgent, moved.backupModel, moved.backupEffort], ["codex", "gpt-6.1", "claude-code", "opus", "medium"]);
  const bad = await user.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { backupEffort: "huge" } });
  assert.equal(bad.statusCode, 400);
  const cleared = (await user.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { backupAgent: null } })).json<{ role: Role }>().role;
  assert.deepEqual([cleared.agent, cleared.backupAgent, cleared.backupModel, cleared.backupEffort], ["codex", null, null, null], "the role's own agent stays");
  const team = await resolveTeam(db, user.id, { on: true, roleIds: [moved.id] });
  assert.equal(team.roles[0]!.backup, null);
  await db.agentRole.update({ where: { id: role.id }, data: { backupAgent: "claude-code", backupModel: "sonnet" } });
  const covered = await resolveTeam(db, user.id, { on: true, roleIds: [role.id] });
  assert.deepEqual(covered.roles[0]!.backup, { agent: "claude-code", model: "sonnet", effort: null });
  assert.match(teamCatalogLines(covered.roles)[0]!, /Runs on: Codex · gpt-6\.1\. Backup when that agent is out of usage: Claude Code · sonnet\. Mode/);
});

test("PATCH changes only what it names, refuses a clash with a newer save and stays in its space", async () => {
  const mira = await h.asUser();
  const theo = await h.asUser();
  const role = await create(mira, { name: "Reviewer", summary: "Reviews changes." });
  const renamed = await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { name: "Code reviewer" } });
  assert.equal(renamed.statusCode, 200, renamed.body);
  const after = renamed.json<{ role: Role }>().role;
  assert.deepEqual([after.name, after.summary, after.slug], ["Code reviewer", "Reviews changes.", "reviewer"], "the slug stays");
  const edit = await db.auditLedger.findFirst({ where: { userId: mira.id, action: "role.edit" } });
  assert.deepEqual((edit?.payload as { fields?: string[] }).fields, ["name"]);

  // Another tab saved a summary since this editor read the role: a summary from the old copy clashes, a name does not.
  await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { summary: "Finds real defects." } });
  const clash = await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { summary: "Reviews code.", _base: after } });
  assert.equal(clash.statusCode, 409);
  assert.equal(clash.json<{ code: string }>().code, "SAVE_CONFLICT");
  const merged = await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { name: "Reviewer", summary: after.summary, _base: after } });
  assert.equal(merged.statusCode, 200, merged.body);
  assert.deepEqual([merged.json<{ role: Role }>().role.name, merged.json<{ role: Role }>().role.summary], ["Reviewer", "Finds real defects."], "an unchanged field from the old copy does not undo the newer save");

  assert.equal((await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { mode: "sometimes" } })).statusCode, 400);
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { name: "" } })).statusCode, 400);
  assert.equal((await mira.inject({ method: "PATCH", url: "/api/roles/00000000-0000-4000-8000-000000000000", payload: { name: "X" } })).statusCode, 404);
  assert.equal((await theo.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { name: "Mine now" } })).statusCode, 404);
  assert.equal((await theo.inject({ method: "DELETE", url: `/api/roles/${role.id}` })).statusCode, 404);
  assert.deepEqual(await list(theo), []);
  assert.equal((await db.agentRole.findUniqueOrThrow({ where: { id: role.id } })).name, "Reviewer");
});

test("deleting a role puts it in Trash with Undo; Trash brings it back", async () => {
  const user = await h.asUser();
  const role = await create(user, { name: "Publisher" });
  const deleted = await user.inject({ method: "DELETE", url: `/api/roles/${role.id}` });
  assert.equal(deleted.statusCode, 200, deleted.body);
  const { undoEntryId } = deleted.json<{ undoEntryId: string }>();
  assert.ok(undoEntryId);
  assert.deepEqual(await list(user), []);
  assert.equal((await user.inject({ method: "DELETE", url: `/api/roles/${role.id}` })).statusCode, 404, "already in Trash");
  assert.equal((await user.inject({ method: "PATCH", url: `/api/roles/${role.id}`, payload: { name: "X" } })).statusCode, 404);
  const trash = (await user.inject({ method: "GET", url: "/api/deleted" })).json<{ items: Array<{ kind: string; id: string; label: string }> }>().items;
  assert.ok(trash.some((item) => item.kind === "role" && item.id === role.id && item.label === "Publisher"));
  assert.ok(await db.auditLedger.findFirst({ where: { userId: user.id, action: "role.delete" } }));

  const undone = await user.inject({ method: "POST", url: "/api/undo", payload: { entryId: undoEntryId } });
  assert.equal(undone.statusCode, 200, undone.body);
  assert.deepEqual((await list(user)).map((row) => row.id), [role.id]);

  await user.inject({ method: "DELETE", url: `/api/roles/${role.id}` });
  const restored = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "role", id: role.id } });
  assert.equal(restored.json<{ restored: number }>().restored, 1);
  assert.deepEqual((await list(user)).map((row) => row.id), [role.id]);

  await user.inject({ method: "DELETE", url: `/api/roles/${role.id}` });
  await user.inject({ method: "POST", url: "/api/deleted/empty" });
  assert.equal(await db.agentRole.count({ where: { id: role.id } }), 0, "emptying Trash removes it for good");
});

test("reorder puts the named roles first, in that order, and refuses ids it does not know", async () => {
  const mira = await h.asUser();
  const theo = await h.asUser();
  const [a, b, c] = [await create(mira, { name: "A" }), await create(mira, { name: "B" }), await create(mira, { name: "C" })];
  const theirs = await create(theo, { name: "T" });
  const moved = await mira.inject({ method: "POST", url: "/api/roles/reorder", payload: { ids: [c.id, a.id] } });
  assert.equal(moved.statusCode, 200, moved.body);
  assert.deepEqual(moved.json<{ roles: Role[] }>().roles.map((role) => [role.name, role.position]), [["C", 0], ["A", 1], ["B", 2]]);
  assert.deepEqual((await list(mira)).map((role) => role.name), ["C", "A", "B"]);
  assert.equal((await mira.inject({ method: "POST", url: "/api/roles/reorder", payload: { ids: [a.id, a.id] } })).statusCode, 400);
  assert.equal((await mira.inject({ method: "POST", url: "/api/roles/reorder", payload: { ids: [] } })).statusCode, 400);
  assert.equal((await mira.inject({ method: "POST", url: "/api/roles/reorder", payload: { ids: [theirs.id, b.id] } })).statusCode, 404);
  await mira.inject({ method: "DELETE", url: `/api/roles/${b.id}` });
  assert.equal((await mira.inject({ method: "POST", url: "/api/roles/reorder", payload: { ids: [b.id] } })).statusCode, 404, "a role in Trash is not reordered");
  assert.deepEqual((await list(theo)).map((role) => role.name), ["T"]);
  assert.equal((await create(mira, { name: "D" })).position, 2, "a new role goes last");
});

test("a space has at most a hundred roles", async () => {
  const user = await h.asUser();
  await db.agentRole.createMany({ data: Array.from({ length: 100 }, (_, n) => ({ userId: user.id, slug: `role-${n}`, name: `Role ${n}`, position: n })) });
  const refused = await user.inject({ method: "POST", url: "/api/roles", payload: { name: "One more" } });
  assert.equal(refused.statusCode, 409);
});

test("a team resolves to its lead and the roles it hands work to, with their enabled skills", async () => {
  const mira = await h.asUser();
  const theo = await h.asUser();
  const plans = await skill(mira, "Writing plans", { provenance: "library" });
  const review = await skill(mira, "Code review");
  const off = await skill(mira, "Old checklist", { enabled: false });
  const lead = await create(mira, { templateId: "orchestrator", skillIds: [plans.id] });
  const builder = await create(mira, { templateId: "builder", agent: "codex", model: "openai::gpt-6.1", effort: "medium" });
  const reviewer = await create(mira, { templateId: "reviewer", skillIds: [review.id, off.id] });
  const trashed = await create(mira, { name: "Docs" });
  await mira.inject({ method: "DELETE", url: `/api/roles/${trashed.id}` });
  const theirs = await create(theo, { name: "Theirs" });
  await db.agentRole.update({ where: { id: lead.id }, data: { agent: "claude-code", model: "opus" } });

  const choice: TeamChoice = { on: true, roleIds: [reviewer.id, theirs.id, trashed.id, builder.id, lead.id, reviewer.id] };
  const team = await resolveTeam(db, mira.id, choice);
  assert.equal(team.lead?.id, lead.id);
  assert.deepEqual([team.lead?.agent, team.lead?.model], ["claude-code", "opus"], "the lead's own agent, for a team that names none");
  assert.deepEqual(team.lead?.skills, [{ id: plans.id, slug: plans.slug, name: "Writing plans", kind: "library" }]);
  assert.deepEqual(team.roles.map((role) => role.name), ["Builder", "Reviewer"], "in the person's order; Trash and other spaces left out");
  assert.deepEqual(team.roles[1]!.skills.map((row) => row.name), ["Code review"], "a skill that is off is left out");
  assert.equal(team.roles[1]!.instructions, catalogRole("reviewer")!.instructions);
  assert.deepEqual(await resolveTeam(db, mira.id, { on: false, roleIds: [builder.id] }), { lead: null, roles: [] });
  assert.deepEqual(await resolveTeam(db, mira.id, null), { lead: null, roles: [] });
  assert.deepEqual((await resolveTeam(db, theo.id, choice)).roles.map((role) => role.name), ["Theirs"], "each space reads its own roles");

  // The database itself keeps one live lead per space; one in Trash is no lead.
  await assert.rejects(db.agentRole.create({ data: { userId: mira.id, slug: "planner", name: "Planner", leads: true } }));
  await db.agentRole.create({ data: { userId: mira.id, slug: "old-planner", name: "Old planner", leads: true, deletedAt: new Date() } });

  assert.deepEqual(teamCatalogLines(team.roles), [
    `- Builder (\`builder\`): ${catalogRole("builder")!.summary} Runs on: Codex · gpt-6.1 · medium effort. Mode: prefer. Skills: none.`,
    `- Reviewer (\`reviewer\`): ${catalogRole("reviewer")!.summary} Runs on: same as you. Mode: always. Read only. Skills: Code review.`,
  ]);
  assert.equal(roleRunsOn({ agent: "copilot-cli", model: null, effort: "default" }), "Copilot · its default model");
  assert.match(teamCatalogLines([{ ...team.roles[0]!, summary: "Builds things" }])[0]!, /: Builds things\. Runs on/);
});

test("a Code thread keeps its team on each turn, and the next turn and Run again take the latest", async () => {
  const user = await h.asUser();
  const key = await h.asToken(user, "device");
  // A computer that runs teams (capabilities.team): an older one refuses a team turn (roles/team.integration.test.ts).
  const laptop = await db.device.create({ data: { userId: user.id, name: "Desk", platform: "linux", appVersion: "cli-0.9.14", tokenId: key.id, capabilities: { engines: ["claude-code"], codeAgent: 2, sessions: 1, team: 1 } as never, lastSeenAt: new Date() } });
  const builder = await create(user, { templateId: "builder" });
  const reviewer = await create(user, { templateId: "reviewer" });
  const made = await user.inject({ method: "POST", url: "/api/agent/threads", payload: { deviceId: laptop.id, folder: "/work/app", title: "Retry wrapper" } });
  assert.equal(made.statusCode, 200, made.body);
  const thread = made.json<{ thread: { id: string } }>().thread;
  const turn = (payload: Record<string, unknown>) =>
    user.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: thread.id, kind: "code", engine: "claude-code", deviceId: laptop.id, folder: "/work/app", chat: true, surface: "code", markDone: false, instructions: "Add a retry wrapper.", ...payload } });
  const read = async () => (await user.inject({ method: "GET", url: `/api/agent/threads/${thread.id}` })).json<{ thread: { team: TeamChoice | null } }>().thread.team;

  assert.equal(await read(), null, "a thread with no turns has no team");
  const first = await turn({ team: { on: true, roleIds: [builder.id, reviewer.id, builder.id] } });
  assert.equal(first.statusCode, 201, first.body);
  const firstJob = await db.workspaceJob.findUniqueOrThrow({ where: { id: first.json<{ jobId: string }>().jobId } });
  assert.deepEqual(jobTeam(firstJob.context), { on: true, roleIds: [builder.id, reviewer.id] });
  assert.deepEqual(await read(), { on: true, roleIds: [builder.id, reviewer.id] });
  assert.deepEqual(repeatAssignment(firstJob).team, { on: true, roleIds: [builder.id, reviewer.id] }, "Run again keeps the team");

  const second = await turn({ continueFromJobId: firstJob.id, team: { on: false, roleIds: [reviewer.id] } });
  assert.equal(second.statusCode, 201, second.body);
  assert.deepEqual(await read(), { on: false, roleIds: [reviewer.id] }, "a team turned off is remembered as off");
  const bad = await turn({ team: { on: "yes", roleIds: [] } });
  assert.equal(bad.statusCode, 400);
  const many = await turn({ team: { on: true, roleIds: Array.from({ length: 13 }, (_, n) => `r${n}`) } });
  assert.equal(many.statusCode, 400);
  assert.equal(jobTeam({ team: { on: true } }), null);
  assert.equal(jobTeam(null), null);
});

test("a project keeps the team its new threads start with", async () => {
  const mira = await h.asUser();
  const theo = await h.asUser();
  const builder = await create(mira, { templateId: "builder" });
  const theirs = await create(theo, { name: "Theirs" });
  const project = (await mira.inject({ method: "POST", url: "/api/agent/projects", payload: { name: "Billing", folder: "/work/billing" } })).json<{ project: { id: string } }>().project;
  const team = { on: true, roleIds: [builder.id] };
  const set = await mira.inject({ method: "PATCH", url: `/api/agent/projects/${project.id}`, payload: { team } });
  assert.equal(set.statusCode, 200, set.body);
  const saved = set.json<{ project: { team: TeamChoice; folder: string } }>().project;
  assert.deepEqual([saved.team, saved.folder], [team, "/work/billing"]);
  const listed = (await mira.inject({ method: "GET", url: "/api/agent/projects" })).json<{ projects: Array<{ id: string; team: TeamChoice | null }> }>().projects;
  assert.deepEqual(listed.find((row) => row.id === project.id)?.team, team);

  // A folder change, and picking the project again, keep the team.
  const moved = await mira.inject({ method: "PATCH", url: `/api/agent/projects/${project.id}`, payload: { folder: "/work/billing-v2" } });
  assert.deepEqual(moved.json<{ project: { team: TeamChoice } }>().project.team, team);
  const picked = await mira.inject({ method: "POST", url: "/api/agent/projects", payload: { id: project.id } });
  assert.deepEqual(picked.json<{ project: { team: TeamChoice; folder: string } }>().project.team, team);

  assert.equal((await mira.inject({ method: "PATCH", url: `/api/agent/projects/${project.id}`, payload: { team: { on: true, roleIds: [theirs.id] } } })).statusCode, 400, "another space's role");
  assert.equal((await mira.inject({ method: "PATCH", url: `/api/agent/projects/${project.id}`, payload: {} })).statusCode, 400);
  const cleared = await mira.inject({ method: "PATCH", url: `/api/agent/projects/${project.id}`, payload: { team: null } });
  assert.equal(cleared.json<{ project: { team: TeamChoice | null; folder: string } }>().project.team, null);
  assert.equal(cleared.json<{ project: { folder: string } }>().project.folder, "/work/billing-v2");

  // A project shown only because a thread works in it gets an entry for its team.
  const used = await db.project.create({ data: { userId: mira.id, name: "Atlas", createdBy: "me" } });
  await db.task.create({ data: { userId: mira.id, projectId: used.id, title: "Ledger", owner: "agent", status: "todo", sourceRef: "code:local:atlas", createdBy: "me" } });
  const off = await mira.inject({ method: "PATCH", url: `/api/agent/projects/${used.id}`, payload: { team: { on: false, roleIds: [] } } });
  assert.equal(off.statusCode, 200, off.body);
  assert.deepEqual(off.json<{ project: { team: TeamChoice; folder: string | null } }>().project.team, { on: false, roleIds: [] });

  // The settings PATCH takes it too, and the Agents sidebar reads it back.
  const current = (await mira.inject({ method: "GET", url: "/api/settings" })).json<{ settings: { code: { projects: Array<{ id: string; team?: TeamChoice }> } } }>().settings.code.projects;
  assert.ok(current.some((row) => row.id === used.id && row.team?.on === false));
  const both = { on: true, roleIds: [builder.id] };
  const patched = await mira.inject({ method: "PATCH", url: "/api/settings", payload: { code: { projects: current.map((row) => (row.id === used.id ? { ...row, team: both } : row)) } } });
  assert.equal(patched.statusCode, 200, patched.body);
  const sidebar = (await mira.inject({ method: "GET", url: "/api/agent/projects" })).json<{ projects: Array<{ id: string; team: TeamChoice | null }> }>().projects;
  assert.deepEqual(sidebar.find((row) => row.id === used.id)?.team, both);
  const wrong = await mira.inject({ method: "PATCH", url: "/api/settings", payload: { code: { projects: [{ id: used.id, team: { on: true, roleIds: "all" } }] } } });
  assert.equal(wrong.statusCode, 400);
});

test("a lead role back from Undo or Trash comes back plain while another role leads", async () => {
  const user = await h.asUser();
  const first = await create(user, { templateId: "orchestrator" });
  const { undoEntryId } = (await user.inject({ method: "DELETE", url: `/api/roles/${first.id}` })).json<{ undoEntryId: string }>();
  const second = await create(user, { templateId: "orchestrator" });
  assert.equal(second.leads, true, "with the first in Trash, the new one leads");
  const undone = await user.inject({ method: "POST", url: "/api/undo", payload: { entryId: undoEntryId } });
  assert.equal(undone.statusCode, 200, undone.body);
  const leads = (roles: Role[]) => roles.filter((role) => role.leads).map((role) => role.id);
  assert.deepEqual(leads(await list(user)), [second.id], "Undo brings the first back as a plain role");
  assert.equal((await list(user)).length, 2);
  // Redo deletes it again, and a second Undo brings it back plain again.
  assert.equal((await user.inject({ method: "POST", url: "/api/redo", payload: { entryId: undoEntryId } })).statusCode, 200);
  assert.deepEqual((await list(user)).map((role) => role.id), [second.id]);

  const planner = await create(user, { name: "Planner" });
  await user.inject({ method: "PATCH", url: `/api/roles/${second.id}`, payload: { leads: false } });
  assert.equal((await user.inject({ method: "PATCH", url: `/api/roles/${planner.id}`, payload: { leads: true } })).statusCode, 200);
  await user.inject({ method: "DELETE", url: `/api/roles/${planner.id}` });
  const lead = await create(user, { name: "Lead", leads: true });
  const restored = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "role", id: planner.id } });
  assert.equal(restored.json<{ restored: number }>().restored, 1);
  assert.deepEqual(leads(await list(user)), [lead.id], "Trash brings Planner back as a plain role");

  // With no live lead, a lead role from Trash leads again; restoring all brings back only one lead.
  await user.inject({ method: "DELETE", url: `/api/roles/${lead.id}` });
  await user.inject({ method: "PATCH", url: `/api/roles/${planner.id}`, payload: { leads: true } });
  await user.inject({ method: "DELETE", url: `/api/roles/${planner.id}` });
  const all = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: {} });
  assert.equal(all.statusCode, 200, all.body);
  assert.equal(leads(await list(user)).length, 1);
});

test("two edits that each make a role lead leave one lead", async () => {
  const user = await h.asUser();
  const [a, b] = [await create(user, { name: "A" }), await create(user, { name: "B" })];
  const answers = await Promise.all([
    user.inject({ method: "PATCH", url: `/api/roles/${a.id}`, payload: { leads: true } }),
    user.inject({ method: "PATCH", url: `/api/roles/${b.id}`, payload: { leads: true } }),
    user.inject({ method: "POST", url: "/api/roles", payload: { name: "C", leads: true } }),
  ]);
  assert.deepEqual(answers.map((answer) => answer.statusCode).sort(), [200, 409, 409]);
  assert.equal((await list(user)).filter((role) => role.leads).length, 1);
});

test("Trash and Undo keep the hundred-role limit", async () => {
  const user = await h.asUser();
  const role = await create(user, { name: "Spare" });
  const { undoEntryId } = (await user.inject({ method: "DELETE", url: `/api/roles/${role.id}` })).json<{ undoEntryId: string }>();
  await db.agentRole.createMany({ data: Array.from({ length: 100 }, (_, n) => ({ userId: user.id, slug: `role-${n}`, name: `Role ${n}`, position: n })) });
  const restore = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "role", id: role.id } });
  assert.equal(restore.statusCode, 409);
  assert.match(restore.json<{ error: string }>().error, /up to 100 roles/);
  const all = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: {} });
  assert.equal(all.statusCode, 200, all.body);
  assert.deepEqual(all.json(), { restored: 0, rolesLeft: 1 }, "restoring everything leaves the role that does not fit in Trash");
  const undo = await user.inject({ method: "POST", url: "/api/undo", payload: { entryId: undoEntryId } });
  assert.equal(undo.statusCode, 409);
  assert.match(undo.json<{ error: string }>().error, /up to 100 roles/);
  assert.equal(await db.agentRole.count({ where: { userId: user.id, deletedAt: null } }), 100);
  // Once there is room, the same Undo works.
  await db.agentRole.updateMany({ where: { userId: user.id, slug: "role-0" }, data: { deletedAt: new Date() } });
  assert.equal((await user.inject({ method: "POST", url: "/api/undo", payload: { entryId: undoEntryId } })).statusCode, 200);
  assert.ok((await list(user)).some((row) => row.id === role.id));
});

test("Restore all brings back the roles that fit, the rest of Trash too, and is safe to run twice", async () => {
  const user = await h.asUser();
  const spares = [await create(user, { name: "Spare A" }), await create(user, { name: "Spare B" }), await create(user, { name: "Spare C" })];
  for (const role of spares) await user.inject({ method: "DELETE", url: `/api/roles/${role.id}` });
  const task = (await user.inject({ method: "POST", url: "/api/tasks", payload: { title: "Write the brief" } })).json<{ task: { id: string } }>().task;
  assert.equal((await user.inject({ method: "DELETE", url: `/api/tasks/${task.id}` })).statusCode, 200);
  await db.agentRole.createMany({ data: Array.from({ length: 98 }, (_, n) => ({ userId: user.id, slug: `role-${n}`, name: `Role ${n}`, position: n + 10 })) });

  const first = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: {} });
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(first.json(), { restored: 3, rolesLeft: 1 }, "two roles and the task come back; one role stays");
  assert.equal(await db.agentRole.count({ where: { userId: user.id, deletedAt: null } }), 100);
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: task.id } })).deletedAt, null);
  const left = await db.agentRole.findMany({ where: { userId: user.id, deletedAt: { not: null } }, select: { id: true } });
  assert.deepEqual(left.map((row) => row.id), [spares[2]!.id], "roles come back in the person's order");

  const again = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: {} });
  assert.equal(again.statusCode, 200, again.body);
  assert.deepEqual(again.json(), { restored: 0, rolesLeft: 1 }, "a second run changes nothing");
  assert.equal(await db.agentRole.count({ where: { userId: user.id, deletedAt: null } }), 100);

  // With room again, the last one comes back and nothing is left.
  await db.agentRole.updateMany({ where: { userId: user.id, slug: "role-0" }, data: { deletedAt: new Date() } });
  const rest = await user.inject({ method: "POST", url: "/api/deleted/restore", payload: { kind: "role" } });
  assert.deepEqual(rest.json(), { restored: 1, rolesLeft: 1 }, "role-0 stays: only one fits");
});

test("in a shared space an editor works with the owner's roles and a viewer only reads them", async () => {
  const person = async (name: string) => {
    const user = await h.asUser();
    await db.user.update({ where: { id: user.id }, data: { name, onboardingRole: "student", onboardingCompletedAt: new Date(), emailVerifiedAt: new Date() } });
    return user;
  };
  const mira = await person("Mira Chen");
  const ben = await person("Ben Ortiz");
  const cara = await person("Cara Diaz");
  for (const [member, role] of [[ben, "editor"], [cara, "viewer"]] as const) {
    const added = await mira.inject({ method: "POST", url: `/api/sharing/spaces/${mira.id}/members`, payload: { personId: member.id, role } });
    assert.equal(added.statusCode, 201, added.body);
  }
  const inSpace = (user: HttpUser, request: Parameters<HttpUser["inject"]>[0]) => h.app.inject({ ...request, headers: { cookie: `${user.cookie}; ensemble_space=${mira.id}` } });
  const review = await skill(mira, "Code review");
  const owners = await create(mira, { name: "Reviewer" });

  const listed = await inSpace(ben, { method: "GET", url: "/api/roles" });
  assert.deepEqual(listed.json<{ roles: Role[] }>().roles.map((role) => role.id), [owners.id]);
  const made = await inSpace(ben, { method: "POST", url: "/api/roles", payload: { name: "Tester", skillIds: [review.id] } });
  assert.equal(made.statusCode, 201, made.body);
  const tester = made.json<{ role: Role }>().role;
  assert.equal((await db.agentRole.findUniqueOrThrow({ where: { id: tester.id } })).userId, mira.id, "the editor's role is the space's");
  assert.equal((await inSpace(ben, { method: "PATCH", url: `/api/roles/${owners.id}`, payload: { summary: "Reviews changes." } })).statusCode, 200);
  assert.equal((await inSpace(ben, { method: "POST", url: "/api/roles/reorder", payload: { ids: [tester.id] } })).statusCode, 200);
  const theirs = await skill(ben, "Ben's own skill");
  assert.equal((await inSpace(ben, { method: "PATCH", url: `/api/roles/${tester.id}`, payload: { skillIds: [theirs.id] } })).statusCode, 400, "a skill from the editor's own space is not this space's");
  assert.equal((await inSpace(ben, { method: "DELETE", url: `/api/roles/${tester.id}` })).statusCode, 200);

  assert.equal((await inSpace(cara, { method: "GET", url: "/api/roles" })).statusCode, 200);
  for (const request of [
    { method: "POST" as const, url: "/api/roles", payload: { name: "Nope" } },
    { method: "PATCH" as const, url: `/api/roles/${owners.id}`, payload: { name: "Nope" } },
    { method: "DELETE" as const, url: `/api/roles/${owners.id}` },
    { method: "POST" as const, url: "/api/roles/reorder", payload: { ids: [owners.id] } },
  ]) {
    assert.equal((await inSpace(cara, request)).statusCode, 403, `${request.method} ${request.url}`);
  }
  assert.deepEqual((await list(ben)).map((role) => role.id), [], "the editor's own space has none of them");
});

test("each role says how many threads it worked in this week, as the lead or taking steps; a guest of the space sees none", async () => {
  const { createSpaceUser, SPACE_COOKIE } = await import("../spaces/store.js");
  const user = await h.asUser();
  const lead = await create(user, { templateId: "orchestrator" });
  const builder = await create(user, { name: "Builder" });
  const idle = await create(user, { name: "Idle" });
  const thread = async (title: string) => db.task.create({ data: { userId: user.id, title, createdBy: "me" } });
  const job = (taskId: string, context: object, daysAgo = 0) =>
    db.workspaceJob.create({ data: { userId: user.id, taskId, status: "succeeded", kind: "code", executionMode: "native", model: "m", provider: "codex", context: context as never, createdAt: new Date(Date.now() - daysAgo * 24 * 3600_000) } });
  const teamRoles = { lead: { id: lead.id }, roles: [{ id: builder.id }] };
  const one = await thread("Add retries");
  const two = await thread("Fix the export");
  const old = await thread("Last month's thread");
  // Two lead turns of one thread and two steps for it count that thread once; another thread's step counts it.
  await job(one.id, { teamRoles });
  await job(one.id, { teamRoles });
  const step = await thread("Builder · Retry wrapper");
  await job(step.id, { role: { id: builder.id, leadTaskId: one.id }, teamStep: true });
  await job(step.id, { role: { id: builder.id, leadTaskId: one.id }, teamStep: true });
  await job(two.id, { teamRoles });
  await job((await thread("Builder · Export")).id, { role: { id: builder.id, leadTaskId: two.id }, teamStep: true });
  // Older than a week is not counted.
  await job(old.id, { teamRoles }, 9);
  await job((await thread("Builder · Old")).id, { role: { id: builder.id, leadTaskId: old.id }, teamStep: true }, 9);

  const counts = new Map((await list(user)).map((role) => [role.id, role.threadsThisWeek]));
  assert.deepEqual([counts.get(lead.id), counts.get(builder.id), counts.get(idle.id)], [2, 2, 0]);

  // Another account's runs never count, and its guest's list has no counts.
  const other = await h.asUser();
  const space = await createSpaceUser(db, other.id, { name: "Shared", icon: null });
  await db.spaceMember.create({ data: { spaceId: space, accountId: user.id, role: "editor", addedBy: other.id } });
  const theirs = await db.agentRole.create({ data: { userId: space, slug: "builder", name: "Builder" } });
  const theirThread = await db.task.create({ data: { userId: space, title: "Theirs", createdBy: "me" } });
  await db.workspaceJob.create({ data: { userId: space, taskId: theirThread.id, status: "succeeded", kind: "code", executionMode: "native", model: "m", provider: "codex", context: { role: { id: theirs.id, leadTaskId: theirThread.id } } } });
  const asGuest = await h.app.inject({ method: "GET", url: "/api/roles", headers: { cookie: `${user.cookie}; ${SPACE_COOKIE}=${space}` } });
  assert.equal(asGuest.statusCode, 200, asGuest.body);
  assert.deepEqual(asGuest.json<{ roles: Role[] }>().roles.map((role) => [role.id, role.threadsThisWeek]), [[theirs.id, undefined]]);
});
