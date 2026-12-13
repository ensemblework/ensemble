import { printChart } from "./charts.js";
import type { DiagramEdge, DiagramGroup, DiagramModel, DiagramNode, DiagramText, LayoutBox, PortName, TextStyle } from "./model.js";

function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function num(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function arrowToken(edge: DiagramEdge): string {
  const both = edge.arrow.start === "arrow" && edge.arrow.end === "arrow";
  const start = edge.arrow.start === "arrow" && edge.arrow.end === "none";
  const end = edge.arrow.end === "arrow" && edge.arrow.start === "none";
  if (both) return edge.line === "dashed" ? "<-->" : "<>";
  if (start) return edge.line === "dashed" ? "<--" : "<";
  if (end) return edge.line === "dashed" ? "-->" : ">";
  return edge.line === "dashed" ? ".." : "--";
}

function endpoint(id: string, port: PortName | null): string {
  return port ? `${id}.${port}` : id;
}

export function printSpacing(spacing: { node: number; layer: number }): string {
  return `spacing ${num(spacing.node)} ${num(spacing.layer)}`;
}

export function printTitle(title: string): string {
  return `title ${title.trim()}`;
}

export function printFooter(footer: string): string {
  return `footer ${quote(footer.trim())}`;
}

/** ` font 16 bold italic underline`, or nothing for plain text. */
function fontWords(font: TextStyle | undefined): string {
  if (!font) return "";
  const words: string[] = [];
  if (font.size != null) words.push(`font ${num(font.size)}`);
  if (font.bold) words.push("bold");
  if (font.italic) words.push("italic");
  if (font.underline) words.push("underline");
  return words.length ? ` ${words.join(" ")}` : "";
}

/**
 * A block's line. `plain`: the block's text leaves its shape to the default (a canvas edit of a block whose line named
 * no shape), so a rectangle is not written as if the person had chosen it.
 */
export function printNode(id: string, node: DiagramNode, pad: string, plain = false): string {
  const parts = [`${pad}node ${id} ${quote(node.label)}${plain && node.shape === "rectangle" ? "" : ` shape ${node.shape}`}`];
  if (node.color) parts.push(`color ${node.color}`);
  if (node.align && node.align !== "center") parts.push(`align ${node.align}`);
  if (node.valign && node.valign !== "middle") parts.push(`valign ${node.valign}`);
  if (node.z) parts.push(`z ${node.z}`);
  if (node.role) parts.push(node.role);
  if (node.flag) parts.push(`flag ${quote(node.flag)}`);
  if (node.locked) parts.push("locked");
  return parts.join(" ") + fontWords(node.font);
}

export function printText(id: string, text: DiagramText, pad: string): string {
  const align = text.align && text.align !== "left" ? ` align ${text.align}` : "";
  const z = text.z ? ` z ${text.z}` : "";
  return `${pad}text ${id} ${quote(text.text)}${align}${z}${text.locked ? " locked" : ""}${fontWords(text.font)}`;
}

/** ` dotted width 2 head 14 bend -30 at 0.4 via 120 40, 120 200` for a line that is not drawn the default way. */
function lookWords(edge: DiagramEdge): string {
  const words: string[] = [];
  if (edge.line === "dotted") words.push("dotted");
  if (edge.color) words.push(`color ${edge.color}`);
  if (edge.width != null) words.push(`width ${num(edge.width)}`);
  if (edge.head != null) words.push(`head ${num(edge.head)}`);
  if (edge.bend) words.push(`bend ${num(edge.bend)}`);
  if (edge.at != null) words.push(`at ${num(edge.at)}`);
  if (edge.wrap != null) words.push(`wrap ${num(edge.wrap)}`);
  if (edge.via?.length) words.push(`via ${edge.via.map((point) => `${num(point.x)} ${num(point.y)}`).join(", ")}`);
  return words.length ? ` ${words.join(" ")}` : "";
}

export function printGroupHeader(id: string, group: DiagramGroup, pad: string, brace: boolean): string {
  return `${pad}group ${id} ${quote(group.label)}${group.locked ? " locked" : ""}${brace ? " {" : ""}`;
}

/** A group and everything in it, with braces, indented `depth` levels (`plain`: blocks printed plain, see `printNode`). */
export function printGroup(model: DiagramModel, id: string, depth: number, plain?: (id: string) => boolean): string[] {
  const group = model.groups[id];
  if (!group) return [];
  const pad = "  ".repeat(depth);
  const lines = [printGroupHeader(id, group, pad, true)];
  for (const [nodeId, node] of Object.entries(model.nodes)) {
    if (node.group === id) lines.push(printNode(nodeId, node, `${pad}  `, plain?.(nodeId) ?? false));
  }
  for (const [textId, text] of Object.entries(model.texts)) {
    if (text.group === id) lines.push(printText(textId, text, `${pad}  `));
  }
  for (const [childId, child] of Object.entries(model.groups)) {
    if (child.parent === id) lines.push(...printGroup(model, childId, depth + 1, plain));
  }
  lines.push(`${pad}}`);
  return lines;
}

function edgeRank(id: string): number {
  const match = /^e(\d+)$/.exec(id);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/** One `edge` line. The curve is written only when it differs from the diagram's. */
export function printEdge(edge: DiagramEdge, meta: DiagramModel["meta"], pad = ""): string {
  const label = edge.label ? ` : ${quote(edge.label)}` : "";
  const curve = edge.curve !== meta.curve ? ` curve ${edge.curve}` : "";
  return `${pad}edge ${endpoint(edge.from.node, edge.from.port)} ${arrowToken(edge)} ${endpoint(edge.to.node, edge.to.port)}${label}${curve}${lookWords(edge)}${fontWords(edge.font)}`;
}

/** One row of the `layout` section. */
export function printLayoutRow(id: string, box: LayoutBox, locked: boolean, pad = "  "): string {
  return `${pad}${id} ${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)}${locked ? " locked" : ""}`;
}

/** Whether a block, text box or group is locked itself (not through its group). */
export function ownLock(model: DiagramModel, id: string): boolean {
  return Boolean(model.nodes[id]?.locked || model.texts[id]?.locked || model.groups[id]?.locked);
}

/** Canonical text. Canvas edits go through this so the source stays the thing people and agents edit. */
export function printDiagram(model: DiagramModel): string {
  if (model.chart) return printChart(model);
  const lines: string[] = [];
  if (model.meta.type && model.meta.type !== "block") lines.push(`type ${model.meta.type}`);
  if (model.meta.title.trim()) lines.push(printTitle(model.meta.title));
  lines.push(`direction ${model.meta.direction}`);
  if (model.meta.curve !== "straight") lines.push(`curve ${model.meta.curve}`);
  if (model.meta.spacing) lines.push(printSpacing(model.meta.spacing));
  if (model.meta.footer?.trim()) lines.push(printFooter(model.meta.footer));
  lines.push("");
  for (const [id, node] of Object.entries(model.nodes)) {
    if (!node.group) lines.push(printNode(id, node, ""));
  }
  for (const [id, text] of Object.entries(model.texts)) {
    if (!text.group) lines.push(printText(id, text, ""));
  }
  for (const [id, group] of Object.entries(model.groups)) {
    if (!group.parent) lines.push(...printGroup(model, id, 0));
  }
  const edges = Object.entries(model.edges).sort(([a], [b]) => edgeRank(a) - edgeRank(b) || a.localeCompare(b));
  if (edges.length) {
    lines.push("");
    for (const [, edge] of edges) lines.push(printEdge(edge, model.meta));
  }
  const layoutIds = Object.keys(model.layout)
    .filter((id) => model.nodes[id] || model.texts[id] || model.groups[id])
    .sort((a, b) => a.localeCompare(b));
  if (layoutIds.length) {
    lines.push("");
    lines.push("layout");
    for (const id of layoutIds) lines.push(printLayoutRow(id, model.layout[id]!, ownLock(model, id)));
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
