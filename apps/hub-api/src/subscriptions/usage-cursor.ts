/**
 * Cursor's plan usage (docs/30 §8.1): the share of the billing cycle's allowance used, overall and for
 * Cursor's own models and other vendors' models, from Cursor's own dashboard service, asked with the
 * sign-in Cursor keeps on this computer. Where the sign-in is (cursor-agent's `auth.json`, the Linux
 * keyring or the Windows-protected file it marks, the Cursor app's own state, the macOS keychain) follows
 * Orca (`cursor-auth.ts`, stablyai/orca, MIT License); the request and its answer follow T3 Code
 * (`usageLimits.ts` in provider-cursor, pingdotgg/t3code, MIT License, Copyright (c) 2026 T3 Tools Inc.).
 * The macOS keychain is read last, as macOS may ask the person once before letting another program read it.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { UsageWindow } from "@ensemble/shared-types";
import { askVendor, clampPercent, expired, isoTime, noUsage, numberOf, record, sqliteRow, tokenClaims, windowLabel, type UsageReading } from "./usage-signin.js";

const USAGE_URL = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";

/** Runs a short helper (`security`, `secret-tool`, PowerShell) without a shell; its output or null. */
function run(program: string, args: string[], env?: NodeJS.ProcessEnv, timeoutMs = 15_000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(program, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024, ...(env ? { env } : {}) }, (error, stdout) => resolve(error ? null : String(stdout)));
    } catch {
      resolve(null);
    }
  });
}

/** The folders cursor-agent keeps its `auth.json` in, by platform and setting. */
export function cursorCliFolders(env: NodeJS.ProcessEnv = process.env, home = homedir(), platform = process.platform): string[] {
  const folders = [env.CURSOR_CONFIG_DIR?.trim(), join(home, ".cursor"), env.XDG_CONFIG_HOME?.trim() ? join(env.XDG_CONFIG_HOME, "cursor") : join(home, ".config", "cursor"), platform === "win32" ? join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Cursor") : undefined];
  return [...new Set(folders.filter((folder): folder is string => Boolean(folder)))];
}

/** The Cursor app's own state database, where it keeps its sign-in. */
export function cursorAppState(env: NodeJS.ProcessEnv = process.env, home = homedir(), platform = process.platform): string {
  const base = platform === "darwin" ? join(home, "Library", "Application Support") : platform === "win32" ? (env.APPDATA ?? join(home, "AppData", "Roaming")) : (env.XDG_CONFIG_HOME?.trim() || join(home, ".config"));
  return join(base, "Cursor", "User", "globalStorage", "state.vscdb");
}

/** An access token from cursor-agent's stored credentials JSON; `keyring` when it says the token is in the system's store. */
export function cursorCliToken(text: string): string | "keyring" | null {
  try {
    const row = record(JSON.parse(text));
    if (typeof row.accessToken === "string" && row.accessToken) return row.accessToken;
    return row.storedIn === "os-secret-store" ? "keyring" : null;
  } catch {
    return null;
  }
}

/** A keychain read the person refused (or did not answer) is not asked again while this Ensemble runs. */
let keychainRefused = false;

async function keychainToken(): Promise<string | null> {
  if (keychainRefused) return null;
  const read = await new Promise<{ out: string | null; missing: boolean }>((resolve) => {
    try {
      execFile("/usr/bin/security", ["find-generic-password", "-s", "cursor-access-token", "-a", "cursor-user", "-w"], { timeout: 30_000, maxBuffer: 64 * 1024 }, (error, stdout) =>
        // 44: no such item (not signed in with cursor-agent); anything else is a refusal, a timeout or a locked keychain.
        resolve(error ? { out: null, missing: (error as { code?: unknown }).code === 44 } : { out: String(stdout), missing: false }),
      );
    } catch {
      resolve({ out: null, missing: false });
    }
  });
  if (read.out === null && !read.missing) keychainRefused = true;
  return read.out?.trim() || null;
}

/** The sign-in tokens Cursor keeps here, freshest source first; each is only read. */
async function* cursorTokens(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): AsyncGenerator<string> {
  for (const folder of cursorCliFolders(env, home, platform)) {
    const path = join(folder, "auth.json");
    const text = await readFile(path, "utf8").catch(() => null);
    if (!text) continue;
    const found = cursorCliToken(text);
    if (found && found !== "keyring") yield found;
    if (found === "keyring" && platform === "linux") {
      // `search` without --unlock reads an unlocked item and never asks to unlock the keyring.
      const out = await run("secret-tool", ["search", "service", "cursor-credentials", "account", "cursor-user"]);
      const secret = out ? /^secret = (.*)$/m.exec(out)?.[1] : undefined;
      const token = secret ? cursorCliToken(secret) : null;
      if (token && token !== "keyring") yield token;
    }
    if (found === "keyring" && platform === "win32") {
      const blob = record(await readFile(join(dirname(path), "auth.dpapi"), "utf8").then((value) => JSON.parse(value) as unknown, () => ({}))).dpapi;
      if (typeof blob === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(blob)) {
        const script = "Add-Type -AssemblyName System.Security; [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:ENSEMBLE_DPAPI_BLOB), $null, 'CurrentUser'))";
        const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { ...process.env, ENSEMBLE_DPAPI_BLOB: blob });
        const token = out ? cursorCliToken(out.trim()) : null;
        if (token && token !== "keyring") yield token;
      }
    }
  }
  const stored = (await sqliteRow(cursorAppState(env, home, platform), "SELECT value FROM ItemTable WHERE key = ?", "cursorAuth/accessToken"))?.value;
  const app = typeof stored === "string" ? stored : stored instanceof Uint8Array ? Buffer.from(stored).toString("utf8") : null;
  // The Windows app encrypts its token at rest; only a plain one is used.
  if (app && !app.startsWith("cursor-safe-storage:")) yield app.trim();
  if (platform === "darwin") {
    const token = await keychainToken();
    if (token) yield token;
  }
}

/** Cursor's answer as windows: the billing cycle's use overall, then for Cursor's own models and other vendors'. */
export function cursorLimits(body: unknown): UsageWindow[] {
  const data = record(body);
  const usage = record(data.planUsage);
  const end = numberOf(data.billingCycleEnd);
  const start = numberOf(data.billingCycleStart);
  const resetsAt = end !== null && end > 0 ? isoTime(end) : undefined;
  const minutes = resetsAt && start !== null && start > 0 && end! > start ? Math.round((end! - start) / 60_000) : undefined;
  const windows: UsageWindow[] = [];
  for (const [field, id, scope] of [["totalPercentUsed", "total", null], ["autoPercentUsed", "auto", "Cursor models"], ["apiPercentUsed", "api", "Other models"]] as const) {
    const percent = numberOf(usage[field]);
    if (percent === null) continue;
    const base = windowLabel(minutes);
    windows.push({ id, label: scope ? `${base.replace(/ limit$/, "")} · ${scope}` : base, kind: "monthly", usedPercent: clampPercent(percent), ...(scope ? { scope } : {}), ...(minutes ? { minutes } : {}), ...(resetsAt ? { resetsAt } : {}) });
  }
  return windows;
}

export async function cursorUsage(env: NodeJS.ProcessEnv = process.env, home = homedir(), platform = process.platform): Promise<UsageReading> {
  let stale = false;
  let refused = false;
  try {
    for await (const token of cursorTokens(env, home, platform)) {
      const claims = tokenClaims(token);
      if (expired(claims.exp ? claims.exp * 1000 : null)) {
        stale = true;
        continue;
      }
      const answer = await askVendor(USAGE_URL, { method: "POST", headers: { Authorization: `Bearer ${token}`, "connect-protocol-version": "1", "x-cursor-client-type": "cli", "Content-Type": "application/json", Accept: "application/json" }, body: "{}" });
      if (answer.status === 401 || answer.status === 403) {
        refused = true;
        continue;
      }
      if (answer.status < 200 || answer.status >= 300) return noUsage(`Cursor did not report usage (HTTP ${answer.status}).`);
      const limits = cursorLimits(answer.body);
      return { limits, usageNote: limits.length ? null : "Cursor reports no usage allowance for this account." };
    }
  } catch (error) {
    return noUsage(`Cursor did not answer about usage: ${(error instanceof Error ? error.message : String(error)).slice(0, 120)}`);
  }
  if (stale || refused) return noUsage("Cursor's sign-in here has expired. Run cursor-agent (or open Cursor) once on this computer and its usage shows again.");
  return noUsage("No Cursor sign-in Ensemble can read on this computer. Sign in with `cursor-agent login` or the Cursor app.");
}

export function forgetKeychainRefusalForTests(): void {
  keychainRefused = false;
}
