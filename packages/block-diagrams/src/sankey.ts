/**
 * Sankey diagrams: amounts flowing from stage to stage, each ribbon as wide as its amount. Columns by
 * stage, ordering by the average place of each node's neighbours, ribbons with both control points at the
 * midpoint and no arrowheads, and the stage and flow budget are adapted from diagram-design
 * (cathrynlavery/diagram-design, MIT).
 */
import { ChartReport, escapeXml, head, isChartId, listNames, numberText, quoteText, readNumber, round, slugId, textWidth, type ChartLine } from "./chart-text.js";
import { FOCAL_LIMIT, SANKEY_BUDGET } from "./kinds.js";
import { FOCAL_PAINT } from "./look.js";
import type { DiagramModel, SankeyChart } from "./model.js";
import { DIAGRAM_LINE, PALETTE, type DiagramTheme } from "./palette.js";

const ID = "([A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?)";
const FLOW = new RegExp(`^\\s*(?:flow\\s+)?${ID}\\s*(?:->|=>|→|>)\\s*${ID}\\s*:?\\s*(-?\\d+(?:\\.\\d+)?)?(.*)$`, "i");

/** Read the statements of a `type sankey` text. `title`, `type` and `footer` are read by the caller. */
export function parseSankey(lines: ChartLine[], model: DiagramModel, report: ChartReport): SankeyChart {
  const chart: SankeyChart = { kind: "sankey", nodes: [], flows: [] };
  const lineOf = new Map<string, ChartLine>();
  const flowLines: ChartLine[] = [];
  const declared = new Set<string>();
  const find = (raw: string) => chart.nodes.find((node) => node.id.toLowerCase() === raw.toLowerCase());
  const ensure = (raw: string, at: ChartLine) => {
    const known = find(raw);
    if (known) return known.id;
    chart.nodes.push({ id: raw, label: raw });
    lineOf.set(raw, at);
    return raw;
  };
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === to) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const flow of chart.flows) if (flow.from === id) stack.push(flow.to);
    }
    return false;
  };
  for (const at of lines) {
    const word = head(at);
    if (word === "type" || word === "title" || word === "footer") continue;
    if (word === "unit") {
      const value = at.tokens[1];
      if (value && at.tokens.length === 2) chart.unit = value.value.trim();
      else report.error(at, 'Write unit and the word for the amounts in quotes: unit "hours".', value);
      continue;
    }
    if (word === "node") {
      const tokens = at.tokens.slice(1);
      const idToken = tokens[0];
      if (!idToken || idToken.quoted || !isChartId(idToken.value)) {
        report.error(at, 'Give the node an id, then its label in quotes: node eng "Engineering".', idToken);
        continue;
      }
      const existing = find(idToken.value);
      if (existing && declared.has(existing.id)) report.warn(at, `The node “${idToken.value}” is there twice; I kept one.`, idToken, idToken.value);
      const node = existing ?? { id: idToken.value, label: idToken.value };
      if (!existing) {
        chart.nodes.push(node);
        lineOf.set(node.id, at);
      }
      declared.add(node.id);
      let labelled = false;
      for (const token of tokens.slice(1)) {
        if (token.quoted && !labelled) {
          node.label = token.value.trim() || node.id;
          labelled = true;
        } else if (!token.quoted && token.value.toLowerCase() === "focal") node.role = "focal";
        else report.warn(at, `I skipped “${token.value}”. A node takes a label in quotes and focal.`, token, node.id);
      }
      continue;
    }
    const match = FLOW.exec(at.text);
    if (match) {
      const [, fromRaw, toRaw, amount, restRaw] = match;
      const value = amount === undefined ? null : Number(amount);
      if (value === null || !(value > 0)) {
        report.error(at, "Give the flow an amount above zero: flow budget > eng 120.");
        continue;
      }
      const rest = restRaw!.trim().toLowerCase();
      if (rest && rest !== "focal") report.warn(at, `I skipped “${restRaw!.trim()}”. After the amount a flow takes focal.`);
      if (fromRaw!.toLowerCase() === toRaw!.toLowerCase()) {
        report.error(at, "A flow goes from one node to another, not back into itself.");
        continue;
      }
      const from = ensure(fromRaw!, at);
      const to = ensure(toRaw!, at);
      if (reaches(to, from)) {
        report.error(at, `This flow would go round in a circle back to “${from}”, which a Sankey diagram can’t draw. I left it out.`);
        continue;
      }
      chart.flows.push({ from, to, value, ...(rest === "focal" ? { role: "focal" as const } : {}) });
      flowLines.push(at);
      if (chart.flows.length === SANKEY_BUDGET.flows + 1) report.warn(at, `A Sankey diagram reads best with up to ${SANKEY_BUDGET.flows} flows. Group the small ones into one, or split it.`);
      continue;
    }
    report.error(at, "I couldn’t read this line, so I skipped it. Write a flow (flow budget > eng 120), node, unit, title or footer.");
  }
  const stages = Math.max(0, ...sankeyStages(chart).values()) + 1;
  if (stages > SANKEY_BUDGET.stages && flowLines.length) {
    report.warn(flowLines.at(-1)!, `A Sankey diagram reads best with up to ${SANKEY_BUDGET.stages} stages; this one has ${stages}. Merge a stage, or split it.`);
  }
  const lonely = chart.nodes.find((node) => chart.flows.every((flow) => flow.from !== node.id && flow.to !== node.id));
  if (lonely) report.warn(lineOf.get(lonely.id)!, `“${lonely.label}” has no flows, so it isn’t drawn.`, undefined, lonely.id);
  const focal = [...chart.nodes.filter((node) => node.role === "focal"), ...chart.flows.filter((flow) => flow.role === "focal")];
  if (focal.length > FOCAL_LIMIT && flowLines.length) report.warn(flowLines.at(-1)!, `${focal.length} nodes and flows are focal. Keep focal for the one or two that matter most.`);
  void model;
  return chart;
}

/** The statements of a Sankey diagram, as `parseSankey` reads them. Nodes are written only where they say more than their id. */
export function printSankey(chart: SankeyChart): string[] {
  const lines: string[] = [];
  if (chart.unit) lines.push(`unit ${quoteText(chart.unit)}`, "");
  const named = chart.nodes.filter((node) => node.label !== node.id || node.role === "focal" || chart.flows.every((flow) => flow.from !== node.id && flow.to !== node.id));
  for (const node of named) lines.push(`node ${node.id}${node.label !== node.id ? ` ${quoteText(node.label)}` : ""}${node.role === "focal" ? " focal" : ""}`);
  if (named.length && chart.flows.length) lines.push("");
  for (const flow of chart.flows) lines.push(`flow ${flow.from} > ${flow.to} ${numberText(flow.value)}${flow.role === "focal" ? " focal" : ""}`);
  while (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Each node's stage: sources are 0, and every other node sits one past the furthest node that flows into it. */
export function sankeyStages(chart: SankeyChart): Map<string, number> {
  const stage = new Map<string, number>();
  const linked = chart.nodes.filter((node) => chart.flows.some((flow) => flow.from === node.id || flow.to === node.id));
  const visit = (id: string, depth: number): number => {
    const known = stage.get(id);
    if (known !== undefined) return known;
    if (depth > chart.nodes.length) return 0;
    const into = chart.flows.filter((flow) => flow.to === id);
    const value = into.length ? Math.max(...into.map((flow) => visit(flow.from, depth + 1) + 1)) : 0;
    stage.set(id, value);
    return value;
  };
  for (const node of linked) visit(node.id, 0);
  return stage;
}

/* ------------------------------------------------------------------ geometry */

const COLUMN_GAP = 210;
const NODE_W = 12;
const NODE_GAP = 16;
const HEIGHT = 300;

export interface SankeyGeometry {
  nodes: Array<{ id: string; label: string; value: number; focal: boolean; x: number; y: number; h: number; stage: number; side: "left" | "right" }>;
  ribbons: Array<{ from: string; to: string; value: number; focal: boolean; path: string }>;
  bounds: { x: number; y: number; w: number; h: number };
}

/** Where every node and ribbon sits. Nodes in a stage are ordered by where their neighbours sit, in a few sweeps. */
export function sankeyGeometry(chart: SankeyChart): SankeyGeometry {
  const stages = sankeyStages(chart);
  const nodes = chart.nodes.filter((node) => stages.has(node.id));
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  for (const flow of chart.flows) {
    outflow.set(flow.from, (outflow.get(flow.from) ?? 0) + flow.value);
    inflow.set(flow.to, (inflow.get(flow.to) ?? 0) + flow.value);
  }
  const amount = (id: string) => Math.max(inflow.get(id) ?? 0, outflow.get(id) ?? 0);
  const count = Math.max(0, ...stages.values()) + 1;
  const columns: string[][] = Array.from({ length: count }, () => []);
  for (const node of nodes) columns[stages.get(node.id)!]!.push(node.id);
  const order = new Map<string, number>();
  const renumber = () => columns.forEach((column) => column.forEach((id, index) => order.set(id, index)));
  renumber();
  const barycenter = (id: string, neighbours: Array<{ id: string; weight: number }>) => {
    const total = neighbours.reduce((sum, item) => sum + item.weight, 0);
    if (!total) return order.get(id)!;
    return neighbours.reduce((sum, item) => sum + order.get(item.id)! * item.weight, 0) / total;
  };
  for (let sweep = 0; sweep < 4; sweep += 1) {
    const forward = sweep % 2 === 0;
    const range = forward ? columns.slice(1) : columns.slice(0, -1).reverse();
    for (const column of range) {
      const keyed = column.map((id) => ({
        id,
        key: barycenter(id, chart.flows.filter((flow) => (forward ? flow.to === id : flow.from === id)).map((flow) => ({ id: forward ? flow.from : flow.to, weight: flow.value }))),
      }));
      keyed.sort((a, b) => a.key - b.key || order.get(a.id)! - order.get(b.id)!);
      column.splice(0, column.length, ...keyed.map((item) => item.id));
      renumber();
    }
  }
  const scale = Math.min(...columns.filter((column) => column.length).map((column) => (HEIGHT - (column.length - 1) * NODE_GAP) / Math.max(1e-9, column.reduce((sum, id) => sum + amount(id), 0))));
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const heights = columns.map((column) => column.reduce((sum, id) => sum + Math.max(2, amount(id) * factor), 0) + (column.length - 1) * NODE_GAP);
  const tallest = Math.max(0, ...heights);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const placed: SankeyGeometry["nodes"] = [];
  const box = new Map<string, SankeyGeometry["nodes"][number]>();
  columns.forEach((column, stage) => {
    let y = (tallest - heights[stage]!) / 2;
    for (const id of column) {
      const node = byId.get(id)!;
      const h = Math.max(2, amount(id) * factor);
      const item = { id, label: node.label, value: amount(id), focal: node.role === "focal", x: stage * COLUMN_GAP, y, h, stage, side: (stage === 0 && count > 1 ? "left" : "right") as "left" | "right" };
      placed.push(item);
      box.set(id, item);
      y += h + NODE_GAP;
    }
  });
  const outOffset = new Map<string, number>();
  const inOffset = new Map<string, number>();
  const outgoing = [...chart.flows].filter((flow) => box.has(flow.from) && box.has(flow.to)).sort((a, b) => box.get(a.to)!.y - box.get(b.to)!.y);
  const sourceTop = new Map<object, number>();
  for (const flow of outgoing) {
    const used = outOffset.get(flow.from) ?? 0;
    sourceTop.set(flow, box.get(flow.from)!.y + used);
    outOffset.set(flow.from, used + flow.value * factor);
  }
  const incoming = [...outgoing].sort((a, b) => box.get(a.from)!.y - box.get(b.from)!.y);
  const targetTop = new Map<object, number>();
  for (const flow of incoming) {
    const used = inOffset.get(flow.to) ?? 0;
    targetTop.set(flow, box.get(flow.to)!.y + used);
    inOffset.set(flow.to, used + flow.value * factor);
  }
  const ribbons = outgoing.map((flow) => {
    const width = flow.value * factor;
    const x0 = box.get(flow.from)!.x + NODE_W;
    const x1 = box.get(flow.to)!.x;
    const y0 = sourceTop.get(flow)!;
    const y1 = targetTop.get(flow)!;
    const mid = (x0 + x1) / 2;
    const path = `M ${round(x0)} ${round(y0)} C ${round(mid)} ${round(y0)} ${round(mid)} ${round(y1)} ${round(x1)} ${round(y1)} L ${round(x1)} ${round(y1 + width)} C ${round(mid)} ${round(y1 + width)} ${round(mid)} ${round(y0 + width)} ${round(x0)} ${round(y0 + width)} Z`;
    return { from: flow.from, to: flow.to, value: flow.value, focal: flow.role === "focal", path };
  });
  let minX = 0;
  let maxX = Math.max(NODE_W, (count - 1) * COLUMN_GAP + NODE_W);
  for (const node of placed) {
    const width = Math.max(textWidth(node.label, 12.5), textWidth(numberText(node.value), 11)) + 12;
    if (node.side === "left") minX = Math.min(minX, node.x - width);
    else maxX = Math.max(maxX, node.x + NODE_W + width);
  }
  return { nodes: placed, ribbons, bounds: { x: minX, y: -14, w: maxX - minX, h: tallest + 28 } };
}

/* ------------------------------------------------------------------ drawing */

/** The Sankey diagram's marks in diagram coordinates; the caller adds paper, title and footer. */
export function sankeySvg(chart: SankeyChart, theme: DiagramTheme, paper: string): { markup: string; bounds: SankeyGeometry["bounds"] } {
  const geometry = sankeyGeometry(chart);
  const ink = DIAGRAM_LINE[theme];
  const slate = PALETTE[theme].slate;
  const gold = FOCAL_PAINT[theme];
  const parts: string[] = [];
  for (const ribbon of [...geometry.ribbons.filter((item) => !item.focal), ...geometry.ribbons.filter((item) => item.focal)]) {
    parts.push(`<path d="${ribbon.path}" fill="${ribbon.focal ? gold.stroke : slate.stroke}" fill-opacity="${ribbon.focal ? 0.5 : 0.22}" />`);
  }
  for (const node of geometry.nodes) {
    parts.push(`<rect x="${round(node.x)}" y="${round(node.y)}" width="${NODE_W}" height="${round(node.h)}" rx="2" fill="${node.focal ? gold.stroke : ink}" />`);
    const left = node.side === "left";
    const x = left ? node.x - 8 : node.x + NODE_W + 8;
    const anchor = left ? "end" : "start";
    const cy = node.y + node.h / 2;
    const amount = `${numberText(node.value)}${chart.unit ? ` ${chart.unit}` : ""}`;
    const width = Math.max(textWidth(node.label, 12.5), textWidth(amount, 11)) + 8;
    if (!left && node.stage < Math.max(...geometry.nodes.map((item) => item.stage))) {
      parts.push(`<rect x="${round(x - 4)}" y="${round(cy - 15)}" width="${round(width)}" height="30" rx="4" fill="${paper}" fill-opacity="0.85" />`);
    }
    parts.push(`<text x="${round(x)}" y="${round(cy - 6)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="12.5" font-weight="${node.focal ? 700 : 600}" fill="${node.focal ? gold.text : ink}">${escapeXml(node.label)}</text>`);
    parts.push(`<text x="${round(x)}" y="${round(cy + 8)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="11" font-weight="520" fill="${slate.text}" fill-opacity="0.85">${escapeXml(amount)}</text>`);
  }
  return { markup: parts.join(""), bounds: geometry.bounds };
}

/* ------------------------------------------------------------------ words */

/** A plain reading of a Sankey diagram: where the amounts start and end, then each flow. */
export function explainSankey(chart: SankeyChart): string[] {
  if (!chart.flows.length) return ["It has no flows yet."];
  const name = new Map(chart.nodes.map((node) => [node.id, node.label]));
  const unit = chart.unit ? ` ${chart.unit}` : "";
  const sources = chart.nodes.filter((node) => chart.flows.some((flow) => flow.from === node.id) && !chart.flows.some((flow) => flow.to === node.id));
  const sinks = chart.nodes.filter((node) => chart.flows.some((flow) => flow.to === node.id) && !chart.flows.some((flow) => flow.from === node.id));
  const total = sources.reduce((sum, node) => sum + chart.flows.filter((flow) => flow.from === node.id).reduce((acc, flow) => acc + flow.value, 0), 0);
  const stages = Math.max(0, ...sankeyStages(chart).values()) + 1;
  const sentences = [`It shows ${numberText(total)}${unit} flowing through ${stages} stages, from ${listNames(sources.map((node) => node.label))} to ${listNames(sinks.map((node) => node.label))}.`];
  for (const flow of chart.flows) sentences.push(`${name.get(flow.from)} sends ${numberText(flow.value)}${unit} to ${name.get(flow.to)}.`);
  const focal = [...chart.nodes.filter((node) => node.role === "focal").map((node) => node.label), ...chart.flows.filter((flow) => flow.role === "focal").map((flow) => `${name.get(flow.from)} to ${name.get(flow.to)}`)];
  if (focal.length) sentences.push(`The focus is ${listNames(focal)}.`);
  return sentences;
}

/* ------------------------------------------------------------------ Mermaid */

function csvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** A Mermaid `sankey-beta` of the same flows, by node label. Focal and the unit have no Mermaid form. */
export function sankeyToMermaid(model: DiagramModel, chart: SankeyChart): string {
  const name = new Map(chart.nodes.map((node) => [node.id, node.label]));
  const lines = ["sankey-beta"];
  if (model.meta.title) lines.push(`%% ${model.meta.title.replace(/\n/g, " ")}`);
  lines.push("");
  for (const flow of chart.flows) lines.push([name.get(flow.from) ?? flow.from, name.get(flow.to) ?? flow.to, numberText(flow.value)].map(csvField).join(","));
  return lines.join("\n");
}

function csvRow(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else current += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      fields.push(current);
      current = "";
    } else current += ch;
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

/** Mermaid `sankey-beta` rewritten as Ensemble text: a node per name, a flow per row. */
export function mermaidSankeyToText(text: string): { text: string; dropped: string[] } {
  const used = new Map<string, string>();
  const nodes: string[] = [];
  const flows: string[] = [];
  const dropped = new Set<string>();
  const id = (label: string) => {
    const known = used.has(label);
    const value = slugId(label, used, "node");
    if (!known && value !== label) nodes.push(`node ${value} ${quoteText(label)}`);
    return value;
  };
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^sankey(-beta)?\b/i.test(line)) continue;
    const fields = csvRow(line);
    const value = Number(fields[2]);
    if (fields.length !== 3 || !fields[0] || !fields[1] || !(value > 0)) {
      dropped.add(`row “${line}”`);
      continue;
    }
    flows.push(`flow ${id(fields[0])} > ${id(fields[1])} ${numberText(value)}`);
  }
  const lines = ["type sankey", "", ...nodes, ...(nodes.length ? [""] : []), ...flows];
  return { text: `${lines.join("\n")}\n`, dropped: [...dropped] };
}
