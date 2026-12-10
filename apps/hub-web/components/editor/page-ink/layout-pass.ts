import { StepMap } from "@tiptap/pm/transform";
import type { Transaction } from "@tiptap/pm/state";

/**
 * What changed on the page since the frame last laid its ink out: the document ranges edits touched (mapped
 * through later edits), whether a change touched blocks without mapping anything (an attribute step) or the
 * page was resized (`full`), and whether the edits were this person's (`local`) or others' (`remote`).
 */
export type Dirty = { full: boolean; ranges: Array<[number, number]>; local: boolean; remote: boolean };

export const freshDirty = (full = false): Dirty => ({ full, ranges: [], local: false, remote: false });

/** Adds a transaction's edits to `dirty`. */
export function noteTransaction(dirty: Dirty, transaction: Transaction): void {
  dirty.ranges = dirty.ranges.map(([from, to]) => [transaction.mapping.map(from, -1), transaction.mapping.map(to, 1)]);
  transaction.mapping.maps.forEach((map, index) => {
    map.forEach((_oldStart, _oldEnd, start, end) => {
      let from = start;
      let to = end;
      for (const later of transaction.mapping.maps.slice(index + 1)) {
        from = later.map(from, -1);
        to = later.map(to, 1);
      }
      dirty.ranges.push([from, to]);
    });
  });
  // An attribute step maps nothing: the block it changed is touched all the same.
  if (!transaction.mapping.maps.some((map) => map !== StepMap.empty)) dirty.full = true;
  if (transaction.getMeta("collab$")) dirty.remote = true;
  else dirty.local = true;
}

/** Whether an edit since the last layout touched this block (its marks are looked for again, not moved with it). */
export function touched(dirty: Dirty, block: { pos: number; node: { nodeSize: number } }): boolean {
  return dirty.full || dirty.ranges.some(([from, to]) => from <= block.pos + block.node.nodeSize && to >= block.pos);
}

/**
 * One layout pass per task: block positions and boxes are read once however many strokes ask. Only the frame's
 * own pass (`take`, once an animation frame after changes) takes what changed and starts the record afresh.
 * Anything else that places ink in between (a stroke ending, Show, a stroke arriving from someone else) `read`s
 * it and leaves it for that pass, so marks in an edited block are still looked for again there rather than
 * moved with their block's box.
 */
export class LayoutPasses<P> {
  private dirty = freshDirty(true);
  private current: { pass: P; took: boolean } | null = null;

  constructor(private readonly make: (dirty: Dirty) => P | null) {}

  note(transaction: Transaction): void {
    noteTransaction(this.dirty, transaction);
  }

  /** Ranges of the document laid out anew without an edit (others' carets, which can move where a line wraps). */
  touch(ranges: ReadonlyArray<[number, number]>): void {
    this.dirty.ranges.push(...ranges);
  }

  /** The page's size changed: every mark is looked for again. */
  noteResize(): void {
    this.dirty.full = true;
  }

  /** Ink changed the page itself (a block named, a space grown): the next placement reads the layout again. */
  invalidate(): void {
    this.current = null;
  }

  /** What changed since the last `take`, for a look at it. */
  peek(): Readonly<Dirty> {
    return this.dirty;
  }

  /** This task's pass, seeing what changed so far without taking it. */
  read(): P | null {
    return this.current ? this.current.pass : this.open(false);
  }

  /** The frame's own pass: it takes what changed since the last one. */
  take(): P | null {
    return this.current?.took ? this.current.pass : this.open(true);
  }

  private open(take: boolean): P | null {
    const dirty = this.dirty;
    const pass = this.make(take ? dirty : { ...dirty, ranges: [...dirty.ranges] });
    if (!pass) return null;
    if (take) this.dirty = freshDirty();
    this.current = { pass, took: take };
    queueMicrotask(() => {
      if (this.current?.pass === pass) this.current = null;
    });
    return pass;
  }
}
