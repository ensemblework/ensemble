/**
 * Claude Code as the run's engine: the person's own `claude`, signed in with
 * their own account, started headless (`claude -p … --output-format
 * stream-json`). Ensemble never sees their credentials.
 *
 * Every tool call goes through a per-run PreToolUse hook (scripts/
 * ensemble-hook.mjs --engine) that asks this runtime, which judges it by the
 * run's mode, trust, outside-path, git and internet rules (`judge.ts`) and
 * opens a Needs me card when the person must answer. Questions go through
 * Ensemble's `ask_person` MCP tool (scripts/ensemble-ask-mcp.mjs), because
 * headless Claude Code has no question tool of its own; the answer comes back
 * as that tool's result.
 *
 * With the sandbox on, Claude Code's own OS sandbox (Anthropic's
 * sandbox-runtime: Seatbelt on macOS, bubblewrap on Linux) confines its shell
 * commands to the work folder, strictly: it never retries outside it, and it
 * refuses to start where the sandbox cannot run. Wrapping the whole `claude`
 * process in Ensemble's sandbox instead would cut it off from its own
 * sign-in.
 */
import { spawn, spawnSync } from "node:child_process";
import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { claudeLaunch, claudeModel } from "@ensemble/shared-types";
import { ensembleDataDenies } from "../data-denies.js";
import { askpassPath, cacheDir, ENSEMBLE_SOURCE, holdsProtected, SECRET_PATHS, within, workspaceFolders, workspaceRoot } from "../guard.js";
import { appendLive, touchLive } from "../live-log.js";
import { SANDBOX_DENIAL } from "../runner.js";
import { claudeBinary } from "../../subscriptions/detect.js";
import { withoutHostSession } from "../../subscriptions/host-session.js";
import { DEV_NETWORK_HOSTS, devCacheFolders } from "../sandbox/dev-access.js";
import { LINUX_TOOLCHAIN_HOME } from "../sandbox/linux.js";
import { TOOLCHAIN_HOME_READS } from "../sandbox/seatbelt.js";
import type { JobContext } from "../tools.js";
import type { OutsideAccess } from "../trust.js";
import { engineStarted, engineTrust, hookScriptPath, mcpEnv, readOnlyEnv, registerEngineRun, SessionGoneError, unregisterEngineRun } from "./registry.js";
import { windowTier } from "./observed.js";
import { skillRootsHere } from "./skills.js";
import { addClaudeResult, CLAUDE_SETTINGS_ENV, claudeFromSubAgent, SUB_AGENT, SubAgentLog, withClaudeSubAgentLimits, type ClaudeSpend } from "./sub-agents.js";
import { EngineTrace } from "./trace.js";
import { addClaudeDesktopSession, helpHas, sessionTitle } from "./app-sessions.js";

export type EngineResult = {
  text: string;
  turns: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  /** The model the agent itself reported it ran on; null when it reported none (never the model asked for). */
  model: string | null;
  costUsd: number | null;
  /** The agent sent token counts: false or unset with zero tokens means it sent none, not that the run used none. */
  usageReported?: boolean;
  /** The run's steps as the engine worked (tool calls, thinking, messages); the caller adds the result. */
  trace?: EngineTrace;
  /**
   * How many prompts the agent's session holds as the run ends, when the engine counted them: Cursor's agent
   * and the ACP agents, from the history the agent replayed and the prompts this run sent (outside-runs.ts).
   */
  prompts?: number | null;
};

/** Keys that would make `claude -p` bill an API key instead of the person's own sign-in. */
const KEY_VARIABLES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"];

export async function detectClaudeCode(): Promise<{ path: string; version: string } | null> {
  try {
    const path = (await claudeBinary())?.path;
    if (!path) return null;
    const result = spawnSync(path, ["--version"], { encoding: "utf8", timeout: 10_000 });
    if (result.status !== 0) return null;
    return { path, version: result.stdout.trim().split(/\s+/)[0] ?? "" };
  } catch {
    return null;
  }
}

export type ClaudeFilesystem = { allowWrite: string[]; denyWrite?: string[]; denyRead: string[]; allowRead?: string[] };

/**
 * Claude Code's sandbox paths for the run, so a script it runs gets the same answer as a named path
 * does from the hook. `writable` is the run's folder, the cache, the workspace's folders and any
 * folder the person let the run work in. Keys, browser data, Ensemble's own data and its git helper
 * (`closed`) stay shut in every case; read and write (and every unattended run) also opens the
 * person's own folders in the home folder, never its dotfiles or app folders.
 */
export function claudeFilesystem(input: {
  access: OutsideAccess;
  home: string;
  writable: string[];
  closed: string[];
  /** Readable, never written (the copies of attached files). */
  readOnly?: string[];
  /** Names in the home folder (read and write only). */
  homeEntries?: string[];
  /** Toolchains under the home folder that commands still need to read (no access only). */
  toolchain?: string[];
  /** The agents' skill folders (`engines/skills.ts`): readable in every mode, as the agent reads them itself. */
  skills?: string[];
  /**
   * The skill folders this run was given (`JobContext.skillReads`), which lie in folders `closed` shuts (Ensemble's data
   * folder, its install): opened for reading in every mode, as the narrower path decides in Claude Code's sandbox.
   */
  ensembleSkills?: string[];
}): ClaudeFilesystem {
  const denyWrite = [...input.closed, ...(input.readOnly ?? [])];
  const ensemble = input.ensembleSkills ?? [];
  if (input.access === "none") {
    // Claude Code sources its shell snapshot from its own folder before each command.
    const allowRead = [...new Set([...input.writable, ...(input.readOnly ?? []), ...(input.toolchain ?? []), ...(input.skills ?? []), ...ensemble, join(input.home, ".claude", "shell-snapshots")])];
    return { allowWrite: input.writable, denyWrite, denyRead: [input.home, ...input.closed], allowRead };
  }
  const reads = ensemble.length ? { allowRead: ensemble } : {};
  if (input.access === "read") return { allowWrite: input.writable, denyWrite, denyRead: input.closed, ...reads };
  const own = (input.homeEntries ?? []).filter((name) => !name.startsWith(".") && !HOME_APP_FOLDERS.has(name)).map((name) => join(input.home, name));
  return { allowWrite: [...new Set([...input.writable, ...own])], denyWrite, denyRead: input.closed, ...reads };
}

/**
 * What an engine's own OS sandbox opens for this run: the outside setting it applies (every unattended
 * run may write the person's own folders, unless they chose No access), the folders it may write, and
 * the folders it may only read: a read-only run's own folder, which Claude Code's sandbox would
 * otherwise let commands write, as it always lets them write the folder they work in.
 */
export async function engineSandboxPaths(ctx: Pick<JobContext, "root" | "job" | "accessMode" | "outsideAccess" | "grants">): Promise<{ access: OutsideAccess; writable: string[]; readOnly: string[] }> {
  const chosen = ctx.outsideAccess ?? "read";
  const access: OutsideAccess = ctx.job.unattended && chosen !== "none" && ctx.accessMode !== "review" ? "read-write" : chosen;
  // As Ensemble's own agent (`runWritable`): folders the person allowed, and in an unattended run the whole workspace.
  const shared = ctx.accessMode === "review" ? [] : [...(ctx.job.unattended ? await workspaceFolders() : []), ...(ctx.grants ?? [])].filter((folder) => !holdsProtected(folder));
  // A read-only run (`review`) writes nothing in its folder: only the agent's caches stay writable.
  const review = ctx.accessMode === "review";
  // The package and build caches in the home folder (npm, pip, cargo, go, gradle…): an ordinary run writes them (dev-access.ts).
  const caches = devCacheFolders(homedir(), (folder) => !holdsProtected(folder));
  return { access, writable: [...new Set([...(review ? [] : [ctx.root]), await cacheDir(), ...caches, ...shared])], readOnly: review ? [ctx.root] : [] };
}

/**
 * Writable roots with nothing closed under them, for a sandbox that has no deny list (Codex): a
 * root that holds a closed path is replaced by its folders that do not, two levels down at most.
 */
export async function openRoots(given: string[], closedGiven: string[]): Promise<string[]> {
  // Compared as real paths: a home folder that is a link to a disk holding Ensemble's code is still caught.
  const real = (path: string) => realpath(path).catch(() => path);
  const roots = await Promise.all(given.map(real));
  const closed = [...new Set([...closedGiven, ...(await Promise.all(closedGiven.map(real)))])];
  const open: string[] = [];
  const visit = async (root: string, depth: number) => {
    if (closed.some((path) => within(path, root))) return;
    if (!closed.some((path) => within(root, path))) {
      open.push(root);
      return;
    }
    if (depth >= 2) return;
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) if (entry.isDirectory()) await visit(join(root, entry.name), depth + 1);
  };
  for (const root of roots) await visit(root, 0);
  return [...new Set(open)];
}

/** Folders in the home folder that belong to apps, not to the person's work. */
const HOME_APP_FOLDERS = new Set(["Library", "AppData", "Applications", "snap"]);

/** The per-run settings: the hook on every tool call, and the sandbox and internet the run asked for. */
export function claudeSettings(input: { hookCommand: string; sandboxed: boolean; network: boolean; filesystem: ClaudeFilesystem; fast?: boolean }): Record<string, unknown> {
  return {
    // The model's fast mode: faster output that uses more of the plan.
    ...(input.fast ? { fastMode: true } : {}),
    env: { ...CLAUDE_SETTINGS_ENV },
    hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: input.hookCommand, timeout: 86_400 }] }] },
    sandbox: input.sandboxed
      ? {
          enabled: true,
          failIfUnavailable: true,
          // A command the sandbox stopped may be retried outside it; Ensemble's hook judges that retry
          // like any command (asked in Ask and Review only unless the person already allowed its folder).
          allowUnsandboxedCommands: true,
          // Ensemble's hook decides every command first; the sandbox is the floor under it.
          autoAllowBashIfSandboxed: true,
          // Claude Code's sandbox reads broadly by default: keys, browser data and Ensemble's own data stay closed.
          filesystem: input.filesystem,
          // A run's own servers on localhost (a dev server, a test database) work with the internet on or off. With it on,
          // package registries and git hosts are on the list (its proxy takes no bare "*"); another host goes through
          // Claude Code's own question. With it off, nothing outside the computer.
          network: input.network
            ? { allowedDomains: [...DEV_NETWORK_HOSTS], allowLocalBinding: true }
            : { allowedDomains: [], strictAllowlist: true, allowLocalBinding: true },
        }
      : { enabled: false },
    permissions: input.network ? { allow: ["WebFetch(domain:*)", "WebSearch"] } : { deny: ["WebFetch", "WebSearch"] },
  };
}

function summarize(name: string, input: Record<string, unknown>): string {
  const value = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? "";
  return `${name}${value ? ` ${String(value).slice(0, 120)}` : ""}`;
}

/**
 * The context window Claude Code reports it used (the result's `modelUsage`, per model): the main
 * model's (the one that wrote most), in tokens, and as that model's window choice where the table
 * knows its windows (a fixed 1M window counts as the long one).
 */
export function claudeWindow(modelUsage: unknown, model: string | null): { size: number; context?: "default" | "long_context" } | null {
  if (typeof modelUsage !== "object" || modelUsage === null) return null;
  const rows = Object.entries(modelUsage as Record<string, { contextWindow?: unknown; outputTokens?: unknown }>).filter(([, row]) => typeof row?.contextWindow === "number" && row.contextWindow > 0);
  if (!rows.length) return null;
  const own = rows.find(([name]) => model && name.replace(/\[1m\]$/i, "") === model.replace(/\[1m\]$/i, "")) ?? [...rows].sort(([, a], [, b]) => Number(b.outputTokens ?? 0) - Number(a.outputTokens ?? 0))[0]!;
  const size = Math.round(own[1].contextWindow as number);
  const window = claudeModel(own[0])?.spec.window;
  const windows = !window ? {} : "fixed" in window ? (window.fixed >= 1_000_000 ? { long: window.fixed } : { standard: window.fixed }) : window;
  const context = windowTier(size, windows);
  return { size, ...(context ? { context } : {}) };
}

/**
 * Claude Code's arguments with the prompt last, after `--` (exported for tests). `-p` takes no value: the prompt
 * is the command's operand, so a prompt that starts with "-" would be read as an unknown option and Claude Code
 * would exit with 1; `--` also stops `--mcp-config`, which takes several values, from taking the prompt as one.
 */
export function withPrompt(args: string[], prompt: string): string[] {
  return [...args, "--", prompt];
}

export async function runClaudeCode(
  ctx: JobContext,
  options: {
    prompt: string;
    model?: string | null;
    effort?: string | null;
    /** The 1M window, for a model that has one (`[1m]`). */
    context?: "long_context" | null;
    /** The model's fast mode, for a model that has one. */
    fast?: boolean;
    /** The owner's turn limit for the run; none unless they set one. */
    maxTurns?: number | null;
    stopCheck: () => Promise<void>;
    resume?: string | null;
    chat?: boolean;
    trace?: EngineTrace;
  },
): Promise<EngineResult> {
  // The `claude` command, else the Claude Code the Claude app keeps for its Code tab (subscriptions/detect.ts).
  const found = await claudeBinary();
  if (!found) throw new Error("Claude Code is not on this computer: neither the Claude app nor the `claude` command was found. Install the Claude app and sign in, or pick another engine.");
  const claude = found.path;
  const credential = registerEngineRun(ctx);
  const hookCommand = `"${process.execPath}" "${hookScriptPath()}" --source claude --engine`;
  const home = homedir();
  const closed = [...SECRET_PATHS.map((name) => join(home, name)), ...ensembleDataDenies({ home }), ENSEMBLE_SOURCE, dirname(await askpassPath())];
  const { access, writable, readOnly } = await engineSandboxPaths(ctx);
  const filesystem = claudeFilesystem({
    access,
    home,
    writable,
    closed,
    readOnly: [join(await workspaceRoot(), "files"), ...readOnly],
    homeEntries: access === "read-write" ? await readdir(home).catch(() => []) : [],
    toolchain: (process.platform === "darwin" ? TOOLCHAIN_HOME_READS : process.platform === "linux" ? LINUX_TOOLCHAIN_HOME : []).map((name) => join(home, name)),
    skills: skillRootsHere(home),
    ensembleSkills: ctx.skillReads ?? [],
  });
  // The model, its context window, thinking level and fast mode as Claude Code takes them (shared-types/claude-models.ts).
  const launch = claudeLaunch({ model: options.model, effort: options.effort, context: options.context ?? null, fast: options.fast === true });
  const settings = claudeSettings({ hookCommand, sandboxed: ctx.sandboxed, network: ctx.network, filesystem, fast: launch.fast === true });
  for (const note of launch.notes) await ctx.event("engine_note", { note });
  // A new session is named after the task in Claude's own lists (app-sessions.ts), not after its prompt.
  const title = options.resume || options.chat ? null : sessionTitle(ctx.taskTitle);
  const name = title && (await helpHas(claude, ["--help"], "--name")) ? title : null;
  const args = withPrompt([
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "default",
    // The person's own settings; a repository's .claude/ settings and hooks too only in a folder they
    // trusted in Ensemble, as Claude Code itself loads them once a folder is trusted (`engineTrust`).
    "--setting-sources",
    engineTrust(ctx) ? "user,project,local" : "user",
    "--settings",
    JSON.stringify(settings),
    // Ensemble's ask_person tool: headless Claude Code has no question tool of its own.
    "--mcp-config",
    JSON.stringify({ mcpServers: { ensemble: { type: "stdio", command: process.execPath, args: [hookScriptPath("ensemble-ask-mcp.mjs")] } } }),
    ...(options.maxTurns ? ["--max-turns", String(options.maxTurns)] : []),
    ...(launch.model ? ["--model", launch.model] : []),
    ...(launch.effort ? ["--effort", launch.effort] : []),
    // The next message in a chat: the same Claude Code session, so it remembers the conversation.
    ...(options.resume ? ["--resume", options.resume] : []),
    ...(name ? ["--name", name] : []),
  ], options.prompt);
  // A question may wait hours for the person; the tool call must not time out first.
  const env: NodeJS.ProcessEnv = withClaudeSubAgentLimits({ ...withoutHostSession(process.env), ...ctx.secretEnv, ...readOnlyEnv(ctx), ...mcpEnv(credential, options.chat === true, ctx.job.context), MCP_TOOL_TIMEOUT: String(86_400_000) });
  for (const key of KEY_VARIABLES) delete env[key];
  delete env.ENSEMBLE_DESKTOP_TOKEN;
  delete env.ENSEMBLE_INTERNAL_TOKEN;
  const child = spawn(claude, args, { cwd: ctx.root, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
  engineStarted(ctx, child);
  // The caller may hold the trace, to close it if the run stops before the engine returns.
  const trace = options.trace ?? new EngineTrace(ctx, "claude-code");
  const result: EngineResult = { text: "", turns: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, model: null, costUsd: null, trace };
  /** The last request's input (the conversation so far): how full the session's context is (session-choice). */
  let lastInput = 0;
  let failure: string | null = null;
  let started = false;
  let sessionId: string | null = null;
  const children = new SubAgentLog((kind, data) => ctx.event(kind, data), "claude-code");
  // The run's tokens and cost over every result it gives (a run with background sub-agents answers more than once).
  let spend: ClaudeSpend | null = null;
  let stderr = "";
  /** Each Bash call's command by its id, to name a call the sandbox stopped. */
  const calls = new Map<string, string>();
  const stop = () => {
    if (!child.pid) return;
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
    }
  };
  ctx.signal.addEventListener("abort", stop, { once: true });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  const lines = createInterface({ input: child.stdout });
  try {
    for await (const line of lines) {
      touchLive(ctx.job.id);
      if (!line.trim()) continue;
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        appendLive(ctx.job.id, `${line}\n`);
        continue;
      }
      if (message.type === "system" && message.subtype === "init") {
        // A run answers again once its background sub-agents finish, with a new `init`: the run started once.
        if (started) continue;
        started = true;
        result.model = typeof message.model === "string" ? message.model : null;
        sessionId = typeof message.session_id === "string" ? message.session_id : null;
        ctx.agentSession = sessionId;
        // What Claude Code says it runs (node/settings.ts observed): its model; the window comes with the result.
        await ctx.event("engine", { engine: "claude-code", model: result.model, session: message.session_id ?? null, observed: { ...(result.model ? { model: result.model } : {}) } });
        await ctx.progress(`Claude Code started${result.model ? ` (${result.model})` : ""}`);
      } else if (message.type === "assistant") {
        // A sub-agent's (Agent tool): its tool calls are work in the folder, its words and context are not the run's.
        const sub = claudeFromSubAgent(message);
        const body = (message.message ?? {}) as { content?: Array<Record<string, unknown>>; usage?: Record<string, number>; model?: string };
        const usage = body.usage ?? {};
        const totals = {
          model: typeof body.model === "string" ? body.model : result.model,
          tokensIn: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) || null,
          tokensOut: usage.output_tokens ?? null,
        };
        if (totals.tokensIn && !sub) lastInput = totals.tokensIn;
        for (const part of body.content ?? []) {
          if (part.type === "thinking" && typeof part.thinking === "string") {
            if (!sub) await trace.thinking(part.thinking);
          } else if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
            if (sub) continue;
            appendLive(ctx.job.id, `${part.text.trim()}\n`);
            await ctx.progress(part.text.trim().split("\n")[0]!.slice(0, 160));
            await trace.message(part.text, totals);
          } else if (part.type === "tool_use") {
            result.toolCalls += 1;
            const summary = `${sub ? SUB_AGENT : ""}${summarize(String(part.name ?? "tool"), (part.input ?? {}) as Record<string, unknown>)}`;
            appendLive(ctx.job.id, `· ${summary}\n`);
            await ctx.event("tool", { name: part.name, ok: true, summary, engine: "claude-code" });
            await trace.toolStart(String(part.id ?? ""), String(part.name ?? "tool"), part.input ?? {}, summary);
            if (part.name === "Bash" && typeof part.id === "string") calls.set(part.id, String((part.input as { command?: unknown } | undefined)?.command ?? summary).slice(0, 300));
            // The Agent tool (Task before Claude Code 2.1) starts a sub-agent inside the session, named by the call.
            if ((part.name === "Agent" || part.name === "Task") && typeof part.id === "string") {
              const input = (part.input ?? {}) as { description?: unknown; model?: unknown };
              await children.note(sessionId, { id: part.id, kind: "inside", parent: sub ? String(message.parent_tool_use_id) : null, title: typeof input.description === "string" ? input.description : null, model: typeof input.model === "string" ? input.model : null });
            }
          }
        }
        await options.stopCheck();
      } else if (message.type === "user") {
        // Tool results come back as the "user" turn: what each call returned, and whether it failed.
        const body = (message.message ?? {}) as { content?: Array<Record<string, unknown>> | string };
        for (const part of Array.isArray(body.content) ? body.content : []) {
          if (part.type !== "tool_result") continue;
          const content = Array.isArray(part.content)
            ? (part.content as Array<Record<string, unknown>>).map((piece) => (typeof piece.text === "string" ? piece.text : piece.type === "image" ? "[image]" : "")).join("\n")
            : part.content;
          await trace.toolEnd(String(part.tool_use_id ?? ""), content, part.is_error !== true);
          // A Bash call the sandbox stopped: kept, so a run that then gives up because of it ends as blocked, not done.
          if (ctx.sandboxed && typeof content === "string" && SANDBOX_DENIAL.test(content)) {
            const call = calls.get(String(part.tool_use_id ?? ""));
            if (call) (ctx.sandboxStops ??= []).push(call);
          }
        }
      } else if (message.type === "result") {
        // The last result is the run's answer: an earlier one only said it was waiting on its sub-agents.
        result.text = typeof message.result === "string" ? message.result : "";
        result.turns += typeof message.num_turns === "number" ? message.num_turns : 0;
        spend = addClaudeResult(spend, message);
        result.costUsd = spend.costUsd;
        result.tokensIn = spend.tokensIn;
        result.tokensOut = spend.tokensOut;
        if (message.usage && typeof message.usage === "object") result.usageReported = true;
        const window = claudeWindow(message.modelUsage, result.model);
        if (window) await ctx.event("engine_context", { ...window, ...(lastInput ? { used: lastInput } : {}) });
        failure =
          message.is_error === true || (typeof message.subtype === "string" && message.subtype !== "success")
            ? message.subtype === "error_max_turns"
              ? `Claude Code reached the limit of ${options.maxTurns} turns.`
              : `Claude Code stopped: ${result.text || String(message.subtype)}`
            : null;
      }
    }
    const code = await new Promise<number>((done) => (child.exitCode !== null ? done(child.exitCode) : child.once("close", (value) => done(value ?? 1))));
    if (ctx.signal.aborted) throw new DOMException("Stopped", "AbortError");
    if (failure) throw new Error(failure);
    if (code !== 0 && options.resume && !started && /no conversation found|session/i.test(stderr)) throw new SessionGoneError(stderr.trim().slice(0, 300));
    if (code !== 0) {
      const sandbox = /sandbox/i.test(stderr) && ctx.sandboxed;
      throw new Error(
        sandbox
          ? `Claude Code's sandbox could not start on this computer (on Linux it needs bubblewrap and socat; native Windows has none). Turn off the sandbox for this run to use Claude Code directly. ${stderr.trim().slice(-300)}`
          : `Claude Code exited with ${code}. ${stderr.trim().split("\n").slice(0, 8).join(" | ").slice(0, 700)}`,
      );
    }
    // A task's new session is listed in the Claude app's Code tab, in its project folder (app-sessions.ts).
    if (sessionId && title) await addClaudeDesktopSession({ cliSessionId: sessionId, cwd: ctx.root, title, model: result.model });
    return result;
  } finally {
    ctx.signal.removeEventListener("abort", stop);
    unregisterEngineRun(ctx.job.id);
    if (child.exitCode === null) stop();
  }
}
