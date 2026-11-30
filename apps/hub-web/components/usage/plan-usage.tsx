"use client";

/**
 * The person's AI plans' usage (docs/30 §8.1, docs/02): each plan's windows with how much is used,
 * when each starts over and how much went through Ensemble, laid out as Orca's usage roster (MIT,
 * Copyright (c) 2026 Lovecast Inc.). The Agents tab shows a strip at the foot of its sessions that
 * opens the roster; Metrics shows the plans as cards; a run shows what it used.
 */
import { RefreshCw, SquareArrowOutUpRight } from "lucide-react";
import Link from "next/link";
import { SUBSCRIPTION_INFO, type SubscriptionProvider } from "@ensemble/shared-types";
import { ProviderLogo, modelBrand } from "@/components/connectors/provider-logo";
import { InfoTip, Popover, Skeleton, Spinner, cx } from "@/components/ui";
import type { PlanUsage, PlanUsageWindow, RunPlanUsage } from "@/lib/api";
import { relative } from "@/lib/format";
import { barWindow, countText, percentText, resetIn, resetWhen, summaryWindows, useNow, usePlanUsage, usageTone, type UsageTone } from "@/lib/plan-usage";

const FILL: Record<UsageTone, string> = { ok: "bg-accent", warn: "bg-warn", danger: "bg-danger" };
const TEXT: Record<UsageTone, string> = { ok: "", warn: "text-warn", danger: "text-danger" };

const ABOUT_USAGE =
  "Each AI app on your computer reports its own plan's usage: Claude, ChatGPT (Codex) and GitHub Copilot say it themselves; for Cursor, Grok, Kimi and OpenCode Go, Ensemble asks the vendor with the sign-in that app keeps on your computer, which never leaves it. Through Ensemble counts the agent runs Ensemble started (tasks, Code threads, Ensemble Node sessions), from the app's own readings before and after each run.";

/** The plan's mark, or its initial for a vendor without one here. */
export function PlanMark({ id, size = 18 }: { id: SubscriptionProvider; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-panel" style={{ width: size, height: size }} aria-hidden>
      {modelBrand(null, id) ? <ProviderLogo id={id} size={Math.round(size * 0.66)} /> : <span className="text-[10px] font-semibold text-ink">{SUBSCRIPTION_INFO[id].label.slice(0, 1)}</span>}
    </span>
  );
}

/** "Max", "Plus", "Pro plus" from what the agent reports ("max", "pro_plus"). */
export function planName(plan: string): string {
  const words = plan.replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : plan;
}

/** A window's bar: the used share in the window's tone, the part through Ensemble drawn solid and the rest lighter. */
export function UsageMeter({ percent, ensemble = null, label, className }: { percent: number; ensemble?: number | null; label: string; className?: string }) {
  const used = Math.min(100, Math.max(0, percent));
  const tone = usageTone(used);
  const share = ensemble && ensemble > 0 ? Math.min(used, ensemble) : 0;
  return (
    <span className={cx("relative block overflow-hidden rounded-full bg-[var(--line-strong)]", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)}>
      <span className={cx("absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 motion-reduce:transition-none", FILL[tone], share > 0 && "opacity-50")} style={{ width: `${used}%` }} />
      {share ? <span className={cx("absolute inset-y-0 left-0 rounded-full", FILL[tone])} style={{ width: `${share}%` }} data-usage-ensemble /> : null}
    </span>
  );
}

/** One window: its name and percentage, the bar, when it starts over, and how much went through Ensemble. */
export function PlanWindowRow({ window, now }: { window: PlanUsageWindow; now: number }) {
  const tone = usageTone(window.usedPercent);
  const left = resetIn(window.resetsAt, now);
  const when = resetWhen(window.resetsAt, now);
  const count = countText(window);
  const through = window.ensemble && window.ensemble.points > 0 ? window.ensemble.points : 0;
  return (
    <div data-usage-window={window.id}>
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className="min-w-0 truncate text-muted">{window.label}</span>
        <span className={cx("shrink-0 font-medium tabular-nums", TEXT[tone])}>{percentText(window.usedPercent)}</span>
      </div>
      <UsageMeter className="mt-1 h-1.5" percent={window.usedPercent} ensemble={through} label={`${window.label}: ${percentText(window.usedPercent)} used`} />
      <div className="mt-1 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-[11px] text-faint">
        <span>{left ? (left === "now" ? "Starts over now" : `Resets in ${left}${when ? ` · ${when}` : ""}`) : (count ?? "")}</span>
        {through ? <span data-usage-through>{percentText(through)} through Ensemble</span> : null}
      </div>
      {count && left ? <div className="text-[11px] text-faint">{count}</div> : null}
    </div>
  );
}

/** One plan: its name and tier, each window, or why there are none with the vendor's own page. */
export function PlanCard({ plan, now, framed = false, showComputer = false }: { plan: PlanUsage; now: number; framed?: boolean; showComputer?: boolean }) {
  const soonest = plan.windows
    .map((window) => window.resetsAt)
    .filter((at): at is string => typeof at === "string" && Date.parse(at) > now)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  return (
    <section className={cx("min-w-0", framed && "tile rounded-xl bg-raised p-3.5")} data-plan={plan.agent} aria-label={`${plan.label} usage`}>
      <header className="flex items-center gap-2">
        <PlanMark id={plan.agent} size={22} />
        <span className="min-w-0 truncate text-[13px] font-medium">
          {plan.label}
          {plan.plan ? <span className="font-normal text-muted"> · {planName(plan.plan)}</span> : null}
        </span>
        {soonest && plan.windows.length > 1 ? <span className="ml-auto shrink-0 text-[11px] text-faint">Next reset in {resetIn(soonest, now)}</span> : null}
      </header>
      {plan.windows.length ? (
        <div className="mt-2.5 space-y-2.5">
          {plan.windows.map((window) => (
            <PlanWindowRow key={window.id} window={window} now={now} />
          ))}
        </div>
      ) : (
        <p className="mt-1.5 text-[12px] text-muted" data-plan-note>
          {plan.note ?? "No usage reported yet."}
        </p>
      )}
      {(showComputer && plan.checkedAt) || (!plan.windows.length && plan.usagePage) ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-faint">
          {showComputer && plan.checkedAt ? <span>{plan.computer.name} · checked {relative(plan.checkedAt)}</span> : null}
          {!plan.windows.length && plan.usagePage ? (
            <a href={plan.usagePage} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
              {plan.label}&apos;s usage page <SquareArrowOutUpRight size={10} aria-hidden />
            </a>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

function newestCheck(plans: readonly PlanUsage[]): string | null {
  const times = plans.map((plan) => plan.checkedAt).filter((at): at is string => Boolean(at));
  return times.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

function RefreshButton({ busy, onClick, label = "Read the plans' usage again" }: { busy: boolean; onClick: () => void; label?: string }) {
  return (
    <button type="button" className="icon-btn h-7 w-7 shrink-0" aria-label={label} title={label} onClick={onClick} disabled={busy} data-testid="plan-usage-refresh">
      {busy ? <Spinner size={13} /> : <RefreshCw size={13} aria-hidden />}
    </button>
  );
}

/** The roster the Agents tab's strip opens: every plan on that computer, the most used first. */
function PlanUsageRoster({ usage, now }: { usage: ReturnType<typeof usePlanUsage>; now: number }) {
  const plans = usage.data?.plans ?? [];
  const checked = newestCheck(plans);
  return (
    <div className="py-1" aria-label="Plan usage" data-testid="plan-usage-roster">
      <div className="flex items-center gap-1.5 px-3 pb-1.5 pt-1">
        <span className="text-[12.5px] font-medium">Plan usage</span>
        <span className="flex-1" />
        {checked ? <span className="text-[11px] text-faint">Checked {relative(checked)}</span> : null}
        <RefreshButton busy={usage.refreshing} onClick={() => void usage.refresh()} />
      </div>
      <div className="divide-y divide-[var(--line)]">
        {plans.map((plan) => (
          <div key={`${plan.agent}:${plan.computer.id}`} className="px-3 py-2.5">
            <PlanCard plan={plan} now={now} />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-[var(--line)] px-3 pt-2 text-[11.5px]">
        <Link href="/metrics" className="text-accent hover:underline">
          All plans in Metrics
        </Link>
        <InfoTip label="About plan usage" text={ABOUT_USAGE} />
      </div>
    </div>
  );
}

/** "42% 2h 48m · 59% 4d 6h": a plan's session and week, each with the time until it starts over. */
function summaryText(plan: PlanUsage, now: number): string {
  return summaryWindows(plan.windows)
    .map((window) => [percentText(window.usedPercent), resetIn(window.resetsAt, now)].filter(Boolean).join(" "))
    .join(" · ");
}

function summaryLabel(plan: PlanUsage, now: number): string {
  return `${plan.label}: ${summaryWindows(plan.windows)
    .map((window) => `${percentText(window.usedPercent)} of the ${window.label.toLowerCase()}${window.resetsAt ? `, resets in ${resetIn(window.resetsAt, now)}` : ""}`)
    .join("; ")}`;
}

/**
 * The Agents tab's usage strip, at the foot of its sessions (Orca's status bar: mark, bar, "42% 2h 48m ·
 * 59% 4d 6h"), for the computer the tab shows. Opens the roster. Nothing shows while no plan reports usage.
 */
export function PlanUsageStrip({ deviceId }: { deviceId: string | null }) {
  const usage = usePlanUsage(deviceId);
  const now = useNow();
  const plans = (usage.data?.plans ?? []).filter((plan) => plan.windows.length);
  if (!plans.length) return null;
  const shown = plans.slice(0, 3);
  return (
    <Popover
      fill
      width={320}
      maxHeight={560}
      trigger={(open, toggle) => (
        <button
          type="button"
          className={cx("code-usage", open && "is-open")}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Plan usage. ${shown.map((plan) => summaryLabel(plan, now)).join(". ")}`}
          onClick={toggle}
          data-testid="plan-usage-strip"
        >
          {shown.map((plan) => {
            const bar = barWindow(plan.windows)!;
            return (
              <span key={`${plan.agent}:${plan.computer.id}`} className="code-usage-row" data-plan={plan.agent}>
                <PlanMark id={plan.agent} size={16} />
                <UsageMeter className="h-1 w-10 shrink-0" percent={bar.usedPercent} label={`${plan.label} ${bar.label}`} />
                <span className="min-w-0 truncate tabular-nums">{summaryText(plan, now)}</span>
              </span>
            );
          })}
          {plans.length > shown.length ? <span className="code-usage-more">+{plans.length - shown.length} more</span> : null}
        </button>
      )}
    >
      {() => <PlanUsageRoster usage={usage} now={now} />}
    </Popover>
  );
}

const PLAN_AGENTS = new Set<string>(Object.keys(SUBSCRIPTION_INFO));

/** Metrics' plans: every plan on the person's computers as a card, or the one the provider filter names. */
export function PlanUsageSection({ provider }: { provider: string }) {
  const scoped = provider !== "all";
  const usage = usePlanUsage(null, { enabled: !scoped || PLAN_AGENTS.has(provider) });
  const now = useNow();
  if (scoped && !PLAN_AGENTS.has(provider)) return null;
  const all = usage.data?.plans ?? [];
  const plans = scoped ? all.filter((plan) => plan.agent === provider) : all;
  if (usage.data && !plans.length) return null;
  if (!usage.data && !usage.isLoading) return null;
  const computers = new Set(plans.map((plan) => plan.computer.id));
  const checked = newestCheck(plans);
  return (
    <section className="tile rounded-xl bg-panel p-5" aria-label="Your AI plans" data-testid="plan-usage-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          Your AI plans
          <InfoTip label="About plan usage" text={ABOUT_USAGE} />
        </h2>
        <div className="flex items-center gap-2 text-xs text-muted">
          {checked ? <span>Checked {relative(checked)}</span> : null}
          <RefreshButton busy={usage.refreshing} onClick={() => void usage.refresh()} />
        </div>
      </div>
      {!usage.data ? (
        <Skeleton className="mt-4 h-28 w-full rounded-xl" />
      ) : (
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard key={`${plan.agent}:${plan.computer.id}`} plan={plan} now={now} framed showComputer={computers.size > 1} />
          ))}
        </div>
      )}
    </section>
  );
}

/** "5-hour 3% · Weekly 1%", "6 premium requests": what one run used of its plan. */
export function runUsageText(usage: RunPlanUsage): string {
  return usage.changes
    .map((change) => {
      const name = change.label.replace(/ limit$/i, "");
      const amount = typeof change.used === "number" && change.unit ? `${change.used.toLocaleString()} ${change.unit}` : `${name} ${percentText(change.points)}`;
      return change.startedOver ? `${amount} since it reset` : amount;
    })
    .join(" · ");
}
