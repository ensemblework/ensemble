import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, mock } from "node:test";
import { runSkillsCommand, syncLine } from "./command.js";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const DIGEST = "---\nname: weekly-digest\n---\n## When to use\n\nThe weekly digest.\n";
const spaces = [{ spaceId: "space-1", name: "Fieldnote", findSkills: false, default: true, skills: [{ id: "s2", slug: "weekly-digest", name: "Weekly digest", description: "The Friday summary.", kind: "learned", enabled: true, version: 1, sha256: sha256(DIGEST), size: DIGEST.length }] }];

const dirs: string[] = [];
after(async () => {
  mock.restoreAll();
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

test("ensemble skills: sync, list, where and get read and refresh this computer's copy", async () => {
  const dataHome = await mkdtemp(join(tmpdir(), "ensemble-skills-command-"));
  dirs.push(dataHome);
  const lines: string[] = [];
  const options = { dataHome, apiBase: "https://api.test", token: "ens_test", print: (line: string) => lines.push(line) };

  await runSkillsCommand(["list"], options);
  assert.match(lines.pop()!, /No skills on this computer yet\. Run `ensemble skills sync`/);
  await assert.rejects(runSkillsCommand(["sync"], { ...options, token: null }), /ensemble login/);

  const asked: string[] = [];
  mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(`${url.pathname} ${new Headers(init?.headers).get("authorization")}`);
    if (url.pathname === "/api/bridge/skills/manifest") return Response.json({ etag: "x", spaces }, { headers: { etag: '"x"' } });
    return new Response(DIGEST);
  });
  await runSkillsCommand(["sync"], options);
  assert.equal(lines.pop(), "1 skill on this computer, 1 copied.");
  assert.deepEqual(asked, ["/api/bridge/skills/manifest Bearer ens_test", "/api/bridge/skills/s2/body Bearer ens_test"]);

  await runSkillsCommand(["list"], options);
  assert.match(lines[0]!, /^Fieldnote \(default\): 1 skill, editors may not find them/);
  assert.match(lines[1]!, /^ {2}learned {2}Weekly digest {2}.*space-1\/learned\/weekly-digest$/);
  lines.length = 0;

  await runSkillsCommand(["where"], options);
  assert.equal(lines.pop(), join(dataHome, "skills"));
  await runSkillsCommand(["where", "weekly-digest"], options);
  assert.equal(lines.pop(), join(dataHome, "skills", "space-1", "learned", "weekly-digest"));
  await runSkillsCommand(["get", "Weekly digest"], options);
  assert.equal(lines.pop(), "## When to use\n\nThe weekly digest.", "the text, without front matter");
  await assert.rejects(runSkillsCommand(["get", "nope"], options), /No skill “nope” on this computer/);
  await assert.rejects(runSkillsCommand(["remove"], options), /Usage: ensemble skills/);

  // Another account's key on this computer syncs its own space into the shared copy: list leaves it out.
  mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/bridge/skills/manifest") return Response.json({ etag: "y", spaces: [{ ...spaces[0]!, spaceId: "ben-home", name: "Ben's team" }] }, { headers: { etag: '"y"' } });
    return new Response(DIGEST);
  });
  await runSkillsCommand(["sync"], { ...options, token: "ens_ben" });
  lines.length = 0;
  await runSkillsCommand(["list"], options);
  assert.ok(lines.some((line) => line.startsWith("Fieldnote")) && !lines.some((line) => line.includes("Ben's team")), lines.join("\n"));
  lines.length = 0;
  await runSkillsCommand(["list"], { ...options, json: true });
  assert.deepEqual(JSON.parse(lines.join("\n")).spaces.map((space: { spaceId: string }) => space.spaceId), ["space-1"]);
  lines.length = 0;
  await runSkillsCommand(["list"], { ...options, token: "ens_ben" });
  assert.ok(lines[0]!.startsWith("Ben's team") && !lines.some((line) => line.startsWith("Fieldnote")));
});

test("a sync's outcome reads as one line", () => {
  const base = { skills: 3, bodies: 0, removed: 0, files: { fetched: 0, failed: 0 } };
  assert.equal(syncLine({ ...base, status: "unchanged" }), "Up to date: 3 skills.");
  assert.equal(syncLine({ ...base, status: "updated", bodies: 2, removed: 1, files: { fetched: 4, failed: 1 } }), "3 skills on this computer, 2 copied, 1 removed, 4 files from GitHub, 1 not fetched (see ensemble skills list).");
  assert.match(syncLine({ ...base, status: "busy" }), /Another Ensemble on this computer/);
  assert.equal(syncLine({ ...base, status: "failed", error: "Sign in to Ensemble first." }), "Could not update the skills: Sign in to Ensemble first.");
});
