/**
 * OpenCode Go's plan usage (docs/30 §8.1): OpenCode's Go subscription reports its 5-hour, weekly and
 * monthly allowance at `opencode.ai/zen/go/v1/usage` to a request signed with the Go key OpenCode keeps
 * (`auth.json`, or OpenCode 2's own database), or `OPENCODE_API_KEY`. After T3 Code (`usageLimits.ts` in
 * provider-opencode, pingdotgg/t3code, MIT License, Copyright (c) 2026 T3 Tools Inc.). OpenCode signed in
 * to other providers (Claude, ChatGPT, Copilot) uses their plans, whose usage shows with those agents.
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { UsageWindow } from "@ensemble/shared-types";
import { askVendor, clampPercent, isoTime, noUsage, numberOf, record, sqliteRow, type UsageReading } from "./usage-signin.js";

const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const CONSOLE = "https://opencode.ai/console";

/** A key OpenCode 2 keeps in its database for OpenCode's own service; one for a self-hosted console is not. */
export function storedGoKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const row = record(JSON.parse(value));
    if (row.type !== "key" || typeof row.key !== "string" || !row.key.trim()) return null;
    const server = record(row.metadata).server;
    if (typeof server === "string") {
      const url = new URL(server);
      if (`${url.origin}${url.pathname.replace(/\/+$/, "")}` !== CONSOLE) return null;
    }
    return row.key.trim();
  } catch {
    return null;
  }
}

/** Every Go key OpenCode would use here, the stored ones first. */
export async function openCodeGoKeys(env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<string[]> {
  const data = env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
  const auth = record(await readFile(join(data, "opencode", "auth.json"), "utf8").then((text) => JSON.parse(text) as unknown, () => ({})));
  const go = record(auth["opencode-go"]);
  const fromFile = go.type === "api" && typeof go.key === "string" ? go.key.trim() : "";
  const database = env.OPENCODE_DB ?? "opencode.db";
  const stored = database === ":memory:" ? [] : await Promise.all(["opencode", "opencode-go"].map(async (integration) => storedGoKey((await sqliteRow(resolve(data, "opencode", database), "SELECT value FROM credential WHERE integration_id = ? AND active IS NOT 0 ORDER BY active DESC, time_created DESC, id DESC LIMIT 1", integration))?.value)));
  return [...new Set([...stored, fromFile || env.OPENCODE_API_KEY?.trim() || ""].filter((key): key is string => Boolean(key)))];
}

/** OpenCode Go's answer as its 5-hour, weekly and monthly windows. */
export function openCodeGoLimits(body: unknown): UsageWindow[] {
  const usage = record(record(body).usage);
  const windows: UsageWindow[] = [];
  for (const [id, label, kind, minutes] of [["rolling", "5-hour limit", "session", 300], ["weekly", "Weekly limit", "weekly", 7 * 24 * 60], ["monthly", "Monthly limit", "monthly", 0]] as const) {
    const row = record(usage[id]);
    const percent = numberOf(row.percent);
    if (percent === null) continue;
    const resetsAt = isoTime(row.resetsAt);
    windows.push({ id, label, kind, usedPercent: clampPercent(percent), ...(minutes ? { minutes } : {}), ...(resetsAt ? { resetsAt } : {}) });
  }
  return windows;
}

export async function openCodeUsage(env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<UsageReading> {
  const keys = await openCodeGoKeys(env, home).catch(() => []);
  if (!keys.length) return noUsage("OpenCode reports plan usage only for an OpenCode Go plan. Other providers' usage shows with their own agents.");
  try {
    let answer = await askVendor(USAGE_URL, { headers: { Authorization: `Bearer ${keys[0]}`, Accept: "application/json" } });
    for (const key of keys.slice(1)) {
      if (answer.status !== 401 && answer.status !== 403) break;
      answer = await askVendor(USAGE_URL, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
    }
    // A Zen key without a Go subscription.
    if (answer.status === 403) return noUsage("This OpenCode key has no Go plan, so it has no plan usage to show.");
    if (answer.status === 401) return noUsage("OpenCode refused its stored key. Sign in again with `opencode auth login`.");
    if (answer.status < 200 || answer.status >= 300) return noUsage(`OpenCode did not report usage (HTTP ${answer.status}).`);
    const limits = openCodeGoLimits(answer.body);
    return { limits, plan: "Go", usageNote: limits.length ? null : "OpenCode Go reports no usage limit for this key." };
  } catch (error) {
    return noUsage(`OpenCode did not answer about usage: ${(error instanceof Error ? error.message : String(error)).slice(0, 120)}`);
  }
}
