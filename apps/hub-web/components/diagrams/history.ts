/** Steps of the same kind this close together are one undo step: a word typed, a title, a run of nudges. */
export const MERGE_MS = 1500;
const LIMIT = 200;

export type StepKind = "typing" | "title" | "nudge";

/**
 * One step: the whole text before it (null when the step changed no text), and how many ink steps it holds.
 * The ink layer keeps what its steps changed (`useInk().undoInk`); a text step can carry ink that moved with it
 * (free ink inside a group's frame when the frame is dragged).
 */
type Entry = { text: string | null; ink: number };

/**
 * One undo history for the diagram text pane, the canvas, and the ink drawn on it. A text entry is the whole
 * text before a change, so undo restores exactly what was there, comments included; ink only marks where its
 * steps fall among them.
 */
export class EditHistory {
  private undos: Entry[] = [];
  private redos: Entry[] = [];
  private last: { kind: StepKind | null; at: number } = { kind: null, at: 0 };
  /** The entry the next ink step joins (`joinInk`), when it is still the latest. */
  private joining: Entry | null = null;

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
    this.push({ text: previous, ink: 0 });
  }

  /** The ink layer recorded a step (a stroke, an erase, a move). */
  recordInk(): void {
    const joined = this.joining;
    this.joining = null;
    if (joined && this.undos[this.undos.length - 1] === joined) {
      joined.ink += 1;
      return;
    }
    this.last = { kind: null, at: 0 };
    this.push({ text: null, ink: 1 });
  }

  /** The next ink step belongs to the latest step (ink a canvas edit carried along): one undo for both. */
  joinInk(): void {
    this.joining = this.undos[this.undos.length - 1] ?? null;
  }

  /** The edit that carried ink is done: later ink steps are their own. */
  endJoin(): void {
    this.joining = null;
  }

  private push(entry: Entry): void {
    this.joining = null;
    this.undos.push(entry);
    if (this.undos.length > LIMIT) this.undos.shift();
    this.redos = [];
  }

  /**
   * The text to go back to, or null when there is none or the step was ink only: then `ink` undid it. `current`
   * becomes the redo. An ink step the layer no longer has (or that changes nothing now) is passed over. An ink
   * step the layer refuses (its ink can be sent nowhere now) stops the undo: it and what is under it stay.
   */
  undo(current: string, ink?: () => boolean | "refused"): string | null {
    return this.move(this.undos, this.redos, current, ink);
  }

  redo(current: string, ink?: () => boolean | "refused"): string | null {
    return this.move(this.redos, this.undos, current, ink);
  }

  private move(from: Entry[], to: Entry[], current: string, ink?: () => boolean | "refused"): string | null {
    this.last = { kind: null, at: 0 };
    this.joining = null;
    for (let entry = from.pop(); entry !== undefined; entry = from.pop()) {
      let moved = 0;
      for (let i = 0; i < entry.ink; i += 1) {
        const done = ink?.();
        if (done === "refused") {
          // The ink steps taken so far are one entry on the other stack; the rest of this one waits, its text with it.
          if (moved) to.push({ text: null, ink: moved });
          from.push({ text: entry.text, ink: entry.ink - i });
          return null;
        }
        if (done) moved += 1;
      }
      if (entry.text !== null) {
        to.push({ text: current, ink: moved });
        return entry.text;
      }
      if (moved) {
        to.push({ text: null, ink: moved });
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
