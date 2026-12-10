/**
 * Block ids and writing spaces: the two page attributes ink needs (docs/stylus-drawing-build.md, D2).
 *
 * Every top-level block of a page carries a `blockId`, which ink anchors to. A paragraph may carry
 * a `space`, the height of a writing space in column widths. Editors propose ids as they make
 * blocks; the server guarantees them with `normalizeBlocks` on every write: ids are unique in the
 * whole document, a duplicate is renamed on its later copy, a top-level block without one gets
 * one, and a whole-document write from a writer that does not know these attributes (the
 * assistant's Markdown, an older editor) gets them back from the stored blocks it matches, in
 * order. Blocks below the top level keep an id they already have (a paragraph wrapped in a list
 * keeps its ink) but never get a new one.
 */
import type { PageDocument, PageNode } from "./domain.js";

export const BLOCK_ID_ATTR = "blockId";
export const SPACE_ATTR = "space";
/** The ink attributes a whole-document write gets back from the stored page when it arrives without them. */
export const INK_ATTRS = [BLOCK_ID_ATTR, SPACE_ATTR] as const;

/** A writing space's height in column widths: at least a line or two, at most ten column widths. */
export const SPACE_MIN = 0.05;
export const SPACE_MAX = 10;
/** The height Insert space gives a new writing space, in column widths. */
export const SPACE_DEFAULT = 0.4;

/** Up to 64 letters, digits, `_` or `-`: what a drawing's anchor accepts as an id (`@ensemble/drawing`). */
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const ID_LENGTH = 12;

export function isBlockId(value: unknown): value is string {
  return typeof value === "string" && BLOCK_ID.test(value);
}

/** A new random block id: 12 letters and digits (71 bits). */
export function newBlockId(): string {
  let id = "";
  const bytes = new Uint8Array(ID_LENGTH * 2);
  while (id.length < ID_LENGTH) {
    crypto.getRandomValues(bytes);
    // 248 is the largest multiple of 62 below 256: bytes above it are skipped, so every letter is equally likely.
    for (const byte of bytes) if (byte < 248 && id.length < ID_LENGTH) id += ALPHABET[byte % 62];
  }
  return id;
}

/** A writing space's height as stored, or null for a value that is not one. Kept between `SPACE_MIN` and `SPACE_MAX`, to four decimals. */
export function spaceHeight(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(Math.min(SPACE_MAX, Math.max(SPACE_MIN, value)) * 10_000) / 10_000;
}

/** An empty paragraph that is not a writing space: a line writers may drop or replace. */
export function isBlankLine(node: PageNode | undefined): boolean {
  return Boolean(node) && node!.type === "paragraph" && !node!.content?.length && spaceHeight(node!.attrs?.[SPACE_ATTR]) === null;
}

/**
 * The document without empty ink attributes (`blockId: null`, `space: null`), as pages are stored: a
 * ProseMirror document's JSON names every attribute, and no key reads the same as null.
 */
export function withoutEmptyInk<T extends PageDocument | PageNode>(doc: T): T {
  const strip = (node: PageNode): PageNode => {
    let attrs = node.attrs;
    if (attrs && INK_ATTRS.some((name) => has(attrs, name) && attrs![name] === null)) {
      attrs = Object.fromEntries(Object.entries(attrs).filter(([name, value]) => !(value === null && (INK_ATTRS as readonly string[]).includes(name))));
    }
    let content = node.content;
    if (content?.length) {
      const next = content.map(strip);
      if (next.some((child, index) => child !== content![index])) content = next;
    }
    if (attrs === node.attrs && content === node.content) return node;
    const { attrs: _old, ...rest } = node;
    return { ...rest, ...(attrs && Object.keys(attrs).length ? { attrs } : {}), ...(content ? { content } : {}) };
  };
  return strip(doc as PageNode) as T;
}

/** Every block id in the document, at any depth, in document order. */
export function blockIdsOf(doc: PageDocument | null | undefined): string[] {
  const ids: string[] = [];
  const walk = (node: PageNode) => {
    const id = node.attrs?.[BLOCK_ID_ATTR];
    if (isBlockId(id)) ids.push(id);
    node.content?.forEach(walk);
  };
  (doc?.content as PageNode[] | undefined)?.forEach(walk);
  return ids;
}

/** A writing space to add to a page: a paragraph `id`, `space` column widths tall, after the block `after`. */
export type WritingSpaceInsert = { after: string; id: string; space: number };

/**
 * The page with writing spaces added (an agent's handwriting: `renderInkSpec`'s `spaces`), each after the top-level
 * block that holds the block `after`, or right after a space added before it in the same list, so a chain keeps its
 * order. Null, and nothing added, when a block is not on the page, an id is taken or not a block id, or a height is
 * not a space's.
 */
export function insertWritingSpaces(doc: PageDocument, inserts: readonly WritingSpaceInsert[]): PageDocument | null {
  const top = [...(doc.content ?? [])];
  const topOf = new Map<string, number>();
  top.forEach((node, index) => {
    for (const id of blockIdsOf({ type: "doc", content: [node] } as PageDocument)) topOf.set(id, index);
  });
  const added = top.map(() => [] as PageNode[]);
  const placed = new Map<string, number>();
  for (const insert of inserts) {
    const height = spaceHeight(insert.space);
    if (!isBlockId(insert.id) || topOf.has(insert.id) || placed.has(insert.id) || height === null) return null;
    const chained = placed.get(insert.after);
    const bucket = chained ?? topOf.get(insert.after);
    if (bucket === undefined) return null;
    const list = added[bucket]!;
    const at = chained === undefined ? list.length : list.findIndex((node) => node.attrs?.[BLOCK_ID_ATTR] === insert.after) + 1;
    list.splice(at, 0, { type: "paragraph", attrs: { [BLOCK_ID_ATTR]: insert.id, [SPACE_ATTR]: height } });
    placed.set(insert.id, bucket);
  }
  return { ...doc, content: top.flatMap((node, index) => [node, ...added[index]!]) };
}

/** Whether two id lists hold the same ids, in any order. */
export function sameBlockIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id)) && set.size === new Set(b).size;
}

// ── Matching a whole-document write to the stored blocks ────────────────────

/** Past this many cells, an unmatched stretch is paired in order without a longest common subsequence. */
const MAX_CELLS = 250_000;

const INK = new Set<string>(INK_ATTRS);

/** Attributes without the ink ones and without null values, sorted; null when none are left. */
function attrsKey(attrs: Record<string, unknown>): string | null {
  const names = Object.keys(attrs)
    .filter((name) => attrs[name] !== null && attrs[name] !== undefined && !INK.has(name))
    .sort();
  return names.length ? `{${names.map((name) => `${JSON.stringify(name)}:${key(attrs[name])}`).join(",")}}` : null;
}

/**
 * A block's content without its ink attributes, with sorted keys and without null attributes or
 * empty lists: the database, the editor and the assistant write the same block differently.
 */
function key(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(key).join(",")}]`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const name of Object.keys(record).sort()) {
    const item = record[name];
    if (item === null || item === undefined) continue;
    let text: string | null;
    if (name === "attrs" && typeof item === "object" && !Array.isArray(item)) text = attrsKey(item as Record<string, unknown>);
    else if ((name === "content" || name === "marks") && Array.isArray(item) && item.length === 0) text = null;
    else text = key(item);
    if (text !== null) parts.push(`${JSON.stringify(name)}:${text}`);
  }
  return `{${parts.join(",")}}`;
}

/** Blocks of these types are the same block in a whole-document write: "turn into heading" keeps its ink. */
const kin = (a: string, b: string) => a === b || ((a === "paragraph" || a === "heading") && (b === "paragraph" || b === "heading"));

const textOf = (node: PageNode): string => (node.type === "text" ? (node.text ?? "") : (node.content ?? []).map(textOf).join(" "));

/** Whether two texts share at least 60% of their letter pairs (Dice), spaces and punctuation aside. */
function letterKin(x: string, y: string): boolean {
  const pairs = (text: string) => {
    const letters = Array.from(text.replace(/[^\p{L}\p{N}]+/gu, ""));
    const counts = new Map<string, number>();
    for (let index = 0; index + 1 < letters.length; index += 1) {
      const pair = letters[index]! + letters[index + 1]!;
      counts.set(pair, (counts.get(pair) ?? 0) + 1);
    }
    return { counts, total: Math.max(0, letters.length - 1) };
  };
  const a = pairs(x);
  const b = pairs(y);
  if (!a.total || !b.total) return false;
  let shared = 0;
  for (const [pair, count] of a.counts) shared += Math.min(count, b.counts.get(pair) ?? 0);
  return (2 * shared) / (a.total + b.total) >= 0.6;
}

/** A block's words and how often each occurs, in lower case. */
function wordCounts(node: PageNode): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of textOf(node).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/**
 * Pairs the blocks of a changed stretch that are most likely the same block, in order: blocks of
 * a kind, scored by the words they share, so an edited paragraph pairs with itself rather than with
 * the empty line before it. Past 10,000 pairs to weigh, each block pairs with the next one that keeps
 * its words.
 */
function pairChanged(a: readonly PageNode[], b: readonly PageNode[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  const left = a.map(wordCounts);
  const right = b.map(wordCounts);
  const leftText = a.map((node) => textOf(node).toLowerCase());
  const rightText = b.map((node) => textOf(node).toLowerCase());
  const sameBlock = (i: number, j: number) => key(a[i]) === key(b[j]);
  // As page-merge's kinship: blocks of a kind pair when the incoming one keeps at least half the stored one's
  // words, wherever they are (an edit at both ends of a sentence keeps the id), or when the stored one has
  // none (an empty line typed into). An id never moves to unrelated words.
  const score = (i: number, j: number) => {
    if (!kin(a[i]!.type, b[j]!.type)) return 0;
    if (sameBlock(i, j)) return 12;
    const stored = left[i]!;
    const incoming = right[j]!;
    let total = 0;
    let other = 0;
    let shared = 0;
    for (const count of stored.values()) total += count;
    for (const [word, count] of incoming) {
      other += count;
      shared += Math.min(count, stored.get(word) ?? 0);
    }
    // An empty stored block (a blank line typed into) pairs with text only when nothing else could: one
    // block on each side. Never an empty writing space: text never takes a space, so its id would leave
    // the space's ink on a line that is not it.
    if (!total) return a.length === 1 && b.length === 1 && !(other && spaceHeight(a[i]!.attrs?.[SPACE_ATTR]) !== null) ? 2 : 0;
    if (shared / total >= 0.5) return 2 + Math.floor((9 * shared) / Math.max(total, other));
    // A typo in a short line, or writing without spaces (Chinese, Japanese): close by its letters.
    return letterKin(leftText[i]!, rightText[j]!) ? 2 : 0;
  };
  if (a.length * b.length > 10_000) {
    let i = 0;
    for (let j = 0; j < b.length && i < a.length; j += 1) {
      let k = i;
      while (k < a.length && !score(k, j)) k += 1;
      if (k === a.length) continue;
      pairs.push([k, j]);
      i = k + 1;
    }
    return pairs;
  }
  const width = b.length + 1;
  const best = new Int32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const value = score(i, j);
      best[i * width + j] = Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!, value ? value + best[(i + 1) * width + j + 1]! : 0);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const value = score(i, j);
    if (value && best[i * width + j] === value + best[(i + 1) * width + j + 1]!) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (best[(i + 1) * width + j] === best[i * width + j]) i += 1;
    else j += 1;
  }
  return pairs;
}

/**
 * Pairs `incoming` blocks with `stored` blocks in order: equal blocks by longest common
 * subsequence, then, within each changed stretch, by `pairChanged` (an edited paragraph keeps its
 * id; the first half of a split keeps it). Never by text alone, so empty paragraphs and writing
 * spaces pair by position. Returns, per incoming index, the stored
 * index and whether the two are equal.
 */
function pairBlocks(stored: readonly PageNode[], incoming: readonly PageNode[]): Array<{ from: number; equal: boolean } | null> {
  const a = stored.map((node) => key(node));
  const b = incoming.map((node) => key(node));
  const pairs: Array<{ from: number; equal: boolean } | null> = incoming.map(() => null);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    pairs[start] = { from: start, equal: true };
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    pairs[endB] = { from: endA, equal: true };
  }
  const n = endA - start;
  const m = endB - start;
  const pairStretch = (a0: number, a1: number, b0: number, b1: number) => {
    for (const [i, j] of pairChanged(stored.slice(a0, a1), incoming.slice(b0, b1))) pairs[b0 + j] = { from: a0 + i, equal: false };
  };
  if (!n || !m) return pairs;
  if (n * m > MAX_CELLS) {
    pairStretch(start, endA, start, endB);
    return pairs;
  }
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  let openA = -1;
  let openB = -1;
  const close = () => {
    if (openA < 0) return;
    pairStretch(start + openA, start + i, start + openB, start + j);
    openA = -1;
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      close();
      pairs[start + j] = { from: start + i, equal: true };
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
  return pairs;
}

const has = (attrs: Record<string, unknown> | undefined, name: string) => Boolean(attrs) && Object.prototype.hasOwnProperty.call(attrs, name);

/**
 * `node` with each ink attribute it lacks (the key is absent, not null) taken from `from`. With
 * `deep`, the two are the same block apart from ink attributes, so their children are walked
 * together too.
 */
function carry(node: PageNode, from: PageNode, deep: boolean): PageNode {
  let attrs = node.attrs;
  for (const name of INK_ATTRS) {
    const value = from.attrs?.[name];
    if (has(attrs, name) || value === null || value === undefined) continue;
    // A writing space is never carried onto a block with text: a paragraph typed over a space is a new one.
    if (name === SPACE_ATTR && (node.type !== "paragraph" || node.content?.length)) continue;
    attrs = { ...attrs, [name]: value };
  }
  let content = node.content;
  if (deep && content && from.content && content.length === from.content.length) {
    const next = content.map((child, index) => carry(child, from.content![index]!, true));
    if (next.some((child, index) => child !== content![index])) content = next;
  }
  if (attrs === node.attrs && content === node.content) return node;
  return { ...node, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) };
}

// ── Duplicates ──────────────────────────────────────────────────────────────

const isEmptyLine = (type: string, empty: boolean) => empty && (type === "paragraph" || type === "heading");

/**
 * Top-level blocks that give their id to the next block: an empty line directly followed by a
 * copy of its id with text in it. Enter at the start of a line leaves the empty half first, and
 * the words (and their ink) keep their id. Any other later copy of an id is the one renamed.
 */
type Top = { id: unknown; empty: boolean; space?: number | null };

/**
 * A top-level copy being renamed that is half of a split writing space: the half that keeps the id keeps
 * the room, so a space split in the middle is not two spaces (the editor copies every attribute there).
 */
function splitSpace(tops: readonly Top[], index: number, yielding: ReadonlySet<number>): boolean {
  const here = tops[index];
  if (!here || !isBlockId(here.id) || !here.space) return false;
  const twin = yielding.has(index) ? tops[index + 1] : tops[index - 1];
  return Boolean(twin && twin.id === here.id && twin.space);
}

function yieldingBlocks(tops: ReadonlyArray<Top>): Set<number> {
  const yielding = new Set<number>();
  for (let index = 0; index + 1 < tops.length; index += 1) {
    const here = tops[index]!;
    const next = tops[index + 1]!;
    if (isBlockId(here.id) && here.id === next.id && here.empty && !next.empty) yielding.add(index);
  }
  return yielding;
}

type Summary = { ids: readonly string[]; clean: boolean; spaceInside: boolean };
const NOTHING: Summary = { ids: [], clean: true, spaceInside: false };
/** ProseMirror nodes never change, so a block's summary is kept for as long as the block is. */
const summaries = new WeakMap<object, Summary>();

/** The ids in a block, at any depth, and whether it holds no malformed id or space. */
function summarize(node: BlockNode): Summary {
  const cached = summaries.get(node);
  if (cached) return cached;
  const id = node.attrs[BLOCK_ID_ATTR];
  const space = node.attrs[SPACE_ATTR];
  if (node.isLeaf && (id === undefined || id === null) && (space === undefined || space === null)) return NOTHING;
  const ids: string[] = [];
  let clean = true;
  if (isBlockId(id)) ids.push(id);
  else if (id !== undefined && id !== null) clean = false;
  if (space !== undefined && space !== null && spaceHeight(space) !== space) clean = false;
  // A space below the top level (a space turned into a list, pasted into a quote) is not one: it is cleared.
  let spaceInside = false;
  if (!node.isLeaf) {
    node.forEach((child) => {
      const inner = summarize(child);
      if (inner.ids.length) ids.push(...inner.ids);
      if (!inner.clean) clean = false;
      const childSpace = child.attrs[SPACE_ATTR];
      if (inner.spaceInside || (childSpace !== undefined && childSpace !== null)) spaceInside = true;
    });
  }
  const summary = { ids, clean, spaceInside };
  summaries.set(node, summary);
  return summary;
}

/**
 * Whether a document already follows the rules: every top-level block that has the attribute has
 * an id, no id is used twice, nothing is malformed. Typing changes one block, so this costs about
 * one look per top-level block on each keystroke.
 */
function followsRules(doc: BlockNode): boolean {
  const seen = new Set<string>();
  let ok = true;
  doc.forEach((top) => {
    if (!ok) return;
    if (Object.prototype.hasOwnProperty.call(top.attrs, BLOCK_ID_ATTR) && !isBlockId(top.attrs[BLOCK_ID_ATTR])) {
      ok = false;
      return;
    }
    const summary = summarize(top);
    if (!summary.clean || summary.spaceInside) ok = false;
    for (const id of summary.ids) {
      if (seen.has(id)) ok = false;
      seen.add(id);
    }
  });
  return ok;
}

/** The parts of a ProseMirror node `blockAttrChanges` reads; hub-api's and hub-web's nodes both fit. */
export type BlockNode = {
  readonly attrs: Readonly<Record<string, unknown>>;
  readonly type: { readonly name: string };
  readonly isLeaf: boolean;
  readonly childCount: number;
  forEach(callback: (child: BlockNode, offset: number, index: number) => void): void;
};

export type BlockAttrChange = { pos: number; attr: typeof BLOCK_ID_ATTR | typeof SPACE_ATTR; value: string | number | null };

/**
 * The attribute changes that make a ProseMirror document follow the rules `normalizeBlocks` keeps
 * (unique ids, an id on every top-level block, valid spaces), as positions for `AttrStep`s. Only
 * node types whose schema has the attribute are touched, so a schema without it gets none.
 */
export function blockAttrChanges(doc: BlockNode, options: { newId?: () => string; name?: (index: number) => boolean } = {}): BlockAttrChange[] {
  if (followsRules(doc)) return [];
  const newId = options.newId ?? newBlockId;
  const tops: Top[] = [];
  const taken = new Set<string>();
  const collect = (node: BlockNode) => {
    const id = node.attrs[BLOCK_ID_ATTR];
    if (isBlockId(id)) taken.add(id);
    if (!node.isLeaf) node.forEach(collect);
  };
  doc.forEach((node) => {
    tops.push({ id: node.attrs[BLOCK_ID_ATTR], empty: isEmptyLine(node.type.name, node.childCount === 0), space: spaceHeight(node.attrs[SPACE_ATTR]) });
    collect(node);
  });
  const yielding = yieldingBlocks(tops);
  const fresh = () => {
    let id = newId();
    while (taken.has(id) || !isBlockId(id)) id = newBlockId();
    taken.add(id);
    return id;
  };
  const seen = new Set<string>();
  const changes: BlockAttrChange[] = [];
  const visit = (node: BlockNode, pos: number, top: boolean, index: number) => {
    let spaceGone = false;
    if (Object.prototype.hasOwnProperty.call(node.attrs, BLOCK_ID_ATTR)) {
      const id = node.attrs[BLOCK_ID_ATTR];
      if (isBlockId(id) && !seen.has(id) && !yielding.has(index)) seen.add(id);
      else if (top && (isBlockId(id) || !options.name || options.name(index))) {
        const made = fresh();
        seen.add(made);
        changes.push({ pos, attr: BLOCK_ID_ATTR, value: made });
        if (splitSpace(tops, index, yielding)) {
          changes.push({ pos, attr: SPACE_ATTR, value: null });
          spaceGone = true;
        }
      } else if (!top && id !== null && id !== undefined) changes.push({ pos, attr: BLOCK_ID_ATTR, value: null });
    }
    if (!spaceGone && Object.prototype.hasOwnProperty.call(node.attrs, SPACE_ATTR)) {
      const space = node.attrs[SPACE_ATTR];
      if (space !== null && space !== undefined) {
        const height = top ? spaceHeight(space) : null;
        if (height !== space) changes.push({ pos, attr: SPACE_ATTR, value: height });
      }
    }
    if (!node.isLeaf) node.forEach((child, offset) => visit(child, pos + 1 + offset, false, -1));
  };
  doc.forEach((node, offset, index) => visit(node, offset, true, index));
  return changes;
}

// ── The normaliser ──────────────────────────────────────────────────────────

export type NormalizedBlocks = {
  doc: PageDocument;
  /** Whether anything was added, renamed or carried over. */
  changed: boolean;
  /** Every block id in the result, at any depth. */
  ids: string[];
};

/**
 * The document every page write stores. With `previous` (the stored document, or several in order: the
 * live page, then the stored copy), a write that arrives without the ink attributes gets them back from the
 * blocks it pairs with, from the first source each block pairs in.
 * Then ids are made unique in document order (a later copy is renamed at the top level and
 * loses its id below it), each top-level block without an id gets one, and `space` is kept to
 * paragraphs with a valid height. The input is never changed.
 */
export function normalizeBlocks(
  incoming: PageDocument,
  options: { previous?: PageDocument | null | ReadonlyArray<PageDocument | null | undefined>; newId?: () => string } = {},
): NormalizedBlocks {
  const newId = options.newId ?? newBlockId;
  let blocks = (incoming.content ?? []) as PageNode[];
  let changed = false;

  // Carried from each source in turn (the live page, then the stored copy): a block takes its ink attributes
  // from the first source it pairs with.
  const sources = Array.isArray(options.previous) ? options.previous : [options.previous as PageDocument | null | undefined];
  const done = new Set<number>();
  for (const source of sources) {
    const stored = (source?.content ?? []) as PageNode[];
    if (!stored.length || !blocks.length || !blocks.some((node, index) => !done.has(index) && INK_ATTRS.some((name) => !has(node.attrs, name)))) continue;
    const pairs = pairBlocks(stored, blocks);
    const next = blocks.map((node, index) => {
      const pair = pairs[index];
      if (!pair || done.has(index)) return node;
      done.add(index);
      return carry(node, stored[pair.from]!, pair.equal);
    });
    if (next.some((node, index) => node !== blocks[index])) {
      blocks = next;
      changed = true;
    }
  }

  const tops: Top[] = blocks.map((node) => ({ id: node.attrs?.[BLOCK_ID_ATTR], empty: isEmptyLine(node.type, !node.content?.length), space: spaceHeight(node.attrs?.[SPACE_ATTR]) }));
  const yielding = yieldingBlocks(tops);
  const seen = new Set<string>();
  // Ids already in the document are kept by their first copy; new ones must not take any of them.
  const taken = new Set(blockIdsOf({ type: "doc", content: blocks } as PageDocument));
  const fresh = () => {
    let id = newId();
    while (taken.has(id) || !isBlockId(id)) id = newBlockId();
    taken.add(id);
    return id;
  };
  const visit = (node: PageNode, top: boolean, index = -1): PageNode => {
    let attrs = node.attrs;
    const set = (name: string, value: unknown) => {
      attrs = { ...attrs, [name]: value };
    };
    // An empty ink attribute is not stored: no key reads the same, and pages stay small.
    const drop = (name: string) => {
      if (!has(attrs, name)) return;
      const { [name]: _dropped, ...rest } = attrs!;
      attrs = Object.keys(rest).length ? rest : undefined;
    };
    const id = attrs?.[BLOCK_ID_ATTR];
    if (isBlockId(id) && !seen.has(id) && !yielding.has(index)) seen.add(id);
    else if (top) {
      const made = fresh();
      seen.add(made);
      set(BLOCK_ID_ATTR, made);
      if (splitSpace(tops, index, yielding)) drop(SPACE_ATTR);
    } else drop(BLOCK_ID_ATTR);
    if (has(attrs, SPACE_ATTR)) {
      const height = top && node.type === "paragraph" ? spaceHeight(attrs![SPACE_ATTR]) : null;
      if (height === null) drop(SPACE_ATTR);
      else if (height !== attrs![SPACE_ATTR]) set(SPACE_ATTR, height);
    }
    let content = node.content;
    if (content?.length) {
      const next = content.map((child) => visit(child, false));
      if (next.some((child, index) => child !== content![index])) content = next;
    }
    if (attrs === node.attrs && content === node.content) return node;
    const { attrs: _old, ...rest } = node;
    return { ...rest, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) };
  };
  const visited = blocks.map((node, index) => visit(node, true, index));
  if (visited.some((node, index) => node !== blocks[index])) {
    blocks = visited;
    changed = true;
  }
  const doc = changed ? ({ ...incoming, content: blocks } as PageDocument) : incoming;
  return { doc, changed, ids: [...seen] };
}
