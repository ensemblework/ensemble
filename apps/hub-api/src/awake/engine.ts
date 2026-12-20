import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import {
  AWAKE_DEFAULTS,
  awakeSummary,
  parseAwakeSettings,
  type AwakeSettings,
  type AwakeSettingsPatch,
  type AwakeStatus,
} from "@ensemble/shared-types/awake";
import { decide, EMPTY_MEMORY, shouldMute, type Decision, type PolicyMemory } from "./policy.js";
import { AwakeFiles, UNREADABLE } from "./journal.js";
import type { AwakePlatform, Battery, Journal, LidState, Muted } from "./platform.js";

export type AwakeLog = { warn: (message: string, error?: unknown) => void; info: (message: string) => void };
export type GuardControl = { install: () => Promise<boolean>; remove: () => Promise<void> };

const TICK_MS = 5_000;
const SENSOR_MS = 30_000;
const LEASE_RENEW_MS = 60_000;
const CHECK_MS = 30_000;
/** After "Sleep now", a hold is not taken again until the computer has had time to go to sleep. */
const SLEEP_PAUSE_MS = 60_000;

export type AwakeEngineOptions = {
  /** The data folder: `awake.json` and `awake/` live here. */
  appDataDir: string;
  platform: AwakePlatform;
  countRuns: () => Promise<number>;
  guard: GuardControl;
  log: AwakeLog;
  now?: () => number;
  tickMs?: number;
  /** macOS: shows the system's administrator prompt that installs the lid rule. */
  adminSetup?: () => Promise<boolean>;
};

/**
 * Keeps this computer awake while Ensemble's runs are active: decides with `policy.ts`, holds with the platform,
 * writes every lasting change to `awake/journal.json` before making it, renews the guard's lease while it holds,
 * and undoes everything when the hold ends, when the runtime stops, and at the next start after a crash.
 */
export class AwakeEngine {
  readonly files: AwakeFiles;
  private readonly settingsPath: string;
  private settings: AwakeSettings = { ...AWAKE_DEFAULTS };
  private settingsStamp = "";
  private memory: PolicyMemory = EMPTY_MEMORY;
  private decision: Decision = { memory: EMPTY_MEMORY, state: "idle", hold: false, releasedBecause: null };
  private runs = 0;
  private holding = false;
  private heldLid = false;
  private lidHeld = false;
  private unavailable = false;
  private battery: Battery = { percent: null, onBattery: null };
  private hot: boolean | null = null;
  private lidState: LidState = { closed: null, docked: null };
  private muted: Muted | null = null;
  private problem: string | null = null;
  private lidNeedsSetup = false;
  private lastSensors = 0;
  private lastLease = 0;
  private lastCheck = 0;
  private pausedUntil = 0;
  private lastSetupCheck = 0;
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  private stopped = false;

  constructor(private readonly options: AwakeEngineOptions) {
    this.files = new AwakeFiles(join(options.appDataDir, "awake"));
    this.settingsPath = join(options.appDataDir, "awake.json");
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private get platform(): AwakePlatform {
    return this.options.platform;
  }

  /** Undoes what a runtime that stopped while holding left behind, then starts checking. */
  async start(): Promise<void> {
    await this.recover();
    await this.loadSettings();
    await this.refreshLidSetup();
    this.timer = setInterval(() => void this.tick(), this.options.tickMs ?? TICK_MS);
    this.timer.unref?.();
    void this.tick();
  }

  async recover(): Promise<void> {
    const { journal, ok, found } = await this.undo();
    if (!found) return;
    this.options.log.info(`keep awake: undoing the sleep and sound changes a previous run of Ensemble${journal ? ` (pid ${journal.pid})` : ""} left`);
    if (ok) await this.files.clear();
    else this.options.log.warn("keep awake: could not undo every change a previous run left; the guard tries again");
  }

  /**
   * Undoes what the journal records. A journal that cannot be read puts back safe defaults (sleep allowed, Windows'
   * lid action Sleep) and runs the guard's script, which stays on disk until that has worked.
   */
  private async undo(): Promise<{ journal: Journal | null; ok: boolean; found: boolean }> {
    const read = await this.files.readJournal();
    if (read === null) return { journal: null, ok: true, found: false };
    if (read === UNREADABLE) {
      this.options.log.warn("keep awake: the record of changes could not be read; putting back safe sleep settings");
      const script = await this.files.runRestoreScript();
      const defaults = await this.platform.restoreDefaults().catch(() => false);
      return { journal: null, ok: script && defaults, found: true };
    }
    const restored = await this.platform.restore(read).catch(() => false);
    const defaults = read.unknown ? await this.platform.restoreDefaults().catch(() => false) : true;
    return { journal: read, ok: restored && defaults, found: true };
  }

  /** Ends the hold and puts everything back (the runtime is stopping). */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.ticking?.catch(() => undefined);
    if (this.holding) await this.release(true);
  }

  tick(): Promise<void> {
    if (this.ticking) return this.ticking;
    this.ticking = this.step()
      .catch((error: unknown) => this.options.log.warn("keep awake: a check failed", error))
      .finally(() => {
        this.ticking = null;
      });
    return this.ticking;
  }

  private async step(): Promise<void> {
    if (this.stopped) return;
    const now = this.now();
    await this.loadSettings();
    this.runs = await this.options.countRuns();
    const busy = this.settings.enabled && (this.runs > 0 || this.memory.lastBusyAt !== null);
    if (busy && now - this.lastSensors >= SENSOR_MS) {
      this.lastSensors = now;
      this.battery = await this.platform.battery().catch(() => ({ percent: null, onBattery: null }));
      this.hot = await this.platform.hot().catch(() => null);
    }
    const decision = decide(this.memory, { now, settings: this.settings, runs: this.runs, battery: this.battery, hot: this.hot, unavailable: this.unavailable });
    this.memory = decision.memory;
    this.decision = decision;
    if (decision.memory.lastBusyAt === null) this.unavailable = false;
    const hold = decision.hold && now >= this.pausedUntil;
    if (this.holding && hold && this.heldLid !== this.settings.lid) await this.release(false);
    if (hold && !this.holding) await this.apply(now);
    else if (!hold && this.holding) await this.release(true);
    if (this.holding) await this.maintain(now);
    // macOS: the lid rule may have been installed from a terminal (`ensemble awake setup`): take the hold again with it.
    if (this.lidNeedsSetup && now - this.lastSetupCheck >= CHECK_MS) {
      this.lastSetupCheck = now;
      await this.refreshLidSetup();
      if (!this.lidNeedsSetup && this.holding && !this.lidHeld) await this.release(false);
    }
  }

  private record = async (change: Partial<Journal>) => {
    await this.files.record(change, (journal) => this.platform.restoreScript(journal));
  };

  private async apply(now: number): Promise<void> {
    await this.files.renewLease(now);
    this.lastLease = now;
    const lasting = this.settings.lid || this.settings.mute;
    const guarded = lasting ? await this.options.guard.install().catch(() => false) : true;
    if (!guarded) this.options.log.warn("keep awake: the guard that undoes changes after a crash could not be set up");
    // A closed lid is held only with the guard in place where holding it changes a setting that outlives the
    // process (macOS, Windows): the guard is what puts it back after a crash. Linux's lid lock ends with the process.
    const lid = this.settings.lid && (guarded || this.platform.os === "linux");
    const started = await this.platform.start({ lid, record: this.record }).catch((error: unknown) => {
      this.options.log.warn("keep awake: the hold could not start", error);
      return { ok: false, lidHeld: false, problem: "Ensemble could not keep this computer awake." };
    });
    this.holding = true;
    this.heldLid = this.settings.lid;
    this.lidHeld = started.lidHeld;
    this.problem = started.problem;
    this.lastCheck = now;
    await this.refreshLidSetup();
    if (!started.ok) {
      this.unavailable = true;
      await this.release(false);
    }
  }

  private async maintain(now: number): Promise<void> {
    if (now - this.lastLease >= LEASE_RENEW_MS) {
      this.lastLease = now;
      await this.files.renewLease(now);
    }
    if (now - this.lastCheck >= CHECK_MS) {
      this.lastCheck = now;
      this.problem = await this.platform.check({ lid: this.heldLid && this.lidHeld, record: this.record }).catch(() => this.problem);
    }
    if (!(this.settings.mute && this.settings.lid && this.lidHeld) && !this.muted) return;
    this.lidState = await this.platform.lid().catch(() => ({ closed: null, docked: null }));
    const want = shouldMute({ hold: true, settings: this.settings, lidHeld: this.lidHeld, lidClosed: this.lidState.closed, docked: this.lidState.docked });
    if (want && !this.muted) {
      this.muted = await this.platform.mute((muted) => this.record({ muted })).catch(() => null);
    } else if (!want && this.muted) {
      await this.platform.unmute(this.muted).catch(() => undefined);
      this.muted = null;
      await this.record({ muted: undefined });
    }
  }

  private async release(afterwards: boolean): Promise<void> {
    if (this.settings.lid && this.lidHeld) this.lidState = await this.platform.lid().catch(() => this.lidState);
    if (this.muted) await this.platform.unmute(this.muted).catch(() => undefined);
    this.muted = null;
    await this.platform.stop().catch(() => undefined);
    const { journal, ok: restored } = await this.undo();
    if (restored) await this.files.clear();
    else this.options.log.warn("keep awake: could not undo every change; the guard tries again");
    this.holding = false;
    this.lidHeld = false;
    if (afterwards) await this.platform.afterRelease({ lid: this.lidState, journal, onBattery: this.battery.onBattery }).catch(() => undefined);
    this.lidState = { closed: null, docked: null };
  }

  private async refreshLidSetup(): Promise<void> {
    this.lidNeedsSetup = this.platform.os === "darwin" && this.settings.enabled && this.settings.lid && !(await this.platform.lidReady().catch(() => false));
  }

  private async loadSettings(): Promise<void> {
    const info = await stat(this.settingsPath).catch(() => null);
    const stamp = info ? `${info.mtimeMs}:${info.size}` : "none";
    if (stamp === this.settingsStamp) return;
    this.settingsStamp = stamp;
    const text = info ? await readFile(this.settingsPath, "utf8").catch(() => "") : "";
    let value: unknown = {};
    try {
      value = text ? JSON.parse(text) : {};
    } catch {
      value = {};
    }
    const before = this.settings;
    this.settings = parseAwakeSettings(value);
    if (before.lid !== this.settings.lid || before.enabled !== this.settings.enabled) await this.refreshLidSetup();
  }

  async updateSettings(patch: AwakeSettingsPatch): Promise<AwakeStatus> {
    await this.loadSettings();
    const next = parseAwakeSettings({ ...this.settings, ...patch });
    await saveAwakeSettings(this.settingsPath, next);
    // A check already under way read the old settings: one more runs with the new ones.
    await this.tick();
    await this.tick();
    if (!next.enabled && (await this.files.readJournal()) === null) await this.options.guard.remove().catch(() => undefined);
    return this.status();
  }

  /** Ends any hold and puts the computer to sleep now. */
  async sleepNow(): Promise<void> {
    this.pausedUntil = this.now() + SLEEP_PAUSE_MS;
    await this.tick();
    await this.platform.sleepNow();
  }

  /** macOS: the one-time administrator prompt that lets Ensemble hold a closed lid. */
  async setup(): Promise<AwakeStatus> {
    if (this.platform.os === "darwin" && this.options.adminSetup) {
      await this.options.adminSetup();
      await this.refreshLidSetup();
      // Take the hold again so a closed lid is covered from now on.
      if (this.holding && !this.lidHeld && !this.lidNeedsSetup) await this.release(false);
      await this.tick();
    }
    return this.status();
  }

  status(): AwakeStatus {
    const { state, releasedBecause } = this.decision;
    const shown = this.settings.enabled ? state : "off";
    return {
      settings: this.settings,
      state: shown,
      runs: this.runs,
      heldSince: this.memory.heldSince === null ? null : new Date(this.memory.heldSince).toISOString(),
      releasedBecause: shown === "released" ? releasedBecause : null,
      summary: awakeSummary({ state: shown, runs: this.runs, releasedBecause, lidNeedsSetup: this.lidNeedsSetup || (this.holding && this.settings.lid && !this.lidHeld) }),
      platform: this.platform.os,
      supported: true,
      lid: { supported: true, needsSetup: this.lidNeedsSetup, closed: this.lidState.closed },
      battery: this.battery,
      heat: { supported: this.hot !== null, hot: this.hot === true },
      muted: Boolean(this.muted?.outputs.length),
      problem: this.problem,
    };
  }
}

export async function saveAwakeSettings(path: string, settings: AwakeSettings): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, path);
}

/** A status for a runtime that does not hold sleep (another system, or the CLI's admin-only runtime). */
export function unsupportedStatus(input: { settings: AwakeSettings; platform: string; reason?: string }): AwakeStatus {
  return {
    settings: input.settings,
    state: input.settings.enabled ? "idle" : "off",
    runs: 0,
    heldSince: null,
    releasedBecause: null,
    summary: input.reason ?? (input.settings.enabled ? "Idle" : "Keep awake is off"),
    platform: input.platform,
    supported: false,
    lid: { supported: false, needsSetup: false, closed: null },
    battery: { percent: null, onBattery: null },
    heat: { supported: false, hot: false },
    muted: false,
    problem: null,
  };
}

export function currentUser(): string {
  return userInfo().username;
}
