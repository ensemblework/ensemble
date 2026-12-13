/**
 * Gantt charts: tasks as bars on a time axis, grouped in phases, with milestones as diamonds and a
 * today line. One accent for the focal work, dependencies drawn as thin elbows, and the task budget
 * are adapted from diagram-design (cathrynlavery/diagram-design, MIT).
 */
import { ChartReport, escapeXml, head, isChartId, listNames, quoteText, readNumber, round, slugId, textWidth, type ChartLine, type ChartToken } from "./chart-text.js";
import { FOCAL_LIMIT, GANTT_BUDGET } from "./kinds.js";
import { FLAG_PAINT, FOCAL_PAINT } from "./look.js";
import type { DiagramModel, GanttChart, GanttTask } from "./model.js";
import { DIAGRAM_LINE, PALETTE, type DiagramTheme } from "./palette.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function dayOf(value: string): number {
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function dateOf(day: number): Date {
  return new Date(day * DAY_MS);
}

function isoOf(day: number): string {
  return dateOf(day).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ text */

const KEYWORDS = new Set(["start", "on", "at", "after", "days", "day", "weeks", "week", "end", "until", "focal", "done"]);

/** Read the statements of a `type gantt` text. `title`, `type` and `footer` are read by the caller. */
export function parseGantt(lines: ChartLine[], model: DiagramModel, report: ChartReport): GanttChart {
  const chart: GanttChart = { kind: "gantt", phases: [] };
  const lineOf = new Map<string, ChartLine>();
  const pending: Array<{ task: GanttTask; at: ChartLine; afterTokens: ChartToken[] }> = [];
  let phase: { label: string | null; tasks: GanttTask[] } | null = null;
  let braced = false;

  const loose = () => {
    const last = chart.phases.at(-1);
    if (!phase && last && last.label === null) return last;
    if (!phase) {
      const group = { label: null, tasks: [] };
      chart.phases.push(group);
      return group;
    }
    return phase;
  };

  const item = (at: ChartLine, milestone: boolean) => {
    const tokens = at.tokens.slice(1);
    const idToken = tokens[0];
    if (!idToken || idToken.quoted || !isChartId(idToken.value)) {
      report.error(at, `Give the ${milestone ? "milestone" : "task"} an id, then its label in quotes: ${milestone ? 'milestone ship "Ship" 2026-04-20' : 'task api "API" start 2026-03-02 weeks 2'}.`, idToken);
      return;
    }
    const id = idToken.value;
    if (lineOf.has(id.toLowerCase())) {
      report.warn(at, `“${id}” is used twice; I kept the first.`, idToken, id);
      return;
    }
    const task: GanttTask = { id, label: id };
    if (milestone) task.milestone = true;
    let afterTokens: ChartToken[] = [];
    let labelled = false;
    for (let i = 1; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      const word = token.quoted ? "" : token.value.toLowerCase();
      if (token.quoted && !labelled) {
        task.label = token.value.trim() || id;
        labelled = true;
        continue;
      }
      if (token.value === ",") continue;
      if (word === "focal") {
        task.role = "focal";
        continue;
      }
      if (word === "done") {
        task.done = true;
        continue;
      }
      if (word === "start" || word === "on" || word === "at") {
        const value = tokens[i + 1];
        if (value && isDate(value.value)) task.start = value.value;
        else report.error(at, `Write ${word} and a date as YYYY-MM-DD.`, value ?? token, id);
        i += 1;
        continue;
      }
      if (word === "end" || word === "until") {
        const value = tokens[i + 1];
        if (value && isDate(value.value)) task.end = value.value;
        else report.error(at, `Write ${word} and the last day as YYYY-MM-DD.`, value ?? token, id);
        i += 1;
        continue;
      }
      if (word === "after") {
        const ids: ChartToken[] = [];
        while (i + 1 < tokens.length) {
          const next = tokens[i + 1]!;
          if (next.value === ",") {
            i += 1;
            continue;
          }
          if (next.quoted || KEYWORDS.has(next.value.toLowerCase()) || !isChartId(next.value)) break;
          ids.push(next);
          i += 1;
        }
        if (!ids.length) report.error(at, "Write after and the ids of the tasks this one waits for: after api, ui.", token, id);
        afterTokens = afterTokens.concat(ids);
        continue;
      }
      if (word === "days" || word === "day" || word === "weeks" || word === "week") {
        const count = readNumber(tokens[i + 1]);
        if (count !== null && count > 0) task.length = { count, unit: word.startsWith("week") ? "weeks" : "days" };
        else report.error(at, `Write ${word} and a number above zero: ${word} 2.`, tokens[i + 1] ?? token, id);
        i += 1;
        continue;
      }
      const short = /^(\d+(?:\.\d+)?)(d|w)$/i.exec(token.value);
      const count = readNumber(token);
      if (!token.quoted && (short || count !== null)) {
        const unitToken = tokens[i + 1]?.value.toLowerCase() ?? "";
        const unit = short ? (short[2]!.toLowerCase() === "w" ? "weeks" : "days") : unitToken.startsWith("week") ? "weeks" : unitToken.startsWith("day") ? "days" : null;
        const amount = short ? Number(short[1]) : count!;
        if (unit && amount > 0) {
          task.length = { count: amount, unit };
          if (!short) i += 1;
          continue;
        }
      }
      if (!token.quoted && isDate(token.value)) {
        if (!task.start) task.start = token.value;
        else if (!task.end) task.end = token.value;
        else report.warn(at, `I skipped the date ${token.value}; a task takes a start and an end.`, token, id);
        continue;
      }
      report.warn(at, `I skipped “${token.value}”. A ${milestone ? "milestone" : "task"} takes a label in quotes, start DATE, after ID, days N or weeks N, end DATE, focal or done.`, token, id);
    }
    if (milestone && (task.length || task.end)) {
      report.warn(at, "A milestone is one day, so I left out its length.", undefined, id);
      delete task.length;
      delete task.end;
    }
    if (task.length && task.end) {
      report.warn(at, "A task takes a length or an end date, not both; I kept the end date.", undefined, id);
      delete task.length;
    }
    if (task.start && task.end && dayOf(task.end) < dayOf(task.start)) {
      report.error(at, "This task ends before it starts.", undefined, id);
      delete task.end;
    }
    if (task.start && afterTokens.length) {
      report.warn(at, "A task starts on a date or after other tasks; I kept the date.", afterTokens[0], id);
      afterTokens = [];
    }
    lineOf.set(id.toLowerCase(), at);
    pending.push({ task, at, afterTokens });
    loose().tasks.push(task);
  };

  for (const at of lines) {
    const word = head(at);
    if (word === "type" || word === "title" || word === "footer") continue;
    if (word === "today") {
      const value = at.tokens[1];
      if (value && isDate(value.value) && at.tokens.length === 2) chart.today = value.value;
      else report.error(at, "Write today and a date as YYYY-MM-DD.", value);
      continue;
    }
    if (word === "phase" || word === "section") {
      const words = at.tokens.slice(1).filter((token) => token.value !== "{");
      const label = words.length === 1 && words[0]!.quoted ? words[0]!.value.trim() : words.map((token) => token.value).join(" ").trim();
      if (braced && phase) report.warn(at, "The phase above is missing its closing }; I closed it here.");
      phase = { label: label || "Phase", tasks: [] };
      chart.phases.push(phase);
      braced = at.tokens.some((token) => token.value === "{" && !token.quoted);
      continue;
    }
    if (at.tokens.length === 1 && at.tokens[0]!.value === "}" && !at.tokens[0]!.quoted) {
      if (!phase) report.error(at, "This closes a phase that is not open.", at.tokens[0]);
      phase = null;
      braced = false;
      continue;
    }
    if (word === "task") {
      item(at, false);
      continue;
    }
    if (word === "milestone") {
      item(at, true);
      continue;
    }
    report.error(at, "I couldn’t read this line, so I skipped it. Write a phase \"Label\" {, a task, a milestone, today, title or footer.");
  }
  if (braced && phase) report.warn(lines.at(-1)!, "The last phase is missing its closing }; I closed it at the end.");

  const known = new Set(pending.map((entry) => entry.task.id));
  for (const { task, at, afterTokens } of pending) {
    const after: string[] = [];
    for (const token of afterTokens) {
      const match = [...known].find((id) => id.toLowerCase() === token.value.toLowerCase());
      if (!match) report.warn(at, `There is no task “${token.value}” to wait for.`, token, task.id);
      else if (match === task.id) report.warn(at, "A task can’t wait for itself.", token, task.id);
      else if (!after.includes(match)) after.push(match);
    }
    if (after.length) task.after = after;
    if (!task.milestone && !task.length && !task.end) {
      report.warn(at, "Give the task a length (weeks 2, days 10) or an end date; I drew it as one week.", undefined, task.id);
    }
  }
  const resolved = resolveGantt(chart);
  for (const id of resolved.cycle) {
    const at = lineOf.get(id.toLowerCase());
    if (at) report.warn(at, `“${id}” waits for a task that waits for it; I started it after the task above instead.`, undefined, id);
  }
  const all = pending.map((entry) => entry.task);
  if (all.length > GANTT_BUDGET.tasks) {
    const extra = all[GANTT_BUDGET.tasks]!;
    report.warn(lineOf.get(extra.id.toLowerCase())!, `A Gantt chart reads best with up to ${GANTT_BUDGET.tasks} tasks and milestones; this one has ${all.length}. Group small tasks, or split the plan by phase.`, undefined, extra.id);
  }
  const focal = all.filter((task) => task.role === "focal");
  if (focal.length > FOCAL_LIMIT) {
    report.warn(lineOf.get(focal[FOCAL_LIMIT]!.id.toLowerCase())!, `${focal.length} tasks are focal. Keep focal for the one or two that matter most.`, undefined, focal[FOCAL_LIMIT]!.id);
  }
  void model;
  return chart;
}

/** The statements of a Gantt chart, as `parseGantt` reads them. */
export function printGantt(chart: GanttChart): string[] {
  const lines: string[] = [];
  if (chart.today) lines.push(`today ${chart.today}`, "");
  const taskLine = (task: GanttTask) => {
    const parts = [task.milestone ? "milestone" : "task", task.id];
    if (task.label !== task.id) parts.push(quoteText(task.label));
    if (task.start) parts.push(task.milestone ? task.start : `start ${task.start}`);
    if (task.after?.length) parts.push(`after ${task.after.join(", ")}`);
    if (task.length) parts.push(`${task.length.unit} ${task.length.count}`);
    if (task.end) parts.push(`end ${task.end}`);
    if (task.role === "focal") parts.push("focal");
    if (task.done) parts.push("done");
    return parts.join(" ");
  };
  chart.phases.forEach((group, index) => {
    if (index && lines.length && lines.at(-1) !== "") lines.push("");
    if (group.label === null) {
      lines.push(...group.tasks.map(taskLine));
      return;
    }
    lines.push(`phase ${quoteText(group.label)} {`);
    lines.push(...group.tasks.map((task) => `  ${taskLine(task)}`));
    lines.push("}");
  });
  while (lines.at(-1) === "") lines.pop();
  return lines;
}

/* ------------------------------------------------------------------ time */

export interface GanttSpan {
  id: string;
  /** First day, counted from 1970 when the plan has dates, from day 0 when it has none. */
  start: number;
  /** The day after the last, so a one-day task has end = start + 1. A milestone has end = start. */
  end: number;
}

export interface GanttTimes {
  /** True when no task, end or today names a date: days are counted from the plan's start. */
  relative: boolean;
  spans: Map<string, GanttSpan>;
  first: number;
  last: number;
  today: number | null;
  /** Tasks whose waits went round in a circle. */
  cycle: string[];
}

/** When every task starts and ends. A task with no start or wait follows the one written above it. */
export function resolveGantt(chart: GanttChart): GanttTimes {
  const tasks = chart.phases.flatMap((group) => group.tasks);
  const dated = [
    ...tasks.flatMap((task) => [task.start, task.end].filter((value): value is string => Boolean(value))),
    ...(chart.today ? [chart.today] : []),
  ].map(dayOf);
  const relative = dated.length === 0;
  const origin = relative ? 0 : Math.min(...dated);
  const spans = new Map<string, GanttSpan>();
  const visiting = new Set<string>();
  const cycle: string[] = [];
  const index = new Map(tasks.map((task, at) => [task.id, at]));
  const byId = new Map(tasks.map((task) => [task.id, task]));

  const span = (task: GanttTask): GanttSpan => {
    const done = spans.get(task.id);
    if (done) return done;
    const at = index.get(task.id)!;
    let start: number;
    if (task.start) start = dayOf(task.start);
    else if (task.after?.length && !visiting.has(task.id)) {
      visiting.add(task.id);
      const ends = task.after.map((id) => {
        const other = byId.get(id)!;
        if (visiting.has(id)) {
          if (!cycle.includes(task.id)) cycle.push(task.id);
          return null;
        }
        return span(other).end;
      });
      visiting.delete(task.id);
      const known = ends.filter((value): value is number => value !== null);
      start = known.length === ends.length ? Math.max(...known) : at > 0 ? previousEnd(at) : origin;
    } else start = at > 0 ? previousEnd(at) : origin;
    let end: number;
    if (task.milestone) end = start;
    else if (task.end) end = Math.max(start + 1, dayOf(task.end) + 1);
    else if (task.length) end = start + Math.max(1, Math.round(task.length.count * (task.length.unit === "weeks" ? 7 : 1)));
    else end = start + 7;
    const result = { id: task.id, start, end };
    spans.set(task.id, result);
    return result;
  };
  const previousEnd = (at: number): number => {
    const before = tasks[at - 1]!;
    if (visiting.has(before.id)) return origin;
    return span(before).end;
  };
  for (const task of tasks) span(task);
  const values = [...spans.values()];
  const today = chart.today ? dayOf(chart.today) : null;
  const first = Math.min(origin, ...values.map((value) => value.start), ...(today !== null ? [today] : []));
  const last = Math.max(first + 1, ...values.map((value) => Math.max(value.end, value.start + 1)), ...(today !== null ? [today + 1] : []));
  return { relative, spans, first, last, today, cycle };
}

function shortDate(day: number): string {
  const date = dateOf(day);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function longDate(day: number): string {
  return `${shortDate(day)}, ${dateOf(day).getUTCFullYear()}`;
}

function relativeDay(day: number, first: number): string {
  const offset = day - first;
  return offset % 7 === 0 ? `week ${offset / 7 + 1}` : `day ${offset + 1}`;
}

function lengthText(days: number): string {
  if (days % 7 === 0) return days === 7 ? "1 week" : `${days / 7} weeks`;
  return days === 1 ? "1 day" : `${days} days`;
}

/* ------------------------------------------------------------------ geometry */

export interface GanttBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GanttGeometry {
  labelWidth: number;
  axis: { left: number; right: number; top: number; bottom: number };
  ticks: Array<{ x: number; label: string }>;
  phases: Array<{ label: string; y: number }>;
  rows: Array<{ id: string; label: string; y: number; milestone: boolean; focal: boolean; done: boolean; bar: GanttBox }>;
  links: Array<{ points: Array<{ x: number; y: number }> }>;
  today: { x: number } | null;
  bounds: GanttBox;
}

const ROW = 30;
const PHASE_ROW = 28;
const AXIS_ROW = 28;
const BAR_H = 16;
const PLOT_W = 600;
const LABEL_SIZE = 12.5;

/** Where every bar, tick and label sits, in diagram coordinates from the top left. */
export function ganttGeometry(chart: GanttChart): GanttGeometry {
  const times = resolveGantt(chart);
  const tasks = chart.phases.flatMap((group) => group.tasks);
  const labels = tasks.map((task) => `${task.label}${task.done ? " ✓" : ""}`);
  const labelWidth = Math.min(220, Math.max(96, ...labels.map((label) => textWidth(label, LABEL_SIZE) + 28), ...chart.phases.map((group) => (group.label ? textWidth(group.label, 12) + 16 : 0))));
  let first = times.first;
  let last = times.last;
  const span = Math.max(1, last - first);
  type Step = { every: "week" | "month" | "quarter" | "days"; n: number };
  const step: Step = times.relative
    ? span <= 70 ? { every: "week", n: 1 } : { every: "week", n: 4 }
    : span <= 21 ? { every: "days", n: 2 } : span <= 84 ? { every: "week", n: 1 } : span <= 400 ? { every: "month", n: 1 } : { every: "quarter", n: 3 };
  if (!times.relative && (step.every === "week")) {
    const weekday = (dateOf(first).getUTCDay() + 6) % 7;
    first -= weekday;
  }
  if (step.every === "month" || step.every === "quarter") {
    const date = dateOf(first);
    const month = step.every === "quarter" ? date.getUTCMonth() - (date.getUTCMonth() % 3) : date.getUTCMonth();
    first = Math.round(Date.UTC(date.getUTCFullYear(), month, 1) / DAY_MS);
  }
  const tickDays: number[] = [];
  if (step.every === "days" || step.every === "week") {
    const gap = step.every === "days" ? step.n : 7 * step.n;
    for (let day = first; day <= last; day += gap) tickDays.push(day);
    if (tickDays.at(-1)! < last) {
      tickDays.push(tickDays.at(-1)! + gap);
    }
  } else {
    const date = dateOf(first);
    let year = date.getUTCFullYear();
    let month = date.getUTCMonth();
    for (;;) {
      const day = Math.round(Date.UTC(year, month, 1) / DAY_MS);
      tickDays.push(day);
      if (day >= last) break;
      month += step.n;
      while (month > 11) {
        month -= 12;
        year += 1;
      }
    }
  }
  last = Math.max(last, tickDays.at(-1)!);
  const perDay = Math.min(36, Math.max(3, PLOT_W / Math.max(1, last - first)));
  const left = labelWidth;
  const xOf = (day: number) => left + (day - first) * perDay;
  const ticks = tickDays.map((day) => ({
    x: xOf(day),
    label: times.relative ? `Week ${Math.round((day - first) / 7) + 1}` : step.every === "month" || step.every === "quarter" ? `${MONTHS[dateOf(day).getUTCMonth()]}${dateOf(day).getUTCMonth() === 0 || day === tickDays[0] ? ` ${dateOf(day).getUTCFullYear()}` : ""}` : shortDate(day),
  }));
  const geometry: GanttGeometry = { labelWidth, axis: { left, right: xOf(last), top: 0, bottom: 0 }, ticks, phases: [], rows: [], links: [], today: null, bounds: { x: 0, y: 0, w: 0, h: 0 } };
  let y = AXIS_ROW;
  const rowOf = new Map<string, GanttGeometry["rows"][number]>();
  for (const group of chart.phases) {
    if (group.label !== null) {
      geometry.phases.push({ label: group.label, y: y + PHASE_ROW / 2 + 2 });
      y += PHASE_ROW;
    }
    for (const task of group.tasks) {
      const span = times.spans.get(task.id)!;
      const center = y + ROW / 2;
      const bar = task.milestone ? { x: xOf(span.start) - 7, y: center - 7, w: 14, h: 14 } : { x: xOf(span.start), y: center - BAR_H / 2, w: Math.max(4, (span.end - span.start) * perDay), h: BAR_H };
      const row = { id: task.id, label: `${task.label}${task.done ? " ✓" : ""}`, y: center, milestone: Boolean(task.milestone), focal: task.role === "focal", done: Boolean(task.done), bar };
      geometry.rows.push(row);
      rowOf.set(task.id, row);
      y += ROW;
    }
  }
  geometry.axis.bottom = y + 6;
  for (const task of tasks) {
    const row = rowOf.get(task.id)!;
    for (const id of task.after ?? []) {
      const from = rowOf.get(id);
      if (!from) continue;
      const startX = from.milestone ? from.bar.x + from.bar.w / 2 : from.bar.x + from.bar.w;
      const endX = row.milestone ? row.bar.x + row.bar.w / 2 : row.bar.x;
      const down = row.y > from.y;
      const leave = down ? from.bar.y + from.bar.h : from.bar.y;
      const arrive = down ? row.bar.y : row.bar.y + row.bar.h;
      const points = endX - startX > 6 && !row.milestone
        ? [{ x: startX, y: leave }, { x: startX, y: row.y }, { x: endX, y: row.y }]
        : [{ x: startX, y: leave }, { x: startX, y: (leave + arrive) / 2 }, { x: endX, y: (leave + arrive) / 2 }, { x: endX, y: arrive }].filter((point, at, all) => at === 0 || point.x !== all[at - 1]!.x || point.y !== all[at - 1]!.y);
      geometry.links.push({ points });
    }
  }
  if (times.today !== null) geometry.today = { x: xOf(times.today) };
  const right = Math.max(xOf(last), ...geometry.rows.map((row) => row.bar.x + row.bar.w)) + 8;
  geometry.bounds = { x: 0, y: 0, w: right, h: geometry.axis.bottom };
  return geometry;
}

/* ------------------------------------------------------------------ drawing */

/** The Gantt chart's marks in diagram coordinates; the caller adds paper, title and footer. */
export function ganttSvg(chart: GanttChart, theme: DiagramTheme, paper: string): { markup: string; bounds: GanttBox } {
  const geometry = ganttGeometry(chart);
  const ink = DIAGRAM_LINE[theme];
  const slate = PALETTE[theme].slate;
  const bar = PALETTE[theme].blue;
  const focal = FOCAL_PAINT[theme];
  const parts: string[] = [];
  const { axis } = geometry;
  for (const tick of geometry.ticks) {
    parts.push(`<line x1="${round(tick.x)}" y1="${round(AXIS_ROW - 6)}" x2="${round(tick.x)}" y2="${round(axis.bottom)}" stroke="${slate.stroke}" stroke-opacity="0.28" stroke-width="1" />`);
    if (tick.x < axis.right - 4) parts.push(`<text x="${round(tick.x + 4)}" y="${round(AXIS_ROW / 2)}" dominant-baseline="middle" font-size="11" font-weight="560" fill="${slate.text}" fill-opacity="0.8">${escapeXml(tick.label)}</text>`);
  }
  parts.push(`<line x1="${round(axis.left)}" y1="${round(AXIS_ROW - 6)}" x2="${round(axis.right)}" y2="${round(AXIS_ROW - 6)}" stroke="${slate.stroke}" stroke-width="1" />`);
  for (const phase of geometry.phases) {
    parts.push(`<text x="0" y="${round(phase.y)}" dominant-baseline="middle" font-size="12" font-weight="700" fill="${ink}">${escapeXml(phase.label)}</text>`);
    parts.push(`<line x1="${round(axis.left)}" y1="${round(phase.y + 9)}" x2="${round(axis.right)}" y2="${round(phase.y + 9)}" stroke="${slate.stroke}" stroke-opacity="0.45" stroke-width="1" />`);
  }
  for (const link of geometry.links) {
    const d = link.points.map((point, at) => `${at ? "L" : "M"} ${round(point.x)} ${round(point.y)}`).join(" ");
    parts.push(`<path d="${d}" fill="none" stroke="${slate.stroke}" stroke-width="1" stroke-linejoin="round" />`);
    const end = link.points.at(-1)!;
    const before = link.points.at(-2)!;
    const angle = Math.atan2(end.y - before.y, end.x - before.x);
    const back = { x: end.x - Math.cos(angle) * 6, y: end.y - Math.sin(angle) * 6 };
    const l = { x: back.x + Math.sin(angle) * 3, y: back.y - Math.cos(angle) * 3 };
    const r = { x: back.x - Math.sin(angle) * 3, y: back.y + Math.cos(angle) * 3 };
    parts.push(`<path d="M ${round(l.x)} ${round(l.y)} L ${round(end.x)} ${round(end.y)} L ${round(r.x)} ${round(r.y)} Z" fill="${slate.stroke}" />`);
  }
  for (const row of geometry.rows) {
    const paint = row.focal ? focal : bar;
    parts.push(`<text x="${geometry.phases.length ? 12 : 0}" y="${round(row.y)}" dominant-baseline="middle" font-size="${LABEL_SIZE}" font-weight="${row.focal ? 650 : 520}" fill="${row.focal ? focal.text : ink}">${escapeXml(row.label)}</text>`);
    const { bar: box } = row;
    if (row.milestone) {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      parts.push(`<path d="M ${round(cx)} ${round(box.y)} L ${round(box.x + box.w)} ${round(cy)} L ${round(cx)} ${round(box.y + box.h)} L ${round(box.x)} ${round(cy)} Z" fill="${row.focal ? focal.stroke : ink}" stroke="${paper}" stroke-width="1.5" />`);
      continue;
    }
    const fill = row.done ? paint.stroke : paint.fill;
    parts.push(`<rect x="${round(box.x)}" y="${round(box.y)}" width="${round(box.w)}" height="${round(box.h)}" rx="4" fill="${fill}" stroke="${paint.stroke}" stroke-width="${row.focal ? 1.6 : 1.2}" />`);
  }
  if (geometry.today) {
    const red = FLAG_PAINT[theme].fill;
    parts.push(`<line x1="${round(geometry.today.x)}" y1="${round(AXIS_ROW - 6)}" x2="${round(geometry.today.x)}" y2="${round(axis.bottom)}" stroke="${red}" stroke-width="1.5" stroke-dasharray="4 3" />`);
    parts.push(`<rect x="${round(geometry.today.x - 19)}" y="${round(axis.bottom)}" width="38" height="16" rx="8" fill="${red}" />`);
    parts.push(`<text x="${round(geometry.today.x)}" y="${round(axis.bottom + 8.5)}" text-anchor="middle" dominant-baseline="middle" font-size="10.5" font-weight="700" fill="#ffffff">today</text>`);
  }
  const bounds = { ...geometry.bounds, h: geometry.bounds.h + (geometry.today ? 18 : 0) };
  return { markup: parts.join(""), bounds };
}

/* ------------------------------------------------------------------ words */

/** A plain reading of a Gantt chart: the span, then each task in order. */
export function explainGantt(chart: GanttChart): string[] {
  const times = resolveGantt(chart);
  const tasks = chart.phases.flatMap((group) => group.tasks);
  if (!tasks.length) return ["It has no tasks yet."];
  const when = (day: number) => (times.relative ? relativeDay(day, times.first) : shortDate(day));
  const spans = [...times.spans.values()];
  const start = Math.min(...spans.map((span) => span.start));
  const end = Math.max(...spans.map((span) => Math.max(span.end - 1, span.start)));
  const milestones = tasks.filter((task) => task.milestone).length;
  const work = tasks.length - milestones;
  const phases = chart.phases.filter((group) => group.label !== null).length;
  const counted = [work ? `${work} ${work === 1 ? "task" : "tasks"}` : "", milestones ? `${milestones} ${milestones === 1 ? "milestone" : "milestones"}` : ""].filter(Boolean).join(" and ");
  const range = times.relative ? `over ${lengthText(end - start + 1)}` : `from ${longDate(start)} to ${longDate(end)}`;
  const sentences = [`It plans ${counted}${phases ? ` in ${phases} ${phases === 1 ? "phase" : "phases"}` : ""}, ${range}.`];
  const label = new Map(tasks.map((task) => [task.id, task.label]));
  for (const group of chart.phases) {
    if (group.label !== null) sentences.push(`${group.label}:`);
    for (const task of group.tasks) {
      const span = times.spans.get(task.id)!;
      const waits = task.after?.length ? ` after ${listNames(task.after.map((id) => label.get(id) ?? id))}` : "";
      if (task.milestone) sentences.push(`${task.label} is a milestone on ${when(span.start)}${waits ? `,${waits}` : ""}.`);
      else sentences.push(`${task.label} runs ${lengthText(span.end - span.start)}${waits ? `${waits},` : ","} ${when(span.start)} to ${when(span.end - 1)}${task.done ? ", and is done" : ""}.`);
    }
  }
  const focal = tasks.filter((task) => task.role === "focal").map((task) => task.label);
  if (focal.length) sentences.push(`The focus is ${listNames(focal)}.`);
  if (times.today !== null) sentences.push(`Today is marked at ${times.relative ? when(times.today) : longDate(times.today)}.`);
  return sentences;
}

/* ------------------------------------------------------------------ Mermaid */

function mermaidText(value: string): string {
  return value.replace(/[:;#\n]/g, " ").replace(/\s+/g, " ").trim();
}

/** A Mermaid `gantt` of the same plan. Lengths are written in days; a plan without dates starts on a set Monday. */
export function ganttToMermaid(model: DiagramModel, chart: GanttChart): string {
  const times = resolveGantt(chart);
  const base = times.relative ? dayOf("2024-01-01") - times.first : 0;
  const lines = ["gantt"];
  if (model.meta.title) lines.push(`  title ${mermaidText(model.meta.title)}`);
  lines.push("  dateFormat YYYY-MM-DD");
  if (times.relative) lines.push("  %% This plan has no dates; it starts on 2024-01-01 here.");
  for (const group of chart.phases) {
    if (group.label !== null) lines.push(`  section ${mermaidText(group.label)}`);
    else if (chart.phases.length > 1) lines.push("  section Tasks");
    for (const task of group.tasks) {
      const span = times.spans.get(task.id)!;
      const tags = [task.done ? "done" : "", task.role === "focal" ? "crit" : "", task.milestone ? "milestone" : ""].filter(Boolean);
      const start = task.after?.length && !task.start ? `after ${task.after.join(" ")}` : isoOf(span.start + base);
      const length = task.milestone ? "0d" : `${span.end - span.start}d`;
      lines.push(`  ${mermaidText(task.label)} :${[...tags, task.id, start, length].join(", ")}`);
    }
  }
  return lines.join("\n");
}

/** Mermaid `gantt` rewritten as Ensemble text. Settings with no Ensemble form are left out and named. */
export function mermaidGanttToText(text: string): { text: string; dropped: string[] } {
  const out: string[] = ["type gantt"];
  const body: string[] = [];
  const dropped = new Set<string>();
  const used = new Map<string, string>();
  let open = false;
  let anonymous = 0;
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^gantt\b/i.test(line)) continue;
    let match = /^title\s+(.+)$/i.exec(line);
    if (match) {
      out.push(`title ${match[1]!.trim()}`);
      continue;
    }
    match = /^dateFormat\s+(.+)$/i.exec(line);
    if (match) {
      if (match[1]!.trim() !== "YYYY-MM-DD") dropped.add(`dateFormat ${match[1]!.trim()} (only YYYY-MM-DD is read)`);
      continue;
    }
    if (/^(axisFormat|tickInterval|todayMarker|excludes|includes|weekday|weekend|inclusiveEndDates|topAxis|displayMode|accTitle|accDescr)\b/i.test(line)) {
      dropped.add(line.split(/\s+/)[0]!);
      continue;
    }
    match = /^section\s+(.+)$/i.exec(line);
    if (match) {
      if (open) body.push("}", "");
      body.push(`phase ${quoteText(match[1]!.trim())} {`);
      open = true;
      continue;
    }
    match = /^(.+?)\s*:\s*(.+)$/.exec(line);
    if (!match) {
      dropped.add(line.split(/\s+/)[0]!);
      continue;
    }
    const label = match[1]!.trim();
    const fields = match[2]!.split(",").map((field) => field.trim()).filter(Boolean);
    const tags = new Set<string>();
    while (fields.length && /^(done|active|crit|milestone)$/i.test(fields[0]!)) tags.add(fields.shift()!.toLowerCase());
    let id: string | undefined;
    if (fields.length >= 3) id = fields.shift();
    else if (fields.length === 2 && !/^after\s/i.test(fields[0]!) && !DATE.test(fields[0]!)) id = fields.shift();
    const parts: string[] = [];
    const taskId = id && isChartId(id) ? slugId(id, used) : slugId(label, used, `task${++anonymous}`);
    const statement = tags.has("milestone") ? "milestone" : "task";
    parts.push(statement, taskId);
    if (label !== taskId) parts.push(quoteText(label));
    const startField = fields.length === 2 ? fields[0]! : null;
    const endField = fields.length === 2 ? fields[1]! : fields[0] ?? null;
    if (startField) {
      const after = /^after\s+(.+)$/i.exec(startField);
      if (after) parts.push(`after ${after[1]!.trim().split(/\s+/).map((ref) => slugId(ref, used)).join(", ")}`);
      else if (isDate(startField)) parts.push(statement === "milestone" ? startField : `start ${startField}`);
    }
    if (endField && statement === "task") {
      const length = /^(\d+(?:\.\d+)?)\s*(d|w)$/i.exec(endField);
      if (length) parts.push(`${length[2]!.toLowerCase() === "w" ? "weeks" : "days"} ${length[1]}`);
      else if (isDate(endField)) parts.push(`end ${isoOf(dayOf(endField) - 1)}`);
      else dropped.add(`length ${endField}`);
    }
    if (tags.has("crit")) parts.push("focal");
    if (tags.has("done")) parts.push("done");
    if (tags.has("active")) dropped.add("active");
    body.push(`${open ? "  " : ""}${parts.join(" ")}`);
  }
  if (open) body.push("}");
  return { text: `${[...out, "", ...body].join("\n")}\n`, dropped: [...dropped] };
}
