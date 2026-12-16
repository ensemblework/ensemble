import { readFileSync } from "node:fs";
import { localJson, type Discovery } from "./sidecar.js";

/**
 * Your own tools that are not MCP, declared on this computer (docs/25 §12.1): `ensemble tools add-http` sends a
 * tool's input to one web address from here, with a saved secret put in by reference (`{{NAME}}` in a header,
 * see `ensemble secrets allow`); `ensemble tools add-script` runs one program here with the input as JSON on
 * stdin. Your own chats and this computer's runs can call them while it is online; the web sees only each
 * tool's name, description and input schema.
 */

export type CustomToolView = {
  id: string;
  name: string;
  title?: string;
  description: string;
  readOnly: boolean;
  target: { kind: "http"; url: string; method: string; headers: string[]; secret?: string } | { kind: "script"; command: string; args: string[]; cwd?: string; env: string[] };
  status: "ready" | "error";
  error?: string;
};

export type CustomToolRequest = {
  name: string;
  title?: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  readOnly: boolean;
  target:
    | { kind: "http"; url: string; method: string; headers?: Record<string, string> }
    | { kind: "script"; command: string; args: string[]; cwd?: string; env?: Record<string, string> };
};

export const TOOLS_USAGE =
  "Usage: ensemble tools [list] | remove <name>\n" +
  "       ensemble tools add-http <name> --url URL --description TEXT [--method POST] [--header 'Name: value']… [--schema JSON|@FILE] [--title TEXT] [--read-only]\n" +
  "       ensemble tools add-script <name> --description TEXT [--schema JSON|@FILE] [--title TEXT] [--read-only] [--cwd DIR] [--env NAME[=VALUE]]… -- <command> [args…]";

type Reader = (path: string) => string;

function schemaFrom(value: string, read: Reader): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value.startsWith("@") ? read(value.slice(1)) : value);
  } catch (error) {
    throw new Error(`--schema is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("--schema must be a JSON Schema object, like {\"type\":\"object\",\"properties\":{…}}.");
  return parsed as Record<string, unknown>;
}

/** `ensemble tools add-http` and `add-script`: the name, options, and for a script the program after `--`. */
export function parseToolAdd(kind: "http" | "script", args: readonly string[], environment: NodeJS.ProcessEnv = process.env, read: Reader = (path) => readFileSync(path, "utf8")): CustomToolRequest {
  const split = kind === "script" ? args.indexOf("--") : -1;
  if (kind === "script" && (split < 0 || split === args.length - 1)) throw new Error(TOOLS_USAGE);
  const before = kind === "script" ? args.slice(0, split) : [...args];
  let name: string | undefined;
  let title: string | undefined;
  let description: string | undefined;
  let inputSchema: Record<string, unknown> | undefined;
  let readOnly = false;
  let url: string | undefined;
  let method = "POST";
  let cwd: string | undefined;
  const headers: Record<string, string> = {};
  const env: Record<string, string> = {};
  for (let index = 0; index < before.length; index += 1) {
    const arg = before[index]!;
    const value = () => {
      const next = before[index + 1];
      if (next === undefined) throw new Error(`${arg} needs a value. ${TOOLS_USAGE}`);
      index += 1;
      return next;
    };
    if (arg === "--title") title = value();
    else if (arg === "--description") description = value();
    else if (arg === "--schema") inputSchema = schemaFrom(value(), read);
    else if (arg === "--read-only") readOnly = true;
    else if (kind === "http" && arg === "--url") url = value();
    else if (kind === "http" && arg === "--method") method = value().toUpperCase();
    else if (kind === "http" && arg === "--header") {
      const entry = value();
      const colon = entry.indexOf(":");
      if (colon <= 0) throw new Error(`--header takes 'Name: value', not ${entry.slice(0, 40)}.`);
      headers[entry.slice(0, colon).trim()] = entry.slice(colon + 1).trim();
    } else if (kind === "script" && arg === "--cwd") cwd = value();
    else if (kind === "script" && arg === "--env") {
      const entry = value();
      const equals = entry.indexOf("=");
      const key = equals < 0 ? entry : entry.slice(0, equals);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`${key || entry} is not an environment variable's name.`);
      const given = equals < 0 ? environment[key] : entry.slice(equals + 1);
      if (given === undefined) throw new Error(`${key} is not set in this shell. Set it, or pass --env ${key}=VALUE.`);
      env[key] = given;
    } else if (arg.startsWith("-")) throw new Error(`Unknown option ${arg}. ${TOOLS_USAGE}`);
    else if (name === undefined) name = arg;
    else throw new Error(TOOLS_USAGE);
  }
  if (!name) throw new Error(TOOLS_USAGE);
  if (!description?.trim()) throw new Error("Say what the tool does with --description, so the model knows when to use it.");
  const common = { name, ...(title ? { title } : {}), description: description.trim(), ...(inputSchema ? { inputSchema } : {}), readOnly };
  if (kind === "http") {
    if (!url) throw new Error(`--url is needed. ${TOOLS_USAGE}`);
    return { ...common, target: { kind: "http", url, method, ...(Object.keys(headers).length ? { headers } : {}) } };
  }
  const [command, ...rest] = args.slice(split + 1);
  return { ...common, target: { kind: "script", command: command!, args: rest, ...(cwd ? { cwd } : {}), ...(Object.keys(env).length ? { env } : {}) } };
}

export async function listCustomTools(discovery: Discovery): Promise<CustomToolView[]> {
  return (await localJson<{ tools: CustomToolView[] }>(discovery, "/api/remote/local-tools")).tools ?? [];
}

export async function addCustomTool(discovery: Discovery, request: CustomToolRequest): Promise<CustomToolView> {
  return (await localJson<{ tool: CustomToolView }>(discovery, "/api/remote/local-tools", { method: "POST", body: JSON.stringify(request) })).tool;
}

export async function removeCustomTool(discovery: Discovery, name: string): Promise<void> {
  await localJson<unknown>(discovery, `/api/remote/local-tools/${encodeURIComponent(name)}`, { method: "DELETE" });
}

/** One tool's line: name, what it does when called, and why it cannot run when it cannot. */
export function customToolLines(tool: CustomToolView): string[] {
  const how = tool.target.kind === "http" ? `${tool.target.method} ${tool.target.url}${tool.target.secret ? ` (with ${tool.target.secret})` : ""}` : [tool.target.command, ...tool.target.args].join(" ");
  const head = `${tool.name}\t${tool.readOnly ? "reads" : "changes"}\t${tool.status === "ready" ? "ready" : "not working"}\t${how}`;
  return tool.status === "ready" ? [head] : [head, `  ${tool.error ?? "It cannot run."}`];
}

export function toolAddedLines(tool: CustomToolView): string[] {
  const lines = [`Added ${tool.name}. Your own chats and the runs on this computer can use it while this computer is online.`];
  if (tool.status !== "ready") lines.push(`It cannot run yet: ${tool.error ?? "no details"}`);
  if (tool.target.kind === "http" && tool.target.secret) lines.push(`It sends ${tool.target.secret} by reference, only to the origins you allowed: ensemble secrets allow ${tool.target.secret} <origin>.`);
  if (!tool.readOnly) lines.push("It is a change, so a chat asks you before each call. Pass --read-only when it only reads.");
  return lines;
}
