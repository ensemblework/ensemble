import { DRAWING_BACKGROUNDS, type DrawingBackground } from "@ensemble/shared-types/drawing-backgrounds";

/**
 * The paper behind ink (docs/stylus-drawing-build.md, "Backgrounds"): each pattern as CSS background layers of
 * small SVG tiles, drawn for one zoom at a time so lines stay one device-independent pixel wide at any scale.
 * Pages, whiteboards and diagrams all draw it this way; a host moves it with `background-position` while the view
 * pans and asks again when the zoom or the theme changes.
 */

export type PaperTheme = "light" | "dark";

export type PaperView = {
  theme: PaperTheme;
  /** Screen pixels per scene unit (1 on a page). */
  zoom?: number;
  /** Where scene (0, 0) is, in the element's pixels. */
  x?: number;
  y?: number;
  /** A page's text line height in pixels: ruled lines follow it there. */
  lineHeight?: number;
  /** On a page, where the Cornell cue column's rule goes, in the element's pixels (the text column's left edge). */
  cue?: number;
  /** Multiplies every line's opacity (a picker's small previews draw stronger); 1 behind content. */
  contrast?: number;
};

export type PaperStyle = {
  backgroundImage: string;
  backgroundSize: string;
  backgroundPosition: string;
  backgroundRepeat: string;
};

/** Every pattern but none, for pickers. */
export const PAPER_PATTERNS = DRAWING_BACKGROUNDS.filter((kind) => kind !== "none");

const COLOURS: Record<PaperTheme, { line: string; bold: string; dot: string; margin: string }> = {
  light: { line: "rgba(15,23,42,0.10)", bold: "rgba(15,23,42,0.19)", dot: "rgba(15,23,42,0.30)", margin: "rgba(220,38,38,0.32)" },
  dark: { line: "rgba(226,232,240,0.11)", bold: "rgba(226,232,240,0.20)", dot: "rgba(226,232,240,0.32)", margin: "rgba(248,113,113,0.34)" },
};

/** Spacing of each pattern in scene units (CSS pixels at zoom 1). */
export const PAPER_SPACING = {
  dots: 24,
  "dots-small": 12,
  "grid-small": 16,
  "grid-large": 40,
  graph: 8,
  "ruled-narrow": 24,
  "ruled-wide": 32,
  isometric: 24,
  hexagon: 14,
  staff: 8,
} as const;
/** A staff repeats every this many scene units; a Cornell sheet's cue rule repeats across a board every `CORNELL_SHEET`. */
const STAFF_PERIOD = 80;
const CORNELL_SHEET = 960;
const CORNELL_CUE = 240;

function stronger<T extends Record<string, string>>(colours: T, by: number): T {
  return Object.fromEntries(Object.entries(colours).map(([key, value]) => [key, value.replace(/[\d.]+\)$/, (alpha) => `${round(Math.min(1, parseFloat(alpha) * by))})`)])) as T;
}

/** Under this many screen pixels apart a repeating pattern doubles its spacing, so a zoomed-out board is not noise. */
const MIN_SPACING = 7;

const round = (value: number) => Math.round(value * 100) / 100;

function svg(width: number, height: number, body: string): string {
  const w = round(width);
  const h = round(height);
  const text = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(text)}")`;
}

/** The smallest power of two that keeps `spacing × zoom × step` at least `MIN_SPACING` screen pixels. */
export function detailStep(spacing: number, zoom: number): number {
  let step = 1;
  while (spacing * zoom * step < MIN_SPACING && step < 4096) step *= 2;
  return step;
}

type Layer = { image: string; width: number; height: number; x: number; y: number; repeat: string };

/** A pattern's layers at a view; null for none. Offsets are in the element's pixels. */
export function paperLayers(kind: DrawingBackground, view: PaperView): Layer[] | null {
  if (kind === "none") return null;
  const zoom = view.zoom && view.zoom > 0 ? view.zoom : 1;
  const ox = view.x ?? 0;
  const oy = view.y ?? 0;
  const contrast = view.contrast ?? 1;
  const c = contrast === 1 ? COLOURS[view.theme] : stronger(COLOURS[view.theme], contrast);
  const at = (size: number, origin: number) => ((origin % size) + size) % size;
  const tile = (image: string, width: number, height: number, dx = 0, dy = 0, repeat = "repeat"): Layer => ({
    image,
    width,
    height,
    x: at(width, ox + dx),
    y: at(height, oy + dy),
    repeat,
  });

  switch (kind) {
    case "dots":
    case "dots-small": {
      const size = PAPER_SPACING[kind] * zoom * detailStep(PAPER_SPACING[kind], zoom);
      const r = kind === "dots" ? 1.25 : 0.9;
      return [tile(svg(size, size, `<circle cx='${round(size / 2)}' cy='${round(size / 2)}' r='${r}' fill='${c.dot}'/>`), size, size, -size / 2, -size / 2)];
    }
    case "grid-small":
    case "grid-large": {
      const size = PAPER_SPACING[kind] * zoom * detailStep(PAPER_SPACING[kind], zoom);
      return [tile(svg(size, size, `<path d='M0 0.5H${round(size)}M0.5 0V${round(size)}' stroke='${c.line}' stroke-width='1' fill='none'/>`), size, size)];
    }
    case "graph": {
      const minor = PAPER_SPACING.graph * zoom;
      // Minor lines go first when they crowd; the bold every fifth line stays down to its own limit.
      if (minor < MIN_SPACING) {
        const size = minor * 5 * detailStep(PAPER_SPACING.graph * 5, zoom);
        return [tile(svg(size, size, `<path d='M0 0.5H${round(size)}M0.5 0V${round(size)}' stroke='${c.bold}' stroke-width='1' fill='none'/>`), size, size)];
      }
      const size = minor * 5;
      let minors = "";
      for (let i = 1; i < 5; i += 1) minors += `M0 ${round(i * minor + 0.5)}H${round(size)}M${round(i * minor + 0.5)} 0V${round(size)}`;
      return [
        tile(
          svg(size, size, `<path d='${minors}' stroke='${c.line}' stroke-width='1' fill='none'/><path d='M0 0.5H${round(size)}M0.5 0V${round(size)}' stroke='${c.bold}' stroke-width='1' fill='none'/>`),
          size,
          size,
        ),
      ];
    }
    case "ruled-narrow":
    case "ruled-wide":
    case "cornell": {
      const spacing = (view.lineHeight ?? PAPER_SPACING[kind === "ruled-wide" ? "ruled-wide" : "ruled-narrow"]) * (view.lineHeight ? 1 : zoom);
      // Rules fade rather than thin out: every line is a writing line.
      const fade = Math.min(1, spacing / 10);
      const line = fade < 1 ? c.line.replace(/[\d.]+\)$/, (alpha) => `${round(parseFloat(alpha) * fade)})`) : c.line;
      const rules = tile(svg(8, spacing, `<path d='M0 ${round(spacing - 0.5)}H8' stroke='${line}' stroke-width='1'/>`), 8, spacing, 0, 0.5);
      if (kind !== "cornell") return [rules];
      // A page: one double rule down the page at the text column's edge, the cue column the margin beside it.
      if (view.cue !== undefined) {
        return [{ image: svg(4, 8, `<path d='M0.5 0V8M3.5 0V8' stroke='${c.margin}' stroke-width='1'/>`), width: 4, height: 8, x: round(view.cue - 4), y: 0, repeat: "repeat-y" }, rules];
      }
      // A board: a sheet's cue rule every `CORNELL_SHEET` across, so one is never far away.
      const sheet = CORNELL_SHEET * zoom;
      const cue = CORNELL_CUE * zoom;
      return [tile(svg(sheet, 8, `<path d='M${round(cue - 1.5)} 0V8M${round(cue + 1.5)} 0V8' stroke='${c.margin}' stroke-width='1'/>`), sheet, 8), rules];
    }
    case "isometric": {
      const s = PAPER_SPACING.isometric * zoom * detailStep(PAPER_SPACING.isometric, zoom);
      const h = s * Math.sqrt(3);
      const path = `M0 0.5H${round(s)}M0 ${round(h / 2)}H${round(s)}M0 0L${round(s)} ${round(h)}M${round(s)} 0L0 ${round(h)}`;
      return [tile(svg(s, h, `<path d='${path}' stroke='${c.line}' stroke-width='1' fill='none'/>`), s, h)];
    }
    case "hexagon": {
      const a = PAPER_SPACING.hexagon * zoom * detailStep(PAPER_SPACING.hexagon * 2, zoom);
      const h = a * Math.sqrt(3);
      const w = a * 3;
      const p = (x: number, y: number) => `${round(x)} ${round(y)}`;
      const path = `M${p(0, h / 2)}L${p(a / 2, 0)}L${p(1.5 * a, 0)}L${p(2 * a, h / 2)}L${p(1.5 * a, h)}L${p(a / 2, h)}ZM${p(2 * a, h / 2)}L${p(w, h / 2)}`;
      return [tile(svg(w, h, `<path d='${path}' stroke='${c.line}' stroke-width='1' fill='none'/>`), w, h)];
    }
    case "staff": {
      const gap = PAPER_SPACING.staff * zoom;
      const period = STAFF_PERIOD * zoom;
      const fade = Math.min(1, gap / 4);
      // Staves are five lines close together: the plain line colour keeps them visible and text over them readable.
      const line = fade < 1 ? c.line.replace(/[\d.]+\)$/, (alpha) => `${round(parseFloat(alpha) * fade)})`) : c.line;
      let path = "";
      for (let i = 0; i < 5; i += 1) path += `M0 ${round(period * 0.3 + i * gap + 0.5)}H8`;
      return [tile(svg(8, period, `<path d='${path}' stroke='${line}' stroke-width='1'/>`), 8, period)];
    }
  }
}

/** The CSS for a pattern at a view, or null for none. */
export function paperStyle(kind: DrawingBackground, view: PaperView): PaperStyle | null {
  const layers = paperLayers(kind, view);
  if (!layers) return null;
  const px = (value: number) => `${round(value)}px`;
  return {
    backgroundImage: layers.map((layer) => layer.image).join(", "),
    backgroundSize: layers.map((layer) => `${px(layer.width)} ${px(layer.height)}`).join(", "),
    backgroundPosition: layers.map((layer) => `${px(layer.x)} ${px(layer.y)}`).join(", "),
    backgroundRepeat: layers.map((layer) => layer.repeat).join(", "),
  };
}

/** Whether a pattern's lines are writing lines a page lines its text up with. */
export function ruled(kind: DrawingBackground): boolean {
  return kind === "ruled-narrow" || kind === "ruled-wide" || kind === "cornell";
}
