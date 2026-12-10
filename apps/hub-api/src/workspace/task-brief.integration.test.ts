/**
 * A task run's brief and its skills (docs/04 §2.3, docs/06): a session Ensemble Node started keeps its task's skills
 * pasted as it always had them; any other run is pointed to them in the Skills block, with the line that the task and
 * the person's own words come before a library skill, and may read only those skills' folders; Ensemble's own agent
 * has no find line.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { createHttpHarness } from "../test/http.js";

const state = mkdtempSync(join(tmpdir(), "ensemble-task-brief-"));
process.env.ENSEMBLE_REMOTE_STATE_DIR = state;
const h = await createHttpHarness();
after(async () => {
  await h.close();
  rmSync(state, { recursive: true, force: true });
});
const db = h.prisma;
const { brief } = await import("./agent.js");
const { SKILLS_COME_AFTER } = await import("./turn-packet.js");

async function setup() {
  const user = await h.asUser();
  const notes = await db.skill.create({ data: { userId: user.id, slug: "release-notes", name: "Release notes", description: "Use when writing release notes.", body: "Group the changes by area." } });
  const review = await db.skill.create({ data: { userId: user.id, slug: "review", name: "Review checklist", description: "Use when reviewing.", body: "---\nname: review\n---\n\nRead the diff line by line.", provenance: "library" } });
  const task = await db.task.create({ data: { userId: user.id, title: "Write the release notes", description: "For 0.9.20.", owner: "agent", status: "todo", createdBy: "me", skillIds: [notes.id, review.id] } });
  const ctx = (context: Record<string, unknown>, provider = "copilot-cli") =>
    ({ prisma: db, userId: user.id, taskId: task.id, taskTitle: task.title, root: join(state, "run"), job: { id: `job-${provider}`, context, provider, instructions: "", continueFromJobId: null } }) as never;
  const app = { prisma: db, log: { warn: () => undefined } } as never;
  return { app, ctx };
}

test("a session Node started keeps its task's skills pasted, exactly as before the Skills block", async () => {
  const { app, ctx } = await setup();
  const made = await brief(app, ctx({ node: { nodeId: "n1" } }), { timezone: "UTC" } as never);
  assert.match(made.text, /## Skills picked for this task \(follow them where they apply\)\n### (Release notes|Review checklist)\n/);
  assert.match(made.text, /### Review checklist\nRead the diff line by line\./, "a library skill's instructions without its front matter");
  assert.doesNotMatch(made.text, /Skills for this work|ensemble_find_skill/);
  assert.deepEqual(made.reads, []);
  assert.deepEqual(made.skills.map((skill) => skill.source).sort(), ["library", "owner"]);
});

test("any other run is pointed to its task's skills, told that the task comes before a library skill, and may read only them", async () => {
  const { app, ctx } = await setup();
  const engine = await brief(app, ctx({}), { timezone: "UTC" } as never);
  const block = /Skills for this work \(read the file before you start that kind of work\):\n((?:- .+\n)+)(.+)\n(.+)/.exec(engine.text);
  assert.ok(block, engine.text);
  assert.match(block[1]!, /- Release notes: Use when writing release notes\. → \/.+\/SKILL\.md\n- Review checklist: /);
  assert.deepEqual([block[2], block[3]], ["Find more with ensemble_find_skill.", SKILLS_COME_AFTER]);
  assert.doesNotMatch(engine.text, /Skills picked for this task|Read the diff line by line/, "pointed to, never pasted");
  for (const path of [...block[1]!.matchAll(/→ (.+)\n/g)].map((match) => match[1]!)) assert.ok(engine.reads.includes(dirname(path)), path);
  // An engine's run asks for its brief twice: the block is made once (no second sync wait or fetch).
  const same = ctx({});
  const first = await brief(app, same, { timezone: "UTC" } as never);
  assert.equal((await brief(app, same, { timezone: "UTC" } as never)).reads, first.reads);
  // Ensemble's own agent has no run MCP server: no find line, no ensemble line.
  const own = await brief(app, ctx({}, "openai"), { timezone: "UTC" } as never);
  assert.doesNotMatch(own.text, /ensemble_find_skill|- ensemble:/);
  assert.ok(own.text.includes(SKILLS_COME_AFTER));
});
