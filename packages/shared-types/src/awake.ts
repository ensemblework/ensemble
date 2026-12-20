import { z } from "zod";

/**
 * Keep awake while Ensemble works: this computer's own settings (never the account's), kept in
 * `awake.json` in the data folder and read by the runtime, the desktop app's tray, the CLI and its tray.
 */
export const AWAKE_DEFAULTS = { enabled: true, lid: true, mute: true, maxHours: 2, tray: true } as const;
export const AWAKE_MAX_HOURS = { min: 1, max: 24 } as const;
/** Below this battery level, on battery, the hold ends and the computer's own sleep settings apply. */
export const AWAKE_BATTERY_FLOOR = 20;
/** After the last run ends, sleep is held this much longer, so a run that starts right after does not find the computer asleep. */
export const AWAKE_GRACE_MS = 2 * 60_000;

export const AwakeSettingsSchema = z.object({
  /** Hold sleep while Ensemble's runs are active on this computer. */
  enabled: z.boolean(),
  /** Also while the lid is closed (macOS needs a one-time admin setup for this). */
  lid: z.boolean(),
  /** Mute this computer's sound while the lid is closed and Ensemble keeps it awake. */
  mute: z.boolean(),
  /** The longest one hold lasts, in whole hours. */
  maxHours: z.number().int().min(AWAKE_MAX_HOURS.min).max(AWAKE_MAX_HOURS.max),
  /** The CLI runner shows its tray icon in a desktop session (the app's own tray is the app's). */
  tray: z.boolean(),
});
export type AwakeSettings = z.infer<typeof AwakeSettingsSchema>;
export const AwakeSettingsPatchSchema = AwakeSettingsSchema.partial().strict();
export type AwakeSettingsPatch = z.infer<typeof AwakeSettingsPatchSchema>;

/** Reads a stored settings file leniently: anything missing or invalid keeps its default. */
export function parseAwakeSettings(value: unknown): AwakeSettings {
  const raw = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const flag = (key: "enabled" | "lid" | "mute" | "tray") => (typeof raw[key] === "boolean" ? (raw[key] as boolean) : AWAKE_DEFAULTS[key]);
  const hours = typeof raw.maxHours === "number" && Number.isFinite(raw.maxHours) ? raw.maxHours : AWAKE_DEFAULTS.maxHours;
  return {
    enabled: flag("enabled"),
    lid: flag("lid"),
    mute: flag("mute"),
    tray: flag("tray"),
    maxHours: Math.min(AWAKE_MAX_HOURS.max, Math.max(AWAKE_MAX_HOURS.min, Math.round(hours))),
  };
}

/**
 * - `off`: the setting is off.
 * - `idle`: nothing of Ensemble's runs here.
 * - `holding`: runs are active and sleep is held.
 * - `grace`: the last run ended; sleep is held a little longer.
 * - `released`: runs are active but a safety rule ended the hold (`releasedBecause`).
 */
export const AwakeStateSchema = z.enum(["off", "idle", "holding", "grace", "released"]);
export type AwakeState = z.infer<typeof AwakeStateSchema>;
export const AwakeReleaseSchema = z.enum(["max-hours", "battery", "heat", "unavailable"]);
export type AwakeRelease = z.infer<typeof AwakeReleaseSchema>;

export const AwakeStatusSchema = z.object({
  settings: AwakeSettingsSchema,
  state: AwakeStateSchema,
  /** Ensemble's runs active on this computer now: agent runs, chat turns and the like. */
  runs: z.number().int().min(0),
  heldSince: z.string().nullable(),
  releasedBecause: AwakeReleaseSchema.nullable(),
  /** The line the trays and Settings show, such as "2 runs active · keeping awake". */
  summary: z.string(),
  platform: z.string(),
  /** Whether this runtime holds sleep at all (the CLI's admin-only runtime and other systems do not). */
  supported: z.boolean(),
  lid: z.object({
    /** Lid close can be held here. */
    supported: z.boolean(),
    /** macOS: the one-time admin setup is still needed before lid close can be held. */
    needsSetup: z.boolean(),
    closed: z.boolean().nullable(),
  }),
  battery: z.object({ percent: z.number().nullable(), onBattery: z.boolean().nullable() }),
  heat: z.object({ supported: z.boolean(), hot: z.boolean() }),
  /** Sound is muted by Ensemble now. */
  muted: z.boolean(),
  /** The computer's last problem with a hold, said plainly, or null. */
  problem: z.string().nullable(),
  /** The Ensemble app's own tray is showing: the CLI's tray helper steps aside. */
  desktopTray: z.boolean().optional(),
});
export type AwakeStatus = z.infer<typeof AwakeStatusSchema>;

const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"} active`;
const REASON: Record<AwakeRelease, string> = {
  "max-hours": "held for the longest time set",
  battery: `battery below ${AWAKE_BATTERY_FLOOR}%`,
  heat: "too hot",
  unavailable: "could not hold sleep",
};

/** The status line, the same in both trays, Settings and `ensemble awake`. */
export function awakeSummary(input: { state: AwakeState; runs: number; releasedBecause: AwakeRelease | null; lidNeedsSetup?: boolean }): string {
  switch (input.state) {
    case "off":
      return input.runs ? `${runs(input.runs)} · keep awake is off` : "Keep awake is off";
    case "idle":
      return "Idle";
    case "holding":
      return `${runs(input.runs)} · keeping awake${input.lidNeedsSetup ? " (not on lid close)" : ""}`;
    case "grace":
      return "Runs finished · sleep allowed soon";
    case "released":
      return `${runs(input.runs)} · sleep allowed: ${REASON[input.releasedBecause ?? "unavailable"]}`;
  }
}

/** macOS: the sudoers file the one-time setup installs, and the only two commands it allows. */
export const AWAKE_SUDOERS_FILE = "/etc/sudoers.d/ensemble-awake";
export const AWAKE_PMSET = "/usr/bin/pmset";
const MAC_USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;

/** The sudoers rule: this user may run exactly `pmset -a disablesleep 1` and `0` as root, nothing else. */
export function awakeSudoersRule(user: string): string {
  if (!MAC_USER.test(user)) throw new Error("This user name cannot be put in a sudoers rule.");
  return [
    "# Installed by Ensemble with your approval: lets Ensemble keep this Mac awake with the lid closed while its runs are active.",
    "# Exactly two commands, nothing else. Delete this file to undo.",
    `${user} ALL=(root) NOPASSWD: ${AWAKE_PMSET} -a disablesleep 1`,
    `${user} ALL=(root) NOPASSWD: ${AWAKE_PMSET} -a disablesleep 0`,
    "",
  ].join("\n");
}

/** A root shell script that checks the rule with visudo and installs it (0440, root:wheel). */
export function awakeSudoersSetupScript(user: string): string {
  return [
    "set -eu",
    'tmp="$(/usr/bin/mktemp /tmp/ensemble-awake.XXXXXX)"',
    "trap '/bin/rm -f \"$tmp\"' EXIT",
    "/bin/cat > \"$tmp\" <<'ENSEMBLE_RULE'",
    awakeSudoersRule(user).trimEnd(),
    "ENSEMBLE_RULE",
    '/usr/sbin/visudo -cf "$tmp" >/dev/null',
    `/usr/bin/install -m 0440 -o root -g wheel "$tmp" ${AWAKE_SUDOERS_FILE}`,
  ].join("\n");
}
