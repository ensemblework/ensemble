/**
 * How much of the person's own AI plans is used (docs/30 §8.1): the plan's usage windows as each
 * agent or its vendor reports them, what one run used of them, and how much of a window went
 * through Ensemble's runs. Shared by the computer that reads them, the web that keeps them and the
 * Hub that shows them.
 */
import { z } from "zod";
import { SUBSCRIPTION_PROVIDERS, UsageWindow, type SubscriptionProvider, type UsageKind } from "./subscriptions.js";

/**
 * The computer-side protocol for reading the plans' usage on its own (capabilities `agentUsage`): 1 takes
 * the `agents.usage` frame (usage only, without the whole agent check) and reports each run's readings.
 */
export const AGENT_USAGE_API = 1;

const DAY = 24 * 60;
const WEEK = 7 * DAY;
/** The shortest billing month. */
const MONTH = 28 * DAY;

/** What a window is, from its own `kind` or else its length. */
export function usageKind(window: Pick<UsageWindow, "kind" | "minutes">): UsageKind {
  if (window.kind) return window.kind;
  const minutes = window.minutes ?? 0;
  if (!minutes) return "other";
  if (minutes >= MONTH) return "monthly";
  if (minutes >= WEEK) return "weekly";
  if (minutes >= DAY) return "daily";
  return "session";
}

/** "5h", "day", "wk", "mo": a window's name where there is room for a few letters only. */
export function usageShortLabel(window: Pick<UsageWindow, "kind" | "minutes" | "scope">): string {
  const kind = usageKind(window);
  const base = kind === "session" ? (window.minutes && window.minutes % 60 === 0 ? `${window.minutes / 60}h` : "session") : kind === "daily" ? "day" : kind === "weekly" ? "wk" : kind === "monthly" ? "mo" : "";
  if (window.scope) return base ? `${window.scope} ${base}` : window.scope;
  return base || "plan";
}

/** The vendor's own usage page, where the person can read the same figures (or the ones Ensemble cannot). */
export const USAGE_PAGES: Record<SubscriptionProvider, string | null> = {
  "claude-code": "https://claude.ai/settings/usage",
  codex: "https://chatgpt.com/codex/settings/usage",
  "cursor-agent": "https://cursor.com/dashboard?tab=usage",
  "copilot-cli": "https://github.com/settings/billing",
  "grok-cli": null,
  opencode: null,
  "gemini-cli": null,
  antigravity: null,
  "mistral-vibe": null,
  "qwen-code": null,
  "kimi-code": null,
};

/** A run's plan usage: the agent's readings of the plan right before the run and right after it. */
export const RunPlanUsage = z.object({
  agent: z.enum(SUBSCRIPTION_PROVIDERS),
  /** The account the agent was signed in with, when it names one (Copilot's GitHub login), so a plan counts only its own runs. */
  account: z.string().min(1).max(120).optional(),
  before: z.array(UsageWindow).max(12),
  after: z.array(UsageWindow).max(12),
  startedAt: z.string().max(40),
  endedAt: z.string().max(40),
});
export type RunPlanUsage = z.infer<typeof RunPlanUsage>;

/** A run's readings as kept on its job (`evidence.planUsage`); anything else is null. */
export function runPlanUsageOf(value: unknown): RunPlanUsage | null {
  const parsed = RunPlanUsage.safeParse(value);
  return parsed.success && parsed.data.after.length ? parsed.data : null;
}

/** Reset times this far apart are the same period: some vendors move theirs by seconds between readings. */
const SAME_PERIOD_MS = 15 * 60_000;

/** Whether two readings of a window are in the same period: their reset times agree, or neither says. */
export function samePeriod(a: string | undefined, b: string | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const left = Date.parse(a);
  const right = Date.parse(b);
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= SAME_PERIOD_MS;
}

/** What a run used of one window. */
export type UsageChange = {
  id: string;
  label: string;
  kind: UsageKind;
  scope?: string;
  /** Percentage points of the window. */
  points: number;
  /** The window started over during the run: `points` counts from its new start only. */
  startedOver: boolean;
  /** Counted use (Copilot's premium requests or AI credits), when the vendor counts. */
  used?: number;
  unit?: string;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

/** One window's use between two readings, or null when the two readings are not comparable. */
function change(before: UsageWindow | undefined, after: UsageWindow): Omit<UsageChange, "id" | "label" | "kind" | "scope"> {
  const continued = before && samePeriod(before.resetsAt, after.resetsAt) && after.usedPercent + 0.5 >= before.usedPercent;
  const points = continued ? Math.max(0, after.usedPercent - before.usedPercent) : after.usedPercent;
  const counted = typeof after.used === "number" ? (continued ? (typeof before?.used === "number" ? Math.max(0, after.used - before.used) : undefined) : after.used) : undefined;
  return { points: round1(points), startedOver: Boolean(before) && !continued, ...(counted !== undefined ? { used: counted } : {}), ...(after.unit ? { unit: after.unit } : {}) };
}

/** What a run used of each window it has both readings of, in the order the agent reports them. */
export function usageChanges(usage: Pick<RunPlanUsage, "before" | "after">): UsageChange[] {
  return usage.after.flatMap((after) => {
    const before = usage.before.find((row) => row.id === after.id);
    if (!before) return [];
    return [{ id: after.id, label: after.label, kind: usageKind(after), ...(after.scope ? { scope: after.scope } : {}), ...change(before, after) }];
  });
}

/** A finished run's readings, for `ensembleShare`. */
export type RunUsageSpan = Pick<RunPlanUsage, "before" | "after" | "startedAt" | "endedAt">;

/**
 * How much of a window's current period went through Ensemble's runs: runs that overlap in time are
 * taken together once (their earliest reading before and their latest after), so two runs at the same
 * time are not counted twice. Null when the window has no reset time to tell its period by.
 */
export function ensembleShare(current: UsageWindow, runs: readonly RunUsageSpan[]): { points: number; used?: number; runs: number } | null {
  if (!current.resetsAt) return null;
  const spans = runs
    .map((run) => ({ start: Date.parse(run.startedAt), end: Date.parse(run.endedAt), before: run.before.find((row) => row.id === current.id), after: run.after.find((row) => row.id === current.id) }))
    .filter((run): run is { start: number; end: number; before: UsageWindow; after: UsageWindow } => Boolean(run.before && run.after && Number.isFinite(run.start) && Number.isFinite(run.end) && samePeriod(run.after.resetsAt, current.resetsAt)))
    .sort((a, b) => a.start - b.start);
  let points = 0;
  let used = 0;
  let counted = false;
  let groups = 0;
  for (let index = 0; index < spans.length; ) {
    const group = [spans[index]!];
    let end = spans[index]!.end;
    for (index += 1; index < spans.length && spans[index]!.start < end; index += 1) {
      group.push(spans[index]!);
      end = Math.max(end, spans[index]!.end);
    }
    groups += 1;
    const latest = group.reduce((top, run) => (run.after.usedPercent > top.after.usedPercent ? run : top));
    const fromPeriod = group.filter((run) => samePeriod(run.before.resetsAt, current.resetsAt));
    // A group whose first reading was in the period before: what it used counts from the window's start.
    const earliest = fromPeriod.length === group.length ? group.reduce((low, run) => (run.before.usedPercent < low.before.usedPercent ? run : low)) : null;
    points += Math.max(0, latest.after.usedPercent - (earliest?.before.usedPercent ?? 0));
    if (typeof latest.after.used === "number") {
      counted = true;
      used += Math.max(0, latest.after.used - (earliest ? (earliest.before.used ?? latest.after.used) : 0));
    }
  }
  if (!groups) return { points: 0, runs: 0 };
  return { points: round1(Math.min(points, current.usedPercent)), ...(counted ? { used: Math.min(used, current.used ?? used) } : {}), runs: spans.length };
}

/** The window to show when there is room for one: the most used, the plan-wide one first on a tie. */
export function tightestWindow<T extends Pick<UsageWindow, "usedPercent" | "scope">>(windows: readonly T[]): T | null {
  return windows.reduce<T | null>((top, window) => (!top || window.usedPercent > top.usedPercent || (window.usedPercent === top.usedPercent && !window.scope && top.scope) ? window : top), null);
}

/**
 * The plan-wide windows in the order the person reads them, for a short line: the session, then the
 * week, then the month (Orca's status bar: "42% 2h 48m · 59% 4d 6h"). Windows for one model come after.
 */
export function headlineWindows<T extends Pick<UsageWindow, "kind" | "minutes" | "scope">>(windows: readonly T[]): T[] {
  const order: Record<UsageKind, number> = { session: 0, daily: 1, weekly: 2, monthly: 3, other: 4 };
  return [...windows].sort((a, b) => Number(Boolean(a.scope)) - Number(Boolean(b.scope)) || order[usageKind(a)] - order[usageKind(b)]);
}
