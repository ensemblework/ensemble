/** Kinds drawn by their own geometry rather than on the block canvas: one place that knows each of them. */
import { ChartReport, chartLines, head, quoteText, round, titleOf, escapeXml } from "./chart-text.js";
import { resolveKind } from "./kinds.js";
import { footerBox } from "./look.js";
import { emptyModel, isChartKind, type ChartKind, type DiagramModel, type ParseResult } from "./model.js";
import { DIAGRAM_DOT, DIAGRAM_LINE, DIAGRAM_PAPER, PALETTE, type DiagramTheme } from "./palette.js";
import { explainSequence, parseSequence, printSequence, sequenceSvg, sequenceToMermaid } from "./sequence.js";

/** The chart kind a text's `type` line names, or null for blocks and lines. Only lines before the first statement count. */
export function chartKindOf(source: string): ChartKind | null {
  for (const line of chartLines(source)) {
    const word = head(line);
    if (word === "title") continue;
    if (word !== "type") return null;
    const match = /^\s*type\s*[:=]?\s*(.+?)\s*$/i.exec(line.text);
    const kind = match ? resolveKind(match[1]!) : null;
    return isChartKind(kind) ? kind : null;
  }
  return null;
}

/** Parse a chart kind's text. Shared statements (`type`, `title`, `footer`) are read here, the rest by the kind. */
export function parseChart(source: string, kind: ChartKind): ParseResult {
  const model = emptyModel();
  model.meta.type = kind;
  model.meta.direction = "down";
  const report = new ChartReport();
  const lines = chartLines(source);
  for (const line of lines) {
    const word = head(line);
    if (word === "title") model.meta.title = titleOf(line);
    else if (word === "footer") {
      const text = line.tokens[1];
      if (text?.quoted && line.tokens.length === 2) model.meta.footer = text.value.trim();
      else report.error(line, 'Write the footer in quotes: footer "One sentence the picture argues".', text);
    }
  }
  model.chart = parseSequence(lines, model, report);
  return { model, diagnostics: report.diagnostics };
}

/** The whole text of a chart model. */
export function printChart(model: DiagramModel): string {
  const chart = model.chart!;
  const lines = [`type ${chart.kind}`];
  if (model.meta.title.trim()) lines.push(`title ${model.meta.title.trim()}`);
  const body = printSequence(chart);
  if (body.length) lines.push("", ...body);
  if (model.meta.footer?.trim()) lines.push("", `footer ${quoteText(model.meta.footer.trim())}`);
  return `${lines.join("\n")}\n`;
}

/** A chart's SVG: the same paper, dots, title and footer bar as a block diagram, around the kind's own drawing. */
export function renderChartSvg(model: DiagramModel, theme: DiagramTheme): string {
  const paper = DIAGRAM_PAPER[theme];
  const ink = DIAGRAM_LINE[theme];
  const drawn = sequenceSvg(model.chart!, theme, paper);
  const footer = model.meta.footer?.trim() ? footerBox([drawn.bounds]) : null;
  const boxes = [drawn.bounds, ...(footer ? [footer] : [])];
  let minX = Math.min(...boxes.map((box) => box.x)) - 36;
  let minY = Math.min(...boxes.map((box) => box.y)) - (model.meta.title ? 52 : 36);
  const maxX = Math.max(...boxes.map((box) => box.x + box.w)) + 36;
  const maxY = Math.max(...boxes.map((box) => box.y + box.h)) + 36;
  const width = Math.max(240, maxX - minX);
  const height = Math.max(160, maxY - minY);
  minX = round(minX - (width - (maxX - minX)) / 2);
  minY = round(minY - (height - (maxY - minY)) / 2);
  const parts: string[] = [];
  parts.push(`<defs>`);
  parts.push(`<pattern id="udl-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.7" fill="${DIAGRAM_DOT[theme]}" /></pattern>`);
  parts.push(`</defs>`);
  parts.push(`<rect x="${minX}" y="${minY}" width="${round(width)}" height="${round(height)}" fill="${paper}" />`);
  parts.push(`<rect x="${minX}" y="${minY}" width="${round(width)}" height="${round(height)}" fill="url(#udl-dots)" />`);
  if (model.meta.title) parts.push(`<text x="${round(minX + 16)}" y="${round(minY + 20)}" font-size="13" font-weight="640" fill="${ink}">${escapeXml(model.meta.title)}</text>`);
  parts.push(drawn.markup);
  if (footer) {
    const slate = PALETTE[theme].slate;
    parts.push(`<rect x="${round(footer.x)}" y="${round(footer.y)}" width="${round(footer.w)}" height="${round(footer.h)}" rx="6" fill="${slate.fill}" stroke="${slate.stroke}" stroke-width="1" />`);
    parts.push(`<text x="${round(footer.x + footer.w / 2)}" y="${round(footer.y + footer.h / 2)}" text-anchor="middle" dominant-baseline="middle" font-size="12" font-weight="600" fill="${slate.text}">${escapeXml(model.meta.footer!.trim())}</text>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${round(width)}" height="${round(height)}" viewBox="${minX} ${minY} ${round(width)} ${round(height)}" font-family="ui-sans-serif, system-ui, sans-serif">${parts.join("")}</svg>\n`;
}

/** Explain's sentences for a chart, after its title. */
export function explainChart(model: DiagramModel): string[] {
  const sentences = explainSequence(model.chart!);
  if (model.meta.footer?.trim()) sentences.push(`${model.meta.footer.trim().replace(/[.!?]$/, "")}.`);
  return sentences;
}

/** Copy as Mermaid for a chart. */
export function chartToMermaid(model: DiagramModel): string {
  return sequenceToMermaid(model, model.chart!);
}
