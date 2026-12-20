/** What a hold changed on this computer that outlives the process: written before the change, undone from disk. */
export type MutedOutput = { id: string; name: string };
export type Journal = {
  version: 1;
  /** The runtime that made the changes. */
  pid: number;
  startedAt: string;
  /** macOS: Ensemble set `pmset -a disablesleep 1`. */
  disableSleep?: boolean;
  /** Windows: the power plan's lid action before Ensemble set "do nothing". */
  lidAction?: { scheme: string; ac: number; dc: number };
  /** An earlier record could not be read: the undo also puts back safe defaults. */
  unknown?: boolean;
  /** Outputs Ensemble muted (each was on before), and the tool that did it. */
  muted?: Muted;
};
export type MuteTool = "osascript" | "pactl" | "wpctl" | "windows";

export type LidState = { closed: boolean | null; docked: boolean | null };
export type Battery = { percent: number | null; onBattery: boolean | null };

/** `ok`: idle sleep is held. `lidHeld`: a closed lid is held too. */
export type HoldStart = { ok: boolean; lidHeld: boolean; problem: string | null };
export type Muted = { by: MuteTool; outputs: MutedOutput[] };

export interface AwakePlatform {
  readonly os: "darwin" | "linux" | "win32";
  /**
   * Holds idle sleep, and lid close when `lid`, until `stop`. A change that outlives this process is passed to `record`
   * (which writes it to disk) before it is made.
   */
  start(input: { lid: boolean; record: (change: Partial<Journal>) => Promise<void> }): Promise<HoldStart>;
  /** Whether the hold is still in place; puts back what something else undid. Returns a problem, or null. */
  check(input: { lid: boolean; record: (change: Partial<Journal>) => Promise<void> }): Promise<string | null>;
  /** Ends the process-bound part of the hold. Recorded changes are undone by `restore`. */
  stop(): Promise<void>;
  /** Undoes recorded changes. True when everything was put back. */
  restore(journal: Journal): Promise<boolean>;
  /** The record of changes could not be read: put the system's sleep settings back to safe defaults. */
  restoreDefaults(): Promise<boolean>;
  /** The same undo as a POSIX shell script for the guard, or null where the guard does not use one. */
  restoreScript(journal: Journal): string | null;
  /** macOS: the one-time admin setup lid close needs is in place. Elsewhere true. */
  lidReady(): Promise<boolean>;
  lid(): Promise<LidState>;
  battery(): Promise<Battery>;
  /** Too hot by this system's own measure; null when it cannot tell. */
  hot(): Promise<boolean | null>;
  /** Mutes every output that is on, passing them to `record` first; returns them. Null when sound cannot be muted here. */
  mute(record: (muted: Muted) => Promise<void>): Promise<Muted | null>;
  /** Turns sound back on for the outputs Ensemble muted that are still muted. */
  unmute(muted: Muted): Promise<void>;
  /** Puts the computer to sleep now. */
  sleepNow(): Promise<void>;
  /** After a hold ends with the lid closed: let the computer's own lid behaviour happen. */
  afterRelease(input: { lid: LidState; journal: Journal | null; onBattery: boolean | null }): Promise<void>;
}
