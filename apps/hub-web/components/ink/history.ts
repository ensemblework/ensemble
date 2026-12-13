import { isTombstone } from "@ensemble/drawing";
import type { DrawingElement, InkElement } from "./element";

export type FieldPatch = Readonly<Record<string, unknown>>;

/**
 * One element's change inside an undo step: only the fields the step changed, before and after (a move:
 * `x`, `y`, `points`, `width`, `height`, `customData`; a recolour: `strokeColor`; drawing or erasing:
 * `isDeleted`). `live` is the element as it was while it existed, to rebuild it from a tombstone.
 */
export type InkChange = { frameId: string; id: string; before: FieldPatch; after: FieldPatch; live: DrawingElement };
export type InkStep = readonly InkChange[];

const UNTRACKED = new Set(["version", "versionNonce", "updated"]);

export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The change one write makes to one element, or null when it changes nothing undo cares about. */
export function changeOf(frameId: string, previous: InkElement | undefined, next: InkElement): InkChange | null {
  const live = (isTombstone(next) ? previous : next) as DrawingElement | undefined;
  if (!live || isTombstone(live)) return null;
  if (!previous) return { frameId, id: next.id, before: { isDeleted: true }, after: { isDeleted: next.isDeleted }, live };
  if (previous.isDeleted !== next.isDeleted) return { frameId, id: next.id, before: { isDeleted: previous.isDeleted }, after: { isDeleted: next.isDeleted }, live };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const a = previous as unknown as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (UNTRACKED.has(key) || same(a[key], b[key])) continue;
    before[key] = a[key];
    after[key] = b[key];
  }
  return Object.keys(after).length ? { frameId, id: next.id, before, after, live } : null;
}

const LIMIT = 200;

/**
 * Undo and redo for the person's own ink edits. Remote edits never enter it. Undoing applies the step's
 * old field values to the element as it is now, as a new version: a collaborator's later change to other
 * fields stays, and ink someone else erased stays erased.
 */
export class InkHistory {
  private done: InkStep[] = [];
  private undone: InkStep[] = [];

  /**
   * `left` hears the frames that steps leaving the history mentioned (the oldest past the limit, redo steps a new
   * step clears, a step dropped because it changed nothing), so a frame undo was keeping can be let go.
   */
  constructor(private readonly left?: (frameIds: ReadonlySet<string>) => void) {}

  private leave(steps: readonly InkStep[]): void {
    if (!this.left || !steps.length) return;
    const frameIds = new Set<string>();
    for (const step of steps) for (const change of step) frameIds.add(change.frameId);
    this.left(frameIds);
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** Steps that Undo can take back. */
  get depth(): number {
    return this.done.length;
  }

  record(step: InkStep): void {
    if (!step.length) return;
    this.done.push(step);
    const gone = this.done.length > LIMIT ? this.done.splice(0, this.done.length - LIMIT) : [];
    gone.push(...this.undone);
    this.undone = [];
    this.leave(gone);
  }

  /**
   * Forgets changes to elements that can never be saved (`ids`), or every change on a frame whose contents
   * were replaced whole (no `ids`), so undo never writes them back. Steps left empty go too.
   */
  forget(frameId: string, ids?: ReadonlySet<string>): void {
    const keep = (step: InkStep) => step.filter((change) => change.frameId !== frameId || (ids ? !ids.has(change.id) : false));
    this.done = this.done.map(keep).filter((step) => step.length > 0);
    this.undone = this.undone.map(keep).filter((step) => step.length > 0);
  }

  /** Whether any undo or redo step changes an element of this frame. */
  mentions(frameId: string): boolean {
    const touches = (step: InkStep) => step.some((change) => change.frameId === frameId);
    return this.done.some(touches) || this.undone.some(touches);
  }

  /** The step to reverse, moved to the redo list. Apply each change's `before` (or delete when null). */
  undo(): InkStep | null {
    const step = this.done.pop();
    if (!step) return null;
    this.undone.push(step);
    return step;
  }

  /** Forgets the step `undo` just moved to redo: applying it changed nothing anyone could see. */
  dropRedo(): void {
    const step = this.undone.pop();
    if (step) this.leave([step]);
  }

  /** Forgets the step `redo` just moved back to undo, for the same reason. */
  dropUndo(): void {
    const step = this.done.pop();
    if (step) this.leave([step]);
  }

  /** Puts the step `undo` just moved to redo back where it was: it could not be applied now, and waits. */
  keepUndo(): void {
    const step = this.undone.pop();
    if (step) this.done.push(step);
  }

  /** Puts the step `redo` just moved back to undo where it was, for the same reason. */
  keepRedo(): void {
    const step = this.done.pop();
    if (step) this.undone.push(step);
  }

  /** The step to apply again, moved back to the undo list. Apply each change's `after`. */
  redo(): InkStep | null {
    const step = this.undone.pop();
    if (!step) return null;
    this.done.push(step);
    return step;
  }
}
