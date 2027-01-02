"use client";

import {
  Check,
  ChevronDown,
  EyeOff,
  GripVertical,
  Lasso,
  type LucideIcon,
  Minimize2,
  MoreHorizontal,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Pointer,
  Redo2,
  Type,
  Undo2,
} from "lucide-react";
import { strokeSvgPath } from "@ensemble/drawing";
import { type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type BarDock, type BarPlace, loadBar, nearestDock, saveBar, standsInColumn, visibleRect } from "./bar";
import { useHubScheme, useInk, useInkContext, useSelectedStrokes } from "./context";
import { isHighlighter } from "./element";
import { applePencil } from "./pen-lock";
import { useRovingFocus } from "./roving";
import { ERASER_SIZES, type DrawingTool, type EraseMode, type EraserSize, type InkScheme, type InkTool, type Swatch, type WidthChoice, allWidthsFor, colorsFor, displayColor, faintOn, paletteFor, widthsFor } from "./theme";

const TOOL_NAMES: Record<InkTool, string> = { pen: "Pen", highlighter: "Highlighter", eraser: "Eraser", lasso: "Lasso" };


/** A pen standing in the tray: the cone carries the ink colour. */
function PenGlyph({ ink }: { ink: string }) {
  return (
    <svg className="ink-glyph" width="24" height="28" viewBox="0 0 24 28" aria-hidden="true">
      <rect x="8.75" y="1.75" width="6.5" height="13" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8.75 14.75 L12 24.6 L15.25 14.75 Z" fill={ink} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8.75 5.25 H15.25" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** A marker with a chisel tip in the highlighter colour. */
function HighlighterGlyph({ ink }: { ink: string }) {
  return (
    <svg className="ink-glyph" width="24" height="28" viewBox="0 0 24 28" aria-hidden="true">
      <rect x="7.75" y="1.75" width="8.5" height="11.5" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7.75 13.25 H16.25 L15 17 H9 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M9.4 17 H14.6 L13.6 24.4 L10.4 22.4 Z" fill={ink} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * An eraser block standing in the tray: its sleeve over the top, the worn rubber end below. Erasing parts of strokes
 * shows a cut line under it.
 */
function EraserGlyph({ mode }: { mode: EraseMode }) {
  return (
    <svg className="ink-glyph" width="24" height="28" viewBox="0 0 24 28" aria-hidden="true">
      <path d="M7.25 3.75 a1.5 1.5 0 0 1 1.5 -1.5 h6.5 a1.5 1.5 0 0 1 1.5 1.5 V13 H7.25 Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M7.25 13 H16.75 V19.6 Q16.75 21.4 15 21.6 L9 22.4 Q7.25 22.6 7.25 20.8 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M9.5 6 V10 M12 6 V10 M14.5 6 V10" stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity="0.7" />
      {mode === "parts" ? <path d="M2.5 26 H8 M16 26 H21.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /> : null}
    </svg>
  );
}

/** The two ways of erasing, as their menu shows them: a stroke that goes whole, or one with a gap cut out. */
function EraseModeIcon({ mode }: { mode: EraseMode }) {
  return (
    <svg className="ink-choice-icon" width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
      {mode === "stroke" ? (
        <path d="M2 13 C6 4 9 4 12 10 S19 16 26 7" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeDasharray="1.5 3" />
      ) : (
        <>
          <path d="M2 13 C4.5 7.5 7 6 9 7.5 M19 12.6 C21.5 11.6 23.5 9.8 26 7" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <circle cx="14" cy="10.5" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2 1.6" />
        </>
      )}
    </svg>
  );
}

const ERASE_MODES: ReadonlyArray<{ mode: EraseMode; name: string }> = [
  { mode: "stroke", name: "Erase whole strokes" },
  { mode: "parts", name: "Erase parts of strokes" },
];

/** Each eraser size's circle in its button, drawn smaller than its reach so the largest still fits. */
const SIZE_DOT: Record<EraserSize, number> = { small: 2.5, medium: 4.5, large: 7, huge: 10 };

/** The eraser's sizes, each a circle as big as it erases (to scale among themselves). */
function EraserSizes({ size, onSize }: { size: EraserSize; onSize: (size: EraserSize) => void }) {
  return (
    <div className="ink-group ink-eraser-sizes" role="radiogroup" aria-label="Eraser size">
      {ERASER_SIZES.map((choice) => (
        <RowButton key={choice.size} label={choice.name} checked={choice.size === size} onClick={() => onSize(choice.size)} className="ink-size">
          <svg className="ink-sample" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r={SIZE_DOT[choice.size]} fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </RowButton>
      ))}
    </div>
  );
}

const SAMPLE_X = [2, 6, 10, 14, 18, 22, 26];
const SAMPLE_Y = [12, 8.5, 7.5, 10, 12.5, 11, 7.5];
const SAMPLE_PRESSURE = [0.35, 0.5, 0.6, 0.62, 0.55, 0.45, 0.3];

/**
 * A short line drawn by the real stroke engine at this width, so the button shows what the pen will draw: in the
 * ink's colour, or in the row's own foreground when that colour would vanish on the row (black ink for a light page
 * in a dark app). The button's checked state shows the choice.
 */
function WidthSample({ width, color, row, tool }: { width: number; color: string; row: InkScheme; tool: DrawingTool }) {
  const d = useMemo(() => {
    // Highlighter widths are taller than the button; draw them at half size.
    const scale = tool === "highlighter" ? 0.45 : 1;
    const points = SAMPLE_X.map((x, i) => [x, SAMPLE_Y[i]!] as const);
    const pressures = tool === "highlighter" ? SAMPLE_X.map(() => 0.5) : SAMPLE_PRESSURE;
    return strokeSvgPath({ points, pressures, simulatePressure: false, strokeWidth: width * scale }, true);
  }, [tool, width]);
  return (
    <svg className="ink-sample" width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
      <path d={d} fill={faintOn(color, row) ? "currentColor" : color} fillOpacity={tool === "highlighter" ? 0.55 : undefined} />
    </svg>
  );
}

type ButtonProps = {
  label: string;
  /** What the tooltip says, when more than the label: how to use the control. Read after the label. */
  hint?: string;
  /** A choice among others (a tool, a colour, a width): a radio. */
  checked?: boolean;
  /** An on-off switch. */
  pressed?: boolean;
  /** Opens a menu: whether it is open, and its id. */
  expanded?: boolean;
  controls?: string;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
};

function RowButton({ label, hint, checked, pressed, expanded, controls, disabled, onClick, className, children }: ButtonProps) {
  return (
    <button
      type="button"
      role={checked === undefined ? undefined : "radio"}
      className={className ? `ink-btn ${className}` : "ink-btn"}
      aria-label={label}
      aria-description={hint}
      aria-checked={checked}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-controls={controls}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      <span className="ink-tip" aria-hidden="true">
        {hint ? `${label}. ${hint}` : label}
      </span>
    </button>
  );
}

/** What the colour and width choices act on: the pen or highlighter in hand, or the lasso's strokes. */
type Palette = {
  kind: DrawingTool;
  label: string;
  color: string | null;
  width: number | null;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
};

/** The colours of the pen or highlighter in hand: the quick five in the row, every colour on offer (`all`) in its palette. */
function Swatches({ palette, scheme, row, all = false }: { palette: Palette; scheme: InkScheme; row: InkScheme; all?: boolean }) {
  return (
    <div className={all ? "ink-group ink-swatch-grid" : "ink-group"} role="radiogroup" aria-label={`${palette.label} colour`}>
      {(all ? paletteFor(palette.kind) : colorsFor(palette.kind)).map((swatch: Swatch) => {
        const shown = displayColor(swatch.color, scheme, palette.kind === "highlighter");
        return (
          <RowButton key={swatch.color} label={swatch.name} checked={swatch.color === palette.color} onClick={() => palette.onColor(swatch.color)} className="ink-swatch">
            <span className="ink-dot" data-faint={faintOn(shown, row) ? "" : undefined} style={{ background: shown }} />
          </RowButton>
        );
      })}
    </div>
  );
}

/** The widths of the pen or highlighter in hand: the quick ones in the row, every width on offer (`all`) in its palette. */
function Widths({ palette, color, row, all = false }: { palette: Palette; color: string; row: InkScheme; all?: boolean }) {
  return (
    <div className="ink-group" role="radiogroup" aria-label={`${palette.label} width`}>
      {(all ? allWidthsFor(palette.kind) : widthsFor(palette.kind)).map((choice: WidthChoice) => (
        <RowButton key={choice.width} label={choice.name} checked={choice.width === palette.width} onClick={() => palette.onWidth(choice.width)} className="ink-width">
          <WidthSample width={choice.width} color={color} row={row} tool={palette.kind} />
        </RowButton>
      ))}
    </div>
  );
}

export type InkToolRowProps = {
  className?: string;
  /**
   * What the row is on (`page`, `diagram`, `file`): where it sits and whether it is minimised are remembered on this
   * device per context.
   */
  context?: string;
  /**
   * The host's area the row may dock at the edges of (bottom, sides). Default: the nearest `[data-ink-area]`, else
   * the row's positioned parent.
   */
  area?: (dock: HTMLElement) => HTMLElement | null;
  /** Shows "Hide drawing tools on this device" in the row's menu, which calls this (the host's per-device switch). */
  onHideOnDevice?: () => void;
  /** The host's own controls in the row's menu (a page's Background picker), after the row's. */
  menuExtra?: ReactNode;
};

const DOCKS: ReadonlyArray<{ dock: BarDock; name: string; Icon: LucideIcon }> = [
  { dock: "top", name: "Top", Icon: PanelTop },
  { dock: "bottom", name: "Bottom", Icon: PanelBottom },
  { dock: "left", name: "Left", Icon: PanelLeft },
  { dock: "right", name: "Right", Icon: PanelRight },
];

/** How far a press moves (CSS pixels) before it drags the row instead of tapping it. */
const DRAG_SLOP = 5;

function defaultArea(dock: HTMLElement): HTMLElement | null {
  return dock.closest<HTMLElement>("[data-ink-area]") ?? (dock.offsetParent as HTMLElement | null) ?? dock.parentElement;
}

/**
 * The row docked at the bottom or a side of the host's area: a fixed box over the part of the area on screen (inside
 * the safe areas), so the row stays in view while the page scrolls under it, laid out by `data-dock`. It is put in
 * the area itself, so it shows wherever the area does (a diagram's canvas in full screen). An ancestor with a
 * transform moves a fixed box: where its corner lands is measured and taken off.
 */
function FloatDock({ area, dock, column, children }: { area: HTMLElement; dock: BarDock; column: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    let frame = 0;
    let origin: { x: number; y: number } | null = null;
    const place = () => {
      frame = 0;
      if (!origin) {
        box.style.left = "0px";
        box.style.top = "0px";
        const at = box.getBoundingClientRect();
        origin = { x: at.left, y: at.top };
      }
      const seen = visibleRect(area.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
      box.style.left = `${seen.left - origin.x}px`;
      box.style.top = `${seen.top - origin.y}px`;
      box.style.width = `${Math.max(0, seen.right - seen.left)}px`;
      box.style.height = `${Math.max(0, seen.bottom - seen.top)}px`;
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    const moved = () => {
      origin = null;
      queue();
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
    observer?.observe(area);
    window.addEventListener("scroll", queue, { capture: true, passive: true });
    window.addEventListener("resize", moved);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", queue, true);
      window.removeEventListener("resize", moved);
    };
  }, [area]);
  return (
    <div ref={ref} className="ink-dock ink-dock-float" data-dock={dock} data-column={column ? "" : undefined}>
      {children}
    </div>
  );
}

/**
 * The writing tools: pen, highlighter, eraser (whole strokes or parts of strokes), lasso, colour, width, undo, redo,
 * and a menu. It renders nothing until a pen has been seen or the host's Draw mode is on, so a page without a pen
 * shows no stylus chrome. It sits at the top edge of the host's content (the host's place) unless moved: dragged by
 * its grip, it snaps to the nearest edge of the host's area, and the menu's "Move to" does the same without a drag.
 * At a side it stands in a column. Minimised, it is a pill with the tool and colour in hand; one tap opens it. Where
 * it sits and whether it is minimised are remembered per device and context. One Tab stop; arrow keys move between
 * its controls. With a lasso selection, colour and width restyle the selected strokes.
 */
export function InkToolRow({ className, context = "default", area: areaOf = defaultArea, onHideOnDevice, menuExtra }: InkToolRowProps) {
  const ink = useInk();
  const { store } = useInkContext();
  // Swatches look like the ink they draw: in the active frame's scheme (a PDF page stays light in a dark app).
  const app = useHubScheme();
  const scheme = store.toolScheme(app);
  const selected = useSelectedStrokes();
  // One small menu open at a time: the colour and width (folded), the eraser's way, or the row's own.
  const [menu, setMenu] = useState<"style" | "eraser" | "more" | null>(null);
  const styleOpen = menu === "style";
  const setStyleOpen = (open: boolean | ((was: boolean) => boolean)) =>
    setMenu((now) => ((typeof open === "function" ? open(now === "style") : open) ? "style" : now === "style" ? null : now));
  const popoverId = useId();
  const eraserMenuId = useId();
  const moreMenuId = useId();
  const styleRef = useRef<HTMLDivElement>(null);
  const eraserRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLElement | null>(null);
  const onRowKey = useRovingFocus(rowRef);
  const drawingTool = ink.drawingTool;
  const shown = ink.mode !== "off" && (ink.penSeen || ink.mode === "draw");
  const bar = ink.bar;
  const [area, setArea] = useState<HTMLElement | null>(null);
  const [areaHeight, setAreaHeight] = useState(0);

  // Where this context's row sat last on this device, before the row is first painted.
  useLayoutEffect(() => {
    store.setBar(loadBar(context));
  }, [context, store]);
  const place = (next: Partial<BarPlace>) => {
    const value = { ...store.ui().bar, ...next };
    store.setBar(value);
    saveBar(context, value);
  };

  // The host's area, found from where the host put the row.
  useLayoutEffect(() => {
    if (!shown) return;
    const dock = dockRef.current;
    const found = dock ? areaOf(dock) : null;
    setArea(found);
    if (!found) return;
    const measure = () => setAreaHeight(Math.min(found.getBoundingClientRect().height, window.innerHeight));
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(found);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [areaOf, shown]);

  useEffect(() => {
    if (!menu) return;
    const holder = menu === "style" ? styleRef : menu === "eraser" ? eraserRef : moreRef;
    // Opened from the keyboard: focus the menu's first control. A pointer leaves focus where it was.
    const opener = holder.current?.querySelector<HTMLElement>("[aria-expanded]");
    if (menu === "more" && opener?.matches(":focus-visible")) holder.current?.querySelector<HTMLElement>(".ink-menu button:not([disabled])")?.focus();
    const close = (event: PointerEvent) => {
      if (!holder.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMenu(null);
        opener?.focus();
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [menu]);

  // A drag by the grip (or of the pill): the row follows the pointer, and snaps to the nearest edge when let go.
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const swallowTap = useRef(false);
  // The drag is the row's own: a host's handlers on its area (a slide viewer's swipe) never see it.
  const onGripDown = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.button !== 0 && event.pointerType === "mouse") return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    swallowTap.current = false;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer: the moves still reach the grip.
    }
  };
  const onGripMove = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    const now = drag.current;
    if (!now || now.id !== event.pointerId) return;
    const dx = event.clientX - now.x;
    const dy = event.clientY - now.y;
    if (!now.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    now.moved = true;
    event.preventDefault();
    const moving = barRef.current;
    if (moving) {
      moving.dataset.dragging = "";
      // `transform`, not `translate`: a host may set `translate` on the row (a page floats it above its first row).
      moving.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  };
  const onGripUp = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    const now = drag.current;
    if (!now || now.id !== event.pointerId) return;
    drag.current = null;
    const moving = barRef.current;
    if (moving) {
      delete moving.dataset.dragging;
      moving.style.transform = "";
    }
    if (!now.moved || !area) return;
    swallowTap.current = true;
    const seen = visibleRect(area.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
    place({ dock: nearestDock(event.clientX, event.clientY, seen) });
  };
  const grip = { onPointerDown: onGripDown, onPointerMove: onGripMove, onPointerUp: onGripUp, onPointerCancel: onGripUp };

  if (!shown) return null;

  // The pen's own buttons (its eraser end, its barrel) hold a tool for now: the row shows it in hand.
  const inHand = ink.heldTool ?? ink.tool;
  const pick = (tool: InkTool) => {
    // The tool in hand again: back to the one before it, a quick pen and eraser switch (an Apple Pencil's
    // double-tap and squeeze do not reach web pages).
    if (tool === ink.tool) ink.toggleTool();
    else ink.setTool(tool);
    setMenu(null);
  };
  const chooseErase = (mode: EraseMode) => {
    ink.setEraseMode(mode);
    if (ink.tool !== "eraser") ink.setTool("eraser");
    setMenu(null);
  };
  // A size, like a way, takes up the eraser; the menu stays open to try another.
  const chooseSize = (size: EraserSize) => {
    ink.setEraserSize(size);
    if (ink.tool !== "eraser") ink.setTool("eraser");
  };
  const back = ink.previousTool && ink.previousTool !== ink.tool ? ink.previousTool : ink.tool === "eraser" ? ink.drawingTool : "eraser";
  const hintFor = (tool: InkTool) => (tool === ink.tool ? `Tap again for ${TOOL_NAMES[back]}` : undefined);
  const common = <T,>(values: readonly T[]): T | null => (values.length && values.every((value) => value === values[0]) ? values[0]! : null);
  const markers = selected.length > 0 && selected.every(isHighlighter);
  const palette: Palette =
    ink.tool === "lasso" && selected.length
      ? {
          kind: markers ? "highlighter" : "pen",
          label: selected.length === 1 ? "Selected stroke" : "Selected strokes",
          color: common(selected.filter((element) => isHighlighter(element) === markers).map((element) => element.strokeColor)),
          width: common(selected.filter((element) => isHighlighter(element) === markers).map((element) => element.strokeWidth)),
          // A mix of pens and highlighters shows the pen palette; the highlighters keep their style.
          onColor: (color) => ink.restyleSelection({ strokeColor: color }, markers ? "highlighter" : "pen"),
          onWidth: (width) => ink.restyleSelection({ strokeWidth: width }, markers ? "highlighter" : "pen"),
        }
      : {
          kind: drawingTool,
          label: TOOL_NAMES[drawingTool],
          color: ink.styles[drawingTool].color,
          width: ink.styles[drawingTool].width,
          // Choosing a colour or width while erasing or selecting picks the pen back up, as in GoodNotes.
          onColor: (color) => {
            ink.setStyle(drawingTool, { color });
            if (ink.tool !== drawingTool) ink.setTool(drawingTool);
          },
          onWidth: (width) => {
            ink.setStyle(drawingTool, { width });
            if (ink.tool !== drawingTool) ink.setTool(drawingTool);
          },
        };
  const penInk = displayColor(ink.styles.pen.color, scheme, false);
  const markerInk = displayColor(ink.styles.highlighter.color, scheme, true);
  const shownInk = displayColor(palette.color ?? ink.styles[palette.kind].color, scheme, palette.kind === "highlighter");
  const floating = bar.dock !== "top" && area !== null;
  const column = floating && standsInColumn(bar.dock, areaHeight);
  // A side dock without the room for a column keeps the row, at the bottom.
  const dock: BarDock = floating && !column && bar.dock !== "bottom" ? "bottom" : bar.dock;
  const glyphOf = (tool: InkTool) =>
    tool === "pen" ? (
      <PenGlyph ink={penInk} />
    ) : tool === "highlighter" ? (
      <HighlighterGlyph ink={markerInk} />
    ) : tool === "eraser" ? (
      <EraserGlyph mode={ink.eraseMode} />
    ) : (
      <Lasso size={21} strokeWidth={1.6} className="ink-glyph" aria-hidden />
    );
  const swatchName = (color: string, kind: DrawingTool) => colorsFor(kind).find((swatch) => swatch.color === color)?.name;
  const inkName = inHand === "pen" || inHand === "highlighter" ? swatchName(ink.styles[inHand].color, inHand) : undefined;

  const pill = (
    <div className="ink-pill-holder" data-ink-keys="" data-ink-chrome="">
      <button
        ref={(element) => {
          barRef.current = element;
        }}
        type="button"
        className="ink-pill"
        aria-label={`Drawing tools: ${TOOL_NAMES[inHand]}${inkName ? `, ${inkName}` : ""}. Show the tools`}
        aria-expanded={false}
        {...grip}
        onClick={() => {
          if (swallowTap.current) {
            swallowTap.current = false;
            return;
          }
          place({ collapsed: false });
          // Focus goes into the row it opens, on its tool in hand, for a keyboard.
          requestAnimationFrame(() => rowRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }));
        }}
      >
        <span className="ink-pill-glyph" aria-hidden="true">
          {glyphOf(inHand)}
        </span>
        <span className="ink-dot" data-faint={faintOn(shownInk, app) ? "" : undefined} style={{ background: shownInk }} aria-hidden="true" />
      </button>
    </div>
  );

  const row = (
    <div
      ref={(element) => {
        rowRef.current = element;
        barRef.current = element;
      }}
      className="ink-row"
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation={column ? "vertical" : "horizontal"}
      data-ink-keys=""
      data-ink-chrome=""
      onKeyDown={onRowKey}
    >
      <span className="ink-grip" aria-hidden="true" title="Drag to move the drawing tools" {...grip}>
        <GripVertical size={16} strokeWidth={1.75} />
      </span>
      <div className="ink-group ink-tray" role="radiogroup" aria-label="Tool">
        <RowButton label="Pen" hint={hintFor("pen")} checked={inHand === "pen"} onClick={() => pick("pen")} className="ink-tool">
          <PenGlyph ink={penInk} />
        </RowButton>
        <RowButton label="Highlighter" hint={hintFor("highlighter")} checked={inHand === "highlighter"} onClick={() => pick("highlighter")} className="ink-tool">
          <HighlighterGlyph ink={markerInk} />
        </RowButton>
        <RowButton label="Eraser" hint={hintFor("eraser")} checked={inHand === "eraser"} onClick={() => pick("eraser")} className="ink-tool">
          <EraserGlyph mode={ink.eraseMode} />
        </RowButton>
        <div className="ink-eraser-menu" ref={eraserRef}>
          <button
            type="button"
            className="ink-btn ink-more"
            aria-label="Eraser options"
            aria-expanded={menu === "eraser"}
            aria-controls={eraserMenuId}
            onClick={() => setMenu((now) => (now === "eraser" ? null : "eraser"))}
          >
            <ChevronDown size={14} strokeWidth={2} aria-hidden />
            <span className="ink-tip" aria-hidden="true">
              Eraser options
            </span>
          </button>
          {menu === "eraser" ? (
            <div id={eraserMenuId} className="ink-popover ink-choices" role="group" aria-label="Eraser">
              <div role="radiogroup" aria-label="Eraser way">
                {ERASE_MODES.map(({ mode, name }) => (
                  <button key={mode} type="button" role="radio" aria-checked={ink.eraseMode === mode} className="ink-choice" onClick={() => chooseErase(mode)}>
                    <EraseModeIcon mode={mode} />
                    <span>{name}</span>
                    {ink.eraseMode === mode ? <Check className="ink-choice-check" size={16} strokeWidth={2} aria-hidden /> : null}
                  </button>
                ))}
              </div>
              <EraserSizes size={ink.eraserSize} onSize={chooseSize} />
            </div>
          ) : null}
        </div>
        <RowButton label="Lasso" hint={hintFor("lasso")} checked={inHand === "lasso"} onClick={() => pick("lasso")} className="ink-tool">
          <Lasso size={21} strokeWidth={1.6} className="ink-glyph" aria-hidden />
        </RowButton>
      </div>
      <span className="ink-sep" aria-hidden="true" />
      <div className="ink-inline-style">
        <Swatches palette={palette} scheme={scheme} row={app} />
        <span className="ink-sep" aria-hidden="true" />
        <Widths palette={palette} color={shownInk} row={app} />
      </div>
      <div className="ink-style-menu" ref={styleRef}>
        <button
          type="button"
          className="ink-btn ink-style-button"
          aria-label={`${palette.label} colour and width`}
          aria-expanded={styleOpen}
          aria-controls={popoverId}
          onClick={() => setStyleOpen((open) => !open)}
        >
          <span className="ink-dot" data-faint={faintOn(shownInk, app) ? "" : undefined} style={{ background: shownInk }} />
        </button>
        {styleOpen ? (
          <div id={popoverId} className="ink-popover" role="group" aria-label={`${palette.label} colour and width`}>
            <Swatches palette={palette} scheme={scheme} row={app} all />
            <Widths palette={palette} color={shownInk} row={app} all />
          </div>
        ) : null}
      </div>
      <span className="ink-sep" aria-hidden="true" />
      <div className="ink-group" role="group" aria-label="History">
        <RowButton label="Undo" disabled={!ink.canUndo} onClick={ink.undo}>
          <Undo2 size={20} strokeWidth={1.75} aria-hidden />
        </RowButton>
        <RowButton label="Redo" disabled={!ink.canRedo} onClick={ink.redo}>
          <Redo2 size={20} strokeWidth={1.75} aria-hidden />
        </RowButton>
      </div>
      {ink.mode === "draw" ? (
        <button type="button" className="ink-btn ink-done" aria-label="Done" onClick={() => ink.setMode("pen")}>
          <span className="ink-done-text">Done</span>
          <Check className="ink-done-icon" size={20} strokeWidth={2} aria-hidden />
        </button>
      ) : null}
      <div className="ink-more-menu" ref={moreRef}>
        <RowButton label="More drawing options" expanded={menu === "more"} controls={moreMenuId} onClick={() => setMenu((now) => (now === "more" ? null : "more"))}>
          <MoreHorizontal size={20} strokeWidth={1.75} aria-hidden />
        </RowButton>
        {menu === "more" ? (
          <div id={moreMenuId} className="ink-popover ink-menu" role="group" aria-label="Drawing options">
            <button
              type="button"
              className="ink-choice"
              onClick={() => {
                setMenu(null);
                place({ collapsed: true });
                requestAnimationFrame(() => (barRef.current as HTMLElement | null)?.focus?.({ preventScroll: true }));
              }}
            >
              <Minimize2 className="ink-choice-icon" size={18} strokeWidth={1.75} aria-hidden />
              <span>Minimise</span>
            </button>
            <div className="ink-menu-part" role="radiogroup" aria-label="Move to">
              <span className="ink-menu-label" aria-hidden="true">
                Move to
              </span>
              <div className="ink-menu-docks">
                {DOCKS.map(({ dock: to, name, Icon }) => (
                  <button
                    key={to}
                    type="button"
                    role="radio"
                    aria-checked={bar.dock === to}
                    aria-label={`Move to the ${name.toLowerCase()}`}
                    className="ink-choice ink-dock-choice"
                    onClick={() => {
                      setMenu(null);
                      place({ dock: to });
                    }}
                  >
                    <Icon size={18} strokeWidth={1.75} aria-hidden />
                    <span aria-hidden="true">{name}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="ink-menu-part" role="radiogroup" aria-label="Eraser">
              <span className="ink-menu-label" aria-hidden="true">
                Eraser
              </span>
              {ERASE_MODES.map(({ mode, name }) => (
                <button key={mode} type="button" role="radio" aria-checked={ink.eraseMode === mode} className="ink-choice" onClick={() => chooseErase(mode)}>
                  <EraseModeIcon mode={mode} />
                  <span>{name}</span>
                  {ink.eraseMode === mode ? <Check className="ink-choice-check" size={16} strokeWidth={2} aria-hidden /> : null}
                </button>
              ))}
              <EraserSizes size={ink.eraserSize} onSize={chooseSize} />
            </div>
            {ink.penSeen ? (
              <div className="ink-menu-part">
                <button type="button" className="ink-choice ink-finger" aria-pressed={ink.fingerDraws} onClick={() => ink.setFingerDraws(!ink.fingerDraws)}>
                  <Pointer className="ink-choice-icon" size={18} strokeWidth={1.75} aria-hidden />
                  <span>Draw with finger</span>
                  {ink.fingerDraws ? <Check className="ink-choice-check" size={16} strokeWidth={2} aria-hidden /> : null}
                </button>
                {/* Only where the system types pen handwriting into the page (an iPad's Scribble); elsewhere the pen draws. */}
                {ink.pencilText && applePencil() ? (
                  <button type="button" className="ink-choice ink-types" aria-pressed={ink.pencilTypes} onClick={() => ink.setPencilTypes(!ink.pencilTypes)}>
                    <Type className="ink-choice-icon" size={18} strokeWidth={1.75} aria-hidden />
                    <span>Pencil types text here</span>
                    {ink.pencilTypes ? <Check className="ink-choice-check" size={16} strokeWidth={2} aria-hidden /> : null}
                  </button>
                ) : null}
              </div>
            ) : null}
            {menuExtra ? <div className="ink-menu-part ink-menu-extra">{menuExtra}</div> : null}
            {onHideOnDevice ? (
              <div className="ink-menu-part">
                <button
                  type="button"
                  className="ink-choice"
                  onClick={() => {
                    setMenu(null);
                    onHideOnDevice();
                  }}
                >
                  <EyeOff className="ink-choice-icon" size={18} strokeWidth={1.75} aria-hidden />
                  <span>Hide drawing tools on this device</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );

  const content = bar.collapsed ? pill : row;
  return (
    <>
      <div ref={dockRef} className={className ? `ink-dock ${className}` : "ink-dock"} data-dock="top" data-collapsed={bar.collapsed ? "" : undefined}>
        {floating ? null : content}
      </div>
      {floating && area ? createPortal(<FloatDock area={area} dock={dock} column={column}>{content}</FloatDock>, area) : null}
    </>
  );
}
