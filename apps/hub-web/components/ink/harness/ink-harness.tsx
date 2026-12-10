"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AnchorFrame, nodeAnchorFor } from "@ensemble/drawing";
import { type InkAnchor, type InkElement, type InkMode, type InkStrokeShape, InkLayer, defaultInkTap, useInk } from "../index";
import { inkPathCache } from "../frame";
import { PageDemo } from "./page-demo";
import { type Log, frames, log, useFrameElements } from "./state";
import "./harness.css";

/**
 * Development harness for the ink layer (`/dev/ink`, not built into production). It hosts the three frame
 * kinds W3 to W5 build on: a page column with text and block anchors, a pan-and-zoom diagram viewport with
 * node anchors, and fixed-size document pages. `e2e/draw-pen.mjs` drives it with synthesised pen input.
 *
 * Query: `view=all|page|diagram|document`, `theme=light|dark`, `strokes=N` (seed N handwritten strokes in a
 * writing space on the page, for `e2e/ink-budget.mjs`).
 */

type HarnessWindow = Window & { __ink?: { elements: (frame: string) => InkElement[]; log: Log[]; paths: typeof inkPathCache } };

type FlowNode = { id: string; label: string; x: number; y: number; w: number; h: number };

function DiagramDemo() {
  const [elements, onChange] = useFrameElements("diagram");
  const [nodes, setNodes] = useState<FlowNode[]>([
    { id: "n1", label: "Signup", x: 40, y: 60, w: 160, h: 72 },
    { id: "n2", label: "Checkout", x: 300, y: 60, w: 160, h: 72 },
    { id: "n3", label: "Receipt", x: 300, y: 220, w: 160, h: 72 },
  ]);
  const [view, setView] = useState({ x: 24, y: 16, zoom: 1 });
  const drag = useRef<{ id: string; dx: number; dy: number; pointer: number } | null>(null);

  // Ink whose box sits inside a block hangs on that block (nodeAnchorFor); ink elsewhere is free, in flow coordinates.
  const anchorFor = useCallback(
    ({ bounds }: InkStrokeShape): InkAnchor | null => {
      const node = nodeAnchorFor({ x: bounds.minX, y: bounds.minY, w: bounds.maxX - bounds.minX, h: bounds.maxY - bounds.minY }, nodes);
      return node ? { kind: "node", id: node.id, w: node.w, h: node.h } : null;
    },
    [nodes],
  );
  const frameFor = useCallback(
    (anchor: InkAnchor): AnchorFrame | null => {
      const node = anchor.kind === "node" ? nodes.find((n) => n.id === anchor.id) : undefined;
      return node ? { x: node.x, y: node.y, w: node.w, h: node.h } : null;
    },
    [nodes],
  );
  const layoutKey = useMemo(() => ({ nodes, view }), [nodes, view]);

  return (
    <section className="ink-harness-card" aria-label="Diagram">
      <div className="ink-harness-card-bar">
        <span>Diagram</span>
        <button type="button" onClick={() => setView((v) => ({ ...v, zoom: Math.min(2.5, v.zoom * 1.25) }))}>
          Zoom in
        </button>
        <button type="button" onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.4, v.zoom / 1.25) }))}>
          Zoom out
        </button>
        <button type="button" onClick={() => setNodes((list) => list.map((n) => (n.id === "n2" ? { ...n, w: n.w === 160 ? 240 : 160 } : n)))}>
          Resize Checkout
        </button>
      </div>
      <div className="ink-harness-viewport" data-testid="diagram-viewport">
        <div className="ink-harness-flow" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {nodes.map((node) => (
            <div
              key={node.id}
              className="ink-harness-node"
              data-node-id={node.id}
              style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
              onPointerDown={(event) => {
                drag.current = { id: node.id, dx: event.clientX / view.zoom - node.x, dy: event.clientY / view.zoom - node.y, pointer: event.pointerId };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const current = drag.current;
                if (!current || current.pointer !== event.pointerId) return;
                setNodes((list) => list.map((n) => (n.id === current.id ? { ...n, x: event.clientX / view.zoom - current.dx, y: event.clientY / view.zoom - current.dy } : n)));
              }}
              onPointerUp={() => {
                drag.current = null;
              }}
            >
              {node.label}
            </div>
          ))}
          <InkLayer.Frame id="diagram" elements={elements} onChange={onChange} anchorFor={anchorFor} frameFor={frameFor} layoutKey={layoutKey} />
        </div>
      </div>
    </section>
  );
}

const DOC_LINES = [
  "Statement of work",
  "1. Scope. The vendor designs and builds the onboarding flow described in Appendix A.",
  "2. Schedule. Work starts on the effective date and follows the milestones in Appendix B.",
  "3. Fees. Fees are billed monthly in arrears against accepted milestones.",
  "4. Acceptance. The client reviews each milestone within ten business days.",
  "5. Changes. Either party may request a change in writing; both must sign it.",
];

function DocumentPage({ frame, number }: { frame: string; number: number }) {
  const [elements, onChange] = useFrameElements(frame);
  return (
    <div className="ink-harness-paper" data-page={number}>
      <svg viewBox="0 0 612 792" className="ink-harness-paper-text" aria-hidden="true">
        {DOC_LINES.map((line, i) => (
          <text key={line} x={64} y={96 + i * 34} fontSize={i === 0 ? 22 : 13} fontWeight={i === 0 ? 600 : 400}>
            {line}
          </text>
        ))}
        <text x={306} y={756} fontSize={11} textAnchor="middle">
          Page {number}
        </text>
      </svg>
      <InkLayer.Frame id={frame} elements={elements} onChange={onChange} size={{ width: 612, height: 792 }} scheme="light" />
    </div>
  );
}

function DocumentDemo() {
  return (
    <section className="ink-harness-card" aria-label="Document">
      <div className="ink-harness-card-bar">
        <span>Document</span>
      </div>
      <div className="ink-harness-pages">
        <DocumentPage frame="doc-1" number={1} />
        <DocumentPage frame="doc-2" number={2} />
      </div>
    </section>
  );
}

function HostDrawControl() {
  const { mode, setMode } = useInk();
  return (
    <button type="button" className="ink-harness-draw" aria-pressed={mode === "draw"} onClick={() => setMode(mode === "draw" ? "pen" : "draw")}>
      Draw
    </button>
  );
}

export default function InkHarness() {
  const [mode, setMode] = useState<InkMode>("pen");
  const [opened, setOpened] = useState("");
  // A page routes a pen tap on a mention to its own handler (in the editor, the mention's peek).
  const tap = useCallback((target: HTMLElement) => {
    const mention = target.closest<HTMLElement>(".mention");
    if (mention) setOpened(`Opened ${mention.textContent ?? ""}`);
    else defaultInkTap(target);
  }, []);
  const params = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
  const view = params.get("view") ?? "all";
  const seed = Math.min(20_000, Math.max(0, Number(params.get("strokes")) || 0));
  const theme = params.get("theme");

  useLayoutEffect(() => {
    (window as HarnessWindow).__ink = { elements: (frame) => frames.get(frame) ?? [], log, paths: inkPathCache };
    if (theme !== "light" && theme !== "dark") return;
    const root = document.documentElement;
    const apply = () => {
      if (root.dataset.theme !== theme) root.dataset.theme = theme;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [theme]);

  return (
    <main className="ink-harness" data-theme-canvas>
      <InkLayer.Root mode={mode} onModeChange={setMode}>
        <InkLayer.ToolRow />
        <header className="ink-harness-head">
          <h1>Ink layer</h1>
          <span className="ink-harness-opened" role="status">
            {opened}
          </span>
          <HostDrawControl />
        </header>
        <InkLayer.Surface className="ink-harness-surface" onTap={tap}>
          {view === "all" || view === "page" ? <PageDemo seed={seed} /> : null}
          {view === "all" || view === "diagram" ? <DiagramDemo /> : null}
          {view === "all" || view === "document" ? <DocumentDemo /> : null}
        </InkLayer.Surface>
      </InkLayer.Root>
    </main>
  );
}
