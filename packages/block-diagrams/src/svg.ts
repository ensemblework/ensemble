import { renderChartSvg } from "./charts.js";
import { textStyle, type Align, type DiagramModel, type LayoutBox, type ShapeId, type TextStyle, type VAlign } from "./model.js";
import { DIAGRAM_DOT, DIAGRAM_LINE, DIAGRAM_PAPER, PALETTE, lineColor, type DiagramTheme } from "./palette.js";
import { edgeLabelLines, edgeLabelSize, labelSpots, refitGroups } from "./layout.js";
import { drawLine, routeAll, routeHints } from "./route.js";
import { blockLook, FLAG_PAINT, flagBox, flagMark, flagText, footerBox } from "./look.js";
import { LABEL_SIZE, labelMetrics, nodeSize, outlineSize, shapeGeometry, showsLabel, textFrame, textSize, wrapLabel } from "./shapes.js";

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function boxesFor(model: DiagramModel): Record<string, LayoutBox> {
  const layout: Record<string, LayoutBox> = {};
  let y = 0;
  const take = (id: string, size: { w: number; h: number }) => {
    const existing = model.layout[id];
    if (existing) {
      layout[id] = existing;
      return;
    }
    layout[id] = { x: 0, y, w: size.w, h: size.h };
    y += size.h + 36;
  };
  for (const [id, node] of Object.entries(model.nodes)) take(id, nodeSize(node.shape, node.label, node.font));
  for (const [id, text] of Object.entries(model.texts)) take(id, textSize(text.text, text.font));
  // Frames go around their members, the same way the canvas draws them.
  const frames = refitGroups({ ...model, layout: { ...model.layout, ...layout } }).layout;
  for (const id of Object.keys(model.groups)) {
    if (frames[id]) layout[id] = frames[id]!;
  }
  return layout;
}

/** font-size, weight, italic and underline attributes for a label. */
function fontAttrs(font: TextStyle | undefined, base: number, weight: number): string {
  const style = textStyle(font);
  const parts = [`font-size="${n(style.size ?? base)}"`, `font-weight="${style.bold ? 700 : weight}"`];
  if (style.italic) parts.push('font-style="italic"');
  if (style.underline) parts.push('text-decoration="underline"');
  return parts.join(" ");
}

function labelBlock(label: string, shape: ShapeId, box: LayoutBox, fill: string, font: TextStyle | undefined, align: Align = "center", valign: VAlign = "middle"): string {
  const frame = textFrame(shape, box.w, box.h);
  const metrics = labelMetrics(font);
  const lines = wrapLabel(label, Math.max(20, frame.w), Math.max(2, Math.floor(frame.h / metrics.line)), font);
  const lineHeight = metrics.line;
  const x = box.x + frame.x + (align === "left" ? 0 : align === "right" ? frame.w : frame.w / 2);
  const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
  const height = (lines.length - 1) * lineHeight;
  const top = box.y + frame.y + lineHeight / 2;
  const start = valign === "top" ? top : valign === "bottom" ? box.y + frame.y + frame.h - lineHeight / 2 - height : box.y + frame.y + frame.h / 2 - height / 2;
  return lines
    .map(
      (line, index) =>
        `<text x="${n(x)}" y="${n(start + index * lineHeight)}" text-anchor="${anchor}" dominant-baseline="middle" ${fontAttrs(font, LABEL_SIZE.block, 560)} fill="${fill}">${escapeXml(line)}</text>`,
    )
    .join("");
}

function n(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The stroke pattern of a dashed or dotted line, the same on the canvas and in exports. Round caps make the dots. */
export function lineDash(line: "solid" | "dashed" | "dotted", width: number): string | undefined {
  if (line === "dashed") return `${n(width * 3.5)} ${n(width * 2.2)}`;
  if (line === "dotted") return `0.01 ${n(Math.max(3, width * 2.6))}`;
  return undefined;
}

export interface SvgOptions {
  theme?: DiagramTheme;
  /**
   * Marks drawn over the whole diagram in its own coordinates, such as freehand ink. Called with every
   * block's, text box's, and group frame's box as drawn; `bounds` widens the picture to take the marks in.
   */
  overlay?: (boxes: Readonly<Record<string, LayoutBox>>) => SvgOverlay | null;
  /**
   * Marks each block and text box with its id and box (`data-block`, `data-box="x y w h"`, in diagram coordinates),
   * so a client that draws ink over the picture can hang ink on them as the editor does.
   */
  blockBoxes?: boolean;
}

export interface SvgOverlay {
  /** SVG markup in diagram coordinates. */
  markup: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

/** The room a line from a block back to itself takes outside the block, with its label, so the picture takes it in. */
function loopBoxes(model: DiagramModel, layout: Record<string, LayoutBox>, hints: ReturnType<typeof routeHints>): LayoutBox[] {
  const boxes: LayoutBox[] = [];
  for (const [id, edge] of Object.entries(model.edges)) {
    const node = model.nodes[edge.from.node];
    const box = layout[edge.from.node];
    if (!hints[id]?.loop || !node || !box) continue;
    const { route } = drawLine(edge, { shape: node.shape, box }, { shape: node.shape, box }, hints[id]);
    const xs = route.points.map((point) => point.x);
    const ys = route.points.map((point) => point.y);
    boxes.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    if (edge.label) {
      const pill = edgeLabelSize(edge.label, edge.font, edge.wrap);
      boxes.push({ x: route.label.x - pill.w / 2, y: route.label.y - pill.h / 2, w: pill.w, h: pill.h });
    }
  }
  return boxes;
}

/** A pain point's red tag on a block's corner. */
function flagSvg(flag: string, box: LayoutBox, theme: DiagramTheme): string {
  const tag = flagBox(box, flag);
  const paint = FLAG_PAINT[theme];
  const mark = flagMark(tag);
  return [
    `<rect x="${n(tag.x)}" y="${n(tag.y)}" width="${n(tag.w)}" height="${n(tag.h)}" rx="${n(tag.h / 2)}" fill="${paint.fill}" stroke="${paint.stroke}" stroke-width="1" />`,
    `<circle cx="${n(mark.cx)}" cy="${n(mark.cy)}" r="${mark.r}" fill="${paint.text}" />`,
    `<text x="${n(mark.cx)}" y="${n(mark.cy + 0.5)}" text-anchor="middle" dominant-baseline="middle" font-size="8.5" font-weight="800" fill="${paint.fill}">!</text>`,
    `<text x="${n(tag.x + 18)}" y="${n(tag.y + tag.h / 2 + 0.5)}" dominant-baseline="middle" font-size="10.5" font-weight="650" fill="${paint.text}">${escapeXml(flagText(flag))}</text>`,
  ].join("");
}

/** Headless SVG. The interactive canvas is a separate renderer; a native app can draw this path data too. */
export function renderDiagramSvg(model: DiagramModel, options: SvgOptions = {}): string {
  const theme = options.theme ?? "light";
  if (model.chart) return renderChartSvg(model, theme);
  const paper = DIAGRAM_PAPER[theme];
  const ink = DIAGRAM_LINE[theme];
  const muted = PALETTE[theme].slate.stroke;
  const layout = boxesFor(model);
  const hints = routeHints(model, layout);
  const drawn = [...Object.values(layout), ...loopBoxes(model, layout, hints)];
  const flags = Object.entries(model.nodes).flatMap(([id, node]) => (node.flag && layout[id] ? [flagBox(layout[id]!, node.flag)] : []));
  const footer = model.meta.footer?.trim() ? footerBox([...drawn, ...flags]) : null;
  const values = [...drawn, ...flags, ...(footer ? [footer] : [])];
  const overlay = options.overlay?.(layout) ?? null;
  const marks = overlay?.bounds;
  let minX = (values.length ? Math.min(...values.map((box) => box.x)) : 0) - 36;
  let minY = (values.length ? Math.min(...values.map((box) => box.y)) : 0) - 36;
  let maxX = (values.length ? Math.max(...values.map((box) => box.x + box.w)) : 320) + 36;
  let maxY = (values.length ? Math.max(...values.map((box) => box.y + box.h)) : 180) + 36;
  if (marks) {
    // The marks' own bounds are padded already; a margin like the blocks' keeps them off the edge.
    minX = n(Math.min(minX, marks.minX - 16));
    minY = n(Math.min(minY, marks.minY - 16));
    maxX = n(Math.max(maxX, marks.maxX + 16));
    maxY = n(Math.max(maxY, marks.maxY + 16));
  }
  // A small diagram is drawn on at least 240 by 160, with the room it gains shared on both sides so it sits centred.
  const width = Math.max(240, maxX - minX);
  const height = Math.max(160, maxY - minY);
  minX = n(minX - (width - (maxX - minX)) / 2);
  minY = n(minY - (height - (maxY - minY)) / 2);
  const parts: string[] = [];
  parts.push(`<defs>`);
  parts.push(`<pattern id="udl-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.7" fill="${DIAGRAM_DOT[theme]}" /></pattern>`);
  parts.push(`<filter id="udl-shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="1" stdDeviation="1.1" flood-color="${theme === "dark" ? "#000000" : "#1c1915"}" flood-opacity="${theme === "dark" ? "0.35" : "0.12"}" /></filter>`);
  parts.push(`</defs>`);
  parts.push(`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${paper}" />`);
  parts.push(`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="url(#udl-dots)" />`);
  if (model.meta.title) {
    parts.push(`<text x="${minX + 16}" y="${minY + 20}" font-size="13" font-weight="640" fill="${ink}">${escapeXml(model.meta.title)}</text>`);
  }
  const groupFill = theme === "dark" ? "#221e2e" : "#efeafc";
  for (const [id, group] of Object.entries(model.groups)) {
    const box = layout[id];
    if (!box) continue;
    parts.push(`<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="14" fill="${groupFill}" stroke="${muted}" stroke-width="1" stroke-dasharray="4 3" />`);
    const chip = Math.max(44, group.label.length * 6.6 + 18);
    parts.push(`<rect x="${box.x + 10}" y="${box.y + 8}" width="${chip}" height="18" rx="9" fill="${paper}" stroke="${muted}" stroke-width="1" />`);
    parts.push(`<text x="${box.x + 10 + chip / 2}" y="${box.y + 17.5}" text-anchor="middle" dominant-baseline="middle" font-size="11" font-weight="650" fill="${muted}">${escapeXml(group.label)}</text>`);
  }
  // Lines under the blocks; their labels over everything, as on the canvas.
  const paths = routeAll(model, layout, hints);
  const spots = labelSpots(model, layout, hints, paths);
  const labels: string[] = [];
  for (const [edgeId, edge] of Object.entries(model.edges)) {
    const fromBox = layout[edge.from.node];
    const toBox = layout[edge.to.node];
    const fromNode = model.nodes[edge.from.node];
    const toNode = model.nodes[edge.to.node];
    if (!fromBox || !toBox || !fromNode || !toNode) continue;
    const { route } = drawLine(edge, { shape: fromNode.shape, box: fromBox }, { shape: toNode.shape, box: toBox }, hints[edgeId], { path: paths[edgeId], at: spots[edgeId] ?? edge.at });
    const dash = lineDash(edge.line, route.width);
    const pattern = dash ? ` stroke-dasharray="${dash}"` : "";
    const stroke = lineColor(edge.color, theme);
    parts.push(`<path d="${route.d}" fill="none" stroke="${stroke}" stroke-width="${n(route.width)}" stroke-linecap="round" stroke-linejoin="round"${pattern} />`);
    for (const head of route.heads) parts.push(`<path d="${head}" fill="${stroke}" stroke="${stroke}" stroke-width="1" stroke-linejoin="round" />`);
    if (edge.label) {
      const metrics = labelMetrics(edge.font, LABEL_SIZE.edge);
      const rows = edgeLabelLines(edge.label, edge.font, edge.wrap);
      const pill = edgeLabelSize(edge.label, edge.font, edge.wrap);
      const { x, y } = route.label;
      labels.push(`<rect x="${n(x - pill.w / 2)}" y="${n(y - pill.h / 2)}" width="${n(pill.w)}" height="${n(pill.h)}" rx="${n(Math.min(pill.h, metrics.line + 5) / 2)}" fill="${paper}" stroke="${DIAGRAM_DOT[theme]}" stroke-width="1" />`);
      const first = y - ((rows.length - 1) * metrics.line) / 2;
      labels.push(
        rows
          .map((row, index) => `<text x="${n(x)}" y="${n(first + index * metrics.line)}" text-anchor="middle" dominant-baseline="middle" ${fontAttrs(edge.font, LABEL_SIZE.edge, 600)} fill="${ink}">${escapeXml(row)}</text>`)
          .join(""),
      );
    }
  }
  // Blocks and text boxes in their stacking order: higher `z` over lower, then in the order written.
  const stack = [
    ...Object.entries(model.nodes).map(([id, node], index) => ({ id, z: node.z ?? 0, order: index })),
    ...Object.entries(model.texts).map(([id, text], index) => ({ id, z: text.z ?? 0, order: 100_000 + index })),
  ].sort((a, b) => a.z - b.z || a.order - b.order);
  for (const { id } of stack) {
    const node = model.nodes[id];
    const text = model.texts[id];
    const box = layout[id];
    if (!box) continue;
    // With `blockBoxes`, which block (or text box) this is and where, for ink drawn over the picture.
    const marked = options.blockBoxes ? ` data-block="${escapeXml(id)}" data-box="${n(box.x)} ${n(box.y)} ${n(box.w)} ${n(box.h)}"` : "";
    if (text) {
      parts.push(textBox(text, box, marked));
      continue;
    }
    if (!node) continue;
    const drawn = outlineSize(node.shape, box.w, box.h);
    const geometry = shapeGeometry(node.shape, drawn.w, drawn.h);
    const tone = blockLook(node, theme);
    const fill = geometry.filled ? tone.fill : "none";
    const dash = tone.dash ? ` stroke-dasharray="${tone.dash}"` : "";
    parts.push(`<g transform="translate(${box.x} ${box.y})" filter="url(#udl-shadow)"${marked}>`);
    parts.push(`<path d="${geometry.outline}" fill="${fill}" stroke="${tone.stroke}" stroke-width="${node.role === "focal" ? 1.75 : 1.35}" stroke-linejoin="round" stroke-linecap="round"${dash} />`);
    if (geometry.details) parts.push(`<path d="${geometry.details}" fill="none" stroke="${tone.stroke}" stroke-width="1.15" stroke-linecap="round" />`);
    if (geometry.solid) parts.push(`<path d="${geometry.solid}" fill="${tone.stroke}" stroke="none" />`);
    parts.push(`</g>`);
    if (showsLabel(node.shape)) parts.push(labelBlock(node.label, node.shape, box, tone.text, node.font, node.align, node.valign));
    if (node.flag) parts.push(flagSvg(node.flag, box, theme));
  }
  if (footer) {
    const slate = PALETTE[theme].slate;
    parts.push(`<rect x="${n(footer.x)}" y="${n(footer.y)}" width="${n(footer.w)}" height="${n(footer.h)}" rx="6" fill="${slate.fill}" stroke="${slate.stroke}" stroke-width="1" />`);
    parts.push(`<text x="${n(footer.x + footer.w / 2)}" y="${n(footer.y + footer.h / 2)}" text-anchor="middle" dominant-baseline="middle" font-size="12" font-weight="600" fill="${slate.text}">${escapeXml(model.meta.footer!.trim())}</text>`);
  }
  function textBox(text: DiagramModel["texts"][string], box: LayoutBox, marked: string): string {
    const metrics = labelMetrics(text.font, LABEL_SIZE.text);
    const align = text.align ?? "left";
    const x = align === "left" ? box.x + 8 : align === "right" ? box.x + box.w - 8 : box.x + box.w / 2;
    const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
    const rows = text.text.split("\n").flatMap((row) => wrapLabel(row || " ", Math.max(20, box.w - 16), 99, text.font));
    const lines = rows.map((row, index) => `<tspan x="${n(x)}" dy="${index === 0 ? 0 : n(metrics.line * 1.25)}">${escapeXml(row)}</tspan>`).join("");
    return `<text x="${n(x)}" y="${n(box.y + 6 + metrics.size)}" text-anchor="${anchor}" ${fontAttrs(text.font, LABEL_SIZE.text, 560)} fill="${ink}"${marked}>${lines}</text>`;
  }
  parts.push(...labels);
  if (overlay?.markup) parts.push(`<g>${overlay.markup}</g>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}" font-family="ui-sans-serif, system-ui, sans-serif">${parts.join("")}</svg>\n`;
}
