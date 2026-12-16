/**
 * A computer's local MCP servers (docs/25 §12): registered here, started over stdio, reported to the web without
 * their command or environment, and called only for a tool this computer listed, for a call the web marked as
 * its owner's own. Runs a real stdio server (test-fixtures/echo-mcp.mjs).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { localMcpServersOf } from "@ensemble/shared-types";

const dir = mkdtempSync(join(tmpdir(), "ensemble-local-tools-"));
process.env.ENSEMBLE_REMOTE_STATE_DIR = dir;
const fixture = fileURLToPath(new URL("./test-fixtures/echo-mcp.mjs", import.meta.url));

const { putLocalServer, loadLocalServers, findLocalServer, removeLocalServer, serverIdFor, LocalServerError } = await import("./store.js");
const { refreshLocalServer, callLocalTool, closeAllLocalServers, localFailure } = await import("./mcp.js");
const { localToolCapabilities } = await import("./capabilities.js");
const { localMcpAnswer, answerLocalMcpRequest } = await import("./answer.js");

const base = { addedAt: new Date().toISOString(), status: "error" as const, error: "Not started yet.", tools: [] };

before(() => {
  putLocalServer({ ...base, id: "echo", name: "Echo", command: process.execPath, args: [fixture], env: { GREETING: "hello from the computer" } });
});

after(async () => {
  await closeAllLocalServers();
  rmSync(dir, { recursive: true, force: true });
});

test("a server is started over stdio and its tools listed, read or write as it says", async () => {
  const checked = await refreshLocalServer(findLocalServer("echo")!);
  assert.equal(checked.status, "ready", checked.error);
  assert.deepEqual(checked.tools.map((tool) => [tool.name, tool.readOnly]).sort(), [["echo", true], ["greeting", true], ["note", false]]);
  assert.equal(findLocalServer("echo")?.status, "ready", "the list is saved");
  const mode = statSync(join(dir, "local-tools.json")).mode & 0o777;
  if (process.platform !== "win32") assert.equal(mode, 0o600, "only its owner reads the file that holds the command and environment");
});

test("the web is told each server's name and tools, never its command, folder or environment", () => {
  const caps = localToolCapabilities();
  const text = JSON.stringify(caps);
  assert.equal(caps.localMcp, 1);
  assert.ok(!text.includes(fixture), "no command or arguments");
  assert.ok(!text.includes("hello from the computer") && !text.includes("GREETING"), "no environment");
  const [server] = localMcpServersOf(caps);
  assert.equal(server?.id, "echo");
  assert.equal(server?.tools.length, 3);
});

test("a call the web relays runs the tool here, with the server's own environment", async () => {
  const answer = await localMcpAnswer({ id: "r1", server: "echo", tool: "echo", input: { text: "hi" }, caller: { kind: "chat", conversationId: "c1" }, owner: true });
  assert.equal(answer.status, 200);
  assert.equal((answer.body as { text: string }).text, "echo: hi");
  const env = await callLocalTool(findLocalServer("echo")!, "greeting", {});
  assert.equal(env.text, "hello from the computer");
});

test("this computer's own list is the allowlist: an unknown server or tool, or a server that is not working, is refused", async () => {
  const caller = { kind: "run" as const, jobId: "job-1" };
  assert.equal((await localMcpAnswer({ id: "r2", server: "nope", tool: "echo", input: {}, caller, owner: true })).status, 404);
  assert.equal((await localMcpAnswer({ id: "r3", server: "echo", tool: "rm_rf", input: {}, caller, owner: true })).status, 404);
  putLocalServer({ ...base, id: "broken", name: "Broken", command: join(dir, "no-such-command"), args: [] });
  const broken = await refreshLocalServer(findLocalServer("broken")!);
  assert.equal(broken.status, "error");
  assert.match(broken.error ?? "", /not found|did not start|ENOENT|no-such-command/i);
  assert.equal((await localMcpAnswer({ id: "r4", server: "broken", tool: "echo", input: {}, caller, owner: true })).status, 409);
  removeLocalServer("broken");
});

test("a request the web did not mark as the owner's own is refused, and one that does not read is answered as such", async () => {
  const answers: Array<{ id: string; status: number }> = [];
  const client = { answerCode: async (id: string, answer: { status: number }) => void answers.push({ id, status: answer.status }) };
  await answerLocalMcpRequest(client, { id: "x1", server: "echo", tool: "echo", input: { text: "hi" }, caller: { kind: "chat" } });
  await answerLocalMcpRequest(client, { id: "x2", server: "echo", tool: "echo", owner: true, caller: { kind: "someone" } });
  await answerLocalMcpRequest(client, { server: "echo" });
  assert.deepEqual(answers, [
    { id: "x1", status: 403 },
    { id: "x2", status: 400 },
  ]);
});

test("ids, limits and failures read plainly", () => {
  assert.equal(serverIdFor("My Files!"), "my-files");
  assert.match(localFailure(Object.assign(new Error("spawn x ENOENT"), { code: "ENOENT" })), /not found|ENOENT/i);
  const saved = loadLocalServers().length;
  assert.throws(() => {
    for (let index = 0; index < 25; index += 1) putLocalServer({ ...base, id: `extra-${index}`, name: `Extra ${index}`, command: "true", args: [] });
  }, LocalServerError);
  for (let index = 0; index < 25; index += 1) removeLocalServer(`extra-${index}`);
  assert.equal(loadLocalServers().length, saved);
  assert.ok(readFileSync(join(dir, "local-tools.json"), "utf8").includes('"version": 1') || readFileSync(join(dir, "local-tools.json"), "utf8").includes('"version":1'));
});
