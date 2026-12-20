import { DIAGRAM_PAPER, renderDiagramSvg, type DiagramModel, type DiagramTheme } from "@ensemble/block-diagrams";
import { inkOnNodes, type StoredElement } from "@ensemble/drawing";

export type DiagramExportKind = "png" | "jpg" | "pdf" | "svg";

function filename(title: string): string {
  const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || "diagram";
}

function currentTheme(): DiagramTheme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/**
 * The diagram as a picture, with its ink over it: ink on a block follows the block's box as drawn, ink on a
 * deleted block is left out, as on the canvas.
 */
export function diagramSvg(model: DiagramModel, theme: DiagramTheme, ink?: readonly StoredElement[]): string {
  return renderDiagramSvg(model, { theme, overlay: ink?.length ? (boxes) => inkOnNodes(ink, boxes, theme) : undefined });
}

/**
 * Saves a file through a `blob:` address, which every browser and the desktop app save. Never a `data:` address:
 * the Linux app's window refuses to go to one, so the click would end with no file and nothing said.
 */
function saveBlob(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Read once the click is handled; a large file can take a moment, so the address stays a while.
  window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob && blob.size > 0 ? resolve(blob) : reject(new Error("Could not draw the diagram."))), type, quality);
  });
}

/** Browsers refuse canvases past about 16 M pixels or 16,384 px a side (far-away ink widens the picture). */
const MAX_PIXELS = 16_000_000;
const MAX_SIDE = 16_384;

/** 2× for a sharp picture, less when that would pass the browser's canvas limits. */
export function exportScale(width: number, height: number): number {
  return Math.min(2, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)), MAX_SIDE / Math.max(1, width), MAX_SIDE / Math.max(1, height));
}

async function draw(model: DiagramModel, theme: DiagramTheme, ink?: readonly StoredElement[]): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const svg = diagramSvg(model, theme, ink);
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1] ?? "0 0 800 600";
  const parts = viewBox.split(/\s+/).map(Number);
  const width = Math.max(1, parts[2] ?? 800);
  const height = Math.max(1, parts[3] ?? 600);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not draw the diagram."));
      image.src = url;
    });
    const scale = exportScale(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not draw the diagram.");
    context.fillStyle = DIAGRAM_PAPER[theme];
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function copyDiagramPng(model: DiagramModel, ink?: readonly StoredElement[]): Promise<void> {
  const { canvas } = await draw(model, currentTheme(), ink);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((value) => resolve(value), "image/png"));
  if (!blob || typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("Couldn't copy the image.");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

/** Downloads the diagram, with `ink` (the diagram's drawing elements) over it. */
export async function downloadDiagram(model: DiagramModel, kind: DiagramExportKind, ink?: readonly StoredElement[]): Promise<void> {
  const theme = currentTheme();
  const name = filename(model.meta.title);
  if (kind === "svg") {
    saveBlob(new Blob([diagramSvg(model, theme, ink)], { type: "image/svg+xml;charset=utf-8" }), `${name}.svg`);
    return;
  }
  const { canvas, width, height } = await draw(model, theme, ink);
  if (kind === "pdf") {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ orientation: width > height ? "landscape" : "portrait", unit: "pt", format: [width, height], compress: true });
    // The picture compressed (a large diagram's PDF was tens of megabytes without), saved as a file, not opened.
    pdf.addImage(canvas, "PNG", 0, 0, width, height, undefined, "FAST");
    saveBlob(pdf.output("blob"), `${name}.pdf`);
    return;
  }
  saveBlob(await canvasBlob(canvas, kind === "jpg" ? "image/jpeg" : "image/png", 0.92), `${name}.${kind}`);
}

/** PNG and SVG for one diagram, for exports that bundle many files. Always the light theme so they print well. */
export async function diagramFiles(model: DiagramModel, ink?: readonly StoredElement[]): Promise<{ svg: string; png: Blob | null }> {
  const svg = diagramSvg(model, "light", ink);
  try {
    const { canvas } = await draw(model, "light", ink);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob((value) => resolve(value), "image/png"));
    return { svg, png };
  } catch {
    return { svg, png: null };
  }
}
