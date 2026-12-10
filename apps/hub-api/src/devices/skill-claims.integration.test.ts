/**
 * The skills a claim carries (docs/04 §2.3, docs/25 §4.1): a computer that finds skills in its copy of the owner's
 * skills (`capabilities.skillRefs`) gets references (id and text hash, no text) for a Code tab turn's packet and, for a
 * task run, the task's linked skills in `skills`; an older computer gets the texts in the packet as before and nothing
 * new. A space with Skills off gives none; a node's run and a chat turn get no `skills`; a cloud run gets at most two
 * linked skills' texts, cut, in `cloud.skills`.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { after } from "node:test";
import type { SubscriptionAgent } from "@ensemble/shared-types";
import { createHttpHarness } from "../test/http.js";

const h = await createHttpHarness();
after(() => h.close({ endRuns: true }));
const db = h.prisma;
const { saveSettings } = await import("../lib/settings.js");
const { cloudClaim, CloudSpec, CLOUD_SKILL_CHARS } = await import("../cloud/request.js");
const { linkedSkillsOf } = await import("../workspace/turn-packet.js");

const AGENTS: SubscriptionAgent[] = [{ id: "copilot-cli", via: "cli", version: "1.0.40", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra" }], checkedAt: new Date().toISOString() }];
const OLD = { codeAgent: 2, team: 1, folders: ["App"], engines: ["copilot-cli"], agents: AGENTS };
const NEW = { ...OLD, skillRefs: 1 };
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

type Skill = { id: string; slug: string; name: string; body?: string; sha256?: string; kind?: string };
type Spec = { id: string; leaseToken: string; packet?: { skills: Skill[]; space?: string }; skills?: { space: string; skills: Skill[] } };

async function setup(capabilities: Record<string, unknown>) {
  const user = await h.asUser();
  await saveSettings(db, user.id, { orchestration: { maxConcurrentJobs: 8 } });
  const token = await h.asToken(user, "device");
  const device = await db.device.create({ data: { userId: user.id, tokenId: token.id, name: "Studio", platform: "linux", appVersion: "0.9.20", lastSeenAt: new Date(), capabilities: capabilities as object } });
  const BODY = "## Release notes\n\nGroup the changes by area.\n";
  const notes = await db.skill.create({ data: { userId: user.id, slug: "release-notes", name: "Release notes", description: "Use when writing release notes.", body: BODY } });
  const claim = async (): Promise<Spec | null> => {
    const response = await token.inject({ method: "POST", url: "/api/devices/self/claim", payload: {} });
    if (response.statusCode === 204) return null;
    assert.equal(response.statusCode, 200, response.body);
    return response.json<Spec>();
  };
  return { user, token, device, notes, BODY, claim };
}

async function codeTurn(s: Awaited<ReturnType<typeof setup>>) {
  const thread = (await s.user.inject({ method: "POST", url: "/api/agent/threads", payload: { deviceId: s.device.id, folder: "/work/app", message: "Notes" } })).json<{ thread: { id: string } }>().thread;
  const sent = await s.user.inject({
    method: "POST",
    url: "/api/agent/assign",
    payload: { kind: "code", chat: true, surface: "code", engine: "copilot-cli", model: "gpt-6.1-terra", deviceId: s.device.id, markDone: false, branchMode: "as-is", mode: "review", taskId: thread.id, folder: "/work/app", instructions: `Write them.\n\n(Mentioned in Ensemble: @Release notes [skill] ensemble://skill/${s.notes.id})` },
  });
  assert.equal(sent.statusCode, 201, sent.body);
  return s.claim();
}

async function taskRun(s: Awaited<ReturnType<typeof setup>>, context?: Record<string, unknown>) {
  const task = await db.task.create({ data: { userId: s.user.id, title: "Write the release notes", owner: "agent", status: "todo", createdBy: "me", skillIds: [s.notes.id] } });
  if (context) {
    await db.workspaceJob.create({ data: { userId: s.user.id, taskId: task.id, kind: "code", status: "queued", executionMode: "native", provider: "copilot-cli", model: "gpt-6.1-terra", deviceId: s.device.id, folderLabel: "App", context: context as object } });
  } else {
    const sent = await s.user.inject({ method: "POST", url: "/api/agent/assign", payload: { taskId: task.id, kind: "code", engine: "copilot-cli", model: "gpt-6.1-terra", deviceId: s.device.id, folderLabel: "App", mode: "review" } });
    assert.equal(sent.statusCode, 201, sent.body);
  }
  return s.claim();
}

test("a computer that finds skills in its copy gets a Code tab turn's skills by reference; an older one gets their text", async () => {
  const fresh = await setup(NEW);
  const spec = await codeTurn(fresh);
  const [ref] = spec!.packet!.skills;
  assert.deepEqual([ref!.id, ref!.sha256, ref!.body], [fresh.notes.id, sha(fresh.BODY), undefined], "no text on the wire, the hash the copy keeps");
  assert.equal(spec!.packet!.space, fresh.user.id, "the space it is for");

  const older = await setup(OLD);
  const old = await codeTurn(older);
  const [text] = old!.packet!.skills;
  assert.deepEqual([text!.body, text!.sha256], [older.BODY, undefined], "an older computer gets the text, which it needs");

  // Skills off in the space: none, by reference or by text.
  const off = await setup(NEW);
  await db.user.update({ where: { id: off.user.id }, data: { moduleSet: "code,diagrams,metrics,runs,workspace" } });
  assert.deepEqual((await codeTurn(off))!.packet!.skills, []);
});

test("a task run's linked skills reach a paired computer that takes them; an older one, a node's run and a space with Skills off get none", async () => {
  const fresh = await setup(NEW);
  const spec = await taskRun(fresh);
  assert.deepEqual(spec!.skills?.space, fresh.user.id);
  assert.deepEqual(spec!.skills!.skills.map((skill) => [skill.id, skill.sha256, skill.body]), [[fresh.notes.id, sha(fresh.BODY), undefined]]);
  assert.ok(linkedSkillsOf(spec!.skills), "the computer reads them");

  const older = await setup(OLD);
  assert.equal((await taskRun(older))!.skills, undefined, "an older computer would not read them");

  const node = await setup(NEW);
  assert.equal((await taskRun(node, { node: { nodeId: "n1" } }))!.skills, undefined, "a node's run works from its own packet");

  const off = await setup(NEW);
  await db.user.update({ where: { id: off.user.id }, data: { moduleSet: "code,diagrams,metrics,runs,workspace" } });
  assert.deepEqual((await taskRun(off))!.skills?.skills, []);
});

test("a cloud run gets the texts of at most two skills linked to its work, cut, without their front matter", async () => {
  const s = await setup(NEW);
  const long = await db.skill.create({ data: { userId: s.user.id, slug: "style", name: "House style", description: "Use when writing.", body: `---\nname: style\n---\n\n${"Short sentences. ".repeat(400)}`, provenance: "library" } });
  const third = await db.skill.create({ data: { userId: s.user.id, slug: "third", name: "Third", description: "Use when.", body: "Never sent." } });
  const task = await db.task.create({ data: { userId: s.user.id, title: "Notes", createdBy: "me", skillIds: [s.notes.id, long.id, third.id] } });
  const spec = await cloudClaim(db, { userId: s.user.id, taskId: task.id, instructions: "Write them.", context: { cloudRun: { agent: "codex" } }, repoUrl: "octo/app", folderLabel: null, task: {} }, { skills: true });
  assert.deepEqual(spec!.skills!.map((skill) => [skill.name, skill.library]), [["Release notes", undefined], ["House style", true]]);
  assert.equal(spec!.skills![0]!.text, s.BODY.trim());
  assert.ok(spec!.skills![1]!.text.length <= CLOUD_SKILL_CHARS && !spec!.skills![1]!.text.startsWith("---"));
  // A name longer than the claim carries is cut to fit, so the claim stays one a computer can read.
  const named = await db.skill.create({ data: { userId: s.user.id, slug: "long-name", name: "N".repeat(260), description: "Use when.", body: "Long name." } });
  const longTask = await db.task.create({ data: { userId: s.user.id, title: "Long", createdBy: "me", skillIds: [named.id] } });
  const cut = await cloudClaim(db, { userId: s.user.id, taskId: longTask.id, instructions: "Go.", context: { cloudRun: { agent: "codex" } }, repoUrl: "octo/app", folderLabel: null, task: {} }, { skills: true });
  assert.ok(CloudSpec.safeParse(cut).success, "the claim's cloud parses on the computer");
  assert.equal(cut!.skills![0]!.name.length, 200);
});

test("a cloud run's skill texts go only to a computer that reads them: an older one gets the cloud claim it knows", async () => {
  const cloud = { cloudRuns: 1, cloudAgents: [{ id: "codex", ready: true, checkedAt: new Date().toISOString() }] };
  for (const [capabilities, wanted] of [[{ ...OLD, ...cloud }, undefined], [{ ...NEW, ...cloud }, ["Release notes"]]] as const) {
    const s = await setup(capabilities);
    const task = await db.task.create({ data: { userId: s.user.id, title: "Notes", owner: "agent", status: "todo", createdBy: "me", skillIds: [s.notes.id] } });
    await db.workspaceJob.create({ data: { userId: s.user.id, taskId: task.id, kind: "code", status: "queued", executionMode: "native", provider: "codex", model: "default", deviceId: s.device.id, repoUrl: "https://github.com/octo/app.git", context: { cloudRun: { agent: "codex" } } } });
    const response = await s.token.inject({ method: "POST", url: "/api/devices/self/claim", payload: {} });
    assert.equal(response.statusCode, 200, response.body);
    const spec = response.json<{ cloud: { agent: string; skills?: Array<{ name: string }> } }>();
    assert.equal(spec.cloud.agent, "codex");
    assert.deepEqual(spec.cloud.skills?.map((skill) => skill.name), wanted);
  }
});
