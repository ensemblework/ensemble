/**
 * Kimi Code's plan usage (docs/30 §8.1): the `/usages` endpoint the `kimi` CLI reads for its own usage
 * view, asked with the sign-in `kimi login` keeps under `credentials/` in Kimi Code's home. Which
 * credentials file and address, and how the answer reads, follow Orca (`kimi-fetcher.ts`,
 * `kimi-usage-mapping.ts`, `kimi-code-runtime-auth.ts`, stablyai/orca, MIT License).
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UsageWindow } from "@ensemble/shared-types";
import { askVendor, clampPercent, isoTime, noUsage, numberOf, record, windowLabel, type UsageReading } from "./usage-signin.js";

const OAUTH_HOST = "https://auth.kimi.com";
const BASE_URL = "https://api.kimi.com/coding/v1";
const WEEK = 7 * 24 * 60;
const MONTH = 30 * 24 * 60;

/** One TOML string value of the `[providers."managed:kimi-code"]` table (and its `.oauth` table). */
function managedValue(toml: string, table: string, key: string): string | undefined {
  const lines = toml.split(/\r?\n/);
  let inside = false;
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      inside = header[1]!.replace(/\s+/g, "").replace(/'/g, '"') === table;
      continue;
    }
    if (!inside) continue;
    const pair = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']*)["']`).exec(line);
    if (pair) return pair[1];
  }
  return undefined;
}

/**
 * The credentials file and usage address the `kimi` CLI uses: its default sign-in, or the one for the base
 * address and sign-in host its config or environment names (the CLI hashes them into the file's name).
 */
export function kimiAuth(configToml: string, env: NodeJS.ProcessEnv = process.env): { tokenName: string; usageUrl: string } {
  const strip = (value: string) => value.trim().replace(/\/+$/, "");
  const envBase = env.KIMI_CODE_BASE_URL;
  const envHost = env.KIMI_CODE_OAUTH_HOST ?? env.KIMI_OAUTH_HOST;
  const overridden = envBase !== undefined || envHost !== undefined;
  const base = strip(envBase ?? managedValue(configToml, 'providers."managed:kimi-code"', "base_url") ?? BASE_URL);
  const host = strip((overridden ? envHost : managedValue(configToml, 'providers."managed:kimi-code".oauth', "oauth_host")) ?? OAUTH_HOST);
  const shared = host === OAUTH_HOST && base === BASE_URL;
  const scope = JSON.stringify({ oauthHost: host, baseUrl: base });
  return { tokenName: shared ? "kimi-code" : `kimi-code-env-${createHash("sha256").update(scope).digest("hex").slice(0, 16)}`, usageUrl: `${base}/usages` };
}

function minutesOf(window: Record<string, unknown>): number | null {
  const duration = numberOf(window.duration);
  if (duration === null || duration <= 0) return null;
  const unit = String(window.timeUnit ?? "").toUpperCase();
  if (unit.includes("SECOND")) return Math.round(duration / 60);
  if (unit.includes("HOUR")) return duration * 60;
  if (unit.includes("DAY")) return duration * 24 * 60;
  return duration;
}

/** The share of a limit used, from `used` or `limit` minus `remaining`. */
function usedShare(detail: Record<string, unknown>): number | null {
  const limit = numberOf(detail.limit);
  let used = numberOf(detail.used);
  const remaining = numberOf(detail.remaining);
  if (used === null && remaining !== null && limit !== null) used = limit - remaining;
  return limit !== null && limit > 0 && used !== null ? used / limit : null;
}

/** Kimi's `/usages` answer as windows: its rolling limits (the 5-hour one), the week, and the month's pool. */
export function kimiLimits(body: unknown): UsageWindow[] {
  const data = record(body);
  const windows: UsageWindow[] = [];
  for (const [index, row] of (Array.isArray(data.limits) ? data.limits : []).entries()) {
    const limit = record(row);
    const minutes = minutesOf(record(limit.window)) ?? 300;
    const detail = record(limit.detail);
    const share = usedShare(detail);
    if (share === null) continue;
    const resetsAt = isoTime(detail.resetTime ?? detail.resetAt);
    windows.push({ id: `limit-${index}`, label: windowLabel(minutes), kind: minutes >= MONTH ? "monthly" : minutes >= WEEK ? "weekly" : minutes >= 24 * 60 ? "daily" : "session", usedPercent: clampPercent(share * 100), minutes, ...(resetsAt ? { resetsAt } : {}) });
  }
  const weekly = record(data.usage);
  const weeklyShare = usedShare(weekly);
  if (weeklyShare !== null) {
    const resetsAt = isoTime(weekly.resetTime ?? weekly.resetAt);
    windows.push({ id: "weekly", label: "Weekly limit", kind: "weekly", usedPercent: clampPercent(weeklyShare * 100), minutes: WEEK, ...(resetsAt ? { resetsAt } : {}) });
  }
  const month = record(record(data.usages).limit_month_total);
  const ratio = numberOf(month.used_ratio);
  if (ratio !== null) {
    const resetsAt = isoTime(month.reset_time);
    windows.push({ id: "monthly", label: "Monthly limit", kind: "monthly", usedPercent: clampPercent(ratio * 100), ...(resetsAt ? { resetsAt } : {}) });
  }
  return windows.slice(0, 12);
}

export async function kimiUsage(env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<UsageReading> {
  const kimiHome = env.KIMI_CODE_HOME?.trim() || join(home, ".kimi-code");
  const config = await readFile(join(kimiHome, "config.toml"), "utf8").catch(() => "");
  const auth = kimiAuth(config, env);
  const text = await readFile(join(kimiHome, "credentials", `${auth.tokenName}.json`), "utf8").catch(() => null);
  if (!text) return noUsage("Kimi Code is not signed in with a Kimi account here (an API key reports no plan usage).");
  let token: string | null = null;
  let expiresAt: number | null = null;
  try {
    const credentials = record(JSON.parse(text));
    token = typeof credentials.access_token === "string" && credentials.access_token ? credentials.access_token : null;
    expiresAt = numberOf(credentials.expires_at);
  } catch {
    return noUsage("Kimi Code's sign-in file here could not be read.");
  }
  if (!token) return noUsage("Kimi Code is not signed in here. Run `kimi login`.");
  // The CLI refreshes its own token as it runs; Ensemble never does.
  if (expiresAt !== null && expiresAt - Math.floor(Date.now() / 1000) <= 5) return noUsage("Kimi's sign-in here needs a refresh. Run kimi once on this computer and its usage shows again.");
  try {
    const answer = await askVendor(auth.usageUrl, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (answer.status === 401 || answer.status === 403) return noUsage("Kimi refused its own sign-in. Run kimi once on this computer.");
    if (answer.status < 200 || answer.status >= 300) return noUsage(`Kimi did not report usage (HTTP ${answer.status}).`);
    const limits = kimiLimits(answer.body);
    return { limits, usageNote: limits.length ? null : "Kimi reports no usage limit for this account." };
  } catch (error) {
    return noUsage(`Kimi did not answer about usage: ${(error instanceof Error ? error.message : String(error)).slice(0, 120)}`);
  }
}
