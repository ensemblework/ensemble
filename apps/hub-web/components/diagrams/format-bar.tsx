"use client";

import {
  ARROW_HEAD,
  COLORS,
  FONT_LIMITS,
  LABEL_SIZE,
  LABEL_WRAP_LIMITS,
  LINE_WIDTH,
  SWATCHES,
  lineColor,
  paintFor,
  textStyle,
  type Align,
  type AlignMode,
  type ShapeId,
  type VAlign,
  type Curve,
  type DiagramModel,
  type LineStyle,
  type TextStyle,
  type Waypoint,
} from "@ensemble/block-diagrams";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignCenter,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Bold,
  BringToFront,
  Group,
  SendToBack,
  StretchHorizontal,
  StretchVertical,
  Ungroup,
  Italic,
  Minus,
  PenLine,
  Plus,
  Underline,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SHAPES, useDiagramTheme } from "./glyph";
import { FloatMenu, ToolButton, ToolDivider, shortcutLabel } from "./toolbar";

export type FormatAction =
  | { kind: "text"; patch: Partial<TextStyle> }
  | { kind: "color"; color: string | null }
  | {
      kind: "line";
      patch: {
        width?: number | null;
        head?: number | null;
        line?: LineStyle;
        curve?: Curve;
        bend?: number;
        via?: Waypoint[] | null;
        arrow?: { start: "none" | "arrow"; end: "none" | "arrow" };
        color?: string | null;
        wrap?: number | null;
      };
    }
  | { kind: "ends"; fixed: boolean }
  | { kind: "shape"; shape: ShapeId }
  | { kind: "textAlign"; align?: Align; valign?: VAlign }
  | { kind: "stack"; to: "front" | "back" }
  | { kind: "box"; id: string; box: { x: number; y: number; w: number; h: number } }
  | { kind: "sameSize"; axis: "width" | "height" }
  | { kind: "group" }
  | { kind: "ungroup" }
  | { kind: "renameGroup" }
  | { kind: "label" }
  | { kind: "align"; mode: AlignMode }
  | { kind: "distribute"; axis: "horizontal" | "vertical" };

function Button({ label, shortcut, active, disabled, onClick, children }: { label: string; shortcut?: string | null; active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <ToolButton label={label} shortcut={shortcut} aria-pressed={active} active={active} disabled={disabled} onClick={onClick}>
      {children}
    </ToolButton>
  );
}

function Stepper({ label, value, unit, onStep, min, max }: { label: string; value: number; unit?: string; onStep: (delta: number) => void; min: number; max: number }) {
  return (
    <span className="dg-stepper" role="group" aria-label={label}>
      <ToolButton label={`Smaller ${label.toLowerCase()}`} className="is-step" disabled={value <= min} onClick={() => onStep(-1)}>
        <Minus size={13} aria-hidden />
      </ToolButton>
      <span className="dg-stepper-value" title={label}>
        {Number.isInteger(value) ? value : value.toFixed(1)}
        {unit}
      </span>
      <ToolButton label={`Bigger ${label.toLowerCase()}`} className="is-step" disabled={value >= max} onClick={() => onStep(1)}>
        <Plus size={13} aria-hidden />
      </ToolButton>
    </span>
  );
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Every palette colour, the shape's (or line's) own colour, and any hex colour, in a menu under
 * one swatch button that shows the colour picked.
 */
function ColorMenu({ label, value, line, onPick }: { label: string; value: string | null; line?: boolean; onPick: (color: string | null) => void }) {
  const theme = useDiagramTheme();
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value?.startsWith("#") ? value : "");
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => setHex(value?.startsWith("#") ? value : ""), [value]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const pick = (color: string | null) => {
    onPick(color);
    setOpen(false);
  };
  const shown = (color: string) => (line ? { background: lineColor(color, theme), borderColor: lineColor(color, theme) } : { background: paintFor("rectangle", color, theme).fill, borderColor: paintFor("rectangle", color, theme).stroke });
  return (
    <span className="dg-menu-anchor" ref={anchor}>
      <ToolButton label={label} aria-haspopup="menu" aria-expanded={open} active={open} onClick={() => setOpen((current) => !current)}>
        <span className={value ? "dg-swatch is-current" : "dg-swatch is-current is-auto"} style={value ? shown(value) : undefined} aria-hidden>
          {value ? null : "A"}
        </span>
      </ToolButton>
      {open ? (
        <FloatMenu label={label} side="bottom" className="dg-color-menu">
          <button type="button" role="menuitem" className="dg-swatch is-auto" aria-label={line ? "The usual line colour" : "Shape's own colour"} title={line ? "The usual line colour" : "Shape's own colour"} data-active={!value || undefined} onClick={() => pick(null)}>
            A
          </button>
          {COLORS.map((name) => (
            <button key={name} type="button" role="menuitem" className="dg-swatch" aria-label={name} title={name[0]!.toUpperCase() + name.slice(1)} data-active={value === name || undefined} style={shown(name)} onClick={() => pick(name)} />
          ))}
          <span className="dg-hex compound-field">
            <input type="color" aria-label="Pick a colour" value={HEX.test(hex) && hex.length === 7 ? hex : "#336699"} onChange={(event) => pick(event.target.value)} />
            <input
              className="bg-transparent"
              aria-label="Hex colour"
              placeholder="#336699"
              value={hex}
              size={8}
              onChange={(event) => setHex(event.target.value.trim())}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter" && HEX.test(hex)) pick(hex.toLowerCase());
              }}
            />
          </span>
        </FloatMenu>
      ) : null}
    </span>
  );
}

/**
 * X, Y, width and height of one block or text box, in diagram px. A value is kept on Enter or
 * when the field loses focus; the block never goes below what its text needs.
 */
function BoxFields({ id, box, onAction }: { id: string; box: { x: number; y: number; w: number; h: number }; onAction: (action: FormatAction) => void }) {
  const [draft, setDraft] = useState(box);
  useEffect(() => setDraft(box), [box.x, box.y, box.w, box.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = (next: typeof box) => {
    if (next.x === box.x && next.y === box.y && next.w === box.w && next.h === box.h) return;
    onAction({ kind: "box", id, box: next });
  };
  const field = (key: "x" | "y" | "w" | "h", label: string) => (
    <label className="dg-field compound-field" title={label}>
      <span aria-hidden>{key === "w" ? "W" : key === "h" ? "H" : key.toUpperCase()}</span>
      <input
        className="bg-transparent"
        inputMode="numeric"
        aria-label={label}
        value={String(draft[key])}
        onChange={(event) => {
          const value = Number(event.target.value);
          setDraft((current) => ({ ...current, [key]: Number.isFinite(value) ? value : current[key] }));
        }}
        onBlur={() => keep(draft)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") keep(draft);
          if (event.key === "Escape") setDraft(box);
        }}
      />
    </label>
  );
  return (
    <span className="dg-group dg-box" role="group" aria-label="Position and size">
      {field("x", "Left edge (x)")}
      {field("y", "Top edge (y)")}
      {field("w", "Width")}
      {field("h", "Height")}
    </span>
  );
}

const ARROWS = {
  end: { start: "none", end: "arrow" },
  start: { start: "arrow", end: "none" },
  both: { start: "arrow", end: "arrow" },
  none: { start: "none", end: "none" },
} as const;

function arrowValue(arrow: { start: "none" | "arrow"; end: "none" | "arrow" }): keyof typeof ARROWS {
  if (arrow.start === "arrow") return arrow.end === "arrow" ? "both" : "start";
  return arrow.end === "arrow" ? "end" : "none";
}

const FONT_STEPS = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 48];
const nextStep = (steps: number[], value: number, delta: number) =>
  delta > 0 ? (steps.find((step) => step > value + 0.01) ?? steps[steps.length - 1]!) : ([...steps].reverse().find((step) => step < value - 0.01) ?? steps[0]!);

/**
 * The bar that floats over the top of the canvas while something is selected: text size, bold,
 * italic and underline for any text; a colour for blocks; width, arrowhead, dash and curve for
 * lines; align and distribute for several blocks. Every change goes through the diagram text,
 * like any other canvas edit.
 */
export function FormatBar({ model, nodes, edges, onAction }: { model: DiagramModel; nodes: string[]; edges: string[]; onAction: (action: FormatAction) => void }) {
  const theme = useDiagramTheme();
  const blocks = nodes.filter((id) => model.nodes[id]);
  const texts = nodes.filter((id) => model.texts[id]);
  const lines = edges.filter((id) => model.edges[id]);
  const groups = nodes.filter((id) => model.groups[id]);
  if (!blocks.length && !texts.length && !lines.length) {
    if (!groups.length) return null;
    return (
      <div className="dg-float dg-format" role="toolbar" aria-label="Format selection" onPointerDown={(event) => event.stopPropagation()}>
        <span className="dg-group" role="group" aria-label="Group">
          {groups.length === 1 ? (
            <Button label="Rename the group" onClick={() => onAction({ kind: "renameGroup" })}>
              <PenLine size={15} aria-hidden />
            </Button>
          ) : null}
          <Button label="Ungroup" onClick={() => onAction({ kind: "ungroup" })}>
            <Ungroup size={15} aria-hidden />
          </Button>
        </span>
      </div>
    );
  }
  const first = blocks[0] ? model.nodes[blocks[0]] : texts[0] ? model.texts[texts[0]] : model.edges[lines[0]!];
  const style = textStyle(first?.font);
  const base = blocks.length ? LABEL_SIZE.block : texts.length ? LABEL_SIZE.text : LABEL_SIZE.edge;
  const size = style.size ?? base;
  const all = [...blocks.map((id) => model.nodes[id]!.font), ...texts.map((id) => model.texts[id]!.font), ...lines.map((id) => model.edges[id]!.font)].map(textStyle);
  const every = (key: "bold" | "italic" | "underline") => all.every((item) => item[key]);
  const line = lines.length ? model.edges[lines[0]!]! : null;
  const width = line?.width ?? LINE_WIDTH.default;
  const head = line?.head ?? ARROW_HEAD.default;
  const color = blocks.length ? model.nodes[blocks[0]!]!.color : null;
  const wrap = line?.wrap ?? LABEL_WRAP_LIMITS.default;
  const shapes = new Set(blocks.map((id) => model.nodes[id]!.shape));
  const shape = shapes.size === 1 ? [...shapes][0]! : null;
  const alignOf = (id: string) => (model.nodes[id] ? model.nodes[id]!.align ?? "center" : model.texts[id]?.align ?? "left");
  const aligns = new Set([...blocks, ...texts].map(alignOf));
  const aligned = aligns.size === 1 ? [...aligns][0] : null;
  const valigns = new Set(blocks.map((id) => model.nodes[id]!.valign ?? "middle"));
  const vertical = valigns.size === 1 ? [...valigns][0] : null;
  const boxes = [...blocks, ...texts].filter((id) => model.layout[id]);
  const single = boxes.length === 1 && blocks.length + texts.length === 1 && !lines.length ? boxes[0]! : null;
  const singleBox = single ? model.layout[single]! : null;
  return (
    <div className="dg-float dg-format" role="toolbar" aria-label="Format selection" onPointerDown={(event) => event.stopPropagation()}>
      <span className="dg-group" role="group" aria-label="Text">
        <Stepper label="Text size" value={size} unit="px" min={FONT_LIMITS.min} max={FONT_LIMITS.max} onStep={(delta) => onAction({ kind: "text", patch: { size: nextStep(FONT_STEPS, size, delta) } })} />
        <Button label="Bold" shortcut={shortcutLabel("diagram-bold")} active={every("bold")} onClick={() => onAction({ kind: "text", patch: { bold: !every("bold") } })}>
          <Bold size={15} aria-hidden />
        </Button>
        <Button label="Italic" shortcut={shortcutLabel("diagram-italic")} active={every("italic")} onClick={() => onAction({ kind: "text", patch: { italic: !every("italic") } })}>
          <Italic size={15} aria-hidden />
        </Button>
        <Button label="Underline" shortcut={shortcutLabel("diagram-underline")} active={every("underline")} onClick={() => onAction({ kind: "text", patch: { underline: !every("underline") } })}>
          <Underline size={15} aria-hidden />
        </Button>
      </span>
      {blocks.length || texts.length ? (
        <>
          <ToolDivider />
          <span className="dg-group" role="group" aria-label="Text position">
            <Button label="Text left" active={aligned === "left"} onClick={() => onAction({ kind: "textAlign", align: "left" })}>
              <AlignLeft size={15} aria-hidden />
            </Button>
            <Button label="Text centred" active={aligned === "center"} onClick={() => onAction({ kind: "textAlign", align: "center" })}>
              <AlignCenter size={15} aria-hidden />
            </Button>
            <Button label="Text right" active={aligned === "right"} onClick={() => onAction({ kind: "textAlign", align: "right" })}>
              <AlignRight size={15} aria-hidden />
            </Button>
            {blocks.length && !texts.length ? (
              <>
                <Button label="Text at the top" active={vertical === "top"} onClick={() => onAction({ kind: "textAlign", valign: "top" })}>
                  <AlignVerticalJustifyStart size={15} aria-hidden />
                </Button>
                <Button label="Text in the middle" active={vertical === "middle"} onClick={() => onAction({ kind: "textAlign", valign: "middle" })}>
                  <AlignVerticalJustifyCenter size={15} aria-hidden />
                </Button>
                <Button label="Text at the bottom" active={vertical === "bottom"} onClick={() => onAction({ kind: "textAlign", valign: "bottom" })}>
                  <AlignVerticalJustifyEnd size={15} aria-hidden />
                </Button>
              </>
            ) : null}
          </span>
          <ToolDivider />
          <span className="dg-group" role="group" aria-label="Stacking">
            <Button label="Group" onClick={() => onAction({ kind: "group" })}>
              <Group size={15} aria-hidden />
            </Button>
            <Button label="Bring to front" onClick={() => onAction({ kind: "stack", to: "front" })}>
              <BringToFront size={15} aria-hidden />
            </Button>
            <Button label="Send to back" onClick={() => onAction({ kind: "stack", to: "back" })}>
              <SendToBack size={15} aria-hidden />
            </Button>
          </span>
        </>
      ) : null}
      {blocks.length ? (
        <>
          <ToolDivider />
          <select className="dg-select" aria-label="Shape" value={shape ?? ""} onChange={(event) => onAction({ kind: "shape", shape: event.target.value as ShapeId })}>
            {shape ? null : <option value="">Shapes</option>}
            {SHAPES.map((item) => (
              <option key={item.shape} value={item.shape}>
                {item.label}
              </option>
            ))}
          </select>
          <span className="dg-group dg-swatches" role="group" aria-label="Colour">
            <button
              type="button"
              className="dg-swatch is-auto"
              aria-label="Shape's own colour"
              title="Shape's own colour"
              aria-pressed={!color}
              data-active={!color || undefined}
              onClick={() => onAction({ kind: "color", color: null })}
            >
              A
            </button>
            {SWATCHES.map((name) => {
              const paint = paintFor("rectangle", name, theme);
              return (
                <button
                  key={name}
                  type="button"
                  className="dg-swatch"
                  aria-label={name}
                  title={name[0]!.toUpperCase() + name.slice(1)}
                  aria-pressed={color === name}
                  data-active={color === name || undefined}
                  style={{ background: paint.fill, borderColor: paint.stroke }}
                  onClick={() => onAction({ kind: "color", color: name })}
                />
              );
            })}
            <ColorMenu label="More colours" value={color && !(SWATCHES as readonly string[]).includes(color) ? color : null} onPick={(picked) => onAction({ kind: "color", color: picked })} />
          </span>
        </>
      ) : null}
      {line ? (
        <>
          <ToolDivider />
          <span className="dg-group" role="group" aria-label="Line">
            <Stepper label="Line width" value={width} min={LINE_WIDTH.min} max={LINE_WIDTH.max} onStep={(delta) => onAction({ kind: "line", patch: { width: Math.min(LINE_WIDTH.max, Math.max(LINE_WIDTH.min, width + delta * 0.5)) } })} />
            <Stepper label="Arrowhead" value={head} min={ARROW_HEAD.min} max={ARROW_HEAD.max} onStep={(delta) => onAction({ kind: "line", patch: { head: Math.min(ARROW_HEAD.max, Math.max(ARROW_HEAD.min, head + delta * 2)) } })} />
            <ColorMenu label="Line colour" line value={line.color ?? null} onPick={(picked) => onAction({ kind: "line", patch: { color: picked } })} />
            {line.label ? (
              <Stepper
                label="Label width"
                value={wrap}
                unit="px"
                min={LABEL_WRAP_LIMITS.min}
                max={LABEL_WRAP_LIMITS.max}
                onStep={(delta) => onAction({ kind: "line", patch: { wrap: Math.min(LABEL_WRAP_LIMITS.max, Math.max(LABEL_WRAP_LIMITS.min, wrap + delta * 20)) } })}
              />
            ) : null}
            <select
              className="dg-select"
              aria-label="Line shape"
              value={line.curve}
              onChange={(event) => onAction({ kind: "line", patch: { curve: event.target.value as Curve } })}
            >
              <option value="straight">Straight</option>
              <option value="curved">Curved</option>
              <option value="elbow">Elbow</option>
            </select>
            <select
              className="dg-select"
              aria-label="Line style"
              value={line.line}
              onChange={(event) => onAction({ kind: "line", patch: { line: event.target.value as LineStyle } })}
            >
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
            </select>
            <select
              className="dg-select"
              aria-label="Arrowheads"
              value={arrowValue(line.arrow)}
              onChange={(event) => onAction({ kind: "line", patch: { arrow: ARROWS[event.target.value as keyof typeof ARROWS] } })}
            >
              <option value="end">Arrow at end</option>
              <option value="start">Arrow at start</option>
              <option value="both">Arrows both ends</option>
              <option value="none">No arrows</option>
            </select>
            <select
              className="dg-select"
              aria-label="Line ends"
              title="Auto: each end uses the side facing the other block. Fixed: each end stays on its point."
              value={line.from.port || line.to.port ? "fixed" : "auto"}
              onChange={(event) => onAction({ kind: "ends", fixed: event.target.value === "fixed" })}
            >
              <option value="auto">Auto sides</option>
              <option value="fixed">Fixed sides</option>
            </select>
            {line.bend || line.via?.length ? (
              <ToolButton label="Straighten" hint="Remove bends and points" text tip={false} onClick={() => onAction({ kind: "line", patch: { bend: 0, via: null } })}>
                Straighten
              </ToolButton>
            ) : null}
            {lines.length === 1 ? (
              <Button label={line.label ? "Edit the label" : "Add a label"} onClick={() => onAction({ kind: "label" })}>
                <PenLine size={15} aria-hidden />
              </Button>
            ) : null}
          </span>
        </>
      ) : null}
      {boxes.length >= 2 ? (
        <>
          <ToolDivider />
          <span className="dg-group" role="group" aria-label="Align">
            <Button label="Align left" onClick={() => onAction({ kind: "align", mode: "left" })}>
              <AlignStartVertical size={15} aria-hidden />
            </Button>
            <Button label="Align centres" onClick={() => onAction({ kind: "align", mode: "center" })}>
              <AlignCenterVertical size={15} aria-hidden />
            </Button>
            <Button label="Align right" onClick={() => onAction({ kind: "align", mode: "right" })}>
              <AlignEndVertical size={15} aria-hidden />
            </Button>
            <Button label="Align top" onClick={() => onAction({ kind: "align", mode: "top" })}>
              <AlignStartHorizontal size={15} aria-hidden />
            </Button>
            <Button label="Align middles" onClick={() => onAction({ kind: "align", mode: "middle" })}>
              <AlignCenterHorizontal size={15} aria-hidden />
            </Button>
            <Button label="Align bottom" onClick={() => onAction({ kind: "align", mode: "bottom" })}>
              <AlignEndHorizontal size={15} aria-hidden />
            </Button>
            <Button label="Same width" onClick={() => onAction({ kind: "sameSize", axis: "width" })}>
              <StretchHorizontal size={15} aria-hidden />
            </Button>
            <Button label="Same height" onClick={() => onAction({ kind: "sameSize", axis: "height" })}>
              <StretchVertical size={15} aria-hidden />
            </Button>
            {boxes.length >= 3 ? (
              <>
                <Button label="Space evenly across" onClick={() => onAction({ kind: "distribute", axis: "horizontal" })}>
                  <AlignHorizontalDistributeCenter size={15} aria-hidden />
                </Button>
                <Button label="Space evenly down" onClick={() => onAction({ kind: "distribute", axis: "vertical" })}>
                  <AlignVerticalDistributeCenter size={15} aria-hidden />
                </Button>
              </>
            ) : null}
          </span>
        </>
      ) : null}
      {single && singleBox ? (
        <>
          <ToolDivider />
          <BoxFields id={single} box={singleBox} onAction={onAction} />
        </>
      ) : null}
    </div>
  );
}
