import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const DIGEST = "## When to use\n\nThe weekly digest for the team.\n";

/** Ensemble's bridge for one key; with `skills`, its skills manifest (find-skill on or off) and bodies. */
function startMockHub(skills?: { findSkills: boolean }): Promise<{ url: string; asked: string[]; close: () => Promise<void> }> {
  const asked: string[] = [];
  const spaces = [{ spaceId: "space-1", name: "Fieldnote", findSkills: skills?.findSkills ?? true, default: true, skills: [{ id: "s2", slug: "weekly-digest", name: "Weekly digest", description: "The Friday summary of what shipped.", kind: "learned", enabled: true, version: 1, sha256: sha256(DIGEST), size: DIGEST.length }] }];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.headers.authorization !== "Bearer ens_test") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Sign in to Ensemble first." }));
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Read only." }));
      return;
    }
    asked.push(url.pathname);
    if (skills && url.pathname === "/api/bridge/whoami") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ canWrite: false, canUseApps: false, apps: [], spaceId: "space-1", findSkills: skills.findSkills }));
      return;
    }
    if (skills && url.pathname === "/api/bridge/skills/manifest") {
      res.writeHead(200, { "content-type": "application/json", etag: `"${sha256(JSON.stringify(spaces))}"` });
      res.end(JSON.stringify({ etag: sha256(JSON.stringify(spaces)), spaces }));
      return;
    }
    if (skills && url.pathname === "/api/bridge/skills/s2/body") {
      res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
      res.end(DIGEST);
      return;
    }
    if (url.pathname === "/api/bridge/today") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ date: "2026-10-06", focus: [{ title: "Ship CLI" }] }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        asked,
        close: () => new Promise((done, fail) => server.close((error) => (error ? fail(error) : done()))),
      });
    });
  });
}

const homes: string[] = [];
after(() => {
  for (const dir of homes) rmSync(dir, { recursive: true, force: true });
});
function dataHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "ensemble-mcp-data-"));
  homes.push(dir);
  return dir;
}

test("built CLI serves MCP tools over stdio", async () => {
  const dist = fileURLToPath(new URL("../dist/ensemble.mjs", import.meta.url));
  assert.ok(existsSync(dist), "dist/ensemble.mjs is missing; the test script builds it first");
  const mock = await startMockHub();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [dist, "mcp", "--api", mock.url],
    env: { ...getDefaultEnvironment(), ENSEMBLE_TOKEN: "ens_test", ENSEMBLE_DATA_HOME: dataHome() },
    stderr: "pipe",
  });
  const client = new Client({ name: "ensemble-cli-test", version: "0.0.0" });
  await client.connect(transport);
  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === "ensemble_today"));
  await client.close();
  await mock.close();
});

test("ensemble mcp finds and loads the owner's skills from this computer's copy, and leaves them out when the owner says no", async () => {
  const dist = fileURLToPath(new URL("../dist/ensemble.mjs", import.meta.url));
  for (const findSkills of [true, false]) {
    const mock = await startMockHub({ findSkills });
    const home = dataHome();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [dist, "mcp", "--api", mock.url],
      env: { ...getDefaultEnvironment(), ENSEMBLE_TOKEN: "ens_test", ENSEMBLE_DATA_HOME: home },
      stderr: "pipe",
    });
    const client = new Client({ name: "ensemble-cli-skills-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      assert.equal(names.includes("ensemble_find_skill"), findSkills);
      assert.equal(names.includes("ensemble_load_skill"), findSkills);
      if (!findSkills) continue;
      assert.match(client.getInstructions() ?? "", /call ensemble_find_skill/);
      const found = await client.callTool({ name: "ensemble_find_skill", arguments: { task: "write the weekly digest" } });
      assert.notEqual(found.isError, true, JSON.stringify(found.content));
      const answer = found.structuredContent as { matches: Array<{ id: string }>; loadedAutomatically: string[]; skills: Array<{ folder: string; content: string }> };
      assert.equal(answer.matches[0]!.id, "s2");
      assert.deepEqual(answer.loadedAutomatically, ["s2"]);
      assert.equal(answer.skills[0]!.folder, join(home, "skills", "space-1", "learned", "weekly-digest"));
      assert.ok(existsSync(join(answer.skills[0]!.folder, "SKILL.md")));
      const before = mock.asked.length;
      const loaded = await client.callTool({ name: "ensemble_load_skill", arguments: { id: "s2" } });
      assert.match(JSON.stringify(loaded.structuredContent), /The weekly digest for the team/);
      assert.equal(mock.asked.length, before, "a load reads this computer's copy, not Ensemble");
    } finally {
      await client.close();
      await mock.close();
    }
  }
});
