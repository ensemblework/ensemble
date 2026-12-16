/**
 * Talking to this computer's local MCP servers (store.ts) over stdio. A server is started when first needed,
 * kept for a few minutes while it is used, and closed when idle, when it is removed or changed, and when the
 * runtime stops. Its tools are listed when it is added or refreshed (`refreshLocalServer`), and the list is what
 * the web is told and what a call is checked against.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ENSEMBLE_VERSION, LOCAL_SCHEMA_CHARS, LOCAL_TOOLS_PER_SERVER, type LocalMcpTool } from "@ensemble/shared-types";
import { listAllTools, normalizeToolResult, plainMessage, type McpToolOutput } from "../connectors/mcp/manager.js";
import { redactText } from "../lib/redact.js";
import { loadLocalServers, saveLocalServers, type LocalServerRecord } from "./store.js";

/** Starting a server and listing its tools. */
export const LOCAL_START_MS = 20_000;
/** One call. */
export const LOCAL_CALL_MS = 60_000;
/** A server nobody called for this long is closed. */
export const LOCAL_IDLE_MS = 5 * 60_000;

type Open = { client: Client; key: string; timer: NodeJS.Timeout | null; busy: number };
const open = new Map<string, Open>();

/** What makes a running server stale: its command, arguments, folder and environment. */
const keyOf = (server: LocalServerRecord) => JSON.stringify([server.command, server.args, server.cwd ?? null, server.env ?? null]);

/** Tests start a server another way (an in-memory pair). */
let connectForTests: ((server: LocalServerRecord) => Promise<Client>) | null = null;
export function setLocalConnectForTests(fn: typeof connectForTests): void {
  connectForTests = fn;
}

async function connect(server: LocalServerRecord): Promise<Client> {
  if (connectForTests) return connectForTests(server);
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    ...(server.cwd ? { cwd: server.cwd } : {}),
    // The SDK's safe default (PATH, HOME and the like), then what the owner gave it: never the runtime's own secrets.
    env: { ...getDefaultEnvironment(), ...(server.env ?? {}) },
    // What it writes to stderr is its own log: not ours to keep.
    stderr: "ignore",
  });
  const client = new Client({ name: "ensemble-computer", version: ENSEMBLE_VERSION });
  await client.connect(transport, { timeout: LOCAL_START_MS });
  return client;
}

function idle(id: string, row: Open): void {
  if (row.timer) clearTimeout(row.timer);
  row.timer = setTimeout(() => void closeLocalServer(id), LOCAL_IDLE_MS);
  row.timer.unref?.();
}

/** Runs `work` with the server's client, starting it when it is not running (or was changed since). */
export async function withLocalServer<T>(server: LocalServerRecord, work: (client: Client) => Promise<T>): Promise<T> {
  let row = open.get(server.id);
  if (row && row.key !== keyOf(server)) {
    await closeLocalServer(server.id);
    row = undefined;
  }
  if (!row) {
    const client = await connect(server);
    row = { client, key: keyOf(server), timer: null, busy: 0 };
    open.set(server.id, row);
    // A server that exits closes its client: the next call starts it again.
    const mine = row;
    client.onclose = () => {
      if (open.get(server.id) === mine) open.delete(server.id);
    };
  }
  row.busy += 1;
  try {
    return await work(row.client);
  } finally {
    row.busy -= 1;
    if (open.get(server.id) === row) idle(server.id, row);
  }
}

export async function closeLocalServer(id: string): Promise<void> {
  const row = open.get(id);
  if (!row) return;
  open.delete(id);
  if (row.timer) clearTimeout(row.timer);
  await row.client.close().catch(() => undefined);
}

export async function closeAllLocalServers(): Promise<void> {
  await Promise.all([...open.keys()].map((id) => closeLocalServer(id)));
}

/** The tools a server listed, as the web is told them: capped, each schema within LOCAL_SCHEMA_CHARS. */
export function reportedTools(specs: Awaited<ReturnType<typeof listAllTools>>): { tools: LocalMcpTool[]; more: number } {
  const tools = specs.slice(0, LOCAL_TOOLS_PER_SERVER).map((spec): LocalMcpTool => {
    const long = JSON.stringify(spec.inputSchema ?? {}).length > LOCAL_SCHEMA_CHARS;
    return {
      name: spec.name,
      ...(spec.title ? { title: spec.title } : spec.annotations?.title ? { title: spec.annotations.title } : {}),
      ...(spec.description ? { description: spec.description.slice(0, 1_000) } : {}),
      inputSchema: long ? { type: "object" } : (spec.inputSchema ?? { type: "object" }),
      readOnly: spec.annotations?.readOnlyHint === true,
      ...(spec.annotations?.destructiveHint === true ? { destructive: true } : {}),
      ...(long ? { schemaCut: true } : {}),
    };
  });
  return { tools, more: Math.max(0, specs.length - tools.length) };
}

/** A failure in a line the owner can act on, without anything the server printed that looks like a secret. */
export function localFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return "Its command was not found on this computer.";
  if (code === "EACCES") return "Its command could not be run (permission denied).";
  return redactText(plainMessage(error, 280)) || "It did not start.";
}

/** Starts the server (again), lists its tools and saves what it found: ready with its tools, or why not. */
export async function refreshLocalServer(server: LocalServerRecord): Promise<LocalServerRecord> {
  await closeLocalServer(server.id);
  let next: LocalServerRecord;
  try {
    const specs = await withLocalServer(server, (client) => listAllTools(client));
    const { tools, more } = reportedTools(specs);
    const { error: _error, more: _more, ...rest } = server;
    next = { ...rest, status: "ready", tools, ...(more ? { more } : {}), checkedAt: new Date().toISOString() };
  } catch (error) {
    await closeLocalServer(server.id);
    next = { ...server, status: "error", error: localFailure(error), checkedAt: new Date().toISOString() };
  }
  saveLocalServers(loadLocalServers().map((row) => (row.id === next.id ? next : row)));
  return next;
}

/** Calls one of the server's tools. */
export async function callLocalTool(server: LocalServerRecord, tool: string, args: Record<string, unknown>): Promise<McpToolOutput> {
  const result = await withLocalServer(server, (client) => client.callTool({ name: tool, arguments: args }, undefined, { timeout: LOCAL_CALL_MS }));
  return normalizeToolResult(result);
}
