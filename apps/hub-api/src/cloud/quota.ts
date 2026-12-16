/**
 * Cloud allowances apart from the agents' plan limits (docs/43): GitHub Actions minutes for Copilot's cloud agent and
 * Cursor's on-demand spend limit for its cloud agents, read where the vendor has an official API for them, with a
 * sign-in the person gave (a GitHub token or gh's own sign-in, the person's GitHub connection, a Cursor API key). A
 * vendor that does not report one (a token without billing access, a key that is not a team admin's) leaves it absent:
 * never zero, and it never blocks a run. Also: a vendor's refusal for a used-up allowance, as one sentence.
 */
import { cloudQuotaText, type CloudAgent, type UsageWindow } from "@ensemble/shared-types";

const GITHUB = "https://api.github.com";
const CURSOR = "https://api.cursor.com";
const TIMEOUT_MS = 15_000;

/** Actions minutes a personal GitHub plan includes each month (docs.github.com, "GitHub Actions billing"). */
export const ACTIONS_INCLUDED: Record<string, number> = { free: 2000, pro: 3000 };

/** The first moment of next month in UTC: when GitHub's monthly allowances start over. */
export function nextMonthStart(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * This month's Actions minutes from GitHub's billing usage: the summary (`grossQuantity`, `netQuantity`) or the usage
 * report (`quantity`, with paid minutes worked out from `netAmount`). Null when it lists no Actions use in a shape it knows.
 */
export function actionsMinutesUsed(body: unknown): { minutes: number; paid: number } | null {
  const items = body && typeof body === "object" ? (body as { usageItems?: unknown }).usageItems : null;
  if (!Array.isArray(items)) return null;
  let minutes = 0;
  let paid = 0;
  for (const row of items) {
    const item = (row ?? {}) as Record<string, unknown>;
    if (!/^actions$/i.test(String(item.product ?? "")) || !/^minutes?$/i.test(String(item.unitType ?? ""))) continue;
    if (typeof item.grossQuantity === "number") {
      minutes += num(item.grossQuantity);
      paid += num(item.netQuantity);
    } else {
      minutes += num(item.quantity);
      const price = num(item.pricePerUnit);
      paid += price ? num(item.netAmount) / price : 0;
    }
  }
  return { minutes: Math.round(minutes), paid: Math.round(paid) };
}

/**
 * The Actions minutes window for Copilot's cloud agent. The allowance is the plan's included minutes; with paid minutes
 * on the bill it is past them and still going (`stops` unset). With none, GitHub stops the agent at 100% until the
 * month starts over. Unknown plan and no paid minutes: nothing to measure against, so nothing is reported.
 */
export function actionsMinutesWindow(used: { minutes: number; paid: number }, plan: string | null, now = new Date()): UsageWindow | null {
  const included = ACTIONS_INCLUDED[(plan ?? "").toLowerCase()] ?? (used.paid > 0 ? used.minutes - used.paid : null);
  if (!included || included <= 0) return null;
  const percent = Math.min(100, Math.round((used.minutes / included) * 1000) / 10);
  return {
    id: "actions-minutes",
    label: "Actions minutes",
    usedPercent: used.paid > 0 ? 100 : percent,
    resetsAt: nextMonthStart(now),
    kind: "monthly",
    used: used.minutes,
    limit: included,
    unit: "minutes",
    ...(used.paid > 0 ? {} : { stops: true }),
  };
}

async function githubGet(token: string, path: string): Promise<unknown> {
  const response = await fetch(`${GITHUB}${path}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", "user-agent": "Ensemble" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response.json();
}

/**
 * Copilot's cloud allowance for the account a GitHub token signs in as: this month's Actions minutes, from GitHub's billing
 * usage API. That needs the token to read the account's plan (a fine-grained token with Plan read, or a classic one with the
 * user scope); without it, or for an account GitHub keeps on its older billing, the result is undefined (not reported).
 * Minutes of a repository an organization owns count against the organization's, which this does not read.
 */
export async function copilotCloudLimits(token: string, now = new Date()): Promise<UsageWindow[] | undefined> {
  try {
    const me = (await githubGet(token, "/user")) as { login?: unknown; plan?: { name?: unknown } | null };
    const login = typeof me.login === "string" ? me.login : null;
    if (!login) return undefined;
    const plan = typeof me.plan?.name === "string" ? me.plan.name : null;
    const when = `year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`;
    const user = encodeURIComponent(login);
    const body = await githubGet(token, `/users/${user}/settings/billing/usage/summary?product=Actions&${when}`).catch(() => githubGet(token, `/users/${user}/settings/billing/usage?${when}`));
    const used = actionsMinutesUsed(body);
    const window = used ? actionsMinutesWindow(used, plan, now) : null;
    return window ? [window] : undefined;
  } catch {
    return undefined;
  }
}

type CursorSpendRow = Record<string, unknown>;

/**
 * The on-demand spend window for one Cursor account from the Admin API's `POST /teams/spend`: its spend in cents against
 * its own hard limit, else the team's per-member monthly limit (dollars). Null with no row for the account or no limit set.
 */
export function cursorSpendWindow(body: unknown, email: string, now = new Date()): UsageWindow | null {
  const value = (body ?? {}) as { teamMemberSpend?: unknown; spend?: unknown; subscriptionCycleStart?: unknown };
  const rows = (Array.isArray(value.teamMemberSpend) ? value.teamMemberSpend : Array.isArray(value.spend) ? value.spend : []) as CursorSpendRow[];
  const mine = rows.find((row) => String(row.email ?? row.userEmail ?? "").toLowerCase() === email.toLowerCase());
  if (!mine) return null;
  const limit = num(mine.hardLimitOverrideDollars) || num(mine.monthlyLimitDollars) || num(mine.hardLimit);
  if (!limit) return null;
  const spent = num(mine.spendCents) / 100;
  const start = typeof value.subscriptionCycleStart === "number" || typeof value.subscriptionCycleStart === "string" ? new Date(value.subscriptionCycleStart) : null;
  let resetsAt: string | undefined;
  if (start && !Number.isNaN(start.getTime())) {
    const next = new Date(start);
    while (next.getTime() <= now.getTime()) next.setUTCMonth(next.getUTCMonth() + 1);
    resetsAt = next.toISOString();
  }
  return {
    id: "cursor-spend",
    label: "On-demand spend",
    usedPercent: Math.min(100, Math.round((spent / limit) * 1000) / 10),
    ...(resetsAt ? { resetsAt } : {}),
    kind: "monthly",
    used: Math.round(spent * 100) / 100,
    limit,
    unit: "dollars",
    stops: true,
  };
}

/**
 * Cursor's cloud allowance for the account a Cursor key belongs to: its on-demand spend against its spend limit, from
 * Cursor's Admin API. Only a team admin's key may read it; any other key, a personal plan, or no limit set leaves it
 * undefined (not reported).
 */
export async function cursorCloudLimits(key: string, email: string | null, now = new Date()): Promise<UsageWindow[] | undefined> {
  if (!email) return undefined;
  try {
    const response = await fetch(`${CURSOR}/teams/spend`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, "content-type": "application/json" },
      body: JSON.stringify({ searchTerm: email }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    if (!response.ok) return undefined;
    const window = cursorSpendWindow(await response.json(), email, now);
    return window ? [window] : undefined;
  } catch {
    return undefined;
  }
}

/** What a vendor says when an allowance is used up, by agent: Actions minutes and AI credits, spend limits, usage limits. */
const QUOTA_WORDS: Record<CloudAgent, RegExp> = {
  codex: /usage limit|rate limit reached|out of (?:credits|usage)|quota/i,
  "copilot-cli": /spending limit|budget|actions minutes|minutes? (?:quota|limit)|account payments|premium requests?|ai credits?|quota|\(402\)|answered 402/i,
  "cursor-agent": /spend(?:ing)? limit|usage limit|on-demand|out of (?:credits|usage)|quota|payment required|\(402\)|answered 402/i,
  "claude-code": /usage limit|limit reached|out of (?:credits|usage)|quota/i,
};

/** The allowance a refusal names, as a window's label. */
function quotaLabel(agent: CloudAgent, message: string): string {
  if (agent === "copilot-cli") return /premium request|ai credit/i.test(message) ? "Copilot AI credits" : "Actions minutes";
  if (agent === "cursor-agent") return "On-demand spend";
  if (agent === "codex") return "your ChatGPT plan's Codex usage";
  return "your Claude plan's usage";
}

/**
 * A vendor's refusal for a used-up allowance as one sentence and what to do, in place of the vendor's own output:
 * "Copilot cloud is out of Actions minutes until January 1. Wait for it to start over, or raise your Actions budget …".
 * The day is the one the computer's last check reported (`limits`), else GitHub's next month for Copilot. Null for any
 * other failure, which keeps the vendor's own words.
 */
export function cloudQuotaFailure(agent: CloudAgent, message: string, limits: UsageWindow[] | undefined, now = new Date()): string | null {
  if (!QUOTA_WORDS[agent].test(message)) return null;
  const reported = limits?.find((window) => window.resetsAt && new Date(window.resetsAt).getTime() > now.getTime())?.resetsAt;
  return cloudQuotaText(agent, { label: quotaLabel(agent, message), resetsAt: reported ?? (agent === "copilot-cli" ? nextMonthStart(now) : undefined) });
}
