/**
 * The MCP servers an agent on this computer loads by itself, besides the Ensemble server a turn gives it:
 * GitHub Copilot CLI's from every source it reads (`copilot mcp list --json`: the person's
 * `~/.copilot/mcp-config.json`, a trusted folder's `.mcp.json`, installed plugins, its built-in ones), and
 * Codex's (`codex mcp list --json`, from its `config.toml`). A turn that must have Ensemble's tools only
 * turns each of them off (agents.ts); in the owner's own node turn Copilot keeps them, and the node's judge
 * knows their tools by name (node-own-tools.ts). Listing takes Copilot a few seconds, so a listing is kept
 * for ten minutes per program and folder (one for every fresh temporary folder, where no folder's own
 * servers load), and read again as soon as the person's own settings change. When the agent cannot list
 * them (its listing fails or takes longer than 15 seconds), they are read from its settings file, which can
 * miss some (a plugin's, a folder's, a Codex inline table): such a list is never kept, and a turn someone
 * other than the person can steer does not run on it (agents.ts).
 *
 * In a turn someone other than the person can steer (`AgentTurnSpec.others`), Cursor's agent and the ACP
 * agents without a switch for it leave the person's servers out through folders of Ensemble's own: Cursor's
 * data folder with every server of the person's off (`cursorWithoutOwnMcp`), or a home for the agent with none
 * of the person's settings (`othersHome`, acp.ts), where the person's sign-in is reached in place (`linkSignIn`).
 */
import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, readlink, realpath, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse, relative } from "node:path";
import { stateDir } from "../remote/store.js";

/**
 * `readOnly`: the server says it only reads (GitHub's built-in server at its read-only address). `transport`: how Codex
 * starts it, as its own list says: a server switched off for a turn names it again, since one from a plugin has no entry
 * in the settings file and Codex refuses an entry without one ("invalid transport").
 */
export type AgentMcpServer = { name: string; source: string; readOnly: boolean; transport?: { command: string } | { url: string } };
/**
 * The servers, and whether the agent listed them itself (`mcp list --json`), else they were read from its settings file.
 * `names`: every server's name, those switched off too (Codex), which Ensemble's own server must not take. `remote`:
 * those reached by a URL (Codex), into which Codex cannot merge Ensemble's command.
 */
export type AgentMcpListing = { servers: AgentMcpServer[]; listed: boolean; names?: string[]; remote?: string[] };

/**
 * What Ensemble's server is called in a turn or a run: `ensemble`, unless a server of the person's own for that agent
 * already is (`ensemble mcp setup` and `ensemble editors` name theirs so) and the two cannot share the name. Cursor's
 * agent loads both under one name, so Ensemble's takes `ensemble_run` there; on Codex only a `url` entry clashes
 * (`codexRunServerName`).
 */
export const RUN_SERVER = "ensemble";
export function runServerName(taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(RUN_SERVER)) return RUN_SERVER;
  for (let count = 1; ; count += 1) {
    const name = count === 1 ? "ensemble_run" : `ensemble_run_${count}`;
    if (!names.has(name)) return name;
  }
}

/**
 * Codex: Ensemble's server keeps its name unless the person's `ensemble` is reached by a URL. Codex merges Ensemble's
 * command into a command entry of that name (what `ensemble mcp setup` writes), so Ensemble's server stands in for theirs
 * in the turn as it always has; into a `url` entry it cannot ("url is not supported for stdio"), and the turn failed.
 */
export function codexRunServerName(listing: Pick<AgentMcpListing, "names" | "remote"> | null): string {
  return listing?.remote?.includes(RUN_SERVER) ? runServerName(listing.names ?? []) : RUN_SERVER;
}

/** How the turn's instructions name Ensemble's server and its tools (subscriptions/turn.ts howYouRun). */
export function runServerPhrase(name = RUN_SERVER): string {
  return `Ensemble's tools (the "${name}" MCP server, so hub_list_tasks may appear as mcp__${name}__hub_list_tasks)`;
}

/**
 * A turn's instructions for a server called `name`: that one sentence of Ensemble's (`runServerPhrase`) names it. Nothing
 * else is touched, so the person's own words (and a server of theirs they name) stay as they are.
 */
export function withRunServerName(text: string, name: string): string {
  return name === RUN_SERVER ? text : text.split(runServerPhrase()).join(runServerPhrase(name));
}

/**
 * An MCP call's tool as the run's judges know it when Ensemble's server is called `server`: its tools by their usual
 * `mcp__ensemble__` names, and a server of the person's own called `ensemble` apart from them (`mcp__ensemble (your
 * own)__…`), so its tools are judged like any other server's and never passed as Ensemble's.
 */
export function judgedTool(tool: string, server: string): string {
  if (server === RUN_SERVER) return tool;
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (mcp?.[1] === server) return `mcp__${RUN_SERVER}__${mcp[2]}`;
  if (mcp?.[1] === RUN_SERVER) return `mcp__${RUN_SERVER} (your own)__${mcp[2]}`;
  return tool;
}

const CACHE_MS = 10 * 60_000;
/** A listing that failed (the program could not list, or took 15 seconds) is kept this long, so turns do not each wait again. */
const FAILED_MS = 60_000;
const cache = new Map<string, { at: number; listing: Promise<AgentMcpListing>; failed?: boolean }>();

/** A listing's key: the program, the folder (one for every temporary folder) and when the person's settings files last changed. */
async function keyOf(program: string, bin: string, folder: string, settings: string[]): Promise<string> {
  const rel = relative(tmpdir(), folder);
  const place = rel && !rel.startsWith("..") && !isAbsolute(rel) ? "temp" : folder;
  const changed = await Promise.all(settings.map((file) => stat(file).then((info) => info.mtimeMs, () => 0)));
  return [program, bin, place, ...changed].join("\u0000");
}

/** What a program prints, or "" when it fails or takes longer than 15 seconds. */
function printed(bin: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((done) => {
    let out = "";
    let probe: ReturnType<typeof spawn>;
    try {
      probe = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    } catch {
      return done("");
    }
    const timer = setTimeout(() => probe.kill(), 15_000);
    probe.stdout!.on("data", (chunk: Buffer) => void (out += chunk.toString("utf8")));
    probe.once("error", () => done(""));
    probe.once("close", (code) => {
      clearTimeout(timer);
      done(code === 0 ? out : "");
    });
  });
}

/** The JSON a listing printed, after any warning lines before it. */
function listed(text: string): unknown {
  const start = text.search(/^[[{]/m);
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start));
  } catch {
    return null;
  }
}

/**
 * A listing kept for ten minutes, and one the program could not give (read from a settings file instead) for a minute,
 * so turns do not each wait up to 15 seconds again. `retryFailed`: a turn someone else can steer, which needs the
 * program's own list, lists again rather than take a failed one.
 */
function remembered(key: string, read: () => Promise<AgentMcpListing>, options: { retryFailed?: boolean } = {}): Promise<AgentMcpListing> {
  const known = cache.get(key);
  if (known && Date.now() - known.at < (known.failed ? FAILED_MS : CACHE_MS) && !(known.failed && options.retryFailed)) return known.listing;
  const listing = read().catch(() => ({ servers: [], listed: false }));
  const entry: { at: number; listing: Promise<AgentMcpListing>; failed?: boolean } = { at: Date.now(), listing };
  cache.set(key, entry);
  void listing.then((found) => {
    if (!found.listed) entry.failed = true;
  });
  return listing;
}

const TOML_KEY = String.raw`(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))`;

/**
 * The MCP servers a Codex `config.toml` names, for when Codex cannot list them: `[mcp_servers.<name>]` tables (a bare,
 * "quoted" or 'quoted' name), inline tables under `[mcp_servers]`, and dotted keys (`mcp_servers.<name>.url = …`).
 * `remote`: those with a `url`. Not a TOML parser: a name it misses fails the turn as before, never gives access.
 */
export function codexConfigServers(text: string): { names: string[]; remote: string[] } {
  const names = new Set<string>();
  const remote = new Set<string>();
  const nameOf = (match: RegExpExecArray, at: number) => (match[at] !== undefined ? match[at]!.replace(/\\(.)/g, "$1") : (match[at + 1] ?? match[at + 2]!));
  /** `<name> = { … }` or `<name>.<key> = …`, where `prefix` comes before the name: one server, and whether it has a url. */
  const entry = (line: string, prefix: string) => {
    const match = new RegExp(`^${prefix}${TOML_KEY}\\s*(=|\\.)\\s*(.*)$`).exec(line);
    if (!match) return;
    const name = nameOf(match, 1);
    names.add(name);
    if ((match[4] === "=" && /^\{.*\burl\s*=/.test(match[5]!)) || (match[4] === "." && /^url\s*=/.test(match[5]!))) remote.add(name);
  };
  // undefined: the top level; "": the [mcp_servers] table; a name: that server's table; null: any other table.
  let table: string | null | undefined;
  let own = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s+/, "");
    const header = /^\[([^\]]*)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      const server = new RegExp(`^\\s*mcp_servers\\s*\\.\\s*${TOML_KEY}\\s*(\\.)?`).exec(header[1]!);
      table = server ? nameOf(server, 1) : /^\s*mcp_servers\s*$/.test(header[1]!) ? "" : null;
      if (table) names.add(table);
      // Only the server's own table says how it is reached, not one under it (`[mcp_servers.x.env]`).
      own = Boolean(server && server[4] === undefined);
      continue;
    }
    if (table === undefined) entry(line, String.raw`mcp_servers\s*\.\s*`);
    else if (table === "") entry(line, "");
    else if (table && own && /^url\s*=/.test(line)) remote.add(table);
  }
  return { names: [...names], remote: [...remote] };
}

/** Copilot's MCP servers for a turn in `folder`, enabled ones only; from its own config file when it cannot list them. */
export async function copilotMcpServers(bin: string, folder: string, env: NodeJS.ProcessEnv, options: { retryFailed?: boolean } = {}): Promise<AgentMcpListing> {
  const home = env.COPILOT_HOME || join(env.HOME || homedir(), ".copilot");
  return remembered(await keyOf("copilot", bin, folder, ["mcp-config.json", "config.json", "settings.json"].map((name) => join(home, name))), async () => {
    const found = listed(await printed(bin, ["mcp", "list", "--json"], folder, env)) as { mcpServers?: Record<string, { source?: unknown; enabled?: unknown; url?: unknown }> } | null;
    if (found?.mcpServers && typeof found.mcpServers === "object") {
      const servers = Object.entries(found.mcpServers)
        .filter(([, server]) => server?.enabled !== false)
        .map(([name, server]) => {
          const source = typeof server?.source === "string" ? server.source : "user";
          return { name, source, readOnly: source === "builtin" && typeof server?.url === "string" && /\/readonly\/?$/.test(server.url) };
        });
      return { servers, listed: true };
    }
    const own = JSON.parse(await readFile(join(home, "mcp-config.json"), "utf8").catch(() => "{}")) as { mcpServers?: Record<string, unknown> };
    return { servers: Object.keys(own.mcpServers ?? {}).map((name) => ({ name, source: "user", readOnly: false })), listed: false };
  }, options);
}

/** Codex's MCP servers for a turn in `folder`; from its `config.toml` when it cannot list them. */
export async function codexMcpServers(bin: string, folder: string, env: NodeJS.ProcessEnv, options: { retryFailed?: boolean } = {}): Promise<AgentMcpListing> {
  const home = env.CODEX_HOME || join(env.HOME || homedir(), ".codex");
  return remembered(await keyOf("codex", bin, folder, [join(home, "config.toml")]), async () => {
    const found = listed(await printed(bin, ["mcp", "list", "--json"], folder, env));
    if (Array.isArray(found)) {
      const named = found.filter((server): server is { name: string; enabled?: unknown; transport?: { type?: unknown; command?: unknown; url?: unknown } } => typeof (server as { name?: unknown })?.name === "string");
      const transportOf = ({ transport }: (typeof named)[number]): Pick<AgentMcpServer, "transport"> =>
        typeof transport?.command === "string" ? { transport: { command: transport.command } } : typeof transport?.url === "string" ? { transport: { url: transport.url } } : {};
      const servers = named.filter((server) => server.enabled !== false).map((server) => ({ name: server.name, source: "user", readOnly: false, ...transportOf(server) }));
      const remote = named.filter(({ transport }) => typeof transport?.url === "string" || (typeof transport?.type === "string" && transport.type !== "stdio")).map((server) => server.name);
      return { servers, listed: true, names: named.map((server) => server.name), remote };
    }
    const { names, remote } = codexConfigServers(await readFile(join(home, "config.toml"), "utf8").catch(() => ""));
    return { servers: names.map((name) => ({ name, source: "user", readOnly: false })), listed: false, names, remote };
  }, options);
}

/** The MCP servers Cursor's agent loads by itself for `folder`, by name: the person's `~/.cursor/mcp.json` and the folder's `.cursor/mcp.json`. */
export async function cursorMcpServerNames(folder: string, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const files = [join(env.HOME || homedir(), ".cursor", "mcp.json"), join(folder, ".cursor", "mcp.json")];
  const names = await Promise.all(
    files.map(async (file) => {
      try {
        const servers = (JSON.parse(await readFile(file, "utf8")) as { mcpServers?: unknown }).mcpServers;
        return servers && typeof servers === "object" && !Array.isArray(servers) ? Object.keys(servers) : [];
      } catch {
        return [];
      }
    }),
  );
  return [...new Set(names.flat())];
}

/** Tests: list again. */
export function forgetMcpServersForTests(): void {
  cache.clear();
}

/**
 * Ensemble's home for an agent in a turn someone other than the person can steer (acp.ts `othersHome`): a folder in
 * Ensemble's state folder with none of the person's settings, so none of their MCP servers. Kept across turns, so a
 * chat's session there goes on.
 */
export function othersHome(agent: string): string {
  return join(stateDir(), "agents", agent, "home");
}

/** The variables that make a program take `home` as the home folder (Windows programs read `USERPROFILE`). */
export function homeVariables(home: string, platform: NodeJS.Platform = process.platform): Record<string, string> {
  return platform === "win32" ? { HOME: home, USERPROFILE: home } : { HOME: home };
}

/**
 * The person's sign-in at `target`, reached at `link` in Ensemble's home for an agent: a link, never a copy, so a
 * token the agent renews is saved where it was. Nothing when they have none there (or the link cannot be made).
 */
export async function linkSignIn(target: string, link: string): Promise<void> {
  const kind = await stat(target).then((info) => (info.isDirectory() ? "junction" : "file"), () => null);
  if (!kind) return;
  await mkdir(dirname(link), { recursive: true, mode: 0o700 });
  if ((await readlink(link).catch(() => null)) === target) return;
  const there = await lstat(link).catch(() => null);
  if (there) await (there.isSymbolicLink() ? unlink(link) : rm(link, { recursive: true, force: true }));
  await symlink(target, link, kind).catch(() => undefined);
}

/** JSON as settings files hold it, comments and trailing commas allowed; null when it is not even that. */
function settingsJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Strings are matched first, so a `//` or a comma inside one stays.
    const bare = text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_match, string: string | undefined) => string ?? "");
    try {
      return JSON.parse(bare.replace(/("(?:[^"\\]|\\.)*")|,(\s*[}\]])/g, (match, string: string | undefined, close: string | undefined) => string ?? close ?? match));
    } catch {
      return null;
    }
  }
}

/** Cursor's agent's folder name for a project (cursor `workspace-paths`): its path with each run of other characters one dash. */
export const cursorProjectSlug = (folder: string): string => folder.replace(/[^a-zA-Z0-9]/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");

/** The folder Cursor's agent takes as a project: the nearest one up from `folder` with a `.git` (the file system's root aside), else `folder`. */
function cursorProjectRoot(folder: string): string {
  const root = parse(folder).root;
  for (let at = folder; ; ) {
    if (existsSync(join(at, ".git"))) return at;
    const up = dirname(at);
    if (up === at || up === root) return folder;
    at = up;
  }
}

/**
 * Cursor's agent with none of the person's own MCP servers (a turn someone else can steer, agents.ts): its data folder
 * (`CURSOR_DATA_DIR`), where it keeps per project which servers are approved and which are off, is Ensemble's own, and
 * every server in the person's `~/.cursor/mcp.json` is off there for the turn's folder, with `ensemble` (their own
 * Ensemble connection, which `ensemble editors` writes) whether it is there or not. The turn's own server has a name of
 * its own, which Cursor would otherwise not load in place of theirs when it fails. A folder's own servers stay out,
 * waiting for an approval Ensemble's data folder never has. Null when their `mcp.json` cannot be read: the turn does not run.
 */
export async function cursorWithoutOwnMcp(folder: string): Promise<{ CURSOR_DATA_DIR: string } | null> {
  const text = await readFile(join(homedir(), ".cursor", "mcp.json"), "utf8").catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? "" : null));
  if (text === null) return null;
  const config = text.trim() ? settingsJson(text) : {};
  const servers = config && typeof config === "object" && !Array.isArray(config) ? (config as { mcpServers?: unknown }).mcpServers : null;
  if (servers === null || (servers !== undefined && (typeof servers !== "object" || Array.isArray(servers)))) return null;
  const off = [...new Set([...Object.keys((servers ?? {}) as Record<string, unknown>), "ensemble"])];
  const data = join(stateDir(), "agents", "cursor-agent", "data");
  // Cursor names the project after the folder it was given, which a symlinked temporary folder may reach as its real path.
  const roots = new Set([folder, await realpath(folder).catch(() => folder)].map(cursorProjectRoot));
  for (const root of roots) {
    const project = join(data, "projects", cursorProjectSlug(root));
    await mkdir(project, { recursive: true, mode: 0o700 });
    await writeFile(join(project, "mcp-disabled.json"), JSON.stringify(off), { mode: 0o600 });
  }
  return { CURSOR_DATA_DIR: data };
}
