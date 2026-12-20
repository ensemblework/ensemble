import { AWAKE_BATTERY_FLOOR, AWAKE_GRACE_MS, type AwakeRelease, type AwakeSettings, type AwakeState } from "@ensemble/shared-types/awake";

/** What the engine remembers between checks: one busy period, from its first active run to the end of its grace time. */
export type PolicyMemory = {
  /** When the last run was seen active (ms), or null outside a busy period. */
  lastBusyAt: number | null;
  /** When this busy period's hold began (ms); the longest hold counts from here. */
  heldSince: number | null;
  /** A rule that ended this busy period's hold for good: too long or too hot. */
  tripped: AwakeRelease | null;
  /** The battery is below the floor; cleared again a little above it or on power. */
  batteryLow: boolean;
};

export const EMPTY_MEMORY: PolicyMemory = { lastBusyAt: null, heldSince: null, tripped: null, batteryLow: false };

export type PolicyInput = {
  now: number;
  settings: AwakeSettings;
  runs: number;
  battery: { percent: number | null; onBattery: boolean | null };
  /** The computer reports it is too hot (null: it cannot tell). */
  hot: boolean | null;
  /** The hold could not be taken on this computer at all. */
  unavailable?: boolean;
};

export type Decision = { memory: PolicyMemory; state: AwakeState; hold: boolean; releasedBecause: AwakeRelease | null };

/** The battery has to be this many points above the floor again before a hold that it ended resumes. */
const BATTERY_HYSTERESIS = 3;

export function decide(previous: PolicyMemory, input: PolicyInput): Decision {
  if (!input.settings.enabled) return { memory: EMPTY_MEMORY, state: "off", hold: false, releasedBecause: null };
  const busyNow = input.runs > 0;
  const lastBusyAt = busyNow ? input.now : previous.lastBusyAt;
  const inGrace = !busyNow && lastBusyAt !== null && input.now - lastBusyAt < AWAKE_GRACE_MS;
  if (!busyNow && !inGrace) return { memory: EMPTY_MEMORY, state: "idle", hold: false, releasedBecause: null };

  let { heldSince, tripped, batteryLow } = previous;
  const { percent, onBattery } = input.battery;
  if (onBattery === false || percent === null) batteryLow = false;
  else if (onBattery && percent < AWAKE_BATTERY_FLOOR) batteryLow = true;
  else if (batteryLow && percent >= AWAKE_BATTERY_FLOOR + BATTERY_HYSTERESIS) batteryLow = false;

  if (!tripped && input.hot) tripped = "heat";
  if (!tripped && heldSince !== null && input.now - heldSince >= input.settings.maxHours * 3_600_000) tripped = "max-hours";
  const releasedBecause: AwakeRelease | null = tripped ?? (batteryLow ? "battery" : input.unavailable ? "unavailable" : null);
  const hold = releasedBecause === null;
  if (hold && heldSince === null) heldSince = input.now;
  const memory = { lastBusyAt, heldSince, tripped, batteryLow };
  if (!busyNow) return { memory, state: hold ? "grace" : "idle", hold, releasedBecause: hold ? null : releasedBecause };
  return { memory, state: hold ? "holding" : "released", hold, releasedBecause };
}

/** Mute only while the hold keeps a closed lid awake on its own, never at a desk with another display. */
export function shouldMute(input: { hold: boolean; settings: AwakeSettings; lidHeld: boolean; lidClosed: boolean | null; docked: boolean | null }): boolean {
  return input.hold && input.settings.mute && input.settings.lid && input.lidHeld && input.lidClosed === true && input.docked === false;
}
