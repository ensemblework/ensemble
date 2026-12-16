/**
 * This computer's local (stdio) MCP servers (docs/25 §12, docs/CONTEXT_BRIDGE.md §5.5): registered here with
 * `ensemble mcp add <name> -- <command> [args]` (or the runtime's loopback route), kept in `local-tools.json`
 * beside `remote.json`, and never sent anywhere. The web learns only each server's id, name, status and tools
 * (capabilities.ts). The list here is the allowlist a call is checked against (answer.ts): a server or a tool
 * that is not in it is refused, whatever the web asks.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LOCAL_SERVER_ID, LOCAL_SERVERS_MAX, type LocalMcpTool } from "@ensemble/shared-types";
import { stateDirOf } from "../lib/state-dir.js";

/** One registered server. `command`, `args`, `cwd` and `env` stay on this computer. */
export interface LocalServerRecord {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** Its working folder; absent: the runtime's own. */
  cwd?: string;
  /** Extra environment for it (a token, a path). Never reported, never logged. */
  env?: Record<string, string>;
  addedAt: string;
  status: "ready" | "error";
  error?: string;
  /** Its tools when last listed. */
  tools: LocalMcpTool[];
  /** How many tools past the reported ones it listed. */
  more?: number;
  checkedAt?: string;
}

const filePath = () => join(stateDirOf(), "local-tools.json");

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readRecord(value: unknown): LocalServerRecord | null {
  if (!isRecord(value)) return null;
  const { id, name, command, args, cwd, env, addedAt, status, error, tools, more, checkedAt } = value;
  if (typeof id !== "string" || !LOCAL_SERVER_ID.test(id) || typeof name !== "string" || !name || typeof command !== "string" || !command) return null;
  return {
    id,
    name: name.slice(0, 60),
    command,
    args: Array.isArray(args) ? args.filter((item): item is string => typeof item === "string") : [],
    ...(typeof cwd === "string" && cwd ? { cwd } : {}),
    ...(isRecord(env) ? { env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string")) } : {}),
    addedAt: typeof addedAt === "string" ? addedAt : new Date(0).toISOString(),
    status: status === "ready" ? "ready" : "error",
    ...(typeof error === "string" && error ? { error: error.slice(0, 300) } : {}),
    tools: Array.isArray(tools) ? (tools.filter((tool) => isRecord(tool) && typeof tool.name === "string") as LocalMcpTool[]) : [],
    ...(typeof more === "number" && more > 0 ? { more } : {}),
    ...(typeof checkedAt === "string" ? { checkedAt } : {}),
  };
}

/** The file as saved: its servers and its custom tools (custom.ts), each read by its own reader. */
export function readLocalToolsFile(): { servers: unknown[]; custom: unknown[] } {
  const path = filePath();
  if (!existsSync(path)) return { servers: [], custom: [] };
  try {
    const saved = JSON.parse(readFileSync(path, "utf8")) as { servers?: unknown; custom?: unknown };
    return { servers: Array.isArray(saved.servers) ? saved.servers : [], custom: Array.isArray(saved.custom) ? saved.custom : [] };
  } catch {
    return { servers: [], custom: [] };
  }
}

/** Saves one part of the file, keeping the other as it is. */
export function writeLocalToolsFile(part: { servers?: readonly unknown[]; custom?: readonly unknown[] }): void {
  const current = readLocalToolsFile();
  const path = filePath();
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  // 0600: a server's environment, or a custom tool's address or headers, can hold a token.
  writeFileSync(temp, `${JSON.stringify({ version: 1, servers: part.servers ?? current.servers, custom: part.custom ?? current.custom }, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

export function loadLocalServers(): LocalServerRecord[] {
  return readLocalToolsFile().servers.map(readRecord).filter((row): row is LocalServerRecord => row !== null);
}

export function saveLocalServers(servers: readonly LocalServerRecord[]): void {
  writeLocalToolsFile({ servers });
}

export function findLocalServer(id: string): LocalServerRecord | null {
  return loadLocalServers().find((row) => row.id === id) ?? null;
}

/** Puts a server in the list (replacing one with its id), keeping at most LOCAL_SERVERS_MAX. */
export function putLocalServer(record: LocalServerRecord): LocalServerRecord[] {
  const rest = loadLocalServers().filter((row) => row.id !== record.id);
  if (rest.length >= LOCAL_SERVERS_MAX) throw new LocalServerError(`This computer has ${LOCAL_SERVERS_MAX} local servers, the most it keeps. Remove one first.`, 409);
  const next = [...rest, record];
  saveLocalServers(next);
  return next;
}

export function removeLocalServer(id: string): boolean {
  const servers = loadLocalServers();
  const next = servers.filter((row) => row.id !== id);
  if (next.length === servers.length) return false;
  saveLocalServers(next);
  return true;
}

/** "GitHub (local)" → "github-local"; an empty or odd name gets "server". */
export function serverIdFor(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 40)
    .replace(/[-_]+$/, "");
  return LOCAL_SERVER_ID.test(slug) ? slug : "server";
}

export class LocalServerError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}
