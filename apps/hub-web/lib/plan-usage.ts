"use client";

/**
 * Words and numbers for the person's AI plans' usage (docs/30 §8.1): reset times, percentages,
 * counts and what one run used, plus the query that keeps the readings fresh while a usage view
 * is open. Components: `components/usage/plan-usage.tsx`.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { headlineWindows, tightestWindow, type UsageWindow } from "@ensemble/shared-types";
import { api, type PlanUsage, type PlanUsageView } from "@/lib/api";

/** A reading older than this is read again when a usage view opens (as Orca refreshes a stale one when its window comes back). */
export const USAGE_STALE_MS = 5 * 60_000;
/** This browser asks one computer to read again at most this often. */
const ASK_GAP_MS = 2 * 60_000;
const asked = new Map<string, number>();

/** Used percentages at which a bar turns amber, then red (Orca's 80% and 90%). */
export const USAGE_WARN = 80;
export const USAGE_DANGER = 90;

export type UsageTone = "ok" | "warn" | "danger";

export function usageTone(percent: number): UsageTone {
  return percent >= USAGE_DANGER ? "danger" : percent >= USAGE_WARN ? "warn" : "ok";
}

/** "42%", "<1%" for a sliver, "0%". */
export function percentText(percent: number): string {
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

/** "2h 48m", "4d 6h", "35m", "now": how long until a window starts over; null when it does not say. */
export function resetIn(resetsAt: string | undefined | null, now = Date.now()): string | null {
  if (!resetsAt) return null;
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;
  if (at <= now) return "now";
  const minutes = Math.max(1, Math.floor((at - now) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours) return rest ? `${hours}h ${rest}m` : `${hours}h`;
  return `${rest}m`;
}

/** "today 4:30 PM", "tomorrow 9:00 AM", "Mon 4:30 PM", "1 Dec": when a window starts over, in this browser's time. */
export function resetWhen(resetsAt: string | undefined | null, now = Date.now()): string | null {
  if (!resetsAt) return null;
  const at = new Date(resetsAt);
  if (!Number.isFinite(at.getTime())) return null;
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(at) - day(new Date(now))) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  if (days > 1 && days < 7) return `${new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(at)} ${time}`;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(at);
}

const compact = (value: number) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value);

/** "538K of 1M AI credits": the counts a vendor reports with the window. */
export function countText(window: Pick<UsageWindow, "used" | "limit" | "unit">): string | null {
  if (typeof window.used !== "number") return null;
  const unit = window.unit ? ` ${window.unit}` : "";
  return typeof window.limit === "number" ? `${compact(window.used)} of ${compact(window.limit)}${unit}` : `${compact(window.used)}${unit} used`;
}

/** The plan-wide windows for a one-line summary (session, then week, then month), at most two. */
export function summaryWindows<T extends UsageWindow>(windows: readonly T[]): T[] {
  const plan = headlineWindows(windows).filter((window) => !window.scope);
  return (plan.length ? plan : [...windows]).slice(0, 2);
}

/** The window a plan's bar shows: its most used one. */
export const barWindow = <T extends Pick<UsageWindow, "usedPercent" | "scope">>(windows: readonly T[]): T | null => tightestWindow(windows);

/** The time, ticking each `everyMs`, for countdowns that stay right while a view is open. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** The oldest reading among a computer's plans, or null when it has none. */
function oldestReading(plans: readonly PlanUsage[], computer: string): number | null {
  const times = plans.filter((plan) => plan.computer.id === computer && plan.windows.length && plan.checkedAt).map((plan) => Date.parse(plan.checkedAt!));
  return times.length ? Math.min(...times) : null;
}

/**
 * The plans' usage on one computer (or all of them), refetched each minute. Readings older than
 * `USAGE_STALE_MS` are read again on a computer that reads usage on its own; `refresh` asks every
 * computer at once (an older one runs its whole agent check).
 */
export function usePlanUsage(deviceId: string | null | undefined, options: { enabled?: boolean } = {}) {
  const client = useQueryClient();
  const key = ["plan-usage", deviceId ?? "all"];
  const query = useQuery({ queryKey: key, queryFn: () => api.planUsage(deviceId), enabled: options.enabled !== false, refetchInterval: 60_000, staleTime: 20_000 });
  const [refreshing, setRefreshing] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const reread = useCallback(() => {
    // A computer reads, then its next heartbeat carries the reading.
    for (const delay of [5_000, 15_000, 35_000]) timers.current.push(window.setTimeout(() => void client.invalidateQueries({ queryKey: ["plan-usage"] }), delay));
  }, [client]);
  const ask = useCallback(
    async (ids: string[], force: boolean) => {
      const due = ids.filter((id) => force || Date.now() - (asked.get(id) ?? 0) > ASK_GAP_MS);
      if (!due.length) return;
      for (const id of due) asked.set(id, Date.now());
      await Promise.all(due.map((id) => api.refreshPlanUsage(id).catch(() => null)));
      reread();
    },
    [reread],
  );
  const data: PlanUsageView | undefined = query.data;
  useEffect(() => {
    if (!data) return;
    const stale = (data.computers ?? []).filter((computer) => {
      if (!computer.refresh) return false;
      const oldest = oldestReading(data.plans ?? [], computer.id);
      return oldest !== null && Date.now() - oldest > USAGE_STALE_MS;
    });
    if (stale.length) void ask(stale.map((computer) => computer.id), false);
  }, [data, ask]);
  const refresh = useCallback(async () => {
    if (!data?.computers?.length) return void query.refetch();
    setRefreshing(true);
    await ask(data.computers.map((computer) => computer.id), true);
    timers.current.push(window.setTimeout(() => setRefreshing(false), 15_000));
  }, [data, ask, query]);
  return { ...query, refresh, refreshing };
}
