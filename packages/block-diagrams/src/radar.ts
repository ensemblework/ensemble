/**
 * Radar charts: a few axes around a centre and one closed shape per series. Rings at fifths, ticks on the
 * top axis only, dots only on the focal series, and the axis and series budget are adapted from
 * diagram-design (cathrynlavery/diagram-design, MIT).
 */
import { ChartReport, escapeXml, head, isChartId, listNames, numberText, quoteText, readNumber, round, slugId, textWidth, type ChartLine } from "./chart-text.js";
import { FOCAL_LIMIT, RADAR_BUDGET } from "./kinds.js";
import { FOCAL_PAINT } from "./look.js";
import type { DiagramModel, PaletteColor, RadarChart } from "./model.js";
import { DIAGRAM_LINE, PALETTE, type DiagramTheme, type Paint } from "./palette.js";

/** A round top for a scale: 1, 5, 10, 100 or the next tidy step above the largest value. */
function niceMax(value: number): number {
  if (value <= 1) return 1;
  if (value <= 5) return 5;
  if (value <= 10) return 10;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (value <= step * power) return step * power;
  return 10 * power;
}

/** Read the statements of a `type radar` text. `title`, `type` and `footer` are read by the caller. */
export function parseRadar(lines: ChartLine[], model: DiagramModel, report: ChartReport): RadarChart {
  const chart: RadarChart = { kind: "radar", min: 0, max: 0, axes: [], series: [] };
  const seriesLines: Array<{ at: ChartLine; index: number }> = [];
  let scale: { at: ChartLine } | null = null;
  const axisLine = new Map<string, ChartLine>();
  for (const at of lines) {
    const word = head(at);
    if (word === "type" || word === "title" || word === "footer") continue;
    if (word === "scale" || word === "range") {
      const numbers = at.tokens.slice(1).filter((token) => token.value !== "," && token.value.toLowerCase() !== "to").map(readNumber);
      if (numbers.length === 2 && numbers.every((value) => value !== null) && numbers[1]! > numbers[0]!) {
        chart.min = numbers[0]!;
        chart.max = numbers[1]!;
        scale = { at };
      } else if (numbers.length === 1 && numbers[0] !== null && numbers[0]! > 0) {
        chart.max = numbers[0]!;
        scale = { at };
      } else report.error(at, "Write scale and the lowest and highest score: scale 0 10.");
      continue;
    }
    if (word === "axis") {
      const tokens = at.tokens.slice(1).filter((token) => token.value !== ",");
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i]!;
        if (token.quoted) {
          report.error(at, 'Give each axis an id, then its label in quotes: axis cost "Cost".', token);
          continue;
        }
        if (!isChartId(token.value)) {
          report.error(at, 'Give each axis an id, then its label in quotes: axis cost "Cost".', token);
          continue;
        }
        const label = tokens[i + 1]?.quoted ? tokens[i + 1]!.value.trim() : token.value;
        if (tokens[i + 1]?.quoted) i += 1;
        if (chart.axes.some((axis) => axis.id.toLowerCase() === token.value.toLowerCase())) {
          report.warn(at, `The axis “${token.value}” is there twice; I kept one.`, token, token.value);
          continue;
        }
        chart.axes.push({ id: token.value, label: label || token.value });
        axisLine.set(token.value, at);
      }
      continue;
    }
    if (word === "series" || word === "curve") {
      const tokens = at.tokens.slice(1).filter((token) => token.value !== "," && token.value !== ":");
      const idToken = tokens[0];
      if (!idToken || idToken.quoted || !isChartId(idToken.value)) {
        report.error(at, 'Give the series an id, a label in quotes and one score per axis: series ours "Our plan" 8 6 7.', idToken);
        continue;
      }
      if (chart.series.some((series) => series.id.toLowerCase() === idToken.value.toLowerCase())) {
        report.warn(at, `The series “${idToken.value}” is there twice; I kept the first.`, idToken, idToken.value);
        continue;
      }
      const series: RadarChart["series"][number] = { id: idToken.value, label: idToken.value, values: [] };
      let labelled = false;
      for (const token of tokens.slice(1)) {
        const word = token.quoted ? "" : token.value.toLowerCase();
        if (token.quoted && !labelled) {
          series.label = token.value.trim() || idToken.value;
          labelled = true;
        } else if (word === "focal") series.role = "focal";
        else if (word === "values" || word === "{" || word === "}") continue;
        else {
          const value = readNumber(token);
          if (value === null) report.warn(at, `I skipped “${token.value}”. A series takes a label in quotes, its scores and focal.`, token, idToken.value);
          else series.values.push(value);
        }
      }
      chart.series.push(series);
      seriesLines.push({ at, index: chart.series.length - 1 });
      continue;
    }
    report.error(at, "I couldn’t read this line, so I skipped it. Write scale, axis, series, title or footer.");
  }
  const all = chart.series.flatMap((series) => series.values);
  if (!scale) {
    chart.min = Math.min(0, ...all);
    chart.max = niceMax(Math.max(1, ...all));
  }
  for (const { at, index } of seriesLines) {
    const series = chart.series[index]!;
    if (chart.axes.length && series.values.length !== chart.axes.length) {
      report.warn(at, `“${series.label}” has ${series.values.length} ${series.values.length === 1 ? "score" : "scores"} for ${chart.axes.length} axes; ${series.values.length < chart.axes.length ? "I drew the missing ones at the lowest score" : "I left out the extra ones"}.`, undefined, series.id);
      series.values = series.values.slice(0, chart.axes.length);
      while (series.values.length < chart.axes.length) series.values.push(chart.min);
    }
    if (series.values.some((value) => value < chart.min || value > chart.max)) {
      report.warn(at, `“${series.label}” has a score outside the scale of ${numberText(chart.min)} to ${numberText(chart.max)}; I drew it at the edge.`, undefined, series.id);
    }
  }
  const last = lines.at(-1);
  if (chart.axes.length < RADAR_BUDGET.minAxes && last) {
    report.warn(axisLine.values().next().value ?? last, `A radar chart needs at least ${RADAR_BUDGET.minAxes} axes to make a shape; this one has ${chart.axes.length}. Use a bar chart for fewer.`);
  }
  if (chart.axes.length > RADAR_BUDGET.axes) {
    const extra = chart.axes[RADAR_BUDGET.axes]!;
    report.warn(axisLine.get(extra.id)!, `A radar chart reads best with up to ${RADAR_BUDGET.axes} axes; this one has ${chart.axes.length}. Keep the ones that tell the series apart.`, undefined, extra.id);
  }
  if (chart.series.length > RADAR_BUDGET.series) {
    report.warn(seriesLines[RADAR_BUDGET.series]!.at, `A radar chart reads best with up to ${RADAR_BUDGET.series} series; this one has ${chart.series.length}. Compare fewer, or split them across two charts.`, undefined, chart.series[RADAR_BUDGET.series]!.id);
  }
  const focal = chart.series.filter((series) => series.role === "focal");
  if (focal.length > FOCAL_LIMIT) {
    const entry = seriesLines.find(({ index }) => chart.series[index] === focal[FOCAL_LIMIT]);
    if (entry) report.warn(entry.at, `${focal.length} series are focal. Keep focal for the one or two that matter most.`, undefined, focal[FOCAL_LIMIT]!.id);
  }
  void model;
  return chart;
}

/** The statements of a radar chart, as `parseRadar` reads them. */
export function printRadar(chart: RadarChart): string[] {
  const lines = [`scale ${numberText(chart.min)} ${numberText(chart.max)}`, ""];
  for (const axis of chart.axes) lines.push(`axis ${axis.id}${axis.label !== axis.id ? ` ${quoteText(axis.label)}` : ""}`);
  if (chart.series.length) lines.push("");
  for (const series of chart.series) {
    lines.push(`series ${series.id}${series.label !== series.id ? ` ${quoteText(series.label)}` : ""} ${series.values.map(numberText).join(" ")}${series.role === "focal" ? " focal" : ""}`.replace(/ +$/, ""));
  }
  return lines;
}

/* ------------------------------------------------------------------ geometry */

const RADIUS = 140;
const SERIES_COLORS: PaletteColor[] = ["blue", "teal", "purple", "pink", "slate"];

export interface RadarGeometry {
  center: { x: number; y: number };
  radius: number;
  rings: Array<{ points: Array<{ x: number; y: number }>; value: number; tick: { x: number; y: number } }>;
  spokes: Array<{ x: number; y: number; label: string; labelAt: { x: number; y: number; anchor: "start" | "middle" | "end" } }>;
  shapes: Array<{ id: string; label: string; focal: boolean; color: number; points: Array<{ x: number; y: number }> }>;
  legend: Array<{ label: string; focal: boolean; color: number; x: number; y: number }>;
  bounds: { x: number; y: number; w: number; h: number };
}

/** Where rings, spokes, shapes and the legend sit. */
export function radarGeometry(chart: RadarChart): RadarGeometry {
  const n = Math.max(chart.axes.length, 1);
  const center = { x: 0, y: 0 };
  const angle = (index: number) => -Math.PI / 2 + (index * 2 * Math.PI) / n;
  const at = (index: number, fraction: number) => ({ x: center.x + Math.cos(angle(index)) * RADIUS * fraction, y: center.y + Math.sin(angle(index)) * RADIUS * fraction });
  const span = chart.max - chart.min || 1;
  const fraction = (value: number) => Math.min(1, Math.max(0, (value - chart.min) / span));
  const rings = [0.2, 0.4, 0.6, 0.8, 1].map((part) => ({
    points: chart.axes.map((_, index) => at(index, part)),
    value: chart.min + span * part,
    tick: at(0, part),
  }));
  const spokes = chart.axes.map((axis, index) => {
    const end = at(index, 1);
    const out = at(index, 1 + 22 / RADIUS);
    const cos = Math.cos(angle(index));
    const anchor: "start" | "middle" | "end" = cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle";
    return { x: end.x, y: end.y, label: axis.label, labelAt: { x: out.x, y: out.y, anchor } };
  });
  let colorIndex = 0;
  const shapes = chart.series.map((series) => ({
    id: series.id,
    label: series.label,
    focal: series.role === "focal",
    color: series.role === "focal" ? -1 : colorIndex++ % SERIES_COLORS.length,
    points: series.values.map((value, index) => at(index, fraction(value))),
  }));
  let minX = -RADIUS;
  let maxX = RADIUS;
  let minY = -RADIUS - 30;
  let maxY = RADIUS + 26;
  for (const spoke of spokes) {
    const width = textWidth(spoke.label, 12.5);
    const left = spoke.labelAt.anchor === "start" ? spoke.labelAt.x : spoke.labelAt.anchor === "end" ? spoke.labelAt.x - width : spoke.labelAt.x - width / 2;
    minX = Math.min(minX, left - 4);
    maxX = Math.max(maxX, left + width + 4);
    minY = Math.min(minY, spoke.labelAt.y - 12);
    maxY = Math.max(maxY, spoke.labelAt.y + 12);
  }
  const legend: RadarGeometry["legend"] = [];
  let x = minX;
  let y = maxY + 14;
  for (const shape of shapes) {
    const width = textWidth(shape.label, 12) + 34;
    if (x + width > maxX && x > minX) {
      x = minX;
      y += 20;
    }
    legend.push({ label: shape.label, focal: shape.focal, color: shape.color, x, y });
    x += width;
  }
  if (legend.length) maxY = y + 10;
  return { center, radius: RADIUS, rings, spokes, shapes, legend, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

/* ------------------------------------------------------------------ drawing */

function seriesPaint(color: number, theme: DiagramTheme): Paint {
  return color < 0 ? FOCAL_PAINT[theme] : PALETTE[theme][SERIES_COLORS[color]!];
}

function polygon(points: Array<{ x: number; y: number }>): string {
  return points.map((point) => `${round(point.x)},${round(point.y)}`).join(" ");
}

/** The radar chart's marks in diagram coordinates; the caller adds paper, title and footer. */
export function radarSvg(chart: RadarChart, theme: DiagramTheme, paper: string): { markup: string; bounds: RadarGeometry["bounds"] } {
  const geometry = radarGeometry(chart);
  const ink = DIAGRAM_LINE[theme];
  const slate = PALETTE[theme].slate;
  const parts: string[] = [];
  for (const ring of geometry.rings) {
    if (ring.points.length >= 3) parts.push(`<polygon points="${polygon(ring.points)}" fill="none" stroke="${slate.stroke}" stroke-opacity="${ring.value === chart.max ? 0.7 : 0.3}" stroke-width="1" />`);
  }
  for (const spoke of geometry.spokes) {
    parts.push(`<line x1="${geometry.center.x}" y1="${geometry.center.y}" x2="${round(spoke.x)}" y2="${round(spoke.y)}" stroke="${slate.stroke}" stroke-opacity="0.4" stroke-width="1" />`);
    parts.push(`<text x="${round(spoke.labelAt.x)}" y="${round(spoke.labelAt.y)}" text-anchor="${spoke.labelAt.anchor}" dominant-baseline="middle" font-size="12.5" font-weight="600" fill="${ink}">${escapeXml(spoke.label)}</text>`);
  }
  if (geometry.spokes.length) {
    for (const ring of geometry.rings) {
      const label = numberText(ring.value);
      const width = textWidth(label, 10) + 6;
      parts.push(`<rect x="${round(ring.tick.x + 4)}" y="${round(ring.tick.y - 7)}" width="${round(width)}" height="14" rx="3" fill="${paper}" fill-opacity="0.85" />`);
      parts.push(`<text x="${round(ring.tick.x + 7)}" y="${round(ring.tick.y)}" dominant-baseline="middle" font-size="10" font-weight="560" fill="${slate.text}" fill-opacity="0.8">${escapeXml(label)}</text>`);
    }
  }
  const ordered = [...geometry.shapes.filter((shape) => !shape.focal), ...geometry.shapes.filter((shape) => shape.focal)];
  for (const shape of ordered) {
    if (shape.points.length < 2) continue;
    const paint = seriesPaint(shape.color, theme);
    parts.push(`<polygon points="${polygon(shape.points)}" fill="${paint.stroke}" fill-opacity="${shape.focal ? 0.26 : 0.14}" stroke="${paint.stroke}" stroke-width="${shape.focal ? 2.2 : 1.5}" stroke-linejoin="round" />`);
    if (shape.focal) for (const point of shape.points) parts.push(`<circle cx="${round(point.x)}" cy="${round(point.y)}" r="3.5" fill="${paint.stroke}" stroke="${paper}" stroke-width="1.2" />`);
  }
  for (const item of geometry.legend) {
    const paint = seriesPaint(item.color, theme);
    parts.push(`<rect x="${round(item.x)}" y="${round(item.y - 6)}" width="18" height="12" rx="3" fill="${paint.stroke}" fill-opacity="${item.focal ? 0.45 : 0.3}" stroke="${paint.stroke}" stroke-width="${item.focal ? 2 : 1.3}" />`);
    parts.push(`<text x="${round(item.x + 24)}" y="${round(item.y)}" dominant-baseline="middle" font-size="12" font-weight="${item.focal ? 650 : 520}" fill="${item.focal ? FOCAL_PAINT[theme].text : ink}">${escapeXml(item.label)}</text>`);
  }
  return { markup: parts.join(""), bounds: geometry.bounds };
}

/* ------------------------------------------------------------------ words */

/** A plain reading of a radar chart: the axes and scale, then each series' strongest and weakest axes. */
export function explainRadar(chart: RadarChart): string[] {
  if (!chart.axes.length) return ["It has no axes yet."];
  const sentences = [`It compares ${chart.series.length === 1 ? "one series" : `${chart.series.length} series`} on ${chart.axes.length} axes, ${listNames(chart.axes.map((axis) => axis.label))}, each scored from ${numberText(chart.min)} to ${numberText(chart.max)}.`];
  for (const series of chart.series) {
    const scores = series.values.map((value, index) => `${chart.axes[index]?.label ?? `axis ${index + 1}`} ${numberText(value)}`);
    const high = Math.max(...series.values);
    const low = Math.min(...series.values);
    const best = chart.axes.filter((_, index) => series.values[index] === high).map((axis) => axis.label);
    const worst = chart.axes.filter((_, index) => series.values[index] === low).map((axis) => axis.label);
    const shape = high === low ? "even on every axis" : `strongest on ${listNames(best)} and weakest on ${listNames(worst)}`;
    sentences.push(`${series.label}: ${scores.join(", ")}; ${shape}.`);
  }
  const focal = chart.series.filter((series) => series.role === "focal").map((series) => series.label);
  if (focal.length) sentences.push(`The focus is ${listNames(focal)}.`);
  return sentences;
}

/* ------------------------------------------------------------------ Mermaid */

function mermaidLabel(value: string): string {
  return value.replace(/["\n]/g, " ").trim();
}

/** A Mermaid `radar-beta` of the same axes and series. Focal has no Mermaid form. */
export function radarToMermaid(model: DiagramModel, chart: RadarChart): string {
  const lines = ["radar-beta"];
  if (model.meta.title) lines.push(`  title ${mermaidLabel(model.meta.title)}`);
  if (chart.axes.length) lines.push(`  axis ${chart.axes.map((axis) => `${axis.id}["${mermaidLabel(axis.label)}"]`).join(", ")}`);
  for (const series of chart.series) lines.push(`  curve ${series.id}["${mermaidLabel(series.label)}"]{${series.values.map(numberText).join(", ")}}`);
  lines.push(`  max ${numberText(chart.max)}`, `  min ${numberText(chart.min)}`);
  return lines.join("\n");
}

/** Mermaid `radar-beta` rewritten as Ensemble text. Settings with no Ensemble form are left out and named. */
export function mermaidRadarToText(text: string): { text: string; dropped: string[] } {
  const out = ["type radar"];
  const axes: string[] = [];
  const series: string[] = [];
  const dropped = new Set<string>();
  const used = new Map<string, string>();
  let min: string | null = null;
  let max: string | null = null;
  const entries = (rest: string) => [...rest.matchAll(/([A-Za-z_][\w-]*)\s*(?:\[\s*"?([^"\]]*)"?\s*\])?\s*(\{[^}]*\})?/g)];
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^radar(-beta)?\b/i.test(line)) continue;
    let match = /^title\s+(.+)$/i.exec(line);
    if (match) {
      out.push(`title ${match[1]!.trim()}`);
      continue;
    }
    match = /^(min|max)\s+(-?\d+(?:\.\d+)?)$/i.exec(line);
    if (match) {
      if (match[1]!.toLowerCase() === "min") min = match[2]!;
      else max = match[2]!;
      continue;
    }
    match = /^axis\s+(.+)$/i.exec(line);
    if (match) {
      for (const entry of entries(match[1]!)) {
        const id = slugId(entry[1]!, used);
        const label = entry[2]?.trim();
        axes.push(`axis ${id}${label && label !== id ? ` ${quoteText(label)}` : ""}`);
      }
      continue;
    }
    match = /^curve\s+(.+)$/i.exec(line);
    if (match) {
      for (const entry of entries(match[1]!)) {
        const id = slugId(entry[1]!, used);
        const label = entry[2]?.trim();
        const body = entry[3]?.slice(1, -1) ?? "";
        if (/:/.test(body)) {
          dropped.add("scores written as axis: value");
          continue;
        }
        const values = body.split(",").map((value) => value.trim()).filter(Boolean);
        series.push(`series ${id}${label && label !== id ? ` ${quoteText(label)}` : ""} ${values.join(" ")}`.trimEnd());
      }
      continue;
    }
    dropped.add(line.split(/\s+/)[0]!);
  }
  const lines = [...out];
  if (max !== null) lines.push(`scale ${min ?? "0"} ${max}`);
  lines.push("", ...axes, "", ...series);
  return { text: `${lines.join("\n")}\n`, dropped: [...dropped] };
}
