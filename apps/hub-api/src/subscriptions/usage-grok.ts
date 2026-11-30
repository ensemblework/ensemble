/**
 * Grok Build's plan usage (docs/30 §8.1): the billing endpoint `grok` itself reads, asked with the
 * sign-in `grok login` keeps in `auth.json` in Grok's home. Endpoint, headers and the choice of
 * sign-in follow Orca (`grok-fetcher.ts`, stablyai/orca, MIT License) and T3 Code (`usageLimits.ts` in
 * provider-grok, pingdotgg/t3code, MIT License, Copyright (c) 2026 T3 Tools Inc.).
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UsageKind, UsageWindow } from "@ensemble/shared-types";
import { askVendor, clampPercent, expired, isoTime, noUsage, numberOf, record, type UsageReading } from "./usage-signin.js";

const BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
/** xAI's own sign-in; other issuers in the file are older or another deployment's. */
const XAI_ISSUER = "https://auth.x.ai";
/** Settings that point Grok at another sign-in or endpoint: its own CLI knows which, Ensemble does not guess. */
const CUSTOM_AUTH = ["GROK_OIDC_ISSUER", "GROK_OIDC_CLIENT_ID", "GROK_OAUTH2_ISSUER", "GROK_AUTH_PROVIDER_COMMAND", "GROK_LOCAL_AUTH", "GROK_CLI_CHAT_PROXY_BASE_URL"];

type Entry = { key?: unknown; user_id?: unknown; expires_at?: unknown; auth_mode?: unknown };
export type GrokSignIn = { token: string; userId: string | null; expiresAtMs: number | null };

/** The sign-in Grok uses from its `auth.json`: xAI's own, a fresh one first; another issuer only when xAI's is absent. */
export function grokSignIn(text: string): GrokSignIn | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = record(JSON.parse(text));
  } catch {
    return null;
  }
  let preferredSeen = false;
  let stale: GrokSignIn | null = null;
  let other: GrokSignIn | null = null;
  for (const [issuer, value] of Object.entries(parsed)) {
    const preferred = issuer === XAI_ISSUER || issuer.startsWith(`${XAI_ISSUER}::`);
    preferredSeen ||= preferred;
    const entry = record(value) as Entry;
    if (typeof entry.key !== "string" || !entry.key || entry.auth_mode === "api_key") continue;
    const expires = typeof entry.expires_at === "string" ? Date.parse(entry.expires_at) : Number.NaN;
    const signIn = { token: entry.key, userId: typeof entry.user_id === "string" ? entry.user_id : null, expiresAtMs: Number.isFinite(expires) ? expires : null };
    if (preferred) {
      if (!expired(signIn.expiresAtMs)) return signIn;
      stale ??= signIn;
    } else other ??= signIn;
  }
  return stale ?? (preferredSeen ? null : other);
}

const PERIOD_KIND: Record<string, UsageKind> = { WEEKLY: "weekly", MONTHLY: "monthly", DAILY: "daily" };

/** Grok's billing answer as windows: its credit use in the current period, else its monthly spend against the limit. */
export function grokLimits(body: unknown): { limits: UsageWindow[]; plan: string | null } {
  const top = record(body);
  const config = Object.keys(record(top.config)).length ? record(top.config) : top;
  const period = record(config.currentPeriod);
  const type = typeof period.type === "string" ? period.type.replace(/^USAGE_PERIOD_TYPE_/, "") : "";
  const kind = PERIOD_KIND[type] ?? "other";
  const end = isoTime(period.end) ?? isoTime(config.billingPeriodEnd);
  const start = isoTime(period.start) ?? isoTime(config.billingPeriodStart);
  const minutes = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 60_000) : 0;
  const plan = typeof config.subscriptionTier === "string" && config.subscriptionTier.trim() ? config.subscriptionTier.trim().slice(0, 60) : null;
  let percent = numberOf(config.creditUsagePercent);
  const money = (value: unknown) => numberOf(record(value).val);
  const limit = money(config.monthlyLimit);
  const used = money(config.used);
  if (percent === null && limit !== null && limit > 0 && used !== null) {
    return { limits: [{ id: "monthly", label: "Monthly limit", kind: "monthly", usedPercent: clampPercent((used / limit) * 100), ...(end ? { resetsAt: end } : {}), ...(minutes > 0 ? { minutes } : {}) }], plan };
  }
  // Grok leaves a zero out while it still names the whole period.
  if (percent === null && (kind === "weekly" || kind === "monthly") && minutes > 0 && !((used ?? 0) > 0 || (money(config.onDemandUsed) ?? 0) > 0)) percent = 0;
  if (percent === null) return { limits: [], plan };
  const label = kind === "weekly" ? "Weekly limit" : kind === "monthly" ? "Monthly limit" : kind === "daily" ? "Daily limit" : "Plan limit";
  return { limits: [{ id: "credits", label, kind, usedPercent: clampPercent(percent), ...(end ? { resetsAt: end } : {}), ...(minutes > 0 ? { minutes } : {}) }], plan };
}

export async function grokUsage(env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<UsageReading> {
  if (CUSTOM_AUTH.some((name) => env[name]?.trim())) return noUsage("Grok is set up with its own sign-in service here, so Ensemble does not read its usage.");
  const grokHome = env.GROK_HOME?.trim() || join(home, ".grok");
  const text = await readFile(env.GROK_AUTH_PATH?.trim() || join(grokHome, "auth.json"), "utf8").catch(() => null);
  const signIn = text ? grokSignIn(text) : null;
  if (!signIn) return noUsage("Grok Build is not signed in here. Run `grok login`.");
  if (expired(signIn.expiresAtMs)) return noUsage("Grok's sign-in here has expired. Run grok once on this computer and its usage shows again.");
  try {
    const answer = await askVendor(BILLING_URL, { headers: { Authorization: `Bearer ${signIn.token}`, "X-XAI-Token-Auth": "xai-grok-cli", Accept: "application/json", ...(signIn.userId ? { "x-userid": signIn.userId } : {}) } });
    if (answer.status === 403 && JSON.stringify(answer.body ?? "").includes("privacy-mode")) return noUsage("Switch your xAI account to Privacy Mode to see Grok's usage.");
    if (answer.status === 401 || answer.status === 403) return noUsage("Grok refused its own sign-in. Run grok once on this computer.");
    if (answer.status < 200 || answer.status >= 300) return noUsage(`Grok did not report usage (HTTP ${answer.status}).`);
    const { limits, plan } = grokLimits(answer.body);
    return { limits, plan, usageNote: limits.length ? null : "Grok reports no usage limit for this account." };
  } catch (error) {
    return noUsage(`Grok did not answer about usage: ${(error instanceof Error ? error.message : String(error)).slice(0, 120)}`);
  }
}
