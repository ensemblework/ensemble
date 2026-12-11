import type { AnchorFrame, StrokeClass, TextAnchor, WordBox } from "@ensemble/drawing";

/**
 * A sketch of the page host's text anchors (build doc D1), enough to exercise the ink layer's API in the
 * harness. W3 builds the real one in the editor. Coordinates are the column's: client pixels minus the
 * column's top-left, where the page frame's SVG sits.
 */

export type Word = WordBox & { block: string; start: number; end: number };

function textNodes(block: Element): Array<{ node: Text; start: number }> {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes: Array<{ node: Text; start: number }> = [];
  let at = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push({ node, start: at });
    at += node.data.length;
  }
  return nodes;
}

function rangeFor(block: Element, start: number, end: number): Range | null {
  const nodes = textNodes(block);
  const range = document.createRange();
  const from = nodes.find((item) => start >= item.start && start <= item.start + item.node.data.length);
  const to = nodes.find((item) => end >= item.start && end <= item.start + item.node.data.length);
  if (!from || !to) return null;
  range.setStart(from.node, start - from.start);
  range.setEnd(to.node, end - to.start);
  return range;
}

/** Line boxes of a text range in column coordinates, one per visual line. */
function lineBoxes(range: Range, origin: DOMRect): Array<{ x: number; y: number; w: number; h: number }> {
  const lines = new Map<number, { minX: number; minY: number; maxX: number; maxY: number }>();
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const key = Math.round(rect.top + rect.height / 2);
    const found = [...lines.keys()].find((top) => Math.abs(top - key) < rect.height / 2);
    const line = lines.get(found ?? key) ?? { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    line.minX = Math.min(line.minX, rect.left);
    line.minY = Math.min(line.minY, rect.top);
    line.maxX = Math.max(line.maxX, rect.right);
    line.maxY = Math.max(line.maxY, rect.bottom);
    lines.set(found ?? key, line);
  }
  return [...lines.values()]
    .sort((a, b) => a.minY - b.minY)
    .map((b) => ({ x: b.minX - origin.left, y: b.minY - origin.top, w: b.maxX - b.minX, h: b.maxY - b.minY }));
}

export function wordBoxes(column: HTMLElement): Word[] {
  const origin = column.getBoundingClientRect();
  const words: Word[] = [];
  const lineIds = new Map<number, number>();
  for (const block of Array.from(column.querySelectorAll<HTMLElement>("[data-block-id]"))) {
    const text = block.textContent ?? "";
    for (const match of text.matchAll(/\S+/g)) {
      const range = rangeFor(block, match.index, match.index + match[0].length);
      const box = range ? lineBoxes(range, origin)[0] : undefined;
      if (!box) continue;
      const key = Math.round(box.y + box.h / 2);
      let line = [...lineIds.entries()].find(([centre]) => Math.abs(centre - key) < box.h / 2)?.[1];
      if (line === undefined) {
        line = lineIds.size;
        lineIds.set(key, line);
      }
      words.push({ ...box, line, block: block.dataset.blockId!, start: match.index, end: match.index + match[0].length });
    }
  }
  return words;
}

/** A `text` anchor for the words a mark covers, in one block (the block of its first word). */
export function textAnchor(column: HTMLElement, words: Word[], verdict: Extract<StrokeClass, { kind: "mark" }>): TextAnchor | null {
  const first = words[verdict.words[0]!];
  if (!first) return null;
  const marked = verdict.words.map((i) => words[i]!).filter((word) => word.block === first.block);
  const block = column.querySelector(`[data-block-id="${first.block}"]`);
  const text = block?.textContent ?? "";
  const start = Math.min(...marked.map((word) => word.start));
  const end = Math.max(...marked.map((word) => word.end));
  const minX = Math.min(...marked.map((word) => word.x));
  const minY = Math.min(...marked.map((word) => word.y));
  const maxX = Math.max(...marked.map((word) => word.x + word.w));
  const maxY = Math.max(...marked.map((word) => word.y + word.h));
  return {
    kind: "text",
    block: first.block,
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - 32), start),
    suffix: text.slice(end, end + 32),
    start,
    end,
    lines: new Set(marked.map((word) => word.line)).size,
    w: maxX - minX,
    h: maxY - minY,
  };
}

/** Where the quote is in a block's text: at its offsets, else after its prefix, else anywhere. */
function findQuote(text: string, anchor: TextAnchor): number {
  if (text.slice(anchor.start, anchor.start + anchor.quote.length) === anchor.quote) return anchor.start;
  const withPrefix = anchor.prefix ? text.indexOf(anchor.prefix + anchor.quote) : -1;
  if (withPrefix >= 0) return withPrefix + anchor.prefix!.length;
  return text.indexOf(anchor.quote);
}

/**
 * The box the marked words are in now: their union box when they span as many lines as when drawn,
 * otherwise one box per line, and the mark is drawn on each (as the page host does). The words are looked
 * for in their block, then in the blocks beside it (a paragraph split by Enter or joined by Backspace). Null
 * when they are gone.
 */
export function textFrame(column: HTMLElement, anchor: TextAnchor): AnchorFrame | AnchorFrame[] | null {
  if (!anchor.quote) return null;
  const blocks = Array.from(column.querySelectorAll<HTMLElement>("[data-block-id]"));
  const at = blocks.findIndex((block) => block.dataset.blockId === anchor.block);
  const order = at < 0 ? [] : [blocks[at], blocks[at - 1], blocks[at + 1]];
  for (const block of order) {
    if (!block) continue;
    const start = findQuote(block.textContent ?? "", anchor);
    if (start < 0) continue;
    const range = rangeFor(block, start, start + anchor.quote.length);
    const lines = range ? lineBoxes(range, column.getBoundingClientRect()) : [];
    if (!lines.length) continue;
    if (lines.length !== anchor.lines) return lines.length === 1 ? lines[0]! : lines;
    const left = Math.min(...lines.map((line) => line.x));
    const right = Math.max(...lines.map((line) => line.x + line.w));
    const last = lines[lines.length - 1]!;
    return { x: left, y: lines[0]!.y, w: right - left, h: last.y + last.h - lines[0]!.y };
  }
  return null;
}
