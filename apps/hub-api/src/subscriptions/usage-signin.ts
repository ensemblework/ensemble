/**
 * What the sign-in based usage readers share (docs/30 §8.1): Cursor's, Grok Build's, Kimi Code's and
 * OpenCode Go's plans report their usage only to a request signed with the person's own sign-in, so
 * this computer reads the token the agent stored and asks the vendor's own usage endpoint, as T3 Code
 * and Orca do. The token is only read: never written, refreshed, logged or sent anywhere but that
 * vendor; only the percentages and reset times leave the computer.
 */
import type { UsageWindow } from "@ensemble/shared-types";

/**
 * Whether this process reads plans' usage from vendors and around runs: always, except in this repository's
 * own tests (`NODE_TEST_CONTEXT`), whose stand-in agents and test homes have none, unless one turns it on
 * (`ENSEMBLE_PLAN_USAGE=on`).
 */
export function readsPlanUsage(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENSEMBLE_PLAN_USAGE === "on" || !env.NODE_TEST_CONTEXT;
}

/** One agent's plan usage as this computer read it, or why there is none. */
export type UsageReading = {
  limits: UsageWindow[];
  /** Why `limits` is empty, in words for the person. */
  usageNote: string | null;
  /** The plan the vendor names ("SuperGrok", "Go"), when it does. */
  plan?: string | null;
};

export const noUsage = (usageNote: string): UsageReading => ({ limits: [], usageNote });

const USAGE_TIMEOUT_MS = 10_000;

/** A vendor's answer: its status and its JSON body (null when it is not JSON). */
export type VendorAnswer = { status: number; body: unknown };

/**
 * Asks a vendor's usage endpoint with the person's token. A redirect is refused so the token never goes
 * to another address; a slow vendor gives up after 10 seconds.
 */
export async function askVendor(url: string, init: { method?: "GET" | "POST"; headers: Record<string, string>; body?: string }): Promise<VendorAnswer> {
  const response = await fetch(url, { method: init.method ?? "GET", headers: init.headers, body: init.body, redirect: "error", signal: AbortSignal.timeout(USAGE_TIMEOUT_MS) });
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: response.status, body: body ?? (text ? { text: text.slice(0, 500) } : null) };
}

/** A JSON Web Token's claims, unverified: only its expiry and subject are read. */
export function tokenClaims(token: string): { exp?: number; sub?: string } {
  const part = token.split(".")[1];
  if (!part) return {};
  try {
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as Record<string, unknown>;
    return { ...(typeof claims.exp === "number" ? { exp: claims.exp } : {}), ...(typeof claims.sub === "string" ? { sub: claims.sub } : {}) };
  } catch {
    return {};
  }
}

/** A token past its expiry (with a minute to spare); one without an expiry is tried. */
export function expired(expiresAtMs: number | null | undefined, now = Date.now()): boolean {
  return typeof expiresAtMs === "number" && Number.isFinite(expiresAtMs) && expiresAtMs - 60_000 <= now;
}

export const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** A number from a number or a numeric string. */
export function numberOf(value: unknown): number | null {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

/** An ISO time from an ISO string, epoch milliseconds or epoch seconds; null otherwise. */
export function isoTime(value: unknown): string | undefined {
  const number = numberOf(value);
  if (number !== null && number > 0) return new Date(number < 1e12 ? number * 1000 : number).toISOString();
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

export const clampPercent = (value: number): number => Math.min(100, Math.max(0, value));

type Sqlite = typeof import("node:sqlite");
let sqlite: Promise<Sqlite | null> | undefined;

/** One row of an agent's own SQLite file, read without writing to it; null when Node has no SQLite or the file cannot be read. */
export async function sqliteRow(path: string, sql: string, ...params: Array<string | number>): Promise<Record<string, unknown> | null> {
  const module = await (sqlite ??= import("node:sqlite").catch(() => null));
  if (!module) return null;
  let db: InstanceType<Sqlite["DatabaseSync"]> | undefined;
  try {
    db = new module.DatabaseSync(path, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 200");
    return (db.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // already closed
    }
  }
}

/** "5-hour limit", "Weekly limit", "Monthly limit" for a window this many minutes long. */
export function windowLabel(minutes: number | undefined): string {
  if (!minutes) return "Plan limit";
  if (minutes >= 28 * 24 * 60) return "Monthly limit";
  if (minutes >= 7 * 24 * 60) return "Weekly limit";
  if (minutes >= 24 * 60 && minutes % (24 * 60) === 0) return minutes === 24 * 60 ? "Daily limit" : `${minutes / (24 * 60)}-day limit`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour limit`;
  return `${minutes}-minute limit`;
}
