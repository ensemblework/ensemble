"use client";

import { Check, ChevronDown, Lasso, Pointer, Redo2, Type, Undo2 } from "lucide-react";
import { strokeSvgPath } from "@ensemble/drawing";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useHubScheme, useInk, useInkContext, useSelectedStrokes } from "./context";
import { isHighlighter } from "./element";
import { applePencil } from "./pen-lock";
import { useRovingFocus } from "./roving";
import { type DrawingTool, type EraseMode, type InkScheme, type InkTool, type Swatch, type WidthChoice, colorsFor, displayColor, faintOn, widthsFor } from "./theme";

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
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
};

function RowButton({ label, hint, checked, pressed, disabled, onClick, className, children }: ButtonProps) {
  return (
    <button
      type="button"
      role={checked === undefined ? undefined : "radio"}
      className={className ? `ink-btn ${className}` : "ink-btn"}
      aria-label={label}
      aria-description={hint}
      aria-checked={checked}
      aria-pressed={pressed}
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

function Swatches({ palette, scheme, row }: { palette: Palette; scheme: InkScheme; row: InkScheme }) {
  return (
    <div className="ink-group" role="radiogroup" aria-label={`${palette.label} colour`}>
      {colorsFor(palette.kind).map((swatch: Swatch) => {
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

function Widths({ palette, color, row }: { palette: Palette; color: string; row: InkScheme }) {
  return (
    <div className="ink-group" role="radiogroup" aria-label={`${palette.label} width`}>
      {widthsFor(palette.kind).map((choice: WidthChoice) => (
        <RowButton key={choice.width} label={choice.name} checked={choice.width === palette.width} onClick={() => palette.onWidth(choice.width)} className="ink-width">
          <WidthSample width={choice.width} color={color} row={row} tool={palette.kind} />
        </RowButton>
      ))}
    </div>
  );
}

export type InkToolRowProps = { className?: string };

/**
 * The writing tools: pen, highlighter, eraser, lasso, colour, width, undo, redo. It renders nothing
 * until a pen has been seen or the host's Draw mode is on, so a page without a pen shows no stylus chrome.
 * The host places it on the top edge of its content, away from the writing hand. One Tab stop; arrow keys
 * move between its controls. With a lasso selection, colour and width restyle the selected strokes.
 */
export function InkToolRow({ className }: InkToolRowProps) {
  const ink = useInk();
  const { store } = useInkContext();
  // Swatches look like the ink they draw: in the active frame's scheme (a PDF page stays light in a dark app).
  const app = useHubScheme();
  const scheme = store.toolScheme(app);
  const selected = useSelectedStrokes();
  // One small menu open at a time: the colour and width (folded), or the eraser's way.
  const [menu, setMenu] = useState<"style" | "eraser" | null>(null);
  const styleOpen = menu === "style";
  const setStyleOpen = (open: boolean | ((was: boolean) => boolean)) =>
    setMenu((now) => ((typeof open === "function" ? open(now === "style") : open) ? "style" : now === "style" ? null : now));
  const popoverId = useId();
  const eraserMenuId = useId();
  const styleRef = useRef<HTMLDivElement>(null);
  const eraserRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const onRowKey = useRovingFocus(rowRef);
  const drawingTool = ink.drawingTool;
  const shown = ink.mode !== "off" && (ink.penSeen || ink.mode === "draw");

  useEffect(() => {
    if (!menu) return;
    const holder = menu === "style" ? styleRef : eraserRef;
    const close = (event: PointerEvent) => {
      if (!holder.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMenu(null);
        holder.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [menu]);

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

  return (
    <div className={className ? `ink-dock ${className}` : "ink-dock"}>
      <div ref={rowRef} className="ink-row" role="toolbar" aria-label="Drawing tools" data-ink-keys="" data-ink-chrome="" onKeyDown={onRowKey}>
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
              <div id={eraserMenuId} className="ink-popover ink-choices" role="radiogroup" aria-label="Eraser">
                {ERASE_MODES.map(({ mode, name }) => (
                  <button key={mode} type="button" role="radio" aria-checked={ink.eraseMode === mode} className="ink-choice" onClick={() => chooseErase(mode)}>
                    <EraseModeIcon mode={mode} />
                    <span>{name}</span>
                    {ink.eraseMode === mode ? <Check className="ink-choice-check" size={16} strokeWidth={2} aria-hidden /> : null}
                  </button>
                ))}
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
              <Swatches palette={palette} scheme={scheme} row={app} />
              <Widths palette={palette} color={shownInk} row={app} />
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
        {ink.penSeen ? (
          <RowButton label="Draw with finger" pressed={ink.fingerDraws} onClick={() => ink.setFingerDraws(!ink.fingerDraws)} className="ink-finger">
            <Pointer size={20} strokeWidth={1.75} aria-hidden />
          </RowButton>
        ) : null}
        {/* Only where the system types pen handwriting into the page (an iPad's Scribble); elsewhere the pen draws. */}
        {ink.penSeen && ink.pencilText && applePencil() ? (
          <RowButton
            label="Pencil types text here"
            pressed={ink.pencilTypes}
            onClick={() => ink.setPencilTypes(!ink.pencilTypes)}
            className="ink-types"
          >
            <Type size={20} strokeWidth={1.75} aria-hidden />
          </RowButton>
        ) : null}
        {ink.mode === "draw" ? (
          <button type="button" className="ink-btn ink-done" aria-label="Done" onClick={() => ink.setMode("pen")}>
            <span className="ink-done-text">Done</span>
            <Check className="ink-done-icon" size={20} strokeWidth={2} aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}
