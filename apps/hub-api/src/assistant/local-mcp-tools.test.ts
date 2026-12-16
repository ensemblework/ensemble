/**
 * The web's side of local MCP servers on a paired computer (local-mcp-tools.ts, docs/CONTEXT_BRIDGE.md §5.5):
 * offered to the owner's own chats (any of their online computers) and to a run on that computer, never to a
 * caller without `localDevices` (an outside app, a key) or in a space shared with them; switched off by the same
 * keys as any app; relayed to the computer only while it is online and still paired.
 */
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import "../runtime/test-env.js";
import { DEFAULT_SETTINGS, type LocalMcpServer } from "@ensemble/shared-types";
import { appToolsFor, resolveTool } from "./apps.js";
import { loadConnections } from "./connections.js";
import { buildLocalTools, localToolName, localToolsFor, resolveLocalTool, setLocalAskForTests, type LocalDevice } from "./local-mcp-tools.js";
import { toolCatalog } from "./tool-catalog.js";
import { toolAddress } from "./tool-policy.js";
import { runInScope } from "../sharing/context.js";
import { ToolBlockedError, type ToolContext } from "./types.js";

const FILES: LocalMcpServer = {
  id: "files",
  name: "Files",
  status: "ready",
  tools: [
    { name: "read_file", description: "Reads a file.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, readOnly: true },
    { name: "write_file", description: "Writes a file.", inputSchema: { type: "object", properties: { path: { type: "string" } } }, readOnly: false },
  ],
};
const BROKEN: LocalMcpServer = { id: "db", name: "Database", status: "error", error: "Its command was not found on this computer.", tools: [] };

const now = () => new Date();
const longAgo = () => new Date(Date.now() - 24 * 60 * 60_000);
const caps = (servers: LocalMcpServer[]) => ({ localMcp: 1, localMcpServers: servers });

type Row = LocalDevice & { revokedAt: Date | null; createdAt: Date };
let devices: Row[] = [];

function resetDevices() {
  devices = [
    { id: "dev-mac", name: "Office Mac", userId: "user-mira", lastSeenAt: now(), capabilities: caps([FILES, BROKEN]), revokedAt: null, createdAt: new Date(1) },
    { id: "dev-old", name: "Old laptop", userId: "user-mira", lastSeenAt: longAgo(), capabilities: caps([FILES]), revokedAt: null, createdAt: new Date(2) },
    { id: "dev-other", name: "Sam's PC", userId: "user-sam", lastSeenAt: now(), capabilities: caps([FILES]), revokedAt: null, createdAt: new Date(3) },
  ];
}
resetDevices();

const prisma = {
  device: {
    findMany: async ({ where }: { where: { userId: { in: string[] }; revokedAt: null; id?: { in: string[] } } }) =>
      devices.filter((row) => where.userId.in.includes(row.userId) && row.revokedAt === null && (!where.id || where.id.in.includes(row.id))),
  },
  authToken: { findMany: async () => [], findUnique: async () => null },
  mcpConnection: { findMany: async () => [] },
};

function ctx(extra: Partial<ToolContext> = {}): ToolContext {
  return { app: { log: { error() {}, warn() {} } } as never, prisma: prisma as never, userId: "user-mira", actor: "agent", settings: DEFAULT_SETTINGS, conversationId: "chat-1", ...extra };
}

afterEach(() => {
  setLocalAskForTests(null);
  resetDevices();
});

const names = (tools: readonly { name: string }[]) => tools.map((tool) => tool.name).sort();
const READ = localToolName("dev-mac", "files", "read_file");
const WRITE = localToolName("dev-mac", "files", "write_file");

test("the owner's chat gets the tools of their own online computers' ready servers, a read and a write", async () => {
  const tools = await localToolsFor(ctx({ localDevices: "own" }));
  assert.deepEqual(names(tools), [READ, WRITE].sort(), "not the offline laptop's, not another account's, not the server that does not start");
  const read = tools.find((tool) => tool.name === READ)!;
  assert.equal(read.isWrite, false);
  assert.equal(tools.find((tool) => tool.name === WRITE)!.isWrite, true, "a change is held for Apply like any app write");
  assert.match(read.description, /^Files on Office Mac: read_file\./);
  assert.deepEqual(toolAddress(read), { app: "localmcp:dev-mac:files", tool: "read_file" });
  assert.ok(READ.startsWith("local_files_") && READ.length <= 64);
});

test("a caller without localDevices (an outside app, a key) and a guest in the space get none", async () => {
  assert.deepEqual(await localToolsFor(ctx()), []);
  const guest = runInScope({ spaceId: "user-mira", accountId: "user-sam", access: { kind: "member", role: "editor", ownerId: "user-mira" } }, () => localToolsFor(ctx({ localDevices: "own" })));
  assert.deepEqual(await guest, []);
});

test("a run reaches its own computer's local tools and no other's", async () => {
  const onMac = await localToolsFor(ctx({ localDevices: ["dev-mac"], appCatalog: true }));
  assert.deepEqual(names(onMac), [READ, WRITE].sort());
  const onOther = await localToolsFor(ctx({ localDevices: ["dev-other"], appCatalog: true }));
  assert.deepEqual(onOther, [], "another account's computer, even when named");
});

test("switches work as for any server: the whole server, or one tool", async () => {
  assert.deepEqual(await localToolsFor(ctx({ localDevices: "own", toolsOff: ["localmcp:dev-mac:files"] })), []);
  assert.deepEqual(names(await localToolsFor(ctx({ localDevices: "own", toolsOff: ["localmcp:dev-mac:files/write_file"] }))), [READ]);
  assert.equal(await resolveTool({ prisma: prisma as never, userId: "user-mira", localDevices: "own", toolsOff: ["localmcp:dev-mac:files/write_file"] }, WRITE), undefined);
  assert.equal((await resolveTool({ prisma: prisma as never, userId: "user-mira", localDevices: "own" }, WRITE))?.name, WRITE, "Apply finds it by name");
  assert.equal(await resolveTool({ prisma: prisma as never, userId: "user-mira" }, WRITE), undefined, "not for a caller without local devices");
  const offered = names(await appToolsFor(ctx({ localDevices: "own" })));
  assert.ok(offered.includes(READ) && offered.includes(WRITE), "offered with the turn's other app tools");
});

test("a call is relayed to that computer for its owner, and its answer comes back as the tool's result", async () => {
  const asked: Array<{ device: string; data: Record<string, unknown> }> = [];
  setLocalAskForTests(async (_ctx, device, data) => {
    asked.push({ device: device.id, data });
    return { status: 200, body: { text: "hello", isError: false, truncated: false } };
  });
  const tool = (await resolveLocalTool(ctx({ localDevices: "own" }), READ))!;
  const result = await tool.run(ctx({ localDevices: "own" }), { path: "notes.md" });
  assert.equal((result as { data?: { text?: string } }).data?.text, "hello");
  assert.deepEqual(asked, [{ device: "dev-mac", data: { server: "files", tool: "read_file", input: { path: "notes.md" }, caller: { kind: "chat", conversationId: "chat-1" }, owner: true } }]);

  const runCtx = ctx({ localDevices: ["dev-mac"], localCaller: { kind: "run", jobId: "job-7" } });
  await (await resolveLocalTool(runCtx, READ))!.run(runCtx, { path: "a" });
  assert.deepEqual(asked[1]?.data.caller, { kind: "run", jobId: "job-7" }, "a run's call carries its job");
});

test("the computer's refusal or the server's error is the tool's error", async () => {
  setLocalAskForTests(async () => ({ status: 404, body: { error: "Files on this computer has no tool called read_file." } }));
  const tool = (await resolveLocalTool(ctx({ localDevices: "own" }), READ))!;
  await assert.rejects(() => tool.run(ctx({ localDevices: "own" }), { path: "x" }), /no tool called read_file/);
  setLocalAskForTests(async () => ({ status: 200, body: { text: "permission denied", isError: true } }));
  await assert.rejects(() => tool.run(ctx({ localDevices: "own" }), { path: "x" }), /Files returned an error: permission denied/);
  setLocalAskForTests(async () => null);
  await assert.rejects(() => tool.run(ctx({ localDevices: "own" }), { path: "x" }), /did not answer in time/);
});

test("an offline computer says so, and a revoked one drops its tools at the next call", async () => {
  let asked = 0;
  setLocalAskForTests(async () => {
    asked += 1;
    return { status: 200, body: { text: "ok" } };
  });
  const offline = (await resolveLocalTool(ctx({ localDevices: "own" }), localToolName("dev-old", "files", "read_file")))!;
  assert.ok(offline, "Apply still finds an offline computer's tool, so the call can say why");
  await assert.rejects(() => offline.run(ctx({ localDevices: "own" }), { path: "x" }), (error: unknown) => error instanceof ToolBlockedError && /Old laptop is offline/.test(error.message));

  const tool = (await resolveLocalTool(ctx({ localDevices: "own" }), READ))!;
  devices.find((row) => row.id === "dev-mac")!.revokedAt = new Date();
  await assert.rejects(() => tool.run(ctx({ localDevices: "own" }), { path: "x" }), ToolBlockedError);
  assert.equal(asked, 0, "nothing reached a computer");
  assert.deepEqual(await localToolsFor(ctx({ localDevices: "own" })), [], "and its group is gone");
});

test("the Tools picker shows each local server with its computer, and why it cannot be used", async () => {
  const { apps } = await toolCatalog(ctx());
  const local = apps.filter((app) => app.source === "local");
  const files = local.find((app) => app.key === "localmcp:dev-mac:files")!;
  assert.equal(files.computer, "Office Mac");
  assert.equal(files.blocked, undefined);
  assert.deepEqual(files.tools.map((tool) => [tool.name, tool.write, tool.blocked ?? null]), [
    ["read_file", false, null],
    ["write_file", true, null],
  ]);
  assert.equal(local.find((app) => app.key === "localmcp:dev-mac:db")?.blocked, "Set up on Office Mac");
  assert.equal(local.find((app) => app.key === "localmcp:dev-old:files")?.blocked, "Old laptop is offline");
  assert.equal(local.some((app) => app.key.includes("dev-other")), false, "never another account's computer");
});

test("the turn's connected apps name each local server and its computer", async () => {
  const turn = ctx({ localDevices: "own" });
  const connections = await loadConnections(turn, await appToolsFor(turn));
  const row = connections.connected.find((app) => app.id === "localmcp:dev-mac:files");
  assert.equal(row?.name, "Files on Office Mac");
  assert.match(row?.uses.join(" ") ?? "", /run on Office Mac while it is online/);
});

test("names stay inside 64 characters and apart for two computers", () => {
  const long = localToolName("dev-a", "a-very-long-server-name-indeed", "a_really_long_tool_name_that_goes_on_and_on_and_on_and_on");
  assert.ok(long.length <= 64);
  assert.notEqual(localToolName("dev-a", "files", "read_file"), localToolName("dev-b", "files", "read_file"));
  assert.equal(buildLocalTools([{ id: "x", name: "X", userId: "u", lastSeenAt: new Date(), capabilities: { localMcpServers: [FILES] } }]).length, 0, "an older computer that does not say it answers local calls has none");
});
