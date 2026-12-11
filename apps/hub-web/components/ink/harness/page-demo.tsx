"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type AnchorFrame, blockAnchorFor, classifyStroke } from "@ensemble/drawing";
import { type InkAnchor, type InkStrokeShape, InkLayer, useInk, useLostInk } from "../index";
import { SEED_COLUMN, seedHandwriting, seededHeight } from "./seed";
import { useFrameElements } from "./state";
import { textAnchor, textFrame, wordBoxes } from "./text-anchors";

type Block = { id: string; tag: "h2" | "p" | "tasks" | "link" | "editable" | "space"; text: string; height?: number };

const START: Block[] = [
  { id: "b1", tag: "h2", text: "Quarterly planning" },
  { id: "b2", tag: "p", text: "Revenue grew in every region except the north, where two accounts paused renewals until the new pricing lands." },
  { id: "b3", tag: "p", text: "Hiring stays flat. The support team covers weekends from March, so response times should hold through the launch." },
  { id: "b4", tag: "tasks", text: "Ship the pricing page|Call both paused accounts|Draft the launch email" },
  { id: "b5", tag: "p", text: "Open question: does the onboarding checklist move into the product, or stay a document we send?" },
  { id: "b6", tag: "link", text: "Dates are in the launch notes." },
  { id: "b7", tag: "editable", text: "Ask @Mira about the venue." },
];

function BlockView({ block }: { block: Block }) {
  if (block.tag === "h2") return <h2 data-block-id={block.id}>{block.text}</h2>;
  if (block.tag === "space") return <div data-block-id={block.id} className="ink-harness-space" style={{ height: block.height }} />;
  if (block.tag === "tasks")
    return (
      <ul data-block-id={block.id} className="ink-harness-tasks">
        {block.text.split("|").map((item) => (
          <li key={item}>
            <label>
              <input type="checkbox" />
              {item}
            </label>
          </li>
        ))}
      </ul>
    );
  if (block.tag === "editable")
    // Editable text with a mention, the way the page editor renders one (ProseMirror handles mention clicks).
    return (
      <p data-block-id={block.id} contentEditable suppressContentEditableWarning className="ink-harness-editable">
        Ask{" "}
        <a className="mention" href="#mira" data-mention="Mira" onClick={(event) => event.preventDefault()}>
          @Mira
        </a>{" "}
        about the venue.
      </p>
    );
  if (block.tag === "link")
    return (
      <p data-block-id={block.id}>
        Dates are in <a href="#launch-notes">the launch notes</a>.
      </p>
    );
  return <p data-block-id={block.id}>{block.text}</p>;
}

/**
 * The page host, as W3 will build it in the editor: marks on words get `text` anchors through
 * `classifyStroke`, other ink gets a `block` anchor in column-width units, and ink whose block is gone is
 * listed with Show and Delete.
 */
type BudgetWindow = Window & { __inkMountStart?: number; __inkMounted?: number };

export function PageDemo({ seed = 0 }: { seed?: number }) {
  const [elements, onChange] = useFrameElements("page", () => (seed ? seedHandwriting(seed, SEED_COLUMN, "space") : []));
  // e2e/ink-budget.mjs reads how long the first paint of a seeded page takes (after the seeding above).
  const [mountStart] = useState(() => ((window as BudgetWindow).__inkMountStart = performance.now()));
  useEffect(() => {
    // Two frames: the second runs after the first frame with the strokes was painted.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        (window as BudgetWindow).__inkMounted = performance.now() - mountStart;
      }),
    );
  }, [mountStart]);
  const [blocks, setBlocks] = useState(() => (seed ? [...START, { id: "space", tag: "space" as const, text: "", height: seededHeight(seed) }] : START));
  const [narrow, setNarrow] = useState(false);
  const column = useRef<HTMLDivElement>(null);
  const { relayout, releaseLost, deleteElements } = useInk();
  const lost = useLostInk("page");

  useEffect(() => {
    const node = column.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => relayout("page"));
    observer.observe(node);
    return () => observer.disconnect();
  }, [relayout]);

  // frameFor runs once per stroke on every layout: read the blocks once per pass, not once per stroke.
  const boxCache = useRef<Array<{ id: string; x: number; y: number; w: number; h: number }> | null>(null);
  const blockBoxes = useCallback(() => {
    const root = column.current;
    if (!root) return [];
    if (!boxCache.current) {
      boxCache.current = Array.from(root.querySelectorAll<HTMLElement>("[data-block-id]")).map((node) => ({
        id: node.dataset.blockId!,
        x: node.offsetLeft,
        y: node.offsetTop,
        w: node.offsetWidth,
        h: node.offsetHeight,
      }));
      queueMicrotask(() => {
        boxCache.current = null;
      });
    }
    return boxCache.current;
  }, []);

  // Marks on words are text anchors; other ink hangs on the block it overlaps most (blockAnchorFor).
  const anchorFor = useCallback(
    (stroke: InkStrokeShape): InkAnchor | null => {
      const root = column.current;
      if (!root) return null;
      const words = wordBoxes(root);
      const verdict = classifyStroke(stroke, words);
      if (verdict.kind === "mark") {
        const text = textAnchor(root, words, verdict);
        if (text) return text;
      }
      const { bounds } = stroke;
      const id = blockAnchorFor({ x: bounds.minX, y: bounds.minY, w: bounds.maxX - bounds.minX, h: bounds.maxY - bounds.minY }, blockBoxes());
      return id ? { kind: "block", id } : null;
    },
    [blockBoxes],
  );

  // A block is at its top-left, with the column's width now (block ink scales with the column).
  const frameFor = useCallback(
    (anchor: InkAnchor): AnchorFrame | AnchorFrame[] | null => {
      const root = column.current;
      if (!root) return null;
      if (anchor.kind === "text") return textFrame(root, anchor);
      if (anchor.kind !== "block") return null;
      const box = blockBoxes().find((item) => item.id === anchor.id);
      return box ? { x: box.x, y: box.y, w: root.clientWidth } : null;
    },
    [blockBoxes],
  );

  return (
    <section className="ink-harness-card" aria-label="Page">
      <div className="ink-harness-card-bar">
        <span>Page</span>
        {lost.length ? (
          <span className="ink-harness-lost" role="status">
            {lost.length === 1 ? "1 mark lost its place" : `${lost.length} marks lost their place`}
            <button type="button" onClick={() => releaseLost("page")}>
              Show
            </button>
            <button type="button" onClick={() => deleteElements("page", lost.map((element) => element.id))}>
              Delete
            </button>
          </span>
        ) : null}
        <button type="button" onClick={() => setBlocks((list) => [{ id: `n${list.length}`, tag: "p", text: "A paragraph added above the ink. Anchored ink moves down with its block." }, ...list])}>
          Add a paragraph above
        </button>
        <button type="button" onClick={() => setBlocks((list) => list.filter((block) => block.id !== "b3"))}>
          Delete the third block
        </button>
        <button type="button" aria-pressed={narrow} onClick={() => setNarrow((on) => !on)}>
          Narrow column
        </button>
      </div>
      <div className="ink-harness-column" data-narrow={narrow ? "" : undefined} ref={column}>
        {blocks.map((block) => (
          <BlockView key={block.id} block={block} />
        ))}
        <InkLayer.Frame id="page" elements={elements} onChange={onChange} anchorFor={anchorFor} frameFor={frameFor} layoutKey={blocks} />
      </div>
    </section>
  );
}
