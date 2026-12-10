"use client";

import { useRef, useState, type ReactNode } from "react";

type Point = [x: number, y: number, pressure: number];
type Tool = "pen" | "highlighter";
type Stroke = { tool: Tool; points: Point[] };

const W = 600;
const H = 320;

// A smoothed path through the points: each segment curves through the midpoint of the next.
function strokePath(points: Point[]) {
  if (points.length < 2) {
    const [x, y] = points[0] ?? [0, 0];
    return `M${x.toFixed(1)} ${y.toFixed(1)}h0.1`;
  }
  let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    d += ` Q${x0.toFixed(1)} ${y0.toFixed(1)} ${((x0 + x1) / 2).toFixed(1)} ${((y0 + y1) / 2).toFixed(1)}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
}

// Pens report pressure; a mouse reports a flat 0.5 and a finger often 0 or 1.
function strokeWidth(s: Stroke) {
  if (s.tool === "highlighter") return 16;
  const real = s.points.map((p) => p[2]).filter((p) => p > 0 && p < 1 && p !== 0.5);
  if (!real.length) return 2.8;
  const avg = real.reduce((a, b) => a + b, 0) / real.length;
  return 1.4 + avg * 3.4;
}

/** A sheet of paper the visitor can write on, laid over the page content it is given. */
export function InkPad({ children }: { children: ReactNode }) {
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [tool, setTool] = useState<Tool>("pen");
  const [live, setLive] = useState<Stroke | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  function point(clientX: number, clientY: number, pressure: number): Point {
    const box = svg.current!.getBoundingClientRect();
    return [((clientX - box.left) / box.width) * W, ((clientY - box.top) / box.height) * H, pressure];
  }

  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setLive({ tool, points: [point(e.clientX, e.clientY, e.pressure)] });
  }

  function move(e: React.PointerEvent<SVGSVGElement>) {
    if (!live) return;
    const native = e.nativeEvent;
    const batch = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const added = (batch.length ? batch : [native]).map((c) => point(c.clientX, c.clientY, c.pressure));
    setLive({ tool: live.tool, points: [...live.points, ...added] });
  }

  function up() {
    if (live) setStrokes((all) => [...all, live].slice(-60));
    setLive(null);
  }

  const drawn = live ? [...strokes, live] : strokes;

  return (
    <div className="inkpad">
      <div className="inkpad-tools" role="toolbar" aria-label="Ink tools">
        <button type="button" aria-pressed={tool === "pen"} onClick={() => setTool("pen")}>
          <span className="swatch swatch-pen" aria-hidden="true" />
          Pen
        </button>
        <button type="button" aria-pressed={tool === "highlighter"} onClick={() => setTool("highlighter")}>
          <span className="swatch swatch-hl" aria-hidden="true" />
          Highlighter
        </button>
        <button type="button" className="inkpad-clear" onClick={() => setStrokes([])} disabled={!strokes.length}>
          Clear
        </button>
      </div>
      <div className="inkpad-page">
        <div className="inkpad-content">{children}</div>
        <svg
          ref={svg}
          className="inkpad-surface"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          aria-label="Draw here with a mouse, finger or pen"
          role="img"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        >
          {drawn.map((s, i) => (
            <path key={i} d={strokePath(s.points)} className={s.tool === "highlighter" ? "ink-hl" : "ink-pen"} strokeWidth={strokeWidth(s)} />
          ))}
        </svg>
        <span className="inkpad-hint" style={{ visibility: strokes.length || live ? "hidden" : "visible" }}>
          Your turn: draw anywhere on the page
        </span>
      </div>
    </div>
  );
}
