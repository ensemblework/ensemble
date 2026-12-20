/**
 * Which of the person's AI subscriptions this computer can run, found the way the vendor ships
 * them (docs/30 §8): Claude Code as the `claude` command or the copy the Claude app keeps for its
 * Code tab; Codex as the `codex` command or the copy inside the ChatGPT app; Cursor's agent and
 * Copilot CLI, also where their installers put them; OpenCode, or the copy the OpenCode app runs
 * (`agent-apps.ts`, which also finds the apps that come without their agent). For each: where it
 * is, its version, whether it is signed in (as the tool itself reports it, never by reading its
 * credentials), and the models it offers.
 *
 * The checks start the tools themselves, so the answer is cached: the heartbeat reports the last
 * one, and "Check again" on the web or a finished sign-in asks for a new one.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { CLAUDE_ENDPOINT_LABELS, claudeCodeModelsFrom, ENGINE_LABELS, isAcpEngine, UsageWindow as UsageWindowShape, type SubscriptionAgent, type UsageWindow, type SubscriptionModel, type SubscriptionProvider } from "@ensemble/shared-types";
import { loginShellVariable } from "../desktop/user-path.js";
import { bundledCodex } from "../workspace/handoff.js";
import { hostExecutable, hostLaunch, npmCodexProgram } from "../workspace/policy.js";
import { RpcConnection } from "../workspace/engines/rpc.js";
import { acpProbe } from "./acp-probe.js";
import { copilotProgram, cursorAgentProgram, opencodeProgram } from "./agent-apps.js";
import { ANTIGRAVITY_MODELS, antigravityInstalled, antigravitySignedIn } from "./antigravity.js";
import { claudeControl, type ClaudeControl } from "./claude-control.js";
import { endpointModels, readClaudeSetup, type ClaudeSetup, type EndpointModels } from "./claude-setup.js";
import { copilotQuota, copilotSavedSignIn, copilotStatus } from "./copilot.js";
import { cursorUsage } from "./usage-cursor.js";
import { grokUsage } from "./usage-grok.js";
import { kimiUsage } from "./usage-kimi.js";
import { openCodeUsage } from "./usage-opencode.js";
import { readsPlanUsage, type UsageReading } from "./usage-signin.js";
import { withoutHostSession } from "./host-session.js";

/** The agents' apps here that come without the agent's program: the Cursor app, VS Code with Copilot. */
export { appPresence } from "./agent-apps.js";

/**
 * Variables that would make an agent bill an API key or another account instead of the person's
 * own sign-in, and Ensemble's own tokens, which no agent gets.
 */
const NOT_FOR_AGENTS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEX_ACCESS_TOKEN",
  "CURSOR_API_KEY",
  "XAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "OPENROUTER_API_KEY",
  "MISTRAL_API_KEY",
  "ENSEMBLE_DESKTOP_TOKEN",
  "ENSEMBLE_INTERNAL_TOKEN",
  // The server's own web search keys (research/keyed-search.ts): for hub_web_search only.
  "BRAVE_SEARCH_API_KEY",
  "TAVILY_API_KEY",
  // It may carry a user name and password.
  "SEARXNG_URL",
];

/** An agent's environment: this runtime's, without a Claude host session's own variables (`host-session.ts`), with `extra`, never `NOT_FOR_AGENTS`. */
export function agentEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...withoutHostSession(process.env), ...extra };
  for (const key of NOT_FOR_AGENTS) delete env[key];
  return env;
}

/**
 * The variable the person's own Codex model provider reads its key from (`env_key` in `config.toml`), from
 * the last check here. Codex keeps it even when it is one of the API-key variables other agents never get.
 */
let codexKeyName: string | null = null;
/**
 * That variable from the person's login shell, when this runtime did not inherit it: a GUI app (the desktop
 * app) or a login service starts without what the shell profile exports. Kept in memory for Codex only; a
 * name not found there is looked up again after a minute.
 */
let codexKeyFromShell: { name: string; value: string | null; at: number } | null = null;
const SHELL_MISS_MS = 60_000;
export const codexProviderKey = (): string | null => codexKeyName;
export function setCodexProviderKeyForTests(name: string | null, fromShell?: string): void {
  codexKeyName = name;
  codexKeyFromShell = name && fromShell !== undefined ? { name, value: fromShell, at: Date.now() } : null;
}

/** The provider key's variable for a Codex process when this runtime's environment lacks it: from the login shell, else nothing. */
export function codexProviderKeyEnv(): Record<string, string> {
  const name = codexKeyName;
  if (!name || process.env[name] !== undefined || codexKeyFromShell?.name !== name || !codexKeyFromShell.value) return {};
  return { [name]: codexKeyFromShell.value };
}

/** Finds the provider key in the login shell when the environment lacks it; true when Codex will have it. */
async function resolveCodexProviderKey(name: string): Promise<boolean> {
  if (process.env[name]) return true;
  const known = codexKeyFromShell?.name === name ? codexKeyFromShell : null;
  if (!known || (!known.value && Date.now() - known.at > SHELL_MISS_MS)) codexKeyFromShell = { name, value: await loginShellVariable(name), at: Date.now() };
  return Boolean(codexKeyFromShell?.value);
}

/** The environment Codex runs with: `agentEnv`, keeping the variable its own model provider reads its key from. */
export function codexEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = agentEnv(extra);
  const name = codexKeyName;
  if (name && env[name] === undefined) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
    else Object.assign(env, codexProviderKeyEnv());
  }
  return env;
}

type CodexConfig = { config?: { model_provider?: string | null; model_providers?: Record<string, { env_key?: string | null } | null> | null } | null } | null;

/** The `env_key` of the model provider Codex is set up with (`config/read`); null for OpenAI's own sign-in. */
export function codexProviderKeyOf(body: CodexConfig): string | null {
  const name = body?.config?.model_provider;
  const key = name ? body?.config?.model_providers?.[name]?.env_key : null;
  return typeof key === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(key) ? key : null;
}

/** Where an agent's program is. `args` start it before its own arguments: an npm shim's script on Windows (ACP agents). */
export type AgentBinary = { path: string; via: "app" | "cli"; args?: string[] };

/** Runs an agent's program for a short check, with what starts it. */
const runAgent = (found: AgentBinary, args: string[], timeoutMs?: number) => quickRun(found.path, [...(found.args ?? []), ...args], timeoutMs);

const versionParts = (name: string): number[] => name.split(/[.\-+]/).map((part) => Number.parseInt(part, 10)).filter((part) => Number.isFinite(part));

/** Newest first: 2.1.300 before 2.1.296 before 2.1.29. */
export function newestFirst(names: string[]): string[] {
  return names
    .filter((name) => /^\d+\.\d+/.test(name))
    .sort((a, b) => {
      const left = versionParts(a);
      const right = versionParts(b);
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const difference = (right[index] ?? 0) - (left[index] ?? 0);
        if (difference) return difference;
      }
      return 0;
    });
}

function executableIn(folder: string, names: string[], depth: number): string | null {
  let entries: string[];
  try {
    entries = readdirSync(folder);
  } catch {
    return null;
  }
  for (const name of names) {
    const path = join(folder, name);
    try {
      if (entries.includes(name) && statSync(path).isFile()) return path;
    } catch {
      // unreadable: keep looking
    }
  }
  if (depth <= 0) return null;
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const path = join(folder, entry);
    try {
      if (!statSync(path).isDirectory()) continue;
    } catch {
      continue;
    }
    const found = executableIn(path, names, depth - 1);
    if (found) return found;
  }
  return null;
}

/**
 * The Claude Code the Claude app keeps for its Code tab: Anthropic's own signed program, one
 * folder per version (on macOS `claude-code/<version>/<build>/claude.app/Contents/MacOS/claude`).
 * The newest version that has the program.
 */
export function claudeAppCopy(platform = process.platform, home = homedir(), env = process.env): string | null {
  // Each of the app's profiles keeps its own copy: signed in with a Claude account (`Claude`), or on a gateway
  // or a cloud provider (`Claude-3p`, in the local folder on Windows). The newest version of any is the one.
  const bases =
    platform === "darwin"
      ? ["Claude", "Claude-3p"].map((profile) => join(home, "Library", "Application Support", profile, "claude-code"))
      : platform === "win32"
        ? [join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Claude", "claude-code"), join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Claude-3p", "claude-code"), join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "AnthropicClaude", "claude-code")]
        : ["Claude", "Claude-3p"].map((profile) => join(env.XDG_CONFIG_HOME || join(home, ".config"), profile, "claude-code"));
  const names = platform === "win32" ? ["claude.exe"] : ["claude"];
  const copies = bases.flatMap((base) => {
    if (!existsSync(base)) return [];
    try {
      return readdirSync(base).map((version) => ({ base, version }));
    } catch {
      return [];
    }
  });
  for (const version of newestFirst([...new Set(copies.map((copy) => copy.version))])) {
    for (const copy of copies.filter((each) => each.version === version)) {
      const found = executableIn(join(copy.base, version), names, 5);
      if (found) return found;
    }
  }
  return null;
}

/** The person's Claude Code: the `claude` command first, else the Claude app's copy. */
export async function claudeBinary(): Promise<AgentBinary | null> {
  const cli = await hostExecutable("claude").catch(() => null);
  if (cli) return { path: cli, via: "cli" };
  const app = claudeAppCopy();
  return app ? { path: app, via: "app" } : null;
}

export async function codexAgentBinary(): Promise<AgentBinary | null> {
  const cli = (await hostExecutable("codex").catch(() => null)) ?? (await npmCodexProgram());
  if (cli) return { path: cli, via: "cli" };
  const app = bundledCodex();
  return app ? { path: app, via: "app" } : null;
}

/** The command each agent runs as; Antigravity's is the server Ensemble installs. */
const COMMANDS: Record<Exclude<SubscriptionProvider, "claude-code" | "codex" | "antigravity" | "cursor-agent" | "copilot-cli" | "opencode">, string> = {
  "grok-cli": "grok",
  "gemini-cli": "gemini",
  // Mistral Vibe's ACP server, installed with it; it also runs `--setup` and `--version`.
  "mistral-vibe": "vibe-acp",
  "qwen-code": "qwen",
  "kimi-code": "kimi",
};

export async function agentBinary(id: SubscriptionProvider): Promise<AgentBinary | null> {
  if (id === "claude-code") return claudeBinary();
  if (id === "codex") return codexAgentBinary();
  if (id === "antigravity") {
    const installed = antigravityInstalled();
    return installed ? { path: installed.executable, via: "app" } : null;
  }
  // Also where their installers put them, and OpenCode as the OpenCode app's own copy (`agent-apps.ts`).
  if (id === "cursor-agent" || id === "copilot-cli") {
    const path = id === "cursor-agent" ? await cursorAgentProgram() : await copilotProgram();
    return path ? { path, via: "cli" } : null;
  }
  if (id === "opencode") {
    const found = await opencodeProgram();
    return found ? { path: found.program, via: found.via, ...(found.args.length ? { args: found.args } : {}) } : null;
  }
  const name = COMMANDS[id];
  if (isAcpEngine(id)) {
    // An npm-installed agent (Gemini CLI, Qwen Code) is a .cmd shim on Windows: found as Node and its script.
    const launch = await hostLaunch(name).catch(() => null);
    return launch ? { path: launch.program, via: "cli", ...(launch.args.length ? { args: launch.args } : {}) } : null;
  }
  const cli = await hostExecutable(name).catch(() => null);
  return cli ? { path: cli, via: "cli" } : null;
}

type Ran = { code: number | null; stdout: string; stderr: string };

/** Runs a tool for a short check. Never throws: a tool that hangs or fails just answers less. */
export function quickRun(path: string, args: string[], timeoutMs = 15_000): Promise<Ran> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child;
    try {
      child = spawn(path, args, { cwd: tmpdir(), env: agentEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      resolve({ code: null, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 400_000) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 20_000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr || error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

const stripAnsi = (text: string): string => text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "");

export const firstVersion = (text: string): string | null => /\d+\.\d+(?:\.\d+)?(?:[-+.][\w.]+)?/.exec(stripAnsi(text))?.[0] ?? null;

/** `claude auth status --json` (or its text form): whether Claude Code has a sign-in, and the plan it names. */
export function parseClaudeStatus(ran: Pick<Ran, "code" | "stdout" | "stderr">): { signedIn: boolean | null; plan: string | null } {
  const text = stripAnsi(`${ran.stdout}\n${ran.stderr}`);
  const start = ran.stdout.indexOf("{");
  if (start >= 0) {
    try {
      const body = JSON.parse(ran.stdout.slice(start)) as Record<string, unknown>;
      if (body.authMethod === "api_key" || body.authMethod === "apiKey" || body.authMethod === "api_key_env_var") return { signedIn: false, plan: null };
      const signedIn = [body.loggedIn, body.logged_in, body.isLoggedIn, body.authenticated].find((value) => typeof value === "boolean") as boolean | undefined;
      const plan = [body.subscriptionType, body.subscription, body.plan].find((value) => typeof value === "string" && value.trim()) as string | undefined;
      if (signedIn !== undefined) return { signedIn, plan: signedIn ? (plan?.trim().slice(0, 60) ?? null) : null };
    } catch {
      // not JSON: read the words
    }
  }
  if (/not\s+(logged|signed)\s+in|no\s+account|log\s*in\s+required/i.test(text)) return { signedIn: false, plan: null };
  if (/(logged|signed)\s+in/i.test(text)) return { signedIn: true, plan: null };
  return { signedIn: null, plan: null };
}

/** Claude Code's thinking levels, from the `--effort <level> … (low, medium, …)` line of its help. */
export function claudeEfforts(help: string): string[] {
  const text = stripAnsi(help);
  const at = text.indexOf("--effort");
  if (at < 0) return [];
  const list = /\(([a-z, ]+)\)/.exec(text.slice(at, at + 400))?.[1];
  return list ? list.split(",").map((part) => part.trim()).filter((part) => /^[a-z]+$/.test(part)) : [];
}

/** `cursor-agent status`: "Logged in as …" or "Not logged in". */
export function parseCursorStatus(text: string): boolean | null {
  const clean = stripAnsi(text);
  if (/not\s+(logged|signed)\s+in|log\s*in\s+required|unauthenticated/i.test(clean)) return false;
  if (/(logged|signed)\s+in/i.test(clean)) return true;
  return null;
}

/** One model per line, as `id - Label` or `id`: what `cursor-agent models` prints. Headings and blanks are skipped. */
export function parseModelLines(text: string): SubscriptionModel[] {
  const models: SubscriptionModel[] = [];
  const seen = new Set<string>();
  for (const raw of stripAnsi(text).split("\n")) {
    const line = raw.replace(/^[\s*•\-–>]+/, "").trim();
    if (!line || /^(available|models?|loading|error|tip|usage)\b/i.test(line) || line.endsWith(":")) continue;
    const match = /^([A-Za-z0-9][\w.\-/:[\]=,]*)(?:\s+(?:[-–—:]\s*)?(.*))?$/.exec(line);
    if (!match) continue;
    const id = match[1]!;
    if (seen.has(id) || id.length > 120) continue;
    seen.add(id);
    const rest = (match[2] ?? "").trim();
    const isDefault = /\((current|default)\)/i.test(rest);
    const label = rest.replace(/\((current|default)\)/gi, "").trim() || id;
    models.push({ id, label: label.slice(0, 120), ...(isDefault ? { isDefault: true } : {}) });
  }
  return models.slice(0, 120);
}

/** The `model` entry of `copilot help config`: one quoted model id per bullet. */
export function parseCopilotModels(text: string): SubscriptionModel[] {
  const clean = stripAnsi(text);
  const start = clean.search(/`model`\s*:/);
  if (start < 0) return [];
  const models: SubscriptionModel[] = [{ id: "auto", label: "Auto (Copilot picks)", isDefault: true }];
  for (const line of clean.slice(start).split("\n").slice(1)) {
    const bullet = /^\s*-\s*"([^"]+)"/.exec(line);
    if (bullet) {
      if (!models.some((model) => model.id === bullet[1])) models.push({ id: bullet[1]!, label: bullet[1]! });
      continue;
    }
    if (line.trim() && !/^\s*-/.test(line)) break;
  }
  return models.length > 1 ? models.slice(0, 120) : [];
}

/** Copilot's thinking levels, from `--reasoning-effort … [possible values: …]`. */
export function copilotEfforts(help: string): string[] {
  const text = stripAnsi(help);
  const at = text.indexOf("--reasoning-effort");
  if (at < 0) return [];
  const list = /possible values:\s*([a-z, ]+)\]/.exec(text.slice(at, at + 400))?.[1];
  return list ? list.split(",").map((part) => part.trim()).filter(Boolean) : [];
}

const now = () => new Date().toISOString();

async function probeClaude(): Promise<SubscriptionAgent | null> {
  const found = await claudeBinary();
  if (!found) return null;
  const setup = readClaudeSetup();
  const [version, status, help, control, offered] = await Promise.all([
    quickRun(found.path, ["--version"]),
    quickRun(found.path, ["auth", "status", "--json"]),
    quickRun(found.path, ["--help"]),
    claudeControl(found.path).catch(() => null),
    // Only where no `availableModels` already says which models run.
    setup.allowlist !== null ? Promise.resolve(null) : endpointModels(setup).catch(() => null),
  ]);
  const installed = firstVersion(version.stdout);
  const efforts = claudeEfforts(help.stdout);
  return {
    ...claudeFindings(parseClaudeStatus(status), control, setup, offered, installed),
    id: "claude-code",
    via: found.via,
    version: installed,
    ...(efforts.length ? { efforts } : {}),
    problem: version.code === 0 ? null : "Claude Code did not start. Open the Claude app once, or reinstall Claude Code.",
    checkedAt: now(),
  };
}

/** What Claude Code's sign-in, its own model list and the person's setup add up to: sign-in, plan, models and usage. */
export function claudeFindings(
  status: { signedIn: boolean | null; plan: string | null },
  control: ClaudeControl | null,
  setup: Pick<ClaudeSetup, "endpoint" | "allowlist" | "configured">,
  offered: EndpointModels | null,
  installed: string | null,
): Pick<SubscriptionAgent, "signedIn" | "plan" | "models" | "typedModels" | "limits" | "limitsAt" | "usageNote" | "endpoint" | "problem"> {
  const models = claudeCodeModelsFrom(control?.models, installed, {
    allowlist: setup.allowlist,
    configured: setup.configured,
    offered: offered && "ids" in offered && offered.ids.length ? offered.ids : null,
    custom: setup.endpoint !== null,
  });
  // Only names in `availableModels` run: a typed one would be refused.
  const typedModels = setup.allowlist === null;
  if (setup.endpoint) {
    // A gateway or cloud provider brings its own key or credentials: there is no Anthropic sign-in to ask for.
    return {
      signedIn: true,
      plan: CLAUDE_ENDPOINT_LABELS[setup.endpoint],
      models,
      typedModels,
      endpoint: setup.endpoint,
      ...claudeUsageFields(null, setup.endpoint),
      ...(offered && "refused" in offered ? { problem: "Your Claude Code endpoint refused its key. Check Claude Code's settings (apiKeyHelper or ANTHROPIC_AUTH_TOKEN)." } : {}),
    };
  }
  const { signedIn, plan } = status;
  return {
    signedIn,
    plan: plan ?? (signedIn ? (control?.subscription ?? null) : null),
    models,
    typedModels,
    ...(signedIn !== false ? claudeUsageFields(control) : {}),
  };
}

/**
 * The most windows a computer reports per agent: Ensembles before this one (the web and the CLI) take six and
 * leave out an agent with more. The plan-wide windows go first, then the most used of those for one model.
 */
const REPORTED_WINDOWS = 6;

/**
 * Only windows the web's schema takes, and a note it takes: an agent whose report does not parse is left out
 * of the computer's list entirely, so one odd window must never cost the agent.
 */
export function cleanUsage(limits: readonly unknown[] | undefined, note: string | null | undefined): { limits?: UsageWindow[]; usageNote: string | null } {
  const windows = (limits ?? []).flatMap((row) => {
    const parsed = UsageWindowShape.safeParse(row);
    if (parsed.success) return [parsed.data];
    const { minutes: _minutes, used: _used, limit: _limit, unit: _unit, scope: _scope, ...core } = (row ?? {}) as Record<string, unknown>;
    const fixed = UsageWindowShape.safeParse(core);
    return fixed.success ? [fixed.data] : [];
  });
  const kept = windows.length > REPORTED_WINDOWS ? [...windows.filter((row) => !row.scope), ...windows.filter((row) => row.scope).sort((a, b) => b.usedPercent - a.usedPercent)].slice(0, REPORTED_WINDOWS) : windows;
  // Back in the agent's own order.
  const reported = windows.filter((row) => kept.includes(row));
  return { ...(reported.length ? { limits: reported } : {}), usageNote: note ? note.slice(0, 200) : null };
}

/** Why a Claude Code set up with its own endpoint shows no plan windows; the plan cards read it as "No plan limits". */
export const CLAUDE_ENDPOINT_NOTE = "Claude Code runs through its own endpoint here: no plan limits.";

/** The plan's windows from Claude Code's `get_usage`, or why there are none (an API key or a cloud provider has no plan windows). */
export function claudeUsageFields(control: Pick<ClaudeControl, "limits" | "usageRead"> | null, endpoint: ClaudeSetup["endpoint"] = null): Pick<SubscriptionAgent, "limits" | "limitsAt" | "usageNote"> {
  if (endpoint) return { limitsAt: now(), usageNote: CLAUDE_ENDPOINT_NOTE };
  if (control?.limits.length) return { ...cleanUsage(control.limits, null), limitsAt: now() };
  return { limitsAt: now(), usageNote: control?.usageRead ? "Claude reports no plan limits for this sign-in (an API key or a cloud provider has none)." : "Claude Code did not report the plan's usage. Update Claude Code to see it here." };
}

type CodexModel = {
  id?: string;
  model?: string;
  displayName?: string;
  description?: string;
  isDefault?: boolean;
  hidden?: boolean;
  supportedReasoningEfforts?: Array<{ reasoningEffort?: string }>;
  defaultReasoningEffort?: string | null;
  inputModalities?: string[];
  serviceTiers?: Array<{ id?: string; name?: string }> | null;
  additionalSpeedTiers?: string[] | null;
};

/** The service tier that is Codex's fast mode for a model ("priority", named Fast), or the older `fast` speed tier. */
export function codexFastTier(row: Pick<CodexModel, "serviceTiers" | "additionalSpeedTiers">): string | null {
  const named = (row.serviceTiers ?? []).find((tier) => typeof tier?.id === "string" && /fast/i.test(`${tier.name ?? ""} ${tier.id}`));
  if (named?.id) return named.id.slice(0, 40);
  return (row.additionalSpeedTiers ?? []).includes("fast") ? "fast" : null;
}

export function codexModels(rows: CodexModel[]): SubscriptionModel[] {
  return rows
    .filter((row) => !row.hidden && (row.model || row.id))
    .map((row) => {
      const id = String(row.model || row.id).slice(0, 120);
      const efforts = (row.supportedReasoningEfforts ?? []).map((option) => option.reasoningEffort).filter((value): value is string => typeof value === "string" && value.length <= 20);
      const fallback = typeof row.defaultReasoningEffort === "string" && efforts.includes(row.defaultReasoningEffort) ? row.defaultReasoningEffort : null;
      return {
        id,
        label: String(row.displayName || id).slice(0, 120),
        ...(row.isDefault ? { isDefault: true } : {}),
        ...(efforts.length ? { efforts: efforts.slice(0, 10) } : {}),
        ...(fallback ? { defaultEffort: fallback } : {}),
        ...(Array.isArray(row.inputModalities) ? { vision: row.inputModalities.includes("image") } : {}),
        ...(codexFastTier(row) ? { fast: codexFastTier(row)! } : {}),
        ...(row.description ? { description: row.description.slice(0, 240) } : {}),
      };
    })
    .slice(0, 120);
}

type CodexWindow = { usedPercent?: number; resetsAt?: number | null; windowDurationMins?: number | null } | null | undefined;
type CodexLimitSnapshot = { limitId?: string | null; planType?: string | null; primary?: CodexWindow; secondary?: CodexWindow; individualLimit?: { remainingPercent?: number; resetsAt?: number | null } | null };

const HOURS_5 = 5 * 60;
const WEEK = 7 * 24 * 60;
const MONTH = 30 * 24 * 60;

/**
 * Codex's `account/rateLimits/read`: the plan's windows with how much of each is used. The first
 * window is the 5-hour one (the month on Free and Go), the second the week, unless Codex says how
 * long each is; a workspace member's own monthly credit limit comes after. Limits for one model only
 * are left out. After T3 Code's `codexUsageLimits.ts` (pingdotgg/t3code, MIT License, Copyright (c)
 * 2026 T3 Tools Inc.).
 */
export function codexLimits(body: { rateLimits?: CodexLimitSnapshot | null; rateLimitsByLimitId?: Record<string, CodexLimitSnapshot> | null } | null | undefined): UsageWindow[] {
  const snapshot = body?.rateLimitsByLimitId?.codex ?? body?.rateLimits;
  if (!snapshot || (snapshot.limitId && snapshot.limitId !== "codex")) return [];
  const monthly = snapshot.planType === "free" || snapshot.planType === "go";
  const windows: UsageWindow[] = [];
  for (const [id, window, fallback] of [["primary", snapshot.primary, monthly ? MONTH : HOURS_5], ["secondary", snapshot.secondary, WEEK]] as const) {
    if (!window || typeof window.usedPercent !== "number" || !Number.isFinite(window.usedPercent)) continue;
    const minutes = typeof window.windowDurationMins === "number" && window.windowDurationMins > 0 ? Math.round(window.windowDurationMins) : fallback;
    const label = minutes >= MONTH ? "Monthly limit" : minutes >= WEEK ? "Weekly limit" : minutes % 60 === 0 ? `${minutes / 60}-hour limit` : `${minutes}-minute limit`;
    const kind = minutes >= MONTH ? "monthly" : minutes >= WEEK ? "weekly" : minutes >= 24 * 60 ? "daily" : "session";
    const resetsAt = typeof window.resetsAt === "number" && window.resetsAt > 0 ? new Date(window.resetsAt * 1000).toISOString() : undefined;
    windows.push({ id, label, kind, usedPercent: Math.min(100, Math.max(0, window.usedPercent)), minutes, ...(resetsAt ? { resetsAt } : {}) });
  }
  const own = snapshot.individualLimit;
  if (own && typeof own.remainingPercent === "number" && Number.isFinite(own.remainingPercent)) {
    const resetsAt = typeof own.resetsAt === "number" && own.resetsAt > 0 ? new Date(own.resetsAt * 1000).toISOString() : undefined;
    windows.push({ id: "individual", label: "Monthly credit limit", kind: "monthly", usedPercent: Math.min(100, Math.max(0, 100 - own.remainingPercent)), ...(resetsAt ? { resetsAt } : {}) });
  }
  return windows;
}

/**
 * Codex's `account/read`: whether it can answer here, and what pays for it. Signed in with ChatGPT
 * (the plan), with an API key, or set up with its own model provider in `config.toml` (no account,
 * `requiresOpenaiAuth: false`) all run; only a Codex that needs an OpenAI sign-in and has none is
 * signed out.
 */
export function codexSignIn(body: { account?: { type?: string; planType?: string } | null; requiresOpenaiAuth?: boolean } | null | undefined): { signedIn: boolean; plan: string | null; chatgpt: boolean } {
  const type = body?.account?.type;
  if (type === "chatgpt") {
    const plan = body!.account!.planType && body!.account!.planType !== "unknown" ? body!.account!.planType.slice(0, 60) : null;
    return { signedIn: true, plan, chatgpt: true };
  }
  if (type === "apiKey") return { signedIn: true, plan: "API key", chatgpt: false };
  if (!body?.account && body?.requiresOpenaiAuth === false) return { signedIn: true, plan: "own model provider", chatgpt: false };
  return { signedIn: false, plan: null, chatgpt: false };
}

/** A short session with Codex's app-server, initialized; it is stopped after `use`, or after 20 seconds. */
async function withCodexServer<T>(path: string, use: (server: RpcConnection, init: { userAgent?: string }) => Promise<T>): Promise<T> {
  const child = spawn(path, ["app-server"], { cwd: tmpdir(), env: codexEnv(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stdin.on("error", () => undefined);
  child.on("error", () => undefined);
  const server = new RpcConnection((line) => {
    if (child.stdin.writable) child.stdin.write(line);
  });
  server.onRequest = async () => {
    throw new Error("Not during a check.");
  };
  createInterface({ input: child.stdout }).on("line", (line) => void server.receive(line));
  child.stderr.resume();
  child.once("close", () => server.close("Codex stopped."));
  const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
  try {
    const init = (await server.request("initialize", { clientInfo: { name: "ensemble", title: "Ensemble", version: "1" }, capabilities: { experimentalApi: true, requestAttestation: false } })) as { userAgent?: string };
    server.notify("initialized");
    return await use(server, init);
  } finally {
    clearTimeout(timer);
    child.kill("SIGTERM");
  }
}

/** The plan's windows Codex reports for a ChatGPT sign-in, or why there are none. */
async function codexUsageFields(server: RpcConnection): Promise<Pick<SubscriptionAgent, "limits" | "limitsAt" | "usageNote">> {
  const limits = codexLimits((await server.request("account/rateLimits/read", {}).catch(() => null)) as Parameters<typeof codexLimits>[0]);
  return limits.length ? { ...cleanUsage(limits, null), limitsAt: now() } : { limitsAt: now(), usageNote: "Codex did not report the plan's usage. Update Codex to see it here." };
}

/** Only the plan's usage from Codex, for a usage refresh or a run's readings. Null: no Codex, or not on a ChatGPT plan. */
export async function codexUsage(): Promise<Pick<SubscriptionAgent, "limits" | "limitsAt" | "usageNote"> | null> {
  const found = await codexAgentBinary();
  if (!found) return null;
  return withCodexServer(found.path, async (server) => {
    const signIn = codexSignIn((await server.request("account/read", {})) as Parameters<typeof codexSignIn>[0]);
    return signIn.chatgpt ? codexUsageFields(server) : null;
  }).catch(() => null);
}

/** Codex answers through its app-server: whether it is signed in (`account/read`) and its models (`model/list`). */
async function probeCodex(): Promise<SubscriptionAgent | null> {
  const found = await codexAgentBinary();
  if (!found) return null;
  const base: SubscriptionAgent = { id: "codex", via: found.via, version: null, signedIn: null, plan: null, models: [], typedModels: true, problem: null, checkedAt: now() };
  try {
    await withCodexServer(found.path, (server, init) => codexSession(server, init, base));
  } catch (error) {
    base.problem = `Codex did not answer: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`;
  }
  return base;
}

async function codexSession(server: RpcConnection, init: { userAgent?: string }, base: SubscriptionAgent): Promise<void> {
  base.version = firstVersion(String(init.userAgent ?? "").replace(/^[^/]*\//, ""));
  const account = (await server.request("account/read", {})) as Parameters<typeof codexSignIn>[0];
  const signIn = codexSignIn(account);
  base.signedIn = signIn.signedIn;
  base.plan = signIn.plan;
  // A model provider of the person's own reads its key from a variable this computer's Ensemble must have too.
  codexKeyName = codexProviderKeyOf((await server.request("config/read", { includeLayers: false }).catch(() => null)) as CodexConfig);
  if (codexKeyName && !(await resolveCodexProviderKey(codexKeyName))) {
    base.problem = `Codex's model provider reads its key from ${codexKeyName}, which Ensemble cannot find on this computer, in its environment or your login shell. Export it in your shell profile (or on a Mac: launchctl setenv ${codexKeyName} <key>), then Check again.`.slice(0, 300);
  }
  const rows: CodexModel[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 5; page += 1) {
    const listed = (await server.request("model/list", { limit: 100, ...(cursor ? { cursor } : {}) })) as { data?: CodexModel[]; nextCursor?: string | null };
    rows.push(...(listed.data ?? []));
    cursor = listed.nextCursor ?? null;
    if (!cursor) break;
  }
  base.models = codexModels(rows);
  // How much of the plan's 5-hour and weekly windows is used; a Codex without the method lists none.
  if (signIn.chatgpt) Object.assign(base, await codexUsageFields(server));
  else base.usageNote = signIn.signedIn ? "Codex runs on an API key or its own model provider here: no plan limits." : null;
  // A Codex set up with its own model provider may list none: it still answers with its configured model.
  if (!base.models.length) base.models = [{ id: "default", label: "Codex's default", isDefault: true }];
}

/** Agents that tell no other program how much of their plan is used. */
const NO_USAGE_SOURCE: Partial<Record<SubscriptionProvider, string>> = {
  "gemini-cli": "Gemini CLI does not report its plan's usage to other apps.",
  antigravity: "Antigravity does not report its plan's usage to other apps.",
  "mistral-vibe": "Mistral Vibe does not report its plan's usage to other apps.",
  "qwen-code": "Qwen Code does not report its plan's usage to other apps.",
};

/** A usage reading as the agent's fields; with no reading, why this agent has none. */
export function usageFields(reading: UsageReading | null, id?: SubscriptionProvider): Pick<SubscriptionAgent, "limits" | "limitsAt" | "usageNote"> & { plan?: string | null } {
  if (!reading) return { limitsAt: now(), usageNote: (id && NO_USAGE_SOURCE[id]) ?? null };
  const clean = cleanUsage(reading.limits, reading.usageNote);
  return { ...clean, limitsAt: now(), usageNote: clean.limits ? null : clean.usageNote, ...(reading.plan ? { plan: reading.plan.slice(0, 60) } : {}) };
}

async function probeCursor(): Promise<SubscriptionAgent | null> {
  const found = await agentBinary("cursor-agent");
  if (!found) return null;
  const [version, status, models] = await Promise.all([quickRun(found.path, ["--version"]), quickRun(found.path, ["status"], 20_000), quickRun(found.path, ["models"], 25_000)]);
  const listed = parseModelLines(models.stdout);
  return {
    id: "cursor-agent",
    via: "cli",
    version: firstVersion(version.stdout),
    signedIn: parseCursorStatus(`${status.stdout}\n${status.stderr}`),
    plan: null,
    models: listed.length ? listed : [{ id: "default", label: "Cursor's default", isDefault: true }],
    typedModels: true,
    ...usageFields(readsPlanUsage() ? await cursorUsage() : null),
    problem: null,
    checkedAt: now(),
  };
}

async function probeCopilot(): Promise<SubscriptionAgent | null> {
  const found = await agentBinary("copilot-cli");
  if (!found) return null;
  // Copilot CLI 1.0 reports its account and the plan's models (context windows, thinking levels, cost) itself.
  const reported = await copilotStatus(found.path).catch(() => null);
  if (reported) {
    // Not signed in while a saved sign-in is listed: the keychain could not be read (locked, or not ready after a restart).
    const keychain = reported.signedIn === false && (await copilotSavedSignIn());
    return {
      id: "copilot-cli",
      via: "cli",
      version: firstVersion(reported.version ?? "") ?? firstVersion((await quickRun(found.path, ["--version"])).stdout),
      signedIn: keychain ? null : reported.signedIn,
      plan: null,
      account: reported.account,
      models: reported.models.length ? reported.models : [{ id: "auto", label: "Auto (Copilot picks)", isDefault: true }],
      typedModels: true,
      ...(reported.signedIn ? usageFields({ limits: reported.limits, usageNote: reported.usageNote }) : {}),
      problem: keychain
        ? "Copilot is signed in, but this computer's keychain could not be read just now (locked, or not ready after a restart). Log in to its desktop once if this stays."
        : reported.signedIn === false
          ? "Copilot CLI is not signed in on this computer. Press Sign in, or run `copilot login` there."
          : null,
      checkedAt: now(),
    };
  }
  // An older Copilot without the headless server: its help text lists models and thinking levels.
  const [version, config, help] = await Promise.all([quickRun(found.path, ["--version"]), quickRun(found.path, ["help", "config"]), quickRun(found.path, ["--help"])]);
  const models = parseCopilotModels(config.stdout);
  const efforts = copilotEfforts(help.stdout);
  return {
    id: "copilot-cli",
    via: "cli",
    version: firstVersion(version.stdout),
    signedIn: null,
    plan: null,
    models: models.length ? models : [{ id: "auto", label: "Auto (Copilot picks)", isDefault: true }],
    typedModels: true,
    ...(efforts.length ? { efforts } : {}),
    problem: null,
    checkedAt: now(),
  };
}

/** `grok models`: whether Grok Build is signed in (it always exits 0; the words say) and its models, one bullet each. After T3 Code's `parseGrokModelsCliOutput`. */
export function parseGrokModels(text: string): { signedIn: boolean | null; models: SubscriptionModel[] } {
  const clean = stripAnsi(text);
  const signedIn = /you are logged in/i.test(clean) ? true : /not authenticated|not logged in/i.test(clean) ? false : null;
  const models: SubscriptionModel[] = [];
  for (const line of clean.split("\n")) {
    const bullet = /^\s*[*-]\s+(\S+)(.*)$/.exec(line);
    if (!bullet?.[1] || models.some((model) => model.id === bullet[1])) continue;
    const id = bullet[1].slice(0, 120);
    models.push({ id, label: id.split(/[-_]/).map((part) => (part.toLowerCase() === "grok" ? "Grok" : part)).join(" ").slice(0, 120), ...(/\(default\)/i.test(bullet[2] ?? "") ? { isDefault: true } : {}) });
  }
  return { signedIn, models: models.slice(0, 120) };
}

/** `opencode auth list`: how many providers OpenCode holds a sign-in for (its "N credentials" line, else its bullets). */
export function parseOpenCodeAuth(text: string): number | null {
  const clean = stripAnsi(text);
  const counted = /(\d+)\s+credentials?/i.exec(clean);
  if (counted) return Number(counted[1]);
  const bullets = clean.split("\n").filter((line) => /^\s*[●•*]\s+\S/.test(line)).length;
  return bullets || (clean.trim() ? 0 : null);
}

async function probeGrok(): Promise<SubscriptionAgent | null> {
  const found = await agentBinary("grok-cli");
  if (!found) return null;
  const [version, listed] = await Promise.all([runAgent(found, ["--version"]), runAgent(found, ["models"], 25_000)]);
  const { signedIn, models } = parseGrokModels(`${listed.stdout}\n${listed.stderr}`);
  return {
    id: "grok-cli",
    via: "cli",
    version: firstVersion(version.stdout),
    signedIn,
    plan: null,
    models: models.length ? models : [{ id: "default", label: "Grok's default", isDefault: true }],
    typedModels: true,
    ...(signedIn !== false && readsPlanUsage() ? usageFields(await grokUsage()) : {}),
    problem: signedIn === false ? "Grok Build is not signed in on this computer. Press Sign in, or run `grok login` there." : null,
    checkedAt: now(),
  };
}

async function probeOpenCode(): Promise<SubscriptionAgent | null> {
  const found = await agentBinary("opencode");
  if (!found) return null;
  const [version, auth, listed] = await Promise.all([runAgent(found, ["--version"]), runAgent(found, ["auth", "list"], 20_000), runAgent(found, ["models"], 25_000)]);
  const credentials = parseOpenCodeAuth(`${auth.stdout}\n${auth.stderr}`);
  const models = parseModelLines(listed.stdout).filter((model) => model.id.includes("/"));
  return {
    id: "opencode",
    via: found.via,
    version: firstVersion(version.stdout),
    // OpenCode can also run on keys in the person's own environment: a model list counts as signed in.
    signedIn: credentials === null ? (models.length ? true : null) : credentials > 0 || models.length > 0,
    plan: null,
    models: [{ id: "default", label: "OpenCode's default", isDefault: true }, ...models].slice(0, 120),
    typedModels: true,
    ...usageFields(readsPlanUsage() ? await openCodeUsage() : null),
    problem: credentials === 0 && !models.length ? "OpenCode has no provider signed in. Press Sign in, or run `opencode auth login` there." : null,
    checkedAt: now(),
  };
}

async function probeGemini(): Promise<SubscriptionAgent | null> {
  const found = await agentBinary("gemini-cli");
  if (!found) return null;
  const [version, probe] = await Promise.all([runAgent(found, ["--version"]), acpProbe("gemini-cli").catch(() => null)]);
  return {
    id: "gemini-cli",
    via: "cli",
    version: firstVersion(version.stdout),
    signedIn: probe?.signedIn ?? null,
    plan: null,
    models: probe?.models.length ? probe.models : [{ id: "default", label: "Gemini CLI's default", isDefault: true }],
    typedModels: true,
    ...usageFields(null, "gemini-cli"),
    problem: probe?.signedIn === false ? "Gemini CLI is not signed in on this computer. Press Sign in, or run `gemini` there and choose Sign in with Google." : (probe?.problem ?? null),
    checkedAt: now(),
  };
}

/**
 * An ACP agent checked the way a run starts it (`acpProbe`): its version, whether a session opens (a
 * sign-in error means signed out), and the models its session offers, with the current one's levels.
 */
async function probeAcpAgent(id: "mistral-vibe" | "qwen-code" | "kimi-code", signIn: string): Promise<SubscriptionAgent | null> {
  const found = await agentBinary(id);
  if (!found) return null;
  const [version, probe] = await Promise.all([runAgent(found, ["--version"]), acpProbe(id).catch(() => null)]);
  const label = ENGINE_LABELS[id];
  return {
    id,
    via: "cli",
    version: firstVersion(`${version.stdout}\n${version.stderr}`),
    signedIn: probe?.signedIn ?? null,
    plan: null,
    models: probe?.models.length ? probe.models : [{ id: "default", label: `${label}'s default`, isDefault: true }],
    typedModels: true,
    ...(id === "kimi-code" ? (probe?.signedIn !== false && readsPlanUsage() ? usageFields(await kimiUsage()) : {}) : usageFields(null, id)),
    problem: probe?.signedIn === false ? `${label} is not signed in on this computer. Press Sign in, or ${signIn} there.` : (probe?.problem ?? null),
    checkedAt: now(),
  };
}

async function probeAntigravity(): Promise<SubscriptionAgent | null> {
  const installed = antigravityInstalled();
  if (!installed) return null;
  const signedIn = antigravitySignedIn();
  return {
    id: "antigravity",
    via: "app",
    version: installed.version,
    signedIn,
    plan: null,
    models: ANTIGRAVITY_MODELS,
    typedModels: true,
    ...usageFields(null, "antigravity"),
    problem: signedIn ? null : "Antigravity is installed but not signed in. Press Sign in: Google's sign-in page opens in the browser.",
    checkedAt: now(),
  };
}

const PROBES: Record<SubscriptionProvider, () => Promise<SubscriptionAgent | null>> = {
  "claude-code": probeClaude,
  codex: probeCodex,
  "cursor-agent": probeCursor,
  "copilot-cli": probeCopilot,
  "grok-cli": probeGrok,
  opencode: probeOpenCode,
  "gemini-cli": probeGemini,
  antigravity: probeAntigravity,
  "mistral-vibe": () => probeAcpAgent("mistral-vibe", "run `vibe --setup`"),
  "qwen-code": () => probeAcpAgent("qwen-code", "run `qwen` and choose how to sign in (`/auth`)"),
  "kimi-code": () => probeAcpAgent("kimi-code", "run `kimi login`"),
};

const FRESH_MS = 10 * 60_000;
let cache: { at: number; agents: SubscriptionAgent[] } | null = null;
let running: Promise<SubscriptionAgent[]> | null = null;

/** Every subscription agent on this computer, checked now (or the check already under way). */
export function detectAgents(options: { force?: boolean } = {}): Promise<SubscriptionAgent[]> {
  if (!options.force && cache && Date.now() - cache.at < FRESH_MS) return Promise.resolve(cache.agents);
  running ??= Promise.all(
    (Object.keys(PROBES) as SubscriptionProvider[]).map((id) =>
      PROBES[id]().catch((error: unknown) => ({
        id,
        via: "cli" as const,
        version: null,
        signedIn: null,
        plan: null,
        models: [],
        problem: `The check failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`,
        checkedAt: now(),
      })),
    ),
  )
    .then((rows) => {
      const agents = rows.filter((row): row is SubscriptionAgent => row !== null);
      cache = { at: Date.now(), agents };
      return agents;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** Checks one agent again (after a sign-in) and puts the answer in the cache. */
export async function refreshAgent(id: SubscriptionProvider): Promise<SubscriptionAgent | null> {
  const found = await PROBES[id]().catch(() => null);
  const others = (cache?.agents ?? []).filter((row) => row.id !== id);
  cache = { at: cache?.at ?? Date.now(), agents: found ? [...others, found] : others };
  return found;
}

/** The last answer without waiting; a stale one starts a new check in the background. */
export function cachedAgents(): SubscriptionAgent[] | null {
  if (!cache || Date.now() - cache.at >= FRESH_MS) void detectAgents().catch(() => undefined);
  return cache?.agents ?? null;
}

export function forgetAgentsForTests(): void {
  cache = null;
  running = null;
  usageRuns.clear();
}

/** The agents whose plan usage this computer can read (docs/30 §8.1). */
export const USAGE_AGENTS: ReadonlySet<SubscriptionProvider> = new Set(["claude-code", "codex", "copilot-cli", "cursor-agent", "grok-cli", "kimi-code", "opencode"]);

type UsageFields = Pick<SubscriptionAgent, "limits" | "limitsAt" | "usageNote"> & { plan?: string | null };

/**
 * One agent's plan usage read now, without the rest of its check: Claude Code's `get_usage`, Codex's
 * `account/rateLimits/read`, Copilot's `account.getQuota`, and the vendor's own endpoint with the agent's
 * stored sign-in for Cursor, Grok Build, Kimi Code and OpenCode Go. Null: the agent is not here, has no
 * source of usage, or is not on a plan.
 */
export async function readUsage(id: SubscriptionProvider): Promise<UsageFields | null> {
  switch (id) {
    case "claude-code": {
      const found = await claudeBinary();
      if (!found) return null;
      const { endpoint } = readClaudeSetup();
      if (endpoint) return { ...claudeUsageFields(null, endpoint), plan: CLAUDE_ENDPOINT_LABELS[endpoint] };
      return claudeUsageFields(await claudeControl(found.path).catch(() => null));
    }
    case "codex":
      return codexUsage();
    case "copilot-cli": {
      const path = await copilotProgram();
      const quota = path ? await copilotQuota(path).catch(() => null) : null;
      return quota ? usageFields(quota) : null;
    }
    case "cursor-agent":
      return readsPlanUsage() ? usageFields(await cursorUsage()) : null;
    case "grok-cli":
      return readsPlanUsage() ? usageFields(await grokUsage()) : null;
    case "kimi-code":
      return readsPlanUsage() ? usageFields(await kimiUsage()) : null;
    case "opencode":
      return readsPlanUsage() ? usageFields(await openCodeUsage()) : null;
    default:
      return null;
  }
}

/** A fresh reading goes into the last check, so the next heartbeat carries it. */
function keepUsage(id: SubscriptionProvider, fields: UsageFields): void {
  if (!cache) return;
  cache = { ...cache, agents: cache.agents.map((agent) => (agent.id === id ? { ...agent, limits: fields.limits, limitsAt: fields.limitsAt, usageNote: fields.usageNote ?? null, plan: agent.plan ?? fields.plan ?? null } : agent)) };
}

const usageRuns = new Map<SubscriptionProvider, Promise<UsageFields | null>>();

/** One agent's usage read now (or the read already under way), kept with the last check. */
export function usageNow(id: SubscriptionProvider, options: { fresh?: boolean } = {}): Promise<UsageFields | null> {
  const pending = options.fresh ? undefined : usageRuns.get(id);
  if (pending) return pending;
  const read = readUsage(id)
    .catch(() => null)
    .then((fields) => {
      if (fields) keepUsage(id, fields);
      return fields;
    })
    .finally(() => {
      if (usageRuns.get(id) === read) usageRuns.delete(id);
    });
  usageRuns.set(id, read);
  return read;
}

/**
 * The plan usage of every signed-in agent here read again, without the rest of the check (the web's
 * Refresh, `agents.usage`). Agents not checked yet are checked first.
 */
export async function refreshUsage(): Promise<SubscriptionAgent[]> {
  const agents = cache?.agents ?? (await detectAgents());
  await Promise.all(agents.filter((agent) => agent.signedIn !== false && USAGE_AGENTS.has(agent.id)).map((agent) => usageNow(agent.id)));
  return cache?.agents ?? agents;
}
