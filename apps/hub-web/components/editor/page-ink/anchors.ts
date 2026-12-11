import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { QUOTE_CONTEXT_MAX, QUOTE_MAX, type AnchorFrame, type BlockLine, type StrokeClass, type TextAnchor, type WordBox } from "@ensemble/drawing";
import { BLOCK_ID_ATTR, isBlockId } from "@ensemble/shared-types/page-blocks";

/**
 * Where ink sits on a page (docs/stylus-drawing-build.md, D1 "Anchors"), measured from the editor's DOM.
 * Coordinates are frame units: CSS pixels from the top-left of the editor body, where the page's ink frame
 * is. Blocks are found by their `blockId` (`page-blocks.ts`), at the top of the page or, for a block that
 * kept its id when it was wrapped in a list or a toggle, below it.
 */

export type Box = { x: number; y: number; w: number; h: number };
export type PageBlock = {
  id: string | null;
  pos: number;
  node: PMNode;
  dom: HTMLElement;
  /** Its index at the top of the page, or -1 below it. */
  index: number;
};
export type PageWord = WordBox & { block: string; start: number; end: number };

/** A top-level block's id, or `#<index>` for one of a page saved before ids (the ink host names it when a stroke needs it). */
export const keyOf = (block: PageBlock) => block.id ?? `#${block.index}`;

/** How much of a mark's words before and after it are kept to find them again. */
const CONTEXT = Math.min(32, QUOTE_CONTEXT_MAX);

/** The top-level blocks, then the blocks below the top that have an id, in document order. */
export function pageBlocks(view: EditorView): PageBlock[] {
  const blocks: PageBlock[] = [];
  view.state.doc.forEach((node, pos, index) => {
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) blocks.push({ id: isBlockId(node.attrs[BLOCK_ID_ATTR]) ? (node.attrs[BLOCK_ID_ATTR] as string) : null, pos, node, dom, index });
    node.descendants((child, offset) => {
      const id = child.attrs[BLOCK_ID_ATTR];
      if (!isBlockId(id)) return true;
      const at = pos + 1 + offset;
      const inner = view.nodeDOM(at);
      if (inner instanceof HTMLElement) blocks.push({ id, pos: at, node: child, dom: inner, index: -1 });
      return true;
    });
  });
  return blocks;
}

/** The box of an element's client rects, relative to `origin`; null when it has no layout (a closed toggle's body). */
export function boxOf(element: Element, origin: DOMRect): Box | null {
  const rects = Array.from(element.getClientRects()).filter((rect) => rect.width > 0 || rect.height > 0);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.right));
  const bottom = Math.max(...rects.map((rect) => rect.bottom));
  return { x: left - origin.left, y: top - origin.top, w: right - left, h: bottom - top };
}

export type TextRun = { node: Text; start: number };

/**
 * A block's text as it reads, and its text nodes with where each starts: the words of mentions count;
 * widgets the editor draws (a code block's Copy button, a card) do not.
 */
export function blockText(block: Element): { text: string; runs: TextRun[] } {
  const runs: TextRun[] = [];
  let text = "";
  const filter = block.ownerDocument.defaultView?.NodeFilter ?? NodeFilter;
  const walker = block.ownerDocument.createTreeWalker(block, filter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      const shut = parent?.closest("[contenteditable='false']");
      if (shut && shut !== block && !shut.closest(".mention") && block.contains(shut)) return filter.FILTER_REJECT;
      return filter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    runs.push({ node, start: text.length });
    text += node.data;
  }
  return { text, runs };
}

function rangeFor(block: Element, runs: TextRun[], start: number, end: number): Range | null {
  const from = runs.find((run) => start >= run.start && start <= run.start + run.node.data.length);
  const to = runs.find((run) => end >= run.start && end <= run.start + run.node.data.length);
  if (!from || !to) return null;
  const range = block.ownerDocument.createRange();
  range.setStart(from.node, start - from.start);
  range.setEnd(to.node, end - to.start);
  return range;
}

/** A range's line boxes relative to `origin`, one per visual line, top to bottom. */
export function lineBoxes(range: Range, origin: DOMRect): Box[] {
  const lines: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const middle = rect.top + rect.height / 2;
    let line = lines.find((item) => Math.abs((item.minY + item.maxY) / 2 - middle) < rect.height / 2);
    if (!line) {
      line = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      lines.push(line);
    }
    line.minX = Math.min(line.minX, rect.left);
    line.minY = Math.min(line.minY, rect.top);
    line.maxX = Math.max(line.maxX, rect.right);
    line.maxY = Math.max(line.maxY, rect.bottom);
  }
  return lines.sort((a, b) => a.minY - b.minY).map((line) => ({ x: line.minX - origin.left, y: line.minY - origin.top, w: line.maxX - line.minX, h: line.maxY - line.minY }));
}

const WORD = /\S+/g;

/**
 * The words of the top-level blocks within `pad` of a stroke's box, each with its block, its place in the
 * block's text, and its line (lines numbered across the blocks, for `classifyStroke`). Measuring only the
 * blocks near the stroke keeps a long page cheap.
 */
export function wordsNear(blocks: readonly PageBlock[], origin: DOMRect, bounds: { minY: number; maxY: number }, pad = 48): PageWord[] {
  const words: PageWord[] = [];
  const lines: number[] = [];
  for (const block of blocks) {
    if (block.index < 0 || (!block.node.isTextblock && !block.node.textContent)) continue;
    const box = boxOf(block.dom, origin);
    if (!box || box.y > bounds.maxY + pad || box.y + box.h < bounds.minY - pad) continue;
    const { text, runs } = blockText(block.dom);
    for (const match of text.matchAll(WORD)) {
      const start = match.index;
      const range = rangeFor(block.dom, runs, start, start + match[0].length);
      const first = range ? lineBoxes(range, origin)[0] : undefined;
      if (!first) continue;
      const centre = first.y + first.h / 2;
      let line = lines.findIndex((at) => Math.abs(at - centre) < first.h / 2);
      if (line < 0) line = lines.push(centre) - 1;
      words.push({ ...first, line, block: keyOf(block), start, end: start + match[0].length });
    }
  }
  return words;
}

/** A `text` anchor for the words a mark covers, in the block of its first word. */
export function textAnchorFor(words: readonly PageWord[], verdict: Extract<StrokeClass, { kind: "mark" }>, blocks: readonly PageBlock[]): TextAnchor | null {
  const first = words[verdict.words[0]!];
  if (!first) return null;
  const marked = verdict.words.map((index) => words[index]!).filter((word) => word.block === first.block);
  const block = blocks.find((item) => keyOf(item) === first.block);
  if (!block) return null;
  const { text } = blockText(block.dom);
  const start = Math.min(...marked.map((word) => word.start));
  const end = Math.min(Math.max(...marked.map((word) => word.end)), start + QUOTE_MAX);
  const minX = Math.min(...marked.map((word) => word.x));
  const minY = Math.min(...marked.map((word) => word.y));
  const maxX = Math.max(...marked.map((word) => word.x + word.w));
  const maxY = Math.max(...marked.map((word) => word.y + word.h));
  return {
    kind: "text",
    block: first.block,
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
    start,
    end,
    lines: new Set(marked.map((word) => word.line)).size,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY),
  };
}

/** Letters and digits: two of them side by side are one word. */
const LETTER = /[\p{L}\p{N}]/u;
const runTogether = (a: string, b: string) => LETTER.test(a) && LETTER.test(b);

type Anchored = Pick<TextAnchor, "quote" | "prefix" | "suffix" | "start">;

/**
 * The best place a mark's words appear in a block's text (the W3C text-quote method), and how sure it is:
 * `rank` counts the sides of their context that agree there (two for each), plus one for whole words. Null
 * when they are not there. In the mark's own block (`own`) bare words count, and an empty prefix or suffix
 * (the words began or ended their block) agrees at the block's start or end. Elsewhere only a side with words
 * in it counts, and bare words do not: the same word, or the start of another line, is other words. Among
 * equals, whole words go before words run into a longer one ("the" in "then"), then the place nearest the old
 * offset: the offset is a hint and never enough alone, as typing "then " before "the" leaves a "the" at it.
 */
export function quoteMatch(text: string, anchor: Anchored, own: boolean): { at: number; rank: number } | null {
  const { quote, prefix, suffix } = anchor;
  if (!quote) return null;
  let best = -1;
  let bestRank = -1;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    // An anchor made without a prefix or suffix knows nothing of that side, so it never agrees.
    const before = prefix !== undefined && (prefix ? at >= prefix.length && text.startsWith(prefix, at - prefix.length) : own && at === 0);
    const after = suffix !== undefined && (suffix ? text.startsWith(suffix, end) : own && end === text.length);
    if (!before && !after && !own) continue;
    // A letter now touching words that did not touch one when drawn makes them part of another word.
    const inWord =
      (runTogether(text.charAt(at - 1), quote.charAt(0)) && !runTogether(prefix?.slice(-1) ?? "", quote.charAt(0))) ||
      (runTogether(quote.slice(-1), text.charAt(end)) && !runTogether(quote.slice(-1), suffix?.charAt(0) ?? ""));
    const rank = (Number(before) + Number(after)) * 2 + (inWord ? 0 : 1);
    if (rank > bestRank || (rank === bestRank && Math.abs(at - anchor.start) < Math.abs(best - anchor.start))) {
      best = at;
      bestRank = rank;
    }
  }
  return best < 0 ? null : { at: best, rank: bestRank };
}

/** Where a mark's words start in a block's text, -1 when they are not there (`quoteMatch`, as its own block or not). */
export function findQuote(text: string, anchor: Anchored, own = true): number {
  return quoteMatch(text, anchor, own)?.at ?? -1;
}

/** The top-level block a block is in: itself when it is at the top. */
function topOf(blocks: readonly PageBlock[], block: PageBlock): PageBlock | undefined {
  return block.index >= 0 ? block : blocks.find((top) => top.index >= 0 && top.pos < block.pos && block.pos < top.pos + top.node.nodeSize);
}

/** The top-level blocks to look in for a mark's words: its own block's top-level block, then the ones beside it. */
export function searchOrder(blocks: readonly PageBlock[], anchor: TextAnchor, at: { y: number } | null, origin: DOMRect): PageBlock[] {
  const tops = blocks.filter((block) => block.index >= 0);
  const own = blocks.find((block) => block.id === anchor.block);
  let index = -1;
  if (own) {
    // A block below the top searches within itself first, then its top-level block's neighbours.
    const top = topOf(blocks, own);
    index = top ? tops.indexOf(top) : -1;
    const order = [own, ...(top && top !== own ? [top] : []), tops[index - 1], tops[index + 1]];
    return order.filter((block): block is PageBlock => Boolean(block));
  }
  // The block is gone (two paragraphs joined, the second's id went): look where the mark last was.
  if (!at) return [];
  let nearest = -1;
  let distance = Infinity;
  tops.forEach((block, i) => {
    const box = boxOf(block.dom, origin);
    if (!box) return;
    const gap = at.y < box.y ? box.y - at.y : at.y > box.y + box.h ? at.y - box.y - box.h : 0;
    if (gap < distance) {
      distance = gap;
      nearest = i;
    }
  });
  if (nearest < 0) return [];
  return [tops[nearest], tops[nearest - 1], tops[nearest + 1]].filter((block): block is PageBlock => Boolean(block));
}

export type TextPlace = {
  /** The words' box, or one box per line when they span other lines than when drawn (the mark is drawn on each). */
  frame: AnchorFrame | AnchorFrame[] | "hidden" | null;
  /** The words were found in another block than the anchor names (a split or a join): the mark moves there. */
  moved?: { block: string; start: number; end: number };
};

/**
 * The box a mark's words are in now: their union box when they span as many lines as when drawn, otherwise
 * one box per line, and the mark is drawn on each (build doc D1). The mark's own block keeps it while its words there have any of their
 * context, so an edit beside them never sends the mark to a copy of the line nearby. Only when the own block
 * has the words bare, or not at all, do the other blocks in the search order count, the most context first:
 * after a split the words follow their context into the new block even when a copy stays behind, and the own
 * block's bare words come last of all. Words whose own block is shut (a closed toggle) are hidden, not lost.
 */
export function textPlace(
  blocks: readonly PageBlock[],
  anchor: TextAnchor,
  at: { y: number } | null,
  origin: DOMRect,
  read: (block: Element) => { text: string; runs: TextRun[] } = blockText,
): TextPlace {
  const own = blocks.find((block) => block.id === anchor.block);
  const top = own && topOf(blocks, own);
  const found = searchOrder(blocks, anchor, at, origin).flatMap((block, order) => {
    const { text, runs } = read(block.dom);
    const match = quoteMatch(text, anchor, block === own);
    // Own words with context first, then other blocks' (which always have some), then the own block's bare words.
    const tier = block !== own ? 1 : match && match.rank >= 2 ? 0 : 2;
    return match ? [{ block, runs, start: match.at, rank: match.rank, order, tier }] : [];
  });
  // Within a tier the most context first; the search order breaks ties.
  found.sort((a, b) => a.tier - b.tier || b.rank - a.rank || a.order - b.order);
  let shut = false;
  for (const { block, runs, start } of found) {
    const range = rangeFor(block.dom, runs, start, start + anchor.quote.length);
    const lines = range ? lineBoxes(range, origin) : [];
    if (!lines.length) {
      // Its words are still where it was drawn, shut in a closed toggle: it waits there rather than taking the
      // same words in a block nearby.
      if (block === own || block === top) return { frame: "hidden" };
      shut = true;
      continue;
    }
    const moved = block.id && block.id !== anchor.block ? { block: block.id, start, end: start + anchor.quote.length } : undefined;
    // Wrapped otherwise than when drawn: the mark is drawn once per line, each copy fitted to its line.
    if (lines.length !== anchor.lines) return { frame: lines.length === 1 ? lines[0]! : lines, moved };
    const left = Math.min(...lines.map((line) => line.x));
    const right = Math.max(...lines.map((line) => line.x + line.w));
    const last = lines[lines.length - 1]!;
    return { frame: { x: left, y: lines[0]!.y, w: right - left, h: last.y + last.h - lines[0]!.y }, moved };
  }
  return { frame: shut ? "hidden" : null };
}

// ---------------------------------------------------------------- lines inside a block

/** A line inside a block: its element, where its words start in the block's text, and its words. */
export type BlockLineAt = { dom: Element; start: number; text: string };

const LINE_SELECTOR = "p, h1, h2, h3, h4, h5, h6";

/**
 * The lines inside a block that holds more than one (a list's items, a quote's or a toggle's lines): its innermost
 * paragraphs and headings with words, in order. Empty for a block of one line (a paragraph, a heading, a code
 * block), whose ink hangs on the block itself.
 */
export function linesOf(block: Element, read: (element: Element) => { text: string; runs: TextRun[] } = blockText): BlockLineAt[] {
  const all = read(block);
  const lines: BlockLineAt[] = [];
  for (const dom of Array.from(block.querySelectorAll(LINE_SELECTOR))) {
    if (dom.querySelector(LINE_SELECTOR)) continue;
    const first = all.runs.find((run) => dom.contains(run.node));
    // An empty line has no words to find it by again.
    if (!first) continue;
    lines.push({ dom, start: first.start, text: read(dom).text });
  }
  return lines.length > 1 ? lines : [];
}

/** The line inside a block nearest a stroke's middle (by its box's top and bottom), as a block anchor keeps it. */
export function lineAt(block: Element, middle: number, origin: DOMRect, read: (element: Element) => { text: string; runs: TextRun[] } = blockText): BlockLine | null {
  const lines = linesOf(block, read);
  let best: { line: BlockLineAt; gap: number } | null = null;
  for (const line of lines) {
    const box = boxOf(line.dom, origin);
    if (!box) continue;
    const gap = middle < box.y ? box.y - middle : middle > box.y + box.h ? middle - box.y - box.h : 0;
    if (!best || gap < best.gap) best = { line, gap };
  }
  if (!best) return null;
  const { text } = read(block);
  const { start } = best.line;
  const end = start + best.line.text.length;
  return { quote: best.line.text.slice(0, QUOTE_MAX), prefix: text.slice(Math.max(0, start - CONTEXT), start), suffix: text.slice(end, end + CONTEXT), start };
}

/**
 * The line a block anchor keeps, found again: a line of the block whose words are the line's (whole, never part
 * of another line) with at least one side of its context (the words before or after it), the most context first,
 * then the nearest to where it began. Null otherwise: the ink then stays at the block's top-left rather than move
 * onto another line that only has the same words.
 */
export function findLine(block: Element, line: BlockLine, read: (element: Element) => { text: string; runs: TextRun[] } = blockText): BlockLineAt | null {
  const { text } = read(block);
  const candidates = linesOf(block, read).filter((candidate) => candidate.text.slice(0, QUOTE_MAX) === line.quote);
  let best: { line: BlockLineAt; rank: number } | null = null;
  for (const candidate of candidates) {
    const end = candidate.start + candidate.text.length;
    const before = line.prefix !== undefined && (line.prefix ? text.slice(0, candidate.start).endsWith(line.prefix) : candidate.start === 0);
    const after = line.suffix !== undefined && (line.suffix ? text.startsWith(line.suffix, end) : end === text.length);
    const rank = Number(before) + Number(after);
    if (!best || rank > best.rank || (rank === best.rank && Math.abs(candidate.start - line.start) < Math.abs(best.line.start - line.start))) best = { line: candidate, rank };
  }
  if (!best || best.rank === 0) return null;
  return best.line;
}
