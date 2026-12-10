import { Fragment, Mark, Slice, type Node } from "prosemirror-model";
import { AttrStep, Mapping, ReplaceStep, Transform, type Step } from "prosemirror-transform";
import { INK_ATTRS } from "@ensemble/shared-types/page-blocks";
// The same file is apps/hub-web/components/editor/page-diff.ts with the imports from @tiptap/pm;
// that app's page-diff.test.ts fails when the two differ below this line.
// ---

/**
 * Differences between two versions of a page as ProseMirror steps, and moving one person's
 * changes onto another version. Small steps (a word typed, a paragraph split) map over
 * concurrent edits without touching them; one step replacing a whole stretch would overwrite
 * whatever someone typed inside it.
 */

/** Past this many cells, a changed stretch is replaced as one piece instead of compared. */
const MAX_CELLS = 250_000;

type Hunk = [aFrom: number, aTo: number, bFrom: number, bTo: number];

/** Changed stretches between two lists, by longest common subsequence after the common ends. */
function hunks(a: readonly string[], b: readonly string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  if (start === endA && start === endB) return [];
  const n = endA - start;
  const m = endB - start;
  if (!n || !m || n * m > MAX_CELLS) return [[start, endA, start, endB]];
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  let openA = -1;
  let openB = -1;
  const close = () => {
    if (openA < 0) return;
    out.push([start + openA, start + i, start + openB, start + j]);
    openA = -1;
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      close();
      i += 1;
      j += 1;
      continue;
    }
    if (openA < 0) {
      openA = i;
      openB = j;
    }
    if (j < m && (i >= n || table[i * width + j + 1]! >= table[(i + 1) * width + j]!)) j += 1;
    else i += 1;
  }
  close();
  return out;
}

const WORDS = /\s+|[\p{L}\p{N}_]+\s*|[^\s\p{L}\p{N}_]\s*/gu;

/**
 * Inline content as words (with the spaces after them), single other characters and inline
 * leaves, each with its marks, and where each starts. Comparing words keeps a typed word whole:
 * compared letter by letter, "b20" against "b2" would come out as "b2" plus an inserted "0". The
 * space after a word goes with it, so a word added between two others is one insertion at a
 * word boundary, never one that starts inside the space before it.
 */
function inlineUnits(node: Node): { keys: string[]; text: string[]; offsets: number[] } {
  const keys: string[] = [];
  const text: string[] = [];
  const offsets: number[] = [0];
  node.forEach((child) => {
    const marks = child.marks.length ? JSON.stringify(child.marks.map((mark) => mark.toJSON())) : "";
    if (child.isText) {
      for (const word of (child.text ?? "").match(WORDS) ?? []) {
        keys.push(`${marks}\u0000${word}`);
        text.push(word);
        offsets.push(offsets.at(-1)! + word.length);
      }
    } else if (child.nodeSize === 1) {
      keys.push(`${marks}\u0001${JSON.stringify(child.toJSON())}`);
      text.push("");
      offsets.push(offsets.at(-1)! + 1);
    } else throw new RangeError("inline node with content");
  });
  return { keys, text, offsets };
}

/**
 * One word changed into another with the same marks: the letters that changed, by character
 * (an emoji is one), as offsets in UTF-16 units. Half an emoji is not text anyone can store.
 */
function letterHunks(a: string, b: string): Hunk[] {
  const [left, right] = [Array.from(a), Array.from(b)];
  const units = (chars: string[]) => {
    const offsets = [0];
    for (const char of chars) offsets.push(offsets.at(-1)! + char.length);
    return offsets;
  };
  const [ua, ub] = [units(left), units(right)];
  return hunks(left, right).map(([aFrom, aTo, bFrom, bTo]) => [ua[aFrom]!, ua[aTo]!, ub[bFrom]!, ub[bTo]!]);
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function replaceNodes(tr: Transform, from: number, to: number, nodes: Node[]): void {
  tr.step(new ReplaceStep(from, to, new Slice(Fragment.from(nodes), 0, 0)));
}

function attrSteps(tr: Transform, a: Node, b: Node, pos: number): void {
  for (const name of new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])) {
    if (!same(a.attrs[name], b.attrs[name])) tr.step(new AttrStep(pos, name, b.attrs[name]));
  }
}

/** `a` (at `pos` in the original document) becomes `b`. Works from the end so earlier positions hold. */
function diffNode(tr: Transform, a: Node, b: Node, pos: number): void {
  if (a === b || a.eq(b)) return;
  // Two leaves of a kind (an image, a rule, an equation) whose attributes changed keep their place.
  if (a.type === b.type && Mark.sameSet(a.marks, b.marks) && a.isLeaf && b.isLeaf && !a.isText) {
    attrSteps(tr, a, b, pos);
    return;
  }
  if (a.type !== b.type || !Mark.sameSet(a.marks, b.marks) || a.isLeaf || b.isLeaf) {
    replaceNodes(tr, pos, pos + a.nodeSize, [b]);
    return;
  }
  diffContent(tr, a, b, pos + 1);
  attrSteps(tr, a, b, pos);
}

const INK = new Set<string>(INK_ATTRS);
const BLOCK_ID = INK_ATTRS[0];

/**
 * A block as JSON without its block id and writing space, at any depth: a page written before ids (or
 * by a writer that drops them) lines up with its named copy block for block, so naming it is a few
 * attribute steps, never one step replacing the page under someone's typing.
 */
function inklessKey(node: Node): string {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === "attrs" && item && typeof item === "object") {
        out.attrs = Object.fromEntries(Object.entries(item).filter(([name]) => !INK.has(name)));
      } else out[key] = strip(item);
    }
    return out;
  };
  return JSON.stringify(strip(node.toJSON()));
}

/** Pairs blocks of two changed stretches that are likely the same block, in order. */
function pairBlocks(a: Node[], b: Node[]): Array<[number, number]> {
  if (a.length * b.length > 10_000) return [];
  const score = (x: Node, y: Node) => {
    // The same block by its id beats any likeness of text: typing on both sides stays in it.
    const id = x.attrs[BLOCK_ID];
    if (typeof id === "string" && id === y.attrs[BLOCK_ID]) return x.type === y.type ? 1000 : 0;
    if (x.type !== y.type) return 0;
    const left = x.textContent;
    const right = y.textContent;
    let prefix = 0;
    const shorter = Math.min(left.length, right.length);
    while (prefix < shorter && left[prefix] === right[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < shorter - prefix && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix += 1;
    return 1 + Math.floor((10 * (prefix + suffix)) / Math.max(1, left.length, right.length));
  };
  const width = b.length + 1;
  const best = new Int32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const value = score(a[i]!, b[j]!);
      best[i * width + j] = Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!, value ? value + best[(i + 1) * width + j + 1]! : 0);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const value = score(a[i]!, b[j]!);
    if (value && best[i * width + j] === value + best[(i + 1) * width + j + 1]!) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (best[(i + 1) * width + j] === best[i * width + j]) i += 1;
    else j += 1;
  }
  return pairs;
}

/** The content of `a` (starting at `start` in the original document) becomes that of `b`. */
function diffContent(tr: Transform, a: Node, b: Node, start: number): void {
  if (a.inlineContent) {
    const left = inlineUnits(a);
    const right = inlineUnits(b);
    for (const [aFrom, aTo, bFrom, bTo] of hunks(left.keys, right.keys).reverse()) {
      const posA = left.offsets[aFrom]!;
      const posB = right.offsets[bFrom]!;
      const sameMarks = aTo - aFrom === 1 && bTo - bFrom === 1 && left.keys[aFrom]!.split("\u0000")[0] === right.keys[bFrom]!.split("\u0000")[0];
      const pieces: Hunk[] = sameMarks && left.text[aFrom] && right.text[bFrom] ? letterHunks(left.text[aFrom]!, right.text[bFrom]!) : [[0, left.offsets[aTo]! - posA, 0, right.offsets[bTo]! - posB]];
      for (const [from, to, cutFrom, cutTo] of pieces.reverse()) {
        tr.step(new ReplaceStep(start + posA + from, start + posA + to, new Slice(b.content.cut(posB + cutFrom, posB + cutTo), 0, 0)));
      }
    }
    return;
  }
  const left: Node[] = [];
  const right: Node[] = [];
  a.forEach((child) => left.push(child));
  b.forEach((child) => right.push(child));
  const offsets: number[] = [start];
  for (const child of left) offsets.push(offsets.at(-1)! + child.nodeSize);
  const { changed, matched } = lineUp(left, right);
  // Blocks that line up but differ in their ink attributes get those first: attribute steps move
  // nothing, so the offsets below still hold.
  for (const [i, j] of matched) if (!left[i]!.eq(right[j]!)) diffNode(tr, left[i]!, right[j]!, offsets[i]!);
  for (const [aFrom, aTo, bFrom, bTo] of changed.reverse()) {
    const pairs = pairBlocks(left.slice(aFrom, aTo), right.slice(bFrom, bTo));
    // Between and around the pairs, blocks are replaced outright; paired blocks are compared inside.
    let nextA = aTo;
    let nextB = bTo;
    for (const [pi, pj] of [...pairs].reverse()) {
      const i = aFrom + pi;
      const j = bFrom + pj;
      if (i + 1 < nextA || j + 1 < nextB) replaceNodes(tr, offsets[i + 1]!, offsets[nextA]!, right.slice(j + 1, nextB));
      diffNode(tr, left[i]!, right[j]!, offsets[i]!);
      nextA = i;
      nextB = j;
    }
    if (aFrom < nextA || bFrom < nextB) replaceNodes(tr, offsets[aFrom]!, offsets[nextA]!, right.slice(bFrom, nextB));
  }
}

/**
 * Two lists of blocks lined up: the changed stretches, and the blocks that match outside them. A block both
 * sides name lines up by its id, so two identical neighbours (empty lines) stay apart when a writer keeps
 * ids; others line up by their content without ink attributes, so naming a page is never a change.
 */
function lineUp(left: readonly Node[], right: readonly Node[]): { changed: Hunk[]; matched: Array<[number, number]> } {
  const ids = (list: readonly Node[]) => new Set(list.map((child) => child.attrs[BLOCK_ID]).filter((id): id is string => typeof id === "string"));
  const leftIds = ids(left);
  const shared = new Set([...ids(right)].filter((id) => leftIds.has(id)));
  const keys = (list: readonly Node[]) => list.map((child) => (shared.has(child.attrs[BLOCK_ID]) ? `${child.attrs[BLOCK_ID]}\u0000${inklessKey(child)}` : inklessKey(child)));
  const changed = hunks(keys(left), keys(right));
  const matched: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  for (const [aFrom, aTo, bFrom, bTo] of [...changed, [left.length, left.length, right.length, right.length] as Hunk]) {
    for (; i < aFrom && j < bFrom; i += 1, j += 1) matched.push([i, j]);
    i = aTo;
    j = bTo;
  }
  return { changed, matched };
}

/** Whether `a` and `b` are the same block but for their own ink attributes. */
function inkOnly(a: Node, b: Node): boolean {
  if (a.type !== b.type || !Mark.sameSet(a.marks, b.marks) || !a.content.eq(b.content)) return false;
  for (const name of new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])) if (!INK.has(name) && !same(a.attrs[name], b.attrs[name])) return false;
  return true;
}

/**
 * A run of attribute steps, applied with one new list of top-level blocks (the steps on top-level blocks) and
 * the rest one by one: applying them all one by one rebuilds the list for each, and naming a page saved before
 * ids is one such step per block. Attribute steps move nothing, so they commute on distinct nodes. Null when
 * one does not apply.
 */
export function applyAttrRun(doc: Node, steps: readonly Step[]): Node | null {
  const at = new Map<number, number>();
  doc.forEach((_child, offset, index) => at.set(offset, index));
  const top = new Map<number, Record<string, unknown>>();
  const nested: AttrStep[] = [];
  for (const step of steps) {
    if (!(step instanceof AttrStep)) return null;
    const index = at.get(step.pos);
    if (index === undefined) nested.push(step);
    else top.set(index, { ...top.get(index), [step.attr]: step.value });
  }
  let next = doc;
  if (top.size) {
    const children: Node[] = [];
    doc.forEach((child) => children.push(child));
    for (const [index, attrs] of top) {
      const child = children[index]!;
      if (Object.keys(attrs).some((name) => !Object.prototype.hasOwnProperty.call(child.attrs, name))) return null;
      children[index] = child.type.create({ ...child.attrs, ...attrs }, child.content, child.marks);
    }
    next = doc.copy(Fragment.fromArray(children));
  }
  for (const step of nested) {
    const result = step.apply(next);
    if (!result.doc) return null;
    next = result.doc;
  }
  return next;
}

/** How many steps from `start` are attribute steps, the run `applyAttrRun` takes. */
export function attrRun(steps: readonly Step[], start = 0): number {
  let end = start;
  while (end < steps.length && steps[end] instanceof AttrStep) end += 1;
  return end - start;
}

/**
 * `steps` applied in order, each run of attribute steps in one pass. The document after each step is not
 * kept; null when a step does not apply. A run `applyAttrRun` refuses (an attribute this schema does not
 * know, from a newer editor) goes step by step, as the plugin's own path would take it.
 */
export function applySteps(doc: Node, steps: readonly Step[]): Node | null {
  let next: Node | null = doc;
  for (let index = 0; index < steps.length && next; ) {
    const run = attrRun(steps, index);
    if (run > 1) {
      const slice = steps.slice(index, index + run);
      next = applyAttrRun(next, slice) ?? slice.reduce<Node | null>((at, step) => (at ? step.apply(at).doc : null), next);
      index += run;
    } else {
      next = steps[index]!.apply(next).doc;
      index += 1;
    }
  }
  return next;
}

/** Steps that turn `from` into `to`, each as small as it can be. Empty when they are the same. */
export function diffSteps(from: Node, to: Node): Step[] {
  if (from.eq(to)) return [];
  // Top-level blocks that differ only in their ink attributes (a page named since, or a writer that drops
  // them) first, as one pass (`applyAttrRun`): on a long page these are most of the steps.
  const ink: Step[] = [];
  const left: Node[] = [];
  const right: Node[] = [];
  const offsets: number[] = [];
  from.forEach((child, offset) => {
    left.push(child);
    offsets.push(offset);
  });
  to.forEach((child) => right.push(child));
  for (const [i, j] of lineUp(left, right).matched) {
    const [a, b] = [left[i]!, right[j]!];
    if (a === b || a.eq(b) || !inkOnly(a, b)) continue;
    for (const name of new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])) {
      if (!same(a.attrs[name], b.attrs[name])) ink.push(new AttrStep(offsets[i]!, name, b.attrs[name]));
    }
  }
  const start = ink.length ? applyAttrRun(from, ink) : from;
  if (!start) return diffRest(from, to);
  if (start.eq(to)) return ink;
  return [...ink, ...diffRest(start, to)];
}

function diffRest(from: Node, to: Node): Step[] {
  const tr = new Transform(from);
  try {
    diffContent(tr, from, to, 0);
    if (tr.doc.eq(to)) return tr.steps;
  } catch {
    // A change the small steps cannot express on the way; replace the changed stretch instead.
  }
  const start = from.content.findDiffStart(to.content) ?? 0;
  const end = from.content.findDiffEnd(to.content) ?? { a: from.content.size, b: to.content.size };
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const step = new ReplaceStep(start, end.a + overlap, to.slice(start, end.b + overlap));
  if (step.apply(from).doc?.eq(to)) return [step];
  return [new ReplaceStep(0, from.content.size, to.slice(0, to.content.size))];
}

/** A moved step that would now delete more than it did: it would take text typed meanwhile with it. */
function swallows(step: Step, mapped: Step): boolean {
  return step instanceof ReplaceStep && mapped instanceof ReplaceStep && mapped.to - mapped.from > step.to - step.from;
}

/**
 * `steps` were made on `base`; `over` too, and they come first. Returns `steps` moved to apply
 * after `over`, or null when one of them no longer fits or would delete what `over` added.
 */
export function rebaseSteps(base: Node, steps: Step[], over: Step[]): Step[] | null {
  try {
    const docs: Node[] = [];
    let doc = base;
    for (const step of steps) {
      docs.push(doc);
      doc = step.apply(doc).doc!;
    }
    // Back to `base` (inverting `steps`), forward over `over`, then each step mapped through
    // that, its inverse mirrored so text it inserted keeps its place.
    const mapping = new Mapping();
    const advance = (step: Step) => {
      const result = step.apply(doc);
      if (!result.doc) throw new RangeError(result.failed ?? "step does not apply");
      doc = result.doc;
    };
    for (let at = steps.length - 1; at >= 0; at -= 1) {
      const inverse = steps[at]!.invert(docs[at]!);
      advance(inverse);
      mapping.appendMap(inverse.getMap());
    }
    for (const step of over) {
      advance(step);
      mapping.appendMap(step.getMap());
    }
    const result: Step[] = [];
    for (let at = 0, mapFrom = steps.length; at < steps.length; at += 1) {
      const mapped = steps[at]!.map(mapping.slice(mapFrom));
      mapFrom -= 1;
      if (!mapped || swallows(steps[at]!, mapped)) return null;
      advance(mapped);
      mapping.appendMap(mapped.getMap(), mapFrom);
      result.push(mapped);
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * `mine` and `theirs` were both edited from `base`. Returns the steps that put mine's changes
 * onto `theirs`, or null when some of them cannot be placed (the caller then merges).
 */
export function changesOnto(base: Node, mine: Node, theirs: Node): Step[] | null {
  return rebaseSteps(base, diffSteps(base, mine), diffSteps(base, theirs));
}
