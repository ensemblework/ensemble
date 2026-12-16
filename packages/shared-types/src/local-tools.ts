import { z } from "zod";

/**
 * Tools that run on one paired computer (docs/CONTEXT_BRIDGE.md §5.5, docs/25 §12): local (stdio) MCP servers
 * registered on that computer (`ensemble mcp add`). The computer keeps each server's command and environment
 * in its own state and never sends them; the web learns only what is here, reported with the computer's
 * capabilities (`capabilities.localMcp`, `capabilities.localMcpServers`).
 */

/** `capabilities.localMcp`: this computer answers `localmcp.request`, one call of a local MCP server registered here. */
export const LOCAL_MCP_API = 1;

/** A local server's id on its computer: a short slug, chosen from its name when it is added. */
export const LOCAL_SERVER_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** How many local servers, and tools of each, a computer reports; past them, the rest stay on the computer. */
export const LOCAL_SERVERS_MAX = 20;
export const LOCAL_TOOLS_PER_SERVER = 60;
/** A tool's input schema longer than this (as JSON) is reported as a plain object, with the description saying so. */
export const LOCAL_SCHEMA_CHARS = 8_000;

const text = (max: number) => z.string().max(max);

/** One tool of a local server, as its computer reported it. */
export const LocalMcpTool = z.object({
  name: z.string().min(1).max(128),
  title: text(200).optional(),
  description: text(1_000).optional(),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: "object" }),
  /** The server says it only reads (`readOnlyHint`). Anything else is a change, held for Apply like any app write. */
  readOnly: z.boolean().default(false),
  /** The server says it may destroy data (`destructiveHint`). */
  destructive: z.boolean().optional(),
  /** Its schema was too long to report and stands as a plain object. */
  schemaCut: z.boolean().optional(),
});
export type LocalMcpTool = z.infer<typeof LocalMcpTool>;

/** One local server, as its computer reported it: never its command, folder or environment. */
export const LocalMcpServer = z.object({
  id: z.string().regex(LOCAL_SERVER_ID),
  name: z.string().min(1).max(60),
  /** `ready`: it started and listed its tools when last checked; `error`: it did not (see `error`), so set it up again on the computer. */
  status: z.enum(["ready", "error"]),
  error: text(300).optional(),
  tools: z.array(LocalMcpTool).max(LOCAL_TOOLS_PER_SERVER).default([]),
  /** More tools than a computer reports (`LOCAL_TOOLS_PER_SERVER`): how many were left out. */
  more: z.number().int().min(0).optional(),
  checkedAt: z.string().max(40).optional(),
});
export type LocalMcpServer = z.infer<typeof LocalMcpServer>;

/** The local servers a computer reported, read safely from its capabilities: an older computer, or a row that does not read, reports none. */
export function localMcpServersOf(capabilities: unknown): LocalMcpServer[] {
  if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) return [];
  const caps = capabilities as { localMcp?: unknown; localMcpServers?: unknown };
  if (typeof caps.localMcp !== "number" || caps.localMcp < LOCAL_MCP_API || !Array.isArray(caps.localMcpServers)) return [];
  const out: LocalMcpServer[] = [];
  const seen = new Set<string>();
  for (const item of caps.localMcpServers.slice(0, LOCAL_SERVERS_MAX)) {
    const parsed = LocalMcpServer.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    out.push(parsed.data);
  }
  return out;
}

/** A local server's key in a session's off list and the Tools picker: `localmcp:<computer id>:<server id>`. */
export function localMcpAppKey(deviceId: string, serverId: string): string {
  return `localmcp:${deviceId}:${serverId}`;
}

/** The computer and server a `localmcp:` key names, or null. */
export function parseLocalMcpAppKey(key: string): { deviceId: string; serverId: string } | null {
  const match = /^localmcp:([^:/]+):([^:/]+)$/.exec(key);
  return match ? { deviceId: match[1]!, serverId: match[2]! } : null;
}

/**
 * Who a local call is for, as the web relays it: a run on that computer (with its job), or an assistant turn of
 * the computer's owner (with its conversation). The computer refuses anything else.
 */
export const LocalToolCaller = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run"), jobId: text(100).min(1) }),
  z.object({ kind: z.literal("chat"), conversationId: text(100).optional() }),
]);
export type LocalToolCaller = z.infer<typeof LocalToolCaller>;

/** `localmcp.request` on a computer's event stream: one call of one of its local servers' tools. */
export const LocalMcpRequest = z.object({
  id: z.string().min(1).max(100),
  server: z.string().regex(LOCAL_SERVER_ID),
  tool: z.string().min(1).max(128),
  input: z.record(z.string(), z.unknown()).default({}),
  caller: LocalToolCaller,
  /** The web checked that the caller acts in its own space, for the computer's owner: the computer refuses a call without it. */
  owner: z.literal(true),
});
export type LocalMcpRequest = z.infer<typeof LocalMcpRequest>;

/**
 * Tools of the owner's own that are not MCP (docs/25 §12.1): declared on one paired computer (`ensemble tools
 * add-http`, `ensemble tools add-script`) with a name, a description, a JSON Schema for their input and whether
 * they only read. An `http` tool sends its input to one web address from that computer, with a saved secret
 * put in by reference (`secret_http`); a `script` tool runs one program there with its input as JSON on stdin.
 * The Hub never runs one: a call is relayed to the computer as `localtool.request`. The computer reports only
 * what is here (`capabilities.localCustom`, `capabilities.localCustomTools`), never the address, headers,
 * program or environment.
 */
export const LOCAL_CUSTOM_API = 1;

/** A custom tool's id: a slug from its name and six hex characters, so `custom:<id>` names one tool across computers. */
export const CUSTOM_TOOL_ID = /^[a-z0-9][a-z0-9_-]{0,31}-[0-9a-f]{6}$/;
/** The name the model sees after the computer's prefix: lower case, digits and underscores. */
export const CUSTOM_TOOL_NAME = /^[a-z][a-z0-9_]{0,39}$/;
export const CUSTOM_TOOLS_MAX = 30;

export const LocalCustomTool = z.object({
  id: z.string().regex(CUSTOM_TOOL_ID),
  name: z.string().regex(CUSTOM_TOOL_NAME),
  title: text(80).optional(),
  description: z.string().min(1).max(1_000),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: "object" }),
  /** Declared as only reading. Anything else is a change, held for Apply like any app write. */
  readOnly: z.boolean().default(false),
  kind: z.enum(["http", "script"]),
  /** `error`: it cannot run as declared (its program is missing); fix it on the computer. */
  status: z.enum(["ready", "error"]),
  error: text(300).optional(),
});
export type LocalCustomTool = z.infer<typeof LocalCustomTool>;

/** The custom tools a computer reported, read safely from its capabilities. */
export function localCustomToolsOf(capabilities: unknown): LocalCustomTool[] {
  if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) return [];
  const caps = capabilities as { localCustom?: unknown; localCustomTools?: unknown };
  if (typeof caps.localCustom !== "number" || caps.localCustom < LOCAL_CUSTOM_API || !Array.isArray(caps.localCustomTools)) return [];
  const out: LocalCustomTool[] = [];
  const seen = new Set<string>();
  for (const item of caps.localCustomTools.slice(0, CUSTOM_TOOLS_MAX)) {
    const parsed = LocalCustomTool.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    out.push(parsed.data);
  }
  return out;
}

/** A custom tool's key in a session's off list and the Tools picker: `custom:<id>`. */
export function customToolAppKey(id: string): string {
  return `custom:${id}`;
}

/** `localtool.request` on a computer's event stream: one call of one custom tool declared there. */
export const LocalCustomRequest = z.object({
  id: z.string().min(1).max(100),
  tool: z.string().regex(CUSTOM_TOOL_ID),
  input: z.record(z.string(), z.unknown()).default({}),
  caller: LocalToolCaller,
  owner: z.literal(true),
});
export type LocalCustomRequest = z.infer<typeof LocalCustomRequest>;
