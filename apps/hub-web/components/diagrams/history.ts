/** Steps of the same kind this close together are one undo step: a word typed, a title, a run of nudges. */
export const MERGE_MS = 1500;
const LIMIT = 200;

export type StepKind = "typing" | "title" | "nudge";

/**
 * One undo history for the diagram text pane and the canvas. Each entry is the whole text before
 * a change, so undo restores exactly what was there, comments included.
 */
export class EditHistory {
  private undos: string[] = [];
  private redos: string[] = [];
  private last: { kind: StepKind | null; at: number } = { kind: null, at: 0 };

  /** The text before a change. A change of the same kind soon after the last one joins its step. */
  record(previous: string, kind: StepKind | null, now = Date.now()): void {
    const last = this.last;
    this.last = { kind, at: now };
    if (kind && last.kind === kind && now - last.at < MERGE_MS) return;
    this.undos.push(previous);
    if (this.undos.length > LIMIT) this.undos.shift();
    this.redos = [];
  }

  /** The text to go back to, or null when there is none. `current` becomes the redo. */
  undo(current: string): string | null {
    const source = this.undos.pop();
    if (source == null) return null;
    this.redos.push(current);
    this.last = { kind: null, at: 0 };
    return source;
  }

  redo(current: string): string | null {
    const source = this.redos.pop();
    if (source == null) return null;
    this.undos.push(current);
    this.last = { kind: null, at: 0 };
    return source;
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
