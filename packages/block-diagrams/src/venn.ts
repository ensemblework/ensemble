/**
 * Venn diagrams: two or three circles and the labels where they meet. Honest radii when sizes are given,
 * one accent for the overlap that matters, and the three-set limit are adapted from diagram-design
 * (cathrynlavery/diagram-design, MIT).
 */
import { ChartReport, escapeXml, head, isChartId, listNames, numberText, quoteText, readNumber, round, textWidth, type ChartLine } from "./chart-text.js";
import { FOCAL_LIMIT, VENN_BUDGET } from "./kinds.js";
import { FOCAL_PAINT } from "./look.js";
import type { DiagramModel, PaletteColor, VennChart } from "./model.js";
import { DIAGRAM_LINE, PALETTE, type DiagramTheme } from "./palette.js";
import { wrapWords } from "./shapes.js";

/** Read the statements of a `type venn` text. `title`, `type` and `footer` are read by the caller. */
export function parseVenn(lines: ChartLine[], model: DiagramModel, report: ChartReport): VennChart {
  const chart: VennChart = { kind: "venn", sets: [], overlaps: [] };
  const setLine = new Map<string, ChartLine>();
  const overlapLines: ChartLine[] = [];
  const find = (raw: string) => chart.sets.find((set) => set.id.toLowerCase() === raw.toLowerCase());
  for (const at of lines) {
    const word = head(at);
    if (word === "type" || word === "title" || word === "footer") continue;
    if (word === "set" || word === "circle") {
      const tokens = at.tokens.slice(1);
      const idToken = tokens[0];
      if (!idToken || idToken.quoted || !isChartId(idToken.value)) {
        report.error(at, 'Give the set an id, then its label in quotes: set eng "Engineering".', idToken);
        continue;
      }
      if (find(idToken.value)) {
        report.warn(at, `The set “${idToken.value}” is there twice; I kept the first.`, idToken, idToken.value);
        continue;
      }
      if (chart.sets.length >= VENN_BUDGET.sets) {
        report.error(at, `A Venn diagram draws two or three sets; four circles can’t show every overlap. I left out “${idToken.value}”.`, idToken, idToken.value);
        continue;
      }
      const set: VennChart["sets"][number] = { id: idToken.value, label: idToken.value };
      let labelled = false;
      for (const token of tokens.slice(1)) {
        const value = readNumber(token);
        if (token.quoted && !labelled) {
          set.label = token.value.trim() || idToken.value;
          labelled = true;
        } else if (!token.quoted && token.value.toLowerCase() === "focal") set.role = "focal";
        else if (!token.quoted && token.value.toLowerCase() === "size") continue;
        else if (value !== null && value > 0 && set.size === undefined) set.size = value;
        else report.warn(at, `I skipped “${token.value}”. A set takes a label in quotes, a size above zero and focal.`, token, idToken.value);
      }
      chart.sets.push(set);
      setLine.set(set.id, at);
      continue;
    }
    if (word === "overlap" || word === "both" || word === "shared") {
      const tokens = at.tokens.slice(1).filter((token) => token.value !== "," && token.value !== "&" && token.value !== ":" && token.value.toLowerCase() !== "and");
      const ids: string[] = [];
      let label = "";
      let focal = false;
      let failed = false;
      for (const token of tokens) {
        if (token.quoted) {
          if (!label) label = token.value.trim();
          else report.warn(at, `I skipped “${token.value}”; an overlap takes one label.`, token);
          continue;
        }
        if (token.value.toLowerCase() === "focal") {
          focal = true;
          continue;
        }
        const set = find(token.value);
        if (!set) {
          report.error(at, `There is no set “${token.value}”. Declare it with set ${token.value} "Label" above.`, token);
          failed = true;
          continue;
        }
        if (!ids.includes(set.id)) ids.push(set.id);
      }
      if (failed) continue;
      if (ids.length < 2) {
        report.error(at, 'An overlap names two or three sets, then its label: overlap eng design "Prototypes".');
        continue;
      }
      const key = [...ids].sort().join("+");
      if (chart.overlaps.some((overlap) => [...overlap.sets].sort().join("+") === key)) {
        report.warn(at, "This overlap is labelled twice; I kept the first.");
        continue;
      }
      chart.overlaps.push({ sets: ids, label, ...(focal ? { role: "focal" as const } : {}) });
      overlapLines.push(at);
      continue;
    }
    report.error(at, "I couldn’t read this line, so I skipped it. Write set, overlap, title or footer.");
  }
  if (chart.sets.length === 1) report.warn(setLine.get(chart.sets[0]!.id)!, "A Venn diagram needs at least two sets to show an overlap.");
  const sized = chart.sets.filter((set) => set.size !== undefined);
  if (sized.length && sized.length < chart.sets.length) {
    const missing = chart.sets.find((set) => set.size === undefined)!;
    report.warn(setLine.get(missing.id)!, "Give every set a size, or none; I drew the sets without one at the average size.", undefined, missing.id);
  }
  const focal = [...chart.sets.filter((set) => set.role === "focal"), ...chart.overlaps.filter((overlap) => overlap.role === "focal")];
  if (focal.length > FOCAL_LIMIT) {
    const at = overlapLines.at(-1) ?? [...setLine.values()].at(-1);
    if (at) report.warn(at, `${focal.length} sets and overlaps are focal. Keep focal for the one or two that matter most.`);
  }
  void model;
  return chart;
}

/** The statements of a Venn diagram, as `parseVenn` reads them. */
export function printVenn(chart: VennChart): string[] {
  const lines = chart.sets.map((set) => `set ${set.id}${set.label !== set.id ? ` ${quoteText(set.label)}` : ""}${set.size !== undefined ? ` ${numberText(set.size)}` : ""}${set.role === "focal" ? " focal" : ""}`);
  if (chart.overlaps.length) lines.push("");
  for (const overlap of chart.overlaps) lines.push(`overlap ${overlap.sets.join(" ")}${overlap.label ? ` ${quoteText(overlap.label)}` : ""}${overlap.role === "focal" ? " focal" : ""}`);
  return lines;
}

/* ------------------------------------------------------------------ geometry */

const RADIUS = 110;
const SET_COLORS: PaletteColor[] = ["blue", "green", "purple"];

export interface VennGeometry {
  circles: Array<{ id: string; label: string; x: number; y: number; r: number; focal: boolean; color: number; lines: string[]; labelAt: { x: number; y: number } }>;
  labels: Array<{ sets: string[]; lines: string[]; x: number; y: number; focal: boolean }>;
  bounds: { x: number; y: number; w: number; h: number };
}

/** Where each circle and label sits. Radii follow the square root of each size, so areas compare honestly. */
export function vennGeometry(chart: VennChart): VennGeometry {
  const sizes = chart.sets.map((set) => set.size);
  const known = sizes.filter((size): size is number => size !== undefined);
  const average = known.length ? known.reduce((sum, size) => sum + size, 0) / known.length : 1;
  const largest = known.length ? Math.max(...known) : 1;
  const radii = chart.sets.map((set) => (known.length ? Math.max(0.4, Math.sqrt((set.size ?? average) / largest)) * RADIUS : RADIUS));
  const centers: Array<{ x: number; y: number }> = [];
  if (chart.sets.length === 1) centers.push({ x: 0, y: 0 });
  else if (chart.sets.length === 2) {
    const gap = (radii[0]! + radii[1]!) * 0.62;
    centers.push({ x: -gap / 2, y: 0 }, { x: gap / 2, y: 0 });
  } else if (chart.sets.length === 3) {
    const mean = (radii[0]! + radii[1]! + radii[2]!) / 3;
    const reach = mean * 0.66;
    centers.push({ x: -reach * 0.866, y: -reach * 0.5 }, { x: reach * 0.866, y: -reach * 0.5 }, { x: 0, y: reach });
  }
  const middle = centers.length ? { x: centers.reduce((sum, c) => sum + c.x, 0) / centers.length, y: centers.reduce((sum, c) => sum + c.y, 0) / centers.length } : { x: 0, y: 0 };
  const away = (from: { x: number; y: number }, of: { x: number; y: number }) => {
    const dx = from.x - of.x;
    const dy = from.y - of.y;
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
  };
  const circles = chart.sets.map((set, index) => {
    const center = centers[index]!;
    const r = radii[index]!;
    const out = chart.sets.length === 1 ? { x: 0, y: 0 } : away(center, middle);
    const lines = wrapWords(set.label, r * 0.9, textWidth("n", 13.5)).slice(0, 2);
    return { id: set.id, label: set.label, x: center.x, y: center.y, r, focal: set.role === "focal", color: index, lines, labelAt: { x: center.x + out.x * r * 0.5, y: center.y + out.y * r * 0.5 } };
  });
  const indexOf = new Map(chart.sets.map((set, index) => [set.id, index]));
  const labels = chart.overlaps.map((overlap) => {
    const members = overlap.sets.map((id) => indexOf.get(id)!).filter((index) => index !== undefined);
    let point: { x: number; y: number };
    if (members.length >= 3) point = { ...middle };
    else {
      const [a, b] = members.map((index) => circles[index]!);
      const d = Math.hypot(b!.x - a!.x, b!.y - a!.y) || 1;
      const along = (d + a!.r - b!.r) / 2;
      point = { x: a!.x + ((b!.x - a!.x) / d) * along, y: a!.y + ((b!.y - a!.y) / d) * along };
      if (chart.sets.length === 3) {
        const other = circles.find((_, index) => !members.includes(index))!;
        const push = away(point, other);
        point = { x: point.x + push.x * RADIUS * 0.2, y: point.y + push.y * RADIUS * 0.2 };
      }
    }
    return { sets: overlap.sets, lines: wrapWords(overlap.label, RADIUS * 0.62, textWidth("n", 12)).slice(0, 2), x: point.x, y: point.y, focal: overlap.role === "focal" };
  });
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const circle of circles) {
    minX = Math.min(minX, circle.x - circle.r);
    maxX = Math.max(maxX, circle.x + circle.r);
    minY = Math.min(minY, circle.y - circle.r);
    maxY = Math.max(maxY, circle.y + circle.r);
  }
  if (!circles.length) {
    minX = minY = -40;
    maxX = maxY = 40;
  }
  return { circles, labels, bounds: { x: minX - 6, y: minY - 6, w: maxX - minX + 12, h: maxY - minY + 12 } };
}

/* ------------------------------------------------------------------ drawing */

function textBlock(lines: string[], x: number, y: number, size: number, weight: number, fill: string, paper: string | null): string {
  const height = size * 1.25;
  const top = y - ((lines.length - 1) * height) / 2;
  const parts: string[] = [];
  if (paper) {
    const width = Math.max(...lines.map((line) => textWidth(line, size))) + 10;
    parts.push(`<rect x="${round(x - width / 2)}" y="${round(top - height / 2 - 1)}" width="${round(width)}" height="${round(lines.length * height + 2)}" rx="4" fill="${paper}" fill-opacity="0.82" />`);
  }
  lines.forEach((line, at) => parts.push(`<text x="${round(x)}" y="${round(top + at * height)}" text-anchor="middle" dominant-baseline="middle" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(line)}</text>`));
  return parts.join("");
}

/** The Venn diagram's marks in diagram coordinates; the caller adds paper, title and footer. */
export function vennSvg(chart: VennChart, theme: DiagramTheme, paper: string): { markup: string; bounds: VennGeometry["bounds"] } {
  const geometry = vennGeometry(chart);
  const ink = DIAGRAM_LINE[theme];
  const gold = FOCAL_PAINT[theme];
  const parts: string[] = [];
  const clip = (index: number) => `udl-venn-${index}`;
  parts.push(`<defs>${geometry.circles.map((circle, index) => `<clipPath id="${clip(index)}"><circle cx="${round(circle.x)}" cy="${round(circle.y)}" r="${round(circle.r)}" /></clipPath>`).join("")}</defs>`);
  for (const circle of geometry.circles) {
    const paint = circle.focal ? gold : PALETTE[theme][SET_COLORS[circle.color]!];
    parts.push(`<circle cx="${round(circle.x)}" cy="${round(circle.y)}" r="${round(circle.r)}" fill="${paint.stroke}" fill-opacity="${circle.focal ? 0.26 : 0.16}" />`);
  }
  const indexOf = new Map(geometry.circles.map((circle, index) => [circle.id, index]));
  for (const label of geometry.labels) {
    if (!label.focal) continue;
    const members = label.sets.map((id) => indexOf.get(id)!);
    let shape = "";
    const last = geometry.circles[members.at(-1)!]!;
    shape = `<circle cx="${round(last.x)}" cy="${round(last.y)}" r="${round(last.r)}" fill="${gold.stroke}" fill-opacity="0.55" />`;
    for (const index of members.slice(0, -1).reverse()) shape = `<g clip-path="url(#${clip(index)})">${shape}</g>`;
    parts.push(shape);
  }
  for (const circle of geometry.circles) {
    const paint = circle.focal ? gold : PALETTE[theme][SET_COLORS[circle.color]!];
    parts.push(`<circle cx="${round(circle.x)}" cy="${round(circle.y)}" r="${round(circle.r)}" fill="none" stroke="${paint.stroke}" stroke-width="${circle.focal ? 2.2 : 1.5}" />`);
    parts.push(textBlock(circle.lines, circle.labelAt.x, circle.labelAt.y, 13.5, 650, circle.focal ? gold.text : paint.text, null));
  }
  for (const label of geometry.labels) {
    if (!label.lines.length) continue;
    parts.push(textBlock(label.lines, label.x, label.y, 12, label.focal ? 700 : 560, label.focal ? gold.text : ink, label.focal ? null : paper));
  }
  return { markup: parts.join(""), bounds: geometry.bounds };
}

/* ------------------------------------------------------------------ words */

/** A plain reading of a Venn diagram: the sets, their sizes, then what each overlap holds. */
export function explainVenn(chart: VennChart): string[] {
  if (!chart.sets.length) return ["It has no sets yet."];
  const name = new Map(chart.sets.map((set) => [set.id, set.label]));
  const sentences = [`It shows how ${chart.sets.length === 1 ? "one set" : `${chart.sets.length} sets`} overlap: ${listNames(chart.sets.map((set) => set.label))}.`];
  const sized = chart.sets.filter((set) => set.size !== undefined);
  if (sized.length) sentences.push(`Circle areas follow their sizes: ${sized.map((set) => `${set.label} ${numberText(set.size!)}`).join(", ")}.`);
  for (const overlap of chart.overlaps) {
    const members = overlap.sets.map((id) => name.get(id) ?? id);
    const who = members.length === chart.sets.length && members.length > 2 ? `All ${members.length === 3 ? "three" : members.length}` : listNames(members);
    sentences.push(overlap.label ? `${who} share ${overlap.label}.` : `${who} overlap.`);
  }
  const focal = [...chart.sets.filter((set) => set.role === "focal").map((set) => set.label), ...chart.overlaps.filter((overlap) => overlap.role === "focal").map((overlap) => overlap.label || listNames(overlap.sets.map((id) => name.get(id) ?? id)))];
  if (focal.length) sentences.push(`The focus is ${listNames(focal)}.`);
  return sentences;
}

/* ------------------------------------------------------------------ Mermaid */

/** Mermaid has no Venn diagram, so Copy as Mermaid gives a flowchart: each set and each overlap as a block. */
export function vennToMermaid(model: DiagramModel, chart: VennChart): string {
  const text = (value: string) => value.replace(/["\n]/g, " ").trim();
  const lines = ["flowchart LR", "  %% Mermaid has no Venn diagram; sets and overlaps are drawn as blocks."];
  if (model.meta.title) lines.push(`  %% ${text(model.meta.title)}`);
  for (const set of chart.sets) lines.push(`  ${set.id}(("${text(set.label)}"))`);
  chart.overlaps.forEach((overlap, index) => {
    const id = `overlap_${index + 1}`;
    lines.push(`  ${id}["${text(overlap.label || overlap.sets.join(" and "))}"]`);
    for (const set of overlap.sets) lines.push(`  ${set} --- ${id}`);
  });
  return lines.join("\n");
}
