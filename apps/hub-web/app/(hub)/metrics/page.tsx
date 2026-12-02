"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Info, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { INCLUDED_LABEL, INCLUDED_PROVIDER, includedModelName } from "@ensemble/shared-types";
import { PROVIDER_NAMES } from "@/components/connectors/provider-logo";
import { IncludedCreditsCard, IncludedLocalOnly } from "@/components/metrics/included-credits";
import { PlanUsageSection } from "@/components/usage/plan-usage";
import { Empty, InfoTip, PageToolbar, Skeleton, SkeletonRows, Spinner, cx } from "@/components/ui";
import { api, type MetricsSummary, type UsageCall } from "@/lib/api";
import { dateTime, plural, relative } from "@/lib/format";
import { useIncludedUsage } from "@/lib/included";
import { creditsShown } from "@/lib/usage-credits";
import { costText, spentText } from "@/lib/usage-cost";

const PROVIDERS: Record<string, string> = { ensemble: INCLUDED_LABEL, openai: "OpenAI", anthropic: "Anthropic", google: "Google", "claude-code": "Claude Code", codex: "Codex", "copilot-cli": "GitHub Copilot", "cursor-agent": "Cursor", copilot: "GitHub Copilot", cursor: "Cursor", ollama: "Ollama (local)", unknown: "Unreported provider" };
const providerName = (id: string) => PROVIDERS[id] ?? PROVIDER_NAMES[id] ?? id;
const modelName = (provider: string, model: string) => provider === INCLUDED_PROVIDER ? includedModelName(model) : model === "unknown" ? "Model not reported" : model;
const count = (value: number | null) => value == null ? "Not reported" : value.toLocaleString("en-US");
const PERIODS = [14, 30, 90] as const;

/** A day of the chart as people read it: "Mon 23", or "Mon 23 Nov" in full. Day keys are the person's own dates. */
function dayName(day: string, long = false): string {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", ...(long ? { month: "short" } : {}), timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** `credits`: a provider shown counts credits and reported some, so the chart can show them. */
function ActivityChart({ days, credits }: { days: MetricsSummary["days"]; credits: boolean }) {
  const cost = (day: MetricsSummary["days"][number]) => spentText(day, credits);
  const [chosen, setMode] = useState<"calls" | "tokensIn" | "tokensOut" | "credits">("calls");
  const mode = chosen === "credits" && !credits ? "calls" : chosen;
  const [selected, setSelected] = useState<string | null>(null);
  const peak = Math.max(1, ...days.map(day => day[mode] ?? 0));
  const current = days.find(day => day.day === selected);
  return <section className="tile rounded-xl bg-panel p-5" aria-label="Daily AI activity">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-sm font-semibold">Your AI activity</h2>
      <div className="flex flex-wrap gap-1 rounded-lg bg-raised p-1" aria-label="Chart measure">
        {([ ["calls", "Calls"], ["tokensIn", "Input tokens"], ["tokensOut", "Output tokens"], ...(credits ? [["credits", "Credits"]] as const : []) ] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)} className={cx("rounded-md px-2.5 py-1.5 text-xs", mode === key ? "bg-panel font-medium text-ink shadow-sm" : "text-muted hover:text-ink")}>{label}</button>)}
      </div>
    </div>
    {/* 90 bars on a phone have no room for gaps: a hairline keeps every bar drawn. */}
    <div className={cx("mt-6 flex h-36 items-end border-b border-line", days.length > 31 ? "gap-px" : "gap-1")} role="group" aria-label="Activity by day">
      {days.map(day => <button key={day.day} type="button" className="group relative flex h-full min-w-0 flex-1 items-end rounded-t outline-offset-2" aria-label={`${dayName(day.day, true)}: ${plural(day.calls, "call")}, ${count(day.tokensIn)} input tokens, ${count(day.tokensOut)} output tokens, ${cost(day)}`} aria-pressed={selected === day.day} onMouseEnter={() => setSelected(day.day)} onFocus={() => setSelected(day.day)} onClick={() => setSelected(day.day)}>
        <span className={cx("w-full rounded-t transition-all", selected === day.day ? "bg-accent" : "bg-accent/55 group-hover:bg-accent")} style={{ height: `${day[mode] ? Math.max(3, ((day[mode] ?? 0) / peak) * 100) : 0}%` }} />
      </button>)}
    </div>
    <div className="mt-2 flex justify-between text-xs text-faint"><span>{days[0] ? dayName(days[0].day, true) : ""}</span><span>{days.at(-1) ? dayName(days.at(-1)!.day, true) : ""}</span></div>
    <p className="mt-4 min-h-5 text-xs text-muted" aria-live="polite">{current ? `${dayName(current.day, true)}: ${current.calls} ${current.calls === 1 ? "call" : "calls"} · ${count(current.tokensIn + current.tokensOut)} tokens · ${cost(current)}` : "Select a day for its totals."}</p>
  </section>;
}

/** One call: what it was, then its purpose, time, provider and model on the second line. */
function RecentCall({ call }: { call: UsageCall }) {
  const second = `${call.purpose} · ${dateTime(call.at)} · ${providerName(call.provider)} · ${modelName(call.provider, call.model)}`;
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line py-4" data-call-provider={call.provider}>
    <div className="min-w-0 flex-[2] basis-56"><p className="truncate text-sm font-medium" title={call.title}>{call.title}</p><p className="mt-1 truncate text-xs text-muted" title={second} data-call-line>{second}</p></div>
    <div className="flex min-w-0 flex-1 basis-48 justify-between gap-4 text-xs tabular-nums"><span><span className="block text-faint">Input tokens</span><strong className="mt-1 block font-medium">{count(call.tokensIn)}</strong></span><span><span className="block text-faint">Output tokens</span><strong className="mt-1 block font-medium">{count(call.tokensOut)}</strong></span></div>
    <span className="ml-auto min-w-24 text-right text-sm font-medium" data-call-cost>{costText(call.provider, call)}</span>
  </div>;
}

/** The provider and period from the address, so a reload, Back or a link opens the same view. */
function readView(): { provider: string; days: number } {
  const query = new URLSearchParams(window.location.search);
  const days = Number(query.get("days"));
  return { provider: query.get("provider") || "all", days: (PERIODS as readonly number[]).includes(days) ? days : 14 };
}

export default function MetricsPage() {
  const [view, setView] = useState<{ provider: string; days: number } | null>(null);
  const provider = view?.provider ?? "all";
  const windowDays = view?.days ?? 14;
  const [search, setSearch] = useState("");
  const [more, setMore] = useState(false);
  const [allModels, setAllModels] = useState(false);
  const [allPurposes, setAllPurposes] = useState(false);
  useEffect(() => {
    setView(readView());
    const back = () => setView(readView());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const choose = (next: { provider?: string; days?: number }) => {
    const chosen = { provider: next.provider ?? provider, days: next.days ?? windowDays };
    setView(chosen);
    setMore(false);
    const url = new URL(window.location.href);
    if (chosen.provider === "all") url.searchParams.delete("provider");
    else url.searchParams.set("provider", chosen.provider);
    if (chosen.days === 14) url.searchParams.delete("days");
    else url.searchParams.set("days", String(chosen.days));
    window.history.replaceState(window.history.state, "", url);
  };
  const metrics = useQuery({ queryKey: ["metrics", provider, windowDays], queryFn: () => api.metrics(provider, windowDays), placeholderData: keepPreviousData, enabled: view !== null });
  const credits = useIncludedUsage();
  const data = metrics.data;
  const failed = Boolean(metrics.error) && !data;
  const providerChoices = [...new Set([...(data?.providers ?? []), ...(provider === "all" ? [] : [provider])])];
  const calls = data?.byModel.reduce((sum, row) => sum + row.calls, 0) ?? 0;
  const input = data?.byModel.reduce((sum, row) => sum + row.tokensIn, 0) ?? 0;
  const output = data?.byModel.reduce((sum, row) => sum + row.tokensOut, 0) ?? 0;
  const recent = data?.recent.filter(call => `${call.title} ${call.model} ${call.purpose}`.toLowerCase().includes(search.toLowerCase())) ?? [];
  const listed = data?.recent.length ?? 0;
  const total = data?.recentTotal ?? listed;
  const maxCalls = Math.max(1, ...data?.byModel.map(row => row.calls) ?? []);
  const models = [...(data?.byModel ?? [])].sort((a, b) => b.calls - a.calls);
  const purposes = (data?.byPurpose ?? []).filter(row => row.calls > 0).sort((a, b) => b.calls - a.calls);
  // No credit measure, column or chart option unless a provider shown counts credits.
  const creditsOn = data ? creditsShown(provider, data.providers, data.days) : false;
  // Ensemble's own credits card: for all providers and for Ensemble's included models, not for another
  // provider's credits (GitHub Copilot counts its own).
  const creditScope = provider === "all" || provider === INCLUDED_PROVIDER;
  const figure = (value: number) => (data ? count(value) : failed ? "Not loaded" : "…");
  const retry = () => { void metrics.refetch(); void credits.refetch(); };
  return <div className="mx-auto max-w-[1200px] px-4 pb-24 pt-5 sm:px-8">
    <PageToolbar title="Metrics" actions={<div className="flex flex-wrap items-center gap-2">
      <InfoTip label="About usage" text="Calls made through Ensemble, with tokens as each provider reports them and dollar costs at list price." />
      <select aria-label="Provider" value={provider} onChange={event => choose({ provider: event.target.value })} className="field text-sm"><option value="all">All providers</option>{providerChoices.map(id => <option key={id} value={id}>{providerName(id)}</option>)}</select>
      <select aria-label="Usage period" value={windowDays} onChange={event => choose({ days: Number(event.target.value) })} className="field text-sm">{PERIODS.map(days => <option key={days} value={days}>Last {days} days</option>)}</select>
      <button type="button" className="icon-btn" aria-label="Refresh usage" onClick={retry}>{metrics.isFetching ? <Spinner size={15} /> : <RefreshCw size={15} />}</button>
    </div>} />
    {metrics.error ? <p role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-danger/40 p-3 text-sm text-danger">{data ? "Could not update usage." : "Usage did not load."} {metrics.error.message}<button type="button" className="btn ml-auto" onClick={retry}>Retry</button></p> : null}
    <div className="space-y-5">
      {!creditScope ? null : credits.data?.available ? <IncludedCreditsCard usage={credits.data} /> : credits.data?.localOnly ? <IncludedLocalOnly /> : credits.error ? <p role="alert" className="text-sm text-danger">Could not load credits: {credits.error.message}</p> : null}
      {view ? <PlanUsageSection provider={provider} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"><span>{provider === "all" ? "All Ensemble activity" : providerName(provider)} · last {windowDays} days</span>{metrics.isFetching ? <span>Updating usage…</span> : data ? <span data-metrics-updated>Updated {relative(new Date(metrics.dataUpdatedAt).toISOString())}</span> : null}</div>
      {data?.truncated ? <p role="note" className="text-sm text-muted">This window exceeds 5,000 records from a usage source. Choose a shorter period for complete totals.</p> : null}
      <div className={cx("space-y-5 transition-opacity", metrics.isPlaceholderData && "pointer-events-none opacity-50")} aria-busy={metrics.isFetching}>
        <div className="grid gap-3 sm:grid-cols-3">
          {[{ title: "AI calls", value: calls, detail: "Requests made through Ensemble" }, { title: "Input tokens", value: input, detail: "Context you sent to your models" }, { title: "Output tokens", value: output, detail: "Content generated by your models" }].map(stat => <div key={stat.title} className="tile rounded-xl bg-panel p-5"><div className="text-xs text-muted">{stat.title}</div><div className="mt-3 text-3xl font-semibold tabular-nums">{figure(stat.value)}</div><p className="mt-2 text-xs text-faint">{stat.detail}</p></div>)}
        </div>
        {data?.reporting && (data.reporting.withInput < calls || data.reporting.withOutput < calls) ? <p className="flex items-start gap-2 text-xs text-muted"><Info size={14} className="shrink-0" />Token totals include reported values only. Input counts: {data.reporting.withInput} of {calls} calls; output counts: {data.reporting.withOutput} of {calls} calls.</p> : null}
        {data ? <ActivityChart days={data.days} credits={creditsOn} /> : failed ? null : <Skeleton className="h-[260px] w-full rounded-xl" />}
        {failed ? null : <>
        <div className="grid gap-4 md:grid-cols-2">
          <section className="tile min-w-0 rounded-xl bg-panel p-5">
            <h2 className="mb-4 text-sm font-semibold">Models you used</h2>
            {!data ? <SkeletonRows count={3} rowClassName="h-9" /> : !models.length ? <Empty>No model calls recorded in this period.</Empty> : <div id="usage-models" className="space-y-4">{models.slice(0, allModels ? undefined : 5).map(row => <div key={`${row.provider}:${row.model}`} data-model-row={`${row.provider}:${row.model}`}><div className="flex items-start justify-between gap-3 text-xs"><span className="min-w-0"><span className="block truncate font-medium" title={modelName(row.provider, row.model)}>{modelName(row.provider, row.model)}</span><span className="mt-1 block text-faint">{providerName(row.provider)}</span></span><span className="shrink-0 text-right text-muted">{plural(row.calls, "call")} · {costText(row.provider, row)}</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-accent" style={{ width: `${row.calls / maxCalls * 100}%` }} /></div></div>)}</div>}
            {models.length > 5 ? <button type="button" className="btn-ghost mt-3 text-xs" aria-expanded={allModels} aria-controls="usage-models" onClick={() => setAllModels(value => !value)}>{allModels ? "Show fewer models" : `Show all ${models.length} models`}</button> : null}
          </section>
          <section className="tile min-w-0 rounded-xl bg-panel p-5">
            <h2 className="mb-4 text-sm font-semibold">Where your usage went</h2>
            {!data ? <SkeletonRows count={3} rowClassName="h-9" /> : !purposes.length ? <Empty>No activity recorded.</Empty> : <div id="usage-purposes" className="space-y-4">{purposes.slice(0, allPurposes ? undefined : 5).map(row => <div key={row.purpose} data-purpose-row={row.purpose} className="flex items-start justify-between gap-3 border-b border-line pb-3 text-xs"><div className="min-w-0 break-words"><strong className="font-medium">{row.purpose}</strong><p className="mt-1 text-faint">{count(row.tokensIn + row.tokensOut)} reported tokens</p></div><span className="shrink-0 text-right text-muted">{plural(row.calls, "call")}<br /><span className="mt-1 block">{spentText(row, creditsOn)}</span></span></div>)}</div>}
            {purposes.length > 5 ? <button type="button" className="btn-ghost mt-3 text-xs" aria-expanded={allPurposes} aria-controls="usage-purposes" onClick={() => setAllPurposes(value => !value)}>{allPurposes ? "Show fewer purposes" : `Show all ${purposes.length} purposes`}</button> : null}
          </section>
        </div>
        <section className="tile rounded-xl bg-panel p-5"><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">Most recent calls</h2>{total > listed ? <p className="mt-1 text-xs text-muted" data-recent-limit>The latest {listed} of {total.toLocaleString("en-US")} calls</p> : null}</div><label className="flex items-center gap-2 rounded-lg border border-line px-3 py-2"><Search size={14} className="shrink-0 text-muted" /><input type="search" aria-label="Search recent calls" placeholder={total > listed ? `Find in these ${listed}…` : "Find a call…"} value={search} onChange={event => setSearch(event.target.value)} className="w-40 min-w-0 bg-transparent text-xs outline-none" /></label></div>
          {!data ? <SkeletonRows count={3} rowClassName="h-14" /> : !recent.length ? <Empty>{search ? "No recent calls match." : "No calls recorded in this period."}</Empty> : recent.slice(0, more ? listed : 5).map((call, index) => <RecentCall key={`${call.at}-${index}`} call={call} />)}
          {recent.length > 5 ? <button type="button" className="mt-3 text-xs text-accent" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show ${recent.length - 5} more calls`}</button> : null}
        </section>
        </>}
      </div>
    </div>
  </div>;
}
