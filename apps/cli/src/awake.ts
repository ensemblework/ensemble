import { awakeSudoersSetupScript, AWAKE_MAX_HOURS, type AwakeSettingsPatch, type AwakeStatus } from "@ensemble/shared-types/awake";
import { localJson, type Discovery } from "./sidecar.js";

/** `ensemble awake …`, parsed. */
export type AwakeCommand =
  | { kind: "status"; json: boolean }
  | { kind: "set"; patch: AwakeSettingsPatch }
  | { kind: "setup" }
  | { kind: "sleep" };

export function parseAwakeArgs(args: string[]): AwakeCommand | { error: string } {
  const json = args.includes("--json");
  const rest = args.filter((arg) => arg !== "--json");
  const [first = "status", second, ...extra] = rest;
  if (extra.length) return { error: "Too many arguments." };
  const flag = (value: string | undefined): boolean | null => (value === "on" ? true : value === "off" ? false : null);
  switch (first) {
    case "status":
      return second === undefined ? { kind: "status", json } : { error: "`status` takes no value." };
    case "on":
    case "off":
      return second === undefined ? { kind: "set", patch: { enabled: first === "on" } } : { error: `\`${first}\` takes no value.` };
    case "lid":
    case "mute":
    case "tray": {
      const on = flag(second);
      return on === null ? { error: `Say \`${first} on\` or \`${first} off\`.` } : { kind: "set", patch: { [first]: on } };
    }
    case "max-hours": {
      const hours = Number(second);
      if (second === undefined || !Number.isInteger(hours) || hours < AWAKE_MAX_HOURS.min || hours > AWAKE_MAX_HOURS.max) {
        return { error: `Give the longest hold in whole hours, from ${AWAKE_MAX_HOURS.min} to ${AWAKE_MAX_HOURS.max}.` };
      }
      return { kind: "set", patch: { maxHours: hours } };
    }
    case "setup":
      return second === undefined ? { kind: "setup" } : { error: "`setup` takes no value." };
    case "sleep":
      return second === undefined ? { kind: "sleep" } : { error: "`sleep` takes no value." };
    default:
      return { error: `Unknown keep-awake command "${first}".` };
  }
}

export function getAwake(discovery: Discovery): Promise<AwakeStatus> {
  return localJson<AwakeStatus>(discovery, "/api/desktop/awake");
}

export function setAwake(discovery: Discovery, patch: AwakeSettingsPatch): Promise<AwakeStatus> {
  return localJson<AwakeStatus>(discovery, "/api/desktop/awake", { method: "PUT", body: JSON.stringify(patch) });
}

export function sleepNow(discovery: Discovery): Promise<{ ok: boolean }> {
  return localJson<{ ok: boolean }>(discovery, "/api/desktop/awake/sleep", { method: "POST", body: "{}" });
}

/** macOS: the root command `ensemble awake setup` runs through sudo in this terminal. */
export function macSetupCommand(user: string): { command: string; args: string[] } {
  return { command: "/usr/bin/sudo", args: ["/bin/sh", "-c", awakeSudoersSetupScript(user)] };
}

const hours = (value: number) => `${value} ${value === 1 ? "hour" : "hours"}`;

export function formatAwake(status: AwakeStatus, command = "ensemble"): string {
  const { settings } = status;
  const lines = [`Keep awake while Ensemble works: ${settings.enabled ? "on" : "off"}`, `  Now: ${status.summary}`];
  const lid = !settings.lid
    ? "sleeps as usual"
    : status.lid.needsSetup
      ? `not held yet: run \`${command} awake setup\` once (asks for your password)`
      : "kept awake while runs are active";
  lines.push(`  Lid close: ${lid}`);
  lines.push(`  Mute when the lid closes: ${settings.mute ? "on" : "off"}`);
  lines.push(`  Longest hold: ${hours(settings.maxHours)}`);
  lines.push(`  Tray icon for the runner: ${settings.tray === false ? "off" : "on"}`);
  if (status.battery.percent !== null) lines.push(`  Battery: ${status.battery.percent}%${status.battery.onBattery ? " on battery" : ""} (the hold ends below 20% on battery)`);
  if (status.heat.supported) lines.push(`  Heat: ${status.heat.hot ? "too hot, the hold ends" : "normal"}`);
  if (status.problem) lines.push(`  Problem: ${status.problem}`);
  if (!status.supported && status.summary === "Ensemble is not running") lines.push(`  Start Ensemble (\`${command}\` or the app) to keep this computer awake while it works.`);
  return lines.join("\n");
}
