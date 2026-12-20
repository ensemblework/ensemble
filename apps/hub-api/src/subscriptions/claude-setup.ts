/**
 * How the person's Claude Code is set up to reach a model, read the way Claude Code reads it
 * (docs/30 §8): the environment Ensemble starts it with (`agentEnv`), then the `env` of its user
 * settings (`settings.json` in `CLAUDE_CONFIG_DIR`, else `~/.claude`), then its managed settings,
 * which win. From that: whether it goes through a gateway, a proxy or a cloud provider instead of
 * Anthropic's own service, the models it allows (`availableModels`) and names (`model`,
 * `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`), and, through a gateway, the endpoint's own model
 * list (`GET /v1/models`) asked with the key Claude Code would send.
 *
 * The key (`apiKeyHelper`'s answer, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`) goes only to the
 * endpoint Claude Code itself sends it to, and only the model names leave this module: never the
 * key, the address or the headers.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ClaudeEndpoint } from "@ensemble/shared-types";
import { agentEnv } from "./detect.js";

export type ClaudeSetup = {
  /** Null: Anthropic's own service, with the person's sign-in or an API key. */
  endpoint: ClaudeEndpoint | null;
  /** `availableModels`, when set. */
  allowlist: string[] | null;
  /** The models the person named, in the order Claude Code reads them. */
  configured: string[];
  /** What Claude Code runs with: the environment and the settings' `env`. Holds keys: never report it. */
  env: Record<string, string>;
  /** The `apiKeyHelper` command, when set. */
  keyHelper: string | null;
};

type Settings = { env?: unknown; availableModels?: unknown; model?: unknown; apiKeyHelper?: unknown };

const truthy = (value: string | undefined): boolean => /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

function readSettings(path: string): Settings | null {
  try {
    const body = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Settings) : null;
  } catch {
    return null;
  }
}

/** Where Claude Code's managed settings live on each system. */
export function managedSettingsDir(platform = process.platform): string {
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode";
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode";
  return "/etc/claude-code";
}

/** `managed-settings.json`, then the files in `managed-settings.d/` in name order: later ones win. */
function managedSettings(dir: string): Settings[] {
  const drops = (() => {
    try {
      return readdirSync(join(dir, "managed-settings.d")).filter((name) => name.endsWith(".json")).sort();
    } catch {
      return [];
    }
  })();
  return [readSettings(join(dir, "managed-settings.json")), ...drops.map((name) => readSettings(join(dir, "managed-settings.d", name)))].filter((row): row is Settings => row !== null);
}

const strings = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim().slice(0, 120)) : null);

/** Where Claude Code sends its requests, from the variables it reads. */
export function endpointOf(env: Record<string, string | undefined>): ClaudeEndpoint | null {
  if (truthy(env.CLAUDE_CODE_USE_BEDROCK) || truthy(env.CLAUDE_CODE_USE_MANTLE)) return "bedrock";
  if (truthy(env.CLAUDE_CODE_USE_VERTEX)) return "vertex";
  if (truthy(env.CLAUDE_CODE_USE_FOUNDRY)) return "foundry";
  if (truthy(env.CLAUDE_CODE_USE_ANTHROPIC_AWS)) return "anthropic-aws";
  if (truthy(env.CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD)) return "anthropic-google-cloud";
  if (truthy(env.CLAUDE_CODE_USE_GATEWAY)) return "gateway";
  const base = env.ANTHROPIC_BASE_URL?.trim();
  if (!base) return null;
  try {
    return new URL(base).hostname.toLowerCase() === "api.anthropic.com" ? null : "gateway";
  } catch {
    return "gateway";
  }
}

const FAMILY_MODEL = /^ANTHROPIC_DEFAULT_[A-Z0-9]+_MODEL$/;

/** The person's Claude Code setup on this computer. */
export function readClaudeSetup(options: { env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform; managedDir?: string } = {}): ClaudeSetup {
  const base = options.env ?? agentEnv();
  const configDir = base.CLAUDE_CONFIG_DIR?.trim() || join(options.home ?? homedir(), ".claude");
  const layers = [readSettings(join(configDir, "settings.json")), ...managedSettings(options.managedDir ?? managedSettingsDir(options.platform))].filter((row): row is Settings => row !== null);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) if (typeof value === "string") env[name] = value;
  let allowlist: string[] | null = null;
  let model: string | null = null;
  let keyHelper: string | null = null;
  for (const layer of layers) {
    if (layer.env && typeof layer.env === "object" && !Array.isArray(layer.env)) {
      for (const [name, value] of Object.entries(layer.env as Record<string, unknown>)) {
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") env[name] = String(value);
      }
    }
    allowlist = strings(layer.availableModels) ?? allowlist;
    if (typeof layer.model === "string" && layer.model.trim()) model = layer.model.trim().slice(0, 120);
    if (typeof layer.apiKeyHelper === "string" && layer.apiKeyHelper.trim()) keyHelper = layer.apiKeyHelper.trim();
  }
  const families = Object.keys(env).filter((name) => FAMILY_MODEL.test(name)).sort();
  const configured = [env.ANTHROPIC_MODEL ?? model, ...families.map((name) => env[name]), env.ANTHROPIC_SMALL_FAST_MODEL]
    .map((value) => value?.trim().slice(0, 120) ?? "")
    .filter((value, index, all) => value !== "" && all.indexOf(value) === index);
  return { endpoint: endpointOf(env), allowlist, configured, env, keyHelper };
}

/**
 * Runs `apiKeyHelper` as Claude Code does, through the system shell (`/bin/sh`, `cmd` on Windows), and returns
 * what it prints. Null when it fails, prints more than a key, or takes too long; then its whole process group
 * is stopped, so nothing it started keeps running.
 */
export function runKeyHelper(command: string, env: Record<string, string>, timeoutMs = 10_000): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "";
    let child: ReturnType<typeof spawn>;
    try {
      child =
        process.platform === "win32"
          ? // `shell: true` runs `cmd.exe /d /s /c "<command>"` with the command's own quotes left as written.
            spawn(command, { shell: true, cwd: tmpdir(), env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
          : spawn("/bin/sh", ["-c", command], { cwd: tmpdir(), env, stdio: ["ignore", "pipe", "ignore"], detached: true });
    } catch {
      resolve(null);
      return;
    }
    const stop = () => {
      try {
        if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true }).on("error", () => undefined);
        else if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      stop();
      resolve(null);
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (out.length < 16_384) out += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const key = out.trim();
      resolve(code === 0 && key && !/\s/.test(key) ? key : null);
    });
  });
}

/** How long Claude Code keeps the helper's answer: `CLAUDE_CODE_API_KEY_HELPER_TTL_MS`, five minutes by default. */
export function keyHelperTtl(env: Record<string, string | undefined>): number {
  const ms = Number.parseInt(env.CLAUDE_CODE_API_KEY_HELPER_TTL_MS ?? "", 10);
  return Number.isFinite(ms) && ms > 0 ? ms : 5 * 60_000;
}

/** The helper's last answer per command, in memory only, kept as long as Claude Code keeps it. A failure is not kept. */
const helperAnswers = new Map<string, { key: string; at: number }>();

export function clearKeyHelperCache(): void {
  helperAnswers.clear();
}

/** The helper's key, from memory while it is fresh, else from running it. */
export async function helperKey(command: string, env: Record<string, string>, run: typeof runKeyHelper = runKeyHelper, now = Date.now()): Promise<string | null> {
  const known = helperAnswers.get(command);
  if (known && now - known.at < keyHelperTtl(env)) return known.key;
  const key = await run(command, env);
  if (key) helperAnswers.set(command, { key, at: now });
  else helperAnswers.delete(command);
  return key;
}

/** `ANTHROPIC_CUSTOM_HEADERS`: one `Name: value` per line. */
function customHeaders(text: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of (text ?? "").split(/\r?\n/)) {
    const at = line.indexOf(":");
    const name = line.slice(0, at).trim();
    if (at > 0 && /^[A-Za-z0-9-]+$/.test(name)) headers[name.toLowerCase()] = line.slice(at + 1).trim();
  }
  return headers;
}

/** The endpoint's answer: its model ids, or that it refused the key it was sent. */
export type EndpointModels = { ids: string[] } | { refused: true };

/**
 * The gateway's own model list (`GET <ANTHROPIC_BASE_URL>/v1/models`, Anthropic's shape or OpenAI's), asked
 * with the key and headers Claude Code sends. Null when there is no gateway, `apiKeyHelper` gives no key (the
 * endpoint is then not asked: a keyless 401 would say nothing about Claude Code's own key), it does not answer
 * in time, or it answers something else. A refusal counts only when a key was sent. A redirect is refused, so
 * the key never goes to another address.
 */
export async function endpointModels(setup: ClaudeSetup, options: { timeoutMs?: number; keyHelper?: typeof runKeyHelper } = {}): Promise<EndpointModels | null> {
  if (setup.endpoint !== "gateway") return null;
  let url: URL;
  try {
    url = new URL(setup.env.ANTHROPIC_BASE_URL ?? "");
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1/models`;
  url.searchParams.set("limit", "1000");
  const headers: Record<string, string> = { ...customHeaders(setup.env.ANTHROPIC_CUSTOM_HEADERS), accept: "application/json", "anthropic-version": "2023-06-01" };
  if (setup.keyHelper) {
    const helped = await helperKey(setup.keyHelper, setup.env, options.keyHelper);
    if (!helped) return null;
    headers["x-api-key"] = helped;
    headers.authorization = `Bearer ${helped}`;
  } else if (setup.env.ANTHROPIC_AUTH_TOKEN?.trim()) headers.authorization = `Bearer ${setup.env.ANTHROPIC_AUTH_TOKEN.trim()}`;
  else if (setup.env.ANTHROPIC_API_KEY?.trim()) headers["x-api-key"] = setup.env.ANTHROPIC_API_KEY.trim();
  try {
    const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(options.timeoutMs ?? 5_000) });
    if (response.status === 401 || response.status === 403) return headers["x-api-key"] || headers.authorization ? { refused: true } : null;
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as { data?: unknown; models?: unknown } | null;
    const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : null;
    if (!rows) return null;
    const ids = rows.map((row) => (typeof row === "string" ? row : row && typeof row === "object" ? (row as { id?: unknown }).id : null)).filter((id): id is string => typeof id === "string" && id.trim() !== "" && id.length <= 120);
    return { ids: [...new Set(ids.map((id) => id.trim()))].slice(0, 500) };
  } catch {
    return null;
  }
}
