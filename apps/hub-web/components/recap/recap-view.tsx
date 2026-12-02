"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import {
  Award,
  CalendarClock,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Copy,
  Download,
  FileText,
  Flag,
  FolderKanban,
  LayoutGrid,
  ListChecks,
  ListPlus,
  PieChart,
  Plus,
  RotateCcw,
  Scale,
  Sprout,
  type LucideIcon,
} from "lucide-react";
import { AgentIcon } from "@/components/agent-icon";
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { InfoTip, MenuItem, Popover, QueryError, Skeleton } from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, type RecapStats, type WeeklyRecap } from "@/lib/api";
import { AgentBars, Ahead, Highlights, Projects, RecapTile, Record } from "./tiles";
import { RECAP_LAYOUT_KEY, RECAP_TILES, closeRowGap, recapArrangement, recapPlaces, type RecapTileSpec } from "./layout";
import { showTile, type DeskLayout } from "@/components/desk/layout";
import { useLayoutPreference, useTileControls, type TileControls } from "@/components/desk/arrange";
import "@/components/desk/desk.css";
import { useSpaceAccess } from "@/lib/access";
import { DailyChart, HeatStrip, SuccessRing, SurfaceDonut } from "./charts";
import { addDays, dayMonth, duration, hourLabel, peakWindow, plural, shortDuration, weekdayLong } from "./format";
import "./recap.css";

const ACTIVE_NOTE = "Screen time while Ensemble is open and in use: your own activity, across your spaces. It is not hours worked, and nothing outside Ensemble is counted.";

export function RecapView({ date }: { date: string | null }) {
  const recap = useQuery({
    queryKey: date ? ["weekly-recap", date] : ["weekly-recap"],
    queryFn: () => api.weeklyRecap(date ?? undefined),
    placeholderData: keepPreviousData,
  });
  const data = recap.data;
  return (
    <div className="recap page-read mx-auto max-w-[1200px] px-4 pb-24 pt-8 sm:px-8" aria-busy={recap.isFetching && recap.isPlaceholderData ? true : undefined}>
      {data ? null : <HeaderSkeleton />}
      {recap.isError && !data ? (
        <QueryError error={recap.error as Error} retry={() => void recap.refetch()} />
      ) : !data ? (
        <BodySkeleton />
      ) : (
        <Body data={data} />
      )}
    </div>
  );
}

function Header({ data, children }: { data: WeeklyRecap; children?: ReactNode }) {
  const previous = addDays(data.start, -7);
  const next = addDays(data.start, 7);
  const canGoNext = next <= data.today;
  return (
    <header className="recap-head">
      <h1 className="display recap-title"><small>Week of </small>{data.label}</h1>
      <div className="recap-actions">
        <nav className="recap-nav" aria-label="Weeks">
          <Link href={`/recap?date=${previous}`} aria-label={`Previous week, from ${dayMonth(previous)}`} title="Previous week">
            <ChevronLeft size={15} aria-hidden />
          </Link>
          {data.current ? (
            <span aria-current="page" className="recap-nav-now px-2 text-[12.5px]">This week</span>
          ) : (
            <Link href="/recap" className="recap-nav-now">This week</Link>
          )}
          {canGoNext ? (
            <Link href={`/recap?date=${next}`} aria-label={`Next week, from ${dayMonth(next)}`} title="Next week">
              <ChevronRight size={15} aria-hidden />
            </Link>
          ) : (
            <span aria-disabled="true" aria-label="Next week has not started" title="Next week has not started">
              <ChevronRight size={15} aria-hidden />
            </span>
          )}
        </nav>
        {children}
        <ExportMenu data={data} />
      </div>
      {isQuiet(data) ? null : (
        <p className="recap-narrative">
          {data.narrative.split(/(\d+)/).map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part))}
        </p>
      )}
    </header>
  );
}

function ExportMenu({ data }: { data: WeeklyRecap }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.markdown);
    } catch {
      toast("Could not copy. Download the Markdown instead.", { tone: "error" });
    }
  };
  const download = () => {
    const blob = new Blob([data.markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ensemble-week-${data.start}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Popover
      align="right"
      width={220}
      trigger={(open, toggle) => (
        <button type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
          Export
          <ChevronDown size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div role="menu" aria-label="Export the week">
          <MenuItem onClick={() => { close(); void copy(); }}>
            <Copy size={14} aria-hidden />
            Copy as Markdown
          </MenuItem>
          <MenuItem onClick={() => { close(); download(); }}>
            <Download size={14} aria-hidden />
            Download Markdown
          </MenuItem>
        </div>
      )}
    </Popover>
  );
}

function isQuiet(data: WeeklyRecap) {
  const s = data.stats;
  return !s.completed && !s.created && !s.agentRuns && !s.activeMinutes && !s.meetings && !s.decisions && !s.pagesEdited && !data.done.length;
}

/** Whether a tile has something to show this week. A tile with nothing is left out (docs/02 §3.11). */
function hasContent(key: RecapTileSpec["key"], data: WeeklyRecap): boolean {
  const quiet = isQuiet(data);
  if (quiet && !["ahead", "record"].includes(key)) return false;
  switch (key) {
    case "rhythm": return data.days.some((day) => day.completedByYou + day.completedByAgents + day.created + day.activeMinutes > 0);
    case "highlights": return data.highlights.length > 0;
    case "when":
    case "time": return data.stats.activeMinutes > 0;
    case "projects": return data.projects.length > 0;
    case "agents": return data.agents.runs > 0;
    case "ahead": return data.current || data.ahead.overdueTotal > 0;
    case "record": return Boolean(data.done.length || data.decided.length || data.meetings.length);
  }
}

/** The recap's tiles in the person's order and widths (`desk.recap.layout`), moved, resized and removed as on Today. */
function useRecapTiles(data: WeeklyRecap) {
  const { layout, save: write, ready } = useLayoutPreference(RECAP_LAYOUT_KEY);
  const access = useSpaceAccess();
  const editable = ready && access.ready && !access.guest;
  const { shown, hidden } = recapArrangement(layout);
  const arranged = { shown, hidden: hidden.map((spec) => spec.key) };
  const save = (next: DeskLayout | null, undo?: string) => write(next ? closeRowGap(shown, next) : null, undo);
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 767px)");
    const sync = () => setPhone(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const drawn = shown.filter((spec) => hasContent(spec.key, data));
  const drawnKeys = new Set(drawn.map((spec) => spec.key));
  const tiles = useTileControls({
    ...arranged,
    editable,
    save,
    customized: Boolean(layout),
    mobile: phone,
    heights: false,
    drawn: drawnKeys,
    restoreHint: "Add it back from Tiles.",
  });
  // Until the saved arrangement is known, a change would start from the default one.
  return {
    drawn, hidden, editable, customized: Boolean(layout),
    places: recapPlaces(shown, drawnKeys, Boolean(layout)),
    controls: tiles.controls,
    restore: (spec: RecapTileSpec) => save(showTile(arranged, spec), `Added ${spec.title}`),
    reset: () => save(null),
  };
}

function TileMenu({ layout, data, triggerRef }: {
  layout: ReturnType<typeof useRecapTiles>;
  data: WeeklyRecap;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  if (!layout.hidden.length) {
    return layout.customized ? (
      <button type="button" className="btn" onClick={() => void layout.reset()}>
        <RotateCcw size={14} aria-hidden />Reset layout
      </button>
    ) : null;
  }
  return (
    <Popover align="right" width={255} maxHeight={480} trigger={(open, toggle) => (
      <button ref={triggerRef} type="button" className="btn" aria-expanded={open} onClick={toggle}>
        <LayoutGrid size={14} aria-hidden />Tiles
      </button>
    )}>
      {(close) => (
        <div role="group" aria-label="Recap tiles">
          <p className="px-2 py-1.5 text-xs font-medium text-muted">Add a tile</p>
          {layout.hidden.map((spec) => (
            <MenuItem key={spec.key} onClick={() => { close(); void layout.restore(spec); }}>
              <Plus size={14} aria-hidden />
              <span>
                {spec.title}
                {!hasContent(spec.key, data) && <small className="block text-xs text-muted">No data this week</small>}
              </span>
            </MenuItem>
          ))}
          <div className="mt-1 border-t border-line pt-1">
            <MenuItem onClick={() => { close(); void layout.reset(); }}>
              <RotateCcw size={14} aria-hidden />Reset layout
            </MenuItem>
          </div>
        </div>
      )}
    </Popover>
  );
}

function Body({ data }: { data: WeeklyRecap }) {
  const quiet = isQuiet(data);
  const layout = useRecapTiles(data);
  const { drawn, places, controls } = layout;
  const tilesButton = useRef<HTMLButtonElement>(null);
  const tile = (spec: RecapTileSpec): ReactNode => {
    const where = places.get(spec.key)!;
    const place = { c: where.c, md: where.md, control: controls(spec, { stretched: !where.corner }) };
    switch (spec.key) {
      case "rhythm":
        return (
          <RecapTile {...place} title="Daily rhythm" icon={CalendarRange} right={<DailyLegend />}>
            <DailyChart days={data.days} today={data.today} />
            <Flow data={data} />
          </RecapTile>
        );
      case "highlights":
        return <RecapTile {...place} title="Highlights" icon={Award}><Highlights rows={data.highlights} /></RecapTile>;
      case "when":
        return <WhenYouWorked data={data} place={place} />;
      case "time":
        return (
          <RecapTile {...place} title="Where time went" icon={PieChart}>
            <SurfaceDonut surfaces={data.surfaces} />
          </RecapTile>
        );
      case "projects":
        return (
          <RecapTile {...place} title="Projects moved" icon={FolderKanban} meta={plural(data.projects.length, "project")}>
            <Projects rows={data.projects} />
          </RecapTile>
        );
      case "agents":
        return (
          <RecapTile {...place} title="Agent work" icon={AgentIcon} right={<Link href="/runs" className="recap-link">Open Runs</Link>}>
            <AgentWork data={data} />
          </RecapTile>
        );
      case "ahead":
        return (
          <RecapTile {...place} title={data.current ? "Looking ahead" : "What this week left open"} icon={data.current ? CalendarClock : Flag}>
            <Ahead data={data} />
          </RecapTile>
        );
      case "record":
        return (
          <RecapTile {...place} title="The week, item by item" icon={ListChecks}>
            <Record data={data} />
          </RecapTile>
        );
    }
  };
  return (
    <>
      <Header data={data}>
        {layout.editable && <TileMenu layout={layout} data={data} triggerRef={tilesButton} />}
      </Header>
      <div className="recap-body mt-6 space-y-3">
        {quiet ? <Quiet data={data} /> : <Kpis data={data} />}
        {drawn.length > 0 && <div className="recap-grid">{drawn.map((spec) => <Fragment key={spec.key}>{tile(spec)}</Fragment>)}</div>}
        {!drawn.length && layout.editable && layout.hidden.length > 0 && (
          <div className="recap-tile recap-empty">
            <p>{layout.hidden.length === RECAP_TILES.length ? "All recap tiles are hidden." : "No visible tiles have data this week."}</p>
            <button type="button" className="btn" onClick={() => { tilesButton.current?.focus(); tilesButton.current?.click(); }}>
              <Plus size={14} aria-hidden />Add a tile
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function Quiet({ data }: { data: WeeklyRecap }) {
  return (
    <section className="recap-tile recap-quiet" aria-labelledby="recap-quiet-title">
      <span className="recap-quiet-mark" aria-hidden><Sprout size={20} /></span>
      <div className="min-w-0">
        <h2 id="recap-quiet-title">A quiet week</h2>
        <p>
          {data.current ? "Nothing finished or recorded yet." : "Nothing was finished or recorded that week."}
        </p>
      </div>
      {data.current ? null : <Link href="/recap" className="btn">Go to this week</Link>}
    </section>
  );
}

/* ── KPI row ─────────────────────────────────────────────────────────── */

/** A change against last week. `neutral`: more is not better or worse (tasks added, screen time). */
function Delta({ now, before, against, format = (value: number) => String(value), less = "fewer", neutral = false }: { now: number; before: number; against: string; format?: (value: number) => string; less?: string; neutral?: boolean }) {
  if (now === before) {
    return now ? <><span className="recap-delta" data-tone="flat" aria-hidden>=</span><span>same as {against}</span></> : <span>none either week</span>;
  }
  const up = now > before;
  const diff = format(Math.abs(now - before));
  return (
    <>
      <span className="sr-only">{diff} {up ? "more" : less} than {against}</span>
      <span className="recap-delta" data-tone={neutral ? "flat" : up ? "up" : "down"} aria-hidden>
        <span>{up ? "▲" : "▼"}</span>
        {diff}
      </span>
      <span aria-hidden>vs {against}</span>
    </>
  );
}

function Kpi({ icon: Icon, label, value, delta, sub, zero }: { icon: LucideIcon; label: string; value: ReactNode; delta: ReactNode; sub: ReactNode; zero: boolean }) {
  return (
    <section className="recap-tile recap-kpi" aria-label={label} data-zero={zero ? "" : undefined}>
      <div className="recap-kpi-label">
        <Icon size={13} aria-hidden />
        <span>{label}</span>
      </div>
      <span className="recap-num">{value}</span>
      <div className="recap-kpi-delta">{delta}</div>
      <div className="recap-kpi-sub">{sub}</div>
    </section>
  );
}

function ActiveValue({ minutes }: { minutes: number }) {
  if (minutes < 60) return <>{minutes}<small>m</small></>;
  return <>{Math.floor(minutes / 60)}<small>h</small>{minutes % 60 ? <>{minutes % 60}<small>m</small></> : null}</>;
}

function Kpis({ data }: { data: WeeklyRecap }) {
  const s = data.stats;
  const p = data.previous;
  const against = data.compare === "to_date" ? "last week" : "the week before";
  const delta = (key: keyof RecapStats, format?: (value: number) => string) => (
    <Delta now={s[key]} before={p[key]} against={against} format={format} less={format ? "less" : "fewer"} neutral={key === "created" || key === "activeMinutes"} />
  );
  const net = s.completed - s.created;
  const activeDays = data.days.filter((day) => day.activeMinutes > 0).length;
  return (
    <div className="recap-kpis">
      <Kpi icon={CircleCheck} label="Tasks done" zero={!s.completed} value={s.completed} delta={delta("completed")}
        sub={s.completed ? `${s.completed - s.completedByAgents} by you · ${s.completedByAgents} by agents` : data.current ? "None finished yet" : "None finished"} />
      <Kpi icon={ListPlus} label="Tasks added" zero={!s.created} value={s.created} delta={delta("created")}
        sub={net > 0 ? `Open work down by ${net}` : net < 0 ? `Open work up by ${-net}` : s.created ? "As many done as added" : "Nothing new"} />
      <Kpi icon={AgentIcon} label="Agent runs" zero={!s.agentRuns} value={s.agentRuns} delta={delta("agentRuns")}
        sub={s.agentRuns ? `${s.agentSucceeded} succeeded${data.agents.failed ? ` · ${data.agents.failed} failed` : ""}` : "No runs"} />
      <Kpi icon={Clock3} label="Active in Ensemble" zero={!s.activeMinutes} value={<ActiveValue minutes={s.activeMinutes} />} delta={delta("activeMinutes", shortDuration)}
        sub={<>{activeDays ? `${plural(activeDays, "day")}, ~${shortDuration(s.activeMinutes / activeDays)} each` : data.current ? "No screen time yet" : "No screen time that week"}<InfoTip label="About active time" text={ACTIVE_NOTE} /></>} />
      <Kpi icon={Scale} label="Decisions" zero={!s.decisions} value={s.decisions} delta={delta("decisions")}
        sub={s.meetings ? `${plural(s.meetings, "meeting")} with notes` : "Meetings and Needs me"} />
      <Kpi icon={FileText} label="Pages edited" zero={!s.pagesEdited} value={s.pagesEdited} delta={delta("pagesEdited")} sub="Pages and task notes" />
    </div>
  );
}

/* ── Tiles that need the whole recap ─────────────────────────────────── */

function DailyLegend() {
  return (
    <span className="recap-legend" aria-hidden>
      <span><i style={{ ["--swatch" as string]: "var(--recap-you)" }} />You</span>
      <span><i style={{ ["--swatch" as string]: "var(--recap-agents)" }} />Agents</span>
      <span><i data-ghost="" />Added</span>
    </span>
  );
}

function Flow({ data }: { data: WeeklyRecap }) {
  const best = [...data.days].sort((a, b) => b.completedByYou + b.completedByAgents - (a.completedByYou + a.completedByAgents))[0];
  const bestDone = best ? best.completedByYou + best.completedByAgents : 0;
  return (
    <div className="recap-tile-foot recap-flow">
      <span><b>{data.stats.completed}</b> finished</span>
      <span><b>{data.stats.created}</b> added</span>
      {bestDone > 0 && best ? <span>Busiest: <b>{weekdayLong(best.date)}</b>, {plural(bestDone, "task")}</span> : null}
    </div>
  );
}

function WhenYouWorked({ data, place }: { data: WeeklyRecap; place: { c: number; md?: 6; control?: TileControls } }) {
  const peak = peakWindow(data.rhythm);
  const activeDays = data.days.filter((day) => day.activeMinutes > 0).length;
  return (
    <RecapTile {...place} className="recap-when" title="When you worked" icon={Clock3} meta={shortDuration(data.stats.activeMinutes)}>
      <HeatStrip rhythm={data.rhythm} days={data.days} timeZone={data.timeZone} />
      <p className="recap-tile-foot recap-heat-summary">
        {peak ? <>Peak hours <b>{hourLabel(peak.from)} to {hourLabel(peak.to)}</b>, with {duration(peak.minutes)} across the week.</> :
          <>{duration(data.stats.activeMinutes)} active across {plural(activeDays, "day")}.</>}
      </p>
    </RecapTile>
  );
}

function AgentWork({ data }: { data: WeeklyRecap }) {
  const { agents, stats } = data;
  return (
    <div className="recap-agents">
      <SuccessRing succeeded={agents.succeeded} runs={agents.runs} />
      <div className="recap-agent-facts">
        <div className="recap-agent-counts">
          <span><b>{agents.runs}</b>{agents.runs === 1 ? "run" : "runs"}</span>
          <span><b>{agents.succeeded}</b>succeeded</span>
          {agents.failed ? <span><b>{agents.failed}</b>failed</span> : null}
          <span><b>{stats.completedByAgents}</b>{stats.completedByAgents === 1 ? "task finished" : "tasks finished"}</span>
        </div>
        <AgentBars rows={agents.byAgent} />
      </div>
    </div>
  );
}

/* ── Loading ─────────────────────────────────────────────────────────── */

function HeaderSkeleton() {
  return (
    <div className="recap-head" aria-hidden>
      <Skeleton className="h-9 w-80 max-w-full" />
      <Skeleton className="h-8 w-56" />
      <div className="col-span-full space-y-2">
        <Skeleton className="h-5 w-[min(48rem,100%)]" />
        <Skeleton className="h-5 w-[min(30rem,80%)]" index={1} />
      </div>
    </div>
  );
}

function BodySkeleton() {
  return (
    <div className="mt-6 space-y-3" role="status" aria-label="Loading the week">
      <div className="recap-kpis">
        {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} index={index} className="h-[118px] rounded-tile" />)}
      </div>
      <div className="recap-grid">
        <div data-lg="8"><Skeleton className="h-[290px] w-full rounded-tile" /></div>
        <div data-lg="4"><Skeleton className="h-[290px] w-full rounded-tile" index={1} /></div>
        <div data-md="6" data-lg="7"><Skeleton className="h-[230px] w-full rounded-tile" index={2} /></div>
        <div data-md="6" data-lg="5"><Skeleton className="h-[230px] w-full rounded-tile" index={3} /></div>
      </div>
    </div>
  );
}
