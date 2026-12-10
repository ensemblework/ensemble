/**
 * A task run's Skills block on the computer (docs/04 §2.3): from its claim's linked skills, found in the copy of the
 * owner's skills by reference, with Ensemble's `ensemble` skill for an agent with Ensemble's tools; none for a node's
 * run or a run from a web that sent none; Ensemble's own agent (no run MCP server) gets no `ensemble` line.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

process.env.DATABASE_URL ??= "postgresql://ensemble:unused@127.0.0.1:1/ensemble_desktop";
const scratch = mkdtempSync(join(tmpdir(), "ensemble-task-skills-"));
process.env.ENSEMBLE_REMOTE_STATE_DIR = scratch;
after(() => rmSync(scratch, { recursive: true, force: true }));

const { taskSkillBlock } = await import("./agent.js");
const { webContext } = await import("../remote/origin.js");

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const NOW = new Date().toISOString();
const BODY = "## Release notes\n\nGroup the changes by area.\n";
// This computer's copy of the owner's skills, as the device's sync keeps it.
mkdirSync(join(scratch, "skills", "space-1", "learned", "release-notes"), { recursive: true });
writeFileSync(join(scratch, "skills", "space-1", "learned", "release-notes", "SKILL.md"), BODY);
writeFileSync(join(scratch, "skills", "space-1", "manifest.json"), JSON.stringify({ schema: "ensemble.skills.v1", spaceId: "space-1", findSkills: true, syncedAt: NOW, skills: [{ id: "s-release", slug: "release-notes", name: "Release notes", description: "Use when writing release notes.", kind: "learned", enabled: true, version: 1, sha256: sha(BODY), folder: "learned/release-notes" }] }));
writeFileSync(join(scratch, "skills", "index.json"), JSON.stringify({ schema: "ensemble.skills.v1", apiBase: "https://ensemble.test", credentials: { device: { spaces: ["space-1"], home: "space-1", at: NOW } }, spaces: ["space-1"], syncedAt: NOW, checkedAt: NOW }));

const ref = { id: "s-release", slug: "release-notes", name: "Release notes", description: "Use when writing release notes.", sha256: sha(BODY) };
const task = { title: "Write the release notes", description: "For 0.9.20.", skillIds: [] };
const ctx = (context: Record<string, unknown>, provider = "copilot-cli") => ({ job: { context, provider, instructions: "" }, userId: "local", taskTitle: task.title }) as never;
const app = { prisma: {}, log: { warn: () => undefined } } as never;

test("a run from the web is pointed to its task's linked skills in the copy, then Ensemble's own", async () => {
  const { skills: block, reads } = await taskSkillBlock(app, ctx({ ...webContext("h1"), linkedSkills: [ref], skillSpace: "space-1" }), task, "skills");
  assert.deepEqual(block.slice(0, 2).map((skill) => skill.name), ["Release notes", "ensemble"]);
  assert.ok(reads.includes(join(scratch, "skills", "space-1")), "its own space, which lets agents find its skills");
  assert.equal(block[0]!.path, join(scratch, "skills", "space-1", "learned", "release-notes", "SKILL.md"));
  assert.deepEqual(block[0]!.run, { id: "s-release", name: "Release notes", source: "owner", sha256: sha(BODY) });
});

test("a node's run, a run from a web that sent no skills, and Ensemble's own agent's ensemble line", async () => {
  const none = { skills: [], reads: [] };
  assert.deepEqual(await taskSkillBlock(app, ctx({ ...webContext("h2") }), task, "skills"), none, "an older web: as before, none");
  assert.deepEqual(await taskSkillBlock(app, ctx({ ...webContext("h3"), mission: { id: "m1" }, linkedSkills: [ref], skillSpace: "space-1" }), task, "skills"), none);
  assert.deepEqual(await taskSkillBlock(app, ctx({ node: { nodeId: "n1" } }), task, "skills"), none);
  const { skills: own } = await taskSkillBlock(app, ctx({ ...webContext("h4"), linkedSkills: [ref], skillSpace: "space-1" }, "openai"), task, "skills");
  assert.deepEqual(own.map((skill) => skill.name), ["Release notes"], "no run MCP server, so no ensemble line");
});
