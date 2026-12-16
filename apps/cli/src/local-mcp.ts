import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { localJson, type Discovery } from "./sidecar.js";

/**
 * Local (stdio) MCP servers on this computer (docs/25 §12, docs/CONTEXT_BRIDGE.md §5.5): `ensemble mcp add`
 * registers one with this computer's Ensemble, which keeps its command and environment here and reports only its
 * name and tools to the web, so your own chats and the runs on this computer can use it. `ensemble mcp` offers
 * them to the editor it runs for, called here, never through the web.
 */

export type LocalServerView = {
  id: string;
  name: string;
  command: string;
  args: string[];
  cwd?: string;
  /** The names of its environment variables; their values stay in this computer's state. */
  env: string[];
  status: "ready" | "error";
  error?: string;
  tools: Array<{ name: string; readOnly: boolean; title?: string; description?: string; inputSchema?: Record<string, unknown> }>;
  more?: number;
};

export type LocalServerRequest = { name: string; id?: string; command: string; args: string[]; cwd?: string; env?: Record<string, string> };

export const MCP_ADD_USAGE = "Usage: ensemble mcp add <name> [--id ID] [--cwd DIR] [--env NAME[=VALUE]]… -- <command> [args…]";

/**
 * `ensemble mcp add`'s arguments: the name and options before `--`, the command and its arguments after it.
 * `--env NAME` takes the value from this shell's environment, so a token need not be typed on the command line.
 */
export function parseMcpAdd(args: readonly string[], environment: NodeJS.ProcessEnv = process.env): LocalServerRequest {
  const split = args.indexOf("--");
  if (split < 0 || split === args.length - 1) throw new Error(MCP_ADD_USAGE);
  const before = args.slice(0, split);
  const [command, ...rest] = args.slice(split + 1);
  let name: string | undefined;
  let id: string | undefined;
  let cwd: string | undefined;
  const env: Record<string, string> = {};
  for (let index = 0; index < before.length; index += 1) {
    const arg = before[index]!;
    const value = () => {
      const next = before[index + 1];
      if (next === undefined) throw new Error(`${arg} needs a value. ${MCP_ADD_USAGE}`);
      index += 1;
      return next;
    };
    if (arg === "--id") id = value();
    else if (arg === "--cwd") cwd = value();
    else if (arg === "--env") {
      const entry = value();
      const equals = entry.indexOf("=");
      const key = equals < 0 ? entry : entry.slice(0, equals);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`${key || entry} is not an environment variable's name.`);
      const given = equals < 0 ? environment[key] : entry.slice(equals + 1);
      if (given === undefined) throw new Error(`${key} is not set in this shell. Set it, or pass --env ${key}=VALUE.`);
      env[key] = given;
    } else if (arg.startsWith("-")) throw new Error(`Unknown option ${arg}. ${MCP_ADD_USAGE}`);
    else if (name === undefined) name = arg;
    else throw new Error(MCP_ADD_USAGE);
  }
  if (!name?.trim() || !command?.trim()) throw new Error(MCP_ADD_USAGE);
  return { name: name.trim(), ...(id ? { id } : {}), command, args: rest, ...(cwd ? { cwd } : {}), ...(Object.keys(env).length ? { env } : {}) };
}

export async function listLocalServers(discovery: Discovery, full = false): Promise<LocalServerView[]> {
  return (await localJson<{ servers: LocalServerView[] }>(discovery, `/api/remote/local-mcp${full ? "?full=1" : ""}`)).servers ?? [];
}

export async function addLocalServer(discovery: Discovery, request: LocalServerRequest): Promise<LocalServerView> {
  return (await localJson<{ server: LocalServerView }>(discovery, "/api/remote/local-mcp", { method: "POST", body: JSON.stringify(request) })).server;
}

export async function refreshLocalServer(discovery: Discovery, id: string): Promise<LocalServerView> {
  return (await localJson<{ server: LocalServerView }>(discovery, `/api/remote/local-mcp/${encodeURIComponent(id)}/refresh`, { method: "POST", body: "{}" })).server;
}

export async function removeLocalServer(discovery: Discovery, id: string): Promise<void> {
  await localJson<unknown>(discovery, `/api/remote/local-mcp/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** One server's lines: id, name, state and tools, then what went wrong when it did not start. */
export function localServerLines(server: LocalServerView): string[] {
  const tools = server.tools.length ? `${server.tools.length} tool${server.tools.length === 1 ? "" : "s"}${server.more ? ` (+${server.more} not reported)` : ""}` : "no tools";
  const head = `${server.id}\t${server.name}\t${server.status === "ready" ? "ready" : "not working"}\t${tools}\t${[server.command, ...server.args].join(" ")}`;
  return server.status === "ready" ? [head] : [head, `  ${server.error ?? "It did not start."} Fix it, then run ensemble mcp local refresh ${server.id}.`];
}

/** What `ensemble mcp add` prints once the server was checked. */
export function addedLines(server: LocalServerView): string[] {
  if (server.status !== "ready") return [`Saved ${server.name} (${server.id}), but it did not start: ${server.error ?? "no details"}.`, `Fix it, then run ensemble mcp local refresh ${server.id}.`];
  return [
    `Added ${server.name} (${server.id}) with ${server.tools.length} tool${server.tools.length === 1 ? "" : "s"}.`,
    "Your own chats and the runs on this computer can use it while this computer is online; switch tools off in the Tools picker on the web.",
  ];
}

/**
 * The two tools `ensemble mcp` adds for this computer's local servers: list them with their schemas, and call
 * one, here. Only while the runner is up (`discovery` gives it); nothing goes through the web.
 */
export function registerLocalTools(server: McpServer, discovery: () => Promise<Discovery | null>): void {
  const reach = async () => {
    const found = await discovery();
    if (!found) throw new Error("This computer's Ensemble is not running. Start it with `ensemble runner start`, or open the Ensemble app.");
    return found;
  };
  const answer = (value: unknown, isError = false) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }], ...(isError ? { isError: true } : {}) });
  server.registerTool(
    "ensemble_local_tools",
    {
      description: "The local MCP servers set up on this computer with `ensemble mcp add`, each with its tools, their description and inputSchema. Call one with ensemble_local_call. They run here, never through the web.",
      inputSchema: { server: z.string().optional().describe("One server's id, to list only its tools.") },
      annotations: { readOnlyHint: true },
    },
    async ({ server: only }) => {
      try {
        const servers = (await listLocalServers(await reach(), true)).filter((row) => !only || row.id === only);
        return answer({ servers: servers.map((row) => ({ id: row.id, name: row.name, status: row.status, ...(row.error ? { error: row.error } : {}), tools: row.tools })) });
      } catch (error) {
        return answer(error instanceof Error ? error.message : String(error), true);
      }
    },
  );
  server.registerTool(
    "ensemble_local_call",
    {
      description: "Call one tool of a local MCP server on this computer (from ensemble_local_tools) with input matching its inputSchema. It runs here with the server's own settings; a tool that changes something does so at once.",
      inputSchema: {
        server: z.string().describe("The server's id from ensemble_local_tools."),
        tool: z.string().describe("The tool's name."),
        input: z.record(z.string(), z.unknown()).optional().describe("The tool's input."),
      },
    },
    async ({ server: id, tool, input }) => {
      try {
        const output = await localJson<{ text?: string; isError?: boolean }>(await reach(), `/api/remote/local-mcp/${encodeURIComponent(id)}/call`, {
          method: "POST",
          body: JSON.stringify({ tool, input: input ?? {} }),
        });
        return answer(output.text ?? "", output.isError === true);
      } catch (error) {
        return answer(error instanceof Error ? error.message : String(error), true);
      }
    },
  );
}
