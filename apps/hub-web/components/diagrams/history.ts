/** Steps of the same kind this close together are one undo step: a word typed, a title, a run of nudges. */
export const MERGE_MS = 1500;
const LIMIT = 200;

export type StepKind = "typing" | "title" | "nudge";

/** Ink's place in the history: the ink layer keeps what its step changed (`useInk().undoInk`). */
const INK: unique symbol = Symbol("ink");
type Entry = string | typeof INK;

/**
 * One undo history for the diagram text pane, the canvas, and the ink drawn on it. A text entry is the whole
 * text before a change, so undo restores exactly what was there, comments included; an ink entry only marks
 * where an ink step falls among them.
 */
export class EditHistory {
  private undos: Entry[] = [];
  private redos: Entry[] = [];
  private last: { kind: StepKind | null; at: number } = { kind: null, at: 0 };

  get canUndo(): boolean {
    return this.undos.length > 0;
  }

  get canRedo(): boolean {
    return this.redos.length > 0;
  }

  /** The text before a change. A change of the same kind soon after the last one joins its step. */
  record(previous: string, kind: StepKind | null, now = Date.now()): void {
    const last = this.last;
    this.last = { kind, at: now };
    if (kind && last.kind === kind && now - last.at < MERGE_MS) return;
    this.push(previous);
  }

  /** The ink layer recorded a step (a stroke, an erase, a move). */
  recordInk(): void {
    this.last = { kind: null, at: 0 };
    this.push(INK);
  }

  private push(entry: Entry): void {
    this.undos.push(entry);
    if (this.undos.length > LIMIT) this.undos.shift();
    this.redos = [];
  }

  /**
   * The text to go back to, or null when there is none or the step was ink's: then `ink` undid it. `current`
   * becomes the redo. An ink step the layer no longer has (its page was read again whole) is passed over.
   */
  undo(current: string, ink?: () => boolean): string | null {
    return this.move(this.undos, this.redos, current, ink);
  }

  redo(current: string, ink?: () => boolean): string | null {
    return this.move(this.redos, this.undos, current, ink);
  }

  private move(from: Entry[], to: Entry[], current: string, ink?: () => boolean): string | null {
    this.last = { kind: null, at: 0 };
    for (let entry = from.pop(); entry !== undefined; entry = from.pop()) {
      if (entry !== INK) {
        to.push(current);
        return entry;
      }
      if (ink?.()) {
        to.push(INK);
        return null;
      }
    }
    return null;
  }
}

/** How long to wait before saving again after a failed save: 2 s, doubling, at most 30 s. */
export function retryDelay(failures: number): number {
  return Math.min(30_000, 2_000 * 2 ** Math.max(0, failures - 1));
}

/**
 * After a save returns: the version to keep, and whether the editor is clean. It is clean only
 * when nothing changed while the save was in flight: the text is the text sent, and the version is
 * still the one it was sent against. The check runs before the new version is kept.
 */
export function afterSave(current: { text: string; version: number }, saved: { source: string; sentVersion: number; version: number }): { version: number; caughtUp: boolean } {
  const caughtUp = current.text === saved.source && current.version === saved.sentVersion;
  return { version: saved.version, caughtUp };
}
