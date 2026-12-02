import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, mock } from "node:test";
import { batches, githubToken } from "./add.js";
import { runSkillsCommand } from "./command.js";

const COMMIT = "c".repeat(40);
const blob = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");
const FILES: Record<string, string> = {
  "skills/review/SKILL.md": "---\nname: review\ndescription: Review a change.\nlicense: MIT\n---\n\nRead the diff.\n",
  "skills/debug/SKILL.md": "---\nname: debug\ndescription: Find the cause.\nhooks:\n  PostToolUse: []\n---\n\nReproduce first.\n",
};
const TREE = Object.entries(FILES).map(([path, text]) => ({ path, type: "blob", sha: blob(text), size: Buffer.byteLength(text), mode: "100644" }));
TREE.push({ path: "skills", type: "tree", sha: "a".repeat(40), size: 0, mode: "040000" }, { path: "skills/review", type: "tree", sha: "b".repeat(40), size: 0, mode: "040000" }, { path: "skills/debug", type: "tree", sha: "d".repeat(40), size: 0, mode: "040000" });

const dirs: string[] = [];
after(async () => {
  mock.restoreAll();
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

test("ensemble skills add: reads the source here with this computer's GitHub token, adds the picks with the Ensemble key, then syncs", async () => {
  const dataHome = await mkdtemp(join(tmpdir(), "ensemble-skills-add-"));
  dirs.push(dataHome);
  const asked: Array<{ url: string; auth: string | null; body?: unknown }> = [];
  mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    asked.push({ url: url.toString(), auth, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (url.host === "api.github.com") {
      if (url.pathname === "/repos/acme/private") return Response.json({ default_branch: "main", license: { spdx_id: "MIT" }, private: true, stargazers_count: 1 });
      if (url.pathname.startsWith("/repos/acme/private/commits/")) return new Response(COMMIT);
      if (url.pathname.startsWith("/repos/acme/private/git/trees/")) return Response.json({ sha: COMMIT, tree: TREE, truncated: false });
    }
    if (url.host === "raw.githubusercontent.com") {
      const path = url.pathname.split("/").slice(4).join("/");
      return FILES[path] ? new Response(FILES[path]) : new Response("404", { status: 404 });
    }
    if (url.pathname === "/api/bridge/write/skills") {
      const items = (JSON.parse(String(init?.body)) as { items: Array<{ source: { path: string } }> }).items;
      return Response.json({ added: items.map((item, index) => ({ id: `s${index}`, name: item.source.path.split("/").pop() })), already: [], errors: [] });
    }
    if (url.pathname === "/api/bridge/skills/manifest") return Response.json({ etag: "x", spaces: [] }, { headers: { etag: '"x"' } });
    return new Response("Not Found", { status: 404 });
  });
  const lines: string[] = [];
  const questions: string[] = [];
  await runSkillsCommand(["add", "acme/private"], {
    dataHome,
    apiBase: "https://api.ensemble.test",
    token: "ens_key",
    githubToken: "ghp_local",
    ask: async (question) => {
      questions.push(question);
      return question.startsWith("Add which") ? "2" : "y";
    },
    print: (line) => lines.push(line),
  });
  assert.ok(lines.some((line) => /acme\/private · ccccccc: 2 skills/.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => /Look at: runs commands or installs packages/.test(line)), "the hooks key is flagged");
  assert.deepEqual(questions.map((question) => question.split(" ")[0]), ["Add", "Add"]);
  const github = asked.filter((row) => /github(?:usercontent)?\.com$/.test(new URL(row.url).host));
  assert.ok(github.length > 0 && github.every((row) => row.auth === "Bearer ghp_local"), "GitHub gets the computer's token");
  const ensemble = asked.filter((row) => new URL(row.url).host === "api.ensemble.test");
  assert.ok(ensemble.every((row) => row.auth === "Bearer ens_key"), "Ensemble gets only its own key");
  assert.ok(!JSON.stringify(ensemble).includes("ghp_local"), "the GitHub token never goes to Ensemble");
  const added = ensemble.find((row) => row.url.endsWith("/api/bridge/write/skills"))!.body as { items: Array<{ source: { repo: string; path: string; commit: string } }> };
  assert.deepEqual(added.items.map((item) => [item.source.repo, item.source.path, item.source.commit]), [["acme/private", "skills/review", COMMIT]]);
  assert.ok(lines.some((line) => line === "Added review, turned on."), lines.join("\n"));
  assert.ok(ensemble.some((row) => row.url.endsWith("/api/bridge/skills/manifest")), "then the copy is synced");
});

test("ensemble skills add without a terminal, or with --json, adds nothing unless --yes is given", async () => {
  const options = { dataHome: tmpdir(), apiBase: "https://api.ensemble.test", githubToken: null, ask: null, print: () => undefined };
  const before = (globalThis.fetch as unknown as { mock: { callCount(): number } }).mock.callCount();
  await assert.rejects(runSkillsCommand(["add", "acme/private"], { ...options, token: null }), /ensemble login/);
  await assert.rejects(runSkillsCommand(["add", "acme/private"], { ...options, token: "ens_key", skills: ["review"] }), /no terminal to ask on\. Add --yes/);
  await assert.rejects(runSkillsCommand(["add", "acme/private"], { ...options, token: "ens_key", all: true, json: true, ask: async () => "y" }), /with --json nothing is asked, so add --yes/);
  assert.equal((globalThis.fetch as unknown as { mock: { callCount(): number } }).mock.callCount(), before, "refused before anything is read or sent");
  await assert.rejects(runSkillsCommand(["add", "acme/private"], { ...options, token: "ens_key", yes: true }), /--skill.*--all/);
  await assert.rejects(runSkillsCommand(["add"], { ...options, token: "ens_key" }), /Usage: ensemble skills/);
  const lines: string[] = [];
  const dataHome = await mkdtemp(join(tmpdir(), "ensemble-skills-yes-"));
  dirs.push(dataHome);
  await runSkillsCommand(["add", "acme/private"], { ...options, dataHome, token: "ens_key", yes: true, json: true, skills: ["review"], print: (line) => lines.push(line) });
  assert.deepEqual(JSON.parse(lines.join("\n")).added.map((row: { name: string }) => row.name), ["review"]);
});

test("this computer's GitHub token: GITHUB_TOKEN, then GH_TOKEN, then the GitHub CLI's for github.com", async () => {
  assert.equal(await githubToken({ GITHUB_TOKEN: " ghp_a " }), "ghp_a");
  assert.equal(await githubToken({ GH_TOKEN: "ghp_b" }), "ghp_b");
  const asked: string[][] = [];
  assert.equal(await githubToken({ GH_HOST: "github.example.com" }, async (args) => (asked.push(args), "ghp_c\n")), "ghp_c");
  assert.deepEqual(asked, [["auth", "token", "-h", "github.com"]], "never the GH_HOST host's token");
  assert.equal(await githubToken({}, async () => Promise.reject(new Error("gh: not logged in"))), null);
});

test("--space takes a space's name or id among the key's spaces", async () => {
  const spaces = [
    { id: "sp-home", name: "Home", usable: true },
    { id: "sp-work", name: "Work notes", usable: true },
    { id: "sp-shared", name: "Shared lab", usable: false, refusal: "Shared with you: keys act only in your own spaces, so work there in Ensemble." },
  ];
  const sent: Array<string | null> = [];
  mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/bridge/spaces") return Response.json({ crossSpace: true, spaces, note: "" });
    if (url.host === "api.github.com" && url.pathname === "/repos/acme/private") return Response.json({ default_branch: "main", license: null, private: false });
    if (url.host === "api.github.com" && url.pathname.startsWith("/repos/acme/private/commits/")) return new Response(COMMIT);
    if (url.host === "api.github.com") return Response.json({ sha: COMMIT, tree: TREE, truncated: false });
    if (url.host === "raw.githubusercontent.com") return new Response(FILES[url.pathname.split("/").slice(4).join("/")] ?? "", { status: FILES[url.pathname.split("/").slice(4).join("/")] ? 200 : 404 });
    if (url.pathname === "/api/bridge/write/skills") {
      sent.push(new Headers(init?.headers).get("x-ensemble-space"));
      return Response.json({ added: [{ id: "s1", name: "review" }], already: [], errors: [] });
    }
    return Response.json({ etag: "x", spaces: [] });
  });
  const base = { dataHome: await mkdtemp(join(tmpdir(), "ensemble-skills-space-")), apiBase: "https://api.ensemble.test", token: "ens_key", githubToken: null, ask: null, yes: true, skills: ["review"], print: () => undefined };
  dirs.push(base.dataHome);
  await runSkillsCommand(["add", "acme/private"], { ...base, space: "work notes" });
  await runSkillsCommand(["add", "acme/private"], { ...base, space: "sp-home" });
  assert.deepEqual(sent, ["sp-work", "sp-home"]);
  await assert.rejects(runSkillsCommand(["add", "acme/private"], { ...base, space: "Shared lab" }), /Shared with you/);
  await assert.rejects(runSkillsCommand(["add", "acme/private"], { ...base, space: "Nowhere" }), /This key has no space “Nowhere”\. Its spaces: Home, Work notes, Shared lab\./);
});

test("many skills go in requests of at most 50 and about 3.5 MiB, and Ensemble's answers keep each skill's place", async () => {
  const many: Record<string, string> = {};
  for (let index = 0; index < 120; index += 1) many[`skills/s${index}/SKILL.md`] = `---\nname: s${index}\ndescription: Skill ${index}.\n---\n\nDo it.\n`;
  const tree = Object.entries(many).map(([path, text]) => ({ path, type: "blob", sha: blob(text), size: Buffer.byteLength(text), mode: "100644" }));
  const sizes: number[] = [];
  mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === "api.github.com" && url.pathname === "/repos/acme/many") return Response.json({ default_branch: "main", license: null, private: false });
    if (url.host === "api.github.com" && url.pathname.startsWith("/repos/acme/many/commits/")) return new Response(COMMIT);
    if (url.host === "api.github.com") return Response.json({ sha: COMMIT, tree, truncated: false });
    if (url.host === "raw.githubusercontent.com") return new Response(many[url.pathname.split("/").slice(4).join("/")]!);
    if (url.pathname === "/api/bridge/write/skills") {
      const items = (JSON.parse(String(init?.body)) as { items: Array<{ source: { path: string } }> }).items;
      sizes.push(items.length);
      // The second request's third item is refused, by its place in that request.
      const errors = sizes.length === 2 ? [{ index: 2, error: "Refused." }] : [];
      return Response.json({ added: items.filter((_, index) => !(sizes.length === 2 && index === 2)).map((item) => ({ id: item.source.path, name: item.source.path.split("/").pop() })), already: [], errors });
    }
    return Response.json({ etag: "x", spaces: [] });
  });
  const dataHome = await mkdtemp(join(tmpdir(), "ensemble-skills-many-"));
  dirs.push(dataHome);
  const lines: string[] = [];
  await runSkillsCommand(["add", "acme/many"], { dataHome, apiBase: "https://api.ensemble.test", token: "ens_key", githubToken: null, ask: null, yes: true, all: true, json: true, print: (line) => lines.push(line) });
  assert.deepEqual(sizes, [50, 50, 20]);
  const result = JSON.parse(lines.join("\n")) as { added: unknown[]; errors: Array<{ index: number }> };
  assert.equal(result.added.length, 119);
  assert.deepEqual(result.errors.map((row) => row.index), [52], "the second request's third skill");
  const mib = 1024 * 1024;
  assert.deepEqual(batches(Array.from({ length: 10 }, () => mib), (size) => size).map((batch) => batch.length), [3, 3, 3, 1], "about 3.5 MiB a request");
  assert.deepEqual(batches([5 * mib], (size) => size).map((batch) => batch.length), [1], "one large item still goes");
});
