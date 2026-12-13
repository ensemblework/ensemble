"use client";

import { Handle, NodeResizer, Position, type Node, type NodeProps } from "@xyflow/react";
import { FLAG_PAINT, LABEL_SIZE, PALETTE, blockLook, flagBox, flagText, labelMetrics, labelPadding, outlineSize, shapeGeometry, showsLabel, textFrame, textStyle, type Align, type NodeRole, type PortName, type ShapeId, type TextStyle, type VAlign } from "@ensemble/block-diagrams";
import { Lock } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { useDiagramTheme } from "./glyph";

export { ShapeGlyph } from "./glyph";

const PORTS: PortName[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];

type Sizing = {
  /** The smallest the box may be resized to, so its text still fits. The canvas commits the new box when resizing ends. */
  min: { w: number; h: number };
};

export type ShapeNodeData = Sizing & {
  label: string;
  shape: ShapeId;
  color: string | null;
  font?: TextStyle;
  align?: Align;
  valign?: VAlign;
  /** Accent or outside the system. */
  role?: NodeRole;
  /** A pain point, drawn as a red tag on the corner. */
  flag?: string;
  locked: boolean;
  /** Locked itself or inside a locked group: it cannot be dragged or resized. */
  held?: boolean;
  readOnly?: boolean;
  width: number;
  height: number;
  onRename: (label: string) => void;
  problem?: boolean;
};

export type TextNodeData = Sizing & {
  text: string;
  font?: TextStyle;
  align?: Align;
  locked: boolean;
  held?: boolean;
  readOnly?: boolean;
  width: number;
  height: number;
  onRename: (label: string) => void;
  problem?: boolean;
};

export type GroupNodeData = {
  label: string;
  width: number;
  height: number;
  /** Stacking order without React Flow's lift for a selected node. */
  z: number;
  /** The group, or a group around it, is locked. */
  locked: boolean;
  /** The title tab and the border drag the whole group. */
  movable: boolean;
  /** A locked block inside keeps the group where it is. */
  holdsLocked: boolean;
  readOnly?: boolean;
  problem?: boolean;
  /** The title is being typed (a new group, or a double-click on it). */
  editing?: boolean;
  onRename?: (label: string) => void;
  onEditEnd?: () => void;
};

function side(port: PortName): Position {
  if (port === "e") return Position.Right;
  if (port === "w") return Position.Left;
  if (port === "s" || port === "se" || port === "sw") return Position.Bottom;
  return Position.Top;
}

/** Size, weight, slant and underline of a label, as inline style. */
export function fontCss(font: TextStyle | undefined, base: number, weight: number, lineRatio?: number): CSSProperties {
  const style = textStyle(font);
  const metrics = labelMetrics(font, base);
  return {
    fontSize: metrics.size,
    lineHeight: `${lineRatio ? Math.round(metrics.size * lineRatio * 10) / 10 : metrics.line}px`,
    fontWeight: style.bold ? 700 : weight,
    fontStyle: style.italic ? "italic" : undefined,
    textDecoration: style.underline ? "underline" : undefined,
  };
}

function Resizer({ data, selected, keepAspectRatio }: { data: Sizing & { locked: boolean; held?: boolean; readOnly?: boolean }; selected: boolean; keepAspectRatio?: boolean }) {
  return (
    <NodeResizer
      isVisible={selected && !data.readOnly && !data.locked && !data.held}
      minWidth={data.min.w}
      minHeight={data.min.h}
      keepAspectRatio={keepAspectRatio}
      lineClassName="diagram-resize-line"
      handleClassName="diagram-resize-handle"
    />
  );
}

export function ShapeNode({ data, selected, width, height }: NodeProps<Node<ShapeNodeData>>) {
  const theme = useDiagramTheme();
  // Live size while the resizer is dragged; the model's size otherwise.
  const w = width || data.width;
  const h = height || data.height;
  const drawn = outlineSize(data.shape, w, h);
  const geometry = shapeGeometry(data.shape, drawn.w, drawn.h);
  const paint = blockLook(data, theme);
  const metrics = labelMetrics(data.font);
  const lines = Math.max(1, Math.floor(textFrame(data.shape, w, h).h / metrics.line));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.label);
  useEffect(() => setDraft(data.label), [data.label]);
  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== data.label) data.onRename(next);
    else setDraft(data.label);
  };
  return (
    <div
      className={["diagram-shape", selected ? "is-selected" : "", data.problem ? "is-problem" : "", data.held ? "is-held" : ""].filter(Boolean).join(" ")}
      style={{ width: w, height: h }}
      title={showsLabel(data.shape) ? undefined : data.label}
    >
      <Resizer data={data} selected={selected} keepAspectRatio={data.shape === "circle" || !showsLabel(data.shape)} />
      <svg width={w} height={h} className="block overflow-visible" aria-hidden>
        <path
          d={geometry.outline}
          fill={geometry.filled ? paint.fill : "none"}
          stroke={selected ? "var(--accent)" : paint.stroke}
          strokeWidth={selected || data.role === "focal" ? 1.75 : 1.35}
          strokeDasharray={paint.dash}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {geometry.details ? <path d={geometry.details} fill="none" stroke={paint.stroke} strokeWidth={1.15} strokeLinecap="round" /> : null}
        {geometry.solid ? <path d={geometry.solid} fill={selected ? "var(--accent)" : paint.stroke} /> : null}
      </svg>
      {showsLabel(data.shape) ? (
        <div
          className="absolute inset-0 flex overflow-hidden"
          style={{
            padding: labelPadding(data.shape, w, h),
            color: paint.text,
            ...fontCss(data.font, LABEL_SIZE.block, 500),
            // The label's place in the block: across (align) and down (valign), as in exports.
            justifyContent: data.align === "left" ? "flex-start" : data.align === "right" ? "flex-end" : "center",
            alignItems: data.valign === "top" ? "flex-start" : data.valign === "bottom" ? "flex-end" : "center",
            textAlign: data.align ?? "center",
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            if (!data.readOnly) setEditing(true);
          }}
        >
          {editing ? (
            <input
              autoFocus
              className="nodrag nopan w-full bg-transparent text-center outline-none"
              style={{ font: "inherit", textDecoration: "inherit" }}
              value={draft}
              aria-label="Block label"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commit();
                }
                if (event.key === "Escape") {
                  setDraft(data.label);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <span className="diagram-label max-h-full w-full break-words" style={{ WebkitLineClamp: lines }}>
              {data.label}
            </span>
          )}
        </div>
      ) : null}
      {data.locked ? <span className="diagram-lock">Locked</span> : null}
      {data.flag ? <DiagramFlag flag={data.flag} w={w} h={h} theme={theme} /> : null}
      {PORTS.map((port) => {
        const point = geometry.ports[port];
        return (
          <Handle
            key={port}
            id={port}
            type="source"
            position={side(port)}
            className="diagram-port"
            aria-label={`${port} connection`}
            style={{ left: point.x, top: point.y, right: "auto", bottom: "auto", width: 7, height: 7, transform: "translate(-50%, -50%)" }}
          />
        );
      })}
    </div>
  );
}

/** A pain point's red tag on the block's top right corner, where exports draw it. */
function DiagramFlag({ flag, w, h, theme }: { flag: string; w: number; h: number; theme: "light" | "dark" }) {
  const tag = flagBox({ x: 0, y: 0, w, h }, flag);
  const paint = FLAG_PAINT[theme];
  return (
    <span
      className="pointer-events-none absolute flex items-center gap-[5px] whitespace-nowrap font-semibold"
      style={{ left: tag.x, top: tag.y, width: tag.w, height: tag.h, borderRadius: tag.h / 2, background: paint.fill, border: `1px solid ${paint.stroke}`, color: paint.text, fontSize: 10.5, paddingLeft: 4 }}
      title={flag}
    >
      <span aria-hidden className="flex items-center justify-center rounded-full" style={{ width: 10, height: 10, background: paint.text, color: paint.fill, fontSize: 8.5, fontWeight: 800 }}>
        !
      </span>
      {flagText(flag)}
    </span>
  );
}

export type FooterNodeData = { text: string; width: number; height: number };

/** The diagram's footer bar. It is written in the text, so it is not selected or moved on the canvas. */
export function FooterNode({ data }: NodeProps<Node<FooterNodeData>>) {
  const theme = useDiagramTheme();
  const slate = PALETTE[theme].slate;
  return (
    <div
      className="pointer-events-none flex items-center justify-center truncate px-3 font-semibold"
      style={{ width: data.width, height: data.height, borderRadius: 6, background: slate.fill, border: `1px solid ${slate.stroke}`, color: slate.text, fontSize: 12 }}
    >
      {data.text}
    </div>
  );
}

export function TextNode({ data, selected, width, height }: NodeProps<Node<TextNodeData>>) {
  const w = width || data.width;
  const h = height || data.height;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.text);
  useEffect(() => setDraft(data.text), [data.text]);
  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== data.text) data.onRename(next);
    else setDraft(data.text);
  };
  // Text boxes keep the looser 1.6 leading they always had (20 px at 12.5).
  const font = { ...fontCss(data.font, LABEL_SIZE.text, 500, 1.6), textAlign: data.align ?? "left" };
  return (
    <div
      className={["diagram-text", selected ? "is-selected" : "", data.problem ? "is-problem" : "", data.held ? "is-held" : ""].filter(Boolean).join(" ")}
      style={{ width: w, height: h }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (!data.readOnly) setEditing(true);
      }}
    >
      <Resizer data={data} selected={selected} />
      {editing ? (
        <textarea
          autoFocus
          className="nodrag nopan h-full w-full resize-none bg-transparent text-ink outline-none"
          style={font}
          value={draft}
          aria-label="Text box"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
        />
      ) : (
        <p className="whitespace-pre-wrap break-words text-ink" style={font}>
          {data.text}
        </p>
      )}
      {data.locked ? <span className="diagram-lock">Locked</span> : null}
    </div>
  );
}

export function GroupNode({ data, selected }: NodeProps<Node<GroupNodeData>>) {
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState(data.label);
  useEffect(() => setDraft(data.label), [data.label]);
  const editing = typing || Boolean(data.editing);
  const finish = (keep: boolean) => {
    const next = draft.trim();
    if (keep && next && next !== data.label) data.onRename?.(next);
    else setDraft(data.label);
    setTyping(false);
    data.onEditEnd?.();
  };
  const handle = data.movable && !editing ? " diagram-group-handle" : "";
  const title = data.readOnly
    ? undefined
    : data.movable
      ? "Drag the title or the border to move the group"
      : data.locked
        ? "Locked group: its blocks stay where they are"
        : data.holdsLocked
          ? "Holds a locked block, so the group stays where it is"
          : undefined;
  return (
    <div className={["diagram-group", selected ? "is-selected" : "", data.problem ? "is-problem" : "", data.movable ? "is-movable" : "", data.readOnly ? "is-static" : ""].filter(Boolean).join(" ")}>
      {data.movable ? (
        <>
          <span className={`diagram-group-edge is-top${handle}`} aria-hidden />
          <span className={`diagram-group-edge is-right${handle}`} aria-hidden />
          <span className={`diagram-group-edge is-bottom${handle}`} aria-hidden />
          <span className={`diagram-group-edge is-left${handle}`} aria-hidden />
        </>
      ) : null}
      <span
        className={`diagram-group-label${handle}${editing ? " is-editing" : ""}`}
        title={editing ? undefined : title}
        onDoubleClick={(event) => {
          if (data.readOnly || data.locked) return;
          event.stopPropagation();
          setTyping(true);
        }}
      >
        {data.locked ? <Lock size={10} strokeWidth={2.4} aria-label="Locked" className="shrink-0" /> : null}
        {editing ? (
          <input
            autoFocus
            className="nodrag nopan diagram-group-input"
            value={draft}
            size={Math.max(4, draft.length + 1)}
            aria-label="Group name"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => finish(true)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") finish(true);
              if (event.key === "Escape") finish(false);
            }}
          />
        ) : (
          <span className="diagram-group-title">{data.label}</span>
        )}
      </span>
    </div>
  );
}
